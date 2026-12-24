import type {
  HostResourcesHistory,
  HostResourcesHistoryBucket,
  HostResourcesLiveIntervalMs,
  HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export const DEFAULT_HOST_RESOURCES_LIVE_INTERVAL_MS: HostResourcesLiveIntervalMs = 2_000;
export const HOST_RESOURCES_HISTORY_REFRESH_MS = 10_000;
export const HOST_RESOURCES_HISTORY_INPUT = { windowMs: 24 * 60 * 60_000, bucketMs: 5 * 60_000 };

export function hostResourcesIntervalLabel(interval: HostResourcesLiveIntervalMs, locale: string) {
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "second",
    unitDisplay: "narrow",
  }).format(interval / 1_000);
}

export type HostResourceMeter =
  | {
      readonly kind: "cpu";
      readonly label: "CPU";
      readonly usedFraction: number | null;
      readonly cpuCount: number;
    }
  | {
      readonly kind: "memory" | "disk";
      readonly label: string;
      readonly usedFraction: number;
      readonly usedBytes: number;
      readonly totalBytes: number;
    };

function byteMeter(
  kind: "memory" | "disk",
  availableBytes: number,
  totalBytes: number,
  resolve: M,
) {
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  return {
    kind,
    label: kind === "memory" ? resolve(msg("Memory")) : resolve(msg("Disk")),
    usedFraction: totalBytes > 0 ? Math.min(1, usedBytes / totalBytes) : 0,
    usedBytes,
    totalBytes,
  } as const;
}

/** CPU, memory, and (when the server reports it) disk usage of an environment's machine. */
export function hostResourceMeters(
  snapshot: HostResourcesSnapshot,
  resolve: M = mSource,
): readonly HostResourceMeter[] {
  const meters: HostResourceMeter[] = [
    {
      kind: "cpu",
      label: "CPU",
      usedFraction: snapshot.cpuUtilization,
      cpuCount: snapshot.cpuCount,
    },
    byteMeter("memory", snapshot.availableMemoryBytes, snapshot.totalMemoryBytes, resolve),
  ];
  const diskFree = snapshot.diskFreeBytes ?? snapshot.diskAvailableBytes;
  if (diskFree !== undefined && snapshot.diskTotalBytes != null) {
    meters.push(byteMeter("disk", diskFree, snapshot.diskTotalBytes, resolve));
  }
  return meters;
}

export function hostResourceMeterDetail(
  meter: HostResourceMeter,
  formatBytes: (bytes: number) => string,
) {
  if (meter.kind === "cpu") return `${meter.cpuCount} ${meter.cpuCount === 1 ? "CPU" : "CPUs"}`;
  return `${formatBytes(meter.usedBytes)} of ${formatBytes(meter.totalBytes)}`;
}

type HostResourceSeries = readonly (number | null)[];

export function hostResourceHistorySeries(
  history: HostResourcesHistory,
  kind: HostResourceMeter["kind"],
): { readonly average: HostResourceSeries; readonly peak: HostResourceSeries } {
  const pick = (read: (bucket: HostResourcesHistoryBucket) => number | null) =>
    history.buckets.map((bucket) => (bucket === null ? null : read(bucket)));
  if (kind === "cpu") {
    return { average: pick((b) => b.cpuAverage), peak: pick((b) => b.cpuPeak) };
  }
  if (kind === "memory") {
    return { average: pick((b) => b.memoryAverage), peak: pick((b) => b.memoryPeak) };
  }
  const disk = pick((b) => b.diskUsed);
  return { average: disk, peak: disk };
}

/**
 * Stepped SVG paths in a `0 0 <series length> 100` viewBox, one step per bucket. Gaps (no
 * samples, such as while the server was stopped) break the line instead of bridging it.
 */
export function hostResourceHistoryPaths(series: HostResourceSeries): {
  readonly line: string;
  readonly area: string;
} {
  const line: string[] = [];
  const area: string[] = [];
  let run: string[] = [];
  let runStart = 0;
  const closeRun = (end: number) => {
    if (run.length === 0) return;
    line.push(`M${run.join("L")}`);
    area.push(`M${runStart} 100L${run.join("L")}L${end} 100Z`);
    run = [];
  };
  series.forEach((value, index) => {
    if (value === null) {
      closeRun(index);
      return;
    }
    if (run.length === 0) runStart = index;
    const y = Math.round((1 - Math.min(1, Math.max(0, value))) * 1000) / 10;
    run.push(`${index} ${y}`, `${index + 1} ${y}`);
  });
  closeRun(series.length);
  return { line: line.join(""), area: area.join("") };
}
