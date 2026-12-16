import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { plural, part, T, useGT, useMessages } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useProjects } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { useEnvironments } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { SidebarInset } from "../ui/sidebar";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { OfficeFrame } from "./OfficeFrame";
import { buildOfficeRoster, filterOfficeRoster, type OfficeScope } from "./officeRoster";

export function AgentsPage() {
  const gt = useGT();
  const m = useMessages();
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const projects = useProjects();
  const { environments } = useEnvironments();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [environment, setEnvironment] = useState("all");
  const [scope, setScope] = useState<OfficeScope>("all");
  const [project, setProject] = useState("all");
  const nowMinute = useNowMinute();
  const query = search.trim().toLowerCase();
  const roster = buildOfficeRoster(
    threads,
    {
      now: `${nowMinute}:00Z`,
      projectName: (thread) =>
        projects.find(
          (item) => item.environmentId === thread.environmentId && item.id === thread.projectId,
        )?.title ?? gt`Project`,
      connected: (thread) =>
        environments.some(
          (item) =>
            item.environmentId === thread.environmentId && item.connection.phase === "connected",
        ),
    },
    m,
  ).filter(
    (agent) =>
      (environment === "all" || agent.thread.environmentId === environment) &&
      (project === "all" ||
        `${agent.thread.environmentId}:${agent.thread.projectId}` === project) &&
      (!query ||
        `${agent.thread.title} ${agent.projectName} ${agent.thread.modelSelection.model}`
          .toLowerCase()
          .includes(query) ||
        agent.subagents.some((child) => child.title.toLowerCase().includes(query))),
  );
  const agents = filterOfficeRoster(roster, scope);
  const working = agents.filter((agent) => agent.state === "working").length;
  const snoozed = agents.filter((agent) => agent.state === "snoozed").length;
  const subagentCount = agents.reduce((count, agent) => count + agent.subagents.length, 0);
  const openThread = (thread: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId: thread.environmentId, threadId: thread.id }),
    });
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Agent office</T>
        </h1>
        <span className="text-xs text-muted-foreground">
          {gt`${{ count: agents.length }} threads · ${{ working }} working`}
          {snoozed > 0 && ` · ${gt`${{ count: snoozed }} snoozed`}`}
          {subagentCount > 0 &&
            ` · ${gt`${plural({ count: subagentCount }, { one: part`${{ count: subagentCount }} subagent`, other: part`${{ count: subagentCount }} subagents` })}`}`}
        </span>
      </WorkspacePageHeader>
      <div className="grid grid-cols-2 items-center gap-2 border-b px-4 py-2 sm:flex sm:flex-wrap">
        <div className="min-w-0 sm:w-48">
          <Input
            aria-label={gt`Search threads`}
            placeholder={gt`Find a thread…`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="min-w-0 sm:w-44">
          <Select
            value={environment}
            onValueChange={(value) => {
              setEnvironment(value ?? "all");
              setProject("all");
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Environment`}>
              <SelectValue>
                {environment === "all"
                  ? gt`All environments`
                  : (environments.find((item) => item.environmentId === environment)?.label ??
                    gt`Environment`)}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="all">
                <T>All environments</T>
              </SelectItem>
              {environments.map((item) => (
                <SelectItem key={item.environmentId} value={item.environmentId}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="min-w-0 sm:w-44">
          <Select value={project} onValueChange={(value) => setProject(value ?? "all")}>
            <SelectTrigger size="sm" aria-label={gt`Project`}>
              <SelectValue>
                {project === "all"
                  ? gt`All projects`
                  : (projects.find((item) => `${item.environmentId}:${item.id}` === project)
                      ?.title ?? gt`Project`)}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="all">
                <T>All projects</T>
              </SelectItem>
              {projects
                .filter((item) => environment === "all" || item.environmentId === environment)
                .map((item) => (
                  <SelectItem
                    key={`${item.environmentId}:${item.id}`}
                    value={`${item.environmentId}:${item.id}`}
                  >
                    {item.title}
                  </SelectItem>
                ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="min-w-0 sm:w-44">
          <Select value={scope} onValueChange={(value) => setScope(value ?? "all")}>
            <SelectTrigger size="sm" aria-label={gt`Threads to show`}>
              <SelectValue>
                {scope === "active"
                  ? gt`Working + needs input`
                  : scope === "all"
                    ? gt`All unsettled threads`
                    : gt`Working + recent`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="all">
                <T>All unsettled threads</T>
              </SelectItem>
              <SelectItem value="active">
                <T>Working + needs input</T>
              </SelectItem>
              <SelectItem value="recent">
                <T>Working + recent</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <OfficeFrame agents={agents} onOpen={openThread} />
      </div>
    </SidebarInset>
  );
}
