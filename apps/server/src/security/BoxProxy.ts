import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { BoxManager, type BoxHandle, type BoxUnavailableError } from "./BoxManager.ts";

/**
 * The intercepting proxy for an engagement: a detached mitmdump in the box that mints a
 * per-engagement CA in its confdir. The CA private key stays in the container and never touches
 * /workspace (bind-mounted, possibly git-tracked); only the public cert is trusted, in the box's own
 * system and NSS stores, so in-box curl and Chromium validate the MITM.
 */

const PROXY_LISTEN_PORT = 8080;
export const PROXY_URL = `http://127.0.0.1:${PROXY_LISTEN_PORT}`;

const PROXY_SESSION = "kinako-proxy";
const PROXY_CONFDIR = "/app/proxy";
/** Public CA cert inside the box, already trusted there, for a browser or tool to use. */
export const PROXY_CA_CERT = `${PROXY_CONFDIR}/mitmproxy-ca-cert.pem`;
// Raw flows hold decrypted traffic (cookies, auth headers), so they stay in container-private
// storage, never on the /workspace bind mount, which may be git-tracked.
const PROXY_FLOWS = `${PROXY_CONFDIR}/flows`;
const PROXY_READ_ADDON = "/app/proxy_read_addon.py";

const EXEC_TIMEOUT = Duration.seconds(30);
const READ_TIMEOUT = Duration.seconds(45);
const CA_WAIT_TIMEOUT = Duration.seconds(20);
const POLL_INTERVAL = Duration.millis(250);
const READ_MAX_BYTES = 512 * 1024;

export class BoxProxyError extends Schema.TaggedError<BoxProxyError>()("BoxProxyError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export type ProxyFailure = BoxUnavailableError | BoxProxyError;

export interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly host: string;
  readonly status: number | null;
  readonly contentType: string | null;
}

export interface ProxyStatus {
  readonly running: boolean;
}

export interface BoxProxyShape {
  readonly start: (handle: BoxHandle) => Effect.Effect<ProxyStatus, ProxyFailure>;
  readonly status: (handle: BoxHandle) => Effect.Effect<ProxyStatus, ProxyFailure>;
  readonly stop: (handle: BoxHandle) => Effect.Effect<ProxyStatus, ProxyFailure>;
  readonly requests: (
    handle: BoxHandle,
    limit: number,
  ) => Effect.Effect<ReadonlyArray<CapturedRequest>, ProxyFailure>;
}

export class BoxProxy extends Context.Service<BoxProxy, BoxProxyShape>()("t3/security/BoxProxy") {}

export const parseCapturedLine = (line: string): CapturedRequest | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  if (typeof record.method !== "string" || typeof record.url !== "string") return undefined;
  return {
    method: record.method,
    url: record.url,
    host: typeof record.host === "string" ? record.host : "",
    status: typeof record.status === "number" ? record.status : null,
    contentType: typeof record.contentType === "string" ? record.contentType : null,
  };
};

const make = Effect.gen(function* () {
  const boxes = yield* BoxManager;

  // No user input reaches these scripts; they interpolate only module constants.
  const sh = (handle: BoxHandle, script: string, timeout?: Duration.Input) =>
    boxes.exec(handle, ["bash", "-c", script], { timeout: timeout ?? EXEC_TIMEOUT });

  const isRunning = (handle: BoxHandle) =>
    boxes
      .exec(handle, ["tmux", "has-session", "-t", PROXY_SESSION], { timeout: EXEC_TIMEOUT })
      .pipe(Effect.map((result) => result.code === 0));

  const waitForCa = Effect.fn("BoxProxy.waitForCa")(function* (handle: BoxHandle) {
    const start = yield* Clock.currentTimeMillis;
    while (true) {
      const probe = yield* sh(handle, `test -f ${PROXY_CA_CERT} && echo ready || echo waiting`);
      if (probe.stdout.trim() === "ready") return;
      if ((yield* Clock.currentTimeMillis) - start >= Duration.toMillis(CA_WAIT_TIMEOUT))
        return yield* new BoxProxyError({ detail: "the proxy did not mint its CA in time." });
      yield* Effect.sleep(POLL_INTERVAL);
    }
  });

  const trustCa = (handle: BoxHandle) =>
    sh(
      handle,
      [
        `sudo cp ${PROXY_CA_CERT} /usr/local/share/ca-certificates/mitmproxy.crt`,
        "sudo update-ca-certificates >/dev/null 2>&1",
        'mkdir -p "$HOME/.pki/nssdb"',
        'certutil -d sql:"$HOME/.pki/nssdb" -L >/dev/null 2>&1 || certutil -d sql:"$HOME/.pki/nssdb" -N --empty-password',
        `certutil -d sql:"$HOME/.pki/nssdb" -A -t "C,," -n mitmproxy -i ${PROXY_CA_CERT}`,
      ].join(" && "),
    );

  const killSession = (handle: BoxHandle) =>
    boxes
      .exec(handle, ["tmux", "kill-session", "-t", PROXY_SESSION], { timeout: EXEC_TIMEOUT })
      .pipe(Effect.ignore);

  const start: BoxProxyShape["start"] = Effect.fn("BoxProxy.start")(function* (handle) {
    // A live session always means a successfully trusted proxy: any start that fails to mint or
    // trust the CA kills the session below, so a surviving one cannot be running-but-untrusted.
    if (yield* isRunning(handle)) return { running: true };
    yield* sh(handle, `mkdir -p ${PROXY_CONFDIR}`);
    const launch = yield* sh(
      handle,
      `tmux new-session -d -s ${PROXY_SESSION} "mitmdump --quiet --set confdir=${PROXY_CONFDIR} ` +
        `--listen-host 127.0.0.1 --listen-port ${PROXY_LISTEN_PORT} -w ${PROXY_FLOWS}"`,
    );
    if (launch.code !== 0)
      return yield* new BoxProxyError({
        detail: `could not start the proxy: ${launch.stderr.slice(-500)}`,
      });
    const bringUp = Effect.gen(function* () {
      yield* waitForCa(handle);
      const trusted = yield* trustCa(handle);
      if (trusted.code !== 0)
        return yield* new BoxProxyError({
          detail: `could not trust the proxy CA: ${trusted.stderr.slice(-500)}`,
        });
    });
    // Tear the session down on any failure so a retried start begins from a clean state rather than
    // reusing an untrusted proxy.
    yield* bringUp.pipe(Effect.onError(() => killSession(handle)));
    return { running: true };
  });

  const status: BoxProxyShape["status"] = (handle) =>
    isRunning(handle).pipe(Effect.map((running) => ({ running })));

  const stop: BoxProxyShape["stop"] = Effect.fn("BoxProxy.stop")(function* (handle) {
    yield* killSession(handle);
    if (yield* isRunning(handle))
      return yield* new BoxProxyError({ detail: "the proxy could not be stopped." });
    return { running: false };
  });

  // Reads the flow dump through the read-side addon and keeps the newest `limit` lines with tail,
  // so a bounded, oldest-dropped tail is returned rather than a byte-truncated head of old flows.
  const requests: BoxProxyShape["requests"] = Effect.fn("BoxProxy.requests")(
    function* (handle, limit) {
      const read = yield* boxes.exec(
        handle,
        [
          "bash",
          "-c",
          `test -f ${PROXY_FLOWS} && mitmdump -q -n -r ${PROXY_FLOWS} -s ${PROXY_READ_ADDON} 2>/dev/null | tail -n ${limit} || true`,
        ],
        { timeout: READ_TIMEOUT, maxOutputBytes: READ_MAX_BYTES },
      );
      const captured: Array<CapturedRequest> = [];
      for (const line of read.stdout.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length === 0) continue;
        const parsed = parseCapturedLine(trimmed);
        if (parsed !== undefined) captured.push(parsed);
      }
      return captured;
    },
  );

  return { start, status, stop, requests } satisfies BoxProxyShape;
});

export const layer = Layer.effect(BoxProxy, make);
