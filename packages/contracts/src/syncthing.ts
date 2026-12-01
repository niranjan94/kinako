import * as Schema from "effect/Schema";
import { ProjectId, ThreadId } from "./baseSchemas.ts";

export const SyncthingSourceInput = Schema.Struct({
  threadId: ThreadId,
  absolutePath: Schema.String.check(Schema.isMaxLength(4096)),
});
export type SyncthingSourceInput = typeof SyncthingSourceInput.Type;

export const SyncthingProjectFoldersInput = Schema.Struct({
  projectIds: Schema.Array(ProjectId).check(Schema.isNonEmpty()),
});
export type SyncthingProjectFoldersInput = typeof SyncthingProjectFoldersInput.Type;

export const SyncthingProjectFolders = Schema.Struct({
  deviceId: Schema.String,
  folders: Schema.Array(
    Schema.Struct({
      folderId: Schema.String,
      root: Schema.String,
      peerDeviceIds: Schema.Array(Schema.String),
      projectIds: Schema.Array(ProjectId),
    }),
  ),
});
export type SyncthingProjectFolders = typeof SyncthingProjectFolders.Type;

export function matchSyncthingProjectFolders(
  local: SyncthingProjectFolders,
  remote: SyncthingProjectFolders,
  localProjectIds: ReadonlySet<ProjectId>,
  remoteProjectIds: ReadonlySet<ProjectId>,
) {
  if (local.deviceId === remote.deviceId) return [];
  return remote.folders.flatMap((folder) => {
    if (!folder.peerDeviceIds.includes(local.deviceId)) return [];
    const match = local.folders.find(
      (candidate) =>
        candidate.folderId === folder.folderId && candidate.peerDeviceIds.includes(remote.deviceId),
    );
    if (
      !match ||
      (!match.projectIds.some((id) => localProjectIds.has(id)) &&
        !folder.projectIds.some((id) => remoteProjectIds.has(id)))
    ) {
      return [];
    }
    return [{ id: folder.folderId, local: match.root, remote: folder.root }];
  });
}

const SyncthingPathSegment = Schema.String.check(
  Schema.isMaxLength(1024),
  Schema.isPattern(/^(?!\.{1,2}$)[^/\x00]+$/),
);

export const SyncthingSourceFile = Schema.Struct({
  deviceId: Schema.String,
  folderId: Schema.String,
  peerDeviceIds: Schema.Array(Schema.String),
  pathSegments: Schema.Array(SyncthingPathSegment).check(Schema.isMaxLength(256)),
  kind: Schema.Literals(["file", "directory"]),
});
export type SyncthingSourceFile = typeof SyncthingSourceFile.Type;

export const SyncthingDestinationInput = Schema.Struct({
  ...SyncthingProjectFoldersInput.fields,
  source: SyncthingSourceFile,
});
export type SyncthingDestinationInput = typeof SyncthingDestinationInput.Type;
