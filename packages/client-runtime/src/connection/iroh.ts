import { isIrohUrl } from "@t3tools/shared/irohAddress";
import * as Effect from "effect/Effect";

import * as ClientCapabilities from "../platform/capabilities.ts";
import { deriveWsBaseUrl } from "../environment/endpoint.ts";

/** Where to send requests for a saved address, dialing it first when it is an iroh one. */
export const dialAddress = Effect.fn("clientRuntime.connection.dialAddress")(function* (saved: {
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
}) {
  if (!isIrohUrl(saved.httpBaseUrl)) {
    return {
      httpBaseUrl: saved.httpBaseUrl,
      wsBaseUrl: saved.wsBaseUrl,
      connectionMethod: "direct" as const,
    };
  }
  const dialer = yield* ClientCapabilities.IrohDialer;
  const httpBaseUrl = `${yield* dialer.httpOrigin(saved.httpBaseUrl)}/`;
  return {
    httpBaseUrl,
    wsBaseUrl: deriveWsBaseUrl(httpBaseUrl),
    connectionMethod: "iroh" as const,
  };
});
