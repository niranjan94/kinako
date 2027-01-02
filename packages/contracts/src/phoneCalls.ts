import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { EnvironmentId, ThreadId, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import { SettingsSecretValue } from "./settingsSecretValue.ts";

const ItemId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/));
export const VoiceAgentId = ItemId.pipe(Schema.brand("VoiceAgentId"));
export type VoiceAgentId = typeof VoiceAgentId.Type;
export const VoiceProviderId = ItemId.pipe(Schema.brand("VoiceProviderId"));
export type VoiceProviderId = typeof VoiceProviderId.Type;
export const PhoneCallId = ItemId.pipe(Schema.brand("PhoneCallId"));
export type PhoneCallId = typeof PhoneCallId.Type;

/** `Date#toISOString` form, so stamps from any machine compare as text. */
export const EditStamp = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
);

export const isPhoneNumber = (value: string) => /^\+[1-9]\d{6,14}$/.test(value);

/** Open, so a provider a newer version added survives in older copies of the shared settings. */
export const VoiceProviderKind = TrimmedNonEmptyString;
export const isSupportedVoiceProvider = (kind: string) => kind === "smallest";
export type VoiceProviderKind = typeof VoiceProviderKind.Type;

const voiceProviderFields = {
  kind: VoiceProviderKind,
  /** Caller ID, E.164. */
  fromNumber: TrimmedString,
  updatedAt: EditStamp,
};

export const VoiceProviderConnection = Schema.Struct({
  ...voiceProviderFields,
  /** Each machine holds its own copy: apps cannot read a key, so they cannot carry it across. */
  apiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
});
export type VoiceProviderConnection = typeof VoiceProviderConnection.Type;

/** Without a key, the saved one stays. */
export const VoiceProviderConnectionWrite = Schema.Struct({
  ...voiceProviderFields,
  apiKey: Schema.optionalKey(SettingsSecretValue),
});
export type VoiceProviderConnectionWrite = typeof VoiceProviderConnectionWrite.Type;

export const VOICE_AGENT_VARIABLE_NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** Filled in by Kinako on every call. */
const PHONE_CALL_CONTEXT_VARIABLES = [
  "needed_for",
  "thread_title",
  "project_name",
  "trigger",
  "pending_question",
  "lookup_host",
  "lookup_id",
  "lookup_token",
] as const;

/** Set by voice providers. */
const PROVIDER_VARIABLES = [
  "call_id",
  "current_date",
  "current_time",
  "current_day",
  "user_number",
  "agent_number",
  "call_direction",
] as const;

export const isReservedVoiceAgentVariable = (name: string): boolean =>
  [...PHONE_CALL_CONTEXT_VARIABLES, ...PROVIDER_VARIABLES].some((reserved) => reserved === name);

export const VoiceAgentVariableValue = Schema.Union([
  Schema.String.check(Schema.isMaxLength(2_000)),
  Schema.Finite,
  Schema.Boolean,
]);
export type VoiceAgentVariableValue = typeof VoiceAgentVariableValue.Type;

export const VoiceAgentVariable = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(VOICE_AGENT_VARIABLE_NAME)),
  description: TrimmedString.check(Schema.isMaxLength(300)),
  required: Schema.Boolean,
  default: Schema.optionalKey(VoiceAgentVariableValue),
});
export type VoiceAgentVariable = typeof VoiceAgentVariable.Type;

export const VoiceAgentVoice = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export type VoiceAgentVoice = typeof VoiceAgentVoice.Type;

export const MAX_VOICE_AGENT_CALL_MINUTES = 60;

export const VoiceAgent = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(50)),
  providerId: VoiceProviderId,
  openingLine: TrimmedString.check(Schema.isMaxLength(1_000)),
  instructions: TrimmedString.check(Schema.isMaxLength(20_000)),
  /** BCP 47 primary language, such as `en`. */
  language: TrimmedNonEmptyString,
  voice: VoiceAgentVoice,
  maxMinutes: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_VOICE_AGENT_CALL_MINUTES }),
  ),
  /** Left word for word when voicemail answers. Null hangs up. */
  voicemailMessage: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
  liveLookups: Schema.Boolean,
  variables: Schema.Array(VoiceAgentVariable).check(Schema.isMaxLength(30)),
  updatedAt: EditStamp,
});
export type VoiceAgent = typeof VoiceAgent.Type;

/** A voice agent's copy at its provider. One per agent, shared by every machine. */
export const VoiceAgentPublication = Schema.Struct({
  providerId: VoiceProviderId,
  providerAgentId: TrimmedNonEmptyString,
  state: Schema.Literals(["publishing", "live", "failed"]),
  /** `updatedAt` of the agent this state is about. */
  version: EditStamp,
  /** `updatedAt` of the agent calls use. Null until the first publish succeeds. */
  liveVersion: Schema.NullOr(EditStamp),
  /** What that version takes, which an edit not published yet does not change. */
  liveVariables: Schema.optionalKey(Schema.Array(VoiceAgentVariable)),
  problem: Schema.optionalKey(Schema.String),
  /** The machine that publishes, which also resumes an interrupted publish. */
  environmentId: EnvironmentId,
  updatedAt: EditStamp,
});
export type VoiceAgentPublication = typeof VoiceAgentPublication.Type;

/** What can start a call without the user asking for it. */
export const PhoneCallTrigger = Schema.Literals([
  "agent",
  "question",
  "approval",
  "finished",
  "failed",
]);
export type PhoneCallTrigger = typeof PhoneCallTrigger.Type;

export const PhoneCallTriggerRule = Schema.Struct({
  enabled: Schema.Boolean,
  /** Minutes unanswered, or for `finished` the shortest run worth a call. */
  minutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_440 })),
  agentId: Schema.NullOr(VoiceAgentId),
});
export type PhoneCallTriggerRule = typeof PhoneCallTriggerRule.Type;

const rule = (enabled: boolean, minutes: number) =>
  PhoneCallTriggerRule.pipe(
    Schema.withDecodingDefault(Effect.succeed({ enabled, minutes, agentId: null })),
  );

export const PhoneCallTriggers = Schema.Struct({
  agent: rule(true, 0),
  question: rule(true, 10),
  approval: rule(true, 10),
  finished: rule(false, 30),
  failed: rule(false, 0),
});
export type PhoneCallTriggers = typeof PhoneCallTriggers.Type;

/** A project's or thread's own choices. An absent one is inherited. */
export const PhoneCallOverrides = Schema.Struct({
  agentId: Schema.optionalKey(VoiceAgentId),
  triggers: Schema.optionalKey(
    Schema.Struct({
      agent: Schema.optionalKey(PhoneCallTriggerRule),
      question: Schema.optionalKey(PhoneCallTriggerRule),
      approval: Schema.optionalKey(PhoneCallTriggerRule),
      finished: Schema.optionalKey(PhoneCallTriggerRule),
      failed: Schema.optionalKey(PhoneCallTriggerRule),
    }),
  ),
});
export type PhoneCallOverrides = typeof PhoneCallOverrides.Type;

/** A thread's right to phone the user, with its own overrides. */
export const ThreadPhoneCalls = Schema.Struct({
  allowed: Schema.Boolean,
  ...PhoneCallOverrides.fields,
});
export type ThreadPhoneCalls = typeof ThreadPhoneCalls.Type;

const ClockTime = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/));

export const PhoneCallQuietHours = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  start: ClockTime.pipe(Schema.withDecodingDefault(Effect.succeed("22:00"))),
  end: ClockTime.pipe(Schema.withDecodingDefault(Effect.succeed("08:00"))),
  /** The user's own IANA time zone, which a remote machine's may not be. Empty uses the machine's. */
  timeZone: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type PhoneCallQuietHours = typeof PhoneCallQuietHours.Type;

export const PhoneCallPreferences = Schema.Struct({
  /** The user's own number, E.164. Nothing but this setting chooses whom to call. */
  phoneNumber: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  defaultAgentId: Schema.NullOr(VoiceAgentId).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  triggers: PhoneCallTriggers.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  quietHours: PhoneCallQuietHours.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  updatedAt: EditStamp.pipe(Schema.withDecodingDefault(Effect.succeed("1970-01-01T00:00:00.000Z"))),
});
export type PhoneCallPreferences = typeof PhoneCallPreferences.Type;

/** Every machine holds the whole copy; apps keep the copies equal, newest edit per item first. */
export const PhoneCallSettings = Schema.Struct({
  providers: Schema.Record(VoiceProviderId, VoiceProviderConnection).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  agents: Schema.Record(VoiceAgentId, VoiceAgent).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  publications: Schema.Record(VoiceAgentId, VoiceAgentPublication).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  preferences: PhoneCallPreferences.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** When each deleted agent or provider went, so a machine that was offline cannot bring it back. */
  removals: Schema.Record(ItemId, EditStamp).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
});
export type PhoneCallSettings = typeof PhoneCallSettings.Type;

/** Merged item by item, newest first, so applying it twice or out of order changes nothing. */
export const PhoneCallSettingsPatch = Schema.Struct({
  providers: Schema.optionalKey(Schema.Record(VoiceProviderId, VoiceProviderConnectionWrite)),
  agents: Schema.optionalKey(Schema.Record(VoiceAgentId, VoiceAgent)),
  publications: Schema.optionalKey(Schema.Record(VoiceAgentId, VoiceAgentPublication)),
  preferences: Schema.optionalKey(PhoneCallPreferences),
  removals: Schema.optionalKey(Schema.Record(ItemId, EditStamp)),
});
export type PhoneCallSettingsPatch = typeof PhoneCallSettingsPatch.Type;

/** `manual` is the user's own Call me now. `later` is the callback they asked for on a call. */
export const PhoneCallCause = Schema.Literals([...PhoneCallTrigger.literals, "manual", "later"]);
export type PhoneCallCause = typeof PhoneCallCause.Type;

export const PhoneCallOutcome = Schema.Literals([
  "answered",
  "no_answer",
  "voicemail",
  "failed",
  "cancelled",
]);
export type PhoneCallOutcome = typeof PhoneCallOutcome.Type;

export const PhoneCallTranscriptTurn = Schema.Struct({
  role: Schema.Literals(["agent", "user"]),
  content: Schema.String,
});
export type PhoneCallTranscriptTurn = typeof PhoneCallTranscriptTurn.Type;

export const PhoneCallLookup = Schema.Struct({ question: Schema.String, answer: Schema.String });
export type PhoneCallLookup = typeof PhoneCallLookup.Type;

export const PhoneCallFields = {
  callId: PhoneCallId,
  agentName: Schema.String,
  cause: PhoneCallCause,
  /** `held` waits for quiet hours or a callback time. */
  state: Schema.Literals(["held", "calling", "ended"]),
  /** When a held call is placed. */
  heldUntil: Schema.optionalKey(Schema.String),
  outcome: Schema.optionalKey(PhoneCallOutcome),
  durationSeconds: Schema.optionalKey(Schema.Number),
  /** Read from the call by the provider's model, so the transcript always goes with them. */
  decision: Schema.optionalKey(Schema.String),
  instructions: Schema.optionalKey(Schema.String),
  /** When the user asked to be called again. */
  callBackAt: Schema.optionalKey(Schema.String),
  problem: Schema.optionalKey(Schema.String),
  transcript: Schema.Array(PhoneCallTranscriptTurn),
  lookups: Schema.Array(PhoneCallLookup),
};
export const PhoneCall = Schema.Struct(PhoneCallFields);
export type PhoneCall = typeof PhoneCall.Type;

export class PhoneCallError extends Schema.TaggedError<PhoneCallError>()("PhoneCallError", {
  reason: Schema.Literals([
    "not-configured",
    "not-allowed",
    "quiet-hours",
    "call-in-progress",
    "invalid-variables",
    "unknown-call",
    "key-rejected",
    "unavailable",
  ]),
  message: Schema.String,
}) {}

export const VoiceProviderOptionsInput = Schema.Struct({
  providerId: VoiceProviderId,
  /** A provider not saved yet. Without a key, the one saved under `providerId` is used. */
  unsaved: Schema.optionalKey(
    Schema.Struct({
      kind: VoiceProviderKind,
      apiKey: Schema.optionalKey(SettingsSecretValue),
    }),
  ),
});
export type VoiceProviderOptionsInput = typeof VoiceProviderOptionsInput.Type;

export const VoiceProviderVoice = Schema.Struct({
  ...VoiceAgentVoice.fields,
  /** Such as `American, female`. */
  description: Schema.String,
  languages: Schema.Array(Schema.String),
});
export type VoiceProviderVoice = typeof VoiceProviderVoice.Type;

export const VoiceProviderOptions = Schema.Struct({
  voices: Schema.Array(VoiceProviderVoice),
  numbers: Schema.Array(Schema.String),
  defaultVoice: VoiceAgentVoice,
});
export type VoiceProviderOptions = typeof VoiceProviderOptions.Type;

export const PublishVoiceAgentInput = Schema.Struct({ agentId: VoiceAgentId });
export type PublishVoiceAgentInput = typeof PublishVoiceAgentInput.Type;

export const RemoveVoiceAgentInput = Schema.Struct({
  agentId: VoiceAgentId,
  /** Takes over wherever the agent is used. */
  replacementId: Schema.NullOr(VoiceAgentId),
});
export type RemoveVoiceAgentInput = typeof RemoveVoiceAgentInput.Type;

export const StartPhoneCallInput = Schema.Struct({
  /** Defaults to the agent the thread would use. */
  agentId: Schema.optionalKey(VoiceAgentId),
  /** Absent for a test call from Settings. */
  threadId: Schema.optionalKey(ThreadId),
});
export type StartPhoneCallInput = typeof StartPhoneCallInput.Type;

export const PhoneCallMachineStatus = Schema.Struct({
  /** Whether a voice agent can reach this machine to look something up during a call. */
  lookupsReachable: Schema.Boolean,
});
export type PhoneCallMachineStatus = typeof PhoneCallMachineStatus.Type;

export const PhoneCallInput = Schema.Struct({ callId: PhoneCallId });
export type PhoneCallInput = typeof PhoneCallInput.Type;
