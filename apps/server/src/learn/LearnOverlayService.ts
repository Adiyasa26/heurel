import { IsoDateTime, TrimmedNonEmptyString } from "@heurel/contracts/baseSchemas";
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
  type LearnJournalEntry,
  LearnJournalProposal,
  LearnMistakeEntry,
  type LearnNoteRecord,
  LearnPatchRecord,
  LearnCapstoneChallenge,
  LearnPretestState,
  LearnSimplification,
  LearnQuizAttempt,
  LearnSavedRoute,
  LearnSessionHandoff,
  LearnSlug,
  LearnFreshnessFile,
  LearnSourceConflict,
  LearnTwinRep,
} from "@heurel/contracts/learn";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import {
  isLearnJournalEntryWhole,
  parseLearnJournalMarkdown,
  updateLearnJournalMarkdown,
} from "@heurel/shared/learnJournal";
import { LEGACY_LEARN_DATA_DIR } from "@heurel/shared/legacyNames";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import {
  LearnPathEscapeError,
  LearnStorageError,
  LearnWorkspaceInvalidError,
} from "./LearnErrors.ts";
import { formatLearnNotes, parseLearnNotes } from "./learnPrivateNotes.ts";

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
  /** Revision of the check when this lesson most recently passed cleanly. */
  passedAssessmentRevision: Schema.optional(Schema.String),
  /** Latest failed recheck while keeping a prior passing `lastCheck` intact. */
  lastRecheckFailure: Schema.optional(LearnCheckResult),
  /** Criteria from the latest failed recheck while keeping the prior passing check intact. */
  lastRecheckFailureCriteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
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
  /** Persisted optional pretest ("Check what I know") status for this course. */
  pretest: Schema.optional(LearnPretestState),
  capstoneChallenge: Schema.optional(LearnCapstoneChallenge),
  /** By lesson, the failure count at which the learner closed the help offer. */
  dismissedEscalation: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
});
export type LearnProgress = typeof LearnProgressFile.Type;

const LearnPatchesFile = Schema.Struct({
  version: Schema.Literal(1),
  patches: Schema.Array(LearnPatchRecord),
});

const LearnSimplificationsFile = Schema.Struct({
  version: Schema.Literal(1),
  simplifications: Schema.Array(LearnSimplification),
});

const LearnSourceConflictsFile = Schema.Struct({
  version: Schema.Literal(1),
  conflicts: Schema.Array(LearnSourceConflict),
});

const LearnJournalProposalsFile = Schema.Struct({
  version: Schema.Literal(1),
  proposals: Schema.Array(LearnJournalProposal),
});

/**
 * Pins a course's id to its folder. Version 2 adds the server-minted `courseUid`, which tells a
 * moved folder from a copied one and wins over an authored id. Version 3 says that the results are
 * in `progress.sqlite`; a Heurel from before cannot read it, so it never saves next to that file.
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

const LearnIdentityV3 = Schema.Struct({
  ...LearnIdentityV2.fields,
  version: Schema.Literal(3),
  courseUid: LearnCourseUid,
});
export type LearnIdentityV3 = typeof LearnIdentityV3.Type;

const LearnIdentityFile = Schema.Union([LearnIdentityV1, LearnIdentityV2, LearnIdentityV3]);
export type LearnIdentity = typeof LearnIdentityFile.Type;

export type LearnIdentityRead =
  | { readonly status: "ok"; readonly identity: LearnIdentity }
  | { readonly status: "missing" | "broken" | "newer-app" };

export const learnIdentityOf = (read: LearnIdentityRead) =>
  read.status === "ok" ? read.identity : undefined;

export const learnIdentityUid = (identity: LearnIdentity | undefined) =>
  identity === undefined || identity.version === 1 ? undefined : identity.courseUid;

export const learnIdentityArchivedAt = (identity: LearnIdentity | undefined) =>
  identity === undefined || identity.version === 1 ? undefined : identity.archivedAt;

export const LearnRoutesFile = Schema.Struct({
  version: Schema.Literal(1),
  routes: Schema.Array(LearnSavedRoute),
  active: Schema.optional(LearnActiveRoute),
});
export type LearnRoutes = typeof LearnRoutesFile.Type;

export interface LearnProgressRecords {
  readonly progress: LearnProgress;
  readonly routes: LearnRoutes;
}

const isLearnCourseId = Schema.is(LearnCourseId);
const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const encodeJsonObject = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeIdentity = Schema.decodeUnknownOption(LearnIdentityFile);
const encodeIdentity = Schema.encodeEffect(LearnIdentityFile);
const IDENTITY_FIELDS = new Set(Object.keys(LearnIdentityV3.fields));
const LATEST_IDENTITY_VERSION = 3;
const decodeRoutes = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnRoutesFile));
const decodeProgress = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnProgressFile));
const decodePatches = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnPatchesFile));
const encodePatches = Schema.encodeEffect(Schema.fromJsonString(LearnPatchesFile));
const decodeSimplifications = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LearnSimplificationsFile),
);
const encodeSimplifications = Schema.encodeEffect(Schema.fromJsonString(LearnSimplificationsFile));
const decodeFreshness = Schema.decodeUnknownOption(Schema.fromJsonString(LearnFreshnessFile));
const encodeFreshness = Schema.encodeEffect(Schema.fromJsonString(LearnFreshnessFile));
const decodeSourceConflicts = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LearnSourceConflictsFile),
);
const encodeSourceConflicts = Schema.encodeEffect(Schema.fromJsonString(LearnSourceConflictsFile));
const decodeJournalProposals = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LearnJournalProposalsFile),
);
const encodeJournalProposals = Schema.encodeEffect(
  Schema.fromJsonString(LearnJournalProposalsFile),
);

export const EMPTY_LEARN_RECORDS: LearnProgressRecords = {
  progress: { version: 1, nodes: {} },
  routes: { version: 1, routes: [] },
};

export const LEARN_PROGRESS_FILE = "progress.sqlite";

/** Real paths: `root` is resolved, and the other two are named under it. */
export interface LearnWorkspace {
  readonly root: string;
  readonly courseDir: string;
  readonly dataDir: string;
}

const LEARN_DATA_DIR = ".heurel-learn";
const LEARN_DATA_GITIGNORE = "*\n";

/**
 * The text files in `<workspace>/.heurel-learn`, or in the folder's older name where it exists. The
 * JSON results from before `progress.sqlite` are only read. Every write checks its real path first,
 * so a symlink planted in the workspace cannot redirect it.
 */
export class LearnOverlayService extends Context.Service<
  LearnOverlayService,
  {
    readonly resolveWorkspace: (
      workspaceRoot: string,
    ) => Effect.Effect<LearnWorkspace, LearnWorkspaceInvalidError | LearnStorageError>;
    /** Where the course's `progress.sqlite` is or will be. */
    readonly progressFile: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<string, LearnStorageError | LearnPathEscapeError>;
    /** Makes the private folder when the course has none yet. */
    readonly ensureDataFolder: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /** `.heurel-learn/identity.json`. Fails only when nobody can say what is in it. Never writes. */
    readonly readIdentity: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<LearnIdentityRead, LearnStorageError | LearnPathEscapeError>;
    /** Replaces every field that this Heurel knows and keeps the others. */
    readonly writeIdentity: (
      workspace: LearnWorkspace,
      identity: LearnIdentity,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /**
     * Copies one course id's old results and overlay files to another id in the same workspace,
     * leaving the originals and any file the new id already has.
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
    /** The JSON results from before `progress.sqlite`, or undefined when the course has none. */
    readonly readOldResults: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<LearnProgressRecords | undefined, LearnStorageError | LearnPathEscapeError>;
    readonly readPatches: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<ReadonlyArray<LearnPatchRecord>, LearnStorageError | LearnPathEscapeError>;
    readonly writePatches: (
      workspace: LearnWorkspace,
      courseId: string,
      patches: ReadonlyArray<LearnPatchRecord>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readJournal: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<ReadonlyArray<LearnJournalEntry>, LearnStorageError | LearnPathEscapeError>;
    /** Whether `readJournal` returns all text of an entry, which can be written by hand. */
    readonly isJournalEntryWhole: (
      workspace: LearnWorkspace,
      entryId: string,
    ) => Effect.Effect<boolean, LearnStorageError | LearnPathEscapeError>;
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
    /** Keeps only the pending ones. An answered one would hold its text where a tutor can read it. */
    readonly writeJournalProposals: (
      workspace: LearnWorkspace,
      courseId: string,
      proposals: ReadonlyArray<LearnJournalProposal>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /**
     * Leaves only the pending ones of `courseId`. Nothing shows those that {@link copyCourseData}
     * left under an older id, and answering the copy does not answer them.
     */
    readonly dropAnsweredJournalProposals: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /** The notes that a tutor may read. Private ones are never in this folder. */
    readonly readMarginNotes: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<ReadonlyArray<LearnNoteRecord>, LearnStorageError | LearnPathEscapeError>;
    readonly writeMarginNotes: (
      workspace: LearnWorkspace,
      courseId: string,
      notes: ReadonlyArray<LearnNoteRecord>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /**
     * Removes the copies of `notes` that {@link copyCourseData} left under an older id. A note that
     * only the older id has, or has with a later change, stays. A file that cannot be read fails
     * this only after the others are done.
     */
    readonly dropMarginNoteCopies: (
      workspace: LearnWorkspace,
      courseId: string,
      notes: ReadonlyArray<LearnNoteRecord>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readSimplifications: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<
      ReadonlyArray<LearnSimplification>,
      LearnStorageError | LearnPathEscapeError
    >;
    readonly writeSimplifications: (
      workspace: LearnWorkspace,
      courseId: string,
      simplifications: ReadonlyArray<LearnSimplification>,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    /** What the last check found. A file that nobody can read is as good as none: a check writes it. */
    readonly readFreshness: (
      workspace: LearnWorkspace,
    ) => Effect.Effect<LearnFreshnessFile | undefined, LearnStorageError | LearnPathEscapeError>;
    readonly writeFreshness: (
      workspace: LearnWorkspace,
      courseId: string,
      file: LearnFreshnessFile,
    ) => Effect.Effect<void, LearnStorageError | LearnPathEscapeError>;
    readonly readSourceConflicts: (
      workspace: LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<
      ReadonlyArray<LearnSourceConflict>,
      LearnStorageError | LearnPathEscapeError
    >;
    readonly writeSourceConflicts: (
      workspace: LearnWorkspace,
      courseId: string,
      conflicts: ReadonlyArray<LearnSourceConflict>,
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

  const toWriteError = (target: string) => (cause: unknown) =>
    new LearnStorageError({ operation: "write", path: target, cause });

  const writeAtomically = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(toWriteError(filePath)),
    );

  const makeFolder = (folder: string) =>
    fileSystem
      .makeDirectory(folder, { recursive: true })
      .pipe(Effect.mapError(toWriteError(folder)));

  const ensureDataFolder: LearnOverlayService["Service"]["ensureDataFolder"] = Effect.fn(
    "LearnOverlayService.ensureDataFolder",
  )(function* (workspace) {
    yield* assertInsideData(workspace, workspace.dataDir);
    yield* makeFolder(workspace.dataDir);
    yield* assertInsideData(workspace, workspace.dataDir);
    const gitignore = path.join(workspace.dataDir, ".gitignore");
    yield* assertInsideData(workspace, gitignore);
    const ignored = yield* fileSystem.readFileString(gitignore).pipe(
      Effect.map((text) => text === LEARN_DATA_GITIGNORE),
      Effect.orElseSucceed(() => false),
    );
    if (!ignored) yield* writeAtomically(gitignore, LEARN_DATA_GITIGNORE);
  });

  const writeData = Effect.fn("LearnOverlayService.writeData")(function* (
    workspace: LearnWorkspace,
    segments: ReadonlyArray<string>,
    contents: string,
  ) {
    const target = path.join(workspace.dataDir, ...segments);
    yield* ensureDataFolder(workspace);
    const parent = path.dirname(target);
    yield* makeFolder(parent);
    yield* assertInsideData(workspace, parent);
    yield* assertInsideData(workspace, target);
    yield* writeAtomically(target, contents);
  });

  const progressFile: LearnOverlayService["Service"]["progressFile"] = Effect.fn(
    "LearnOverlayService.progressFile",
  )(function* (workspace) {
    const file = path.join(workspace.dataDir, LEARN_PROGRESS_FILE);
    yield* assertInsideData(workspace, file);
    return file;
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
  const marginNotesPath = (courseId: string) => ["overlay", courseId, "margin-notes.json"];
  const simplificationsPath = (courseId: string) => ["overlay", courseId, "simplifications.json"];
  const sourceConflictsPath = (courseId: string) => ["overlay", courseId, "source-conflicts.json"];
  const journalPath = () => ["journal.md"];
  const freshnessPath = ["freshness.json"];
  const oldProgressPath = (courseId: string) => ["progress", `${courseId}.json`];
  const oldRoutesPath = (courseId: string) => ["routes", `${courseId}.json`];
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
    if (text === undefined) return { status: "missing" };
    const json = Option.getOrUndefined(decodeJsonObject(text));
    if (typeof json?.version === "number" && json.version > LATEST_IDENTITY_VERSION) {
      return { status: "newer-app" };
    }
    return Option.match(decodeIdentity(json), {
      onNone: (): LearnIdentityRead => ({ status: "broken" }),
      onSome: (identity): LearnIdentityRead => ({ status: "ok", identity }),
    });
  });

  const writeIdentity: LearnOverlayService["Service"]["writeIdentity"] = Effect.fn(
    "LearnOverlayService.writeIdentity",
  )(function* (workspace, identity) {
    const existing = yield* readData(workspace, identityPath());
    const unknownFields = Object.entries(
      Option.getOrElse(decodeJsonObject(existing), (): Record<string, unknown> => ({})),
    ).filter(([field]) => !IDENTITY_FIELDS.has(field));
    const text = yield* encodeIdentity(identity).pipe(
      Effect.flatMap((fields) =>
        encodeJsonObject({ ...Object.fromEntries(unknownFields), ...fields }),
      ),
      Effect.mapError(toWriteError(path.join(workspace.dataDir, ...identityPath()))),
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
    yield* copy(oldProgressPath(fromCourseId), oldProgressPath(toCourseId));
    yield* copy(oldRoutesPath(fromCourseId), oldRoutesPath(toCourseId));
    // These name their course, so the copies take the new id.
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
    yield* copy(marginNotesPath(fromCourseId), marginNotesPath(toCourseId), (text) =>
      parseLearnNotes(text).pipe(
        Effect.flatMap((notes) =>
          formatLearnNotes(notes.map((note) => ({ ...note, courseId: toCourseId }))),
        ),
      ),
    );
    yield* copy(simplificationsPath(fromCourseId), simplificationsPath(toCourseId), (text) =>
      decodeSimplifications(text).pipe(
        Effect.flatMap((file) =>
          encodeSimplifications({
            ...file,
            simplifications: file.simplifications.map((record) => ({
              ...record,
              courseId: toCourseId,
            })),
          }),
        ),
      ),
    );
    yield* copy(sourceConflictsPath(fromCourseId), sourceConflictsPath(toCourseId), (text) =>
      decodeSourceConflicts(text).pipe(
        Effect.flatMap((file) =>
          encodeSourceConflicts({
            ...file,
            conflicts: file.conflicts.map((conflict) => ({ ...conflict, courseId: toCourseId })),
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
    if ((yield* readIdentity(workspace)).status === "missing") {
      yield* writeIdentity(workspace, { version: 1, courseId });
    }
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

  const readOldResults: LearnOverlayService["Service"]["readOldResults"] = Effect.fn(
    "LearnOverlayService.readOldResults",
  )(function* (workspace, courseId) {
    const progressText = yield* readData(workspace, oldProgressPath(courseId));
    const routesText = yield* readData(workspace, oldRoutesPath(courseId));
    if (progressText === undefined && routesText === undefined) return undefined;
    const progress =
      progressText === undefined
        ? EMPTY_LEARN_RECORDS.progress
        : yield* decodeProgress(progressText).pipe(
            Effect.mapError(corrupt(workspace, oldProgressPath(courseId))),
          );
    // A broken list of routes was never shown, and it must not keep the results from the learner.
    const routes =
      routesText === undefined
        ? EMPTY_LEARN_RECORDS.routes
        : yield* decodeRoutes(routesText).pipe(
            Effect.tapError(() =>
              Effect.logWarning("Ignoring unreadable Learn routes.", { courseId }),
            ),
            Effect.orElseSucceed(() => EMPTY_LEARN_RECORDS.routes),
          );
    return { progress, routes };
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

  const readJournal: LearnOverlayService["Service"]["readJournal"] = Effect.fn(
    "LearnOverlayService.readJournal",
  )(function* (workspace) {
    const text = yield* readData(workspace, journalPath());
    return text === undefined ? [] : parseLearnJournalMarkdown(text);
  });

  const isJournalEntryWhole: LearnOverlayService["Service"]["isJournalEntryWhole"] = Effect.fn(
    "LearnOverlayService.isJournalEntryWhole",
  )(function* (workspace, entryId) {
    const text = yield* readData(workspace, journalPath());
    return text === undefined || isLearnJournalEntryWhole(text, entryId);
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
    const pending = proposals.filter(({ status }) => status === "pending");
    const text = yield* encodeJournalProposals({ version: 1, proposals: pending }).pipe(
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

  /** Every course id that has overlay files here: the current one and those from before Separate. */
  const listOverlayCourseIds = Effect.fnUntraced(function* (workspace: LearnWorkspace) {
    const directory = path.join(workspace.dataDir, "overlay");
    const names = yield* fileSystem.readDirectory(directory).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.succeed<ReadonlyArray<string>>([])
            : Effect.fail(new LearnStorageError({ operation: "read", path: directory, cause })),
      }),
    );
    return names.filter(isLearnCourseId);
  });

  const dropAnsweredJournalProposals: LearnOverlayService["Service"]["dropAnsweredJournalProposals"] =
    Effect.fn("LearnOverlayService.dropAnsweredJournalProposals")(function* (workspace, currentId) {
      for (const courseId of yield* listOverlayCourseIds(workspace)) {
        const segments = journalProposalsPath(courseId);
        const text = yield* readData(workspace, segments);
        if (text === undefined) continue;
        const file = yield* decodeJournalProposals(text).pipe(
          Effect.mapError(corrupt(workspace, segments)),
        );
        const proposals = file.proposals.filter(
          ({ status }) => courseId === currentId && status === "pending",
        );
        if (proposals.length === file.proposals.length) continue;
        const kept = yield* encodeJournalProposals({ ...file, proposals }).pipe(
          Effect.mapError(toWriteError(path.join(workspace.dataDir, ...segments))),
        );
        yield* writeData(workspace, segments, kept);
      }
    });

  const readMarginNotes: LearnOverlayService["Service"]["readMarginNotes"] = Effect.fn(
    "LearnOverlayService.readMarginNotes",
  )(function* (workspace, courseId) {
    const text = yield* readData(workspace, marginNotesPath(courseId));
    if (text === undefined) return [];
    return yield* parseLearnNotes(text).pipe(
      Effect.mapError(corrupt(workspace, marginNotesPath(courseId))),
    );
  });

  const writeMarginNotes: LearnOverlayService["Service"]["writeMarginNotes"] = Effect.fn(
    "LearnOverlayService.writeMarginNotes",
  )(function* (workspace, courseId, notes) {
    const target = marginNotesPath(courseId);
    const text = yield* formatLearnNotes(notes).pipe(
      Effect.mapError(toWriteError(path.join(workspace.dataDir, ...target))),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, target, text);
  });

  const dropMarginNoteCopies: LearnOverlayService["Service"]["dropMarginNoteCopies"] = Effect.fn(
    "LearnOverlayService.dropMarginNoteCopies",
  )(function* (workspace, currentId, notes) {
    const changedAt = new Map(notes.map(({ id, updatedAt }) => [id, updatedAt]));
    const dropFrom = Effect.fnUntraced(function* (courseId: string) {
      const segments = marginNotesPath(courseId);
      const file = path.join(workspace.dataDir, ...segments);
      const older = yield* readMarginNotes(workspace, courseId);
      const kept = older.filter(({ id, updatedAt }) => updatedAt > (changedAt.get(id) ?? ""));
      if (kept.length === older.length) return;
      // A link here can lead to the current file.
      if ((yield* realPathIfPresent(file)) !== file) return;
      if (kept.length === 0) {
        yield* fileSystem.remove(file, { force: true }).pipe(Effect.mapError(toWriteError(file)));
        return;
      }
      const text = yield* formatLearnNotes(kept).pipe(Effect.mapError(toWriteError(file)));
      yield* writeData(workspace, segments, text);
    });
    const olderIds = (yield* listOverlayCourseIds(workspace)).filter((id) => id !== currentId);
    const outcomes = yield* Effect.forEach(olderIds, (id) => Effect.result(dropFrom(id)));
    yield* Effect.forEach(outcomes, Effect.fromResult, { discard: true });
  });

  const readSimplifications: LearnOverlayService["Service"]["readSimplifications"] = Effect.fn(
    "LearnOverlayService.readSimplifications",
  )(function* (workspace, courseId) {
    const text = yield* readData(workspace, simplificationsPath(courseId));
    if (text === undefined) return [];
    const file = yield* decodeSimplifications(text).pipe(
      Effect.mapError(corrupt(workspace, simplificationsPath(courseId))),
    );
    return file.simplifications;
  });

  const writeSimplifications: LearnOverlayService["Service"]["writeSimplifications"] = Effect.fn(
    "LearnOverlayService.writeSimplifications",
  )(function* (workspace, courseId, simplifications) {
    const target = simplificationsPath(courseId);
    const text = yield* encodeSimplifications({ version: 1, simplifications }).pipe(
      Effect.mapError(toWriteError(path.join(workspace.dataDir, ...target))),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, target, text);
  });

  const readFreshness: LearnOverlayService["Service"]["readFreshness"] = Effect.fn(
    "LearnOverlayService.readFreshness",
  )(function* (workspace) {
    const text = yield* readData(workspace, freshnessPath);
    return text === undefined ? undefined : Option.getOrUndefined(decodeFreshness(text));
  });

  const writeFreshness: LearnOverlayService["Service"]["writeFreshness"] = Effect.fn(
    "LearnOverlayService.writeFreshness",
  )(function* (workspace, courseId, file) {
    const text = yield* encodeFreshness(file).pipe(
      Effect.mapError(toWriteError(path.join(workspace.dataDir, ...freshnessPath))),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, freshnessPath, text);
  });

  const readSourceConflicts: LearnOverlayService["Service"]["readSourceConflicts"] = Effect.fn(
    "LearnOverlayService.readSourceConflicts",
  )(function* (workspace, courseId) {
    const text = yield* readData(workspace, sourceConflictsPath(courseId));
    if (text === undefined) return [];
    const file = yield* decodeSourceConflicts(text).pipe(
      Effect.mapError(corrupt(workspace, sourceConflictsPath(courseId))),
    );
    return file.conflicts;
  });

  const writeSourceConflicts: LearnOverlayService["Service"]["writeSourceConflicts"] = Effect.fn(
    "LearnOverlayService.writeSourceConflicts",
  )(function* (workspace, courseId, conflicts) {
    const target = sourceConflictsPath(courseId);
    const text = yield* encodeSourceConflicts({ version: 1, conflicts }).pipe(
      Effect.mapError(toWriteError(path.join(workspace.dataDir, ...target))),
    );
    yield* pinCourseId(workspace, courseId);
    yield* writeData(workspace, target, text);
  });

  return LearnOverlayService.of({
    resolveWorkspace,
    progressFile,
    ensureDataFolder,
    readIdentity,
    writeIdentity,
    copyCourseData,
    listProgressCourseIds,
    readOldResults,
    readPatches,
    writePatches,
    readJournal,
    isJournalEntryWhole,
    writeJournal,
    readJournalProposals,
    writeJournalProposals,
    dropAnsweredJournalProposals,
    readMarginNotes,
    writeMarginNotes,
    dropMarginNoteCopies,
    readSimplifications,
    writeSimplifications,
    readSourceConflicts,
    writeSourceConflicts,
    readFreshness,
    writeFreshness,
  });
});

export const layer = Layer.effect(LearnOverlayService, make);
