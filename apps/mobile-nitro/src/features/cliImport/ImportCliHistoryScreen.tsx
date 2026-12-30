import { useAtomValue } from "@effect/atom-react";
import {
  AGENT_SESSION_AGE_WINDOWS,
  type AgentSessionAgeWindow,
  type AgentSessionImportFolder,
  agentSessionImportFailures,
  type AgentSessionImportProgress,
  agentSessionImportRetryPlan,
  AgentSessionProjectCreateInterrupted,
  applyAgentSessionImportEvent,
  createAgentSessionProjectEnsurer,
  DEFAULT_AGENT_SESSION_AGE_WINDOW,
  EMPTY_AGENT_SESSION_IMPORT_PROGRESS,
  groupAgentSessionProjects,
  runAgentSessionHistoryImport,
  summarizeAgentSessionImport,
  supportsAgentSessionHistoryImport,
} from "@t3tools/client-runtime/agentSessionHistoryImport";
import { buildProjectCreateCommand } from "@t3tools/client-runtime/operations/projects";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentSessionScanResult } from "@t3tools/contracts/agentSessions";
import { CommandId, type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { FORK_DISPLAY_NAME } from "@t3tools/shared/forkBrand";
import { msg, part, plural } from "gt-i18n";
import { useEffect, useRef, useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentProjects } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { ToggleRow } from "../settings/controls.tsx";
import { failureMessage, LoadingMessage } from "./cliImportUI.tsx";

type ScanState =
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "loaded"; readonly scan: AgentSessionScanResult };

const maxAgeInputFor = ({ maxAgeMs }: AgentSessionAgeWindow) =>
  maxAgeMs === undefined ? {} : { maxAgeMs };

const createProjectEnsurer = (environmentId: EnvironmentId) =>
  createAgentSessionProjectEnsurer({
    findProjectId: (path) =>
      findProjectByPath(
        appAtomRegistry
          .get(environmentProjects.projectsAtom)
          .filter((project) => project.environmentId === environmentId),
        path,
      )?.id ?? null,
    newIds: () => ({
      projectId: ProjectId.make(randomUUID()),
      commandId: CommandId.make(randomUUID()),
    }),
    createProject: async ({ projectId, commandId, folder }) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        projectEnvironment.create,
        {
          environmentId,
          input: {
            ...buildProjectCreateCommand({ commandId, projectId, workspaceRoot: folder.path }),
            title: folder.title,
            createWorkspaceRootIfMissing: false,
          },
        },
        { reportFailure: false },
      );
      if (result._tag === "Success") return;
      if (isAtomCommandInterrupted(result)) throw new AgentSessionProjectCreateInterrupted();
      throw new Error(
        failureMessage(squashAtomCommandFailure(result), mNow(msg("Could not add the project."))),
      );
    },
  });

function HistoryImport(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const theme = useTheme();
  const m = useMessages();
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const supported = supportsAgentSessionHistoryImport(serverConfig);
  const environmentLabel =
    useAtomValue(
      environmentPresentations.presentationAtom(environmentId),
      (presentation) => presentation?.entry.target.label,
    ) ?? m(msg("this environment"));
  const canImport = useAtomValue(
    serverEnvironment.importAgentSession.permissionAtom(environmentId),
  );
  const [ageWindow, setAgeWindow] = useState<AgentSessionAgeWindow>(
    DEFAULT_AGENT_SESSION_AGE_WINDOW,
  );
  const [scanAttempt, setScanAttempt] = useState(0);
  const scanRequestKey = `${ageWindow.key}:${scanAttempt}`;
  const [scanResponse, setScanResponse] = useState<{
    readonly requestKey: string;
    readonly state: ScanState;
  } | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [progress, setProgress] = useState<AgentSessionImportProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopRef = useRef(false);
  // One for the screen's life: it remembers the projects earlier runs added.
  const [ensureProject] = useState(() => createProjectEnsurer(environmentId));

  // Scans the server for terminal agent sessions in the chosen age window.
  useEffect(() => {
    if (!supported) return;
    let active = true;
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.scanAgentSessions,
      { environmentId, input: maxAgeInputFor(ageWindow) },
      { reportFailure: false },
    ).then((result) => {
      if (!active) return;
      setScanResponse({
        requestKey: scanRequestKey,
        state:
          result._tag === "Success"
            ? { status: "loaded", scan: result.value }
            : {
                status: "error",
                message: isAtomCommandInterrupted(result)
                  ? mNow(msg("Scanning was interrupted."))
                  : failureMessage(
                      squashAtomCommandFailure(result),
                      mNow(msg("The folders could not be scanned.")),
                    ),
              },
      });
    });
    return () => {
      active = false;
    };
  }, [ageWindow, environmentId, scanRequestKey, supported]);
  const scanState = scanResponse?.requestKey === scanRequestKey ? scanResponse.state : null;

  const runImport = async (plan: ReadonlyArray<AgentSessionImportFolder>) => {
    if (running || plan.length === 0) return;
    stopRef.current = false;
    setStopping(false);
    setRunning(true);
    setProgress((current) => current ?? EMPTY_AGENT_SESSION_IMPORT_PROGRESS);
    await runAgentSessionHistoryImport(plan, {
      nowMs: Date.now,
      listSessions: async (folder, cursor) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.listAgentSessions,
          {
            environmentId,
            input: {
              workspaceRoot: folder.path,
              ...maxAgeInputFor(ageWindow),
              ...(cursor === undefined ? {} : { cursor }),
            },
          },
          { reportFailure: false },
        );
        if (result._tag === "Success") return result.value;
        throw new Error(
          isAtomCommandInterrupted(result)
            ? mNow(msg("Listing sessions was interrupted."))
            : failureMessage(
                squashAtomCommandFailure(result),
                mNow(msg("Could not list sessions.")),
              ),
        );
      },
      ensureProject,
      importSession: async (projectId, session) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.importAgentSession,
          {
            environmentId,
            input: {
              projectId,
              providerInstanceId: session.providerInstanceId,
              providerSessionId: session.providerSessionId,
            },
          },
          { reportFailure: false },
        );
        if (result._tag === "Success") return result.value;
        throw new Error(
          isAtomCommandInterrupted(result)
            ? mNow(msg("The import was interrupted."))
            : failureMessage(
                squashAtomCommandFailure(result),
                mNow(msg("Could not import the session.")),
              ),
        );
      },
      shouldStop: () => stopRef.current,
      resolve: mNow,
      onEvent: (event) =>
        setProgress((current) =>
          applyAgentSessionImportEvent(current ?? EMPTY_AGENT_SESSION_IMPORT_PROGRESS, event),
        ),
    }).finally(() => {
      setRunning(false);
      setStopping(false);
      setSelectedPaths(new Set());
      setScanAttempt((attempt) => attempt + 1);
    });
  };

  if (serverConfig === null) return <LoadingMessage label={m(msg("Loading..."))} />;
  if (!supported) {
    return (
      <ListMessage
        icon="exclamationmark.triangle"
        title={m(msg("Not available on this environment"))}
        detail={m(
          msg`Update ${{ appName: FORK_DISPLAY_NAME }} on this environment to import CLI history.`,
        )}
      />
    );
  }

  const candidates = scanState?.status === "loaded" ? scanState.scan.candidates : [];
  const { repositories, other } = groupAgentSessionProjects(candidates);
  const sections = [
    ...repositories.map((group) => ({
      key: group.key,
      title: group.label,
      items: group.candidates,
    })),
    ...(other.length > 0 ? [{ key: "other", title: m(msg("Other folders")), items: other }] : []),
  ];
  const plan: ReadonlyArray<AgentSessionImportFolder> = candidates
    .filter((candidate) => selectedPaths.has(candidate.path))
    .map((candidate) => ({
      path: candidate.path,
      title: candidate.title,
      projectId: candidate.projectId ?? null,
      selection: "all",
    }));
  const retryPlan = progress === null ? [] : agentSessionImportRetryPlan(progress);
  const summary = progress === null ? null : summarizeAgentSessionImport(progress);
  const failures = progress === null ? [] : agentSessionImportFailures(progress, m);
  const toggleFolder = (path: string, checked: boolean) =>
    setSelectedPaths((current) => {
      const next = new Set(current);
      if (checked) next.add(path);
      else next.delete(path);
      return next;
    });

  return (
    <ScrollPage lazy gap={16} paddingTop={16} paddingBottom={24} paddingHorizontal={16}>
      <Text key="intro" fontSize={14} color={theme.muted} numberOfLines={0}>
        {m(
          msg`Claude Code and Codex sessions found on ${{ environmentLabel }}. Folders without a project are added as projects. Sessions that may still be open in a terminal are left out.`,
        )}
      </Text>
      <SegmentedControl
        key="window"
        options={AGENT_SESSION_AGE_WINDOWS.map((option) => ({
          value: option.key,
          label: m(option.label),
        }))}
        selected={ageWindow.key}
        onSelect={(key) => {
          if (running) return;
          const next = AGENT_SESSION_AGE_WINDOWS.find((option) => option.key === key);
          if (next === undefined) return;
          setAgeWindow(next);
          setSelectedPaths(new Set());
        }}
      />
      {summary === null ? null : (
        <GroupedSection
          key="results"
          title={
            running
              ? stopping
                ? m(msg("Stopping after current"))
                : m(msg("Importing"))
              : m(msg("Import results"))
          }
        >
          <View
            layout={{
              gap: 8,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 12,
              paddingBottom: 12,
            }}
          >
            <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
              {m(
                msg`${{ imported: summary.imported }} imported, ${{ alreadyImported: summary.alreadyImported }} already imported, ${{ failed: summary.failed }} failed.`,
              )}
            </Text>
            {failures.map((failure) => (
              <View key={failure.key}>
                <Text fontSize={14} fontWeight="medium" color={theme.foreground} numberOfLines={0}>
                  {failure.label}
                </Text>
                <Text fontSize={12} color={theme.danger} numberOfLines={0}>
                  {failure.reason}
                </Text>
              </View>
            ))}
          </View>
        </GroupedSection>
      )}
      <View key="actions" layout={{ gap: 8 }}>
        {running ? (
          <Button
            label={m(msg("Stop after current"))}
            fullWidth
            disabled={stopping}
            onPress={() => {
              stopRef.current = true;
              setStopping(true);
            }}
          />
        ) : (
          <>
            <Button
              label={m(
                msg`${plural({ count: plan.length }, { one: part`Import ${{ count: plan.length }} folder`, other: part`Import ${{ count: plan.length }} folders` })}`,
              )}
              tone="primary"
              fullWidth
              disabled={!canImport || plan.length === 0}
              onPress={() => void runImport(plan)}
            />
            {retryPlan.length > 0 ? (
              <Button
                label={m(msg("Retry failed"))}
                fullWidth
                disabled={!canImport}
                onPress={() => void runImport(retryPlan)}
              />
            ) : null}
          </>
        )}
      </View>
      {scanState === null ? (
        <LoadingMessage key="scanning" label={m(msg("Looking for sessions..."))} />
      ) : scanState.status === "error" ? (
        <ListMessage
          key="scan-error"
          icon="exclamationmark.triangle"
          title={m(msg("Could not scan folders"))}
          detail={scanState.message}
          actionLabel={m(msg("Try again"))}
          onAction={() => setScanAttempt((attempt) => attempt + 1)}
        />
      ) : candidates.length === 0 ? (
        <ListMessage
          key="empty"
          icon="terminal"
          title={m(msg("No sessions"))}
          detail={m(msg("No Claude Code or Codex sessions found in this period."))}
        />
      ) : null}
      {scanState?.status === "loaded" && scanState.scan.truncated ? (
        <Text key="truncated" fontSize={12} color={theme.muted} numberOfLines={0}>
          {m(msg("Scan limit reached. Some folders or sessions may be missing."))}
        </Text>
      ) : null}
      {sections.map((section) => (
        <GroupedSection key={`section:${section.key}`} title={section.title}>
          {section.items.map((candidate) => (
            <ToggleRow
              key={candidate.path}
              title={candidate.title}
              description={m(
                msg`${{ path: candidate.path }} · ${plural({ count: candidate.threadCount }, { one: part`${{ count: candidate.threadCount }} session`, other: part`${{ count: candidate.threadCount }} sessions` })}`,
              )}
              disabled={running}
              value={selectedPaths.has(candidate.path)}
              onChange={(checked) => toggleFolder(candidate.path, checked)}
            />
          ))}
        </GroupedSection>
      ))}
    </ScrollPage>
  );
}

/** apps/mobile's ImportCliHistoryRouteScreen: imports terminal sessions from every folder. */
export function ImportCliHistoryScreen() {
  const theme = useTheme();
  const m = useMessages();
  const { environmentId } = useRoute().params as DetailRoutes["ImportCliHistory"];
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("Import CLI history")) }} />
      <HistoryImport environmentId={environmentId} />
    </View>
  );
}
