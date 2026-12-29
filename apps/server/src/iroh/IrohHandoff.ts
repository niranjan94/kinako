import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as NodeNet from "node:net";

import { markHandedOffSocket } from "./handedOffSockets.ts";

export class IrohHandoffError extends Schema.TaggedError<IrohHandoffError>()("IrohHandoffError", {
  cause: Schema.Defect(),
}) {}

/** Lets the iroh process pass its streams to this server's HTTP listener. */
export class IrohHandoff extends Context.Service<
  IrohHandoff,
  {
    /** Opens a local socket, closed with the scope, and returns its path. */
    readonly open: Effect.Effect<string, IrohHandoffError, Scope.Scope>;
  }
>()("t3/iroh/IrohHandoff") {}

/** @public */
export const make = Effect.fnUntraced(function* (server: NodeNet.Server) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;

  const open = Effect.gen(function* () {
    // Short and private to this user: a socket path has a limit of about 100 characters.
    const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "kinako-iroh-" });
    const socketPath =
      platform === "win32"
        ? `\\\\.\\pipe\\${path.basename(directory)}`
        : path.join(directory, "http.sock");
    const sockets = new Set<NodeNet.Socket>();
    // These sockets carry no address, so the server never takes an iroh client for a local one.
    const listener = NodeNet.createServer({ allowHalfOpen: true }, (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
      markHandedOffSocket(socket);
      server.emit("connection", socket);
    });
    yield* Effect.acquireRelease(
      Effect.callback<void, IrohHandoffError>((resume) => {
        listener.on("error", (cause) => resume(Effect.fail(new IrohHandoffError({ cause }))));
        listener.listen(socketPath, () => resume(Effect.void));
      }),
      () =>
        Effect.sync(() => {
          listener.close();
          for (const socket of sockets) socket.destroy();
        }),
    );
    return socketPath;
  }).pipe(
    Effect.catchTags({
      PlatformError: (cause) => Effect.fail(new IrohHandoffError({ cause })),
    }),
  );

  return IrohHandoff.of({ open });
});

export const layer = (server: () => NodeNet.Server) =>
  Layer.effect(
    IrohHandoff,
    Effect.suspend(() => make(server())),
  );
