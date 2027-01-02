import { useAtomValue } from "@effect/atom-react";
import {
  createPhoneCallActions,
  startPhoneCallSync as startSync,
} from "@t3tools/client-runtime/phone-call-actions";
import { phoneCallMachines, sharedPhoneCallSettings } from "@t3tools/client-runtime/phone-calls";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "./presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope } from "./session";

const readMachines = () =>
  phoneCallMachines(
    appAtomRegistry.get(environmentServerConfigsAtom),
    appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom),
  );

export const phoneCallActions = createPhoneCallActions({
  registry: appAtomRegistry,
  commands: serverEnvironment,
  machines: readMachines,
  now: () => Date.now(),
});

export const startPhoneCallSync = () =>
  startSync({
    registry: appAtomRegistry,
    updateSettings: serverEnvironment.updateSettings,
    configsAtom: environmentServerConfigsAtom,
    connectedIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
    // A session still loading its grants is left to the server to authorize.
    mayWrite: (environmentId, scope) =>
      appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId))._tag === "Initial" ||
      readEnvironmentScope(environmentId, scope),
  });

/** Connected machines that support calls, and the one set of voice agents they share. */
export function usePhoneCallSettings() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const connected = useAtomValue(environmentSummaries.connectedEnvironmentIdsAtom);
  const machines = phoneCallMachines(configs, connected);
  return { machines, shared: sharedPhoneCallSettings(machines) };
}
