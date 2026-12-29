import type { IrohCommand } from "@t3tools/iroh/process";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as NodeURL from "node:url";

/** This binary's hidden iroh subcommand. */
export const irohCommand = Effect.gen(function* () {
  // In a bundle import.meta.url is bin.mjs; development and tests use this source module.
  const entry = NodeURL.fileURLToPath(
    new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "./bin.mjs", import.meta.url),
  );
  return {
    executable: yield* HostProcess.ExecutablePath,
    args: (yield* HostProcess.IsExecutable) ? [] : [entry],
    env: yield* HostProcess.Environment,
  } satisfies IrohCommand;
});
