import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";

export function createShellEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    openInEditor: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:shell:open-in-editor",
      tag: WS_METHODS.shellOpenInEditor,
    }),
    syncthingSourceFile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:workspace:syncthing-source-file",
      tag: WS_METHODS.syncthingSourceFile,
    }),
    syncthingDestinationPath: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:workspace:syncthing-destination-path",
      tag: WS_METHODS.syncthingDestinationPath,
    }),
    syncthingProjectFolders: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:workspace:syncthing-project-folders",
      tag: WS_METHODS.syncthingProjectFolders,
      staleTimeMs: 0,
    }),
  };
}
