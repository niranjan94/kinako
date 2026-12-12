// oxlint-disable effecttsgo/node-builtin-import -- Group ids are a synchronous hash of the old group name inside a SQL row mapper.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Older Kinako builds stored a thread's group as its name. Upstream joins groups by id, so the
// id is derived from the name: same-named groups, also on other machines, stay one group.
export const legacyThreadGroupId = (name: string) =>
  `kinako-${NodeCrypto.createHash("sha256").update(name).digest("hex").slice(0, 32)}`;

const legacyThreadGroup = (stored: string) => {
  const name = stored
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return name === "" ? null : { id: legacyThreadGroupId(name), name };
};

const TABLES = ["orchestration_v2_events", "orchestration_v2_projection_threads"] as const;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE orchestration_v2_events SET event_type = 'thread.tags-updated'
    WHERE event_type = 'thread.group-set'
  `;
  for (const table of TABLES) {
    const textGroup = sql`
      payload_json LIKE '%"group"%'
      AND json_valid(payload_json)
      AND json_type(payload_json, '$.group') = 'text'
    `;
    const stored = yield* sql<{ readonly name: string }>`
      SELECT DISTINCT json_extract(payload_json, '$.group') AS name
      FROM ${sql(table)} WHERE ${textGroup}
    `;
    for (const { name } of stored) {
      const group = legacyThreadGroup(name);
      const replacement =
        group === null
          ? sql`json_remove(payload_json, '$.group')`
          : sql`json_set(payload_json, '$.group', json_object('id', ${group.id}, 'name', ${group.name}))`;
      yield* sql`
        UPDATE ${sql(table)} SET payload_json = ${replacement}
        WHERE ${textGroup} AND json_extract(payload_json, '$.group') = ${name}
      `;
    }
  }
});
