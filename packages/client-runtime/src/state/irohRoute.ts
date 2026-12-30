import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createIrohRouteEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const concurrency = {
    mode: "singleFlight" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    status: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:iroh-route:status",
      tag: WS_METHODS.irohRouteSubscribeStatus,
      idleTtlMs: 0,
    }),
    configure: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:iroh-route:configure",
      tag: WS_METHODS.irohRouteConfigure,
      concurrency,
    }),
    setDevice: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:iroh-route:set-device",
      tag: WS_METHODS.irohRouteSetDevice,
      concurrency,
    }),
    rotate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:iroh-route:rotate",
      tag: WS_METHODS.irohRouteRotate,
      concurrency,
    }),
  };
}
