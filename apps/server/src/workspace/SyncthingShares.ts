import {
  SyncthingSourceFile,
  type SyncthingDestinationInput,
  type SyncthingProjectFolders,
  type SyncthingProjectFoldersInput,
  type SyncthingSourceInput,
} from "@t3tools/contracts/syncthing";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { isWithinRoot } from "./KnownWorkspaces.ts";

const SyncthingFolder = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  type: Schema.String,
  paused: Schema.Boolean,
  devices: Schema.Array(Schema.Struct({ deviceID: Schema.String })),
});
const decodeConfig = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ folders: Schema.Array(SyncthingFolder) })),
);
const decodeStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ myID: Schema.String, tilde: Schema.String })),
);
// The CLI can print an empty file record for a path missing from the index.
const decodeIndexedFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      local: Schema.NullOr(
        Schema.Struct({
          name: Schema.String.check(Schema.isNonEmpty()),
          deleted: Schema.Boolean,
          ignored: Schema.Boolean,
          invalid: Schema.Boolean,
        }),
      ),
    }),
  ),
);
const decodeSource = Schema.decodeUnknownOption(SyncthingSourceFile);
const reservedNames = new Set([".git", ".stfolder", ".stignore", ".stversions"]);

export class SyncthingShares extends Context.Service<
  SyncthingShares,
  {
    readonly projectFolders: (
      input: SyncthingProjectFoldersInput,
    ) => Effect.Effect<SyncthingProjectFolders | null>;
    readonly sourceFile: (input: SyncthingSourceInput) => Effect.Effect<SyncthingSourceFile | null>;
    readonly destinationPath: (input: SyncthingDestinationInput) => Effect.Effect<string | null>;
  }
>()("t3/workspace/SyncthingShares") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const vcsProcess = yield* VcsProcess.VcsProcess;
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;

  const readCli = Effect.fn("SyncthingShares.readCli")(function* (args: ReadonlyArray<string>) {
    const result = yield* processRunner
      .run({
        command: "syncthing",
        args: ["cli", ...args],
        cwd: home,
        timeout: "1 second",
        maxOutputBytes: 1024 * 1024,
      })
      .pipe(Effect.orElseSucceed(() => null));
    return result?.code === 0 ? result.stdout : null;
  });

  const currentShares = yield* Effect.all(
    [readCli(["show", "system"]), readCli(["config", "dump-json"])],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([statusJson, configJson]) => {
      const status = Option.getOrNull(decodeStatus(statusJson));
      const folders = Option.getOrNull(decodeConfig(configJson))?.folders;
      if (!status?.myID || !folders) return null;
      return {
        deviceId: status.myID,
        folders: folders.flatMap((folder) => {
          const root = expandHomePath(folder.path, status.tilde);
          if (folder.paused || folder.type === "receiveencrypted" || !path.isAbsolute(root)) {
            return [];
          }
          return [
            {
              id: folder.id,
              root: path.resolve(root),
              peerDeviceIds: folder.devices
                .map((device) => device.deviceID)
                .filter((deviceId) => deviceId !== status.myID),
            },
          ];
        }),
      };
    }),
    Effect.cachedWithTTL("5 seconds"),
  );

  const isIndexed = Effect.fn("SyncthingShares.isIndexed")(function* (
    folderId: string,
    pathSegments: readonly string[],
  ) {
    if (pathSegments.length === 0) return true;
    const json = yield* readCli(["debug", "file", "--", folderId, pathSegments.join("/")]);
    const file = Option.getOrNull(decodeIndexedFile(json))?.local;
    return file != null && !file.deleted && !file.ignored && !file.invalid;
  });

  const realPath = (value: string) => fs.realPath(value).pipe(Effect.orElseSucceed(() => null));
  const fileKind = (value: string) =>
    fs.lstat(value).pipe(
      Effect.map((info) => {
        if (info.type === "File") return "file" as const;
        if (info.type === "Directory") return "directory" as const;
        return null;
      }),
      Effect.orElseSucceed(() => null),
    );

  const verifiedFileKind = Effect.fn("SyncthingShares.verifiedFileKind")(function* (
    workspaceRoot: string,
    shareRoot: string,
    absolutePath: string,
  ) {
    if (!isWithinRoot(path, shareRoot, workspaceRoot)) return null;
    const [workspaceReal, shareReal, fileReal] = yield* Effect.all(
      [realPath(workspaceRoot), realPath(shareRoot), realPath(absolutePath)],
      { concurrency: 3 },
    );
    if (
      !workspaceReal ||
      !shareReal ||
      !fileReal ||
      !isWithinRoot(path, shareReal, workspaceReal)
    ) {
      return null;
    }
    // Syncthing indexes a symlink as a link, not as the contents at its destination.
    if (path.relative(shareReal, fileReal) !== path.relative(shareRoot, absolutePath)) return null;
    return yield* fileKind(absolutePath);
  });

  const projectFolders: SyncthingShares["Service"]["projectFolders"] = Effect.fn(
    "SyncthingShares.projectFolders",
  )(
    function* ({ projectIds }) {
      const shares = yield* currentShares;
      if (!shares) return null;
      const projectsInScope = yield* projects.list({ projectIds });
      const folders = yield* Effect.forEach(
        shares.folders,
        (folder) =>
          Effect.gen(function* () {
            if (folder.peerDeviceIds.length === 0) return null;
            const matchingProjectIds = [];
            for (const { projectId, workspaceRoot } of projectsInScope) {
              if (
                (yield* verifiedFileKind(path.resolve(workspaceRoot), folder.root, folder.root)) ===
                "directory"
              ) {
                matchingProjectIds.push(projectId);
              }
            }
            return matchingProjectIds.length > 0
              ? {
                  folderId: folder.id,
                  root: folder.root,
                  peerDeviceIds: folder.peerDeviceIds,
                  projectIds: matchingProjectIds,
                }
              : null;
          }),
        { concurrency: 4 },
      );
      return {
        deviceId: shares.deviceId,
        folders: folders.filter((folder) => folder !== null),
      };
    },
    Effect.orElseSucceed(() => null),
  );

  const sourceFile: SyncthingShares["Service"]["sourceFile"] = Effect.fn(
    "SyncthingShares.sourceFile",
  )(
    function* ({ threadId, absolutePath }) {
      if (!path.isAbsolute(absolutePath) || absolutePath.includes("\0")) return null;
      const thread = yield* threads.getThreadShell(threadId);
      if (thread === null || thread.worktreePath !== null || thread.deletedAt !== null) return null;
      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project)) return null;
      const workspaceRoot = path.resolve(project.value.workspaceRoot);
      const file = path.resolve(absolutePath);
      if (!isWithinRoot(path, file, workspaceRoot)) return null;
      const workspaceRelative = path.relative(workspaceRoot, file).replaceAll(path.sep, "/");
      if (
        !workspaceRelative ||
        workspaceRelative.split("/").some((part) => reservedNames.has(part.toLowerCase()))
      ) {
        return null;
      }

      const shares = yield* currentShares;
      if (!shares) return null;
      const candidates = shares.folders
        .filter(
          ({ root }) => isWithinRoot(path, root, workspaceRoot) && isWithinRoot(path, file, root),
        )
        .toSorted((a, b) => b.root.length - a.root.length);
      const [share, next] = candidates;
      if (!share || share.root.length === next?.root.length || share.peerDeviceIds.length === 0) {
        return null;
      }
      const kind = yield* verifiedFileKind(workspaceRoot, share.root, file);
      if (!kind) return null;

      const ignored = yield* vcsProcess.run({
        operation: "SyncthingShares.sourceFile",
        command: "git",
        args: ["-c", "core.fsmonitor=false", "check-ignore", "-z", "--stdin"],
        cwd: path.dirname(file),
        stdin: `./${path.basename(file)}${kind === "directory" ? "/" : ""}\0`,
        allowNonZeroExit: true,
        timeoutMs: 1000,
        maxOutputBytes: 8192,
      });
      if (ignored.exitCode !== 0) return null;
      const relative = path.relative(share.root, file);
      const pathSegments = relative ? relative.split(path.sep) : [];
      if (!(yield* isIndexed(share.id, pathSegments))) return null;
      return Option.getOrNull(
        decodeSource({
          deviceId: shares.deviceId,
          folderId: share.id,
          peerDeviceIds: share.peerDeviceIds,
          pathSegments,
          kind,
        }),
      );
    },
    Effect.orElseSucceed(() => null),
  );

  const destinationPath: SyncthingShares["Service"]["destinationPath"] = Effect.fn(
    "SyncthingShares.destinationPath",
  )(
    function* ({ projectIds, source }) {
      if (source.pathSegments.some((segment) => reservedNames.has(segment.toLowerCase()))) {
        return null;
      }
      if (
        path.sep === "\\" &&
        source.pathSegments.some((segment) => /[\\:<>"|?*]|[. ]$/.test(segment))
      ) {
        return null;
      }
      const shares = yield* currentShares;
      if (
        !shares ||
        shares.deviceId === source.deviceId ||
        !source.peerDeviceIds.includes(shares.deviceId)
      ) {
        return null;
      }
      const share = shares.folders.find(
        (folder) => folder.id === source.folderId && folder.peerDeviceIds.includes(source.deviceId),
      );
      if (!share) return null;
      const file = path.join(share.root, ...source.pathSegments);
      if (!isWithinRoot(path, file, share.root)) return null;

      const candidates = yield* projects.list({ projectIds });
      for (const { workspaceRoot } of candidates) {
        const kind = yield* verifiedFileKind(path.resolve(workspaceRoot), share.root, file);
        if (kind === source.kind) {
          return (yield* isIndexed(share.id, source.pathSegments)) ? file : null;
        }
      }
      return null;
    },
    Effect.orElseSucceed(() => null),
  );

  return SyncthingShares.of({ projectFolders, sourceFile, destinationPath });
});

export const layer = Layer.effect(SyncthingShares, make);
