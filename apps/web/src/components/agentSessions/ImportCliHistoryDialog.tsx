import { useAtomValue } from "@effect/atom-react";
import {
  AGENT_SESSION_AGE_WINDOWS,
  AgentSessionProjectCreateInterrupted,
  DEFAULT_AGENT_SESSION_AGE_WINDOW,
  EMPTY_AGENT_SESSION_IMPORT_PROGRESS,
  agentSessionImportRetryPlan,
  agentSessionKey,
  applyAgentSessionImportEvent,
  createAgentSessionProjectEnsurer,
  defaultSelectedAgentSessions,
  groupAgentSessionProjects,
  runAgentSessionHistoryImport,
  summarizeAgentSessionImport,
  toggleAgentSessionSelection,
  type AgentSessionAgeWindow,
  type AgentSessionFolderListing,
  type AgentSessionFolderSelection,
  type AgentSessionImportFolder,
  type AgentSessionImportProgress,
  type AgentSessionImportStatus,
} from "@t3tools/client-runtime/agentSessionHistoryImport";
import { isAgentSessionRecentlyActive } from "@t3tools/client-runtime/agentSessionImport";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import { CommandId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  type AgentSessionListItem,
  type AgentSessionProjectCandidate,
} from "@t3tools/contracts/agentSessions";
import { ChevronRightIcon } from "lucide-react";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { plural, part, msg, T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { newProjectId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { agentSessionScan } from "~/state/agentSessions";
import { readProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";

/** Which environment has the dialog open; entry points set it and the app shell renders it. */
const importCliHistoryDialogEnvironmentAtom = Atom.make<EnvironmentId | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("agent-sessions:import-history-dialog-environment"),
);

export function openImportCliHistoryDialog(environmentId: EnvironmentId): void {
  appAtomRegistry.set(importCliHistoryDialogEnvironmentAtom, environmentId);
}

function closeImportCliHistoryDialog(): void {
  appAtomRegistry.set(importCliHistoryDialogEnvironmentAtom, null);
}

export function ImportCliHistoryDialogHost() {
  const environmentId = useAtomValue(importCliHistoryDialogEnvironmentAtom);
  if (environmentId === null) return null;
  return <ImportCliHistoryDialog key={environmentId} environmentId={environmentId} />;
}

type FolderSessions =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | {
      readonly status: "ready";
      readonly listing: AgentSessionFolderListing;
      readonly loadingMore: boolean;
      readonly moreError: string | null;
    };

function failureMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}

function providerLabel(provider: AgentSessionListItem["provider"]): string {
  return provider === "claudeAgent" ? "Claude Code" : "Codex";
}

function scanInputFor(ageWindow: AgentSessionAgeWindow) {
  return ageWindow.maxAgeMs === undefined ? {} : { maxAgeMs: ageWindow.maxAgeMs };
}

function ImportCliHistoryDialog({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const environmentLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt`this computer`;
  const [ageWindow, setAgeWindow] = useState<AgentSessionAgeWindow>(
    DEFAULT_AGENT_SESSION_AGE_WINDOW,
  );
  const scanAtom = agentSessionScan({ environmentId, input: scanInputFor(ageWindow) });
  const scanResult = useAtomValue(scanAtom);
  const scan = Option.getOrNull(AsyncResult.value(scanResult));
  const canImport = useAtomValue(
    serverEnvironment.importAgentSession.permissionAtom(environmentId),
  );
  const listSessions = useAtomCommand(serverEnvironment.listAgentSessions, {
    reportFailure: false,
  });
  const importSession = useAtomCommand(serverEnvironment.importAgentSession, {
    reportFailure: false,
  });
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });

  const [selection, setSelection] = useState<ReadonlyMap<string, AgentSessionFolderSelection>>(
    () => new Map(),
  );
  const [folderSessions, setFolderSessions] = useState<ReadonlyMap<string, FolderSessions>>(
    () => new Map(),
  );
  const [progress, setProgress] = useState<AgentSessionImportProgress | null>(null);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopRef = useRef(false);
  const ageWindowKeyRef = useRef(ageWindow.key);
  const ensureProjectRef = useRef<ReturnType<typeof createAgentSessionProjectEnsurer> | null>(null);

  const candidates = scan?.candidates ?? [];
  const candidateByPath = new Map(candidates.map((candidate) => [candidate.path, candidate]));

  const fetchFolderSessions = async (path: string, cursor?: number) => {
    const result = await listSessions({
      environmentId,
      input: {
        workspaceRoot: path,
        ...scanInputFor(ageWindow),
        ...(cursor === undefined ? {} : { cursor }),
      },
    });
    if (result._tag === "Success") return result.value;
    throw new Error(
      isAtomCommandInterrupted(result)
        ? m(msg("Listing sessions was interrupted."))
        : failureMessage(squashAtomCommandFailure(result), m(msg("Could not list sessions."))),
    );
  };

  const loadFolder = async (path: string) => {
    if (folderSessions.get(path)?.status === "ready") return;
    const requestedAgeWindowKey = ageWindow.key;
    setFolderSessions((current) => new Map(current).set(path, { status: "loading" }));
    const next: FolderSessions = await fetchFolderSessions(path).then(
      (listed) => ({
        status: "ready",
        listing: { ...listed, listedAtMs: Date.now() },
        loadingMore: false,
        moreError: null,
      }),
      (error: unknown) => ({
        status: "error",
        message: failureMessage(error, m(msg("Could not list sessions."))),
      }),
    );
    // A listing for a period the user has since switched away from must not land in the new one.
    if (ageWindowKeyRef.current !== requestedAgeWindowKey) return;
    setFolderSessions((current) => new Map(current).set(path, next));
  };

  const updateReadyFolder = (
    path: string,
    update: (listed: Extract<FolderSessions, { status: "ready" }>) => FolderSessions,
  ) =>
    setFolderSessions((current) => {
      const listed = current.get(path);
      return listed?.status === "ready" ? new Map(current).set(path, update(listed)) : current;
    });

  const loadMoreFolderSessions = async (path: string) => {
    const listed = folderSessions.get(path);
    const cursor = listed?.status === "ready" ? listed.listing.nextCursor : undefined;
    if (cursor === undefined || listed?.status !== "ready" || listed.loadingMore) return;
    const requestedAgeWindowKey = ageWindow.key;
    updateReadyFolder(path, (ready) => ({ ...ready, loadingMore: true, moreError: null }));
    const page = await fetchFolderSessions(path, cursor).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({
        ok: false as const,
        message: failureMessage(error, m(msg("Could not list more sessions."))),
      }),
    );
    if (ageWindowKeyRef.current !== requestedAgeWindowKey) return;
    updateReadyFolder(path, (ready) =>
      page.ok
        ? {
            ...ready,
            listing: {
              ...ready.listing,
              sessions: [...ready.listing.sessions, ...page.value.sessions],
              nextCursor: page.value.nextCursor,
            },
            loadingMore: false,
          }
        : { ...ready, loadingMore: false, moreError: page.message },
    );
  };

  const markFolderSessionImported = (path: string, key: string, threadId: ThreadId) =>
    updateReadyFolder(path, (ready) => ({
      ...ready,
      listing: {
        ...ready.listing,
        sessions: ready.listing.sessions.map((session) =>
          agentSessionKey(session) === key ? { ...session, importedThreadId: threadId } : session,
        ),
      },
    }));

  const ensureProject = () => {
    if (ensureProjectRef.current !== null) return ensureProjectRef.current;
    ensureProjectRef.current = createAgentSessionProjectEnsurer({
      findProjectId: (path) =>
        findProjectByPath(
          readProjects().filter((project) => project.environmentId === environmentId),
          path,
        )?.id ?? null,
      newIds: () => {
        const projectId = newProjectId();
        return { projectId, commandId: CommandId.make(`cli-history:project:create:${projectId}`) };
      },
      createProject: async ({ projectId, commandId, folder }) => {
        const result = await createProject({
          environmentId,
          input: {
            projectId,
            commandId,
            title: folder.title,
            workspaceRoot: folder.path,
            createWorkspaceRootIfMissing: false,
            defaultModelSelection: null,
          },
        });
        if (result._tag === "Success") return;
        if (isAtomCommandInterrupted(result)) throw new AgentSessionProjectCreateInterrupted();
        throw new Error(
          failureMessage(squashAtomCommandFailure(result), m(msg("Could not add the project."))),
        );
      },
    });
    return ensureProjectRef.current;
  };

  const runImport = async (plan: ReadonlyArray<AgentSessionImportFolder>) => {
    if (running || plan.length === 0) return;
    stopRef.current = false;
    setStopping(false);
    setRunning(true);
    setProgress((current) => current ?? EMPTY_AGENT_SESSION_IMPORT_PROGRESS);
    await runAgentSessionHistoryImport(plan, {
      nowMs: Date.now,
      listSessions: (folder, cursor) => fetchFolderSessions(folder.path, cursor),
      ensureProject: ensureProject(),
      importSession: async (projectId, session) => {
        const result = await importSession({
          environmentId,
          input: {
            projectId,
            providerInstanceId: session.providerInstanceId,
            providerSessionId: session.providerSessionId,
          },
        });
        if (result._tag === "Success") return result.value;
        throw new Error(
          isAtomCommandInterrupted(result)
            ? m(msg("The import was interrupted."))
            : failureMessage(
                squashAtomCommandFailure(result),
                m(msg("Could not import the session.")),
              ),
        );
      },
      shouldStop: () => stopRef.current,
      resolve: m,
      onEvent: (event) => {
        if (event.type === "session") {
          const key = agentSessionKey(event.session);
          setCurrentKey(event.result.status === "importing" ? key : null);
          if (event.result.status === "imported" || event.result.status === "already-imported") {
            markFolderSessionImported(event.folder.path, key, event.result.threadId);
          }
        }
        setProgress((current) =>
          applyAgentSessionImportEvent(current ?? EMPTY_AGENT_SESSION_IMPORT_PROGRESS, event),
        );
      },
    }).finally(() => {
      setCurrentKey(null);
      setRunning(false);
      setStopping(false);
      setSelection(new Map());
      appAtomRegistry.refresh(scanAtom);
    });
  };

  const selectedPlan: ReadonlyArray<AgentSessionImportFolder> = [...selection.entries()].flatMap(
    ([path, folderSelection]) => {
      const candidate = candidateByPath.get(path);
      if (candidate === undefined) return [];
      const listed = folderSessions.get(path);
      return [
        {
          path,
          title: candidate.title,
          projectId: candidate.projectId ?? null,
          selection: folderSelection,
          ...(listed?.status === "ready" ? { listing: listed.listing } : {}),
        },
      ];
    },
  );
  const retryPlan = progress === null ? [] : agentSessionImportRetryPlan(progress);
  const summary = progress === null ? null : summarizeAgentSessionImport(progress);

  const setFolderChecked = (path: string, checked: boolean) =>
    setSelection((current) => {
      const next = new Map(current);
      if (checked) next.set(path, "all");
      else next.delete(path);
      return next;
    });

  const setSessionChecked = (path: string, session: AgentSessionListItem, checked: boolean) => {
    const listed = folderSessions.get(path);
    if (listed?.status !== "ready") return;
    setSelection((current) => {
      const next = new Map(current);
      const folderSelection = toggleAgentSessionSelection({
        selection: current.get(path),
        sessions: listed.listing.sessions,
        key: agentSessionKey(session),
        checked,
        nowMs: listed.listing.listedAtMs,
      });
      if (folderSelection === undefined) next.delete(path);
      else next.set(path, folderSelection);
      return next;
    });
  };

  const { repositories, other } = groupAgentSessionProjects(candidates);
  const folderRow = (candidate: AgentSessionProjectCandidate, nested: boolean) => (
    <FolderRow
      key={candidate.path}
      candidate={candidate}
      nested={nested}
      disabled={running}
      selection={selection.get(candidate.path)}
      sessions={folderSessions.get(candidate.path)}
      progress={progress}
      currentKey={currentKey}
      onExpand={() => void loadFolder(candidate.path)}
      onLoadMore={() => void loadMoreFolderSessions(candidate.path)}
      onFolderChecked={(checked) => setFolderChecked(candidate.path, checked)}
      onSessionChecked={(session, checked) => setSessionChecked(candidate.path, session, checked)}
    />
  );

  const failures =
    progress === null
      ? []
      : [
          ...[...progress.failedFolders.values()].map(({ folder, reason }) => ({
            key: `folder:${folder.path}`,
            label: folder.title,
            detail: folder.path,
            reason,
          })),
          ...[...progress.sessions.values()].flatMap(({ folder, session, result }) =>
            result.status === "failed"
              ? [
                  {
                    key: agentSessionKey(session),
                    label: session.title.trim() || gt`Untitled session`,
                    detail: folder.path,
                    reason: result.reason,
                  },
                ]
              : [],
          ),
        ];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !running) closeImportCliHistoryDialog();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Import CLI history</T>
          </DialogTitle>
          <DialogDescription>
            {gt`Claude Code and Codex sessions found on ${{ environmentLabel }}. Folders without a project are added as projects.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Select
              value={ageWindow.key}
              items={Object.fromEntries(
                AGENT_SESSION_AGE_WINDOWS.map((option) => [option.key, m(option.label)]),
              )}
              disabled={running}
              onValueChange={(value) => {
                const next = AGENT_SESSION_AGE_WINDOWS.find((option) => option.key === value);
                if (next === undefined) return;
                ageWindowKeyRef.current = next.key;
                setAgeWindow(next);
                setSelection(new Map());
                setFolderSessions(new Map());
              }}
            >
              <SelectTrigger aria-label={gt`Session age`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {AGENT_SESSION_AGE_WINDOWS.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {m(option.label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {candidates.length > 0 ? (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={running}
                  onClick={() =>
                    setSelection(new Map(candidates.map((candidate) => [candidate.path, "all"])))
                  }
                >
                  <T>Select all</T>
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={running || selection.size === 0}
                  onClick={() => setSelection(new Map())}
                >
                  <T>Select none</T>
                </Button>
              </div>
            ) : null}
          </div>
          {scan?.truncated ? (
            <p className="mt-2 text-muted-foreground text-xs" role="status">
              {gt`Scan limit reached. Some folders or sessions may be missing.`}
            </p>
          ) : null}
          <ScrollArea scrollFade className="mt-3 h-auto max-h-96">
            <div key={ageWindow.key} className="space-y-1 pr-3">
              {scan === null && scanResult._tag !== "Failure" ? (
                <div className="flex items-center gap-2 py-6 text-muted-foreground text-sm">
                  <Spinner size="sm" />
                  <T>Looking for sessions</T>
                </div>
              ) : scanResult._tag === "Failure" && scan === null ? (
                <div className="flex flex-col items-start gap-3 py-2">
                  <p className="text-destructive text-sm">
                    {formatEnvironmentQueryError(scanResult.cause, m)}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => appAtomRegistry.refresh(scanAtom)}
                  >
                    <T>Retry</T>
                  </Button>
                </div>
              ) : candidates.length === 0 ? (
                <p className="py-6 text-muted-foreground text-sm">
                  <T>No Claude Code or Codex sessions found in this period.</T>
                </p>
              ) : (
                <>
                  {repositories.map((group) =>
                    group.candidates.length === 1 ? (
                      folderRow(group.candidates[0]!, false)
                    ) : (
                      <div key={group.key}>
                        <p className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                          {group.label}
                        </p>
                        {group.candidates.map((candidate) => folderRow(candidate, true))}
                      </div>
                    ),
                  )}
                  {other.length > 0 ? (
                    <div>
                      <p className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                        <T>Other folders</T>
                      </p>
                      {other.map((candidate) => folderRow(candidate, true))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </ScrollArea>
          {summary !== null ? (
            <div className="mt-4 space-y-2">
              <p className="text-sm" role="status">
                {running
                  ? `${stopping ? gt`Stopping after the current session.` : gt`Importing.`} `
                  : ""}
                {gt`${{ imported: summary.imported }} imported, ${{ alreadyImported: summary.alreadyImported }} already imported, ${{ failed: summary.failed }} failed.`}
              </p>
              {failures.length > 0 ? (
                <ul className="max-h-32 space-y-1 overflow-y-auto text-xs">
                  {failures.map((failure) => (
                    <li key={failure.key} className="min-w-0">
                      <span className="font-medium">{failure.label}</span>{" "}
                      <span className="text-muted-foreground">{failure.detail}</span>
                      <p className="text-destructive">{failure.reason}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {running ? (
            <Button
              variant="outline"
              disabled={stopping}
              onClick={() => {
                stopRef.current = true;
                setStopping(true);
              }}
            >
              <T>Stop after current</T>
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={closeImportCliHistoryDialog}>
                {progress === null ? gt`Cancel` : gt`Done`}
              </Button>
              {retryPlan.length > 0 ? (
                <Button
                  variant="outline"
                  disabled={!canImport}
                  onClick={() => void runImport(retryPlan)}
                >
                  <T>Retry failed</T>
                </Button>
              ) : null}
              <Button
                disabled={!canImport || selectedPlan.length === 0}
                onClick={() => void runImport(selectedPlan)}
              >
                {gt`Import ${plural({ count: selectedPlan.length }, { one: part`${{ count: selectedPlan.length }} folder`, other: part`${{ count: selectedPlan.length }} folders` })}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function FolderRow(props: {
  readonly candidate: AgentSessionProjectCandidate;
  readonly nested: boolean;
  readonly disabled: boolean;
  readonly selection: AgentSessionFolderSelection | undefined;
  readonly sessions: FolderSessions | undefined;
  readonly progress: AgentSessionImportProgress | null;
  readonly currentKey: string | null;
  readonly onExpand: () => void;
  readonly onLoadMore: () => void;
  readonly onFolderChecked: (checked: boolean) => void;
  readonly onSessionChecked: (session: AgentSessionListItem, checked: boolean) => void;
}) {
  const gt = useGT();
  const { candidate, selection, sessions } = props;
  const isPartial = selection !== undefined && selection !== "all";
  return (
    <Collapsible
      onOpenChange={(open) => {
        if (open) props.onExpand();
      }}
    >
      <div
        className={
          props.nested
            ? "flex items-center gap-2.5 rounded-md py-1.5 pr-2 pl-5 hover:bg-muted/40"
            : "flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/40"
        }
      >
        <Checkbox
          aria-label={gt`Import ${{ title: candidate.title }}`}
          checked={selection !== undefined && !isPartial}
          indeterminate={isPartial}
          disabled={props.disabled}
          onCheckedChange={(checked) => props.onFolderChecked(checked === true)}
        />
        <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-1.5 text-left">
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90" />
          <span className="min-w-0 flex-1 truncate">
            <span className="text-sm">{candidate.title}</span>{" "}
            <span className="font-mono text-2xs text-muted-foreground">{candidate.path}</span>
          </span>
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {gt`${plural({ count: candidate.threadCount }, { one: part`${{ count: candidate.threadCount }} session`, other: part`${{ count: candidate.threadCount }} sessions` })}`}
            {candidate.alreadyImported ? ` · ${gt`project exists`}` : ""}
          </span>
        </CollapsibleTrigger>
      </div>
      <CollapsiblePanel>
        <div className="pb-1 pl-11">
          {sessions === undefined || sessions.status === "loading" ? (
            <div className="flex items-center gap-2 py-2 text-muted-foreground text-xs">
              <Spinner size="sm" />
              <T>Loading sessions</T>
            </div>
          ) : sessions.status === "error" ? (
            <p className="py-2 text-destructive text-xs">{sessions.message}</p>
          ) : sessions.listing.sessions.length === 0 ? (
            <p className="py-2 text-muted-foreground text-xs">
              <T>No sessions in this period.</T>
            </p>
          ) : (
            <>
              {sessions.listing.sessions.map((session) => (
                <SessionRow
                  key={agentSessionKey(session)}
                  session={session}
                  checked={
                    selection === "all"
                      ? defaultSelectedAgentSessions([session], sessions.listing.listedAtMs)
                          .length > 0
                      : selection?.has(agentSessionKey(session)) === true
                  }
                  recentlyActive={isAgentSessionRecentlyActive(
                    session,
                    sessions.listing.listedAtMs,
                  )}
                  result={props.progress?.sessions.get(agentSessionKey(session))?.result}
                  importing={props.currentKey === agentSessionKey(session)}
                  disabled={props.disabled}
                  onCheckedChange={(checked) => props.onSessionChecked(session, checked)}
                />
              ))}
              {sessions.moreError !== null ? (
                <p className="py-1 text-destructive text-xs">{sessions.moreError}</p>
              ) : null}
              {sessions.listing.nextCursor !== undefined ? (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={props.disabled || sessions.loadingMore}
                  onClick={props.onLoadMore}
                >
                  {sessions.loadingMore ? gt`Loading...` : gt`Show older sessions`}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function SessionRow(props: {
  readonly session: AgentSessionListItem;
  readonly checked: boolean;
  readonly recentlyActive: boolean;
  readonly result: AgentSessionImportStatus | undefined;
  readonly importing: boolean;
  readonly disabled: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { session, result } = props;
  const label = providerLabel(session.provider);
  const imported =
    session.importedThreadId !== null ||
    result?.status === "imported" ||
    result?.status === "already-imported";
  return (
    <label className="flex min-w-0 cursor-pointer items-center gap-2.5 py-1 has-disabled:cursor-default">
      <Checkbox
        checked={props.checked && !imported}
        disabled={props.disabled || imported}
        onCheckedChange={(checked) => props.onCheckedChange(checked === true)}
      />
      <span role="img" aria-label={label}>
        <ProviderInstanceIcon
          driverKind={ProviderDriverKind.make(session.provider)}
          displayName={label}
          iconClassName="size-3.5"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">
          {session.title.trim() || gt`Untitled session`}
        </span>
        {props.recentlyActive && !imported ? (
          <span className="block text-warning-foreground text-xs">
            <T>May still be open in a terminal. Close it there first.</T>
          </span>
        ) : null}
        {result?.status === "failed" ? (
          <span className="block text-destructive text-xs">{result.reason}</span>
        ) : null}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs">
        {props.importing ? (
          <Spinner size="sm" />
        ) : imported ? (
          gt`Imported`
        ) : (
          formatRelativeTimeLabel(session.updatedAt, m)
        )}
      </span>
    </label>
  );
}
