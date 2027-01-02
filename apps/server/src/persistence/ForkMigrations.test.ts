import { assert, describe, it } from "@effect/vitest";
import { OrchestrationV2AppThreadJson } from "@t3tools/contracts/orchestrationV2";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  FORK_MIGRATIONS_TABLE,
  forkMigrationManifest,
  runForkMigrations,
} from "./ForkMigrations.ts";
import { migrationManifest, runMigrations } from "./Migrations.ts";
import AdditionalDirectories from "./Migrations/fork/001_ProjectionProjectsAdditionalDirectories.ts";
import DatabaseConnections from "./Migrations/fork/002_DatabaseConnections.ts";
import ThreadGroupObjects, {
  legacyThreadGroupId,
} from "./Migrations/fork/007_ThreadGroupObjects.ts";

const ledgers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const read = (table: string) =>
    sql<{ readonly migration_id: number; readonly name: string }>`
      SELECT migration_id, name FROM ${sql(table)} ORDER BY migration_id
    `.pipe(Effect.map((rows) => rows.map((row) => [row.migration_id, row.name] as const)));
  return {
    upstream: yield* read("effect_sql_migrations"),
    fork: yield* read(FORK_MIGRATIONS_TABLE),
  };
});

const upstreamAfter = (id: number) => migrationManifest.filter(([entryId]) => entryId > id);

// The latest upstream migration when each fork migration was added: the earliest point an
// existing database can have run it. Add an entry with every new fork migration.
const firstRanAfterUpstream: Readonly<Record<number, number>> = {
  1: 62,
  2: 62,
  3: 64,
  4: 79,
  5: 98,
  6: 127,
  7: 133,
  8: 191,
  9: 192,
};

const schema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const objects = yield* sql<{ readonly type: string; readonly name: string }>`
    SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name
  `;
  const columns = yield* sql<{ readonly tableName: string; readonly columnName: string }>`
    SELECT m.name AS tableName, p.name AS columnName
    FROM sqlite_master m, pragma_table_info(m.name) p
    WHERE m.type = 'table'
    ORDER BY m.name, p.name
  `;
  return { objects, columns };
});

describe("fork migration ledger", () => {
  it.effect("keeps upstream ids in the upstream ledger and fork ids in the fork ledger", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      assert.deepStrictEqual(yield* ledgers, {
        upstream: migrationManifest,
        fork: forkMigrationManifest,
      });
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("splits a fork-era shared ledger without rerunning any migration", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // The fork-era shared ledger ended at upstream's ThreadMessageSearch (69).
      yield* runMigrations({ toMigrationInclusive: 69 });
      yield* runForkMigrations();
      yield* sql`DROP TABLE ${sql(FORK_MIGRATIONS_TABLE)}`;
      for (const [from, to] of [
        [69, 72],
        [68, 71],
        [67, 70],
        [66, 69],
        [65, 68],
        [64, 66],
        [63, 65],
      ]) {
        yield* sql`UPDATE effect_sql_migrations SET migration_id = ${to} WHERE migration_id = ${from}`;
      }
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES
          (63, 'ProjectionProjectsAdditionalDirectories'),
          (64, 'DatabaseConnections'),
          (67, 'SnoozeWakeIndex')
      `;

      assert.deepStrictEqual(yield* runMigrations(), upstreamAfter(69));
      assert.deepStrictEqual(yield* ledgers, {
        upstream: migrationManifest,
        fork: forkMigrationManifest,
      });
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("runs what a partial fork-era ledger is missing from both ledgers", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 62 });
      yield* AdditionalDirectories;
      yield* DatabaseConnections;
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES
          (63, 'ProjectionProjectsAdditionalDirectories'),
          (64, 'DatabaseConnections')
      `;

      assert.deepStrictEqual(yield* runMigrations(), upstreamAfter(62));
      assert.deepStrictEqual(yield* ledgers, {
        upstream: migrationManifest,
        fork: forkMigrationManifest,
      });
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("keeps fork schema when later upstream migrations run over it", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        forkMigrationManifest.filter(([id]) => firstRanAfterUpstream[id] === undefined),
        [],
      );
      const fresh = yield* runMigrations().pipe(
        Effect.andThen(schema),
        Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
      );
      const upgraded = yield* Effect.gen(function* () {
        for (const [id] of forkMigrationManifest) {
          yield* runMigrations({ toMigrationInclusive: firstRanAfterUpstream[id] });
          yield* runForkMigrations({ toMigrationInclusive: id });
        }
        yield* runMigrations();
        return yield* schema;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));
      assert.deepStrictEqual(upgraded, fresh);
    }),
  );
});

describe("ThreadGroupObjects", () => {
  const createdAt = "2026-09-01T00:00:00.000Z";
  const thread = (id: string, group: unknown) => ({
    id,
    projectId: "project-1",
    title: id,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    createdAt,
    updatedAt: createdAt,
    archivedAt: null,
    deletedAt: null,
    ...(group === undefined ? {} : { group }),
  });
  const decodeThread = Schema.decodeUnknownEffect(
    Schema.fromJsonString(OrchestrationV2AppThreadJson),
  );

  it.effect("turns stored group names into upstream groups that share an id per name", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: firstRanAfterUpstream[7] });
      yield* runForkMigrations({ toMigrationInclusive: 6 });
      const upstreamGroup = { id: "3f0c6d1e", name: "Billing" };
      const events = [
        ["e1", "a", "thread.group-set", thread("a", "Billing")],
        ["e2", "b", "thread.metadata-updated", thread("b", " Billing ")],
        ["e3", "c", "thread.tags-updated", thread("c", upstreamGroup)],
        ["e4", "d", "thread.metadata-updated", thread("d", null)],
      ] as const;
      for (const [eventId, threadId, eventType, payload] of events) {
        yield* sql`
          INSERT INTO orchestration_v2_events (event_id, thread_id, event_type, occurred_at, payload_json)
          VALUES (${eventId}, ${threadId}, ${eventType}, ${createdAt}, ${JSON.stringify(payload)})
        `;
      }
      for (const [threadId, group] of [
        ["a", "Billing"],
        ["e", "\tInfra"],
      ] as const) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, payload_json
          ) VALUES (
            ${threadId}, 'project-1', ${threadId}, 'codex', 'full-access', 'default',
            ${createdAt}, ${createdAt}, ${JSON.stringify(thread(threadId, group))}
          )
        `;
      }

      yield* runForkMigrations();
      const read = Effect.all({
        events: sql<{ readonly event_type: string; readonly payload_json: string }>`
          SELECT event_type, payload_json FROM orchestration_v2_events ORDER BY event_id
        `,
        threads: sql<{ readonly payload_json: string }>`
          SELECT payload_json FROM orchestration_v2_projection_threads ORDER BY thread_id
        `,
      });
      const migrated = yield* read;
      const billing = { id: legacyThreadGroupId("Billing"), name: "Billing" };
      assert.match(billing.id, /^kinako-[0-9a-f]{32}$/);
      assert.deepStrictEqual(
        migrated.events.map((row) => row.event_type),
        [
          "thread.tags-updated",
          "thread.metadata-updated",
          "thread.tags-updated",
          "thread.metadata-updated",
        ],
      );
      const groups = yield* Effect.forEach([...migrated.events, ...migrated.threads], (row) =>
        decodeThread(row.payload_json).pipe(Effect.map((decoded) => decoded.group)),
      );
      assert.deepStrictEqual(groups, [
        billing,
        billing,
        upstreamGroup,
        null,
        billing,
        { id: legacyThreadGroupId("Infra"), name: "Infra" },
      ]);

      yield* ThreadGroupObjects;
      assert.deepStrictEqual(yield* read, migrated);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
