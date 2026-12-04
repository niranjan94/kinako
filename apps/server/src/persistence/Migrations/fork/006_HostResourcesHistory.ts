import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS host_resources_history (
      sampled_at INTEGER PRIMARY KEY NOT NULL,
      covers_from INTEGER NOT NULL,
      cpu_used REAL,
      memory_used REAL NOT NULL,
      disk_used REAL
    )
  `;
});
