// oxlint-disable effecttsgo/node-builtin-import -- the test builds workspace paths with node:path directly.
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodePath from "node:path";

import { EngagementDirError, resolveEngagementDir } from "./engagementDir.ts";

const refusal = (root: string, dir: string) => resolveEngagementDir(root, dir).pipe(Effect.flip);

it.effect("resolves a nested engagement dir within the workspace and creates it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());

    const resolved = yield* resolveEngagementDir(root, "engagements/lightnet/platform");

    expect(resolved).toBe(NodePath.join(root, "engagements/lightnet/platform"));
    expect((yield* fs.stat(resolved)).type).toBe("Directory");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("refuses an absolute or parent-escaping engagement dir", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());

    const absolute = yield* refusal(root, "/etc");
    expect(absolute).toBeInstanceOf(EngagementDirError);
    expect(absolute.reason).toBe("escapes_workspace");

    const parent = yield* refusal(root, "../outside");
    expect(parent.reason).toBe("escapes_workspace");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "refuses an engagement dir that leaves the workspace through a symlink and creates nothing outside",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const root = NodePath.join(base, "workspace");
      const outside = NodePath.join(base, "outside");
      yield* fs.makeDirectory(root);
      yield* fs.makeDirectory(outside);
      yield* fs.symlink(outside, NodePath.join(root, "link"));

      const escaped = yield* refusal(root, "link");
      expect(escaped).toBeInstanceOf(EngagementDirError);
      expect(escaped.reason).toBe("escapes_workspace");

      // The rejection must happen before any directory is created through the escaping symlink.
      const escapedChild = yield* refusal(root, "link/created-through-symlink");
      expect(escapedChild.reason).toBe("escapes_workspace");
      expect(yield* fs.exists(NodePath.join(outside, "created-through-symlink"))).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "refuses an engagement dir that resolves back to the workspace root through a symlink",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      // A symlink pointing at the root itself must not mount the whole workspace as the engagement.
      yield* fs.symlink(root, NodePath.join(root, "self"));

      const escaped = yield* refusal(root, "self");
      expect(escaped).toBeInstanceOf(EngagementDirError);
      expect(escaped.reason).toBe("escapes_workspace");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("refuses an engagement dir that is an existing file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    yield* fs.writeFileString(NodePath.join(root, "afile"), "x");

    const refused = yield* refusal(root, "afile");
    expect(refused).toBeInstanceOf(EngagementDirError);
  }).pipe(Effect.provide(NodeServices.layer)),
);
