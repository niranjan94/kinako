import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- iroh hands its sockets to the server's node:http listener.
import * as NodeHttp from "node:http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { closeNonPrivateNetworkConnections } from "../startupAccess.ts";
import { isHandedOffSocket } from "./handedOffSockets.ts";
import * as IrohDialer from "./IrohDialer.ts";
import * as IrohHandoff from "./IrohHandoff.ts";
import * as IrohRoute from "./IrohRoute.ts";

const DIRECT = {
  enabled: true,
  relays: { mode: "disabled" },
  udpPort: null,
  admission: "approved",
} as const;

const statusWhere = (
  route: IrohRoute.IrohRoute["Service"],
  matches: (status: Effect.Success<typeof route.getStatus>) => boolean,
) => route.status.pipe(Stream.filter(matches), Stream.runHead, Effect.map(Option.getOrThrow));

it.live("lets an approved environment in over iroh and shuts it out again", () => {
  const server = NodeHttp.createServer((request, response) =>
    response.end(`${request.socket.remoteAddress} ${isHandedOffSocket(request.socket)}`),
  );
  return Effect.gen(function* () {
    // The private-network guard must not close sockets iroh hands over.
    yield* closeNonPrivateNetworkConnections(server);
    const route = yield* IrohRoute.IrohRoute;
    const dialer = yield* IrohDialer.make;
    const http = yield* HttpClient.HttpClient;
    const reach = Effect.gen(function* () {
      const response = yield* http.get(yield* dialer.httpOrigin((yield* route.address)!), {
        headers: { connection: "close" },
      });
      return yield* response.text;
    });

    yield* route.configure(DIRECT);
    yield* statusWhere(route, ({ state }) => state === "live");
    yield* Effect.flip(reach);
    const { refused } = yield* statusWhere(route, (status) => status.refused.length > 0);
    const { endpointId } = refused[0]!;

    const approved = yield* route.setDevice({ endpointId, label: "Laptop" });
    expect(approved.refused).toEqual([]);
    expect(yield* reach).toBe("undefined true");

    yield* route.setDevice({ endpointId, label: null });
    yield* Effect.flip(reach);

    const before = (yield* route.getStatus).endpointId;
    // A caller connected over iroh is cut off by its own change, which still has to finish.
    const caller = yield* Effect.forkChild(route.rotate);
    yield* statusWhere(route, ({ state }) => state === "starting");
    yield* Fiber.interrupt(caller);
    const rotated = yield* statusWhere(route, ({ state }) => state === "live");
    expect(rotated.endpointId).not.toBe(before);

    yield* route.configure({ ...DIRECT, enabled: false });
    expect(yield* route.address).toBeNull();
  }).pipe(
    Effect.provide(
      IrohRoute.layer.pipe(
        Layer.provide(IrohHandoff.layer(() => server)),
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "kinako-iroh-route-" })),
        Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        Layer.provideMerge(FetchHttpClient.layer),
      ),
    ),
  );
});

it.live("keeps a relay token it was not sent, and never reports it", () =>
  Effect.gen(function* () {
    const route = yield* IrohRoute.IrohRoute;
    const relays = { mode: "custom", urls: ["https://relay.example.test"] } as const;
    const off = { ...DIRECT, enabled: false };
    const saved = yield* route.configure({
      ...off,
      relays: { ...relays, token: Redacted.make("relay-secret") },
    });
    expect(JSON.stringify(saved)).not.toContain("relay-secret");
    expect((yield* route.configure({ ...off, relays })).hasRelayToken).toBe(true);
    const cleared = yield* route.configure({ ...off, relays: { ...relays, token: null } });
    expect(cleared.hasRelayToken).toBe(false);
  }).pipe(
    Effect.provide(
      IrohRoute.layer.pipe(
        Layer.provide(IrohHandoff.layer(() => NodeHttp.createServer())),
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "kinako-iroh-route-" })),
        Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);
