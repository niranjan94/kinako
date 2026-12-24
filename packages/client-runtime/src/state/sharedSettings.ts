import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import {
  requiredScopesForServerSettingsPatch,
  type CodexMcpToolApproval,
  type ModelPreferences,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import { readCustomModelEntries, toCustomModelSetting } from "@t3tools/shared/model";
import { msg } from "gt-i18n";
import type { ProjectGroup } from "./projectGrouping.ts";
import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";

interface SettingsEnvironmentState {
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: object | null;
}

export function supportsSharedSettingsSync(environment: SettingsEnvironmentState): boolean {
  return environment.connection.phase === "connected" && environment.serverConfig !== null;
}

type ProviderInstances = Pick<ServerSettings, "providerInstances">;

/** An unconfigured default slot is named after its driver. */
function instanceDriver(
  settings: ProviderInstances,
  instanceId: ProviderInstanceId,
): ProviderDriverKind {
  const instance = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]
    : undefined;
  return instance?.driver ?? ProviderDriverKind.make(instanceId);
}

function sameInstance(
  source: ProviderInstances,
  target: ProviderInstances,
  instanceId: ProviderInstanceId,
): boolean {
  return instanceDriver(source, instanceId) === instanceDriver(target, instanceId);
}

export function instanceCustomModels(instance: ProviderInstanceConfig | undefined) {
  const config = instance?.config as { customModels?: unknown } | undefined;
  return readCustomModelEntries(config?.customModels).map(toCustomModelSetting);
}

function customModelsOf(settings: ProviderInstances, instanceId: ProviderInstanceId) {
  return instanceCustomModels(
    Object.hasOwn(settings.providerInstances, instanceId)
      ? settings.providerInstances[instanceId]
      : undefined,
  );
}

/** The model-settings part of an edit, kept to instances that run the same driver on the target. */
function modelSettingsPatchForEnvironment(
  patch: ServerSettingsPatch,
  source: ProviderInstances,
  target: ProviderInstances,
): ServerSettingsPatch {
  const matches = (change: { readonly provider: ProviderInstanceId }) =>
    sameInstance(source, target, change.provider);
  const forPreferenceProvider = <T extends { readonly provider: ProviderInstanceId }>(
    change: T,
  ) => {
    const instance = source.providerInstances[change.provider];
    return instance?.claudeHub
      ? { ...change, provider: defaultInstanceIdForDriver(instance.driver) }
      : change;
  };
  const setModelFavorites =
    patch.setModelFavorites?.map(forPreferenceProvider).filter(matches) ?? [];
  const setModelsHidden = patch.setModelsHidden?.filter(matches) ?? [];
  const setModelEffortDefaults =
    patch.setModelEffortDefaults?.map(forPreferenceProvider).filter(matches) ?? [];
  const setProviderCustomModels = patch.setProviderCustomModels?.filter(matches) ?? [];
  return {
    ...(setModelFavorites.length > 0 ? { setModelFavorites } : {}),
    ...(setModelsHidden.length > 0 ? { setModelsHidden } : {}),
    ...(setModelEffortDefaults.length > 0 ? { setModelEffortDefaults } : {}),
    ...(patch.setProviderModelOrder && matches(patch.setProviderModelOrder)
      ? { setProviderModelOrder: patch.setProviderModelOrder }
      : {}),
    ...(setProviderCustomModels.length > 0 ? { setProviderCustomModels } : {}),
  };
}

export interface ModelSettingsSnapshot extends ProviderInstances, ModelPreferences {}

/** Mirrors the source's model settings onto every target instance that runs the same driver. */
export function copyModelSettingsPatch(
  source: ModelSettingsSnapshot,
  target: ModelSettingsSnapshot,
  options: { readonly includeCustomModels: boolean },
): ServerSettingsPatch {
  const candidates = new Set<ProviderInstanceId>(
    [source, target].flatMap((settings) => [
      ...(Object.keys(settings.providerInstances) as ProviderInstanceId[]),
      ...(Object.keys(settings.providerModelPreferences) as ProviderInstanceId[]),
      ...settings.favorites.map((favorite) => favorite.provider),
    ]),
  );
  const copied = new Set([...candidates].filter((id) => sameInstance(source, target, id)));
  const providerModelPreferences = Object.fromEntries([
    ...Object.entries(target.providerModelPreferences).filter(
      ([id]) => !copied.has(id as ProviderInstanceId),
    ),
    ...Object.entries(source.providerModelPreferences).filter(([id]) =>
      copied.has(id as ProviderInstanceId),
    ),
  ]);
  const setProviderCustomModels = options.includeCustomModels
    ? [...copied].flatMap((provider) => {
        const customModels = customModelsOf(source, provider);
        return customModels.length > 0 || customModelsOf(target, provider).length > 0
          ? [{ provider, driver: instanceDriver(source, provider), customModels }]
          : [];
      })
    : [];
  return {
    favorites: [
      ...target.favorites.filter((favorite) => !copied.has(favorite.provider)),
      ...source.favorites.filter((favorite) => copied.has(favorite.provider)),
    ],
    providerModelPreferences,
    ...(setProviderCustomModels.length > 0 ? { setProviderCustomModels } : {}),
  };
}

interface ModelSettingsSyncConfig {
  readonly settings: ServerSettings;
  readonly environment: { readonly capabilities: { readonly modelSettingsSync?: boolean } };
}

export function supportsModelSettingsSync(serverConfig: ModelSettingsSyncConfig): boolean {
  return serverConfig.environment.capabilities.modelSettingsSync === true;
}

/** Which connected environments receive a model-settings edit, and the part of it each one gets. */
export function planModelSettingsSync<
  Target extends {
    readonly environmentId: EnvironmentId;
    readonly serverConfig: ModelSettingsSyncConfig | null;
  },
>(input: {
  readonly sourceEnvironmentId: EnvironmentId;
  readonly source: ProviderInstances;
  readonly patch: ServerSettingsPatch;
  readonly connectedTargets: ReadonlyArray<Target>;
  readonly mayWrite: (environmentId: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
}): Array<{
  readonly target: Target & { readonly serverConfig: ModelSettingsSyncConfig };
  readonly patch: ServerSettingsPatch;
}> {
  return input.connectedTargets.flatMap((target) => {
    const { environmentId, serverConfig } = target;
    if (
      environmentId === input.sourceEnvironmentId ||
      serverConfig === null ||
      !supportsModelSettingsSync(serverConfig)
    ) {
      return [];
    }
    const patch = modelSettingsPatchForEnvironment(
      input.patch,
      input.source,
      serverConfig.settings,
    );
    if (
      Object.keys(patch).length === 0 ||
      !requiredScopesForServerSettingsPatch(patch).every((scope) =>
        input.mayWrite(environmentId, scope),
      )
    ) {
      return [];
    }
    return [{ target: { ...target, serverConfig }, patch }];
  });
}

/** Connecting, or connected with its server config still arriving. */
export function isServerConfigPending(environment: SettingsEnvironmentState): boolean {
  return (
    environment.connection.phase === "connecting" ||
    (environment.connection.phase === "connected" && environment.serverConfig === null)
  );
}

/** Settings should say Loading, not "connect an environment": none is ready, but one is on its way. */
export function isSettingsConfigPending(environments: Iterable<SettingsEnvironmentState>): boolean {
  let pending = false;
  for (const environment of environments) {
    if (supportsSharedSettingsSync(environment)) return false;
    pending ||= isServerConfigPending(environment);
  }
  return pending;
}

/** Like `isSettingsConfigPending`, over the selected environments; a selected project waits only for its own. */
export function isSettingsScopeConfigPending(
  environments: Iterable<readonly [EnvironmentId, SettingsEnvironmentState]>,
  scope: {
    readonly selectedIds: ReadonlySet<EnvironmentId> | null;
    readonly selectedProjectKey: string | null;
    readonly projectGroups: readonly ProjectGroup[];
  },
): boolean {
  const members =
    scope.selectedProjectKey === null
      ? null
      : (scope.projectGroups.find((group) => group.key === scope.selectedProjectKey)?.members ??
        []);
  const inScope: SettingsEnvironmentState[] = [];
  for (const [environmentId, environment] of environments) {
    if (scope.selectedIds !== null && !scope.selectedIds.has(environmentId)) continue;
    if (
      members !== null &&
      !members.some((member) => member.project.environmentId === environmentId)
    ) {
      continue;
    }
    inScope.push(environment);
  }
  return isSettingsConfigPending(inScope);
}

export const T3_TOOLS_TITLE = msg("T3 Code tools");
export const alwaysAllowedCount = (count: number) => msg`${{ count }} always allowed`;

export function projectToolApprovals(
  targets: readonly {
    readonly environment: { readonly environmentId: EnvironmentId; readonly label: string };
    readonly projectId: ProjectId | null;
    readonly settings: ServerSettings;
  }[],
  groups: readonly ProjectGroup[],
) {
  return targets.flatMap(({ environment, projectId, settings }) =>
    settings.codexMcpToolApprovals
      .filter((approval) => projectId === null || approval.projectId === projectId)
      .map((approval) => {
        const group = groups.find(({ members }) =>
          members.some(
            ({ project }) =>
              project.environmentId === environment.environmentId &&
              project.id === approval.projectId,
          ),
        );
        const local = group?.members.filter(
          ({ project }) => project.environmentId === environment.environmentId,
        );
        const checkout =
          local && local.length > 1
            ? local.find(({ project }) => project.id === approval.projectId)?.project.workspaceRoot
            : group?.label;
        const provider =
          settings.providerInstances[approval.instanceId]?.displayName ??
          (approval.instanceId === "codex" ? "Codex" : approval.instanceId);
        return {
          approval,
          environmentId: environment.environmentId,
          detail: [checkout ?? approval.projectId, provider, environment.label].join(" · "),
        };
      }),
  );
}

// Only revoke grants the user could see, even if another device saves one during the reset.
export function revokeToolApprovalWrites(
  entries: readonly {
    readonly environmentId: EnvironmentId;
    readonly approval: CodexMcpToolApproval;
  }[],
) {
  const byEnvironment = new Map<EnvironmentId, CodexMcpToolApproval[]>();
  for (const { environmentId, approval } of entries) {
    const approvals = byEnvironment.get(environmentId) ?? [];
    approvals.push(approval);
    byEnvironment.set(environmentId, approvals);
  }
  return Array.from(byEnvironment, ([environmentId, approvals]) => ({
    environmentId,
    patch: { revokeCodexMcpToolApprovals: approvals },
  }));
}
