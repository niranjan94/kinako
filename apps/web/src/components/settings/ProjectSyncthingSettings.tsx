import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { derivePhysicalProjectKey } from "@t3tools/client-runtime/state/project-grouping";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import {
  matchSyncthingProjectFolders,
  type SyncthingProjectFolders,
} from "@t3tools/contracts/syncthing";
import { repositoryGroupingKeyOf } from "@t3tools/contracts/environment";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { clientHostEnvironmentAtom } from "../../state/clientHostEnvironment";
import { useProjects } from "../../state/entities";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function ProjectSyncthingSettings({
  members,
}: {
  members: readonly SidebarProjectGroupMember[];
}) {
  const enabled = useClientSettings((settings) => settings.syncthingEnabled);
  const setting = useSearchableSetting()("project-syncthing");
  const gt = useGT();
  const checkouts = members.filter((member) => !member.isScratch);
  if (checkouts.length === 0) return null;

  return (
    <SettingsSection {...setting}>
      {enabled ? (
        <ProjectSyncthingShares members={checkouts} />
      ) : (
        <SettingsRow
          title={gt`Syncthing is off`}
          description={gt`Enable Syncthing in Environments to detect this project's shares.`}
          control={
            <Button
              size="xs"
              variant="outline"
              render={<Link to="/settings/connections" hash="syncthing" />}
            >
              {gt`Environments`}
            </Button>
          }
        />
      )}
    </SettingsSection>
  );
}

function ProjectSyncthingShares({ members }: { members: readonly SidebarProjectGroupMember[] }) {
  const gt = useGT();
  const localId = useAtomValue(localEnvironmentIdAtom);
  const isClientHost = useAtomValue(clientHostEnvironmentAtom(localId));
  const local = useEnvironment(localId);
  const { environments } = useEnvironments();
  const projects = useProjects();
  const canReadLocal = useEnvironmentScope(localId, AuthFilesystemReadScope);
  const selectedProjectKeys = new Set(members.map(derivePhysicalProjectKey));
  const repositoryKeys = new Set(
    members.flatMap(({ repositoryIdentity }) =>
      repositoryIdentity ? [repositoryGroupingKeyOf(repositoryIdentity)] : [],
    ),
  );
  const counterparts = projects.filter(
    (project) =>
      project.repositoryIdentity != null &&
      repositoryKeys.has(repositoryGroupingKeyOf(project.repositoryIdentity)),
  );
  const onLocal = counterparts.filter((project) => project.environmentId === localId);
  const selectedLocal = onLocal.filter((project) =>
    selectedProjectKeys.has(derivePhysicalProjectKey(project)),
  );
  const selectedRemote = members.some((member) => member.environmentId !== localId);
  const localProjects = selectedRemote ? onLocal : selectedLocal;
  const remoteProjects = counterparts.filter(
    (project) =>
      project.environmentId !== localId &&
      (selectedLocal.length > 0 || selectedProjectKeys.has(derivePhysicalProjectKey(project))),
  );
  const canMatch = isClientHost && localProjects.length > 0 && remoteProjects.length > 0;
  const localQuery = useEnvironmentQuery(
    canMatch && localId !== null && local?.connection.phase === "connected" && canReadLocal
      ? shellEnvironment.syncthingProjectFolders({
          environmentId: localId,
          input: { projectIds: localProjects.map((project) => project.id) },
        })
      : null,
  );

  if (!canMatch) {
    return (
      <SettingsRow
        title={gt`Add the same Git project to this computer and a remote environment to detect shares.`}
      />
    );
  }
  if (
    !canReadLocal ||
    local?.connection.phase !== "connected" ||
    localQuery.error ||
    (localQuery.isSuccess && !localQuery.data)
  ) {
    return <SettingsRow title={gt`Syncthing is unavailable on this computer.`} />;
  }
  const localFolders = localQuery.data;
  if (!localFolders) return <SettingsRow title={gt`Checking Syncthing shares…`} />;
  const selectedLocalIds = new Set(selectedLocal.map(({ id }) => id));

  return environments
    .filter(({ environmentId }) =>
      remoteProjects.some((project) => project.environmentId === environmentId),
    )
    .map(({ environmentId, label, connection }) => (
      <RemoteProjectSyncthingShares
        key={environmentId}
        environmentId={environmentId}
        environmentLabel={label}
        connected={connection.phase === "connected"}
        projectIds={remoteProjects
          .filter((project) => project.environmentId === environmentId)
          .map((project) => project.id)}
        local={localFolders}
        selectedLocalIds={selectedLocalIds}
        selectedRemoteIds={
          new Set(
            members.filter((member) => member.environmentId === environmentId).map(({ id }) => id),
          )
        }
      />
    ));
}

function RemoteProjectSyncthingShares({
  environmentId,
  environmentLabel,
  connected,
  projectIds,
  local,
  selectedLocalIds,
  selectedRemoteIds,
}: {
  environmentId: EnvironmentId;
  environmentLabel: string;
  connected: boolean;
  projectIds: readonly ProjectId[];
  local: SyncthingProjectFolders;
  selectedLocalIds: ReadonlySet<ProjectId>;
  selectedRemoteIds: ReadonlySet<ProjectId>;
}) {
  const gt = useGT();
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const query = useEnvironmentQuery(
    connected && canRead
      ? shellEnvironment.syncthingProjectFolders({ environmentId, input: { projectIds } })
      : null,
  );
  const remote = query.data;
  const directFolders = remote
    ? matchSyncthingProjectFolders(local, remote, selectedLocalIds, selectedRemoteIds)
    : [];
  const description =
    !connected || !canRead || query.error || (query.isSuccess && !remote)
      ? gt`Syncthing is unavailable on this environment.`
      : !remote
        ? gt`Checking Syncthing shares…`
        : directFolders.length === 0
          ? gt`No direct Syncthing shares found.`
          : undefined;
  return (
    <SettingsRow title={environmentLabel} description={description}>
      {description === undefined ? (
        <ul className="min-w-0 space-y-2 px-3 pb-3 text-xs text-muted-foreground sm:px-4">
          {directFolders.map((folder) => (
            <li key={folder.id} className="min-w-0 space-y-1">
              <div className="break-all font-mono">{folder.remote}</div>
              <div className="flex flex-wrap gap-x-1">
                <span>{gt`This computer`}</span>
                <span className="break-all font-mono">{folder.local}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </SettingsRow>
  );
}
