import {
  LearnCheckCriterion,
  LearnCheckOutcomeStatus,
  LearnCheckReasonCode,
  LearnCheckResult,
  LearnCheckVariant,
  LearnActiveRoute,
  LearnCourseDepth,
  LearnCourseId,
  LearnCourseUid,
  LearnDisputeEntry,
  LearnEvidenceEntry,
  LearnFsrsState,
  LearnHintLevel,
  IsoDateTime,
  type LearnJournalEntry,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnPatchRecord,
  LearnQuizAttempt,
  LearnSavedRoute,
  LearnSessionHandoff,
  LearnSlug,
  LearnTwinRep,
  TrimmedNonEmptyString,
} from "@heurel/contracts";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import { parseLearnJournalMarkdown, updateLearnJournalMarkdown } from "@heurel/shared/learnJournal";
import { LEGACY_LEARN_DATA_DIR } from "@heurel/shared/legacyNames";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import {
  LearnPathEscapeError,
  LearnStorageError,
  LearnWorkspaceInvalidError,
} from "./LearnErrors.ts";

export const LearnCheckHistoryEntry = Schema.Struct({
  ranAt: Schema.String,
  passed: Schema.Boolean,
  reasonCode: Schema.optional(LearnCheckReasonCode),
  misconceptionTag: Schema.optional(Schema.String),
  outcomeStatus: Schema.optional(LearnCheckOutcomeStatus),
  variant: Schema.optional(LearnCheckVariant),
  assessmentRevision: Schema.optional(Schema.String),
  sandboxed: Schema.optional(Schema.Boolean),
});
export type LearnCheckHistoryEntry = typeof LearnCheckHistoryEntry.Type;

export const LearnNodeProgress = Schema.Struct({
  hintLevel: LearnHintLevel,
  twinRep: Schema.optional(LearnTwinRep),
  lastCheck: Schema.optional(LearnCheckResult),
  checkHistory: Schema.Array(LearnCheckHistoryEntry),
  fsrs: Schema.optional(LearnFsrsState),
  lastCheckCriteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
  quizAttempts: Schema.optional(Schema.Array(LearnQuizAttempt)),
  completedStepIds: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  testedOut: Schema.optional(Schema.Boolean),
  /** First time the learner moved on from this article. */
  readAt: Schema.optional(IsoDateTime),
});
export type LearnNodeProgress = typeof LearnNodeProgress.Type;

export const LearnProgressFile = Schema.Struct({
  version: Schema.Literal(1),
  activeNodeSlug: Schema.optional(LearnSlug),
  depth: Schema.optional(LearnCourseDepth),
  mistakes: Schema.optional(Schema.Array(LearnMistakeEntry)),
  lastSessionHandoff: Schema.optional(LearnSessionHandoff),
  nodes: Schema.Record(Schema.String, LearnNodeProgress),
  /** Append-only observations; files from before evidence was kept have none. */
  evidence: Schema.optional(Schema.Array(LearnEvidenceEntry)),
  disputes: Schema.optional(Schema.Array(LearnDisputeEntry)),
  /** The learner's last open, read or check here; Library Home resumes the latest course. */
  lastActiveAt: Schema.optional(IsoDateTime),
  introSeenAt: Schema.optional(IsoDateTime),
});
export type LearnProgress = typeof LearnProgressFile.Type;

const LearnPatchesFile = Schema.Struct({
  version: Schema.Literal(1),
  patches: Schema.Array(LearnPatchRecord),
});

const LearnJournalProposalsFile = Schema.Struct({
  version: Schema.Literal(1),
  proposals: Schema.Array(LearnJournalProposal),
});

/**
 * Pins a course's id to its workspace, so moving or renaming the folder keeps its progress.
 * Version 2 adds the server-minted `courseUid`, which tells a moved folder from a copied one, and
 * wins over an id authored in `course/tree.json`. Only explicit pins, archives and forks write it.
 */
const LearnIdentityV1 = Schema.Struct({
  version: Schema.Literal(1),
  courseId: LearnCourseId,
});

export const LearnIdentityV2 = Schema.Struct({
  version: Schema.Literal(2),
  courseId: LearnCourseId,
  courseUid: Schema.optional(LearnCourseUid),
  createdAt: Schema.optional(IsoDateTime),
  forkedFrom: Schema.optional(
    Schema.Struct({
      courseUid: Schema.optional(LearnCourseUid),
      courseId: LearnCourseId,
      workspaceRoot: Schema.String,
    }),
  ),
  archivedAt: Schema.optional(IsoDateTime),
});
export type LearnIdentityV2 = typeof LearnIdentityV2.Type;

const LearnIdentityFile = Schema.Union([LearnIdentityV1, LearnIdentityV2]);
export type LearnIdentity = typeof LearnIdentityFile.Type;

export const LearnRoutesFile = Schema.Struct({
  version: Schema.Literal(1),
  routes: Schema.Array(LearnSavedRoute),
  active: Schema.optional(LearnActiveRoute),
});
export type LearnRoutes = typeof LearnRoutesFile.Type;

export type LearnRoutesRead =
  | { readonly status: "ok"; readonly routes: LearnRoutes }
  | { readonly status: "unreadable"; readonly error: LearnStorageError };

const EMPTY_LEARN_ROUTES: LearnRoutes = { version: 1, routes: [] };

const isLearnCourseId = Schema.is(LearnCourseId);
const decodeIdentity = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnIdentityFile));
const encodeIdentity = Schema.encodeEffect(Schema.fromJsonString(LearnIdentityFile));
const decodeRoutes = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnRoutesFile));
const encodeRoutes = Schema.encodeEffect(Schema.fromJsonString(LearnRoutesFile));
const decodeProgress = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnProgressFile));
const encodeProgress = Schema.encodeEffect(Schema.fromJsonString(LearnProgressFile));
const decodePatches = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnPatchesFile));
const encodePatches = Schema.encodeEffect(Schema.fromJsonString(LearnPatchesFile));
const decodeJournalProposals = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LearnJournalProposalsFile),
);
const encodeJournalProposals = Schema.encodeEffect(
  Schema.fromJsonString(LearnJournalProposalsFile),
);

const EMPTY_LEARN_PROGRESS: LearnProgress = { version: 1, nodes: {} };

/** Real paths: `root` is resolved, and the other two are named under it. */
export interface LearnWorkspace {
  readonly root: string;
  readonly courseDir: string;
  readonly dataDir: string;
}

const LEARN_DATA_DIR = ".heurel-learn";
const LEARN_DATA_GITIGNORE = "*\n";

/**
 * Everything Learn writes lives under `<workspace>/.heurel-learn`, or the folder's older name in a
 * course that already has it: patch overlays and progress per course. Nothing here writes to `course/`, and every write checks its real path first, so a
 * symlink planted in the workspace cannot redirect a write outside `.heurel-learn`.
 */
export class LearnOverlayService extends Context.Service<
  LearnOverlayService,
  {
    readonly resolveWorkspace: (
      workspaceRoot: string,
    ) => Effect.Effect<LearnWorkspace, LearnWorkspaceInvalidError | LearnStorageError>;
    /** The id pinned to this workspace, or undefined before any progress was saved. */
    readonly readPinnedCourseId: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<string | undefined, LearnStorageError | LearnPathEscapeError>;
    /** The whole `.heurel-learn/identity.json`, or undefined when none was pinned. Never writes. */
    readonly readIdentity: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<LearnIdentity | undefined, LearnStorageError | LearnPathEscapeError>;
    readonly writeIdentity: (
      workspace: LearnWorkspace,
      identity: LearnIdentityV2,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /**
     * Copies one course id's progress, routes and overlay files to another id in the same
     * workspace, leaving the originals and any file the new id already has.
     */
    readonly copyCourseData: (
      workspace: LearnWorkspace,
      fromCourseId: string,
      toCourseId: string,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /** Course ids that have a progress file here, for adopting progress saved under an old name. */
    readonly listProgressCourseIds: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<ReadonlyArray<string>, LearnStorageError | LearnPathEscapeError>;
    readonly readRoutes: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<LearnRoutesRead, LearnPathEscapeError>;
    readonly writeRoutes: (
      workspace: LearnWorkspace,
      courseId: string,
      routes: LearnRoutes,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readPatches: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<ReadonlyArray<LearnPatchRecord>, LearnStorageError | LearnPathEscapeError>;
    readonly writePatches: (
      workspace: LearnWorkspace,
      courseId: string,
      patches: ReadonlyArray<LearnPatchRecord>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readProgress: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<LearnProgress, LearnStorageError | LearnPathEscapeError>;
    readonly writeProgress: (
      workspace: LearnWorkspace,
      courseId: string,
      progress: LearnProgress,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readJournal: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<ReadonlyArray<LearnJournalEntry>, LearnStorageError | LearnPathEscapeError>;
    readonly writeJournal: (
      workspace: LearnWorkspace,
      entries: ReadonlyArray<LearnJournalEntry>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readJournalProposals: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<
      ReadonlyArray<LearnJournalProposal>,
      LearnStorageError | LearnPathEscapeError
    >;
    readonly writeJournalProposals: (
      workspace: LearnWorkspace,
      courseId: string,
      proposals: ReadonlyArray<LearnJournalProposal>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
  }
>()("heurel/learn/LearnOverlayService") {}

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const isInside = (boundary: string, candidate: string) => {
    const relative = path.relative(boundary, candidate);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };

  /** The real path of `candidate`, or undefined when nothing is there yet. */
  const realPathIfPresent = (candidate: string) =>
    fileSystem.realPath(candidate).pipe(
      Effect.map((real): string | undefined => real),
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: candidate, cause })),
      }),
    );

  const resolveWorkspace: LearnOverlayService["Service"]["resolveWorkspace"] = Effect.fn(
    "LearnOverlayService.resolveWorkspace",
  )(function* (workspaceRoot) {
    if (workspaceRoot.includes("\0")) {
      return yield* new LearnWorkspaceInvalidError({ workspaceRoot: "", reason: "null-byte" });
    }
    if (!path.isAbsolute(workspaceRoot)) {
      return yield* new LearnWorkspaceInvalidError({ workspaceRoot, reason: "not-absolute" });
    }
    const resolved = path.resolve(workspaceRoot);
    const root = yield* fileSystem.realPath(resolved).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.fail(new LearnWorkspaceInvalidError({ workspaceRoot, reason: "not-found" }))
            : Effect.fail(new LearnStorageError({ operation: "read", path: resolved, cause })),
      }),
    );
    const info = yield* fileSystem.stat(root).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          Effect.fail(new LearnStorageError({ operation: "read", path: root, cause })),
      }),
    );
    if (info.type !== "Directory") {
      return yield* new LearnWorkspaceInvalidError({ workspaceRoot, reason: "not-directory" });
    }
    const dataDir = path.join(root, LEARN_DATA_DIR);
    const legacyDataDir = path.join(root, LEGACY_LEARN_DATA_DIR);
    const usesLegacyDir =
      (yield* realPathIfPresent(dataDir)) === undefined &&
      (yield* realPathIfPresent(legacyDataDir)) !== undefined;
    return {
      root,
      courseDir: path.join(root, "course"),
      dataDir: usesLegacyDir ? legacyDataDir : dataDir,
    };
  });

  const assertInsideData = Effect.fn("LearnOverlayService.assertInsideData")(function* (
    workspace: LearnWorkspace,
    candidate: string,
  ) {
    const realData = yield* realPathIfPresent(workspace.dataDir);
    if (realData !== undefined && realData !== workspace.dataDir) {
      return yield* new LearnPathEscapeError({ path: workspace.dataDir, boundary: "learn-data" });
    }
    const real = yield* realPathIfPresent(candidate);
    if (real !== undefined && !isInside(workspace.dataDir, real)) {
      return yield* new LearnPathEscapeError({ path: candidate, boundary: "learn-data" });
    }
  });

  const writeData = Effect.fn("LearnOverlayService.writeData")(function* (
    workspace: LearnWorkspace,
    segments: ReadonlyArray<string>,
    contents: string,
  ) {
    const target = path.join(workspace.dataDir, ...segments);
    const toWriteError = (cause: PlatformError.PlatformError) =>
      new LearnStorageError({ operation: "write", path: target, cause });
    const writeAtomically = (filePath: string, text: string) =>
      writeFileStringAtomically({ filePath, contents: text }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.catchTags({ PlatformError: (cause) => Effect.fail(toWriteError(cause)) }),
      );
    yield* assertInsideData(workspace, workspace.dataDir);
    yield* fileSystem
      .makeDirectory(workspace.dataDir, { recursive: true })
      .pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(toWriteError(cause)) }));
    yield* assertInsideData(workspace, workspace.dataDir);
    const gitignore = path.join(workspace.dataDir, ".gitignore");
    yield* assertInsideData(workspace, gitignore);
    const ignored = yield* fileSystem.readFileString(gitignore).pipe(
      Effect.map((text) => text === LEARN_DATA_GITIGNORE),
      Effect.orElseSucceed(() => false),
    );
    if (!ignored) {
      yield* writeAtomically(gitignore, LEARN_DATA_GITIGNORE);
    }
    const parent = path.dirname(target);
    yield* fileSystem
      .makeDirectory(parent, { recursive: true })
      .pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(toWriteError(cause)) }));
    yield* assertInsideData(workspace, parent);
    yield* assertInsideData(workspace, target);
    yield* writeAtomically(target, contents);
  });

  const readData = Effect.fn("LearnOverlayService.readData")(function* (
    workspace: LearnWorkspace,
    segments: ReadonlyArray<string>,
  ) {
    const target = path.join(workspace.dataDir, ...segments);
    yield* assertInsideData(workspace, target);
    return yield* fileSystem.readFileString(target).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: target, cause })),
      }),
    );
  });

  const patchesPath = (courseId: string) => ["overlay", courseId, "patches.json"];
  const journalProposalsPath = (courseId: string) => [
    "overlay",
    courseId,
    "journal-proposals.json",
  ];
  const journalPath = () => ["journal.md"];
  const progressPath = (courseId: string) => ["progress", `${courseId}.json`];
  const routesPath = (courseId: string) => ["routes", `${courseId}.json`];
  const identityPath = () => ["identity.json"];

  const corrupt =
    (workspace: LearnWorkspace, segments: ReadonlyArray<string>) => (cause: unknown) =>
      new LearnStorageError({
        operation: "read",
        path: path.join(workspace.dataDir, ...segments),
        cause,
      });

  const readIdentity: LearnOverlayService["Service"]["readIdentity"] = Effect.fn(
    "LearnOverlayService.readIdentity",
  )(function* (workspace) {
    const text = yield* readData(workspace, identityPath());
    if (text === undefined) return undefined;
    return yield* decodeIdentity(text).pipe(Effect.mapError(corrupt(workspace, identityPath())));
  });

  const readPinnedCourseId: LearnOverlayService["Service"]["readPinnedCourseId"] = Effect.fn(
    "LearnOverlayService.readPinnedCourseId",
  )(function* (workspace) {
    return (yield* readIdentity(workspace))?.courseId;
  });

  const writeIdentity: LearnOverlayService["Service"]["writeIdentity"] = Effect.fn(
    "LearnOverlayService.writeIdentity",
  )(function* (workspace, identity) {
    const text = yield* encodeIdentity(identity).pipe(
      Effect.mapError(
        (cause) =>
          new LearnStorageError({
            operation: "write",
            path: path.join(workspace.dataDir, ...identityPath()),
            cause,
          }),
      ),
    );
    yield* writeData(workspace, identityPath(), text);
  });

  const copyCourseData: LearnOverlayService["Service"]["copyCourseData"] = Effect.fn(
    "LearnOverlayService.copyCourseData",
  )(function* (workspace, fromCourseId, toCourseId) {
    if (fromCourseId === toCourseId) return;
    const copy = Effect.fnUntraced(function* (
      from: ReadonlyArray<string>,
      to: ReadonlyArray<string>,
      rewrite: (text: string) => Effect.Effect<string, Schema.SchemaError> = Effect.succeed,
    ) {
      const text = yield* readData(workspace, from);
      if (text === undefined || (yield* readData(workspace, to)) !== undefined) return;
      yield* writeData(
        workspace,
        to,
        yield* rewrite(text).pipe(Effect.mapError(corrupt(workspace, from))),
      );
    });
    yield* copy(progressPath(fromCourseId), progressPath(toCourseId));
    yield* copy(routesPath(fromCourseId), routesPath(toCourseId));
    // Patches and journal proposals name their course, so the copies take the new id.
    yield* copy(patchesPath(fromCourseId), patchesPath(toCourseId), (text) =>
      decodePatches(text).pipe(
        Effect.flatMap((file) =>
          encodePatches({
            ...file,
            patches: file.patches.map((patch) => ({ ...patch, courseId: toCourseId })),
          }),
        ),
      ),
    );
    yield* copy(journalProposalsPath(fromCourseId), journalProposalsPath(toCourseId), (text) =>
      decodeJournalProposals(text).pipe(
        Effect.flatMap((file) =>
          encodeJournalProposals({
            ...file,
            proposals: file.proposals.map((proposal) => ({ ...proposal, courseId: toCourseId })),
          }),
        ),
      ),
    );
  });

  // Every write of course data pins its id first, so the course keeps it wherever the folder goes.
  const pinCourseId = Effect.fn("LearnOverlayService.pinCourseId")(function* (
    workspace: LearnWorkspace,
    courseId: string,
  ) {
    if ((yield* readPinnedCourseId(workspace)) !== undefined) return;
    const text = yield* encodeIdentity({ version: 1, courseId }).pipe(
      Effect.mapError(
        (cause) =>
          new LearnStorageError({
            operation: "write",
            path: path.join(workspace.dataDir, ...identityPath()),
            cause,
          }),
      ),
    );
    yield* writeData(workspace, identityPath(), text);
  });

  const listProgressCourseIds: LearnOverlayService["Service"]["listProgressCourseIds"] = Effect.fn(
    "LearnOverlayService.listProgressCourseIds",
  )(function* (workspace) {
    const directory = path.join(workspace.dataDir, "progress");
    yield* assertInsideData(workspace, directory);
    const names = yield* fileSystem.readDirectory(directory).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.succeed<ReadonlyArray<string>>([])
            : Effect.fail(new LearnStorageError({ operation: "read", path: directory, cause })),
      }),
    );
    return names
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length))
      .filter(isLearnCourseId)
      .toSorted();
  });

  // Untraced: called inside readRoutes/writeRoutes so one operation emits one span.
  const readRoutesStrict = Effect.fnUntraced(function* (
    workspace: LearnWorkspace,
    courseId: string,
  ) {
    const text = yield* readData(workspace, routesPath(courseId));
    if (text === undefined) return EMPTY_LEARN_ROUTES;
    return yield* decodeRoutes(text).pipe(
      Effect.mapError(corrupt(workspace, routesPath(courseId))),
    );
  });

  const readRoutes: LearnOverlayService["Service"]["readRoutes"] = Effect.fn(
    "LearnOverlayService.readRoutes",
  )(function* (workspace, courseId) {
    return yield* readRoutesStrict(workspace, courseId).pipe(
      Effect.map((routes): LearnRoutesRead => ({ status: "ok", routes })),
      Effect.catchTags({
        LearnStorageError: (error) =>
          Effect.logWarning("Ignoring unreadable Learn routes preferences.", {
            courseId,
            path: error.path,
          }).pipe(Effect.as<LearnRoutesRead>({ status: "unreadable", error })),
      }),
    );
  });

  const writeRoutes: LearnOverlayService["Service"]["writeRoutes"] = Effect.fn(
    "LearnOverlayService.writeRoutes",
  )(function* (workspace, courseId, routes) {
    // Refuse to overwrite an unreadable routes file instead of clobbering user data.
    yield* readRoutesStrict(workspace, courseId);
    const text = yield* encodeRoutes(routes).pipe(
      Effect.mapError(
        (cause) =>
          new LearnStorageError({
            operation: "write",
            path: path.join(workspace.dataDir, ...routesPath(courseId)),
            cause,
          }),
      ),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, routesPath(courseId), text);
  });

  const readPatches: LearnOverlayService["Service"]["readPatches"] = Effect.fn(
    "LearnOverlayService.readPatches",
  )(function* (workspace, courseId) {
    const text = yield* readData(workspace, patchesPath(courseId));
    if (text === undefined) return [];
    const file = yield* decodePatches(text).pipe(
      Effect.mapError(corrupt(workspace, patchesPath(courseId))),
    );
    return file.patches;
  });

  const writePatches: LearnOverlayService["Service"]["writePatches"] = Effect.fn(
    "LearnOverlayService.writePatches",
  )(function* (workspace, courseId, patches) {
    const text = yield* encodePatches({ version: 1, patches }).pipe(
      Effect.mapError(
        (cause) =>
          new LearnStorageError({
            operation: "write",
            path: path.join(workspace.dataDir, ...patchesPath(courseId)),
            cause,
          }),
      ),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, patchesPath(courseId), text);
  });

  const readProgress: LearnOverlayService["Service"]["readProgress"] = Effect.fn(
    "LearnOverlayService.readProgress",
  )(function* (workspace, courseId) {
    const text = yield* readData(workspace, progressPath(courseId));
    if (text === undefined) return EMPTY_LEARN_PROGRESS;
    return yield* decodeProgress(text).pipe(
      Effect.mapError(corrupt(workspace, progressPath(courseId))),
    );
  });

  const writeProgress: LearnOverlayService["Service"]["writeProgress"] = Effect.fn(
    "LearnOverlayService.writeProgress",
  )(function* (workspace, courseId, progress) {
    const text = yield* encodeProgress(progress).pipe(
      Effect.mapError(
        (cause) =>
          new LearnStorageError({
            operation: "write",
            path: path.join(workspace.dataDir, ...progressPath(courseId)),
            cause,
          }),
      ),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, progressPath(courseId), text);
  });

  const readJournal: LearnOverlayService["Service"]["readJournal"] = Effect.fn(
    "LearnOverlayService.readJournal",
  )(function* (workspace) {
    const text = yield* readData(workspace, journalPath());
    return text === undefined ? [] : parseLearnJournalMarkdown(text);
  });

  const writeJournal: LearnOverlayService["Service"]["writeJournal"] = Effect.fn(
    "LearnOverlayService.writeJournal",
  )(function* (workspace, entries) {
    const existing = yield* readData(workspace, journalPath());
    yield* writeData(workspace, journalPath(), updateLearnJournalMarkdown(existing, entries));
  });

  const readJournalProposals: LearnOverlayService["Service"]["readJournalProposals"] = Effect.fn(
    "LearnOverlayService.readJournalProposals",
  )(function* (workspace, courseId) {
    const text = yield* readData(workspace, journalProposalsPath(courseId));
    if (text === undefined) return [];
    const file = yield* decodeJournalProposals(text).pipe(
      Effect.mapError(corrupt(workspace, journalProposalsPath(courseId))),
    );
    return file.proposals;
  });

  const writeJournalProposals: LearnOverlayService["Service"]["writeJournalProposals"] = Effect.fn(
    "LearnOverlayService.writeJournalProposals",
  )(function* (workspace, courseId, proposals) {
    const text = yield* encodeJournalProposals({ version: 1, proposals }).pipe(
      Effect.mapError(
        (cause) =>
          new LearnStorageError({
            operation: "write",
            path: path.join(workspace.dataDir, ...journalProposalsPath(courseId)),
            cause,
          }),
      ),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, journalProposalsPath(courseId), text);
  });

  return LearnOverlayService.of({
    resolveWorkspace,
    readPinnedCourseId,
    readIdentity,
    writeIdentity,
    copyCourseData,
    listProgressCourseIds,
    readRoutes,
    writeRoutes,
    readPatches,
    writePatches,
    readProgress,
    writeProgress,
    readJournal,
    writeJournal,
    readJournalProposals,
    writeJournalProposals,
  });
});

export const layer = Layer.effect(LearnOverlayService, make);
