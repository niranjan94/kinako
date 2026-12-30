import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";

import { BoxManager, type BoxHandle, type BoxUnavailableError } from "./BoxManager.ts";

/**
 * Terminal semantics for a security box, ported from Strix's tmux terminal manager
 * (github.com/usestrix/strix, Apache-2.0). Each terminal is a detached tmux session inside the box;
 * a shell prompt sentinel marks command completion and carries the exit code, and output is diffed
 * against the previous capture so a call returns only what is new.
 */

const PROMPT_SENTINEL = "[KINAKO_$?]$ ";
// Matches the empty sentinel prompt tmux shows once a command finishes; the group is the exit code.
const COMPLETION_RE = /\[KINAKO_(\d+)\]\$ $/;
const PROMPT_LINE_RE = /^\[KINAKO_\d+\]\$ ?.*$/;

const POLL_INTERVAL = Duration.millis(250);
const DEFAULT_RUN_TIMEOUT = Duration.seconds(30);
const SETUP_TIMEOUT = Duration.seconds(15);

export class BoxTerminalError extends Schema.TaggedError<BoxTerminalError>()("BoxTerminalError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export type TerminalFailure = BoxUnavailableError | BoxTerminalError;

export interface TerminalResult {
  readonly terminalId: string;
  /** Output produced since the previous interaction with this terminal. */
  readonly output: string;
  /** Exit code of the finished command, or null while a command is still running. */
  readonly exitCode: number | null;
  readonly running: boolean;
}

export interface BoxTerminalsShape {
  readonly newTerminal: (
    handle: BoxHandle,
    input: { readonly terminalId?: string | undefined },
  ) => Effect.Effect<TerminalResult, TerminalFailure>;
  readonly run: (
    handle: BoxHandle,
    input: {
      readonly terminalId?: string | undefined;
      readonly command: string;
      readonly timeout?: Duration.Input | undefined;
    },
  ) => Effect.Effect<TerminalResult, TerminalFailure>;
  readonly sendInput: (
    handle: BoxHandle,
    input: {
      readonly terminalId: string;
      readonly inputs: ReadonlyArray<string>;
      readonly timeout?: Duration.Input | undefined;
    },
  ) => Effect.Effect<TerminalResult, TerminalFailure>;
  readonly wait: (
    handle: BoxHandle,
    input: { readonly terminalId: string; readonly seconds: number },
  ) => Effect.Effect<TerminalResult, TerminalFailure>;
  readonly list: (handle: BoxHandle) => Effect.Effect<ReadonlyArray<string>, TerminalFailure>;
  readonly close: (
    handle: BoxHandle,
    input: { readonly terminalId: string },
  ) => Effect.Effect<void, TerminalFailure>;
}

export class BoxTerminals extends Context.Service<BoxTerminals, BoxTerminalsShape>()(
  "t3/security/BoxTerminals",
) {}

const TERMINAL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const validateTerminalId = (
  terminalId: string | undefined,
): Effect.Effect<string, BoxTerminalError> => {
  const id = terminalId ?? "main";
  return TERMINAL_ID_RE.test(id)
    ? Effect.succeed(id)
    : Effect.fail(
        new BoxTerminalError({
          detail: `Invalid terminal id '${id}'. Use letters, digits, '-' and '_' (max 64 chars).`,
        }),
      );
};

/** Whether `capture` ends with an empty sentinel prompt, and the exit code it carries. */
export const parseCompletion = (
  capture: string,
): { readonly done: boolean; readonly exitCode: number | null } => {
  const trimmed = capture.replace(/[ \t]+$/g, "").trimEnd();
  const match = COMPLETION_RE.exec(`${trimmed} `);
  return match === null
    ? { done: false, exitCode: null }
    : { done: true, exitCode: Number(match[1]) };
};

/** The suffix of `current` beyond the common prefix it shares with `previous`. */
export const newOutputSince = (previous: string, current: string): string => {
  let shared = 0;
  const limit = Math.min(previous.length, current.length);
  while (shared < limit && previous[shared] === current[shared]) shared += 1;
  return current.slice(shared);
};

/** Drops a trailing sentinel prompt line and the echoed command line, leaving command output. */
export const cleanOutput = (output: string): string => {
  const lines = output.split("\n");
  while (lines.length > 0 && PROMPT_LINE_RE.test(lines[lines.length - 1]!.trimEnd())) lines.pop();
  return lines.join("\n").trim();
};

/** Translates a key token to tmux `send-keys` arguments. A `literal:` prefix sends the rest verbatim. */
export const translateKey = (
  token: string,
): { readonly literal: boolean; readonly value: string } =>
  token.startsWith("literal:")
    ? { literal: true, value: token.slice("literal:".length) }
    : { literal: false, value: token };

const make = Effect.gen(function* () {
  const boxes = yield* BoxManager;
  // Last pane capture per container+terminal, so each call returns only newly produced output.
  const cursors = yield* SynchronizedRef.make<ReadonlyMap<string, string>>(new Map());

  const cursorKey = (handle: BoxHandle, terminalId: string) =>
    `${handle.containerName}\0${terminalId}`;

  const getCursor = (handle: BoxHandle, terminalId: string) =>
    SynchronizedRef.get(cursors).pipe(
      Effect.map((map) => map.get(cursorKey(handle, terminalId)) ?? ""),
    );

  const setCursor = (handle: BoxHandle, terminalId: string, capture: string) =>
    SynchronizedRef.update(cursors, (map) => {
      const next = new Map(map);
      next.set(cursorKey(handle, terminalId), capture);
      return next;
    });

  const clearCursor = (handle: BoxHandle, terminalId: string) =>
    SynchronizedRef.update(cursors, (map) => {
      const next = new Map(map);
      next.delete(cursorKey(handle, terminalId));
      return next;
    });

  const tmux = (handle: BoxHandle, args: ReadonlyArray<string>, timeout?: Duration.Input) =>
    boxes.exec(handle, ["tmux", ...args], { timeout: timeout ?? SETUP_TIMEOUT });

  const hasSession = (handle: BoxHandle, terminalId: string) =>
    tmux(handle, ["has-session", "-t", terminalId]).pipe(Effect.map((r) => r.code === 0));

  const capture = (handle: BoxHandle, terminalId: string) =>
    tmux(handle, ["capture-pane", "-t", terminalId, "-J", "-p", "-S", "-"]).pipe(
      Effect.map((r) => r.stdout),
    );

  const settle = Effect.fn("BoxTerminals.settle")(function* (
    handle: BoxHandle,
    terminalId: string,
    timeoutMs: number,
  ) {
    const start = yield* Clock.currentTimeMillis;
    while (true) {
      const cap = yield* capture(handle, terminalId);
      if (parseCompletion(cap).done) return cap;
      if ((yield* Clock.currentTimeMillis) - start >= timeoutMs) return cap;
      yield* Effect.sleep(POLL_INTERVAL);
    }
  });

  const ensureSession = Effect.fn("BoxTerminals.ensureSession")(function* (
    handle: BoxHandle,
    terminalId: string,
  ) {
    if (yield* hasSession(handle, terminalId)) return;
    yield* tmux(handle, [
      "new-session",
      "-d",
      "-s",
      terminalId,
      "-x",
      "200",
      "-y",
      "50",
      "-c",
      "/workspace",
    ]);
    yield* tmux(handle, ["set-option", "-t", terminalId, "history-limit", "10000"]);
    // Install the sentinel prompt, then clear so the first baseline capture is empty.
    yield* tmux(handle, ["send-keys", "-t", terminalId, "-l", `export PS1='${PROMPT_SENTINEL}'`]);
    yield* tmux(handle, ["send-keys", "-t", terminalId, "Enter"]);
    yield* tmux(handle, ["send-keys", "-t", terminalId, "-l", "clear"]);
    yield* tmux(handle, ["send-keys", "-t", terminalId, "Enter"]);
    yield* settle(handle, terminalId, Duration.toMillis(SETUP_TIMEOUT));
  });

  const resultFrom = (
    handle: BoxHandle,
    terminalId: string,
    before: string,
    after: string,
    exitCode: number | null,
    running: boolean,
  ) =>
    setCursor(handle, terminalId, after).pipe(
      Effect.as({
        terminalId,
        output: cleanOutput(newOutputSince(before, after)),
        exitCode,
        running,
      } satisfies TerminalResult),
    );

  const poll = Effect.fn("BoxTerminals.poll")(function* (
    handle: BoxHandle,
    terminalId: string,
    before: string,
    timeoutMs: number,
  ) {
    const start = yield* Clock.currentTimeMillis;
    while (true) {
      const cap = yield* capture(handle, terminalId);
      const parsed = parseCompletion(cap);
      if (parsed.done && cap !== before)
        return yield* resultFrom(handle, terminalId, before, cap, parsed.exitCode, false);
      if ((yield* Clock.currentTimeMillis) - start >= timeoutMs)
        return yield* resultFrom(handle, terminalId, before, cap, null, true);
      yield* Effect.sleep(POLL_INTERVAL);
    }
  });

  const newTerminal: BoxTerminalsShape["newTerminal"] = Effect.fn("BoxTerminals.newTerminal")(
    function* (handle, input) {
      const terminalId = yield* validateTerminalId(input.terminalId);
      yield* ensureSession(handle, terminalId);
      const cap = yield* capture(handle, terminalId);
      return yield* resultFrom(handle, terminalId, cap, cap, 0, false);
    },
  );

  const run: BoxTerminalsShape["run"] = Effect.fn("BoxTerminals.run")(function* (handle, input) {
    const terminalId = yield* validateTerminalId(input.terminalId);
    yield* ensureSession(handle, terminalId);
    const before = yield* capture(handle, terminalId);
    yield* tmux(handle, ["send-keys", "-t", terminalId, "-l", input.command]);
    yield* tmux(handle, ["send-keys", "-t", terminalId, "Enter"]);
    return yield* poll(
      handle,
      terminalId,
      before,
      Duration.toMillis(input.timeout ?? DEFAULT_RUN_TIMEOUT),
    );
  });

  const sendInput: BoxTerminalsShape["sendInput"] = Effect.fn("BoxTerminals.sendInput")(
    function* (handle, input) {
      const terminalId = yield* validateTerminalId(input.terminalId);
      if (!(yield* hasSession(handle, terminalId)))
        return yield* new BoxTerminalError({ detail: `Terminal '${terminalId}' is not open.` });
      const before = yield* capture(handle, terminalId);
      for (const token of input.inputs) {
        const key = translateKey(token);
        yield* tmux(handle, [
          "send-keys",
          "-t",
          terminalId,
          ...(key.literal ? ["-l"] : []),
          key.value,
        ]);
      }
      return yield* poll(
        handle,
        terminalId,
        before,
        Duration.toMillis(input.timeout ?? DEFAULT_RUN_TIMEOUT),
      );
    },
  );

  const wait: BoxTerminalsShape["wait"] = Effect.fn("BoxTerminals.wait")(function* (handle, input) {
    const terminalId = yield* validateTerminalId(input.terminalId);
    if (!(yield* hasSession(handle, terminalId)))
      return yield* new BoxTerminalError({ detail: `Terminal '${terminalId}' is not open.` });
    const before = yield* getCursor(handle, terminalId);
    return yield* poll(handle, terminalId, before, Math.max(0, input.seconds) * 1000);
  });

  const list: BoxTerminalsShape["list"] = (handle) =>
    tmux(handle, ["list-sessions", "-F", "#{session_name}"]).pipe(
      Effect.map((r) =>
        r.code !== 0
          ? []
          : r.stdout
              .split("\n")
              .map((line) => line.trim())
              .filter((line) => line.length > 0),
      ),
    );

  const close: BoxTerminalsShape["close"] = Effect.fn("BoxTerminals.close")(
    function* (handle, input) {
      const terminalId = yield* validateTerminalId(input.terminalId);
      yield* tmux(handle, ["kill-session", "-t", terminalId]).pipe(Effect.ignore);
      yield* clearCursor(handle, terminalId);
    },
  );

  return { newTerminal, run, sendInput, wait, list, close } satisfies BoxTerminalsShape;
});

export const layer = Layer.effect(BoxTerminals, make);
