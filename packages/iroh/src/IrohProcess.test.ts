// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, t3code/no-global-process-runtime -- Drives real sockets and node:http, as the server does.
import { expect, it } from "@effect/vitest";
import { afterEach } from "vite-plus/test";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { startIrohProcess, type IrohProcessEvent } from "./IrohProcess.ts";
import type { IrohWorkerConfig } from "./protocol.ts";

const key = (byte: number) => Buffer.alloc(32, byte).toString("base64");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = (config: Omit<IrohWorkerConfig, "bindHost">) => {
  const seen: Array<IrohProcessEvent> = [];
  const waiting = new Set<() => void>();
  const running = startIrohProcess({
    command: {
      executable: process.execPath,
      args: [NodeURL.fileURLToPath(new URL("./testWorker.mjs", import.meta.url))],
      env: process.env,
    },
    config: { ...config, bindHost: "127.0.0.1" },
    onEvent: (event) => {
      seen.push(event);
      for (const check of waiting) check();
    },
  });
  cleanups.push(running.close);
  const next = <Type extends IrohProcessEvent["type"]>(type: Type) =>
    new Promise<Extract<IrohProcessEvent, { type: Type }>>((resolve) => {
      const check = () => {
        const index = seen.findIndex((event) => event.type === type);
        if (index === -1) return;
        waiting.delete(check);
        resolve(seen.splice(index, 1)[0] as Extract<IrohProcessEvent, { type: Type }>);
      };
      waiting.add(check);
      check();
    });
  return { ...running, next };
};

it("serves admitted devices only, and again on the same port after a restart", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "kinako-iroh-"));
  cleanups.push(() => NodeFSP.rm(directory, { recursive: true, force: true }));
  const socketPath =
    process.platform === "win32"
      ? `\\\\.\\pipe\\${NodePath.basename(directory)}`
      : NodePath.join(directory, "http.sock");
  const peers: Array<string | undefined> = [];
  const http = NodeHttp.createServer((request, response) => {
    peers.push(request.socket.remoteAddress);
    request.pipe(response);
  });
  const handoff = NodeNet.createServer({ allowHalfOpen: true }, (socket) =>
    http.emit("connection", socket),
  );
  await new Promise<void>((resolve) => handoff.listen(socketPath, resolve));
  cleanups.push(() => handoff.close());

  const serve = { relays: { mode: "disabled" as const }, socketPath, admitted: [] };
  const first = start({ secretKey: key(1), serve });
  const { address } = await first.next("ready");
  const device = start({ secretKey: key(2) });
  const { endpointId: deviceId } = await device.next("ready");
  const origin = await device.dial(address!);
  const payload = "x".repeat(2_000_000);
  const echo = async () => {
    const response = await fetch(origin, {
      method: "POST",
      body: payload,
      headers: { connection: "close" },
    });
    return (await response.text()) === payload;
  };

  await expect(echo()).rejects.toThrow();
  expect((await first.next("refused")).endpointId).toBe(deviceId);
  first.admit([deviceId]);
  expect(await echo()).toBe(true);
  // No address, so the server cannot take an iroh client for one on this machine.
  expect(peers).toEqual([undefined]);

  first.admit([]);
  await first.next("refused");
  await expect(echo()).rejects.toThrow();

  await first.close();
  const [, port] = /127\.0\.0\.1:(\d+)/.exec(
    Buffer.from(/iroh:\/\/([\w-]+)@/.exec(address!)![1]!, "base64url").toString(),
  )!;
  const second = start({
    secretKey: key(1),
    serve: { ...serve, admitted: null, udpPort: Number(port) },
  });
  await second.next("ready");
  expect(await echo()).toBe(true);
});
