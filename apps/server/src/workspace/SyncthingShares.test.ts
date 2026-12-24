import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as SyncthingShares from "./SyncthingShares.ts";

const threadId = ThreadId.make("thread:syncthing");
const worktreeThreadId = ThreadId.make("thread:syncthing-worktree");
const projectId = ProjectId.make("project:syncthing");
const folderId = "project-artifacts";

function layerFor(input: {
  readonly workspaceRoot: string;
  readonly folderPath: string;
  readonly deviceId: string;
  readonly peerDeviceId: string;
  readonly paused?: boolean;
}) {
  const project = {
    projectId,
    workspaceRoot: input.workspaceRoot,
    title: "Project",
    hasCustomTitle: false,
    defaultModelSelection: null,
    defaultThreadEnvMode: null,
    autoPull: false,
    faviconPath: null,
    projectIcon: null,
    scripts: [],
    trackedFolders: [],
    pinnedAt: null,
    archivedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    deletedAt: null,
  };
  const cli = Layer.mock(ProcessRunner.ProcessRunner)({
    run: ({ command, args }) => {
      expect(command).toBe("syncthing");
      const output =
        args[1] === "show"
          ? { myID: input.deviceId, tilde: input.workspaceRoot }
          : args[1] === "debug"
            ? {
                local: {
                  name: args.at(-1) === "excluded.txt" ? "" : args.at(-1),
                  ignored: false,
                  deleted: false,
                  invalid: false,
                },
              }
            : {
                folders: [
                  {
                    id: folderId,
                    path: input.folderPath,
                    type: "sendreceive",
                    paused: input.paused ?? false,
                    devices: [
                      { deviceID: input.deviceId },
                      { deviceID: input.peerDeviceId, encryptionPassword: "private" },
                    ],
                  },
                ],
              };
      return Effect.succeed({
        stdout: JSON.stringify(output),
        stderr: "",
        code: ChildProcessSpawner.ExitCode(0),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      });
    },
  });
  return SyncthingShares.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        cli,
        VcsProcess.layer,
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: (id) =>
            Effect.succeed({
              ...liveThreadShell(id),
              projectId,
              worktreePath: id === worktreeThreadId ? input.workspaceRoot : null,
            }),
        }),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: (id) => (id === projectId ? Effect.succeedSome(project) : Effect.succeedNone),
          list: (filter) =>
            Effect.succeed(filter?.projectIds?.includes(projectId) ? [project] : []),
        }),
      ),
    ),
  );
}

it.layer(NodeServices.layer, { excludeTestServices: true })("SyncthingShares", (it) => {
  it.effect("maps ignored files between differently named folders on directly shared devices", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "kinako-syncthing-" });
      const remote = path.join(root, "remote");
      const local = path.join(root, "local");
      const output = path.join(remote, "output");
      const artifacts = path.join(local, "artifacts");
      yield* fs.makeDirectory(output, { recursive: true });
      yield* fs.makeDirectory(artifacts, { recursive: true });
      const git = yield* VcsProcess.VcsProcess;
      const runGit = (args: ReadonlyArray<string>) =>
        git.run({
          command: "git",
          args,
          cwd: remote,
          operation: "SyncthingShares.test.git",
        });
      yield* runGit(["init"]);
      yield* fs.writeFileString(path.join(remote, ".gitignore"), "/output/\n");
      const report = path.join(output, "report.txt");
      yield* fs.writeFileString(report, "synced");
      const excluded = path.join(output, "excluded.txt");
      yield* fs.writeFileString(excluded, "only present on disk");
      const tracked = path.join(output, "tracked.txt");
      yield* fs.writeFileString(tracked, "force added");
      yield* runGit(["add", "-f", "output/tracked.txt"]);
      const ignoredFolder = path.join(output, "reports");
      yield* fs.makeDirectory(ignoredFolder);

      const source = yield* Effect.gen(function* () {
        const shares = yield* SyncthingShares.SyncthingShares;
        expect(
          yield* shares.sourceFile({ threadId: worktreeThreadId, absolutePath: report }),
        ).toBeNull();
        expect(yield* shares.sourceFile({ threadId, absolutePath: tracked })).toBeNull();
        expect(yield* shares.sourceFile({ threadId, absolutePath: excluded })).toBeNull();
        expect(yield* shares.sourceFile({ threadId, absolutePath: ignoredFolder })).toMatchObject({
          pathSegments: ["reports"],
          kind: "directory",
        });
        return yield* shares.sourceFile({ threadId, absolutePath: report });
      }).pipe(
        Effect.provide(
          layerFor({
            workspaceRoot: remote,
            folderPath: "~/output",
            deviceId: "remote",
            peerDeviceId: "local",
          }),
        ),
      );
      expect(source).toEqual({
        deviceId: "remote",
        folderId,
        pathSegments: ["report.txt"],
        peerDeviceIds: ["local"],
        kind: "file",
      });
      if (source === null) return;
      const localReport = path.join(artifacts, "report.txt");
      const destination = {
        workspaceRoot: local,
        folderPath: artifacts,
        deviceId: "local",
        peerDeviceId: "remote",
      };
      yield* Effect.gen(function* () {
        const shares = yield* SyncthingShares.SyncthingShares;
        expect(yield* shares.projectFolders({ projectIds: [projectId] })).toEqual({
          deviceId: "local",
          folders: [
            { folderId, root: artifacts, peerDeviceIds: ["remote"], projectIds: [projectId] },
          ],
        });
        expect(
          yield* shares.projectFolders({ projectIds: [ProjectId.make("project:other")] }),
        ).toEqual({
          deviceId: "local",
          folders: [],
        });
        expect(yield* shares.destinationPath({ projectIds: [projectId], source })).toBeNull();
        yield* fs.writeFileString(localReport, "synced");
        expect(yield* shares.destinationPath({ projectIds: [projectId], source })).toBe(
          localReport,
        );
        yield* fs.writeFileString(path.join(artifacts, "excluded.txt"), "different local file");
        expect(
          yield* shares.destinationPath({
            projectIds: [projectId],
            source: { ...source, pathSegments: ["excluded.txt"] },
          }),
        ).toBeNull();
        if (!(yield* HostProcess.isWindows)) {
          yield* fs.symlink(report, path.join(artifacts, "link.txt"));
          expect(
            yield* shares.destinationPath({
              projectIds: [projectId],
              source: { ...source, pathSegments: ["link.txt"] },
            }),
          ).toBeNull();
        }
        expect(
          yield* shares.destinationPath({
            projectIds: [projectId],
            source: { ...source, peerDeviceIds: ["hub"] },
          }),
        ).toBeNull();
        expect(
          yield* shares.destinationPath({
            projectIds: [ProjectId.make("project:other")],
            source,
          }),
        ).toBeNull();
      }).pipe(Effect.provide(layerFor(destination)));
      const resolve = Effect.flatMap(SyncthingShares.SyncthingShares, (shares) =>
        shares.destinationPath({ projectIds: [projectId], source }),
      );
      expect(
        yield* resolve.pipe(Effect.provide(layerFor({ ...destination, peerDeviceId: "hub" }))),
      ).toBeNull();
      expect(
        yield* resolve.pipe(Effect.provide(layerFor({ ...destination, paused: true }))),
      ).toBeNull();
    }).pipe(Effect.provide(VcsProcess.layer)),
  );
});
