import type {
  LearnGetKnowledgeInput,
  LearnIdeaChange,
  LearnJoinIdeasInput,
  LearnKeepIdeasApartInput,
  LearnKnowledge as LearnKnowledgeAnswer,
  LearnKnowledgeCourse,
  LearnSeparateIdeaInput,
} from "@heurel/contracts/learn";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";

import type { LearnError } from "./LearnErrors.ts";
import {
  joinIdeas,
  keepIdeasApart,
  learnIdeaCourses,
  type LearnIdeaLinks,
  learnIdeasAnswer,
  rememberLessonIds,
  separateIdea,
} from "./learnIdeas.ts";
import * as LearnKnowledgeStore from "./LearnKnowledgeStore.ts";
import * as LearnLibraryService from "./LearnLibraryService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

const COURSES_AT_ONCE = 4;

/**
 * What the learner can do over all courses. Results stay in their course: this is an index of them
 * that is made again whenever a course is read, and never writes into a course folder.
 */
export class LearnKnowledge extends Context.Service<
  LearnKnowledge,
  {
    readonly get: (
      input: LearnGetKnowledgeInput,
    ) => Effect.Effect<LearnKnowledgeAnswer, LearnError>;
    /** Brings one course up to date in the background, so opening it never waits. */
    readonly courseOpened: (courseUid: string) => Effect.Effect<void>;
    /** These change what the learner decided, and never a result. */
    readonly joinIdeas: (input: LearnJoinIdeasInput) => Effect.Effect<LearnIdeaChange, LearnError>;
    readonly keepApart: (
      input: LearnKeepIdeasApartInput,
    ) => Effect.Effect<LearnIdeaChange, LearnError>;
    readonly separateIdea: (
      input: LearnSeparateIdeaInput,
    ) => Effect.Effect<LearnIdeaChange, LearnError>;
  }
>()("heurel/learn/LearnKnowledge") {}

type Entry = LearnKnowledgeStore.LearnKnowledgeEntry;
type RegistryEntry = LearnRegistryRepository.LearnRegistryEntry;
type Unavailable = Exclude<LearnKnowledgeCourse["source"], "available">;

/** An unplugged course keeps what the learner showed; one that cannot be read may say otherwise now. */
const unavailableEntry = (entry: Entry, source: Unavailable): Entry =>
  entry.source === source
    ? entry
    : {
        ...entry,
        source,
        lessons:
          source === "missing"
            ? entry.lessons
            : entry.lessons.map(({ shownIn: _shownIn, ...lesson }) => ({
                ...lesson,
                state: "unknown",
              })),
      };

/** Whether at least half of the lessons with a result are still there, as for a course's results. */
const isStillIn = (entry: Entry, lessons: Entry["lessons"]) => {
  const slugs = new Set(lessons.map((lesson) => lesson.slug));
  const withResult = entry.lessons.filter((lesson) => lesson.state !== "none");
  return withResult.filter((lesson) => slugs.has(lesson.slug)).length * 2 >= withResult.length;
};

const isAt = (workspaceRoot: string) => {
  const key = LearnRegistryRepository.learnRegistryPathKey(workspaceRoot);
  return (entry: RegistryEntry) =>
    LearnRegistryRepository.learnRegistryPathKey(entry.workspaceRoot) === key;
};

/** The oldest first, so a course keeps its place whatever happens to the others. */
const inOrder = (courses: ReadonlyArray<LearnKnowledgeCourse>) =>
  courses.toSorted(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.courseUid.localeCompare(b.courseUid),
  );

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const library = yield* LearnLibraryService.LearnLibraryService;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const store = yield* LearnKnowledgeStore.LearnKnowledgeStore;
  const random = yield* SecureRandom.SecureRandom;
  const serviceScope = yield* Effect.scope;

  const toCourse = (
    { archivedAt, courseId, courseUid, createdAt, title, workspaceRoot }: RegistryEntry,
    entry: Entry | undefined,
    source: Unavailable = "missing",
  ): LearnKnowledgeCourse => {
    const registered = {
      courseUid,
      workspaceRoot,
      createdAt,
      isArchived: archivedAt !== undefined,
    };
    if (entry === undefined) {
      return {
        ...registered,
        courseId,
        title: title ?? courseId,
        source,
        chapters: [],
        lessons: [],
      };
    }
    const { version: _version, ...picture } = entry;
    return { ...picture, ...registered };
  };

  const markUnavailable = (look: number, course: RegistryEntry, source: Unavailable) =>
    store.saveCourse(look, course, (current) => current && unavailableEntry(current, source));

  const readCourse = Effect.fn("LearnKnowledge.readCourse")(function* (course: RegistryEntry) {
    const { courseUid, workspaceRoot } = course;
    const look = yield* store.beginLook;
    const read = yield* learn.readKnowledge({ workspaceRoot }).pipe(
      Effect.catchTags({
        LearnWorkspaceInvalidError: () => Effect.succeed("missing" as const),
        LearnCourseNotFoundError: () => Effect.succeed("missing" as const),
      }),
      Effect.catch((cause) =>
        Effect.logWarning("Could not read a Learn course for the map of all courses.", {
          courseUid,
          cause,
        }).pipe(Effect.as("unreadable" as const)),
      ),
    );
    if (typeof read === "string") return yield* markUnavailable(look, course, read);
    const { courseUid: foundUid, ...picture } = read;
    const isOnlyOneThere = (yield* registry.list).filter(isAt(workspaceRoot)).length === 1;
    const readAt = DateTime.formatIso(yield* DateTime.now);
    const entry = yield* store.saveCourse(look, course, (current) => {
      // Without a uid the only entry there owns the folder, unless its lessons are not in it. The
      // course id says nothing: with its private folder, a course can lose the one it had.
      const isSameCourse =
        foundUid === undefined
          ? isOnlyOneThere && (current === undefined || isStillIn(current, picture.lessons))
          : foundUid === courseUid;
      return isSameCourse
        ? { version: 1, courseUid, source: "available", readAt, ...picture }
        : current && unavailableEntry(current, "missing");
    });
    if (entry?.source === "available") {
      yield* store
        .changeLinks((links) => Effect.succeed({ next: rememberLessonIds(links, entry) }))
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not note the lesson ids of a Learn course.", {
              courseUid,
              cause,
            }),
          ),
        );
    }
    return entry;
  });

  const refreshAll = Effect.fn("LearnKnowledge.refreshAll")(function* () {
    const libraryLook = yield* store.beginLook;
    const rows = (yield* library.listLibrary({})).courses.filter(
      (row) => row.issue !== "duplicate",
    );
    const entries = new Map((yield* registry.list).map((entry) => [entry.courseUid, entry]));
    // The saved answer shows the library's courses too, so what it left out loses its picture.
    const shown = new Set<string>(rows.map((row) => row.courseUid));
    yield* Effect.forEach(
      [...entries.keys()].filter((courseUid) => !shown.has(courseUid)),
      (courseUid) =>
        store.removeCourse(courseUid, libraryLook).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not remove the saved picture of a Learn course.", {
              courseUid,
              cause,
            }),
          ),
        ),
      { concurrency: COURSES_AT_ONCE },
    );
    const courses = yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* (row) {
        const course = entries.get(row.courseUid);
        // Deleted since the library was read.
        if (course === undefined) return [];
        if (row.issue !== undefined) {
          const source = row.issue === "missing_folder" ? "missing" : "unreadable";
          return [toCourse(course, yield* markUnavailable(libraryLook, course, source), source)];
        }
        return [toCourse(course, yield* readCourse(course), "unreadable")];
      }),
      { concurrency: COURSES_AT_ONCE },
    );
    const left = new Set((yield* registry.list).map((entry) => entry.courseUid));
    return courses.flat().filter((course) => left.has(course.courseUid));
  });

  const savedCourses = Effect.fn("LearnKnowledge.savedCourses")(function* () {
    const courses = yield* Effect.forEach(
      yield* registry.list,
      Effect.fnUntraced(function* (course) {
        const entry = yield* store.getCourse(course.courseUid);
        return entry === undefined ? [] : [toCourse(course, entry)];
      }),
      { concurrency: 8 },
    );
    return courses.flat();
  });

  let running: Fiber.Fiber<ReadonlyArray<LearnKnowledgeCourse>, LearnError> | undefined;
  /** One at a time, for everyone who asks. In the server's scope, so none of them can end it. */
  const refreshedCourses = Effect.suspend(() =>
    running === undefined
      ? refreshAll().pipe(
          Effect.ensuring(
            Effect.sync(() => {
              running = undefined;
            }),
          ),
          Effect.forkIn(serviceScope),
          Effect.tap((fiber) =>
            Effect.sync(() => {
              running = fiber;
            }),
          ),
        )
      : Effect.succeed(running),
  ).pipe(Effect.flatMap(Fiber.join));

  const refreshInBackground = Effect.fn("LearnKnowledge.refreshInBackground")(
    function* (courseUid: string) {
      const entries = yield* registry.list;
      const course = entries.find((entry) => entry.courseUid === courseUid);
      if (course === undefined) return;
      // Only a refresh of all courses knows whether this is a copy, which the library leaves out.
      const mayBeCopy = entries.some(
        (entry) =>
          entry.courseId === course.courseId &&
          LearnRegistryRepository.compareLearnCourseOriginal(entry, course) < 0,
      );
      if (mayBeCopy && (yield* store.getCourse(course.courseUid)) === undefined) return;
      yield* readCourse(course);
    },
    Effect.forkIn(serviceScope),
    Effect.asVoid,
  );

  yield* learn.onResultSaved(({ courseUid }) => refreshInBackground(courseUid));

  const ideaCourses = (courses: ReadonlyArray<LearnKnowledgeCourse>) =>
    Effect.map(registry.list, (entries) =>
      learnIdeaCourses(
        inOrder(courses),
        new Map(
          entries.flatMap(({ courseUid, forkedFrom }) =>
            forkedFrom === undefined ? [] : [[courseUid, forkedFrom] as const],
          ),
        ),
      ),
    );

  const get: LearnKnowledge["Service"]["get"] = Effect.fn("LearnKnowledge.get")(function* ({
    live,
  }) {
    const courses = yield* live ? refreshedCourses : savedCourses();
    const { areDamaged, links } = yield* store.links;
    return {
      ...learnIdeasAnswer(links, yield* ideaCourses(courses)),
      ...(areDamaged ? { areIdeasDamaged: true } : {}),
      courses: inOrder(courses),
    };
  });

  /** From the saved pictures, which are what the learner saw. */
  const changeIdeas = (
    change: (
      links: LearnIdeaLinks,
      courses: ReturnType<typeof learnIdeaCourses>,
    ) => ReturnType<typeof joinIdeas>,
  ) =>
    store
      .changeLinks((links) =>
        Effect.gen(function* () {
          return change(links, yield* ideaCourses(yield* savedCourses()));
        }),
      )
      .pipe(Effect.map(({ outcome }): LearnIdeaChange => ({ outcome })));

  const join: LearnKnowledge["Service"]["joinIdeas"] = Effect.fn("LearnKnowledge.joinIdeas")(
    function* ({ evenIfKeptApart = false, lessons }) {
      const id = yield* random.uuidV4().pipe(Effect.orDie);
      return yield* changeIdeas((links, courses) =>
        joinIdeas(links, courses, { lessons, evenIfKeptApart, id }),
      );
    },
  );

  const keepApart: LearnKnowledge["Service"]["keepApart"] = Effect.fn("LearnKnowledge.keepApart")(
    function* (input) {
      return yield* changeIdeas((links, courses) => keepIdeasApart(links, courses, input));
    },
  );

  const separate: LearnKnowledge["Service"]["separateIdea"] = Effect.fn(
    "LearnKnowledge.separateIdea",
  )(function* (input) {
    return yield* changeIdeas((links, courses) => separateIdea(links, courses, input));
  });

  return LearnKnowledge.of({
    get,
    courseOpened: refreshInBackground,
    joinIdeas: join,
    keepApart,
    separateIdea: separate,
  });
});

export const layer = Layer.effect(LearnKnowledge, make).pipe(
  Layer.provide(Layer.mergeAll(LearnRegistryRepository.layer, LearnKnowledgeStore.layer)),
);
