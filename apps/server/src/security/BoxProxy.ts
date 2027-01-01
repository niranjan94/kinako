import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as KeyedLock from "@t3tools/shared/KeyedLock";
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
// Written only after the CA is minted and trusted, so a live tmux session without it is a half-done
// start, not a ready proxy. Lifecycle calls are serialized per container by a lock.
const PROXY_READY = `${PROXY_CONFDIR}/.ready`;
const PROXY_READ_ADDON = "/app/proxy_read_addon.py";

const EXEC_TIMEOUT = Duration.seconds(30);
const READ_TIMEOUT = Duration.seconds(45);
const CA_WAIT_TIMEOUT = Duration.seconds(20);
const POLL_INTERVAL = Duration.millis(250);
// A safety cap well above the most a bounded read can produce: at most 200 rows (the `limit` max)
// of a URL-capped addon line, so the newest `tail` rows are never dropped by the cap.
const READ_MAX_BYTES = 2 * 1024 * 1024;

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
  const lock = yield* KeyedLock.make<string>();

  // No user input reaches these scripts; they interpolate only module constants.
  const sh = (handle: BoxHandle, script: string, timeout?: Duration.Input) =>
    boxes.exec(handle, ["bash", "-c", script], { timeout: timeout ?? EXEC_TIMEOUT });

  const isSessionAlive = (handle: BoxHandle) =>
    boxes
      .exec(handle, ["tmux", "has-session", "-t", PROXY_SESSION], { timeout: EXEC_TIMEOUT })
      .pipe(Effect.map((result) => result.code === 0));

  // Ready means the session is alive AND the post-trust marker exists, so a start still minting or
  // trusting the CA is not reported as running.
  const isReady = (handle: BoxHandle) =>
    sh(handle, `tmux has-session -t ${PROXY_SESSION} 2>/dev/null && test -f ${PROXY_READY}`).pipe(
      Effect.map((result) => result.code === 0),
    );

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

  // The CA file persists in the confdir, so its presence alone does not prove this mitmdump is alive
  // (a fresh one can exit when its port is occupied). Confirm the proxy is actually listening.
  const waitForListener = Effect.fn("BoxProxy.waitForListener")(function* (handle: BoxHandle) {
    const start = yield* Clock.currentTimeMillis;
    while (true) {
      const probe = yield* sh(
        handle,
        `ss -ltnH "sport = :${PROXY_LISTEN_PORT}" 2>/dev/null | grep -q 127.0.0.1 && echo up || echo down`,
      );
      if (probe.stdout.trim() === "up") return;
      if ((yield* Clock.currentTimeMillis) - start >= Duration.toMillis(CA_WAIT_TIMEOUT))
        return yield* new BoxProxyError({ detail: "the proxy did not start listening in time." });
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

  const clearSession = (handle: BoxHandle) =>
    killSession(handle).pipe(
      Effect.andThen(sh(handle, `rm -f ${PROXY_READY}`).pipe(Effect.ignore)),
    );

  const start: BoxProxyShape["start"] = Effect.fn("BoxProxy.start")(function* (handle) {
    // Serialize per container so a concurrent start cannot race bring-up or observe a half-started
    // proxy. A live session without the ready marker is a failed earlier start, so rebuild it.
    return yield* lock.withLock(
      handle.containerName,
      Effect.gen(function* () {
        if (yield* isReady(handle)) return { running: true };
        yield* clearSession(handle);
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
          yield* waitForListener(handle);
          const trusted = yield* trustCa(handle);
          if (trusted.code !== 0)
            return yield* new BoxProxyError({
              detail: `could not trust the proxy CA: ${trusted.stderr.slice(-500)}`,
            });
          // The session must still be alive now (not just the port bound), so a mitmdump that exited
          // after binding cannot be marked ready.
          if (!(yield* isSessionAlive(handle)))
            return yield* new BoxProxyError({ detail: "the proxy exited during startup." });
          // Mark ready last, so the marker proves the CA is trusted and the listener is up.
          const marked = yield* sh(handle, `touch ${PROXY_READY}`);
          if (marked.code !== 0)
            return yield* new BoxProxyError({ detail: "could not mark the proxy ready." });
        });
        // Tear the session and marker down on any failure, so a retry starts clean rather than
        // reusing an untrusted proxy.
        yield* bringUp.pipe(Effect.onError(() => clearSession(handle)));
        return { running: true };
      }),
    );
  });

  const status: BoxProxyShape["status"] = (handle) =>
    isReady(handle).pipe(Effect.map((running) => ({ running })));

  const stop: BoxProxyShape["stop"] = Effect.fn("BoxProxy.stop")(function* (handle) {
    return yield* lock.withLock(
      handle.containerName,
      Effect.gen(function* () {
        yield* clearSession(handle);
        if (yield* isSessionAlive(handle))
          return yield* new BoxProxyError({ detail: "the proxy could not be stopped." });
        return { running: false };
      }),
    );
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
