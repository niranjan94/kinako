import { useAtomValue } from "@effect/atom-react";
import {
  createPhoneCallActions,
  startPhoneCallSync as startSync,
} from "@t3tools/client-runtime/phone-call-actions";
import { phoneCallMachines, sharedPhoneCallSettings } from "@t3tools/client-runtime/phone-calls";
import { AuthSettingsWriteScope, type AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "./presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "./session";

/** Connected machines that support calls, those this app may change first. */
const machinesAtom = Atom.make((get) => {
  const changeable = (environmentId: EnvironmentId) =>
    sessionHasScope(
      get(environmentSession.sessionStateAtom(environmentId)),
      AuthSettingsWriteScope,
    );
  return [
    ...phoneCallMachines(
      get(environmentServerConfigsAtom),
      get(environmentSummaries.connectedEnvironmentIdsAtom),
    ),
  ].sort((a, b) => Number(changeable(b.environmentId)) - Number(changeable(a.environmentId)));
});

// A session still loading its grants is left to the server to authorize.
const mayWrite = (environmentId: EnvironmentId, scope: AuthEnvironmentScope) =>
  appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId))._tag === "Initial" ||
  readEnvironmentScope(environmentId, scope);

export const phoneCallActions = createPhoneCallActions({
  registry: appAtomRegistry,
  commands: serverEnvironment,
  machines: () => appAtomRegistry.get(machinesAtom),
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
  const machines = useAtomValue(machinesAtom);
  return { machines, shared: sharedPhoneCallSettings(machines) };
}
