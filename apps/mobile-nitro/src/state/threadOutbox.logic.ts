import {
  securityEngagementLaunchBlock,
  type SecurityEngagementLaunchBlock,
} from "@t3tools/client-runtime/state/security-engagement";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2SecurityMode } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";

/**
 * Re-checks a queued engagement against the environment it is about to be delivered to: delivery
 * spans reconnects, so a provider swap or a server rolled back below create-time `securityMode`
 * support could otherwise launch it unsandboxed. Returns why to hold the chat, or undefined when it
 * carries no engagement or the current connection can apply it.
 */
export const deliverySecurityEngagementBlock = (
  chat: {
    readonly securityMode?: OrchestrationV2SecurityMode | undefined;
    readonly modelSelection: ModelSelection;
  },
  config: ServerConfig | null,
): SecurityEngagementLaunchBlock | undefined => {
  if (chat.securityMode === undefined) return undefined;
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === chat.modelSelection.instanceId,
  );
  return securityEngagementLaunchBlock({
    securityMode: chat.securityMode,
    providerSupportsSecurityMode: provider?.supportsSecurityMode === true,
    serverSupportsEngagementCreate: config?.securityEngagementCreate === true,
  });
};
