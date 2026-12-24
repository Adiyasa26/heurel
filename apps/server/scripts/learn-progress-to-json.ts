#!/usr/bin/env node

// The way back to a Heurel from before `progress.sqlite`: copies a course and gives the copy the
// old JSON files. The course itself is only read. That older app keeps 20 checks per lesson and 500
// evidence entries, so the full history stays in the original.

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command } from "effect/cli";

import * as LearnOverlayService from "../src/learn/LearnOverlayService.ts";
import * as LearnProgressStore from "../src/learn/LearnProgressStore.ts";

export class LearnExportError extends Schema.TaggedError<LearnExportError>()("LearnExportError", {
  reason: Schema.Literals(["target-exists", "overlap", "no-progress-file"]),
  path: Schema.String,
}) {
  override get message(): string {
    switch (this.reason) {
      case "target-exists":
        return `${this.path} already exists. Name a new folder for the copy.`;
      case "overlap":
        return `${this.path} and the course lie inside each other. Name a folder outside the course.`;
      case "no-progress-file":
        return `${this.path} has no progress.sqlite, so an older Heurel can open it as it is.`;
    }
  }
}

const decodeRawIdentity = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeIdentityV2 = Schema.decodeUnknownEffect(LearnOverlayService.LearnIdentityV2);

export const exportLearnCourse = Effect.fn("exportLearnCourse")(function* (input: {
  readonly course: string;
  readonly target: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const store = yield* LearnProgressStore.LearnProgressStore;

  const { root } = yield* overlay.resolveWorkspace(path.resolve(input.course));
  const target = path.resolve(input.target);
  const isInside = (folder: string, candidate: string) => {
    const relative = path.relative(folder, candidate);
    return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
  };
  if (isInside(root, target) || isInside(target, root)) {
    return yield* new LearnExportError({ reason: "overlap", path: target });
  }
  if (yield* fileSystem.exists(target)) {
    return yield* new LearnExportError({ reason: "target-exists", path: target });
  }
  yield* Effect.gen(function* () {
    yield* fileSystem.copy(root, target);
    const workspace = yield* overlay.resolveWorkspace(target);
    const progressFile = path.join(workspace.dataDir, LearnProgressStore.LEARN_PROGRESS_FILE);
    const view = yield* store.read(progressFile);
    if (view === undefined) {
      return yield* new LearnExportError({ reason: "no-progress-file", path: root });
    }
    const existingIdentity = yield* fileSystem
      .readFileString(path.join(workspace.dataDir, "identity.json"))
      .pipe(
        Effect.flatMap(decodeRawIdentity),
        Effect.orElseSucceed(() => ({})),
      );
    const v2Identity = { version: 2 as const, courseId: view.courseId, courseUid: view.uid };
    yield* overlay.writeIdentity(
      workspace,
      yield* decodeIdentityV2({ ...existingIdentity, ...v2Identity }).pipe(
        Effect.orElseSucceed(() => v2Identity),
      ),
    );
    // An unreadable old file would stop the write, and this copy does not need it.
    const oldRoutesFile = path.join(workspace.dataDir, "routes", `${view.courseId}.json`);
    yield* fileSystem.remove(oldRoutesFile, { force: true });
    yield* overlay.writeProgress(workspace, view.courseId, view.progress);
    yield* overlay.writeRoutes(workspace, view.courseId, view.routes);
    // Remove SQLite so a newer Heurel later imports any progress made in the copy.
    for (const name of [progressFile, `${progressFile}-journal`]) {
      yield* fileSystem.remove(name, { force: true });
    }
  }).pipe(
    Effect.onError(() =>
      fileSystem.remove(target, { recursive: true, force: true }).pipe(Effect.ignore),
    ),
  );
  return target;
});

const command = Command.make(
  "learn-progress-to-json",
  {
    course: Argument.String("course").pipe(
      Argument.withDescription("The course folder. Only read."),
    ),
    target: Argument.String("target").pipe(
      Argument.withDescription("A new folder for the copy that an older Heurel can open."),
    ),
  },
  (input) =>
    exportLearnCourse(input).pipe(
      Effect.flatMap((target) => Console.log(`An older Heurel can open ${target}`)),
    ),
).pipe(Command.withDescription("Copy a course for a Heurel from before progress.sqlite."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(
      Layer.mergeAll(LearnOverlayService.layer, LearnProgressStore.layer).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    NodeRuntime.runMain,
  );
}
