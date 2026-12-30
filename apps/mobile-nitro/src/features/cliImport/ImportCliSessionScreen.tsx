import { useAtomValue } from "@effect/atom-react";
import {
  isAgentSessionRecentlyActive,
  supportsAgentSessionImport,
} from "@t3tools/client-runtime/agentSessionImport";
import { agentSessionKey } from "@t3tools/client-runtime/agentSessionHistoryImport";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { AgentSessionListItem } from "@t3tools/contracts/agentSessions";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { FORK_DISPLAY_NAME } from "@t3tools/shared/forkBrand";
import { msg } from "gt-i18n";
import { useEffect, useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { projectAtomOrNone } from "../../state/threads.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert } from "../../ui/uikit.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { failureMessage, LoadingMessage } from "./cliImportUI.tsx";

type SessionsResult =
  | { readonly status: "error"; readonly message: string }
  | {
      readonly status: "loaded";
      readonly sessions: ReadonlyArray<AgentSessionListItem>;
      readonly loadedAtMs: number;
    };

function SessionRow(props: {
  readonly session: AgentSessionListItem;
  readonly recentlyActive: boolean;
  readonly actionLabel: string;
  readonly importing: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const title = props.session.title.trim() || m(msg("Untitled session"));
  const provider = props.session.provider === "claudeAgent" ? "Claude Code" : "Codex";
  return (
    <Pressable
      disabled={props.disabled}
      onPress={props.onPress}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 56,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 12,
        paddingBottom: 12,
      }}
      style={{ background: theme.groupedCard, cornerRadius: 16 }}
    >
      <ProviderIcon driver={props.session.provider} size={20} />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text
          fontSize={16}
          fontWeight="medium"
          color={theme.foreground}
          numberOfLines={2}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
        <Text fontSize={12} color={theme.muted} numberOfLines={1} ellipsizeMode="tail">
          {m(
            msg`${{ provider }} · ${{ time: formatRelativeTimeLabel(props.session.updatedAt, m) }}`,
          )}
        </Text>
        {props.recentlyActive ? (
          <Text fontSize={12} fontWeight="medium" color={theme.warningForeground} numberOfLines={0}>
            {m(msg("May still be open in a terminal. Close it there first."))}
          </Text>
        ) : null}
      </View>
      {props.importing ? (
        <ActivityIndicator />
      ) : (
        <Text
          fontSize={14}
          fontWeight="bold"
          color={props.disabled ? theme.muted : theme.primaryText}
        >
          {props.actionLabel}
        </Text>
      )}
    </Pressable>
  );
}

function ProjectSessions(props: { readonly project: EnvironmentProject }) {
  const m = useMessages();
  const { environmentId, id: projectId } = props.project;
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const supported = supportsAgentSessionImport(serverConfig);
  const canImport = useAtomValue(
    serverEnvironment.importAgentSession.permissionAtom(environmentId),
  );
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    readonly attempt: number;
    readonly result: SessionsResult;
  } | null>(null);
  const [importingKey, setImportingKey] = useState<string | null>(null);

  // Lists the project's terminal agent sessions from the server.
  useEffect(() => {
    if (!supported) return;
    let active = true;
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.listAgentSessions,
      { environmentId, input: { projectId } },
      { reportFailure: false },
    ).then((result) => {
      if (!active || isAtomCommandInterrupted(result)) return;
      setResponse({
        attempt,
        result:
          result._tag === "Success"
            ? { status: "loaded", sessions: result.value.sessions, loadedAtMs: Date.now() }
            : {
                status: "error",
                message: failureMessage(
                  squashAtomCommandFailure(result),
                  mNow(msg("The sessions could not be loaded.")),
                ),
              },
      });
    });
    return () => {
      active = false;
    };
  }, [attempt, environmentId, projectId, supported]);
  const state = response?.attempt === attempt ? response.result : null;

  // Replaces this screen, and the draft that opened it, with the thread.
  const openThread = (threadId: ThreadId) =>
    openAppLink({ kind: "thread", environmentId, threadId });

  const runImport = async (session: AgentSessionListItem) => {
    if (importingKey !== null) return;
    setImportingKey(agentSessionKey(session));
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
    setImportingKey(null);
    if (result._tag === "Success") openThread(result.value.threadId);
    else if (!isAtomCommandInterrupted(result)) {
      alert(
        mNow(msg("Could not import session")),
        failureMessage(
          squashAtomCommandFailure(result),
          mNow(msg("The session could not be imported.")),
        ),
      );
    }
  };

  if (serverConfig !== null && !supported) {
    return (
      <ListMessage
        icon="exclamationmark.triangle"
        title={m(msg("Not available on this environment"))}
        detail={m(
          msg`Update ${{ appName: FORK_DISPLAY_NAME }} on this environment to import CLI sessions.`,
        )}
      />
    );
  }
  if (serverConfig === null || state === null) {
    return <LoadingMessage label={m(msg("Loading sessions..."))} />;
  }
  if (state.status === "error") {
    return (
      <ListMessage
        icon="exclamationmark.triangle"
        title={m(msg("Could not load sessions"))}
        detail={state.message}
        actionLabel={m(msg("Try again"))}
        onAction={() => setAttempt((current) => current + 1)}
      />
    );
  }
  if (state.sessions.length === 0) {
    return (
      <ListMessage
        icon="terminal"
        title={m(msg("No sessions"))}
        detail={m(msg("No Claude Code or Codex sessions found for this folder."))}
      />
    );
  }
  return (
    <ScrollPage lazy gap={8} paddingTop={16} paddingBottom={24} paddingHorizontal={16}>
      {state.sessions.map((session) => {
        const key = agentSessionKey(session);
        const { importedThreadId } = session;
        return (
          <SessionRow
            key={key}
            session={session}
            recentlyActive={isAgentSessionRecentlyActive(session, state.loadedAtMs)}
            actionLabel={importedThreadId ? m(msg("Open")) : m(msg("Import"))}
            importing={importingKey === key}
            disabled={importedThreadId ? false : !canImport || importingKey !== null}
            onPress={() => {
              if (importedThreadId) openThread(importedThreadId);
              else void runImport(session);
            }}
          />
        );
      })}
    </ScrollPage>
  );
}

/** apps/mobile's ImportCliSessionRouteScreen: continues one of the project's terminal sessions. */
export function ImportCliSessionScreen() {
  const theme = useTheme();
  const m = useMessages();
  const params = useRoute().params as DetailRoutes["ImportCliSession"];
  const project = useAtomValue(projectAtomOrNone(params.environmentId, params.projectId));
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("Import CLI session")) }} />
      {project === null ? (
        <ListMessage
          icon="folder"
          title={m(msg("Project unavailable"))}
          detail={m(msg("This project is not on a connected environment."))}
        />
      ) : (
        <ProjectSessions key={`${project.environmentId}:${project.id}`} project={project} />
      )}
    </View>
  );
}
