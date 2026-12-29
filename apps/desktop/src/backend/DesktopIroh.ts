import { startIrohProcess } from "@t3tools/iroh/process";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

export class DesktopIrohError extends Schema.TaggedError<DesktopIrohError>()("DesktopIrohError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Reaches environments at iroh addresses for the app's windows. */
export class DesktopIroh extends Context.Service<
  DesktopIroh,
  {
    /** A loopback HTTP origin that carries requests to the host. */
    readonly dial: (url: string) => Effect.Effect<string, DesktopIrohError>;
  }
>()("@t3tools/desktop/backend/DesktopIroh") {}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const executable = yield* HostProcess.ExecutablePath;
  const env = yield* HostProcess.Environment;
  const scope = yield* Effect.scope;

  // Hosts approve devices by this key, so it has to outlive a restart.
  const deviceKey = Effect.gen(function* () {
    const keyPath = path.join(environment.stateDir, "iroh-device-key");
    if (yield* fileSystem.exists(keyPath)) return yield* fileSystem.readFileString(keyPath);
    const key = Base64.encode(yield* random.randomBytes(32));
    yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
    yield* fileSystem.writeFileString(keyPath, key, { mode: 0o600 });
    return key;
  });

  const running = yield* Effect.cached(
    Effect.gen(function* () {
      const secretKey = yield* deviceKey;
      return yield* Effect.acquireRelease(
        Effect.sync(() =>
          startIrohProcess({
            // The server bundle carries the iroh addon, so the app ships it once.
            command: { executable, args: [environment.backendEntryPath], env },
            config: { secretKey },
            onEvent: () => {},
          }),
        ),
        (started) => Effect.promise(started.close),
      );
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );

  const dial = Effect.fn("DesktopIroh.dial")(function* (url: string) {
    const started = yield* running.pipe(
      Effect.mapError((cause) => new DesktopIrohError({ message: "iroh could not start.", cause })),
    );
    return yield* Effect.tryPromise({
      try: () => started.dial(url),
      catch: (cause) =>
        new DesktopIrohError({
          message: cause instanceof Error ? cause.message : "iroh could not dial that address.",
          cause,
        }),
    });
  });

  return DesktopIroh.of({ dial });
});

export const layer = Layer.effect(DesktopIroh, make);
