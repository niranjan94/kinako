import type {
  OrchestrationV2Finding,
  OrchestrationV2FindingSeverity,
  OrchestrationV2FindingStatus,
} from "@t3tools/contracts/orchestrationV2";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** Highest severity sorts first. */
const SEVERITY_RANK: Record<OrchestrationV2FindingSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

/** Maps a finding severity to a badge tone shared across clients. */
export type SecurityFindingTone = OrchestrationV2FindingSeverity;

export interface SecurityFindingRow {
  readonly finding: OrchestrationV2Finding;
  readonly severityLabel: string;
  readonly statusLabel: string;
}

export type SecurityFindingSeverityCounts = Record<OrchestrationV2FindingSeverity, number>;

export interface SecurityFindingsOverview {
  readonly rows: ReadonlyArray<SecurityFindingRow>;
  readonly total: number;
  readonly severityCounts: SecurityFindingSeverityCounts;
}

function securityFindingSeverityLabel(
  severity: OrchestrationV2FindingSeverity,
  resolve: M = mSource,
): string {
  switch (severity) {
    case "critical":
      return resolve(msg`Critical`);
    case "high":
      return resolve(msg`High`);
    case "medium":
      return resolve(msg`Medium`);
    case "low":
      return resolve(msg`Low`);
    case "info":
      return resolve(msg`Info`);
  }
}

function securityFindingStatusLabel(
  status: OrchestrationV2FindingStatus,
  resolve: M = mSource,
): string {
  switch (status) {
    case "open":
      return resolve(msg`Open`);
    case "confirmed":
      return resolve(msg`Confirmed`);
    case "false_positive":
      return resolve(msg`False positive`);
    case "fixed":
      return resolve(msg`Fixed`);
  }
}

function emptySeverityCounts(): SecurityFindingSeverityCounts {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

export function deriveSecurityFindings(input: {
  readonly findings: ReadonlyArray<OrchestrationV2Finding>;
  readonly resolve?: M;
}): SecurityFindingsOverview {
  const resolve = input.resolve ?? mSource;
  const severityCounts = emptySeverityCounts();
  for (const finding of input.findings) severityCounts[finding.severity] += 1;
  const rows = [...input.findings]
    .sort(
      (left, right) =>
        SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity] ||
        left.ordinal - right.ordinal,
    )
    .map((finding): SecurityFindingRow => ({
      finding,
      severityLabel: securityFindingSeverityLabel(finding.severity, resolve),
      statusLabel: securityFindingStatusLabel(finding.status, resolve),
    }));
  return { rows, total: input.findings.length, severityCounts };
}
