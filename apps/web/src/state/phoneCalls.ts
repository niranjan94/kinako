import { useAtomValue } from "@effect/atom-react";
import {
  createPhoneCallActions,
  startPhoneCallSync as startSync,
} from "@t3tools/client-runtime/phone-call-actions";
import { phoneCallMachines, sharedPhoneCallSettings } from "@t3tools/client-runtime/phone-calls";
import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "./presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope } from "./session";

const readMachines = () =>
  phoneCallMachines(
    appAtomRegistry.get(environmentServerConfigsAtom),
    appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom),
  );

// A session still loading its grants is left to the server to authorize.
const mayWrite = (environmentId: EnvironmentId, scope: AuthEnvironmentScope) =>
  appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId))._tag === "Initial" ||
  readEnvironmentScope(environmentId, scope);

export const phoneCallActions = createPhoneCallActions({
  registry: appAtomRegistry,
  commands: serverEnvironment,
  machines: readMachines,
  mayWrite,
  now: () => Date.now(),
});

export const startPhoneCallSync = () =>
  startSync({
    registry: appAtomRegistry,
    updateSettings: serverEnvironment.updateSettings,
    configsAtom: environmentServerConfigsAtom,
    connectedIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
    mayWrite,
  });

/** Connected machines that support calls, and the one set of voice agents they share. */
export function usePhoneCallSettings() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const connected = useAtomValue(environmentSummaries.connectedEnvironmentIdsAtom);
  const machines = phoneCallMachines(configs, connected);
  return { machines, shared: sharedPhoneCallSettings(machines) };
}
