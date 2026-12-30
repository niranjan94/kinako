import { isIrohUrl, splitIrohUrl } from "@t3tools/shared/irohAddress";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Semaphore from "effect/Semaphore";

import * as ClientCapabilities from "../platform/capabilities.ts";
import { deriveWsBaseUrl } from "../environment/endpoint.ts";
import { ConnectionTransientError } from "./model.ts";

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

const DEVICE_KEY = "kinako.iroh-device-key";

/** An `IrohDialer` over a phone's native module. Hosts approve the phone by the key it keeps. */
export function makeNativeIrohDialer<ReadError, SaveError>(native: {
  readonly readKey: (name: string) => Effect.Effect<string | null, ReadError>;
  readonly saveKey: (name: string, key: string) => Effect.Effect<void, SaveError>;
  readonly randomBytes: (length: number) => Uint8Array;
  /** Resolves to the loopback port that reaches the host. */
  readonly dial: (
    secretKey: string,
    endpointId: string,
    relayUrls: Array<string>,
    relayToken: string | undefined,
    addresses: Array<string>,
  ) => Promise<number>;
}): Effect.Effect<ClientCapabilities.IrohDialing> {
  const loadKey = Effect.gen(function* () {
    const saved = yield* native.readKey(DEVICE_KEY);
    if (saved !== null) return saved;
    const created = Base64.encode(native.randomBytes(32));
    yield* native.saveKey(DEVICE_KEY, created);
    return created;
  });
  const failed = (cause: unknown) =>
    new ConnectionTransientError({
      reason: "endpoint-unavailable",
      detail: cause instanceof Error ? cause.message : String(cause),
    });
  return Effect.gen(function* () {
    // One key per phone, however many hosts are dialed at once.
    const lock = yield* Semaphore.make(1);
    return {
      supported: true,
      httpOrigin: Effect.fn("clientRuntime.connection.nativeIroh.httpOrigin")(function* (url) {
        const split = splitIrohUrl(url);
        if (split === null) return yield* failed("That iroh address is not valid.");
        const { endpointId, hints } = split.address;
        const key = yield* loadKey.pipe(lock.withPermits(1), Effect.mapError(failed));
        const port = yield* Effect.tryPromise({
          try: () =>
            native.dial(key, endpointId, [...(hints.relays ?? [])], hints.relayToken, [
              ...(hints.addresses ?? []),
            ]),
          catch: failed,
        });
        return `http://127.0.0.1:${port}`;
      }),
    };
  });
}
