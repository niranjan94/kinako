import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { UsagePricing } from "@t3tools/contracts/usage";

import { type RateTable, sameRateTable } from "./usagePricing.ts";

const RATES_TTL_MS = 24 * 60 * 60 * 1000;

export const RATES_REFRESH_FLOOR_MS = 60 * 1000;

const RatesCacheFile = Schema.Struct({
  fetchedAtMs: Schema.Number,
  document: Schema.Unknown,
});
const decodeRatesCache = Schema.decodeUnknownEffect(Schema.fromJsonString(RatesCacheFile));
const encodeRatesCache = Schema.encodeEffect(Schema.fromJsonString(RatesCacheFile));

/** A published price table kept in memory and on disk. A failed fetch keeps the last copy. */
export const makeUsageRateSource = Effect.fnUntraced(function* (options: {
  readonly cachePath: string;
  readonly parse: (document: unknown) => RateTable;
  /** Tried in order until one yields rates. A failed fetch yields null. */
  readonly fetchDocuments: readonly Effect.Effect<unknown>[];
  readonly writeCacheFile: (
    filePath: string,
    contents: string,
  ) => Effect.Effect<void, PlatformError.PlatformError>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const { cachePath, parse } = options;
  const state = {
    rates: new Map() as RateTable,
    version: 0,
    /** Unlike `version`, skips refreshes that leave every price unchanged. */
    pricesVersion: 0,
    persistedVersion: 0,
    fileUpdatedSinceBoot: false,
    fetchedAtMs: null as number | null,
    status: "unavailable" as UsagePricing["status"],
  };
  let lastFailedAtMs: number | null = null;
  let backgroundRefreshRunning = false;
  const lock = yield* Semaphore.make(1);

  const replaceRates = (rates: RateTable, fetchedAtMs: number) => {
    if (!sameRateTable(state.rates, rates)) state.pricesVersion += 1;
    state.rates = rates;
    state.version += 1;
    state.fetchedAtMs = fetchedAtMs;
  };

  // Outside the lock, which a slow fetch holds: a provisional answer prices with these.
  const loadSaved = yield* Effect.cached(
    fileSystem.readFileString(cachePath).pipe(
      Effect.flatMap((raw) => decodeRatesCache(raw)),
      Effect.map((saved) => {
        const parsed = parse(saved.document);
        if (parsed.size === 0) return;
        replaceRates(parsed, saved.fetchedAtMs);
        state.persistedVersion = state.version;
        state.status = "cached";
      }),
      Effect.ignoreCause,
    ),
  );

  const isDue = (now: number, maxAgeMs: number) =>
    (state.fetchedAtMs === null || now - state.fetchedAtMs >= maxAgeMs) &&
    (lastFailedAtMs === null || now - lastFailedAtMs >= RATES_REFRESH_FLOOR_MS);

  const fetchAndSave = Effect.fn("UsageRateSource.fetchAndSave")(function* () {
    const now = yield* Clock.currentTimeMillis;
    let document: unknown = null;
    let parsed: RateTable = new Map();
    for (const fetchDocument of options.fetchDocuments) {
      document = yield* fetchDocument;
      parsed = parse(document);
      if (parsed.size > 0) break;
    }
    if (parsed.size === 0) {
      lastFailedAtMs = yield* Clock.currentTimeMillis;
      if (state.rates.size > 0) state.status = "cached";
      return;
    }

    replaceRates(parsed, now);
    state.fileUpdatedSinceBoot = true;
    lastFailedAtMs = null;
    state.status = "fresh";

    const savedVersion = state.version;
    yield* encodeRatesCache({ fetchedAtMs: now, document }).pipe(
      Effect.flatMap((contents) => options.writeCacheFile(cachePath, contents)),
      Effect.tap(() =>
        Effect.sync(() => {
          state.persistedVersion = savedVersion;
        }),
      ),
      Effect.ignoreCause,
    );
  });

  const fetchIfDue = (maxAgeMs: number) =>
    lock.withPermit(
      Effect.gen(function* () {
        if (isDue(yield* Clock.currentTimeMillis, maxAgeMs)) yield* fetchAndSave();
      }),
    );

  const ensure = Effect.fn("UsageRateSource.ensure")(function* (force: boolean) {
    yield* loadSaved;
    const maxAgeMs = force ? RATES_REFRESH_FLOOR_MS : RATES_TTL_MS;
    if (!isDue(yield* Clock.currentTimeMillis, maxAgeMs)) return;

    // When cached rates are already available, refresh stale tables in the background so a slow
    // fetch never stalls Usage tab loads; forced refreshes and cold starts still await.
    if (!force && state.rates.size > 0) {
      state.status = "cached";
      yield* Effect.uninterruptible(
        Effect.suspend(() => {
          if (backgroundRefreshRunning) return Effect.void;
          backgroundRefreshRunning = true;
          return fetchIfDue(RATES_TTL_MS).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                backgroundRefreshRunning = false;
              }),
            ),
            Effect.forkDetach,
            Effect.asVoid,
          );
        }),
      );
      return;
    }

    yield* fetchIfDue(maxAgeMs);
  });

  return { state: state as Readonly<typeof state>, loadSaved, ensure };
});
