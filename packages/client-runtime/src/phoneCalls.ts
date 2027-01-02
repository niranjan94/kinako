import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  isPhoneNumber,
  isReservedVoiceAgentVariable,
  PhoneCallTrigger,
  VoiceAgentId,
  VoiceProviderId,
  type PhoneCall,
  type PhoneCallOverrides,
  type PhoneCallPreferences,
  type PhoneCallSettings,
  type PhoneCallSettingsPatch,
  type PhoneCallTriggerRule,
  type PhoneCallTriggers,
  type ThreadPhoneCalls,
  type VoiceAgent,
  type VoiceProviderConnection,
  type VoiceProviderOptions,
} from "@t3tools/contracts/phoneCalls";
import type { ServerConfig } from "@t3tools/contracts/server";
import {
  requiredScopesForServerSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
} from "@t3tools/contracts/settings";
import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import {
  isVoiceAgentVariableName,
  mergePhoneCallSettings,
  nextEditStamp,
  phoneCallSettingsCatchUp,
  phoneCallsReady as settingsReady,
  resolvePhoneCallRule,
  variablesNeedingThread,
  voiceAgentCallable,
  voiceAgentVariableNames,
  voiceAgentVariables,
} from "@t3tools/shared/phoneCalls";
import { mSource, msg, type M, type Msg } from "gt-i18n";

export type PhoneCallConfig = Pick<ServerConfig, "environment" | "settings">;

export const supportsPhoneCalls = (config: PhoneCallConfig | null | undefined): boolean =>
  config?.environment.capabilities.threadPhoneCalls === true;

/** Whether threads there can be allowed to call the user. */
export const phoneCallsReady = (config: PhoneCallConfig | null | undefined): boolean =>
  supportsPhoneCalls(config) && settingsReady(config?.settings.phoneCalls);

export interface PhoneCallMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly settings: ServerConfig["settings"];
}

/** The newest of every item any machine holds, which is what Settings shows and edits. */
export function sharedPhoneCallSettings(
  machines: ReadonlyArray<Pick<PhoneCallMachine, "settings">>,
): PhoneCallSettings {
  return machines.reduce(
    (merged, { settings }) => mergePhoneCallSettings(merged, settings.phoneCalls),
    DEFAULT_SERVER_SETTINGS.phoneCalls,
  );
}

/** What each connected machine is missing of what the others hold. */
export function planPhoneCallSync(input: {
  readonly machines: ReadonlyArray<Pick<PhoneCallMachine, "environmentId" | "settings">>;
  readonly mayWrite: (environmentId: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
}): ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly patch: PhoneCallSettingsPatch;
}> {
  if (input.machines.length < 2) return [];
  const newest = sharedPhoneCallSettings(input.machines);
  return input.machines.flatMap(({ environmentId, settings }) => {
    const patch = phoneCallSettingsCatchUp(newest, settings.phoneCalls, (provider) =>
      Object.hasOwn(settings.secretProviders, provider),
    );
    return patch !== null &&
      requiredScopesForServerSettingsPatch({ phoneCalls: patch }).every((scope) =>
        input.mayWrite(environmentId, scope),
      )
      ? [{ environmentId, patch }]
      : [];
  });
}

/**
 * Keeps connected machines equal for as long as an app runs. Call `update` whenever a machine
 * connects or its settings change. A patch a machine did not take is not sent to it again until
 * it reconnects or something changes.
 */
export function createPhoneCallSync(options: {
  readonly mayWrite: (environmentId: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
  readonly send: (environmentId: EnvironmentId, patch: PhoneCallSettingsPatch) => void;
}) {
  const sent = new Map<EnvironmentId, string>();
  return {
    update: (
      machines: ReadonlyArray<Pick<PhoneCallMachine, "environmentId" | "settings">>,
    ): void => {
      const connected = new Set(machines.map(({ environmentId }) => environmentId));
      for (const id of sent.keys()) if (!connected.has(id)) sent.delete(id);
      for (const { environmentId, patch } of planPhoneCallSync({
        machines,
        mayWrite: options.mayWrite,
      })) {
        const key = JSON.stringify(patch);
        if (sent.get(environmentId) === key) continue;
        sent.set(environmentId, key);
        options.send(environmentId, patch);
      }
    },
  };
}

/** Connected machines that support calls, as the sync and Settings read them. */
export function phoneCallMachines(
  configs: ReadonlyMap<EnvironmentId, ServerConfig>,
  connected: Iterable<EnvironmentId>,
): ReadonlyArray<PhoneCallMachine> {
  return [...connected].flatMap((environmentId) => {
    const config = configs.get(environmentId);
    return config !== undefined && supportsPhoneCalls(config)
      ? [{ environmentId, label: config.environment.label, settings: config.settings }]
      : [];
  });
}

/** Where to publish and call from: a machine that has the key, or else any. */
export function machineForProvider<Machine extends Pick<PhoneCallMachine, "settings">>(
  machines: ReadonlyArray<Machine>,
  providerId: VoiceProviderId | undefined,
): Machine | undefined {
  return (
    machines.find(
      ({ settings }) =>
        providerId !== undefined &&
        (settings.phoneCalls.providers[providerId]?.apiKey ?? "") !== "",
    ) ?? machines[0]
  );
}

export interface MachineProblem {
  readonly environmentId: EnvironmentId;
  readonly kind: "needs-key" | "no-lookups";
  readonly providerId?: VoiceProviderId;
  readonly title: string;
  readonly detail: string;
}

/** Machines that need something before threads there can call, or look things up on a call. */
export function phoneCallMachineProblems(
  input: {
    readonly machines: ReadonlyArray<PhoneCallMachine>;
    readonly shared: PhoneCallSettings;
    /** Machines known to have no public address. */
    readonly unreachable: ReadonlySet<EnvironmentId>;
  },
  resolve: M = mSource,
): ReadonlyArray<MachineProblem> {
  const usesLookups = Object.values(input.shared.agents).some((agent) => agent.liveLookups);
  return input.machines.flatMap(({ environmentId, label, settings }) => [
    ...providerEntries(input.shared).flatMap(([providerId, provider]): Array<MachineProblem> =>
      (settings.phoneCalls.providers[providerId]?.apiKey ?? "") === ""
        ? [
            {
              environmentId,
              kind: "needs-key",
              providerId,
              title: resolve(
                msg`${{ machine: label }} needs your ${{ provider: voiceProviderName(provider.kind) }} key`,
              ),
              detail: resolve(msg("Threads there can't call you yet.")),
            },
          ]
        : [],
    ),
    ...(usesLookups && input.unreachable.has(environmentId)
      ? [
          {
            environmentId,
            kind: "no-lookups" as const,
            title: resolve(msg`Live lookups are off on ${{ machine: label }}`),
            detail: resolve(msg("It has no public route. Calls still work.")),
          },
        ]
      : []),
  ]);
}

const VOICE_PROVIDER_NAMES: Readonly<Record<string, string>> = {
  smallest: "Smallest AI",
};
export const voiceProviderName = (kind: string) => VOICE_PROVIDER_NAMES[kind] ?? kind;
export const VOICE_PROVIDER_KEYS_URL: Readonly<Record<string, string>> = {
  smallest: "https://app.smallest.ai/dashboard/api-keys",
};
export const VOICE_PROVIDER_NUMBERS_URL: typeof VOICE_PROVIDER_KEYS_URL = {
  smallest: "https://app.smallest.ai/dashboard/phone-numbers",
};

export const providerEntries = (settings: PhoneCallSettings) =>
  Object.entries(settings.providers) as Array<[VoiceProviderId, VoiceProviderConnection]>;
export const agentEntries = (settings: PhoneCallSettings) =>
  (Object.entries(settings.agents) as Array<[VoiceAgentId, VoiceAgent]>).sort(([, a], [, b]) =>
    a.name.localeCompare(b.name),
  );

/** Numbers are often pasted with spaces, dashes or parentheses. */
export const normalizePhoneNumber = (text: string) => text.trim().replace(/[\s().-]/g, "");

export function phoneNumberProblem(value: string, resolve: M = mSource): string | null {
  return value === "" || isPhoneNumber(value)
    ? null
    : resolve(msg("Start with + and the country code, like +14155550100."));
}

export function preferencesPatch(
  saved: PhoneCallPreferences,
  change: Partial<Omit<PhoneCallPreferences, "updatedAt">>,
  now: number,
): PhoneCallSettingsPatch {
  const timeZone =
    saved.quietHours.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const quietHours = change.quietHours ?? saved.quietHours;
  return {
    preferences: {
      ...saved,
      ...change,
      // Quiet hours follow the user's clock, which only their own device knows.
      quietHours:
        quietHours.timeZone === "" || change.quietHours !== undefined
          ? {
              ...quietHours,
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone,
            }
          : quietHours,
      updatedAt: nextEditStamp(now, saved.updatedAt),
    },
  };
}

/** The key goes to every connected machine, as apps cannot read it back to copy it later. */
export function providerPatch(
  id: VoiceProviderId,
  saved: VoiceProviderConnection | undefined,
  change: {
    readonly kind: VoiceProviderConnection["kind"];
    readonly fromNumber: string;
    readonly apiKey?: VoiceProviderConnection["apiKey"];
  },
  now: number,
): PhoneCallSettingsPatch {
  return {
    providers: {
      [id]: {
        kind: change.kind,
        fromNumber: change.fromNumber,
        ...(change.apiKey === undefined || change.apiKey === "" ? {} : { apiKey: change.apiKey }),
        updatedAt: nextEditStamp(now, saved?.updatedAt),
      },
    },
  };
}

/** What the editor holds; the rest is derived when it is saved. */
export type VoiceAgentDraft = Omit<VoiceAgent, "updatedAt">;

export const quickQuestionAgent = (
  providerId: VoiceProviderId,
  voice: VoiceAgent["voice"],
  resolve: M = mSource,
): VoiceAgentDraft => ({
  name: resolve(msg("Quick question")),
  providerId,
  openingLine: "Hi, it's Kinako. {{thread_title}} needs you for a moment.",
  instructions:
    "You are calm, brief and direct. Explain what is needed in plain words, offer the choices if there are any, and help the user reach a decision.",
  language: "en",
  voice,
  maxMinutes: 5,
  voicemailMessage: null,
  liveLookups: true,
  variables: [],
});

export const blankAgent = (
  providerId: VoiceProviderId,
  voice: VoiceAgent["voice"],
): VoiceAgentDraft => ({
  name: "",
  providerId,
  openingLine: "",
  instructions: "",
  language: "en",
  voice,
  maxMinutes: 5,
  voicemailMessage: null,
  liveLookups: true,
  variables: [],
});

export function voiceAgentProblem(draft: VoiceAgentDraft, resolve: M = mSource): string | null {
  if (draft.name.trim() === "") return resolve(msg("Give the voice agent a name."));
  if (draft.openingLine.trim() === "") return resolve(msg("Write an opening line."));
  const bad = voiceAgentVariableNames(draft).find((name) => !isVoiceAgentVariableName(name));
  if (bad !== undefined) {
    return resolve(
      msg`Rename the variable ${{ name: bad }}. Use lowercase letters, numbers and underscores, starting with a letter.`,
    );
  }
  if (draft.voicemailMessage !== null && /\{\{/.test(draft.voicemailMessage)) {
    return resolve(msg("Voicemail messages can't contain variables."));
  }
  return null;
}

export function agentPatch(
  id: VoiceAgentId,
  saved: VoiceAgent | undefined,
  draft: VoiceAgentDraft,
  now: number,
): PhoneCallSettingsPatch {
  return {
    agents: {
      [id]: {
        ...draft,
        name: draft.name.trim(),
        variables: voiceAgentVariables(draft),
        updatedAt: nextEditStamp(now, saved?.updatedAt),
      },
    },
  };
}

export const KINAKO_VARIABLES: ReadonlyArray<{
  readonly name: string;
  readonly label: string | Msg;
}> = [
  { name: "needed_for", label: msg("Why the thread needs you") },
  { name: "thread_title", label: msg("The thread's name") },
  { name: "project_name", label: msg("The project's name") },
  { name: "pending_question", label: msg("The question it is waiting on") },
];
export const isKinakoVariable = isReservedVoiceAgentVariable;

export interface VoiceAgentStatus {
  readonly kind: "unpublished" | "publishing" | "live" | "failed";
  readonly label: string;
  readonly detail?: string;
}

export function voiceAgentStatus(
  settings: PhoneCallSettings,
  id: VoiceAgentId,
  resolve: M = mSource,
): VoiceAgentStatus {
  const agent = settings.agents[id];
  const publication = settings.publications[id];
  if (publication?.state === "publishing") {
    return { kind: "publishing", label: resolve(msg("Publishing…")) };
  }
  if (publication?.state === "failed") {
    return {
      kind: "failed",
      label: resolve(msg("Not published")),
      detail: [
        publication.problem,
        publication.liveVersion === null
          ? undefined
          : resolve(msg("Calls still use the last version that was published.")),
      ]
        .filter((line) => line !== undefined)
        .join(" "),
    };
  }
  if (publication === undefined || publication.liveVersion !== agent?.updatedAt) {
    return { kind: "unpublished", label: resolve(msg("Not published")) };
  }
  return { kind: "live", label: resolve(msg({ context: "voice agent is published" })`Live`) };
}

export const callableAgent = voiceAgentCallable;

/** Why Kinako cannot place a call with the agent by itself, or null when it can. */
export function agentChoiceProblem(agent: VoiceAgent, resolve: M = mSource): string | null {
  const needed = variablesNeedingThread(agent);
  return needed.length === 0
    ? null
    : resolve(msg`Needs ${{ variables: needed.join(", ") }}, which only a thread can fill in`);
}

/** Where the agent is used, so deleting it can ask for another first. */
export function isAgentInUse({ preferences }: PhoneCallSettings, id: VoiceAgentId): boolean {
  return (
    preferences.defaultAgentId === id ||
    Object.values(preferences.triggers).some((rule) => rule.agentId === id)
  );
}

export const PHONE_CALL_TRIGGERS: ReadonlyArray<{
  readonly trigger: PhoneCallTrigger;
  readonly label: string | Msg;
  readonly description?: string | Msg;
  /** Whether the rule has minutes, and what they count. */
  readonly minutes: boolean;
}> = [
  { trigger: "agent", label: msg("The agent asks to call"), minutes: false },
  {
    trigger: "question",
    label: msg("A question is waiting"),
    description: msg("After this many minutes without an answer"),
    minutes: true,
  },
  {
    trigger: "approval",
    label: msg("An approval is waiting"),
    description: msg("You still approve it in Kinako"),
    minutes: true,
  },
  {
    trigger: "finished",
    label: msg("The thread finished"),
    description: msg("Only if it ran at least this many minutes"),
    minutes: true,
  },
  { trigger: "failed", label: msg("The thread failed"), minutes: false },
];

export const withTriggerRule = (
  triggers: PhoneCallTriggers,
  trigger: PhoneCallTrigger,
  change: Partial<PhoneCallTriggerRule>,
): PhoneCallTriggers => ({ ...triggers, [trigger]: { ...triggers[trigger], ...change } });

export type PhoneCallMenuId = `phone-calls:${string}`;

export interface PhoneCallMenuItem {
  readonly id: PhoneCallMenuId;
  readonly label: string;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly children?: ReadonlyArray<PhoneCallMenuItem>;
}

interface PhoneCallThread {
  readonly projectId: string;
  readonly phoneCalls?: ThreadPhoneCalls | undefined;
}

const projectOverrides = (
  config: PhoneCallConfig,
  thread: PhoneCallThread,
): PhoneCallOverrides | undefined =>
  (
    config.settings.projectSettingsOverrides as Readonly<
      Record<string, { readonly phoneCalls?: PhoneCallOverrides | undefined } | undefined>
    >
  )[thread.projectId]?.phoneCalls;

/** The Phone calls submenu, or null where calls are not set up and the thread has none to stop. */
export function phoneCallMenu(
  thread: PhoneCallThread,
  config: PhoneCallConfig | null | undefined,
  resolve: M = mSource,
): PhoneCallMenuItem | null {
  const allowed = thread.phoneCalls?.allowed === true;
  const ready = phoneCallsReady(config);
  if (config == null || (!ready && !allowed)) return null;
  const label = resolve(msg("Phone calls"));
  const allow: PhoneCallMenuItem = {
    id: "phone-calls:allow",
    label: resolve(msg("Allow phone calls")),
    checked: allowed,
  };
  const settings = config.settings.phoneCalls;
  const rule = (trigger: PhoneCallTrigger) =>
    resolvePhoneCallRule({
      trigger,
      thread: thread.phoneCalls,
      project: projectOverrides(config, thread),
      settings,
    });
  const call: PhoneCallMenuItem = {
    id: "phone-calls:call-now",
    label: resolve(msg("Call me now")),
    disabled: !ready,
  };
  if (!allowed) return { id: "phone-calls:menu", label, children: [allow, call] };
  const ownAgent = thread.phoneCalls?.agentId;
  return {
    id: "phone-calls:menu",
    label,
    children: [
      allow,
      {
        id: "phone-calls:agents",
        label: resolve(msg("Voice agent")),
        children: [
          {
            id: "phone-calls:agent:",
            label: resolve(msg({ context: "use the inherited choice" })`Default`),
            checked: ownAgent === undefined,
          },
          ...agentEntries(settings).map(([id, agent]) => ({
            id: `phone-calls:agent:${id}` as const,
            label: agent.name,
            checked: ownAgent === id,
          })),
        ],
      },
      {
        id: "phone-calls:triggers",
        label: resolve(msg("When to call")),
        children: [
          ...PHONE_CALL_TRIGGERS.map(({ trigger, label: name }) => ({
            id: `phone-calls:trigger:${trigger}` as const,
            label: resolve(name),
            checked: rule(trigger).enabled,
          })),
          {
            id: "phone-calls:triggers-reset",
            label: resolve(msg("Use the defaults")),
            disabled: thread.phoneCalls?.triggers === undefined,
          },
        ],
      },
      call,
    ],
  };
}

/** The menu's two everyday choices, for a command palette, which has no place for checkmarks. */
export function phoneCallPaletteActions(
  thread: PhoneCallThread,
  config: PhoneCallConfig | null | undefined,
  resolve: M = mSource,
) {
  return (phoneCallMenu(thread, config, resolve)?.children ?? [])
    .filter(
      ({ id, disabled }) =>
        id === "phone-calls:allow" || (id === "phone-calls:call-now" && !disabled),
    )
    .map(({ id, label, checked }) => ({
      id,
      title: checked ? resolve(msg("Stop allowing phone calls")) : label,
    }));
}

/** What choosing an item does: new settings for the thread, or a call. */
export function phoneCallMenuAction(
  id: string,
  thread: PhoneCallThread,
  config: PhoneCallConfig,
): { readonly phoneCalls: ThreadPhoneCalls } | "call-now" | null {
  const current: ThreadPhoneCalls = thread.phoneCalls ?? { allowed: false };
  const { agentId: _agentId, ...withoutAgent } = current;
  const { triggers: _triggers, ...withoutTriggers } = current;
  if (id === "phone-calls:call-now") return "call-now";
  if (id === "phone-calls:allow") {
    return { phoneCalls: { ...current, allowed: !current.allowed } };
  }
  if (id === "phone-calls:triggers-reset") return { phoneCalls: withoutTriggers };
  if (id === "phone-calls:agent:") return { phoneCalls: withoutAgent };
  if (id.startsWith("phone-calls:agent:")) {
    return {
      phoneCalls: {
        ...current,
        agentId: VoiceAgentId.make(id.slice("phone-calls:agent:".length)),
      },
    };
  }
  const trigger = PhoneCallTrigger.literals.find((name) => id === `phone-calls:trigger:${name}`);
  if (trigger === undefined) return null;
  const inherited = resolvePhoneCallRule({
    trigger,
    thread: current,
    project: projectOverrides(config, thread),
    settings: config.settings.phoneCalls,
  });
  const own = current.triggers?.[trigger];
  return {
    phoneCalls: {
      ...current,
      triggers: {
        ...current.triggers,
        // The voice agent stays inherited: this item only turns the call on or off.
        [trigger]: {
          enabled: !inherited.enabled,
          minutes: inherited.minutes,
          agentId: own?.agentId ?? null,
        },
      },
    },
  };
}

export type PhoneCallItem = Extract<OrchestrationV2TurnItem, { readonly type: "phone_call" }>;

const clock = (at: string, locale?: string) =>
  new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(Date.parse(at));

export function phoneCallTitle(call: PhoneCall, resolve: M = mSource, locale?: string): string {
  if (call.state === "calling") return resolve(msg("Calling you…"));
  if (call.state === "held") {
    return call.heldUntil === undefined
      ? resolve(msg("Waiting to call you"))
      : resolve(msg`Will call you at ${{ time: clock(call.heldUntil, locale) }}`);
  }
  switch (call.outcome) {
    case "no_answer":
      return resolve(msg("You didn't pick up"));
    case "voicemail":
      return resolve(msg("Your voicemail picked up"));
    case "failed":
      return resolve(msg("The call failed"));
    case "cancelled":
      return resolve(msg("Call stopped"));
    default:
      return resolve(msg("You answered by phone"));
  }
}

const CAUSES: Readonly<Record<PhoneCall["cause"], string | Msg>> = {
  agent: msg("The agent asked to call"),
  question: msg("A question was waiting"),
  approval: msg("An approval was waiting"),
  finished: msg("The thread finished"),
  failed: msg("The thread failed"),
  manual: msg("You asked for it"),
  later: msg("You asked to be called back"),
};

function callLength(seconds: number, resolve: M): string {
  const whole = Math.max(1, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  return minutes === 0
    ? resolve(msg`${{ seconds: whole }} s`)
    : resolve(msg`${{ minutes }} min ${{ seconds: whole % 60 }} s`);
}

/** Who called and why, or how long it took. */
export function phoneCallDetail(call: PhoneCall, resolve: M = mSource, locale?: string): string {
  return [
    call.agentName,
    call.state === "held" && call.cause !== "later"
      ? resolve(msg("Quiet hours"))
      : call.outcome === "answered" && call.durationSeconds !== undefined
        ? callLength(call.durationSeconds, resolve)
        : resolve(CAUSES[call.cause]),
    ...(call.callBackAt === undefined
      ? []
      : [resolve(msg`Calls back at ${{ time: clock(call.callBackAt, locale) }}`)]),
  ]
    .filter((part) => part !== "")
    .join(" · ");
}

export type PhoneCallLine =
  | { readonly kind: "turn"; readonly speaker: string; readonly text: string }
  | { readonly kind: "lookup"; readonly question: string; readonly text: string };

/** The transcript, then what the voice agent looked up. */
export function phoneCallLines(
  call: PhoneCall,
  resolve: M = mSource,
): ReadonlyArray<PhoneCallLine> {
  return [
    ...call.transcript.map(({ role, content }) => ({
      kind: "turn" as const,
      speaker:
        role === "agent" ? call.agentName || resolve(msg("Voice agent")) : resolve(msg("You")),
      text: content,
    })),
    ...call.lookups.map(({ question, answer }) => ({
      kind: "lookup" as const,
      question,
      text: answer,
    })),
  ];
}

/** Each in its own language, so nobody has to translate them. */
const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  ar: "العربية",
  bn: "বাংলা",
  de: "Deutsch",
  el: "Ελληνικά",
  en: "English",
  es: "Español",
  fi: "Suomi",
  fr: "Français",
  gu: "ગુજરાતી",
  hi: "हिन्दी",
  id: "Bahasa Indonesia",
  it: "Italiano",
  ja: "日本語",
  kn: "ಕನ್ನಡ",
  ko: "한국어",
  ml: "മലയാളം",
  mr: "मराठी",
  ms: "Bahasa Melayu",
  nl: "Nederlands",
  no: "Norsk",
  or: "ଓଡ଼ିଆ",
  pa: "ਪੰਜਾਬੀ",
  pl: "Polski",
  pt: "Português",
  ru: "Русский",
  sv: "Svenska",
  ta: "தமிழ்",
  te: "తెలుగు",
  tr: "Türkçe",
  vi: "Tiếng Việt",
  zh: "中文",
};
export const voiceLanguageName = (code: string) => LANGUAGE_NAMES[code] ?? code;

interface VoiceChoice {
  readonly value: string;
  readonly label: string;
}

/** The languages the provider speaks, always with the one chosen. */
export function voiceLanguageChoices(
  options: VoiceProviderOptions | null,
  chosen: string,
): ReadonlyArray<VoiceChoice> {
  const codes = new Set([chosen, ...(options?.voices ?? []).flatMap((voice) => voice.languages)]);
  return [...codes]
    .map((code) => ({ value: code, label: voiceLanguageName(code) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The voices that speak the chosen language, always with the one chosen. */
export function voiceChoices(
  options: VoiceProviderOptions | null,
  draft: Pick<VoiceAgent, "language" | "voice">,
): ReadonlyArray<VoiceChoice & { readonly voice: VoiceAgent["voice"] }> {
  const voices = (options?.voices ?? []).filter((voice) =>
    voice.languages.includes(draft.language),
  );
  const listed = voices.some((voice) => voice.id === draft.voice.id)
    ? voices
    : [{ ...draft.voice, description: "" }, ...voices];
  return listed.map(({ id, name, description }) => ({
    value: id,
    label: description === "" ? name : `${name} · ${description}`,
    voice: { id, name },
  }));
}

/** `9:5` and `0905` are typed as often as `09:05`. Null when it is no time of day. */
export function parseClockTime(text: string): string | null {
  const match = /^(\d{1,2})[:. ]?(\d{2})$/.exec(text.trim());
  if (match === null) return null;
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  return hours > 23 || minutes > 59
    ? null
    : `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export const TRIGGER_MINUTE_CHOICES = [1, 2, 5, 10, 15, 20, 30, 45, 60, 120, 240] as const;

/** One line on the agent: its voice, language, limits and what a thread must fill in. */
export function voiceAgentSummary(agent: VoiceAgent, resolve: M = mSource): string {
  const needed = agent.variables.filter(({ required }) => required).map(({ name }) => name);
  return [
    agent.voice.name,
    voiceLanguageName(agent.language),
    resolve(msg`up to ${{ minutes: agent.maxMinutes }} min`),
    ...(needed.length === 0 ? [] : [resolve(msg`needs ${{ names: needed.join(", ") }}`)]),
  ].join(" · ");
}
