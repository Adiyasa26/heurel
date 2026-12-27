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
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";

import * as LearnOverlayService from "../src/learn/LearnOverlayService.ts";
import {
  findHiddenLessons,
  FULL_HISTORY,
  type LearnProgressView,
} from "../src/learn/learnProgressRows.ts";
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
const encodeProgress = Schema.encodeEffect(
  Schema.fromJsonString(LearnOverlayService.LearnProgressFile),
);
const encodeRoutes = Schema.encodeEffect(
  Schema.fromJsonString(LearnOverlayService.LearnRoutesFile),
);

/** Where `folder` really is, also when it does not exist yet and one of its parents is a link. */
const resolveLinks = Effect.fn("resolveLinks")(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const missing: Array<string> = [];
  for (let existing = folder; ; existing = path.dirname(existing)) {
    const real = yield* fileSystem.realPath(existing).pipe(Effect.option);
    if (Option.isSome(real)) return path.join(real.value, ...missing);
    if (path.dirname(existing) === existing) return folder;
    missing.unshift(path.basename(existing));
  }
});

const countEntries = ({ progress }: LearnProgressView) => {
  const nodes = Object.values(progress.nodes);
  return {
    checks: nodes.reduce((sum, node) => sum + node.checkHistory.length, 0),
    quizzes: nodes.reduce((sum, node) => sum + (node.quizAttempts?.length ?? 0), 0),
    evidence: progress.evidence?.length ?? 0,
  };
};

/** What the original has and the copy does not. */
const describeLeftOut = (all: LearnProgressView, copied: LearnProgressView) => {
  const [before, after] = [countEntries(all), countEntries(copied)];
  const hidden = findHiddenLessons(all.lessons).filter((lesson) => lesson.hasResults);
  return [
    [before.checks - after.checks, "older checks"],
    [before.quizzes - after.quizzes, "older quiz attempts"],
    [before.evidence - after.evidence, "older evidence entries"],
    [hidden.length, "removed lessons whose name another lesson has now, with their results"],
  ].flatMap(([count, what]) => (count === 0 ? [] : [`${count} ${what}`]));
};

export const exportLearnCourse = Effect.fn("exportLearnCourse")(function* (input: {
  readonly course: string;
  readonly target: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const store = yield* LearnProgressStore.LearnProgressStore;

  const { root } = yield* overlay.resolveWorkspace(path.resolve(input.course));
  const target = yield* resolveLinks(path.resolve(input.target));
  const isInside = (folder: string, candidate: string) => {
    const relative = path.relative(folder, candidate);
    return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
  };
  if (isInside(root, target) || isInside(target, root)) {
    return yield* new LearnExportError({ reason: "overlap", path: target });
  }
  const isLink = Effect.isSuccess(fileSystem.readLink(target));
  if ((yield* fileSystem.exists(target)) || (yield* isLink)) {
    return yield* new LearnExportError({ reason: "target-exists", path: target });
  }
  const leftOut = yield* Effect.gen(function* () {
    yield* fileSystem.copy(root, target);
    const workspace = yield* overlay.resolveWorkspace(target);
    const progressFile = yield* overlay.progressFile(workspace);
    const view = yield* store.read(progressFile);
    const complete = yield* store.read(progressFile, { history: FULL_HISTORY });
    if (view === undefined || complete === undefined) {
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
    for (const [folder, text] of [
      ["progress", yield* encodeProgress(view.progress)],
      ["routes", yield* encodeRoutes(view.routes)],
    ] as const) {
      yield* fileSystem.makeDirectory(path.join(workspace.dataDir, folder), { recursive: true });
      yield* fileSystem.writeFileString(
        path.join(workspace.dataDir, folder, `${view.courseId}.json`),
        text,
      );
    }
    // Remove SQLite so a newer Heurel later imports any progress made in the copy.
    for (const name of [progressFile, `${progressFile}-journal`]) {
      yield* fileSystem.remove(name, { force: true });
    }
    return describeLeftOut(complete, view);
  }).pipe(
    Effect.onError(() =>
      fileSystem.remove(target, { recursive: true, force: true }).pipe(Effect.ignore),
    ),
  );
  return { target, leftOut };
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
      Effect.flatMap(({ leftOut, target }) =>
        Console.log(
          [
            `An older Heurel can open ${target}`,
            ...(leftOut.length === 0
              ? ["All results are in the copy."]
              : ["Not in the copy, only in the original:", ...leftOut.map((line) => `- ${line}`)]),
          ].join("\n"),
        ),
      ),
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
