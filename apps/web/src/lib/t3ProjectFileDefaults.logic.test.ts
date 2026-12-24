import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@t3tools/contracts/project";
import { T3_PROJECT_FILE_NAME } from "@t3tools/contracts/t3ProjectFile";
import { FORK_PROJECT_FILE_NAME } from "@t3tools/shared/forkBrand";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";

const projectFile = vi.hoisted(async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const makeQuery = () =>
    Atom.make<AsyncResult.AsyncResult<ProjectReadFileResult, never>>(AsyncResult.initial());
  return {
    query: makeQuery(),
    legacyQuery: makeQuery(),
  };
});

vi.mock("~/state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  const { query, legacyQuery } = await projectFile;
  const optimistic = Atom.make<{ data: ProjectReadFileResult } | null>(null);
  return {
    projectEnvironment: {
      readFile: ({ input }: { input: { relativePath: string } }) =>
        input.relativePath === T3_PROJECT_FILE_NAME ? legacyQuery : query,
      optimisticFile: () => optimistic,
    },
  };
});

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { peekT3ProjectFile, readT3ProjectFile } from "./t3ProjectFileDefaults";

const environmentId = EnvironmentId.make("environment-1");

function projectJson(
  contents: string,
  relativePath = FORK_PROJECT_FILE_NAME,
): ProjectReadFileResult {
  return { relativePath, contents, byteLength: contents.length, truncated: false };
}

describe("peekT3ProjectFile", () => {
  it.each([
    [
      "after a read",
      AsyncResult.success(projectJson('{"defaultThreadEnvMode":"local"}')),
      { defaultThreadEnvMode: "local" },
    ],
    [
      "while a refresh is in flight",
      AsyncResult.waiting(AsyncResult.success(projectJson('{"defaultThreadEnvMode":"local"}'))),
      undefined,
    ],
  ])("returns the cached file %s", async (_, result, expected) => {
    appAtomRegistry.set((await projectFile).query, result);
    expect(peekT3ProjectFile(environmentId, "/repo")).toEqual(expected);
  });
});

describe("readT3ProjectFile", () => {
  const cached = projectJson('{"defaultThreadEnvMode":"worktree"}');
  const missing = { ...projectJson(""), exists: false };

  it.each([
    [missing, { defaultThreadEnvMode: "local" }],
    [projectJson("{"), null],
    [cached, { defaultThreadEnvMode: "worktree" }],
  ])(
    "uses the legacy file only when the primary file is missing (%j)",
    async (current, expected) => {
      const { query, legacyQuery } = await projectFile;
      appAtomRegistry.set(query, AsyncResult.success(current));
      appAtomRegistry.set(
        legacyQuery,
        AsyncResult.success(projectJson('{"defaultThreadEnvMode":"local"}', T3_PROJECT_FILE_NAME)),
      );
      expect(peekT3ProjectFile(environmentId, "/repo")).toEqual(expected);
      await expect(readT3ProjectFile(environmentId, "/repo")).resolves.toEqual(expected);
    },
  );

  it.each([
    ["takes a refresh that finds no file", AsyncResult.success(missing), null],
    [
      "keeps the last file when a refresh fails",
      AsyncResult.failure<ProjectReadFileResult, never>(Cause.die("read failed"), {
        previousSuccess: Option.some(AsyncResult.success(cached)),
      }),
      { defaultThreadEnvMode: "worktree" },
    ],
  ])("%s", async (_, settled, expected) => {
    const { query, legacyQuery } = await projectFile;
    appAtomRegistry.set(
      legacyQuery,
      AsyncResult.success({ ...missing, relativePath: T3_PROJECT_FILE_NAME }),
    );
    appAtomRegistry.set(query, AsyncResult.waiting(AsyncResult.success(cached)));
    const read = readT3ProjectFile(environmentId, "/repo");
    appAtomRegistry.set(query, settled);
    await expect(read).resolves.toEqual(expected);
  });
});
