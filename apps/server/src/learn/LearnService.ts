// oxlint-disable-next-line effecttsgo/node-builtin-import -- a synchronous sha256 names a submission
import * as NodeCrypto from "node:crypto";

import {
  LEARN_OBSERVATION_MAX_BYTES,
  LEARN_SAVED_ROUTE_LIMIT,
  type LearnAppendJournalInput,
  type LearnCheckResult,
  type LearnCheckSpec,
  type LearnCluster,
  type LearnCognitiveType,
  type LearnCompileCourseInput,
  type LearnCourseCompileIssue,
  type LearnCourseCompileReport,
  type LearnCourseIdSource,
  type LearnDisputeEntry,
  type LearnDisputeEvidenceInput,
  type LearnEvidenceAssessor,
  type LearnEvidenceAssistance,
  type LearnEvidenceEntry,
  type LearnFileCheckSpec,
  type LearnFsrsState,
  type LearnGetTreeInput,
  type LearnGlossaryEntry,
  type LearnJournalEntry,
  type LearnJournalProposal,
  type LearnKnowledgeRelationship,
  type LearnMarkReadInput,
  type LearnMistakeCategory,
  type LearnMistakeEntry,
  type LearnNodeAssessmentCapability,
  type LearnNodeDocument,
  type LearnNodeIcon,
  type LearnNodeKind,
  type LearnNodeReadiness,
  type LearnNodeRole,
  type LearnNodeStatus,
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
  type LearnRoutesSnapshot,
  type LearnRunCheckInput,
  type LearnSavedRoute,
  type LearnSessionHandoff,
  type LearnSetDepthInput,
  type LearnStartTwinRepInput,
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
  type ThreadId,
} from "@heurel/contracts";
import {
  collectLearnGlossaryTerms,
  parseLearnGlossary,
  resolveLearnGlossaryTerm,
} from "@heurel/shared/learnBeats";
import {
  compileLearnCourseBlueprint,
  extractCheckScriptPath,
  normalizeLearnWorkspacePath,
  parseSafeCheckArgv,
} from "@heurel/shared/learnCompiler";
import { computeFsrsRetrievability, isFsrsDue, reviewFsrsCard } from "@heurel/shared/learnFsrs";
import {
  ASSISTED_HINT_LEVEL,
  buildLearnHintLadder,
  deriveLearnCourseId,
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
  learnContinueSlug,
  learnNodeCompletesOnRead,
  nextLearnHintLevel,
  normalizeLearnTarget,
  parseLearnNodeMarkdown,
  parseLearnRelationshipsJson,
  parseLearnTreeJson,
  parseLearningTreeMarkdown,
  normalizeLearnNodeKind,
  projectLearnNodeMaterial,
  resolveLearnNodeHandsOn,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  resolveLearnRelationships,
  settleLearnTwinRep,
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
import * as Schema from "effect/Schema";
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
  LearnCourseNotFoundError,
  type LearnError,
  LearnInvalidRequestError,
  LearnJournalEntryNotFoundError,
  LearnNodeNotFoundError,
  LearnPatchConflictError,
  LearnPatchNotFoundError,
  LearnRouteNotFoundError,
  LearnStorageError,
} from "./LearnErrors.ts";
import {
  evaluateClusterTestOut,
  evaluateLearnMasteryGate,
  evidenceSatisfiesCognitiveType,
  isLearnReadinessCertifiable,
} from "./learnMasteryGate.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnFileVerifier from "./LearnFileVerifier.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import { evaluateLearnUiPredicates } from "./learnUiPredicates.ts";
import * as LearnVerifierRunner from "./LearnVerifierRunner.ts";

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

export class LearnService extends Context.Service<
  LearnService,
  {
    readonly getTree: (input: LearnGetTreeInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    readonly readNode: (input: LearnReadNodeInput) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Records a pending proposal; nothing changes until someone accepts it. */
    readonly proposePatch: (
      input: LearnProposePatchInput,
    ) => Effect.Effect<LearnPatchRecord, LearnError>;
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
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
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
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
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
  }
>()("heurel/learn/LearnService") {}

interface CourseNode {
  readonly slug: string;
  readonly title: string;
  readonly parentSlug?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly kind?: LearnAuthoredNodeKind | undefined;
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly cluster?: string | undefined;
  readonly icon?: LearnNodeIcon | undefined;
  readonly explicitHandsOn?: boolean | undefined;
  readonly landmark?: boolean | undefined;
  readonly companionOf?: string | undefined;
  readonly isOverlaySplit: boolean;
  /** Whether `course/nodes/<slug>/material.md` exists on disk with non-whitespace content. */
  readonly hasMaterialFile: boolean;
  /** Static workspace file issues (missing/empty starters or check scripts), gathered without executing course code. */
  readonly workspaceIssues?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
  readonly source: LearnNodeSource;
}

interface Course {
  readonly id: string;
  readonly idSource: LearnCourseIdSource;
  readonly courseUid?: string | undefined;
  readonly title: string;
  readonly goal?: string | undefined;
  readonly recommendedGoal?: string | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly handsOn?: boolean | undefined;
  readonly clusters?: ReadonlyArray<LearnCluster> | undefined;
  /** Authored links from `tree.json` and `relationships.json`, unchecked against nodes. */
  readonly relationships: ReadonlyArray<LearnKnowledgeRelationship>;
  readonly relationshipIssues: ReadonlyArray<LearnCourseCompileIssue>;
  /** Parsed `course/glossary.md`; beat lessons resolve `[[term]]` against it. */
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

interface Assembled {
  readonly course: Course;
  readonly compileReport: LearnCourseCompileReport;
  readonly workspace: LearnOverlayService.LearnWorkspace;
  readonly patches: ReadonlyArray<LearnPatchRecord>;
  readonly progress: LearnOverlayService.LearnProgress;
  readonly journal: ReadonlyArray<LearnJournalEntry>;
  readonly journalProposals: ReadonlyArray<LearnJournalProposal>;
  readonly nodes: ReadonlyArray<AssembledNode>;
  readonly bySlug: ReadonlyMap<string, AssembledNode>;
}

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJsonEffect = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const nodeProgress = (progress: LearnOverlayService.LearnProgress, slug: string) =>
  progress.nodes[slug] ?? { hintLevel: 0 as const, checkHistory: [] };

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
        cue: op.childCue ?? deriveLearnCue(op.childMaterial, op.childTitle),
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

const assemble = (
  course: Course,
  workspace: LearnOverlayService.LearnWorkspace,
  patches: ReadonlyArray<LearnPatchRecord>,
  progress: LearnOverlayService.LearnProgress,
  journal: ReadonlyArray<LearnJournalEntry>,
  journalProposals: ReadonlyArray<LearnJournalProposal>,
): Assembled => {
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
  const statuses = deriveLearnTreeStatuses(
    partial.map((node) => {
      const state = nodeProgress(progress, node.slug);
      const gate = evaluateLearnMasteryGate({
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
  );
  const nodes = partial.map((node): AssembledNode => ({
    ...node,
    readiness: nodeReadiness(compileReport, node),
    masteryReadiness: nodeMasteryReadiness(compileReport, node),
    status: statuses.get(node.slug) ?? "active",
  }));
  return {
    course,
    compileReport,
    workspace,
    patches,
    progress,
    journal,
    journalProposals,
    nodes,
    bySlug: new Map(nodes.map((node) => [node.slug, node])),
  };
};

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

// Clears a stale pending twin rep once a cold pass or test-out owns the node.
const withoutTwinRep = <T extends { readonly twinRep?: unknown }>({
  twinRep: _twinRep,
  ...rest
}: T): Omit<T, "twinRep"> => rest;

const toDocument = (state: Assembled, node: AssembledNode, nowIso: string): LearnNodeDocument => {
  const progress = nodeProgress(state.progress, node.slug);
  const exercisePath = normalizeExercisePath(node.source.exercise);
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
  return {
    courseId: state.course.id,
    slug: node.slug,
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
    ...(node.checkSpec === undefined ? {} : { checkSpec: node.checkSpec }),
    ...(node.fileCheck === undefined ? {} : { fileCheck: node.fileCheck }),
    ...(node.visualCheck === undefined ? {} : { visualCheck: node.visualCheck }),
    hintLevel: progress.hintLevel,
    hints: buildLearnHintLadder(node.source).slice(0, progress.hintLevel),
    ...(progress.twinRep === undefined ? {} : { twinRep: progress.twinRep }),
    ...(progress.lastCheck === undefined ? {} : { lastCheck: progress.lastCheck }),
    ...(exercisePath === undefined ? {} : { exercisePath }),
    ...(node.prerequisites === undefined || node.prerequisites.length === 0
      ? {}
      : { prerequisites: node.prerequisites }),
    ...(steps === undefined || steps.length === 0 ? {} : { steps }),
    ...(node.targetApp === undefined ? {} : { targetApp: node.targetApp }),
    ...(node.target === undefined ? {} : { target: node.target }),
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
    assessmentCapability: assessmentCapability(state, node, progress.lastCheck?.assessmentRevision),
    ...(evidence.length === 0 ? {} : { evidence }),
    ...(disputes.length === 0 ? {} : { disputes }),
    ...(node.source.format === undefined
      ? {}
      : {
          format: node.source.format,
          ...referencedGlossary(state.course.glossary, node.projection.material),
        }),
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
  material: string,
): { readonly glossary?: ReadonlyArray<LearnGlossaryEntry> } => {
  if (glossary.length === 0) return {};
  const entries = new Set<LearnGlossaryEntry>();
  for (const term of collectLearnGlossaryTerms(material)) {
    const entry = resolveLearnGlossaryTerm(glossary, term);
    if (entry !== undefined) entries.add(entry);
  }
  return entries.size === 0 ? {} : { glossary: [...entries] };
};

const defaultActiveSlug = (state: Assembled) =>
  state.progress.activeNodeSlug !== undefined && state.bySlug.has(state.progress.activeNodeSlug)
    ? state.progress.activeNodeSlug
    : (learnContinueSlug({
        nodes: state.nodes.map((node) => ({
          ...node,
          readAt: nodeProgress(state.progress, node.slug).readAt,
        })),
        recommendedGoal: state.course.recommendedGoal,
      }) ?? undefined);

/** Saved routes with the steps the course no longer has; a choice that cannot apply is dropped. */
const routesSnapshot = (
  read: LearnOverlayService.LearnRoutesRead,
  bySlug: ReadonlyMap<string, unknown>,
): LearnRoutesSnapshot => {
  if (read.status === "unreadable") {
    return { saved: [] };
  }
  const routes = read.routes;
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
  const verifier = yield* LearnVerifierRunner.LearnVerifierRunner;
  const fileVerifier = yield* LearnFileVerifier.LearnFileVerifier;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  // One writer at a time keeps read-modify-write of the overlay files whole across clients.
  const writes = yield* Semaphore.make(1);
  const locked = writes.withPermits(1);

  const random = yield* SecureRandom.SecureRandom;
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

  /**
   * An identity v2 with a server-minted uid wins, since the server assigned that id. Otherwise an
   * authored id wins, then the id pinned in `.heurel-learn`. Before anything is pinned the folder
   * name decides, except that a course whose folder was renamed keeps the progress it already has:
   * with no progress under the folder's name and exactly one progress file here, that id is kept.
   */
  const resolveCourseIdentity = Effect.fn("LearnService.resolveCourseIdentity")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    authoredId: string | undefined,
  ): Effect.fn.Return<
    {
      readonly id: string;
      readonly idSource: LearnCourseIdSource;
      readonly courseUid?: string | undefined;
    },
    LearnError
  > {
    const identity = yield* overlay.readIdentity(workspace);
    const courseUid = identity?.version === 2 ? identity.courseUid : undefined;
    if (identity !== undefined && courseUid !== undefined) {
      return { id: identity.courseId, idSource: "pinned", courseUid };
    }
    const authored = deriveLearnCourseId({ workspaceRoot: workspace.root, metadataId: authoredId });
    if (authoredId !== undefined && authored === authoredId) {
      return { id: authored, idSource: "authored" };
    }
    if (identity !== undefined) return { id: identity.courseId, idSource: "pinned" };
    const withProgress = yield* overlay.listProgressCourseIds(workspace);
    const adopted =
      !withProgress.includes(authored) && withProgress.length === 1 ? withProgress[0] : undefined;
    return { id: adopted ?? authored, idSource: "folder" };
  });

  const loadCourse = Effect.fn("LearnService.loadCourse")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    requestedCourseId: string | undefined,
  ) {
    const treeJson = yield* readOptional(path.join(workspace.courseDir, "tree.json"));
    const treeMarkdown = yield* readOptional(path.join(workspace.courseDir, "LEARNING_TREE.md"));
    const glossaryMarkdown = yield* readOptional(path.join(workspace.courseDir, "glossary.md"));
    const relationshipsJson = yield* readOptional(
      path.join(workspace.courseDir, "relationships.json"),
    );
    const enrichment =
      relationshipsJson === undefined
        ? {}
        : parseLearnRelationshipsJson(Option.getOrUndefined(decodeJson(relationshipsJson)));
    const fromJson =
      treeJson === undefined
        ? null
        : parseLearnTreeJson(Option.getOrUndefined(decodeJson(treeJson)));
    const fromMarkdown =
      treeMarkdown === undefined ? undefined : parseLearningTreeMarkdown(treeMarkdown);
    const tree = fromJson ?? fromMarkdown;
    if (tree === undefined) {
      return yield* new LearnCourseNotFoundError({ courseDir: workspace.courseDir });
    }
    const { id, idSource, courseUid } = yield* resolveCourseIdentity(workspace, tree.courseId);
    if (requestedCourseId !== undefined && requestedCourseId !== id) {
      return yield* new LearnCourseIdMismatchError({ requested: requestedCourseId, actual: id });
    }
    const courseGoal = tree.goal ?? fromMarkdown?.goal;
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
        const workspaceIssues = hasMaterialFile
          ? yield* collectNodeWorkspaceIssues(workspace, entry.slug, source)
          : [];
        return {
          slug: entry.slug,
          title: entry.title || source.title || entry.slug,
          parentSlug: entry.parentSlug,
          ...(mergedPrerequisites.length === 0 ? {} : { prerequisites: mergedPrerequisites }),
          ...(role === undefined ? {} : { role }),
          ...(tier === undefined ? {} : { tier }),
          ...(targetApp === undefined ? {} : { targetApp }),
          ...(target === undefined ? {} : { target }),
          ...(verifierKind === undefined ? {} : { verifierKind }),
          ...(kind === undefined ? {} : { kind }),
          ...(cognitiveType === undefined ? {} : { cognitiveType }),
          ...(cluster === undefined ? {} : { cluster }),
          ...(icon === undefined ? {} : { icon }),
          ...(explicitHandsOn === undefined ? {} : { explicitHandsOn }),
          ...(landmark === undefined ? {} : { landmark }),
          ...(companionOf === undefined || companionOf === entry.slug ? {} : { companionOf }),
          isOverlaySplit: false,
          hasMaterialFile,
          ...(workspaceIssues.length === 0 ? {} : { workspaceIssues }),
          source,
        } satisfies CourseNode;
      }),
      { concurrency: 8 },
    );
    return {
      id,
      idSource,
      ...(courseUid === undefined ? {} : { courseUid }),
      title: tree.title ?? fromMarkdown?.title ?? id,
      ...(courseGoal === undefined ? {} : { goal: courseGoal }),
      ...(courseRecommendedGoal === undefined ? {} : { recommendedGoal: courseRecommendedGoal }),
      ...(courseTargetApp === undefined ? {} : { targetApp: courseTargetApp }),
      ...(courseTarget === undefined ? {} : { target: courseTarget }),
      ...(courseVerifierKind === undefined ? {} : { verifierKind: courseVerifierKind }),
      ...(courseHandsOn === undefined ? {} : { handsOn: courseHandsOn }),
      ...(tree.clusters === undefined ? {} : { clusters: tree.clusters }),
      relationships: [...(tree.relationships ?? []), ...(enrichment.relationships ?? [])],
      relationshipIssues: [
        ...(tree.relationshipIssues ?? []),
        ...(enrichment.relationshipIssues ?? []),
      ],
      glossary: glossaryMarkdown === undefined ? [] : parseLearnGlossary(glossaryMarkdown),
      nodes,
    } satisfies Course;
  });

  const load = Effect.fn("LearnService.load")(function* (input: {
    readonly workspaceRoot: string;
    readonly courseId?: string | undefined;
  }) {
    const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
    const course = yield* loadCourse(workspace, input.courseId);
    const patches = yield* overlay.readPatches(workspace, course.id);
    const progress = yield* overlay.readProgress(workspace, course.id);
    const journal = yield* overlay.readJournal(workspace);
    const journalProposals = yield* overlay.readJournalProposals(workspace, course.id);
    return assemble(course, workspace, patches, progress, journal, journalProposals);
  });

  const requireNode = (state: Assembled, nodeSlug: string) => {
    const node = state.bySlug.get(nodeSlug);
    return node === undefined
      ? Effect.fail(new LearnNodeNotFoundError({ courseId: state.course.id, nodeSlug }))
      : Effect.succeed(node);
  };

  const snapshot = Effect.fn("LearnService.snapshot")(function* (state: Assembled) {
    const updatedAt = yield* now;
    const activeNodeSlug = defaultActiveSlug(state);
    const recommendedGoal =
      resolveLearnRecommendedGoal(state.nodes, state.course.recommendedGoal) ?? undefined;
    const docs = state.nodes.map((node) => ({ node, doc: toDocument(state, node, updatedAt) }));
    const dueReviewSlugs = docs
      .filter(({ node, doc }) => node.status === "owned" && doc.fsrs?.isDue === true)
      .toSorted((a, b) => (a.doc.fsrs?.retrievability ?? 1) - (b.doc.fsrs?.retrievability ?? 1))
      .map(({ node }) => node.slug);
    const pendingJournalProposals = state.journalProposals.filter(
      (proposal) => proposal.status === "pending",
    );
    const routes = yield* overlay.readRoutes(state.workspace, state.course.id);
    const { relationships } = resolveLearnRelationships(
      new Set(state.course.nodes.map((node) => node.slug)),
      state.course.relationships,
    );
    return {
      courseId: state.course.id,
      courseIdSource: state.course.idSource,
      title: state.course.title,
      workspaceRoot: state.workspace.root,
      courseDir: state.workspace.courseDir,
      ...(activeNodeSlug === undefined ? {} : { activeNodeSlug }),
      nodes: docs.map(({ node, doc }) => ({
        slug: node.slug,
        title: node.title,
        ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
        childrenSlugs: node.childrenSlugs,
        status: node.status,
        ...(node.role === undefined ? {} : { role: node.role }),
        hasCheck: doc.hasCheck,
        isOverlaySplit: node.isOverlaySplit,
        pendingProposalCount: doc.pendingProposals.length,
        orphanedPatchCount: doc.orphanedPatches.length,
        hasPendingTwinRep: doc.twinRep?.status === "pending",
        ...(doc.twinRep?.status === "pending" && doc.twinRep.startedAt !== undefined
          ? { hasStartedTwinRep: true }
          : {}),
        ...(doc.zoomContent.cue ? { cue: doc.zoomContent.cue } : {}),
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
      ...(state.journal.length === 0 ? {} : { journal: state.journal }),
      ...(pendingJournalProposals.length === 0 ? {} : { pendingJournalProposals }),
      verificationTier: state.compileReport.verificationTier,
      routes: routesSnapshot(routes, state.bySlug),
      ...(relationships.length === 0 ? {} : { relationships }),
      ...(yield* courseRoles(state)),
      ...(state.progress.introSeenAt === undefined
        ? {}
        : { introSeenAt: state.progress.introSeenAt }),
      ...(state.progress.lastActiveAt === undefined
        ? {}
        : { lastActiveAt: state.progress.lastActiveAt }),
    } satisfies LearnTreeSnapshot;
  });

  // A copy at another path shares the identity's uid but not the original's registry entry.
  const courseRoles = Effect.fnUntraced(function* (state: Assembled) {
    const found = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
      yield* registry.list,
      state.workspace.root,
    );
    const entry =
      found !== undefined &&
      (state.course.courseUid === undefined || found.courseUid === state.course.courseUid)
        ? found
        : undefined;
    const courseUid = state.course.courseUid ?? entry?.courseUid;
    if (courseUid === undefined) return {};
    return {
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
      return yield* snapshot(yield* load(input));
    },
  );

  const readNode: LearnService["Service"]["readNode"] = Effect.fn("LearnService.readNode")(
    function* (input) {
      const state = yield* load(input);
      return toDocument(state, yield* requireNode(state, input.nodeSlug), yield* now);
    },
  );

  const proposePatch: LearnService["Service"]["proposePatch"] = Effect.fn(
    "LearnService.proposePatch",
  )(function* (input) {
    const state = yield* load(input);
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
      courseId: state.course.id,
      nodeSlug: input.nodeSlug,
      op: input.op,
      ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
      status: "pending",
      summary: input.summary,
      createdAt,
      updatedAt: createdAt,
    };
    yield* overlay.writePatches(state.workspace, state.course.id, [...state.patches, record]);
    return record;
  }, locked);

  const resolvePatch: LearnService["Service"]["resolvePatch"] = Effect.fn(
    "LearnService.resolvePatch",
  )(function* (input) {
    const state = yield* load(input);
    const patch = state.patches.find((candidate) => candidate.id === input.patchId);
    if (patch === undefined) {
      return yield* new LearnPatchNotFoundError({
        courseId: state.course.id,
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
        if (patch.status !== "pending") return yield* conflict;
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
    const updated = assemble(
      state.course,
      state.workspace,
      patches,
      state.progress,
      state.journal,
      state.journalProposals,
    );
    const settled = markOrphans(updated);
    yield* overlay.writePatches(state.workspace, state.course.id, settled);
    const final = assemble(
      state.course,
      state.workspace,
      settled,
      state.progress,
      state.journal,
      state.journalProposals,
    );
    return toDocument(final, yield* requireNode(final, patch.nodeSlug), updatedAt);
  }, locked);

  const writeProgressAndRead = Effect.fn("LearnService.writeProgressAndRead")(function* (
    state: Assembled,
    progress: LearnOverlayService.LearnProgress,
    slug: string,
    nowIso: string,
  ) {
    const active = { ...progress, lastActiveAt: nowIso };
    yield* overlay.writeProgress(state.workspace, state.course.id, active);
    const final = assemble(
      state.course,
      state.workspace,
      state.patches,
      active,
      state.journal,
      state.journalProposals,
    );
    return toDocument(final, yield* requireNode(final, slug), nowIso);
  });

  const writeNodeProgress = Effect.fn("LearnService.writeNodeProgress")(function* (
    state: Assembled,
    slug: string,
    nowIso: string,
    update: (current: LearnOverlayService.LearnNodeProgress) => {
      readonly node: LearnOverlayService.LearnNodeProgress;
      readonly mistakes?: ReadonlyArray<LearnMistakeEntry> | undefined;
      readonly lastSessionHandoff?: LearnSessionHandoff | undefined;
      /** Appended to the ledger, never replacing what is there. */
      readonly evidence?: ReadonlyArray<LearnEvidenceEntry> | undefined;
      readonly disputes?: ReadonlyArray<LearnDisputeEntry> | undefined;
    },
  ) {
    const next = update(nodeProgress(state.progress, slug));
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      activeNodeSlug: slug,
      ...(next.mistakes === undefined ? {} : { mistakes: next.mistakes }),
      ...(next.evidence === undefined || next.evidence.length === 0
        ? {}
        : { evidence: appendEvidence(state.progress, next.evidence) }),
      ...(next.disputes === undefined || next.disputes.length === 0
        ? {}
        : { disputes: [...(state.progress.disputes ?? []), ...next.disputes] }),
      ...(next.lastSessionHandoff === undefined
        ? {}
        : { lastSessionHandoff: next.lastSessionHandoff }),
      nodes: { ...state.progress.nodes, [slug]: next.node },
    };
    return yield* writeProgressAndRead(state, progress, slug, nowIso);
  });

  const requestHint: LearnService["Service"]["requestHint"] = Effect.fn("LearnService.requestHint")(
    function* (input) {
      const state = yield* load(input);
      const node = yield* requireNode(state, input.nodeSlug);
      const quickHelp = input.mode === "quick-help";
      // A capstone proves the course without help, and a locked node isn't open to work on yet.
      if (quickHelp && (node.status === "locked" || resolveLearnNodeRole(node) === "capstone")) {
        return yield* new LearnInvalidRequestError({
          reason: "quick-help-unavailable",
          nodeSlug: node.slug,
        });
      }
      const createdAt = yield* now;
      const twinId = `twin-${yield* random.uuidV4()}`;
      const evidenceId = `evidence-${yield* random.uuidV4()}`;
      // Rep 2 asks the learner to run a check, so it exists only where there is one to run.
      const canIssueTwinRep =
        node.source.twinRep?.checkSpec !== undefined ||
        node.source.twinRep?.visualCheck !== undefined ||
        hasExecutableCheck(node);
      return yield* writeNodeProgress(state, node.slug, createdAt, (current) => {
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
        return {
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
        };
      });
    },
    locked,
  );

  const startTwinRep: LearnService["Service"]["startTwinRep"] = Effect.fn(
    "LearnService.startTwinRep",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    const twinRep = nodeProgress(state.progress, node.slug).twinRep;
    if (twinRep?.status !== "pending" || twinRep.assistedPassAt === undefined) {
      return yield* new LearnInvalidRequestError({
        reason: "twin-rep-not-ready",
        nodeSlug: node.slug,
      });
    }
    const startedAt = yield* now;
    return yield* writeNodeProgress(state, node.slug, startedAt, (current) => ({
      node: {
        ...current,
        ...(current.twinRep === undefined ? {} : { twinRep: { ...current.twinRep, startedAt } }),
      },
      lastSessionHandoff: {
        nodeSlug: node.slug,
        summary: `Started Rep 2 (Twin-Rep) on ${node.title}.`.slice(0, 500),
        updatedAt: startedAt,
      },
    }));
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

  const runCheckWith = Effect.fn("LearnService.runCheckWith")(function* (
    input: LearnRunCheckInput,
    attachment: CheckAttachment | undefined,
  ) {
    const before = yield* load(input);
    const filePath = input.filePath;
    const slug =
      input.nodeSlug ??
      (filePath === undefined
        ? undefined
        : before.nodes.find((node) =>
            isExerciseFile(before.workspace, node.source.exercise, filePath),
          )?.slug) ??
      before.progress.activeNodeSlug;
    if (slug === undefined) {
      return yield* new LearnInvalidRequestError({ reason: "no-node-to-check" });
    }
    const node = yield* requireNode(before, slug);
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
        ...withoutCheckCriteria(toDocument(before, node, twinResult.ranAt)),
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
      return toDocument(before, node, yield* now);
    }
    // Taken before the unlocked run, so a check already in flight at Start Twin Rep is not Rep 2.
    const checkStartedAt = yield* now;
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
    const result: LearnCheckResult =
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
              })),
              verifier: "shell",
            };
    // A file that could not be read says nothing about the learner, so progress stays put.
    if (!recordProgress || fileOutcome?.graded === false) {
      return { ...withoutCheckCriteria(toDocument(before, node, result.ranAt)), lastCheck: result };
    }
    const evidenceId = `evidence-${yield* random.uuidV4()}`;
    const assessor: LearnEvidenceAssessor = "deterministic";
    // A missing toolchain or a refused command is shown, and noted, but grades nothing: no
    // attempt, mistake, review, or status change.
    if (!isEnvironmentValid(result)) {
      const blockedDoc = yield* locked(
        Effect.gen(function* () {
          const state = yield* load(input);
          return yield* writeNodeProgress(state, slug, result.ranAt, (current) => ({
            node: current,
            evidence: [
              checkEvidence({
                id: evidenceId,
                nodeSlug: slug,
                result,
                assessor,
                assistance: "none",
              }),
            ],
          }));
        }),
      );
      return { ...blockedDoc, lastCheck: result };
    }
    const beforeProgress = nodeProgress(before.progress, slug);
    const twinRep =
      beforeProgress.hintLevel >= ASSISTED_HINT_LEVEL ? beforeProgress.twinRep : undefined;
    // Rep 2 runs beside every node check so the learner sees its state, passing or not.
    // An upload runs no shell command, so a twin rep with its own command stays pending.
    const twinRun: LearnCheckResult | undefined =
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
    // The check ran unlocked; progress is re-read under the lock so concurrent writes survive.
    return yield* locked(
      Effect.gen(function* () {
        const state = yield* load(input);
        const lockedNode = yield* requireNode(state, slug);
        const blockedByReadiness = !isLearnReadinessCertifiable(lockedNode.masteryReadiness);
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
        return yield* writeNodeProgress(state, slug, recordedResult.ranAt, (current) => {
          const settled =
            current.twinRep === undefined
              ? undefined
              : settleLearnTwinRep(current.twinRep, {
                  nodeCheckPassed:
                    !blockedByReadiness &&
                    recordedResult.passed &&
                    evidenceSatisfiesCognitiveType({
                      cognitiveType: lockedNode.cognitiveType,
                      verifier: recordedResult.verifier,
                      quizScore: recordedResult.score,
                      outcomeStatus: recordedResult.outcomeStatus,
                      readiness: lockedNode.masteryReadiness,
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
            cognitiveType: lockedNode.cognitiveType,
            hasCheck: lockedNode.hasCheck,
            locked: false,
            checkPassed: recordedResult.passed,
            verifier: recordedResult.verifier,
            hintLevel: current.hintLevel,
            twinRep: settled,
            quizScore: recordedResult.score,
            testedOut: false,
            outcomeStatus: recordedResult.outcomeStatus,
            readiness: lockedNode.masteryReadiness,
          }).satisfiesGate;
          const assistance = passAssistance({
            hintLevel: current.hintLevel,
            assisted: recordedResult.assisted,
            settledTwinRep: current.twinRep?.status === "pending" && settled?.status === "passed",
          });
          const fsrs = isCleanUnassistedPass
            ? reviewFsrsCard(current.fsrs, 3, recordedResult.ranAt)
            : current.fsrs;
          const existingMistakes = state.progress.mistakes ?? [];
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
                  nodeSlug: slug,
                  category: "concept",
                  summary: misconception.run.feedback ?? `Misconception: ${misconception.tag}`,
                  detail: `tag:${misconception.tag}${
                    misconception.run.output.trim() ? `\n${misconception.run.output.trim()}` : ""
                  }`,
                  matchTag: misconception.tag,
                  nowIso: recordedResult.ranAt,
                })
              : isCleanUnassistedPass && assistance === "none"
                ? advanceNodeMistakesOnCleanPass(existingMistakes, state.progress.evidence ?? [], {
                    nodeSlug: slug,
                    observedAt: recordedResult.ranAt,
                    challengeInstanceId,
                    detectableTags,
                  })
                : existingMistakes;
          const handoffSummary = !recordedResult.passed
            ? `Check failed on ${lockedNode.title}${
                recordedResult.misconceptionTag === undefined
                  ? ""
                  : ` (${recordedResult.misconceptionTag})`
              }.`
            : twinFailure !== undefined
              ? `Passed check on ${lockedNode.title}, but Rep 2 (Twin-Rep) failed${
                  twinFailure.misconceptionTag === undefined
                    ? ""
                    : ` (${twinFailure.misconceptionTag})`
                }.`
              : `Passed check on ${lockedNode.title}.`;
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
              ...(recordedResult.variant === undefined ? {} : { variant: recordedResult.variant }),
              ...(recordedResult.assessmentRevision === undefined
                ? {}
                : { assessmentRevision: recordedResult.assessmentRevision }),
              ...(recordedResult.sandboxed === undefined
                ? {}
                : { sandboxed: recordedResult.sandboxed }),
            },
          ].slice(-CHECK_HISTORY_LIMIT);
          const keepsGold =
            lockedNode.status === "owned" &&
            (blockedByReadiness || (recordedResult.passed && !isCleanUnassistedPass));
          const nextTwinRep =
            settled?.status === "pending" &&
            current.hintLevel < ASSISTED_HINT_LEVEL &&
            isCleanUnassistedPass
              ? undefined
              : settled;
          return {
            node: keepsGold
              ? { ...current, checkHistory }
              : {
                  ...withoutTwinRep(withoutTestedOut(withoutCheckCriteria(current))),
                  lastCheck: recordedResult,
                  ...(fsrs === undefined ? {} : { fsrs }),
                  checkHistory,
                  ...(nextTwinRep === undefined ? {} : { twinRep: nextTwinRep }),
                },
            mistakes,
            evidence: [
              checkEvidence({
                id: evidenceId,
                nodeSlug: slug,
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
                      nodeSlug: slug,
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
              nodeSlug: slug,
              summary: handoffSummary.slice(0, 500),
              updatedAt: recordedResult.ranAt,
            },
          };
        });
      }),
    );
  });

  const setDepth: LearnService["Service"]["setDepth"] = Effect.fn("LearnService.setDepth")(
    function* (input) {
      const state = yield* load(input);
      const progress: LearnOverlayService.LearnProgress = {
        ...state.progress,
        depth: input.depth,
      };
      yield* overlay.writeProgress(state.workspace, state.course.id, progress);
      return yield* snapshot(
        assemble(
          state.course,
          state.workspace,
          state.patches,
          progress,
          state.journal,
          state.journalProposals,
        ),
      );
    },
    locked,
  );

  const markRead: LearnService["Service"]["markRead"] = Effect.fn("LearnService.markRead")(
    function* (input) {
      const state = yield* load(input);
      const node = yield* requireNode(state, input.nodeSlug);
      const current = nodeProgress(state.progress, node.slug);
      // Practice is finished by its check, never by reading past it.
      const completesOnRead = learnNodeCompletesOnRead({
        kind: node.kind,
        hasCheck: node.hasCheck,
        handsOn: node.handsOn,
      });
      if (current.readAt !== undefined || !completesOnRead) return yield* snapshot(state);
      const readAt = yield* now;
      const progress: LearnOverlayService.LearnProgress = {
        ...state.progress,
        lastActiveAt: readAt,
        nodes: { ...state.progress.nodes, [node.slug]: { ...current, readAt } },
      };
      yield* overlay.writeProgress(state.workspace, state.course.id, progress);
      return yield* snapshot(
        assemble(
          state.course,
          state.workspace,
          state.patches,
          progress,
          state.journal,
          state.journalProposals,
        ),
      );
    },
    locked,
  );

  const updateRoutes: LearnService["Service"]["updateRoutes"] = Effect.fn(
    "LearnService.updateRoutes",
  )(function* (input) {
    const state = yield* load(input);
    const courseId = state.course.id;
    const routesRead = yield* overlay.readRoutes(state.workspace, courseId);
    if (routesRead.status === "unreadable") {
      return yield* routesRead.error;
    }
    const current = routesRead.routes;
    const nowIso = yield* now;
    const findRoute = (routeId: string) => {
      const route = current.routes.find((candidate) => candidate.id === routeId);
      return route === undefined
        ? Effect.fail(new LearnRouteNotFoundError({ courseId, routeId }))
        : Effect.succeed(route);
    };
    const requireRoom = () =>
      current.routes.length >= LEARN_SAVED_ROUTE_LIMIT
        ? Effect.fail(new LearnInvalidRequestError({ reason: "route-limit" }))
        : Effect.void;
    const requireNodeSlug = (slug: string) =>
      state.bySlug.has(slug)
        ? Effect.void
        : Effect.fail(
            new LearnInvalidRequestError({ reason: "route-step-unknown", nodeSlug: slug }),
          );
    // A step the course lost may stay on a route that already had it, so editing never forces
    // the learner to drop it; a new step must exist.
    const validateSteps = Effect.fnUntraced(function* (
      steps: ReadonlyArray<string>,
      kept: ReadonlyArray<string>,
    ) {
      const seen = new Set<string>();
      for (const slug of steps) {
        if (seen.has(slug)) {
          return yield* new LearnInvalidRequestError({
            reason: "route-steps-repeat",
            nodeSlug: slug,
          });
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

    const change = input.change;
    let next: LearnOverlayService.LearnRoutes;
    switch (change.action) {
      case "create": {
        yield* requireRoom();
        yield* validateSteps(change.steps, []);
        if (change.goalSlug !== undefined) yield* requireNodeSlug(change.goalSlug);
        const route: LearnSavedRoute = {
          id: `route-${yield* random.uuidV4()}`,
          name: change.name,
          steps: change.steps,
          ...(change.goalSlug === undefined ? {} : { goalSlug: change.goalSlug }),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        next = {
          ...current,
          routes: [...current.routes, route],
          ...(change.activate === true ? { active: { kind: "saved", routeId: route.id } } : {}),
        };
        break;
      }
      case "update": {
        const route = yield* findRoute(change.routeId);
        if (change.steps !== undefined) yield* validateSteps(change.steps, route.steps);
        next = {
          ...current,
          routes: replace({
            ...route,
            ...(change.name === undefined ? {} : { name: change.name }),
            ...(change.steps === undefined ? {} : { steps: change.steps }),
            updatedAt: nowIso,
          }),
        };
        break;
      }
      case "fork": {
        yield* requireRoom();
        const source = yield* findRoute(change.routeId);
        const fork: LearnSavedRoute = {
          id: `route-${yield* random.uuidV4()}`,
          name: change.name ?? source.name,
          steps: source.steps,
          ...(source.goalSlug === undefined ? {} : { goalSlug: source.goalSlug }),
          forkedFrom: source.id,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        next = {
          ...current,
          routes: [...current.routes, fork],
          ...(change.activate === true ? { active: { kind: "saved", routeId: fork.id } } : {}),
        };
        break;
      }
      case "deactivate":
      case "reactivate": {
        const { deactivatedAt: pausedAt, ...route } = yield* findRoute(change.routeId);
        const base = change.action === "deactivate" ? dropActiveIf(route.id) : current;
        next = {
          ...base,
          routes: replace({
            ...route,
            ...(change.action === "deactivate" ? { deactivatedAt: pausedAt ?? nowIso } : {}),
            updatedAt: nowIso,
          }),
        };
        break;
      }
      case "delete": {
        const route = yield* findRoute(change.routeId);
        next = {
          ...dropActiveIf(route.id),
          routes: current.routes.filter((candidate) => candidate.id !== route.id),
        };
        break;
      }
      case "select": {
        const route = change.route;
        if (route === null) {
          next = withoutActive;
        } else if (route.kind === "goal") {
          yield* requireNodeSlug(route.goalSlug);
          next = { ...current, active: route };
        } else {
          const saved = yield* findRoute(route.routeId);
          if (saved.deactivatedAt !== undefined) {
            return yield* new LearnInvalidRequestError({ reason: "route-inactive" });
          }
          next = { ...current, active: route };
        }
        break;
      }
    }
    yield* overlay.writeRoutes(state.workspace, courseId, next);
    return yield* snapshot(state);
  }, locked);

  const recordReview: LearnService["Service"]["recordReview"] = Effect.fn(
    "LearnService.recordReview",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    if (node.status !== "owned") {
      return yield* new LearnInvalidRequestError({ reason: "node-not-owned", nodeSlug: node.slug });
    }
    const nowIso = yield* now;
    return yield* writeNodeProgress(state, node.slug, nowIso, (current) => ({
      node: {
        ...current,
        fsrs: reviewFsrsCard(current.fsrs, input.rating, nowIso),
      },
      lastSessionHandoff: {
        nodeSlug: node.slug,
        summary: `Reviewed ${node.title} (rating ${input.rating}/4).`.slice(0, 500),
        updatedAt: nowIso,
      },
    }));
  }, locked);

  const recordMistake: LearnService["Service"]["recordMistake"] = Effect.fn(
    "LearnService.recordMistake",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    const nowIso = yield* now;
    const mistakeId = `mistake-${yield* random.uuidV4()}`;
    const mistakes = upsertActiveMistake(state.progress.mistakes ?? [], {
      id: mistakeId,
      nodeSlug: node.slug,
      category: input.category,
      summary: input.summary,
      detail: input.detail,
      requiredCleanReps: input.requiredCleanReps,
      nowIso,
    });
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      activeNodeSlug: node.slug,
      mistakes,
    };
    return yield* writeProgressAndRead(state, progress, node.slug, nowIso);
  }, locked);

  const resolveMistake: LearnService["Service"]["resolveMistake"] = Effect.fn(
    "LearnService.resolveMistake",
  )(function* (input) {
    const state = yield* load(input);
    const existing = state.progress.mistakes ?? [];
    const target = existing.find((candidate) => candidate.id === input.mistakeId);
    if (target === undefined) {
      return yield* new LearnPatchNotFoundError({
        courseId: state.course.id,
        patchId: input.mistakeId,
      });
    }
    const nowIso = yield* now;
    // Only earned clean reps resolve a mistake; anything else set aside is dismissed, reps intact.
    const updated: LearnMistakeEntry =
      input.action === "reopen"
        ? { ...target, status: "active", cleanReps: 0, updatedAt: nowIso }
        : input.action === "resolve" && target.cleanReps >= target.requiredCleanReps
          ? { ...target, status: "resolved", updatedAt: nowIso }
          : { ...target, status: "dismissed", updatedAt: nowIso };
    const mistakes = existing.map((candidate) =>
      candidate.id === input.mistakeId ? updated : candidate,
    );
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      mistakes,
    };
    return yield* writeProgressAndRead(state, progress, target.nodeSlug, nowIso);
  }, locked);

  const recordExternalCheck: LearnService["Service"]["recordExternalCheck"] = Effect.fn(
    "LearnService.recordExternalCheck",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    if (node.status === "locked") {
      return yield* new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: node.slug });
    }
    const ranAt = yield* now;
    const mistakeId = `mistake-${yield* random.uuidV4()}`;
    const evidenceId = `evidence-${yield* random.uuidV4()}`;
    const blockedByReadiness = !isLearnReadinessCertifiable(node.masteryReadiness);
    const result: LearnCheckResult = {
      passed: input.passed,
      exitCode: input.passed ? 0 : 1,
      output: input.summary,
      truncated: false,
      ...(input.passed ? {} : { reasonCode: "exit_nonzero" as const }),
      ...(input.misconceptionTag === undefined ? {} : { misconceptionTag: input.misconceptionTag }),
      ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
      usedDirenv: false,
      ranAt,
      verifier: input.verifier ?? "agent",
      ...(input.score === undefined ? {} : { score: input.score }),
      ...(input.assisted === true ? { assisted: true } : {}),
      ...(blockedByReadiness && input.passed ? { outcomeStatus: "inconclusive" as const } : {}),
    };
    return yield* writeNodeProgress(state, node.slug, ranAt, (current) => {
      const settled =
        current.twinRep === undefined
          ? undefined
          : // An external verifier judges the work as it stands, Rep 2 included, in one verdict.
            settleLearnTwinRep(current.twinRep, {
              nodeCheckPassed:
                !blockedByReadiness &&
                input.passed &&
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
        checkPassed: input.passed,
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
        input.summary,
        JSON.stringify(input.criteria ?? []),
        String(input.score ?? ""),
      ]);
      const fsrs = isCleanUnassistedPass ? reviewFsrsCard(current.fsrs, 3, ranAt) : current.fsrs;
      const existingMistakes = state.progress.mistakes ?? [];
      const failedCriteria = (input.criteria ?? [])
        .filter((criterion) => !criterion.passed)
        .map((criterion) =>
          criterion.detail ? `${criterion.label}: ${criterion.detail}` : criterion.label,
        );
      const detailParts = [
        ...(input.misconceptionTag === undefined ? [] : [`tag:${input.misconceptionTag}`]),
        ...failedCriteria,
        ...(input.summary.trim() ? [input.summary.trim()] : []),
      ];
      const mistakes =
        !input.passed &&
        (input.misconceptionTag !== undefined || input.mistakeCategory !== undefined)
          ? upsertActiveMistake(existingMistakes, {
              id: mistakeId,
              nodeSlug: node.slug,
              category: input.mistakeCategory ?? "concept",
              summary:
                input.feedback?.trim() ||
                input.summary.trim() ||
                (input.misconceptionTag
                  ? `Misconception: ${input.misconceptionTag}`
                  : `Check failed on ${node.title}`),
              detail: detailParts.length > 0 ? detailParts.join("\n") : undefined,
              matchTag: input.misconceptionTag,
              nowIso: ranAt,
            })
          : isCleanUnassistedPass && assistance === "none"
            ? advanceNodeMistakesOnCleanPass(existingMistakes, state.progress.evidence ?? [], {
                nodeSlug: node.slug,
                observedAt: ranAt,
                challengeInstanceId,
                detectableTags: [],
              })
            : existingMistakes;
      const handoffSummary =
        input.summary.trim() ||
        (input.passed
          ? `Passed external check on ${node.title}.`
          : `External check failed on ${node.title}.`);
      const checkHistory = [
        ...current.checkHistory,
        {
          ranAt,
          passed: input.passed,
          ...(result.reasonCode === undefined ? {} : { reasonCode: result.reasonCode }),
          ...(result.misconceptionTag === undefined
            ? {}
            : { misconceptionTag: result.misconceptionTag }),
          ...(result.outcomeStatus === undefined ? {} : { outcomeStatus: result.outcomeStatus }),
        },
      ].slice(-CHECK_HISTORY_LIMIT);
      const quizAttempts =
        input.quizAnswers === undefined
          ? current.quizAttempts
          : [
              ...(current.quizAttempts ?? []),
              {
                ranAt,
                passed: input.passed,
                ...(input.assisted === true ? { assisted: true } : {}),
                answers: input.quizAnswers,
              },
            ].slice(-QUIZ_ATTEMPT_LIMIT);
      // Neither a retry with answers shown, a model verdict, nor a non-certifying/unavailable
      // check revokes Gold already earned with valid evidence.
      const keepsGold =
        node.status === "owned" &&
        (blockedByReadiness ||
          (input.passed &&
            (!isCleanUnassistedPass || input.assisted === true || result.verifier === "agent")));
      const nextTwinRep =
        settled?.status === "pending" &&
        current.hintLevel < ASSISTED_HINT_LEVEL &&
        isCleanUnassistedPass
          ? undefined
          : settled;
      return {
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
        node: keepsGold
          ? { ...current, checkHistory, ...(quizAttempts === undefined ? {} : { quizAttempts }) }
          : {
              ...withoutTwinRep(withoutTestedOut(withoutCheckCriteria(current))),
              lastCheck: result,
              ...(fsrs === undefined ? {} : { fsrs }),
              ...(input.criteria === undefined ? {} : { lastCheckCriteria: input.criteria }),
              checkHistory,
              ...(quizAttempts === undefined ? {} : { quizAttempts }),
              ...(nextTwinRep === undefined ? {} : { twinRep: nextTwinRep }),
            },
        mistakes,
        lastSessionHandoff: {
          nodeSlug: node.slug,
          summary: handoffSummary.slice(0, 500),
          updatedAt: ranAt,
        },
      };
    });
  }, locked);

  const utf8 = new TextEncoder();

  const verifyObservation: LearnService["Service"]["verifyObservation"] = Effect.fn(
    "LearnService.verifyObservation",
  )(function* (input) {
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
    const node = yield* requireNode(state, input.nodeSlug);
    if (node.status === "locked") {
      return yield* new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: node.slug });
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
      return { verdict: "inconclusive" } satisfies LearnVerifyObservationResult;
    }
    const ranAt = yield* now;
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
      ...(blockedByReadiness && passed ? { outcomeStatus: "inconclusive" as const } : {}),
    };
    const updatedNode = yield* writeNodeProgress(state, node.slug, ranAt, (current) => {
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
      const fsrs = isCleanUnassistedPass ? reviewFsrsCard(current.fsrs, 3, ranAt) : current.fsrs;
      const existingMistakes = state.progress.mistakes ?? [];
      const mistakes =
        isCleanUnassistedPass && assistance === "none"
          ? advanceNodeMistakesOnCleanPass(existingMistakes, state.progress.evidence ?? [], {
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
          ...(result.outcomeStatus === undefined ? {} : { outcomeStatus: result.outcomeStatus }),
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
      return {
        node: keepsGold
          ? { ...current, checkHistory }
          : {
              ...withoutTwinRep(withoutTestedOut(withoutCheckCriteria(current))),
              lastCheck: result,
              ...(evaluation.criteria.length === 0
                ? {}
                : { lastCheckCriteria: evaluation.criteria }),
              ...(fsrs === undefined ? {} : { fsrs }),
              checkHistory,
              ...(nextTwinRep === undefined ? {} : { twinRep: nextTwinRep }),
            },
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
      };
    });
    return {
      verdict: evaluation.verdict,
      ...(evaluation.criteria.length === 0 ? {} : { criteria: evaluation.criteria }),
      node: updatedNode,
    } satisfies LearnVerifyObservationResult;
  }, locked);

  const proposeJournal: LearnService["Service"]["proposeJournal"] = Effect.fn(
    "LearnService.proposeJournal",
  )(function* (input) {
    const state = yield* load(input);
    if (input.nodeSlug !== undefined) {
      yield* requireNode(state, input.nodeSlug);
    }
    const createdAt = yield* now;
    const summary = (input.summary?.trim() || input.text.trim()).slice(0, 500);
    const proposal: LearnJournalProposal = {
      id: `journal-proposal-${yield* random.uuidV4()}`,
      courseId: state.course.id,
      kind: input.kind,
      text: input.text.trim(),
      summary,
      ...(input.nodeSlug === undefined ? {} : { nodeSlug: input.nodeSlug }),
      status: "pending",
      createdAt,
      updatedAt: createdAt,
    };
    yield* overlay.writeJournalProposals(state.workspace, state.course.id, [
      ...state.journalProposals,
      proposal,
    ]);
    return proposal;
  }, locked);

  const appendJournal: LearnService["Service"]["appendJournal"] = Effect.fn(
    "LearnService.appendJournal",
  )(function* (input) {
    const state = yield* load(input);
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
        courseId: state.course.id,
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
    const nextProposals =
      proposal === undefined
        ? state.journalProposals
        : state.journalProposals.map((candidate) =>
            candidate.id === proposal.id
              ? { ...candidate, status: "accepted" as const, updatedAt: createdAt }
              : candidate,
          );
    if (proposal !== undefined) {
      yield* overlay.writeJournalProposals(state.workspace, state.course.id, nextProposals);
    }
    return yield* snapshot(
      assemble(
        state.course,
        state.workspace,
        state.patches,
        state.progress,
        nextJournal,
        nextProposals,
      ),
    );
  }, locked);

  const removeJournalEntry: LearnService["Service"]["removeJournalEntry"] = Effect.fn(
    "LearnService.removeJournalEntry",
  )(function* (input) {
    const state = yield* load(input);
    const updatedAt = yield* now;
    const pendingProposal = state.journalProposals.find(
      (candidate) => candidate.id === input.entryId && candidate.status === "pending",
    );
    if (pendingProposal !== undefined) {
      const nextProposals = state.journalProposals.map((candidate) =>
        candidate.id === pendingProposal.id
          ? { ...candidate, status: "discarded" as const, updatedAt }
          : candidate,
      );
      yield* overlay.writeJournalProposals(state.workspace, state.course.id, nextProposals);
      return yield* snapshot(
        assemble(
          state.course,
          state.workspace,
          state.patches,
          state.progress,
          state.journal,
          nextProposals,
        ),
      );
    }
    const nextJournal = state.journal.filter((entry) => entry.id !== input.entryId);
    if (nextJournal.length === state.journal.length) {
      return yield* new LearnJournalEntryNotFoundError({
        courseId: state.course.id,
        entryId: input.entryId,
      });
    }
    yield* overlay.writeJournal(state.workspace, nextJournal);
    return yield* snapshot(
      assemble(
        state.course,
        state.workspace,
        state.patches,
        state.progress,
        nextJournal,
        state.journalProposals,
      ),
    );
  }, locked);

  const requireCluster = (state: Assembled, clusterId: string) => {
    const declared = state.course.clusters?.find((cluster) => cluster.id === clusterId);
    const members = state.nodes.filter((node) => node.cluster === clusterId);
    if (declared === undefined && members.length === 0) {
      return Effect.fail(new LearnClusterNotFoundError({ courseId: state.course.id, clusterId }));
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
    const state = yield* load(input);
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
        passed: false,
        testedOutSlugs: [],
        excludedSlugs: evaluation.excludedSlugs,
        tree: yield* snapshot(state),
      } satisfies LearnTestOutClusterResult;
    }
    const ranAt = yield* now;
    const summary =
      input.summary?.trim() ||
      `Cluster diagnostic test-out passed (${Math.round(input.score * 100)}%).`;
    const nextNodes = { ...state.progress.nodes };
    const testedOut = new Set<string>();
    const settled = new Set<string>();
    // Testing out a node can unlock the next eligible one, so statuses are re-derived per round; a
    // node still locked (e.g. behind an excluded procedure) is never written as tested out.
    let current: Assembled = state;
    let advanced = true;
    while (advanced) {
      advanced = false;
      for (const slug of evaluation.eligibleSlugs) {
        if (settled.has(slug)) continue;
        const assembledNode = current.bySlug.get(slug);
        if (assembledNode?.status === "locked") continue;
        settled.add(slug);
        const nodeState = nodeProgress(state.progress, slug);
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
        nextNodes[slug] = {
          ...withoutTwinRep(withoutCheckCriteria(nodeState)),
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
        current = assemble(
          state.course,
          state.workspace,
          state.patches,
          { ...state.progress, nodes: { ...nextNodes } },
          state.journal,
          state.journalProposals,
        );
      }
    }
    const testedOutSlugs = evaluation.eligibleSlugs.filter((slug) => testedOut.has(slug));
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      nodes: nextNodes,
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
    };
    yield* overlay.writeProgress(state.workspace, state.course.id, progress);
    const final = assemble(
      state.course,
      state.workspace,
      state.patches,
      progress,
      state.journal,
      state.journalProposals,
    );
    return {
      passed: true,
      testedOutSlugs,
      excludedSlugs: evaluation.excludedSlugs,
      tree: yield* snapshot(final),
    } satisfies LearnTestOutClusterResult;
  }, locked);

  const redoCluster: LearnService["Service"]["redoCluster"] = Effect.fn("LearnService.redoCluster")(
    function* (input) {
      const state = yield* load(input);
      const cluster = yield* requireCluster(state, input.clusterId);
      const nowIso = yield* now;
      const nextNodes = { ...state.progress.nodes };
      let firstResetSlug: string | undefined;
      for (const member of cluster.members) {
        const current = state.progress.nodes[member.slug];
        if (current?.testedOut !== true) continue;
        delete nextNodes[member.slug];
        firstResetSlug ??= member.slug;
      }
      const progress: LearnOverlayService.LearnProgress = {
        ...state.progress,
        nodes: nextNodes,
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
      };
      yield* overlay.writeProgress(state.workspace, state.course.id, progress);
      return yield* snapshot(
        assemble(
          state.course,
          state.workspace,
          state.patches,
          progress,
          state.journal,
          state.journalProposals,
        ),
      );
    },
    locked,
  );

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

  const compileCourse: LearnService["Service"]["compileCourse"] = Effect.fn(
    "LearnService.compileCourse",
  )(function* (input) {
    const state = yield* load(input);
    const report = state.compileReport;
    if (input.dryRunChecks !== true) return report;
    const errors: LearnCourseCompileIssue[] = [...report.errors];
    const warnings: LearnCourseCompileIssue[] = [...report.warnings];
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
      const node = yield* requireNode(state, input.nodeSlug);
      const wager = node.source.wager;
      if (
        wager === undefined ||
        wager.id !== input.wagerId ||
        !wager.options.some((option) => option.id === input.selectedOptionId)
      ) {
        return yield* new LearnInvalidRequestError({
          reason: "wager-mismatch",
          nodeSlug: node.slug,
        });
      }
      const observedAt = yield* now;
      const evidenceId = `evidence-${yield* random.uuidV4()}`;
      const correct = input.selectedOptionId === wager.correctOptionId;
      const graded = wager.verificationTier !== "ungraded-study-aid";
      const summary = input.reasoning?.trim();
      // A prediction is evidence only: it never moves status, reviews, or the mistake journal.
      return yield* writeNodeProgress(state, node.slug, observedAt, (current) => ({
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
      }));
    },
    locked,
  );

  const disputeEvidence: LearnService["Service"]["disputeEvidence"] = Effect.fn(
    "LearnService.disputeEvidence",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    const createdAt = yield* now;
    const disputeId = `dispute-${yield* random.uuidV4()}`;
    const evidenceId = `evidence-${yield* random.uuidV4()}`;
    const learnerClaim = input.learnerClaim.trim();
    return yield* writeNodeProgress(state, node.slug, createdAt, (current) => ({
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
    }));
  }, locked);

  const recordOpened: LearnService["Service"]["recordOpened"] = Effect.fn(
    "LearnService.recordOpened",
  )(function* (input) {
    const state = yield* load({ workspaceRoot: input.workspaceRoot });
    const openedAt = yield* now;
    const nodeSlug =
      input.nodeSlug !== undefined && state.bySlug.has(input.nodeSlug) ? input.nodeSlug : undefined;
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      // Only looking at the course is not studying it, so it never becomes the lesson to resume.
      ...(input.introSeen === true && nodeSlug === undefined ? {} : { lastActiveAt: openedAt }),
      ...(nodeSlug === undefined ? {} : { activeNodeSlug: nodeSlug }),
      ...(input.introSeen === true && state.progress.introSeenAt === undefined
        ? { introSeenAt: openedAt }
        : {}),
    };
    yield* overlay.writeProgress(state.workspace, state.course.id, progress);
  }, locked);

  return LearnService.of({
    recordOpened,
    getTree,
    readNode,
    proposePatch,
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
    preflight,
    compileCourse,
    recordWager,
    disputeEvidence,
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
        LearnRegistryRepository.layer,
        LearnVerifierRunner.layer,
        fileVerifier,
      ),
    ),
  );

export const layer = layerWithFileVerifier(LearnFileVerifier.layer);
