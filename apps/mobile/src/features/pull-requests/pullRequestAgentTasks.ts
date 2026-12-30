import type { PullRequestAgentTask } from "@t3tools/client-runtime/pull-request-agent-tasks";
import type { MenuAction } from "@react-native-menu/menu";
import type { PullRequestLinkedThreadsResult } from "@t3tools/contracts/pullRequest";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function pullRequestAgentThreadActions(
  threads: PullRequestLinkedThreadsResult["threads"],
  task: PullRequestAgentTask,
  canAsk: boolean,
  resolve: MessageResolver = mSource,
): MenuAction[] {
  const active: MenuAction[] = [];
  const settled: MenuAction[] = [];
  for (const thread of threads) {
    const action = {
      id: `${task}:${thread.id}`,
      title: thread.title,
      subtitle: thread.archivedAt
        ? resolve(msg("Archived thread"))
        : thread.settled
          ? resolve(msg("Settled thread"))
          : resolve(msg("Continue thread")),
      image: "bubble.left.and.bubble.right",
      attributes: { disabled: task !== "ask" && Boolean(thread.archivedAt) },
    };
    (thread.settled ? settled : active).push(action);
  }
  return [
    ...(canAsk
      ? [{ id: `${task}:new`, title: resolve(msg("Start a new thread")), image: "plus" }]
      : []),
    ...active,
    ...(settled.length
      ? [{ id: `${task}:settled`, title: resolve(msg("Settled threads")), subactions: settled }]
      : []),
  ];
}
