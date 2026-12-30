import { useAtomValue } from "@effect/atom-react";
import {
  followUpDisplay,
  followUpFailureMessage,
  type FollowUpItem,
} from "@t3tools/client-runtime/follow-up";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { FollowUpStartInput } from "@t3tools/contracts/followUp";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { msg } from "gt-i18n";
import { useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { Card, RequestError, RequestOutcome } from "./RequestCards.tsx";

/** apps/mobile's FollowUpCard: a thread the agent suggested starting next. */
export function FollowUpCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
}) {
  const { item } = props.projectedItem;
  if (item.type !== "follow_up") return null;
  return (
    // The timeline reuses its rows, and one card's failure must not carry over to the next.
    <View key={item.id} layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 12 }}>
      <FollowUpContent
        environmentId={props.environmentId}
        item={item}
        visibility={props.projectedItem.visibility}
      />
    </View>
  );
}

function FollowUpContent(props: {
  readonly environmentId: EnvironmentId;
  readonly item: FollowUpItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId, item } = props;
  const display = followUpDisplay(item, props.visibility);
  switch (display.kind) {
    case "suggested":
      return <SuggestedFollowUp environmentId={environmentId} item={item} />;
    case "dismissed":
      return <DismissedFollowUp environmentId={environmentId} item={item} />;
    case "elsewhere":
      return (
        <RequestOutcome
          icon="plus"
          label={m(msg`${{ label: item.label }} · Suggested in the original thread`)}
        />
      );
    case "started": {
      const { threadId } = display;
      return (
        <RequestOutcome
          icon="checkmark"
          label={m(msg`${{ label: item.label }} · Started in a new thread`)}
          {...(threadId === null
            ? {}
            : {
                onPress: () =>
                  navigation.push("Thread", {
                    environmentId,
                    threadId,
                    title: item.label,
                    subtitle: "",
                  }),
              })}
        />
      );
    }
  }
}

function useFollowUpAction(environmentId: EnvironmentId, item: FollowUpItem) {
  const canOperate = useAtomValue(serverEnvironment.startFollowUp.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = { threadId: item.threadId, turnItemId: item.id };
  const run = async (action: Promise<AtomCommandResult<unknown, unknown>>) => {
    setBusy(true);
    setError(null);
    const result = await action.finally(() => setBusy(false));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(followUpFailureMessage(squashAtomCommandFailure(result), mNow));
    }
  };
  return {
    disabled: busy || !canOperate,
    error,
    // Omitting the workspace follows the project's default for new threads.
    start: (workspace?: NonNullable<FollowUpStartInput["workspace"]>) =>
      void run(
        runAtomCommand(
          appAtomRegistry,
          serverEnvironment.startFollowUp,
          {
            environmentId,
            input: { ...target, ...(workspace === undefined ? {} : { workspace }) },
          },
          { reportFailure: false },
        ),
      ),
    setDismissed: (dismissed: boolean) =>
      void run(
        runAtomCommand(
          appAtomRegistry,
          serverEnvironment.setFollowUpDismissed,
          { environmentId, input: { ...target, dismissed } },
          { reportFailure: false },
        ),
      ),
  };
}

function TextAction(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      layout={{ minHeight: 36, justifyContent: "center", paddingLeft: 4, paddingRight: 4 }}
      style={{ opacity: props.disabled ? 0.5 : 1 }}
    >
      <Text fontSize={12} color={theme.muted}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function SuggestedFollowUp(props: {
  readonly environmentId: EnvironmentId;
  readonly item: FollowUpItem;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { item } = props;
  const { start, setDismissed, disabled, error } = useFollowUpAction(props.environmentId, item);
  return (
    <Card>
      <View layout={{ flexDirection: "row", gap: 8 }}>
        <View layout={{ paddingTop: 2 }}>
          <Icon name="plus" size={15} color={theme.iconSubtle} />
        </View>
        <View layout={{ flex: 1, gap: 4 }}>
          <Text fontSize={16} fontWeight="bold" color={theme.foreground}>
            {item.label}
          </Text>
          <Text fontSize={14} lineHeight={20} color={theme.muted} numberOfLines={3}>
            {item.prompt}
          </Text>
        </View>
      </View>
      <RequestError message={error} />
      <Button
        label={m(msg("Start thread"))}
        tone="primary"
        fullWidth
        disabled={disabled}
        onPress={() => start()}
      />
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <TextAction
          label={m(msg({ context: "start the follow-up in the current checkout" })`This checkout`)}
          disabled={disabled}
          onPress={() => start("current")}
        />
        <TextAction
          label={m(msg("New worktree"))}
          disabled={disabled}
          onPress={() => start("worktree")}
        />
        <View layout={{ flex: 1 }} />
        <TextAction
          label={m(msg("Dismiss"))}
          disabled={disabled}
          onPress={() => setDismissed(true)}
        />
      </View>
    </Card>
  );
}

function DismissedFollowUp(props: {
  readonly environmentId: EnvironmentId;
  readonly item: FollowUpItem;
}) {
  const m = useMessages();
  const { item } = props;
  const { setDismissed, disabled, error } = useFollowUpAction(props.environmentId, item);
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View layout={{ flex: 1 }}>
        <RequestOutcome
          icon="minus"
          label={
            error === null
              ? m(msg`${{ label: item.label }} · Dismissed`)
              : m(msg`${{ label: item.label }} · ${{ error }}`)
          }
        />
      </View>
      <TextAction
        label={m(msg("Restore"))}
        disabled={disabled}
        onPress={() => setDismissed(false)}
      />
    </View>
  );
}
