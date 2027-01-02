import {
  isPhoneNumber,
  isReservedVoiceAgentVariable,
  isSupportedVoiceProvider,
  VOICE_AGENT_VARIABLE_NAME,
  type PhoneCallOverrides,
  type PhoneCallQuietHours,
  type PhoneCallSettings,
  type PhoneCallSettingsPatch,
  type PhoneCallTrigger,
  type PhoneCallTriggerRule,
  type VoiceAgent,
  type VoiceAgentId,
  type VoiceAgentVariable,
  type VoiceAgentVariableValue,
  type VoiceProviderConnectionWrite,
  type VoiceProviderId,
} from "@t3tools/contracts/phoneCalls";
import { isSecretReference } from "@t3tools/contracts/settingsSecretValue";
import * as DateTime from "effect/DateTime";

interface Stamped {
  readonly updatedAt: string;
}

const isNewer = (candidate: Stamped, held: Stamped | undefined) =>
  held === undefined || candidate.updatedAt > held.updatedAt;

function entries<Id extends string, Item>(items: Readonly<Record<Id, Item>> | undefined) {
  return Object.entries(items ?? {}) as Array<[Id, Item]>;
}

/** A stamp later than `previous`, even where this device's clock runs behind. */
export function nextEditStamp(now: number, previous?: string): string {
  const floor = previous === undefined ? 0 : Date.parse(previous) + 1;
  return DateTime.formatIso(DateTime.makeUnsafe(Math.max(now, floor)));
}

function mergeNewest<Id extends string, Item extends Stamped>(
  current: Readonly<Record<Id, Item>>,
  incoming: Readonly<Record<Id, Item>> | undefined,
): Record<Id, Item> {
  const next: Record<Id, Item> = { ...current };
  for (const [id, item] of entries(incoming)) {
    if (isNewer(item, Object.hasOwn(next, id) ? next[id] : undefined)) next[id] = item;
  }
  return next;
}

/** Ids are never used again, so a removal also beats an edit made later on an offline machine. */
const withoutRemoved = <Id extends string, Item>(
  items: Readonly<Record<Id, Item>>,
  removals: Readonly<Record<string, string>>,
) =>
  Object.fromEntries(entries(items).filter(([id]) => removals[id] === undefined)) as Record<
    Id,
    Item
  >;

/** The newest edit wins per item, so machines that see the same edits in any order agree. */
export function mergePhoneCallSettings(
  current: PhoneCallSettings,
  patch: PhoneCallSettingsPatch,
): PhoneCallSettings {
  const removals = { ...current.removals };
  for (const [id, at] of entries(patch.removals)) {
    if (at > (removals[id] ?? "")) removals[id] = at;
  }
  const providers = { ...current.providers };
  for (const [id, { apiKey, ...fields }] of entries(patch.providers)) {
    const held = Object.hasOwn(providers, id) ? providers[id] : undefined;
    const kept = held !== undefined && !isNewer(fields, held) ? held : fields;
    // Another app may sync an edit's other fields here before its key arrives with the same stamp.
    const outdated = held !== undefined && held.updatedAt > fields.updatedAt;
    const key = held?.apiKey && outdated ? held.apiKey : apiKey || held?.apiKey;
    providers[id] = { ...kept, apiKey: key || "" };
  }
  const agents = withoutRemoved(mergeNewest(current.agents, patch.agents), removals);
  const publications = mergeNewest(current.publications, patch.publications);
  return {
    providers: withoutRemoved(providers, removals),
    agents,
    publications: withoutRemoved(publications, removals),
    preferences:
      patch.preferences !== undefined && isNewer(patch.preferences, current.preferences)
        ? patch.preferences
        : current.preferences,
    removals,
  };
}

/** What `target` is missing of `source`, or null when it is up to date. Literal keys never travel. */
export function phoneCallSettingsCatchUp(
  source: PhoneCallSettings,
  target: PhoneCallSettings,
  targetHasSecretProvider: (provider: string) => boolean,
): PhoneCallSettingsPatch | null {
  const missing = <Id extends string, Item extends Stamped>(
    from: Readonly<Record<Id, Item>>,
    to: Readonly<Record<Id, Item>>,
  ) =>
    entries(from).filter(
      ([id, item]) =>
        isNewer(item, Object.hasOwn(to, id) ? to[id] : undefined) &&
        target.removals[id] === undefined,
    );
  const providers = entries(source.providers).flatMap(
    ([id, connection]): Array<[VoiceProviderId, VoiceProviderConnectionWrite]> => {
      const { apiKey, ...fields } = connection;
      const held = Object.hasOwn(target.providers, id) ? target.providers[id] : undefined;
      if (target.removals[id] !== undefined) return [];
      const reference =
        isSecretReference(apiKey) &&
        targetHasSecretProvider(apiKey.provider) &&
        (held === undefined || held.apiKey === "")
          ? apiKey
          : undefined;
      if (!isNewer(fields, held) && reference === undefined) return [];
      return [[id, reference === undefined ? fields : { ...fields, apiKey: reference }]];
    },
  );
  const agents = missing(source.agents, target.agents);
  const publications = missing(source.publications, target.publications);
  const removals = entries(source.removals).filter(([id, at]) => at > (target.removals[id] ?? ""));
  const patch: PhoneCallSettingsPatch = {
    ...(providers.length === 0 ? {} : { providers: Object.fromEntries(providers) }),
    ...(agents.length === 0 ? {} : { agents: Object.fromEntries(agents) }),
    ...(publications.length === 0 ? {} : { publications: Object.fromEntries(publications) }),
    ...(removals.length === 0 ? {} : { removals: Object.fromEntries(removals) }),
    ...(isNewer(source.preferences, target.preferences) ? { preferences: source.preferences } : {}),
  };
  return Object.keys(patch).length === 0 ? null : patch;
}

/** The trigger's rule, and the voice agent it uses: the thread's choice, its project's, then the shared one. */
export function resolvePhoneCallRule(input: {
  readonly trigger: PhoneCallTrigger;
  readonly thread: PhoneCallOverrides | undefined;
  readonly project: PhoneCallOverrides | undefined;
  readonly settings: PhoneCallSettings;
}): PhoneCallTriggerRule {
  const { trigger, thread, project, settings } = input;
  const shared = settings.preferences.triggers[trigger];
  const rule = thread?.triggers?.[trigger] ?? project?.triggers?.[trigger] ?? shared;
  const chosen = [
    thread?.triggers?.[trigger]?.agentId,
    thread?.agentId,
    project?.triggers?.[trigger]?.agentId,
    project?.agentId,
    shared.agentId,
    settings.preferences.defaultAgentId,
  ].find((id) => id != null && Object.hasOwn(settings.agents, id));
  return { ...rule, agentId: chosen ?? null };
}

/** When the quiet hours `now` falls in end, in epoch milliseconds, or null outside them. */
export function quietHoursEnd(
  quietHours: PhoneCallQuietHours,
  now: number,
  machineTimeZone: string,
): number | null {
  if (!quietHours.enabled || quietHours.start === quietHours.end) return null;
  const minute = minuteOfDay(now, quietHours.timeZone || machineTimeZone, machineTimeZone);
  const start = clockMinutes(quietHours.start);
  const end = clockMinutes(quietHours.end);
  const quiet = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  if (!quiet) return null;
  const wholeMinute = Math.floor(now / 60_000) * 60_000;
  const ends = wholeMinute + ((end - minute + 1_440) % 1_440) * 60_000;
  // The clocks may change before then.
  const reads = minuteOfDay(ends, quietHours.timeZone || machineTimeZone, machineTimeZone);
  const corrected = ends + (((end - reads + 2_160) % 1_440) - 720) * 60_000;
  // An end in the skipped hour never comes, so they end that much later.
  return corrected > now ? corrected : ends;
}

const clockMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

function minuteOfDay(now: number, timeZone: string, fallback: string): number {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(now);
  try {
    return clockMinutes(format(timeZone));
  } catch {
    // A zone this machine's time zone data does not know.
    return clockMinutes(format(fallback));
  }
}

/** The names written as `{{name}}`, in order, without Kinako's own. */
export function voiceAgentVariableNames(
  agent: Pick<VoiceAgent, "instructions" | "openingLine">,
): ReadonlyArray<string> {
  const found = `${agent.openingLine}\n${agent.instructions}`.matchAll(/\{\{([^{}]*)\}\}/g);
  return [
    ...new Set(
      [...found]
        .map(([, name]) => name!.trim())
        .filter((name) => name !== "" && !isReservedVoiceAgentVariable(name)),
    ),
  ];
}

export const isVoiceAgentVariableName = (name: string) => VOICE_AGENT_VARIABLE_NAME.test(name);

/** The agent's variables as its text uses them, keeping what was entered about each. */
export function voiceAgentVariables(
  agent: Pick<VoiceAgent, "instructions" | "openingLine" | "variables">,
): ReadonlyArray<VoiceAgentVariable> {
  const held = new Map(agent.variables.map((variable) => [variable.name, variable]));
  return voiceAgentVariableNames(agent)
    .filter(isVoiceAgentVariableName)
    .map((name) => held.get(name) ?? { name, description: "", required: false });
}

/** The required variables only a thread can fill, which keep Kinako from placing the call itself. */
export const variablesNeedingThread = (agent: VoiceAgent): ReadonlyArray<string> =>
  agent.variables
    .filter((variable) => variable.required && (variable.default ?? "") === "")
    .map((variable) => variable.name);

export function fillVoiceAgentVariables(
  agent: VoiceAgent,
  given: Readonly<Record<string, VoiceAgentVariableValue>>,
):
  | { readonly values: Record<string, VoiceAgentVariableValue> }
  | { readonly missing: ReadonlyArray<string>; readonly unknown: ReadonlyArray<string> } {
  const known = new Set(agent.variables.map((variable) => variable.name));
  const unknown = Object.keys(given).filter((name) => !known.has(name));
  const values: Record<string, VoiceAgentVariableValue> = {};
  const missing: string[] = [];
  for (const { name, required, default: fallback } of agent.variables) {
    const value = (Object.hasOwn(given, name) ? given[name] : undefined) ?? fallback ?? "";
    if (required && value === "") missing.push(name);
    values[name] = value;
  }
  return unknown.length + missing.length > 0 ? { missing, unknown } : { values };
}

/** Whether this machine can place calls. Holds for redacted settings, so apps can gate on it too. */
export function phoneCallsReady(settings: PhoneCallSettings | undefined): boolean {
  return (
    settings !== undefined &&
    isPhoneNumber(settings.preferences.phoneNumber) &&
    entries(settings.agents).some(([id]) => voiceAgentCallable(settings, id))
  );
}

/** Whether the agent has been live at its provider, and this machine has the key to call with it. */
export function voiceAgentCallable(settings: PhoneCallSettings, id: VoiceAgentId): boolean {
  const agent = Object.hasOwn(settings.agents, id) ? settings.agents[id] : undefined;
  const publication = settings.publications[id];
  const provider =
    agent === undefined
      ? undefined
      : settings.providers[publication?.providerId ?? agent.providerId];
  return (
    publication != null &&
    publication.liveVersion !== null &&
    provider !== undefined &&
    isSupportedVoiceProvider(provider.kind) &&
    provider.apiKey !== "" &&
    isPhoneNumber(provider.fromNumber)
  );
}

/** Added after every voice agent's own instructions, so the call's context cannot be left out. */
export const VOICE_AGENT_CALL_CONTEXT = `You are phoning the user on behalf of their coding agent. They picked up their own phone, so never ask who they are.

Why you are calling: {{needed_for}}
Thread: {{thread_title}}
Project: {{project_name}}
The open question, if there is one: {{pending_question}}

Say why you are calling in one or two short sentences, then listen. Speak plainly and leave out file paths, code and links.
Repeat their decision back before ending the call. If they want to be called later, ask when. Then say goodbye and end the call.
You cannot approve permission requests. Tell them those are approved in Kinako.`;

export const VOICE_AGENT_LOOKUP_CONTEXT = `If they ask about the work and the answer is not above, use ask_thread with their question, and say you are checking. Never guess. The lookup address is "{{lookup_host}}". When it is empty you cannot look anything up: say so and offer to pass the question on.`;

export const VOICE_AGENT_NO_LOOKUP_CONTEXT =
  "You cannot look anything up during the call. If you are asked something you do not know, say so and offer to pass the question on.";
