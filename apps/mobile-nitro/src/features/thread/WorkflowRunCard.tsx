import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import {
  deriveWorkflowRun,
  findWorkflowCoordinator,
  type RuntimeSubagent,
  type SubagentWorkflowGroup,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { formatTokens } from "@t3tools/shared/usageFormat";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural } from "gt-i18n";
import { useMemo, useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { CopyTextMenu } from "../../ui/CopyTextMenu.tsx";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import {
  MetaElapsed,
  MetaSeparator,
  MetaText,
  SubagentStatusDot,
  useSubagentProvider,
} from "./SubagentMeta.tsx";
import { subagentStatusTone } from "./threadAgentsPresentation.ts";
import { useSubagentStop } from "./useSubagentStop.ts";

const NO_PARENT_THREAD_ATOM = Atom.make<EnvironmentThreadStructure | null>(null);
const SCRIPT_LINE_HEIGHT = 17;
const SCRIPT_PADDING = 8;

/** The workflow coordinator whose own thread this is, or null for any other thread. */
export function useWorkflowCoordinator(
  environmentId: EnvironmentId,
  parentThreadId: ThreadId | null,
  threadId: ThreadId,
): OrchestrationV2Subagent | null {
  return useAtomValue(
    parentThreadId === null
      ? NO_PARENT_THREAD_ATOM
      : environmentThreadDetails.quietThreadAtom(scopeThreadRef(environmentId, parentThreadId)),
    (thread) => findWorkflowCoordinator(thread?.projection.subagents, threadId),
  );
}

function MemberRow(props: {
  readonly environmentId: EnvironmentId;
  readonly member: RuntimeSubagent;
  readonly provider: ServerProvider | undefined;
}) {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId, member } = props;
  const { childThreadId } = member;
  const detail = [
    member.model === null
      ? null
      : resolveSubagentMetadata({ model: member.model, provider: props.provider }).modelLabel,
    member.usage === null
      ? null
      : m(msg`${{ tokens: formatTokens(member.usage.totalTokens) }} tokens`),
  ]
    .filter((label) => label !== null)
    .join(" · ");
  return (
    <Pressable
      onPress={() => {
        if (childThreadId === null) return;
        navigation.push("Thread", {
          environmentId,
          threadId: ThreadId.make(childThreadId),
          title: member.title,
          subtitle: "",
        });
      }}
      disabled={childThreadId === null}
      accessibilityTitle={m(msg`${{ title: member.title }}, ${{ status: member.status }}`)}
      layout={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <SubagentStatusDot tone={subagentStatusTone(member.status)} />
      <View layout={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text fontSize={14} color={theme.foreground} numberOfLines={1} iosRenderer="label">
          {member.title}
        </Text>
        {detail === "" ? null : (
          <Text fontSize={12} color={theme.muted} numberOfLines={1} iosRenderer="label">
            {detail}
          </Text>
        )}
      </View>
      <MetaElapsed environmentId={environmentId} timing={member} bare />
    </Pressable>
  );
}

function SectionToggle(props: {
  readonly title: string;
  readonly accessibilityTitle: string;
  readonly count?: string;
  readonly active?: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onToggle}
      accessibilityTitle={props.accessibilityTitle}
      layout={{
        minHeight: 36,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 12,
        paddingRight: 12,
      }}
    >
      <Text
        fontSize={14}
        fontWeight="medium"
        color={props.active ? theme.foreground : theme.muted}
        numberOfLines={1}
        iosRenderer="label"
        layout={{ flex: 1, minWidth: 0 }}
      >
        {props.title}
      </Text>
      {props.count === undefined ? null : (
        <Text fontSize={12} color={theme.muted}>
          {props.count}
        </Text>
      )}
      <Icon name={props.open ? "chevron.up" : "chevron.down"} size={11} color={theme.iconSubtle} />
    </Pressable>
  );
}

function PhaseSection(props: {
  readonly environmentId: EnvironmentId;
  readonly phase: SubagentWorkflowGroup["phases"][number];
  readonly provider: ServerProvider | undefined;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(true);
  const { phase } = props;
  return (
    <View>
      <SectionToggle
        title={phase.title}
        accessibilityTitle={m(
          msg`${{ title: phase.title }} phase, ${{ done: phase.settledCount }} of ${{ total: phase.members.length }} done`,
        )}
        count={`${phase.settledCount}/${phase.members.length}`}
        active={phase.state === "running"}
        open={open}
        onToggle={() => setOpen(!open)}
      />
      {open
        ? phase.members.map((member) => (
            <MemberRow
              key={member.id}
              environmentId={props.environmentId}
              member={member}
              provider={props.provider}
            />
          ))
        : null}
    </View>
  );
}

function WorkflowScript(props: { readonly script: string }) {
  const theme = useTheme();
  const m = useMessages();
  const { monoFont } = useAppearanceTypography();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <SectionToggle
        title={m(msg({ context: "heading, source code of a workflow" })`Script`)}
        accessibilityTitle={m(msg("Workflow script"))}
        open={open}
        onToggle={() => setOpen(!open)}
      />
      {open ? (
        <CopyTextMenu text={props.script}>
          <ScrollView
            // Unwrapped lines have a known height, and a sideways ScrollView needs one.
            layout={{
              flex: undefined,
              flexDirection: "row",
              height: props.script.split("\n").length * SCRIPT_LINE_HEIGHT + 2 * SCRIPT_PADDING,
              marginLeft: 4,
              marginRight: 4,
            }}
            style={{ background: theme.subtle, cornerRadius: 8 }}
          >
            <ScrollViewContent layout={{ flexDirection: "row", padding: SCRIPT_PADDING }}>
              <Text
                font={monoFont}
                fontSize={12}
                lineHeight={SCRIPT_LINE_HEIGHT}
                color={theme.foreground}
                numberOfLines={0}
              >
                {props.script}
              </Text>
            </ScrollViewContent>
          </ScrollView>
        </CopyTextMenu>
      ) : null}
    </View>
  );
}

/** apps/mobile's WorkflowRunCard: the run report at the top of a Claude workflow's own thread. */
export function WorkflowRunCard(props: {
  readonly environmentId: EnvironmentId;
  readonly coordinator: OrchestrationV2Subagent;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { coordinator, environmentId } = props;
  const run = useMemo(() => deriveWorkflowRun(coordinator), [coordinator]);
  const { provider } = useSubagentProvider(environmentId, coordinator);
  const stop = useSubagentStop({ environmentId, subagent: coordinator });
  if (run === null) return null;
  const { workflow, name, description, phases, script, unphasedMembers } = run;
  const summary = [
    m(
      msg`${plural({ count: run.memberCount }, { one: part`${{ count: run.memberCount }} agent`, other: part`${{ count: run.memberCount }} agents` })}`,
    ),
    workflow.usage === null
      ? null
      : m(msg`${{ tokens: formatTokens(workflow.usage.totalTokens) }} tokens`),
  ]
    .filter((label) => label !== null)
    .join(" · ");
  return (
    <View layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 16 }}>
      <View
        layout={{ gap: 8, padding: 8, borderWidth: 1 }}
        style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }}
      >
        <View
          layout={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 12,
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 4,
          }}
        >
          <View layout={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              fontSize={16}
              fontWeight="medium"
              color={theme.foreground}
              numberOfLines={1}
              iosRenderer="label"
            >
              {name}
            </Text>
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <MetaText>{m(msg("Workflow"))}</MetaText>
              <MetaElapsed environmentId={environmentId} timing={workflow} />
              <MetaSeparator />
              <MetaText shrink>{summary}</MetaText>
            </View>
          </View>
          {stop === null ? null : (
            <Pressable
              onPress={stop.onPress}
              disabled={stop.disabled}
              accessibilityTitle={stop.accessibilityTitle}
              layout={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="stop.fill" size={13} color={theme.iconSubtle} />
            </Pressable>
          )}
        </View>
        {description === null ? null : (
          <Text
            fontSize={14}
            lineHeight={20}
            color={theme.muted}
            layout={{ marginLeft: 8, marginRight: 8 }}
          >
            {description}
          </Text>
        )}
        {phases.map((phase) => (
          <PhaseSection
            key={phase.index}
            environmentId={environmentId}
            phase={phase}
            provider={provider}
          />
        ))}
        {unphasedMembers.map((member) => (
          <MemberRow
            key={member.id}
            environmentId={environmentId}
            member={member}
            provider={provider}
          />
        ))}
        {phases.length === 0 && unphasedMembers.length === 0 ? (
          <Text
            fontSize={14}
            color={theme.muted}
            layout={{ marginLeft: 12, marginRight: 12, marginTop: 4, marginBottom: 4 }}
          >
            {m(msg("No agents yet"))}
          </Text>
        ) : null}
        {script.length === 0 ? null : <WorkflowScript script={script} />}
      </View>
    </View>
  );
}
