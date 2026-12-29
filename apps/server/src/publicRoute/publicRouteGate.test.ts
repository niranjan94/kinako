import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- fetch does not let a test choose Host, which the gate reads.
import * as NodeHttp from "node:http";

import * as PublicRoute from "./PublicRoute.ts";
import { layerPublicRouteGate } from "./publicRouteGate.ts";

const HOSTNAME = "kn-abcdefghijklmnopqrstuvwxyz.example.com";

const statuses = (fullRouteHostname: string | null) =>
  Effect.gen(function* () {
    const server = yield* HttpServer.HttpServer;
    if (typeof server.address === "string" || !("port" in server.address)) {
      throw new Error("Expected a TCP address.");
    }
    const { port } = server.address;
    const status = (path: string, host: string, headers: Record<string, string> = {}) =>
      Effect.callback<number | undefined>((resume) => {
        NodeHttp.get(
          { host: "127.0.0.1", port, path, headers: { host, ...headers } },
          (response) => {
            response.resume();
            resume(Effect.succeed(response.statusCode));
          },
        );
      });
    return {
      app: yield* status("/app", HOSTNAME),
      upperCaseHost: yield* status("/app", `${HOSTNAME.toUpperCase()}:443`),
      rootedHost: yield* status("/app", `${HOSTNAME}.:443`),
      webSocket: yield* status("/app", HOSTNAME, { connection: "Upgrade", upgrade: "websocket" }),
      webhook: yield* status("/api/hooks/task/token?x=1", HOSTNAME),
      traversal: yield* status("/api/hooks/../../app", HOSTNAME),
      local: yield* status("/app", "127.0.0.1"),
    };
  }).pipe(
    Effect.provide(
      HttpRouter.serve(
        Layer.mergeAll(
          HttpRouter.add("GET", "/app", HttpServerResponse.text("app")),
          HttpRouter.add("GET", "/api/hooks/:hookId/:token", HttpServerResponse.text("hook")),
          layerPublicRouteGate,
        ),
        { disableListenLog: true, disableLogger: true },
      ).pipe(
        Layer.provide(PublicRoute.layerTest({ hostname: Effect.succeed(fullRouteHostname) })),
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    ),
  );

it.effect("serves only webhooks on a public hostname without a full route", () =>
  Effect.gen(function* () {
    expect(yield* statuses(null)).toEqual({
      app: 404,
      upperCaseHost: 404,
      rootedHost: 404,
      webSocket: 404,
      webhook: 200,
      traversal: 404,
      local: 200,
    });
    expect(yield* statuses(HOSTNAME)).toMatchObject({ app: 200, webhook: 200 });
  }),
);
