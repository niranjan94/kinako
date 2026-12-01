import { expect, it } from "vite-plus/test";
import { ProjectId } from "./baseSchemas.ts";
import { matchSyncthingProjectFolders } from "./syncthing.ts";

it("shows only matches that involve a selected checkout", () => {
  const localProject = ProjectId.make("local-project");
  const remoteProject = ProjectId.make("remote-project");
  const otherLocal = ProjectId.make("other-local");
  const otherRemote = ProjectId.make("other-remote");
  const local = {
    deviceId: "local",
    folders: [
      {
        folderId: "selected-local",
        root: "/local/output",
        peerDeviceIds: ["remote"],
        projectIds: [localProject],
      },
      {
        folderId: "selected-remote",
        root: "/other-local/output",
        peerDeviceIds: ["remote"],
        projectIds: [otherLocal],
      },
      {
        folderId: "outside-selection",
        root: "/other-local/other",
        peerDeviceIds: ["remote"],
        projectIds: [otherLocal],
      },
    ],
  };
  const remote = {
    deviceId: "remote",
    folders: [
      {
        folderId: "selected-local",
        root: "/other-remote/artifacts",
        peerDeviceIds: ["local"],
        projectIds: [otherRemote],
      },
      {
        folderId: "selected-remote",
        root: "/remote/artifacts",
        peerDeviceIds: ["local"],
        projectIds: [remoteProject],
      },
      {
        folderId: "outside-selection",
        root: "/other-remote/other",
        peerDeviceIds: ["local"],
        projectIds: [otherRemote],
      },
    ],
  };
  expect(
    matchSyncthingProjectFolders(local, remote, new Set([localProject]), new Set([remoteProject])),
  ).toEqual([
    { id: "selected-local", local: "/local/output", remote: "/other-remote/artifacts" },
    { id: "selected-remote", local: "/other-local/output", remote: "/remote/artifacts" },
  ]);
});
