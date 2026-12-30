import {
  type HandoffIssue,
  issueComposerContext,
  sendIssueToAgentPrompt,
} from "@t3tools/client-runtime/issue-handoff";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";

import { m as mNow } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { beginNewChat, newChatDraftAtom, selectNewChatProject } from "../../state/newChat.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { addPullRequestContext } from "../../state/reviewComments.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { setComposerRuntimeMode } from "../../state/threads.ts";
import { alert } from "../../ui/uikit.ts";
import { queueComposerDraft } from "../thread/Composer.tsx";
import { useIssueConnected } from "./issueAccess.ts";

/**
 * apps/mobile's useIssueHandoff: hands an issue to an agent as a new chat draft in the issue's
 * project. Nothing is sent, and Ask starts supervised because the issue's text is untrusted.
 */
export function useIssueHandoff(params: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const { environmentId, projectId } = params;
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const connected = useIssueConnected(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  // Composing offline only writes a local draft. The outbox checks grants on delivery.
  const canStart = !connected || canOperate;

  const start = (kind: "send" | "ask", issue: HandoffIssue) => {
    if (!canStart) return;
    beginNewChat();
    selectNewChatProject(environmentId, projectId);
    const draft = appAtomRegistry.get(newChatDraftAtom);
    if (draft === null) return;
    const ref = { environmentId, threadId: draft.threadId };
    if (kind === "send") queueComposerDraft(ref, sendIssueToAgentPrompt(issue));
    else {
      setComposerRuntimeMode(ref, "approval-required");
      if (!addPullRequestContext(ref, issueComposerContext(issue, randomUUID()))) {
        alert(
          mNow(msg("Couldn't open a thread")),
          mNow(msg("Couldn't attach the issue to a new draft.")),
        );
        return;
      }
    }
    navigation.push("NewChat");
  };

  return { canStart, start };
}
