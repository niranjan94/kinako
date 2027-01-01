import {
  securityEngagementLaunchBlock,
  type SecurityEngagementLaunchBlock,
} from "@t3tools/client-runtime/state/security-engagement";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2SecurityMode } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";

/**
 * Config for the delivering environment is not loaded yet, so its engagement capability is unknown
 * (distinct from a loaded config that lacks support). The queued engagement waits rather than being
 * failed to Unsent: once config loads it is re-checked and either delivered or held.
 */
export type DeliverySecurityEngagementWait = "config-unknown";

/**
 * Re-checks a queued engagement against the environment it is about to be delivered to, since a
 * reconnect could otherwise launch it unsandboxed. `"config-unknown"` means wait (config loading),
 * a launch block means hold (loaded but unsupported), undefined means send.
 */
export const deliverySecurityEngagementBlock = (
  chat: {
    readonly securityMode?: OrchestrationV2SecurityMode | undefined;
    readonly modelSelection: ModelSelection;
  },
  config: ServerConfig | null,
): SecurityEngagementLaunchBlock | DeliverySecurityEngagementWait | undefined => {
  if (chat.securityMode === undefined) return undefined;
  // Config unknown is not the same as unsupported: sending would risk an unsandboxed launch and
  // failing would force a manual retry, so wait for config and re-decide once it loads.
  if (config === null) return "config-unknown";
  const provider = config.providers.find(
    (candidate) => candidate.instanceId === chat.modelSelection.instanceId,
  );
  return securityEngagementLaunchBlock({
    securityMode: chat.securityMode,
    providerSupportsSecurityMode: provider?.supportsSecurityMode === true,
    serverSupportsEngagementCreate: config.securityEngagementCreate === true,
  });
};
