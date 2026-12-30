import * as Dialog from "../components/ui/Dialog";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import { Discovery } from "@t3tools/client-runtime/relay";
import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { getMessages, useMessages, msg, type Msg, type M } from "gt-react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { hasCloudPublicConfig } from "../features/cloud/publicConfig";

import { useConnectionController } from "../features/connection/useConnectionController";
import { useRetryEnvironment } from "../features/connection/useRetryEnvironment";
import { environmentPresentations } from "./presentation";
import { useWorkspaceConnectionState, useWorkspaceEnvironments } from "./workspace";
import type { SavedRemoteConnection } from "../lib/connection";
import { appAtomRegistry } from "./atom-registry";
import type { ConnectedEnvironmentSummary, EnvironmentRuntimeState } from "./remote-runtime-types";
import { environmentSession, useEnvironmentScope } from "./session";
import { environmentCatalog } from "../connection/catalog";
import {
  createRemoteEnvironmentProjectionAtoms,
  createSavedEnvironmentLabelsAtom,
} from "./remote-environment-projections";
import { serverEnvironment } from "./server";
import { relayEnvironmentDiscovery } from "./relay";
import {
  addRouteOverConnection,
  connectPairingUrl as connectPairingUrlCommand,
} from "../connection/onboarding";
import { openAccount as openAccountSheet } from "../features/layout/account-presentation";

const RELAY_REMOVAL_ACCOUNT_NOTE: Record<Discovery.RelayEnvironmentRegistration, string | Msg> = {
  registered: msg`It stays on your ${{ connect: "T3 Connect" }} account and keeps its host space. Deregister it under ${{ account: "T3 Account" }} → ${{ connect: "T3 Connect" }} to free it.`,
  unregistered: msg`It's no longer on your ${{ connect: "T3 Connect" }} account.`,
  unknown: msg`This doesn't change your ${{ connect: "T3 Connect" }} account. To deregister it there, use ${{ account: "T3 Account" }} → ${{ connect: "T3 Connect" }}.`,
};

const connectionPairingUrlAtom = Atom.make("").pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:connection-pairing-url"),
);

type PendingConnectionError = string | { readonly resolve: (m: M) => string } | null;
const pendingConnectionErrorAtom = Atom.make<PendingConnectionError>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:pending-connection-error"),
);

export function setPendingConnectionError(message: PendingConnectionError): void {
  appAtomRegistry.set(pendingConnectionErrorAtom, message);
}

export interface PairingOutcome {
  readonly ok: boolean;
  /** Shown beside the pairing form; null when the failure got its own dialog. */
  readonly error: string | null;
}

/** Pairs with the environment behind a pairing link and saves it. */
export async function pairEnvironment(
  pairingUrl: string,
  expectedEnvironmentId?: EnvironmentId,
): Promise<PairingOutcome> {
  const m = await getMessages();
  const result = await runAtomCommand(
    appAtomRegistry,
    connectPairingUrlCommand,
    { pairingUrl, ...(expectedEnvironmentId === undefined ? {} : { expectedEnvironmentId }) },
    { reportFailure: false },
  );
  if (AsyncResult.isSuccess(result)) {
    appAtomRegistry.set(connectionPairingUrlAtom, "");
    return { ok: true, error: null };
  }
  return pairingFailure(Cause.squash(result.cause), m);
}

/** Adds a route at `host` to a connected environment, which issues the pairing code itself. */
export async function addRouteWithoutCode(
  environmentId: EnvironmentId,
  host: string,
): Promise<PairingOutcome> {
  const session = AsyncResult.getOrElse(
    appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
    () => null,
  );
  const result = await runAtomCommand(
    appAtomRegistry,
    addRouteOverConnection,
    {
      environmentId,
      host,
      grantedScopes: session?.authenticated ? (session.permissions ?? session.scopes ?? []) : [],
    },
    { reportFailure: false },
  );
  return AsyncResult.isSuccess(result)
    ? { ok: true, error: null }
    : pairingFailure(Cause.squash(result.cause), await getMessages());
}

function pairingFailure(error: unknown, m: M): PairingOutcome {
  const message = errorDisplayMessage(error, m) ?? m(msg("Failed to pair with the environment."));
  if (
    error !== null &&
    typeof error === "object" &&
    "reason" in error &&
    error.reason === "unsupported"
  ) {
    Dialog.alert(m(msg("Client not supported")), message);
    return { ok: false, error: null };
  }
  return { ok: false, error: message };
}

const remoteEnvironmentProjections = createRemoteEnvironmentProjectionAtoms({
  presentationAtom: environmentPresentations.presentationAtom,
  preparedConnectionAtom: environmentSession.preparedConnectionValueAtom,
  serverConfigAtom: serverEnvironment.configValueAtom,
});

export const environmentConnectedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(remoteEnvironmentProjections.runtimeStateAtom(environmentId))?.connectionState ===
      "connected",
  ).pipe(Atom.withLabel(`mobile:environment-connected:${environmentId}`)),
);

const NOT_CONNECTED_ATOM = Atom.make(false).pipe(Atom.withLabel("mobile:not-connected"));

/** Whether `addRouteWithoutCode` can reach the environment and has it issue a code. */
export function useCanAddRouteWithoutCode(environmentId: EnvironmentId | null): boolean {
  const connected = useAtomValue(
    environmentId === null ? NOT_CONNECTED_ATOM : environmentConnectedAtom(environmentId),
  );
  return useEnvironmentScope(environmentId, AuthAccessWriteScope) && connected;
}

const EMPTY_SAVED_CONNECTION_ATOM = Atom.make<SavedRemoteConnection | null>(null).pipe(
  Atom.withLabel("mobile:saved-connection:empty"),
);

const EMPTY_RUNTIME_STATE_ATOM = Atom.make<EnvironmentRuntimeState | null>(null).pipe(
  Atom.withLabel("mobile:environment-runtime-state:empty"),
);

export const savedEnvironmentLabelsAtom = createSavedEnvironmentLabelsAtom(
  environmentCatalog.catalogValueAtom,
);

export function useSavedEnvironmentLabels(): ReadonlyMap<EnvironmentId, string> {
  return useAtomValue(savedEnvironmentLabelsAtom);
}

export const savedConnectionsByIdAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  return Object.fromEntries(
    [...catalog.entries.keys()].flatMap((environmentId) => {
      const connection = get(remoteEnvironmentProjections.savedConnectionAtom(environmentId));
      return connection === null ? [] : [[environmentId, connection]];
    }),
  ) as Record<EnvironmentId, SavedRemoteConnection>;
}).pipe(Atom.withLabel("mobile:saved-connections-by-id"));

export function useSavedRemoteConnections() {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const savedConnectionsById = useAtomValue(savedConnectionsByIdAtom);

  return {
    isLoadingSavedConnection: !catalog.isReady,
    savedConnectionsById,
  };
}

export function useSavedRemoteConnection(
  environmentId: EnvironmentId | null,
): SavedRemoteConnection | null {
  return useAtomValue(
    environmentId === null
      ? EMPTY_SAVED_CONNECTION_ATOM
      : remoteEnvironmentProjections.savedConnectionAtom(environmentId),
  );
}

export function useRemoteEnvironmentRuntime(
  environmentId: EnvironmentId | null,
): EnvironmentRuntimeState | null {
  return useAtomValue(
    environmentId === null
      ? EMPTY_RUNTIME_STATE_ATOM
      : remoteEnvironmentProjections.runtimeStateAtom(environmentId),
  );
}

export function useRemoteConnectionStatus() {
  const state = useWorkspaceConnectionState();
  const connectedEnvironments: ReadonlyArray<ConnectedEnvironmentSummary> =
    useWorkspaceEnvironments();
  const pending = useAtomValue(pendingConnectionErrorAtom);
  const m = useMessages();
  const pendingConnectionError = typeof pending === "string" ? pending : pending?.resolve(m);

  return {
    connectedEnvironments,
    connectionState: state.connectionState,
    connectionError: pendingConnectionError ?? state.connectionError,
  };
}

export function useRemoteConnections() {
  const m = useMessages();
  const controller = useConnectionController();
  const connectionPairingUrl = useAtomValue(connectionPairingUrlAtom);
  const { connectedEnvironments, connectionError, connectionState } = useRemoteConnectionStatus();

  const onChangeConnectionPairingUrl = (pairingUrl: string) => {
    appAtomRegistry.set(connectionPairingUrlAtom, pairingUrl);
  };

  const onConnectPress = (pairingUrl?: string, expectedEnvironmentId?: EnvironmentId) =>
    pairEnvironment(pairingUrl ?? connectionPairingUrl, expectedEnvironmentId);

  const onReconnectEnvironment = useRetryEnvironment();
  const onSetEnvironmentEnabled = (environmentId: EnvironmentId, enabled: boolean) =>
    controller.setEnvironmentEnabled(environmentId, enabled);
  const onSetEnvironmentPinned = (environmentId: EnvironmentId, pinned: boolean) =>
    controller.setEnvironmentPinned(environmentId, pinned);
  const onUpdateEnvironment = (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => controller.updateEnvironment(environmentId, updates);

  const onRemoveEnvironmentPress = (environmentId: EnvironmentId, onRemoved?: () => void) => {
    const environment = connectedEnvironments.find(
      (candidate) => candidate.environmentId === environmentId,
    );
    if (!environment) {
      return;
    }
    const remove = {
      text: m(msg("Remove")),
      style: "destructive",
      onPress: () => {
        void controller.removeEnvironment(environmentId).then((result) => {
          if (result._tag === "Success") onRemoved?.();
        });
      },
    } as const;
    if (environment.isRelayManaged) {
      const registration = Discovery.relayEnvironmentRegistration(
        appAtomRegistry.get(relayEnvironmentDiscovery.stateValueAtom),
        environmentId,
      );
      const openAccount = {
        text: m(msg`Open ${{ account: "T3 Account" }}`),
        onPress: openAccountSheet,
      };
      const cancel = { text: m(msg("Cancel")), style: "cancel" } as const;
      Dialog.alert(
        m(msg("Remove from this device?")),
        `${m(
          msg`Forget ${{ name: environment.environmentLabel }} and its cached threads on this device.`,
        )}\n\n${m(RELAY_REMOVAL_ACCOUNT_NOTE[registration])}`,
        registration === "unregistered" || !hasCloudPublicConfig()
          ? [cancel, remove]
          : [cancel, openAccount, remove],
      );
      return;
    }
    Dialog.alert(
      m(msg("Remove from this device?")),
      m(
        msg`Forget ${{ name: environment.environmentLabel }} and its cached threads on this device. Switch it off instead to keep it saved.`,
      ),
      [{ text: m(msg("Cancel")), style: "cancel" }, remove],
    );
  };

  return {
    connectionPairingUrl,
    connectionState,
    connectionError,
    connectedEnvironments,
    connectedEnvironmentCount: connectedEnvironments.length,
    onChangeConnectionPairingUrl,
    onConnectPress,
    onReconnectEnvironment,
    onSetEnvironmentEnabled,
    onSetEnvironmentPinned,
    onUpdateEnvironment,
    onRemoveEnvironmentPress,
  };
}
