import { useAtomValue } from "@effect/atom-react";
import {
  HOST_RESOURCES_HISTORY_INPUT,
  HOST_RESOURCES_HISTORY_REFRESH_MS,
  type HostResourceMeter,
  hostResourceHistorySeries,
  hostResourceMeterDetail,
  hostResourceMeters,
  hostResourcesIntervalLabel,
} from "@t3tools/client-runtime/state/host-resources";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type HostResourcesHistory,
  HostResourcesLiveIntervalMs,
} from "@t3tools/contracts/resourceTelemetry";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { flattenThemeColor, themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { useEffect, useMemo } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { UsageChartView } from "../../ui/UsageChartView.tsx";

const HISTORY_HEIGHT = 48;
// The chart draws a bar per bucket, and five-minute buckets are too many bars for a phone.
const HISTORY_INPUT = { ...HOST_RESOURCES_HISTORY_INPUT, bucketMs: 20 * 60_000 };
const HISTORY_HOURS = Math.round(HISTORY_INPUT.windowMs / 3_600_000);

const hostResourcesAtom = (
  environmentId: EnvironmentId,
  sampleIntervalMs?: HostResourcesLiveIntervalMs,
) =>
  serverEnvironment.hostResources({
    environmentId,
    input: sampleIntervalMs === undefined ? {} : { sampleIntervalMs },
  });
const hostResourcesHistoryAtom = (environmentId: EnvironmentId) =>
  serverEnvironment.hostResourcesHistory({ environmentId, input: HISTORY_INPUT });

export function refreshMachineUsage(
  environmentIds: readonly EnvironmentId[],
  sampleIntervalMs: HostResourcesLiveIntervalMs,
) {
  for (const environmentId of environmentIds) {
    appAtomRegistry.refresh(hostResourcesAtom(environmentId, sampleIntervalMs));
    appAtomRegistry.refresh(hostResourcesHistoryAtom(environmentId));
  }
}

export function MachineSampleInterval(props: {
  readonly selected: HostResourcesLiveIntervalMs;
  readonly onSelect: (interval: HostResourcesLiveIntervalMs) => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingTop: 10,
        paddingBottom: 12,
      }}
    >
      <Text fontSize={14} color={theme.muted}>
        {m(msg("Sampling interval"))}
      </Text>
      <SegmentedControl
        compact
        flex={1}
        options={HostResourcesLiveIntervalMs.literals.map((value) => ({
          value,
          label: hostResourcesIntervalLabel(value, locale),
        }))}
        selected={props.selected}
        onSelect={props.onSelect}
      />
    </View>
  );
}

/** apps/mobile's UsageMachineSection for one environment: its CPU, memory and disk, now and over the past day. */
export function MachineUsageCard(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isConnected: boolean;
  readonly active: boolean;
  readonly sampleIntervalMs: HostResourcesLiveIntervalMs;
}) {
  const m = useMessages();
  return (
    <View layout={{ paddingBottom: 16 }}>
      <GroupedSection title={props.label}>
        {props.isConnected ? (
          <MachineMeters
            key={props.environmentId}
            environmentId={props.environmentId}
            active={props.active}
            sampleIntervalMs={props.sampleIntervalMs}
          />
        ) : (
          <MachineNote text={m(msg("This environment is not connected."))} />
        )}
      </GroupedSection>
    </View>
  );
}

function MachineNote(props: { readonly text: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={14} color={theme.muted} numberOfLines={0} layout={{ padding: 16 }}>
      {props.text}
    </Text>
  );
}

function MachineMeters(props: {
  readonly environmentId: EnvironmentId;
  readonly active: boolean;
  readonly sampleIntervalMs: HostResourcesLiveIntervalMs;
}) {
  const { environmentId, active, sampleIntervalMs } = props;
  const m = useMessages();
  const result = useAtomValue(
    hostResourcesAtom(environmentId, active ? sampleIntervalMs : undefined),
  );
  const historyResult = useAtomValue(hostResourcesHistoryAtom(environmentId));
  const snapshot = AsyncResult.getOrElse(result, () => null);
  const history = AsyncResult.getOrElse(historyResult, () => null);
  // Older servers have no history call; only then do the rows drop the graph's space.
  const showGraph = history !== null || historyResult._tag !== "Failure";

  // Polls machine usage while the Machine view is visible.
  useEffect(() => {
    if (!active) return;
    const snapshotAtom = hostResourcesAtom(environmentId, sampleIntervalMs);
    const historyAtom = hostResourcesHistoryAtom(environmentId);
    const timers = [
      setInterval(() => {
        if (!appAtomRegistry.get(snapshotAtom).waiting) appAtomRegistry.refresh(snapshotAtom);
      }, sampleIntervalMs),
      setInterval(() => {
        if (!appAtomRegistry.get(historyAtom).waiting) appAtomRegistry.refresh(historyAtom);
      }, HOST_RESOURCES_HISTORY_REFRESH_MS),
    ];
    return () => timers.forEach(clearInterval);
  }, [environmentId, active, sampleIntervalMs]);

  if (snapshot === null && result._tag === "Failure") {
    return <MachineNote text={m(msg("This environment could not report machine usage."))} />;
  }
  return (
    <>
      {snapshot === null
        ? ["CPU", "Memory", "Disk"].map((label, index) => (
            <MeterRow
              key={label}
              label={label}
              usedFraction={null}
              detail=""
              history={null}
              showGraph={showGraph}
              first={index === 0}
            />
          ))
        : hostResourceMeters(snapshot, m).map((meter, index) => (
            <MeterRow
              key={meter.kind}
              label={meter.label}
              usedFraction={meter.usedFraction}
              detail={hostResourceMeterDetail(meter, formatBytes)}
              kind={meter.kind}
              history={history}
              showGraph={showGraph}
              first={index === 0}
            />
          ))}
    </>
  );
}

function toneColor(theme: Theme, percent: number | null) {
  if (percent !== null && percent >= 90) return theme.danger;
  if (percent !== null && percent >= 75) return theme.warning;
  return theme.foreground;
}

function MeterRow(props: {
  readonly label: string;
  readonly usedFraction: number | null;
  readonly detail: string;
  readonly kind?: HostResourceMeter["kind"];
  readonly history: HostResourcesHistory | null;
  readonly showGraph: boolean;
  readonly first: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const percent = props.usedFraction === null ? null : Math.round(props.usedFraction * 100);
  const color = toneColor(theme, percent);
  return (
    <View>
      {props.first ? null : (
        <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
      )}
      <View layout={{ gap: 8, padding: 16 }}>
        <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
          <Text fontSize={16} color={theme.foreground}>
            {props.label}
          </Text>
          <Text fontSize={16} color={theme.foreground}>
            {percent === null ? "–" : m(msg`${{ percent }}% used`)}
          </Text>
        </View>
        <View
          layout={{ height: 6, flexDirection: "row", overflow: "hidden" }}
          style={{ background: theme.subtle, cornerRadius: 3 }}
        >
          <View
            layout={{ width: `${percent ?? 0}%`, height: 6 }}
            style={{ background: color, cornerRadius: 3 }}
          />
        </View>
        <Text fontSize={14} color={theme.muted} layout={{ minHeight: 20 }}>
          {props.detail}
        </Text>
        {props.showGraph ? (
          <HistoryGraph
            label={props.label}
            kind={props.kind}
            history={props.kind === undefined ? null : props.history}
            color={color}
          />
        ) : null}
      </View>
    </View>
  );
}

function HistoryGraph(props: {
  readonly label: string;
  readonly kind: HostResourceMeter["kind"] | undefined;
  readonly history: HostResourcesHistory | null;
  readonly color: string;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { kind, history, color } = props;
  const card = flattenThemeColor(theme.groupedCard, theme.screen);
  const dataJson = useMemo(() => {
    if (history === null || kind === undefined) return "[]";
    const { average, peak } = hostResourceHistorySeries(history, kind);
    const averageColor = flattenThemeColor(themeColorWithAlpha(color, 0.6), card);
    const peakColor = flattenThemeColor(themeColorWithAlpha(color, 0.2), card);
    return JSON.stringify(
      average.map((value, index) => {
        const used = Math.min(1, Math.max(0, value ?? 0)) * 100;
        const top = Math.max(used, Math.min(1, Math.max(0, peak[index] ?? 0)) * 100);
        return {
          day: String(index),
          total: 100,
          segments: [
            { provider: "average", value: used, color: averageColor },
            { provider: "peak", value: top - used, color: peakColor },
            // The chart scales to its tallest bar, so the card's own color fills each one to 100%.
            { provider: "free", value: 100 - top, color: card },
          ].filter((segment) => segment.value > 0),
        };
      }),
    );
  }, [card, color, history, kind]);
  return (
    <View layout={{ gap: 4 }}>
      <View layout={{ height: HISTORY_HEIGHT }}>
        <UsageChartView
          dataJson={dataJson}
          ruleColor={theme.muted}
          layout={{ height: HISTORY_HEIGHT, width: "100%" }}
        />
        {/* Keeps the chart from scrubbing, which has nothing to show here. */}
        <Pressable
          disabled
          onPress={() => {}}
          accessibilityTitle={m(
            msg`${{ label: props.label }} use over the past ${{ hours: HISTORY_HOURS }} hours`,
          )}
          layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
      </View>
      <View
        layout={{ height: 1 }}
        style={{ background: flattenThemeColor(themeColorWithAlpha(color, 0.25), card) }}
      />
      <View layout={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text fontSize={12} color={theme.tertiary}>
          {m(msg`${{ hours: HISTORY_HOURS }}h ago`)}
        </Text>
        <Text fontSize={12} color={theme.tertiary}>
          {m(msg({ context: "right edge of a usage graph, the present moment" })`now`)}
        </Text>
      </View>
    </View>
  );
}
