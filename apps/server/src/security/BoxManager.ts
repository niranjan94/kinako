// oxlint-disable effecttsgo/node-builtin-import -- resolving the image build context and hashing the engagement identity run at module scope, before any Effect runtime.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";
import * as NodeCrypto from "node:crypto";
import * as NodeURL from "node:url";
import * as NodePath from "node:path";

import { FORK_REPOSITORY, FORK_SECURITY_BOX_IMAGE_NAME } from "@t3tools/shared/forkBrand";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { ProcessRunner, type ProcessRunOutput } from "../processRunner.ts";
import { type EngagementDirError, resolveEngagementDir } from "./engagementDir.ts";

/**
 * Bump when `containers/security-box/Dockerfile` or the toolkit it installs changes, so a built
 * image from an older definition is rebuilt rather than reused.
 */
const SECURITY_BOX_IMAGE_VERSION = "2";
export const SECURITY_BOX_IMAGE = `${FORK_SECURITY_BOX_IMAGE_NAME}:${SECURITY_BOX_IMAGE_VERSION}`;

// Prebuilt image published by CI (fork-security-box.yml). Derived from the fork identity constants,
// never a new literal (FORK.md). The box pulls this before falling back to a slow local build.
const SECURITY_BOX_REGISTRY = `ghcr.io/${FORK_REPOSITORY.split("/")[0]}/${FORK_SECURITY_BOX_IMAGE_NAME}`;
const SECURITY_BOX_REMOTE_IMAGE = `${SECURITY_BOX_REGISTRY}:${SECURITY_BOX_IMAGE_VERSION}`;

const CONTAINER_NAME_PREFIX = "kinako-sec-";
const BOX_LABEL = "kinako.security-box";

// A pentest toolkit box is memory-hungry; these keep one engagement from exhausting the host.
const MEMORY_LIMIT = "4g";
const PIDS_LIMIT = "2048";

const IMAGE_BUILD_TIMEOUT = Duration.minutes(30);
const IMAGE_PULL_TIMEOUT = Duration.minutes(5);
const RUN_TIMEOUT = Duration.seconds(60);
const INSPECT_TIMEOUT = Duration.seconds(15);
const REAP_INTERVAL = Duration.minutes(5);
const IDLE_WINDOW = Duration.minutes(30);

/**
 * The directory holding `Dockerfile`, resolved from this module so a source checkout builds the
 * image lazily. A packaged build relies on the prebuild script having created the image already.
 */
export const SECURITY_BOX_CONTEXT_DIR = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../../../../containers/security-box",
);

export interface EngagementBox {
  readonly environmentId: EnvironmentId;
  /** The project workspace root the engagement dir must stay within. */
  readonly workspaceRoot: string;
  /** Engagement dir relative to the workspace root; re-resolved and re-validated on every ensure. */
  readonly engagementDir: string;
}

export interface BoxHandle {
  readonly containerName: string;
}

export interface BoxExecOptions {
  readonly stdin?: string | undefined;
  readonly timeout?: Duration.Input | undefined;
  readonly maxOutputBytes?: number | undefined;
}

export class BoxUnavailableError extends Schema.TaggedError<BoxUnavailableError>()(
  "BoxUnavailableError",
  {
    reason: Schema.Literals([
      "docker_unavailable",
      "image_build_failed",
      "container_failed",
      "exec_failed",
    ]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.reason === "docker_unavailable"
      ? `Docker is required for a security engagement, but the docker CLI is not available: ${this.detail}`
      : `The security engagement box failed (${this.reason}): ${this.detail}`;
  }
}

export interface BoxManagerShape {
  readonly ensureBox: (
    box: EngagementBox,
  ) => Effect.Effect<BoxHandle, BoxUnavailableError | EngagementDirError>;
  readonly exec: (
    handle: BoxHandle,
    argv: ReadonlyArray<string>,
    options?: BoxExecOptions,
  ) => Effect.Effect<ProcessRunOutput, BoxUnavailableError>;
}

export class BoxManager extends Context.Service<BoxManager, BoxManagerShape>()(
  "t3/security/BoxManager",
) {}

const containerNameFor = (environmentId: EnvironmentId, resolvedDir: string): string => {
  const digest = NodeCrypto.createHash("sha256")
    .update(environmentId)
    .update("\0")
    .update(resolvedDir)
    .digest("hex")
    .slice(0, 24);
  return `${CONTAINER_NAME_PREFIX}${digest}`;
};

interface TrackedBox {
  readonly containerName: string;
  readonly lastUsedMonotonicMs: number;
}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const lock = yield* KeyedLock.make<string>();
  const tracked = yield* SynchronizedRef.make<ReadonlyMap<string, TrackedBox>>(new Map());

  const docker = (
    argv: ReadonlyArray<string>,
    options: {
      readonly timeout: Duration.Input;
      readonly stdin?: string | undefined;
      readonly maxOutputBytes?: number | undefined;
    },
  ) =>
    runner
      .run({
        command: "docker",
        args: argv,
        timeout: options.timeout,
        stdin: options.stdin,
        maxOutputBytes: options.maxOutputBytes,
        outputMode: "truncate",
        truncatedMarker: "\n[output truncated]\n",
      })
      .pipe(
        Effect.mapError((cause) =>
          cause._tag === "ProcessSpawnError"
            ? new BoxUnavailableError({
                reason: "docker_unavailable",
                detail: String(cause.message),
              })
            : new BoxUnavailableError({ reason: "exec_failed", detail: String(cause.message) }),
        ),
      );

  const touch = (containerName: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        SynchronizedRef.update(tracked, (map) => {
          const next = new Map(map);
          next.set(containerName, { containerName, lastUsedMonotonicMs: now });
          return next;
        }),
      ),
    );

  const ensureImage = Effect.gen(function* () {
    const present = yield* docker(["image", "inspect", SECURITY_BOX_IMAGE], {
      timeout: INSPECT_TIMEOUT,
    });
    if (present.code === 0) return;
    // Prefer a prebuilt image from GHCR so first use is a pull, not a 30-minute Kali build. Any pull
    // or tag failure (offline, a timeout, or a missing/private tag because the published image is
    // behind this checkout's Dockerfile) is not fatal: fall through to the local build, which stays
    // correct because both the pull and the build are keyed on the same version.
    const pulledOk = yield* docker(["pull", SECURITY_BOX_REMOTE_IMAGE], {
      timeout: IMAGE_PULL_TIMEOUT,
    }).pipe(
      Effect.flatMap((pulled) =>
        pulled.code === 0
          ? docker(["tag", SECURITY_BOX_REMOTE_IMAGE, SECURITY_BOX_IMAGE], {
              timeout: INSPECT_TIMEOUT,
            }).pipe(Effect.map((tagged) => tagged.code === 0))
          : Effect.succeed(false),
      ),
      Effect.orElseSucceed(() => false),
    );
    if (pulledOk) {
      yield* Effect.logInfo(`Pulled prebuilt security box image ${SECURITY_BOX_REMOTE_IMAGE}.`);
      return;
    }
    // Packaged installs (CLI/desktop) ship no build context, so the build fallback only works from a
    // source checkout. When the context is missing, the real failure is that the registry image was
    // unreachable; report that rather than a confusing docker build error.
    const hasBuildContext = yield* fs
      .exists(NodePath.join(SECURITY_BOX_CONTEXT_DIR, "Dockerfile"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!hasBuildContext)
      return yield* new BoxUnavailableError({
        reason: "image_build_failed",
        detail: `could not pull ${SECURITY_BOX_REMOTE_IMAGE} and this install has no build context to fall back to; the registry image must be reachable.`,
      });
    yield* Effect.logInfo(
      `Building security box image ${SECURITY_BOX_IMAGE} locally; first build is slow.`,
    );
    const built = yield* docker(["build", "-t", SECURITY_BOX_IMAGE, SECURITY_BOX_CONTEXT_DIR], {
      timeout: IMAGE_BUILD_TIMEOUT,
    });
    if (built.code !== 0)
      return yield* new BoxUnavailableError({
        reason: "image_build_failed",
        detail: built.stderr.slice(-2000) || built.stdout.slice(-2000),
      });
  });

  // Reusable only when it is running AND was started from the current image version. A leftover
  // container from an older version (e.g. after an unclean shutdown) has the same version-independent
  // name, so without the image check a v1 box could keep serving a v2 client; a mismatch here makes
  // ensureBox remove and recreate it from the current image.
  const isReusableBox = (containerName: string) =>
    docker(["inspect", "-f", "{{.State.Running}} {{.Config.Image}}", containerName], {
      timeout: INSPECT_TIMEOUT,
    }).pipe(
      Effect.map(
        (result) => result.code === 0 && result.stdout.trim() === `true ${SECURITY_BOX_IMAGE}`,
      ),
    );

  const resolve = (box: EngagementBox) =>
    resolveEngagementDir(box.workspaceRoot, box.engagementDir).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
    );

  const startContainer = Effect.fn("BoxManager.startContainer")(function* (
    box: EngagementBox,
    expectedDir: string,
    containerName: string,
  ) {
    // A stopped leftover under this name would block `run`; remove it before recreating.
    yield* docker(["rm", "-f", containerName], { timeout: INSPECT_TIMEOUT });
    yield* ensureImage;
    // Re-validate immediately before the mount, after the (possibly slow) image build, so the window
    // between validation and `docker run` is minimal. Fail closed if the engagement dir no longer
    // resolves to the canonical path the container name was keyed on.
    const resolvedDir = yield* resolve(box);
    if (resolvedDir !== expectedDir)
      return yield* new BoxUnavailableError({
        reason: "container_failed",
        detail: "the engagement directory changed during box creation.",
      });
    const created = yield* docker(
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--label",
        `${BOX_LABEL}=1`,
        "--cap-add",
        "NET_ADMIN",
        "--cap-add",
        "NET_RAW",
        "--add-host",
        "host.docker.internal:host-gateway",
        "--memory",
        MEMORY_LIMIT,
        "--memory-swap",
        MEMORY_LIMIT,
        "--pids-limit",
        PIDS_LIMIT,
        "-v",
        `${resolvedDir}:/workspace:rw`,
        "-w",
        "/workspace",
        SECURITY_BOX_IMAGE,
      ],
      { timeout: RUN_TIMEOUT },
    );
    if (created.code !== 0)
      return yield* new BoxUnavailableError({
        reason: "container_failed",
        detail: created.stderr.slice(-2000) || created.stdout.slice(-2000),
      });
  });

  const ensureBox: BoxManagerShape["ensureBox"] = Effect.fn("BoxManager.ensureBox")(function* (
    box: EngagementBox,
  ) {
    // Re-resolve and re-validate here (not just at enable time) so the mount cannot be pointed
    // outside the workspace, even if the stored engagement dir or a symlink changed since.
    const resolvedDir = yield* resolve(box);
    const containerName = containerNameFor(box.environmentId, resolvedDir);
    return yield* lock.withLock(
      containerName,
      Effect.gen(function* () {
        if (!(yield* isReusableBox(containerName)))
          yield* startContainer(box, resolvedDir, containerName);
        yield* touch(containerName);
        return { containerName } satisfies BoxHandle;
      }),
    );
  });

  const exec: BoxManagerShape["exec"] = (handle, argv, options) =>
    docker(
      ["exec", ...(options?.stdin === undefined ? [] : ["-i"]), handle.containerName, ...argv],
      {
        timeout: options?.timeout ?? RUN_TIMEOUT,
        stdin: options?.stdin,
        maxOutputBytes: options?.maxOutputBytes,
      },
    ).pipe(Effect.tap(() => touch(handle.containerName)));

  const untrack = (containerName: string) =>
    SynchronizedRef.update(tracked, (map) => {
      const next = new Map(map);
      next.delete(containerName);
      return next;
    });

  // Total: a runner error or timeout for one box must not abort the cleanup of the others, and must
  // keep the box tracked so a later reap or shutdown retries it.
  const removeContainer = (containerName: string) =>
    docker(["rm", "-f", containerName], { timeout: RUN_TIMEOUT }).pipe(
      Effect.flatMap((result) => {
        // `docker rm -f` on a missing container exits non-zero with "No such container", which is the
        // state we want. Only forget the box when it is gone; otherwise keep tracking so a later
        // reap or shutdown retries it rather than leaking a live container.
        const gone = result.code === 0 || /no such container/i.test(result.stderr);
        return gone
          ? untrack(containerName)
          : Effect.logWarning(
              `Could not remove security box ${containerName}: ${result.stderr.slice(-500)}`,
            );
      }),
      Effect.catch((error) =>
        Effect.logWarning(`Could not remove security box ${containerName}: ${error.message}`),
      ),
    );

  const reapIdle = Effect.gen(function* () {
    const idleMs = Duration.toMillis(IDLE_WINDOW);
    const now = yield* Clock.currentTimeMillis;
    const boxes = yield* SynchronizedRef.get(tracked);
    for (const entry of boxes.values())
      if (now - entry.lastUsedMonotonicMs >= idleMs)
        yield* lock.withLock(
          entry.containerName,
          Effect.gen(function* () {
            // Recheck under the lock: the box may have been reused since the snapshot above.
            const current = (yield* SynchronizedRef.get(tracked)).get(entry.containerName);
            const underLock = yield* Clock.currentTimeMillis;
            if (current !== undefined && underLock - current.lastUsedMonotonicMs >= idleMs)
              yield* removeContainer(entry.containerName);
          }),
        );
  }).pipe(Effect.ignoreCause);

  const teardownAll = SynchronizedRef.get(tracked).pipe(
    Effect.flatMap((boxes) =>
      Effect.forEach(boxes.keys(), (name) => removeContainer(name), { discard: true }),
    ),
    Effect.ignoreCause,
  );

  return { manager: { ensureBox, exec }, reapIdle, teardownAll };
});

export const layer = Layer.effect(
  BoxManager,
  Effect.gen(function* () {
    const built = yield* make;
    // Remove every engagement box on server shutdown so no sandbox outlives the process.
    yield* Effect.addFinalizer(() => built.teardownAll);
    yield* Effect.forkScoped(built.reapIdle.pipe(Effect.delay(REAP_INTERVAL), Effect.forever));
    return built.manager;
  }),
);
