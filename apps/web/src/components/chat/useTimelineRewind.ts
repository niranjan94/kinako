import type { ThreadOutline } from "@t3tools/client-runtime/state/models";
import { plural, part, msg, useMessages } from "gt-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { ComposerHandleRef } from "../../composerHandleContext";
import type { SessionPhase } from "../../types";
import { useStableCallback } from "../../hooks/useStableCallback";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type {
  EnvironmentId,
  MessageId,
  ThreadId,
  RunId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ConversationSummaryDirection } from "@t3tools/contracts/orchestrationV2";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import {
  conversationSummaryFromHereMessageIds,
  conversationSummaryUpToHereMessageIds,
} from "@t3tools/client-runtime/state/conversationSummary";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { readLocalApi } from "../../localApi";
import { findRevertCheckpoint } from "@t3tools/client-runtime/state/thread-checkpoints";
import { type ChatMessage } from "../../types";
import { newThreadId, randomUUID } from "~/lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useComposerDraftStore } from "../../composerDraftStore";
import { threadEnvironment } from "../../state/threads";
import { waitForThreadShell } from "../../state/entities";
import { openRevertConfirm } from "./ChatOverlayHosts";
import { assetEnvironment } from "../../state/assets";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { rewindToMessage } from "./chatViewSend";
import { toastManager } from "../ui/toast";
import {
  makeThreadErrorSetter,
  waitForRevertedMessage,
  waitForThreadSummary,
} from "../ChatView.logic";
import type { ConversationSummaryTimelineControls } from "./ConversationSummary";
interface TimelineRewindInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly serverProjection: ThreadOutline | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly timelineMessages: ReadonlyArray<ChatMessage>;
  readonly canOperateThread: boolean;
  readonly phase: SessionPhase;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly supportsConversationRollback: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly activeEnvironmentUnavailableLabel: string | null;
  readonly promptRef: { current: string };
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
}

/**
 * Going back in a thread's timeline: reverting to an earlier turn (restoring that message into
 * the composer) and forking a new thread from a run.
 */
export function useTimelineRewind(input: TimelineRewindInput) {
  const m = useMessages();
  const {
    environmentId,
    routeThreadRef,
    routeThreadKey,
    currentRouteThreadKeyRef,
    serverProjection,
    activeThread,
    timelineMessages,
    canOperateThread,
    phase,
    isSendBusy,
    isRevertingCheckpoint,
    supportsConversationRollback,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableLabel,
    promptRef,
    composerRef,
    composerDraftTarget,
    setThreadError,
  } = input;
  const navigate = useNavigate();
  const router = useRouter();
  const createAttachmentAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });

  const revertThreadCheckpoint = useOrchestrationCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });
  const summarizeThread = useOrchestrationCommand(threadEnvironment.summarize, {
    reportFailure: false,
  });
  const restoreThreadSummary = useOrchestrationCommand(threadEnvironment.restoreSummary, {
    reportFailure: false,
  });
  const forkThreadFromRun = useAtomCommand(threadEnvironment.forkFromRun, {
    reportFailure: false,
  });

  const readRewindableMessage = (messageId: MessageId) => {
    const message = timelineMessages.find((message) => message.id === messageId);
    return message?.role === "user" ? message : undefined;
  };

  /**
   * Runs `rewind`, then returns the message's prompt and attachments to the
   * composer. Edit and summarize from here share it.
   */
  const rewindMessageIntoComposer = async (
    message: ChatMessage,
    threadId: ThreadId,
    rewind: () => Promise<void>,
  ) => {
    useComposerDraftStore.setState((store) => ({
      rewindingThreadKeys: new Set(store.rewindingThreadKeys).add(routeThreadKey),
    }));
    setThreadError(threadId, null);
    const result = await rewindToMessage({
      message,
      environmentId,
      threadId,
      draftTarget: composerDraftTarget,
      composerHasPendingAttachments: composerRef.current?.hasPendingAttachments() === true,
      createAssetUrl: createAttachmentAssetUrl,
      rewind,
    });
    useComposerDraftStore.setState((store) => {
      const remaining = new Set(store.rewindingThreadKeys);
      remaining.delete(routeThreadKey);
      return { rewindingThreadKeys: remaining };
    });
    if (result.error !== null) {
      setThreadError(threadId, result.error);
      return;
    }
    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      const nextPrompt = result.prompt;
      promptRef.current = nextPrompt;
      composerRef.current?.resetCursorState({ prompt: nextPrompt, cursor: nextPrompt.length });
      requestAnimationFrame(() => {
        if (currentRouteThreadKeyRef.current === routeThreadKey) composerRef.current?.focusAtEnd();
      });
    }
  };

  /** Why the thread cannot rewind or summarize now, or null when it can. */
  const conversationChangeBlocker = (action: "reverting" | "summarizing" | "restoring") => {
    if (activeEnvironmentUnavailable && activeEnvironmentUnavailableLabel) {
      const environment = activeEnvironmentUnavailableLabel;
      switch (action) {
        case "reverting":
          return m(msg`Reconnect ${{ environment }} before reverting checkpoints.`);
        case "summarizing":
          return m(msg`Reconnect ${{ environment }} before summarizing.`);
        case "restoring":
          return m(msg`Reconnect ${{ environment }} before restoring the full context.`);
      }
    }
    if (phase === "running" || isSendBusy) {
      switch (action) {
        case "reverting":
          return m(msg("Interrupt the current turn before reverting checkpoints."));
        case "summarizing":
          return m(msg("Interrupt the current turn before summarizing."));
        case "restoring":
          return m(msg("Interrupt the current turn before restoring the full context."));
      }
    }
    return null;
  };

  const onRevertToTurnCount = async (
    turnCount: number,
    messageId: MessageId,
    restoreFiles?: boolean,
  ) => {
    const localApi = readLocalApi();
    if (
      !localApi ||
      !activeThread ||
      isRevertingCheckpoint ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const message = readRewindableMessage(messageId);
    if (!message) return;

    if (!supportsConversationRollback) {
      setThreadError(
        activeThread.id,
        m(
          msg(
            "This provider does not support reverting conversation history. Start a new thread instead.",
          ),
        ),
      );
      return;
    }
    const blocker = conversationChangeBlocker("reverting");
    if (blocker !== null) {
      setThreadError(activeThread.id, blocker);
      return;
    }
    if (restoreFiles === undefined) {
      openRevertConfirm(routeThreadKey, { turnCount, messageId });
      return;
    }

    const threadId = activeThread.id;
    const commandId = CommandId.make(randomUUID());
    // Keep the live checkpoint identity when command context refetches a bounded window.
    const checkpoint = findRevertCheckpoint(serverProjection, turnCount);
    await rewindMessageIntoComposer(message, threadId, async () => {
      const unrestored = await waitForRevertedMessage(
        routeThreadRef,
        turnCount,
        commandId,
        async () => {
          const result = await revertThreadCheckpoint({
            environmentId,
            input: {
              commandId,
              threadId,
              turnCount,
              restoreFiles,
              ...(checkpoint === undefined
                ? {}
                : { checkpointId: checkpoint.id, scopeId: checkpoint.scopeId }),
            },
          });
          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        },
      );
      if (unrestored.length > 0) {
        toastManager.add({
          type: "warning",
          title: m(msg("Some repositories were not rewound")),
          description: m(
            msg`${plural({ count: unrestored.length }, { one: part`${{ repositories: unrestored.join(", ") }} had no snapshot from before these turns, so it keeps the changes. Check the uncommitted changes there.`, other: part`${{ repositories: unrestored.join(", ") }} had no snapshot from before these turns, so they keep the changes. Check the uncommitted changes there.` })}`,
          ),
        });
      }
    });
  };
  const onRevertToTurnCountStable = useStableCallback(onRevertToTurnCount);
  const onConfirmRevert = (turnCount: number, messageId: MessageId, restoreFiles: boolean) => {
    void onRevertToTurnCount(turnCount, messageId, restoreFiles);
  };
  const onConfirmRevertStable = useStableCallback(onConfirmRevert);

  const [pendingSummary, setPendingSummary] = useState<{
    messageId: MessageId;
    direction: OrchestrationV2ConversationSummaryDirection;
    routeThreadKey: string;
  } | null>(null);
  if (pendingSummary && pendingSummary.routeThreadKey !== routeThreadKey) {
    setPendingSummary(null);
  }
  const isSummarizing =
    serverProjection?.thread.summarize != null &&
    serverProjection.thread.summarize.failure === undefined;

  const onSummarizeMessage = (
    messageId: MessageId,
    direction: OrchestrationV2ConversationSummaryDirection,
  ) => {
    if (
      !activeThread ||
      isRevertingCheckpoint ||
      isSummarizing ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !readRewindableMessage(messageId)
    )
      return;
    const blocker = conversationChangeBlocker("summarizing");
    if (blocker !== null) {
      setThreadError(activeThread.id, blocker);
      return;
    }
    setPendingSummary({ messageId, direction, routeThreadKey });
  };
  const onSummarizeMessageStable = useStableCallback(onSummarizeMessage);

  const confirmSummary = async (instructions: string) => {
    const pending = pendingSummary;
    setPendingSummary(null);
    if (!pending || pending.routeThreadKey !== routeThreadKey || !activeThread) return;
    const message = readRewindableMessage(pending.messageId);
    if (!message) return;
    const threadId = activeThread.id;
    const commandId = CommandId.make(randomUUID());
    const summarize = () =>
      waitForThreadSummary({
        threadRef: routeThreadRef,
        messageId: pending.messageId,
        direction: pending.direction,
        requestId: commandId,
        summarize: async () => {
          const result = await summarizeThread({
            environmentId,
            input: {
              commandId,
              threadId,
              messageId: pending.messageId,
              direction: pending.direction,
              instructions,
            },
          });
          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        },
      });
    if (pending.direction === "from_here") {
      await rewindMessageIntoComposer(message, threadId, summarize);
      return;
    }
    setThreadError(threadId, null);
    await summarize().catch((error: unknown) => {
      setThreadError(
        threadId,
        error instanceof Error ? error.message : m(msg("Failed to summarize the conversation.")),
      );
    });
  };
  const confirmSummaryStable = useStableCallback((instructions: string) => {
    void confirmSummary(instructions);
  });
  const cancelSummaryStable = useStableCallback(() => setPendingSummary(null));

  const onRestoreSummary = async (turnItemId: TurnItemId) => {
    if (!activeThread || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    const blocker = conversationChangeBlocker("restoring");
    if (blocker !== null) {
      setThreadError(activeThread.id, blocker);
      return;
    }
    setThreadError(activeThread.id, null);
    const result = await restoreThreadSummary({
      environmentId,
      input: { commandId: CommandId.make(randomUUID()), threadId: activeThread.id, turnItemId },
    });
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setThreadError(
        activeThread.id,
        failure instanceof Error ? failure.message : m(msg("Failed to restore the full context.")),
      );
    }
  };
  const onRestoreTimelineSummaryStable = useStableCallback((turnItemId: TurnItemId) => {
    void onRestoreSummary(turnItemId);
  });
  const summaryUpToHereMessageIds = (() =>
    conversationSummaryUpToHereMessageIds(serverProjection))();
  const summaryFromHereMessageIds = (() =>
    conversationSummaryFromHereMessageIds(serverProjection))();
  const activeProviderThreadId = serverProjection?.thread.activeProviderThreadId ?? null;
  const conversationSummaryControls = ((): ConversationSummaryTimelineControls | null =>
    !canOperateThread
      ? null
      : {
          onSummarize: onSummarizeMessageStable,
          onRestore: onRestoreTimelineSummaryStable,
          upToHereMessageIds: summaryUpToHereMessageIds,
          fromHereMessageIds: summaryFromHereMessageIds,
          supportsConversationRollback,
          activeProviderThreadId,
        })();

  const onForkFromRun = async (input: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => {
    if (!activeThread || activeEnvironmentUnavailable) return;
    const sourcePathname = (router.state.resolvedLocation ?? router.state.location).pathname;
    const targetThreadId = newThreadId();
    const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
    const result = await forkThreadFromRun({
      environmentId,
      input: {
        sourceThreadId: input.sourceThreadId,
        targetThreadId,
        runId: input.runId,
        title: m(msg`${{ title: activeThread.title }} fork`),
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          activeThread.id,
          thrownErrorMessage(error, m) ?? m(msg("Failed to fork this response.")),
        );
      }
      return;
    }
    const targetThreadReady = await waitForThreadShell(targetThreadRef);
    if (!targetThreadReady) {
      setThreadError(
        activeThread.id,
        m(
          msg(
            "The fork was created, but its thread data did not reach this client. Reconnect and try opening it from the sidebar.",
          ),
        ),
      );
      return;
    }
    // The source is the chat on screen; latestLocation also holds a pending navigation away from it.
    if (router.latestLocation.pathname !== sourcePathname) return;
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(targetThreadRef),
    });
  };
  const onForkFromRunStable = useStableCallback(onForkFromRun);
  const onRevertTimelineTurn = (targetTurnCount: number, messageId: MessageId) => {
    void onRevertToTurnCountStable(targetTurnCount, messageId);
  };
  const onRevertTimelineTurnStable = useStableCallback(onRevertTimelineTurn);
  return {
    onConfirmRevertStable,
    onForkFromRunStable,
    onRevertTimelineTurnStable,
    conversationSummaryControls,
    isSummarizing,
    pendingSummaryDirection: pendingSummary?.direction ?? null,
    confirmSummaryStable,
    cancelSummaryStable,
  };
}
