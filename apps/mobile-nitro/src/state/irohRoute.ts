import { createIrohRouteEnvironmentAtoms } from "@t3tools/client-runtime/state/irohRoute";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const irohRouteEnvironment = createIrohRouteEnvironmentAtoms(connectionAtomRuntime);
