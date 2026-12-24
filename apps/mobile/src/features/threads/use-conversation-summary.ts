import {
  type ConversationSummaryRequest,
  conversationSummaryFromHereMessageIds,
  conversationSummaryMarkerIds,
  conversationSummaryOutcome,
  conversationSummaryUpToHereMessageIds,
} from "@t3tools/client-runtime/state/conversationSummary";
import {
  CommandId,
  type EnvironmentId,
  type MessageId,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2ConversationSummaryDirection } from "@t3tools/contracts/orchestrationV2";
import { type ServerProvider } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import { msg, useMessages } from "gt-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useAtomCommand } from "../../state/use-atom-command";
import { flushComposerDrafts, mergeComposerDraftContent } from "../../state/use-composer-drafts";
import { useThreadProjection } from "../../state/use-thread-detail";
import { threadEnvironment } from "../../state/threads";
import { uuidv4 } from "../../lib/uuid";

/** What the feed needs to offer and show conversation summaries. */
export interface ConversationSummaryFeedControls {
  readonly summarize: (
    messageId: MessageId,
    direction: OrchestrationV2ConversationSummaryDirection,
  ) => void;
  readonly restore: (turnItemId: TurnItemId) => void;
  /** Why "from here" is unavailable for a message, or null when it is offered. A `msg()` string the caller resolves. */
  readonly fromHereUnavailableReason: (messageId: MessageId) => string | null;
  readonly upToHereUnavailableReason: (messageId: MessageId) => string | null;
  readonly activeProviderThreadId: string | null;
  readonly busy: boolean;
}

const TITLES: Record<OrchestrationV2ConversationSummaryDirection, string> = {
  from_here: msg("Summarize from here"),
  up_to_here: msg("Summarize up to here"),
};

function failureMessage(cause: Cause.Cause<unknown>, fallback: string) {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/**
 * Summarize and restore for one thread. The outcome comes from the thread's
 * own state, so a summary started here finishes even if the request outlives
 * this screen's wait, and other devices see the same result.
 */
export function useConversationSummary(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly enabled: boolean;
  readonly threadBusy: boolean;
}): ConversationSummaryFeedControls | null {
  const m = useMessages();
  const thread = useThreadProjection({
    environmentId: input.environmentId,
    threadId: input.threadId,
  });
  const projection = thread?.projection ?? null;
  const summarizeThread = useAtomCommand(threadEnvironment.summarize, { reportFailure: false });
  const restoreSummary = useAtomCommand(threadEnvironment.restoreSummary, {
    reportFailure: false,
  });
  const [pending, setPending] = useState<ConversationSummaryRequest | null>(null);
  const projectionRef = useRef(projection);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the latest projection in a ref for the async summary callbacks
  useEffect(() => {
    projectionRef.current = projection;
  }, [projection]);

  const messages = projection?.messages;
  const runs = projection?.runs;
  const checkpoints = projection?.checkpoints;
  // Keyed on the records eligibility reads, not the projection every streamed event replaces.
  const upToHere = useMemo(
    () =>
      conversationSummaryUpToHereMessageIds(
        messages === undefined || runs === undefined ? null : { messages, runs },
      ),
    [messages, runs],
  );
  const fromHere = useMemo(
    () =>
      conversationSummaryFromHereMessageIds(
        messages === undefined || runs === undefined || checkpoints === undefined
          ? null
          : { messages, runs, checkpoints },
      ),
    [checkpoints, messages, runs],
  );
  const provider = input.providers.find(
    (candidate) => candidate.instanceId === projection?.thread.modelSelection.instanceId,
  );
  const canRewind = provider?.supportsConversationRollback !== false;
  const summarizing =
    projection?.thread.summarize != null && projection.thread.summarize.failure === undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the summary outcome and restores the draft once the server reports it
  useEffect(() => {
    if (pending === null || projection === null) return;
    const outcome = conversationSummaryOutcome(projection, pending);
    if (outcome === null) return;
    // oxlint-disable-next-line react/set-state-in-effect -- The outcome arrives in server state; clearing the request keeps its alert and draft restore from repeating.
    setPending(null);
    if (outcome.type === "failed") {
      Dialog.alert(m(msg("Could not summarize")), outcome.message);
      return;
    }
    const message = projection.messages.find((candidate) => candidate.id === pending.messageId);
    if (pending.direction !== "from_here" || message === undefined || input.draftKey === null) {
      return;
    }
    const draftKey = input.draftKey;
    void mergeComposerDraftContent(draftKey, { text: message.text, attachments: [] })
      .then(() => flushComposerDrafts())
      .then(() => {
        if (message.attachments.length > 0) {
          Dialog.alert(
            m(msg("Attachments not restored")),
            m(msg("The prompt is back in the composer. Attach its files again before sending.")),
          );
        }
      });
  }, [input.draftKey, m, pending, projection]);

  const start = useCallback(
    (
      messageId: MessageId,
      direction: OrchestrationV2ConversationSummaryDirection,
      instructions: string,
    ) => {
      const current = projectionRef.current;
      if (current === null) return;
      const requestId = CommandId.make(uuidv4());
      setPending({
        requestId,
        messageId,
        direction,
        existingMarkerIds: conversationSummaryMarkerIds(current),
      });
      void summarizeThread({
        environmentId: input.environmentId,
        input: {
          commandId: requestId,
          threadId: input.threadId,
          messageId,
          direction,
          instructions,
        },
      }).then((result) => {
        if (result._tag === "Success") return;
        setPending(null);
        Dialog.alert(
          m(msg("Could not summarize")),
          failureMessage(result.cause, m(msg("Please try again."))),
        );
      });
    },
    [input.environmentId, input.threadId, m, summarizeThread],
  );

  const summarize = useCallback(
    (messageId: MessageId, direction: OrchestrationV2ConversationSummaryDirection) => {
      const description =
        direction === "from_here"
          ? m(
              msg(
                "This message and everything after it are replaced by a summary in the agent's context. The prompt returns to the composer. Files are not changed.",
              ),
            )
          : m(
              msg(
                "Everything before this message is replaced by a summary in the agent's context. You can restore the full context later. Files are not changed.",
              ),
            );
      if (Platform.OS === "ios") {
        Alert.prompt(
          m(TITLES[direction]),
          m(msg`${{ description }}\n\nOptionally, say what the summary should focus on.`),
          [
            { text: m(msg("Cancel")), style: "cancel" },
            {
              text: m(msg({ context: "button, confirms summarizing the conversation" })`Summarize`),
              onPress: (value) => start(messageId, direction, value ?? ""),
            },
          ],
          "plain-text",
        );
        return;
      }
      Dialog.prompt({
        title: m(msg`${{ title: m(TITLES[direction]) }}: optional focus`),
        initialValue: "",
        confirmText: m(
          msg({ context: "button, confirms summarizing the conversation" })`Summarize`,
        ),
        onConfirm: (value) => start(messageId, direction, value),
      });
    },
    [m, start],
  );

  const restore = useCallback(
    (turnItemId: TurnItemId) => {
      void restoreSummary({
        environmentId: input.environmentId,
        input: {
          commandId: CommandId.make(uuidv4()),
          threadId: input.threadId,
          turnItemId,
        },
      }).then((result) => {
        if (result._tag === "Success") return;
        Dialog.alert(
          m(msg("Could not restore the full context")),
          failureMessage(result.cause, m(msg("Please try again."))),
        );
      });
    },
    [input.environmentId, input.threadId, m, restoreSummary],
  );

  const fromHereUnavailableReason = useCallback(
    (messageId: MessageId) =>
      !canRewind
        ? msg("This provider cannot rewind its conversation.")
        : fromHere.has(messageId)
          ? null
          : msg("There is no checkpoint before this message."),
    [canRewind, fromHere],
  );
  const upToHereUnavailableReason = useCallback(
    (messageId: MessageId) =>
      upToHere.has(messageId) ? null : msg("There is nothing before this message to summarize."),
    [upToHere],
  );

  const busy = input.threadBusy || summarizing || pending !== null;
  const activeProviderThreadId = projection?.thread.activeProviderThreadId ?? null;
  const loaded = projection !== null;
  return useMemo(
    () =>
      !input.enabled || !loaded
        ? null
        : {
            summarize,
            restore,
            fromHereUnavailableReason,
            upToHereUnavailableReason,
            activeProviderThreadId,
            busy,
          },
    [
      activeProviderThreadId,
      busy,
      fromHereUnavailableReason,
      input.enabled,
      loaded,
      restore,
      summarize,
      upToHereUnavailableReason,
    ],
  );
}
