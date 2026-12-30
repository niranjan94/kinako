import { startIrohProcess, type IrohProcess } from "@t3tools/iroh/process";
import { isIrohUrl } from "@t3tools/shared/irohAddress";
import type * as Undici from "undici";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { fetchUsesEnvProxy, loadUndici } from "../outboundHttp.ts";
import { irohCommand } from "./irohCommand.ts";

// Not the key this host serves with: two endpoints sharing one would fight over their relay.
const DIAL_KEY_SECRET = "iroh-dial-key";

export class IrohDialError extends Schema.TaggedError<IrohDialError>()("IrohDialError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

let directFetch: typeof globalThis.fetch | undefined;

function fetchDirectly(): typeof globalThis.fetch {
  if (directFetch !== undefined) return directFetch;
  const undici = loadUndici();
  const dispatcher = new undici.Agent({ allowH2: false });
  directFetch = ((input, init) =>
    undici.fetch(
      input as Undici.RequestInfo,
      { ...init, dispatcher } as Undici.RequestInit,
    )) as typeof globalThis.fetch;
  return directFetch;
}

/** A configured proxy has a loopback of its own, so requests that iroh carries must not go to it. */
export const withDirectLoopback = (client: HttpClient.HttpClient) =>
  HttpClient.transform(client, (response, request) =>
    request.url.startsWith("http://127.0.0.1:") && fetchUsesEnvProxy(loadUndici())
      ? Effect.provideService(response, FetchHttpClient.Fetch, fetchDirectly())
      : response,
  );

/** Reaches other environments at iroh addresses. iroh starts with the first one. */
export const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const command = yield* irohCommand;
  const scope = yield* Effect.scope;

  const running = yield* Effect.cached(
    Effect.gen(function* () {
      const key = yield* secrets.getOrCreateRandom(DIAL_KEY_SECRET, 32);
      return yield* Effect.acquireRelease(
        Effect.sync(() =>
          startIrohProcess({
            command,
            config: { secretKey: Base64.encode(key) },
            onEvent: () => {},
          }),
        ),
        (process: IrohProcess) => Effect.promise(process.close),
      ).pipe(Effect.provideService(Scope.Scope, scope));
    }),
  );

  /** The origin to send HTTP to for a base URL: a loopback one for iroh, else the URL itself. */
  const httpOrigin = Effect.fn("IrohDialer.httpOrigin")(function* (url: string) {
    if (!isIrohUrl(url)) return url;
    const process = yield* running.pipe(
      Effect.mapError((cause) => new IrohDialError({ message: "iroh could not start.", cause })),
    );
    return yield* Effect.tryPromise({
      try: () => process.dial(url),
      catch: (cause) =>
        new IrohDialError({
          message: cause instanceof Error ? cause.message : "iroh could not dial that address.",
          cause,
        }),
    });
  });

  return { httpOrigin };
});
