import * as NodeURL from "node:url";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import {
  decodeProviderReplayNdjson,
  materializeReplayTranscriptWorkspace,
} from "@t3tools/provider-testing/replayTranscript";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as McpServer from "effect/ai/McpServer";
import * as McpSchema from "effect/ai/McpSchema";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as ProviderReplayHarness from "../../../../testkit/ProviderReplayHarness.ts";
import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import { CodexOrchestratorReplayHarness } from "../../../orchestration-v2/Adapters/CodexAdapter.testkit.ts";
import * as CommandReceiptStore from "../../../orchestration-v2/CommandReceiptStore.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import { descriptorOf } from "../../../peer/PeerLinks.testkit.ts";
import * as PeerMcpClient from "../../../peer/PeerMcpClient.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ProviderRegistryMock from "../../../provider/testUtils/providerRegistryMock.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const parentThreadId = ThreadId.make("thread:mcp-fork-toolkit-parent");
const projectId = ProjectId.make("project:mcp-fork-toolkit");
const environmentId = EnvironmentId.make("environment:follow-up");
const codexInstanceId = ProviderInstanceId.make("codex");
const codexModel = "gpt-5.4";
const parentPrompt = "Keep this parent turn active while orchestration tools are tested.";
const delegatedPrompt = "Inspect the delegated API boundary and return the result.";

const codexSelection = {
  instanceId: codexInstanceId,
  model: codexModel,
} satisfies ModelSelection;

const delegatedTaskStatusTranscriptFile = new URL(
  "../../../../testkit/fixtures/delegated_task_status/codex_transcript.ndjson",
  import.meta.url,
);

// The parent turn only needs to start, so the delegated task recording serves as its provider.
const readParentTranscript = Effect.fn("readParentTranscript")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(NodeURL.fileURLToPath(delegatedTaskStatusTranscriptFile));
    const threadNames = ["MCP replay parent", delegatedPrompt];
    const transcript = yield* decodeProviderReplayNdjson(
      text.replace(
        /"name":"Replay fixture: delegated_task_status"/g,
        () => `"name":${JSON.stringify(threadNames.shift())}`,
      ),
    );
    return {
      ...transcript,
      entries: transcript.entries.filter((entry) => entry.type !== "runtime_exit"),
    };
  },
  Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const codexProviderSnapshot: ServerProvider = {
  instanceId: codexInstanceId,
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-06-17T00:00:00.000Z",
  models: [{ slug: codexModel, name: codexModel, isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
};

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "fork-mcp-test", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "fork-mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

describe("fork MCP toolkit", () => {
  it.live("records agent-suggested follow-ups and keeps a started follow-up started", () =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("suggested-follow-up");
      const rawTranscript = yield* readParentTranscript();
      const transcript = yield* CodexOrchestratorReplayHarness.decodeTranscript(
        materializeReplayTranscriptWorkspace(rawTranscript, cwd),
      );
      const layerDatabase = SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer));
      const layerConfig = ServerConfig.layerTest(process.cwd(), {
        prefix: "t3-fork-mcp-toolkit-",
      }).pipe(Layer.provide(NodeServices.layer));
      const layerSettings = ServerSettings.layerTest();
      const layerEnvironment = Layer.succeed(
        ServerEnvironment.ServerEnvironment,
        ServerEnvironment.ServerEnvironment.of({
          getEnvironmentId: Effect.succeed(environmentId),
          getDescriptor: Effect.succeed(descriptorOf(environmentId, "MCP Replay")),
        }),
      );
      const layerSecrets = ServerSecretStore.layer.pipe(
        Layer.provideMerge(layerConfig),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      const layerOrchestrator = ProviderReplayHarness.layerProviderReplay(
        {
          name: "suggested-follow-up/codex",
          transcript,
          commands: [],
          runtimePolicyOverride: { cwd },
        },
        CodexOrchestratorReplayHarness,
        {
          databaseLayer: layerDatabase,
          continuationRequests: Layer.succeed(
            ProviderContinuationRequests.ProviderContinuationRequests,
            { offer: () => Effect.void, take: Effect.never },
          ),
        },
      );
      const layerThreads = ThreadManagementService.layer.pipe(
        Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
        Layer.provideMerge(
          ProjectionStore.layer.pipe(Layer.provide(layerDatabase), Layer.provide(NodeCrypto.layer)),
        ),
        Layer.provideMerge(Layer.merge(layerOrchestrator, layerSettings)),
        Layer.provideMerge(layerDatabase),
      );
      const layerPeers = PeerMcpClient.layer.pipe(
        Layer.provideMerge(PeerLinks.layer),
        Layer.provide(FetchHttpClient.layer),
      );
      const layerSupport = McpToolkitSupport.layerMcpToolkitSupport.pipe(
        Layer.provideMerge(layerPeers),
        Layer.provideMerge(layerEnvironment),
        Layer.provideMerge(layerSecrets),
        Layer.provideMerge(layerThreads),
        Layer.provide(FetchHttpClient.layer),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      const layerTest = McpHttpServer.layerForkToolkit.pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provide(
          CodexOrchestratorReplayHarness.makeProviderAdapterRegistryLayer(transcript).pipe(
            Layer.provide(McpProviderSessions.layer),
          ),
        ),
        Layer.provide(ProviderRegistryMock.layer([codexProviderSnapshot])),
        Layer.provideMerge(layerSupport),
      );

      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const server = yield* McpServer.McpServer;
        const parentCreate = yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:follow-up-parent:create"),
          threadId: parentThreadId,
          projectId,
          title: "MCP replay parent",
          modelSelection: codexSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:follow-up-parent:start"),
          threadId: parentThreadId,
          messageId: MessageId.make("message:follow-up-parent:start"),
          text: parentPrompt,
          attachments: [],
          modelSelection: codexSelection,
          dispatchMode: { type: "start_immediately" },
        });
        yield* orchestrator
          .streamStoredEventsFrom({
            threadId: parentThreadId,
            afterSequence: parentCreate.sequence,
          })
          .pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "provider-turn.updated" &&
                stored.event.payload.status === "running",
            ),
            Stream.runHead,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.die("Parent provider turn did not start."),
                onSome: () => Effect.void,
              }),
            ),
          );

        const invocation: McpInvocationContext.McpInvocationScope = {
          environmentId,
          requestNamespace: "mcp-provider-session-follow-up-parent",
          thread: {
            threadId: parentThreadId,
            providerSessionId: "mcp-provider-session-follow-up-parent",
            providerInstanceId: codexInstanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        };
        const invoke = (name: string, args: Record<string, unknown>) =>
          server
            .callTool({ name, arguments: args })
            .pipe(
              Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
              Effect.provideService(McpSchema.McpServerClient, client),
            );

        const followUpInput = {
          title: "Add retry queue tests",
          prompt: "Write tests for the retry queue in src/retry.ts.",
          clientRequestId: "follow-up-retry-tests",
        };
        const followUpCall = yield* invoke("t3_suggest_follow_up", followUpInput);
        expect(followUpCall.isError).toBe(false);
        const { followUpId } = followUpCall.structuredContent as { followUpId: string };
        const retriedFollowUp = yield* invoke("t3_suggest_follow_up", followUpInput);
        expect(retriedFollowUp.structuredContent).toEqual({ followUpId });
        const followUps = (yield* orchestrator.getThreadProjection(
          parentThreadId,
        )).turnItems.filter((item) => item.type === "follow_up");
        expect(followUps).toHaveLength(1);
        const followUp = followUps[0];
        if (followUp?.type !== "follow_up") {
          return yield* Effect.die(new Error("Follow-up card missing."));
        }
        expect(followUp).toMatchObject({
          id: followUpId,
          label: followUpInput.title,
          prompt: followUpInput.prompt,
          followUpStatus: "suggested",
        });
        const recordFollowUp = (
          suffix: string,
          followUpStatus: "suggested" | "started" | "dismissed",
          startedThreadId?: ThreadId,
        ) =>
          orchestrator.dispatch({
            type: "follow_up.record",
            commandId: CommandId.make(`command:test:follow-up-${suffix}`),
            threadId: parentThreadId,
            runId: followUp.runId!,
            nodeId: followUp.nodeId!,
            turnItemId: followUp.id,
            label: "Something else",
            prompt: "A different prompt.",
            followUpStatus,
            ...(startedThreadId === undefined ? {} : { startedThreadId }),
          });
        const followUpNow = () =>
          orchestrator
            .getThreadProjection(parentThreadId)
            .pipe(
              Effect.map((projection) =>
                projection.turnItems.find((item) => item.id === followUp.id),
              ),
            );
        yield* recordFollowUp("dismiss", "dismissed");
        expect(yield* followUpNow()).toMatchObject({
          followUpStatus: "dismissed",
          label: followUpInput.title,
          prompt: followUpInput.prompt,
        });
        yield* recordFollowUp("restore", "suggested");
        expect(yield* followUpNow()).toMatchObject({ followUpStatus: "suggested" });
        const startedThreadId = ThreadId.make("thread-follow-up-started");
        yield* recordFollowUp("start", "started", startedThreadId);
        yield* recordFollowUp("dismiss-after-start", "dismissed");
        expect(yield* followUpNow()).toMatchObject({
          followUpStatus: "started",
          startedThreadId,
        });
      }).pipe(Effect.provide(layerTest));
    }),
  );
});
