import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  phoneCallMenu,
  phoneCallMenuAction,
  type PhoneCallConfig,
  type PhoneCallMenuItem,
} from "@t3tools/client-runtime/phone-calls";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { MenuAction } from "@react-native-menu/menu";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Cause from "effect/Cause";
import * as Haptics from "expo-haptics";
import { type M, msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { phoneCallActions } from "../../state/phoneCalls";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";

const toMenuAction = (item: PhoneCallMenuItem): MenuAction => ({
  id: item.id,
  title: item.label,
  ...(item.checked === undefined ? {} : { state: item.checked ? "on" : "off" }),
  ...(item.disabled ? { attributes: { disabled: true } } : {}),
  ...(item.children === undefined ? {} : { subactions: item.children.map(toMenuAction) }),
});

/** The thread's Phone calls submenu, or nothing where calls are not set up. */
export function phoneCallMenuActions(
  thread: EnvironmentThreadShell,
  config: PhoneCallConfig | undefined,
  m: M,
): MenuAction[] {
  const menu = phoneCallMenu(thread, config, m);
  return menu === null ? [] : [{ ...toMenuAction(menu), image: "iphone" }];
}

export async function runPhoneCallMenuAction(
  id: string,
  thread: EnvironmentThreadShell,
  config: PhoneCallConfig | undefined,
  m: M,
) {
  const choice = config === undefined ? null : phoneCallMenuAction(id, thread, config);
  if (choice === null) return;
  const title = m(msg("Could not update phone calls"));
  if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    Dialog.alert(title, m(msg("This connection cannot change threads.")));
    return;
  }
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  if (choice === "call-now") {
    const called = await phoneCallActions.callAboutThread(thread.environmentId, thread.id, m);
    if (!called.ok) Dialog.alert(m(msg("Could not call you")), called.problem);
    return;
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.setPhoneCalls,
    {
      environmentId: thread.environmentId,
      input: { threadId: thread.id, phoneCalls: choice.phoneCalls },
    },
    { reportFailure: false },
  );
  if (result._tag === "Success") return;
  const error = Cause.squash(result.cause);
  Dialog.alert(
    title,
    (error instanceof Error ? errorDisplayMessage(error, m) : null) ??
      m(msg("Check the connection and try again.")),
  );
}
