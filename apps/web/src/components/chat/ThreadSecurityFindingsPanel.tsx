import {
  deriveSecurityFindings,
  type SecurityFindingRow,
  type SecurityFindingTone,
} from "@t3tools/client-runtime/state/security-findings";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2FindingSeverity } from "@t3tools/contracts/orchestrationV2";
import { LegendList } from "@legendapp/list/react";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useQuietThreadProjection } from "~/state/entities";

import { Badge } from "../ui/badge";
import { ScrollArea } from "../ui/scroll-area";

type BadgeVariant = "destructive" | "error" | "warning" | "info" | "secondary";

const SEVERITY_VARIANT: Record<SecurityFindingTone, BadgeVariant> = {
  critical: "destructive",
  high: "error",
  medium: "warning",
  low: "info",
  info: "secondary",
};

const SEVERITY_ORDER: ReadonlyArray<OrchestrationV2FindingSeverity> = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

function FindingRowItem({ row }: { readonly row: SecurityFindingRow }) {
  const { finding } = row;
  return (
    <div className="flex flex-col gap-1.5 border-b border-border/60 px-2.5 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-sm font-medium leading-snug">{finding.title}</span>
        <Badge variant={SEVERITY_VARIANT[finding.severity]} size="sm" className="shrink-0">
          {row.severityLabel}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">
        <Badge variant="outline" size="sm">
          {row.statusLabel}
        </Badge>
        {finding.cvss !== null ? (
          <Badge variant="secondary" size="sm">
            <T>
              CVSS <Var>{finding.cvss.score.toFixed(1)}</Var>
            </T>
          </Badge>
        ) : null}
        {finding.cwe !== null ? (
          <Badge variant="secondary" size="sm">
            {finding.cwe}
          </Badge>
        ) : null}
        {finding.owasp.map((tag) => (
          <Badge key={tag} variant="outline" size="sm">
            {tag}
          </Badge>
        ))}
      </div>
      {finding.affected !== null && finding.affected.trim() !== "" ? (
        <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
          {finding.affected}
        </span>
      ) : null}
      {finding.description.trim() !== "" ? (
        <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
          {finding.description}
        </p>
      ) : null}
      {finding.evidence !== null && finding.evidence.trim() !== "" ? (
        <div className="flex flex-col gap-0.5">
          <span className="text-2xs font-medium text-foreground">
            <T>Evidence</T>
          </span>
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
            {finding.evidence}
          </p>
        </div>
      ) : null}
      {finding.recommendation !== null && finding.recommendation.trim() !== "" ? (
        <div className="flex flex-col gap-0.5">
          <span className="text-2xs font-medium text-foreground">
            <T>Recommendation</T>
          </span>
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
            {finding.recommendation}
          </p>
        </div>
      ) : null}
      {finding.cvss?.vector ? (
        <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
          {finding.cvss.vector}
        </span>
      ) : null}
    </div>
  );
}

export function ThreadSecurityFindingsPanel({
  threadRef,
}: {
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const m = useMessages();
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const overview = deriveSecurityFindings({ findings: projection?.findings ?? [], resolve: m });

  if (overview.rows.length === 0) {
    return (
      <div
        data-testid="thread-security-findings-panel"
        className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
      >
        <p className="text-sm font-medium">
          <T>No findings yet</T>
        </p>
        <p className="text-xs text-muted-foreground">
          <T>Findings the agent records in this engagement appear here.</T>
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="thread-security-findings-panel"
      className="flex h-full min-h-0 flex-col"
      key={scopedThreadKey(threadRef)}
    >
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div
          ref={(node) =>
            setScrollElement(
              node?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null,
            )
          }
          className="flex flex-col"
        >
          <LegendList<SecurityFindingRow>
            role="list"
            aria-label={gt`Security findings`}
            scrollElement={scrollElement}
            data={overview.rows}
            keyExtractor={(row) => row.finding.id}
            renderItem={({ item: row }) => <FindingRowItem row={row} />}
            estimatedItemSize={96}
            drawDistance={640}
          />
        </div>
      </ScrollArea>
      <footer className="flex flex-wrap items-center gap-1.5 border-t border-border/60 px-2.5 py-1.5 text-2xs text-muted-foreground">
        <span className="tabular-nums">
          {gt`${plural(
            { count: overview.total },
            {
              one: part`${{ count: overview.total }} finding`,
              other: part`${{ count: overview.total }} findings`,
            },
          )}`}
        </span>
        {SEVERITY_ORDER.filter((severity) => overview.severityCounts[severity] > 0).map(
          (severity) => (
            <Badge key={severity} variant={SEVERITY_VARIANT[severity]} size="sm">
              <Var>{overview.severityCounts[severity]}</Var>
            </Badge>
          ),
        )}
      </footer>
    </div>
  );
}
