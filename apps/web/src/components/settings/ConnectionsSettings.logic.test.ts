import { describe, expect, it } from "vite-plus/test";
import {
  advertisedEndpointsFromDirect,
  isQrShareableEndpoint,
  isServerNetworkAccessible,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["t3code://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("advertisedEndpointsFromDirect", () => {
  it("offers a remote server's LAN, tailnet, and public addresses as QR targets", () => {
    const endpoints = advertisedEndpointsFromDirect([
      { kind: "lan", httpBaseUrl: "http://192.168.1.20:3773/" },
      { kind: "tailnet", httpBaseUrl: "http://100.64.0.7:3773/" },
      { kind: "tailnet", httpBaseUrl: "https://box.tail1234.ts.net/" },
      { kind: "public", httpBaseUrl: "https://kn-abcdefghijklmnopqrstuvwxyz.example.com/" },
    ]);
    expect(endpoints.map(({ label, reachability }) => ({ label, reachability }))).toEqual([
      { label: "Local network", reachability: "lan" },
      { label: "Tailscale IP", reachability: "private-network" },
      { label: "Tailscale HTTPS", reachability: "private-network" },
      { label: "Public route", reachability: "public" },
    ]);
    expect(endpoints.every(isQrShareableEndpoint)).toBe(true);
    expect(endpoints[0]?.wsBaseUrl).toBe("ws://192.168.1.20:3773/");
  });

  it("skips addresses that are not valid URLs", () => {
    expect(advertisedEndpointsFromDirect([{ kind: "lan", httpBaseUrl: "not a url" }])).toEqual([]);
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});
