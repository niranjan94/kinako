import { FORK_DISPLAY_NAME } from "@t3tools/shared/forkBrand";
import type { ScheduledTaskWebhookEndpoint } from "@t3tools/contracts/scheduledTask";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { PreparedConnection } from "./connection/model.ts";

export interface WebhookAddress {
  readonly address: string;
  readonly copyable: boolean;
  readonly note: string | null;
}

export function webhookAddress(
  endpoint: ScheduledTaskWebhookEndpoint,
  connection: Pick<PreparedConnection, "httpBaseUrl" | "proxied"> | null,
  resolve: M = mSource,
): WebhookAddress {
  if (endpoint.url !== null) {
    return { address: endpoint.url, copyable: true, note: null };
  }
  // A proxied connection's address is a loopback port only this client has.
  if (connection === null || connection.proxied !== undefined) {
    return {
      address: endpoint.path,
      copyable: false,
      note: resolve(
        msg`Turn on a public route from the ${{ app: FORK_DISPLAY_NAME }} desktop app for a public URL.`,
      ),
    };
  }
  const url = new URL(endpoint.path, connection.httpBaseUrl);
  return {
    address: url.href,
    copyable: true,
    note: isLocalLoopbackHost(url.hostname)
      ? resolve(
          msg`Only this computer can call this address. Turn on a public route from the ${{ app: FORK_DISPLAY_NAME }} desktop app for a public URL.`,
        )
      : resolve(
          msg`Works wherever this environment's address is reachable, for example over Tailscale or your own proxy. Turn on a public route from the ${{ app: FORK_DISPLAY_NAME }} desktop app for a public URL.`,
        ),
  };
}
