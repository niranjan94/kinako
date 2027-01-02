import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { PhoneCall, PhoneCallError } from "@t3tools/contracts/phoneCalls";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import * as PhoneCalls from "../../../phoneCalls/PhoneCalls.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { MAX_WAIT_TIMEOUT_MS } from "../../threadAccess.ts";
import { PhoneCallToolkit } from "./tools.ts";

const WAIT = Duration.millis(MAX_WAIT_TIMEOUT_MS);

const toFailure = (error: PhoneCallError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "unavailable"
        ? "orchestration_error"
        : error.reason === "not-allowed"
          ? "capability_denied"
          : "invalid_request",
    message: error.message,
  });

const toResult = ({
  callId,
  state,
  outcome,
  decision,
  instructions,
  callBackAt,
  problem,
  transcript,
}: PhoneCall) => ({
  callId,
  ended: state === "ended",
  ...(outcome === undefined ? {} : { outcome }),
  ...(decision === undefined ? {} : { decision }),
  ...(instructions === undefined ? {} : { instructions }),
  ...(callBackAt === undefined ? {} : { callBackAt }),
  ...(problem === undefined ? {} : { problem }),
  transcript,
});

const handlers = {
  call_user: McpToolAccess.actsAsCaller(
    Effect.fn("PhoneCallToolkit.callUser")(function* ({ reason, variables, callId }) {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const {
        thread: { threadId },
      } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
      const calls = yield* PhoneCalls.PhoneCalls;
      if (reason !== undefined && callId !== undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Pass either reason, to place a call, or callId, to wait for one.",
        });
      }
      if (callId !== undefined) {
        return toResult(
          yield* calls.follow({ threadId, callId, wait: WAIT }).pipe(Effect.mapError(toFailure)),
        );
      }
      if (reason === undefined) {
        return yield* calls.describe(threadId).pipe(Effect.mapError(toFailure));
      }
      const placed = yield* calls
        .callForAgent({ threadId, reason, variables: variables ?? {} })
        .pipe(Effect.mapError(toFailure));
      // The phone is ringing, so a failed look must still hand back the call to wait for.
      return toResult(
        yield* calls
          .follow({ threadId, callId: placed.callId, wait: WAIT })
          .pipe(Effect.orElseSucceed(() => placed)),
      );
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof PhoneCallToolkit.tools>;

export const layer = McpToolAccess.toLayer(PhoneCallToolkit, handlers);
