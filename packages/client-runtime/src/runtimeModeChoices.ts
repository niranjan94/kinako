import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { runtimeModeRank, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ProviderRuntimeModeLimit } from "@t3tools/contracts/server";
import { FORK_DISPLAY_NAME } from "@t3tools/shared/forkBrand";
import { type M, mSource, msg, type Msg } from "gt-i18n";

import { managedRuntimeModeDenial, providerRuntimeModeLimitMessage } from "./contractLabels.ts";

export const RUNTIME_MODE_CHOICES: ReadonlyArray<
  | { readonly mode: "host-auto"; readonly label: string | Msg; readonly description: string | Msg }
  | {
      readonly mode: Exclude<RuntimeMode, "host-auto">;
      readonly label: string;
      readonly description: string;
    }
> = [
  {
    mode: "approval-required",
    label: msg("Supervised"),
    description: msg("Ask before commands and file changes."),
  },
  {
    mode: "auto-accept-edits",
    label: msg("Auto-accept edits"),
    description: msg("Auto-approve edits, ask before other actions."),
  },
  {
    mode: "auto",
    label: msg("Auto"),
    description: msg("Supported providers approve routine actions; others still ask."),
  },
  {
    mode: "host-auto",
    label: msg`${{ app: FORK_DISPLAY_NAME }} Auto`,
    description: msg`${{ app: FORK_DISPLAY_NAME }} approves routine local actions and asks you about the rest.`,
  },
  {
    mode: "full-access",
    label: msg("Full access"),
    description: msg("Allow commands and edits without prompts."),
  },
];

export function runtimeModeChoicesForSupportedModes(
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined,
) {
  return supportedRuntimeModes && supportedRuntimeModes.length > 0
    ? RUNTIME_MODE_CHOICES.filter((choice) => supportedRuntimeModes.includes(choice.mode))
    : RUNTIME_MODE_CHOICES;
}

export type RuntimeModeChoice = (typeof RUNTIME_MODE_CHOICES)[number] & {
  /** Set when a managed policy caps modes below this one, or the provider cannot run it here. */
  readonly disabledReason?: string;
};

/**
 * Marks modes above a managed runtime ceiling. A control acting on several environments is
 * managed when any of them is, so the first target that refuses a mode supplies its reason.
 */
export function withManagedRuntimeModeLimits(
  choices: ReadonlyArray<RuntimeModeChoice>,
  policies: ReadonlyArray<ManagedPolicySummary | undefined>,
  resolve: M = mSource,
): ReadonlyArray<RuntimeModeChoice> {
  return choices.map((choice) => {
    const reason = policies
      .map((policy) => managedRuntimeModeDenial(policy, choice.mode, resolve))
      .find((denial) => denial !== undefined);
    return reason === undefined ? choice : { ...choice, disabledReason: reason };
  });
}

/**
 * Marks modes the provider cannot run in the thread's folder. They stay listed, and a thread
 * already in one keeps it, with the reason in place of the description.
 */
export function withProviderRuntimeModeLimits(
  choices: ReadonlyArray<RuntimeModeChoice>,
  limits: ReadonlyArray<ProviderRuntimeModeLimit> | undefined,
  resolve: M = mSource,
): ReadonlyArray<RuntimeModeChoice> {
  if (limits === undefined || limits.length === 0) return choices;
  return choices.map((choice) => {
    if (choice.disabledReason !== undefined) return choice;
    const reason = providerRuntimeModeLimitMessage(limits, choice.mode, resolve);
    return reason === undefined ? choice : { ...choice, disabledReason: reason };
  });
}

/**
 * A new thread's mode: the draft's choice unless the managed ceiling refuses it, then the
 * default, which the server already reads back at or below the ceiling.
 */
export function resolveNewThreadRuntimeMode(
  draftMode: RuntimeMode | undefined,
  defaultMode: RuntimeMode,
  policy: ManagedPolicySummary | undefined,
): RuntimeMode {
  return draftMode !== undefined && managedRuntimeModeDenial(policy, draftMode) === undefined
    ? draftMode
    : defaultMode;
}

/** A mode's own label, also for one the provider does not offer. */
export function runtimeModeLabel(mode: RuntimeMode): string | Msg {
  return RUNTIME_MODE_CHOICES.find((choice) => choice.mode === mode)!.label;
}

/**
 * The mode to use with another provider. A provider policy can rule out the narrow modes, so when
 * every offered mode allows more than the chosen one, the choice stays; the server runs it supervised.
 */
export function compatibleRuntimeModeForChoices(
  runtimeMode: RuntimeMode,
  choices: ReadonlyArray<{ readonly mode: RuntimeMode }>,
): RuntimeMode {
  if (choices.some((choice) => choice.mode === runtimeMode)) return runtimeMode;
  const rank = runtimeModeRank(runtimeMode);
  return (
    choices.find((choice) => runtimeModeRank(choice.mode) === rank)?.mode ??
    choices.find((choice) => runtimeModeRank(choice.mode) < rank)?.mode ??
    runtimeMode
  );
}
