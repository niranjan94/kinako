import {
  TURN_RECAP_OUTCOME_LABELS,
  type TurnRecap,
  type TurnRecapOutcome,
} from "@t3tools/client-runtime/state/turn-recap";
import { msg, part, plural } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { useDiffCountColors } from "../review/useDiffColors.ts";

function outcomeColor(theme: Theme, outcome: TurnRecapOutcome): string {
  switch (outcome) {
    case "completed":
      return theme.online;
    case "progress":
      return theme.secondary;
    case "failed":
      return theme.danger;
    default:
      return theme.warningForeground;
  }
}

/** apps/mobile's TurnRecapCard: how the last turn ended, what it changed and what is left. */
export function TurnRecapCard(props: { readonly recap: TurnRecap }) {
  const theme = useTheme();
  const m = useMessages();
  const diffColors = useDiffCountColors();
  const { changes, generated, outcome, request } = props.recap;
  return (
    <View layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 12 }}>
      <View
        layout={{
          gap: 6,
          paddingLeft: 16,
          paddingRight: 16,
          paddingTop: 12,
          paddingBottom: 12,
          borderWidth: 1,
        }}
        style={{ background: theme.cardAlt, cornerRadius: 20, borderColor: theme.border }}
      >
        <View layout={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Text fontSize={11} fontWeight="bold" color={outcomeColor(theme, outcome)}>
            {m(TURN_RECAP_OUTCOME_LABELS[outcome]).toUpperCase()}
          </Text>
          {changes === null ? null : (
            <>
              <Text fontSize={12} fontWeight="medium" color={theme.secondary}>
                {m(
                  msg`${plural({ count: changes.fileCount }, { one: part`${{ count: changes.fileCount }} changed file`, other: part`${{ count: changes.fileCount }} changed files` })}`,
                )}
              </Text>
              {changes.additions > 0 ? (
                <Text fontSize={11} fontWeight="medium" color={diffColors.added}>
                  {`+${changes.additions.toLocaleString()}`}
                </Text>
              ) : null}
              {changes.deletions > 0 ? (
                <Text fontSize={11} fontWeight="medium" color={diffColors.removed}>
                  {`−${changes.deletions.toLocaleString()}`}
                </Text>
              ) : null}
            </>
          )}
        </View>
        {request === null ? null : (
          <Text fontSize={14} lineHeight={20} color={theme.foreground} numberOfLines={3}>
            {request}
          </Text>
        )}
        {generated === null ? null : (
          <>
            <Text fontSize={14} lineHeight={20} color={theme.foreground}>
              {generated.summary}
            </Text>
            {(
              [
                ["Checks", generated.verification],
                ["Remaining", generated.remainingWork],
                ["Next", generated.nextAction],
              ] as const
            ).map(([label, text]) =>
              text ? (
                <Text key={label} fontSize={14} lineHeight={20} color={theme.muted}>
                  {`${label}: ${text}`}
                </Text>
              ) : null,
            )}
          </>
        )}
      </View>
    </View>
  );
}
