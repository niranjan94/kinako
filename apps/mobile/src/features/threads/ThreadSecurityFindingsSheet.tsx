import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  deriveSecurityFindings,
  type SecurityFindingRow,
  type SecurityFindingTone,
} from "@t3tools/client-runtime/state/security-findings";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react-native";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { StatusPill } from "../../components/StatusPill";
import { useThreadProjection } from "../../state/use-thread-detail";

type SeverityTone = { readonly pillClassName: string; readonly textClassName: string };

const SEVERITY_TONE: Record<SecurityFindingTone, SeverityTone> = {
  critical: { pillClassName: "bg-danger", textClassName: "text-white" },
  high: { pillClassName: "bg-secondary", textClassName: "text-danger-foreground" },
  medium: { pillClassName: "bg-secondary", textClassName: "text-warning-foreground" },
  low: { pillClassName: "bg-secondary", textClassName: "text-foreground-muted" },
  info: { pillClassName: "bg-secondary", textClassName: "text-foreground-muted" },
};

type FindingsTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

function FindingCard({ row }: { readonly row: SecurityFindingRow }) {
  const { finding } = row;
  const tone = SEVERITY_TONE[finding.severity];
  return (
    <View className="gap-1.5 rounded-2xl border border-border bg-card p-3">
      <View className="flex-row items-start justify-between gap-2">
        <Text className="flex-1 font-t3-bold text-sm">{finding.title}</Text>
        <StatusPill
          label={row.severityLabel}
          pillClassName={tone.pillClassName}
          textClassName={tone.textClassName}
          size="compact"
        />
      </View>
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Text className="text-2xs text-foreground-muted">{row.statusLabel}</Text>
        {finding.cvss !== null ? (
          <Text className="text-2xs tabular-nums text-foreground-muted">
            CVSS {finding.cvss.score.toFixed(1)}
          </Text>
        ) : null}
        {finding.cwe !== null ? (
          <Text className="text-2xs text-foreground-muted">{finding.cwe}</Text>
        ) : null}
        {finding.owasp.map((tag) => (
          <Text key={tag} className="text-2xs text-foreground-muted">
            {tag}
          </Text>
        ))}
      </View>
      {finding.affected !== null && finding.affected.trim() !== "" ? (
        <Text className="text-2xs text-foreground-muted">{finding.affected}</Text>
      ) : null}
      {finding.description.trim() !== "" ? (
        <Text className="text-xs leading-relaxed text-foreground-muted">{finding.description}</Text>
      ) : null}
      {finding.evidence !== null && finding.evidence.trim() !== "" ? (
        <View className="gap-0.5">
          <Text className="font-t3-bold text-2xs text-foreground">
            <T>Evidence</T>
          </Text>
          <Text className="text-xs leading-relaxed text-foreground-muted">{finding.evidence}</Text>
        </View>
      ) : null}
      {finding.recommendation !== null && finding.recommendation.trim() !== "" ? (
        <View className="gap-0.5">
          <Text className="font-t3-bold text-2xs text-foreground">
            <T>Recommendation</T>
          </Text>
          <Text className="text-xs leading-relaxed text-foreground-muted">
            {finding.recommendation}
          </Text>
        </View>
      ) : null}
      {finding.cvss?.vector ? (
        <Text className="text-2xs text-foreground-muted">{finding.cvss.vector}</Text>
      ) : null}
    </View>
  );
}

export function ThreadSecurityFindingsSheet({ route }: StaticScreenProps<FindingsTarget>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const target = route.params;
  const thread = useThreadProjection(target);
  const overview = deriveSecurityFindings({
    findings: thread?.projection.findings ?? [],
    resolve: m,
  });

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt`Security findings`} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-2 px-4 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {overview.rows.length === 0 ? (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              <T>Findings the agent records in this engagement appear here.</T>
            </Text>
          ) : (
            overview.rows.map((row) => <FindingCard key={row.finding.id} row={row} />)
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}
