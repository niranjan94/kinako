import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "@effect/vitest";

import { deliverySecurityEngagementBlock } from "./threadOutbox.logic.ts";

const modelSelection = { instanceId: "codex", model: "gpt-5" } as ModelSelection;
const engagement = { securityMode: { engagementDir: "engagements/acme" }, modelSelection };

const config = (overrides: {
  readonly supportsSecurityMode?: boolean;
  readonly securityEngagementCreate?: boolean;
}): ServerConfig =>
  ({
    settings: DEFAULT_SERVER_SETTINGS,
    ...(overrides.securityEngagementCreate === undefined
      ? {}
      : { securityEngagementCreate: overrides.securityEngagementCreate }),
    providers: [
      {
        instanceId: "codex",
        driver: "codex",
        supportsSecurityMode: overrides.supportsSecurityMode,
      },
    ],
  }) as unknown as ServerConfig;

describe("deliverySecurityEngagementBlock", () => {
  it("delivers an engaged chat when the delivering server and provider support it", () => {
    expect(
      deliverySecurityEngagementBlock(
        engagement,
        config({ supportsSecurityMode: true, securityEngagementCreate: true }),
      ),
    ).toBeUndefined();
  });

  it("holds an engaged chat when the delivering server lacks engagement create", () => {
    expect(
      deliverySecurityEngagementBlock(engagement, config({ supportsSecurityMode: true })),
    ).toBe("server-outdated");
  });

  it("holds an engaged chat when the delivering provider cannot sandbox", () => {
    expect(
      deliverySecurityEngagementBlock(engagement, config({ securityEngagementCreate: true })),
    ).toBe("unsupported-provider");
  });

  it("holds an engaged chat whose provider is gone from the delivering config", () => {
    const moved = { ...engagement, modelSelection: { instanceId: "claude" } as ModelSelection };
    expect(
      deliverySecurityEngagementBlock(
        moved,
        config({ supportsSecurityMode: true, securityEngagementCreate: true }),
      ),
    ).toBe("unsupported-provider");
  });

  it("waits, rather than holding, for an engaged chat whose config is still loading", () => {
    expect(deliverySecurityEngagementBlock(engagement, null)).toBe("config-unknown");
  });

  it("does not wait on a loaded config that cannot apply the engagement", () => {
    expect(deliverySecurityEngagementBlock(engagement, config({}))).toBe("unsupported-provider");
    expect(
      deliverySecurityEngagementBlock(engagement, config({ supportsSecurityMode: true })),
    ).toBe("server-outdated");
  });

  it("does not wait for a chat that carries no engagement while config is unknown", () => {
    expect(deliverySecurityEngagementBlock({ modelSelection }, null)).toBeUndefined();
  });

  it("delivers a chat that carries no engagement", () => {
    expect(deliverySecurityEngagementBlock({ modelSelection }, null)).toBeUndefined();
    expect(deliverySecurityEngagementBlock({ modelSelection }, config({}))).toBeUndefined();
  });
});
