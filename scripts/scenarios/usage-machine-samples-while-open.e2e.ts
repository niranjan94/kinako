import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Machine usage collects history while the page is open",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("demo");
    await t3.open("/usage");

    const usage = screen.getByRole("dialog", "Usage");
    await usage.getByRole("button", "Machine", { exact: true }).tap();
    await browser.locator('[role="meter"][aria-label="CPU used"][aria-valuenow]').waitFor();
    await app.screenshot("machine-usage");
    const fastRate = usage.getByRole("button", "1s", { exact: true });
    await expect(fastRate).toHaveCount(1);
    await fastRate.tap();
    await expect(fastRate).toHaveAttribute("aria-pressed", "true");
    await expect(
      browser.locator('svg[aria-label^="CPU use"] path[stroke="currentColor"][d^="M"]'),
    ).toHaveCount(1, {
      timeout: 15_000,
    });
    await app.screenshot("machine-usage-live");
  },
);
