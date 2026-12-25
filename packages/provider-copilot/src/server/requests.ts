import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type {
  ProviderAdapterRuntimeMode,
  ProviderApprovalDecision,
  ProviderInteractionMode,
  ProviderRequestKind,
  ProviderUserInputAnswers,
} from "@t3tools/contracts/providerPolicy";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import type {
  CopilotPermissionInvocation,
  CopilotPermissionMode,
  CopilotPermissionResult,
  CopilotUserInputRequest,
} from "./sdk.ts";

export const T3_MCP_SERVER = "t3-code";

type PromptRequest = NonNullable<CopilotPermissionInvocation["promptRequest"]>;
type SessionApproval = Omit<
  Extract<CopilotPermissionResult, { readonly kind: "approve-for-session" }>,
  "kind"
>;

export interface CopilotApproval {
  readonly requestKind: ProviderRequestKind;
  readonly prompt: string;
  readonly reason?: string | undefined;
  readonly appName?: string | undefined;
  /** What "for this session" would allow; absent when Copilot cannot remember the answer. */
  readonly forSession?: SessionApproval | undefined;
}

/** Edits-only adds a native write rule to manual mode. */
export function copilotPermissionMode(mode: ProviderAdapterRuntimeMode): CopilotPermissionMode {
  switch (mode) {
    case "full-access":
      return "allow-all";
    case "auto":
      return "assisted";
    case "auto-accept-edits":
    case "approval-required":
      return "manual";
  }
}

/** What host review checks. File contents such as a write's diff stay out of it. */
export function copilotApprovalInspection(
  invocation: Pick<
    CopilotPermissionInvocation,
    "hostAutoApprovalAllowed" | "promptRequest" | "requiresHumanApproval"
  >,
): OrchestrationV2RuntimeRequest["inspection"] {
  const { promptRequest: request } = invocation;
  const userOnly =
    invocation.requiresHumanApproval === true || invocation.hostAutoApprovalAllowed === false;
  const inspect = (
    input: Omit<Parameters<typeof ProviderAdapter.runtimeRequestInspection>[0], "userOnly">,
  ) => ProviderAdapter.runtimeRequestInspection({ ...input, userOnly });
  switch (request?.kind) {
    case "commands":
      return inspect({ toolName: request.kind, command: request.fullCommandText });
    case "write":
      return inspect({ toolName: request.kind, paths: [request.fileName] });
    case "read":
      return inspect({ toolName: request.kind, paths: [request.resolvedPath ?? request.path] });
    case "path":
      return inspect({
        toolName: request.kind,
        command: request.fullCommandText,
        paths: request.paths,
      });
    case "mcp":
      return inspect({
        toolName: `${request.serverName}/${request.toolName}`,
        toolInput: request.args,
      });
    case "url":
      return inspect({ toolName: request.kind, toolInput: request.url });
    case "memory":
      return inspect({ toolName: request.kind, toolInput: request.fact });
    case "custom-tool":
      return inspect({ toolName: request.toolName, toolInput: request.args });
    case "hook":
      return inspect({ toolName: request.toolName, toolInput: request.toolArgs });
    default:
      // Nothing here says what the request does, so no reviewer can judge it.
      return ProviderAdapter.runtimeRequestInspection({ userOnly: true });
  }
}

export const copilotAgentMode = (mode: ProviderInteractionMode) =>
  mode === "plan" ? ("plan" as const) : ("interactive" as const);

export function describeCopilotApproval(request: PromptRequest | undefined): CopilotApproval {
  switch (request?.kind) {
    case "commands":
      return {
        requestKind: "command",
        prompt: request.fullCommandText,
        reason: request.warning ?? request.requestSandboxBypassReason ?? request.intention,
        ...(request.canOfferSessionApproval && request.commandIdentifiers.length > 0
          ? {
              forSession: {
                approval: {
                  kind: "commands",
                  commandIdentifiers: request.commandIdentifiers,
                },
              },
            }
          : {}),
      };
    case "write":
      return {
        requestKind: "file-change",
        prompt: request.fileName,
        reason: request.intention,
        ...(request.canOfferSessionApproval ? { forSession: { approval: { kind: "write" } } } : {}),
      };
    case "read":
      return {
        requestKind: "file-read",
        prompt: request.path,
        reason: request.intention,
        forSession: { approval: { kind: "read" } },
      };
    case "path":
      return {
        requestKind: request.accessKind === "write" ? "file-change" : "file-read",
        prompt: [request.fullCommandText, ...request.paths]
          .filter((line) => line !== undefined)
          .join("\n"),
        reason: request.intention ?? "Outside this workspace",
      };
    case "mcp":
      return {
        requestKind: "permission",
        prompt: request.toolTitle || request.toolName,
        appName: request.serverDisplayName ?? request.serverName,
        forSession: {
          approval: { kind: "mcp", serverName: request.serverName, toolName: request.toolName },
        },
      };
    case "url":
      return { requestKind: "permission", prompt: request.url, reason: request.intention };
    case "memory":
      return { requestKind: "permission", prompt: request.fact, reason: request.reason };
    case "custom-tool":
      return {
        requestKind: "permission",
        prompt: request.toolName,
        reason: request.toolDescription,
        forSession: { approval: { kind: "custom-tool", toolName: request.toolName } },
      };
    case "hook":
      return { requestKind: "permission", prompt: request.toolName, reason: request.hookMessage };
    default:
      return { requestKind: "permission", prompt: "GitHub Copilot asks for permission" };
  }
}

export function copilotPermissionResult(
  approval: CopilotApproval,
  decision: ProviderApprovalDecision,
  feedback: string | undefined,
): CopilotPermissionResult {
  switch (decision) {
    case "accept":
      return { kind: "approve-once" };
    case "acceptForSession":
    case "acceptAlways":
      return approval.forSession === undefined
        ? { kind: "approve-once" }
        : { kind: "approve-for-session", ...approval.forSession };
    case "decline":
    case "cancel": {
      const text = feedback?.trim();
      return { kind: "reject", ...(text ? { feedback: text } : {}) };
    }
  }
}

type UserInputQuestion = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "user_input_request" }
>["questions"][number];

const QUESTION_ID = "answer";

export function copilotQuestion(request: CopilotUserInputRequest): UserInputQuestion {
  const choices = request.choices?.filter((choice) => choice.trim().length > 0) ?? [];
  return {
    id: QUESTION_ID,
    header: "Question",
    question: request.question.trim() || "GitHub Copilot needs your input",
    options: choices.map((choice) => ({ label: choice, description: choice })),
    allowCustomAnswer: choices.length === 0 || request.allowFreeform !== false,
  };
}

export function copilotQuestionAnswer(
  request: CopilotUserInputRequest,
  answers: ProviderUserInputAnswers,
): { readonly answer: string; readonly wasFreeform: boolean } {
  const value = answers[QUESTION_ID];
  const answer = (Array.isArray(value) ? value : [value])
    .filter((part) => typeof part === "string")
    .join(", ")
    .trim();
  return answer.length === 0
    ? { answer: "The user skipped this question.", wasFreeform: true }
    : { answer, wasFreeform: request.choices?.includes(answer) !== true };
}
