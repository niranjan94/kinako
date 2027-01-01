// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect has no free-space query.
import * as NodeFSP from "node:fs/promises";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fileSystemBlockSize } from "./fileSystemBlockSize.ts";

export class DiskSpaceCheckError extends Schema.TaggedError<DiskSpaceCheckError>()(
  "DiskSpaceCheckError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message() {
    return `Could not check free disk space at ${this.path}. Check access and try again.`;
  }
}

/** Space on the file system holding `path`, as an unprivileged user can use it. */
export const readDiskSpace = (path: string) =>
  Effect.tryPromise({
    try: () => NodeFSP.statfs(path),
    catch: (cause) => new DiskSpaceCheckError({ path, cause }),
  }).pipe(
    Effect.map((stats) => {
      const blockSize = fileSystemBlockSize(stats);
      return {
        availableBytes: stats.bavail * blockSize,
        totalBytes: stats.blocks * blockSize,
      };
    }),
  );
