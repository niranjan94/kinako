import { it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  VoiceAgentId,
  VoiceProviderId,
  type PhoneCall,
  type PhoneCallSettingsPatch,
  type VoiceAgent,
} from "@t3tools/contracts/phoneCalls";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { mergePhoneCallSettings } from "@t3tools/shared/phoneCalls";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PublicRoute from "../publicRoute/PublicRoute.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as PhoneCalls from "./PhoneCalls.ts";
import * as PhoneCallStore from "./PhoneCallStore.ts";
import * as VoiceAgents from "./VoiceAgents.ts";

const threadId = ThreadId.make("thread-caller");
const requestId = RuntimeRequestId.make("request-1");
const quick = VoiceAgentId.make("quick");
const provider = VoiceProviderId.make("smallest");
const stamp = "2026-01-01T00:00:00.000Z";

const agent: VoiceAgent = {
  name: "Quick question",
  providerId: provider,
  openingLine: "Hi.",
  instructions: "Be brief.",
  language: "en",
  voice: { id: "blake", name: "Blake" },
  maxMinutes: 5,
  voicemailMessage: null,
  liveLookups: true,
  variables: [],
  updatedAt: stamp,
};

const callSettings = (change: {
  readonly agent?: Partial<VoiceAgent>;
  readonly quiet?: boolean;
}): PhoneCallSettingsPatch => ({
  providers: {
    [provider]: {
      kind: "smallest",
      fromNumber: "+14155550199",
      apiKey: "sk_test",
      updatedAt: stamp,
    },
  },
  agents: { [quick]: { ...agent, ...change.agent } },
  publications: {
    [quick]: {
      providerId: provider,
      providerAgentId: "agent-1",
      state: "live",
      version: stamp,
      liveVersion: stamp,
      environmentId: EnvironmentId.make("environment-1"),
      updatedAt: stamp,
    },
  },
  preferences: {
    phoneNumber: "+14155550100",
    defaultAgentId: quick,
    triggers: {
      agent: { enabled: true, minutes: 0, agentId: null },
      question: { enabled: true, minutes: 10, agentId: null },
      approval: { enabled: true, minutes: 10, agentId: null },
      finished: { enabled: false, minutes: 30, agentId: null },
      failed: { enabled: false, minutes: 0, agentId: null },
    },
    // The test clock starts at midnight UTC.
    quietHours: { enabled: change.quiet === true, start: "22:00", end: "08:00", timeZone: "UTC" },
    updatedAt: stamp,
  },
});

type Questions = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "user_input_request" }
>["questions"];
const shipQuestion: Questions = [
  {
    id: "ship",
    header: "Ship",
    question: "Ship it?",
    options: [{ label: "Yes", description: "Now" }],
  },
];

const writeQuestion = Effect.fn("writeQuestion")(function* (
  questions: Questions,
  status: "waiting" | "completed",
) {
  const events = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const instanceId = ProviderInstanceId.make("codex");
  yield* events.write({
    events: [
      {
        id: EventId.make(`question-${status}`),
        type: "turn-item.updated",
        threadId,
        providerInstanceId: instanceId,
        occurredAt: now,
        payload: {
          type: "user_input_request",
          id: TurnItemId.make("item-question"),
          threadId,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status,
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          requestId,
          questions,
        },
      },
    ],
  });
});

/** The thread as the server stores it, allowed to call, with a question in it. */
const seedThread = Effect.fn("seedThread")(function* (questions: Questions) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const instanceId = ProviderInstanceId.make("codex");
  yield* threads.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create"),
    threadId,
    projectId: ProjectId.make("project:mcp-test"),
    title: "Ship",
    modelSelection: { instanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  yield* threads.dispatch({
    type: "thread.phone-calls.set",
    commandId: CommandId.make("allow"),
    threadId,
    phoneCalls: { allowed: true },
  });
  yield* writeQuestion(questions, "waiting");
});

const metrics = (values: Record<string, unknown>) => ({
  dispositionMetrics: Object.entries(values).map(([identifier, value]) => ({ identifier, value })),
});
const answered = {
  status: "completed",
  duration: 42,
  transcript: [
    { role: "agent", content: "Ship it?" },
    { role: "user", content: "Yes, go." },
  ],
  postCallAnalytics: metrics({
    decision: "Yes, go.",
    instructions: "",
    call_back_in_minutes: 0,
    answered_by: "person",
  }),
};

/** One thread, one phone and a voice provider whose call log the test writes. */
const makeWorld = (change: Parameters<typeof callSettings>[0] = {}) => {
  const base = McpToolAccessTestkit.liveThreadShell(threadId);
  const state = {
    shell: {
      ...base,
      activeRunId: null,
      phoneCalls: { allowed: true },
    } as OrchestrationV2ThreadShell,
    log: { status: "pending" } as Record<string, unknown>,
    dialed: [] as Array<{ readonly variables: Record<string, unknown> }>,
    aborted: 0,
    shown: [] as Array<PhoneCall>,
    answers: [] as Array<unknown>,
    refuseAnswers: false,
    sent: [] as Array<string>,
    refuseMessages: false,
    written: "Two refund tests." as string | ((prompt: string) => string),
    whileWriting: Effect.void as Effect.Effect<unknown>,
  };
  const layerHttp = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const body = () =>
          request.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : {};
        if (request.url.endsWith("/conversation/outbound")) {
          state.dialed.push(body());
          return Response.json({ data: { conversationId: `CALL-${state.dialed.length}` } });
        }
        if (request.url.endsWith("/conversation/abort")) {
          state.aborted += 1;
          state.log = { status: "aborted" };
          return Response.json({ data: {} });
        }
        return Response.json({ data: state.log });
      }).pipe(Effect.map((response) => HttpClientResponse.fromWeb(request, response))),
    ),
  );
  /** Real orchestration, with what the test decides about the thread laid over it. */
  const layerThreads = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
      ThreadManagementService.ThreadManagementService.of({
        ...real,
        getThreadShell: () => Effect.sync(() => state.shell),
        sendToThread: (input) => {
          if (state.refuseMessages) return Effect.die("The thread could not be written.");
          state.sent.push(input.text);
          return Effect.succeed({} as never);
        },
        dispatch: (command) => {
          if (command.type === "runtime-request.respond") {
            if (state.refuseAnswers) return Effect.die("The thread could not be written.");
            return Effect.sync(() => {
              state.answers.push(command.answers);
              return { sequence: 1, storedEvents: [] };
            });
          }
          if (command.type === "thread.phone-call.record") state.shown.push(command.call);
          return real.dispatch(command);
        },
      }),
    ),
  );
  const layerTextGeneration = Layer.effect(
    TextGeneration.TextGeneration,
    Effect.map(TextGeneration.TextGeneration, (real) =>
      TextGeneration.TextGeneration.of({
        ...real,
        generateThreadAnswer: ({ prompt }) =>
          Effect.suspend(() => state.whileWriting).pipe(
            Effect.map(() => ({
              answer: typeof state.written === "string" ? state.written : state.written(prompt),
            })),
          ),
      }),
    ),
  );
  const layerStores = PhoneCallStore.layer.pipe(
    Layer.provideMerge(
      McpToolkitSupport.makeMcpTestBaseLayer({
        name: "phone-calls",
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          phoneCalls: mergePhoneCallSettings(
            DEFAULT_SERVER_SETTINGS.phoneCalls,
            callSettings(change),
          ),
        },
      }),
    ),
  );
  /** Builds the service anew, as a restart does, over the same stores. */
  const start = PhoneCalls.layer.pipe(
    Layer.provide(VoiceAgents.layer),
    Layer.provide(
      Layer.mergeAll(
        layerThreads,
        layerTextGeneration,
        layerHttp,
        PublicRoute.layerTest({ hostname: Effect.succeed("desk.example.com") }),
        // Tests run the due work themselves.
        Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
      ),
    ),
  );
  return { state, start, layerStores };
};

const waitingSince = (at: DateTime.Utc) => ({
  pendingRuntimeRequest: { id: requestId, kind: "user_input" as const, createdAt: at },
  lastVisitedAt: null,
});

type Calls = PhoneCalls.PhoneCalls["Service"];

/** `run` builds the service anew each time, as a restart does, over the same stores. */
const scenario = <E>(
  world: ReturnType<typeof makeWorld>,
  body: (
    run: <A, F>(use: (calls: Calls) => Effect.Effect<A, F>) => Effect.Effect<A, F>,
    store: PhoneCallStore.PhoneCallStore["Service"],
  ) => Effect.Effect<void, E, EventSink.EventSinkV2>,
  questions = shipQuestion,
) =>
  Effect.gen(function* () {
    yield* seedThread(questions);
    const store = yield* PhoneCallStore.PhoneCallStore;
    const context = yield* Effect.context<Layer.Services<typeof world.start>>();
    yield* body(
      (use) =>
        PhoneCalls.PhoneCalls.pipe(
          Effect.flatMap(use),
          Effect.provide(world.start.pipe(Layer.orDie)),
          Effect.provideContext(context),
        ),
      store,
    );
  }).pipe(Effect.provide(world.layerStores));

const due = (calls: Calls) => calls.runDueWork;
const ask = (calls: Calls) => calls.callForAgent({ threadId, reason: "Ship it?", variables: {} });

it.effect("rings once for a waiting question and answers it, also across a restart", () => {
  const world = makeWorld();
  const { state } = world;
  return scenario(world, (run) =>
    Effect.gen(function* () {
      state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
      yield* TestClock.adjust("9 minutes");
      yield* run(due);
      expect(state.dialed).toHaveLength(0);
      yield* TestClock.adjust("1 minute");
      yield* run(due);
      expect(state.dialed[0]!.variables.pending_question).toContain("Ship it?");
      state.log = answered;
      yield* run(due);
      yield* run(due);
      expect(state.answers).toEqual([{ ship: "Yes, go." }]);
      expect(state.shown.at(-1)).toMatchObject({ state: "ended", outcome: "answered" });
      expect(state.dialed).toHaveLength(1);
    }),
  );
});

it.effect("settles a question that takes only its listed choices, or says it could not", () => {
  const world = makeWorld();
  const { state } = world;
  const choices: Questions = [
    {
      id: "style",
      header: "Style",
      question: "Strict schemas or UI flexibility?",
      options: [
        { label: "Strict schemas (Recommended)", description: "Safe", value: "strict" },
        { label: "UI flexibility", description: "Loose", value: "ui" },
      ],
      allowCustomAnswer: false,
    },
  ];
  return scenario(
    world,
    (run) =>
      Effect.gen(function* () {
        state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
        // As a phone line heard it.
        const heard = "Go with UI, keep it short, flexible";
        const log = {
          ...answered,
          transcript: [{ role: "user", content: heard }],
          postCallAnalytics: metrics({ decision: heard, answered_by: "person" }),
        };
        for (const written of ["Either one", "UI flexibility"]) {
          state.written = written;
          state.log = { status: "pending" };
          yield* run((calls) => calls.callNow({ threadId }));
          state.log = log;
          yield* run(due);
          if (written === "Either one") {
            expect(state.answers).toEqual([]);
            expect(state.shown.at(-1)?.problem).toContain("still waiting");
          }
        }
        expect(state.answers).toEqual([{ style: "ui" }]);
        expect(state.shown.at(-1)?.problem).toBeUndefined();
      }),
    choices,
  );
});

it.effect(
  "never rings for a question the user has seen, and stops ringing once they answer",
  () => {
    const world = makeWorld();
    const { state } = world;
    return scenario(world, (run) =>
      Effect.gen(function* () {
        const asked = yield* DateTime.now;
        state.shell = { ...state.shell, ...waitingSince(asked), lastVisitedAt: asked };
        yield* TestClock.adjust("1 hour");
        yield* run(due);
        expect(state.dialed).toHaveLength(0);
        state.shell = { ...state.shell, lastVisitedAt: null };
        yield* run(due);
        expect(state.dialed).toHaveLength(1);
        state.shell = { ...state.shell, pendingRuntimeRequest: null };
        yield* run(due);
        expect(state.aborted).toBe(1);
        yield* run(due);
        expect(state.shown.at(-1)).toMatchObject({ outcome: "cancelled" });
      }),
    );
  },
);

it.effect("holds a call through quiet hours and drops it when the wait is over by then", () => {
  const world = makeWorld({ quiet: true });
  const { state } = world;
  return scenario(world, (run) =>
    Effect.gen(function* () {
      expect(yield* run(ask).pipe(Effect.flip)).toMatchObject({ reason: "quiet-hours" });
      state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
      yield* TestClock.adjust("10 minutes");
      yield* run(due);
      expect(state.shown.at(-1)).toMatchObject({
        state: "held",
        heldUntil: "1970-01-01T08:00:00.000Z",
      });
      state.shell = { ...state.shell, pendingRuntimeRequest: null };
      yield* TestClock.adjust("8 hours");
      yield* run(due);
      expect(state.shown.at(-1)).toMatchObject({ state: "ended", outcome: "cancelled" });
      expect(state.dialed).toHaveLength(0);
    }),
  );
});

it.effect("rings one phone at a time and only from a thread the user allowed", () => {
  const world = makeWorld();
  const { state } = world;
  return scenario(world, (run) =>
    Effect.gen(function* () {
      const allowed = state.shell;
      state.shell = { ...allowed, phoneCalls: { allowed: false } };
      expect(yield* run(ask).pipe(Effect.flip)).toMatchObject({ reason: "not-allowed" });
      state.shell = allowed;
      const call = yield* run(ask);
      expect(yield* run(ask).pipe(Effect.flip)).toMatchObject({ reason: "call-in-progress" });
      const other = ThreadId.make("thread-other");
      expect(
        yield* run((calls) =>
          calls.follow({ threadId: other, callId: call.callId, wait: Duration.zero }),
        ).pipe(Effect.flip),
      ).toMatchObject({ reason: "unknown-call" });
      expect(state.dialed).toHaveLength(1);
    }),
  );
});

it.effect("refuses a call with a missing variable before anything rings", () => {
  const world = makeWorld({
    agent: { variables: [{ name: "version", description: "", required: true }] },
  });
  const { state } = world;
  return scenario(world, (run) =>
    Effect.gen(function* () {
      const refused = yield* run(ask).pipe(Effect.flip);
      expect(refused).toMatchObject({
        reason: "invalid-variables",
        message: expect.stringContaining("Missing: version."),
      });
      // Kinako cannot fill it either, so its own triggers leave this agent alone.
      state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
      yield* TestClock.adjust("10 minutes");
      yield* run(due);
      expect(state.dialed).toHaveLength(0);
      yield* run((calls) =>
        calls.callForAgent({ threadId, reason: "Ship it?", variables: { version: "1.2" } }),
      );
      expect(state.dialed[0]!.variables.version).toBe("1.2");
    }),
  );
});

it.effect("calls back once at the time the user asked for", () => {
  const world = makeWorld();
  const { state } = world;
  return scenario(world, (run) =>
    Effect.gen(function* () {
      yield* run(ask);
      state.log = {
        ...answered,
        postCallAnalytics: metrics({ decision: "", call_back_in_minutes: 30 }),
      };
      yield* run(due);
      state.log = { status: "no_answer" };
      yield* TestClock.adjust("29 minutes");
      yield* run(due);
      expect(state.dialed).toHaveLength(1);
      yield* TestClock.adjust("1 minute");
      yield* run(due);
      yield* run(due);
      expect(state.shown.at(-1)).toMatchObject({ cause: "later", outcome: "no_answer" });
      yield* TestClock.adjust("2 hours");
      yield* run(due);
      expect(state.dialed).toHaveLength(2);
    }),
  );
});

it.effect("passes an answer and its instructions on again until the thread takes both", () => {
  const world = makeWorld();
  const { state } = world;
  return scenario(
    world,
    (run) =>
      Effect.gen(function* () {
        state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
        state.written = "Yes";
        yield* run((calls) => calls.callNow({ threadId }));
        state.log = {
          ...answered,
          postCallAnalytics: metrics({ decision: "Yes", instructions: "Tell the team." }),
        };
        state.refuseAnswers = true;
        state.refuseMessages = true;
        yield* run(due);
        expect(state.answers).toEqual([]);
        state.refuseAnswers = false;
        yield* run(due);
        expect(state.answers).toEqual([{ ship: "Yes" }]);
        expect(state.shown.at(-1)).toMatchObject({ state: "calling" });
        yield* writeQuestion(shipQuestion, "completed");
        state.refuseMessages = false;
        yield* run(due);
        expect(state.sent).toEqual(["Tell the team."]);
        expect(state.shown.at(-1)).toMatchObject({ state: "ended", outcome: "answered" });
      }),
    shipQuestion.map((question) => ({ ...question, allowCustomAnswer: false })),
  );
});

it.effect("answers each question of a request, and leaves it open when one was skipped", () => {
  const world = makeWorld();
  const { state } = world;
  const option = (label: string) => ({ label, description: label });
  const several: Questions = [
    ...shipQuestion,
    {
      id: "where",
      header: "Where",
      question: "Which regions?",
      options: [option("Europe"), option("Asia"), option("America")],
      multiSelect: true,
    },
  ];
  return scenario(
    world,
    (run) =>
      Effect.gen(function* () {
        state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
        for (const regions of ["NONE", "Europe\nAsia"]) {
          state.written = (prompt) => (prompt.includes("Question: Ship it?") ? "Yes" : regions);
          state.log = { status: "pending" };
          yield* run((calls) => calls.callNow({ threadId }));
          state.log = answered;
          yield* run(due);
        }
        expect(state.answers).toEqual([{ ship: "Yes", where: ["Europe", "Asia"] }]);
      }),
    several,
  );
});

it.effect("checks a held call again before it rings", () => {
  const world = makeWorld({ quiet: true });
  const { state } = world;
  return scenario(world, (run) =>
    Effect.gen(function* () {
      state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
      yield* TestClock.adjust("10 minutes");
      yield* run(due);
      expect(state.shown.at(-1)).toMatchObject({ state: "held" });
      state.shell = {
        ...state.shell,
        phoneCalls: {
          allowed: true,
          triggers: { question: { enabled: false, minutes: 10, agentId: null } },
        },
      };
      yield* TestClock.adjust("8 hours");
      yield* run(due);
      expect(state.dialed).toHaveLength(0);
      expect(state.shown.at(-1)).toMatchObject({ state: "ended", outcome: "cancelled" });
    }),
  );
});

it.effect(
  "stops ringing about a question answered in Kinako, even on a call they asked for",
  () => {
    const world = makeWorld();
    const { state } = world;
    return scenario(world, (run) =>
      Effect.gen(function* () {
        state.shell = { ...state.shell, ...waitingSince(yield* DateTime.now) };
        yield* run((calls) => calls.callNow({ threadId }));
        yield* run(due);
        expect(state.aborted).toBe(0);
        yield* writeQuestion(shipQuestion, "completed");
        yield* run(due);
        expect(state.aborted).toBe(1);
      }),
    );
  },
);

it.effect("does not answer a lookup, or reopen the call, once they hang up", () => {
  const world = makeWorld();
  const { state } = world;
  return scenario(world, (run) =>
    run((calls) =>
      Effect.gen(function* () {
        const { callId } = yield* calls.callNow({ threadId });
        const token = String(state.dialed[0]!.variables.lookup_token);
        state.log = answered;
        state.whileWriting = calls.runDueWork.pipe(Effect.orDie);
        const told = yield* calls.lookup({ callId, token, question: "Which tests failed?" });
        expect(Option.isNone(told)).toBe(true);
        expect(yield* calls.get(callId)).toMatchObject({ state: "ended", outcome: "answered" });
      }),
    ),
  );
});

it.effect("answers lookups only for the running call that holds the token", () => {
  const world = makeWorld();
  const { state } = world;
  return scenario(world, (run, store) =>
    Effect.gen(function* () {
      const { callId } = yield* run(ask);
      const { lookup_token, lookup_host, lookup_id } = state.dialed[0]!.variables;
      const token = String(lookup_token);
      expect({ lookup_host, lookup_id }).toEqual({
        lookup_host: "desk.example.com",
        lookup_id: callId,
      });
      expect(JSON.stringify(yield* store.get(callId))).not.toContain(token);
      const lookup = (input: { readonly callId?: string; readonly token?: string }) =>
        run((calls) => calls.lookup({ callId, token, question: "Which tests failed?", ...input }));
      expect(yield* lookup({})).toEqual(Option.some("Two refund tests."));
      expect(state.shown.at(-1)!.lookups).toEqual([
        { question: "Which tests failed?", answer: "Two refund tests." },
      ]);
      expect(yield* lookup({ token: "wrong" })).toEqual(Option.none());
      expect(yield* lookup({ token: "" })).toEqual(Option.none());
      expect(yield* lookup({ callId: "other" })).toEqual(Option.none());
      for (let asked = 1; asked < 20; asked += 1) yield* lookup({});
      expect(yield* lookup({})).toEqual(Option.none());
      state.log = answered;
      const held = (yield* store.get(callId))!;
      yield* store.save({ ...held, lookupCount: 0 });
      yield* run(due);
      expect(yield* lookup({})).toEqual(Option.none());
    }),
  );
});

it.effect(
  "keeps no address for a machine without a public route, so a blank token opens nothing",
  () => {
    const world = makeWorld({ agent: { liveLookups: false } });
    const { state } = world;
    return scenario(world, (run) =>
      Effect.gen(function* () {
        const { callId } = yield* run(ask);
        expect(state.dialed[0]!.variables).toMatchObject({ lookup_host: "", lookup_token: "" });
        expect(
          yield* run((calls) => calls.lookup({ callId, token: "", question: "Anything?" })),
        ).toEqual(Option.none());
      }),
    );
  },
);
