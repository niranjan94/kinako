import {
  PhoneCallSettings,
  VoiceAgentId,
  VoiceProviderId,
  type VoiceAgent,
} from "@t3tools/contracts/phoneCalls";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  fillVoiceAgentVariables,
  mergePhoneCallSettings,
  nextEditStamp,
  phoneCallSettingsCatchUp,
  quietHoursEnd,
  resolvePhoneCallRule,
  voiceAgentVariables,
} from "./phoneCalls.ts";

const empty = Schema.decodeSync(PhoneCallSettings)({});
const provider = VoiceProviderId.make("smallest");
const quick = VoiceAgentId.make("quick");
const release = VoiceAgentId.make("release");
const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`;
const agent = (name: string, day: number): VoiceAgent => ({
  name,
  providerId: provider,
  openingLine: "Hi.",
  instructions: "Be brief.",
  language: "en",
  voice: { id: "blake", name: "Blake" },
  maxMinutes: 5,
  voicemailMessage: null,
  liveLookups: true,
  variables: [],
  updatedAt: at(day),
});
const noSecretProviders = () => false;

/** Runs the apps' sync between two machines until neither is behind. */
function sync(a: PhoneCallSettings, b: PhoneCallSettings) {
  const toB = phoneCallSettingsCatchUp(a, b, noSecretProviders);
  const nextB = toB === null ? b : mergePhoneCallSettings(b, toB);
  const toA = phoneCallSettingsCatchUp(nextB, a, noSecretProviders);
  const nextA = toA === null ? a : mergePhoneCallSettings(a, toA);
  expect(phoneCallSettingsCatchUp(nextA, nextB, noSecretProviders)).toBeNull();
  expect(phoneCallSettingsCatchUp(nextB, nextA, noSecretProviders)).toBeNull();
  return [nextA, nextB] as const;
}

describe("keeping machines equal", () => {
  it("brings an offline machine up to date and keeps the newest of two edits", () => {
    const desk = mergePhoneCallSettings(empty, {
      agents: { [quick]: agent("Quick", 3), [release]: agent("Release", 1) },
    });
    const vps = mergePhoneCallSettings(empty, { agents: { [quick]: agent("Old", 2) } });
    const [a, b] = sync(desk, vps);
    expect(a.agents[quick]?.name).toBe("Quick");
    expect(b.agents).toEqual(a.agents);
  });

  it("deletes on a machine that was offline instead of bringing the agent back", () => {
    const vps = mergePhoneCallSettings(empty, { agents: { [quick]: agent("Quick", 1) } });
    const desk = mergePhoneCallSettings(vps, { removals: { [quick]: at(2) } });
    const edited = mergePhoneCallSettings(vps, { agents: { [quick]: agent("Quicker", 3) } });
    const [a, b] = sync(desk, edited);
    expect(a.agents).toEqual({});
    expect(b.agents).toEqual({});
  });

  it("never carries a literal key, and keeps the one a machine has", () => {
    const connection = { kind: "smallest", fromNumber: "+14155550100" } as const;
    const desk = mergePhoneCallSettings(empty, {
      providers: { [provider]: { ...connection, apiKey: "desk", updatedAt: at(2) } },
    });
    const patch = phoneCallSettingsCatchUp(desk, empty, noSecretProviders);
    expect(patch?.providers?.[provider]).toEqual({ ...connection, updatedAt: at(2) });
    const vps = mergePhoneCallSettings(empty, {
      providers: { [provider]: { ...connection, apiKey: "vps", updatedAt: at(1) } },
    });
    expect(mergePhoneCallSettings(vps, patch!).providers[provider]?.apiKey).toBe("vps");
    // A new key replaces it, also when the edit's other fields were synced first.
    const typed = { [provider]: { ...connection, apiKey: "new", updatedAt: at(2) } };
    const synced = mergePhoneCallSettings(vps, patch!);
    const rotated = mergePhoneCallSettings(synced, { providers: typed });
    expect(rotated.providers[provider]?.apiKey).toBe("new");
    const late = { [provider]: { ...connection, apiKey: "late", updatedAt: at(1) } };
    expect(mergePhoneCallSettings(rotated, { providers: late }).providers).toEqual(typed);
  });

  it("stamps an edit later than the one it replaces when the clock is behind", () => {
    expect(nextEditStamp(0, at(5)) > at(5)).toBe(true);
  });
});

describe("quiet hours", () => {
  const hours = { enabled: true, start: "22:00", end: "08:00", timeZone: "Asia/Kolkata" };
  it("ends them in the user's time zone", () => {
    // 23:30 in Kolkata.
    const end = quietHoursEnd(hours, Date.parse("2026-01-01T18:00:00Z"), "UTC");
    expect(end).toBe(Date.parse("2026-01-02T02:30:00Z"));
  });
  it("ends them on time in a night when the clocks change", () => {
    const berlin = { ...hours, timeZone: "Europe/Berlin" };
    expect(quietHoursEnd(berlin, Date.parse("2026-03-28T22:00:00Z"), "UTC")).toBe(
      Date.parse("2026-03-29T06:00:00Z"),
    );
    expect(quietHoursEnd(berlin, Date.parse("2026-10-24T21:00:00Z"), "UTC")).toBe(
      Date.parse("2026-10-25T07:00:00Z"),
    );
    // 02:30 is skipped that night.
    const early = { ...berlin, end: "02:30" };
    expect(quietHoursEnd(early, Date.parse("2026-03-29T00:45:00Z"), "UTC")).toBe(
      Date.parse("2026-03-29T01:30:00Z"),
    );
  });
  it("is over at the end time and not yet begun before the start", () => {
    expect(quietHoursEnd(hours, Date.parse("2026-01-01T02:30:00Z"), "UTC")).toBeNull();
    expect(quietHoursEnd(hours, Date.parse("2026-01-01T16:29:00Z"), "UTC")).toBeNull();
  });
});

it("finds variables in the text and refuses missing and unknown ones", () => {
  const written = {
    ...agent("Release", 1),
    openingLine: "About {{version}}. {{needed_for}}",
    instructions: "Ship {{version}} to {{deploy_target}}? {{Bad Name}}",
    variables: [{ name: "deploy_target", description: "Where", required: true }],
  };
  const variables = voiceAgentVariables(written);
  expect(variables.map(({ name }) => name)).toEqual(["version", "deploy_target"]);
  const release = { ...written, variables };
  expect(fillVoiceAgentVariables(release, { other: 1 })).toEqual({
    missing: ["deploy_target"],
    unknown: ["other"],
  });
  expect(fillVoiceAgentVariables(release, { deploy_target: "prod" })).toEqual({
    values: { version: "", deploy_target: "prod" },
  });
});

it("prefers the thread's choices over the project's and the shared ones", () => {
  const settings = mergePhoneCallSettings(empty, {
    agents: { [quick]: agent("Quick", 1), [release]: agent("Release", 1) },
    preferences: { ...empty.preferences, defaultAgentId: quick, updatedAt: at(1) },
  });
  const resolve = (thread: object | undefined, project: object | undefined) =>
    resolvePhoneCallRule({ trigger: "finished", settings, thread, project });
  expect(resolve(undefined, undefined)).toEqual({ enabled: false, minutes: 30, agentId: quick });
  const on = { enabled: true, minutes: 5, agentId: null };
  expect(resolve({ agentId: release }, { triggers: { finished: on } })).toEqual({
    ...on,
    agentId: release,
  });
});
