import { describe, expect, it } from "vite-plus/test";

import { webhookAddress } from "./webhookAddress.ts";

const endpoint = {
  path: "/hooks/abc",
  url: null,
  hasSecret: true,
};

describe("webhookAddress", () => {
  it("returns the public endpoint URL copyable with no note", () => {
    const result = webhookAddress(
      { ...endpoint, url: "https://connect.example.com/hooks/abc" },
      null,
    );
    expect(result.address).toBe("https://connect.example.com/hooks/abc");
    expect(result.copyable).toBe(true);
    expect(result.note).toBeNull();
  });

  it.each([
    ["there is no connection", null],
    [
      "it is reached over iroh",
      { httpBaseUrl: "http://127.0.0.1:43123", proxied: "iroh" as const },
    ],
  ])("is not copyable and points at a public route when %s", (_, connection) => {
    const result = webhookAddress(endpoint, connection);
    expect(result.address).toBe("/hooks/abc");
    expect(result.copyable).toBe(false);
    expect(result.note).toContain("public route");
  });

  it("warns that loopback addresses only work on this computer", () => {
    const result = webhookAddress(endpoint, { httpBaseUrl: "http://127.0.0.1:8787" });
    expect(result.address).toBe("http://127.0.0.1:8787/hooks/abc");
    expect(result.copyable).toBe(true);
    expect(result.note).toContain("Only this computer");
  });

  it("explains reachability for non-loopback hosts", () => {
    const result = webhookAddress(endpoint, { httpBaseUrl: "https://home.example.net" });
    expect(result.address).toBe("https://home.example.net/hooks/abc");
    expect(result.copyable).toBe(true);
    expect(result.note).toContain("Tailscale");
  });
});
