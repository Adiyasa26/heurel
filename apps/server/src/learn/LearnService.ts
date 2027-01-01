// oxlint-disable-next-line effecttsgo/node-builtin-import -- a synchronous sha256 names a submission
import * as NodeCrypto from "node:crypto";

import type { ThreadId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_OBSERVATION_MAX_BYTES,
  LEARN_SAVED_ROUTE_LIMIT,
  type LearnAppendJournalInput,
  type LearnCheckCriterion,
  type LearnCheckResult,
  type LearnCheckSpec,
  type LearnChooseResultsInput,
  type LearnCluster,
  type LearnCognitiveType,
  type LearnCompileCourseInput,
  type LearnCourseCompileIssue,
  type LearnCourseCompileReport,
  type LearnCourseIdSource,
  type LearnCancelCapstoneChallengeInput,
  type LearnDismissEscalationInput,
  type LearnFailureEscalation,
  type LearnDismissPretestInput,
  type LearnStartCapstoneChallengeInput,
  type LearnDisputeEntry,
  type LearnDisputeEvidenceInput,
  type LearnEvidenceAssessor,
  type LearnEvidenceAssistance,
  type LearnEvidenceEntry,
  type LearnFileCheckSpec,
  type LearnFsrsState,
  type LearnGetKnownIdeasInput,
  type LearnGetUnlockCheckInput,
  type LearnIdeaLessonRef,
  type LearnKnownIdeaCheck,
  type LearnSubmitKnownIdeasInput,
  type LearnSubmitKnownIdeasResult,
  type LearnGetUnlockCheckResult,
  type LearnUnlockByCheckInput,
  type LearnGetPretestInput,
  type LearnGetPretestResult,
  type LearnGetTreeInput,
  type LearnGlossaryEntry,
  type LearnJournalEntry,
  type LearnJournalProposal,
  type LearnKnowledgeCourse,
  type LearnKnowledgeRelationship,
  type LearnListResultsInput,
  type LearnMarkReadInput,
  type LearnMaterialId,
  type LearnMistakeCategory,
  type LearnMistakeEntry,
  type LearnNodeAssessmentCapability,
  type LearnNodeDocument,
  type LearnNodeIcon,
  type LearnNodeKind,
  type LearnNodeReadiness,
  type LearnNodeRole,
  type LearnNodeStatus,
  type LearnNoteRecord,
  type LearnPatchOp,
  type LearnPatchRecord,
  type LearnPreflightInput,
  type LearnPreflightResult,
  type LearnProposeJournalInput,
  type LearnProposePatchInput,
  type LearnReadNodeInput,
  type LearnRecordLessonCheckInput,
  type LearnRecordMistakeInput,
  type LearnRecordReviewInput,
  type LearnRecordWagerInput,
  type LearnRedoClusterInput,
  type LearnRemoveJournalEntryInput,
  type LearnRequestHintInput,
  type LearnResolveMistakeInput,
  type LearnResolvePatchInput,
  type LearnResultsList,
  type LearnRoutesSnapshot,
  type LearnRunCheckInput,
  type LearnSavedRoute,
  type LearnSelectionAnchor,
  type LearnSessionHandoff,
  type LearnSetDepthInput,
  type LearnStartTwinRepInput,
  type LearnSubmitPretestInput,
  type LearnSubmitPretestResult,
  type LearnTarget,
  type LearnTestOutClusterInput,
  type LearnTestOutClusterResult,
  type LearnTreeSnapshot,
  type LearnTwinRep,
  type LearnUpdateRoutesInput,
  type LearnVerificationTier,
  type LearnVerifierKind,
  type LearnVerifyObservationInput,
  type LearnVerifyObservationResult,
  type LearnVisualCheckSpec,
} from "@heurel/contracts/learn";
import {
  collectLearnGlossaryTerms,
  parseLearnGlossary,
  resolveLearnGlossaryTerm,
} from "@heurel/shared/learnBeats";
import { stripLearnGlossaryRefs } from "@heurel/shared/learnGlossaryRefs";
import {
  compileLearnCourseBlueprint,
  extractCheckScriptPath,
  normalizeLearnWorkspacePath,
  parseSafeCheckArgv,
} from "@heurel/shared/learnCompiler";
import { computeFsrsRetrievability, isFsrsDue, reviewFsrsCard } from "@heurel/shared/learnFsrs";
import { learnIslandOf } from "@heurel/shared/learnIsland";
import { type LearnKnowledgeFacts, learnKnowledgeResults } from "@heurel/shared/learnKnowledge";
import type { LearnNotebookCourse } from "@heurel/shared/learnNotebook";
import { parseLearnPracticeUrl } from "@heurel/shared/learnPracticeUrl";
import {
  ASSISTED_HINT_LEVEL,
  buildLearnHintLadder,
  deriveLearnCue,
  deriveLearnSheet,
  deriveLearnTreeStatuses,
  hasActionableLearnSteps,
  hasSubstantiveLearnBody,
  isMeaningfulLearnText,
  type LearnAuthoredNodeKind,
  learnHintCreatesTwinRep,
  type LearnNodeSource,
  type LearnProjection,
  deriveLearnCourseCompletion,
  learnCapstoneMissingChecks,
  learnContinueSlug,
  isLearnCheckTimedOut,
  isLearnNodeDone,
  learnNodeCompletesOnRead,
  nextLearnHintLevel,
  isLearnNodeOpenable,
  learnFailureTier,
  collectLearnTransitivePrerequisites,
  learnNodeDirectPrerequisites,
  normalizeLearnTarget,
  parseLearnNodeMarkdown,
  parseLearnRelationshipsJson,
  parseLearningTreeMarkdown,
  readLearnTreeText,
  normalizeLearnNodeKind,
  projectLearnNodeMaterial,
  resolveLearnNodeHandsOn,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  resolveLearnRelationships,
  settleLearnTwinRep,
  unmetLearnPrerequisiteChain,
} from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import { deletePendingAttachment } from "../assets/AttachmentUpload.ts";
import {
  parseThreadSegmentFromAttachmentId,
  PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import {
  LearnClusterNotFoundError,
  LearnCourseIdMismatchError,
  LearnCourseMapError,
  LearnCourseNotFoundError,
  type LearnError,
  LearnInvalidRequestError,
  LearnJournalEntryNotFoundError,
  LearnNodeNotFoundError,
  LearnOtherCourseError,
  LearnOtherResultsError,
  LearnPatchConflictError,
  LearnPatchNotFoundError,
  LearnResultsIssueError,
  LearnRouteNotFoundError,
  LearnStorageError,
} from "./LearnErrors.ts";
import {
  evaluateClusterTestOut,
  evaluateLearnMasteryGate,
  evidenceSatisfiesCognitiveType,
  DETERMINISTIC_VERIFIERS,
  isLearnReadinessCertifiable,
  LEARN_MASTERY_QUIZ_THRESHOLD,
} from "./learnMasteryGate.ts";
import { countLearnFailureStreak } from "./learnFailureStreak.ts";
import * as LearnCourseResults from "./LearnCourseResults.ts";
import * as LearnFileVerifier from "./LearnFileVerifier.ts";
import {
  checkLessonIds,
  findLessonByName,
  followMap,
  type LearnLesson,
  type LearnMapLesson,
  splitLessonId,
} from "./learnLessonRules.ts";
import { decodeConnectedCourseFile, matchLessons } from "./learnConnectedCourseFile.ts";
import { makeLearnMaterialFiles } from "./learnMaterialFiles.ts";
import type { LearnIslandFacts } from "./LearnKnowledgeStore.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import {
  gradeLearnPretest,
  sampleLearnPretest,
  sampleLearnUnlockCheck,
  wholeLearnCheckIn,
} from "./learnPretest.ts";
import { makeLearnPrivateNotes } from "./learnPrivateNotes.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import { evaluateLearnUiPredicates } from "./learnUiPredicates.ts";
import * as LearnVerifierRunner from "./LearnVerifierRunner.ts";
import {
  combineAssessmentRevisions,
  computeFileCheckRevision,
  computeQuizRevision,
  computeVisualCheckRevision,
} from "./LearnVerifierRunner.ts";

const CHECK_HISTORY_LIMIT = 20;
const QUIZ_ATTEMPT_LIMIT = 20;
const EVIDENCE_LIMIT = 500;
/** Evidence a node document carries; the full ledger stays on disk. */
const NODE_EVIDENCE_LIMIT = 50;
const DEFAULT_REQUIRED_CLEAN_REPS = 2;
const REVEAL_HINT_LEVEL = 4;
/** Older builds logged a full reveal as a mistake under this tag; it now advances like an untagged one. */
const LEGACY_REVEAL_MISTAKE_TAG = "hint-reveal";

const withoutTwinRepStart = ({ startedAt: _startedAt, ...twinRep }: LearnTwinRep): LearnTwinRep =>
  twinRep;

// MCP needs the verdict of this call even when mastery keeps an earlier pass.
type CheckDocument = LearnNodeDocument & { readonly attempt?: LearnCheckResult | undefined };

type PatchOp<Op extends LearnPatchOp["op"]> = Extract<LearnPatchOp, { readonly op: Op }>;

/** A proposal made from an untrusted source: prose only, so it can never bring a command. */
export interface LearnSourcePatch {
  readonly nodeSlug: string;
  /** The lesson that had this slug when the source was read. */
  readonly lessonId: string | undefined;
  readonly op:
    | PatchOp<"insert">
    | PatchOp<"rewrite">
    | (Omit<PatchOp<"attach">, "kind" | "checkSpec"> & {
        readonly kind: "example" | "reference";
        readonly checkSpec?: never;
      })
    | (Omit<PatchOp<"split">, "checkSpec"> & { readonly checkSpec?: never });
  readonly anchor?: LearnSelectionAnchor | undefined;
  readonly summary: string;
}

export interface LearnLessonTexts {
  /** The course folder's real path. */
  readonly workspaceRoot: string;
  readonly courseId: string;
  readonly lessons: ReadonlyArray<{
    readonly slug: string;
    readonly title: string;
    readonly material: string;
    readonly lessonId: string | undefined;
  }>;
  readonly usedSlugs: ReadonlySet<string>;
  /** The slug a renamed lesson has now. */
  readonly currentSlug: (slug: string) => string;
}

export class LearnService extends Context.Service<
  LearnService,
  {
    /** Reads the course as it is, and never changes it. */
    readonly getTree: (input: LearnGetTreeInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** The learner opens the course, which first brings its results up to date. */
    readonly openCourse: (input: LearnGetTreeInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** What the last save noted down about the course, so a full library opens fast. */
    readonly getOverview: (input: {
      readonly workspaceRoot: string;
    }) => Effect.Effect<LearnCourseOverview, LearnError>;
    /**
     * What the learner showed in each authored lesson, for the index over all courses. It never opens
     * a private file besides the results, and never changes the course: results in an older format are
     * unknown until the learner opens it.
     */
    readonly readKnowledge: (input: {
      readonly workspaceRoot: string;
    }) => Effect.Effect<LearnCourseKnowledge, LearnError>;
    /**
     * The chapter's check-in as a check of an article whose idea the learner showed in `source`.
     * Undefined when it cannot be offered, by the files and results of both courses as they are.
     */
    readonly getKnownIdeaCheck: (input: {
      readonly article: LearnGetKnownIdeasInput;
      readonly source: LearnKnownIdeaSource;
    }) => Effect.Effect<LearnKnownIdeaCheck | undefined, LearnError>;
    /**
     * Saves a passed check in the article's course only. `announce` tells the rest of Heurel, and
     * must run without the caller's locks, because what listens has locks of its own.
     */
    readonly submitKnownIdeaCheck: (input: {
      readonly article: LearnSubmitKnownIdeasInput;
      readonly source: LearnKnownIdeaSource;
    }) => Effect.Effect<
      { readonly result: LearnSubmitKnownIdeasResult; readonly announce: Effect.Effect<void> },
      LearnError
    >;
    /**
     * Which course a folder holds, also when its map is broken. A course that was never opened has
     * no uid. With `isUnreadable` it can have one that nobody can read.
     */
    readonly findCourseUid: (input: {
      readonly workspaceRoot: string;
    }) => Effect.Effect<
      { readonly courseUid: string | undefined; readonly isUnreadable: boolean },
      LearnError
    >;
    readonly readNode: (input: LearnReadNodeInput) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** What notes need to know about a course and its lessons. */
    readonly readNoteCourse: (
      input: { readonly workspaceRoot: string; readonly courseId?: string | undefined },
      options?: { readonly forChange?: boolean },
    ) => Effect.Effect<LearnNoteCourse, LearnError>;
    /** Removes the other copy of an entry's text: the tutor's proposal that it came from. */
    readonly dropAnsweredJournalProposals: (
      workspace: LearnOverlayService.LearnWorkspace,
      courseId: string,
    ) => Effect.Effect<void, LearnError>;
    /**
     * Removes what Separate left of these notes under an older course id. Refuses when the
     * course is not `courseId` any more, because then the newer id has the only good copy.
     */
    readonly dropMarginNoteCopies: (
      workspace: LearnOverlayService.LearnWorkspace,
      courseId: string,
      notes: ReadonlyArray<LearnNoteRecord>,
    ) => Effect.Effect<void, LearnError>;
    /** Changes `journal.md` between the other writes to it. Returning the same list writes nothing. */
    readonly changeJournal: (
      workspace: LearnOverlayService.LearnWorkspace,
      change: (entries: ReadonlyArray<LearnJournalEntry>) => ReadonlyArray<LearnJournalEntry>,
    ) => Effect.Effect<void, LearnError>;
    /** Records a pending proposal; nothing changes until someone accepts it. */
    readonly proposePatch: (
      input: LearnProposePatchInput,
    ) => Effect.Effect<LearnPatchRecord, LearnError>;
    /**
     * Saves pending proposals from one of the course's sources in one write. The course can have
     * changed since they were made: what names a lesson without text or a taken slug is left out.
     */
    readonly proposePatches: (input: {
      readonly workspaceRoot: string;
      readonly courseId?: string | undefined;
      readonly sourceId: LearnMaterialId;
      readonly patches: ReadonlyArray<LearnSourcePatch>;
    }) => Effect.Effect<ReadonlyArray<LearnPatchRecord>, LearnError>;
    /**
     * The written lessons as the learner sees them, with accepted patches, and every used slug.
     * Locked lessons are left out: their text is not shown yet.
     */
    readonly readLessonTexts: (input: {
      readonly workspaceRoot: string;
      readonly courseId?: string | undefined;
    }) => Effect.Effect<LearnLessonTexts, LearnError>;
    readonly resolvePatch: (
      input: LearnResolvePatchInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Reveals one more rung; the fragment rung also issues the node's twin rep. */
    readonly requestHint: (
      input: LearnRequestHintInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** The learner starts Rep 2 from memory; only a check that begins after it can pass it. */
    readonly startTwinRep: (
      input: LearnStartTwinRepInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /**
     * `callerThreadId` comes only from the server's MCP invocation, never from a wire input; with
     * it, a check may borrow that thread's own attachments.
     */
    readonly runCheck: (
      input: LearnRunCheckInput,
      context?: { readonly callerThreadId?: ThreadId | undefined },
    ) => Effect.Effect<CheckDocument, LearnError>;
    readonly setDepth: (input: LearnSetDepthInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** The learner moved on from an article; reading counts toward routes, never mastery. */
    readonly markRead: (input: LearnMarkReadInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Saves, edits, forks, retires or selects a learner route; never touches the course or mastery. */
    readonly updateRoutes: (
      input: LearnUpdateRoutesInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    readonly recordReview: (
      input: LearnRecordReviewInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly recordMistake: (
      input: LearnRecordMistakeInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly resolveMistake: (
      input: LearnResolveMistakeInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly recordExternalCheck: (
      input: LearnRecordLessonCheckInput,
      options?: { readonly requireCheck: boolean },
    ) => Effect.Effect<CheckDocument, LearnError>;
    /** Evaluates UIA/AX predicates against an observation; records nothing when inconclusive. */
    readonly verifyObservation: (
      input: LearnVerifyObservationInput,
    ) => Effect.Effect<LearnVerifyObservationResult, LearnError>;
    /** Records a pending journal proposal; `.heurel-learn/journal.md` is untouched until accepted. */
    readonly proposeJournal: (
      input: LearnProposeJournalInput,
    ) => Effect.Effect<LearnJournalProposal, LearnError>;
    /** Appends a learner-confirmed entry to `.heurel-learn/journal.md`, optionally accepting a proposal. */
    readonly appendJournal: (
      input: LearnAppendJournalInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Removes a saved entry from `.heurel-learn/journal.md` or discards a pending journal proposal. */
    readonly removeJournalEntry: (
      input: LearnRemoveJournalEntryInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Grades an unassisted cluster diagnostic and tests out eligible `memory`/`concept` nodes. */
    readonly testOutCluster: (
      input: LearnTestOutClusterInput,
    ) => Effect.Effect<LearnTestOutClusterResult, LearnError>;
    /** Reverses cluster test-out by resetting tested-out nodes in the cluster for practice. */
    readonly redoCluster: (
      input: LearnRedoClusterInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    readonly getUnlockCheck: (
      input: LearnGetUnlockCheckInput,
    ) => Effect.Effect<LearnGetUnlockCheckResult, LearnError>;
    readonly unlockByCheck: (
      input: LearnUnlockByCheckInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Returns deterministically sampled, answer-redacted questions for the optional course pretest. */
    readonly getPretest: (
      input: LearnGetPretestInput,
    ) => Effect.Effect<LearnGetPretestResult, LearnError>;
    /** Deterministically grades optional pretest answers and tests out unlocked eligible nodes. */
    readonly submitPretest: (
      input: LearnSubmitPretestInput,
    ) => Effect.Effect<LearnSubmitPretestResult, LearnError>;
    /** Records that the learner skipped the optional course pretest banner. */
    readonly dismissPretest: (
      input: LearnDismissPretestInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Opens the final project before its prerequisites, which stay as they are. */
    readonly startCapstoneChallenge: (
      input: LearnStartCapstoneChallengeInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Puts the final project back behind its prerequisites, unless it is passed already. */
    readonly cancelCapstoneChallenge: (
      input: LearnCancelCapstoneChallengeInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Hides the help offer after repeated failures until the next tier. */
    readonly dismissEscalation: (
      input: LearnDismissEscalationInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Whether this machine can run the course's checks; runs no course code. */
    readonly preflight: (
      input: LearnPreflightInput,
    ) => Effect.Effect<LearnPreflightResult, LearnError>;
    /** Validates what the course can verify, optionally dry-running checks without recording. */
    readonly compileCourse: (
      input: LearnCompileCourseInput,
    ) => Effect.Effect<LearnCourseCompileReport, LearnError>;
    /** Records the learner's committed prediction; never changes mastery. */
    readonly recordWager: (
      input: LearnRecordWagerInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Records the learner contesting a verdict, so it is tracked and never hypercorrected. */
    readonly disputeEvidence: (
      input: LearnDisputeEvidenceInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /**
     * The learner opened the course: stamps `lastActiveAt`, makes `nodeSlug` the active node when
     * the course has it, and marks the introduction seen once.
     */
    readonly recordOpened: (input: {
      readonly workspaceRoot: string;
      readonly nodeSlug?: string | undefined;
      readonly introSeen?: boolean | undefined;
    }) => Effect.Effect<void, LearnError>;
    /** The sets of results that the learner can use in this course. */
    readonly listResults: (
      input: LearnListResultsInput,
    ) => Effect.Effect<LearnResultsList, LearnError>;
    readonly chooseResults: (
      input: LearnChooseResultsInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    /** Gives a copied course its own identity, with the results that it has. */
    readonly separateCourse: (input: {
      readonly workspaceRoot: string;
      readonly courseUid: string;
      readonly courseId: string;
      readonly original: { readonly courseUid: string; readonly workspaceRoot: string };
    }) => Effect.Effect<void, LearnError>;
    /** Makes the last safety copy of the results before the course folder is deleted. */
    readonly keepResults: (input: {
      readonly workspaceRoot: string;
    }) => Effect.Effect<void, LearnError>;
    /** A tutor starts to work in the course. All that it does to the map counts as one change. */
    readonly startRun: (input: LearnRunRef) => Effect.Effect<void, LearnError>;
    /** The results follow the map now, so no later save is the first to see a rename. */
    readonly endRun: (input: LearnRunRef) => Effect.Effect<void, LearnError>;
    /** Register a listener called after a learner result save commits and releases the write lock. */
    readonly onResultSaved: (
      listener: (event: LearnResultSavedEvent) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** Latest synchronously committed progress revision for `courseUid` in this process. */
    readonly currentResultRevision: (courseUid: string) => number;
  }
>()("heurel/learn/LearnService") {}

export interface LearnNoteLesson {
  readonly slug: string;
  readonly lessonId?: string | undefined;
  readonly title: string;
  readonly locked: boolean;
  /** The text that the learner reads, with every accepted change. */
  readonly material: string;
  /** All that a locked lesson shows. */
  readonly teaser: string;
}

export interface LearnNoteCourse {
  readonly workspace: LearnOverlayService.LearnWorkspace;
  readonly courseId: string;
  readonly map: LearnNotebookCourse;
  /** Undefined until the course is opened for the first time. */
  readonly courseUid?: string | undefined;
  readonly ensureCourseUid: Effect.Effect<string, LearnError>;
  /** By its id first, so a note stays with a lesson that got a new name. */
  readonly findLesson: (ref: {
    readonly nodeSlug: string;
    readonly lessonId?: string | undefined;
  }) => LearnNoteLesson | undefined;
}

export type LearnResultSavedEvent = LearnCourseResults.LearnCommittedResult & {
  /** When true, progress was removed (e.g. redoCluster): invalidate automatic eligibility without triggering a launch. */
  readonly invalidateOnly?: boolean | undefined;
};

interface LearnRunRef {
  readonly workspaceRoot: string;
  readonly runId: string;
}

/** A course as a library row needs it. */
export interface LearnCourseOverview extends LearnCourseResults.LearnCourseSummary {
  readonly courseId: string;
  readonly courseIdSource: LearnCourseIdSource;
  readonly courseUid?: string | undefined;
  readonly goal?: string | undefined;
}

/** A lesson of another course that the learner showed alone, as the index has it. */
export interface LearnKnownIdeaSource extends LearnIdeaLessonRef {
  readonly workspaceRoot: string;
}

export interface LearnCourseKnowledge extends Pick<
  LearnKnowledgeCourse,
  "courseId" | "title" | "chapters" | "lessons"
> {
  readonly courseUid?: string | undefined;
  readonly island: LearnIslandFacts;
}

interface CourseNode {
  readonly slug: string;
  /** The lesson's id as `tree.json` has it, right or wrong. */
  readonly mapId?: string | undefined;
  readonly title: string;
  readonly parentSlug?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly practiceUrl?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly kind?: LearnAuthoredNodeKind | undefined;
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly cluster?: string | undefined;
  readonly icon?: LearnNodeIcon | undefined;
  readonly explicitHandsOn?: boolean | undefined;
  readonly landmark?: boolean | undefined;
  readonly companionOf?: string | undefined;
  readonly buildsOn?: ReadonlyArray<string> | undefined;
  readonly covers?: ReadonlyArray<string> | undefined;
  readonly isOverlaySplit: boolean;
  /** Whether `course/nodes/<slug>/material.md` exists on disk with non-whitespace content. */
  readonly hasMaterialFile: boolean;
  /** Static workspace file issues (missing/empty starters or check scripts), gathered without executing course code. */
  readonly workspaceIssues?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
  readonly source: LearnNodeSource;
}

interface Course {
  readonly title: string;
  readonly goal?: string | undefined;
  readonly recommendedGoal?: string | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly practiceUrl?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly handsOn?: boolean | undefined;
  readonly clusters?: ReadonlyArray<LearnCluster> | undefined;
  /** Authored links from `tree.json` and `relationships.json`, unchecked against nodes. */
  readonly relationships: ReadonlyArray<LearnKnowledgeRelationship>;
  readonly relationshipIssues: ReadonlyArray<LearnCourseCompileIssue>;
  readonly buildsOnIssues: ReadonlyArray<LearnCourseCompileIssue>;
  /** Parsed `course/glossary.md`; lessons resolve `[[term]]` against it. */
  readonly glossary: ReadonlyArray<LearnGlossaryEntry>;
  readonly nodes: ReadonlyArray<CourseNode>;
}

interface AssembledNode extends Omit<CourseNode, "kind"> {
  readonly kind: LearnNodeKind;
  readonly childrenSlugs: ReadonlyArray<string>;
  readonly projection: LearnProjection;
  readonly checkSpec?: LearnCheckSpec | undefined;
  readonly fileCheck?: LearnFileCheckSpec | undefined;
  readonly visualCheck?: LearnVisualCheckSpec | undefined;
  readonly hasCheck: boolean;
  readonly handsOn: boolean;
  readonly patches: ReadonlyArray<LearnPatchRecord>;
  readonly readiness: LearnNodeReadiness;
  readonly masteryReadiness: LearnNodeReadiness;
  readonly status: LearnNodeStatus;
}

/** A course without its results, as its text files have it. */
interface CourseFiles {
  readonly workspace: LearnOverlayService.LearnWorkspace;
  readonly course: Course;
  readonly patches: ReadonlyArray<LearnPatchRecord>;
  readonly journal: ReadonlyArray<LearnJournalEntry>;
  readonly journalProposals: ReadonlyArray<LearnJournalProposal>;
}

interface DescribedCourse extends CourseFiles {
  readonly map: ReadonlyArray<LearnMapLesson>;
  /** The name that a lesson has now, for one that a patch or the journal calls by an older name. */
  readonly currentSlug: (slug: string) => string;
  readonly compileReport: LearnCourseCompileReport;
  readonly nodes: ReadonlyArray<Omit<AssembledNode, "status">>;
}

interface Assembled extends DescribedCourse {
  readonly courseId: string;
  readonly results: LearnCourseResults.LearnCourseState;
  readonly progress: LearnOverlayService.LearnProgress;
  readonly nodes: ReadonlyArray<AssembledNode>;
  readonly bySlug: ReadonlyMap<string, AssembledNode>;
}

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJsonEffect = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const nodeProgress = (
  progress: LearnOverlayService.LearnProgress,
  slug: string,
): LearnOverlayService.LearnNodeProgress =>
  Object.hasOwn(progress.nodes, slug) ? progress.nodes[slug]! : { hintLevel: 0, checkHistory: [] };

/** The lessons of `tree.json`, and those that an accepted split added. */
const toLessonMap = ({
  course,
  patches,
}: Pick<CourseFiles, "course" | "patches">): ReadonlyArray<LearnMapLesson> => {
  const slugs = new Set(course.nodes.map((node) => node.slug));
  const splits = patches.flatMap(({ id, op, status }) => {
    if (status !== "accepted" || op.op !== "split" || slugs.has(op.childSlug)) return [];
    slugs.add(op.childSlug);
    return [{ slug: op.childSlug, id: splitLessonId(id) }];
  });
  return [...course.nodes.map(({ mapId, slug }) => ({ slug, id: mapId })), ...splits];
};

const splitChildren = (
  upstream: ReadonlyArray<CourseNode>,
  patches: ReadonlyArray<LearnPatchRecord>,
): ReadonlyArray<CourseNode> => {
  const known = new Set(upstream.map((node) => node.slug));
  const children: CourseNode[] = [];
  for (const patch of patches) {
    if (patch.status !== "accepted" || patch.op.op !== "split") continue;
    const op = patch.op;
    if (known.has(op.childSlug) || !known.has(patch.nodeSlug)) continue;
    known.add(op.childSlug);
    children.push({
      slug: op.childSlug,
      title: op.childTitle,
      parentSlug: patch.nodeSlug,
      role: "side",
      isOverlaySplit: true,
      hasMaterialFile: op.childMaterial.trim() !== "" || op.checkSpec !== undefined,
      source: {
        title: op.childTitle,
        material: op.childMaterial,
        sheet: op.childSheet ?? deriveLearnSheet(op.childMaterial),
        hasExplicitSheet: op.childSheet !== undefined,
        cue:
          op.childCue === undefined
            ? deriveLearnCue(op.childMaterial, op.childTitle)
            : stripLearnGlossaryRefs(op.childCue),
        hints: [],
        checkSpec: op.checkSpec,
      },
    });
  }
  return children;
};

const liveFsrs = (fsrs: LearnFsrsState | undefined, nowIso: string): LearnFsrsState | undefined =>
  fsrs === undefined
    ? undefined
    : {
        ...fsrs,
        retrievability: computeFsrsRetrievability(fsrs, nowIso),
        isDue: isFsrsDue(fsrs, nowIso),
      };

const upsertActiveMistake = (
  mistakes: ReadonlyArray<LearnMistakeEntry>,
  entry: {
    readonly id: string;
    readonly nodeSlug: string;
    readonly category: LearnMistakeCategory;
    readonly summary: string;
    readonly detail?: string | undefined;
    readonly matchTag?: string | undefined;
    readonly requiredCleanReps?: number | undefined;
    readonly nowIso: string;
  },
): ReadonlyArray<LearnMistakeEntry> => {
  const summary = entry.summary.trim().slice(0, 500) || `Mistake on ${entry.nodeSlug}`;
  const detail = entry.detail?.trim() ? entry.detail.trim().slice(0, 4_000) : undefined;
  const tagMarker = entry.matchTag === undefined ? undefined : `tag:${entry.matchTag}`;
  const existingIndex = mistakes.findIndex(
    (candidate) =>
      candidate.nodeSlug === entry.nodeSlug &&
      (candidate.status === "active" || candidate.status === "retrying") &&
      (candidate.summary === summary ||
        (tagMarker !== undefined && candidate.detail?.startsWith(tagMarker) === true)),
  );
  if (existingIndex !== -1) {
    const existing = mistakes[existingIndex]!;
    const next: LearnMistakeEntry = {
      ...existing,
      category: entry.category,
      summary,
      ...(detail !== undefined
        ? { detail }
        : existing.detail === undefined
          ? {}
          : { detail: existing.detail }),
      status: "active",
      cleanReps: 0,
      requiredCleanReps: entry.requiredCleanReps ?? existing.requiredCleanReps,
      updatedAt: entry.nowIso,
    };
    return mistakes.map((item, idx) => (idx === existingIndex ? next : item));
  }
  return [
    ...mistakes,
    {
      id: entry.id,
      nodeSlug: entry.nodeSlug,
      category: entry.category,
      summary,
      ...(detail === undefined ? {} : { detail }),
      status: "active",
      cleanReps: 0,
      requiredCleanReps: entry.requiredCleanReps ?? DEFAULT_REQUIRED_CLEAN_REPS,
      createdAt: entry.nowIso,
      updatedAt: entry.nowIso,
    },
  ];
};

const mistakeTag = (mistake: LearnMistakeEntry) =>
  mistake.detail?.startsWith("tag:") === true
    ? mistake.detail.slice(4).split("\n", 1)[0]?.trim() || undefined
    : undefined;

/** An unassisted pass the environment did not decide, which may count as a clean rep. */
interface CleanPass {
  readonly nodeSlug: string;
  readonly observedAt: string;
  /** Names the submission, so replaying the same one never counts twice. */
  readonly challengeInstanceId: string;
  /** Misconception tags the passing check could have caught; empty when it names none. */
  readonly detectableTags: ReadonlyArray<string>;
}

/**
 * A clean pass is a rep against an open mistake only when it came after the mistake, could have
 * caught it (a check that names misconceptions must name this one), and is not a submission
 * already counted.
 */
const advanceNodeMistakesOnCleanPass = (
  mistakes: ReadonlyArray<LearnMistakeEntry>,
  priorEvidence: ReadonlyArray<LearnEvidenceEntry>,
  pass: CleanPass,
): ReadonlyArray<LearnMistakeEntry> =>
  mistakes.map((mistake) => {
    if (mistake.nodeSlug !== pass.nodeSlug) return mistake;
    if (mistake.status !== "active" && mistake.status !== "retrying") return mistake;
    if (pass.observedAt < mistake.createdAt) return mistake;
    const tag = mistakeTag(mistake);
    const covers =
      tag === undefined ||
      tag === LEGACY_REVEAL_MISTAKE_TAG ||
      pass.detectableTags.length === 0 ||
      pass.detectableTags.includes(tag);
    if (!covers) return mistake;
    const replayed = priorEvidence.some(
      (entry) =>
        entry.nodeSlug === pass.nodeSlug &&
        entry.verdict === "supports" &&
        entry.challengeInstanceId === pass.challengeInstanceId &&
        entry.observedAt >= mistake.createdAt,
    );
    if (replayed) return mistake;
    const cleanReps = mistake.cleanReps + 1;
    const status = cleanReps >= mistake.requiredCleanReps ? "resolved" : "retrying";
    return { ...mistake, cleanReps, status, updatedAt: pass.observedAt };
  });

const hashParts = (parts: ReadonlyArray<string | Uint8Array>) => {
  const hash = NodeCrypto.createHash("sha256");
  for (const part of parts) {
    hash.update(part);
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
};

/** A run says something about the learner only when the environment let it finish. */
const isEnvironmentValid = (result: LearnCheckResult) =>
  result.outcomeStatus !== "environment_blocked" && result.outcomeStatus !== "inconclusive";

const passAssistance = (input: {
  readonly hintLevel: number;
  readonly assisted?: boolean | undefined;
  readonly settledTwinRep: boolean;
}): LearnEvidenceAssistance =>
  input.settledTwinRep
    ? "none"
    : input.assisted === true || input.hintLevel >= REVEAL_HINT_LEVEL
      ? "reveal"
      : input.hintLevel > 0
        ? "hint"
        : "none";

const checkEvidence = (input: {
  readonly id: string;
  readonly nodeSlug: string;
  readonly result: LearnCheckResult;
  readonly assessor: LearnEvidenceAssessor;
  readonly assistance: LearnEvidenceAssistance;
  readonly challengeInstanceId?: string | undefined;
}): LearnEvidenceEntry => {
  const environmentValid = isEnvironmentValid(input.result);
  const summary = (input.result.feedback ?? input.result.output).trim().slice(0, 2_000);
  return {
    id: input.id,
    kind: input.result.variant === "twin" ? "transfer_attempt" : "check_result",
    nodeSlug: input.nodeSlug,
    observedAt: input.result.ranAt,
    ...(input.result.assessmentRevision === undefined
      ? {}
      : { assessmentRevision: input.result.assessmentRevision }),
    ...(input.result.variant === undefined ? {} : { variant: input.result.variant }),
    verdict: !environmentValid ? "inconclusive" : input.result.passed ? "supports" : "contradicts",
    assessor: input.assessor,
    assistance: input.assistance,
    environmentValid,
    ...(summary.length === 0 ? {} : { summary }),
    ...(input.challengeInstanceId === undefined
      ? {}
      : { challengeInstanceId: input.challengeInstanceId }),
  };
};

const appendEvidence = (
  progress: LearnOverlayService.LearnProgress,
  entries: ReadonlyArray<LearnEvidenceEntry>,
): ReadonlyArray<LearnEvidenceEntry> =>
  [...(progress.evidence ?? []), ...entries].slice(-EVIDENCE_LIMIT);

/** The course as the compiler reads it: authored sources with any accepted check patches applied. */
const hasLessonBody = (node: Pick<AssembledNode, "source">) =>
  hasSubstantiveLearnBody(node.source.material);

const hasInteractiveMaterial = (
  node: Pick<AssembledNode, "checkSpec" | "fileCheck" | "visualCheck" | "source">,
) =>
  node.source.quiz !== undefined ||
  node.checkSpec !== undefined ||
  node.fileCheck !== undefined ||
  (node.visualCheck !== undefined &&
    (node.visualCheck.predicates.length > 0 || isMeaningfulLearnText(node.visualCheck.rubric))) ||
  hasActionableLearnSteps(node.source.steps) ||
  node.source.wager !== undefined ||
  (node.source.visualPrimitives?.length ?? 0) > 0;

/**
 * Separates file presence from markdown body: missing, blank, or placeholder-only files stay
 * `planned`, articles need a prose body or interactive frontmatter, and non-blank quiz/hands-on
 * files count as authored so the compiler validates them instead of masking errors as `planned`.
 */
const hasAuthoredMaterial = (
  node: Pick<
    AssembledNode,
    "kind" | "hasMaterialFile" | "checkSpec" | "fileCheck" | "visualCheck" | "source"
  >,
) =>
  node.hasMaterialFile &&
  (hasLessonBody(node) || hasInteractiveMaterial(node) || node.kind !== "article");

const compileAssembled = (
  course: Pick<
    Course,
    | "relationships"
    | "relationshipIssues"
    | "buildsOnIssues"
    | "recommendedGoal"
    | "clusters"
    | "target"
    | "targetApp"
    | "handsOn"
  >,
  nodes: ReadonlyArray<
    Pick<
      AssembledNode,
      | "slug"
      | "title"
      | "parentSlug"
      | "prerequisites"
      | "role"
      | "kind"
      | "cognitiveType"
      | "cluster"
      | "companionOf"
      | "target"
      | "targetApp"
      | "verifierKind"
      | "handsOn"
      | "hasMaterialFile"
      | "workspaceIssues"
      | "fileCheck"
      | "visualCheck"
      | "source"
    > & { readonly checkSpec?: LearnCheckSpec | undefined; readonly isOverlaySplit: boolean }
  >,
): LearnCourseCompileReport =>
  compileLearnCourseBlueprint(
    {
      entries: nodes
        .filter((node) => !node.isOverlaySplit)
        .map((node) => ({
          slug: node.slug,
          title: node.title,
          parentSlug: node.parentSlug,
          prerequisites: node.prerequisites,
          role: node.role,
          kind: node.kind,
          cognitiveType: node.cognitiveType,
          cluster: node.cluster,
          companionOf: node.companionOf,
          target: node.target,
          targetApp: node.targetApp,
          verifierKind: node.verifierKind,
          handsOn: node.handsOn,
        })),
      recommendedGoal: course.recommendedGoal,
      clusters: course.clusters,
      target: course.target,
      targetApp: course.targetApp,
      handsOn: course.handsOn,
      relationships: course.relationships,
      relationshipIssues: course.relationshipIssues,
      buildsOnIssues: course.buildsOnIssues,
    },
    new Map(
      nodes.map((node) => [
        node.slug,
        {
          ...node.source,
          checkSpec: node.checkSpec,
          kind: node.kind,
          cognitiveType: node.cognitiveType,
          role: node.role,
          cluster: node.cluster,
          companionOf: node.companionOf,
          target: node.target,
          targetApp: node.targetApp,
          verifierKind: node.verifierKind,
          handsOn: node.handsOn,
          prerequisites: node.prerequisites,
          materialPresent: hasAuthoredMaterial(node),
          hasBody: hasLessonBody(node),
          workspaceIssues: node.workspaceIssues,
        },
      ]),
    ),
  );

/**
 * Study-readiness only: a node the compiler rejects for anything but missing material needs
 * repair; one with no authored material yet is `planned`.
 */
const nodeReadiness = (
  report: LearnCourseCompileReport,
  node: Pick<
    AssembledNode,
    "slug" | "kind" | "hasMaterialFile" | "checkSpec" | "fileCheck" | "visualCheck" | "source"
  >,
): LearnNodeReadiness =>
  report.errors.some((issue) => issue.nodeSlug === node.slug && issue.code !== "missing_material")
    ? "needs-repair"
    : hasAuthoredMaterial(node)
      ? "ready"
      : "planned";

/**
 * Readiness for certifying new mastery: both `planned` and `needs-repair` block new mastery;
 * `core_depends_on_side` is ignored at runtime by design, so it does not mark a node `needs-repair`.
 */
const nodeMasteryReadiness = (
  report: LearnCourseCompileReport,
  node: Pick<
    AssembledNode,
    "slug" | "kind" | "hasMaterialFile" | "checkSpec" | "fileCheck" | "visualCheck" | "source"
  >,
): LearnNodeReadiness =>
  report.errors.some(
    (issue) =>
      issue.nodeSlug === node.slug &&
      issue.code !== "missing_material" &&
      issue.code !== "core_depends_on_side",
  )
    ? "needs-repair"
    : hasAuthoredMaterial(node)
      ? "ready"
      : "planned";

const describeCourse = (
  files: CourseFiles,
  lessons: ReadonlyArray<LearnLesson>,
): DescribedCourse => {
  const { course } = files;
  const map = toLessonMap(files);
  const followed = followMap(lessons, map);
  const currentSlug = (slug: string) => {
    const lesson = findLessonByName(followed, slug);
    return lesson === undefined || lesson.removed ? slug : lesson.slug;
  };
  const patches = files.patches.map((patch) => ({
    ...patch,
    nodeSlug: currentSlug(patch.nodeSlug),
  }));
  const all = [...course.nodes, ...splitChildren(course.nodes, patches)];
  const childrenOf = new Map<string, string[]>();
  for (const node of all) {
    if (node.parentSlug === undefined) continue;
    childrenOf.set(node.parentSlug, [...(childrenOf.get(node.parentSlug) ?? []), node.slug]);
  }
  const partial = all.map((node) => {
    const nodePatches = patches.filter((patch) => patch.nodeSlug === node.slug);
    const projection = projectLearnNodeMaterial(
      node.source.material,
      nodePatches.filter((patch) => patch.status === "accepted"),
    );
    const checkSpec = projection.attachedCheckSpec ?? node.source.checkSpec;
    const fileCheck = node.source.fileCheck;
    const visualCheck = node.source.visualCheck;
    const hasActionableSteps = hasActionableLearnSteps(node.source.steps);
    const hasDirectPractice =
      checkSpec !== undefined ||
      fileCheck !== undefined ||
      visualCheck !== undefined ||
      node.source.exercise !== undefined ||
      node.explicitHandsOn === true;
    const hasPractice = hasDirectPractice || (hasActionableSteps && node.explicitHandsOn !== false);
    const { kind, role, landmark } = normalizeLearnNodeKind({
      kind: node.kind,
      role: node.role,
      landmark: node.landmark,
      hasPractice,
      hasQuiz: node.source.quiz !== undefined,
    });
    // Only practice nodes inherit the course's default verifier; reading articles stay unchecked.
    const inheritsCourseVerifier = kind === "hands-on" || hasDirectPractice;
    const verifierKind =
      node.verifierKind ??
      (inheritsCourseVerifier ? course.verifierKind : undefined) ??
      (checkSpec !== undefined
        ? ("shell" as const)
        : fileCheck !== undefined
          ? ("file" as const)
          : visualCheck !== undefined
            ? ("visual-uia" as const)
            : undefined);
    // A quiz or node with an explicit cognitiveType is graded externally/by quiz, so it needs no
    // command. An authored article shows no quiz or explain-back, so neither makes it a gate.
    const authoredArticle = node.kind !== undefined && kind === "article";
    const hasCheck =
      checkSpec !== undefined ||
      fileCheck !== undefined ||
      visualCheck !== undefined ||
      verifierKind === "visual-uia" ||
      verifierKind === "file" ||
      verifierKind === "hybrid" ||
      kind === "quiz" ||
      (!authoredArticle && (node.source.quiz !== undefined || node.cognitiveType !== undefined));
    const handsOn = resolveLearnNodeHandsOn({
      nodeHandsOn: node.explicitHandsOn,
      courseHandsOn: course.handsOn,
      kind,
      hasExercise: node.source.exercise !== undefined,
      hasCommandCheck: checkSpec !== undefined,
      hasSteps: hasActionableSteps,
      verifierKind,
    });
    return {
      ...node,
      kind,
      role,
      landmark,
      verifierKind,
      childrenSlugs: childrenOf.get(node.slug) ?? [],
      projection,
      checkSpec,
      fileCheck,
      visualCheck,
      hasCheck,
      handsOn,
      patches: nodePatches,
    };
  });
  const compileReport = compileAssembled(course, partial);
  return {
    ...files,
    map,
    currentSlug,
    compileReport,
    nodes: partial.map((node) => ({
      ...node,
      readiness: nodeReadiness(compileReport, node),
      masteryReadiness: nodeMasteryReadiness(compileReport, node),
    })),
  };
};

const masteryBeforeLocks = (
  node: Pick<AssembledNode, "cognitiveType" | "hasCheck">,
  state: LearnOverlayService.LearnNodeProgress,
) =>
  evaluateLearnMasteryGate({
    cognitiveType: node.cognitiveType,
    hasCheck: node.hasCheck,
    locked: false,
    checkPassed: state.lastCheck?.passed === true,
    assistedPass: state.lastCheck?.assisted,
    verifier: state.lastCheck?.verifier,
    hintLevel: state.hintLevel,
    twinRep: state.twinRep,
    quizScore: state.lastCheck?.score,
    testedOut: state.testedOut,
    outcomeStatus: state.lastCheck?.outcomeStatus,
  });

const withStatuses = (
  nodes: DescribedCourse["nodes"],
  progress: LearnOverlayService.LearnProgress,
): ReadonlyArray<AssembledNode> => {
  const statuses = deriveLearnTreeStatuses(
    nodes.map((node) => {
      const state = nodeProgress(progress, node.slug);
      const gate = masteryBeforeLocks(node, state);
      return {
        slug: node.slug,
        parentSlug: node.parentSlug,
        prerequisites: node.prerequisites,
        role: node.role,
        isOverlaySplit: node.isOverlaySplit,
        hasCheck: node.hasCheck,
        checkPassed:
          gate.satisfiesGate || (state.lastCheck?.passed === true && gate.status === "assisted"),
        // An agent's pass is Silver: it unlocks what follows but never owns the node.
        assistedPass:
          state.lastCheck?.assisted === true || gate.reason === "agent-evidence-cannot-certify",
        hintLevel: state.hintLevel,
        twinRep: state.twinRep,
      };
    }),
    progress.capstoneChallenge?.completedAt === undefined
      ? { capstoneChallengeSlug: progress.capstoneChallenge?.capstoneSlug }
      : { unlockAll: true },
  );
  return nodes.map((node) => ({ ...node, status: statuses.get(node.slug) ?? "active" }));
};

/** The course's last project; an earlier one never stands in for it. */
const finalCapstoneSlug = ({ course, nodes }: Pick<DescribedCourse, "course" | "nodes">) => {
  const goal = resolveLearnRecommendedGoal(nodes, course.recommendedGoal);
  const isCapstone = (node: DescribedCourse["nodes"][number]) => node.role === "capstone";
  return (
    nodes.find((node) => node.slug === goal && isCapstone(node)) ?? nodes.findLast(isCapstone)
  )?.slug;
};

/** Ends an unpassed try at a project that is no longer the last one, so its pass finishes nothing. */
const withCurrentChallenge = (
  described: DescribedCourse,
  progress: LearnOverlayService.LearnProgress,
): LearnOverlayService.LearnProgress => {
  const { capstoneChallenge, ...rest } = progress;
  return capstoneChallenge === undefined ||
    capstoneChallenge.completedAt !== undefined ||
    capstoneChallenge.capstoneSlug === finalCapstoneSlug(described)
    ? progress
    : rest;
};

const assemble = (
  described: DescribedCourse,
  results: LearnCourseResults.LearnCourseState,
): Assembled => {
  const progress = withCurrentChallenge(described, results.progress);
  const nodes = withStatuses(described.nodes, progress);
  return {
    ...described,
    courseId: results.found.courseId,
    results,
    progress,
    nodes,
    bySlug: new Map(nodes.map((node) => [node.slug, node])),
  };
};

/** What an early pass left open. Read from today's map, so a replaced lesson still counts. */
const openCapstoneChecks = (
  nodes: ReadonlyArray<AssembledNode>,
  challenge: LearnOverlayService.LearnProgress["capstoneChallenge"],
  // Only a check that can give mastery is asked for, so a broken one never holds the learner up.
  isOpen: (node: AssembledNode) => boolean = canCertifyMastery,
) => {
  const capstone = nodes.find((node) => node.slug === challenge?.capstoneSlug);
  return capstone === undefined ||
    challenge?.completedAt === undefined ||
    challenge.finishedAt !== undefined
    ? []
    : learnCapstoneMissingChecks(
        nodes.map((node) => ({ ...node, hasCheck: isOpen(node) })),
        capstone,
      );
};

const courseCompletionOf = (
  nodes: ReadonlyArray<AssembledNode>,
  progress: LearnOverlayService.LearnProgress,
) =>
  deriveLearnCourseCompletion(
    nodes.map((node) => {
      const { readAt, testedOut } = nodeProgress(progress, node.slug);
      return { ...node, readAt, testedOut };
    }),
    progress.capstoneChallenge,
    openCapstoneChecks(nodes, progress.capstoneChallenge),
  );

/** A check that Heurel ran itself, and the challenge that was open when it began. */
interface CapstoneRun {
  readonly challengeStartedAt: string | undefined;
  readonly ranAt: string;
}

/** Only Heurel's own run of the final project's check, passed without help, finishes a challenge. */
const settleCapstoneChallenge = (
  nodes: DescribedCourse["nodes"],
  progress: LearnOverlayService.LearnProgress,
  run: CapstoneRun | undefined,
): LearnOverlayService.LearnProgress => {
  let challenge = progress.capstoneChallenge;
  if (challenge === undefined || challenge.finishedAt !== undefined) return progress;
  if (challenge.completedAt === undefined) {
    const { capstoneSlug } = challenge;
    const { lastCheck } = nodeProgress(progress, capstoneSlug);
    if (
      run === undefined ||
      run.challengeStartedAt !== challenge.startedAt ||
      lastCheck?.ranAt !== run.ranAt ||
      lastCheck.verifier === undefined ||
      !DETERMINISTIC_VERIFIERS.has(lastCheck.verifier)
    ) {
      return progress;
    }
    const capstone = withStatuses(nodes, progress).find((node) => node.slug === capstoneSlug);
    if (capstone?.status !== "owned" || capstone.role !== "capstone") return progress;
    challenge = { ...challenge, completedAt: run.ranAt };
  }
  const passed = { ...progress, capstoneChallenge: challenge };
  // A broken lesson is asked for again once it is repaired, so it keeps the finish open.
  const isOwed = (node: AssembledNode) =>
    canCertifyMastery(node) || node.masteryReadiness === "needs-repair";
  return openCapstoneChecks(withStatuses(nodes, passed), challenge, isOwed).length > 0
    ? passed
    : {
        ...progress,
        capstoneChallenge: {
          ...challenge,
          finishedAt: run?.ranAt ?? progress.lastActiveAt ?? challenge.completedAt,
        },
      };
};

const withFiles = (state: Assembled, changed: Partial<CourseFiles>) =>
  assemble(describeCourse({ ...state, ...changed }, state.results.lessons), state.results);

const continueSlug = (
  { course }: Pick<CourseFiles, "course">,
  nodes: ReadonlyArray<AssembledNode>,
  progress: LearnOverlayService.LearnProgress,
) =>
  learnContinueSlug({
    nodes: nodes.map((node) => ({ ...node, readAt: nodeProgress(progress, node.slug).readAt })),
    recommendedGoal: course.recommendedGoal,
    courseCompletion: courseCompletionOf(nodes, progress),
  });

const isDone = (node: AssembledNode, progress: LearnOverlayService.LearnProgress) => {
  const { readAt, testedOut } = nodeProgress(progress, node.slug);
  return isLearnNodeDone({ ...node, readAt, testedOut });
};

const islandFactsOf = ({ course, nodes, progress, results }: Assembled): LearnIslandFacts => {
  const numbers = new Map(nodes.map((node, index) => [node.slug, index]));
  const { lessons, links } = learnIslandOf(nodes);
  const numbersWhere = (test: (node: AssembledNode) => boolean) =>
    nodes.flatMap((node, index) => (test(node) ? [index] : []));
  const mistaken = new Set(
    (progress.mistakes ?? []).flatMap(({ nodeSlug, status }) =>
      status === "active" || status === "retrying" ? [nodeSlug] : [],
    ),
  );
  const next = numbers.get(continueSlug({ course }, nodes, progress) ?? "");
  // The lists over all courses leave out what the learner split off, so their counts do too.
  const isListed = (lesson: number) => !nodes[lesson]!.isOverlaySplit;
  return {
    lessons: nodes.map((node, index) => ({
      slug: node.slug,
      ...lessonIdOf({ results }, node),
      chapter: lessons[index]!.chapter,
    })),
    authored: nodes.filter((node) => !node.isOverlaySplit).length,
    main: lessons.flatMap(({ main }, index) => (main ? [index] : [])),
    links: links.map(([from, to]) => [numbers.get(from)!, numbers.get(to)!]),
    written: numbersWhere((node) => node.readiness !== "planned").length,
    done: numbersWhere((node) => isDone(node, progress)),
    ...(next === undefined ? {} : { next }),
    reviews: nodes.flatMap(({ slug, status }, lesson) => {
      const dueAt = nodeProgress(progress, slug).fsrs?.dueAt;
      return isListed(lesson) && status === "owned" && dueAt !== undefined
        ? [{ lesson, dueAt }]
        : [];
    }),
    mistakes: numbersWhere((node) => mistaken.has(node.slug)).filter(isListed),
  };
};

const toCourseMap = (described: DescribedCourse): LearnCourseResults.LearnCourseMap => ({
  map: described.map,
  overview: (progress) => {
    const nodes = withStatuses(described.nodes, progress);
    const refOf = (slug: string | null | undefined) => {
      const node = nodes.find((candidate) => candidate.slug === slug);
      return node === undefined ? undefined : { slug: node.slug, title: node.title };
    };
    return {
      title: described.course.title,
      finished: nodes.filter((node) => isDone(node, progress)).length,
      total: nodes.length,
      activeLesson: refOf(progress.activeNodeSlug),
      nextLesson: refOf(continueSlug(described, nodes, progress)),
    };
  },
});

export const normalizeExercisePath = (raw: string | undefined): string | undefined =>
  normalizeLearnWorkspacePath(raw);

const MAX_TEXT_EMPTY_PROBE_BYTES = 64 * 1024;

const isAllWhitespaceBytes = (bytes: Uint8Array): boolean => {
  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (
      index === 0 &&
      bytes.byteLength >= 3 &&
      bytes[0] === 0xef &&
      bytes[1] === 0xbb &&
      bytes[2] === 0xbf
    ) {
      index = 2;
      continue;
    }
    const byte = bytes[index]!;
    if (byte !== 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) return false;
  }
  return true;
};

// A new check result supersedes whatever criteria an earlier verifier reported.
const withoutCheckCriteria = <T extends { readonly lastCheckCriteria?: unknown }>({
  lastCheckCriteria: _superseded,
  ...rest
}: T): Omit<T, "lastCheckCriteria"> => rest;

// A real check attempt replaces any prior cluster test-out marker on that node.
const withoutTestedOut = <T extends { readonly testedOut?: unknown }>({
  testedOut: _testedOut,
  ...rest
}: T): Omit<T, "testedOut"> => rest;

// Redo clears only the cluster test-out outcome, keeping earlier read marks, steps, and attempts.
const withoutTestOut = ({
  testedOut: _testedOut,
  lastCheck: _lastCheck,
  passedAssessmentRevision: _passedAssessmentRevision,
  lastRecheckFailure: _lastRecheckFailure,
  lastRecheckFailureCriteria: _lastRecheckFailureCriteria,
  lastCheckCriteria: _lastCheckCriteria,
  fsrs: _fsrs,
  ...rest
}: LearnOverlayService.LearnNodeProgress): LearnOverlayService.LearnNodeProgress => rest;

// Clears a stale pending twin rep once a cold pass or test-out owns the node.
const withoutTwinRep = <T extends { readonly twinRep?: unknown }>({
  twinRep: _twinRep,
  ...rest
}: T): Omit<T, "twinRep"> => rest;

// Clears any stored failed recheck once a clean pass catches up to the current check.
const withoutLastRecheckFailure = <
  T extends {
    readonly lastRecheckFailure?: unknown;
    readonly lastRecheckFailureCriteria?: unknown;
  },
>({
  lastRecheckFailure: _lastRecheckFailure,
  lastRecheckFailureCriteria: _lastRecheckFailureCriteria,
  ...rest
}: T): Omit<T, "lastRecheckFailure" | "lastRecheckFailureCriteria"> => rest;

// Clears any stored passed assessment revision when cluster test-out replaces prior progress.
const withoutPassedAssessmentRevision = <
  T extends { readonly passedAssessmentRevision?: unknown },
>({
  passedAssessmentRevision: _passedAssessmentRevision,
  ...rest
}: T): Omit<T, "passedAssessmentRevision"> => rest;

const testedOutProgress = (
  nodeState: LearnOverlayService.LearnNodeProgress,
  ranAt: string,
  nodeScore: number,
  label: string,
): LearnOverlayService.LearnNodeProgress => {
  const result: LearnCheckResult = {
    passed: true,
    exitCode: 0,
    output: `${label} passed (${Math.round(nodeScore * 100)}%).`,
    truncated: false,
    usedDirenv: false,
    ranAt,
    verifier: "quiz",
    score: nodeScore,
  };
  return {
    ...withoutPassedAssessmentRevision(
      withoutLastRecheckFailure(withoutTwinRep(withoutCheckCriteria(nodeState))),
    ),
    hintLevel: 0,
    lastCheck: result,
    fsrs: reviewFsrsCard(nodeState.fsrs, 3, ranAt),
    testedOut: true,
    checkHistory: [...nodeState.checkHistory, { ranAt, passed: true }].slice(-CHECK_HISTORY_LIMIT),
  };
};

const isCleanPassOutcome = (result: LearnCheckResult): boolean =>
  result.passed && (result.outcomeStatus === undefined || result.outcomeStatus === "passed");

const hasCheckChangedSincePass = (
  status: LearnNodeStatus,
  progress: LearnOverlayService.LearnNodeProgress,
  currentRevision: string | undefined,
): boolean =>
  (status === "owned" || status === "assisted") &&
  progress.passedAssessmentRevision !== undefined &&
  currentRevision !== undefined &&
  currentRevision !== progress.passedAssessmentRevision;

/**
 * Computes the next persisted `LearnNodeProgress` after a check run across shell, file, quiz,
 * and UIA paths. Preserves prior `owned`/`assisted` passes (and keeps downstream unlocked) on
 * failed rechecks, while recording `lastRecheckFailure` and advancing `passedAssessmentRevision`
 * only on clean main-check passing runs that do not trip `keepsGold`.
 */
const nextNodeProgressAfterCheck = (input: {
  readonly current: LearnOverlayService.LearnNodeProgress;
  readonly status: LearnNodeStatus;
  readonly result: LearnCheckResult;
  readonly criteria?: ReadonlyArray<LearnCheckCriterion> | undefined;
  readonly fsrs: LearnFsrsState | undefined;
  readonly checkHistory: ReadonlyArray<LearnOverlayService.LearnCheckHistoryEntry>;
  readonly quizAttempts?: LearnNodeDocument["quizAttempts"];
  readonly nextTwinRep: LearnTwinRep | undefined;
  readonly keepsGold: boolean;
}): LearnOverlayService.LearnNodeProgress => {
  const {
    current,
    status,
    result,
    criteria,
    fsrs,
    checkHistory,
    quizAttempts,
    nextTwinRep,
    keepsGold,
  } = input;
  const alreadyPassed = status === "owned" || status === "assisted";
  const quizField = quizAttempts === undefined ? {} : { quizAttempts };

  // Record failed rechecks on already-passed lessons before `keepsGold` so even readiness-blocked
  // failures surface their criteria/output while preserving the prior pass and downstream locks.
  if (alreadyPassed && !result.passed) {
    const base = withoutLastRecheckFailure(current);
    return {
      ...base,
      checkHistory,
      ...quizField,
      lastRecheckFailure: result,
      ...(nextTwinRep === undefined ? {} : { twinRep: nextTwinRep }),
      ...(criteria !== undefined && criteria.length > 0
        ? { lastRecheckFailureCriteria: criteria }
        : {}),
    };
  }

  // A pending Twin Rep carries its own proof of Silver. Other lessons rely on lastCheck.
  const cleanPass = isCleanPassOutcome(result);
  if (keepsGold || (alreadyPassed && !cleanPass && nextTwinRep?.assistedPassAt === undefined)) {
    return {
      ...current,
      checkHistory,
      ...quizField,
    };
  }

  const advancesPassedRevision =
    cleanPass && result.variant !== "twin" && result.assessmentRevision !== undefined;
  const nextPassedRevision = advancesPassedRevision
    ? result.assessmentRevision
    : current.passedAssessmentRevision;
  const baseWithoutTwin = withoutTwinRep(withoutTestedOut(withoutCheckCriteria(current)));
  const base =
    cleanPass || !alreadyPassed ? withoutLastRecheckFailure(baseWithoutTwin) : baseWithoutTwin;
  return {
    ...base,
    lastCheck: result,
    ...(nextPassedRevision === undefined ? {} : { passedAssessmentRevision: nextPassedRevision }),
    ...(fsrs === undefined ? {} : { fsrs }),
    ...(criteria !== undefined && criteria.length > 0 ? { lastCheckCriteria: criteria } : {}),
    checkHistory,
    ...quizField,
    ...(nextTwinRep === undefined ? {} : { twinRep: nextTwinRep }),
  };
};

const lessonIdOf = ({ results }: Pick<Assembled, "results">, { slug }: AssembledNode) => {
  const lessonId = results.lessonIds.get(slug);
  return lessonId === undefined ? {} : { lessonId };
};

const quizCandidate = (node: AssembledNode) => ({
  slug: node.slug,
  title: node.title,
  cluster: node.cluster,
  kind: node.kind,
  role: node.role,
  cognitiveType: node.cognitiveType,
  readiness: node.masteryReadiness,
  hasCheck: node.hasCheck,
  quiz: node.source.quiz,
  visualPrimitives: node.source.visualPrimitives,
});

const unlockCheckFor = (state: Assembled, node: AssembledNode) => {
  const blockers = unmetLearnPrerequisiteChain(state.nodes, node);
  const sample = sampleLearnUnlockCheck(blockers.map(quizCandidate));
  return { blockers, sample };
};

const teaserOf = (node: AssembledNode) =>
  (node.source.cue.trim() || deriveLearnCue(node.source.material, node.title)).slice(0, 600);

const lockedPreview = (state: Assembled, node: AssembledNode): LearnNodeDocument => {
  const { blockers, sample } = unlockCheckFor(state, node);
  const teaser = teaserOf(node);
  return {
    courseId: state.courseId,
    slug: node.slug,
    ...lessonIdOf(state, node),
    resultsKey: LearnCourseResults.learnResultsKeyOf(state.results.found),
    title: node.title,
    parentSlug: node.parentSlug,
    childrenSlugs: node.childrenSlugs,
    prerequisites: node.prerequisites,
    kind: node.kind,
    role: node.role,
    cognitiveType: node.cognitiveType,
    status: "locked",
    previewOnly: true,
    teaser,
    blockingPrerequisites: blockers.map((blocker, i) => ({
      slug: blocker.slug,
      title: blocker.title,
      kind: blocker.kind,
      cognitiveType: blocker.cognitiveType,
      canUnlockByQuiz: sample.canUnlock[i] === true,
    })),
    canUnlockByCheck: sample.available,
    handsOn: node.handsOn,
    hasCheck: node.hasCheck,
    zoomContent: { material: "", sheet: "", cue: teaser },
    baseMaterial: "",
    activePatches: [],
    pendingProposals: [],
    orphanedPatches: [],
    hintLevel: 0,
    hints: [],
  };
};

/** A pass ends the offer, so failures after it are offered help from the first tier again. */
const withoutEndedDismissals = (
  progress: LearnOverlayService.LearnProgress,
): LearnOverlayService.LearnProgress => {
  const { dismissedEscalation, ...rest } = progress;
  if (dismissedEscalation === undefined) return progress;
  const open = Object.entries(dismissedEscalation).filter(
    ([slug]) => countLearnFailureStreak(nodeProgress(progress, slug).checkHistory) > 0,
  );
  return open.length === 0 ? rest : { ...rest, dismissedEscalation: Object.fromEntries(open) };
};

/** Weakest first; a locked lesson is a last resort, since the learner cannot study it yet. */
const REVIEW_ORDER: ReadonlyArray<LearnNodeStatus> = [
  "active",
  "assisted",
  // An article: it has no check, so nothing shows that the learner knows it.
  "stub",
  "verified",
  "owned",
  "locked",
];

const prerequisiteToReview = (state: Assembled, node: AssembledNode) => {
  const masteredAt = (slug: string) => {
    const { fsrs, lastCheck, readAt } = nodeProgress(state.progress, slug);
    return fsrs?.lastReviewedAt ?? lastCheck?.ranAt ?? readAt ?? "";
  };
  return learnNodeDirectPrerequisites(node, state.bySlug)
    .flatMap((slug) => {
      const candidate = state.bySlug.get(slug);
      return candidate === undefined || !isLearnNodeOpenable(candidate) ? [] : [candidate];
    })
    .toSorted(
      (left, right) =>
        REVIEW_ORDER.indexOf(left.status) - REVIEW_ORDER.indexOf(right.status) ||
        masteredAt(left.slug).localeCompare(masteredAt(right.slug)),
    )[0];
};

const failureEscalationOf = (
  state: Assembled,
  node: AssembledNode,
): LearnFailureEscalation | undefined => {
  const consecutiveFailures = countLearnFailureStreak(
    nodeProgress(state.progress, node.slug).checkHistory,
  );
  if (consecutiveFailures === 0) return undefined;
  const tier = learnFailureTier(consecutiveFailures);
  const prerequisite = tier === "step-back" ? prerequisiteToReview(state, node) : undefined;
  const dismissedAtStreak = state.progress.dismissedEscalation?.[node.slug];
  return {
    consecutiveFailures,
    tier,
    ...(prerequisite === undefined
      ? {}
      : {
          recommendedPrerequisite: { slug: prerequisite.slug, title: prerequisite.title },
        }),
    ...(dismissedAtStreak === undefined ? {} : { dismissedAtStreak }),
  };
};

const toDocument = (
  state: Assembled,
  node: AssembledNode,
  nowIso: string,
  currentAssessmentRevision?: string | undefined,
): LearnNodeDocument => {
  const progress = nodeProgress(state.progress, node.slug);
  const checkChangedSincePass = hasCheckChangedSincePass(
    node.status,
    progress,
    currentAssessmentRevision,
  );
  const exercisePath = normalizeExercisePath(node.source.exercise);
  const practiceUrl =
    parseLearnPracticeUrl(node.practiceUrl ?? node.source.practiceUrl)?.href ??
    parseLearnPracticeUrl(node.target?.practiceUrl)?.href ??
    parseLearnPracticeUrl(state.course.practiceUrl)?.href ??
    parseLearnPracticeUrl(state.course.target?.practiceUrl)?.href;
  const failureEscalation = failureEscalationOf(state, node);
  const applied = new Set(node.projection.appliedPatchIds);
  const orphaned = new Set(node.projection.orphanedPatchIds);
  const fsrs = liveFsrs(progress.fsrs, nowIso);
  const completedStepIds = new Set(progress.completedStepIds ?? []);
  const steps = node.source.steps?.map((step) => ({
    ...step,
    done: step.done || completedStepIds.has(step.id),
  }));
  const nodeMistakes = (state.progress.mistakes ?? []).filter(
    (mistake) => mistake.nodeSlug === node.slug,
  );
  const evidence = (state.progress.evidence ?? [])
    .filter((entry) => entry.nodeSlug === node.slug)
    .slice(-NODE_EVIDENCE_LIMIT);
  const disputes = (state.progress.disputes ?? []).filter(
    (dispute) => dispute.nodeSlug === node.slug,
  );
  const splitPatch = node.isOverlaySplit
    ? state.patches.find(
        ({ nodeSlug, op, status }) =>
          status === "accepted" &&
          op.op === "split" &&
          op.childSlug === node.slug &&
          state.currentSlug(nodeSlug) === node.parentSlug,
      )
    : undefined;
  return {
    courseId: state.courseId,
    slug: node.slug,
    ...lessonIdOf(state, node),
    resultsKey: LearnCourseResults.learnResultsKeyOf(state.results.found),
    title: node.title,
    ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
    childrenSlugs: node.childrenSlugs,
    status: node.status,
    ...(node.role === undefined ? {} : { role: node.role }),
    hasCheck: node.hasCheck,
    zoomContent: {
      material: node.projection.material,
      sheet: node.source.sheet,
      cue: node.source.cue,
    },
    baseMaterial: node.source.material,
    activePatches: node.patches.filter((patch) => applied.has(patch.id)),
    pendingProposals: node.patches.filter((patch) => patch.status === "pending"),
    orphanedPatches: node.patches.filter(
      (patch) => patch.status === "orphaned" || orphaned.has(patch.id),
    ),
    ...(splitPatch === undefined ? {} : { splitPatchId: splitPatch.id }),
    ...(node.checkSpec === undefined ? {} : { checkSpec: node.checkSpec }),
    ...(node.fileCheck === undefined ? {} : { fileCheck: node.fileCheck }),
    ...(node.visualCheck === undefined ? {} : { visualCheck: node.visualCheck }),
    hintLevel: progress.hintLevel,
    hints: buildLearnHintLadder(node.source).slice(0, progress.hintLevel),
    ...(progress.twinRep === undefined ? {} : { twinRep: progress.twinRep }),
    ...(progress.lastCheck === undefined ? {} : { lastCheck: progress.lastCheck }),
    ...(checkChangedSincePass ? { checkChangedSincePass: true } : {}),
    ...(progress.lastRecheckFailure === undefined
      ? {}
      : { lastRecheckFailure: progress.lastRecheckFailure }),
    ...(progress.lastRecheckFailureCriteria === undefined
      ? {}
      : { lastRecheckFailureCriteria: progress.lastRecheckFailureCriteria }),
    ...(failureEscalation === undefined ? {} : { failureEscalation }),
    ...(exercisePath === undefined ? {} : { exercisePath }),
    ...(node.prerequisites === undefined || node.prerequisites.length === 0
      ? {}
      : { prerequisites: node.prerequisites }),
    ...(steps === undefined || steps.length === 0 ? {} : { steps }),
    ...(node.targetApp === undefined ? {} : { targetApp: node.targetApp }),
    ...(node.target === undefined ? {} : { target: node.target }),
    ...(practiceUrl === undefined ? {} : { practiceUrl }),
    ...(node.verifierKind === undefined ? {} : { verifierKind: node.verifierKind }),
    ...(fsrs === undefined ? {} : { fsrs }),
    ...(nodeMistakes.length === 0 ? {} : { mistakes: nodeMistakes }),
    ...(progress.lastCheckCriteria === undefined
      ? {}
      : { lastCheckCriteria: progress.lastCheckCriteria }),
    ...(progress.quizAttempts === undefined ? {} : { quizAttempts: progress.quizAttempts }),
    kind: node.kind,
    ...(node.cognitiveType === undefined ? {} : { cognitiveType: node.cognitiveType }),
    ...(progress.testedOut === true ? { testedOut: true } : {}),
    ...(progress.readAt === undefined ? {} : { readAt: progress.readAt }),
    ...(node.cluster === undefined ? {} : { cluster: node.cluster }),
    ...(node.icon === undefined ? {} : { icon: node.icon }),
    ...(node.source.quiz === undefined ? {} : { quiz: node.source.quiz }),
    hasSheet: node.source.hasExplicitSheet,
    handsOn: node.handsOn,
    ...learnNodeShape(node),
    ...learnNodeAssessment(state, node),
    assessmentCapability: assessmentCapability(
      state,
      node,
      currentAssessmentRevision ?? progress.lastCheck?.assessmentRevision,
    ),
    ...(evidence.length === 0 ? {} : { evidence }),
    ...(disputes.length === 0 ? {} : { disputes }),
    ...(node.source.format === undefined ? {} : { format: node.source.format }),
    ...referencedGlossary(state.course.glossary, node.projection.material, node.source.sheet),
  };
};

const nodeVerificationTier = (state: Assembled, node: AssembledNode): LearnVerificationTier =>
  state.compileReport.nodeReports.find((report) => report.slug === node.slug)?.verificationTier ??
  "ungraded-study-aid";

/** Authoring fields that anchor a node to the whole task and say how it is verified. */
const learnNodeAssessment = (state: Assembled, node: AssembledNode) => ({
  verificationTier: nodeVerificationTier(state, node),
  ...(node.source.parentQuestion === undefined
    ? {}
    : { parentQuestion: node.source.parentQuestion }),
  ...(node.source.wholeTaskVersion === undefined
    ? {}
    : { wholeTaskVersion: node.source.wholeTaskVersion }),
  ...(node.source.wager === undefined ? {} : { wager: node.source.wager }),
  ...(node.source.visualPrimitives === undefined
    ? {}
    : { visualPrimitives: node.source.visualPrimitives }),
});

const hasExecutableCheck = (node: AssembledNode) =>
  node.checkSpec !== undefined ||
  node.fileCheck !== undefined ||
  (node.visualCheck !== undefined && node.visualCheck.predicates.length > 0);

/** Whether the lesson's own check can master it; beside a quiz, clients offer only the quiz. */
const canCertifyMastery = (node: AssembledNode) =>
  hasExecutableCheck(node) &&
  node.kind !== "quiz" &&
  node.source.quiz === undefined &&
  evidenceSatisfiesCognitiveType({
    cognitiveType: node.cognitiveType,
    verifier: "shell",
    readiness: node.masteryReadiness,
  });

/** The course's final project, when it can be started early. */
const earlyCapstoneOf = (state: Assembled) => {
  const capstone = state.bySlug.get(finalCapstoneSlug(state) ?? "");
  return capstone !== undefined && capstone.status !== "owned" && canCertifyMastery(capstone)
    ? capstone
    : undefined;
};

const needsWindowCheck = (node: AssembledNode) =>
  hasExecutableCheck(node) && node.checkSpec === undefined && node.fileCheck === undefined;

const assessmentCapability = (
  state: Assembled,
  node: AssembledNode,
  assessmentRevision: string | undefined,
): LearnNodeAssessmentCapability => ({
  hasExecutableCheck: hasExecutableCheck(node),
  hasTwinCheck:
    node.source.twinRep?.checkSpec !== undefined || node.source.twinRep?.visualCheck !== undefined,
  hasFileCheck: node.fileCheck !== undefined,
  hasVisualCheck: node.visualCheck !== undefined,
  ...(needsWindowCheck(node) ? { needsWindowCheck: true } : {}),
  verificationTier: nodeVerificationTier(state, node),
  ...(assessmentRevision === undefined ? {} : { assessmentRevision }),
  ...(node.source.wager === undefined ? {} : { wager: node.source.wager }),
  ...(node.source.visualPrimitives === undefined
    ? {}
    : { visualPrimitives: node.source.visualPrimitives }),
});

const learnNodeShape = (node: AssembledNode) => ({
  ...(node.landmark === true ? { landmark: true } : {}),
  ...(node.source.summary === undefined ? {} : { summary: node.source.summary }),
  ...(node.companionOf === undefined ? {} : { companionOf: node.companionOf }),
});

/** Only the entries a lesson references travel with it, never the whole glossary. */
const referencedGlossary = (
  glossary: ReadonlyArray<LearnGlossaryEntry>,
  ...texts: ReadonlyArray<string>
): { readonly glossary?: ReadonlyArray<LearnGlossaryEntry> } => {
  if (glossary.length === 0) return {};
  const entries = new Set<LearnGlossaryEntry>();
  for (const term of texts.flatMap(collectLearnGlossaryTerms)) {
    const entry = resolveLearnGlossaryTerm(glossary, term);
    if (entry !== undefined) entries.add(entry);
  }
  return entries.size === 0 ? {} : { glossary: [...entries] };
};

const defaultActiveSlug = (state: Assembled) =>
  state.progress.activeNodeSlug !== undefined && state.bySlug.has(state.progress.activeNodeSlug)
    ? state.progress.activeNodeSlug
    : (continueSlug(state, state.nodes, state.progress) ?? undefined);

/** Saved routes with the steps the course no longer has; a choice that cannot apply is dropped. */
const routesSnapshot = (
  routes: LearnOverlayService.LearnRoutes,
  bySlug: ReadonlyMap<string, unknown>,
): LearnRoutesSnapshot => {
  const active = routes.active;
  const activeApplies =
    active === undefined
      ? false
      : active.kind === "goal"
        ? bySlug.has(active.goalSlug)
        : routes.routes.some(
            (route) =>
              route.id === active.routeId &&
              route.deactivatedAt === undefined &&
              route.steps.some((slug) => bySlug.has(slug)),
          );
  return {
    saved: routes.routes.map((route) => ({
      ...route,
      missingSteps: route.steps.filter((slug) => !bySlug.has(slug)),
    })),
    ...(active !== undefined && activeApplies ? { active } : {}),
  };
};

/** Accepted patches whose anchor no longer resolves become orphaned, so they stay visible. */
const markOrphans = (state: Assembled): ReadonlyArray<LearnPatchRecord> => {
  const orphaned = new Set(state.nodes.flatMap((node) => node.projection.orphanedPatchIds));
  return orphaned.size === 0
    ? state.patches
    : state.patches.map((patch) =>
        orphaned.has(patch.id) && patch.status === "accepted"
          ? { ...patch, status: "orphaned" as const }
          : patch,
      );
};

/** The saved routes after one change by the learner. */
const changeRoutes = (
  { bySlug, courseId, results: { routes: current } }: Assembled,
  change: LearnUpdateRoutesInput["change"] & {
    readonly nowIso: string;
    /** For a change that adds a route. */
    readonly newRouteId: string;
  },
): Result.Result<LearnOverlayService.LearnRoutes, LearnError> =>
  Result.gen(function* () {
    const { newRouteId, nowIso } = change;
    const findRoute = (routeId: string) => {
      const route = current.routes.find((candidate) => candidate.id === routeId);
      return route === undefined
        ? Result.fail(new LearnRouteNotFoundError({ courseId, routeId }))
        : Result.succeed(route);
    };
    const requireRoom = () =>
      current.routes.length >= LEARN_SAVED_ROUTE_LIMIT
        ? Result.fail(new LearnInvalidRequestError({ reason: "route-limit" }))
        : Result.succeed(undefined);
    const requireNodeSlug = (slug: string) =>
      bySlug.has(slug)
        ? Result.succeed(undefined)
        : Result.fail(
            new LearnInvalidRequestError({ reason: "route-step-unknown", nodeSlug: slug }),
          );
    // A step the course lost may stay on a route that already had it, so editing never forces
    // the learner to drop it; a new step must exist.
    const validateSteps = (steps: ReadonlyArray<string>, kept: ReadonlyArray<string>) =>
      Result.gen(function* () {
        const seen = new Set<string>();
        for (const slug of steps) {
          if (seen.has(slug)) {
            return yield* Result.fail(
              new LearnInvalidRequestError({ reason: "route-steps-repeat", nodeSlug: slug }),
            );
          }
          seen.add(slug);
          if (!kept.includes(slug)) yield* requireNodeSlug(slug);
        }
      });
    const replace = (route: LearnSavedRoute) =>
      current.routes.map((candidate) => (candidate.id === route.id ? route : candidate));
    const { active: currentActive, ...withoutActive } = current;
    const dropActiveIf = (routeId: string) =>
      currentActive?.kind === "saved" && currentActive.routeId === routeId
        ? withoutActive
        : current;

    switch (change.action) {
      case "create": {
        yield* requireRoom();
        yield* validateSteps(change.steps, []);
        if (change.goalSlug !== undefined) yield* requireNodeSlug(change.goalSlug);
        const route: LearnSavedRoute = {
          id: newRouteId,
          name: change.name,
          steps: change.steps,
          ...(change.goalSlug === undefined ? {} : { goalSlug: change.goalSlug }),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        return {
          ...current,
          routes: [...current.routes, route],
          ...(change.activate === true
            ? { active: { kind: "saved" as const, routeId: route.id } }
            : {}),
        };
      }
      case "update": {
        const route = yield* findRoute(change.routeId);
        if (change.steps !== undefined) yield* validateSteps(change.steps, route.steps);
        return {
          ...current,
          routes: replace({
            ...route,
            ...(change.name === undefined ? {} : { name: change.name }),
            ...(change.steps === undefined ? {} : { steps: change.steps }),
            updatedAt: nowIso,
          }),
        };
      }
      case "fork": {
        yield* requireRoom();
        const source = yield* findRoute(change.routeId);
        const fork: LearnSavedRoute = {
          id: newRouteId,
          name: change.name ?? source.name,
          steps: source.steps,
          ...(source.goalSlug === undefined ? {} : { goalSlug: source.goalSlug }),
          forkedFrom: source.id,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        return {
          ...current,
          routes: [...current.routes, fork],
          ...(change.activate === true
            ? { active: { kind: "saved" as const, routeId: fork.id } }
            : {}),
        };
      }
      case "deactivate":
      case "reactivate": {
        const { deactivatedAt: pausedAt, ...route } = yield* findRoute(change.routeId);
        const base = change.action === "deactivate" ? dropActiveIf(route.id) : current;
        return {
          ...base,
          routes: replace({
            ...route,
            ...(change.action === "deactivate" ? { deactivatedAt: pausedAt ?? nowIso } : {}),
            updatedAt: nowIso,
          }),
        };
      }
      case "delete": {
        const route = yield* findRoute(change.routeId);
        return {
          ...dropActiveIf(route.id),
          routes: current.routes.filter((candidate) => candidate.id !== route.id),
        };
      }
      case "select": {
        const { route } = change;
        if (route === null) return withoutActive;
        if (route.kind === "goal") {
          yield* requireNodeSlug(route.goalSlug);
        } else if ((yield* findRoute(route.routeId)).deactivatedAt !== undefined) {
          return yield* Result.fail(new LearnInvalidRequestError({ reason: "route-inactive" }));
        }
        return { ...current, active: route };
      }
    }
  });

interface CheckAttachment {
  readonly attachmentId: string;
  /** A `learn-check` upload, deleted once its check ends. */
  readonly ephemeral: boolean;
  /** Undefined once the upload is gone, which grades as `file_missing`. */
  readonly filePath: string | undefined;
}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const privateNotes = yield* makeLearnPrivateNotes;
  const results = yield* LearnCourseResults.LearnCourseResults;
  const verifier = yield* LearnVerifierRunner.LearnVerifierRunner;
  const fileVerifier = yield* LearnFileVerifier.LearnFileVerifier;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const materialFiles = yield* makeLearnMaterialFiles;
  // One writer at a time keeps read-modify-write of the overlay files whole across clients.
  const writes = yield* Semaphore.make(1);
  const locked = writes.withPermits(1);
  const resultSavedListeners = new Set<(event: LearnResultSavedEvent) => Effect.Effect<void>>();
  const onResultSaved: LearnService["Service"]["onResultSaved"] = (listener) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        resultSavedListeners.add(listener);
      }),
      () =>
        Effect.sync(() => {
          resultSavedListeners.delete(listener);
        }),
    );
  const notifyResultSaved = Effect.fnUntraced(function* (event: LearnResultSavedEvent) {
    if (resultSavedListeners.size === 0) return;
    for (const listener of resultSavedListeners) {
      yield* listener(event).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn result-saved listener failed", {
            workspaceRoot: event.workspaceRoot,
            courseUid: event.courseUid,
            cause,
          }),
        ),
      );
    }
  });

  /** By course folder and run, which save was the newest when the run began. */
  const runStarts = new Map<string, Map<string, number>>();

  const random = yield* SecureRandom.SecureRandom;
  const serviceScope = yield* Effect.scope;
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const readOptional = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: filePath, cause })),
      }),
    );

  // Untraced: called per authored node inside LearnService.loadCourse so one load emits one span.
  const inspectWorkspacePath = Effect.fnUntraced(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    targetPath: string,
    expected: "file" | "directory",
  ) {
    const real = yield* fileSystem.realPath(targetPath).pipe(
      Effect.map((resolved): string | undefined => resolved),
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause) || cause.reason._tag === "BadArgument"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: targetPath, cause })),
      }),
    );
    if (real === undefined) return { status: "missing" as const };
    const relative = path.relative(workspace.root, real);
    const outside =
      expected === "directory"
        ? relative.startsWith("..") || path.isAbsolute(relative)
        : relative === "" || relative.startsWith("..") || path.isAbsolute(relative);
    if (outside) return { status: "escape" as const };
    const info = yield* fileSystem.stat(real).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: real, cause })),
      }),
    );
    if (info === undefined) return { status: "missing" as const };
    if (expected === "directory") {
      return info.type === "Directory"
        ? { status: "ok" as const, realPath: real }
        : { status: "wrong-type" as const };
    }
    if (info.type !== "File") return { status: "wrong-type" as const };
    const size = Number(info.size);
    if (size === 0) return { status: "empty" as const };
    if (size <= MAX_TEXT_EMPTY_PROBE_BYTES) {
      const bytes = yield* fileSystem.readFile(real).pipe(
        Effect.catchTags({
          PlatformError: () => Effect.undefined,
        }),
      );
      if (bytes !== undefined && isAllWhitespaceBytes(bytes)) {
        return { status: "empty" as const };
      }
    }
    return { status: "ok" as const, realPath: real };
  });

  // Untraced: static filesystem checks for authored nodes; never executes model-generated code.
  const collectNodeWorkspaceIssues = Effect.fnUntraced(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    slug: string,
    source: LearnNodeSource,
  ) {
    const issues: LearnCourseCompileIssue[] = [];
    if (source.exercise !== undefined) {
      const exerciseRel = normalizeLearnWorkspacePath(source.exercise);
      if (exerciseRel !== undefined) {
        const probe = yield* inspectWorkspacePath(
          workspace,
          path.join(workspace.root, ...exerciseRel.split("/")),
          "file",
        );
        if (probe.status === "escape" || probe.status === "wrong-type") {
          issues.push({
            code: "invalid_exercise_path",
            nodeSlug: slug,
            message: `Starter exercise "${exerciseRel}" on "${slug}" must be a file inside the workspace.`,
          });
        } else if (probe.status === "missing") {
          issues.push({
            code: "missing_exercise_file",
            nodeSlug: slug,
            message: `Node "${slug}" names starter exercise "${exerciseRel}", which does not exist in the workspace.`,
          });
        } else if (probe.status === "empty") {
          issues.push({
            code: "empty_exercise_file",
            nodeSlug: slug,
            message: `Starter exercise "${exerciseRel}" on "${slug}" is empty; add starter code or stub content.`,
          });
        }
      }
    }

    const specs = [
      { label: "The check", spec: source.checkSpec },
      { label: "The twin check", spec: source.twinRep?.checkSpec },
    ];
    for (const { label, spec } of specs) {
      if (spec === undefined) continue;
      let cwdDir = workspace.root;
      if (spec.cwd !== undefined) {
        const cwdRel = normalizeLearnWorkspacePath(spec.cwd, { allowRoot: true });
        if (cwdRel === undefined) continue;
        const cwdCandidate =
          cwdRel === "." ? workspace.root : path.join(workspace.root, ...cwdRel.split("/"));
        const cwdProbe = yield* inspectWorkspacePath(workspace, cwdCandidate, "directory");
        if (cwdProbe.status === "escape") {
          issues.push({
            code: "invalid_check_cwd",
            nodeSlug: slug,
            message: `${label} on "${slug}" sets cwd "${spec.cwd}", which leaves the workspace.`,
          });
          continue;
        }
        if (cwdProbe.status !== "ok") {
          issues.push({
            code: "missing_check_cwd",
            nodeSlug: slug,
            message: `${label} on "${slug}" sets cwd "${spec.cwd}", which does not exist as a directory.`,
          });
          continue;
        }
        cwdDir = cwdProbe.realPath;
      }

      const parsed = parseSafeCheckArgv(spec.command);
      if (!parsed.ok) continue;
      const scriptArg = extractCheckScriptPath(parsed.argv);
      if (scriptArg === undefined) continue;
      if (scriptArg.includes("\0") || path.isAbsolute(scriptArg)) {
        issues.push({
          code: "invalid_check_path",
          nodeSlug: slug,
          message: `${label} on "${slug}" references "${scriptArg}", which leaves the workspace.`,
        });
        continue;
      }
      const scriptCandidate = path.resolve(cwdDir, scriptArg);
      const relative = path.relative(workspace.root, scriptCandidate);
      if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
        issues.push({
          code: "invalid_check_path",
          nodeSlug: slug,
          message: `${label} on "${slug}" references "${scriptArg}", which leaves the workspace.`,
        });
        continue;
      }
      const scriptProbe = yield* inspectWorkspacePath(workspace, scriptCandidate, "file");
      if (scriptProbe.status === "escape" || scriptProbe.status === "wrong-type") {
        issues.push({
          code: "invalid_check_path",
          nodeSlug: slug,
          message: `${label} on "${slug}" references "${scriptArg}", which is not a file inside the workspace.`,
        });
      } else if (scriptProbe.status === "missing") {
        issues.push({
          code: relative.split(path.sep).includes("checks")
            ? "missing_check_file"
            : "missing_check_input",
          nodeSlug: slug,
          message: `${label} on "${slug}" runs "${scriptArg}", which does not exist in the workspace.`,
        });
      } else if (scriptProbe.status === "empty") {
        issues.push({
          code: relative.split(path.sep).includes("checks")
            ? "empty_check_file"
            : "empty_check_input",
          nodeSlug: slug,
          message: `${label} script "${scriptArg}" on "${slug}" is empty, so it cannot verify work.`,
        });
      }
    }
    return issues;
  });

  /** The course map and which course it is, without reading any lesson. */
  const readMap = Effect.fn("LearnService.readMap")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    requestedCourseId: string | undefined,
  ) {
    const treePath = path.join(workspace.courseDir, "tree.json");
    const treeJson = yield* readOptional(treePath);
    const treeMarkdown = yield* readOptional(path.join(workspace.courseDir, "LEARNING_TREE.md"));
    const fromMarkdown =
      treeMarkdown === undefined ? undefined : parseLearningTreeMarkdown(treeMarkdown);
    const fromJson = treeJson === undefined ? undefined : readLearnTreeText(treeJson);
    // The other map may name other lessons, and results would follow it.
    if (fromJson !== undefined && "problem" in fromJson) {
      return yield* new LearnCourseMapError({ path: treePath, problem: fromJson.problem });
    }
    const tree = fromJson?.tree ?? fromMarkdown;
    if (tree === undefined) {
      return yield* new LearnCourseNotFoundError({ courseDir: workspace.courseDir });
    }
    const found = yield* results.find(workspace, tree.courseId);
    if (requestedCourseId !== undefined && requestedCourseId !== found.courseId) {
      return yield* new LearnCourseIdMismatchError({
        requested: requestedCourseId,
        actual: found.courseId,
      });
    }
    return {
      found,
      tree,
      fromMarkdown,
      title: tree.title ?? fromMarkdown?.title ?? found.courseId,
      goal: tree.goal ?? fromMarkdown?.goal,
    };
  });

  const loadCourse = Effect.fn("LearnService.loadCourse")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    { fromMarkdown, goal: courseGoal, title, tree }: Effect.Success<ReturnType<typeof readMap>>,
  ) {
    const glossaryMarkdown = yield* readOptional(path.join(workspace.courseDir, "glossary.md"));
    const relationshipsJson = yield* readOptional(
      path.join(workspace.courseDir, "relationships.json"),
    );
    const enrichment =
      relationshipsJson === undefined
        ? {}
        : parseLearnRelationshipsJson(Option.getOrUndefined(decodeJson(relationshipsJson)));
    const courseRecommendedGoal = tree.recommendedGoal ?? fromMarkdown?.recommendedGoal;
    const authoredTargetApp = tree.targetApp ?? fromMarkdown?.targetApp;
    const courseVerifierKind = tree.verifierKind ?? fromMarkdown?.verifierKind;
    const courseHandsOn = tree.handsOn ?? fromMarkdown?.handsOn;
    const courseTarget = normalizeLearnTarget({
      target: tree.target ?? fromMarkdown?.target,
      targetApp: authoredTargetApp,
      handsOn: courseHandsOn,
      verifierKind: courseVerifierKind,
    });
    const courseTargetApp = authoredTargetApp ?? courseTarget?.displayName;
    const coursePracticeUrl = tree.practiceUrl ?? fromMarkdown?.practiceUrl;
    const nodes = yield* Effect.forEach(
      tree.entries,
      Effect.fnUntraced(function* (entry) {
        // Slugs are validated by the parser, so each one names a folder directly under nodes/.
        const nodeDir = path.join(workspace.courseDir, "nodes", entry.slug);
        const rawMaterial = yield* readOptional(path.join(nodeDir, "material.md"));
        const hasMaterialFile = rawMaterial !== undefined && rawMaterial.trim() !== "";
        const source = parseLearnNodeMarkdown(rawMaterial ?? "", {
          sheet: yield* readOptional(path.join(nodeDir, "sheet.md")),
          cue: yield* readOptional(path.join(nodeDir, "cue.md")),
        });
        const mergedPrerequisites = [
          ...new Set([...(entry.prerequisites ?? []), ...(source.prerequisites ?? [])]),
        ].filter((prereq) => prereq !== entry.slug);
        const role = source.role ?? entry.role;
        const tier = source.tier ?? entry.tier;
        const verifierKind = source.verifierKind ?? entry.verifierKind;
        const kind = source.kind ?? entry.kind;
        const cognitiveType = source.cognitiveType ?? entry.cognitiveType;
        const cluster = source.cluster ?? entry.cluster;
        const icon = source.icon ?? entry.icon;
        const explicitHandsOn = source.handsOn ?? entry.handsOn;
        const landmark = source.landmark ?? entry.landmark;
        const companionOf = source.companionOf ?? entry.companionOf;
        const ownTarget = source.target ?? entry.target;
        const ownTargetApp = source.targetApp ?? entry.targetApp;
        const target =
          ownTarget === undefined && ownTargetApp === undefined
            ? courseTarget
            : normalizeLearnTarget({
                target: ownTarget,
                targetApp: ownTargetApp,
                handsOn: explicitHandsOn,
                verifierKind,
              });
        // A node that names only `target` still needs `targetApp` for Hands-On to attach.
        const targetApp = ownTargetApp ?? target?.displayName ?? courseTargetApp;
        const practiceUrl = source.practiceUrl ?? entry.practiceUrl;
        const workspaceIssues = hasMaterialFile
          ? yield* collectNodeWorkspaceIssues(workspace, entry.slug, source)
          : [];
        return {
          slug: entry.slug,
          ...(entry.id === undefined ? {} : { mapId: entry.id }),
          title: entry.title || source.title || entry.slug,
          parentSlug: entry.parentSlug,
          ...(mergedPrerequisites.length === 0 ? {} : { prerequisites: mergedPrerequisites }),
          ...(role === undefined ? {} : { role }),
          ...(tier === undefined ? {} : { tier }),
          ...(targetApp === undefined ? {} : { targetApp }),
          ...(target === undefined ? {} : { target }),
          ...(practiceUrl === undefined ? {} : { practiceUrl }),
          ...(verifierKind === undefined ? {} : { verifierKind }),
          ...(kind === undefined ? {} : { kind }),
          ...(cognitiveType === undefined ? {} : { cognitiveType }),
          ...(cluster === undefined ? {} : { cluster }),
          ...(icon === undefined ? {} : { icon }),
          ...(explicitHandsOn === undefined ? {} : { explicitHandsOn }),
          ...(landmark === undefined ? {} : { landmark }),
          ...(companionOf === undefined || companionOf === entry.slug ? {} : { companionOf }),
          ...(entry.buildsOn === undefined ? {} : { buildsOn: entry.buildsOn }),
          ...(entry.covers === undefined ? {} : { covers: entry.covers }),
          isOverlaySplit: false,
          hasMaterialFile,
          ...(workspaceIssues.length === 0 ? {} : { workspaceIssues }),
          source,
        } satisfies CourseNode;
      }),
      { concurrency: 8 },
    );
    return {
      title,
      ...(courseGoal === undefined ? {} : { goal: courseGoal }),
      ...(courseRecommendedGoal === undefined ? {} : { recommendedGoal: courseRecommendedGoal }),
      ...(courseTargetApp === undefined ? {} : { targetApp: courseTargetApp }),
      ...(courseTarget === undefined ? {} : { target: courseTarget }),
      ...(coursePracticeUrl === undefined ? {} : { practiceUrl: coursePracticeUrl }),
      ...(courseVerifierKind === undefined ? {} : { verifierKind: courseVerifierKind }),
      ...(courseHandsOn === undefined ? {} : { handsOn: courseHandsOn }),
      ...(tree.clusters === undefined ? {} : { clusters: tree.clusters }),
      relationships: [...(tree.relationships ?? []), ...(enrichment.relationships ?? [])],
      relationshipIssues: [
        ...(tree.relationshipIssues ?? []),
        ...(enrichment.relationshipIssues ?? []),
      ],
      buildsOnIssues: tree.buildsOnIssues ?? [],
      glossary: glossaryMarkdown === undefined ? [] : parseLearnGlossary(glossaryMarkdown),
      nodes,
    } satisfies Course;
  });

  interface CourseInput {
    readonly workspaceRoot: string;
    readonly courseId?: string | undefined;
    /** The results that a request was made for. */
    readonly resultsKey?: string | undefined;
  }

  /** The lessons without anything that the learner wrote: the journal is left empty. */
  const readLessonFiles = Effect.fn("LearnService.readLessonFiles")(function* (input: CourseInput) {
    const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
    const mapRead = yield* readMap(workspace, input.courseId);
    const { found } = mapRead;
    const files: CourseFiles = {
      workspace,
      course: yield* loadCourse(workspace, mapRead),
      patches: yield* overlay.readPatches(workspace, found.courseId),
      journal: [],
      journalProposals: [],
    };
    return { found, files };
  });

  const readFiles = Effect.fn("LearnService.readFiles")(function* (input: CourseInput) {
    const { files, found } = yield* readLessonFiles(input);
    const withJournal: CourseFiles = {
      ...files,
      journal: yield* overlay.readJournal(files.workspace),
      journalProposals: yield* overlay.readJournalProposals(files.workspace, found.courseId),
    };
    return { found, files: withJournal };
  });

  const excludedFilesForNode = (
    node: Pick<AssembledNode, "slug" | "source">,
  ): ReadonlyArray<string> => [
    `course/nodes/${node.slug}/material.md`,
    `course/nodes/${node.slug}/sheet.md`,
    ...(node.source.exercise === undefined ? [] : [node.source.exercise]),
  ];

  const computeNodeAssessmentRevision = Effect.fn("LearnService.computeNodeAssessmentRevision")(
    function* (
      node: Pick<
        AssembledNode,
        "slug" | "hasCheck" | "checkSpec" | "fileCheck" | "visualCheck" | "source"
      >,
      workspace: LearnOverlayService.LearnWorkspace,
      precomputedShellRevision?: string | undefined,
    ) {
      if (!node.hasCheck) return undefined;
      const parts: Array<readonly ["shell" | "file" | "quiz" | "visual-uia", string]> = [];
      if (node.checkSpec !== undefined) {
        const shellRev =
          precomputedShellRevision ??
          (yield* verifier.assessmentRevision({
            workspaceRoot: workspace.root,
            checkSpec: node.checkSpec,
            excludeFiles: excludedFilesForNode(node),
          }));
        if (shellRev !== undefined) parts.push(["shell", shellRev]);
      }
      if (node.fileCheck !== undefined) {
        parts.push(["file", computeFileCheckRevision(node.fileCheck)]);
      }
      if (node.source.quiz !== undefined) {
        parts.push(["quiz", computeQuizRevision(node.source.quiz)]);
      }
      if (node.visualCheck !== undefined && node.visualCheck.predicates.length > 0) {
        parts.push(["visual-uia", computeVisualCheckRevision(node.visualCheck)]);
      }
      return combineAssessmentRevisions(parts);
    },
  );

  const buildFullDocument = Effect.fnUntraced(function* (
    state: Assembled,
    node: AssembledNode,
    nowIso: string,
  ) {
    const currentRevision = yield* computeNodeAssessmentRevision(node, state.workspace);
    return toDocument(state, node, nowIso, currentRevision);
  });

  const buildDocument = (state: Assembled, node: AssembledNode, nowIso: string) =>
    node.status === "locked"
      ? Effect.succeed(lockedPreview(state, node))
      : buildFullDocument(state, node, nowIso);

  const loadWith = Effect.fn("LearnService.load")(function* (
    input: CourseInput,
    readResults: "look" | "open",
  ) {
    const { files, found } = yield* readFiles(input);
    const described = describeCourse(files, []);
    // Keep `results.look` strictly read-only; delegate to `results.open` when an unopened older-format
    // course is hit directly (e.g. `readNode`, `runCheck`, `markRead`) so format upgrades run cleanly.
    const needsFormatUpgrade =
      readResults === "look" &&
      found.contents.status === "good" &&
      found.contents.head.version < results.supportedVersion;
    const state = yield* results[needsFormatUpgrade ? "open" : readResults](
      found,
      toCourseMap(described),
    );
    if (
      state.issue === undefined &&
      input.resultsKey !== undefined &&
      input.resultsKey !== LearnCourseResults.learnResultsKeyOf(state.found)
    ) {
      return yield* new LearnOtherResultsError({ workspaceRoot: files.workspace.root });
    }
    return assemble(
      state.lessons.length === 0 ? described : describeCourse(files, state.lessons),
      state,
    );
  });

  const load = (input: CourseInput) => loadWith(input, "look");

  const requireResults = ({ results: { issue } }: Assembled) =>
    issue === undefined ? Effect.void : Effect.fail(new LearnResultsIssueError({ issue }));

  /** For a client that would show a course without its results as one that nobody studied. */
  const requireShown = (state: Assembled, input: LearnGetTreeInput) =>
    input.showsResultsIssue === true ? Effect.void : requireResults(state);

  /** For everything that changes the course, also what the results are not part of. */
  const loadForChange = (input: CourseInput) => load(input).pipe(Effect.tap(requireResults));

  /**
   * The lesson that a request is about. Its id finds it under a new name. An id that nobody has
   * belonged to the empty lesson that the tutor's rename left behind, so there the name counts.
   */
  const findNode = (
    state: Assembled,
    lesson: { readonly nodeSlug: string; readonly lessonId?: string | undefined },
  ): Result.Result<AssembledNode, LearnError> => {
    const { lessonIds, lessons } = state.results;
    const isKnown = lessons.some(({ id }) => id === lesson.lessonId);
    const slug = isKnown
      ? [...lessonIds].find(([, id]) => id === lesson.lessonId)?.[0]
      : lesson.nodeSlug;
    const node = slug === undefined ? undefined : state.bySlug.get(slug);
    return node === undefined
      ? Result.fail(
          new LearnNodeNotFoundError({ courseId: state.courseId, nodeSlug: lesson.nodeSlug }),
        )
      : Result.succeed(node);
  };

  const requireNode = (state: Assembled, nodeSlug: string) =>
    Effect.fromResult(findNode(state, { nodeSlug }));

  const samplePretestForState = (state: Assembled) =>
    sampleLearnPretest(state.nodes.map(quizCandidate), state.course.clusters);

  const currentPretestOf = (state: Assembled) =>
    state.progress.pretest === undefined
      ? undefined
      : {
          ...state.progress.pretest,
          testedOutSlugs: [
            ...new Set(state.progress.pretest.testedOutSlugs.map(state.currentSlug)),
          ],
        };

  /**
   * The journal without the entries that are private by now. A move that did not finish leaves them
   * in the file, and anyone who can read the course gets this list.
   */
  const withoutPrivate = Effect.fnUntraced(function* ({ journal, results: { found } }: Assembled) {
    if (journal.length === 0 || found.courseUid === undefined) return journal;
    return yield* privateNotes.read(found.courseUid).pipe(
      Effect.map((notes) => {
        const ids = new Set(notes.map(({ id }) => id));
        return journal.filter(({ id }) => !ids.has(id));
      }),
      Effect.catch((cause) =>
        Effect.logWarning("Could not see which Learn journal entries are private.", { cause }).pipe(
          Effect.as<Assembled["journal"]>([]),
        ),
      ),
    );
  });

  const snapshot = Effect.fn("LearnService.snapshot")(function* (state: Assembled) {
    const updatedAt = yield* now;
    const activeNodeSlug = defaultActiveSlug(state);
    const recommendedGoal =
      resolveLearnRecommendedGoal(state.nodes, state.course.recommendedGoal) ?? undefined;
    const docs = yield* Effect.forEach(
      state.nodes,
      (node) =>
        buildFullDocument(state, node, updatedAt).pipe(Effect.map((doc) => ({ node, doc }))),
      { concurrency: 8 },
    );
    const dueReviewSlugs = docs
      .filter(({ node, doc }) => node.status === "owned" && doc.fsrs?.isDue === true)
      .toSorted((a, b) => (a.doc.fsrs?.retrievability ?? 1) - (b.doc.fsrs?.retrievability ?? 1))
      .map(({ node }) => node.slug);
    const withCurrentSlug = <A extends { readonly nodeSlug?: string | undefined }>(entry: A): A =>
      entry.nodeSlug === undefined
        ? entry
        : { ...entry, nodeSlug: state.currentSlug(entry.nodeSlug) };
    const pendingJournalProposals = state.journalProposals.filter(
      (proposal) => proposal.status === "pending",
    );
    // Only a tutor's proposal has a trigger. An added check can lock the lessons after it again, so
    // that is decided in the lesson.
    const pendingSuggestions = state.patches
      .filter(({ op, status, trigger }) => {
        if (status !== "pending" || trigger === undefined) return false;
        if (op.op === "attach") return op.checkSpec === undefined;
        return op.op === "split" && !state.bySlug.has(op.childSlug);
      })
      .map(withCurrentSlug)
      .filter(({ nodeSlug }) => state.bySlug.has(nodeSlug));
    const journal = yield* withoutPrivate(state);
    const { relationships } = resolveLearnRelationships(
      new Set(state.course.nodes.map((node) => node.slug)),
      state.course.relationships,
    );
    const pretestSample = samplePretestForState(state);
    const pretest = currentPretestOf(state);
    const { capstoneChallenge } = state.progress;
    const courseCompletion = courseCompletionOf(state.nodes, state.progress);
    const challengeable =
      courseCompletion.status === "in-progress" && capstoneChallenge === undefined
        ? earlyCapstoneOf(state)
        : undefined;
    return {
      courseId: state.courseId,
      courseIdSource: state.results.found.idSource,
      title: state.course.title,
      workspaceRoot: state.workspace.root,
      courseDir: state.workspace.courseDir,
      ...(activeNodeSlug === undefined ? {} : { activeNodeSlug }),
      nodes: docs.map(({ node, doc }) => ({
        slug: node.slug,
        ...lessonIdOf(state, node),
        title: node.title,
        ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
        childrenSlugs: node.childrenSlugs,
        status: node.status,
        ...(node.role === undefined ? {} : { role: node.role }),
        hasCheck: doc.hasCheck,
        ...(needsWindowCheck(node) ? { needsWindowCheck: true } : {}),
        isOverlaySplit: node.isOverlaySplit,
        pendingProposalCount: doc.pendingProposals.length,
        orphanedPatchCount: doc.orphanedPatches.length,
        hasPendingTwinRep: doc.twinRep?.status === "pending",
        ...(doc.twinRep?.status === "pending" && doc.twinRep.startedAt !== undefined
          ? { hasStartedTwinRep: true }
          : {}),
        ...(doc.zoomContent.cue
          ? {
              cue:
                node.status === "locked" ? doc.zoomContent.cue.slice(0, 600) : doc.zoomContent.cue,
            }
          : {}),
        ...(node.prerequisites === undefined || node.prerequisites.length === 0
          ? {}
          : { prerequisites: node.prerequisites }),
        // Only an authored tier pins a row; clients derive the rest from prerequisites.
        ...(node.tier === undefined ? {} : { tier: node.tier }),
        ...(doc.fsrs === undefined ? {} : { fsrs: doc.fsrs }),
        mistakeCount: (doc.mistakes ?? []).filter(
          (mistake) => mistake.status === "active" || mistake.status === "retrying",
        ).length,
        ...(node.verifierKind === undefined ? {} : { verifierKind: node.verifierKind }),
        ...(node.targetApp === undefined ? {} : { targetApp: node.targetApp }),
        ...(node.target === undefined ? {} : { target: node.target }),
        ...(doc.steps === undefined
          ? {}
          : {
              stepCount: doc.steps.length,
              completedStepCount: doc.steps.filter((step) => step.done).length,
            }),
        kind: node.kind,
        ...(doc.cognitiveType === undefined ? {} : { cognitiveType: doc.cognitiveType }),
        ...(doc.testedOut === true ? { testedOut: true } : {}),
        ...(doc.checkChangedSincePass === true ? { checkChangedSincePass: true } : {}),
        ...(doc.readAt === undefined ? {} : { readAt: doc.readAt }),
        ...(doc.cluster === undefined ? {} : { cluster: doc.cluster }),
        ...(doc.icon === undefined ? {} : { icon: doc.icon }),
        ...(doc.quiz === undefined ? {} : { hasQuiz: true }),
        handsOn: node.handsOn,
        ...(node.source.analogies === undefined ? {} : { analogies: node.source.analogies }),
        ...learnNodeShape(node),
        ...(doc.verificationTier === undefined ? {} : { verificationTier: doc.verificationTier }),
        ...(doc.wager === undefined ? {} : { hasWager: true }),
        ...(doc.parentQuestion === undefined ? {} : { parentQuestion: doc.parentQuestion }),
        ...(doc.wholeTaskVersion === undefined ? {} : { wholeTaskVersion: doc.wholeTaskVersion }),
        readiness: node.readiness,
        ...(node.buildsOn === undefined ? {} : { buildsOn: node.buildsOn }),
      })),
      updatedAt,
      ...(state.course.goal === undefined ? {} : { goal: state.course.goal }),
      ...(recommendedGoal === undefined ? {} : { recommendedGoal }),
      ...(state.course.targetApp === undefined ? {} : { targetApp: state.course.targetApp }),
      ...(state.course.target === undefined ? {} : { target: state.course.target }),
      ...(state.progress.depth === undefined ? {} : { depth: state.progress.depth }),
      ...(state.course.verifierKind === undefined
        ? {}
        : { verifierKind: state.course.verifierKind }),
      mistakes: state.progress.mistakes ?? [],
      dueReviewSlugs,
      ...(state.progress.lastSessionHandoff === undefined
        ? {}
        : { lastSessionHandoff: state.progress.lastSessionHandoff }),
      ...(state.course.clusters === undefined ? {} : { clusters: state.course.clusters }),
      ...(state.course.handsOn === undefined ? {} : { handsOn: state.course.handsOn }),
      ...(journal.length === 0 ? {} : { journal: journal.map(withCurrentSlug) }),
      ...(pendingJournalProposals.length === 0
        ? {}
        : { pendingJournalProposals: pendingJournalProposals.map(withCurrentSlug) }),
      ...(pendingSuggestions.length === 0 ? {} : { pendingSuggestions }),
      verificationTier: state.compileReport.verificationTier,
      routes: routesSnapshot(state.results.routes, state.bySlug),
      ...(relationships.length === 0 ? {} : { relationships }),
      ...(yield* courseRoles(state)),
      ...(state.progress.introSeenAt === undefined
        ? {}
        : { introSeenAt: state.progress.introSeenAt }),
      ...(state.progress.lastActiveAt === undefined
        ? {}
        : { lastActiveAt: state.progress.lastActiveAt }),
      ...(state.results.issue === undefined ? {} : { resultsIssue: state.results.issue }),
      resultsKey: LearnCourseResults.learnResultsKeyOf(state.results.found),
      ...(pretest === undefined ? {} : { pretest }),
      ...(pretestSample.available ? { pretestAvailable: true } : {}),
      ...(capstoneChallenge === undefined ? {} : { capstoneChallenge }),
      courseCompletion,
      ...(challengeable === undefined ? {} : { challengeableCapstoneSlug: challengeable.slug }),
    } satisfies LearnTreeSnapshot;
  });

  // A copy at another path shares the identity's uid but not the original's registry entry.
  // Read `listVisible` so provisional authoring IDs are stripped synchronously BEFORE awaiting
  // material-folder I/O (preventing snapshots spanning rollback from leaking ghost IDs, R10 M1).
  const courseRoles = Effect.fnUntraced(function* (state: Assembled) {
    const uid = state.results.found.courseUid;
    const found = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
      yield* registry.listVisible,
      state.workspace.root,
    );
    const entry =
      found !== undefined && (uid === undefined || found.courseUid === uid) ? found : undefined;
    const courseUid = uid ?? entry?.courseUid;
    if (courseUid === undefined) return {};
    const material = yield* materialFiles
      .findFolder(materialFiles.folderOf({ _tag: "Course", courseUid }))
      .pipe(
        Effect.flatMap((folder) =>
          folder === undefined ? Effect.undefined : materialFiles.readIndex(folder),
        ),
        Effect.orElseSucceed(() => undefined),
      );
    return {
      ...(material?.items.some((item) => item.needsConsent !== true) ? { hasMaterial: true } : {}),
      courseUid,
      edition: entry?.edition ?? 1,
      ...(entry?.planningThreadId === undefined
        ? {}
        : { planningThreadId: entry.planningThreadId }),
      ...(entry?.tutorThreadId === undefined ? {} : { tutorThreadId: entry.tutorThreadId }),
      authoringThreadIds: entry?.authoringThreadIds ?? [],
    };
  });

  const getTree: LearnService["Service"]["getTree"] = Effect.fn("LearnService.getTree")(
    function* (input) {
      const state = yield* load(input);
      yield* requireShown(state, input);
      return yield* snapshot(state);
    },
  );

  const openCourse: LearnService["Service"]["openCourse"] = Effect.fn("LearnService.openCourse")(
    function* (input) {
      const state = yield* loadWith(input, "open");
      yield* requireShown(state, input);
      // In the server's scope: opening never waits for it, and it stops with the server.
      yield* verifier
        .fillGoCache(
          state.nodes.flatMap(({ checkSpec, source }) =>
            [checkSpec, source.twinRep?.checkSpec].flatMap((spec) => spec?.command ?? []),
          ),
        )
        .pipe(Effect.forkIn(serviceScope));
      return yield* snapshot(state);
    },
  );

  const getOverview: LearnService["Service"]["getOverview"] = Effect.fn("LearnService.getOverview")(
    function* (input) {
      const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
      const { found, goal, title } = yield* readMap(workspace, undefined);
      const course = {
        courseId: found.courseId,
        courseIdSource: found.idSource,
        courseUid: found.courseUid,
        ...(goal === undefined ? {} : { goal }),
      };
      // Only a course without a readable progress file needs its lessons for this.
      const noted = yield* results.lookAtSummary(found, () =>
        readLessonFiles(input).pipe(
          Effect.map(({ files }) => toCourseMap(describeCourse(files, []))),
        ),
      );
      return { ...noted, ...course, title };
    },
  );

  const lookAtKnowledge = Effect.fnUntraced(function* (input: { readonly workspaceRoot: string }) {
    const { files, found } = yield* readLessonFiles(input);
    const described = describeCourse(files, []);
    const looked = yield* results.look(found, toCourseMap(described));
    const state = assemble(
      looked.lessons.length === 0 ? described : describeCourse(files, looked.lessons),
      looked,
    );
    const areResultsKnown = looked.issue === undefined;
    const lessons = state.nodes.filter((node) => !node.isOverlaySplit);
    const facts = yield* Effect.forEach(
      lessons,
      Effect.fnUntraced(function* (node) {
        const progress = nodeProgress(state.progress, node.slug);
        const statusBeforeLocks = masteryBeforeLocks(node, progress).status;
        // Reading the check's files is only worth it for a lesson that it can change.
        const checkChanged =
          areResultsKnown &&
          statusBeforeLocks === "owned" &&
          progress.passedAssessmentRevision !== undefined &&
          hasCheckChangedSincePass(
            statusBeforeLocks,
            progress,
            yield* computeNodeAssessmentRevision(node, state.workspace),
          );
        return {
          slug: node.slug,
          kind: node.kind,
          role: node.role,
          prerequisites: node.prerequisites,
          companionOf: node.companionOf,
          hasCheck: node.hasCheck,
          handsOn: node.handsOn,
          statusBeforeLocks,
          testedOut: progress.testedOut === true,
          checkChanged,
          isRead: progress.readAt !== undefined,
        } satisfies LearnKnowledgeFacts;
      }),
      { concurrency: 8 },
    );
    const shown = learnKnowledgeResults(facts, areResultsKnown);
    const knowledge: LearnCourseKnowledge = {
      courseId: found.courseId,
      courseUid: looked.found.courseUid,
      title: state.course.title,
      chapters: (state.course.clusters ?? []).map(({ id, title }) => ({ id, title })),
      lessons: lessons.map((node, index) => ({
        slug: node.slug,
        ...lessonIdOf(state, node),
        title: node.title,
        ...(node.cluster === undefined ? {} : { cluster: node.cluster }),
        kind: node.kind,
        ...(node.role === undefined ? {} : { role: node.role }),
        written: node.readiness !== "planned",
        hasCheck: node.hasCheck,
        ...shown[index]!,
      })),
      island: islandFactsOf(state),
    };
    return { knowledge, resultsKey: LearnCourseResults.learnResultsKeyOf(looked.found) };
  });

  const readKnowledge: LearnService["Service"]["readKnowledge"] = Effect.fn(
    "LearnService.readKnowledge",
  )(function* (input) {
    return (yield* lookAtKnowledge(input)).knowledge;
  });

  /** Without the authored id, which only names a course that has nothing else to go by. */
  const findUnread = Effect.fnUntraced(function* (workspaceRoot: string) {
    return yield* results.find(yield* overlay.resolveWorkspace(workspaceRoot), undefined);
  });

  const findCourseUid: LearnService["Service"]["findCourseUid"] = Effect.fn(
    "LearnService.findCourseUid",
  )(function* ({ workspaceRoot }) {
    const { contents, courseUid, identity } = yield* findUnread(workspaceRoot);
    const isDamaged =
      contents.status === "damaged" ||
      identity.status === "broken" ||
      identity.status === "newer-app";
    return { courseUid, isUnreadable: courseUid === undefined && isDamaged };
  });

  const readNode: LearnService["Service"]["readNode"] = Effect.fn("LearnService.readNode")(
    function* (input) {
      const state = yield* load(input);
      yield* requireShown(state, input);
      return yield* buildDocument(state, yield* requireNode(state, input.nodeSlug), yield* now);
    },
  );

  const readNoteCourse: LearnService["Service"]["readNoteCourse"] = Effect.fn(
    "LearnService.readNoteCourse",
  )(function* (input, options) {
    const state = yield* options?.forChange === true ? loadForChange(input) : load(input);
    const { found } = state.results;
    return {
      workspace: state.workspace,
      courseId: state.courseId,
      map: { title: state.course.title, clusters: state.course.clusters, nodes: state.nodes },
      courseUid: found.courseUid,
      ensureCourseUid: results.ensureCourseUid(found, toCourseMap(state)),
      findLesson: ({ lessonId, nodeSlug }) => {
        const node = Result.getOrUndefined(
          findNode(state, { nodeSlug: state.currentSlug(nodeSlug), lessonId }),
        );
        return node === undefined
          ? undefined
          : {
              slug: node.slug,
              ...lessonIdOf(state, node),
              title: node.title,
              locked: node.status === "locked",
              material: node.projection.material,
              teaser: teaserOf(node),
            };
      },
    };
  });

  const changeJournal: LearnService["Service"]["changeJournal"] = Effect.fn(
    "LearnService.changeJournal",
  )(function* (workspace, change) {
    const entries = yield* overlay.readJournal(workspace);
    const next = change(entries);
    if (next !== entries) yield* overlay.writeJournal(workspace, next);
  }, locked);

  const dropAnsweredJournalProposals: LearnService["Service"]["dropAnsweredJournalProposals"] = (
    workspace,
    courseId,
  ) => locked(overlay.dropAnsweredJournalProposals(workspace, courseId));

  const dropMarginNoteCopies: LearnService["Service"]["dropMarginNoteCopies"] = Effect.fn(
    "LearnService.dropMarginNoteCopies",
  )(function* (workspace, courseId, notes) {
    const { found } = yield* readMap(workspace, undefined);
    if (found.courseId !== courseId) {
      return yield* new LearnInvalidRequestError({ reason: "note-changed" });
    }
    yield* overlay.dropMarginNoteCopies(workspace, courseId, notes);
  }, locked);

  const proposePatch: LearnService["Service"]["proposePatch"] = Effect.fn(
    "LearnService.proposePatch",
  )(function* (input) {
    const state = yield* loadForChange(input);
    yield* requireNode(state, input.nodeSlug);
    if (input.op.op === "split" && state.bySlug.has(input.op.childSlug)) {
      return yield* new LearnInvalidRequestError({
        reason: "split-slug-taken",
        nodeSlug: input.op.childSlug,
      });
    }
    const createdAt = yield* now;
    const record: LearnPatchRecord = {
      id: `patch-${yield* random.uuidV4()}`,
      courseId: state.courseId,
      nodeSlug: input.nodeSlug,
      op: input.op,
      ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
      status: "pending",
      summary: input.summary,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.trigger === undefined ? {} : { trigger: input.trigger }),
      createdAt,
      updatedAt: createdAt,
    };
    yield* overlay.writePatches(state.workspace, state.courseId, [...state.patches, record]);
    return record;
  }, locked);

  /** The slugs a new side lesson cannot take, those of pending proposals too. */
  const usedSlugs = (state: Assembled) =>
    new Set([
      ...state.bySlug.keys(),
      ...state.patches.flatMap(({ op, status }) =>
        op.op === "split" && status === "pending" ? [op.childSlug] : [],
      ),
    ]);

  const readLessonTexts: LearnService["Service"]["readLessonTexts"] = Effect.fn(
    "LearnService.readLessonTexts",
  )(function* (input) {
    const state = yield* loadForChange(input);
    return {
      workspaceRoot: state.workspace.root,
      courseId: state.courseId,
      lessons: state.nodes.flatMap(({ projection, slug, status, title }) =>
        status === "locked" || projection.material.trim() === ""
          ? []
          : [
              {
                slug,
                title,
                material: projection.material,
                lessonId: state.results.lessonIds.get(slug),
              },
            ],
      ),
      usedSlugs: usedSlugs(state),
      currentSlug: state.currentSlug,
    };
  });

  const proposePatches: LearnService["Service"]["proposePatches"] = Effect.fn(
    "LearnService.proposePatches",
  )(function* ({ patches, sourceId, ...input }) {
    const state = yield* loadForChange(input);
    const taken = usedSlugs(state);
    const createdAt = yield* now;
    const records: LearnPatchRecord[] = [];
    for (const { anchor, lessonId, nodeSlug, op, summary } of patches) {
      const node = state.bySlug.get(nodeSlug);
      if (node === undefined || node.projection.material.trim() === "") continue;
      if (node.status === "locked" || state.results.lessonIds.get(nodeSlug) !== lessonId) continue;
      if (op.op === "split") {
        if (taken.has(op.childSlug)) continue;
        taken.add(op.childSlug);
      }
      records.push({
        id: `patch-${yield* random.uuidV4()}`,
        courseId: state.courseId,
        nodeSlug,
        op,
        ...(anchor === undefined ? {} : { anchor }),
        status: "pending",
        summary,
        sourceId,
        createdAt,
        updatedAt: createdAt,
      });
    }
    if (records.length > 0) {
      yield* overlay.writePatches(state.workspace, state.courseId, [...state.patches, ...records]);
    }
    return records;
  }, locked);

  const resolvePatch: LearnService["Service"]["resolvePatch"] = Effect.fn(
    "LearnService.resolvePatch",
  )(function* (input) {
    const state = yield* loadForChange(input);
    // As the learner sees it: the lesson can have changed since the status was saved.
    const patch = markOrphans(state).find((candidate) => candidate.id === input.patchId);
    if (patch === undefined) {
      return yield* new LearnPatchNotFoundError({
        courseId: state.courseId,
        patchId: input.patchId,
      });
    }
    const conflict = new LearnPatchConflictError({
      patchId: patch.id,
      status: patch.status,
      action: input.action,
    });
    const updatedAt = yield* now;
    let next: LearnPatchRecord;
    switch (input.action) {
      case "accept":
        if (patch.status !== "pending") return yield* conflict;
        if (patch.op.op === "split" && state.bySlug.has(patch.op.childSlug)) {
          return yield* new LearnInvalidRequestError({
            reason: "split-slug-taken",
            nodeSlug: patch.op.childSlug,
          });
        }
        next = { ...patch, status: "accepted", updatedAt };
        break;
      case "discard":
        if (patch.status !== "pending" && patch.status !== "orphaned") return yield* conflict;
        next = { ...patch, status: "discarded", updatedAt };
        break;
      case "revert":
        if (patch.status !== "accepted" && patch.status !== "orphaned") return yield* conflict;
        next = { ...patch, status: "reverted", updatedAt };
        break;
      case "reanchor":
        if (
          patch.status !== "pending" &&
          patch.status !== "accepted" &&
          patch.status !== "orphaned"
        )
          return yield* conflict;
        if (input.anchor === undefined) {
          return yield* new LearnInvalidRequestError({ reason: "anchor-required" });
        }
        next = {
          ...patch,
          anchor: input.anchor,
          status: patch.status === "orphaned" ? "accepted" : patch.status,
          updatedAt,
        };
        break;
    }
    const patches = state.patches.map((candidate) => (candidate.id === next.id ? next : candidate));
    const settled = markOrphans(withFiles(state, { patches }));
    yield* overlay.writePatches(state.workspace, state.courseId, settled);
    const final = withFiles(state, { patches: settled });
    // An extra lesson goes with its suggestion, so answer with the lesson that it came from. It can
    // be gone since an earlier save, and then only its suggestion still names that lesson.
    const parents = new Map<string, string | undefined>([
      ...state.patches.flatMap(({ nodeSlug, op }) =>
        op.op === "split" ? [[op.childSlug, nodeSlug] as const] : [],
      ),
      ...state.nodes.map((node) => [node.slug, node.parentSlug] as const),
    ]);
    let slug: string | undefined = final.currentSlug(patch.nodeSlug);
    while (slug !== undefined && !final.bySlug.has(slug)) {
      const missing: string = slug;
      slug = parents.get(missing);
      parents.delete(missing);
    }
    return yield* buildDocument(
      final,
      yield* requireNode(final, slug ?? patch.nodeSlug),
      updatedAt,
    );
  }, locked);

  interface ProgressChange<A> {
    readonly progress: LearnOverlayService.LearnProgress;
    readonly routes?: LearnOverlayService.LearnRoutes | undefined;
    readonly value: A;
  }

  /**
   * Changes the newest results. Another app can have saved since `state` was read, so `change`
   * decides everything from the state that it gets, and runs again when that app was faster.
   */
  const save = Effect.fn("LearnService.save")(function* <A>(
    state: Assembled,
    change: (latest: Assembled) => Result.Result<ProgressChange<A>, LearnError>,
    options?: {
      readonly trackAutoWriteRevision?: boolean | ((value: A) => boolean) | undefined;
      readonly capstoneRun?: CapstoneRun | undefined;
    },
  ) {
    const saved = yield* results.save(
      state.results,
      toCourseMap(state),
      (latest) =>
        Result.map(change(assemble(state, latest)), ({ progress, routes, value }) => ({
          records: {
            progress: withoutEndedDismissals(
              settleCapstoneChallenge(state.nodes, progress, options?.capstoneRun),
            ),
            routes: routes ?? latest.routes,
          },
          value,
        })),
      options,
    );
    return {
      value: saved.value,
      state: assemble(state, saved.state),
      committedResult: saved.committedResult,
    };
  });

  interface NodeChange {
    readonly attempt?: LearnCheckResult;
    readonly node: LearnOverlayService.LearnNodeProgress;
    readonly mistakes?: ReadonlyArray<LearnMistakeEntry> | undefined;
    readonly lastSessionHandoff?: LearnSessionHandoff | undefined;
    /** Appended to the ledger, never replacing what is there. */
    readonly evidence?: ReadonlyArray<LearnEvidenceEntry> | undefined;
    readonly disputes?: ReadonlyArray<LearnDisputeEntry> | undefined;
  }

  /** Changes one lesson, which becomes the active one, and returns commit-boundary metadata. */
  const saveNodeWithCommit = Effect.fn("LearnService.saveNode")(function* (
    state: Assembled,
    lesson: Parameters<typeof findNode>[1],
    nowIso: string,
    change: (latest: {
      readonly node: AssembledNode;
      readonly current: LearnOverlayService.LearnNodeProgress;
      readonly progress: LearnOverlayService.LearnProgress;
    }) => Result.Result<NodeChange, LearnError>,
    options?: {
      readonly trackAutoWriteRevision?: boolean | undefined;
      readonly capstoneRun?: CapstoneRun | undefined;
    },
  ) {
    const saved = yield* save(
      state,
      (latest) =>
        Result.gen(function* () {
          const { progress } = latest;
          const node = yield* findNode(latest, lesson);
          const next = yield* change({
            node,
            current: nodeProgress(progress, node.slug),
            progress,
          });
          return {
            progress: {
              ...progress,
              activeNodeSlug: node.slug,
              lastActiveAt: nowIso,
              ...(next.mistakes === undefined ? {} : { mistakes: next.mistakes }),
              ...(next.evidence === undefined || next.evidence.length === 0
                ? {}
                : { evidence: appendEvidence(progress, next.evidence) }),
              ...(next.disputes === undefined || next.disputes.length === 0
                ? {}
                : { disputes: [...(progress.disputes ?? []), ...next.disputes] }),
              ...(next.lastSessionHandoff === undefined
                ? {}
                : { lastSessionHandoff: next.lastSessionHandoff }),
              nodes: { ...progress.nodes, [node.slug]: next.node },
            },
            value: { slug: node.slug, attempt: next.attempt },
          };
        }),
      {
        trackAutoWriteRevision: options?.trackAutoWriteRevision ?? true,
        capstoneRun: options?.capstoneRun,
      },
    );
    return {
      document: yield* buildDocument(
        saved.state,
        yield* requireNode(saved.state, saved.value.slug),
        nowIso,
      ),
      attempt: saved.value.attempt,
      committedResult: saved.committedResult,
    };
  });

  /** Changes one lesson, which becomes the active one. */
  const saveNode = (
    state: Assembled,
    lesson: Parameters<typeof findNode>[1],
    nowIso: string,
    change: (latest: {
      readonly node: AssembledNode;
      readonly current: LearnOverlayService.LearnNodeProgress;
      readonly progress: LearnOverlayService.LearnProgress;
    }) => Result.Result<NodeChange, LearnError>,
  ) =>
    saveNodeWithCommit(state, lesson, nowIso, change, { trackAutoWriteRevision: false }).pipe(
      Effect.map((saved) => saved.document),
    );

  const requestHint: LearnService["Service"]["requestHint"] = Effect.fn("LearnService.requestHint")(
    function* (input) {
      const state = yield* load(input);
      const quickHelp = input.mode === "quick-help";
      const createdAt = yield* now;
      const twinId = `twin-${yield* random.uuidV4()}`;
      const evidenceId = `evidence-${yield* random.uuidV4()}`;
      return yield* saveNode(state, input, createdAt, ({ current, node }) => {
        // A capstone proves the course without help, and a locked node isn't open to work on yet.
        if (quickHelp && (node.status === "locked" || resolveLearnNodeRole(node) === "capstone")) {
          return Result.fail(
            new LearnInvalidRequestError({ reason: "quick-help-unavailable", nodeSlug: node.slug }),
          );
        }
        // Rep 2 asks the learner to run a check, so it exists only where there is one to run.
        const canIssueTwinRep =
          node.source.twinRep?.checkSpec !== undefined ||
          node.source.twinRep?.visualCheck !== undefined ||
          hasExecutableCheck(node);
        const hintLevel = quickHelp
          ? current.hintLevel >= ASSISTED_HINT_LEVEL
            ? current.hintLevel
            : ASSISTED_HINT_LEVEL
          : nextLearnHintLevel(current.hintLevel);
        const revealed =
          !quickHelp && hintLevel === REVEAL_HINT_LEVEL && current.hintLevel < REVEAL_HINT_LEVEL;
        // Help taken during Rep 2 voids that attempt; the learner presses Start again.
        const twinRep: LearnTwinRep | undefined =
          (current.twinRep === undefined ? undefined : withoutTwinRepStart(current.twinRep)) ??
          (canIssueTwinRep && learnHintCreatesTwinRep(hintLevel)
            ? {
                id: twinId,
                nodeSlug: node.slug,
                conceptTag: node.source.twinRep?.conceptTag ?? node.slug,
                prompt:
                  node.source.twinRep?.prompt ??
                  `Close any solution you were shown and solve "${node.title}" again from memory, then run its check.`,
                ...(node.source.twinRep?.checkSpec === undefined
                  ? {}
                  : { checkSpec: node.source.twinRep.checkSpec }),
                ...(node.source.twinRep?.visualCheck === undefined
                  ? {}
                  : { visualCheck: node.source.twinRep.visualCheck }),
                status: "pending",
                createdAt,
              }
            : undefined);
        return Result.succeed({
          node: { ...current, hintLevel, ...(twinRep === undefined ? {} : { twinRep }) },
          // Taking the reveal is help, not an error: it is noted, never logged as a mistake.
          ...(revealed
            ? {
                evidence: [
                  {
                    id: evidenceId,
                    kind: "assistance_event",
                    nodeSlug: node.slug,
                    observedAt: createdAt,
                    verdict: "inconclusive",
                    assessor: "self",
                    assistance: "reveal",
                    environmentValid: true,
                    summary: `Revealed the full solution on ${node.title}.`.slice(0, 2_000),
                  } satisfies LearnEvidenceEntry,
                ],
              }
            : {}),
          lastSessionHandoff: {
            nodeSlug: node.slug,
            summary: (quickHelp
              ? `Used Quick Help on ${node.title}.`
              : `Revealed hint ${hintLevel}/4 on ${node.title}.`
            ).slice(0, 500),
            updatedAt: createdAt,
          },
        });
      });
    },
    locked,
  );

  const startTwinRep: LearnService["Service"]["startTwinRep"] = Effect.fn(
    "LearnService.startTwinRep",
  )(function* (input) {
    const state = yield* load(input);
    const startedAt = yield* now;
    return yield* saveNode(state, input, startedAt, ({ current, node }) =>
      current.twinRep?.status !== "pending" || current.twinRep.assistedPassAt === undefined
        ? Result.fail(
            new LearnInvalidRequestError({ reason: "twin-rep-not-ready", nodeSlug: node.slug }),
          )
        : Result.succeed({
            node: { ...current, twinRep: { ...current.twinRep, startedAt } },
            lastSessionHandoff: {
              nodeSlug: node.slug,
              summary: `Started Rep 2 (Twin-Rep) on ${node.title}.`.slice(0, 500),
              updatedAt: startedAt,
            },
          }),
    );
  }, locked);

  const isExerciseFile = (
    workspace: LearnOverlayService.LearnWorkspace,
    exercise: string | undefined,
    filePath: string,
  ) => {
    if (exercise === undefined) return false;
    const relative = path.relative(
      path.resolve(workspace.root, exercise),
      path.resolve(workspace.root, filePath),
    );
    return relative === "";
  };

  /** Which uploads a check may read: its own `learn-check` upload, or the caller thread's files. */
  const resolveCheckAttachment = Effect.fn("LearnService.resolveCheckAttachment")(function* (
    attachmentId: string,
    callerThreadId: ThreadId | undefined,
  ) {
    const segment = parseThreadSegmentFromAttachmentId(attachmentId);
    const ephemeral = segment === PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT;
    const ownSegment =
      callerThreadId === undefined ? null : toSafeThreadAttachmentSegment(callerThreadId);
    if (!ephemeral && (segment === null || segment !== ownSegment)) {
      return yield* new LearnInvalidRequestError({ reason: "attachment-not-allowed" });
    }
    const filePath = resolveAttachmentPathById({
      attachmentsDir: config.attachmentsDir,
      attachmentId,
    });
    return { attachmentId, ephemeral, filePath: filePath ?? undefined } satisfies CheckAttachment;
  });

  const runCheck: LearnService["Service"]["runCheck"] = Effect.fn("LearnService.runCheck")(
    function* (input, context) {
      if (input.attachmentId === undefined) return yield* runCheckWith(input, undefined);
      const attachment = yield* resolveCheckAttachment(input.attachmentId, context?.callerThreadId);
      const run = runCheckWith(input, attachment);
      // A borrowed thread attachment stays; a learn-check upload never outlives its check.
      return yield* attachment.ephemeral
        ? run.pipe(
            Effect.ensuring(
              deletePendingAttachment(attachment.attachmentId).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
                Effect.provideService(ServerConfig.ServerConfig, config),
              ),
            ),
          )
        : run;
    },
  );

  /** The learner's exercise file, so the same submission run twice is recognised as one. */
  const readSubmission = Effect.fn("LearnService.readSubmission")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    exercise: string | undefined,
  ) {
    const relative = normalizeExercisePath(exercise);
    if (relative === undefined) return undefined;
    return yield* fileSystem
      .readFile(path.join(workspace.root, ...relative.split("/")))
      .pipe(Effect.option, Effect.map(Option.getOrUndefined));
  });

  /** The course again after a check. In those minutes, it or its results can become other ones. */
  const loadAgain = Effect.fn("LearnService.loadAgain")(function* (
    input: CourseInput,
    before: Assembled,
  ) {
    const { courseId, workspaceRoot } = input;
    const state = yield* loadForChange({ courseId, workspaceRoot });
    const uid = before.results.found.courseUid;
    if (
      state.courseId !== before.courseId ||
      (uid !== undefined && uid !== state.results.found.courseUid)
    ) {
      return yield* new LearnOtherCourseError({ workspaceRoot: before.workspace.root });
    }
    const { learnResultsKeyOf } = LearnCourseResults;
    if (learnResultsKeyOf(state.results.found) !== learnResultsKeyOf(before.results.found)) {
      return yield* new LearnOtherResultsError({ workspaceRoot: before.workspace.root });
    }
    return state;
  });

  const runCheckWith = Effect.fn("LearnService.runCheckWith")(function* (
    input: LearnRunCheckInput,
    attachment: CheckAttachment | undefined,
  ) {
    const before = yield* load(input);
    const filePath = input.filePath;
    const requestedSlug =
      input.nodeSlug ??
      (filePath === undefined
        ? undefined
        : before.nodes.find((node) =>
            isExerciseFile(before.workspace, node.source.exercise, filePath),
          )?.slug) ??
      before.progress.activeNodeSlug;
    if (requestedSlug === undefined) {
      return yield* new LearnInvalidRequestError({ reason: "no-node-to-check" });
    }
    const node = yield* Effect.fromResult(
      findNode(before, { nodeSlug: requestedSlug, lessonId: input.lessonId }),
    );
    const { slug } = node;
    const lesson = {
      nodeSlug: slug,
      lessonId: before.results.lessonIds.get(slug) ?? input.lessonId,
    };
    // Refused before anything runs, so an upload never starts a node's shell command.
    if (
      attachment !== undefined &&
      (node.checkSpec !== undefined || node.fileCheck === undefined)
    ) {
      return yield* new LearnInvalidRequestError({
        reason: "attachment-needs-file-check",
        nodeSlug: slug,
      });
    }
    const recordProgress = input.recordProgress !== false;
    if (recordProgress) yield* requireResults(before);
    if (recordProgress && node.status === "locked") {
      return yield* new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: slug });
    }
    // A dry run of the twin check grades Rep 2's own task alone, so authors can test both.
    if (input.variant === "twin" && !recordProgress) {
      const twinSpec =
        nodeProgress(before.progress, slug).twinRep?.checkSpec ?? node.source.twinRep?.checkSpec;
      if (twinSpec === undefined || attachment !== undefined) {
        return yield* new LearnInvalidRequestError({ reason: "no-twin-check", nodeSlug: slug });
      }
      const twinResult: LearnCheckResult = {
        ...(yield* verifier.run({
          workspaceRoot: before.workspace.root,
          checkSpec: twinSpec,
          variant: "twin",
        })),
        verifier: "shell",
      };
      return {
        ...withoutCheckCriteria(yield* buildDocument(before, node, twinResult.ranAt)),
        lastCheck: twinResult,
      };
    }
    const isQuiz = node.kind === "quiz" || node.source.quiz !== undefined;
    const runsHere = node.checkSpec !== undefined || node.fileCheck !== undefined;
    if (!runsHere && node.hasCheck && !isQuiz) {
      return yield* new LearnInvalidRequestError({
        reason: "observation-check-required",
        nodeSlug: slug,
      });
    }
    // A quiz or reading node has no command to run here; recording a "no_check" failure would
    // demote an owned node, so the stored progress stays as it is.
    if (recordProgress && !runsHere) {
      return yield* buildDocument(before, node, yield* now);
    }
    // Taken before the unlocked run, so a check already in flight at Start Twin Rep is not Rep 2.
    const checkStartedAt = yield* now;
    const excludeFiles = excludedFilesForNode(node);
    const fileOutcome =
      node.checkSpec !== undefined || node.fileCheck === undefined
        ? undefined
        : attachment !== undefined
          ? yield* fileVerifier.verifyFile({
              filePath: attachment.filePath,
              label: "The uploaded file",
              assertions: node.fileCheck.assertions,
            })
          : yield* fileVerifier.verify({
              workspaceRoot: before.workspace.root,
              fileCheck: node.fileCheck,
            });
    const rawResult: LearnCheckResult =
      fileOutcome !== undefined
        ? fileOutcome.result
        : node.checkSpec === undefined
          ? {
              passed: false,
              exitCode: null,
              output: "",
              truncated: false,
              reasonCode: "no_check",
              usedDirenv: false,
              ranAt: checkStartedAt,
            }
          : {
              ...(yield* verifier.run({
                workspaceRoot: before.workspace.root,
                checkSpec: node.checkSpec,
                variant: "main",
                excludeFiles,
              })),
              verifier: "shell",
            };
    const computedRevision = yield* computeNodeAssessmentRevision(
      node,
      before.workspace,
      rawResult.assessmentRevision,
    );
    const result: LearnCheckResult =
      computedRevision === undefined
        ? rawResult
        : { ...rawResult, assessmentRevision: computedRevision };
    if (!recordProgress) {
      return {
        ...withoutCheckCriteria(yield* buildDocument(before, node, result.ranAt)),
        lastCheck: result,
      };
    }
    // A file that could not be read, or a check that ran out of time, says nothing about the
    // learner, so progress stays put. A hint taken during the run is still in the answer.
    if (fileOutcome?.graded === false || isLearnCheckTimedOut(result)) {
      const latest = yield* locked(loadAgain(input, before));
      const current = yield* Effect.fromResult(findNode(latest, lesson));
      return {
        ...withoutCheckCriteria(yield* buildDocument(latest, current, result.ranAt)),
        lastCheck: result,
      };
    }
    const evidenceId = `evidence-${yield* random.uuidV4()}`;
    const assessor: LearnEvidenceAssessor = "deterministic";
    // A missing toolchain or a refused command is shown, and noted, but grades nothing: no
    // attempt, mistake, review, or status change.
    if (!isEnvironmentValid(result)) {
      const blockedDoc = yield* locked(
        Effect.gen(function* () {
          const state = yield* loadAgain(input, before);
          return yield* saveNode(state, lesson, result.ranAt, ({ current, node: latest }) =>
            Result.succeed({
              node: current,
              evidence: [
                checkEvidence({
                  id: evidenceId,
                  nodeSlug: latest.slug,
                  result,
                  assessor,
                  assistance: "none",
                }),
              ],
            }),
          );
        }),
      );
      return { ...blockedDoc, lastCheck: result };
    }
    const beforeProgress = nodeProgress(before.progress, slug);
    const twinRep =
      beforeProgress.hintLevel >= ASSISTED_HINT_LEVEL ? beforeProgress.twinRep : undefined;
    // Rep 2 runs beside every node check so the learner sees its state, passing or not.
    // An upload runs no shell command, so a twin rep with its own command stays pending.
    const twinAttempt: LearnCheckResult | undefined =
      attachment === undefined && twinRep?.status === "pending" && twinRep.checkSpec !== undefined
        ? {
            ...(yield* verifier.run({
              workspaceRoot: before.workspace.root,
              checkSpec: twinRep.checkSpec,
              variant: "twin",
            })),
            verifier: "shell",
          }
        : undefined;
    const twinTimedOut = isLearnCheckTimedOut(twinAttempt);
    const twinRun = twinTimedOut ? undefined : twinAttempt;
    // A twin run the environment blocked neither settles Rep 2 nor logs a mistake.
    const twinCheck = twinRun !== undefined && isEnvironmentValid(twinRun) ? twinRun : undefined;
    const twinEvidenceId = `evidence-${yield* random.uuidV4()}`;
    const submission =
      attachment === undefined
        ? yield* readSubmission(before.workspace, node.source.exercise)
        : undefined;
    const challengeInstanceId = hashParts([
      "main",
      result.assessmentRevision ?? "",
      submission ?? result.output,
    ]);
    const detectableTags = [
      ...(node.checkSpec?.misconceptionRules ?? []),
      ...(twinCheck?.passed === true ? (twinRep?.checkSpec?.misconceptionRules ?? []) : []),
    ].map((rule) => rule.tag);
    const mistakeId = `mistake-${yield* random.uuidV4()}`;
    // The check ran unlocked, so everything is decided again from the newest progress.
    const {
      document: recorded,
      committedResult,
      attempt,
    } = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadAgain(input, before);
        return yield* saveNodeWithCommit(
          state,
          lesson,
          result.ranAt,
          ({ current, node: latest, progress }) => {
            const challenge = before.progress.capstoneChallenge;
            const latestStart = progress.capstoneChallenge?.startedAt;
            // The learner went back to the lessons while the check ran, and maybe started again.
            if (
              challenge?.capstoneSlug === slug &&
              (latest.status === "locked" ||
                (latestStart !== undefined && latestStart !== challenge.startedAt))
            ) {
              return Result.fail(
                new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: latest.slug }),
              );
            }
            const blockedByReadiness = !isLearnReadinessCertifiable(latest.masteryReadiness);
            const recordedResult: LearnCheckResult =
              blockedByReadiness && result.passed
                ? { ...result, outcomeStatus: "inconclusive" }
                : result;
            const recordedTwinCheck =
              blockedByReadiness && twinCheck?.passed === true
                ? { ...twinCheck, outcomeStatus: "inconclusive" as const }
                : twinCheck;
            const recordedTwinRun =
              blockedByReadiness && twinRun?.passed === true
                ? { ...twinRun, outcomeStatus: "inconclusive" as const }
                : twinRun;
            const settled =
              current.twinRep === undefined
                ? undefined
                : settleLearnTwinRep(current.twinRep, {
                    nodeCheckPassed:
                      !blockedByReadiness &&
                      recordedResult.passed &&
                      evidenceSatisfiesCognitiveType({
                        cognitiveType: latest.cognitiveType,
                        verifier: recordedResult.verifier,
                        quizScore: recordedResult.score,
                        outcomeStatus: recordedResult.outcomeStatus,
                        readiness: latest.masteryReadiness,
                      }),
                    twinCheck: recordedTwinCheck,
                    ranAt: recordedResult.ranAt,
                    checkStartedAt,
                  });
            const twinFailure =
              settled?.status === "pending" && recordedTwinCheck?.passed === false
                ? recordedTwinCheck
                : undefined;
            const isCleanUnassistedPass = evaluateLearnMasteryGate({
              cognitiveType: latest.cognitiveType,
              hasCheck: latest.hasCheck,
              locked: false,
              checkPassed: recordedResult.passed,
              verifier: recordedResult.verifier,
              hintLevel: current.hintLevel,
              twinRep: settled,
              quizScore: recordedResult.score,
              testedOut: false,
              outcomeStatus: recordedResult.outcomeStatus,
              readiness: latest.masteryReadiness,
            }).satisfiesGate;
            const assistance = passAssistance({
              hintLevel: current.hintLevel,
              assisted: recordedResult.assisted,
              settledTwinRep: current.twinRep?.status === "pending" && settled?.status === "passed",
            });
            const fsrs = isCleanUnassistedPass
              ? reviewFsrsCard(current.fsrs, 3, recordedResult.ranAt)
              : current.fsrs;
            const existingMistakes = progress.mistakes ?? [];
            const misconception =
              !recordedResult.passed && recordedResult.misconceptionTag !== undefined
                ? { run: recordedResult, tag: recordedResult.misconceptionTag }
                : twinFailure?.misconceptionTag === undefined
                  ? undefined
                  : { run: twinFailure, tag: twinFailure.misconceptionTag };
            const mistakes =
              misconception !== undefined
                ? upsertActiveMistake(existingMistakes, {
                    id: mistakeId,
                    nodeSlug: latest.slug,
                    category: "concept",
                    summary: misconception.run.feedback ?? `Misconception: ${misconception.tag}`,
                    detail: `tag:${misconception.tag}${
                      misconception.run.output.trim() ? `\n${misconception.run.output.trim()}` : ""
                    }`,
                    matchTag: misconception.tag,
                    nowIso: recordedResult.ranAt,
                  })
                : isCleanUnassistedPass && assistance === "none"
                  ? advanceNodeMistakesOnCleanPass(existingMistakes, progress.evidence ?? [], {
                      nodeSlug: latest.slug,
                      observedAt: recordedResult.ranAt,
                      challengeInstanceId,
                      detectableTags,
                    })
                  : existingMistakes;
            const handoffSummary = !recordedResult.passed
              ? `Check failed on ${latest.title}${
                  recordedResult.misconceptionTag === undefined
                    ? ""
                    : ` (${recordedResult.misconceptionTag})`
                }.`
              : twinFailure !== undefined
                ? `Passed check on ${latest.title}, but Rep 2 (Twin-Rep) failed${
                    twinFailure.misconceptionTag === undefined
                      ? ""
                      : ` (${twinFailure.misconceptionTag})`
                  }.`
                : `Passed check on ${latest.title}.`;
            const checkHistory = [
              ...current.checkHistory,
              {
                ranAt: recordedResult.ranAt,
                passed: recordedResult.passed,
                ...(recordedResult.reasonCode === undefined
                  ? {}
                  : { reasonCode: recordedResult.reasonCode }),
                ...(recordedResult.misconceptionTag === undefined
                  ? {}
                  : { misconceptionTag: recordedResult.misconceptionTag }),
                ...(recordedResult.outcomeStatus === undefined
                  ? {}
                  : { outcomeStatus: recordedResult.outcomeStatus }),
                ...(recordedResult.variant === undefined
                  ? {}
                  : { variant: recordedResult.variant }),
                ...(recordedResult.assessmentRevision === undefined
                  ? {}
                  : { assessmentRevision: recordedResult.assessmentRevision }),
                ...(recordedResult.sandboxed === undefined
                  ? {}
                  : { sandboxed: recordedResult.sandboxed }),
              },
            ].slice(-CHECK_HISTORY_LIMIT);
            const keepsGold =
              latest.status === "owned" &&
              (blockedByReadiness || (recordedResult.passed && !isCleanUnassistedPass));
            const nextTwinRep =
              settled?.status === "pending" &&
              current.hintLevel < ASSISTED_HINT_LEVEL &&
              isCleanUnassistedPass
                ? undefined
                : settled;
            return Result.succeed({
              attempt: recordedResult,
              node: nextNodeProgressAfterCheck({
                current,
                status: latest.status,
                result: recordedResult,
                fsrs,
                checkHistory,
                nextTwinRep,
                keepsGold,
              }),
              mistakes,
              evidence: [
                checkEvidence({
                  id: evidenceId,
                  nodeSlug: latest.slug,
                  result: recordedResult,
                  assessor,
                  assistance,
                  challengeInstanceId,
                }),
                ...(recordedTwinRun === undefined
                  ? []
                  : [
                      checkEvidence({
                        id: twinEvidenceId,
                        nodeSlug: latest.slug,
                        result: recordedTwinRun,
                        assessor,
                        assistance: "none",
                        challengeInstanceId: hashParts([
                          "twin",
                          recordedTwinRun.assessmentRevision ?? "",
                          submission ?? recordedTwinRun.output,
                        ]),
                      }),
                    ]),
              ],
              lastSessionHandoff: {
                nodeSlug: latest.slug,
                summary: handoffSummary.slice(0, 500),
                updatedAt: recordedResult.ranAt,
              },
            });
          },
          {
            capstoneRun: {
              challengeStartedAt: before.progress.capstoneChallenge?.startedAt,
              ranAt: result.ranAt,
            },
          },
        );
      }),
    );
    yield* notifyResultSaved(committedResult);
    // Shown but not saved, and never over a failure of the node's own check.
    return twinTimedOut && result.passed && recorded.twinRep?.status === "pending"
      ? { ...recorded, attempt, twinRep: { ...recorded.twinRep, lastCheck: twinAttempt } }
      : { ...recorded, attempt };
  });

  /** For a change that is not about one lesson. */
  const saveProgress = Effect.fn("LearnService.saveProgress")(function* (
    state: Assembled,
    change: (
      latest: Assembled,
    ) => Result.Result<Omit<ProgressChange<unknown>, "value">, LearnError>,
  ) {
    const saved = yield* save(state, (latest) =>
      Result.map(change(latest), (next) => ({ ...next, value: undefined })),
    );
    return saved.state;
  });

  const setDepth: LearnService["Service"]["setDepth"] = Effect.fn("LearnService.setDepth")(
    function* (input) {
      const saved = yield* saveProgress(yield* load(input), ({ progress }) =>
        Result.succeed({ progress: { ...progress, depth: input.depth } }),
      );
      return yield* snapshot(saved);
    },
    locked,
  );

  const markRead: LearnService["Service"]["markRead"] = Effect.fn("LearnService.markRead")(
    function* (input) {
      const outcome = yield* locked(
        Effect.gen(function* () {
          const state = yield* loadForChange(input);
          const readAt = yield* now;
          const needsNoSave = (latest: Assembled, node: AssembledNode) => {
            // Practice is finished by its check, never by reading past it.
            const completesOnRead = learnNodeCompletesOnRead({
              kind: node.kind,
              hasCheck: node.hasCheck,
              handsOn: node.handsOn,
            });
            return (
              !completesOnRead || nodeProgress(latest.progress, node.slug).readAt !== undefined
            );
          };
          const readableNode = (latest: Assembled) =>
            Result.flatMap(findNode(latest, input), (node) =>
              node.status === "locked"
                ? Result.fail(
                    new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: node.slug }),
                  )
                : Result.succeed(node),
            );
          if (needsNoSave(state, yield* Effect.fromResult(readableNode(state)))) {
            return { tree: yield* snapshot(state), committedResult: undefined };
          }
          const saved = yield* save(
            state,
            (latest) =>
              Result.map(readableNode(latest), (node) => {
                const { progress } = latest;
                if (needsNoSave(latest, node)) return { progress, value: false };
                const read = { ...nodeProgress(progress, node.slug), readAt };
                return {
                  progress: {
                    ...progress,
                    lastActiveAt: readAt,
                    nodes: { ...progress.nodes, [node.slug]: read },
                  },
                  value: true,
                };
              }),
            { trackAutoWriteRevision: (changed) => changed },
          );
          return {
            tree: yield* snapshot(saved.state),
            committedResult: saved.value ? saved.committedResult : undefined,
          };
        }),
      );
      if (outcome.committedResult !== undefined) {
        yield* notifyResultSaved(outcome.committedResult);
      }
      return outcome.tree;
    },
  );

  const updateRoutes: LearnService["Service"]["updateRoutes"] = Effect.fn(
    "LearnService.updateRoutes",
  )(function* (input) {
    const change = {
      ...input.change,
      nowIso: yield* now,
      newRouteId: `route-${yield* random.uuidV4()}`,
    };
    const saved = yield* saveProgress(yield* load(input), (latest) =>
      Result.map(changeRoutes(latest, change), (routes) => ({ progress: latest.progress, routes })),
    );
    return yield* snapshot(saved);
  }, locked);

  const recordReview: LearnService["Service"]["recordReview"] = Effect.fn(
    "LearnService.recordReview",
  )(function* (input) {
    const state = yield* load(input);
    const nowIso = yield* now;
    return yield* saveNode(state, input, nowIso, ({ current, node }) =>
      node.status !== "owned"
        ? Result.fail(
            new LearnInvalidRequestError({ reason: "node-not-owned", nodeSlug: node.slug }),
          )
        : Result.succeed({
            node: { ...current, fsrs: reviewFsrsCard(current.fsrs, input.rating, nowIso) },
            lastSessionHandoff: {
              nodeSlug: node.slug,
              summary: `Reviewed ${node.title} (rating ${input.rating}/4).`.slice(0, 500),
              updatedAt: nowIso,
            },
          }),
    );
  }, locked);

  const recordMistake: LearnService["Service"]["recordMistake"] = Effect.fn(
    "LearnService.recordMistake",
  )(function* (input) {
    const state = yield* load(input);
    const nowIso = yield* now;
    const mistakeId = `mistake-${yield* random.uuidV4()}`;
    return yield* saveNode(state, input, nowIso, ({ current, node, progress }) =>
      Result.succeed({
        node: current,
        mistakes: upsertActiveMistake(progress.mistakes ?? [], {
          id: mistakeId,
          nodeSlug: node.slug,
          category: input.category,
          summary: input.summary,
          detail: input.detail,
          requiredCleanReps: input.requiredCleanReps,
          nowIso,
        }),
      }),
    );
  }, locked);

  const resolveMistake: LearnService["Service"]["resolveMistake"] = Effect.fn(
    "LearnService.resolveMistake",
  )(function* (input) {
    const state = yield* load(input);
    const nowIso = yield* now;
    const saved = yield* save(state, ({ courseId, progress }) => {
      const existing = progress.mistakes ?? [];
      const target = existing.find((candidate) => candidate.id === input.mistakeId);
      if (target === undefined) {
        return Result.fail(new LearnPatchNotFoundError({ courseId, patchId: input.mistakeId }));
      }
      // Only earned clean reps resolve a mistake; anything else set aside is dismissed, reps intact.
      const updated: LearnMistakeEntry =
        input.action === "reopen"
          ? { ...target, status: "active", cleanReps: 0, updatedAt: nowIso }
          : input.action === "resolve" && target.cleanReps >= target.requiredCleanReps
            ? { ...target, status: "resolved", updatedAt: nowIso }
            : { ...target, status: "dismissed", updatedAt: nowIso };
      return Result.succeed({
        progress: {
          ...progress,
          lastActiveAt: nowIso,
          mistakes: existing.map((candidate) => (candidate === target ? updated : candidate)),
        },
        value: target.nodeSlug,
      });
    });
    return yield* buildDocument(saved.state, yield* requireNode(saved.state, saved.value), nowIso);
  }, locked);

  const recordExternalCheck: LearnService["Service"]["recordExternalCheck"] = Effect.fn(
    "LearnService.recordExternalCheck",
  )(function* (input, options) {
    const { document, committedResult, attempt } = yield* locked(
      Effect.gen(function* () {
        const state = yield* load(input);
        const targetNode = yield* Effect.fromResult(findNode(state, input));
        const currentRevision = yield* computeNodeAssessmentRevision(targetNode, state.workspace);
        // For client-graded quizzes, honor the revision the learner actually answered so editing
        // quiz answers/thresholds mid-attempt cannot certify a revision they never saw.
        const recordedRevision =
          input.verifier === "quiz" && input.assessmentRevision !== undefined
            ? input.assessmentRevision
            : currentRevision;
        const ranAt = yield* now;
        const mistakeId = `mistake-${yield* random.uuidV4()}`;
        const evidenceId = `evidence-${yield* random.uuidV4()}`;
        return yield* saveNodeWithCommit(state, input, ranAt, ({ current, node, progress }) => {
          if (node.status === "locked") {
            return Result.fail(
              new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: node.slug }),
            );
          }
          if (options?.requireCheck && !node.hasCheck) {
            return Result.fail(
              new LearnInvalidRequestError({ reason: "lesson-has-no-check", nodeSlug: node.slug }),
            );
          }
          const blockedByReadiness = !isLearnReadinessCertifiable(node.masteryReadiness);
          const outcomeStatus =
            input.outcomeStatus ??
            (blockedByReadiness && input.passed ? ("inconclusive" as const) : undefined);
          const isInconclusive = outcomeStatus === "inconclusive";
          const passed = !isInconclusive && input.passed;
          const result: LearnCheckResult = {
            passed,
            exitCode: passed ? 0 : isInconclusive ? null : 1,
            output:
              blockedByReadiness &&
              input.passed &&
              input.outcomeStatus === undefined &&
              (input.verifier ?? "agent") === "agent"
                ? "Check could not count because this lesson needs repair."
                : input.summary,
            truncated: false,
            ...(passed || isInconclusive ? {} : { reasonCode: "exit_nonzero" as const }),
            ...(input.misconceptionTag === undefined
              ? {}
              : { misconceptionTag: input.misconceptionTag }),
            ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
            usedDirenv: false,
            ranAt,
            verifier: input.verifier ?? "agent",
            ...(input.score === undefined ? {} : { score: input.score }),
            ...(input.assisted === true ? { assisted: true } : {}),
            ...(outcomeStatus === undefined ? {} : { outcomeStatus }),
            ...(recordedRevision === undefined ? {} : { assessmentRevision: recordedRevision }),
          };
          const settled =
            current.twinRep === undefined
              ? undefined
              : // An external verifier judges the work as it stands, Rep 2 included, in one verdict.
                settleLearnTwinRep(current.twinRep, {
                  nodeCheckPassed:
                    !blockedByReadiness &&
                    passed &&
                    input.assisted !== true &&
                    evidenceSatisfiesCognitiveType({
                      cognitiveType: node.cognitiveType,
                      verifier: result.verifier,
                      quizScore: result.score,
                      outcomeStatus: result.outcomeStatus,
                      readiness: node.masteryReadiness,
                    }),
                  twinCheck: result,
                  ranAt,
                });
          const isCleanUnassistedPass = evaluateLearnMasteryGate({
            cognitiveType: node.cognitiveType,
            hasCheck: node.hasCheck,
            locked: false,
            checkPassed: passed,
            assistedPass: input.assisted,
            verifier: result.verifier,
            hintLevel: current.hintLevel,
            twinRep: settled,
            quizScore: result.score,
            testedOut: false,
            outcomeStatus: result.outcomeStatus,
            readiness: node.masteryReadiness,
          }).satisfiesGate;
          const assistance = passAssistance({
            hintLevel: current.hintLevel,
            assisted: input.assisted,
            settledTwinRep: current.twinRep?.status === "pending" && settled?.status === "passed",
          });
          const challengeInstanceId = hashParts([
            result.verifier ?? "agent",
            result.output,
            JSON.stringify(input.criteria ?? []),
            String(input.score ?? ""),
          ]);
          const fsrs = isCleanUnassistedPass
            ? reviewFsrsCard(current.fsrs, 3, ranAt)
            : current.fsrs;
          const existingMistakes = progress.mistakes ?? [];
          const failedCriteria = (input.criteria ?? [])
            .filter((criterion) => !criterion.passed)
            .map((criterion) =>
              criterion.detail ? `${criterion.label}: ${criterion.detail}` : criterion.label,
            );
          const detailParts = [
            ...(input.misconceptionTag === undefined ? [] : [`tag:${input.misconceptionTag}`]),
            ...failedCriteria,
            ...(result.output.trim() ? [result.output.trim()] : []),
          ];
          const mistakes =
            !passed &&
            !isInconclusive &&
            (input.misconceptionTag !== undefined || input.mistakeCategory !== undefined)
              ? upsertActiveMistake(existingMistakes, {
                  id: mistakeId,
                  nodeSlug: node.slug,
                  category: input.mistakeCategory ?? "concept",
                  summary:
                    input.feedback?.trim() ||
                    result.output.trim() ||
                    (input.misconceptionTag
                      ? `Misconception: ${input.misconceptionTag}`
                      : `Check failed on ${node.title}`),
                  detail: detailParts.length > 0 ? detailParts.join("\n") : undefined,
                  matchTag: input.misconceptionTag,
                  nowIso: ranAt,
                })
              : isCleanUnassistedPass && assistance === "none"
                ? advanceNodeMistakesOnCleanPass(existingMistakes, progress.evidence ?? [], {
                    nodeSlug: node.slug,
                    observedAt: ranAt,
                    challengeInstanceId,
                    detectableTags: [],
                  })
                : existingMistakes;
          const handoffSummary =
            result.output.trim() ||
            (passed
              ? `Passed external check on ${node.title}.`
              : isInconclusive
                ? `Inconclusive external check on ${node.title}.`
                : `External check failed on ${node.title}.`);
          const checkHistory = [
            ...current.checkHistory,
            {
              ranAt,
              passed,
              ...(result.reasonCode === undefined ? {} : { reasonCode: result.reasonCode }),
              ...(result.misconceptionTag === undefined
                ? {}
                : { misconceptionTag: result.misconceptionTag }),
              ...(result.outcomeStatus === undefined
                ? {}
                : { outcomeStatus: result.outcomeStatus }),
              ...(result.assessmentRevision === undefined
                ? {}
                : { assessmentRevision: result.assessmentRevision }),
            },
          ].slice(-CHECK_HISTORY_LIMIT);
          const quizAttempts =
            input.quizAnswers === undefined
              ? current.quizAttempts
              : [
                  ...(current.quizAttempts ?? []),
                  {
                    ranAt,
                    passed,
                    ...(input.assisted === true ? { assisted: true } : {}),
                    answers: input.quizAnswers,
                  },
                ].slice(-QUIZ_ATTEMPT_LIMIT);
          // Neither a retry with answers shown, a model verdict, nor an inconclusive/unavailable
          // check revokes Gold already earned with valid evidence, and an agent's negative or
          // inconclusive opinion never revokes an already-earned Silver pass either.
          const keepsGold =
            node.status === "owned" &&
            (blockedByReadiness ||
              isInconclusive ||
              result.verifier === "agent" ||
              (passed && (!isCleanUnassistedPass || input.assisted === true)));
          const nextTwinRep =
            settled?.status === "pending" &&
            current.hintLevel < ASSISTED_HINT_LEVEL &&
            isCleanUnassistedPass
              ? undefined
              : settled;
          return Result.succeed({
            evidence: [
              checkEvidence({
                id: evidenceId,
                nodeSlug: node.slug,
                result,
                assessor: result.verifier === "agent" ? "model" : "deterministic",
                assistance,
                challengeInstanceId,
              }),
            ],
            attempt: result,
            node: nextNodeProgressAfterCheck({
              current,
              status: node.status,
              result,
              criteria: input.criteria,
              fsrs,
              checkHistory,
              quizAttempts,
              nextTwinRep,
              keepsGold,
            }),
            mistakes,
            lastSessionHandoff: {
              nodeSlug: node.slug,
              summary: handoffSummary.slice(0, 500),
              updatedAt: ranAt,
            },
          });
        });
      }),
    );
    yield* notifyResultSaved(committedResult);
    return { ...document, attempt };
  });

  const utf8 = new TextEncoder();

  const verifyObservation: LearnService["Service"]["verifyObservation"] = Effect.fn(
    "LearnService.verifyObservation",
  )(function* (input) {
    const outcome = yield* locked(
      Effect.gen(function* () {
        const serialized = yield* encodeJsonEffect(input.observation).pipe(
          Effect.mapError(
            (cause) =>
              new LearnInvalidRequestError({
                reason: "observation-too-large",
                nodeSlug: input.nodeSlug,
                cause,
              }),
          ),
        );
        if (utf8.encode(serialized).byteLength > LEARN_OBSERVATION_MAX_BYTES) {
          return yield* new LearnInvalidRequestError({
            reason: "observation-too-large",
            nodeSlug: input.nodeSlug,
          });
        }
        const state = yield* load(input);
        const node = yield* Effect.fromResult(findNode(state, input));
        if (node.status === "locked") {
          return yield* new LearnInvalidRequestError({
            reason: "node-locked",
            nodeSlug: node.slug,
          });
        }
        const currentProgress = nodeProgress(state.progress, node.slug);
        const twinVisualCheck =
          currentProgress.hintLevel >= ASSISTED_HINT_LEVEL &&
          currentProgress.twinRep?.status === "pending" &&
          currentProgress.twinRep.startedAt !== undefined
            ? currentProgress.twinRep.visualCheck
            : undefined;
        const predicates = twinVisualCheck?.predicates ?? node.visualCheck?.predicates ?? [];
        const evaluation = evaluateLearnUiPredicates(input.observation, predicates, {
          windowTitle: input.windowTitle,
        });
        if (evaluation.verdict === "inconclusive") {
          return {
            result: { verdict: "inconclusive" } satisfies LearnVerifyObservationResult,
            committedResult: undefined,
          };
        }
        const ranAt = yield* now;
        const currentRevision =
          twinVisualCheck !== undefined
            ? computeVisualCheckRevision(twinVisualCheck)
            : yield* computeNodeAssessmentRevision(node, state.workspace);
        const evidenceId = `evidence-${yield* random.uuidV4()}`;
        const challengeInstanceId = hashParts(["uia", serialized, input.windowTitle ?? ""]);
        const passed = evaluation.verdict === "pass";
        const blockedByReadiness = !isLearnReadinessCertifiable(node.masteryReadiness);
        const result: LearnCheckResult = {
          passed,
          exitCode: null,
          output: evaluation.output,
          truncated: false,
          ...(passed ? {} : { reasonCode: "assertion_failed" as const }),
          usedDirenv: false,
          ranAt,
          verifier: "uia",
          ...(twinVisualCheck !== undefined ? { variant: "twin" as const } : {}),
          ...(blockedByReadiness && passed ? { outcomeStatus: "inconclusive" as const } : {}),
          ...(currentRevision === undefined ? {} : { assessmentRevision: currentRevision }),
        };
        const { document: updatedNode, committedResult } = yield* saveNodeWithCommit(
          state,
          input,
          ranAt,
          ({ current, node, progress }) => {
            const settled =
              current.twinRep === undefined
                ? undefined
                : settleLearnTwinRep(current.twinRep, {
                    nodeCheckPassed:
                      !blockedByReadiness &&
                      passed &&
                      evidenceSatisfiesCognitiveType({
                        cognitiveType: node.cognitiveType,
                        verifier: result.verifier,
                        outcomeStatus: result.outcomeStatus,
                        readiness: node.masteryReadiness,
                      }),
                    // An observation check never runs a shell twin rep; only pass twinCheck without one.
                    ...(current.twinRep.checkSpec === undefined ? { twinCheck: result } : {}),
                    ranAt,
                    checkStartedAt: ranAt,
                  });
            const isCleanUnassistedPass = evaluateLearnMasteryGate({
              cognitiveType: node.cognitiveType,
              hasCheck: node.hasCheck,
              locked: false,
              checkPassed: passed,
              verifier: result.verifier,
              hintLevel: current.hintLevel,
              twinRep: settled,
              testedOut: false,
              outcomeStatus: result.outcomeStatus,
              readiness: node.masteryReadiness,
            }).satisfiesGate;
            const assistance = passAssistance({
              hintLevel: current.hintLevel,
              settledTwinRep: current.twinRep?.status === "pending" && settled?.status === "passed",
            });
            const fsrs = isCleanUnassistedPass
              ? reviewFsrsCard(current.fsrs, 3, ranAt)
              : current.fsrs;
            const existingMistakes = progress.mistakes ?? [];
            const mistakes =
              isCleanUnassistedPass && assistance === "none"
                ? advanceNodeMistakesOnCleanPass(existingMistakes, progress.evidence ?? [], {
                    nodeSlug: node.slug,
                    observedAt: ranAt,
                    challengeInstanceId,
                    detectableTags: [],
                  })
                : existingMistakes;
            const handoffSummary = passed
              ? `Passed UI check on ${node.title}.`
              : `UI check failed on ${node.title}.`;
            const checkHistory = [
              ...current.checkHistory,
              {
                ranAt,
                passed,
                ...(result.reasonCode === undefined ? {} : { reasonCode: result.reasonCode }),
                ...(result.outcomeStatus === undefined
                  ? {}
                  : { outcomeStatus: result.outcomeStatus }),
                ...(result.variant === undefined ? {} : { variant: result.variant }),
                ...(result.assessmentRevision === undefined
                  ? {}
                  : { assessmentRevision: result.assessmentRevision }),
              },
            ].slice(-CHECK_HISTORY_LIMIT);
            const keepsGold =
              node.status === "owned" && (blockedByReadiness || (passed && !isCleanUnassistedPass));
            const nextTwinRep =
              settled?.status === "pending" &&
              current.hintLevel < ASSISTED_HINT_LEVEL &&
              isCleanUnassistedPass
                ? undefined
                : settled;
            return Result.succeed({
              node: nextNodeProgressAfterCheck({
                current,
                status: node.status,
                result,
                criteria: evaluation.criteria,
                fsrs,
                checkHistory,
                nextTwinRep,
                keepsGold,
              }),
              mistakes,
              evidence: [
                checkEvidence({
                  id: evidenceId,
                  nodeSlug: node.slug,
                  result,
                  assessor: "deterministic",
                  assistance,
                  challengeInstanceId,
                }),
              ],
              lastSessionHandoff: {
                nodeSlug: node.slug,
                summary: handoffSummary.slice(0, 500),
                updatedAt: ranAt,
              },
            });
          },
          {
            capstoneRun: {
              challengeStartedAt: state.progress.capstoneChallenge?.startedAt,
              ranAt,
            },
          },
        );
        return {
          result: {
            verdict: evaluation.verdict,
            ...(evaluation.criteria.length === 0 ? {} : { criteria: evaluation.criteria }),
            node: updatedNode,
          } satisfies LearnVerifyObservationResult,
          committedResult,
        };
      }),
    );
    if (outcome.committedResult !== undefined) {
      yield* notifyResultSaved(outcome.committedResult);
    }
    return outcome.result;
  });

  const proposeJournal: LearnService["Service"]["proposeJournal"] = Effect.fn(
    "LearnService.proposeJournal",
  )(function* (input) {
    const state = yield* loadForChange(input);
    if (input.nodeSlug !== undefined) {
      yield* requireNode(state, input.nodeSlug);
    }
    const createdAt = yield* now;
    const summary = (input.summary?.trim() || input.text.trim()).slice(0, 500);
    const proposal: LearnJournalProposal = {
      id: `journal-proposal-${yield* random.uuidV4()}`,
      courseId: state.courseId,
      kind: input.kind,
      text: input.text.trim(),
      summary,
      ...(input.nodeSlug === undefined ? {} : { nodeSlug: input.nodeSlug }),
      status: "pending",
      createdAt,
      updatedAt: createdAt,
    };
    yield* overlay.writeJournalProposals(state.workspace, state.courseId, [
      ...state.journalProposals,
      proposal,
    ]);
    return proposal;
  }, locked);

  const appendJournal: LearnService["Service"]["appendJournal"] = Effect.fn(
    "LearnService.appendJournal",
  )(function* (input) {
    const state = yield* loadForChange(input);
    if (input.nodeSlug !== undefined) {
      yield* requireNode(state, input.nodeSlug);
    }
    // Accepting a proposal twice (retry, double-click) must not append a duplicate entry.
    const proposal =
      input.proposalId === undefined
        ? undefined
        : state.journalProposals.find(
            (candidate) => candidate.id === input.proposalId && candidate.status === "pending",
          );
    if (input.proposalId !== undefined && proposal === undefined) {
      return yield* new LearnJournalEntryNotFoundError({
        courseId: state.courseId,
        entryId: input.proposalId,
      });
    }
    const createdAt = yield* now;
    const entry: LearnJournalEntry = {
      id: `journal-${yield* random.uuidV4()}`,
      kind: input.kind,
      text: input.text.trim(),
      ...(input.nodeSlug === undefined ? {} : { nodeSlug: input.nodeSlug }),
      createdAt,
    };
    const nextJournal = [...state.journal, entry];
    yield* overlay.writeJournal(state.workspace, nextJournal);
    const nextProposals = state.journalProposals.filter(({ id }) => id !== proposal?.id);
    if (proposal !== undefined) {
      yield* overlay.writeJournalProposals(state.workspace, state.courseId, nextProposals);
    }
    return yield* snapshot({ ...state, journal: nextJournal, journalProposals: nextProposals });
  }, locked);

  const removeJournalEntry: LearnService["Service"]["removeJournalEntry"] = Effect.fn(
    "LearnService.removeJournalEntry",
  )(function* (input) {
    const state = yield* loadForChange(input);
    const pendingProposal = state.journalProposals.find(
      (candidate) => candidate.id === input.entryId && candidate.status === "pending",
    );
    if (pendingProposal !== undefined) {
      const nextProposals = state.journalProposals.filter(({ id }) => id !== pendingProposal.id);
      yield* overlay.writeJournalProposals(state.workspace, state.courseId, nextProposals);
      return yield* snapshot({ ...state, journalProposals: nextProposals });
    }
    const nextJournal = state.journal.filter((entry) => entry.id !== input.entryId);
    if (nextJournal.length === state.journal.length) {
      return yield* new LearnJournalEntryNotFoundError({
        courseId: state.courseId,
        entryId: input.entryId,
      });
    }
    yield* overlay.writeJournal(state.workspace, nextJournal);
    return yield* snapshot({ ...state, journal: nextJournal });
  }, locked);

  const requireCluster = (state: Assembled, clusterId: string) => {
    const declared = state.course.clusters?.find((cluster) => cluster.id === clusterId);
    const members = state.nodes.filter((node) => node.cluster === clusterId);
    if (declared === undefined && members.length === 0) {
      return Effect.fail(new LearnClusterNotFoundError({ courseId: state.courseId, clusterId }));
    }
    return Effect.succeed({
      id: clusterId,
      title: declared?.title ?? clusterId,
      members,
    });
  };

  const testOutCluster: LearnService["Service"]["testOutCluster"] = Effect.fn(
    "LearnService.testOutCluster",
  )(function* (input) {
    const outcome = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadForChange(input);
        const cluster = yield* requireCluster(state, input.clusterId);
        const evaluation = evaluateClusterTestOut({
          nodes: cluster.members.map((node) => ({
            slug: node.slug,
            cognitiveType: node.cognitiveType,
            kind: node.kind,
            readiness: node.masteryReadiness,
          })),
          score: input.score,
          unassisted: input.unassisted,
        });
        if (!evaluation.passed) {
          return {
            result: {
              passed: false,
              testedOutSlugs: [],
              excludedSlugs: evaluation.excludedSlugs,
              tree: yield* snapshot(state),
            } satisfies LearnTestOutClusterResult,
            committedResult: undefined,
          };
        }
        const ranAt = yield* now;
        const summary =
          input.summary?.trim() ||
          `Cluster diagnostic test-out passed (${Math.round(input.score * 100)}%).`;
        const saved = yield* save(
          state,
          (latest) => {
            const { progress } = latest;
            const nodes = { ...progress.nodes };
            const testedOut = new Set<string>();
            const settled = new Set<string>();
            // Testing out a node can unlock the next eligible one, so statuses are re-derived per round; a
            // node still locked (e.g. behind an excluded procedure) is never written as tested out.
            let current = latest;
            let advanced = true;
            while (advanced) {
              advanced = false;
              for (const slug of evaluation.eligibleSlugs) {
                if (settled.has(slug)) continue;
                const assembledNode = current.bySlug.get(slug);
                if (assembledNode?.status === "locked") continue;
                settled.add(slug);
                const nodeState = nodeProgress(progress, slug);
                // Preserve nodes the learner already earned directly so Redo never wipes real mastery.
                if (assembledNode?.status === "owned" && nodeState.testedOut !== true) continue;
                const result: LearnCheckResult = {
                  passed: true,
                  exitCode: 0,
                  output: summary,
                  truncated: false,
                  usedDirenv: false,
                  ranAt,
                  verifier: "quiz",
                  score: input.score,
                };
                nodes[slug] = {
                  ...withoutPassedAssessmentRevision(
                    withoutLastRecheckFailure(withoutTwinRep(withoutCheckCriteria(nodeState))),
                  ),
                  hintLevel: 0,
                  lastCheck: result,
                  fsrs: reviewFsrsCard(nodeState.fsrs, 3, ranAt),
                  testedOut: true,
                  checkHistory: [...nodeState.checkHistory, { ranAt, passed: true }].slice(
                    -CHECK_HISTORY_LIMIT,
                  ),
                };
                testedOut.add(slug);
                advanced = true;
              }
              if (advanced) {
                current = assemble(latest, {
                  ...latest.results,
                  progress: { ...progress, nodes: { ...nodes } },
                });
              }
            }
            const testedOutSlugs = evaluation.eligibleSlugs.filter((slug) => testedOut.has(slug));
            return Result.succeed({
              progress: {
                ...progress,
                nodes,
                lastActiveAt: ranAt,
                ...(testedOutSlugs.length === 0
                  ? {}
                  : {
                      lastSessionHandoff: {
                        nodeSlug: testedOutSlugs[0]!,
                        summary:
                          `Tested out ${testedOutSlugs.length} node(s) in cluster ${cluster.title}.`.slice(
                            0,
                            500,
                          ),
                        updatedAt: ranAt,
                      },
                    }),
              },
              value: testedOutSlugs,
            });
          },
          { trackAutoWriteRevision: (slugs) => slugs.length > 0 },
        );
        return {
          result: {
            passed: true,
            testedOutSlugs: saved.value,
            excludedSlugs: evaluation.excludedSlugs,
            tree: yield* snapshot(saved.state),
          } satisfies LearnTestOutClusterResult,
          committedResult: saved.value.length > 0 ? saved.committedResult : undefined,
        };
      }),
    );
    if (outcome.committedResult !== undefined) {
      yield* notifyResultSaved(outcome.committedResult);
    }
    return outcome.result;
  });

  const redoCluster: LearnService["Service"]["redoCluster"] = Effect.fn("LearnService.redoCluster")(
    function* (input) {
      const outcome = yield* locked(
        Effect.gen(function* () {
          const state = yield* load(input);
          const cluster = yield* requireCluster(state, input.clusterId);
          const nowIso = yield* now;
          const saved = yield* save(
            state,
            ({ progress }) => {
              const testedOut = new Set(
                cluster.members
                  .map((member) => member.slug)
                  .filter((slug) => nodeProgress(progress, slug).testedOut === true),
              );
              const [firstResetSlug] = testedOut;
              return Result.succeed({
                progress: {
                  ...progress,
                  nodes: Object.fromEntries(
                    Object.entries(progress.nodes).map(([slug, entry]) => [
                      slug,
                      testedOut.has(slug) ? withoutTestOut(entry) : entry,
                    ]),
                  ),
                  lastActiveAt: nowIso,
                  ...(firstResetSlug === undefined
                    ? {}
                    : {
                        lastSessionHandoff: {
                          nodeSlug: firstResetSlug,
                          summary:
                            `Reset tested-out nodes in cluster ${cluster.title} to practice again.`.slice(
                              0,
                              500,
                            ),
                          updatedAt: nowIso,
                        },
                      }),
                },
                value: testedOut.size > 0,
              });
            },
            { trackAutoWriteRevision: (changed) => changed },
          );
          return {
            tree: yield* snapshot(saved.state),
            committedResult: saved.value ? saved.committedResult : undefined,
          };
        }),
      );
      if (outcome.committedResult !== undefined) {
        yield* notifyResultSaved({ ...outcome.committedResult, invalidateOnly: true });
      }
      return outcome.tree;
    },
  );

  // A plain digest of a small multiple-choice answer key would reveal it by enumeration.
  const pretestKey = yield* random.randomBytes(32).pipe(Effect.orDie);
  const pretestRevision = (
    state: Assembled,
    sample: Pick<ReturnType<typeof sampleLearnPretest>, "questions" | "answerKey">,
    target?: string,
  ) =>
    NodeCrypto.createHmac("sha256", pretestKey)
      .update(
        JSON.stringify([
          state.courseId,
          LearnCourseResults.learnResultsKeyOf(state.results.found),
          target,
          sample.questions,
          sample.answerKey,
        ]),
      )
      .digest("hex");

  /** The source as its course has it now, or why it proves nothing. */
  const readKnownIdeaSource = Effect.fnUntraced(function* (source: LearnKnownIdeaSource) {
    const read = yield* lookAtKnowledge(source).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not read the course where the learner showed an idea.", {
          courseUid: source.courseUid,
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );
    if (read === undefined) return "unavailable";
    const { knowledge, resultsKey } = read;
    if (knowledge.courseUid !== undefined && knowledge.courseUid !== source.courseUid) {
      return "unavailable";
    }
    const [lesson] = matchLessons([{ id: source.lessonId, slug: source.slug }], knowledge.lessons);
    if (lesson?.state === "unknown") return "unavailable";
    if (lesson?.state !== "alone") return "not-alone";
    const shownIn = knowledge.lessons.find(({ slug }) => slug === lesson.shownIn);
    return { courseUid: source.courseUid, title: knowledge.title, resultsKey, lesson, shownIn };
  });
  type ReadKnownIdeaSource = Exclude<
    Effect.Success<ReturnType<typeof readKnownIdeaSource>>,
    string
  >;

  /** Undefined unless one passed check-in really says something about this open article. */
  const knownIdeaCheck = (
    state: Assembled,
    lesson: LearnGetKnownIdeasInput,
    source: ReadKnownIdeaSource,
  ) => {
    // Another course can sit in the folder by now.
    const { courseUid = lesson.courseUid } = state.results.found;
    if (courseUid !== lesson.courseUid) return undefined;
    const article = Result.getOrUndefined(findNode(state, lesson));
    if (
      article === undefined ||
      article.kind !== "article" ||
      article.isOverlaySplit ||
      article.cluster === undefined ||
      article.readiness === "planned" ||
      article.status === "locked" ||
      !learnNodeCompletesOnRead(article) ||
      nodeProgress(state.progress, article.slug).readAt !== undefined
    ) {
      return undefined;
    }
    const checkIn = state.nodes.find(
      (node) =>
        node.kind === "quiz" &&
        node.role !== "capstone" &&
        !node.isOverlaySplit &&
        node.cluster === article.cluster &&
        collectLearnTransitivePrerequisites(state.nodes, node.slug).has(article.slug),
    );
    if (checkIn === undefined || checkIn.readiness === "planned") return undefined;
    const earned = nodeProgress(state.progress, checkIn.slug);
    if (earned.testedOut === true || earned.lastCheck?.passed === true) return undefined;
    const sample = wholeLearnCheckIn(quizCandidate(checkIn));
    if (sample === undefined) return undefined;
    const checkInCounts = checkIn.status !== "locked";
    const target = JSON.stringify([
      article.slug,
      checkInCounts,
      source.courseUid,
      source.resultsKey,
      source.lesson.slug,
      source.lesson.shownIn,
    ]);
    return {
      article,
      checkIn,
      checkInCounts,
      sample,
      sampleRevision: pretestRevision(state, sample, target),
    };
  };

  const getKnownIdeaCheck: LearnService["Service"]["getKnownIdeaCheck"] = Effect.fn(
    "LearnService.getKnownIdeaCheck",
  )(function* (input) {
    const state = yield* load(input.article);
    if (state.results.issue !== undefined) return undefined;
    const source = yield* readKnownIdeaSource(input.source);
    if (typeof source === "string") return undefined;
    const check = knownIdeaCheck(state, input.article, source);
    if (check === undefined) return undefined;
    const { lessonId, slug, title } = source.lesson;
    return {
      _tag: "Check",
      source: {
        courseUid: source.courseUid,
        ...(lessonId === undefined ? {} : { lessonId }),
        slug,
        title,
        status: "here",
        courseTitle: source.title,
      },
      ...(source.shownIn === undefined ? {} : { shownInTitle: source.shownIn.title }),
      articleTitle: check.article.title,
      checkInTitle: check.checkIn.title,
      checkInCounts: check.checkInCounts,
      sampleRevision: check.sampleRevision,
      questions: check.sample.questions,
    };
  });

  const submitKnownIdeaCheck: LearnService["Service"]["submitKnownIdeaCheck"] = Effect.fn(
    "LearnService.submitKnownIdeaCheck",
  )(function* (input) {
    const unsaved = (result: LearnSubmitKnownIdeasResult) => ({ result, announce: Effect.void });
    const { answers, sampleRevision, unassisted } = input.article;
    const source = yield* readKnownIdeaSource(input.source);
    if (source === "unavailable") return unsaved({ _tag: "SourceUnavailable" });
    if (source === "not-alone") return unsaved({ _tag: "Changed" });
    const state = yield* loadForChange(input.article);
    const seen = (latest: Assembled) => {
      const check = knownIdeaCheck(latest, input.article, source);
      return check?.sampleRevision === sampleRevision ? check : undefined;
    };
    const check = seen(state);
    if (check === undefined) return unsaved({ _tag: "Changed" });
    const { correctCount, totalCount } = gradeLearnPretest(check.sample, answers);
    if (!unassisted || correctCount < totalCount) return unsaved({ _tag: "Failed" });

    const at = yield* now;
    const changed = new LearnInvalidRequestError({ reason: "pretest-changed" });
    const saved = yield* save(
      state,
      (latest) => {
        const current = seen(latest);
        if (current === undefined) return Result.fail(changed);
        const { progress } = latest;
        const { article, checkIn, checkInCounts } = current;
        return Result.succeed({
          progress: {
            ...progress,
            lastActiveAt: at,
            nodes: {
              ...progress.nodes,
              [article.slug]: { ...nodeProgress(progress, article.slug), readAt: at },
              ...(checkInCounts
                ? {
                    [checkIn.slug]: testedOutProgress(
                      nodeProgress(progress, checkIn.slug),
                      at,
                      1,
                      "Known idea check",
                    ),
                  }
                : {}),
            },
          },
          value: checkInCounts,
        });
      },
      { trackAutoWriteRevision: true },
    ).pipe(
      Effect.catchIf(
        (error) => error === changed,
        () => Effect.undefined,
      ),
    );
    if (saved === undefined) return unsaved({ _tag: "Changed" });
    return {
      result: {
        _tag: "Passed" as const,
        checkInCounted: saved.value,
        tree: yield* snapshot(saved.state),
      },
      announce: notifyResultSaved(saved.committedResult),
    };
  }, locked);

  const unlockCheck = (state: Assembled, input: LearnGetUnlockCheckInput) =>
    Result.flatMap(findNode(state, input), (node) => {
      if (node.status !== "locked") {
        return Result.fail(new LearnInvalidRequestError({ reason: "unlock-check-unavailable" }));
      }
      const { blockers, sample } = unlockCheckFor(state, node);
      if (
        blockers.some(
          (blocker) => blocker.cognitiveType === "procedure" || blocker.cognitiveType === "design",
        )
      ) {
        return Result.fail(
          new LearnInvalidRequestError({ reason: "hands-on-prerequisite-required" }),
        );
      }
      if (!sample.available) {
        return Result.fail(new LearnInvalidRequestError({ reason: "unlock-check-unavailable" }));
      }
      const sampleRevision = pretestRevision(state, sample, node.slug);
      return Result.succeed({ node, blockers, sample, sampleRevision });
    });

  const getUnlockCheck: LearnService["Service"]["getUnlockCheck"] = Effect.fn(
    "LearnService.getUnlockCheck",
  )(function* (input) {
    const state = yield* load(input);
    yield* requireResults(state);
    const { sample, sampleRevision } = yield* Effect.fromResult(unlockCheck(state, input));
    return { questions: sample.questions, sampleRevision };
  });

  const unlockByCheck: LearnService["Service"]["unlockByCheck"] = Effect.fn(
    "LearnService.unlockByCheck",
  )(function* (input) {
    const saved = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadForChange(input);
        const ranAt = yield* now;
        return yield* save(
          state,
          (latest) =>
            Result.flatMap(
              unlockCheck(latest, input),
              ({ node, blockers, sample, sampleRevision }) => {
                if (input.sampleRevision !== sampleRevision) {
                  return Result.fail(
                    new LearnInvalidRequestError({ reason: "unlock-check-changed" }),
                  );
                }
                const { score } = gradeLearnPretest(sample, input.answers);
                if (!input.unassisted || score < LEARN_MASTERY_QUIZ_THRESHOLD) {
                  return Result.fail(
                    new LearnInvalidRequestError({ reason: "unlock-check-failed" }),
                  );
                }
                const nodes = { ...latest.progress.nodes };
                for (const blocker of blockers) {
                  const current = nodeProgress(latest.progress, blocker.slug);
                  // Redo can temporarily lock a directly earned pass behind an earlier prerequisite.
                  if (
                    current.testedOut !== true &&
                    masteryBeforeLocks(blocker, current).status === "owned"
                  )
                    continue;
                  nodes[blocker.slug] = testedOutProgress(
                    current,
                    ranAt,
                    score,
                    "Prerequisite check",
                  );
                }
                const progress = {
                  ...latest.progress,
                  nodes,
                  lastActiveAt: ranAt,
                  activeNodeSlug: node.slug,
                };
                const updated = assemble(latest, { ...latest.results, progress });
                if (updated.bySlug.get(node.slug)?.status === "locked") {
                  return Result.fail(
                    new LearnInvalidRequestError({ reason: "unlock-check-unavailable" }),
                  );
                }
                return Result.succeed({ progress, value: undefined });
              },
            ),
          { trackAutoWriteRevision: true },
        );
      }),
    );
    yield* notifyResultSaved(saved.committedResult);
    return yield* snapshot(saved.state);
  });

  const remainingHandsOn = (state: Assembled, slugs: ReadonlyArray<string>) =>
    slugs.filter((slug) => {
      const node = state.bySlug.get(slug);
      return node !== undefined && !isLearnNodeDone(node);
    });

  const getPretest: LearnService["Service"]["getPretest"] = Effect.fn("LearnService.getPretest")(
    function* (input) {
      const state = yield* load(input);
      const sample = samplePretestForState(state);
      const pretest = currentPretestOf(state);
      return {
        available: sample.available,
        sampleRevision: pretestRevision(state, sample),
        questions: sample.questions,
        eligibleNodeCount: sample.eligibleNodeCount,
        handsOnNodeCount: remainingHandsOn(state, sample.handsOnSlugs).length,
        ...(pretest === undefined ? {} : { pretest }),
      } satisfies LearnGetPretestResult;
    },
  );

  const submitPretest: LearnService["Service"]["submitPretest"] = Effect.fn(
    "LearnService.submitPretest",
  )(function* (input) {
    const outcome = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadForChange(input);
        const sample = samplePretestForState(state);
        if (!sample.available) {
          return yield* new LearnInvalidRequestError({ reason: "pretest-unavailable" });
        }
        if (input.sampleRevision !== pretestRevision(state, sample)) {
          return yield* new LearnInvalidRequestError({ reason: "pretest-changed" });
        }
        const grading = gradeLearnPretest(sample, input.answers);
        const ranAt = yield* now;
        const saved = yield* save(
          state,
          (latest) => {
            const { progress } = latest;
            const nodes = { ...progress.nodes };
            const qualifiedSlugs = grading.qualifiedNodeSlugs.filter((slug) =>
              latest.bySlug.has(slug),
            );
            const testedOut = new Set<string>();
            const settled = new Set<string>();
            // Testing out a concept node can unlock downstream concept nodes, so statuses are
            // re-derived per round; a node still locked behind an excluded procedure/design node
            // is never marked tested out.
            let current = latest;
            let advanced = true;
            while (advanced) {
              advanced = false;
              for (const slug of qualifiedSlugs) {
                if (settled.has(slug)) continue;
                const assembledNode = current.bySlug.get(slug);
                if (assembledNode === undefined || assembledNode.status === "locked") continue;
                settled.add(slug);
                const nodeState = nodeProgress(progress, slug);
                // Preserve nodes the learner already earned directly so pretest never wipes real mastery.
                if (assembledNode.status === "owned" && nodeState.testedOut !== true) continue;
                const nodeScore = grading.nodeScores.get(slug) ?? 1;
                nodes[slug] = testedOutProgress(nodeState, ranAt, nodeScore, "Course pretest");
                testedOut.add(slug);
                advanced = true;
              }
              if (advanced) {
                current = assemble(latest, {
                  ...latest.results,
                  progress: { ...progress, nodes: { ...nodes } },
                });
              }
            }
            const testedOutSlugs = qualifiedSlugs.filter((slug) => testedOut.has(slug));
            const mergedTestedOutSlugs = [
              ...new Set([...(progress.pretest?.testedOutSlugs ?? []), ...testedOutSlugs]),
            ];
            return Result.succeed({
              progress: {
                ...progress,
                nodes,
                lastActiveAt: ranAt,
                pretest: {
                  status: "completed" as const,
                  at: ranAt,
                  score: grading.score,
                  testedOutSlugs: mergedTestedOutSlugs,
                },
                ...(testedOutSlugs.length === 0
                  ? {}
                  : {
                      lastSessionHandoff: {
                        nodeSlug: testedOutSlugs[0]!,
                        summary:
                          `Skipped ${testedOutSlugs.length} concept lesson(s) via course pretest.`.slice(
                            0,
                            500,
                          ),
                        updatedAt: ranAt,
                      },
                    }),
              },
              value: testedOutSlugs,
            });
          },
          { trackAutoWriteRevision: (slugs) => slugs.length > 0 },
        );
        return {
          result: {
            score: grading.score,
            correctCount: grading.correctCount,
            totalCount: grading.totalCount,
            testedOutSlugs: saved.value,
            handsOnSlugs: remainingHandsOn(saved.state, sample.handsOnSlugs),
            tree: yield* snapshot(saved.state),
          } satisfies LearnSubmitPretestResult,
          committedResult: saved.value.length > 0 ? saved.committedResult : undefined,
        };
      }),
    );
    if (outcome.committedResult !== undefined) {
      yield* notifyResultSaved(outcome.committedResult);
    }
    return outcome.result;
  });

  const dismissPretest: LearnService["Service"]["dismissPretest"] = Effect.fn(
    "LearnService.dismissPretest",
  )(function* (input) {
    const outcome = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadForChange(input);
        if (state.progress.pretest !== undefined) {
          return { state };
        }
        const nowIso = yield* now;
        const saved = yield* save(
          state,
          ({ progress }) => {
            if (progress.pretest !== undefined) {
              return Result.succeed({ progress, value: undefined });
            }
            return Result.succeed({
              progress: {
                ...progress,
                pretest: {
                  status: "dismissed" as const,
                  at: nowIso,
                  testedOutSlugs: [],
                },
              },
              value: undefined,
            });
          },
          { trackAutoWriteRevision: () => false },
        );
        return { state: saved.state };
      }),
    );
    return yield* snapshot(outcome.state);
  });

  const startCapstoneChallenge: LearnService["Service"]["startCapstoneChallenge"] = Effect.fn(
    "LearnService.startCapstoneChallenge",
  )(function* (input) {
    const saved = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadForChange(input);
        const startedAt = yield* now;
        return yield* saveProgress(state, (latest) =>
          Result.flatMap(findNode(latest, { nodeSlug: input.capstoneSlug }), (node) => {
            const { progress } = latest;
            const current = progress.capstoneChallenge;
            if (current?.completedAt !== undefined) {
              return Result.fail(
                new LearnInvalidRequestError({ reason: "capstone-challenge-finished" }),
              );
            }
            if (earlyCapstoneOf(latest)?.slug !== node.slug) {
              return Result.fail(
                new LearnInvalidRequestError({
                  reason: "capstone-challenge-unavailable",
                  nodeSlug: node.slug,
                }),
              );
            }
            return Result.succeed({
              progress: {
                ...progress,
                activeNodeSlug: node.slug,
                lastActiveAt: startedAt,
                capstoneChallenge:
                  current?.capstoneSlug === node.slug
                    ? current
                    : { capstoneSlug: node.slug, startedAt },
              },
            });
          }),
        );
      }),
    );
    return yield* snapshot(saved);
  });

  const cancelCapstoneChallenge: LearnService["Service"]["cancelCapstoneChallenge"] = Effect.fn(
    "LearnService.cancelCapstoneChallenge",
  )(function* (input) {
    const saved = yield* locked(
      Effect.gen(function* () {
        const state = yield* loadForChange(input);
        return yield* saveProgress(state, ({ progress }) => {
          const { capstoneChallenge, ...rest } = progress;
          return capstoneChallenge?.completedAt === undefined
            ? Result.succeed({ progress: rest })
            : Result.fail(new LearnInvalidRequestError({ reason: "capstone-challenge-finished" }));
        });
      }),
    );
    return yield* snapshot(saved);
  });

  const dismissEscalation: LearnService["Service"]["dismissEscalation"] = Effect.fn(
    "LearnService.dismissEscalation",
  )(function* (input) {
    const state = yield* loadForChange(input);
    const saved = yield* save(state, (latest) =>
      Result.map(findNode(latest, input), (node) => {
        const { progress } = latest;
        const streak = countLearnFailureStreak(nodeProgress(progress, node.slug).checkHistory);
        return {
          progress: {
            ...progress,
            dismissedEscalation: {
              ...progress.dismissedEscalation,
              // A failure saved since the learner looked may have reached a tier they never saw.
              [node.slug]: Math.max(
                progress.dismissedEscalation?.[node.slug] ?? 0,
                Math.min(input.streak, streak),
              ),
            },
          },
          value: node.slug,
        };
      }),
    );
    return yield* buildDocument(
      saved.state,
      yield* requireNode(saved.state, saved.value),
      yield* now,
    );
  }, locked);

  const preflight: LearnService["Service"]["preflight"] = Effect.fn("LearnService.preflight")(
    function* (input) {
      const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
      // A blueprint is preflighted before its course exists, so a missing course is no error.
      const state = yield* load(input).pipe(
        Effect.map((loaded): Assembled | undefined => loaded),
        Effect.catchTags({ LearnCourseNotFoundError: () => Effect.undefined }),
      );
      const node =
        input.nodeSlug === undefined
          ? state?.nodes.find((candidate) => candidate.checkSpec !== undefined)
          : state === undefined
            ? undefined
            : yield* requireNode(state, input.nodeSlug);
      const runtime = input.runtime;
      return yield* verifier.preflight({
        ...(runtime === undefined ? { command: node?.checkSpec?.command } : {}),
        runtime,
        cwd: workspace.root,
      });
    },
  );

  const UNKNOWN_BUILDS_ON_ADVICE =
    "Fix this only in lessons you wrote in this run. Leave it in older lessons.";

  /**
   * Unknown `buildsOn` codes warn only when this course has connected courses on this machine
   * and every one of their saved course files can be read cleanly, so a tutor never deletes good
   * links owned by another machine.
   */
  const checkUnknownBuildsOn = Effect.fnUntraced(function* (
    state: Assembled,
  ): Effect.fn.Return<ReadonlyArray<LearnCourseCompileIssue>> {
    const nodesWithBuildsOn = state.nodes.filter(
      (node) => !node.isOverlaySplit && (node.buildsOn?.length ?? 0) > 0,
    );
    if (nodesWithBuildsOn.length === 0) return [];
    const courseUid =
      state.results.found.courseUid ??
      LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
        yield* registry.list,
        state.workspace.root,
      )?.courseUid;
    if (courseUid === undefined) return [];
    const folder = yield* materialFiles
      .findFolder(materialFiles.folderOf({ _tag: "Course", courseUid }))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (folder === undefined) return [];
    const indexLinked = yield* materialFiles
      .isLink(path.join(folder, "index.json"))
      .pipe(Effect.orElseSucceed(() => true));
    if (indexLinked) return [];
    const index = yield* materialFiles
      .readIndex(folder)
      .pipe(Effect.orElseSucceed(() => undefined));
    const courseItems = index?.items.filter((item) => item.kind === "course") ?? [];
    if (courseItems.length === 0) return [];
    const knownCodes = new Set<string>();
    for (const item of courseItems) {
      const filePath = path.join(folder, materialFiles.courseName(item.sourceId));
      const isLinked = yield* materialFiles.isLink(filePath).pipe(Effect.orElseSucceed(() => true));
      if (isLinked) return [];
      const raw = yield* fileSystem
        .readFileString(filePath)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (raw === undefined) return [];
      const decoded = decodeConnectedCourseFile(raw);
      if (decoded === undefined) return [];
      for (const lesson of decoded.lessons) {
        if (lesson.code !== undefined) knownCodes.add(lesson.code);
      }
    }
    const issues: LearnCourseCompileIssue[] = [];
    for (const node of nodesWithBuildsOn) {
      const unknown = (node.buildsOn ?? []).filter((code) => !knownCodes.has(code));
      if (unknown.length === 0) continue;
      issues.push({
        code: "unknown_builds_on",
        nodeSlug: node.slug,
        message:
          `The lesson "${node.slug}" in course/tree.json names buildsOn code(s) not in the connected courses (${unknown.join(", ")}). ${UNKNOWN_BUILDS_ON_ADVICE}`.slice(
            0,
            1_000,
          ),
      });
    }
    return issues;
  });

  const compileCourse: LearnService["Service"]["compileCourse"] = Effect.fn(
    "LearnService.compileCourse",
  )(function* (input) {
    const state = yield* load(input);
    const report = state.compileReport;
    const lessonIds = checkLessonIds(
      state.results.lessons,
      state.map,
      Math.min(...(runStarts.get(state.workspace.root)?.values() ?? [])),
    );
    const unknownBuildsOn = yield* checkUnknownBuildsOn(state);
    const errors = [...report.errors, ...lessonIds.errors];
    const warnings = [...report.warnings, ...lessonIds.warnings, ...unknownBuildsOn];
    if (input.dryRunChecks !== true) {
      return { ...report, valid: errors.length === 0, errors, warnings };
    }
    // Dry runs record nothing: each check runs once against the workspace as it stands.
    const staticCheckFailureCodes = new Set([
      "unsafe_check_command",
      "invalid_check_command",
      "invalid_check_cwd",
      "missing_check_cwd",
      "invalid_check_path",
      "missing_check_file",
      "empty_check_file",
    ]);
    const staticFileCheckFailureCodes = new Set([
      "invalid_file_check_path",
      "unsupported_file_check_format",
      "invalid_file_check",
    ]);
    for (const node of state.nodes) {
      if (!hasAuthoredMaterial(node)) continue;
      const nodeErrorCodes = new Set(
        report.errors.filter((issue) => issue.nodeSlug === node.slug).map((issue) => issue.code),
      );
      if (
        node.checkSpec === undefined &&
        node.fileCheck !== undefined &&
        ![...staticFileCheckFailureCodes].some((code) => nodeErrorCodes.has(code))
      ) {
        const fileOutcome = yield* fileVerifier
          .verify({ workspaceRoot: state.workspace.root, fileCheck: node.fileCheck })
          .pipe(
            Effect.map((outcome) => ({ ok: true as const, outcome })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
          );
        if (!fileOutcome.ok) {
          errors.push({
            code: "file_check_unreadable",
            nodeSlug: node.slug,
            message:
              `The fileCheck on "${node.slug}" cannot run: ${fileOutcome.error.message}`.slice(
                0,
                1_000,
              ),
          });
        } else if (isLearnCheckTimedOut(fileOutcome.outcome.result)) {
          warnings.push({
            code: "check_timed_out",
            nodeSlug: node.slug,
            message: `The fileCheck on "${node.slug}" ran out of time, so the dry run could not test it: this computer may be slow or the file may be very large.`,
          });
        } else if (
          !fileOutcome.outcome.graded &&
          fileOutcome.outcome.result.reasonCode !== "file_missing"
        ) {
          errors.push({
            code: "file_check_unreadable",
            nodeSlug: node.slug,
            message:
              `The starter fileCheck target on "${node.slug}" could not be read: ${fileOutcome.outcome.result.output}`.slice(
                0,
                1_000,
              ),
          });
        } else if (fileOutcome.outcome.graded && fileOutcome.outcome.result.passed) {
          warnings.push({
            code: "check_passes_before_work",
            nodeSlug: node.slug,
            message: `The fileCheck on "${node.slug}" already passes on the starter file, so it may not tell finished work from unfinished.`,
          });
        }
      }
      if ([...staticCheckFailureCodes].some((code) => nodeErrorCodes.has(code))) continue;
      const specs = [
        { variant: "main" as const, spec: node.checkSpec },
        { variant: "twin" as const, spec: node.source.twinRep?.checkSpec },
      ];
      for (const { variant, spec } of specs) {
        if (spec === undefined) continue;
        const label =
          variant === "twin" ? `The twin check on "${node.slug}"` : `The check on "${node.slug}"`;
        const outcome = yield* verifier
          .run({ workspaceRoot: state.workspace.root, checkSpec: spec, variant })
          .pipe(
            Effect.map((result) => ({ ok: true as const, result })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
          );
        if (!outcome.ok) {
          errors.push({
            code: "check_not_runnable",
            nodeSlug: node.slug,
            message: `${label} cannot run: ${outcome.error.message}`.slice(0, 1_000),
          });
        } else if (isLearnCheckTimedOut(outcome.result)) {
          warnings.push({
            code: "check_timed_out",
            nodeSlug: node.slug,
            message:
              `${label} ran out of time, so the dry run could not test it: this computer may be slow or the check may never finish. ${outcome.result.output}`
                .trim()
                .slice(0, 1_000),
          });
        } else if (outcome.result.outcomeStatus === "inconclusive") {
          errors.push({
            code: "check_not_runnable",
            nodeSlug: node.slug,
            message: `${label} was refused: ${outcome.result.output}`.slice(0, 1_000),
          });
        } else if (outcome.result.outcomeStatus === "environment_blocked") {
          warnings.push({
            code: "check_environment_blocked",
            nodeSlug: node.slug,
            message: `${label} could not run on this machine: ${outcome.result.output}`.slice(
              0,
              1_000,
            ),
          });
        } else if (outcome.result.passed) {
          warnings.push({
            code: "check_passes_before_work",
            nodeSlug: node.slug,
            message: `${label} already passes, so it may not tell finished work from unfinished.`,
          });
        } else if (outcome.result.misconceptionTag !== undefined) {
          warnings.push({
            code: "starter_triggers_misconception",
            nodeSlug: node.slug,
            message: `${label} triggered misconception "${outcome.result.misconceptionTag}" on the untouched starter; guard misconception rules so starter stubs fail cleanly.`,
          });
        }
      }
    }
    return { ...report, valid: errors.length === 0, errors, warnings };
  });

  const recordWager: LearnService["Service"]["recordWager"] = Effect.fn("LearnService.recordWager")(
    function* (input) {
      const state = yield* load(input);
      const observedAt = yield* now;
      const evidenceId = `evidence-${yield* random.uuidV4()}`;
      const summary = input.reasoning?.trim();
      // A prediction is evidence only: it never moves status, reviews, or the mistake journal.
      return yield* saveNode(state, input, observedAt, ({ current, node }) => {
        const { wager } = node.source;
        if (
          wager === undefined ||
          wager.id !== input.wagerId ||
          !wager.options.some((option) => option.id === input.selectedOptionId)
        ) {
          return Result.fail(
            new LearnInvalidRequestError({ reason: "wager-mismatch", nodeSlug: node.slug }),
          );
        }
        const correct = input.selectedOptionId === wager.correctOptionId;
        const graded = wager.verificationTier !== "ungraded-study-aid";
        return Result.succeed({
          node: current,
          evidence: [
            {
              id: evidenceId,
              kind: "prediction_wager",
              nodeSlug: node.slug,
              observedAt,
              criterionId: wager.id,
              verdict: correct ? "supports" : "contradicts",
              assessor: graded ? "deterministic" : "self",
              assistance: current.hintLevel > 0 ? "hint" : "none",
              environmentValid: true,
              confidence: input.confidence,
              selectedOptionId: input.selectedOptionId,
              correct,
              ...(summary ? { summary } : {}),
            } satisfies LearnEvidenceEntry,
          ],
        });
      });
    },
    locked,
  );

  const disputeEvidence: LearnService["Service"]["disputeEvidence"] = Effect.fn(
    "LearnService.disputeEvidence",
  )(function* (input) {
    const state = yield* load(input);
    const createdAt = yield* now;
    const disputeId = `dispute-${yield* random.uuidV4()}`;
    const evidenceId = `evidence-${yield* random.uuidV4()}`;
    const learnerClaim = input.learnerClaim.trim();
    return yield* saveNode(state, input, createdAt, ({ current, node }) =>
      Result.succeed({
        node: current,
        disputes: [
          {
            id: disputeId,
            nodeSlug: node.slug,
            ...(input.criterionId === undefined ? {} : { criterionId: input.criterionId }),
            learnerClaim,
            status: "contested",
            createdAt,
            updatedAt: createdAt,
          } satisfies LearnDisputeEntry,
        ],
        evidence: [
          {
            id: evidenceId,
            kind: "dispute",
            nodeSlug: node.slug,
            observedAt: createdAt,
            ...(input.criterionId === undefined ? {} : { criterionId: input.criterionId }),
            verdict: "inconclusive",
            assessor: "self",
            assistance: "none",
            environmentValid: true,
            summary: learnerClaim,
          } satisfies LearnEvidenceEntry,
        ],
      }),
    );
  }, locked);

  const recordOpened: LearnService["Service"]["recordOpened"] = Effect.fn(
    "LearnService.recordOpened",
  )(function* (input) {
    const state = yield* load({ workspaceRoot: input.workspaceRoot });
    // The learner looks at the course while the question about its results waits.
    if (state.results.issue !== undefined) return;
    const openedAt = yield* now;
    yield* saveProgress(state, ({ bySlug, progress }) => {
      const nodeSlug =
        input.nodeSlug !== undefined && bySlug.has(input.nodeSlug) ? input.nodeSlug : undefined;
      return Result.succeed({
        progress: {
          ...progress,
          // Only looking at the course is not studying it, so it never becomes the lesson to resume.
          ...(input.introSeen === true && nodeSlug === undefined ? {} : { lastActiveAt: openedAt }),
          ...(nodeSlug === undefined ? {} : { activeNodeSlug: nodeSlug }),
          ...(input.introSeen === true && progress.introSeenAt === undefined
            ? { introSeenAt: openedAt }
            : {}),
        },
      });
    });
  }, locked);

  /** The course before anybody knows which results it uses. */
  const readForResults = Effect.fnUntraced(function* (input: CourseInput) {
    const { files, found } = yield* readFiles(input);
    return { found, course: toCourseMap(describeCourse(files, [])) };
  });

  const listResults: LearnService["Service"]["listResults"] = Effect.fn("LearnService.listResults")(
    function* (input) {
      const { course, found } = yield* readForResults(input);
      return yield* results.list(found, course);
    },
  );

  const chooseResults: LearnService["Service"]["chooseResults"] = Effect.fn(
    "LearnService.chooseResults",
  )(function* (input) {
    const outcome = yield* locked(
      Effect.gen(function* () {
        const { course, found } = yield* readForResults(input);
        const committedResult = yield* results.choose(found, course, input);
        // A folder that had lost its identity has a course id again, maybe another one, and the
        // chosen results can have an older format.
        const loaded = yield* loadWith({ workspaceRoot: input.workspaceRoot }, "open");
        return { tree: yield* snapshot(loaded), committedResult };
      }),
    );
    yield* notifyResultSaved(outcome.committedResult);
    return outcome.tree;
  });

  const separateCourse: LearnService["Service"]["separateCourse"] = Effect.fn(
    "LearnService.separateCourse",
  )(function* ({ original, workspaceRoot, ...identity }) {
    const workspace = yield* overlay.resolveWorkspace(workspaceRoot);
    const { found } = yield* readMap(workspace, undefined);
    yield* results.separate(found, identity, original);
  }, locked);

  const keepResults: LearnService["Service"]["keepResults"] = Effect.fn("LearnService.keepResults")(
    function* ({ workspaceRoot }) {
      // A course that cannot be shown can still have results.
      const readWithoutMap = Effect.gen(function* () {
        const found = yield* findUnread(workspaceRoot);
        const overview = () => ({ title: found.courseId, finished: 0, total: 0 });
        return { found, course: { map: [], overview } };
      });
      const { course, found } = yield* readForResults({ workspaceRoot }).pipe(
        Effect.catchTags({
          LearnCourseNotFoundError: () => readWithoutMap,
          LearnCourseMapError: () => readWithoutMap,
        }),
      );
      yield* results.keepBeforeDelete(found, course);
    },
    locked,
  );

  const startRun: LearnService["Service"]["startRun"] = Effect.fn("LearnService.startRun")(
    function* ({ runId, workspaceRoot }) {
      const workspace = yield* overlay.resolveWorkspace(workspaceRoot);
      const { contents } = yield* findUnread(workspaceRoot);
      if (contents.status !== "good") return;
      const runs = runStarts.get(workspace.root) ?? new Map<string, number>();
      if (!runs.has(runId)) runs.set(runId, contents.head.rev);
      runStarts.set(workspace.root, runs);
    },
  );

  const endRun: LearnService["Service"]["endRun"] = Effect.fn("LearnService.endRun")(function* ({
    runId,
    workspaceRoot,
  }) {
    const workspace = yield* overlay.resolveWorkspace(workspaceRoot);
    const runs = runStarts.get(workspace.root);
    const startRev = runs?.get(runId);
    runs?.delete(runId);
    if (runs?.size === 0) runStarts.delete(workspace.root);
    // Most runs are not in a course at all.
    if ((yield* findUnread(workspaceRoot)).contents.status !== "good") return;
    const state = yield* load({ workspaceRoot });
    yield* results.followMap(state.results.found, toCourseMap(state), startRev);
  }, locked);

  return LearnService.of({
    recordOpened,
    getTree,
    openCourse,
    getOverview,
    readKnowledge,
    findCourseUid,
    listResults,
    chooseResults,
    separateCourse,
    keepResults,
    startRun,
    endRun,
    readNode,
    readNoteCourse,
    changeJournal,
    dropAnsweredJournalProposals,
    dropMarginNoteCopies,
    proposePatch,
    proposePatches,
    readLessonTexts,
    resolvePatch,
    requestHint,
    startTwinRep,
    runCheck,
    setDepth,
    markRead,
    updateRoutes,
    recordReview,
    recordMistake,
    resolveMistake,
    recordExternalCheck,
    verifyObservation,
    proposeJournal,
    appendJournal,
    removeJournalEntry,
    testOutCluster,
    redoCluster,
    getUnlockCheck,
    unlockByCheck,
    getPretest,
    submitPretest,
    getKnownIdeaCheck,
    submitKnownIdeaCheck,
    dismissPretest,
    startCapstoneChallenge,
    cancelCapstoneChallenge,
    dismissEscalation,
    preflight,
    compileCourse,
    recordWager,
    disputeEvidence,
    onResultSaved,
    currentResultRevision: results.currentRevision,
  });
});

/** The service around `fileVerifier`; tests pass one whose worker they control. */
export const layerWithFileVerifier = <E, R>(
  fileVerifier: Layer.Layer<LearnFileVerifier.LearnFileVerifier, E, R>,
) =>
  Layer.effect(LearnService, make).pipe(
    Layer.provide(
      Layer.mergeAll(
        LearnOverlayService.layer,
        LearnCourseResults.layer,
        LearnRegistryRepository.layer,
        LearnVerifierRunner.layer,
        fileVerifier,
      ),
    ),
  );

export const layer = layerWithFileVerifier(LearnFileVerifier.layer);
