import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_thread_findings (
      thread_id TEXT NOT NULL,
      finding_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (thread_id, finding_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_projection_thread_findings_thread
      ON projection_thread_findings(thread_id, ordinal, finding_id)
  `;
});
