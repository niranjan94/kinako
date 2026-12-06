import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const branding = vi.hoisted(() => ({ APP_BASE_NAME: "Kinako", APP_VERSION: "0.0.34" }));
vi.mock("./branding", () => branding);
import { manualServerUpdateCommand, resolveVersionMismatch } from "./versionSkew";

const MISMATCH_HINT =
  "Version mismatch. Try syncing the client and server to the same Kinako version.";

describe("versionSkew", () => {
  it("hands install-script installs their own update command", () => {
    expect(manualServerUpdateCommand("0.0.45")).toBe("kinako update");
  });

  it("updates only the proven install and safely quotes its paths", () => {
    expect(manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/node" })).toBe(
      "npm install --global --prefix '/opt/node' kinako-cli@0.0.45",
    );
    expect(
      manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/maria's node" }),
    ).toBe("npm install --global --prefix '/opt/maria'\\''s node' kinako-cli@0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "kinako",
        baseDir: "/home/u/.kinako",
      }),
    ).toBe("'kinako' update --base-dir '/home/u/.kinako' 0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "/opt/maria's bin/kinako",
        baseDir: "/data/kinako home",
      }),
    ).toBe("'/opt/maria'\\''s bin/kinako' update --base-dir '/data/kinako home' 0.0.45");
  });
  beforeEach(() => {
    branding.APP_VERSION = "0.0.34";
  });

  it("returns a mismatch when the server is behind the client", () => {
    expect(resolveVersionMismatch("0.0.33")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "0.0.33",
      hint: MISMATCH_HINT,
    });
  });

  it("does not warn when the server is ahead of the client", () => {
    expect(resolveVersionMismatch("0.0.35")).toBeNull();
    expect(resolveVersionMismatch("9.9.9")).toBeNull();
  });

  it.each(["0.0.34-nightly.20260823.1124"])(
    "warns when nightly server %s is behind a nightly client on the same release",
    (serverVersion) => {
      branding.APP_VERSION = "0.0.34-nightly.20260824.1125";

      expect(resolveVersionMismatch(serverVersion)).toEqual({
        clientVersion: "0.0.34-nightly.20260824.1125",
        serverVersion,
        hint: MISMATCH_HINT,
      });
    },
  );
});
