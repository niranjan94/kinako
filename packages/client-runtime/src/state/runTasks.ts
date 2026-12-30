import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

import type { ThreadStructureVisibleTurnItem } from "./models.ts";

type TaskStep = Extract<OrchestrationV2TurnItem, { readonly type: "todo_list" }>["steps"][number];

export interface RunTasks {
  readonly completed: number;
  /** The running step, else the next pending one, else the last. */
  readonly current: TaskStep;
  readonly steps: ReadonlyArray<{ readonly key: string; readonly step: TaskStep }>;
}

/** The newest task list a run wrote, or null when it has none. */
export function deriveRunTasks(
  items: ReadonlyArray<ThreadStructureVisibleTurnItem>,
  runId: RunId,
): RunTasks | null {
  const plan = items.findLast(
    ({ item }) => item.type === "todo_list" && item.runId === runId,
  )?.item;
  if (plan?.type !== "todo_list" || plan.steps.length === 0) return null;
  const occurrences = new Map<string, number>();
  return {
    completed: plan.steps.filter((step) => step.status === "completed").length,
    current:
      plan.steps.find((step) => step.status === "running") ??
      plan.steps.find((step) => step.status === "pending") ??
      plan.steps.at(-1)!,
    steps: plan.steps.map((step) => {
      const occurrence = occurrences.get(step.text) ?? 0;
      occurrences.set(step.text, occurrence + 1);
      return { key: `${step.text}:${occurrence}`, step };
    }),
  };
}
