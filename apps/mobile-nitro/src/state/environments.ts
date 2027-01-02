import { ConnectionOnboarding } from "@t3tools/client-runtime/connection";
import { addRouteOverConnection as addRouteOverConnectionEffect } from "@t3tools/client-runtime/state/auth";
import { createEnvironmentPresentationAtoms } from "@t3tools/client-runtime/state/presentation";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createEnvironmentShellAtoms,
  createEnvironmentSnapshotAtom,
} from "@t3tools/client-runtime/state/shell";
import { createMcpFailuresAtom } from "@t3tools/client-runtime/tools-settings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { environmentCatalog } from "./environmentCatalog.ts";
import { serverEnvironment } from "./server.ts";

export { environmentCatalog };

export const environmentPresentations = createEnvironmentPresentationAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  stateAtom: environmentCatalog.stateAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

export const mcpFailuresByEnvironmentAtom = createMcpFailuresAtom(environmentPresentations);

export const environmentShell = createEnvironmentShellAtoms(connectionAtomRuntime, {
  hostAnsweredAtom: environmentCatalog.hostAnsweredAtom,
});
export const environmentSnapshotAtom = createEnvironmentSnapshotAtom(environmentShell.stateAtom);

/** Changes the address of a paired environment; its server sets its name. */
export const updateBearerConnection = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:connection:update-bearer",
  concurrency: {
    mode: "serial",
    key: (input: { readonly environmentId: EnvironmentId }) => input.environmentId,
  },
  execute: (input: { readonly environmentId: EnvironmentId; readonly httpBaseUrl: string }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.updateBearer(input)),
    ),
});

export const connectPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:connection:connect-pairing-url",
  concurrency: { mode: "singleFlight", key: (pairingUrl: string) => pairingUrl },
  execute: (pairingUrl: string) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.registerPairing({ pairingUrl })),
    ),
});

export const connectExpectedPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:connection:connect-expected-pairing-url",
  concurrency: {
    mode: "singleFlight",
    key: (input: { readonly pairingUrl: string; readonly expectedEnvironmentId: EnvironmentId }) =>
      input.pairingUrl,
  },
  execute: (input: {
    readonly pairingUrl: string;
    readonly expectedEnvironmentId: EnvironmentId;
  }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.registerPairing(input)),
    ),
});

/** Adds a route to a connected environment, which issues the pairing code itself. */
export const addRouteOverConnection = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:connection:add-route-over-connection",
  concurrency: {
    mode: "singleFlight",
    key: (input: Parameters<typeof addRouteOverConnectionEffect>[0]) =>
      JSON.stringify([input.environmentId, input.host]),
  },
  execute: addRouteOverConnectionEffect,
});

export const reachesEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:connection:reaches-environment",
  execute: (input: { readonly host: string; readonly environmentId: EnvironmentId }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.reaches(input)),
    ),
});

export const pairRouteDirectly = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:connection:pair-route-directly",
  concurrency: {
    mode: "singleFlight",
    key: (input: ConnectionOnboarding.DirectPairingInput) => input.routeId,
  },
  execute: (input: ConnectionOnboarding.DirectPairingInput) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.pairDirectly(input)),
    ),
});
