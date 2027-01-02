import { RuntimeRequestId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  PhoneCallCause,
  PhoneCallFields,
  VoiceAgentId,
  VoiceAgentVariableValue,
  VoiceProviderId,
  type PhoneCall,
} from "@t3tools/contracts/phoneCalls";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

/** What the call settles, which decides where the user's answer goes. */
const PhoneCallSubject = Schema.Union([
  /** The agent waits for it in its tool call. */
  Schema.Struct({ type: Schema.Literal("agent") }),
  Schema.Struct({ type: Schema.Literal("question"), requestId: RuntimeRequestId }),
  Schema.Struct({ type: Schema.Literal("approval"), requestId: RuntimeRequestId }),
  Schema.Struct({ type: Schema.Literal("run"), runId: RunId }),
  /** Sent to the thread as the user's next message. */
  Schema.Struct({ type: Schema.Literal("message") }),
  Schema.Struct({ type: Schema.Literal("test") }),
]);
export type PhoneCallSubject = typeof PhoneCallSubject.Type;

export const StoredPhoneCall = Schema.Struct({
  ...PhoneCallFields,
  cause: PhoneCallCause,
  threadId: Schema.NullOr(ThreadId),
  subject: PhoneCallSubject,
  /** Set for calls a trigger places, so each wait or run rings once. */
  causeKey: Schema.NullOr(Schema.String),
  agentId: VoiceAgentId,
  reason: Schema.String,
  variables: Schema.Record(Schema.String, VoiceAgentVariableValue),
  providerId: Schema.optionalKey(VoiceProviderId),
  providerCallId: Schema.optionalKey(Schema.String),
  lookupTokenHash: Schema.optionalKey(Schema.String),
  lookupCount: Schema.Number,
  /** Epoch milliseconds. */
  startedAt: Schema.optionalKey(Schema.Number),
  hungUpAt: Schema.optionalKey(Schema.Number),
  /** What the call answers, kept so that sending it again sends the same. Null leaves it open. */
  answers: Schema.optionalKey(
    Schema.NullOr(
      Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])),
    ),
  ),
  cancelRequested: Schema.optionalKey(Schema.Boolean),
});
export type StoredPhoneCall = typeof StoredPhoneCall.Type;

const StoredPhoneCallJson = Schema.fromJsonString(StoredPhoneCall);
const decode = Schema.decodeUnknownEffect(StoredPhoneCallJson);
const encode = Schema.encodeEffect(StoredPhoneCallJson);

export function phoneCallView(call: StoredPhoneCall): PhoneCall {
  return Object.fromEntries(
    Object.keys(PhoneCallFields).flatMap((key) => {
      const value = call[key as keyof PhoneCall];
      return value === undefined ? [] : [[key, value]];
    }),
  ) as unknown as PhoneCall;
}

/** Calls live here, not in memory, so a restart during one neither loses it nor rings again. */
export class PhoneCallStore extends Context.Service<
  PhoneCallStore,
  {
    readonly save: (call: StoredPhoneCall) => Effect.Effect<void>;
    /**
     * Changes the call as it is now, so a lookup, a poll and a cancel cannot undo each other.
     * Returns what was saved, or undefined when there is no call or `change` declined.
     */
    readonly update: (
      id: string,
      change: (current: StoredPhoneCall) => StoredPhoneCall | undefined,
    ) => Effect.Effect<StoredPhoneCall | undefined>;
    readonly get: (id: string) => Effect.Effect<StoredPhoneCall | undefined>;
    readonly listOpen: Effect.Effect<ReadonlyArray<StoredPhoneCall>>;
    readonly hasCause: (causeKey: string) => Effect.Effect<boolean>;
    readonly listAllowedThreads: Effect.Effect<ReadonlyArray<ThreadId>>;
  }
>()("t3/phoneCalls/PhoneCallStore") {}

export const layer = Layer.effect(
  PhoneCallStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const read = (row: { readonly record_json: string }) => decode(row.record_json);
    const changing = Semaphore.makeUnsafe(1);
    const save = Effect.fn("PhoneCallStore.save")(function* (call: StoredPhoneCall) {
      const record = yield* encode(call);
      yield* sql`
        INSERT INTO phone_calls (call_id, state, cause_key, record_json)
        VALUES (${call.callId}, ${call.state}, ${call.causeKey}, ${record})
        ON CONFLICT (call_id) DO UPDATE SET
          state = excluded.state, record_json = excluded.record_json
      `;
    }, Effect.orDie);
    const get = Effect.fn("PhoneCallStore.get")(function* (id: string) {
      const rows = yield* sql<{ readonly record_json: string }>`
        SELECT record_json FROM phone_calls WHERE call_id = ${id}
      `;
      return rows[0] === undefined ? undefined : yield* read(rows[0]);
    }, Effect.orDie);
    return PhoneCallStore.of({
      save,
      get,
      update: Effect.fn("PhoneCallStore.update")(function* (id, change) {
        const current = yield* get(id);
        const next = current === undefined ? undefined : change(current);
        if (next !== undefined) yield* save(next);
        return next;
      }, changing.withPermits(1)),
      listOpen: sql<{ readonly record_json: string }>`
        SELECT record_json FROM phone_calls WHERE state <> 'ended'
      `.pipe(
        Effect.flatMap((rows) => Effect.forEach(rows, read)),
        Effect.orDie,
      ),
      hasCause: Effect.fn("PhoneCallStore.hasCause")(function* (causeKey) {
        const rows = yield* sql`SELECT 1 FROM phone_calls WHERE cause_key = ${causeKey}`;
        return rows.length > 0;
      }, Effect.orDie),
      listAllowedThreads: sql<{ readonly thread_id: string }>`
        SELECT thread_id FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL
          AND CASE WHEN json_valid(payload_json) THEN
            json_extract(payload_json, '$.phoneCalls.allowed') = 1
            ELSE 0 END
          AND json_extract(payload_json, '$.archivedAt') IS NULL
      `.pipe(
        Effect.map((rows) => rows.map((row) => ThreadId.make(row.thread_id))),
        Effect.orDie,
      ),
    });
  }),
);
