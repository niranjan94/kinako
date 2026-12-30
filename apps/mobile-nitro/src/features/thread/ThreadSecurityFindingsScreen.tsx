import { useAtomValue } from "@effect/atom-react";
import {
  deriveSecurityFindings,
  type SecurityFindingRow,
  type SecurityFindingTone,
} from "@t3tools/client-runtime/state/security-findings";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { useMemo, useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme, type Theme } from "../../ui/theme.ts";

function severityColor(tone: SecurityFindingTone, theme: Theme): string {
  switch (tone) {
    case "critical":
    case "high":
      return theme.danger;
    case "medium":
      return theme.warningForeground;
    case "low":
    case "info":
      return theme.muted;
  }
}

function FindingCard({
  row,
  theme,
  m,
}: {
  readonly row: SecurityFindingRow;
  readonly theme: Theme;
  readonly m: ReturnType<typeof useMessages>;
}) {
  const { finding } = row;
  const tags = [
    finding.cvss !== null ? `CVSS ${finding.cvss.score.toFixed(1)}` : null,
    finding.cvss?.vector ?? null,
    finding.cwe,
    ...finding.owasp,
  ].filter((tag): tag is string => tag !== null);
  return (
    <View
      layout={{ gap: 6, padding: 12, borderWidth: 1 }}
      style={{ background: theme.card, borderColor: theme.border, cornerRadius: 16 }}
    >
      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Text fontSize={14} fontWeight="bold" color={theme.foreground} layout={{ flex: 1 }}>
          {finding.title}
        </Text>
        <Text fontSize={12} fontWeight="bold" color={severityColor(finding.severity, theme)}>
          {row.severityLabel}
        </Text>
      </View>
      <Text fontSize={11} color={theme.muted}>
        {[row.statusLabel, ...tags].join(" · ")}
      </Text>
      {finding.affected !== null && finding.affected.trim() !== "" ? (
        <Text fontSize={11} color={theme.muted}>
          {finding.affected}
        </Text>
      ) : null}
      {finding.description.trim() !== "" ? (
        <Text fontSize={12} color={theme.muted}>
          {finding.description}
        </Text>
      ) : null}
      {finding.evidence !== null && finding.evidence.trim() !== "" ? (
        <View layout={{ gap: 2 }}>
          <Text fontSize={11} fontWeight="bold" color={theme.foreground}>
            {m(msg("Evidence"))}
          </Text>
          <Text fontSize={12} color={theme.muted}>
            {finding.evidence}
          </Text>
        </View>
      ) : null}
      {finding.recommendation !== null && finding.recommendation.trim() !== "" ? (
        <View layout={{ gap: 2 }}>
          <Text fontSize={11} fontWeight="bold" color={theme.foreground}>
            {m(msg("Recommendation"))}
          </Text>
          <Text fontSize={12} color={theme.muted}>
            {finding.recommendation}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function ThreadSecurityFindingsScreen() {
  const m = useMessages();
  const theme = useTheme();
  const routeParams = useRoute().params as DetailRoutes["ThreadSecurityFindings"];
  const [threadRef] = useState<ScopedThreadRef>(() => ({
    environmentId: routeParams.environmentId,
    threadId: routeParams.threadId,
  }));
  const detail = useAtomValue(environmentThreadDetails.threadAtom(threadRef));
  const overview = useMemo(
    () => deriveSecurityFindings({ findings: detail?.projection.findings ?? [], resolve: m }),
    [detail?.projection.findings, m],
  );

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("Findings")) }} />
      <ScrollPage lazy paddingHorizontal={20} paddingTop={8} paddingBottom={24}>
        {overview.rows.length === 0 ? (
          <Text
            key="empty"
            fontSize={14}
            color={theme.muted}
            textAlign="center"
            layout={{ paddingTop: 24 }}
          >
            {m(msg("Findings the agent records in this engagement appear here."))}
          </Text>
        ) : (
          overview.rows.map((row) => (
            <View key={row.finding.id} layout={{ paddingBottom: 8 }}>
              <FindingCard row={row} theme={theme} m={m} />
            </View>
          ))
        )}
      </ScrollPage>
    </View>
  );
}
