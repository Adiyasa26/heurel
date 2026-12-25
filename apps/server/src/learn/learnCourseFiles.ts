import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { isStrictlyInside } from "./learnCourseCleanup.ts";
import { LearnPathEscapeError, LearnStorageError } from "./LearnErrors.ts";
import type { LearnWorkspace } from "./LearnOverlayService.ts";

/** Reads and replaces files in a course's `course` folder. A link never leads out of it. */
export const makeLearnCourseFiles = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const realPathIfPresent = (target: string) =>
    fileSystem.realPath(target).pipe(
      Effect.map((real): string | undefined => real),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: target, cause })),
      }),
    );

  const assertInside = Effect.fnUntraced(function* (workspace: LearnWorkspace, target: string) {
    const realCourseDir = yield* realPathIfPresent(workspace.courseDir);
    if (realCourseDir !== undefined && realCourseDir !== workspace.courseDir) {
      return yield* new LearnPathEscapeError({ path: workspace.courseDir, boundary: "course" });
    }
    const realTarget = yield* realPathIfPresent(target);
    if (realTarget !== undefined && !isStrictlyInside(path, workspace.courseDir, realTarget)) {
      return yield* new LearnPathEscapeError({ path: target, boundary: "course" });
    }
  });

  const read = Effect.fnUntraced(function* (workspace: LearnWorkspace, fileName: string) {
    const target = path.join(workspace.courseDir, fileName);
    yield* assertInside(workspace, target);
    return yield* fileSystem.readFileString(target).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: target, cause })),
      }),
    );
  });

  const write = Effect.fnUntraced(function* (
    workspace: LearnWorkspace,
    fileName: string,
    contents: string,
  ) {
    const filePath = path.join(workspace.courseDir, fileName);
    yield* assertInside(workspace, filePath);
    yield* writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) => new LearnStorageError({ operation: "write", path: filePath, cause }),
      ),
    );
  });

  return { read, write };
});
