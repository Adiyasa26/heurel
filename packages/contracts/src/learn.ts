import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { SnapShotAccessibility } from "./chatAttachment.ts";

/** Semantic, order-free node names: `type-narrowing`, never `01-type-narrowing`. */
export const LEARN_SLUG_PATTERN = /^(?!\d+(?:-|$))[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const LearnSlug = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(LEARN_SLUG_PATTERN),
);
export type LearnSlug = typeof LearnSlug.Type;

export const LearnCourseId = Schema.String.check(
  Schema.isMaxLength(80),
  Schema.isPattern(LEARN_SLUG_PATTERN),
);
export type LearnCourseId = typeof LearnCourseId.Type;

export const LearnZoomLevel = Schema.Literals(["material", "sheet", "cue"]);
export type LearnZoomLevel = typeof LearnZoomLevel.Type;

export const LearnNodeStatus = Schema.Literals([
  "locked",
  "active",
  "assisted",
  "verified",
  "owned",
  "stub",
]);
export type LearnNodeStatus = typeof LearnNodeStatus.Type;

export const LearnNodeRole = Schema.Literals(["core", "side", "capstone"]);
export type LearnNodeRole = typeof LearnNodeRole.Type;

/** What a node asks of the learner: read an `article`, take a `quiz`, or do `hands-on` work. */
export const LearnNodeKind = Schema.Literals(["article", "quiz", "hands-on"]);
export type LearnNodeKind = typeof LearnNodeKind.Type;

/** Kinds older courses wrote. They still load, each read as a {@link LearnNodeKind}. */
export const LearnLegacyNodeKind = Schema.Literals([
  "hub",
  "lesson",
  "challenge",
  "capstone",
  "playbook",
]);
export type LearnLegacyNodeKind = typeof LearnLegacyNodeKind.Type;

/** Cognitive target of a node, deciding how mastery and cluster test-out gate it. */
export const LearnCognitiveType = Schema.Literals(["memory", "concept", "procedure", "design"]);
/** Cognitive target of a node, deciding how mastery and cluster test-out gate it. */
export type LearnCognitiveType = typeof LearnCognitiveType.Type;

/** Minimum unassisted score (0..1) required for memory mastery and cluster diagnostic test-out. */
export const LEARN_MASTERY_QUIZ_THRESHOLD = 0.9;

/** Entry categories stored in `.t3learn/journal.md`. */
export const LearnJournalEntryKind = Schema.Literals(["mission", "handoff", "insight"]);
/** Entry categories stored in `.t3learn/journal.md`. */
export type LearnJournalEntryKind = typeof LearnJournalEntryKind.Type;

/** Lifecycle of a journal entry proposed by the tutor before it reaches `.t3learn/journal.md`. */
export const LearnJournalProposalStatus = Schema.Literals(["pending", "accepted", "discarded"]);
/** Lifecycle of a journal entry proposed by the tutor before it reaches `.t3learn/journal.md`. */
export type LearnJournalProposalStatus = typeof LearnJournalProposalStatus.Type;

/** One learner-confirmed entry stored in the course's human-editable `.t3learn/journal.md`. */
export const LearnJournalEntry = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  nodeSlug: Schema.optional(LearnSlug),
  createdAt: IsoDateTime,
});
/** One learner-confirmed entry stored in the course's human-editable `.t3learn/journal.md`. */
export type LearnJournalEntry = typeof LearnJournalEntry.Type;

/** A tutor-proposed journal entry awaiting the learner's Accept or Discard. */
export const LearnJournalProposal = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  courseId: LearnCourseId,
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  summary: Schema.String.check(Schema.isMaxLength(500)),
  nodeSlug: Schema.optional(LearnSlug),
  status: LearnJournalProposalStatus,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
/** A tutor-proposed journal entry awaiting the learner's Accept or Discard. */
export type LearnJournalProposal = typeof LearnJournalProposal.Type;

export const LearnClusterColor = Schema.Literals([
  "blue",
  "amber",
  "emerald",
  "violet",
  "rose",
  "cyan",
  "orange",
  "teal",
]);
export type LearnClusterColor = typeof LearnClusterColor.Type;

export const LearnNodeIcon = Schema.Literals([
  "book",
  "compass",
  "help",
  "flame",
  "trophy",
  "wrench",
  "code",
  "layers",
  "terminal",
  "table",
  "chart",
  "pen",
  "box",
  "sigma",
  "git",
  "bug",
  "sparkles",
]);
export type LearnNodeIcon = typeof LearnNodeIcon.Type;

export const LearnCluster = Schema.Struct({
  id: LearnSlug,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  color: LearnClusterColor,
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
  icon: Schema.optional(LearnNodeIcon),
});
export type LearnCluster = typeof LearnCluster.Type;

/** A familiar world a learner can view the skill tree through; `fresh` shows no analogy. */
export const LearnAnalogyLens = Schema.Literals(["fresh", "typescript", "python", "excel"]);
export type LearnAnalogyLens = typeof LearnAnalogyLens.Type;

const LearnAnalogyText = TrimmedNonEmptyString.check(Schema.isMaxLength(240));

/** Frontmatter `analogies`: an optional one-line bridge per lens, e.g. `excel: "Like a VLOOKUP…"`. */
export const LearnNodeAnalogies = Schema.Struct({
  typescript: Schema.optional(LearnAnalogyText),
  python: Schema.optional(LearnAnalogyText),
  excel: Schema.optional(LearnAnalogyText),
});
export type LearnNodeAnalogies = typeof LearnNodeAnalogies.Type;

export const LearnQuizQuestionKind = Schema.Literals([
  "single-choice",
  "multi-choice",
  "short-answer",
]);
export type LearnQuizQuestionKind = typeof LearnQuizQuestionKind.Type;

export const LearnQuizQuestion = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: LearnQuizQuestionKind,
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  options: Schema.optional(Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500)))),
  correctIndices: Schema.optional(Schema.Array(NonNegativeInt)),
  sampleAnswer: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  explanation: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  misconceptionTag: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
});
export type LearnQuizQuestion = typeof LearnQuizQuestion.Type;

export const LearnQuizSpec = Schema.Struct({
  /** Fraction of questions to answer correctly, in `(0, 1]`. */
  passThreshold: Schema.optional(Schema.Number),
  questions: Schema.Array(LearnQuizQuestion),
});
export type LearnQuizSpec = typeof LearnQuizSpec.Type;

export const LearnHintLevel = Schema.Literals([0, 1, 2, 3, 4]);
export type LearnHintLevel = typeof LearnHintLevel.Type;

export const LearnCourseDepth = Schema.Literals(["guided", "standard", "fast-track"]);
export type LearnCourseDepth = typeof LearnCourseDepth.Type;

export const LearnVerifierKind = Schema.Literals(["shell", "visual-uia", "file", "hybrid"]);
export type LearnVerifierKind = typeof LearnVerifierKind.Type;

/**
 * How a beginner did on a 60-second starter challenge, used to pace the course generated after it:
 * `explorer` is new to the idea, `switcher` knows a neighbouring tool, `practitioner` already does it.
 */
export const LearnLearnerClass = Schema.Literals(["explorer", "switcher", "practitioner"]);
/** How a beginner did on a 60-second starter challenge; see {@link LearnLearnerClass}. */
export type LearnLearnerClass = typeof LearnLearnerClass.Type;

/** Where a course's skill is practiced: a desktop app, a web app, pure concepts, or code. */
export const LearnTargetSurface = Schema.Literals(["desktop-app", "web-app", "concept", "code"]);
/** Where a course's skill is practiced; see {@link LearnTargetSurface}. */
export type LearnTargetSurface = typeof LearnTargetSurface.Type;

/**
 * What a course is practiced in: the surface, an optional `LEARN_APP_REGISTRY` app id, a display
 * name, the app versions the material was written for, and whether Tier 0 is practiced in the app
 * (`false` keeps the first win to widgets and quizzes).
 */
export const LearnTarget = Schema.Struct({
  surface: LearnTargetSurface,
  appId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  displayName: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(160))),
  versionRange: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  tier0: Schema.optional(Schema.Boolean),
});
/** What a course is practiced in; see {@link LearnTarget}. */
export type LearnTarget = typeof LearnTarget.Type;

export const LearnMistakeCategory = Schema.Literals([
  "system",
  "concept",
  "application",
  "mechanical",
]);
export type LearnMistakeCategory = typeof LearnMistakeCategory.Type;

/** `dismissed`: the learner or tutor judged the entry wrong; it stays visible and can be reopened. */
export const LearnMistakeStatus = Schema.Literals(["active", "retrying", "resolved", "dismissed"]);
export type LearnMistakeStatus = typeof LearnMistakeStatus.Type;

export const LearnFsrsRating = Schema.Literals([1, 2, 3, 4]);
export type LearnFsrsRating = typeof LearnFsrsRating.Type;

export const LearnFsrsState = Schema.Struct({
  stability: Schema.Number,
  difficulty: Schema.Number,
  retrievability: Schema.Number,
  dueAt: IsoDateTime,
  lastReviewedAt: Schema.optional(IsoDateTime),
  reps: NonNegativeInt,
  lapses: NonNegativeInt,
  isDue: Schema.Boolean,
});
export type LearnFsrsState = typeof LearnFsrsState.Type;

export const LearnMistakeEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  nodeSlug: LearnSlug,
  category: LearnMistakeCategory,
  summary: Schema.String.check(Schema.isMaxLength(500)),
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(4_000))),
  status: LearnMistakeStatus,
  cleanReps: NonNegativeInt,
  requiredCleanReps: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnMistakeEntry = typeof LearnMistakeEntry.Type;

const LearnStepShortcut = TrimmedNonEmptyString.check(Schema.isMaxLength(120));

/** Per-platform keyboard shortcuts for a step; `default` applies where no platform key is set. */
export const LearnStepShortcuts = Schema.Struct({
  win: Schema.optional(LearnStepShortcut),
  mac: Schema.optional(LearnStepShortcut),
  linux: Schema.optional(LearnStepShortcut),
  default: Schema.optional(LearnStepShortcut),
});
/** Per-platform keyboard shortcuts for a step; see {@link LearnStepShortcuts}. */
export type LearnStepShortcuts = typeof LearnStepShortcuts.Type;

const LearnStepLocateText = TrimmedNonEmptyString.check(Schema.isMaxLength(160));

/**
 * How to find a step's control when its menu path moved: accessible labels to match, optional
 * accessibility roles, and a coarse screen region such as `"properties panel"`.
 */
export const LearnStepLocate = Schema.Struct({
  labels: Schema.Array(LearnStepLocateText).check(Schema.isMaxLength(16)),
  roles: Schema.optional(Schema.Array(LearnStepLocateText).check(Schema.isMaxLength(16))),
  region: Schema.optional(LearnStepLocateText),
});
/** How to find a step's control; see {@link LearnStepLocate}. */
export type LearnStepLocate = typeof LearnStepLocate.Type;

export const LearnStepItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  done: Schema.Boolean,
  /** What the step achieves, independent of where its control sits in any one app version. */
  intent: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
  shortcuts: Schema.optional(LearnStepShortcuts),
  /** A command-palette or CLI command that does the step, e.g. `"Add Modifier > Bevel"`. */
  command: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  locate: Schema.optional(LearnStepLocate),
  /** App versions this step's path was written for, overriding the course target's range. */
  versionRange: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
});
export type LearnStepItem = typeof LearnStepItem.Type;

export const LearnCheckCriterion = Schema.Struct({
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  passed: Schema.Boolean,
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
});
export type LearnCheckCriterion = typeof LearnCheckCriterion.Type;

export const LEARN_QUIZ_ANSWER_MAX_LENGTH = 300;
export const LEARN_QUIZ_ATTEMPT_MAX_QUESTIONS = 100;

/** One question in a recorded quiz attempt; its prompt and explanation stay in the node's quiz. */
export const LearnQuizAttemptAnswer = Schema.Struct({
  questionId: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  passed: Schema.Boolean,
  /** The picked options or the learner's own words, clipped. */
  answer: Schema.optional(Schema.String.check(Schema.isMaxLength(LEARN_QUIZ_ANSWER_MAX_LENGTH))),
});
export type LearnQuizAttemptAnswer = typeof LearnQuizAttemptAnswer.Type;

export const LearnQuizAttempt = Schema.Struct({
  ranAt: IsoDateTime,
  passed: Schema.Boolean,
  /** Taken after the answers were shown: Silver at best. */
  assisted: Schema.optional(Schema.Boolean),
  answers: Schema.Array(LearnQuizAttemptAnswer).check(
    Schema.isMaxLength(LEARN_QUIZ_ATTEMPT_MAX_QUESTIONS),
  ),
});
export type LearnQuizAttempt = typeof LearnQuizAttempt.Type;

export const LearnSessionHandoff = Schema.Struct({
  nodeSlug: LearnSlug,
  summary: Schema.String.check(Schema.isMaxLength(500)),
  updatedAt: IsoDateTime,
});
export type LearnSessionHandoff = typeof LearnSessionHandoff.Type;

/** W3C-style quote selector plus a position hint, so an anchor survives edits around it. */
export const LearnSelectionAnchor = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(20_000)),
  start: NonNegativeInt,
  end: NonNegativeInt,
  prefix: Schema.String.check(Schema.isMaxLength(512)),
  suffix: Schema.String.check(Schema.isMaxLength(512)),
  headingPath: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
});
export type LearnSelectionAnchor = typeof LearnSelectionAnchor.Type;

export const LearnMisconceptionRule = Schema.Struct({
  pattern: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  tag: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  feedback: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
});
export type LearnMisconceptionRule = typeof LearnMisconceptionRule.Type;

export const LearnCheckSpec = Schema.Struct({
  command: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  /** Relative to the workspace root, which it may not leave. */
  cwd: Schema.optional(Schema.String.check(Schema.isMaxLength(1_024))),
  /** Capped by the server's own ceiling. */
  timeoutMs: Schema.optional(Schema.Number),
  misconceptionRules: Schema.optional(Schema.Array(LearnMisconceptionRule)),
});
export type LearnCheckSpec = typeof LearnCheckSpec.Type;

/** The largest file a file check reads; bigger files are refused before parsing. */
export const LEARN_CHECK_MAX_FILE_BYTES = 16 * 1024 * 1024;

const LearnAssertionText = TrimmedNonEmptyString.check(Schema.isMaxLength(500));

/** An A1 cell reference such as `B2` or `$C$10`; `$` anchors are ignored when matching. */
export const LearnSpreadsheetCellRef = Schema.String.check(
  Schema.isPattern(/^\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,6}$/),
);
/** An A1 cell reference such as `B2` or `$C$10`; `$` anchors are ignored when matching. */
export type LearnSpreadsheetCellRef = typeof LearnSpreadsheetCellRef.Type;

/**
 * One fact a saved Office file must show. Formulas compare without a leading `=`, `_xlfn.`-style
 * prefixes, whitespace or case (string literals keep theirs), so a typed value never passes a
 * formula assertion. There is no regex, so authors cannot write a pattern that hangs the grader.
 */
export const LearnFileAssertion = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("xlsx-cell"),
    cell: LearnSpreadsheetCellRef,
    /** Defaults to the workbook's first sheet; matched case-insensitively. */
    sheet: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(31))),
    formulaContains: Schema.optional(LearnAssertionText),
    formulaEquals: Schema.optional(LearnAssertionText),
    /** The value the app last calculated and saved for the cell. */
    valueEquals: Schema.optional(
      Schema.Union([Schema.String.check(Schema.isMaxLength(500)), Schema.Number, Schema.Boolean]),
    ),
    /** Allowed absolute difference for a numeric `valueEquals`. */
    tolerance: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  Schema.Struct({
    kind: Schema.Literal("docx-heading"),
    level: Schema.Literals([1, 2, 3, 4, 5, 6]),
    textContains: LearnAssertionText,
  }),
  Schema.Struct({
    kind: Schema.Literal("pptx-slide"),
    /** 1-based, in presentation order. */
    index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(1_000)),
    titleContains: Schema.optional(LearnAssertionText),
    /** Non-empty paragraphs outside the title. */
    minBullets: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({ kind: Schema.Literal("text-contains"), text: LearnAssertionText }),
]);
/** One fact a saved Office file must show; see the schema for how formulas compare. */
export type LearnFileAssertion = typeof LearnFileAssertion.Type;

/** A node check that grades a saved `.xlsx`, `.xlsm`, `.docx` or `.pptx` file in the workspace. */
export const LearnFileCheckSpec = Schema.Struct({
  /** Relative to the workspace root, which it may not leave. */
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(1_024)),
  assertions: Schema.Array(LearnFileAssertion).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
});
/** A node check that grades a saved `.xlsx`, `.xlsm`, `.docx` or `.pptx` file in the workspace. */
export type LearnFileCheckSpec = typeof LearnFileCheckSpec.Type;

/** The largest serialized UTF-8 accessibility observation `learn.verifyObservation` accepts. */
export const LEARN_OBSERVATION_MAX_BYTES = 64 * 1024;

/**
 * One deterministic fact an accessibility tree or window title must show. Matching uses plain
 * case-insensitive substring or equality checks (no regex), so authors cannot stall the grader.
 */
export const LearnUiPredicate = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("element"),
    /** Case-insensitive role match (e.g. `button`, `checkbox`, `menuitem`). */
    role: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(100))),
    nameContains: LearnAssertionText,
    /** Expected accessibility state (e.g. `checked`, `unchecked`, `expanded`, `selected`, `focused`, `enabled`, `disabled`). */
    state: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  }),
  Schema.Struct({
    kind: Schema.Literal("value"),
    nameContains: LearnAssertionText,
    equals: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    contains: Schema.optional(LearnAssertionText),
  }).check(
    Schema.makeFilter(
      (predicate) =>
        predicate.equals !== undefined ||
        predicate.contains !== undefined ||
        "A value predicate must specify equals or contains.",
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("title"),
    contains: LearnAssertionText,
  }),
]);
/** One deterministic fact an accessibility tree or window title must show. */
export type LearnUiPredicate = typeof LearnUiPredicate.Type;

/**
 * A node check that grades a captured window against deterministic UIA/AX predicates, falling
 * back to the tutor with `rubric` when the observation cannot decide them (such as canvas apps).
 */
export const LearnVisualCheckSpec = Schema.Struct({
  predicates: Schema.Array(LearnUiPredicate).check(Schema.isMaxLength(64)),
  /** Guidance passed to the tutor when predicates are inconclusive or absent. */
  rubric: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2_000))),
});
/** A node check that grades a captured window against deterministic UIA/AX predicates. */
export type LearnVisualCheckSpec = typeof LearnVisualCheckSpec.Type;

const LearnMarkdown = Schema.String.check(Schema.isMaxLength(100_000));

export const LearnPatchOp = Schema.Union([
  Schema.Struct({ op: Schema.Literal("answer"), explanation: LearnMarkdown }),
  Schema.Struct({ op: Schema.Literal("rewrite"), replacement: LearnMarkdown }),
  Schema.Struct({
    op: Schema.Literal("insert"),
    markdown: LearnMarkdown,
    position: Schema.Literals(["before", "after"]),
  }),
  Schema.Struct({
    op: Schema.Literal("split"),
    childSlug: LearnSlug,
    childTitle: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    childMaterial: LearnMarkdown,
    childSheet: Schema.optional(LearnMarkdown),
    childCue: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    checkSpec: Schema.optional(LearnCheckSpec),
  }),
  Schema.Struct({
    op: Schema.Literal("attach"),
    kind: Schema.Literals(["check", "example", "reference"]),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    markdown: Schema.optional(LearnMarkdown),
    checkSpec: Schema.optional(LearnCheckSpec),
  }),
]);
export type LearnPatchOp = typeof LearnPatchOp.Type;

export const LearnPatchStatus = Schema.Literals([
  "pending",
  "accepted",
  "discarded",
  "reverted",
  "orphaned",
]);
export type LearnPatchStatus = typeof LearnPatchStatus.Type;

export const LearnPatchRecord = Schema.Struct({
  id: TrimmedNonEmptyString,
  courseId: LearnCourseId,
  nodeSlug: LearnSlug,
  op: LearnPatchOp,
  anchor: Schema.optional(LearnSelectionAnchor),
  status: LearnPatchStatus,
  summary: Schema.String.check(Schema.isMaxLength(500)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnPatchRecord = typeof LearnPatchRecord.Type;

export const LearnCheckReasonCode = Schema.Literals([
  "exit_nonzero",
  "timeout",
  "no_check",
  "spawn_error",
  /** A file check read the file and at least one assertion failed. */
  "assertion_failed",
  /** The file check's file does not exist; nothing is recorded. */
  "file_missing",
  /** The file check's file is over `LEARN_CHECK_MAX_FILE_BYTES`; nothing is recorded. */
  "file_too_large",
  /** Not a readable Office package (corrupt, encrypted, legacy binary, or a zip bomb); nothing is recorded. */
  "file_unreadable",
]);
export type LearnCheckReasonCode = typeof LearnCheckReasonCode.Type;

/** Who judged a check. Display only: it never changes how a pass counts toward mastery. */
export const LearnCheckVerifier = Schema.Literals([
  "shell",
  "file",
  "uia",
  "agent",
  "widget",
  "quiz",
]);
/** Who judged a check. Display only: it never changes how a pass counts toward mastery. */
export type LearnCheckVerifier = typeof LearnCheckVerifier.Type;

/**
 * How strongly a node's mastery claim is backed: `tier1-executable` runs a deterministic check,
 * `tier2-causal-model` grades predictions or explanations against a stated model, and
 * `ungraded-study-aid` verifies nothing and so never counts toward ownership.
 */
export const LearnVerificationTier = Schema.Literals([
  "tier1-executable",
  "tier2-causal-model",
  "ungraded-study-aid",
]);
/** How strongly a node's mastery claim is backed; see {@link LearnVerificationTier}. */
export type LearnVerificationTier = typeof LearnVerificationTier.Type;

/** Which exercise a check graded: the node's `main` task or its distinct `twin`. */
export const LearnCheckVariant = Schema.Literals(["main", "twin"]);
export type LearnCheckVariant = typeof LearnCheckVariant.Type;

/**
 * What a check run proved. `environment_blocked` (missing toolchain, sandbox refusal) and
 * `inconclusive` say nothing about the learner, so neither may count as a failed attempt.
 */
export const LearnCheckOutcomeStatus = Schema.Literals([
  "passed",
  "failed",
  "environment_blocked",
  "inconclusive",
]);
/** What a check run proved; see {@link LearnCheckOutcomeStatus}. */
export type LearnCheckOutcomeStatus = typeof LearnCheckOutcomeStatus.Type;

export const LearnWagerConfidence = Schema.Literals(["sure", "think-so", "guessing"]);
export type LearnWagerConfidence = typeof LearnWagerConfidence.Type;

const LearnAssessmentRevision = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const LearnSpecId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const LearnSpecLabel = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const LearnSpecCaption = Schema.String.check(Schema.isMaxLength(1_000));
const LearnSpecLanguage = TrimmedNonEmptyString.check(Schema.isMaxLength(40));

export const LearnCheckResult = Schema.Struct({
  passed: Schema.Boolean,
  exitCode: Schema.NullOr(Schema.Number),
  /** The tail of combined stdout and stderr. */
  output: Schema.String,
  truncated: Schema.Boolean,
  reasonCode: Schema.optional(LearnCheckReasonCode),
  misconceptionTag: Schema.optional(Schema.String),
  feedback: Schema.optional(Schema.String),
  usedDirenv: Schema.Boolean,
  ranAt: IsoDateTime,
  verifier: Schema.optional(LearnCheckVerifier),
  /** Optional fractional score in `[0, 1]`, reported by quiz checks for mastery gating. */
  score: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
  ),
  /** Passed after the answers were shown (a quiz retry): Silver at best, never Gold. */
  assisted: Schema.optional(Schema.Boolean),
  /** Absent on results recorded before outcomes were split; read from `passed` then. */
  outcomeStatus: Schema.optional(LearnCheckOutcomeStatus),
  variant: Schema.optional(LearnCheckVariant),
  /** The node's assessment revision the check ran against, so a stale pass can be told apart. */
  assessmentRevision: Schema.optional(LearnAssessmentRevision),
  sandboxed: Schema.optional(Schema.Boolean),
});
export type LearnCheckResult = typeof LearnCheckResult.Type;

/**
 * A fresh variant of the node's exercise, issued once help reaches the fragment rung. With its
 * own check it passes only when that check and the node check pass together; without one, on the
 * next passing node check.
 */
export const LearnTwinRep = Schema.Struct({
  id: TrimmedNonEmptyString,
  nodeSlug: LearnSlug,
  conceptTag: Schema.String,
  prompt: Schema.String,
  checkSpec: Schema.optional(LearnCheckSpec),
  /** UIA predicates for Rep 2 when the twin rep checks a different window state than Rep 1. */
  visualCheck: Schema.optional(LearnVisualCheckSpec),
  status: Schema.Literals(["pending", "passed"]),
  createdAt: IsoDateTime,
  /** The latest run of the twin rep's own check, passing or not. */
  lastCheck: Schema.optional(LearnCheckResult),
  /** Rep 1 passed with help. Set once and never cleared. */
  assistedPassAt: Schema.optional(IsoDateTime),
  /** The learner pressed Start Twin Rep; any later hint clears it. Only a check after it is Rep 2. */
  startedAt: Schema.optional(IsoDateTime),
});
export type LearnTwinRep = typeof LearnTwinRep.Type;

export const LearnHintStep = Schema.Struct({
  level: Schema.Literals([1, 2, 3, 4]),
  kind: Schema.Literals(["nudge", "concept", "fragment", "reveal"]),
  text: Schema.String,
  marksAssisted: Schema.Boolean,
});
export type LearnHintStep = typeof LearnHintStep.Type;

export const LearnEvidenceKind = Schema.Literals([
  "prediction_wager",
  "check_result",
  "explanation",
  "transfer_attempt",
  "assistance_event",
  "dispute",
]);
export type LearnEvidenceKind = typeof LearnEvidenceKind.Type;

export const LearnEvidenceVerdict = Schema.Literals(["supports", "contradicts", "inconclusive"]);
export type LearnEvidenceVerdict = typeof LearnEvidenceVerdict.Type;

/** Who judged a piece of evidence; only `deterministic` and `human` verdicts are authoritative. */
export const LearnEvidenceAssessor = Schema.Literals(["deterministic", "model", "human", "self"]);
export type LearnEvidenceAssessor = typeof LearnEvidenceAssessor.Type;

export const LearnEvidenceAssistance = Schema.Literals(["none", "hint", "reveal"]);
export type LearnEvidenceAssistance = typeof LearnEvidenceAssistance.Type;

/** One observation about a learner's mastery of a node, appended and never rewritten. */
export const LearnEvidenceEntry = Schema.Struct({
  id: LearnSpecId,
  kind: LearnEvidenceKind,
  nodeSlug: LearnSlug,
  observedAt: IsoDateTime,
  criterionId: Schema.optional(LearnSpecId),
  assessmentRevision: Schema.optional(LearnAssessmentRevision),
  variant: Schema.optional(LearnCheckVariant),
  verdict: LearnEvidenceVerdict,
  assessor: LearnEvidenceAssessor,
  assistance: LearnEvidenceAssistance,
  /** False when the environment, not the learner, decided the outcome; such evidence never counts. */
  environmentValid: Schema.Boolean,
  confidence: Schema.optional(LearnWagerConfidence),
  summary: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  /** Groups evidence from one generated challenge instance, so retries of it are not independent. */
  challengeInstanceId: Schema.optional(LearnSpecId),
  selectedOptionId: Schema.optional(LearnSpecId),
  correct: Schema.optional(Schema.Boolean),
});
/** One observation about a learner's mastery of a node; see {@link LearnEvidenceEntry}. */
export type LearnEvidenceEntry = typeof LearnEvidenceEntry.Type;

export const LearnDisputeStatus = Schema.Literals(["open", "contested", "upheld", "dismissed"]);
export type LearnDisputeStatus = typeof LearnDisputeStatus.Type;

/** A learner's challenge to a verdict; `upheld` means the learner was right and the verdict is void. */
export const LearnDisputeEntry = Schema.Struct({
  id: LearnSpecId,
  nodeSlug: LearnSlug,
  criterionId: Schema.optional(LearnSpecId),
  learnerClaim: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  status: LearnDisputeStatus,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  resolutionNote: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
});
/** A learner's challenge to a verdict; see {@link LearnDisputeEntry}. */
export type LearnDisputeEntry = typeof LearnDisputeEntry.Type;

const LearnVisualPrimitiveHeader = {
  id: LearnSpecId,
  title: LearnSpecLabel,
  summary: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
};

export const LearnMemorySlotStatus = Schema.Literals([
  "unchanged",
  "changed",
  "aliased",
  "zero",
  "missing",
]);
export type LearnMemorySlotStatus = typeof LearnMemorySlotStatus.Type;

const LearnMemorySlot = Schema.Struct({
  name: LearnSpecLabel,
  value: Schema.String.check(Schema.isMaxLength(500)),
  address: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  /** The `name` of another slot in the same frame this one references. */
  pointsTo: Schema.optional(LearnSpecLabel),
  status: Schema.optional(LearnMemorySlotStatus),
});

const LearnMemoryFrame = Schema.Struct({
  id: LearnSpecId,
  label: LearnSpecLabel,
  caption: Schema.optional(LearnSpecCaption),
  slots: Schema.Array(LearnMemorySlot).check(Schema.isMaxLength(32)),
});

const LearnTimelineStep = Schema.Struct({
  id: LearnSpecId,
  label: LearnSpecLabel,
  caption: LearnSpecCaption,
  /** 1-based line of the primitive's `code`. */
  activeLine: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  stateSummary: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  outcome: Schema.optional(Schema.Literals(["ok", "error", "warn"])),
});

const LearnCausalParameter = Schema.Struct({
  id: LearnSpecId,
  label: LearnSpecLabel,
  min: Schema.Number,
  max: Schema.Number,
  step: Schema.Number.check(Schema.isGreaterThan(0)),
  defaultValue: Schema.Number,
  unit: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(24))),
}).check(
  Schema.makeFilter(
    (parameter) =>
      (parameter.min <= parameter.defaultValue && parameter.defaultValue <= parameter.max) ||
      "A causal parameter's default must lie within [min, max].",
  ),
);

const LearnCausalOutcome = Schema.Struct({
  id: LearnSpecId,
  label: LearnSpecLabel,
  description: Schema.optional(LearnSpecCaption),
  thresholdHint: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
});

const LearnCausalPreset = Schema.Struct({
  id: LearnSpecId,
  label: LearnSpecLabel,
  /** Parameter id to value; parameters not named keep their default. */
  values: Schema.Record(Schema.String, Schema.Number),
});

/**
 * Picks an outcome when every condition holds. Rules are tried in order and the first match
 * wins, so the explorer is deterministic and needs no model to grade a prediction.
 */
const LearnCausalRule = Schema.Struct({
  outcomeId: LearnSpecId,
  when: Schema.Array(
    Schema.Struct({
      parameterId: LearnSpecId,
      op: Schema.Literals(["lt", "lte", "gt", "gte", "eq"]),
      value: Schema.Number,
    }),
  ).check(Schema.isMaxLength(16)),
});

/**
 * A bounded, declarative visual a node can show: plain data the client renders, never code.
 * `state-memory-diff` compares memory frames, `execution-timeline` steps through code, and
 * `causal-parameter-explorer` lets the learner predict an outcome before moving parameters.
 */
export const LearnVisualPrimitiveSpec = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("state-memory-diff"),
    ...LearnVisualPrimitiveHeader,
    language: Schema.optional(LearnSpecLanguage),
    frames: Schema.Array(LearnMemoryFrame).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
  }),
  Schema.Struct({
    kind: Schema.Literal("execution-timeline"),
    ...LearnVisualPrimitiveHeader,
    code: Schema.optional(Schema.String.check(Schema.isMaxLength(8_000))),
    language: Schema.optional(LearnSpecLanguage),
    steps: Schema.Array(LearnTimelineStep).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  }),
  Schema.Struct({
    kind: Schema.Literal("causal-parameter-explorer"),
    ...LearnVisualPrimitiveHeader,
    predictPrompt: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    parameters: Schema.Array(LearnCausalParameter).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(8),
    ),
    outcomes: Schema.Array(LearnCausalOutcome).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
    presets: Schema.optional(Schema.Array(LearnCausalPreset).check(Schema.isMaxLength(16))),
    rules: Schema.optional(Schema.Array(LearnCausalRule).check(Schema.isMaxLength(32))),
  }),
]);
/** A bounded, declarative visual a node can show; see {@link LearnVisualPrimitiveSpec}. */
export type LearnVisualPrimitiveSpec = typeof LearnVisualPrimitiveSpec.Type;

/** A predict-then-see question: the learner commits to an option and a confidence before the reveal. */
export const LearnWagerSpec = Schema.Struct({
  id: LearnSpecId,
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  codeSnippet: Schema.optional(Schema.String.check(Schema.isMaxLength(8_000))),
  language: Schema.optional(LearnSpecLanguage),
  options: Schema.Array(Schema.Struct({ id: LearnSpecId, label: LearnSpecLabel })).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(8),
  ),
  correctOptionId: LearnSpecId,
  explanation: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  verificationTier: LearnVerificationTier,
  conceptTag: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  misconceptionTag: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
}).check(
  Schema.makeFilter(
    (wager) =>
      wager.options.some((option) => option.id === wager.correctOptionId) ||
      "A wager's correctOptionId must name one of its options.",
  ),
);
/** A predict-then-see question; see {@link LearnWagerSpec}. */
export type LearnWagerSpec = typeof LearnWagerSpec.Type;

/** What can grade a node, derived from its frontmatter so clients need not re-derive it. */
export const LearnNodeAssessmentCapability = Schema.Struct({
  hasExecutableCheck: Schema.Boolean,
  hasTwinCheck: Schema.Boolean,
  hasFileCheck: Schema.Boolean,
  hasVisualCheck: Schema.Boolean,
  verificationTier: LearnVerificationTier,
  assessmentRevision: Schema.optional(LearnAssessmentRevision),
  wager: Schema.optional(LearnWagerSpec),
  visualPrimitives: Schema.optional(Schema.Array(LearnVisualPrimitiveSpec)),
});
/** What can grade a node; see {@link LearnNodeAssessmentCapability}. */
export type LearnNodeAssessmentCapability = typeof LearnNodeAssessmentCapability.Type;

const LearnCompileMessage = Schema.String.check(Schema.isMaxLength(1_000));
const LearnCompileCode = TrimmedNonEmptyString.check(Schema.isMaxLength(64));

export const LearnCourseCompileIssue = Schema.Struct({
  code: LearnCompileCode,
  nodeSlug: Schema.optional(LearnSlug),
  message: LearnCompileMessage,
});
export type LearnCourseCompileIssue = typeof LearnCourseCompileIssue.Type;

/** A problem spanning several nodes, such as a long chain no check ever integrates. */
export const LearnCourseDiscriminabilityIssue = Schema.Struct({
  code: LearnCompileCode,
  nodeSlugs: Schema.Array(LearnSlug),
  message: LearnCompileMessage,
});
export type LearnCourseDiscriminabilityIssue = typeof LearnCourseDiscriminabilityIssue.Type;

export const LearnCourseCompileNodeReport = Schema.Struct({
  slug: LearnSlug,
  verificationTier: LearnVerificationTier,
  hasCheck: Schema.Boolean,
  hasTwin: Schema.Boolean,
  parentQuestion: Schema.optional(Schema.String),
  wholeTaskVersion: Schema.optional(Schema.String),
});
export type LearnCourseCompileNodeReport = typeof LearnCourseCompileNodeReport.Type;

/** Whether a course can verify what it claims; `valid` is false when any error was found. */
export const LearnCourseCompileReport = Schema.Struct({
  valid: Schema.Boolean,
  verificationTier: LearnVerificationTier,
  errors: Schema.Array(LearnCourseCompileIssue),
  warnings: Schema.Array(LearnCourseCompileIssue),
  discriminabilityIssues: Schema.Array(LearnCourseDiscriminabilityIssue),
  nodeReports: Schema.Array(LearnCourseCompileNodeReport),
});
/** Whether a course can verify what it claims; see {@link LearnCourseCompileReport}. */
export type LearnCourseCompileReport = typeof LearnCourseCompileReport.Type;

const LearnParentQuestion = Schema.String.check(Schema.isMaxLength(500));
const LearnWholeTaskVersion = Schema.String.check(Schema.isMaxLength(500));

const LearnNodeShapeFields = {
  /** A cluster's entry point, drawn larger on the map. */
  landmark: Schema.optional(Schema.Boolean),
  /** A one-line lede shown under the title. */
  summary: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  /** The article a `hands-on` node practices. */
  companionOf: Schema.optional(LearnSlug),
  /** When the learner first moved on from this article; reading progress, never mastery. */
  readAt: Schema.optional(IsoDateTime),
};

/**
 * Whether a node can be studied yet: `planned` has no lesson body written, `needs-repair` has one
 * the course compiler rejects, and `ready` has neither problem. Says nothing about mastery.
 */
export const LearnNodeReadiness = Schema.Literals(["planned", "ready", "needs-repair"]);
export type LearnNodeReadiness = typeof LearnNodeReadiness.Type;

export const LearnTreeNodeSummary = Schema.Struct({
  slug: LearnSlug,
  title: Schema.String,
  parentSlug: Schema.optional(LearnSlug),
  childrenSlugs: Schema.Array(LearnSlug),
  status: LearnNodeStatus,
  role: Schema.optional(LearnNodeRole),
  hasCheck: Schema.Boolean,
  isOverlaySplit: Schema.Boolean,
  pendingProposalCount: NonNegativeInt,
  orphanedPatchCount: NonNegativeInt,
  hasPendingTwinRep: Schema.Boolean,
  /** A pending twin rep the learner has started: Rep 2 is in progress. */
  hasStartedTwinRep: Schema.optional(Schema.Boolean),
  cue: Schema.optional(Schema.String),
  prerequisites: Schema.optional(Schema.Array(LearnSlug)),
  tier: Schema.optional(NonNegativeInt),
  fsrs: Schema.optional(LearnFsrsState),
  mistakeCount: Schema.optional(NonNegativeInt),
  verifierKind: Schema.optional(LearnVerifierKind),
  targetApp: Schema.optional(Schema.String),
  /** Normalized node target, derived from legacy `targetApp` when the node has none. */
  target: Schema.optional(LearnTarget),
  stepCount: Schema.optional(NonNegativeInt),
  completedStepCount: Schema.optional(NonNegativeInt),
  kind: Schema.optional(LearnNodeKind),
  /** Optional cognitive target (`memory` / `concept` / `procedure` / `design`) for mastery gates. */
  cognitiveType: Schema.optional(LearnCognitiveType),
  /** True when the node was marked owned via an unassisted cluster diagnostic test-out. */
  testedOut: Schema.optional(Schema.Boolean),
  cluster: Schema.optional(LearnSlug),
  icon: Schema.optional(LearnNodeIcon),
  hasQuiz: Schema.optional(Schema.Boolean),
  handsOn: Schema.optional(Schema.Boolean),
  analogies: Schema.optional(LearnNodeAnalogies),
  verificationTier: Schema.optional(LearnVerificationTier),
  hasWager: Schema.optional(Schema.Boolean),
  /** The whole-task question this node's part answers, keeping a long chain anchored. */
  parentQuestion: Schema.optional(LearnParentQuestion),
  /** The smallest end-to-end version of the course's task this node can already complete. */
  wholeTaskVersion: Schema.optional(LearnWholeTaskVersion),
  readiness: Schema.optional(LearnNodeReadiness),
  ...LearnNodeShapeFields,
});
export type LearnTreeNodeSummary = typeof LearnTreeNodeSummary.Type;

export const LearnZoomContent = Schema.Struct({
  material: Schema.String,
  sheet: Schema.String,
  cue: Schema.String,
});
export type LearnZoomContent = typeof LearnZoomContent.Type;

/** Frontmatter `format`: `beats` steps the material at `+++` beside a sticky stage. */
export const LearnLessonFormat = Schema.Literals(["beats"]);
export type LearnLessonFormat = typeof LearnLessonFormat.Type;

/** One `course/glossary.md` definition, shown for an inline `[[term]]` without a model call. */
export const LearnGlossaryEntry = Schema.Struct({
  term: Schema.String.check(Schema.isMaxLength(200)),
  definition: Schema.String.check(Schema.isMaxLength(2_000)),
});
export type LearnGlossaryEntry = typeof LearnGlossaryEntry.Type;

export const LearnNodeDocument = Schema.Struct({
  courseId: LearnCourseId,
  slug: LearnSlug,
  title: Schema.String,
  parentSlug: Schema.optional(LearnSlug),
  childrenSlugs: Schema.Array(LearnSlug),
  status: LearnNodeStatus,
  role: Schema.optional(LearnNodeRole),
  hasCheck: Schema.Boolean,
  zoomContent: LearnZoomContent,
  baseMaterial: Schema.String,
  activePatches: Schema.Array(LearnPatchRecord),
  pendingProposals: Schema.Array(LearnPatchRecord),
  orphanedPatches: Schema.Array(LearnPatchRecord),
  checkSpec: Schema.optional(LearnCheckSpec),
  /** Checked by grading a saved Office file; a node with a `checkSpec` runs that instead. */
  fileCheck: Schema.optional(LearnFileCheckSpec),
  /** Checked by evaluating UIA/AX predicates against a captured target window. */
  visualCheck: Schema.optional(LearnVisualCheckSpec),
  hintLevel: LearnHintLevel,
  /** Only the rungs already revealed. */
  hints: Schema.Array(LearnHintStep),
  twinRep: Schema.optional(LearnTwinRep),
  lastCheck: Schema.optional(LearnCheckResult),
  /** Workspace-relative path of the node's exercise file, only when it stays inside the workspace. */
  exercisePath: Schema.optional(Schema.String.check(Schema.isMaxLength(1_024))),
  prerequisites: Schema.optional(Schema.Array(LearnSlug)),
  steps: Schema.optional(Schema.Array(LearnStepItem)),
  targetApp: Schema.optional(Schema.String),
  /** Normalized node target, derived from legacy `targetApp` when the node has none. */
  target: Schema.optional(LearnTarget),
  verifierKind: Schema.optional(LearnVerifierKind),
  fsrs: Schema.optional(LearnFsrsState),
  mistakes: Schema.optional(Schema.Array(LearnMistakeEntry)),
  lastCheckCriteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
  /** The node's latest in-lesson quiz attempts, oldest first and capped. */
  quizAttempts: Schema.optional(Schema.Array(LearnQuizAttempt)),
  kind: Schema.optional(LearnNodeKind),
  /** Optional cognitive target (`memory` / `concept` / `procedure` / `design`) for mastery gates. */
  cognitiveType: Schema.optional(LearnCognitiveType),
  /** True when the node was marked owned via an unassisted cluster diagnostic test-out. */
  testedOut: Schema.optional(Schema.Boolean),
  cluster: Schema.optional(LearnSlug),
  icon: Schema.optional(LearnNodeIcon),
  quiz: Schema.optional(LearnQuizSpec),
  /** Whether the author wrote the sheet, rather than it being derived from the material. */
  hasSheet: Schema.optional(Schema.Boolean),
  handsOn: Schema.optional(Schema.Boolean),
  format: Schema.optional(LearnLessonFormat),
  /** Only the course glossary entries this beat lesson references. */
  glossary: Schema.optional(Schema.Array(LearnGlossaryEntry)),
  assessmentCapability: Schema.optional(LearnNodeAssessmentCapability),
  evidence: Schema.optional(Schema.Array(LearnEvidenceEntry)),
  disputes: Schema.optional(Schema.Array(LearnDisputeEntry)),
  parentQuestion: Schema.optional(LearnParentQuestion),
  wholeTaskVersion: Schema.optional(LearnWholeTaskVersion),
  verificationTier: Schema.optional(LearnVerificationTier),
  wager: Schema.optional(LearnWagerSpec),
  visualPrimitives: Schema.optional(Schema.Array(LearnVisualPrimitiveSpec)),
  ...LearnNodeShapeFields,
});
export type LearnNodeDocument = typeof LearnNodeDocument.Type;

/**
 * Where a course's id came from: `authored` in `course/tree.json`, `pinned` in the workspace's
 * `.t3learn/identity.json` (so moving or renaming the folder keeps progress), or `folder`, derived
 * from the folder name until the first saved progress pins it.
 */
export const LearnCourseIdSource = Schema.Literals(["authored", "pinned", "folder"]);
export type LearnCourseIdSource = typeof LearnCourseIdSource.Type;

export const LEARN_SAVED_ROUTE_LIMIT = 50;
export const LEARN_SAVED_ROUTE_STEP_LIMIT = 200;

export const LearnSavedRouteId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
export type LearnSavedRouteId = typeof LearnSavedRouteId.Type;

const LearnSavedRouteName = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
const LearnSavedRouteSteps = Schema.Array(LearnSlug).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(LEARN_SAVED_ROUTE_STEP_LIMIT),
);

/**
 * A learner's own ordered path through a course, stored beside progress and never in `course/`.
 * Routes order nodes only: they never unlock, lock or grade anything.
 */
export const LearnSavedRoute = Schema.Struct({
  id: LearnSavedRouteId,
  name: LearnSavedRouteName,
  steps: LearnSavedRouteSteps,
  /** The goal node it was built toward, kept so the learner can rebuild it. */
  goalSlug: Schema.optional(LearnSlug),
  forkedFrom: Schema.optional(LearnSavedRouteId),
  /** Deactivated: kept and listed, but it cannot be the active route until reactivated. */
  deactivatedAt: Schema.optional(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnSavedRoute = typeof LearnSavedRoute.Type;

/** The route the learner is following: a saved route, a goal's derived route, or none. */
export const LearnActiveRoute = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("saved"), routeId: LearnSavedRouteId }),
  Schema.Struct({ kind: Schema.Literal("goal"), goalSlug: LearnSlug }),
]);
export type LearnActiveRoute = typeof LearnActiveRoute.Type;

export const LearnSavedRouteView = Schema.Struct({
  ...LearnSavedRoute.fields,
  /** Steps the course no longer has, such as a node renamed or removed after the route was saved. */
  missingSteps: Schema.Array(LearnSlug),
});
export type LearnSavedRouteView = typeof LearnSavedRouteView.Type;

export const LearnRoutesSnapshot = Schema.Struct({
  saved: Schema.Array(LearnSavedRouteView),
  /** Absent when no route is chosen; a choice naming a route that is gone or inactive is dropped. */
  active: Schema.optional(LearnActiveRoute),
});
export type LearnRoutesSnapshot = typeof LearnRoutesSnapshot.Type;

export const LEARN_RELATIONSHIP_LIMIT = 500;

/**
 * How two concepts relate beyond prerequisites. `related` and `alternative` read both ways;
 * the rest read `from` → `to` (`from` applies to, uses, or combines `to`).
 */
export const LearnKnowledgeRelationshipKind = Schema.Literals([
  "related",
  "applies-to",
  "alternative",
  "uses",
  "combines",
]);
export type LearnKnowledgeRelationshipKind = typeof LearnKnowledgeRelationshipKind.Type;

/**
 * An authored cross-concept link, from `course/tree.json` or `course/relationships.json`.
 * Informational only: it never gates, routes, or grades, so cycles are allowed.
 */
export const LearnKnowledgeRelationship = Schema.Struct({
  from: LearnSlug,
  to: LearnSlug,
  kind: LearnKnowledgeRelationshipKind,
});
export type LearnKnowledgeRelationship = typeof LearnKnowledgeRelationship.Type;

export const LearnTreeSnapshot = Schema.Struct({
  courseId: LearnCourseId,
  courseIdSource: Schema.optional(LearnCourseIdSource),
  title: Schema.String,
  workspaceRoot: Schema.String,
  courseDir: Schema.String,
  activeNodeSlug: Schema.optional(LearnSlug),
  nodes: Schema.Array(LearnTreeNodeSummary),
  updatedAt: IsoDateTime,
  goal: Schema.optional(Schema.String),
  recommendedGoal: Schema.optional(LearnSlug),
  targetApp: Schema.optional(Schema.String),
  /** Normalized course target, derived from legacy `targetApp` when the course has none. */
  target: Schema.optional(LearnTarget),
  depth: Schema.optional(LearnCourseDepth),
  verifierKind: Schema.optional(LearnVerifierKind),
  mistakes: Schema.optional(Schema.Array(LearnMistakeEntry)),
  dueReviewSlugs: Schema.optional(Schema.Array(LearnSlug)),
  lastSessionHandoff: Schema.optional(LearnSessionHandoff),
  clusters: Schema.optional(Schema.Array(LearnCluster)),
  handsOn: Schema.optional(Schema.Boolean),
  /** Parsed entries from the course's human-editable `.t3learn/journal.md`. */
  journal: Schema.optional(Schema.Array(LearnJournalEntry)),
  /** Tutor-proposed journal entries awaiting learner Accept or Discard. */
  pendingJournalProposals: Schema.optional(Schema.Array(LearnJournalProposal)),
  /** The weakest tier any graded node relies on; see {@link LearnVerificationTier}. */
  verificationTier: Schema.optional(LearnVerificationTier),
  /** The blueprint the course was generated from, when it came from one. */
  blueprintId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  compileReport: Schema.optional(LearnCourseCompileReport),
  routes: Schema.optional(LearnRoutesSnapshot),
  /** Valid, deduplicated links between course nodes; invalid ones surface in the compile report. */
  relationships: Schema.optional(
    Schema.Array(LearnKnowledgeRelationship).check(Schema.isMaxLength(LEARN_RELATIONSHIP_LIMIT)),
  ),
});
export type LearnTreeSnapshot = typeof LearnTreeSnapshot.Type;

const LearnWorkspaceFields = {
  /** Absolute path to the folder holding `course/`. */
  workspaceRoot: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  /** Defaults to the course's own id, or one derived from the workspace folder. */
  courseId: Schema.optional(LearnCourseId),
};

export const LearnGetTreeInput = Schema.Struct(LearnWorkspaceFields);
export type LearnGetTreeInput = typeof LearnGetTreeInput.Type;

export const LearnReadNodeInput = Schema.Struct({ ...LearnWorkspaceFields, nodeSlug: LearnSlug });
export type LearnReadNodeInput = typeof LearnReadNodeInput.Type;

export const LearnProposePatchInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  op: LearnPatchOp,
  anchor: Schema.optional(LearnSelectionAnchor),
  summary: Schema.String.check(Schema.isMaxLength(500)),
});
export type LearnProposePatchInput = typeof LearnProposePatchInput.Type;

export const LearnResolvePatchAction = Schema.Literals(["accept", "discard", "revert", "reanchor"]);
export type LearnResolvePatchAction = typeof LearnResolvePatchAction.Type;

export const LearnResolvePatchInput = Schema.Struct({
  ...LearnWorkspaceFields,
  patchId: TrimmedNonEmptyString,
  action: LearnResolvePatchAction,
  /** Required for `reanchor`. */
  anchor: Schema.optional(LearnSelectionAnchor),
});
export type LearnResolvePatchInput = typeof LearnResolvePatchInput.Type;

export const LearnRequestHintInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  /**
   * `quick-help`: the learner chose direct help for this step. Jumps to the fragment rung (never
   * past it), records no mistake, and leaves the step Assisted until its Twin Rep passes. Refused
   * on locked and capstone nodes.
   */
  mode: Schema.optional(Schema.Literals(["quick-help"])),
});
export type LearnRequestHintInput = typeof LearnRequestHintInput.Type;

/** The learner closed the solution and starts Rep 2 from memory, so only a client sends it. */
export const LearnStartTwinRepInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
});
/** The learner closed the solution and starts Rep 2 from memory, so only a client sends it. */
export type LearnStartTwinRepInput = typeof LearnStartTwinRepInput.Type;

export const LearnRunCheckInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** Picks the node; otherwise the node whose exercise is `filePath`, then the active node. */
  nodeSlug: Schema.optional(LearnSlug),
  filePath: Schema.optional(Schema.String.check(Schema.isMaxLength(4_096))),
  /** `false` is a dry run: the result comes back and progress stays untouched. */
  recordProgress: Schema.optional(Schema.Boolean),
  /**
   * Grades this uploaded file instead of the workspace path; only a file check accepts it. A
   * `learn-check` upload is deleted once graded; a calling agent may also lend its own thread's.
   */
  attachmentId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  /** Defaults to `main`; `twin` runs the twin rep's own check. */
  variant: Schema.optional(LearnCheckVariant),
});
export type LearnRunCheckInput = typeof LearnRunCheckInput.Type;

const LearnBlueprintId = TrimmedNonEmptyString.check(Schema.isMaxLength(80));

/** What the learner said before a course was generated, used to pick and pace a blueprint. */
export const LearnCourseIntake = Schema.Struct({
  goal: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
  priorBackground: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
  weeklyHours: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(168)),
  ),
  inferredLevel: Schema.optional(Schema.Literals(["beginner", "intermediate", "advanced"])),
});
export type LearnCourseIntake = typeof LearnCourseIntake.Type;

export const LearnInitStarterCourseInput = Schema.Struct({
  workspaceRoot: LearnWorkspaceFields.workspaceRoot,
  /** Defaults to the built-in starter course. */
  blueprintId: Schema.optional(LearnBlueprintId),
  intake: Schema.optional(LearnCourseIntake),
});
export type LearnInitStarterCourseInput = typeof LearnInitStarterCourseInput.Type;

export const LearnSetDepthInput = Schema.Struct({
  ...LearnWorkspaceFields,
  depth: LearnCourseDepth,
});
export type LearnSetDepthInput = typeof LearnSetDepthInput.Type;

/** The learner moved on from an article. Idempotent: the first read time stays. */
export const LearnMarkReadInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
});
export type LearnMarkReadInput = typeof LearnMarkReadInput.Type;

/** One change to the learner's saved routes or to which route is active. */
export const LearnRouteChange = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("create"),
    name: LearnSavedRouteName,
    steps: LearnSavedRouteSteps,
    goalSlug: Schema.optional(LearnSlug),
    /** Also makes the new route the active one. */
    activate: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal("update"),
    routeId: LearnSavedRouteId,
    name: Schema.optional(LearnSavedRouteName),
    steps: Schema.optional(LearnSavedRouteSteps),
  }),
  Schema.Struct({
    action: Schema.Literal("fork"),
    routeId: LearnSavedRouteId,
    name: Schema.optional(LearnSavedRouteName),
    activate: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literals(["deactivate", "reactivate", "delete"]),
    routeId: LearnSavedRouteId,
  }),
  /** `route` null follows no route; the course's recommended goal stays in the snapshot either way. */
  Schema.Struct({ action: Schema.Literal("select"), route: Schema.NullOr(LearnActiveRoute) }),
]);
export type LearnRouteChange = typeof LearnRouteChange.Type;

/** Input to `learn.updateRoutes`; it never changes the course or any mastery. */
export const LearnUpdateRoutesInput = Schema.Struct({
  ...LearnWorkspaceFields,
  change: LearnRouteChange,
});
export type LearnUpdateRoutesInput = typeof LearnUpdateRoutesInput.Type;

export const LearnRecordReviewInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  rating: LearnFsrsRating,
});
export type LearnRecordReviewInput = typeof LearnRecordReviewInput.Type;

export const LearnRecordMistakeInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  category: LearnMistakeCategory,
  summary: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(4_000))),
  requiredCleanReps: Schema.optional(NonNegativeInt),
});
export type LearnRecordMistakeInput = typeof LearnRecordMistakeInput.Type;

export const LearnResolveMistakeInput = Schema.Struct({
  ...LearnWorkspaceFields,
  mistakeId: TrimmedNonEmptyString,
  /** `dismiss` marks a wrongly recorded mistake `dismissed`; `reopen` brings any status back. */
  action: Schema.Literals(["resolve", "reopen", "dismiss"]),
});
export type LearnResolveMistakeInput = typeof LearnResolveMistakeInput.Type;

export const LearnRecordExternalCheckInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  passed: Schema.Boolean,
  summary: Schema.String.check(Schema.isMaxLength(16_000)),
  criteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
  misconceptionTag: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  mistakeCategory: Schema.optional(LearnMistakeCategory),
  feedback: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  /**
   * Who judged the work, shown beside the result. Defaults to `agent`; `quiz` is the in-lesson
   * quiz grader. Display only: it never changes how the pass counts.
   */
  verifier: Schema.optional(Schema.Literals(["agent", "widget", "uia", "quiz"])),
  /** Optional fractional quiz score in `[0, 1]`, used by `memory` mastery gates. */
  score: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
  ),
  /** A pass made after the answers were shown, such as a quiz retry, counts as Silver, never Gold. */
  assisted: Schema.optional(Schema.Boolean),
});
export type LearnRecordExternalCheckInput = typeof LearnRecordExternalCheckInput.Type;

/** The client's `learn.recordExternalCheck`: the in-lesson quiz also files how each question went. */
export const LearnRecordLessonCheckInput = Schema.Struct({
  ...LearnRecordExternalCheckInput.fields,
  quizAnswers: Schema.optional(
    Schema.Array(LearnQuizAttemptAnswer).check(
      Schema.isMaxLength(LEARN_QUIZ_ATTEMPT_MAX_QUESTIONS),
    ),
  ),
});
export type LearnRecordLessonCheckInput = typeof LearnRecordLessonCheckInput.Type;

const observationByteLength = (observation: SnapShotAccessibility): number =>
  new TextEncoder().encode(JSON.stringify(observation)).byteLength;

/** The verdict of evaluating deterministic UIA/AX predicates against a window observation. */
export const LearnObservationVerdict = Schema.Literals(["pass", "fail", "inconclusive"]);
/** The verdict of evaluating deterministic UIA/AX predicates against a window observation. */
export type LearnObservationVerdict = typeof LearnObservationVerdict.Type;

/** Input to `learn.verifyObservation`: a captured window's accessibility snapshot for one node. */
export const LearnVerifyObservationInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  observation: SnapShotAccessibility,
  /** Captured window title, used by `title` predicates when present. */
  windowTitle: Schema.optional(TrimmedString.check(Schema.isMaxLength(1_000))),
}).check(
  Schema.makeFilter(
    (input) =>
      observationByteLength(input.observation) <= LEARN_OBSERVATION_MAX_BYTES ||
      `Observation must not exceed ${LEARN_OBSERVATION_MAX_BYTES} bytes.`,
  ),
);
/** Input to `learn.verifyObservation`: a captured window's accessibility snapshot for one node. */
export type LearnVerifyObservationInput = typeof LearnVerifyObservationInput.Type;

/** Result of `learn.verifyObservation`; `node` is present only when a verdict was recorded. */
export const LearnVerifyObservationResult = Schema.Struct({
  verdict: LearnObservationVerdict,
  /** Per-predicate outcomes when the observation decided the check (`pass` or `fail`). */
  criteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
  /** The updated node document, omitted on `inconclusive` because nothing was recorded. */
  node: Schema.optional(LearnNodeDocument),
});
/** Result of `learn.verifyObservation`; `node` is present only when a verdict was recorded. */
export type LearnVerifyObservationResult = typeof LearnVerifyObservationResult.Type;

/** Input to MCP `learn_journal_append`: creates a pending proposal without editing `.t3learn/journal.md`. */
export const LearnProposeJournalInput = Schema.Struct({
  ...LearnWorkspaceFields,
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  summary: Schema.optional(TrimmedString.check(Schema.isMaxLength(500))),
  nodeSlug: Schema.optional(LearnSlug),
});
/** Input to MCP `learn_journal_append`: creates a pending proposal without editing `.t3learn/journal.md`. */
export type LearnProposeJournalInput = typeof LearnProposeJournalInput.Type;

/** Input to `learn.appendJournal`: appends a confirmed entry to `.t3learn/journal.md`, optionally accepting a proposal. */
export const LearnAppendJournalInput = Schema.Struct({
  ...LearnWorkspaceFields,
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  nodeSlug: Schema.optional(LearnSlug),
  /** When set, marks this pending proposal accepted as the entry is appended. */
  proposalId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
});
/** Input to `learn.appendJournal`: appends a confirmed entry to `.t3learn/journal.md`, optionally accepting a proposal. */
export type LearnAppendJournalInput = typeof LearnAppendJournalInput.Type;

/** Input to `learn.removeJournalEntry`: removes an entry from `.t3learn/journal.md` or discards a pending journal proposal. */
export const LearnRemoveJournalEntryInput = Schema.Struct({
  ...LearnWorkspaceFields,
  entryId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
/** Input to `learn.removeJournalEntry`: removes an entry from `.t3learn/journal.md` or discards a pending journal proposal. */
export type LearnRemoveJournalEntryInput = typeof LearnRemoveJournalEntryInput.Type;

/** Input to `learn.testOutCluster`: grades an unassisted cluster diagnostic and tests out eligible memory/concept nodes. */
export const LearnTestOutClusterInput = Schema.Struct({
  ...LearnWorkspaceFields,
  clusterId: LearnSlug,
  /** Fractional diagnostic score in `[0, 1]`; must be at least `LEARN_MASTERY_QUIZ_THRESHOLD` (0.9). */
  score: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
  /** Only an unassisted attempt qualifies for cluster test-out. */
  unassisted: Schema.Boolean,
  /** Optional summary recorded on each tested-out node's check result. */
  summary: Schema.optional(TrimmedString.check(Schema.isMaxLength(2_000))),
});
/** Input to `learn.testOutCluster`: grades an unassisted cluster diagnostic and tests out eligible memory/concept nodes. */
export type LearnTestOutClusterInput = typeof LearnTestOutClusterInput.Type;

/** Result of `learn.testOutCluster`: updated tree plus slugs tested out and slugs excluded (such as procedures). */
export const LearnTestOutClusterResult = Schema.Struct({
  passed: Schema.Boolean,
  testedOutSlugs: Schema.Array(LearnSlug),
  excludedSlugs: Schema.Array(LearnSlug),
  tree: LearnTreeSnapshot,
});
/** Result of `learn.testOutCluster`: updated tree plus slugs tested out and slugs excluded (such as procedures). */
export type LearnTestOutClusterResult = typeof LearnTestOutClusterResult.Type;

/** Input to `learn.redoCluster`: resets tested-out nodes in a cluster so the learner can practice them from scratch. */
export const LearnRedoClusterInput = Schema.Struct({
  ...LearnWorkspaceFields,
  clusterId: LearnSlug,
});
/** Input to `learn.redoCluster`: resets tested-out nodes in a cluster so the learner can practice them from scratch. */
export type LearnRedoClusterInput = typeof LearnRedoClusterInput.Type;

export const LearnPreflightStatus = Schema.Literals([
  "ready",
  "missing_toolchain",
  "sandbox_fallback",
  "unsupported",
]);
export type LearnPreflightStatus = typeof LearnPreflightStatus.Type;

/** Input to `learn.preflight`: can this machine run the course's checks before the learner starts? */
export const LearnPreflightInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** A runtime to probe, such as `node` or `python`; defaults to the one the course's checks use. */
  runtime: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  blueprintId: Schema.optional(LearnBlueprintId),
  nodeSlug: Schema.optional(LearnSlug),
});
export type LearnPreflightInput = typeof LearnPreflightInput.Type;

export const LearnPreflightResult = Schema.Struct({
  ready: Schema.Boolean,
  status: LearnPreflightStatus,
  runtime: Schema.String.check(Schema.isMaxLength(80)),
  message: Schema.String.check(Schema.isMaxLength(2_000)),
  guidance: Schema.optional(Schema.String.check(Schema.isMaxLength(4_000))),
  fallbackAvailable: Schema.Boolean,
});
export type LearnPreflightResult = typeof LearnPreflightResult.Type;

/** Input to `learn.compileCourse`: validates the course's structure and verifiers. */
export const LearnCompileCourseInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** Also runs each executable check once without recording progress. */
  dryRunChecks: Schema.optional(Schema.Boolean),
});
export type LearnCompileCourseInput = typeof LearnCompileCourseInput.Type;

/** Input to `learn.recordWager`: the learner's committed prediction, recorded before the reveal. */
export const LearnRecordWagerInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  wagerId: LearnSpecId,
  selectedOptionId: LearnSpecId,
  confidence: LearnWagerConfidence,
  reasoning: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type LearnRecordWagerInput = typeof LearnRecordWagerInput.Type;

/** Input to `learn.disputeEvidence`: the learner contests a verdict on a node. */
export const LearnDisputeEvidenceInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  criterionId: Schema.optional(LearnSpecId),
  learnerClaim: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
});
export type LearnDisputeEvidenceInput = typeof LearnDisputeEvidenceInput.Type;

export const LearnRpcErrorCode = Schema.Literals([
  "invalid_request",
  "not_found",
  "conflict",
  "unavailable",
]);
export type LearnRpcErrorCode = typeof LearnRpcErrorCode.Type;

export class LearnRpcError extends Schema.TaggedError<LearnRpcError>()("LearnRpcError", {
  code: LearnRpcErrorCode,
  message: TrimmedNonEmptyString,
}) {}
