import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { ProjectGroup } from "./projectGrouping.ts";
import {
  copyModelSettingsPatch,
  isSettingsConfigPending,
  isSettingsScopeConfigPending,
  planModelSettingsSync,
} from "./sharedSettings.ts";

const codex = ProviderDriverKind.make("codex");
const claude = ProviderDriverKind.make("claudeAgent");
const codexDefault = ProviderInstanceId.make("codex");
const work = ProviderInstanceId.make("work");
const personal = ProviderInstanceId.make("personal");
const model = { slug: "gpt-x", name: "gpt-x" };

describe("planModelSettingsSync", () => {
  const sourceId = EnvironmentId.make("source");
  const targetId = EnvironmentId.make("target");
  const environment = (
    environmentId: EnvironmentId,
    providerInstances: ServerSettings["providerInstances"],
    modelSettingsSync = true,
  ) => ({
    environmentId,
    serverConfig: {
      settings: { ...DEFAULT_SERVER_SETTINGS, providerInstances },
      environment: { capabilities: { modelSettingsSync } },
    },
  });

  it("keeps changes only for instances that run the same driver on the target", () => {
    const source = { providerInstances: { work: { driver: codex }, personal: { driver: codex } } };
    const target = environment(targetId, { [work]: { driver: claude } });
    const patch = {
      setModelFavorites: [
        { provider: codexDefault, model: "sol", favorite: true },
        { provider: work, model: "sol", favorite: true },
        { provider: personal, model: "sol", favorite: true },
      ],
      setModelsHidden: [{ provider: work, model: "luna", hidden: true }],
      setModelEffortDefaults: [
        { provider: work, model: "sol", effort: { id: "reasoningEffort", value: "high" } },
        { provider: codexDefault, model: "sol", effort: { id: "reasoningEffort", value: "xhigh" } },
      ],
      setProviderModelOrder: { provider: codexDefault, modelOrder: ["sol"] },
      setProviderCustomModels: [{ provider: work, driver: codex, customModels: [model] }],
    };
    const plan = planModelSettingsSync({
      sourceEnvironmentId: sourceId,
      source,
      patch,
      connectedTargets: [environment(sourceId, {}), target, environment(targetId, {}, false)],
      mayWrite: () => true,
    });
    expect(plan.map((entry) => entry.patch)).toEqual([
      {
        setModelFavorites: [{ provider: codexDefault, model: "sol", favorite: true }],
        setProviderModelOrder: { provider: codexDefault, modelOrder: ["sol"] },
        setModelEffortDefaults: [
          {
            provider: codexDefault,
            model: "sol",
            effort: { id: "reasoningEffort", value: "xhigh" },
          },
        ],
      },
    ]);
  });

  it("drops custom models where only settings may be written", () => {
    const patch = {
      setProviderCustomModels: [{ provider: codexDefault, driver: codex, customModels: [model] }],
    };
    const plan = (mayWrite: (environmentId: EnvironmentId, scope: string) => boolean) =>
      planModelSettingsSync({
        sourceEnvironmentId: sourceId,
        source: { providerInstances: {} },
        patch,
        connectedTargets: [environment(targetId, {})],
        mayWrite,
      });
    expect(plan((_, scope) => scope !== AuthProvidersManageScope)).toEqual([]);
    expect(plan(() => true).map((entry) => entry.patch)).toEqual([patch]);
  });

  it("syncs a hub favorite to the default Claude provider on another environment", () => {
    const hub = ProviderInstanceId.make("claude-hub-test");
    const plan = planModelSettingsSync({
      sourceEnvironmentId: sourceId,
      source: {
        providerInstances: {
          [hub]: {
            driver: claude,
            claudeHub: {
              sourceId: UsageLimitSourceId.make("test"),
              sourceUrl: "https://hub.test",
              available: true,
            },
          },
        },
      },
      patch: { setModelFavorites: [{ provider: hub, model: "sonnet", favorite: true }] },
      connectedTargets: [environment(targetId, {})],
      mayWrite: () => true,
    });
    expect(plan.map((entry) => entry.patch)).toEqual([
      {
        setModelFavorites: [
          { provider: ProviderInstanceId.make("claudeAgent"), model: "sonnet", favorite: true },
        ],
      },
    ]);
  });
});

describe("copyModelSettingsPatch", () => {
  it("mirrors matching instances and leaves the target's other instances alone", () => {
    const source = {
      providerInstances: { work: { driver: codex, config: { customModels: [model] } } },
      favorites: [
        { provider: codexDefault, model: "sol" },
        { provider: work, model: "gpt-x" },
      ],
      providerModelPreferences: { work: { hiddenModels: ["luna"], modelOrder: ["gpt-x"] } },
    };
    const target = {
      providerInstances: {
        work: { driver: codex, config: { binaryPath: "/opt/codex" } },
        personal: { driver: claude, config: { customModels: [model] } },
      },
      favorites: [
        { provider: codexDefault, model: "astra" },
        { provider: personal, model: "opus" },
      ],
      providerModelPreferences: {
        codex: { hiddenModels: ["astra"], modelOrder: [] },
        personal: { hiddenModels: ["haiku"], modelOrder: [] },
      },
    };
    expect(copyModelSettingsPatch(source, target, { includeCustomModels: true })).toEqual({
      favorites: [
        { provider: personal, model: "opus" },
        { provider: codexDefault, model: "sol" },
        { provider: work, model: "gpt-x" },
      ],
      providerModelPreferences: {
        personal: { hiddenModels: ["haiku"], modelOrder: [] },
        work: { hiddenModels: ["luna"], modelOrder: ["gpt-x"] },
      },
      setProviderCustomModels: [{ provider: work, driver: codex, customModels: ["gpt-x"] }],
    });
    expect(
      copyModelSettingsPatch(source, target, { includeCustomModels: false }),
    ).not.toHaveProperty("setProviderCustomModels");
  });
});

const ready = { connection: { phase: "connected" as const }, serverConfig: {} };
const awaitingConfig = { connection: { phase: "connected" as const }, serverConfig: null };
const connecting = { connection: { phase: "connecting" as const }, serverConfig: null };
const offline = { connection: { phase: "offline" as const }, serverConfig: null };

describe("isSettingsConfigPending", () => {
  it("waits while an environment is connecting or its config is arriving, unless one is ready", () => {
    expect(isSettingsConfigPending([offline, connecting])).toBe(true);
    expect(isSettingsConfigPending([awaitingConfig])).toBe(true);
    expect(isSettingsConfigPending([connecting, ready])).toBe(false);
    expect(isSettingsConfigPending([offline])).toBe(false);
  });
});

describe("isSettingsScopeConfigPending", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const environments = [
    [local, connecting],
    [remote, ready],
  ] as const;
  const projectGroups = [
    { key: "app", members: [{ project: { environmentId: local } }] },
  ] as unknown as ProjectGroup[];

  it("a selected project waits for its own environments even when another is ready", () => {
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: null,
        selectedProjectKey: null,
        projectGroups,
      }),
    ).toBe(false);
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: null,
        selectedProjectKey: "app",
        projectGroups,
      }),
    ).toBe(true);
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: new Set([remote]),
        selectedProjectKey: "app",
        projectGroups,
      }),
    ).toBe(false);
  });
});
