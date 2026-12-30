import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BoxManager, type BoxManagerShape } from "./BoxManager.ts";
import type { ProcessRunOutput } from "../processRunner.ts";
import {
  BoxTerminals,
  cleanOutput,
  layer as boxTerminalsLayer,
  newOutputSince,
  parseCompletion,
  translateKey,
} from "./BoxTerminals.ts";

it("detects completion and the exit code from the sentinel prompt", () => {
  expect(parseCompletion("[KINAKO_0]$ ")).toEqual({ done: true, exitCode: 0 });
  expect(parseCompletion("output\n[KINAKO_7]$ ")).toEqual({ done: true, exitCode: 7 });
  // A command still running leaves the prompt line with text after it, not an empty prompt.
  expect(parseCompletion("[KINAKO_0]$ sleep 5")).toEqual({ done: false, exitCode: null });
  expect(parseCompletion("partial output with no prompt")).toEqual({ done: false, exitCode: null });
});

it("returns only output produced since the previous capture", () => {
  expect(newOutputSince("[KINAKO_0]$ ", "[KINAKO_0]$ ls\nfile\n[KINAKO_0]$ ")).toBe(
    "ls\nfile\n[KINAKO_0]$ ",
  );
  expect(cleanOutput("ls\nfile\n[KINAKO_0]$ ")).toBe("ls\nfile");
});

it("sends a literal: token verbatim and other tokens as key names", () => {
  expect(translateKey("C-c")).toEqual({ literal: false, value: "C-c" });
  expect(translateKey("literal:yes")).toEqual({ literal: true, value: "yes" });
});

const output = (over: Partial<ProcessRunOutput>): ProcessRunOutput => ({
  stdout: "",
  stderr: "",
  code: 0 as ProcessRunOutput["code"],
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
  ...over,
});

const fakeBox = (captures: ReadonlyArray<string>): BoxManagerShape => {
  let index = 0;
  const exec: BoxManagerShape["exec"] = (_handle, argv) => {
    if (argv[1] === "has-session") return Effect.succeed(output({}));
    if (argv[1] === "capture-pane") {
      const stdout = captures[Math.min(index, captures.length - 1)] ?? "";
      index += 1;
      return Effect.succeed(output({ stdout }));
    }
    if (argv[1] === "list-sessions") return Effect.succeed(output({ stdout: "main\n" }));
    return Effect.succeed(output({}));
  };
  return { exec, ensureBox: () => Effect.die("unused") };
};

const withFake = (captures: ReadonlyArray<string>) =>
  boxTerminalsLayer.pipe(Layer.provide(Layer.succeed(BoxManager, fakeBox(captures))));

const handle = { containerName: "box" };

it.effect("runs a command and reports its output and exit code", () =>
  Effect.gen(function* () {
    const terminals = yield* BoxTerminals;
    const result = yield* terminals.run(handle, { command: "id" });
    expect(result.running).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("uid=1000");
  }).pipe(
    Effect.provide(withFake(["[KINAKO_0]$ ", "[KINAKO_0]$ id\nuid=1000(pentester)\n[KINAKO_0]$ "])),
  ),
);

it.effect("marks a command still running when it does not finish within the wait window", () =>
  Effect.gen(function* () {
    const terminals = yield* BoxTerminals;
    const result = yield* terminals.wait(handle, { terminalId: "main", seconds: 0 });
    expect(result.running).toBe(true);
    expect(result.exitCode).toBeNull();
  }).pipe(Effect.provide(withFake(["[KINAKO_0]$ sleep 30"]))),
);
