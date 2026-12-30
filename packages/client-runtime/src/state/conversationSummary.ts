import type { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2CompactionRange,
  OrchestrationV2ConversationSummaryDirection,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { msg } from "gt-i18n";

import type { ThreadStructure } from "./models.ts";

const SUMMARIZABLE_RUN_STATUSES: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
]);

type SummaryProjection = Pick<OrchestrationV2ThreadProjection, "messages" | "runs">;

function userMessageRuns(projection: SummaryProjection) {
  const runsById = new Map(projection.runs.map((run) => [run.id, run]));
  return projection.messages.flatMap((message) => {
    const run = message.runId === null ? undefined : runsById.get(message.runId);
    return message.role === "user" && run !== undefined && run.status !== "rolled_back"
      ? [{ messageId: message.id, run }]
      : [];
  });
}

/**
 * User messages that "Summarize up to here" can start from: their turn is
 * still in the conversation and an earlier turn ran, as the server requires.
 */
export function conversationSummaryUpToHereMessageIds(
  projection: SummaryProjection | null | undefined,
): ReadonlySet<MessageId> {
  if (!projection) return new Set();
  let firstExecutedOrdinal = Number.POSITIVE_INFINITY;
  for (const run of projection.runs) {
    if (SUMMARIZABLE_RUN_STATUSES.has(run.status)) {
      firstExecutedOrdinal = Math.min(firstExecutedOrdinal, run.ordinal);
    }
  }
  return new Set(
    userMessageRuns(projection)
      .filter(({ run }) => run.ordinal > firstExecutedOrdinal)
      .map(({ messageId }) => messageId),
  );
}

/**
 * User messages that "Summarize from here" can rewind to: a ready checkpoint
 * marks the state after the last turn before theirs still in the conversation,
 * as the server requires.
 */
export function conversationSummaryFromHereMessageIds(
  projection:
    | (SummaryProjection & Pick<OrchestrationV2ThreadProjection, "checkpoints">)
    | null
    | undefined,
): ReadonlySet<MessageId> {
  if (!projection) return new Set();
  const readyOrdinals = new Set<number | "initial">();
  for (const checkpoint of projection.checkpoints) {
    if (checkpoint.status !== "ready") continue;
    if (checkpoint.appRunOrdinal !== null) readyOrdinals.add(checkpoint.appRunOrdinal);
    else if (checkpoint.ordinalWithinScope === 0) readyOrdinals.add("initial");
  }
  const liveOrdinals = projection.runs
    .filter((run) => run.status !== "rolled_back")
    .map((run) => run.ordinal)
    .sort((left, right) => left - right);
  const previousLiveOrdinal = (ordinal: number) => {
    let previous: number | "initial" = "initial";
    for (const candidate of liveOrdinals) {
      if (candidate >= ordinal) break;
      previous = candidate;
    }
    return previous;
  };
  return new Set(
    userMessageRuns(projection)
      .filter(
        ({ run }) =>
          SUMMARIZABLE_RUN_STATUSES.has(run.status) &&
          readyOrdinals.has(previousLiveOrdinal(run.ordinal)),
      )
      .map(({ messageId }) => messageId),
  );
}

/** Why `direction` is unavailable for a message, or null when it is offered. A `msg()` string the caller resolves. */
export function conversationSummaryUnavailableReason(input: {
  readonly direction: OrchestrationV2ConversationSummaryDirection;
  readonly messageId: MessageId;
  readonly canRewind: boolean;
  readonly fromHereMessageIds: ReadonlySet<MessageId>;
  readonly upToHereMessageIds: ReadonlySet<MessageId>;
}): string | null {
  if (input.direction === "up_to_here") {
    return input.upToHereMessageIds.has(input.messageId)
      ? null
      : msg("There is nothing before this message to summarize.");
  }
  if (!input.canRewind) return msg("This provider cannot rewind its conversation.");
  return input.fromHereMessageIds.has(input.messageId)
    ? null
    : msg("There is no checkpoint before this message.");
}

export type ConversationSummaryItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "compaction" }
> & {
  readonly range: OrchestrationV2CompactionRange;
};

/** The compaction that a conversation summary wrote, or null for any other item. */
export function conversationSummaryItem(
  item: OrchestrationV2TurnItem,
): ConversationSummaryItem | null {
  return item.type === "compaction" && item.range !== undefined
    ? { ...item, range: item.range }
    : null;
}

export interface ConversationSummaryRequest {
  readonly requestId: CommandId;
  readonly messageId: MessageId;
  readonly direction: OrchestrationV2ConversationSummaryDirection;
  /** Summary markers that existed before the request, from `conversationSummaryMarkerIds`. */
  readonly existingMarkerIds: ReadonlySet<string>;
}

type SummaryOutcomeProjection = Pick<ThreadStructure, "thread" | "messages" | "runs" | "turnItems">;

/** A summary marker the server withdrew because its rewind failed, so the summary never applied. */
export function isWithdrawnConversationSummary(item: OrchestrationV2TurnItem): boolean {
  return item.type === "compaction" && item.range !== undefined && item.status === "failed";
}

export function conversationSummaryMarkerIds(
  projection: Pick<ThreadStructure, "turnItems"> | null | undefined,
): ReadonlySet<string> {
  return new Set(
    projection?.turnItems.filter((item) => item.type === "compaction").map((item) => item.id),
  );
}

/**
 * How `request` ended: applied once its marker is in the timeline and, for
 * `from_here`, its message's run is rolled back; failed with the server's
 * reason; null while it is still running.
 */
export function conversationSummaryOutcome(
  projection: SummaryOutcomeProjection,
  request: ConversationSummaryRequest,
): { readonly type: "applied" } | { readonly type: "failed"; readonly message: string } | null {
  const summarize = projection.thread.summarize;
  if (summarize?.requestId === request.requestId && summarize.failure !== undefined) {
    return { type: "failed", message: summarize.failure };
  }
  // The server applies the summary, and requests a `from_here` rollback, under this command.
  const rollbackFailure = projection.thread.rollbackFailure;
  if (rollbackFailure?.requestId === `${request.requestId}:summary-complete`) {
    return { type: "failed", message: rollbackFailure.message };
  }
  const applied = projection.turnItems.some(
    (item) =>
      item.type === "compaction" &&
      item.range?.messageId === request.messageId &&
      !request.existingMarkerIds.has(item.id),
  );
  if (!applied) return null;
  if (request.direction === "up_to_here") return { type: "applied" };
  const runId = projection.messages.find((message) => message.id === request.messageId)?.runId;
  return projection.runs.some((run) => run.id === runId && run.status === "rolled_back")
    ? { type: "applied" }
    : null;
}
