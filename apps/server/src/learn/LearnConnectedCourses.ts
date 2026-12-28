import type {
  LearnConnectedCourse,
  LearnConnectedCourses as LearnConnectedCoursesList,
  LearnConnectedCoursesInput,
  LearnUpdateConnectedCourseInput,
} from "@heurel/contracts/learn";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import {
  type ConnectedCourseIdentity,
  type ConnectedCourseRead,
  connectedCourseFingerprint,
  connectedCourseSource,
  connectedLiveResults,
  expectedConnectedCourse,
  isSameConnectedCourse,
  type LearnConnectedCourseFile,
} from "./learnConnectedCourseFile.ts";
import { findLearnCourseProjectId, isLearnCourseWriting } from "./learnCourseRuns.ts";
import { type LearnError, LearnMaterialError } from "./LearnErrors.ts";
import * as LearnLibraryService from "./LearnLibraryService.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

/** The courses a course has as material, as it saved them and as they are now. */
export class LearnConnectedCourses extends Context.Service<
  LearnConnectedCourses,
  {
    /** `live` reads each course's folder, one after another. */
    readonly list: (
      input: LearnConnectedCoursesInput,
    ) => Effect.Effect<LearnConnectedCoursesList, LearnError>;
    readonly update: (input: LearnUpdateConnectedCourseInput) => Effect.Effect<void, LearnError>;
  }
>()("heurel/learn/LearnConnectedCourses") {}

const savedView = (saved: LearnMaterialService.LearnSavedCourse) => {
  const { file } = saved;
  if (file === undefined) return { sourceId: saved.sourceId, title: saved.name };
  const { title, clusters, lessons, relationships } = file;
  return {
    sourceId: saved.sourceId,
    title: title.trim() || file.courseId,
    takenAt: file.takenAt,
    picture: { title, clusters, lessons, relationships },
  };
};

const savedResults = (file: LearnConnectedCourseFile | undefined) =>
  file === undefined || file.results === null
    ? {}
    : { results: file.results, resultsAt: file.takenAt };

const isSameWorkspace = (a: string | undefined, b: string | undefined) =>
  a !== undefined &&
  b !== undefined &&
  LearnRegistryRepository.learnRegistryPathKey(a) ===
    LearnRegistryRepository.learnRegistryPathKey(b);

const make = Effect.gen(function* () {
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const library = yield* LearnLibraryService.LearnLibraryService;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const digest = yield* Digest.Digest;

  /** A failed read counts as writing, so it never permits a change. */
  const isWriting = (entry: LearnRegistryRepository.LearnRegistryEntry) =>
    findLearnCourseProjectId(entry).pipe(
      Effect.flatMap((projectId) => isLearnCourseWriting({ ...entry, projectId })),
      Effect.provideService(ProjectService.ProjectService, projects),
      Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
      Effect.orElseSucceed(() => true),
    );

  // A busy results file can stop getTree before it returns the identity. The registry alone
  // cannot vouch for this folder: a different course may have moved in.
  const readAfterFailure = Effect.fn("LearnConnectedCourses.readAfterFailure")(function* (
    workspaceRoot: string,
    courseUid: string,
    expected: ConnectedCourseIdentity,
    error: LearnError,
  ): Effect.fn.Return<ConnectedCourseRead> {
    if (
      error._tag === "LearnCourseNotFoundError" ||
      (error._tag === "LearnWorkspaceInvalidError" && error.reason === "not-found")
    ) {
      return "missing";
    }
    const read = yield* overlay.resolveWorkspace(workspaceRoot).pipe(
      Effect.flatMap(overlay.readIdentity),
      Effect.orElseSucceed(() => undefined),
    );
    if (read === undefined) return "unreadable";
    if (read.status === "missing") {
      if (error._tag === "LearnResultsUnavailableError") return "missing";
      if (expected.pinned && error._tag === "LearnCourseMapError") {
        const found = yield* learn
          .findCourseUid({ workspaceRoot })
          .pipe(Effect.orElseSucceed(() => undefined));
        if (found !== undefined && found.courseUid !== courseUid && !found.isUnreadable) {
          return "missing";
        }
      }
      return "unreadable";
    }
    if (read.status !== "ok") return "unreadable";
    const identityUid = LearnOverlayService.learnIdentityUid(read.identity);
    if (identityUid === undefined) {
      return read.identity.courseId === expected.courseId ? "unreadable" : "missing";
    }
    return {
      courseUid: identityUid,
      courseId: read.identity.courseId,
      courseIdSource: "pinned",
      unreadable: error._tag !== "LearnResultsUnavailableError",
    };
  });

  const look = Effect.fn("LearnConnectedCourses.look")(function* (
    course: LearnMaterialService.LearnSavedCourse,
    entry: LearnRegistryRepository.LearnRegistryEntry,
    expected: ConnectedCourseIdentity,
  ): Effect.fn.Return<LearnConnectedCourse> {
    const { file } = course;
    const view = savedView(course);
    const result = yield* Effect.result(
      learn.getTree({ workspaceRoot: entry.workspaceRoot, showsResultsIssue: true }),
    );
    const read = Result.isSuccess(result)
      ? result.success
      : yield* readAfterFailure(entry.workspaceRoot, course.courseUid, expected, result.failure);
    const source = connectedCourseSource({
      courseUid: course.courseUid,
      file: expected,
      isArchived: entry.archivedAt !== undefined,
      read,
    });
    if (source === "missing" || read === "unreadable") {
      return { ...view, source, newer: false, isWriting: false };
    }
    const found = {
      ...view,
      source,
      workspaceRoot: entry.workspaceRoot,
      isWriting: yield* isWriting(entry),
    };
    if (Result.isFailure(result) || file === undefined) return { ...found, newer: false };
    const tree = result.success;
    const fingerprint = yield* connectedCourseFingerprint(tree).pipe(
      Effect.provideService(Digest.Digest, digest),
    );
    return {
      ...found,
      ...connectedLiveResults(file.lessons, tree),
      newer: fingerprint !== file.fingerprint,
    };
  });

  const list: LearnConnectedCourses["Service"]["list"] = Effect.fn("LearnConnectedCourses.list")(
    function* (input) {
      const saved = yield* materials.listCourses(input.courseUid);
      if (!input.live) {
        return {
          courses: saved.map((course): LearnConnectedCourse => ({
            ...savedView(course),
            source: "unchecked",
            newer: false,
            isWriting: false,
          })),
        };
      }
      let entries = yield* registry.list;
      let refreshed: boolean | undefined;
      const courses: Array<LearnConnectedCourse> = [];
      for (const course of saved) {
        const expected = expectedConnectedCourse({
          file: course.file,
          courseId: course.courseId,
        });
        if (expected === undefined) {
          courses.push({
            ...savedView(course),
            source: "missing",
            ...savedResults(course.file),
            newer: false,
            isWriting: false,
          });
          continue;
        }
        const matches = (entry: LearnRegistryRepository.LearnRegistryEntry) =>
          entry.courseUid === course.courseUid;
        const entry = entries.find(matches);
        let live = entry && (yield* look(course, entry, expected));
        if ((live === undefined || live.source === "missing") && refreshed === undefined) {
          refreshed = yield* Effect.isSuccess(library.listLibrary({}));
          entries = yield* registry.list;
          const moved = entries.find(matches);
          if (moved !== undefined && !isSameWorkspace(moved.workspaceRoot, entry?.workspaceRoot)) {
            live = yield* look(course, moved, expected);
          }
        }
        if (live !== undefined && live.source !== "missing") {
          courses.push(live);
          continue;
        }
        courses.push({
          ...savedView(course),
          source: refreshed ? "missing" : "unreadable",
          ...(refreshed ? savedResults(course.file) : {}),
          newer: false,
          isWriting: false,
        });
      }
      return { courses };
    },
  );

  const readForUpdate = Effect.fn("LearnConnectedCourses.readForUpdate")(function* (
    courseUid: string,
    expected: ConnectedCourseIdentity,
  ) {
    const find = registry.list.pipe(
      Effect.map((entries) => entries.find((entry) => entry.courseUid === courseUid)),
    );
    const read = Effect.fnUntraced(function* (entry: LearnRegistryRepository.LearnRegistryEntry) {
      const tree = yield* learn
        .getTree({ workspaceRoot: entry.workspaceRoot, showsResultsIssue: true })
        .pipe(
          Effect.catchTags({
            LearnCourseNotFoundError: () => Effect.undefined,
            LearnWorkspaceInvalidError: (error) =>
              error.reason === "not-found" ? Effect.undefined : Effect.fail(error),
          }),
        );
      return tree?.courseUid === courseUid && isSameConnectedCourse(expected, tree)
        ? tree
        : undefined;
    });
    const entry = yield* find;
    const tree = entry && (yield* read(entry));
    if (tree !== undefined) return tree;
    yield* library.listLibrary({});
    const moved = yield* find;
    if (moved !== undefined && !isSameWorkspace(moved.workspaceRoot, entry?.workspaceRoot)) {
      const found = yield* read(moved);
      if (found !== undefined) return found;
    }
    return yield* new LearnMaterialError({ reason: "course-unreadable" });
  });

  const update: LearnConnectedCourses["Service"]["update"] = Effect.fn(
    "LearnConnectedCourses.update",
  )(function* (input) {
    yield* materials.updateCourse(input, readForUpdate, isWriting);
  });

  return LearnConnectedCourses.of({ list, update });
});

export const layer = Layer.effect(LearnConnectedCourses, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnMaterialService.layer,
      LearnLibraryService.layer,
      LearnOverlayService.layer,
      LearnRegistryRepository.layer,
    ),
  ),
);
