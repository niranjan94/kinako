import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { repositoryGroupingKeyOf, type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ContextMenuItem } from "@t3tools/contracts/ipc";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";

import { toastManager } from "./components/ui/toast";
import { useFileContextMenu, type FileContextMenuAction } from "./fileContextMenu";
import { writeTextToClipboard } from "./hooks/useCopyToClipboard";
import { getClientSettings, useClientSettings } from "./hooks/useSettings";
import { clientHostEnvironmentAtom } from "./state/clientHostEnvironment";
import { readProjects, readThreadShell } from "./state/entities";
import { localEnvironmentIdAtom } from "./state/primaryEnvironment";
import { readPreparedConnection, useEnvironmentScope } from "./state/session";
import { shellEnvironment } from "./state/shell";
import { useAtomCommand } from "./state/use-atom-command";

export type SyncthingFileAction = `syncthing:${FileContextMenuAction | "copy-path"}`;

export interface SyncthingFileMenu {
  readonly items: readonly ContextMenuItem<SyncthingFileAction>[];
  readonly activate: (action: string) => Promise<boolean>;
}

const prefix = "syncthing:";

export function useSyncthingFileActions(threadRef: ScopedThreadRef | null | undefined) {
  const gt = useGT();
  const enabled = useClientSettings((settings) => settings.syncthingEnabled);
  const localId = useAtomValue(localEnvironmentIdAtom);
  const isClientHost = useAtomValue(clientHostEnvironmentAtom(enabled ? localId : null));
  const remoteId = enabled ? (threadRef?.environmentId ?? null) : null;
  const destinationId = isClientHost && remoteId !== null && remoteId !== localId ? localId : null;
  const canReadRemote = useEnvironmentScope(remoteId, AuthFilesystemReadScope);
  const canReadLocal = useEnvironmentScope(destinationId, AuthFilesystemReadScope);
  const localMenu = useFileContextMenu(destinationId);
  const readSource = useAtomCommand(shellEnvironment.syncthingSourceFile, {
    reportFailure: false,
    reportDefect: false,
  });
  const readDestination = useAtomCommand(shellEnvironment.syncthingDestinationPath, {
    reportFailure: false,
    reportDefect: false,
  });

  if (!threadRef || destinationId === null || !canReadRemote || !canReadLocal) {
    return undefined;
  }

  return async (
    absolutePath: string,
    menuSignal: AbortSignal,
  ): Promise<SyncthingFileMenu | null> => {
    if (
      menuSignal.aborted ||
      !getClientSettings().syncthingEnabled ||
      !readPreparedConnection(threadRef.environmentId) ||
      !readPreparedConnection(destinationId)
    ) {
      return null;
    }
    const thread = readThreadShell(threadRef);
    if (thread === null || thread.worktreePath !== null) return null;
    const projects = readProjects();
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === threadRef.environmentId && candidate.id === thread.projectId,
    );
    if (!project?.repositoryIdentity) return null;
    const repoKey = repositoryGroupingKeyOf(project.repositoryIdentity);
    const projectIds = projects
      .filter(
        (p) =>
          p.environmentId === destinationId &&
          p.repositoryIdentity &&
          repositoryGroupingKeyOf(p.repositoryIdentity) === repoKey,
      )
      .map((p) => p.id);
    if (projectIds.length === 0) return null;

    const signal = AbortSignal.any([menuSignal, AbortSignal.timeout(2_000)]);
    const sourceResult = await readSource(
      {
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, absolutePath },
      },
      { signal },
    );
    if (sourceResult._tag !== "Success" || sourceResult.value === null) return null;
    const source = sourceResult.value;
    const resolveDestination = async (signal: AbortSignal) => {
      if (!getClientSettings().syncthingEnabled) return null;
      const result = await readDestination(
        { environmentId: destinationId, input: { projectIds, source } },
        { signal },
      );
      return result._tag === "Success" ? result.value : null;
    };
    const localPath = await resolveDestination(signal);
    if (localPath === null || !getClientSettings().syncthingEnabled) return null;
    const target = {
      environmentId: destinationId,
      filePath: localPath,
      workspaceRoot: undefined,
      resolvedAbsolutePath: localPath,
      isDirectory: source.kind === "directory",
    };

    const qualify = ({
      children,
      ...item
    }: ContextMenuItem<FileContextMenuAction>): ContextMenuItem<SyncthingFileAction> => ({
      ...item,
      id: `syncthing:${item.id}`,
      label:
        item.id === "open"
          ? gt`Open local copy`
          : item.id === "open-with"
            ? gt`Open local copy with`
            : item.label,
      ...(children === undefined ? {} : { children: children.map(qualify) }),
    });
    const items = localMenu.buildItems(target).map(qualify);
    items.push({ id: "syncthing:copy-path", label: gt`Copy local path` });
    return {
      items,
      activate: async (action) => {
        if (!action.startsWith(prefix)) return false;
        if (!getClientSettings().syncthingEnabled) return true;
        if (action === "syncthing:copy-path") {
          try {
            await writeTextToClipboard(localPath);
          } catch {
            toastManager.add({
              type: "error",
              title: gt`Failed to copy file path to the clipboard.`,
            });
          }
          return true;
        }
        const currentPath = await resolveDestination(AbortSignal.timeout(2_000));
        if (!getClientSettings().syncthingEnabled) return true;
        if (currentPath !== localPath) {
          toastManager.add({ type: "error", title: gt`Local copy unavailable` });
          return true;
        }
        await localMenu.activate(action.slice(prefix.length) as FileContextMenuAction, target);
        return true;
      },
    };
  };
}
