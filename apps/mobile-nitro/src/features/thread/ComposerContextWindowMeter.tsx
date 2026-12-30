import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type ContextWindowSegmentKind,
  deriveContextWindowBreakdown,
  formatContextWindowPercentage as formatPercentage,
  formatContextWindowTokens,
} from "@t3tools/client-runtime/context-window";
import {
  type ContextWindowSnapshot,
  deriveThreadContextWindow,
} from "@t3tools/client-runtime/state/context-window";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import { T3UIKit } from "app-t3uikit";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { Image, renderRoot, Text, View, ViewController } from "nitro-ui-renderer";

import { m as mNow, useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { svgImageLoaderFor } from "../../ui/RemoteImage.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";

const RING_SIZE = 20;
const RING_RADIUS = 9.75;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const BUTTON_LAYOUT = {
  width: 44,
  height: 44,
  flexShrink: 0,
  alignItems: "center",
  justifyContent: "center",
} as const;
const RING_LAYOUT = { width: RING_SIZE, height: RING_SIZE } as const;

const selectContextWindow = (projection: ThreadStructure | null) =>
  projection === null ? null : deriveThreadContextWindow(projection);

const useContextWindow = (threadRef: ScopedThreadRef) =>
  useAtomValue(environmentThreadDetails.structureValueAtom(threadRef, selectContextWindow));

// Nitro has no vector drawing. Whole percents bound how many rings are ever rasterized.
function ringImage(percentage: number) {
  const circle = (attributes: string) =>
    `<circle cx="12" cy="12" r="${RING_RADIUS}" fill="none" stroke="#000" stroke-width="3" ${attributes}/>`;
  const used = (RING_CIRCUMFERENCE * Math.round(percentage)) / 100;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${circle('stroke-opacity="0.24"')}${
    used === 0
      ? ""
      : circle(
          `stroke-linecap="round" stroke-dasharray="${used} ${RING_CIRCUMFERENCE}" transform="rotate(-90 12 12)"`,
        )
  }</svg>`;
  return svgImageLoaderFor(`data:image/svg+xml,${encodeURIComponent(svg)}`, RING_SIZE * 3);
}

/** apps/mobile's ComposerContextWindowMeter: a context window ring that opens the breakdown. */
export function ComposerContextWindowMeter(props: { readonly threadRef: ScopedThreadRef }) {
  const enabled = useAtomValue(preferencesAtom, (p) => p.contextWindowIndicatorEnabled);
  // Gate before subscribing, so a disabled meter derives nothing.
  return enabled ? <ContextWindowRing threadRef={props.threadRef} /> : null;
}

function ContextWindowRing(props: { readonly threadRef: ScopedThreadRef }) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const usage = useContextWindow(props.threadRef);
  if (usage === null) return null;
  const percentage = Math.max(0, Math.min(100, usage.usedPercentage ?? 0));
  return (
    <Pressable
      onPress={() => openContextWindowSheet(props.threadRef)}
      accessibilityTitle={
        usage.usedPercentage !== null
          ? m(msg`Context window ${{ percentage: formatPercentage(usage.usedPercentage) }} used`)
          : m(
              msg`Context window ${{ tokens: formatContextWindowTokens(usage.usedTokens, locale) }} tokens used`,
            )
      }
      layout={BUTTON_LAYOUT}
    >
      <Image
        image={ringImage(percentage)}
        layout={RING_LAYOUT}
        style={{ tintColor: percentage > 90 ? theme.danger : theme.iconMuted }}
      />
    </Pressable>
  );
}

function segmentColor(theme: Theme, kind: ContextWindowSegmentKind, usedIndex: number): string {
  if (kind === "free") return theme.subtleStrong;
  if (kind === "buffer") return theme.iconSubtle;
  const colors = [
    theme.variables["--color-update-foreground"],
    theme.warningForeground,
    theme.primary,
    theme.variables["--color-md-link"],
  ];
  const color = colors[usedIndex % colors.length]!;
  return Math.floor(usedIndex / colors.length) % 2 === 0 ? color : themeColorWithAlpha(color, 0.55);
}

function BreakdownRow(props: {
  readonly color?: string;
  readonly label: string;
  readonly tokens: string;
  readonly share?: string;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}
      style={{ opacity: props.color === undefined ? 0.7 : 1 }}
    >
      <View
        layout={{ width: 10, height: 10 }}
        style={{ background: props.color, cornerRadius: 2 }}
      />
      <Text
        fontSize={14}
        color={theme.foreground}
        numberOfLines={1}
        iosRenderer="label"
        layout={{ flex: 1, minWidth: 0 }}
      >
        {props.label}
      </Text>
      <Text fontSize={14} color={theme.muted}>
        {props.tokens}
      </Text>
      <Text fontSize={14} color={theme.muted} textAlign="end" layout={{ width: 48 }}>
        {props.share ?? ""}
      </Text>
    </View>
  );
}

function ContextWindowDetails(props: { readonly usage: ContextWindowSnapshot }) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { usage } = props;
  const breakdown = deriveContextWindowBreakdown(usage, m);
  const segments = breakdown?.segments ?? [];
  const deferred = breakdown?.deferred ?? [];
  const windowTokens = segments.reduce((sum, segment) => sum + segment.tokens, 0);
  const share = (tokens: number) => (windowTokens > 0 ? (tokens / windowTokens) * 100 : 0);
  let usedIndex = 0;
  const rows = [];
  for (const segment of segments) {
    rows.push({
      ...segment,
      key: `${segment.kind}:${segment.label}`,
      color: segmentColor(theme, segment.kind, segment.kind === "used" ? usedIndex++ : 0),
    });
  }
  return (
    <ScrollPage gap={16} paddingHorizontal={20} paddingTop={16} paddingBottom={32}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text fontSize={24} fontWeight="bold" color={theme.foreground}>
          {formatContextWindowTokens(usage.usedTokens, locale)}
        </Text>
        <Text fontSize={16} color={theme.muted} layout={{ flex: 1 }}>
          {usage.maxTokens == null ? "" : `/ ${formatContextWindowTokens(usage.maxTokens, locale)}`}
        </Text>
        {usage.usedPercentage === null ? null : (
          <Text fontSize={16} color={theme.muted}>
            {`${formatPercentage(usage.usedPercentage)} used`}
          </Text>
        )}
      </View>
      {rows.length === 0 ? null : (
        <View
          layout={{ height: 8, flexDirection: "row", gap: 1, overflow: "hidden" }}
          style={{ background: theme.subtle, cornerRadius: 4 }}
        >
          {rows.map((row) => (
            <View
              key={row.key}
              layout={{ width: `${share(row.tokens)}%`, height: 8 }}
              style={{ background: row.color }}
            />
          ))}
        </View>
      )}
      {rows.length === 0 && deferred.length === 0 ? null : (
        <View layout={{ gap: 8 }}>
          {rows.map((row) => (
            <BreakdownRow
              key={row.key}
              color={row.color}
              label={row.label}
              tokens={formatContextWindowTokens(row.tokens, locale)}
              share={formatPercentage(share(row.tokens))}
            />
          ))}
          {deferred.map((row) => (
            <BreakdownRow
              key={`deferred:${row.label}`}
              label={row.label}
              tokens={formatContextWindowTokens(row.tokens, locale)}
            />
          ))}
        </View>
      )}
      {usage.totalProcessedTokens != null && usage.totalProcessedTokens > 0 ? (
        <View layout={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Total processed"))}
          </Text>
          <Text fontSize={14} color={theme.muted}>
            {formatContextWindowTokens(usage.totalProcessedTokens, locale)}
          </Text>
        </View>
      ) : null}
      {usage.compactsAutomatically ? (
        <Text fontSize={14} color={theme.muted}>
          {typeof usage.autoCompactThreshold === "number" && usage.autoCompactThreshold > 0
            ? m(
                msg`Compacts automatically at ${{ threshold: usage.autoCompactThreshold.toLocaleString("en-US") }} tokens.`,
              )
            : m(msg("Context compacts automatically when needed."))}
        </Text>
      ) : null}
    </ScrollPage>
  );
}

const targetAtom = Atom.make<ScopedThreadRef | null>(null).pipe(Atom.keepAlive);

function SheetContent() {
  const target = useAtomValue(targetAtom);
  return target === null ? null : <ThreadContextWindow threadRef={target} />;
}

function ThreadContextWindow(props: { readonly threadRef: ScopedThreadRef }) {
  const usage = useContextWindow(props.threadRef);
  return usage === null ? null : <ContextWindowDetails usage={usage} />;
}

let native: T3UIKit | undefined;
let sheet: ViewController | undefined;

/** Opens the native "Context Window" sheet for a thread. Its React root is created once and reused. */
function openContextWindowSheet(threadRef: ScopedThreadRef): void {
  appAtomRegistry.set(targetAtom, threadRef);
  if (sheet === undefined) {
    sheet = new ViewController();
    renderRoot(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SheetContent />
      </RegistryContext.Provider>,
      sheet,
    );
  }
  native ??= new T3UIKit();
  native.presentSheet(
    sheet,
    mNow(msg("Context Window")),
    "",
    true,
    () => {},
    () => appAtomRegistry.set(targetAtom, null),
  );
}
