import { useAtomValue } from "@effect/atom-react";
import {
  createPhoneCallActions,
  startPhoneCallSync as startSync,
} from "@t3tools/client-runtime/phone-call-actions";
import { phoneCallMachines, sharedPhoneCallSettings } from "@t3tools/client-runtime/phone-calls";
import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { appAtomRegistry } from "./atom-registry";
import { connectedEnvironmentIdsAtom } from "./presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope } from "./session";

// A session still loading its grants is left to the server to authorize.
const mayWrite = (environmentId: EnvironmentId, scope: AuthEnvironmentScope) =>
  appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId))._tag === "Initial" ||
  readEnvironmentScope(environmentId, scope);

export const phoneCallActions = createPhoneCallActions({
  registry: appAtomRegistry,
  commands: serverEnvironment,
  machines: () =>
    phoneCallMachines(
      appAtomRegistry.get(environmentServerConfigsAtom),
      appAtomRegistry.get(connectedEnvironmentIdsAtom),
    ),
  mayWrite,
  now: () => Date.now(),
});

export const startPhoneCallSync = () =>
  startSync({
    registry: appAtomRegistry,
    updateSettings: serverEnvironment.updateSettings,
    configsAtom: environmentServerConfigsAtom,
    connectedIdsAtom: connectedEnvironmentIdsAtom,
    mayWrite,
  });

/** Connected machines that support calls, and the one set of voice agents they share. */
export function usePhoneCallSettings() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const connected = useAtomValue(connectedEnvironmentIdsAtom);
  const machines = phoneCallMachines(configs, connected);
  return { machines, shared: sharedPhoneCallSettings(machines) };
}
