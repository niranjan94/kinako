import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type DatabaseCell,
  type DatabaseConnection,
  type DatabaseExecuteResult,
  type DatabaseIntrospectResult,
  type DatabaseIntrospectScope,
  DatabaseQueryId,
} from "@t3tools/contracts/database";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import { type createDatabaseState, releaseDatabaseResources } from "./database.ts";
import { type AtomCommandResult, runAtomCommand, squashAtomCommandFailure } from "./runtime.ts";

const LEVEL_LABELS = {
  project: msg("This project"),
  environment: msg("This environment"),
  global: msg("All environments"),
} as const;

export interface DatabaseBrowserView {
  /** The connections revision last read from the server. */
  readonly listedRevision: number | null;
  readonly connection: DatabaseConnection | null;
  readonly databaseName: string | undefined;
  readonly scope: DatabaseIntrospectScope;
  readonly metadata: DatabaseIntrospectResult | null;
  readonly result: DatabaseExecuteResult | null;
  readonly tablePage: {
    readonly schema: string;
    readonly object: string;
    readonly offset: number;
    readonly after: readonly (string | number | boolean | null)[] | null;
  } | null;
  readonly busy: boolean;
  readonly error: string | null;
}

const INITIAL_VIEW: DatabaseBrowserView = {
  listedRevision: null,
  connection: null,
  databaseName: undefined,
  scope: { kind: "schemas" },
  metadata: null,
  result: null,
  tablePage: null,
  busy: false,
  error: null,
};

function unwrap<A, E>(result: AtomCommandResult<A, E>): A {
  if (AsyncResult.isSuccess(result)) return result.value;
  const error = squashAtomCommandFailure(result);
  throw error instanceof Error ? error : new Error(String(error));
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether a connection opens on its server's databases instead of one database's schemas. */
const selectsDatabase = (connection: DatabaseConnection | null) =>
  connection?.target.engine === "postgres" && connection.target.databaseSelection !== undefined;

/** The mobile clients' read-only database screen: one connection, its metadata and one result. */
export function createDatabaseBrowser<R, ER>(
  state: ReturnType<typeof createDatabaseState<R, ER>>,
  registry: AtomRegistry.AtomRegistry,
  target: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  newQueryId: () => string,
) {
  const { environmentId, projectId } = target;
  const view = Atom.make(INITIAL_VIEW);
  let current = INITIAL_VIEW;
  let mounted = false;
  let running = false;
  let queryId: DatabaseQueryId | undefined;

  const patch = (next: Partial<DatabaseBrowserView>) => {
    if (!mounted) return;
    current = { ...current, ...next };
    registry.set(view, current);
  };
  const run = async (operation: () => Promise<void>) => {
    if (running) return;
    running = true;
    patch({ busy: true, error: null });
    try {
      await operation();
    } catch (error) {
      patch({ error: errorMessage(error) });
    } finally {
      running = false;
      patch({ busy: false });
    }
  };
  const closeQuery = async () => {
    const closing = queryId;
    queryId = undefined;
    if (closing) await releaseDatabaseResources(state, registry, target, { queryId: closing });
  };
  const connectionInput = (connection: DatabaseConnection) => ({
    projectId,
    connectionId: connection.id,
    ...(current.databaseName !== undefined ? { database: current.databaseName } : {}),
  });

  const describe = (scope: DatabaseIntrospectScope, database = current.databaseName) =>
    run(async () => {
      const { connection } = current;
      if (connection === null) return;
      if (scope.kind === "databases") {
        patch({ scope, metadata: null, databaseName: undefined, result: null, tablePage: null });
        await closeQuery();
        if (!mounted) return;
      } else patch({ scope, metadata: null, databaseName: database });
      const metadata = unwrap(
        await runAtomCommand(registry, state.introspect, {
          environmentId,
          input: { ...connectionInput(connection), scope },
        }),
      );
      patch({ metadata });
    });

  const browse = (schema: string, object: string, more = false) =>
    run(async () => {
      const { connection, tablePage, result } = current;
      if (connection === null) return;
      await closeQuery();
      if (!mounted) return;
      const data = unwrap(
        await runAtomCommand(registry, state.browseTable, {
          environmentId,
          input: {
            ...connectionInput(connection),
            schema,
            object,
            offset: more ? (tablePage?.offset ?? 0) : 0,
            ...(more && tablePage?.after ? { after: tablePage.after } : {}),
          },
        }),
      );
      patch({
        tablePage: { schema, object, offset: data.nextOffset, after: data.nextAfter },
        result: {
          kind: "rows",
          rows: [...(more && result?.kind === "rows" ? result.rows : []), ...data.rows],
          columns: data.columns,
          hasMore: data.hasMore,
          durationMs: 0,
        },
      });
    });

  return {
    view,
    /** Starts the browser; the returned cleanup releases its server-side query. */
    mount() {
      mounted = true;
      return () => {
        mounted = false;
        void closeQuery();
      };
    },
    async listConnections(revision: number) {
      try {
        unwrap(
          await runAtomCommand(registry, state.listConnections, {
            environmentId,
            input: { projectId },
          }),
        );
      } catch (error) {
        patch({ error: errorMessage(error) });
      } finally {
        patch({ listedRevision: revision });
      }
    },
    async open(connection: DatabaseConnection) {
      if (running) return;
      patch({ connection, result: null, tablePage: null, databaseName: undefined });
      await describe({ kind: selectsDatabase(connection) ? "databases" : "schemas" });
    },
    showConnections() {
      if (running) return;
      void closeQuery();
      patch({ connection: null, metadata: null, result: null, tablePage: null });
    },
    describe,
    browse: (schema: string, object: string) => browse(schema, object),
    /** Runs `sql` read-only, whatever the connection allows. */
    async execute(sql: string) {
      if (!sql.trim() || current.scope.kind === "databases") return;
      await run(async () => {
        const { connection } = current;
        if (connection === null) return;
        patch({ tablePage: null });
        await closeQuery();
        if (!mounted) return;
        const id = DatabaseQueryId.make(newQueryId());
        queryId = id;
        const result = unwrap(
          await runAtomCommand(registry, state.execute, {
            environmentId,
            input: { ...connectionInput(connection), queryId: id, sql, forceReadOnly: true },
          }),
        );
        if (mounted) patch({ result });
        else await releaseDatabaseResources(state, registry, target, { queryId: id });
      });
    },
    cancel() {
      if (queryId === undefined) return;
      void runAtomCommand(registry, state.cancelQuery, {
        environmentId,
        input: { projectId, queryId },
      });
    },
    async loadMore() {
      const { tablePage } = current;
      if (tablePage !== null) {
        await browse(tablePage.schema, tablePage.object, true);
        return;
      }
      await run(async () => {
        const { result } = current;
        if (queryId === undefined || result?.kind !== "rows") return;
        const data = unwrap(
          await runAtomCommand(registry, state.fetchPage, {
            environmentId,
            input: { projectId, queryId },
          }),
        );
        patch({
          result: { ...result, rows: [...result.rows, ...data.rows], hasMore: data.hasMore },
        });
      });
    },
  };
}

export function databaseConnectionLabel(
  { name, level, readOnly }: Pick<DatabaseConnection, "name" | "level" | "readOnly">,
  resolve: M,
): string {
  return readOnly
    ? resolve(msg`${{ name }} · ${{ level: resolve(LEVEL_LABELS[level]) }} · Read-only`)
    : resolve(msg`${{ name }} · ${{ level: resolve(LEVEL_LABELS[level]) }}`);
}

/** The scope one level up from the one shown, and what to call it. */
export function databaseParentScope(
  { scope, connection }: Pick<DatabaseBrowserView, "scope" | "connection">,
  resolve: M,
): { readonly label: string; readonly scope: DatabaseIntrospectScope } | null {
  switch (scope.kind) {
    case "objects":
      return { label: resolve(msg("All schemas")), scope: { kind: "schemas" } };
    case "columns":
      return { label: scope.schema, scope: { kind: "objects", schema: scope.schema } };
    case "schemas":
      return selectsDatabase(connection)
        ? { label: resolve(msg("All databases")), scope: { kind: "databases" } }
        : null;
    default:
      return null;
  }
}

export function databaseCellText(cell: DatabaseCell, resolve: M): string {
  if (cell === null) return "NULL";
  return typeof cell === "object"
    ? resolve(msg`${{ truncated: cell.truncated }}… (${{ length: cell.length }} characters)`)
    : String(cell);
}

/** One line on how a statement went. */
export function databaseResultSummary(
  { result, tablePage }: Pick<DatabaseBrowserView, "result" | "tablePage">,
  resolve: M,
): string | null {
  switch (result?.kind) {
    case "failed":
      return resolve(
        msg`${{ detail: `${result.message}${result.code ? ` · ${result.code}` : ""}` }} · ${{ duration: result.durationMs }} ms`,
      );
    case "command":
      return result.affectedRows !== null
        ? resolve(
            msg`${{ command: result.command }} · ${plural({ count: result.affectedRows }, { one: part`${{ count: result.affectedRows }} row`, other: part`${{ count: result.affectedRows }} rows` })} · ${{ duration: result.durationMs }} ms`,
          )
        : resolve(msg`${{ command: result.command }} · ${{ duration: result.durationMs }} ms`);
    case "rows":
      return result.hasMore && tablePage === null
        ? resolve(
            msg`${{ count: result.rows.length }} rows · ${{ duration: result.durationMs }} ms · Unread results expire after 60 seconds`,
          )
        : resolve(
            msg`${{ count: result.rows.length }} rows · ${{ duration: result.durationMs }} ms`,
          );
    default:
      return null;
  }
}
