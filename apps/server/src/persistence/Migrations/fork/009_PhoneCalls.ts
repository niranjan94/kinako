import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS phone_calls (
      call_id TEXT PRIMARY KEY NOT NULL,
      state TEXT NOT NULL,
      cause_key TEXT UNIQUE,
      record_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_phone_calls_open ON phone_calls(state) WHERE state <> 'ended'
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_phone_calls_allowed_idx
    ON orchestration_v2_projection_threads(thread_id)
    WHERE deleted_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN
        json_extract(payload_json, '$.phoneCalls.allowed') = 1
        ELSE 0 END
  `;
});
