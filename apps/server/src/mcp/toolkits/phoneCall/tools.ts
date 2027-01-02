import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  PhoneCallFields,
  VoiceAgentVariable,
  VoiceAgentVariableValue,
} from "@t3tools/contracts/phoneCalls";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PhoneCalls from "../../../phoneCalls/PhoneCalls.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const MAX_REASON_LENGTH = 1_500;

const CallUserTool = Tool.make("call_user", {
  description:
    "Phone the user when you are blocked on something only they can decide or do, or when they asked you to call. A voice agent rings them, explains `reason`, and hears their answer. Works only in threads where the user allowed calls. Returns their decision, instructions and the transcript once the call ends. The transcript is the authority. If `ended` is false, call again with `callId` to keep waiting. An unanswered call: don't ring again unless they asked. With no arguments, lists the variables the voice agent takes, without calling.",
  parameters: Schema.Struct({
    reason: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_REASON_LENGTH)).annotate({
        description:
          "Places a new call. What you need, in plain spoken words with the choices spelled out. It goes to an outside service, so leave out secrets.",
      }),
    ),
    variables: Schema.optionalKey(
      Schema.Record(Schema.String, VoiceAgentVariableValue).annotate({
        description: "With reason: values for the voice agent's variables. No secrets.",
      }),
    ),
    callId: Schema.optionalKey(
      Schema.String.annotate({ description: "Waits for a call you already placed." }),
    ),
  }),
  success: Schema.Struct({
    callId: Schema.optionalKey(Schema.String),
    ended: Schema.optionalKey(Schema.Boolean),
    outcome: PhoneCallFields.outcome,
    decision: PhoneCallFields.decision,
    instructions: PhoneCallFields.instructions,
    callBackAt: PhoneCallFields.callBackAt,
    problem: PhoneCallFields.problem,
    transcript: Schema.optionalKey(PhoneCallFields.transcript),
    voiceAgent: Schema.optionalKey(Schema.String),
    variables: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          name: VoiceAgentVariable.fields.name,
          description: VoiceAgentVariable.fields.description,
          required: VoiceAgentVariable.fields.required,
        }),
      ),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PhoneCalls.PhoneCalls,
  ],
})
  .annotate(Tool.Title, "Call the user")
  // The thread's switch is the approval. A prompt would wait for the very person being called.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessPhoneCalls);

export const PhoneCallToolkit = Toolkit.make(CallUserTool);
