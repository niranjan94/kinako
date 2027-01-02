import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  VoiceAgentId,
  VoiceProviderId,
  type PhoneCallSettings,
  type PhoneCallSettingsPatch,
  type VoiceAgent,
} from "@t3tools/contracts/phoneCalls";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { mergePhoneCallSettings } from "@t3tools/shared/phoneCalls";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import { createPhoneCallActions } from "./phoneCallActions.ts";
import {
  createPhoneCallSync,
  phoneCallMachineProblems,
  phoneCallMenu,
  phoneCallMenuAction,
  preferencesPatch,
  sharedPhoneCallSettings,
  voiceAgentStatus,
} from "./phoneCalls.ts";

const desk = EnvironmentId.make("desk");
const vps = EnvironmentId.make("vps");
const provider = VoiceProviderId.make("smallest");
const quick = VoiceAgentId.make("quick");
const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`;
const agent: VoiceAgent = {
  name: "Quick question",
  providerId: provider,
  openingLine: "Hi.",
  instructions: "",
  language: "en",
  voice: { id: "blake", name: "Blake" },
  maxMinutes: 5,
  voicemailMessage: null,
  liveLookups: true,
  variables: [],
  updatedAt: at(1),
};
const live: PhoneCallSettingsPatch = {
  providers: {
    [provider]: {
      kind: "smallest",
      fromNumber: "+14155550199",
      apiKey: "redacted",
      updatedAt: at(1),
    },
  },
  agents: { [quick]: agent },
  publications: {
    [quick]: {
      providerId: provider,
      providerAgentId: "a1",
      state: "live",
      version: at(1),
      liveVersion: at(1),
      environmentId: desk,
      updatedAt: at(1),
    },
  },
  preferences: {
    ...DEFAULT_SERVER_SETTINGS.phoneCalls.preferences,
    phoneNumber: "+14155550100",
    defaultAgentId: quick,
    updatedAt: at(1),
  },
};
const settingsWith = (patch: PhoneCallSettingsPatch = {}): ServerSettings => ({
  ...DEFAULT_SERVER_SETTINGS,
  phoneCalls: mergePhoneCallSettings(DEFAULT_SERVER_SETTINGS.phoneCalls, patch),
});
const configWith = (settings: ServerSettings) =>
  ({
    settings,
    environment: { capabilities: { threadPhoneCalls: true } },
  }) as unknown as ServerConfig;

it("brings a machine that connects later up to date once, and asks there for the key", () => {
  const held = new Map([
    [desk, settingsWith(live)],
    [vps, settingsWith()],
  ]);
  const machines = () =>
    [...held].map(([environmentId, settings]) => ({
      environmentId,
      label: environmentId,
      settings,
    }));
  const sent: Array<EnvironmentId> = [];
  const sync = createPhoneCallSync({
    mayWrite: () => true,
    send: (environmentId, patch) => {
      sent.push(environmentId);
      expect(patch.providers?.[provider]).not.toHaveProperty("apiKey");
      const settings = held.get(environmentId)!;
      held.set(environmentId, {
        ...settings,
        phoneCalls: mergePhoneCallSettings(settings.phoneCalls, patch),
      });
    },
  });
  sync.update(machines().slice(0, 1));
  sync.update(machines());
  sync.update(machines());
  expect(sent).toEqual([vps]);
  expect(held.get(vps)?.phoneCalls.agents).toEqual({ [quick]: agent });
  const shared = sharedPhoneCallSettings(machines());
  expect(shared.providers[provider]?.apiKey).toBe("redacted");
  expect(
    phoneCallMachineProblems({ machines: machines(), shared, unreachable: new Set([desk]) }).map(
      ({ environmentId, kind }) => [environmentId, kind],
    ),
  ).toEqual([
    [desk, "no-lookups"],
    [vps, "needs-key"],
  ]);
});

it("still sends the user's number to a machine whose providers it may not change", () => {
  const sent: Array<PhoneCallSettingsPatch> = [];
  const sync = createPhoneCallSync({
    mayWrite: (_, scope) => scope !== AuthProvidersManageScope,
    send: (_, patch) => sent.push(patch),
  });
  sync.update([
    { environmentId: desk, settings: settingsWith(live) },
    { environmentId: vps, settings: settingsWith() },
  ]);
  expect(sent.map((patch) => Object.keys(patch).toSorted())).toEqual([["agents", "preferences"]]);
});

it("does not repeat a patch a machine refused", () => {
  let sends = 0;
  const sync = createPhoneCallSync({ mayWrite: () => true, send: () => (sends += 1) });
  const machines = [
    { environmentId: desk, settings: settingsWith(live) },
    { environmentId: vps, settings: settingsWith() },
  ];
  sync.update(machines);
  sync.update(machines);
  expect(sends).toBe(1);
  sync.update(machines.slice(0, 1));
  sync.update(machines);
  expect(sends).toBe(2);
});

it("offers calls only once they work, and always a way to stop them", () => {
  const ready = configWith(settingsWith(live));
  const thread = { projectId: "p1" };
  expect(phoneCallMenu(thread, configWith(settingsWith()))).toBeNull();
  const allow = phoneCallMenu(thread, ready)!.children![0]!;
  expect(allow.checked).toBe(false);
  const allowed = phoneCallMenuAction(allow.id, thread, ready);
  expect(allowed).toEqual({ phoneCalls: { allowed: true } });
  const calling = { projectId: "p1", phoneCalls: { allowed: true } };
  expect(phoneCallMenu(calling, configWith(settingsWith()))?.children?.[0]?.checked).toBe(true);
  expect(phoneCallMenuAction("phone-calls:trigger:finished", calling, ready)).toEqual({
    phoneCalls: {
      allowed: true,
      triggers: { finished: { enabled: true, minutes: 30, agentId: null } },
    },
  });
  expect(
    phoneCallMenuAction(
      "phone-calls:agent:",
      { projectId: "p1", phoneCalls: { allowed: true, agentId: quick } },
      ready,
    ),
  ).toEqual({ phoneCalls: { allowed: true } });
});

it("shows an edit as unpublished until the provider has it", () => {
  const settings: PhoneCallSettings = settingsWith(live).phoneCalls;
  expect(voiceAgentStatus(settings, quick).kind).toBe("live");
  const edited = mergePhoneCallSettings(settings, {
    agents: { [quick]: { ...agent, openingLine: "Hello.", updatedAt: at(2) } },
  });
  expect(voiceAgentStatus(edited, quick).kind).toBe("unpublished");
});

it("saves quiet hours with the user's own time zone", () => {
  const patch = preferencesPatch(
    DEFAULT_SERVER_SETTINGS.phoneCalls.preferences,
    { phoneNumber: "+14155550100" },
    Date.parse(at(1)),
  );
  expect(patch.preferences?.quietHours).toEqual({
    enabled: true,
    start: "22:00",
    end: "08:00",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  expect(patch.preferences?.updatedAt).toBe(at(1));
});

it("keeps the number just saved when the first agent is created before settings come back", async () => {
  let held = settingsWith();
  const command = (run: (input: any) => void) =>
    ({ label: "test", run: (_: unknown, input: any) => Effect.sync(() => run(input)) }) as any;
  const actions = createPhoneCallActions({
    registry: AtomRegistry.make(),
    commands: {
      updateSettings: command(({ input }) => {
        held = settingsWith(mergePhoneCallSettings(held.phoneCalls, input.patch.phoneCalls));
      }),
      publishVoiceAgent: command(() => {}),
    } as any,
    machines: () => [{ environmentId: desk, label: "Desk", settings: settingsWith() }],
    mayWrite: () => true,
    now: () => Date.parse(at(1)),
  });
  await actions.savePreferences({ phoneNumber: "+14155550100" }, mSource);
  const { updatedAt: _, ...draft } = agent;
  await actions.saveAgent(quick, draft, mSource);
  expect(held.phoneCalls.preferences).toMatchObject({
    phoneNumber: "+14155550100",
    defaultAgentId: quick,
  });
});
