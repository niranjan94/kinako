import {
  phoneCallDetail,
  phoneCallLines,
  phoneCallTitle,
} from "@t3tools/client-runtime/phone-calls";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import type { PhoneCall } from "@t3tools/contracts/phoneCalls";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useLocale, useMessages } from "../../i18n/messages.ts";
import { phoneCallActions } from "../../state/phoneCalls.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { Card, RequestError, RequestNote } from "./RequestCards.tsx";

function Labelled(props: { readonly label: string; readonly text: string }) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 2 }}>
      <Text fontSize={12} color={theme.muted}>
        {props.label}
      </Text>
      <Text fontSize={15} lineHeight={21} color={theme.foreground}>
        {props.text}
      </Text>
    </View>
  );
}

export function PhoneCallTranscript({ call }: { readonly call: PhoneCall }) {
  const m = useMessages();
  return (
    <View layout={{ gap: 10 }}>
      {phoneCallLines(call, m).map((line, index) => (
        <Labelled
          // Lines are only ever appended, and two can read the same.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          label={
            line.kind === "turn"
              ? line.speaker
              : m(msg`Looked up in this thread: ${{ question: line.question }}`)
          }
          text={line.text}
        />
      ))}
    </View>
  );
}

/** apps/mobile's PhoneCallCard: a call while it rings, and then what came of it. */
export function PhoneCallCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
}) {
  const m = useMessages();
  const locale = useLocale();
  const theme = useTheme();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { item } = props.projectedItem;
  if (item.type !== "phone_call") return null;
  const stop = async () => {
    setStopping(true);
    setProblem(null);
    const result = await phoneCallActions.cancelCall(props.environmentId, item.callId, m);
    setStopping(false);
    if (!result.ok) setProblem(result.problem);
  };
  const ended = item.state === "ended";
  return (
    <Card>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Icon name="iphone" size={18} color={theme.iconMuted} />
        <View layout={{ flex: 1, gap: 2 }}>
          <Text fontSize={16} fontWeight="bold" color={theme.foreground}>
            {phoneCallTitle(item, m, locale)}
          </Text>
          <Text fontSize={14} color={theme.muted}>
            {phoneCallDetail(item, m, locale)}
          </Text>
        </View>
      </View>
      {item.decision ? <Labelled label={m(msg("Decision"))} text={item.decision} /> : null}
      {item.instructions ? (
        <Labelled label={m(msg("Instructions"))} text={item.instructions} />
      ) : null}
      <RequestError message={problem} />
      {item.problem ? <RequestNote>{item.problem}</RequestNote> : null}
      {open ? <PhoneCallTranscript call={item} /> : null}
      {!ended && canOperate ? (
        <Button
          compact
          label={m(msg("Cancel call"))}
          disabled={stopping}
          onPress={() => void stop()}
        />
      ) : null}
      {ended && item.transcript.length + item.lookups.length > 0 ? (
        <Button
          compact
          label={open ? m(msg("Hide transcript")) : m(msg("Show transcript"))}
          onPress={() => setOpen((value) => !value)}
        />
      ) : null}
    </Card>
  );
}
