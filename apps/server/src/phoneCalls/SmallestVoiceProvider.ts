import { PhoneCallError, type VoiceAgent } from "@t3tools/contracts/phoneCalls";
import {
  VOICE_AGENT_CALL_CONTEXT,
  VOICE_AGENT_LOOKUP_CONTEXT,
  VOICE_AGENT_NO_LOOKUP_CONTEXT,
} from "@t3tools/shared/phoneCalls";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { ProviderCallState, VoiceProvider, VoiceProviderAccess } from "./VoiceProvider.ts";

// https://docs.smallest.ai/api-reference/voice-agents
const AGENTS_API = "https://api.smallest.ai/atoms/v1";
const VOICE_MODEL = "lightning-v3.1-pro";
const AGENT_VOICE_MODEL = "waves_lightning_v3_1_pro";
const VOICES_API = `https://api.smallest.ai/waves/v1/${VOICE_MODEL}/get_voices`;
const REQUEST_TIMEOUT = Duration.seconds(20);
const SCAN_POLL_INTERVAL = Duration.seconds(2);
const SCAN_TIMEOUT = Duration.minutes(3);
const MAX_ERROR_LENGTH = 300;
const MAX_CALLBACK_MINUTES = 7 * 24 * 60;

const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  en: "english",
  hi: "hindi",
  mr: "marathi",
  gu: "gujarati",
  pa: "punjabi",
  bn: "bengali",
  or: "odia",
  ta: "tamil",
  te: "telugu",
  kn: "kannada",
  ml: "malayalam",
  es: "spanish",
  fr: "french",
  de: "german",
  it: "italian",
  nl: "dutch",
  sv: "swedish",
  pt: "portuguese",
  pl: "polish",
  ru: "russian",
  el: "greek",
  fi: "finnish",
  no: "norwegian",
  zh: "chinese",
  ja: "japanese",
  ko: "korean",
  id: "indonesian",
  ms: "malay",
  vi: "vietnamese",
  tr: "turkish",
  ar: "arabic",
};
const LANGUAGE_CODES = new Map(Object.entries(LANGUAGE_NAMES).map(([code, name]) => [name, code]));

const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

const CreatedAgent = Schema.Struct({
  data: Schema.Union([Schema.String, Schema.Struct({ _id: Schema.String })]),
});
const Branches = Schema.Struct({
  data: Schema.Struct({
    branches: Schema.Array(
      Schema.Struct({
        branch: Schema.Struct({ _id: Schema.String, isDefault: optional(Schema.Boolean) }),
      }),
    ),
  }),
});
const Revisions = Schema.Struct({
  data: Schema.Struct({
    revisions: Schema.Array(
      Schema.Struct({
        revisionNumber: optional(Schema.Number),
        securityCheck: optional(
          Schema.Struct({ status: optional(Schema.String), reason: optional(Schema.String) }),
        ),
      }),
    ),
  }),
});
const StartedCall = Schema.Struct({ data: Schema.Struct({ conversationId: Schema.String }) });
const CallLog = Schema.Struct({
  data: Schema.Struct({
    status: Schema.String,
    duration: optional(Schema.Number),
    transcript: optional(
      Schema.Array(
        Schema.Struct({ role: optional(Schema.String), content: optional(Schema.String) }),
      ),
    ),
    callFailureReason: optional(Schema.String),
    postCallAnalytics: optional(
      Schema.Struct({
        dispositionMetrics: optional(
          Schema.Array(Schema.Struct({ identifier: Schema.String, value: Schema.Unknown })),
        ),
      }),
    ),
  }),
});
const Numbers = Schema.Struct({
  data: optional(
    Schema.Struct({
      telephonyProducts: optional(Schema.Array(Schema.Unknown)),
      customProducts: optional(Schema.Array(Schema.Unknown)),
    }),
  ),
});
const decodeNumber = Schema.decodeUnknownOption(
  Schema.Struct({ attributes: Schema.Struct({ phoneNumber: Schema.String }) }),
);
const Voices = Schema.Struct({
  voices: Schema.Array(
    Schema.Struct({
      voiceId: Schema.String,
      displayName: Schema.String,
      tags: optional(
        Schema.Struct({
          language: optional(Schema.Array(Schema.String)),
          accent: optional(Schema.String),
          gender: optional(Schema.String),
        }),
      ),
    }),
  ),
});
const ErrorBody = Schema.Struct({
  errors: optional(Schema.Array(Schema.String)),
  message: optional(Schema.String),
  error_type: optional(Schema.String),
});

const unavailable = () =>
  new PhoneCallError({ reason: "unavailable", message: "Smallest AI could not be reached." });

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Smallest accepts only these characters in a name. */
const agentName = (name: string) =>
  name
    .replace(/[^a-zA-Z0-9 .,'_()&/-]/g, "")
    .trim()
    .slice(0, 50) || "Kinako voice agent";

const METRICS = [
  {
    identifier: "decision",
    dispositionMetricPrompt:
      "What did the user decide or answer, in one or two sentences in their own words? Leave it empty if they gave no decision or answer.",
    dispositionMetricType: "STRING",
  },
  {
    identifier: "instructions",
    dispositionMetricPrompt:
      "What did the user ask to be done, beyond their decision, in their own words? Leave it empty if nothing.",
    dispositionMetricType: "STRING",
  },
  {
    identifier: "call_back_in_minutes",
    dispositionMetricPrompt:
      "If the user asked to be called again later, how many minutes after this call? Answer 0 if they did not ask.",
    dispositionMetricType: "INTEGER",
  },
  {
    identifier: "answered_by",
    dispositionMetricPrompt: "Did a person answer the call, or voicemail or another recording?",
    dispositionMetricType: "ENUM",
    choices: ["person", "voicemail"],
  },
];

/** @public */
export function agentDraft(agent: VoiceAgent) {
  const context = agent.liveLookups ? VOICE_AGENT_LOOKUP_CONTEXT : VOICE_AGENT_NO_LOOKUP_CONTEXT;
  return {
    firstMessage: agent.openingLine,
    singlePromptConfig: {
      prompt: `${agent.instructions}\n\n${VOICE_AGENT_CALL_CONTEXT}\n\n${context}`.trim(),
      toolRefs: [],
      tools: [
        {
          type: "end_call",
          name: "end_call",
          description: "Ends the call once the user has nothing more to say.",
          enabled: true,
        },
        ...(agent.liveLookups
          ? [
              {
                type: "api_call",
                name: "ask_thread",
                description: "Answers the user's question about the work from the coding thread.",
                enabled: true,
                url: "https://{{lookup_host}}/api/hooks/voice_{{lookup_id}}/{{lookup_token}}",
                method: "POST",
                timeout: 16_000,
                headers: { "Content-Type": "application/json" },
                requestBody: '{"question":"{{question}}"}',
                llmParameters: [
                  {
                    name: "question",
                    description: "The user's question, in plain words",
                    type: "text",
                    required: true,
                  },
                ],
              },
            ]
          : []),
      ],
    },
    synthesizer: { voiceConfig: { model: AGENT_VOICE_MODEL, voiceId: agent.voice.id } },
    language: {
      default: agent.language,
      supported: [agent.language],
      switching: { isEnabled: false },
    },
    defaultVariables: Object.fromEntries(
      agent.variables.map((variable) => [variable.name, variable.default ?? ""]),
    ),
    voiceMailDetectionConfig: {
      enabled: true,
      endText: agent.voicemailMessage ?? "",
      waitForBeep: agent.voicemailMessage !== null,
    },
    sessionTimeoutConfig: { timeoutTimeInSecs: agent.maxMinutes * 60 },
    // Redaction could remove the part of an answer the thread needs.
    redactionConfig: { isEnabled: false },
    postCallAnalyticsConfig: { dispositionMetrics: METRICS },
  };
}

const ENDED: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "no_answer",
  "cancelled",
  "aborted",
]);

/** @public */
export function readCallLog(log: (typeof CallLog.Type)["data"]): ProviderCallState {
  const transcript = (log.transcript ?? []).flatMap(({ role, content }) =>
    content && (role === "agent" || role === "user") ? [{ role, content } as const] : [],
  );
  if (!ENDED.has(log.status)) {
    return { state: log.status === "active" || transcript.length > 0 ? "talking" : "ringing" };
  }
  const metrics = new Map(
    (log.postCallAnalytics?.dispositionMetrics ?? []).map(({ identifier, value }) => [
      identifier,
      value,
    ]),
  );
  const text = (name: string) => {
    const value = metrics.get(name);
    return typeof value === "string" && value.trim().toUpperCase() !== "N/A" ? value.trim() : "";
  };
  const userSpoke = transcript.some(({ role }) => role === "user");
  const voicemail = text("answered_by") === "voicemail";
  const outcome =
    log.status === "completed"
      ? voicemail
        ? "voicemail"
        : userSpoke
          ? "answered"
          : "no_answer"
      : log.status === "no_answer"
        ? "no_answer"
        : log.status === "failed"
          ? "failed"
          : "cancelled";
  const callBack = Number(metrics.get("call_back_in_minutes"));
  const answered = outcome === "answered";
  return {
    state: "ended",
    outcome,
    complete: log.status !== "completed" || metrics.size > 0,
    ...(log.duration == null ? {} : { durationSeconds: log.duration }),
    ...(outcome === "failed"
      ? { problem: log.callFailureReason || "Smallest AI gave no reason." }
      : {}),
    transcript,
    decision: answered ? text("decision") : "",
    instructions: answered ? text("instructions") : "",
    ...(answered && callBack >= 1
      ? { callBackInMinutes: Math.min(Math.round(callBack), MAX_CALLBACK_MINUTES) }
      : {}),
  };
}

export const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;

  const send = Effect.fn("Smallest.send")(
    function* <S extends Schema.Top>(
      request: HttpClientRequest.HttpClientRequest,
      access: VoiceProviderAccess | null,
      schema: S,
    ) {
      const response = yield* http
        .execute(
          access === null
            ? request
            : request.pipe(HttpClientRequest.bearerToken(Redacted.make(access.apiKey))),
        )
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.mapError(unavailable),
        );
      if (response.status < 200 || response.status >= 300) {
        const body = Option.getOrUndefined(
          yield* HttpClientResponse.schemaBodyJson(ErrorBody)(response).pipe(Effect.option),
        );
        if (response.status === 404) {
          return yield* new PhoneCallError({
            reason: "unknown-call",
            message: "Smallest AI no longer has this.",
          });
        }
        if (response.status === 401) {
          return yield* new PhoneCallError({
            reason: "key-rejected",
            message: "Smallest AI did not accept the API key.",
          });
        }
        if (body?.error_type === "scope-denied") {
          return yield* new PhoneCallError({
            reason: "key-rejected",
            message:
              "This API key only works with some of your agents, so Kinako can't create new ones. Use a key that covers every agent.",
          });
        }
        const detail = body?.errors?.[0] ?? body?.message ?? "no reason given";
        return yield* new PhoneCallError({
          reason: "unavailable",
          message: `Smallest AI refused the request (HTTP ${response.status}): ${detail.slice(0, MAX_ERROR_LENGTH)}`,
        });
      }
      return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Smallest AI sent an unexpected answer", { cause }),
        ),
        Effect.mapError(
          () =>
            new PhoneCallError({
              reason: "unavailable",
              message: "Smallest AI sent an answer Kinako does not understand.",
            }),
        ),
      );
    },
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () => Effect.fail(unavailable()),
    }),
  );

  const url = (path: string) => `${AGENTS_API}${path}`;
  const agentUrl = (id: string, path = "") => url(`/agent/${encodeURIComponent(id)}${path}`);
  const json = (request: HttpClientRequest.HttpClientRequest, body: unknown) =>
    request.pipe(HttpClientRequest.bodyJsonUnsafe(body));

  const createAgent: VoiceProvider["createAgent"] = Effect.fn("Smallest.createAgent")(
    function* (access, agent) {
      const { data } = yield* send(
        json(HttpClientRequest.post(url("/agent")), { name: agentName(agent.name) }),
        access,
        CreatedAgent,
      );
      return typeof data === "string" ? data : data._id;
    },
  );

  const publishAgent: VoiceProvider["publishAgent"] = Effect.fn("Smallest.publishAgent")(
    function* (access, id, agent) {
      const { branches } = (yield* send(
        HttpClientRequest.get(agentUrl(id, "/branches")),
        access,
        Branches,
      )).data;
      const branch = (branches.find((entry) => entry.branch.isDefault) ?? branches[0])?.branch._id;
      if (branch === undefined) return yield* unavailable();
      const branchUrl = agentUrl(id, `/branches/${encodeURIComponent(branch)}`);
      const latest = send(
        HttpClientRequest.get(`${branchUrl}/revisions?limit=1`),
        access,
        Revisions,
      ).pipe(Effect.map(({ data }) => data.revisions[0]));
      const before = (yield* latest)?.revisionNumber ?? 0;
      yield* send(
        json(HttpClientRequest.put(`${branchUrl}/draft`), agentDraft(agent)),
        access,
        Schema.Unknown,
      );
      yield* send(
        json(HttpClientRequest.post(`${branchUrl}/draft/publish`), {
          // A label takes no colons.
          label: agent.updatedAt.replaceAll(":", "."),
        }),
        access,
        Schema.Unknown,
      );
      // Publishing may wait on a security check before the new revision takes calls.
      yield* Effect.gen(function* () {
        while (true) {
          const revision = yield* latest;
          if ((revision?.revisionNumber ?? 0) > before) return;
          const check = revision?.securityCheck;
          if (check?.status === "failed" || check?.status === "rejected") {
            return yield* new PhoneCallError({
              reason: "unavailable",
              message: `Smallest AI rejected the change in its security check${check.reason ? `: ${check.reason.slice(0, MAX_ERROR_LENGTH)}` : "."}`,
            });
          }
          yield* Effect.sleep(SCAN_POLL_INTERVAL);
        }
      }).pipe(
        Effect.timeoutOrElse({
          duration: SCAN_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new PhoneCallError({
                reason: "unavailable",
                message: "Smallest AI has not finished checking the change. Try again later.",
              }),
            ),
        }),
      );
    },
  );

  const removeAgent: VoiceProvider["removeAgent"] = Effect.fn("Smallest.removeAgent")(
    function* (access, id) {
      yield* send(
        HttpClientRequest.delete(agentUrl(id, "/archive?on=true")),
        access,
        Schema.Unknown,
      ).pipe(
        Effect.catchIf(
          (error) => error.reason === "unknown-call",
          () => Effect.void,
        ),
      );
    },
  );

  const startCall: VoiceProvider["startCall"] = Effect.fn("Smallest.startCall")(function* (
    access,
    { providerAgentId, phoneNumber, fromNumber, variables },
  ) {
    const { data } = yield* send(
      json(HttpClientRequest.post(url("/conversation/outbound")), {
        agentId: providerAgentId,
        phoneNumber,
        fromNumber,
        variables,
      }),
      access,
      StartedCall,
    );
    return data.conversationId;
  });

  const readCall: VoiceProvider["readCall"] = Effect.fn("Smallest.readCall")(
    function* (access, callId) {
      const { data } = yield* send(
        HttpClientRequest.get(url(`/conversation/${encodeURIComponent(callId)}`)),
        access,
        CallLog,
      );
      return readCallLog(data);
    },
  );

  const cancelCall: VoiceProvider["cancelCall"] = Effect.fn("Smallest.cancelCall")(
    function* (access, callId) {
      yield* send(
        json(HttpClientRequest.post(url("/conversation/abort")), {
          callId,
          reason: "Stopped in Kinako",
        }),
        access,
        Schema.Unknown,
      );
    },
  );

  const options: VoiceProvider["options"] = Effect.fn("Smallest.options")(function* (access) {
    const [{ data }, { voices }] = yield* Effect.all(
      [
        send(HttpClientRequest.get(url("/product/all-numbers")), access, Numbers),
        send(HttpClientRequest.get(VOICES_API), null, Voices),
      ],
      { concurrency: 2 },
    );
    const numbers = [...(data?.telephonyProducts ?? []), ...(data?.customProducts ?? [])].flatMap(
      (product) =>
        Option.match(decodeNumber(product), {
          onNone: () => [],
          onSome: ({ attributes }) => [attributes.phoneNumber.replace(/^(?=\d)/, "+")],
        }),
    );
    const listed = voices.map(({ voiceId, displayName, tags }) => ({
      id: voiceId,
      name: displayName,
      description: [tags?.accent, tags?.gender]
        .flatMap((tag) => (tag ? [capitalized(tag)] : []))
        .join(", "),
      languages: (tags?.language ?? []).flatMap(
        (language) => LANGUAGE_CODES.get(language.toLowerCase()) ?? [],
      ),
    }));
    const preferred = listed.find(({ id }) => id === "blake") ?? listed[0];
    return {
      voices: listed,
      numbers: [...new Set(numbers)],
      defaultVoice:
        preferred === undefined
          ? { id: "blake", name: "Blake" }
          : { id: preferred.id, name: preferred.name },
    };
  });

  return {
    createAgent,
    publishAgent,
    removeAgent,
    startCall,
    readCall,
    cancelCall,
    options,
  } satisfies VoiceProvider;
});
