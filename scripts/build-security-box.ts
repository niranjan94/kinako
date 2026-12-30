#!/usr/bin/env node
// Builds the security engagement box image ahead of time, so the first `security_shell` call does
// not pay for the slow Kali toolkit build. BoxManager builds it lazily too; this is the dev/CI path.
// oxlint-disable effecttsgo/node-builtin-import -- a standalone build script, run outside the Effect runtime.

import * as NodeChildProcess from "node:child_process";
import {
  SECURITY_BOX_CONTEXT_DIR,
  SECURITY_BOX_IMAGE,
} from "../apps/server/src/security/BoxManager.ts";

const result = NodeChildProcess.spawnSync(
  "docker",
  ["build", "-t", SECURITY_BOX_IMAGE, SECURITY_BOX_CONTEXT_DIR],
  { stdio: "inherit" },
);

if (result.error) {
  process.stderr.write(`Failed to run docker: ${result.error.message}\n`);
  process.exit(1);
}
process.exit(result.status ?? 1);
