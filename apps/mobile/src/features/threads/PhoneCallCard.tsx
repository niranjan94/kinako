import {
  phoneCallDetail,
  phoneCallLines,
  phoneCallTitle,
} from "@t3tools/client-runtime/phone-calls";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import type { PhoneCall } from "@t3tools/contracts/phoneCalls";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View, type ColorValue } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { phoneCallActions } from "../../state/phoneCalls";
import { useEnvironmentScope } from "../../state/session";

export function PhoneCallTranscript({ call }: { readonly call: PhoneCall }) {
  const gt = useGT();
  const m = useMessages();
  return phoneCallLines(call, m).map((line, index) => (
    // Lines are only ever appended, and two can read the same.
    // oxlint-disable-next-line react/no-array-index-key
    <View key={index} className="gap-0.5">
      <Text className="font-sans text-xs text-foreground-muted">
        {line.kind === "turn"
          ? line.speaker
          : gt`Looked up in this thread: ${{ question: line.question }}`}
      </Text>
      <Text selectable className="font-sans text-sm leading-5 text-foreground">
        {line.text}
      </Text>
    </View>
  ));
}

/** A call in the thread: while it rings, with a way to stop it, and then what came of it. */
export function PhoneCallCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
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
  const note = problem ?? item.problem;
  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-3">
        <SymbolView name="iphone" size={18} tintColor={props.iconColor} type="monochrome" />
        <View className="flex-1 gap-0.5">
          <Text className="font-t3-bold text-base text-foreground">
            {phoneCallTitle(item, m, locale)}
          </Text>
          <Text className="font-sans text-sm text-foreground-muted">
            {phoneCallDetail(item, m, locale)}
          </Text>
        </View>
      </View>
      {item.decision ? (
        <View className="gap-0.5">
          <Text className="font-sans text-xs text-foreground-muted">{gt`Decision`}</Text>
          <Text selectable className="font-sans text-base text-foreground">
            {item.decision}
          </Text>
        </View>
      ) : null}
      {item.instructions ? (
        <View className="gap-0.5">
          <Text className="font-sans text-xs text-foreground-muted">{gt`Instructions`}</Text>
          <Text selectable className="font-sans text-base text-foreground">
            {item.instructions}
          </Text>
        </View>
      ) : null}
      {note ? <Text className="font-sans text-sm text-foreground-muted">{note}</Text> : null}
      {open ? <PhoneCallTranscript call={item} /> : null}
      {!ended && canOperate ? (
        <Button
          size="compact"
          label={gt`Cancel call`}
          loading={stopping}
          onPress={() => void stop()}
        />
      ) : null}
      {ended && item.transcript.length + item.lookups.length > 0 ? (
        <Button
          size="compact"
          tone="text"
          label={open ? gt`Hide transcript` : gt`Show transcript`}
          onPress={() => setOpen((value) => !value)}
        />
      ) : null}
    </View>
  );
}
