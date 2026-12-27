import { useEnvironmentProviders } from "../../state/environments";
import { useAtomValue } from "@effect/atom-react";
import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import {
  deriveWorkflowRun,
  findWorkflowCoordinator,
  type RuntimeSubagent,
  type SubagentWorkflowGroup,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { type EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ServerProvider } from "@t3tools/contracts/server";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { LoaderCircleIcon, SquareIcon } from "lucide-react";
import { plural, part, msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentThreadDetails } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { ThreadRelationshipIcon } from "./ThreadRelationshipIcon";

type Phase = SubagentWorkflowGroup["phases"][number];

/** A fence longer than any backtick run in the script, so the script cannot close it. */
function fencedScript(script: string): string {
  const longestRun = Math.max(0, ...(script.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}js\n${script}\n${fence}`;
}

function MemberTable({
  environmentId,
  members,
  provider,
  onOpenThread,
}: {
  environmentId: EnvironmentId;
  members: ReadonlyArray<RuntimeSubagent>;
  provider: ServerProvider | undefined;
  onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  return (
    <table className="w-full table-fixed border-collapse text-xs">
      <thead className="text-2xs text-muted-foreground/70">
        <tr>
          <th className="ps-8 text-left font-normal">
            <T>Agent</T>
          </th>
          <th className="w-28 text-left font-normal">
            <T>Model</T>
          </th>
          <th className="w-16 text-right font-normal">
            <T>Tokens</T>
          </th>
          <th className="w-16 pe-2.5 text-right font-normal">
            <T>Time</T>
          </th>
        </tr>
      </thead>
      <tbody>
        {members.map((member) => {
          const threadId =
            member.childThreadId === null ? null : ThreadId.make(member.childThreadId);
          return (
            <tr key={member.id} className="h-7">
              <td className="ps-2">
                <button
                  type="button"
                  disabled={threadId === null}
                  aria-label={gt`Open ${{ title: member.title }} chat`}
                  onClick={() => threadId !== null && onOpenThread(threadId)}
                  className="flex w-full min-w-0 items-center gap-2 rounded-sm text-left text-foreground/85 enabled:cursor-pointer enabled:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                >
                  <ThreadRelationshipIcon
                    driver={provider?.driver}
                    provider={provider}
                    status={member.status}
                  />
                  <span className="min-w-0 flex-1 truncate">{member.title}</span>
                  <span className="sr-only">{member.status}</span>
                </button>
              </td>
              <td className="truncate text-muted-foreground">
                {member.model === null
                  ? ""
                  : resolveSubagentMetadata({ model: member.model, provider }).modelLabel}
              </td>
              <td className="text-right tabular-nums text-muted-foreground">
                {member.usage === null ? "" : formatTokens(member.usage.totalTokens)}
              </td>
              <td className="pe-2.5 text-right tabular-nums text-muted-foreground">
                {member.startedAt ? (
                  <AgentElapsed environmentId={environmentId} agent={member} />
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PhaseSection({
  environmentId,
  phase,
  provider,
  onOpenThread,
}: {
  environmentId: EnvironmentId;
  phase: Phase;
  provider: ServerProvider | undefined;
  onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  // Every phase starts open: the panel is the run's whole report, not a summary.
  const [open, setOpen] = useState(true);
  return (
    <li>
      <CollapsibleSectionHeader
        variant="panel"
        tone={phase.state === "running" ? "emphasized" : "muted"}
        expanded={open}
        aria-label={
          open
            ? gt`Collapse ${{ title: phase.title }} phase`
            : gt`Expand ${{ title: phase.title }} phase`
        }
        onClick={() => setOpen((value) => !value)}
        accessory={
          <span className="shrink-0 text-2xs font-normal tabular-nums">
            {phase.settledCount}/{phase.members.length}
          </span>
        }
      >
        {phase.title}
      </CollapsibleSectionHeader>
      {open ? (
        <MemberTable
          environmentId={environmentId}
          members={phase.members}
          provider={provider}
          onOpenThread={onOpenThread}
        />
      ) : null}
    </li>
  );
}

/**
 * The run report for a Claude workflow's own thread: its phases, every member
 * with model, tokens and time, and the script it ran. Renders nothing when the
 * thread is not a workflow coordinator.
 */
export function WorkflowRunPanel({
  parentRef,
  threadId,
  markdownCwd,
  onOpenThread,
}: {
  parentRef: ScopedThreadRef;
  threadId: ThreadId;
  markdownCwd: string | undefined;
  onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const providerStatuses = useEnvironmentProviders().get(parentRef.environmentId) ?? [];
  const coordinator = useAtomValue(environmentThreadDetails.threadAtom(parentRef), (thread) =>
    findWorkflowCoordinator(thread?.projection.subagents, threadId),
  );
  const group = (() => (coordinator === null ? null : deriveWorkflowRun(coordinator)))();
  const stopWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const canStop = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(parentRef.environmentId),
  );
  const [stopping, setStopping] = useState(false);
  const [scriptOpen, setScriptOpen] = useState(false);

  if (coordinator === null || group === null) return null;
  const { workflow, name, description, phases, script } = group;
  const provider = providerStatuses.find(
    (entry) => entry.instanceId === coordinator.providerInstanceId,
  );

  const stop = async () => {
    setStopping(true);
    const result = await stopWorkflow({
      environmentId: parentRef.environmentId,
      input: { threadId: coordinator.threadId, subagentId: NodeId.make(coordinator.id) },
    });
    setStopping(false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: m(msg("Could not stop workflow")) });
    }
  };

  return (
    <section
      aria-label={gt`Workflow ${{ name }}`}
      className="flex flex-col gap-2 rounded-lg border border-border/60 bg-card/40 p-3"
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium text-foreground">{name}</h2>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              <T>Workflow</T>
            </span>
            <span className="tabular-nums empty:hidden">
              <AgentElapsed environmentId={parentRef.environmentId} agent={workflow} />
            </span>
            <span className="tabular-nums">
              {gt`${plural({ count: group.memberCount }, { one: part`${{ count: group.memberCount }} agent`, other: part`${{ count: group.memberCount }} agents` })}`}
            </span>
            {workflow.usage === null ? null : (
              <span className="tabular-nums">
                {gt`${{ count: formatTokens(workflow.usage.totalTokens) }} tokens`}
              </span>
            )}
          </p>
        </div>
        {canStop && workflow.status === "running" ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={gt`Stop workflow ${{ name }}`}
                  disabled={stopping}
                  onClick={stop}
                />
              }
            >
              {stopping ? (
                <LoaderCircleIcon aria-hidden className="size-3 animate-spin" />
              ) : (
                <SquareIcon aria-hidden className="size-3 fill-current" />
              )}
            </TooltipTrigger>
            <TooltipPopup side="left">{gt`Stop entire workflow`}</TooltipPopup>
          </Tooltip>
        ) : null}
      </header>
      {description === null ? null : <p className="text-xs text-muted-foreground">{description}</p>}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {phases.map((phase) => (
          <PhaseSection
            environmentId={parentRef.environmentId}
            key={phase.index}
            phase={phase}
            provider={provider}
            onOpenThread={onOpenThread}
          />
        ))}
        {group.unphasedMembers.length > 0 ? (
          <li>
            <MemberTable
              environmentId={parentRef.environmentId}
              members={group.unphasedMembers}
              provider={provider}
              onOpenThread={onOpenThread}
            />
          </li>
        ) : null}
        {phases.length === 0 && group.unphasedMembers.length === 0 ? (
          <li className="px-2 py-1.5 text-xs text-muted-foreground/70">
            <T>No agents yet</T>
          </li>
        ) : null}
        {script.length === 0 ? null : (
          <li>
            <CollapsibleSectionHeader
              variant="panel"
              expanded={scriptOpen}
              aria-label={scriptOpen ? gt`Collapse workflow script` : gt`Expand workflow script`}
              onClick={() => setScriptOpen((value) => !value)}
            >
              <T>Script</T>
            </CollapsibleSectionHeader>
            {scriptOpen ? (
              <ChatMarkdown
                text={fencedScript(script)}
                cwd={markdownCwd}
                environmentId={parentRef.environmentId}
                isStreaming={false}
              />
            ) : null}
          </li>
        )}
      </ul>
    </section>
  );
}
