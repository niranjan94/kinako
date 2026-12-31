import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  SecurityBrowserInput,
  SecurityBrowserResult,
  SecurityFindingInput,
  SecurityFindingResult,
  SecurityMcpFailure,
  SecurityProxyInput,
  SecurityProxyResult,
  SecurityShellInput,
  SecurityShellResult,
} from "@t3tools/contracts/securityMcp";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ProjectService from "../../../project/ProjectService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as BoxManager from "../../../security/BoxManager.ts";
import * as BoxProxy from "../../../security/BoxProxy.ts";
import * as BoxTerminals from "../../../security/BoxTerminals.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const SecurityToolFailure = Schema.Union([SecurityMcpFailure, OrchestratorMcpFailure]);

const SecurityShellTool = Tool.make("security_shell", {
  description:
    'Run commands in this engagement\'s sandboxed Kali box, the only place a security engagement executes. Terminals are persistent and named: `run` a command and wait, open a `new_terminal`, `send_input` (keys like "C-c") to a running program, `wait` for more output, `list` terminals, or `close` one. Clone and test targets inside the box.',
  parameters: SecurityShellInput,
  success: SecurityShellResult,
  failure: SecurityToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    BoxManager.BoxManager,
    BoxTerminals.BoxTerminals,
  ],
})
  .annotate(Tool.Title, "Run a command in the security box")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.securityEngagementsOnly);

const SecurityFindingTool = Tool.make("security_finding", {
  description:
    "Record or update a vulnerability in this engagement's findings panel. `add` a new finding (title, severity, description, and optional CVSS/OWASP/CWE/evidence/recommendation), or `update` an existing one by findingId (for example to mark a false positive or attach a fix).",
  parameters: SecurityFindingInput,
  success: SecurityFindingResult,
  failure: SecurityToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Title, "Record a security finding")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.securityEngagementsOnly);

const SecurityProxyTool = Tool.make("security_proxy", {
  description:
    "Run this engagement's intercepting HTTPS proxy inside the box. `start` it (it mints and trusts a per-engagement CA so TLS traffic can be inspected), check `status`, `stop` it, or list the `requests` captured so far. Point a tool at the returned proxy URL (for example `curl -x`) to capture its traffic.",
  parameters: SecurityProxyInput,
  success: SecurityProxyResult,
  failure: SecurityToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    BoxManager.BoxManager,
    BoxProxy.BoxProxy,
  ],
})
  .annotate(Tool.Title, "Run the engagement proxy")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.securityEngagementsOnly);

const SecurityBrowserTool = Tool.make("security_browser", {
  description:
    "Drive a headless browser inside the box. `navigate` to a URL and it opens in Chromium routed through this engagement's intercepting proxy, so the page's requests are captured, returning a screenshot path and a page excerpt. The proxy is started automatically.",
  parameters: SecurityBrowserInput,
  success: SecurityBrowserResult,
  failure: SecurityToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    BoxManager.BoxManager,
    BoxProxy.BoxProxy,
  ],
})
  .annotate(Tool.Title, "Browse through the engagement proxy")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.securityEngagementsOnly);

export const SecurityToolkit = Toolkit.make(
  SecurityShellTool,
  SecurityFindingTool,
  SecurityProxyTool,
  SecurityBrowserTool,
);
