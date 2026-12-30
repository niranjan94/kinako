import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { planModelSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";

import { appAtomRegistry } from "./registry.ts";
import { environmentSession, readEnvironmentScope, serverEnvironment } from "./server.ts";
import { connectedEnvironmentIdsAtom, environmentServerConfigsAtom } from "./threadList.ts";

/** Sends a model-settings edit to other connected environments whose instance runs the same driver. */
export function syncModelSettings(
  sourceEnvironmentId: EnvironmentId,
  patch: ServerSettingsPatch,
): void {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const source = configs.get(sourceEnvironmentId)?.settings;
  if (source === undefined) return;
  const plan = planModelSettingsSync({
    sourceEnvironmentId,
    source,
    patch,
    connectedTargets: appAtomRegistry.get(connectedEnvironmentIdsAtom).map((environmentId) => ({
      environmentId,
      serverConfig: configs.get(environmentId) ?? null,
    })),
    // Like shared settings, a session still loading its grants is left to the server to authorize.
    mayWrite: (environmentId, scope) =>
      appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId))._tag === "Initial" ||
      readEnvironmentScope(environmentId, scope),
  });
  for (const { target, patch: targetPatch } of plan) {
    void runAtomCommand(appAtomRegistry, serverEnvironment.updateSettings, {
      environmentId: target.environmentId,
      input: {
        patch: {
          ...targetPatch,
          // A first write claims the list, as the picker's own does.
          ...(target.serverConfig.settings.favorites === null
            ? { migrateModelPreferences: { favorites: [] } }
            : {}),
        },
      },
    });
  }
}
