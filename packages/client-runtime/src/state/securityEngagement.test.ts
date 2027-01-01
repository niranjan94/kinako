import { describe, expect, it } from "@effect/vitest";

import { securityEngagementDirError, securityEngagementLaunchBlock } from "./securityEngagement.ts";

describe("securityEngagementDirError", () => {
  it("accepts a project-relative directory, including an interior parent that stays inside", () => {
    expect(securityEngagementDirError("engagements/acme")).toBeUndefined();
    expect(securityEngagementDirError("a/b/c")).toBeUndefined();
    expect(securityEngagementDirError(".hidden/work")).toBeUndefined();
    expect(securityEngagementDirError("a/../b")).toBeUndefined();
  });

  it("rejects blank input", () => {
    expect(securityEngagementDirError("")).toBe("blank");
    expect(securityEngagementDirError("   ")).toBe("blank");
  });

  it("rejects absolute paths", () => {
    expect(securityEngagementDirError("/etc")).toBe("absolute");
    expect(securityEngagementDirError("\\\\server\\share")).toBe("absolute");
    expect(securityEngagementDirError("C:/Windows")).toBe("absolute");
  });

  it("rejects a parent-directory escape anywhere in the path", () => {
    expect(securityEngagementDirError("..")).toBe("escapes");
    expect(securityEngagementDirError("../secrets")).toBe("escapes");
    expect(securityEngagementDirError("a/../../b")).toBe("escapes");
    expect(securityEngagementDirError("a\\..\\..\\b")).toBe("escapes");
  });

  it("rejects a path that resolves to the project root itself", () => {
    expect(securityEngagementDirError(".")).toBe("escapes");
    expect(securityEngagementDirError("a/..")).toBe("escapes");
    expect(securityEngagementDirError("./.")).toBe("escapes");
  });
});

describe("securityEngagementLaunchBlock", () => {
  const engaged = { engagementDir: "engagements/acme" };

  it("never blocks when there is no engagement", () => {
    expect(
      securityEngagementLaunchBlock({
        securityMode: null,
        providerSupportsSecurityMode: false,
        serverSupportsEngagementCreate: false,
      }),
    ).toBeUndefined();
  });

  it("blocks an engaged launch on a provider that cannot sandbox", () => {
    expect(
      securityEngagementLaunchBlock({
        securityMode: engaged,
        providerSupportsSecurityMode: false,
        serverSupportsEngagementCreate: true,
      }),
    ).toBe("unsupported-provider");
  });

  it("blocks an engaged launch to a server that does not apply it at create", () => {
    expect(
      securityEngagementLaunchBlock({
        securityMode: engaged,
        providerSupportsSecurityMode: true,
        serverSupportsEngagementCreate: false,
      }),
    ).toBe("server-outdated");
  });

  it("blocks an engaged launch with a malformed directory", () => {
    expect(
      securityEngagementLaunchBlock({
        securityMode: { engagementDir: "../escape" },
        providerSupportsSecurityMode: true,
        serverSupportsEngagementCreate: true,
      }),
    ).toBe("invalid-dir");
  });

  it("allows an engaged launch when provider, server, and directory are all valid", () => {
    expect(
      securityEngagementLaunchBlock({
        securityMode: engaged,
        providerSupportsSecurityMode: true,
        serverSupportsEngagementCreate: true,
      }),
    ).toBeUndefined();
  });
});
