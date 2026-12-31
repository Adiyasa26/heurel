import { LearnCourseUid, LearnKnowledgeCourse } from "@heurel/contracts/learn";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { LearnStorageError } from "./LearnErrors.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";

/** What is kept of a course. Where it is and whether it is archived comes from the registry. */
const LearnKnowledgeEntry = Schema.Struct({
  version: Schema.Literal(1),
  courseUid: LearnCourseUid,
  courseId: LearnKnowledgeCourse.fields.courseId,
  title: LearnKnowledgeCourse.fields.title,
  source: LearnKnowledgeCourse.fields.source,
  readAt: LearnKnowledgeCourse.fields.createdAt,
  chapters: LearnKnowledgeCourse.fields.chapters,
  lessons: LearnKnowledgeCourse.fields.lessons,
});
export type LearnKnowledgeEntry = typeof LearnKnowledgeEntry.Type;

const LearnKnowledgeEntryJson = Schema.fromJsonString(LearnKnowledgeEntry);
const decodeEntry = Schema.decodeUnknownOption(LearnKnowledgeEntryJson);
const encodeEntry = Schema.encodeEffect(LearnKnowledgeEntryJson);

interface LearnKnowledgeCourseAt {
  readonly courseUid: string;
  readonly workspaceRoot: string;
}

/**
 * `<stateDir>/learn-state/knowledge/courses/<courseUid>.json`: a copy of what the courses say, which
 * can be deleted at any time, so a file that fails is logged and never costs the learner an answer.
 * Below the library, because deleting a course removes its file.
 */
export class LearnKnowledgeStore extends Context.Service<
  LearnKnowledgeStore,
  {
    /** Undefined when nothing was saved, or the file cannot be read and will be made again. */
    readonly getCourse: (courseUid: string) => Effect.Effect<LearnKnowledgeEntry | undefined>;
    /** The number of a look at one or more course folders. Taken before anything is read. */
    readonly beginLook: Effect.Effect<number>;
    /**
     * Saves what `next` makes of the entry until now, and returns the entry after it. Does nothing
     * when a later look was faster, or when the course was deleted or moved since the look began.
     */
    readonly saveCourse: (
      look: number,
      course: LearnKnowledgeCourseAt,
      next: (current: LearnKnowledgeEntry | undefined) => LearnKnowledgeEntry | undefined,
    ) => Effect.Effect<LearnKnowledgeEntry | undefined>;
    /** With `look`, only when no later look at the course was saved. */
    readonly removeCourse: (
      courseUid: string,
      look?: number,
    ) => Effect.Effect<void, LearnStorageError>;
  }
>()("heurel/learn/LearnKnowledgeStore") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const locks = yield* KeyedLock.make<string>();
  const coursesDir = path.join(config.stateDir, "learn-state", "knowledge", "courses");
  const fileOf = (courseUid: string) => path.join(coursesDir, `${courseUid}.json`);

  let lastLook = 0;
  /** By course, the look that was saved last. */
  const savedLooks = new Map<string, number>();

  const getCourse: LearnKnowledgeStore["Service"]["getCourse"] = Effect.fn(
    "LearnKnowledgeStore.getCourse",
  )(function* (courseUid) {
    const file = fileOf(courseUid);
    const text = yield* fileSystem.readFileString(file).pipe(
      Effect.map((read): string | undefined => read),
      Effect.catch((cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.undefined
          : Effect.logWarning("Could not read the saved picture of a Learn course.", {
              courseUid,
              cause,
            }).pipe(Effect.as(undefined)),
      ),
    );
    return text === undefined ? undefined : Option.getOrUndefined(decodeEntry(text));
  });

  const beginLook = Effect.sync(() => ++lastLook);

  const isStillThere = ({ courseUid, workspaceRoot }: LearnKnowledgeCourseAt) =>
    Effect.map(registry.list, (entries) => {
      const key = LearnRegistryRepository.learnRegistryPathKey(workspaceRoot);
      return entries.some(
        (entry) =>
          entry.courseUid === courseUid &&
          LearnRegistryRepository.learnRegistryPathKey(entry.workspaceRoot) === key,
      );
    });

  const saveCourse: LearnKnowledgeStore["Service"]["saveCourse"] = Effect.fn(
    "LearnKnowledgeStore.saveCourse",
  )(
    function* (look, course, next) {
      const { courseUid } = course;
      const current = yield* getCourse(courseUid);
      if ((savedLooks.get(courseUid) ?? 0) > look || !(yield* isStillThere(course))) {
        return current;
      }
      const entry = next(current);
      savedLooks.set(courseUid, look);
      if (entry === undefined || entry === current) return current;
      const filePath = fileOf(courseUid);
      yield* encodeEntry(entry).pipe(
        Effect.flatMap((contents) => writeFileStringAtomically({ filePath, contents })),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.catch((cause) =>
          Effect.logWarning("Could not save the picture of a Learn course.", { courseUid, cause }),
        ),
      );
      return entry;
    },
    (effect, _look, { courseUid }) => locks.withLock(courseUid, effect),
  );

  const removeCourse: LearnKnowledgeStore["Service"]["removeCourse"] = Effect.fn(
    "LearnKnowledgeStore.removeCourse",
  )(
    function* (courseUid, look) {
      if (look !== undefined) {
        if ((savedLooks.get(courseUid) ?? 0) > look) return;
        savedLooks.set(courseUid, look);
      }
      const file = fileOf(courseUid);
      yield* fileSystem
        .remove(file, { force: true })
        .pipe(
          Effect.mapError(
            (cause) => new LearnStorageError({ operation: "write", path: file, cause }),
          ),
        );
    },
    (effect, courseUid) => locks.withLock(courseUid, effect),
  );

  return LearnKnowledgeStore.of({ getCourse, beginLook, saveCourse, removeCourse });
});

export const layer = Layer.effect(LearnKnowledgeStore, make).pipe(
  Layer.provide(LearnRegistryRepository.layer),
);
