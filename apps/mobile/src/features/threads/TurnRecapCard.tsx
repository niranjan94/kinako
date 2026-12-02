import {
  TURN_RECAP_OUTCOME_LABELS,
  type TurnRecap,
  type TurnRecapOutcome,
} from "@t3tools/client-runtime/state/turn-recap";
import { plural, part, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { PullRequestDiffStats } from "../pull-requests/PullRequestPresentation";

const OUTCOME_TONE: Record<TurnRecapOutcome, string> = {
  completed: "text-adaptive-emerald-600-400",
  progress: "text-foreground-secondary",
  waiting: "text-warning-foreground",
  blocked: "text-warning-foreground",
  input: "text-warning-foreground",
  approval: "text-warning-foreground",
  failed: "text-danger-foreground",
  limited: "text-warning-foreground",
};

export function TurnRecapCard(props: { readonly recap: TurnRecap }) {
  const gt = useGT();
  const m = useMessages();
  const { recap } = props;
  const { changes } = recap;
  const generated = recap.generated;
  return (
    <View
      accessibilityLabel={gt`Turn recap`}
      className="mb-3 gap-1.5 rounded-[20px] border border-border bg-card-alt px-4 py-3"
    >
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <Text
          className={cn(
            "font-t3-bold text-2xs uppercase tracking-[1.1px]",
            OUTCOME_TONE[recap.outcome],
          )}
        >
          {m(TURN_RECAP_OUTCOME_LABELS[recap.outcome])}
        </Text>
        {changes ? (
          <View className="flex-row items-center gap-2">
            <Text className="font-t3-medium text-xs text-foreground-secondary">
              {gt`${plural({ count: changes.fileCount }, { one: part`${{ count: changes.fileCount }} changed file`, other: part`${{ count: changes.fileCount }} changed files` })}`}
            </Text>
            <PullRequestDiffStats
              additions={changes.additions}
              deletions={changes.deletions}
              compact
            />
          </View>
        ) : null}
      </View>
      {recap.request ? (
        <Text className="font-sans text-sm leading-normal text-foreground" numberOfLines={3}>
          {recap.request}
        </Text>
      ) : null}
      {generated ? (
        <>
          <Text className="font-sans text-sm leading-normal text-foreground">
            {generated.summary}
          </Text>
          {[
            ["Checks", generated.verification],
            ["Remaining", generated.remainingWork],
            ["Next", generated.nextAction],
          ].map(([label, text]) =>
            text ? (
              <Text key={label} className="font-sans text-sm leading-normal text-foreground-muted">
                {label}: {text}
              </Text>
            ) : null,
          )}
        </>
      ) : null}
    </View>
  );
}
