import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type ConversationSummaryRequest,
  conversationSummaryFromHereMessageIds,
  conversationSummaryMarkerIds,
  conversationSummaryOutcome,
  conversationSummaryUnavailableReason,
  conversationSummaryUpToHereMessageIds,
} from "@t3tools/client-runtime/state/conversationSummary";
import {
  type AtomCommandResult,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, type MessageId, type TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2ConversationSummaryDirection,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { msg } from "gt-i18n";
import { createContext, useCallback, useEffect, useMemo, useState } from "react";

import { m as mNow } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import { readComposerDraft, waitForComposerDraftsLoaded } from "../../state/composerDrafts.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads.ts";
import { prompt, showAlert } from "../../ui/uikit.ts";
import { queueComposerDraft } from "./Composer.tsx";

/** What the timeline needs to offer and show conversation summaries. */
export interface ConversationSummaryControls {
  readonly summarize: (
    messageId: MessageId,
    direction: OrchestrationV2ConversationSummaryDirection,
  ) => void;
  readonly restore: (turnItemId: TurnItemId) => void;
  /** Why a direction is unavailable for a message, or null when it is offered. A `msg()` string the caller resolves. */
  readonly unavailableReason: (
    messageId: MessageId,
    direction: OrchestrationV2ConversationSummaryDirection,
  ) => string | null;
  readonly activeProviderThreadId: string | null;
  readonly busy: boolean;
}

/** Null where the timeline cannot change the thread. Apart from TimelineContext, so a run starting redraws only these controls. */
export const ConversationSummaryContext = createContext<ConversationSummaryControls | null>(null);

export const CONVERSATION_SUMMARY_TITLES: Record<
  OrchestrationV2ConversationSummaryDirection,
  string
> = {
  from_here: msg("Summarize from here"),
  up_to_here: msg("Summarize up to here"),
};

function alertFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag === "Success") return;
  void showAlert(
    title,
    errorDisplayMessage(squashAtomCommandFailure(result), mNow) ?? mNow(msg("Please try again.")),
  );
}

/** Puts a rewound message's prompt after whatever the composer holds now. */
async function returnPromptToComposer(
  threadRef: ScopedThreadRef,
  message: OrchestrationV2ThreadProjection["messages"][number],
) {
  await waitForComposerDraftsLoaded().catch(() => undefined);
  const existing = readComposerDraft(`${threadRef.environmentId}:${threadRef.threadId}`).text;
  // A repeated outcome must not add the prompt a second time.
  if (message.text !== "" && !`\n\n${existing}`.endsWith(`\n\n${message.text}`)) {
    queueComposerDraft(
      threadRef,
      existing === "" ? message.text : `${existing}\n\n${message.text}`,
      "append",
    );
  }
  if (message.attachments.length > 0) {
    void showAlert(
      mNow(msg("Attachments not restored")),
      mNow(msg("The prompt is back in the composer. Attach its files again before sending.")),
    );
  }
}

/**
 * apps/mobile's useConversationSummary. The outcome comes from the thread's own state, so a
 * summary started here finishes even if the request outlives this screen's wait, and other
 * devices see the same result.
 */
export function useConversationSummary(input: {
  readonly threadRef: ScopedThreadRef;
  readonly enabled: boolean;
  readonly threadBusy: boolean;
}): ConversationSummaryControls | null {
  const { threadRef } = input;
  const { environmentId, threadId } = threadRef;
  const projection =
    useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef))?.projection ?? null;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const [pending, setPending] = useState<ConversationSummaryRequest | null>(null);

  const messages = projection?.messages;
  const runs = projection?.runs;
  const checkpoints = projection?.checkpoints;
  const upToHereMessageIds = useMemo(
    () =>
      conversationSummaryUpToHereMessageIds(
        messages === undefined || runs === undefined ? null : { messages, runs },
      ),
    [messages, runs],
  );
  const fromHereMessageIds = useMemo(
    () =>
      conversationSummaryFromHereMessageIds(
        messages === undefined || runs === undefined || checkpoints === undefined
          ? null
          : { messages, runs, checkpoints },
      ),
    [checkpoints, messages, runs],
  );
  const instanceId = projection?.thread.modelSelection.instanceId;
  const canRewind =
    providers?.find((candidate) => candidate.instanceId === instanceId)
      ?.supportsConversationRollback !== false;
  const summarizing =
    projection?.thread.summarize != null && projection.thread.summarize.failure === undefined;

  // Shows the outcome and restores the draft once the server reports it.
  useEffect(() => {
    if (pending === null || projection === null) return;
    const outcome = conversationSummaryOutcome(projection, pending);
    if (outcome === null) return;
    // oxlint-disable-next-line react/set-state-in-effect -- The outcome arrives in server state; clearing the request keeps its alert and draft restore from repeating.
    setPending(null);
    if (outcome.type === "failed") {
      void showAlert(mNow(msg("Could not summarize")), outcome.message);
      return;
    }
    const message = projection.messages.find((candidate) => candidate.id === pending.messageId);
    if (pending.direction !== "from_here" || message === undefined) return;
    void returnPromptToComposer(threadRef, message);
  }, [pending, projection, threadRef]);

  const summarize = useCallback(
    async (messageId: MessageId, direction: OrchestrationV2ConversationSummaryDirection) => {
      const description =
        direction === "from_here"
          ? mNow(
              msg(
                "This message and everything after it are replaced by a summary in the agent's context. The prompt returns to the composer. Files are not changed.",
              ),
            )
          : mNow(
              msg(
                "Everything before this message is replaced by a summary in the agent's context. You can restore the full context later. Files are not changed.",
              ),
            );
      const instructions = await prompt({
        title: mNow(CONVERSATION_SUMMARY_TITLES[direction]),
        message: mNow(msg`${{ description }}\n\nOptionally, say what the summary should focus on.`),
        initialValue: "",
        confirmText: mNow(
          msg({ context: "button, confirms summarizing the conversation" })`Summarize`,
        ),
      });
      if (instructions === undefined) return;
      const current = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(threadRef));
      if (current === null) return;
      const requestId = CommandId.make(randomUUID());
      setPending({
        requestId,
        messageId,
        direction,
        existingMarkerIds: conversationSummaryMarkerIds(current.projection),
      });
      const result = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.summarize,
        {
          environmentId,
          input: { commandId: requestId, threadId, messageId, direction, instructions },
        },
        { reportFailure: false },
      );
      if (result._tag === "Success") return;
      setPending(null);
      alertFailure(mNow(msg("Could not summarize")), result);
    },
    [environmentId, threadId, threadRef],
  );

  const restore = useCallback(
    async (turnItemId: TurnItemId) =>
      alertFailure(
        mNow(msg("Could not restore the full context")),
        await runAtomCommand(
          appAtomRegistry,
          threadEnvironment.restoreSummary,
          {
            environmentId,
            input: { commandId: CommandId.make(randomUUID()), threadId, turnItemId },
          },
          { reportFailure: false },
        ),
      ),
    [environmentId, threadId],
  );

  const busy = input.threadBusy || summarizing || pending !== null;
  const activeProviderThreadId = projection?.thread.activeProviderThreadId ?? null;
  const available = input.enabled && projection !== null;
  return useMemo(
    () =>
      !available
        ? null
        : {
            summarize: (messageId, direction) => void summarize(messageId, direction),
            restore: (turnItemId) => void restore(turnItemId),
            unavailableReason: (messageId, direction) =>
              conversationSummaryUnavailableReason({
                direction,
                messageId,
                canRewind,
                fromHereMessageIds,
                upToHereMessageIds,
              }),
            activeProviderThreadId,
            busy,
          },
    [
      activeProviderThreadId,
      available,
      busy,
      canRewind,
      fromHereMessageIds,
      restore,
      summarize,
      upToHereMessageIds,
    ],
  );
}
