import type {
  OrchestrationV2Finding,
  OrchestrationV2FindingSeverity,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "@effect/vitest";

import { deriveSecurityFindings } from "./securityFindings.ts";

const now = DateTime.makeUnsafe(0);

function finding(
  id: string,
  severity: OrchestrationV2FindingSeverity,
  ordinal: number,
): OrchestrationV2Finding {
  return {
    id: id as OrchestrationV2Finding["id"],
    threadId: "thread:x" as OrchestrationV2Finding["threadId"],
    ordinal,
    title: id,
    severity,
    status: "open",
    cvss: null,
    owasp: [],
    cwe: null,
    description: "",
    affected: null,
    evidence: null,
    recommendation: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("deriveSecurityFindings", () => {
  it("sorts by severity then ordinal, counts each band, and labels rows", () => {
    const overview = deriveSecurityFindings({
      findings: [
        finding("a", "low", 1),
        finding("b", "critical", 2),
        finding("c", "high", 3),
        finding("d", "critical", 4),
        finding("e", "info", 5),
      ],
    });

    expect(overview.rows.map((row) => row.finding.id)).toEqual(["b", "d", "c", "a", "e"]);
    expect(overview.total).toBe(5);
    expect(overview.severityCounts).toEqual({ critical: 2, high: 1, medium: 0, low: 1, info: 1 });
    // The default resolver yields the English labels the panels render.
    expect(overview.rows[0]?.severityLabel).toBe("Critical");
    expect(overview.rows[0]?.statusLabel).toBe("Open");
  });
});
