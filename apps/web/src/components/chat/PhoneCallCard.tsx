import {
  phoneCallDetail,
  phoneCallLines,
  phoneCallTitle,
  type PhoneCallItem,
} from "@t3tools/client-runtime/phone-calls";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PhoneCall } from "@t3tools/contracts/phoneCalls";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { PhoneIcon, PhoneMissedIcon, PhoneOffIcon } from "lucide-react";
import { useState } from "react";

import { phoneCallActions } from "~/state/phoneCalls";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";

/** What was said, with what the voice agent looked up. */
export function PhoneCallTranscript({ call }: { readonly call: PhoneCall }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <ol className="space-y-2 text-sm">
      {phoneCallLines(call, m).map((line, index) => (
        // Lines are only ever appended, and two can read the same.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={index} className="grid gap-0.5">
          <span className="text-xs text-muted-foreground">
            {line.kind === "turn"
              ? line.speaker
              : gt`Looked up in this thread: ${{ question: line.question }}`}
          </span>
          <span className="text-foreground">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** A call in the thread: while it rings, with a way to stop it, and then what came of it. */
export function PhoneCallCard({
  environmentId,
  item,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: PhoneCallItem;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ended = item.state === "ended";
  const Icon =
    item.outcome === "no_answer" || item.outcome === "voicemail"
      ? PhoneMissedIcon
      : item.outcome === "failed" || item.outcome === "cancelled"
        ? PhoneOffIcon
        : PhoneIcon;
  const hasTranscript = item.transcript.length + item.lookups.length > 0;
  const stop = async () => {
    setStopping(true);
    setProblem(null);
    const result = await phoneCallActions.cancelCall(environmentId, item.callId, m);
    setStopping(false);
    if (!result.ok) setProblem(result.problem);
  };
  const title = phoneCallTitle(item, m, locale);
  return (
    <section
      data-v2-item-type={item.type}
      aria-label={title}
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-card px-3.5 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium text-foreground">{title}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {phoneCallDetail(item, m, locale)}
          </p>
        </div>
        {!ended && canOperate ? (
          <Button size="xs" variant="outline" disabled={stopping} onClick={() => void stop()}>
            <T>Cancel call</T>
          </Button>
        ) : null}
        {ended && hasTranscript ? (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? gt`Hide transcript` : gt`Show transcript`}
          </Button>
        ) : null}
      </div>
      {item.decision ? (
        <div className="grid gap-0.5 text-sm">
          <span className="text-xs text-muted-foreground">
            <T>Decision</T>
          </span>
          <p className="text-foreground">{item.decision}</p>
        </div>
      ) : null}
      {item.instructions ? (
        <div className="grid gap-0.5 text-sm">
          <span className="text-xs text-muted-foreground">
            <T>Instructions</T>
          </span>
          <p className="text-foreground">{item.instructions}</p>
        </div>
      ) : null}
      {(problem ?? item.problem) ? (
        <p role={problem ? "alert" : undefined} className="text-sm text-muted-foreground">
          {problem ?? item.problem}
        </p>
      ) : null}
      {open ? (
        <div className="border-t border-border/60 pt-2.5">
          <PhoneCallTranscript call={item} />
        </div>
      ) : null}
    </section>
  );
}
