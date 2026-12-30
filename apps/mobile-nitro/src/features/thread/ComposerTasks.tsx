import { useAtomValue } from "@effect/atom-react";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { deriveRunTasks, type RunTasks } from "@t3tools/client-runtime/state/run-tasks";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { useCallback, useState } from "react";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

const STEP_ICON: Record<RunTasks["current"]["status"], string> = {
  completed: "checkmark.circle",
  running: "circle.inset.filled",
  pending: "circle",
};

/** apps/mobile's ComposerTasks: the running turn's task list, its current task shown. */
export function ComposerTasks(props: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { runId } = props;
  const [expanded, setExpanded] = useState(false);
  const select = useCallback(
    (projection: ThreadStructure | null) =>
      projection === null ? null : deriveRunTasks(projection.visibleTurnItems, runId),
    [runId],
  );
  // Held while equal, so the running turn's other tool calls do not render this.
  const tasks = useAtomValue(environmentThreadDetails.structureValueAtom(props.threadRef, select));
  if (tasks === null) return null;
  const { completed, current, steps } = tasks;
  return (
    <View
      layout={{ marginLeft: 12, marginRight: 12, borderWidth: 1, overflow: "hidden" }}
      style={{ background: theme.card, borderColor: theme.border, cornerRadius: 16 }}
    >
      <Pressable
        onPress={() => setExpanded(!expanded)}
        accessibilityTitle={m(
          msg`Tasks: ${{ completed }} of ${{ total: steps.length }} complete. Current task: ${{ task: current.text }}`,
        )}
        layout={{
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 12,
          paddingRight: 12,
        }}
      >
        <Text fontSize={12} color={theme.muted}>
          {m(msg("Tasks"))}
        </Text>
        <Text
          fontSize={14}
          color={theme.foreground}
          numberOfLines={1}
          iosRenderer="label"
          layout={{ flex: 1, minWidth: 0 }}
        >
          {current.text}
        </Text>
        <Text fontSize={12} color={theme.muted}>
          {`${completed}/${steps.length}`}
        </Text>
        <Icon name={expanded ? "chevron.up" : "chevron.down"} size={14} color={theme.iconMuted} />
      </Pressable>
      {expanded ? (
        <ScrollView layout={{ flex: undefined, maxHeight: 200 }} isNestedScrollingEnabled>
          <ScrollViewContent
            layout={{
              flexDirection: "column",
              gap: 12,
              paddingLeft: 12,
              paddingRight: 12,
              paddingBottom: 12,
            }}
          >
            {steps.map(({ key, step }) => (
              <View key={key} layout={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <Icon
                  name={STEP_ICON[step.status]}
                  size={16}
                  color={step.status === "running" ? theme.primary : theme.iconMuted}
                />
                <Text
                  fontSize={14}
                  color={step.status === "running" ? theme.foreground : theme.muted}
                  layout={{ flex: 1 }}
                >
                  {step.text}
                </Text>
              </View>
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : null}
    </View>
  );
}
