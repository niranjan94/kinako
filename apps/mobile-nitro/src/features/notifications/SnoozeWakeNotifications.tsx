import { useAtomValue } from "@effect/atom-react";
import { newlyWokenThreads } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import { msg } from "gt-i18n";
import { useEffect, useRef } from "react";

import { m } from "../../i18n/messages.ts";
import { threadDeepLink } from "../../navigation/notificationLinks.ts";
import { currentAppState } from "../../platform/deviceSignals.ts";
import { t3Platform } from "../../platform/native.ts";
import { environmentPresentations, environmentShell } from "../../state/environments.ts";

/** apps/mobile's SnoozeWakeNotifications: a local notification when a snooze ends while the app is in front. */
export function SnoozeWakeNotifications() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return [...presentations.keys()].map((environmentId) => (
    <EnvironmentSnoozeWakeNotifications key={environmentId} environmentId={environmentId} />
  ));
}

function EnvironmentSnoozeWakeNotifications(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const threads = useAtomValue(environmentShell.stateValueAtom(environmentId), (shell) =>
    shell.status === "live" ? (Option.getOrNull(shell.snapshot)?.threads ?? null) : null,
  );
  const previous = useRef<ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>>(new Map());
  useEffect(() => {
    const prior = previous.current;
    previous.current = new Map(threads?.map((thread) => [thread.id, thread]));
    if (threads === null || currentAppState() !== "active") return;
    for (const thread of newlyWokenThreads(prior, threads)) {
      t3Platform().showLocalNotification(
        m(msg("Snooze ended")),
        thread.title,
        JSON.stringify({
          environmentId,
          threadId: thread.id,
          deepLink: threadDeepLink(environmentId, thread.id),
        }),
      );
    }
  }, [environmentId, threads]);
  return null;
}
