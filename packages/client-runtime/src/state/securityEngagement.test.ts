import { describe, expect, it } from "@effect/vitest";

import { securityEngagementDirError } from "./securityEngagement.ts";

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
