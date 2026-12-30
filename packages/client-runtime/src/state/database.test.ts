import { expect, it, vi } from "@effect/vitest";
import { DatabaseConnectionId, type DatabaseConnection } from "@t3tools/contracts/database";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  databaseGlobalCoverage,
  databaseGlobalDraft,
  fanOutDatabaseOperation,
} from "./database.ts";
import { createDatabaseBrowser } from "./databaseBrowser.ts";

const first = EnvironmentId.make("first");
const second = EnvironmentId.make("second");
const offline = EnvironmentId.make("offline");
const connection = (updatedAt: string): DatabaseConnection => ({
  id: DatabaseConnectionId.make("shared"),
  name: "Hosted",
  level: "global",
  projectId: null,
  target: {
    engine: "postgres",
    host: "db.example.com",
    port: 5432,
    database: "app",
    user: "reader",
    sslMode: "require",
  },
  readOnly: true,
  hasPassword: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt,
});

it("shows missing and older global copies without hiding distinct environments", () => {
  const older = connection("2026-01-01T00:00:00.000Z");
  const newest = connection("2026-02-01T00:00:00.000Z");
  const result = databaseGlobalCoverage(
    [
      { environmentId: first, connection: older },
      { environmentId: second, connection: newest },
    ],
    [first, second, offline],
  );
  expect(result).toHaveLength(1);
  expect(result[0]?.connection).toEqual(newest);
  expect(result[0]?.missing).toEqual([offline]);
  expect(result[0]?.older.map((copy) => copy.environmentId)).toEqual([first]);
});

it("retains successful global saves while reporting individual failures with the same revision", async () => {
  const input = databaseGlobalDraft(
    {
      name: "Hosted",
      level: "global",
      target: connection("").target,
      readOnly: true,
      password: "new-password",
    },
    DatabaseConnectionId.make("linked"),
    "2026-03-01T00:00:00.000Z",
  );
  const saved = new Map<EnvironmentId, typeof input>();
  const results = await fanOutDatabaseOperation([first, second, offline], async (environmentId) => {
    if (environmentId === offline) throw new Error("Disconnected");
    saved.set(environmentId, input);
    return input.id;
  });
  expect([...saved.values()].map((draft) => [draft.id, draft.updatedAt])).toEqual([
    ["linked", input.updatedAt],
    ["linked", input.updatedAt],
  ]);
  expect(results.map((result) => [result.environmentId, result.ok])).toEqual([
    [first, true],
    [second, true],
    [offline, false],
  ]);
});

it("releases the previous query before running another, and a query that outlives the screen", async () => {
  const calls: string[] = [];
  let finish: () => void = () => {};
  const command = (name: string, value: unknown) => ({
    label: name,
    run: (_registry: unknown, { input }: { input: { queryId?: string } }) =>
      Effect.promise(async () => {
        calls.push(`${name}:${input.queryId ?? ""}`);
        if (input.queryId === "query-2" && name === "execute") {
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        }
        return value;
      }),
  });
  const rows = { kind: "rows", columns: [], rows: [], hasMore: true, durationMs: 1 };
  const state = {
    introspect: command("introspect", { kind: "schemas", schemas: [] }),
    execute: command("execute", rows),
    closeQuery: command("close", undefined),
  } as unknown as Parameters<typeof createDatabaseBrowser>[0];
  let id = 0;
  const registry = AtomRegistry.make();
  const browser = createDatabaseBrowser(
    state,
    registry,
    { environmentId: first, projectId: ProjectId.make("project") },
    () => `query-${(id += 1)}`,
  );
  const unmount = browser.mount();
  await browser.open(connection("2026-01-01T00:00:00.000Z"));
  await browser.execute("SELECT 1");
  expect(registry.get(browser.view).result).toEqual(rows);
  const running = browser.execute("SELECT 2");
  // Busy: a second statement must not start on the same connection.
  await browser.execute("SELECT 3");
  await vi.waitFor(() => expect(calls.at(-1)).toBe("execute:query-2"));
  unmount();
  finish();
  await running;
  expect(calls.slice(0, 4)).toEqual([
    "introspect:",
    "execute:query-1",
    "close:query-1",
    "execute:query-2",
  ]);
  expect(calls.slice(4)).toContain("close:query-2");
  expect(calls).not.toContain("execute:query-3");

  // Leaving while the previous query is still being released starts nothing new.
  const remount = browser.mount();
  await browser.execute("SELECT 4");
  const abandoned = browser.execute("SELECT 5");
  remount();
  await abandoned;
  expect(calls).toContain("execute:query-3");
  expect(calls).not.toContain("execute:query-4");
});
