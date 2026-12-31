// oxlint-disable effecttsgo/node-builtin-import -- path resolution for the engagement dir prefix check uses node:path directly.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as NodePath from "node:path";

/**
 * A security engagement runs in a directory under its project's workspace root, bind-mounted into
 * the box as `/workspace`. The directory must stay inside that root so the box cannot be pointed at
 * the rest of the host. Resolution rejects an absolute or `..` path and, after creating the
 * directory, re-checks the realpath prefix so a symlink cannot smuggle the mount out of the root.
 */
export class EngagementDirError extends Schema.TaggedError<EngagementDirError>()(
  "EngagementDirError",
  {
    reason: Schema.Literals(["escapes_workspace", "not_a_directory", "io_error"]),
    engagementDir: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `Engagement directory '${this.engagementDir}' ${this.detail}`;
  }
}

const withinRoot = (root: string, candidate: string): boolean => {
  const relative = NodePath.relative(root, candidate);
  return relative !== "" && !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};

/**
 * Pure, path-only check that can run without a workspace root or the filesystem: rejects an absolute
 * path or one that normalizes to a parent escape. Used at enable time so a clearly bad engagement dir
 * is never persisted; `resolveEngagementDir` runs this plus the full on-disk symlink and directory
 * checks when the box is built.
 */
export const engagementDirShapeError = (engagementDir: string): EngagementDirError | undefined => {
  if (NodePath.isAbsolute(engagementDir))
    return new EngagementDirError({
      reason: "escapes_workspace",
      engagementDir,
      detail: "must be relative to the project workspace root, not an absolute path.",
    });
  const normalized = NodePath.normalize(engagementDir);
  if (normalized === ".." || normalized.startsWith(`..${NodePath.sep}`))
    return new EngagementDirError({
      reason: "escapes_workspace",
      engagementDir,
      detail: "resolves outside the project workspace root.",
    });
  // `.` or `a/..` resolves to the workspace root; the box bind mount needs a strict subdirectory.
  // `NodePath.sep` so a trailing-separator root (`.\` under win32) is caught too.
  if (normalized === "." || normalized === `.${NodePath.sep}`)
    return new EngagementDirError({
      reason: "escapes_workspace",
      engagementDir,
      detail: "resolves to the project workspace root; use a subdirectory.",
    });
  return undefined;
};

/**
 * Resolves `engagementDir` (relative to `workspaceRoot`) to a canonical absolute path inside the
 * workspace, creating it if missing. Fails closed on any escape, a non-directory, or an IO error.
 */
export const resolveEngagementDir = Effect.fn("security.resolveEngagementDir")(function* (
  workspaceRoot: string,
  engagementDir: string,
) {
  const fs = yield* FileSystem.FileSystem;

  const shapeError = engagementDirShapeError(engagementDir);
  if (shapeError !== undefined) return yield* shapeError;

  const resolved = NodePath.resolve(workspaceRoot, engagementDir);
  if (!withinRoot(workspaceRoot, resolved))
    return yield* new EngagementDirError({
      reason: "escapes_workspace",
      engagementDir,
      detail: "resolves outside the project workspace root.",
    });

  const io = <A>(effect: Effect.Effect<A, PlatformError.PlatformError>, detail: string) =>
    Effect.mapError(
      effect,
      // oxlint-disable-next-line t3code/require-error-cause -- the detail names the failed step; the raw PlatformError is not surfaced to the agent
      () => new EngagementDirError({ reason: "io_error", engagementDir, detail }),
    );

  const escape = (detail: string) =>
    new EngagementDirError({ reason: "escapes_workspace", engagementDir, detail });

  const realRoot = yield* io(fs.realPath(workspaceRoot), "workspace root could not be resolved.");

  // Validate before creating anything: realpath the deepest ancestor that already exists and confirm
  // it is the workspace root or inside it, so `makeDirectory` cannot write through an escaping
  // symlink ancestor to a location outside the workspace.
  let existing = resolved;
  while (!(yield* io(fs.exists(existing), "could not be inspected.")))
    existing = NodePath.dirname(existing);
  const realExisting = yield* io(fs.realPath(existing), "could not be resolved.");
  if (realExisting !== realRoot && !withinRoot(realRoot, realExisting))
    return yield* escape("resolves through a symlink that leaves the project workspace root.");

  yield* io(fs.makeDirectory(resolved, { recursive: true }), "could not be created.");

  // Realpath the created path too: the leaf itself must be a strict descendant of the real root, so
  // a symlink that points back at the root (or outside it) cannot mount more than the engagement dir.
  const realResolved = yield* io(fs.realPath(resolved), "could not be resolved.");
  if (!withinRoot(realRoot, realResolved))
    return yield* escape("resolves through a symlink that leaves the project workspace root.");

  const info = yield* io(fs.stat(realResolved), "could not be inspected.");
  if (info.type !== "Directory")
    return yield* new EngagementDirError({
      reason: "not_a_directory",
      engagementDir,
      detail: "is not a directory.",
    });

  return realResolved;
});
