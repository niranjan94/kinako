import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  FindingAffected,
  FindingCvssScore,
  FindingCvssVector,
  FindingCwe,
  FindingOwasp,
  FindingText,
  FindingTitle,
  OrchestrationV2Finding,
  OrchestrationV2FindingSeverity,
  OrchestrationV2FindingStatus,
} from "./orchestrationV2.ts";

/** Actions the single `security_shell` tool drives against a terminal in the engagement box. */
export const SecurityShellAction = Schema.Literals([
  "run",
  "new_terminal",
  "send_input",
  "wait",
  "list",
  "close",
]);
export type SecurityShellAction = typeof SecurityShellAction.Type;

export const SecurityShellInput = Schema.Struct({
  action: SecurityShellAction.annotate({
    description:
      'run: send a command and wait for it to finish. new_terminal: open a named terminal. send_input: send keys to a running program (e.g. "C-c", "Enter", "literal:yes"). wait: poll a terminal for more output. list: list open terminals. close: kill a terminal.',
  }),
  command: Schema.optional(
    Schema.String.annotate({ description: 'The command line, for action "run".' }),
  ),
  terminalId: Schema.optional(
    Schema.String.annotate({
      description: 'Terminal name; defaults to "main". Each terminal keeps its own shell and cwd.',
    }),
  ),
  inputs: Schema.optional(
    Schema.Array(Schema.String).annotate({
      description: 'Key tokens for action "send_input", sent in order.',
    }),
  ),
  seconds: Schema.optional(
    Schema.Number.annotate({ description: 'Seconds to poll, for action "wait".' }),
  ),
  timeoutSeconds: Schema.optional(
    Schema.Number.annotate({
      description: "How long to wait for a command to finish before returning it as still running.",
    }),
  ),
});
export type SecurityShellInput = typeof SecurityShellInput.Type;

export const SecurityShellTerminal = Schema.Struct({
  terminalId: Schema.String,
  output: Schema.String,
  exitCode: Schema.NullOr(Schema.Number),
  running: Schema.Boolean,
});
export type SecurityShellTerminal = typeof SecurityShellTerminal.Type;

export const SecurityShellResult = Schema.Struct({
  action: SecurityShellAction,
  terminal: Schema.optional(SecurityShellTerminal),
  terminals: Schema.optional(Schema.Array(Schema.String)),
});
export type SecurityShellResult = typeof SecurityShellResult.Type;

/** Actions the `security_finding` tool drives against this engagement's findings store. */
export const SecurityFindingAction = Schema.Literals(["add", "update"]);
export type SecurityFindingAction = typeof SecurityFindingAction.Type;

export const SecurityFindingInput = Schema.Struct({
  action: SecurityFindingAction.annotate({
    description:
      "add: record a new finding. update: change an existing finding by findingId (e.g. mark a false positive or add a remediation).",
  }),
  findingId: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
      description: 'The finding id, required for action "update".',
    }),
  ),
  clientRequestId: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
      description:
        "An idempotency key for an add. Retrying with the same value returns the same finding instead of a duplicate.",
    }),
  ),
  title: Schema.optional(
    FindingTitle.annotate({ description: "Short title. Required when adding a finding." }),
  ),
  severity: Schema.optional(
    OrchestrationV2FindingSeverity.annotate({
      description: "CVSS qualitative band. Required when adding a finding.",
    }),
  ),
  status: Schema.optional(
    OrchestrationV2FindingStatus.annotate({ description: 'Lifecycle status; defaults to "open".' }),
  ),
  cvssScore: Schema.optional(
    FindingCvssScore.annotate({
      description:
        "CVSS base score from 0 to 10. Setting it replaces the whole CVSS (score and vector); omit it to leave an existing CVSS unchanged on update.",
    }),
  ),
  cvssVector: Schema.optional(
    FindingCvssVector.annotate({
      description:
        "CVSS vector string, e.g. CVSS:3.1/AV:N/AC:L/... Must accompany cvssScore; sending it without cvssScore is rejected.",
    }),
  ),
  owasp: Schema.optional(
    FindingOwasp.annotate({
      description: 'OWASP category tags, e.g. ["A01:2021-Broken Access Control"].',
    }),
  ),
  cwe: Schema.optional(FindingCwe.annotate({ description: 'CWE id, e.g. "CWE-89".' })),
  description: Schema.optional(
    FindingText.annotate({ description: "What the vulnerability is. Required when adding." }),
  ),
  affected: Schema.optional(
    FindingAffected.annotate({ description: "Affected asset, endpoint, or URL." }),
  ),
  evidence: Schema.optional(
    FindingText.annotate({ description: "Reproduction steps or proof of concept." }),
  ),
  recommendation: Schema.optional(FindingText.annotate({ description: "How to remediate." })),
});
export type SecurityFindingInput = typeof SecurityFindingInput.Type;

export const SecurityFindingResult = Schema.Struct({
  action: SecurityFindingAction,
  finding: OrchestrationV2Finding,
});
export type SecurityFindingResult = typeof SecurityFindingResult.Type;

/** Actions the `security_proxy` tool drives against this engagement's intercepting proxy. */
export const SecurityProxyAction = Schema.Literals(["start", "status", "stop", "requests"]);
export type SecurityProxyAction = typeof SecurityProxyAction.Type;

export const SecurityProxyInput = Schema.Struct({
  action: SecurityProxyAction.annotate({
    description:
      "start: launch the intercepting proxy and trust its per-engagement CA inside the box. status: report whether it is running and its address. stop: stop it. requests: list the HTTP requests captured so far.",
  }),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(1000)).annotate({
      description: 'Most recent captured requests to return, for action "requests" (default 100).',
    }),
  ),
});
export type SecurityProxyInput = typeof SecurityProxyInput.Type;

export const SecurityProxyCapturedRequest = Schema.Struct({
  method: Schema.String,
  url: Schema.String,
  host: Schema.String,
  status: Schema.NullOr(Schema.Number),
  contentType: Schema.NullOr(Schema.String),
});
export type SecurityProxyCapturedRequest = typeof SecurityProxyCapturedRequest.Type;

export const SecurityProxyResult = Schema.Struct({
  action: SecurityProxyAction,
  running: Schema.Boolean,
  /** Proxy address inside the box, e.g. http://127.0.0.1:8080, to point tools and browsers at. */
  proxyUrl: Schema.optional(Schema.String),
  /** Path inside the box to the per-engagement CA certificate (public), already trusted in the box. */
  caCertPath: Schema.optional(Schema.String),
  requests: Schema.optional(Schema.Array(SecurityProxyCapturedRequest)),
});
export type SecurityProxyResult = typeof SecurityProxyResult.Type;

/** Actions the `security_browser` tool drives against a headless browser inside the box. */
export const SecurityBrowserAction = Schema.Literals(["navigate"]);
export type SecurityBrowserAction = typeof SecurityBrowserAction.Type;

export const SecurityBrowserInput = Schema.Struct({
  action: SecurityBrowserAction.annotate({
    description:
      "navigate: open a URL in a headless Chromium inside the box, routed through the intercepting proxy so its traffic is captured, and return a screenshot path and a page excerpt.",
  }),
  url: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(2_048)).annotate({
      description: 'The URL to open, required for action "navigate".',
    }),
  ),
  timeoutSeconds: Schema.optional(
    Schema.Number.annotate({ description: "How long to allow the page load before giving up." }),
  ),
});
export type SecurityBrowserInput = typeof SecurityBrowserInput.Type;

export const SecurityBrowserResult = Schema.Struct({
  action: SecurityBrowserAction,
  url: Schema.String,
  /** Path inside the box (under the engagement dir) to the captured screenshot. */
  screenshotPath: Schema.optional(Schema.String),
  /** Truncated page text/DOM excerpt, so the result stays small. */
  excerpt: Schema.optional(Schema.String),
});
export type SecurityBrowserResult = typeof SecurityBrowserResult.Type;

export class SecurityMcpFailure extends Schema.TaggedError<SecurityMcpFailure>()(
  "SecurityMcpFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      "docker_unavailable",
      "box_failed",
      "terminal_error",
      "proxy_error",
      "browser_error",
      "invalid_request",
    ]),
    message: Schema.String,
  },
) {}
