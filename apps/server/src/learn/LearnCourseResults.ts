import {
  LEARN_START_FROM_ZERO,
  type LearnCourseIdSource,
  type LearnResultsChoice,
  type LearnResultsIssue,
  type LearnResultsList,
} from "@heurel/contracts/learn";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { deriveLearnCourseId } from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { ServerActivation } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  type LearnError,
  LearnOtherCourseError,
  LearnOtherResultsError,
  LearnResultsChangedError,
  LearnResultsIssueError,
  LearnResultsUnavailableError,
  type LearnResultsUnavailableReason,
  LearnStorageError,
} from "./LearnErrors.ts";
import type { LearnLesson, LearnMapLesson } from "./learnLessonRules.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import {
  EMPTY_LEARN_RECORDS,
  type LearnIdentityRead,
  type LearnProgress,
  type LearnProgressRecords,
  learnIdentityOf,
  learnIdentityUid,
  type LearnWorkspace,
} from "./LearnOverlayService.ts";
import {
  LEARN_FIRST_RESULTS_KEY,
  type LearnProgressHead,
  type LearnProgressOverview,
  type LearnProgressView,
} from "./learnProgressRows.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnSafetyCopies from "./LearnSafetyCopies.ts";

/** What is in a course folder, before its map is read. */
export interface LearnFoundCourse {
  readonly workspace: LearnWorkspace;
  readonly courseId: string;
  readonly idSource: LearnCourseIdSource;
  /** Undefined until the course is opened for the first time. */
  readonly courseUid?: string | undefined;
  readonly file: string;
  readonly identity: LearnIdentityRead;
  readonly contents:
    | { readonly status: "good"; readonly head: LearnProgressHead }
    | { readonly status: "none" | "damaged" };
}

export const learnResultsKeyOf = ({ contents }: LearnFoundCourse) =>
  contents.status === "good" ? contents.head.resultsKey : LEARN_FIRST_RESULTS_KEY;

/** The parts of a course that its results need. */
export interface LearnCourseMap {
  readonly map: ReadonlyArray<LearnMapLesson>;
  readonly overview: (progress: LearnProgress) => LearnProgressOverview;
}

export interface LearnCourseState extends LearnProgressRecords {
  readonly found: LearnFoundCourse;
  readonly lessons: ReadonlyArray<LearnLesson>;
  readonly lessonIds: ReadonlyMap<string, string>;
  /** While set, nothing can be saved, and the records may not be the learner's latest. */
  readonly issue?: LearnResultsIssue | undefined;
}

/** What a course's last save noted down. With an issue it may not be the learner's latest. */
export interface LearnCourseSummary extends LearnProgressOverview {
  readonly lastActiveAt?: string | undefined;
  readonly introSeenAt?: string | undefined;
  readonly handoff?: string | undefined;
  readonly resultsIssue?: LearnResultsIssue | undefined;
}

export interface LearnCourseChange<A> {
  readonly records: LearnProgressRecords;
  readonly value: A;
}

/**
 * Commit-boundary metadata captured at the exact moment a learner progress save or results choice
 * commits, before post-commit identity/copy I/O or lock release.
 */
export interface LearnCommittedResult {
  readonly workspaceRoot: string;
  readonly courseUid: string;
  readonly savedAtMs: number;
  /** Monotonic per-course revision bumped synchronously at the SQLite commit boundary. */
  readonly revision: number;
  readonly autoWriteEligible: boolean;
  readonly autoWriteGeneration: number;
}

/**
 * Decides which results a course uses, and is the only way to change them. A course folder can be
 * moved, copied, restored from a backup or cleaned with everything in it, so what is in the folder
 * is compared with the safety copies first. When both could be right, the learner decides.
 */
export class LearnCourseResults extends Context.Service<
  LearnCourseResults,
  {
    /** Format version this server reads and writes; exposed so callers can upgrade lazily via `open`. */
    readonly supportedVersion: number;
    readonly find: (
      workspace: LearnWorkspace,
      authoredId: string | undefined,
    ) => Effect.Effect<LearnFoundCourse, LearnError>;
    /** Reads the results as they are, and never changes a course. */
    readonly look: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
    ) => Effect.Effect<LearnCourseState, LearnError>;
    /** The short form of `look`, which reads the course's lessons only when it has to. */
    readonly lookAtSummary: (
      found: LearnFoundCourse,
      readCourse: () => Effect.Effect<LearnCourseMap, LearnError>,
    ) => Effect.Effect<LearnCourseSummary, LearnError>;
    /** The learner opens the course: brings its results into `progress.sqlite` and up to date. */
    readonly open: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
    ) => Effect.Effect<LearnCourseState, LearnError>;
    /** Changes the newest results in one step. `change` runs again when another app was faster. */
    readonly save: <A>(
      state: LearnCourseState,
      course: LearnCourseMap,
      change: (current: LearnCourseState) => Result.Result<LearnCourseChange<A>, LearnError>,
      options?: {
        readonly trackAutoWriteRevision?: boolean | ((value: A) => boolean) | undefined;
      },
    ) => Effect.Effect<
      {
        readonly value: A;
        readonly state: LearnCourseState;
        readonly committedResult: LearnCommittedResult;
      },
      LearnError
    >;
    /** Follows the map after a tutor run. Does nothing in a course without `progress.sqlite`. */
    readonly followMap: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
      runStartRev?: number,
    ) => Effect.Effect<void, LearnError>;
    /** Every set of results that the learner can choose. */
    readonly list: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
    ) => Effect.Effect<LearnResultsList, LearnError>;
    /** Uses other results. What the course has now stays in the list. */
    readonly choose: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
      answer: { readonly choiceId: string; readonly seen: string },
    ) => Effect.Effect<LearnCommittedResult, LearnError>;
    /** Makes a copied course its own, with the results that it has. */
    readonly separate: (
      found: LearnFoundCourse,
      course: { readonly courseUid: string; readonly courseId: string },
      original: { readonly courseUid: string; readonly workspaceRoot: string },
    ) => Effect.Effect<void, LearnError>;
    /**
     * The course's uid, made now for one that has none yet. Fails for a course whose results are in
     * question, because its uid may be too.
     */
    readonly ensureCourseUid: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
    ) => Effect.Effect<string, LearnError>;
    /** The last safety copy before the course folder is deleted. */
    readonly keepBeforeDelete: (
      found: LearnFoundCourse,
      course: LearnCourseMap,
    ) => Effect.Effect<void, LearnError>;
    /** Latest synchronously committed progress revision for `courseUid` in this process. */
    readonly currentRevision: (courseUid: string) => number;
  }
>()("heurel/learn/LearnCourseResults") {}

const HERE = "here";

type ResultsFailure =
  | LearnProgressStore.LearnProgressError
  | LearnSafetyCopies.LearnSafetyCopyError
  | LearnError;

const REASON_BY_ERRNO: Readonly<Record<string, LearnResultsUnavailableReason>> = {
  EACCES: "no-permission",
  EPERM: "no-permission",
  EROFS: "no-permission",
  EBUSY: "busy",
  ENOSPC: "disk-full",
  EDQUOT: "disk-full",
};

/** Looks for what the file system said, however many errors were wrapped around it. */
export const unavailableReason = (cause: unknown): LearnResultsUnavailableReason => {
  if (typeof cause !== "object" || cause === null) return "failed";
  const { cause: inner, code, reason } = cause as Record<string, unknown>;
  if (typeof code === "string" && code in REASON_BY_ERRNO) return REASON_BY_ERRNO[code]!;
  return unavailableReason(typeof reason === "object" && reason !== null ? reason : inner);
};

const toLearnError =
  (operation: "read" | "save") =>
  (error: ResultsFailure): LearnError => {
    switch (error._tag) {
      case "LearnProgressDamagedError":
      case "LearnProgressMissingError":
        return new LearnResultsIssueError({ issue: "results-missing" });
      case "LearnProgressUpdateError":
        return new LearnResultsIssueError({ issue: "update-failed" });
      case "LearnProgressVersionError":
        return new LearnResultsIssueError({
          issue: error.version > error.supported ? "newer-app" : "update-failed",
        });
      case "LearnProgressUnavailableError":
        return new LearnResultsUnavailableError({ operation, reason: error.reason, cause: error });
      case "LearnSafetyCopyError":
      case "LearnStorageError":
        return new LearnResultsUnavailableError({
          operation,
          reason: unavailableReason(error),
          cause: error,
        });
      default:
        return error;
    }
  };

/** What a list of choices was made from; an answer to an older list is asked again. */
const signatureOf = ({ contents, identity }: LearnFoundCourse) =>
  contents.status === "good"
    ? `file:${contents.head.uid}:${contents.head.rev}`
    : `${contents.status}:${identity.status}`;

/** A set of results, however often Heurel copied it and under whatever name. */
const choiceIdOf = (uid: string, fingerprint: string) => `${uid}/${fingerprint}`;

/** What the file holds cannot be understood. Every other error only means "not now". */
const isUnreadableContent = (error: LearnError) =>
  error._tag === "LearnStorageError" && Schema.isSchemaError(error.cause);

const toChoice = (summary: LearnProgressOverview & { readonly savedAt?: string | undefined }) => ({
  title: summary.title,
  ...(summary.savedAt === undefined ? {} : { savedAt: summary.savedAt }),
  ...(summary.activeLesson === undefined ? {} : { lastLessonTitle: summary.activeLesson.title }),
  finishedLessons: summary.finished,
  totalLessons: summary.total,
});

/** What {@link LearnCourseResults} knows about the results before it reads or changes them. */
interface Verdict {
  readonly found: LearnFoundCourse;
  readonly issue?: LearnResultsIssue | undefined;
  /** The JSON results from before `progress.sqlite`, when they are all there is in the folder. */
  readonly oldResults?: LearnProgressRecords | undefined;
  readonly needsSafetyCopy: boolean;
}

interface LearnOfferedCopy extends LearnSafetyCopies.LearnSafetyCopy {
  readonly choiceId: string;
  readonly fromOtherFolder: boolean;
}

const make = Effect.gen(function* () {
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const store = yield* LearnProgressStore.LearnProgressStore;
  const copies = yield* LearnSafetyCopies.LearnSafetyCopies;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const serverSettings = Option.getOrUndefined(
    yield* Effect.serviceOption(ServerSettings.ServerSettingsService),
  );
  // While an app update is tried out, the older app may come back and must find what it can read.
  const activated = (yield* ServerActivation) ?? Effect.void;
  const locks = yield* KeyedLock.make<string>();
  /** Courses that show their old results, because this folder allowed no import. */
  const blockedImports = new Set<string>();
  const committedRevisions = new Map<string, number>();
  const currentRevision = (courseUid: string) => committedRevisions.get(courseUid) ?? 0;

  const captureCommittedResult = Effect.fnUntraced(function* (
    workspaceRoot: string,
    courseUid: string,
    trackAutoWriteRevision = false,
  ): Effect.fn.Return<LearnCommittedResult> {
    const autoWrite = serverSettings?.readAutoWriteState();
    const savedAtMs = DateTime.toEpochMillis(yield* DateTime.now);
    const revision = trackAutoWriteRevision
      ? currentRevision(courseUid) + 1
      : currentRevision(courseUid);
    if (trackAutoWriteRevision) {
      committedRevisions.set(courseUid, revision);
    }
    return {
      workspaceRoot,
      courseUid,
      savedAtMs,
      revision,
      autoWriteEligible: autoWrite?.enabled ?? false,
      autoWriteGeneration: autoWrite?.generation ?? 0,
    };
  });

  const readContents = Effect.fnUntraced(function* (file: string) {
    return yield* Effect.gen(function* () {
      const head = yield* store.head(file);
      if (head === undefined) return { status: "none" } as const;
      const damaged = yield* copies.hasDamage(file);
      return damaged ? ({ status: "damaged" } as const) : ({ status: "good", head } as const);
    }).pipe(
      Effect.catchTags({
        LearnProgressDamagedError: () => Effect.succeed({ status: "damaged" } as const),
      }),
    );
  });

  const withHead = (found: LearnFoundCourse, head: LearnProgressHead): LearnFoundCourse => ({
    ...found,
    courseId: head.courseId,
    idSource: "pinned",
    courseUid: head.uid,
    contents: { status: "good", head },
  });

  /**
   * The progress file knows best which course this is, then an identity with a uid. Otherwise an
   * authored id wins, then the pinned id. Before anything is pinned the folder name decides, except
   * that a course whose folder was renamed keeps the results it already has: with none under the
   * folder's name and exactly one old progress file here, that id is kept.
   */
  const find: LearnCourseResults["Service"]["find"] = Effect.fn("LearnCourseResults.find")(
    function* (workspace, authoredId) {
      const file = yield* overlay.progressFile(workspace);
      const identityRead = yield* overlay.readIdentity(workspace);
      const contents = yield* readContents(file);
      const identity = learnIdentityOf(identityRead);
      const courseUid = learnIdentityUid(identity);
      const toFound = (courseId: string, idSource: LearnCourseIdSource): LearnFoundCourse => ({
        workspace,
        courseId,
        idSource,
        courseUid,
        file,
        identity: identityRead,
        contents,
      });
      if (contents.status === "good") return withHead(toFound("", "pinned"), contents.head);
      if (identity !== undefined && courseUid !== undefined) {
        return toFound(identity.courseId, "pinned");
      }
      const derived = deriveLearnCourseId({
        workspaceRoot: workspace.root,
        metadataId: authoredId,
      });
      if (authoredId !== undefined && derived === authoredId) return toFound(derived, "authored");
      if (identity !== undefined) return toFound(identity.courseId, "pinned");
      const withProgress = yield* overlay.listProgressCourseIds(workspace);
      const adopted =
        !withProgress.includes(derived) && withProgress.length === 1 ? withProgress[0] : undefined;
      return toFound(adopted ?? derived, "folder");
    },
    Effect.mapError(toLearnError("read")),
  );

  const newestRevOf = (uid: string, found: LearnFoundCourse) =>
    copies.newestRev({ uid, workspaceRoot: found.workspace.root });

  /** Whether there are results, and at least half of their lessons are in the map. */
  const fitsMap = (head: LearnProgressHead, { map }: LearnCourseMap) => {
    const slugs = new Set(map.map((lesson) => lesson.slug));
    const { resultSlugs } = head.summary;
    if (resultSlugs.length === 0) return false;
    return resultSlugs.filter((slug) => slugs.has(slug)).length * 2 >= resultSlugs.length;
  };

  /** Safety copies that may be this course's results, although the folder has no such file. */
  const findLostResults = Effect.fnUntraced(function* (
    found: LearnFoundCourse,
    course: LearnCourseMap,
  ) {
    if (found.courseUid !== undefined) return yield* copies.list({ uid: found.courseUid });
    const madeHere = yield* copies.list({ workspaceRoot: found.workspace.root });
    return madeHere.filter(({ head }) => fitsMap(head, course));
  });

  /** The old JSON results, or a failure when they are there and broken. */
  const readOldResults = Effect.fnUntraced(function* ({ courseId, workspace }: LearnFoundCourse) {
    const old = yield* overlay.readOldResults(workspace, courseId).pipe(Effect.result);
    return Result.isFailure(old) && !isUnreadableContent(old.failure) ? yield* old.failure : old;
  });

  const judge = Effect.fn("LearnCourseResults.judge")(function* (
    found: LearnFoundCourse,
    course: LearnCourseMap,
  ): Effect.fn.Return<Verdict, ResultsFailure> {
    const { contents, identity } = found;
    if (identity.status === "newer-app") {
      return { found, issue: "newer-app", needsSafetyCopy: false };
    }
    if (contents.status === "good") {
      const { head } = contents;
      if (head.version > store.supportedVersion) {
        return { found, issue: "newer-app", needsSafetyCopy: false };
      }
      const newest = yield* newestRevOf(head.uid, found).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not look for newer Learn results.", { cause }),
        ),
        Effect.orElseSucceed(() => undefined),
      );
      if (newest === undefined || newest <= head.rev) {
        return { found, needsSafetyCopy: newest !== head.rev };
      }
      // Another app may have saved, and copied that, since the file was read.
      const latest = yield* store.head(found.file);
      return latest !== undefined && latest.uid === head.uid && latest.rev >= newest
        ? { found: withHead(found, latest), needsSafetyCopy: latest.rev > newest }
        : { found, issue: "other-results", needsSafetyCopy: false };
    }
    const old = yield* readOldResults(found);
    const oldResults = Result.getOrUndefined(old);
    const issue = (reason: LearnResultsIssue): Verdict => ({
      found,
      issue: reason,
      oldResults,
      needsSafetyCopy: false,
    });
    const hadProgressFile =
      contents.status === "damaged" ||
      identity.status === "broken" ||
      learnIdentityOf(identity)?.version === 3;
    if (hadProgressFile) return issue("results-missing");
    if ((yield* findLostResults(found, course)).length > 0) {
      return issue(oldResults === undefined ? "results-missing" : "other-results");
    }
    if (Result.isFailure(old)) return issue("update-failed");
    return { found, oldResults, needsSafetyCopy: false };
  });

  const toState = Effect.fnUntraced(function* (
    { found, issue, oldResults }: Verdict,
    { map }: LearnCourseMap,
  ): Effect.fn.Return<LearnCourseState, ResultsFailure> {
    const withoutFile = (reason: LearnResultsIssue | undefined): LearnCourseState => ({
      ...(oldResults ?? EMPTY_LEARN_RECORDS),
      found,
      lessons: [],
      lessonIds: new Map(),
      issue: reason,
    });
    if (found.contents.status !== "good" || issue === "newer-app") return withoutFile(issue);
    if (found.contents.head.version !== store.supportedVersion) {
      return withoutFile(issue ?? "update-failed");
    }
    const view = yield* store.read(found.file, { map }).pipe(
      Effect.catchTags({
        LearnProgressDamagedError: () => Effect.as(copies.reportDamage(found.file), undefined),
      }),
    );
    return view === undefined
      ? withoutFile("results-missing")
      : { ...toRecords(view), found, issue };
  });

  const toRecords = ({ lessonIds, lessons, progress, routes }: LearnProgressView) => ({
    lessonIds,
    lessons,
    progress,
    routes,
  });

  const look: LearnCourseResults["Service"]["look"] = Effect.fn("LearnCourseResults.look")(
    function* (found, course) {
      return yield* toState(yield* judge(found, course), course);
    },
    Effect.mapError(toLearnError("read")),
  );

  const lookAtSummary: LearnCourseResults["Service"]["lookAtSummary"] = Effect.fn(
    "LearnCourseResults.lookAtSummary",
  )(
    function* (found, readCourse) {
      const course = found.contents.status === "good" ? UNREAD_COURSE : yield* readCourse();
      const verdict = yield* judge(found, course);
      const { contents } = verdict.found;
      if (contents.status === "good") {
        const { resultSlugs: _slugs, savedAt: _savedAt, ...summary } = contents.head.summary;
        return { ...summary, resultsIssue: verdict.issue };
      }
      const { progress } = verdict.oldResults ?? EMPTY_LEARN_RECORDS;
      return {
        ...course.overview(progress),
        lastActiveAt: progress.lastActiveAt,
        introSeenAt: progress.introSeenAt,
        handoff: progress.lastSessionHandoff?.summary,
        resultsIssue: verdict.issue,
      };
    },
    Effect.mapError(toLearnError("read")),
  );

  /** This app's uid for the folder, unless it is known to belong to results from somewhere else. */
  const newCourseUid = Effect.fnUntraced(function* ({ workspace }: LearnFoundCourse) {
    const entry = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
      yield* registry.list,
      workspace.root,
    );
    if (entry !== undefined && (yield* copies.list({ uid: entry.courseUid })).length === 0) {
      return entry.courseUid;
    }
    return yield* Effect.orDie(random.uuidV4());
  });

  /**
   * Makes `identity.json` say what the progress file says. A course with another id there is one
   * whose Separate was interrupted, so its patches and proposals follow first.
   */
  const writeIdentity = Effect.fn("LearnCourseResults.writeIdentity")(function* (
    { identity: read, workspace }: LearnFoundCourse,
    course: LearnProgressStore.LearnNewCourse,
  ) {
    if (read.status === "newer-app") return;
    const identity = learnIdentityOf(read);
    const uid = learnIdentityUid(identity);
    const isSame =
      identity !== undefined &&
      identity.courseId === course.courseId &&
      (uid === undefined || uid === course.uid);
    if (isSame && identity.version === 3) return;
    if (identity !== undefined && !isSame) {
      yield* overlay.copyCourseData(workspace, identity.courseId, course.courseId);
    }
    const forkedFrom =
      identity === undefined || isSame
        ? undefined
        : {
            ...(uid === undefined ? {} : { courseUid: uid }),
            courseId: identity.courseId,
            workspaceRoot: workspace.root,
          };
    yield* overlay.writeIdentity(workspace, {
      ...(isSame ? identity : {}),
      ...(forkedFrom === undefined ? {} : { forkedFrom }),
      version: 3,
      courseId: course.courseId,
      courseUid: course.uid,
    });
  });

  /** The progress file already has the course, so a failure can wait for the next opening. */
  const finishIdentity = (found: LearnFoundCourse, course: LearnProgressStore.LearnNewCourse) =>
    writeIdentity(found, course).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not write the identity of a Learn course.", { cause }),
      ),
    );

  const toCourseFile = ({ file, workspace }: LearnFoundCourse) => ({
    file,
    workspaceRoot: workspace.root,
  });

  const importOldResults = Effect.fn("LearnCourseResults.importOldResults")(function* (
    found: LearnFoundCourse,
    course: LearnCourseMap,
    records: LearnProgressRecords,
  ) {
    yield* activated;
    yield* overlay.ensureDataFolder(found.workspace);
    yield* store.importCourse(found.file, {
      course: { uid: found.courseUid ?? (yield* newCourseUid(found)), courseId: found.courseId },
      map: course.map,
      records,
      overview: course.overview(records.progress),
    });
    blockedImports.delete(found.file);
    // Another app can have been faster, and its uid counts then.
    const contents = yield* readContents(found.file);
    if (contents.status !== "good") {
      return yield* new LearnResultsIssueError({ issue: "results-missing" });
    }
    const imported = withHead(found, contents.head);
    yield* finishIdentity(imported, contents.head);
    yield* copies.copyInBackground(toCourseFile(imported));
    return imported;
  });

  const open: LearnCourseResults["Service"]["open"] = Effect.fn("LearnCourseResults.open")(
    function* (found, course) {
      const verdict = yield* judge(found, course);
      const { issue, needsSafetyCopy, oldResults } = verdict;
      if (issue !== undefined) return yield* toState(verdict, course);
      const { contents, file } = verdict.found;
      if (contents.status === "good") {
        const { head } = contents;
        if (head.version < store.supportedVersion) {
          yield* activated;
          const updated = yield* copies.copyNow(toCourseFile(found), "update").pipe(
            Effect.andThen(store.updateFormat(file)),
            Effect.andThen(store.head(file)),
            Effect.tapError((cause) =>
              Effect.logWarning("Could not update the results of a Learn course.", { cause }),
            ),
            Effect.orElseSucceed(() => undefined),
          );
          return yield* updated === undefined
            ? toState({ ...verdict, issue: "update-failed" }, course)
            : toState({ ...verdict, found: withHead(found, updated) }, course);
        }
        yield* finishIdentity(verdict.found, head);
        if (needsSafetyCopy) yield* copies.copyInBackground(toCourseFile(found));
        return yield* toState(verdict, course);
      }
      if (oldResults === undefined || blockedImports.has(file)) {
        return yield* toState(verdict, course);
      }
      return yield* importOldResults(found, course, oldResults).pipe(
        Effect.flatMap((imported) => toState({ found: imported, needsSafetyCopy: false }, course)),
        Effect.catchTags({
          LearnProgressUpdateError: () => toState({ ...verdict, issue: "update-failed" }, course),
          LearnProgressUnavailableError: () => showOldResults(verdict, course),
          LearnStorageError: () => showOldResults(verdict, course),
        }),
      );
    },
    (effect, found) => locks.withLock(found.file, effect),
    Effect.mapError(toLearnError("read")),
  );

  /** In a folder that Heurel may not write to, only a save tells the learner about it. */
  const showOldResults = (verdict: Verdict, course: LearnCourseMap) => {
    blockedImports.add(verdict.found.file);
    return toState(verdict, course);
  };

  const refuse = (issue: LearnResultsIssue) => new LearnResultsIssueError({ issue });

  const save = Effect.fn("LearnCourseResults.save")(
    function* <A>(
      state: LearnCourseState,
      course: LearnCourseMap,
      change: (current: LearnCourseState) => Result.Result<LearnCourseChange<A>, LearnError>,
      options?: {
        readonly trackAutoWriteRevision?: boolean | ((value: A) => boolean) | undefined;
      },
    ) {
      if (state.issue !== undefined) return yield* refuse(state.issue);
      let found = state.found;
      let create: LearnProgressStore.LearnNewCourse | undefined;
      if (found.contents.status !== "good") {
        const oldResults = yield* overlay.readOldResults(found.workspace, found.courseId);
        if (oldResults !== undefined) {
          found = yield* locks.withLock(found.file, importOldResults(found, course, oldResults));
        } else {
          yield* activated;
          yield* overlay.ensureDataFolder(found.workspace);
          create = {
            uid: found.courseUid ?? (yield* newCourseUid(found)),
            courseId: found.courseId,
          };
        }
      }
      const expected = found;
      const resultsKey = learnResultsKeyOf(state.found);
      const saved = yield* store.save(found.file, {
        map: course.map,
        create,
        update: (view) => {
          const isExpected =
            view.courseId === expected.courseId &&
            (expected.courseUid === undefined || view.uid === expected.courseUid);
          if (!isExpected) {
            return Result.fail(
              new LearnOtherCourseError({ workspaceRoot: expected.workspace.root }),
            );
          }
          if (view.resultsKey !== resultsKey) {
            return Result.fail(
              new LearnOtherResultsError({ workspaceRoot: expected.workspace.root }),
            );
          }
          return Result.map(
            change({ ...toRecords(view), found: expected }),
            ({ records, value }) => ({
              records,
              value,
              overview: course.overview(records.progress),
            }),
          );
        },
      });
      const after = withHead(expected, saved.head);
      // Capture eligibility, generation, UID, and timestamp right at the transaction commit boundary
      // before post-commit identity file writes or safety-copy scheduling. Only eligibility-affecting
      // operations advance the revision so ordinary navigation (`recordOpened`, `setDepth`, etc.)
      // never cancels a qualifying automatic chapter (R10 H1).
      const trackRevision =
        typeof options?.trackAutoWriteRevision === "function"
          ? options.trackAutoWriteRevision(saved.value)
          : options?.trackAutoWriteRevision === true;
      const committedResult = yield* captureCommittedResult(
        after.workspace.root,
        saved.head.uid,
        trackRevision,
      );
      yield* finishIdentity(after, saved.head);
      yield* copies.copyInBackground(toCourseFile(after));
      return {
        value: saved.value,
        state: { ...toRecords(saved.view), found: after },
        committedResult,
      };
    },
    Effect.mapError(toLearnError("save")),
  );

  const followMap: LearnCourseResults["Service"]["followMap"] = Effect.fn(
    "LearnCourseResults.followMap",
  )(
    function* (found, course, runStartRev) {
      const { issue } = yield* judge(found, course);
      if (found.contents.status !== "good" || issue !== undefined) return;
      if (found.contents.head.version !== store.supportedVersion) return;
      const followed = yield* store.followMap(found.file, { ...course, runStartRev });
      if (followed) yield* copies.copyInBackground(toCourseFile(found));
    },
    Effect.mapError(toLearnError("save")),
  );

  /**
   * The copies that the learner can choose, newest first and each content once. When the file is
   * good and only older than its copies, those are the question. Otherwise it is every copy that
   * can be this course, also from another folder.
   */
  const listCopies = Effect.fnUntraced(function* (
    { found, issue }: Verdict,
    course: LearnCourseMap,
  ) {
    const { courseUid } = found;
    const madeHere = yield* copies.list({ workspaceRoot: found.workspace.root });
    const isOwn = ({ head }: LearnSafetyCopies.LearnSafetyCopy) => head.uid === courseUid;
    const onlyOwn = found.contents.status === "good" && issue === "other-results";
    const inThisFolder = madeHere.filter(
      (copy) => isOwn(copy) || (!onlyOwn && fitsMap(copy.head, course)),
    );
    const filesHere = new Set(madeHere.map((copy) => copy.file));
    const elsewhere =
      onlyOwn || courseUid === undefined
        ? []
        : (yield* copies.list({ uid: courseUid })).filter((copy) => !filesHere.has(copy.file));
    const newestFirst = [...elsewhere, ...inThisFolder].toSorted(
      (a, b) =>
        b.head.summary.savedAt.localeCompare(a.head.summary.savedAt) || b.head.rev - a.head.rev,
    );
    const byContent = new Map<string, LearnOfferedCopy>();
    for (const copy of newestFirst) {
      const fingerprint = yield* copies.fingerprint(copy.file);
      if (fingerprint === undefined) continue;
      const choiceId = choiceIdOf(copy.head.uid, fingerprint);
      if (byContent.has(choiceId)) continue;
      byContent.set(choiceId, { ...copy, choiceId, fromOtherFolder: !filesHere.has(copy.file) });
    }
    return [...byContent.values()];
  });

  const list: LearnCourseResults["Service"]["list"] = Effect.fn("LearnCourseResults.list")(
    function* (found, course): Effect.fn.Return<LearnResultsList, ResultsFailure> {
      const verdict = yield* judge(found, course);
      const { issue, oldResults } = verdict;
      const { contents } = verdict.found;
      const seen = signatureOf(verdict.found);
      if (issue === "newer-app") return { issue, choices: [], seen };
      const oldOverview = oldResults && course.overview(oldResults.progress);
      const hereSummary =
        contents.status === "good"
          ? contents.head.summary
          : oldResults &&
            oldOverview && {
              ...oldOverview,
              savedAt: oldResults.progress.lastActiveAt,
            };
      const here: ReadonlyArray<LearnResultsChoice> =
        hereSummary === undefined ? [] : [{ id: HERE, source: "here", ...toChoice(hereSummary) }];
      const fingerprintHere =
        contents.status === "good" ? yield* copies.fingerprint(found.file) : undefined;
      const idHere =
        contents.status === "good" && fingerprintHere !== undefined
          ? choiceIdOf(contents.head.uid, fingerprintHere)
          : undefined;
      const others = (yield* listCopies(verdict, course))
        .filter((copy) => copy.choiceId !== idHere)
        .map((copy): LearnResultsChoice => ({
          id: copy.choiceId,
          source: "safety-copy",
          ...(copy.fromOtherFolder ? { fromOtherFolder: true } : {}),
          ...toChoice(copy.head.summary),
        }));
      return {
        ...(issue === undefined ? {} : { issue }),
        choices: [...here, ...others].toSorted((a, b) =>
          (b.savedAt ?? "").localeCompare(a.savedAt ?? ""),
        ),
        seen,
      };
    },
    Effect.mapError(toLearnError("read")),
  );

  /** A safety copy of results that are still JSON. The JSON files stay where they are. */
  const keepOldResults = Effect.fn("LearnCourseResults.keepOldResults")(
    function* (
      { workspace }: LearnFoundCourse,
      input: LearnProgressStore.LearnRecordsImport & {
        readonly course: LearnProgressStore.LearnNewCourse;
      },
      reason: LearnSafetyCopies.LearnKeepReason,
    ) {
      const folder = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "heurel-learn-results-" })
        .pipe(
          Effect.mapError(
            (cause) =>
              new LearnSafetyCopies.LearnSafetyCopyError({
                step: "folder",
                path: workspace.root,
                cause,
              }),
          ),
        );
      const file = path.join(folder, LearnOverlayService.LEARN_PROGRESS_FILE);
      yield* store.importCourse(file, input);
      yield* copies.copyNow({ file, workspaceRoot: workspace.root }, reason);
    },
    Effect.scoped,
    Effect.catchTags({
      LearnProgressUpdateError: (cause) =>
        Effect.logWarning("Old Learn results fit in no safety copy.", { cause }),
    }),
  );

  /** Moves a damaged file out of the way with its journal, which would change the next file. */
  const setDamagedFileAside = Effect.fnUntraced(function* (file: string) {
    const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(/\D/g, "");
    const target = path.join(path.dirname(file), `progress.damaged-${stamp}.sqlite`);
    const move = (suffix: string) =>
      fileSystem.rename(`${file}${suffix}`, `${target}${suffix}`).pipe(
        Effect.catchTags({
          PlatformError: (cause) =>
            cause.reason._tag === "NotFound"
              ? Effect.void
              : Effect.fail(new LearnStorageError({ operation: "write", path: file, cause })),
        }),
      );
    // SQLite ignores a journal without its file, and never a file without its journal.
    yield* move("");
    yield* move("-journal");
  });

  const chooseResults = Effect.fnUntraced(function* (
    before: LearnFoundCourse,
    course: LearnCourseMap,
    { choiceId, seen }: { readonly choiceId: string; readonly seen: string },
  ) {
    const askAgain = new LearnResultsChangedError({ workspaceRoot: before.workspace.root });
    const verdict = yield* judge(before, course);
    const { found, oldResults } = verdict;
    if (verdict.issue === "newer-app") return yield* refuse("newer-app");
    if (signatureOf(found) !== seen) return yield* askAgain;
    const offered = yield* listCopies(verdict, course);
    const chosenCopy = offered.find((copy) => copy.choiceId === choiceId);
    if (chosenCopy !== undefined && chosenCopy.head.version > store.supportedVersion) {
      return yield* refuse("newer-app");
    }
    const head = found.contents.status === "good" ? found.contents.head : undefined;
    const hasResultsHere = head !== undefined || oldResults !== undefined;
    const isOffered =
      chosenCopy !== undefined ||
      choiceId === LEARN_START_FROM_ZERO ||
      (choiceId === HERE && hasResultsHere);
    if (!isOffered) return yield* askAgain;
    yield* activated;
    yield* overlay.ensureDataFolder(found.workspace);

    // Without a uid of its own the folder becomes the course whose results the learner chose, and
    // never one that the learner did not choose.
    const adopted = found.courseUid === undefined ? chosenCopy?.head : undefined;
    const target = {
      uid: found.courseUid ?? adopted?.uid ?? (yield* newCourseUid(found)),
      courseId: adopted?.courseId ?? found.courseId,
    };
    const overview = (records: LearnProgressRecords) => course.overview(records.progress);
    const toImport = (records: LearnProgressRecords) => ({
      map: course.map,
      records,
      overview: overview(records),
    });
    if (head !== undefined) yield* copies.copyNow(toCourseFile(found), "question");
    if (oldResults !== undefined) {
      yield* keepOldResults(found, { course: target, ...toImport(oldResults) }, "question");
    }
    const kept = yield* copies.keep(offered);
    const chosenFile = kept.find((copy) => copy.choiceId === choiceId)?.file;

    if (found.contents.status === "damaged") {
      // Another app may have been asked too, and may have an answer.
      if ((yield* readContents(found.file)).status !== "damaged") return yield* askAgain;
      // If this stops half way, version 3 without a file asks again.
      yield* writeIdentity(found, target);
      yield* setDamagedFileAside(found.file);
    }
    const revs = [
      head?.rev ?? 0,
      chosenCopy?.head.rev ?? 0,
      (yield* newestRevOf(target.uid, found)) ?? 0,
    ];
    const replaced = yield* store.replace(found.file, {
      expected: head === undefined ? undefined : { uid: head.uid, rev: head.rev },
      course: target,
      rev: Math.max(...revs) + 1,
      resultsKey: yield* Effect.orDie(random.uuidV4()),
      results:
        chosenFile !== undefined
          ? { from: "copy", file: chosenFile }
          : choiceId === LEARN_START_FROM_ZERO
            ? { from: "records", ...toImport(EMPTY_LEARN_RECORDS) }
            : oldResults === undefined
              ? { from: "here" }
              : { from: "records", ...toImport(oldResults) },
    });
    if (!replaced) return yield* askAgain;
    blockedImports.delete(found.file);
    // Capture eligibility, generation, and committed target UID at the replace boundary before
    // post-commit identity I/O or any subsequent folder reload.
    const committedResult = yield* captureCommittedResult(found.workspace.root, target.uid, true);
    yield* finishIdentity(found, target);
    yield* copies.copyInBackground(toCourseFile(found));
    return committedResult;
  });

  const choose: LearnCourseResults["Service"]["choose"] = Effect.fn("LearnCourseResults.choose")(
    chooseResults,
    (effect, found) => locks.withLock(found.file, effect),
    Effect.mapError(toLearnError("save")),
  );

  const separate: LearnCourseResults["Service"]["separate"] = Effect.fn(
    "LearnCourseResults.separate",
  )(
    function* (found, { courseId, courseUid }, original) {
      const { contents, file, workspace } = found;
      const { issue } = yield* judge(found, UNREAD_COURSE);
      // A copy from before its first opening has only its own JSON, whatever the original has.
      const isUnopened =
        contents.status === "none" &&
        (found.identity.status === "missing" ||
          (found.identity.status === "ok" && found.identity.identity.version !== 3));
      if (issue !== undefined && !isUnopened) return yield* refuse(issue);
      if (contents.status === "good") {
        const { resultsKey, rev, uid } = contents.head;
        yield* activated;
        const separated = yield* store.replace(file, {
          expected: { uid, rev },
          course: { uid: courseUid, courseId },
          rev: rev + 1,
          resultsKey,
          results: { from: "here" },
        });
        if (!separated)
          return yield* new LearnResultsChangedError({ workspaceRoot: workspace.root });
      }
      yield* overlay.copyCourseData(workspace, found.courseId, courseId);
      const identity = {
        courseId,
        courseUid,
        createdAt: DateTime.formatIso(yield* DateTime.now),
        forkedFrom: {
          courseUid: original.courseUid,
          courseId: found.courseId,
          workspaceRoot: original.workspaceRoot,
        },
      };
      yield* overlay.writeIdentity(workspace, {
        ...identity,
        version: contents.status === "good" ? 3 : 2,
      });
      if (contents.status === "good") yield* copies.copyInBackground(toCourseFile(found));
    },
    (effect, found) => locks.withLock(found.file, effect),
    Effect.mapError(toLearnError("save")),
  );

  const ensureCourseUid: LearnCourseResults["Service"]["ensureCourseUid"] = Effect.fn(
    "LearnCourseResults.ensureCourseUid",
  )(
    function* (before, course) {
      // Another request can have made one while this one waited for the lock.
      const found = yield* find(
        before.workspace,
        before.idSource === "authored" ? before.courseId : undefined,
      );
      const { issue } = yield* judge(found, course);
      if (issue !== undefined) return yield* refuse(issue);
      if (found.courseUid !== undefined) return found.courseUid;
      yield* activated;
      const courseUid = yield* newCourseUid(found);
      const identity = learnIdentityOf(found.identity);
      // Not version 3, which says that there is a progress file and makes a missing one an issue.
      yield* overlay.writeIdentity(found.workspace, {
        ...(identity?.version === 2 ? identity : {}),
        version: 2,
        courseId: found.courseId,
        courseUid,
      });
      return courseUid;
    },
    (effect, found) => locks.withLock(found.file, effect),
    Effect.mapError(toLearnError("save")),
  );

  const keepBeforeDelete: LearnCourseResults["Service"]["keepBeforeDelete"] = Effect.fn(
    "LearnCourseResults.keepBeforeDelete",
  )(
    function* (found, course) {
      if (found.contents.status === "good") {
        return yield* copies.copyNow(toCourseFile(found), "delete");
      }
      const old = yield* readOldResults(found);
      if (Result.isFailure(old)) {
        const { failure: cause } = old;
        yield* Effect.logWarning("Unreadable old Learn results have no safety copy.", { cause });
      }
      const oldResults = Result.getOrUndefined(old);
      if (oldResults === undefined) return;
      yield* keepOldResults(
        found,
        {
          course: {
            uid: found.courseUid ?? (yield* newCourseUid(found)),
            courseId: found.courseId,
          },
          map: course.map,
          records: oldResults,
          overview: course.overview(oldResults.progress),
        },
        "delete",
      );
    },
    Effect.mapError(toLearnError("save")),
  );

  return LearnCourseResults.of({
    supportedVersion: store.supportedVersion,
    find,
    look,
    lookAtSummary,
    open,
    save,
    followMap,
    list,
    choose,
    separate,
    ensureCourseUid,
    keepBeforeDelete,
    currentRevision,
  });
});

const UNREAD_COURSE: LearnCourseMap = {
  map: [],
  overview: () => ({ title: "", finished: 0, total: 0 }),
};

export const layer = Layer.effect(LearnCourseResults, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnOverlayService.layer,
      LearnProgressStore.layer,
      LearnSafetyCopies.layer,
      LearnRegistryRepository.layer,
    ),
  ),
);
