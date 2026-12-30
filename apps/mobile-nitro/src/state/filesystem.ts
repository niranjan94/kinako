import { useAtomValue } from "@effect/atom-react";
import {
  createFilesystemEnvironmentAtoms,
  resolveFilesystemReadAccess,
} from "@t3tools/client-runtime/state/filesystem";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { type MessageResolver, useMessages } from "../i18n/messages.ts";
import { formatQueryError } from "./forge.ts";
import { environmentCatalog, environmentPresentations } from "./environments.ts";
import { environmentSession } from "./server.ts";

/** Folders on an environment's disk: a project's tracked folders and its workspace file's. */
export const filesystemEnvironment = createFilesystemEnvironmentAtoms(connectionAtomRuntime);

/** Whether this session may read the environment's files, as apps/mobile checks it. */
export const filesystemReadAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const session = get(environmentSession.sessionStateAtom(environmentId));
    const input = {
      isCatalogReady: get(environmentCatalog.catalogValueAtom).isReady,
      connection: get(environmentPresentations.connectionAtom(environmentId)),
      session: AsyncResult.getOrElse(session, () => null),
    };
    return (resolve: MessageResolver) =>
      resolveFilesystemReadAccess(
        {
          ...input,
          sessionError:
            session._tag === "Failure" ? formatQueryError(session.cause, resolve) : null,
        },
        resolve,
      );
  }).pipe(Atom.withLabel(`nitro:filesystem-read-access:${environmentId}`)),
);

export function useFilesystemReadAccess(environmentId: EnvironmentId) {
  const m = useMessages();
  return useAtomValue(filesystemReadAccessAtom(environmentId))(m);
}
