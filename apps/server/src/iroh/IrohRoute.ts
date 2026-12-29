import {
  IrohAdmission,
  IrohDevice,
  IrohRouteError,
  type IrohRouteConfigureInput,
  type IrohRouteSetDeviceInput,
  type IrohRouteStatus,
} from "@t3tools/contracts/irohRoute";
import { startIrohProcess, type IrohProcess, type IrohProcessEvent } from "@t3tools/iroh/process";
import type { IrohRelays } from "@t3tools/iroh/protocol";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { forkParked } from "../serverActivation.ts";
import { irohCommand } from "./irohCommand.ts";
import * as IrohHandoff from "./IrohHandoff.ts";

const SETTINGS_SECRET = "iroh-route";
const HOST_KEY_SECRET = "iroh-host-key";
const MAX_REFUSED = 10;

// Stored as a secret because it can hold a relay token.
const StoredSettings = Schema.Struct({
  enabled: Schema.Boolean,
  relays: Schema.Union([
    Schema.Struct({ mode: Schema.Literals(["public", "disabled"]) }),
    Schema.Struct({
      mode: Schema.Literal("custom"),
      urls: Schema.Array(Schema.String),
      token: Schema.optionalKey(Schema.String),
    }),
  ]),
  udpPort: Schema.NullOr(Schema.Int),
  admission: IrohAdmission,
  devices: Schema.Array(IrohDevice),
});
type StoredSettings = typeof StoredSettings.Type;
const StoredSettingsJson = Schema.fromJsonString(StoredSettings);
const decodeSettings = Schema.decodeUnknownOption(StoredSettingsJson);
const encodeSettings = Schema.encodeSync(StoredSettingsJson);

const DEFAULTS: StoredSettings = {
  enabled: false,
  relays: { mode: "public" },
  udpPort: null,
  admission: "anyone",
  devices: [],
};

export class IrohRoute extends Context.Service<
  IrohRoute,
  {
    readonly configure: (
      input: IrohRouteConfigureInput,
    ) => Effect.Effect<IrohRouteStatus, IrohRouteError>;
    readonly setDevice: (
      input: IrohRouteSetDeviceInput,
    ) => Effect.Effect<IrohRouteStatus, IrohRouteError>;
    /** Gives the host a new endpoint ID, so every saved address of it stops working. */
    readonly rotate: Effect.Effect<IrohRouteStatus, IrohRouteError>;
    readonly getStatus: Effect.Effect<IrohRouteStatus>;
    readonly status: Stream.Stream<IrohRouteStatus>;
    /** The address clients can learn while the route is live. It can hold a relay token. */
    readonly address: Effect.Effect<string | null>;
    /** Emits when `address` may have changed. */
    readonly addressChanges: Stream.Stream<void>;
  }
>()("t3/iroh/IrohRoute") {}

interface LiveRoute {
  readonly state: IrohRouteStatus["state"];
  readonly endpointId: string | null;
  readonly address: string | null;
  readonly detail: string | null;
  readonly refused: IrohRouteStatus["refused"];
  readonly settings: StoredSettings;
}

const storageError = (cause: unknown) =>
  new IrohRouteError({ reason: "storage", message: "Could not save the iroh settings.", cause });

/** @public */
export const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const handoff = yield* IrohHandoff.IrohHandoff;
  // Opens the host to other networks as T3 Connect does, so the same policy covers it.
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const allowedByPolicy = ManagedLimits.allowsConnect(policy);
  const command = yield* irohCommand;
  const serviceScope = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  const events = yield* Queue.unbounded<{
    readonly from: object;
    readonly event: IrohProcessEvent;
  }>();

  let settings = DEFAULTS;
  let running:
    | { readonly id: object; readonly process: IrohProcess; readonly scope: Scope.Closeable }
    | undefined;
  const live = yield* SubscriptionRef.make<LiveRoute>({
    state: "off",
    endpointId: null,
    address: null,
    detail: null,
    refused: [],
    settings,
  });

  const toStatus = ({
    settings: stored,
    address: _address,
    ...facts
  }: LiveRoute): IrohRouteStatus => ({
    ...facts,
    relayMode: stored.relays.mode,
    relayUrls: stored.relays.mode === "custom" ? stored.relays.urls : [],
    hasRelayToken: stored.relays.mode === "custom" && stored.relays.token !== undefined,
    udpPort: stored.udpPort,
    admission: stored.admission,
    devices: stored.devices,
  });
  const getStatus = SubscriptionRef.get(live).pipe(Effect.map(toStatus));

  const admitted = () =>
    settings.admission === "anyone" ? null : settings.devices.map((device) => device.endpointId);

  const stop = Effect.suspend(() => {
    const current = running;
    running = undefined;
    return current === undefined ? Effect.void : Scope.close(current.scope, Exit.void);
  });

  const apply = Effect.gen(function* () {
    yield* stop;
    const idle = { endpointId: null, address: null, refused: [], settings };
    if (!settings.enabled) {
      return yield* SubscriptionRef.set(live, { ...idle, state: "off", detail: null });
    }
    if (!allowedByPolicy) {
      return yield* SubscriptionRef.set(live, {
        ...idle,
        state: "failed",
        detail: policyRefusal.message,
      });
    }
    yield* SubscriptionRef.set(live, { ...idle, state: "starting", detail: null });
    const scope = yield* Scope.fork(serviceScope);
    const id = {};
    yield* Effect.gen(function* () {
      const key = yield* secrets.getOrCreateRandom(HOST_KEY_SECRET, 32);
      const socketPath = yield* handoff.open;
      const relays: IrohRelays = settings.relays;
      const process = yield* Effect.acquireRelease(
        Effect.sync(() =>
          startIrohProcess({
            command,
            config: {
              secretKey: Base64.encode(key),
              serve: {
                relays,
                socketPath,
                admitted: admitted(),
                ...(settings.udpPort === null ? {} : { udpPort: settings.udpPort }),
              },
            },
            onEvent: (event) => Queue.offerUnsafe(events, { from: id, event }),
          }),
        ),
        (started) => Effect.promise(started.close),
      );
      running = { id, process, scope };
    }).pipe(
      Effect.provideService(Scope.Scope, scope),
      Effect.catch((cause) =>
        Scope.close(scope, Exit.void).pipe(
          Effect.andThen(Effect.logWarning("iroh could not start", { cause })),
          Effect.andThen(
            SubscriptionRef.update(live, (current) => ({
              ...current,
              state: "failed" as const,
              detail: "iroh could not start on this host.",
            })),
          ),
        ),
      ),
    );
  });

  const onEvent = Effect.fnUntraced(function* (event: IrohProcessEvent) {
    const at = DateTime.formatIso(yield* DateTime.now);
    yield* SubscriptionRef.update(live, (current) => {
      switch (event.type) {
        case "ready":
          return {
            ...current,
            state: "live" as const,
            endpointId: event.endpointId,
            address: event.address,
            detail: null,
          };
        case "down":
          return { ...current, state: "failed" as const, address: null, detail: event.message };
        case "refused":
          return {
            ...current,
            refused: [
              { endpointId: event.endpointId, at },
              ...current.refused.filter((device) => device.endpointId !== event.endpointId),
            ].slice(0, MAX_REFUSED),
          };
      }
    });
  });

  const policyRefusal = new IrohRouteError({
    reason: "managed_by_policy",
    message: new ManagedLimits.ManagedPolicyRefusedError({
      organization: policy.document?.organization ?? "Your organization",
      action: "iroh connections",
    }).message,
  });

  /**
   * Finishes a change even if the caller goes away, as one connected over iroh does when the
   * change restarts it.
   */
  const settle = <A, E>(change: Effect.Effect<A, E>) =>
    change.pipe(lock.withPermits(1), Effect.forkIn(serviceScope), Effect.flatMap(Fiber.join));

  const save = Effect.fnUntraced(function* (next: StoredSettings) {
    yield* secrets
      .set(SETTINGS_SECRET, new TextEncoder().encode(encodeSettings(next)))
      .pipe(Effect.mapError(storageError));
    settings = next;
  });

  const configure = Effect.fn("IrohRoute.configure")(function* (
    input: IrohRouteConfigureInput,
  ): Effect.fn.Return<IrohRouteStatus, IrohRouteError> {
    if (input.enabled && !allowedByPolicy) return yield* policyRefusal;
    const { relays } = input;
    const previousToken = settings.relays.mode === "custom" ? settings.relays.token : undefined;
    const token =
      relays.mode !== "custom" || relays.token === null
        ? undefined
        : relays.token === undefined
          ? previousToken
          : Redacted.value(relays.token);
    yield* save({
      ...settings,
      enabled: input.enabled,
      relays:
        relays.mode === "custom"
          ? { mode: "custom", urls: relays.urls, ...(token === undefined ? {} : { token }) }
          : { mode: relays.mode },
      udpPort: input.udpPort,
      admission: input.admission,
    });
    yield* apply;
    return yield* getStatus;
  }, settle);

  const setDevice = Effect.fn("IrohRoute.setDevice")(function* ({
    endpointId,
    label,
  }: IrohRouteSetDeviceInput) {
    const others = settings.devices.filter((device) => device.endpointId !== endpointId);
    yield* save({
      ...settings,
      devices: label === null ? others : [...others, { endpointId, label }],
    });
    running?.process.admit(admitted());
    yield* SubscriptionRef.update(live, (current) => ({
      ...current,
      settings,
      refused:
        label === null
          ? current.refused
          : current.refused.filter((device) => device.endpointId !== endpointId),
    }));
    return yield* getStatus;
  }, lock.withPermits(1));

  const rotate = Effect.gen(function* () {
    yield* secrets.remove(HOST_KEY_SECRET).pipe(Effect.mapError(storageError));
    yield* apply;
    return yield* getStatus;
  }).pipe(settle, Effect.withSpan("IrohRoute.rotate"));

  yield* Stream.fromQueue(events).pipe(
    Stream.runForEach(({ from, event }) => (running?.id === from ? onEvent(event) : Effect.void)),
    Effect.forkScoped,
  );
  yield* forkParked(
    Effect.gen(function* () {
      const stored = yield* secrets.get(SETTINGS_SECRET).pipe(
        Effect.map(Option.flatMap((bytes) => decodeSettings(new TextDecoder().decode(bytes)))),
        Effect.orElseSucceed(() => Option.none<StoredSettings>()),
      );
      if (Option.isNone(stored)) return;
      settings = stored.value;
      yield* apply;
    }).pipe(lock.withPermits(1)),
  );

  return IrohRoute.of({
    configure,
    setDevice,
    rotate,
    getStatus,
    status: SubscriptionRef.changes(live).pipe(Stream.map(toStatus)),
    address: SubscriptionRef.get(live).pipe(Effect.map((current) => current.address)),
    addressChanges: SubscriptionRef.changes(live).pipe(
      Stream.map((current) => current.address),
      Stream.changes,
      Stream.drop(1),
      Stream.map(() => undefined),
    ),
  });
});

export const layer = Layer.effect(IrohRoute, make);

const OFF: IrohRouteStatus = {
  state: "off",
  endpointId: null,
  detail: null,
  relayMode: "public",
  relayUrls: [],
  hasRelayToken: false,
  udpPort: null,
  admission: "anyone",
  devices: [],
  refused: [],
};

/** A route that is never turned on. */
export const layerTest = Layer.succeed(
  IrohRoute,
  IrohRoute.of({
    configure: Effect.fn("IrohRoute.configure")(() => Effect.succeed(OFF)),
    setDevice: Effect.fn("IrohRoute.setDevice")(() => Effect.succeed(OFF)),
    rotate: Effect.succeed(OFF),
    getStatus: Effect.succeed(OFF),
    status: Stream.empty,
    address: Effect.succeed(null),
    addressChanges: Stream.empty,
  }),
);
