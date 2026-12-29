// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- A plain Node process that joins sockets to iroh streams; it loads no Effect runtime.
import type * as Iroh from "@number0/iroh";
import { formatIrohAddress, splitIrohUrl, type IrohHints } from "@t3tools/shared/irohAddress";
import * as NodeNet from "node:net";
import * as NodeReadline from "node:readline";
import * as NodeStream from "node:stream";

import { IrohSocket } from "./IrohSocket.ts";
import type {
  IrohRelays,
  IrohWorkerConfig,
  IrohWorkerEvent,
  IrohWorkerRequest,
} from "./protocol.ts";

const ALPN = new TextEncoder().encode("kinako/http/1");
const DIAL_TIMEOUT_MS = 15_000;
const ONLINE_TIMEOUT_MS = 10_000;
const ignore = () => undefined;

const emit = (event: IrohWorkerEvent) => process.stdout.write(`${JSON.stringify(event)}\n`);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const within = <A>(work: Promise<A>, milliseconds: number, message: string) => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

const pipeBoth = (left: NodeStream.Duplex, right: NodeStream.Duplex) =>
  NodeStream.pipeline(left, right, left, ignore);

function bindEndpoint(
  iroh: typeof Iroh,
  config: IrohWorkerConfig,
  relays: IrohRelays,
  udpPort: number | undefined,
  accepts: boolean,
) {
  const builder = iroh.Endpoint.builder();
  if (relays.mode === "public") {
    iroh.presetN0(builder);
  } else {
    // Hosts on their own relays or none are dialed by hints, so nothing is published for them.
    iroh.presetMinimal(builder);
    if (relays.mode === "disabled") {
      builder.relayMode(iroh.RelayMode.disabled());
    } else {
      const map = iroh.RelayMap.fromUrls([...relays.urls]);
      builder.relayMode(
        iroh.RelayMode.custom(relays.token === undefined ? map : map.withAuthToken(relays.token)),
      );
    }
  }
  builder.secretKey(new Uint8Array(Buffer.from(config.secretKey, "base64")));
  if (udpPort !== undefined || config.bindHost !== undefined) {
    builder.bindAddr(`${config.bindHost ?? "0.0.0.0"}:${udpPort ?? 0}`);
  }
  if (accepts) builder.alpns([ALPN]);
  return builder.bind();
}

/**
 * Runs iroh for the process that spawned this one, which it follows: it ends when its input does.
 * It is a process of its own because the addon frees a closed endpoint's port only when collected,
 * can crash the process it is in, and can lose its socket when that process forks
 * (n0-computer/iroh-ffi#322, n0-computer/iroh#4656).
 */
export function runIrohWorker(): void {
  let config: IrohWorkerConfig | undefined;
  let admitted: ReadonlySet<string> | null = null;
  const connections = new Map<Iroh.Connection, string>();
  const dialers = new Map<string, Promise<Iroh.Endpoint>>();
  const proxies = new Map<string, Promise<string>>();
  const endpoints = new Set<Iroh.Endpoint>();

  const refuse = (connection: Iroh.Connection, endpointId: string) => {
    connection.close(1n, new TextEncoder().encode("not admitted"));
    emit({ type: "refused", endpointId });
  };

  const serveConnection = async (incoming: Iroh.Incoming, socketPath: string) => {
    const connection = await (await incoming.accept()).connect();
    const endpointId = connection.remoteId().toString();
    if (admitted !== null && !admitted.has(endpointId)) return refuse(connection, endpointId);
    connections.set(connection, endpointId);
    try {
      for (;;) {
        const remote = new IrohSocket(await connection.acceptBi());
        pipeBoth(remote, NodeNet.connect({ path: socketPath, allowHalfOpen: true }));
      }
    } finally {
      connections.delete(connection);
    }
  };

  const serve = async (iroh: typeof Iroh, started: IrohWorkerConfig) => {
    const { relays, udpPort, socketPath } = started.serve!;
    const endpoint = await bindEndpoint(iroh, started, relays, udpPort, true);
    endpoints.add(endpoint);
    if (relays.mode !== "disabled") {
      await within(endpoint.online(), ONLINE_TIMEOUT_MS, "No iroh relay answered.").catch(ignore);
    }
    const hints: IrohHints =
      relays.mode === "public"
        ? {}
        : relays.mode === "custom"
          ? {
              relays: relays.urls,
              ...(relays.token === undefined ? {} : { relayToken: relays.token }),
            }
          : { addresses: endpoint.addr().directAddresses() };
    const endpointId = endpoint.id().toString();
    emit({ type: "ready", endpointId, address: formatIrohAddress({ endpointId, hints }) });
    for (;;) {
      const incoming = await endpoint.acceptNext();
      if (!incoming) throw new Error("iroh stopped accepting connections.");
      // A failed handshake or a closed connection ends only that connection.
      serveConnection(incoming, socketPath).catch(ignore);
    }
  };

  const dialerFor = (iroh: typeof Iroh, started: IrohWorkerConfig, relays: IrohRelays) => {
    const key = JSON.stringify(relays);
    const existing = dialers.get(key);
    if (existing !== undefined) return existing;
    const binding = bindEndpoint(iroh, started, relays, undefined, false);
    dialers.set(key, binding);
    binding.then(
      (endpoint) => endpoints.add(endpoint),
      () => dialers.delete(key),
    );
    return binding;
  };

  // Each host keeps one listener, so its origin outlives the iroh connections behind it.
  const openProxy = async (started: IrohWorkerConfig, url: string) => {
    const split = splitIrohUrl(url);
    if (split === null) throw new Error("That iroh address is not valid.");
    const { endpointId, hints } = split.address;
    const iroh = await import("@number0/iroh");
    // An endpoint has one relay map, and hosts can use different relays.
    const endpoint = await dialerFor(
      iroh,
      started,
      hints.relays !== undefined
        ? {
            mode: "custom",
            urls: hints.relays,
            ...(hints.relayToken === undefined ? {} : { token: hints.relayToken }),
          }
        : { mode: hints.addresses === undefined ? "public" : "disabled" },
    );
    const target = new iroh.EndpointAddr(
      iroh.EndpointId.fromString(endpointId),
      hints.relays?.[0],
      [...(hints.addresses ?? [])],
    );
    let current: Promise<Iroh.Connection> | null = null;
    const connect = () => {
      if (current !== null) return current;
      const dialing = within(
        endpoint.connect(target, ALPN),
        DIAL_TIMEOUT_MS,
        "The host did not answer over iroh.",
      );
      current = dialing;
      const forget = () => {
        if (current === dialing) current = null;
      };
      dialing.then((opened) => opened.closed().then(forget, forget), forget);
      return dialing;
    };
    const listener = NodeNet.createServer({ noDelay: true, allowHalfOpen: true }, (socket) => {
      socket.on("error", ignore);
      connect()
        .then((connection) => connection.openBi())
        .then(
          (stream) => pipeBoth(socket, new IrohSocket(stream)),
          () => socket.destroy(),
        );
    });
    return new Promise<string>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => {
        const bound = listener.address();
        resolve(`http://127.0.0.1:${typeof bound === "object" && bound !== null ? bound.port : 0}`);
      });
    });
  };

  const start = async (started: IrohWorkerConfig) => {
    config = started;
    admitted = started.serve?.admitted ? new Set(started.serve.admitted) : null;
    const iroh = await import("@number0/iroh");
    if (started.serve !== undefined) return serve(iroh, started);
    const key = iroh.SecretKey.fromBytes(new Uint8Array(Buffer.from(started.secretKey, "base64")));
    emit({ type: "ready", endpointId: key.public().toString(), address: null });
  };

  const dial = (id: number, url: string) => {
    if (config === undefined) return;
    let opening = proxies.get(url);
    if (opening === undefined) {
      opening = openProxy(config, url);
      proxies.set(url, opening);
      opening.catch(() => proxies.delete(url));
    }
    opening.then(
      (origin) => emit({ type: "dialed", id, origin }),
      (error: unknown) => emit({ type: "dial-failed", id, message: messageOf(error) }),
    );
  };

  NodeReadline.createInterface({ input: process.stdin })
    .on("line", (line) => {
      const request = JSON.parse(line) as IrohWorkerRequest;
      switch (request.type) {
        case "start":
          start(request.config).catch((error: unknown) => {
            process.exitCode = 1;
            process.stdout.write(
              `${JSON.stringify({ type: "failed", message: messageOf(error) } satisfies IrohWorkerEvent)}\n`,
              () => process.exit(),
            );
          });
          return;
        case "admit":
          admitted = request.admitted === null ? null : new Set(request.admitted);
          for (const [connection, endpointId] of connections) {
            if (admitted !== null && !admitted.has(endpointId)) refuse(connection, endpointId);
          }
          return;
        case "dial":
          return dial(request.id, request.url);
        case "network-changed":
          for (const endpoint of endpoints) endpoint.networkChange().catch(ignore);
      }
    })
    .on("close", () => process.exit());
}
