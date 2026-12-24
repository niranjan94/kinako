import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@t3tools/contracts/project";
import type { T3ProjectFile } from "@t3tools/contracts/t3ProjectFile";
import { PROJECT_FILE_NAMES, parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

type ProjectFileName = (typeof PROJECT_FILE_NAMES)[number];

function toT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  fileName: ProjectFileName,
  result: ProjectReadFileResult | null,
): T3ProjectFile | null | "missing" {
  const data = resolveProjectFileQueryData(environmentId, workspaceRoot, fileName, result);
  if (data === null || data.exists === false) return "missing";
  if (data.truncated) return null;
  return parseT3ProjectFile(data.contents);
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

export async function readT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<T3ProjectFile | null> {
  for (const fileName of PROJECT_FILE_NAMES) {
    if (signal?.aborted) return null;
    const query = getProjectFileQueryAtom(environmentId, workspaceRoot, fileName);
    const current = appAtomRegistry.get(query);
    // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
    const lastRead = Option.getOrNull(AsyncResult.value(current));
    const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
    const result = await executeAtomQuery(appAtomRegistry, query, {
      // This read settles on a cached failure and unmounts before revalidate-on-mount can retry it.
      refresh: AsyncResult.isFailure(current) && !current.waiting,
      reportDefect: false,
      reportFailure: false,
      signal:
        lastRead === null
          ? signal
          : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
    });
    const file = toT3ProjectFile(
      environmentId,
      workspaceRoot,
      fileName,
      result._tag === "Success" ? result.value : lastRead,
    );
    if (file !== "missing") return file;
    if (result._tag !== "Success" && lastRead === null) return null;
  }
  return null;
}

/** The settled project file, or `undefined` until the read or refresh settles. */
export function peekT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): T3ProjectFile | null | undefined {
  for (const fileName of PROJECT_FILE_NAMES) {
    const result = appAtomRegistry.get(
      getProjectFileQueryAtom(environmentId, workspaceRoot, fileName),
    );
    if (!AsyncResult.isSuccess(result) || result.waiting) return undefined;
    const file = toT3ProjectFile(environmentId, workspaceRoot, fileName, result.value);
    if (file !== "missing") return file;
  }
  return null;
}
