import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { ConversationSummaryItem } from "@t3tools/client-runtime/state/conversationSummary";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Cause from "effect/Cause";
import { msg, part, plural } from "gt-i18n";
import { useContext, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { orchestrationEnvironment } from "../../state/orchestration.ts";
import { CopyTextMenu } from "../../ui/CopyTextMenu.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ThreadContextDivider } from "./ThreadHandoffRow.tsx";
import {
  CONVERSATION_SUMMARY_TITLES,
  ConversationSummaryContext,
} from "./useConversationSummary.ts";

const DIRECTIONS = ["from_here", "up_to_here"] as const;
const BUTTON_LAYOUT = {
  width: 28,
  height: 28,
  alignItems: "center",
  justifyContent: "center",
} as const;

/** apps/mobile's UserMessageSummarizeButton: the summarize choices for a sent user message. */
export function UserMessageSummarizeButton(props: { readonly messageId: MessageId }) {
  const theme = useTheme();
  const m = useMessages();
  const controls = useContext(ConversationSummaryContext);
  if (controls === null) return null;
  return (
    <View layout={BUTTON_LAYOUT} style={{ opacity: controls.busy ? 0.5 : 1 }}>
      <Icon name="arrow.down.right.and.arrow.up.left" size={13} color={theme.iconSubtle} />
      {controls.busy ? null : (
        <MenuOverlay
          accessibilityTitle={m(msg("Summarize conversation"))}
          items={DIRECTIONS.map((direction) => {
            const reason = controls.unavailableReason(props.messageId, direction);
            return {
              id: direction,
              title: m(CONVERSATION_SUMMARY_TITLES[direction]),
              subtitle: reason === null ? "" : m(reason),
              group: "",
              on: false,
              disabled: reason !== null,
            };
          })}
          onSelect={(id) => {
            const direction = DIRECTIONS.find((candidate) => candidate === id);
            if (direction !== undefined) controls.summarize(props.messageId, direction);
          }}
        />
      )}
    </View>
  );
}

function SummarizedTurns(props: {
  readonly threadRef: ScopedThreadRef;
  readonly runIds: ConversationSummaryItem["range"]["coveredRunIds"];
}) {
  const theme = useTheme();
  const m = useMessages();
  const history = useAtomValue(
    orchestrationEnvironment.runHistory({
      environmentId: props.threadRef.environmentId,
      input: { threadId: props.threadRef.threadId, runIds: props.runIds },
    }),
  );
  if (history._tag !== "Success") {
    return (
      <Text fontSize={12} color={theme.muted}>
        {(history._tag === "Failure"
          ? errorDisplayMessage(Cause.squash(history.cause), m)
          : null) ?? m(msg("Loading summarized turns…"))}
      </Text>
    );
  }
  return (
    <View layout={{ gap: 12 }}>
      {history.value.messages.map((message) => (
        <CopyTextMenu key={message.itemId} text={message.text}>
          <View layout={{ gap: 4 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.secondary}>
              {message.kind === "user_message"
                ? m(msg("You"))
                : message.kind === "assistant_message"
                  ? m(msg("Agent"))
                  : m(msg`Agent · ${{ kind: message.kind.replaceAll("_", " ") }}`)}
            </Text>
            <Text fontSize={12} lineHeight={17} color={theme.muted}>
              {message.text}
            </Text>
          </View>
        </CopyTextMenu>
      ))}
    </View>
  );
}

function DividerAction(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      layout={{ minHeight: 32, justifyContent: "center" }}
      style={{ opacity: props.disabled ? 0.5 : 1 }}
    >
      <Text fontSize={12} fontWeight="medium" color={theme.secondary}>
        {props.label}
      </Text>
    </Pressable>
  );
}

/** apps/mobile's ConversationSummaryDivider: where a summary replaced part of the agent's context. */
export function ConversationSummaryDivider(props: {
  readonly item: ConversationSummaryItem;
  readonly label: string;
  readonly threadRef: ScopedThreadRef;
}) {
  const theme = useTheme();
  const m = useMessages();
  const controls = useContext(ConversationSummaryContext);
  const { item } = props;
  const [open, setOpen] = useState<"summary" | "turns" | null>(null);
  const toggle = (panel: "summary" | "turns") => setOpen(open === panel ? null : panel);
  const restorable =
    controls !== null &&
    item.range.direction === "up_to_here" &&
    item.range.restoredAt === undefined &&
    item.range.summaryProviderThreadId === controls.activeProviderThreadId;
  const turnCount = item.range.coveredRunIds.length;
  const summary = item.summary ?? "";
  return (
    <View>
      <ThreadContextDivider label={props.label} icon="arrow.down.right.and.arrow.up.left">
        <View
          layout={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "center",
            gap: 16,
          }}
        >
          <DividerAction
            label={m(msg({ context: "toggle, shows the conversation summary text" })`Summary`)}
            onPress={() => toggle("summary")}
          />
          {item.range.direction === "from_here" ? (
            <DividerAction
              label={m(
                msg`${plural({ count: turnCount }, { one: part`${{ count: turnCount }} turn`, other: part`${{ count: turnCount }} turns` })}`,
              )}
              onPress={() => toggle("turns")}
            />
          ) : null}
          {restorable ? (
            <DividerAction
              label={m(msg("Restore full context"))}
              disabled={controls.busy}
              onPress={() => controls.restore(item.id)}
            />
          ) : null}
        </View>
      </ThreadContextDivider>
      {open === null ? null : (
        <View
          layout={{
            gap: 8,
            marginLeft: 16,
            marginRight: 16,
            marginBottom: 12,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 8,
            paddingBottom: 8,
            borderWidth: 1,
          }}
          style={{ borderColor: theme.separator, cornerRadius: 12 }}
        >
          {open === "turns" ? (
            <SummarizedTurns threadRef={props.threadRef} runIds={item.range.coveredRunIds} />
          ) : (
            <>
              {item.range.instructions === undefined ? null : (
                <Text fontSize={12} color={theme.muted}>
                  {m(msg`Focus: ${{ instructions: item.range.instructions }}`)}
                </Text>
              )}
              <CopyTextMenu text={summary}>
                <Text fontSize={12} lineHeight={17} color={theme.muted}>
                  {summary}
                </Text>
              </CopyTextMenu>
            </>
          )}
        </View>
      )}
    </View>
  );
}
