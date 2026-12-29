// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- This supervises one Node child and its line protocol.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

import type { IrohWorkerConfig, IrohWorkerEvent, IrohWorkerRequest } from "./protocol.ts";

const FIRST_RESTART_MS = 1_000;
const MAX_RESTART_MS = 30_000;

export interface IrohCommand {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
}

export type IrohProcessEvent =
  | Extract<IrohWorkerEvent, { readonly type: "ready" | "refused" }>
  /** The worker ended and starts again by itself. */
  | { readonly type: "down"; readonly message: string };

interface PendingDial {
  readonly resolve: (origin: string) => void;
  readonly reject: (error: Error) => void;
}

/** Runs the iroh worker and keeps it running until `close`. */
export function startIrohProcess(options: {
  readonly command: IrohCommand;
  readonly config: IrohWorkerConfig;
  readonly onEvent: (event: IrohProcessEvent) => void;
}) {
  let config = options.config;
  let worker: NodeChildProcess.ChildProcess | undefined;
  let restart: ReturnType<typeof setTimeout> | undefined;
  let restartDelay = FIRST_RESTART_MS;
  let closed = false;
  let nextDial = 0;
  const dials = new Map<number, PendingDial>();

  const send = (request: IrohWorkerRequest) => worker?.stdin?.write(`${JSON.stringify(request)}\n`);

  const start = () => {
    restart = undefined;
    const started = NodeChildProcess.spawn(
      options.command.executable,
      [...options.command.args, "__iroh"],
      {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
        env: { ...options.command.env, ELECTRON_RUN_AS_NODE: "1" },
      },
    );
    worker = started;
    let message = "iroh stopped unexpectedly.";
    const ended = () => {
      if (worker !== started) return;
      worker = undefined;
      for (const dial of dials.values()) dial.reject(new Error(message));
      dials.clear();
      if (closed) return;
      options.onEvent({ type: "down", message });
      restart = setTimeout(start, restartDelay);
      restartDelay = Math.min(restartDelay * 2, MAX_RESTART_MS);
    };
    started.on("error", (error) => {
      message = error.message;
      ended();
    });
    started.on("exit", ended);
    // A write to a worker that just ended fails here; `exit` settles its dials.
    started.stdin.on("error", () => {});
    NodeReadline.createInterface({ input: started.stdout }).on("line", (line) => {
      const event = JSON.parse(line) as IrohWorkerEvent;
      switch (event.type) {
        case "failed":
          message = event.message;
          return;
        case "dialed":
          dials.get(event.id)?.resolve(event.origin);
          dials.delete(event.id);
          return;
        case "dial-failed":
          dials.get(event.id)?.reject(new Error(event.message));
          dials.delete(event.id);
          return;
        case "ready":
          restartDelay = FIRST_RESTART_MS;
          if (!closed) options.onEvent(event);
          return;
        case "refused":
          if (!closed) options.onEvent(event);
      }
    });
    send({ type: "start", config });
  };
  start();

  return {
    /** The loopback HTTP origin that reaches the host at an iroh address. Ask again after a failure. */
    dial: (url: string) =>
      new Promise<string>((resolve, reject) => {
        if (worker === undefined) return reject(new Error("iroh is restarting."));
        const id = nextDial++;
        dials.set(id, { resolve, reject });
        send({ type: "dial", id, url });
      }),
    /** Connections of devices no longer admitted are closed. */
    admit: (admitted: ReadonlyArray<string> | null) => {
      if (config.serve !== undefined) config = { ...config, serve: { ...config.serve, admitted } };
      send({ type: "admit", admitted });
    },
    networkChanged: () => send({ type: "network-changed" }),
    /** Resolves once the process is gone, and with it the UDP port. */
    close: () =>
      new Promise<void>((resolve) => {
        closed = true;
        clearTimeout(restart);
        const current = worker;
        if (current === undefined || current.pid === undefined) return resolve();
        current.once("exit", () => resolve());
        current.kill("SIGKILL");
      }),
  };
}

export type IrohProcess = ReturnType<typeof startIrohProcess>;
