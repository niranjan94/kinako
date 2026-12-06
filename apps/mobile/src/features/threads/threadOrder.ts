import * as ThreadOrder from "@t3tools/client-runtime/state/thread-order";
import {
  activeThreadSortKey,
  generateSpreadPinOrderKeys,
  pinOrderKeyBetween,
} from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@t3tools/contracts";

import { m } from "../../i18n/messages";

export {
  createThreadMovePlanner,
  threadDropLifecycle,
  threadOrderAfterMove,
  type OrderRow,
  type ThreadDragSection,
  type ThreadMoveAvailability,
  type ThreadMoveDestination,
} from "@t3tools/client-runtime/state/thread-order";

export interface PendingThreadOrder extends ThreadOrder.PendingThreadOrder {
  /** The Active group being arranged; each group keeps its own order. */
  readonly group?: string | null;
}

function rowId(row: ThreadOrder.OrderRow): string {
  return `${row.environmentId}:${row.id}`;
}

function storedKey(row: ThreadOrder.OrderRow, section: PendingThreadOrder["section"]) {
  return (section === "pinned" ? row.pinOrderKey : row.activeOrderKey) ?? null;
}

function rowOrder(row: ThreadOrder.OrderRow, section: PendingThreadOrder["section"]) {
  return {
    key: section === "pinned" ? storedKey(row, section) : activeThreadSortKey(row),
    anchor: section === "pinned" ? (row.pinnedAt ?? "") : (row.unsettledAt ?? row.createdAt),
  };
}

export interface ThreadMoveAvailabilityIndex {
  readonly keysById: ReadonlyMap<string, string | null>;
  readonly writableIds: ReadonlySet<string>;
  /** How many threads hold each order key, so a subset can derive its reserved keys. */
  readonly keyHolders: ReadonlyMap<string, number>;
}

/** Section-wide lookups, built once and shared by every group's availability pass. */
export function createThreadMoveAvailabilityIndex(input: {
  readonly allThreads: readonly ThreadOrder.OrderRow[];
  readonly section: PendingThreadOrder["section"];
  readonly reorderableEnvironmentIds: ReadonlySet<EnvironmentId>;
}): ThreadMoveAvailabilityIndex {
  const keysById = new Map<string, string | null>();
  const writableIds = new Set<string>();
  for (const row of input.allThreads) {
    const id = rowId(row);
    keysById.set(id, storedKey(row, input.section));
    if (input.reorderableEnvironmentIds.has(row.environmentId)) writableIds.add(id);
  }
  const keyHolders = new Map<string, number>();
  keysById.forEach((key) => {
    if (key != null) keyHolders.set(key, (keyHolders.get(key) ?? 0) + 1);
  });
  return { keysById, writableIds, keyHolders };
}

/** Compute per section; per-card planner probes make minute ticks quadratic. */
export function computeThreadMoveAvailability(input: {
  readonly ordered: readonly ThreadOrder.OrderRow[];
  readonly allThreads?: readonly ThreadOrder.OrderRow[];
  readonly index?: ThreadMoveAvailabilityIndex;
  readonly section: PendingThreadOrder["section"];
  readonly reorderableEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly pendingOrder?: PendingThreadOrder | null;
}): Map<string, ThreadOrder.ThreadMoveAvailability> {
  const result = new Map<string, ThreadOrder.ThreadMoveAvailability>();
  if (input.pendingOrder != null) return result;
  const rows = input.ordered;
  if (rows.length < 2) {
    for (const row of rows) result.set(rowId(row), { canMoveUp: false, canMoveDown: false });
    return result;
  }
  const orderedIds: string[] = [];
  const indexById = new Map<string, number>();
  for (const row of rows) {
    const id = rowId(row);
    indexById.set(id, orderedIds.length);
    orderedIds.push(id);
  }
  const {
    keysById: storedKeysById,
    writableIds,
    keyHolders,
  } = input.index ??
  createThreadMoveAvailabilityIndex({
    allThreads: input.allThreads ?? input.ordered,
    section: input.section,
    reorderableEnvironmentIds: input.reorderableEnvironmentIds,
  });
  // A key is reserved when some thread outside `ordered` holds it.
  const orderedHolders = new Map<string, number>();
  for (const id of orderedIds) {
    const key = storedKeysById.get(id);
    if (key != null) orderedHolders.set(key, (orderedHolders.get(key) ?? 0) + 1);
  }
  let reservedCount = keyHolders.size;
  orderedHolders.forEach((count, key) => {
    if (keyHolders.get(key) === count) reservedCount -= 1;
  });
  const reservedKeys = {
    size: reservedCount,
    has: (key: string) => (keyHolders.get(key) ?? 0) > (orderedHolders.get(key) ?? 0),
  };
  // Swaps affect at most two positions; precomputed totals allow constant-size availability checks.
  const midpoints = new Map<string, string | null>();
  const fastPathKey = (beforeKey: string | null, afterKey: string | null): string | null => {
    const memoKey = `${beforeKey ?? ""}\u0000${afterKey ?? ""}`;
    const cached = midpoints.get(memoKey);
    if (cached !== undefined) return cached;
    let key = pinOrderKeyBetween(beforeKey, afterKey);
    while (key !== null && reservedKeys.has(key)) key = pinOrderKeyBetween(key, afterKey);
    midpoints.set(memoKey, key);
    return key;
  };
  const spreadKeys = generateSpreadPinOrderKeys(orderedIds.length + reservedKeys.size)
    .filter((key) => !reservedKeys.has(key))
    .slice(0, orderedIds.length);
  const currentKeys = rows.map((row) => rowOrder(row, input.section).key);
  const writableRow = orderedIds.map((id) => writableIds.has(id));
  let baselineWrites = 0;
  let baselineUnwritableWrites = 0;
  for (let position = 0; position < orderedIds.length; position += 1) {
    if (currentKeys[position] === spreadKeys[position]) continue;
    baselineWrites += 1;
    if (!writableRow[position]) baselineUnwritableWrites += 1;
  }
  const rewriteViable = (index: number): boolean => {
    let writes = baselineWrites;
    let unwritableWrites = baselineUnwritableWrites;
    for (const position of [index, index + 1]) {
      const other = position === index ? index + 1 : index;
      if (currentKeys[position] !== spreadKeys[position]) {
        writes -= 1;
        if (!writableRow[position]) unwritableWrites -= 1;
      }
      if (currentKeys[other] !== spreadKeys[position]) {
        writes += 1;
        if (!writableRow[other]) unwritableWrites += 1;
      }
    }
    return writes > 0 && unwritableWrites === 0;
  };
  for (const row of rows) {
    const movedId = rowId(row);
    const denied = { canMoveUp: false, canMoveDown: false };
    if (!writableIds.has(movedId)) {
      result.set(movedId, denied);
      continue;
    }
    const index = indexById.get(movedId);
    if (index === undefined) {
      result.set(movedId, denied);
      continue;
    }
    const adjacentAvailable = (towardUp: boolean): boolean => {
      const shifted = index + (towardUp ? -1 : 1);
      if (shifted < 0 || shifted >= orderedIds.length) return false;
      const beforeIndex = towardUp ? index - 2 : index + 1;
      const afterIndex = towardUp ? index - 1 : index + 2;
      const beforeId = beforeIndex < 0 ? null : (orderedIds[beforeIndex] ?? null);
      const afterId = afterIndex >= orderedIds.length ? null : (orderedIds[afterIndex] ?? null);
      const beforeKey = beforeId === null ? null : (currentKeys[beforeIndex] ?? null);
      const afterKey = afterId === null ? null : (currentKeys[afterIndex] ?? null);
      if ((beforeId === null || beforeKey != null) && (afterId === null || afterKey != null)) {
        const key = fastPathKey(beforeKey, afterKey);
        if (key !== null) return true;
      }
      return rewriteViable(Math.min(index, shifted));
    };
    result.set(movedId, {
      canMoveUp: adjacentAvailable(true),
      canMoveDown: adjacentAvailable(false),
    });
  }
  return result;
}

export function createPendingThreadOrder(input: {
  readonly section: PendingThreadOrder["section"];
  readonly ordered: readonly ThreadOrder.OrderRow[];
  readonly movedId: string;
  readonly direction: ThreadOrder.ThreadMoveDestination;
  readonly assignments: readonly { readonly id: string; readonly orderKey: string }[];
}): PendingThreadOrder {
  return ThreadOrder.createPendingThreadOrder(input);
}

/** Receipts and shell updates arrive independently. Only our own key writes
 * may pass through the hold; membership and other arrangement changes win. */
export function reconcilePendingThreadOrder(
  pending: PendingThreadOrder,
  ordered: readonly ThreadOrder.OrderRow[],
): PendingThreadOrder | null {
  return ThreadOrder.reconcilePendingThreadOrder(pending, ordered) as PendingThreadOrder | null;
}

export function applyPendingThreadOrder<T extends ThreadOrder.OrderRow>(
  rows: readonly T[],
  section: PendingThreadOrder["section"],
  pending: PendingThreadOrder | null | undefined,
): T[] {
  return ThreadOrder.applyPendingThreadOrder(rows, section, pending);
}

export function threadDragAction(
  source: ThreadOrder.ThreadDragSection,
  destination: ThreadOrder.ThreadDragSection,
  resolve = m,
) {
  return ThreadOrder.threadDragAction(source, destination, resolve);
}
