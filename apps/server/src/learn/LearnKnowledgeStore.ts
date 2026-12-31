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
  /** The folder said itself which course it holds, so one that no longer does holds another. */
  pinned: Schema.Boolean,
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

/** One look at a course's folder. A look that began earlier never replaces what a later one saw. */
export interface LearnKnowledgeLook {
  readonly courseUid: string;
  readonly workspaceRoot: string;
  readonly order: number;
}

/**
 * `<stateDir>/learn-state/knowledge/courses/<courseUid>.json`: a copy of what the courses say, which
 * can be deleted at any time. Below the library, because deleting a course removes its file.
 */
export class LearnKnowledgeStore extends Context.Service<
  LearnKnowledgeStore,
  {
    /** Undefined when nothing was saved, or the file is damaged and will be made again. */
    readonly getCourse: (
      courseUid: string,
    ) => Effect.Effect<LearnKnowledgeEntry | undefined, LearnStorageError>;
    /** Comes before the course is read. */
    readonly beginLook: (course: {
      readonly courseUid: string;
      readonly workspaceRoot: string;
    }) => Effect.Effect<LearnKnowledgeLook>;
    /**
     * Saves what `next` makes of the entry until now, and returns what is saved after it. Does nothing
     * when a later look was faster, or when the course was deleted or moved since the look began.
     */
    readonly saveCourse: (
      look: LearnKnowledgeLook,
      next: (current: LearnKnowledgeEntry | undefined) => LearnKnowledgeEntry | undefined,
    ) => Effect.Effect<LearnKnowledgeEntry | undefined, LearnStorageError>;
    readonly removeCourse: (courseUid: string) => Effect.Effect<void, LearnStorageError>;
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

  let lastOrder = 0;
  /** By course, the look that was saved last. */
  const savedOrders = new Map<string, number>();

  const getCourse: LearnKnowledgeStore["Service"]["getCourse"] = Effect.fn(
    "LearnKnowledgeStore.getCourse",
  )(function* (courseUid) {
    const file = fileOf(courseUid);
    const text = yield* fileSystem.readFileString(file).pipe(
      Effect.map((read): string | undefined => read),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: file, cause })),
      }),
    );
    return text === undefined ? undefined : Option.getOrUndefined(decodeEntry(text));
  });

  const beginLook: LearnKnowledgeStore["Service"]["beginLook"] = ({ courseUid, workspaceRoot }) =>
    Effect.sync(() => ({ courseUid, workspaceRoot, order: ++lastOrder }));

  const isStillThere = ({ courseUid, workspaceRoot }: LearnKnowledgeLook) =>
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
    function* (look, next) {
      const { courseUid, order } = look;
      const current = yield* getCourse(courseUid);
      if ((savedOrders.get(courseUid) ?? 0) > order || !(yield* isStillThere(look))) {
        return current;
      }
      const entry = next(current);
      savedOrders.set(courseUid, order);
      if (entry === undefined || entry === current) return current;
      const filePath = fileOf(courseUid);
      yield* encodeEntry(entry).pipe(
        Effect.flatMap((contents) => writeFileStringAtomically({ filePath, contents })),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "write", path: filePath, cause }),
        ),
      );
      return entry;
    },
    (effect, { courseUid }) => locks.withLock(courseUid, effect),
  );

  const removeCourse: LearnKnowledgeStore["Service"]["removeCourse"] = Effect.fn(
    "LearnKnowledgeStore.removeCourse",
  )(
    function* (courseUid) {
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
