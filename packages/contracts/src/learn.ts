import { ModelSelection } from "./modelSelection.ts";
import * as Schema from "effect/Schema";

import {
  CommandId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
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

/** A course's opaque, server-minted identity, which survives renames, moves and edits to its id. */
export const LearnCourseUid = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[A-Za-z0-9-]+$/),
);
export type LearnCourseUid = typeof LearnCourseUid.Type;

/** A lesson's permanent ID, which only Heurel gives. It stays when the lesson gets a new `slug`. */
export const LearnLessonId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
export type LearnLessonId = typeof LearnLessonId.Type;

/**
 * Names the results that a course uses. It changes with every choice of results, so an answer never
 * lands in other ones than those it was given in.
 */
export const LearnResultsKey = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
export type LearnResultsKey = typeof LearnResultsKey.Type;

/**
 * Names a file on the server, so only the characters a minted UUID uses, lowercase: on a
 * case-insensitive file system `Draft-A` and `draft-a` would be one file.
 */
export const LearnDraftId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9-]+$/),
);
export type LearnDraftId = typeof LearnDraftId.Type;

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

/** Entry categories stored in `.heurel-learn/journal.md`. */
export const LearnJournalEntryKind = Schema.Literals(["mission", "handoff", "insight"]);
/** Entry categories stored in `.heurel-learn/journal.md`. */
export type LearnJournalEntryKind = typeof LearnJournalEntryKind.Type;

/** Lifecycle of a journal entry proposed by the tutor before it reaches `.heurel-learn/journal.md`. */
export const LearnJournalProposalStatus = Schema.Literals(["pending", "accepted", "discarded"]);
/** Lifecycle of a journal entry proposed by the tutor before it reaches `.heurel-learn/journal.md`. */
export type LearnJournalProposalStatus = typeof LearnJournalProposalStatus.Type;

/** One learner-confirmed entry stored in the course's human-editable `.heurel-learn/journal.md`. */
export const LearnJournalEntry = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  nodeSlug: Schema.optional(LearnSlug),
  createdAt: IsoDateTime,
});
/** One learner-confirmed entry stored in the course's human-editable `.heurel-learn/journal.md`. */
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
  /** Optional `data-figure` / visual primitive id from the same lesson linked to this question. */
  figureId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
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
  /** Public http(s) URL for practicing this course/lesson in the learner-only practice tab. */
  practiceUrl: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2_048))),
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

/** Names a file on the server, so only the characters of the UUID that Heurel gives it. */
export const LearnMaterialId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9-]+$/),
);
export type LearnMaterialId = typeof LearnMaterialId.Type;

const LearnSuggestionFields = {
  /** Why the tutor suggests this, in words for the learner. */
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
  trigger: Schema.optional(Schema.Literals(["struggle", "learner-request", "tutor"])),
};

export const LearnPatchRecord = Schema.Struct({
  id: TrimmedNonEmptyString,
  courseId: LearnCourseId,
  nodeSlug: LearnSlug,
  op: LearnPatchOp,
  anchor: Schema.optional(LearnSelectionAnchor),
  status: LearnPatchStatus,
  summary: Schema.String.check(Schema.isMaxLength(500)),
  ...LearnSuggestionFields,
  /** The learner's file or page that this was proposed from. Only the server sets it. */
  sourceId: Schema.optional(LearnMaterialId),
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
 * `inconclusive` (such as a run that hit its time limit) say nothing about the learner, so neither
 * may count as a failed attempt.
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

const LearnFiniteNumber = Schema.Number.check(
  Schema.makeFilter((value) => Number.isFinite(value) || "Value must be a finite number."),
);

const LearnDataFigureHeader = {
  ...LearnVisualPrimitiveHeader,
  kind: Schema.Literal("data-figure"),
  /** The single comparison question this figure answers. */
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  /** Unit or quantity measured (e.g. "ms", "%", "errors / 100 lines"). */
  unit: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  /** Required screen-reader description of what the figure shows. */
  altText: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  /** True for illustrative/non-measured diagrams; renders a visible Schematic badge. */
  schematic: Schema.optional(Schema.Boolean),
  /** Optional data source or denominator note. */
  sourceNote: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(300))),
  /** Optional prompt asking the learner to read the marks before revealing `takeaway`. */
  readFirstPrompt: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(300))),
  readFirstChoices: Schema.optional(
    Schema.Array(LearnSpecLabel).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(6),
      Schema.makeFilter(
        (choices) =>
          new Set(choices).size === choices.length ||
          "readFirstChoices must not contain duplicate options.",
      ),
    ),
  ),
  /** Explanation revealed after `readFirstPrompt` (or shown directly when no prompt is set). */
  takeaway: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(600))),
};

const LearnDataFigureBarItem = Schema.Struct({
  label: LearnSpecLabel,
  value: LearnFiniteNumber,
  group: Schema.optional(LearnSpecLabel),
  denominator: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  note: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});

const LearnDataFigurePointItem = Schema.Struct({
  label: LearnSpecLabel,
  value: LearnFiniteNumber,
  group: Schema.optional(LearnSpecLabel),
  note: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});

const LearnDataFigurePairedItem = Schema.Struct({
  id: LearnSpecId,
  label: LearnSpecLabel,
  before: Schema.NullOr(LearnFiniteNumber),
  after: Schema.NullOr(LearnFiniteNumber),
  group: Schema.optional(LearnSpecLabel),
});

export const LearnDataFigureSpec = Schema.Union([
  Schema.Struct({
    ...LearnDataFigureHeader,
    chartType: Schema.Literal("bars"),
    items: Schema.Array(LearnDataFigureBarItem).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(60),
    ),
  }),
  Schema.Struct({
    ...LearnDataFigureHeader,
    chartType: Schema.Literal("points"),
    items: Schema.Array(LearnDataFigurePointItem).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(60),
    ),
  }),
  Schema.Struct({
    ...LearnDataFigureHeader,
    chartType: Schema.Literal("paired"),
    beforeLabel: Schema.optional(LearnSpecLabel),
    afterLabel: Schema.optional(LearnSpecLabel),
    items: Schema.Array(LearnDataFigurePairedItem).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(60),
      Schema.makeFilter(
        (items) =>
          new Set(items.map((item) => item.id)).size === items.length ||
          "Paired items must have unique ids.",
      ),
    ),
  }),
]);
export type LearnDataFigureSpec = typeof LearnDataFigureSpec.Type;

/**
 * A bounded, declarative visual a node can show: plain data the client renders, never code.
 * `state-memory-diff` compares memory frames, `execution-timeline` steps through code,
 * `causal-parameter-explorer` lets the learner predict an outcome before moving parameters, and
 * `data-figure` renders honest `bars`, `points`, and `paired` charts following Iris principles.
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
  ...LearnDataFigureSpec.members,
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
  /** The window check is the only one, whatever `verifierKind` says. */
  needsWindowCheck: Schema.optional(Schema.Boolean),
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

/** Eight lowercase hex characters that name a lesson another course builds on. */
export const LearnBuildsOnCode = Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}$/));
export type LearnBuildsOnCode = typeof LearnBuildsOnCode.Type;

export const LEARN_BUILDS_ON_LIMIT = 3;

export const LearnTreeNodeSummary = Schema.Struct({
  slug: LearnSlug,
  /** Absent before the first save in this course. */
  lessonId: Schema.optional(LearnLessonId),
  title: Schema.String,
  parentSlug: Schema.optional(LearnSlug),
  childrenSlugs: Schema.Array(LearnSlug),
  status: LearnNodeStatus,
  role: Schema.optional(LearnNodeRole),
  hasCheck: Schema.Boolean,
  /** Only the desktop app can run this check: it reads the window of the app being learned. */
  needsWindowCheck: Schema.optional(Schema.Boolean),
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
  /** True when the lesson's check changed after the learner's latest clean pass. */
  checkChangedSincePass: Schema.optional(Schema.Boolean),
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
  /** Codes of lessons in a connected course that this lesson builds on, as `tree.json` names them. */
  buildsOn: Schema.optional(
    Schema.Array(LearnBuildsOnCode).check(Schema.isMaxLength(LEARN_BUILDS_ON_LIMIT)),
  ),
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

const LearnBlockingPrerequisite = Schema.Struct({
  slug: LearnSlug,
  title: Schema.String,
  kind: LearnNodeKind,
  cognitiveType: Schema.optional(LearnCognitiveType),
  canUnlockByQuiz: Schema.Boolean,
});

/** Help offered after real failures in a row; the server counts them from the check history. */
export const LearnFailureEscalation = Schema.Struct({
  consecutiveFailures: NonNegativeInt,
  tier: Schema.Literals(["none", "hint", "explain", "step-back"]),
  recommendedPrerequisite: Schema.optional(
    Schema.Struct({ slug: LearnSlug, title: Schema.String }),
  ),
  /** The learner closed the offer at this count; the next tier offers help again. */
  dismissedAtStreak: Schema.optional(NonNegativeInt),
});
export type LearnFailureEscalation = typeof LearnFailureEscalation.Type;

export const LearnNodeDocument = Schema.Struct({
  previewOnly: Schema.optional(Schema.Boolean),
  teaser: Schema.optional(Schema.String.check(Schema.isMaxLength(600))),
  blockingPrerequisites: Schema.optional(Schema.Array(LearnBlockingPrerequisite)),
  canUnlockByCheck: Schema.optional(Schema.Boolean),
  courseId: LearnCourseId,
  slug: LearnSlug,
  /** Send it back with a save, so a rename in the meantime does no harm. */
  lessonId: Schema.optional(LearnLessonId),
  /** Send it back with a save. */
  resultsKey: Schema.optional(LearnResultsKey),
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
  /** The accepted patch that added this whole lesson; reverting it removes the lesson. */
  splitPatchId: Schema.optional(TrimmedNonEmptyString),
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
  /** True when the lesson's check changed after the learner's latest clean pass. */
  checkChangedSincePass: Schema.optional(Schema.Boolean),
  /** Latest failed recheck while keeping a prior passing `lastCheck` intact. */
  lastRecheckFailure: Schema.optional(LearnCheckResult),
  /** Criteria from the latest failed recheck while keeping the prior passing check intact. */
  lastRecheckFailureCriteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
  /** Absent while the latest graded check passed or none ran. */
  failureEscalation: Schema.optional(LearnFailureEscalation),
  /** Workspace-relative path of the node's exercise file, only when it stays inside the workspace. */
  exercisePath: Schema.optional(Schema.String.check(Schema.isMaxLength(1_024))),
  prerequisites: Schema.optional(Schema.Array(LearnSlug)),
  steps: Schema.optional(Schema.Array(LearnStepItem)),
  targetApp: Schema.optional(Schema.String),
  /** Normalized node target, derived from legacy `targetApp` when the node has none. */
  target: Schema.optional(LearnTarget),
  /** Public http(s) URL for practicing this lesson in the learner-only practice tab. */
  practiceUrl: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2_048))),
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
  /** Only the course glossary entries this lesson references. */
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
 * `.heurel-learn/identity.json` (so moving or renaming the folder keeps progress), or `folder`, derived
 * from the folder name until the first saved progress pins it.
 */
export const LearnCourseIdSource = Schema.Literals(["authored", "pinned", "folder"]);
export type LearnCourseIdSource = typeof LearnCourseIdSource.Type;

export const LEARN_SAVED_ROUTE_LIMIT = 50;
const LEARN_SAVED_ROUTE_STEP_LIMIT = 200;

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

/**
 * Why nothing can be saved in a course, while its lessons stay readable. For `other-results` (newer
 * ones, or some that may belong here) and `results-missing` (gone or damaged) the learner chooses
 * which to use. After `update-failed` everything is as it was before.
 */
export const LearnResultsIssue = Schema.Literals([
  "other-results",
  "results-missing",
  "newer-app",
  "update-failed",
]);
export type LearnResultsIssue = typeof LearnResultsIssue.Type;

/** Outcome of a course's optional pretest ("Check what I know"). */
export const LearnPretestStatus = Schema.Literals(["completed", "dismissed"]);
export type LearnPretestStatus = typeof LearnPretestStatus.Type;

/** Persisted optional pretest state on a course; `testedOutSlugs` stores lesson UUIDs in SQLite. */
export const LearnPretestState = Schema.Struct({
  status: LearnPretestStatus,
  at: IsoDateTime,
  score: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
  ),
  testedOutSlugs: Schema.Array(LearnSlug),
});
export type LearnPretestState = typeof LearnPretestState.Type;

/** The learner went straight to the final project; SQLite stores lesson UUIDs for the slugs. */
export const LearnCapstoneChallenge = Schema.Struct({
  capstoneSlug: LearnSlug,
  startedAt: IsoDateTime,
  /** Set once by an independent pass of the final project's real check. */
  completedAt: Schema.optional(IsoDateTime),
  /** Set once no check is left that the final project did not cover; later lessons add none. */
  finishedAt: Schema.optional(IsoDateTime),
});
export type LearnCapstoneChallenge = typeof LearnCapstoneChallenge.Type;

export const LearnCourseCompletion = Schema.Struct({
  status: Schema.Literals([
    "in-progress",
    "completed",
    "completed-via-capstone",
    "capstone-passed-needs-remaining",
  ]),
  missingCheckSlugs: Schema.Array(LearnSlug),
});
export type LearnCourseCompletion = typeof LearnCourseCompletion.Type;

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
  /** Parsed entries from the course's human-editable `.heurel-learn/journal.md`. */
  journal: Schema.optional(Schema.Array(LearnJournalEntry)),
  /** Tutor-proposed journal entries awaiting learner Accept or Discard. */
  pendingJournalProposals: Schema.optional(Schema.Array(LearnJournalProposal)),
  /** Extra lessons and practice that the tutor proposed and the learner has not decided on. */
  pendingSuggestions: Schema.optional(Schema.Array(LearnPatchRecord)),
  /** The weakest tier any graded node relies on; see {@link LearnVerificationTier}. */
  verificationTier: Schema.optional(LearnVerificationTier),
  compileReport: Schema.optional(LearnCourseCompileReport),
  routes: Schema.optional(LearnRoutesSnapshot),
  /** Valid, deduplicated links between course nodes; invalid ones surface in the compile report. */
  relationships: Schema.optional(
    Schema.Array(LearnKnowledgeRelationship).check(Schema.isMaxLength(LEARN_RELATIONSHIP_LIMIT)),
  ),
  /** Absent until the course is registered with this server or pinned with an identity v2. */
  courseUid: Schema.optional(LearnCourseUid),
  edition: Schema.optional(PositiveInt),
  /** The Scratch conversation the course was planned in. */
  planningThreadId: Schema.optional(ThreadId),
  /** The learner's Tutor conversation; never one of `authoringThreadIds`. */
  tutorThreadId: Schema.optional(ThreadId),
  /** Conversations that wrote the course, shown as creation activity rather than as Tutor chats. */
  authoringThreadIds: Schema.optional(Schema.Array(ThreadId)),
  introSeenAt: Schema.optional(IsoDateTime),
  lastActiveAt: Schema.optional(IsoDateTime),
  /** While set, statuses and counts say nothing about what the learner has done. */
  resultsIssue: Schema.optional(LearnResultsIssue),
  /** Send it back with a save. */
  resultsKey: Schema.optional(LearnResultsKey),
  /** The learner's own files or courses are attached, and a tutor may read at least one. */
  hasMaterial: Schema.optional(Schema.Boolean),
  /** Persisted optional pretest status when the learner completed or skipped it. */
  pretest: Schema.optional(LearnPretestState),
  /** True when the course has at least 2 eligible auto-gradable pretest questions. */
  pretestAvailable: Schema.optional(Schema.Boolean),
  capstoneChallenge: Schema.optional(LearnCapstoneChallenge),
  courseCompletion: Schema.optional(LearnCourseCompletion),
  /** The final project that the learner can go straight to now. */
  challengeableCapstoneSlug: Schema.optional(LearnSlug),
});
export type LearnTreeSnapshot = typeof LearnTreeSnapshot.Type;

const LearnWorkspaceFields = {
  /** Absolute path to the folder holding `course/`. */
  workspaceRoot: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  /** Defaults to the course's own id, or one derived from the workspace folder. */
  courseId: Schema.optional(LearnCourseId),
};

const LearnReadResultsFields = {
  /** The results as they were read. Refused when the course uses other ones by now. */
  resultsKey: Schema.optional(LearnResultsKey),
};

const LearnLessonFields = {
  nodeSlug: LearnSlug,
  /** The lesson as it was read. Without it `nodeSlug` alone names the lesson. */
  lessonId: Schema.optional(LearnLessonId),
  ...LearnReadResultsFields,
};

const LearnReadFields = {
  ...LearnWorkspaceFields,
  /**
   * The client shows `resultsIssue`. One that does not gets an error instead of a course that
   * looks as if nothing was ever done in it.
   */
  showsResultsIssue: Schema.optional(Schema.Boolean),
};

export const LearnGetTreeInput = Schema.Struct(LearnReadFields);
export type LearnGetTreeInput = typeof LearnGetTreeInput.Type;

export const LearnReadNodeInput = Schema.Struct({ ...LearnReadFields, nodeSlug: LearnSlug });
export type LearnReadNodeInput = typeof LearnReadNodeInput.Type;

export const LearnProposePatchInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  op: LearnPatchOp,
  anchor: Schema.optional(LearnSelectionAnchor),
  summary: Schema.String.check(Schema.isMaxLength(500)),
  ...LearnSuggestionFields,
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
  ...LearnLessonFields,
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
  ...LearnLessonFields,
});
/** The learner closed the solution and starts Rep 2 from memory, so only a client sends it. */
export type LearnStartTwinRepInput = typeof LearnStartTwinRepInput.Type;

export const LearnRunCheckInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** Picks the node; otherwise the node whose exercise is `filePath`, then the active node. */
  nodeSlug: Schema.optional(LearnSlug),
  lessonId: LearnLessonFields.lessonId,
  ...LearnReadResultsFields,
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

export const LearnSetDepthInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
  depth: LearnCourseDepth,
});
export type LearnSetDepthInput = typeof LearnSetDepthInput.Type;

/** The learner moved on from an article. Idempotent: the first read time stays. */
export const LearnMarkReadInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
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
  ...LearnReadResultsFields,
  change: LearnRouteChange,
});
export type LearnUpdateRoutesInput = typeof LearnUpdateRoutesInput.Type;

export const LearnRecordReviewInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
  rating: LearnFsrsRating,
});
export type LearnRecordReviewInput = typeof LearnRecordReviewInput.Type;

export const LearnRecordMistakeInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
  category: LearnMistakeCategory,
  summary: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(4_000))),
  requiredCleanReps: Schema.optional(NonNegativeInt),
});
export type LearnRecordMistakeInput = typeof LearnRecordMistakeInput.Type;

export const LearnResolveMistakeInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
  mistakeId: TrimmedNonEmptyString,
  /** `dismiss` marks a wrongly recorded mistake `dismissed`; `reopen` brings any status back. */
  action: Schema.Literals(["resolve", "reopen", "dismiss"]),
});
export type LearnResolveMistakeInput = typeof LearnResolveMistakeInput.Type;

const checkConsistentExternalCheckOutcome = Schema.makeFilter<{
  readonly passed: boolean;
  readonly outcomeStatus?: "inconclusive" | undefined;
}>(
  (input) =>
    !(input.outcomeStatus === "inconclusive" && input.passed) ||
    'An inconclusive external check cannot have "passed: true".',
);

export const LearnRecordExternalCheckInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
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
  /** The revision the client graded, so a stale quiz cannot certify a newer check. */
  assessmentRevision: Schema.optional(LearnAssessmentRevision),
  /** Explicit inconclusive outcome (e.g. picture could not decide); never valid alongside `passed: true`. */
  outcomeStatus: Schema.optional(Schema.Literal("inconclusive")),
}).check(checkConsistentExternalCheckOutcome);
export type LearnRecordExternalCheckInput = typeof LearnRecordExternalCheckInput.Type;

/** The client's `learn.recordExternalCheck`: the in-lesson quiz also files how each question went. */
export const LearnRecordLessonCheckInput = Schema.Struct({
  ...LearnRecordExternalCheckInput.fields,
  quizAnswers: Schema.optional(
    Schema.Array(LearnQuizAttemptAnswer).check(
      Schema.isMaxLength(LEARN_QUIZ_ATTEMPT_MAX_QUESTIONS),
    ),
  ),
}).check(checkConsistentExternalCheckOutcome);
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
  ...LearnLessonFields,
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

/** Input to MCP `learn_journal_append`: creates a pending proposal without editing `.heurel-learn/journal.md`. */
export const LearnProposeJournalInput = Schema.Struct({
  ...LearnWorkspaceFields,
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  summary: Schema.optional(TrimmedString.check(Schema.isMaxLength(500))),
  nodeSlug: Schema.optional(LearnSlug),
});
/** Input to MCP `learn_journal_append`: creates a pending proposal without editing `.heurel-learn/journal.md`. */
export type LearnProposeJournalInput = typeof LearnProposeJournalInput.Type;

/** Input to `learn.appendJournal`: appends a confirmed entry to `.heurel-learn/journal.md`, optionally accepting a proposal. */
export const LearnAppendJournalInput = Schema.Struct({
  ...LearnWorkspaceFields,
  kind: LearnJournalEntryKind,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  nodeSlug: Schema.optional(LearnSlug),
  /** When set, marks this pending proposal accepted as the entry is appended. */
  proposalId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
});
/** Input to `learn.appendJournal`: appends a confirmed entry to `.heurel-learn/journal.md`, optionally accepting a proposal. */
export type LearnAppendJournalInput = typeof LearnAppendJournalInput.Type;

/** Input to `learn.removeJournalEntry`: removes an entry from `.heurel-learn/journal.md` or discards a pending journal proposal. */
export const LearnRemoveJournalEntryInput = Schema.Struct({
  ...LearnWorkspaceFields,
  entryId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
/** Input to `learn.removeJournalEntry`: removes an entry from `.heurel-learn/journal.md` or discards a pending journal proposal. */
export type LearnRemoveJournalEntryInput = typeof LearnRemoveJournalEntryInput.Type;

/** Input to `learn.testOutCluster`: grades an unassisted cluster diagnostic and tests out eligible memory/concept nodes. */
export const LearnTestOutClusterInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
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

/** Input to `learn.redoCluster`: clears cluster test-out on tested-out nodes so the learner can practice them again while keeping earlier progress. */
export const LearnRedoClusterInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
  clusterId: LearnSlug,
});
/** Input to `learn.redoCluster`: clears cluster test-out on tested-out nodes so the learner can practice them again while keeping earlier progress. */
export type LearnRedoClusterInput = typeof LearnRedoClusterInput.Type;

/** Auto-gradable question kinds eligible for the optional course pretest. */
export const LearnPretestQuestionKind = Schema.Literals(["single-choice", "multi-choice"]);
export type LearnPretestQuestionKind = typeof LearnPretestQuestionKind.Type;

/** Redacted pretest question returned by `learn.getPretest` (never includes answers or explanations). */
export const LearnPretestQuestion = Schema.Struct({
  nodeSlug: LearnSlug,
  nodeTitle: Schema.String.check(Schema.isMaxLength(200)),
  clusterId: Schema.optional(LearnSlug),
  questionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: LearnPretestQuestionKind,
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  options: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500))).check(
    Schema.isMinLength(2),
  ),
  /** Linked `data-figure` visual primitive from the same lesson when `figureId` matches. */
  figure: Schema.optional(LearnDataFigureSpec),
});
export type LearnPretestQuestion = typeof LearnPretestQuestion.Type;

/** Input to `learn.getPretest`: returns redacted sampled questions for eligible concept/memory nodes. */
export const LearnGetPretestInput = Schema.Struct({
  ...LearnWorkspaceFields,
});
export type LearnGetPretestInput = typeof LearnGetPretestInput.Type;

/** Result of `learn.getPretest`. */
export const LearnGetPretestResult = Schema.Struct({
  available: Schema.Boolean,
  sampleRevision: LearnAssessmentRevision,
  questions: Schema.Array(LearnPretestQuestion),
  eligibleNodeCount: NonNegativeInt,
  handsOnNodeCount: NonNegativeInt,
  pretest: Schema.optional(LearnPretestState),
});
export type LearnGetPretestResult = typeof LearnGetPretestResult.Type;

export const LEARN_PRETEST_MAX_SELECTIONS = 20;

/** One learner selection for a sampled pretest question. */
export const LearnPretestAnswer = Schema.Struct({
  nodeSlug: LearnSlug,
  questionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  selectedIndices: Schema.Array(NonNegativeInt).check(
    Schema.isMaxLength(LEARN_PRETEST_MAX_SELECTIONS),
  ),
});
export type LearnPretestAnswer = typeof LearnPretestAnswer.Type;

export const LearnGetUnlockCheckInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
});
export type LearnGetUnlockCheckInput = typeof LearnGetUnlockCheckInput.Type;

export const LearnGetUnlockCheckResult = Schema.Struct({
  sampleRevision: LearnAssessmentRevision,
  questions: Schema.Array(LearnPretestQuestion),
});
export type LearnGetUnlockCheckResult = typeof LearnGetUnlockCheckResult.Type;

export const LearnUnlockByCheckInput = Schema.Struct({
  ...LearnGetUnlockCheckInput.fields,
  sampleRevision: LearnAssessmentRevision,
  answers: Schema.Array(LearnPretestAnswer),
  unassisted: Schema.Boolean,
});
export type LearnUnlockByCheckInput = typeof LearnUnlockByCheckInput.Type;

/** Input to `learn.submitPretest`: deterministically grades answers server-side and marks eligible nodes tested out. */
export const LearnSubmitPretestInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
  sampleRevision: LearnAssessmentRevision,
  answers: Schema.Array(LearnPretestAnswer).check(Schema.isMaxLength(20)),
});
export type LearnSubmitPretestInput = typeof LearnSubmitPretestInput.Type;

/** Result of `learn.submitPretest`. */
export const LearnSubmitPretestResult = Schema.Struct({
  score: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
  correctCount: NonNegativeInt,
  totalCount: NonNegativeInt,
  testedOutSlugs: Schema.Array(LearnSlug),
  handsOnSlugs: Schema.Array(LearnSlug),
  tree: LearnTreeSnapshot,
});
export type LearnSubmitPretestResult = typeof LearnSubmitPretestResult.Type;

/** Input to `learn.dismissPretest`: records that the learner skipped the pretest banner. */
export const LearnDismissPretestInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
});
export type LearnDismissPretestInput = typeof LearnDismissPretestInput.Type;

/** Input to `learn.startCapstoneChallenge`: opens the final project before its prerequisites. */
export const LearnStartCapstoneChallengeInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
  capstoneSlug: LearnSlug,
});
export type LearnStartCapstoneChallengeInput = typeof LearnStartCapstoneChallengeInput.Type;

/** Input to `learn.cancelCapstoneChallenge`: possible only until the final project is passed. */
export const LearnCancelCapstoneChallengeInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnReadResultsFields,
});
export type LearnCancelCapstoneChallengeInput = typeof LearnCancelCapstoneChallengeInput.Type;

/** Input to `learn.dismissEscalation`: hides the help offer until the next tier. */
export const LearnDismissEscalationInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
  /** The failure count that the learner saw. */
  streak: NonNegativeInt,
});
export type LearnDismissEscalationInput = typeof LearnDismissEscalationInput.Type;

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
  ...LearnLessonFields,
  wagerId: LearnSpecId,
  selectedOptionId: LearnSpecId,
  confidence: LearnWagerConfidence,
  reasoning: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type LearnRecordWagerInput = typeof LearnRecordWagerInput.Type;

/** Input to `learn.disputeEvidence`: the learner contests a verdict on a node. */
export const LearnDisputeEvidenceInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
  criterionId: Schema.optional(LearnSpecId),
  learnerClaim: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
});
export type LearnDisputeEvidenceInput = typeof LearnDisputeEvidenceInput.Type;

/** Input to `learn.listResults`: which sets of results the learner can use in this course. */
export const LearnListResultsInput = Schema.Struct(LearnWorkspaceFields);
export type LearnListResultsInput = typeof LearnListResultsInput.Type;

/** The `choiceId` that begins the course again. The results of now stay in the list. */
export const LEARN_START_FROM_ZERO = "start-from-zero";

const LearnResultsChoiceId = TrimmedNonEmptyString.check(Schema.isMaxLength(512));

/** One set of results a course can use. */
export const LearnResultsChoice = Schema.Struct({
  id: LearnResultsChoiceId,
  /** `here`: what the course folder has now. The rest are safety copies. */
  source: Schema.Literals(["here", "safety-copy"]),
  /** The safety copy was made from another folder that holds this course. */
  fromOtherFolder: Schema.optional(Schema.Boolean),
  title: Schema.String,
  /** When these results were last saved. */
  savedAt: Schema.optional(IsoDateTime),
  lastLessonTitle: Schema.optional(Schema.String),
  finishedLessons: NonNegativeInt,
  totalLessons: NonNegativeInt,
});
export type LearnResultsChoice = typeof LearnResultsChoice.Type;

/** Newest first. Starting from zero is always possible and not in `choices`. */
export const LearnResultsList = Schema.Struct({
  issue: Schema.optional(LearnResultsIssue),
  choices: Schema.Array(LearnResultsChoice),
  /** What the list was made from. An answer sends it back, so it never replaces newer results. */
  seen: Schema.String.check(Schema.isMaxLength(256)),
});
export type LearnResultsList = typeof LearnResultsList.Type;

/** Input to `learn.chooseResults`. The results used until now are kept as a safety copy. */
export const LearnChooseResultsInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** The `id` of a choice, or {@link LEARN_START_FROM_ZERO}. */
  choiceId: LearnResultsChoiceId,
  seen: LearnResultsList.fields.seen,
});
export type LearnChooseResultsInput = typeof LearnChooseResultsInput.Type;

/** Input to `learn.createCourseFolder`: a new Learn-only folder named from the course title. */
export const LearnCreateCourseFolderInput = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type LearnCreateCourseFolderInput = typeof LearnCreateCourseFolderInput.Type;

export const LearnCreateCourseFolderResult = Schema.Struct({
  projectId: ProjectId,
  workspaceRoot: TrimmedNonEmptyString,
  /** The folder and its project exist either way; only its Git history is missing. */
  historyError: Schema.optionalKey(TrimmedNonEmptyString),
});
export type LearnCreateCourseFolderResult = typeof LearnCreateCourseFolderResult.Type;

const LEARN_INTAKE_MAX_QUESTIONS = 2;
export const LEARN_WARMUP_HTML_MAX_BYTES = 48 * 1024;

export const LearnIntakeQuestion = Schema.Struct({
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  options: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(160))).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(5),
  ),
});
export type LearnIntakeQuestion = typeof LearnIntakeQuestion.Type;

const LearnActivityLanguage = Schema.optional(
  Schema.String.check(
    Schema.isPattern(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/),
    Schema.isMaxLength(35),
  ),
);
export const LearnIntakeActivity = Schema.Struct({
  language: LearnActivityLanguage,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  description: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
});
export type LearnIntakeActivity = typeof LearnIntakeActivity.Type;

export const LEARN_INTAKE_MAX_HISTORY_TURNS = 24;

export const LearnIntakeHistoryTurn = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
});
export type LearnIntakeHistoryTurn = typeof LearnIntakeHistoryTurn.Type;

/** `chat` keeps exploring; `propose` asks for a complete course proposal now. */
export const LearnIntakeIntent = Schema.Literals(["chat", "propose"]);
export type LearnIntakeIntent = typeof LearnIntakeIntent.Type;

export const LearnIntakeQuestionKind = Schema.Literals([
  "single",
  "multi",
  "skill",
  "time",
  "tool",
]);
export type LearnIntakeQuestionKind = typeof LearnIntakeQuestionKind.Type;

export const LearnIntakeProposal = Schema.Struct({
  summary: TrimmedNonEmptyString.check(Schema.isMaxLength(600)),
  capstone: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
  pace: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  level: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  approach: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
  modules: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(160))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(12),
  ),
});
export type LearnIntakeProposal = typeof LearnIntakeProposal.Type;

/**
 * Input to `learn.planIntake`: turns a learner's goal into a title, optional questions, and a custom warm-up proposal.
 * With `history` or `intent` it becomes one turn of a projectless planning conversation.
 * @deprecated The New Course wizard plans with `learn.planDraftWizard`; kept for older clients.
 */
export const LearnPlanIntakeInput = Schema.Struct({
  modelSelection: Schema.optional(ModelSelection),
  references: Schema.optional(Schema.String.check(Schema.isMaxLength(6000))),
  goal: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  background: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  history: Schema.optional(
    Schema.Array(LearnIntakeHistoryTurn).check(Schema.isMaxLength(LEARN_INTAKE_MAX_HISTORY_TURNS)),
  ),
  intent: Schema.optional(LearnIntakeIntent),
});
export type LearnPlanIntakeInput = typeof LearnPlanIntakeInput.Type;

export const LearnPlanIntakeResult = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  questions: Schema.Array(LearnIntakeQuestion).check(
    Schema.isMaxLength(LEARN_INTAKE_MAX_QUESTIONS),
  ),
  activity: LearnIntakeActivity,
  reply: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(1_200))),
  proposal: Schema.optionalKey(LearnIntakeProposal),
  offerWarmup: Schema.optionalKey(Schema.Boolean),
  questionKind: Schema.optionalKey(LearnIntakeQuestionKind),
});
export type LearnPlanIntakeResult = typeof LearnPlanIntakeResult.Type;

/**
 * Input to `learn.generateWarmup`: builds a bounded self-contained HTML warm-up widget on demand.
 * @deprecated The New Course wizard no longer offers warm-ups; kept for older clients.
 */
export const LearnGenerateWarmupInput = Schema.Struct({
  modelSelection: Schema.optional(ModelSelection),
  references: Schema.optional(Schema.String.check(Schema.isMaxLength(6000))),
  language: LearnActivityLanguage,
  goal: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  activity: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  answers: Schema.Array(Schema.String.check(Schema.isMaxLength(500))).check(Schema.isMaxLength(10)),
});
export type LearnGenerateWarmupInput = typeof LearnGenerateWarmupInput.Type;

export const LearnGenerateWarmupResult = Schema.Struct({
  html: TrimmedNonEmptyString.check(Schema.isMaxLength(LEARN_WARMUP_HTML_MAX_BYTES)),
});
export type LearnGenerateWarmupResult = typeof LearnGenerateWarmupResult.Type;

/** A course as other courses refer to it; `edition` counts fresh runs of the same course. */
export const LearnCourseRef = Schema.Struct({
  courseUid: Schema.optional(LearnCourseUid),
  courseId: LearnCourseId,
  edition: PositiveInt,
});
export type LearnCourseRef = typeof LearnCourseRef.Type;

export const LearnCourseSize = Schema.Literals(["quick", "standard", "deep"]);
export type LearnCourseSize = typeof LearnCourseSize.Type;

const LearnDraftTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const LearnDraftTopic = TrimmedNonEmptyString.check(Schema.isMaxLength(300));
const LearnDraftTopicText = Schema.String.check(Schema.isMaxLength(8_000));
const LearnWorkspaceRoot = TrimmedNonEmptyString.check(Schema.isMaxLength(4_096));

/** The one plan a draft generates from: the `learn-course-proposal` block, as edited. */
export const LearnDraftProposal = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  topic: LearnDraftTopic,
  language: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  background: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1_000))),
  weeklyHours: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(80)),
  ),
  size: LearnCourseSize,
  includeExercises: Schema.Boolean,
  staged: Schema.Boolean,
  learnerClass: Schema.optional(LearnLearnerClass),
  proposal: LearnIntakeProposal,
});
export type LearnDraftProposal = typeof LearnDraftProposal.Type;

/** Which part of the learner brief an onboarding question fills. */
export const LearnDraftBriefField = Schema.Literals([
  "goal",
  "outcome",
  "background",
  "depth",
  "pace",
  "style",
  "constraints",
  "other",
]);
export type LearnDraftBriefField = typeof LearnDraftBriefField.Type;

const LEARN_DRAFT_MAX_ANSWERS = 24;
const LearnDraftQuestionId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const LearnDraftBriefListItem = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const LearnDraftBriefList = Schema.Array(LearnDraftBriefListItem).check(Schema.isMaxLength(8));
const LearnDraftWeeklyHours = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(80),
);

/** How well the learner already knows the tool the course is practiced in. */
export const LearnDraftToolFamiliarity = Schema.Literals(["never", "some", "regular"]);
export type LearnDraftToolFamiliarity = typeof LearnDraftToolFamiliarity.Type;

/** One onboarding answer, kept verbatim so authoring never loses what the learner said. */
export const LearnDraftAnswer = Schema.Struct({
  questionId: LearnDraftQuestionId,
  field: LearnDraftBriefField,
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  answer: Schema.String.check(Schema.isMaxLength(2_000)),
  skipped: Schema.optional(Schema.Boolean),
  answeredAt: IsoDateTime,
});
export type LearnDraftAnswer = typeof LearnDraftAnswer.Type;

const LearnDraftTool = TrimmedNonEmptyString.check(Schema.isMaxLength(160));

const LearnDraftBriefPatchFields = {
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  goal: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1_000))),
  outcome: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(400))),
  background: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1_000))),
  depth: Schema.optional(LearnCourseSize),
  weeklyHours: Schema.optional(LearnDraftWeeklyHours),
  deadline: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(160))),
  includeExercises: Schema.optional(Schema.Boolean),
  learnerClass: Schema.optional(LearnLearnerClass),
  language: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  summary: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(400))),
  preferences: Schema.optional(LearnDraftBriefList),
  include: Schema.optional(LearnDraftBriefList),
  exclude: Schema.optional(LearnDraftBriefList),
  /** The app or tool the learner practices in, such as `VS Code`, `Figma`, or `Excel`. */
  tool: Schema.optional(LearnDraftTool),
  toolFamiliarity: Schema.optional(LearnDraftToolFamiliarity),
  toolInstalled: Schema.optional(Schema.Boolean),
  ready: Schema.optional(Schema.Boolean),
};

/**
 * Brief fields a learner, a tutor tool, or an answer may set; answers are recorded separately.
 * `null` clears a tool field, so skipping or switching the tool leaves nothing stale behind.
 */
export const LearnDraftBriefPatch = Schema.Struct({
  ...LearnDraftBriefPatchFields,
  tool: Schema.optional(Schema.NullOr(LearnDraftTool)),
  toolFamiliarity: Schema.optional(Schema.NullOr(LearnDraftToolFamiliarity)),
  toolInstalled: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
export type LearnDraftBriefPatch = typeof LearnDraftBriefPatch.Type;

export const LearnDraftBriefEditableField = Schema.Literals([
  "title",
  "goal",
  "outcome",
  "background",
  "depth",
  "weeklyHours",
  "deadline",
  "includeExercises",
  "learnerClass",
  "language",
  "summary",
  "preferences",
  "include",
  "exclude",
  "tool",
  "toolFamiliarity",
  "toolInstalled",
]);
export type LearnDraftBriefEditableField = typeof LearnDraftBriefEditableField.Type;

/** What the wizard has learned so far; authoring designs the course from it. */
export const LearnDraftBrief = Schema.Struct({
  ...LearnDraftBriefPatchFields,
  /** Fields the learner set themselves; generated facts never overwrite them. */
  learnerFields: Schema.optional(
    Schema.Array(LearnDraftBriefEditableField).check(
      Schema.isMaxLength(LearnDraftBriefEditableField.literals.length),
    ),
  ),
  answers: Schema.optional(
    Schema.Array(LearnDraftAnswer).check(Schema.isMaxLength(LEARN_DRAFT_MAX_ANSWERS)),
  ),
});
export type LearnDraftBrief = typeof LearnDraftBrief.Type;

/** Every wizard question offers exactly this many generated options; the UI adds a custom one. */
const LEARN_WIZARD_OPTION_COUNT = 3;
const LEARN_WIZARD_MAX_STEPS = 4;

const LearnWizardText160 = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const LearnWizardText300 = TrimmedNonEmptyString.check(Schema.isMaxLength(300));
const LearnWizardStepId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));

export const LearnDraftWizardOption = Schema.Struct({
  value: LearnWizardText160,
  label: LearnWizardText160,
  description: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});
export type LearnDraftWizardOption = typeof LearnDraftWizardOption.Type;

const LearnWizardOptions = Schema.Array(LearnDraftWizardOption).check(
  Schema.isMinLength(LEARN_WIZARD_OPTION_COUNT),
  Schema.isMaxLength(LEARN_WIZARD_OPTION_COUNT),
);

/** The brief field a wizard step fills; `constraints` adds a preference, `other` is kept as an answer only. */
export const LearnDraftWizardStepField = Schema.Literals([
  "background",
  "outcome",
  "constraints",
  "other",
]);
export type LearnDraftWizardStepField = typeof LearnDraftWizardStepField.Type;

export const LearnDraftWizardStep = Schema.Struct({
  stepId: LearnWizardStepId,
  field: LearnDraftWizardStepField,
  question: LearnWizardText300,
  description: Schema.optional(LearnWizardText300),
  options: LearnWizardOptions,
  customPlaceholder: Schema.optional(LearnWizardText160),
  multi: Schema.optional(Schema.Boolean),
  skippable: Schema.Boolean,
});
export type LearnDraftWizardStep = typeof LearnDraftWizardStep.Type;

/** Which app the course is practiced in; the UI follows it with familiarity and install steps. */
export const LearnDraftWizardTool = Schema.Struct({
  question: LearnWizardText300,
  description: Schema.optional(LearnWizardText300),
  options: LearnWizardOptions,
  customPlaceholder: Schema.optional(LearnWizardText160),
});
export type LearnDraftWizardTool = typeof LearnDraftWizardTool.Type;

/**
 * The questions a new course asks after its topic, generated once from that topic. `steps` skips
 * what the topic already said; `tool` is present only when the subject is practiced in software.
 */
export const LearnDraftWizard = Schema.Struct({
  topic: LearnWizardText300,
  /** The files and courses it was planned from (`learnMaterialKey`). New ones need a new plan. */
  materialKey: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  steps: Schema.Array(LearnDraftWizardStep).check(Schema.isMaxLength(LEARN_WIZARD_MAX_STEPS)),
  tool: Schema.optional(LearnDraftWizardTool),
  generatedAt: IsoDateTime,
  source: Schema.Literals(["ai", "fallback"]),
});
export type LearnDraftWizard = typeof LearnDraftWizard.Type;

/** The learner's reply to one wizard step; the server reads its question and field from the step. */
export const LearnDraftWizardAnswer = Schema.Struct({
  stepId: LearnWizardStepId,
  answer: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  skipped: Schema.optional(Schema.Boolean),
});
export type LearnDraftWizardAnswer = typeof LearnDraftWizardAnswer.Type;

export const LEARN_MATERIAL_MAX_FILES = 10;
export const LEARN_MATERIAL_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
export const LEARN_MATERIAL_MAX_COURSES = 8;

const LearnMaterialName = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

const LearnMaterialFactFields = {
  /** The `1` of "File 1", the only name lessons and models get. Never used for another item. */
  number: Schema.optional(PositiveInt),
  /** The text probably holds a password or key, so nobody gets it before the learner allows it. */
  needsConsent: Schema.optional(Schema.Boolean),
};
/** Not the address itself, whose other parts can hold a private key. */
const LearnPageSite = TrimmedNonEmptyString.check(Schema.isMaxLength(253));
export const LearnPageUrl = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2_000),
  Schema.isPattern(/^https?:\/\//i),
);

/** Where a `file` came from that is a web page. */
export const LearnMaterialPage = Schema.Struct({
  site: LearnPageSite,
  readAt: IsoDateTime,
  /** `document`: a PDF, Office file or plain text by link, which kept its original. */
  type: Schema.Literals(["html", "document"]),
  /** Only in the answer of `learn.listMaterials`; a draft reaches clients that may only look. */
  url: Schema.optional(LearnPageUrl),
});
export type LearnMaterialPage = typeof LearnMaterialPage.Type;

const LearnMaterialFileFactFields = {
  sizeBytes: Schema.optional(NonNegativeInt),
  pages: Schema.optional(NonNegativeInt),
  /** How many of `pages` have text; the others are pictures. */
  textPages: Schema.optional(NonNegativeInt),
  /** The file was too long: only its first part is used. */
  cut: Schema.optional(Schema.Boolean),
  /** When a file came in. Items from before this was kept have none. */
  addedAt: Schema.optional(IsoDateTime),
  page: Schema.optional(LearnMaterialPage),
};
const LearnMaterialCourseProgress = Schema.Struct({
  passed: NonNegativeInt,
  total: NonNegativeInt,
});

/** One file or course that a draft or course builds on, as the learner sees it. */
export const LearnMaterial = Schema.Struct({
  sourceId: LearnMaterialId,
  kind: Schema.Literals(["file", "course"]),
  /** A course's title, or the learner's file name, which never goes to a model or a lesson. */
  name: LearnMaterialName,
  ...LearnMaterialFactFields,
  number: PositiveInt,
  ...LearnMaterialFileFactFields,
  courseUid: Schema.optional(LearnCourseUid),
  progress: Schema.optional(LearnMaterialCourseProgress),
  /** Its text is gone from this computer. */
  missing: Schema.optional(Schema.Boolean),
});
export type LearnMaterial = typeof LearnMaterial.Type;

export const LearnConnectedLessonResult = Schema.Literals(["alone", "helped", "none"]);
export type LearnConnectedLessonResult = typeof LearnConnectedLessonResult.Type;

export const LearnConnectedLesson = Schema.Struct({
  id: Schema.optional(LearnLessonId),
  slug: LearnSlug,
  code: Schema.optional(LearnBuildsOnCode),
  title: Schema.String,
  /** False while the lesson is only planned. */
  written: Schema.Boolean,
  cluster: Schema.optional(LearnSlug),
  kind: Schema.optional(LearnNodeKind),
  role: Schema.optional(LearnNodeRole),
  landmark: Schema.optional(Schema.Boolean),
  prerequisites: Schema.Array(LearnSlug),
  parentSlug: Schema.optional(LearnSlug),
});
export type LearnConnectedLesson = typeof LearnConnectedLesson.Type;

/** Enough of a course that is material of another to draw its map; never a result or a text. */
export const LearnConnectedCoursePicture = Schema.Struct({
  title: Schema.String,
  clusters: Schema.Array(
    Schema.Struct({
      id: LearnCluster.fields.id,
      title: LearnCluster.fields.title,
      color: LearnCluster.fields.color,
    }),
  ),
  lessons: Schema.Array(LearnConnectedLesson),
  relationships: Schema.Array(LearnKnowledgeRelationship),
});
export type LearnConnectedCoursePicture = typeof LearnConnectedCoursePicture.Type;

/** Null while the course's results cannot be read. */
export const LearnConnectedResults = Schema.NullOr(
  Schema.Record(LearnSlug, LearnConnectedLessonResult),
);
export type LearnConnectedResults = typeof LearnConnectedResults.Type;

/** `live`: also look at each course itself; otherwise only what this course saved of it. */
export const LearnConnectedCoursesInput = Schema.Struct({
  courseUid: LearnCourseUid,
  live: Schema.Boolean,
});
export type LearnConnectedCoursesInput = typeof LearnConnectedCoursesInput.Type;

export const LearnUpdateConnectedCourseInput = Schema.Struct({
  courseUid: LearnCourseUid,
  sourceId: LearnMaterialId,
});
export type LearnUpdateConnectedCourseInput = typeof LearnUpdateConnectedCourseInput.Type;

/** `missing`: gone, or its folder holds another course now. */
export const LearnConnectedCourseSource = Schema.Literals([
  "unchecked",
  "available",
  "archived",
  "missing",
  "unreadable",
]);
export type LearnConnectedCourseSource = typeof LearnConnectedCourseSource.Type;

/** A course that is material of another, as it was taken and, when looked at, as it is now. */
export const LearnConnectedCourse = Schema.Struct({
  sourceId: LearnMaterialId,
  title: Schema.String,
  takenAt: Schema.optional(IsoDateTime),
  /** Absent while the saved file is missing or damaged. */
  picture: Schema.optional(LearnConnectedCoursePicture),
  source: LearnConnectedCourseSource,
  workspaceRoot: Schema.optional(Schema.String),
  /** By the picture's slugs. */
  results: Schema.optional(Schema.Record(LearnSlug, LearnConnectedLessonResult)),
  /** When `results` were saved; absent while they are the course's own. */
  resultsAt: Schema.optional(IsoDateTime),
  /** Each picture lesson's slug in the course now; null when it is gone. */
  liveSlugs: Schema.optional(Schema.Record(LearnSlug, Schema.NullOr(LearnSlug))),
  /** The course draws another map than the picture. */
  newer: Schema.Boolean,
  /** A tutor writes in the course, so it may change any moment. */
  isWriting: Schema.Boolean,
});
export type LearnConnectedCourse = typeof LearnConnectedCourse.Type;

export const LearnConnectedCourses = Schema.Struct({
  courses: Schema.Array(LearnConnectedCourse),
});
export type LearnConnectedCourses = typeof LearnConnectedCourses.Type;

/** An item that was taken away. Lessons can still name its number. */
export const LearnRemovedMaterial = Schema.Struct({
  sourceId: LearnMaterialId,
  number: PositiveInt,
});
export type LearnRemovedMaterial = typeof LearnRemovedMaterial.Type;

export const LearnMaterialList = Schema.Struct({
  materials: Schema.Array(LearnMaterial),
  removed: Schema.Array(LearnRemovedMaterial),
});
export type LearnMaterialList = typeof LearnMaterialList.Type;

/** Until a course is ready its draft owns the material; from then on the course does. */
export const LearnMaterialOwner = Schema.Union([
  Schema.TaggedStruct("Draft", { draftId: LearnDraftId }),
  Schema.TaggedStruct("Course", { courseUid: LearnCourseUid }),
]);
export type LearnMaterialOwner = typeof LearnMaterialOwner.Type;

/** `file`: a `learn-material` upload, which is used up whatever the answer is. */
export const LearnAddMaterialInput = Schema.Struct({
  owner: LearnMaterialOwner,
  item: Schema.Union([
    Schema.TaggedStruct("File", {
      attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
      /** Longer than any system allows; the server shortens it for the list. */
      name: TrimmedNonEmptyString.check(Schema.isMaxLength(1_024)),
    }),
    Schema.TaggedStruct("Course", { courseUid: LearnCourseUid }),
    /** The client picks the ID, a new one for every try, so it can remove what it stopped. */
    Schema.TaggedStruct("Page", { url: LearnPageUrl, sourceId: LearnMaterialId }),
  ]),
  /** Takes this item's place. It goes only once the new one is ready. */
  replaces: Schema.optional(LearnMaterialId),
});
export type LearnAddMaterialInput = typeof LearnAddMaterialInput.Type;

export const LearnRemoveMaterialInput = Schema.Struct({
  owner: LearnMaterialOwner,
  sourceId: LearnMaterialId,
});
export type LearnRemoveMaterialInput = typeof LearnRemoveMaterialInput.Type;

/** The learner lets their tutor read an item with `needsConsent`. */
export const LearnAllowMaterialInput = LearnRemoveMaterialInput;
export type LearnAllowMaterialInput = typeof LearnAllowMaterialInput.Type;

/** Reads a course's web page again. Only the text decides whether it changed. */
export const LearnRefreshMaterialInput = Schema.Struct({
  courseUid: LearnCourseUid,
  sourceId: LearnMaterialId,
  /** Other text takes the old one's place instead of standing beside it. */
  replace: Schema.optional(Schema.Boolean),
});
export type LearnRefreshMaterialInput = typeof LearnRefreshMaterialInput.Type;

export const LearnRefreshMaterialResult = Schema.Union([
  Schema.Struct({ result: Schema.Literal("same"), material: LearnMaterial }),
  /** `material` is a new item with a number of its own. */
  Schema.Struct({ result: Schema.Literal("changed"), material: LearnMaterial }),
  Schema.Struct({ result: Schema.Literal("already-newest"), existing: LearnMaterial }),
  /** It changed, but nothing was saved. */
  Schema.Struct({
    result: Schema.Literal("no-room"),
    problem: Schema.Literals(["too-many-files", "too-much-together"]),
  }),
]);
export type LearnRefreshMaterialResult = typeof LearnRefreshMaterialResult.Type;

export const LearnListMaterialsInput = Schema.Struct({ owner: LearnMaterialOwner });
export type LearnListMaterialsInput = typeof LearnListMaterialsInput.Type;

/** Material a draft builds on. */
export const LearnDraftSourceRef = Schema.Struct({
  sourceId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: Schema.Literals(["file", "url", "note", "attachment"]),
  uri: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  label: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  contentHash: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  privacy: Schema.Literals(["course", "private"]),
  ...LearnMaterialFactFields,
  ...LearnMaterialFileFactFields,
});
export type LearnDraftSourceRef = typeof LearnDraftSourceRef.Type;

/** Another course a draft draws context from. Context only: it never gates the new course. */
export const LearnDraftLinkedCourse = Schema.Struct({
  course: LearnCourseRef,
  role: Schema.Literal("context"),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  sourceId: Schema.optional(LearnMaterialId),
  ...LearnMaterialFactFields,
  /** The course's title when it was linked. */
  title: Schema.optional(LearnMaterialName),
  progress: Schema.optional(LearnMaterialCourseProgress),
});
export type LearnDraftLinkedCourse = typeof LearnDraftLinkedCourse.Type;

export const LearnGenerationOutcome = Schema.Literals([
  "succeeded",
  "failed",
  "interrupted",
  "launch-failed",
]);
export type LearnGenerationOutcome = typeof LearnGenerationOutcome.Type;

export const LearnGenerationFailureReason = Schema.Literals([
  "timeout",
  "provider_unavailable",
  "auth_required",
  "invalid_course",
  "failed",
]);
export type LearnGenerationFailureReason = typeof LearnGenerationFailureReason.Type;

/** One try at writing a draft's course; `outcome` is absent while it runs. */
export const LearnGenerationAttempt = Schema.Struct({
  attemptId: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  attemptNumber: PositiveInt,
  /** The draft revision whose plan this attempt writes. */
  revision: PositiveInt,
  threadId: ThreadId,
  commandId: CommandId,
  startedAt: IsoDateTime,
  endedAt: Schema.optional(IsoDateTime),
  outcome: Schema.optional(LearnGenerationOutcome),
  failureReason: Schema.optional(LearnGenerationFailureReason),
  message: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
  /** A usage limit stopped the tutor. The attempt goes on when its chat does. */
  pausedAt: Schema.optional(IsoDateTime),
  /** Heurel gave up the attempt's chat, so nothing that happens there changes the draft. */
  closedAt: Schema.optional(IsoDateTime),
  /** The learner ended the attempt. `outcome` still says `interrupted`, for an older app. */
  stopped: Schema.optional(Schema.Literal(true)),
});
export type LearnGenerationAttempt = typeof LearnGenerationAttempt.Type;

/** `drafting` is editable; `generating` writes the course; `ready` has a loadable course. */
export const LearnDraftPhase = Schema.Literals(["drafting", "generating", "ready"]);
export type LearnDraftPhase = typeof LearnDraftPhase.Type;

export const LearnDraftDestination = Schema.Struct({
  courseUid: LearnCourseUid,
  courseId: LearnCourseId,
  projectId: ProjectId,
  workspaceRoot: LearnWorkspaceRoot,
});
export type LearnDraftDestination = typeof LearnDraftDestination.Type;

/**
 * A course being planned, kept by the server so every tab and device sees one plan. Each write
 * raises `revision`; a learner write names the revision it read and is refused when stale.
 */
export const LearnDraft = Schema.Struct({
  id: LearnDraftId,
  revision: PositiveInt,
  phase: LearnDraftPhase,
  /** Only drafts planned in a chat thread, before the wizard, have one. */
  planningThreadId: Schema.optional(ThreadId),
  title: Schema.optional(LearnDraftTitle),
  topic: Schema.optional(LearnDraftTopic),
  /**
   * What the learner typed but has not sent. Present only until the topic is sent, and never read as
   * a topic: nothing plans or generates from it.
   */
  unsentTopic: Schema.optional(LearnDraftTopic),
  /** `topic` or `unsentTopic` as typed, with a reference where the learner named an item. */
  topicText: Schema.optional(LearnDraftTopicText),
  proposal: Schema.optional(LearnDraftProposal),
  /** Where `proposal` came from; a learner edit keeps the assistant message it started from. */
  proposalBasis: Schema.optional(
    Schema.Struct({
      messageId: Schema.optional(MessageId),
      origin: Schema.Literals(["assistant", "learner"]),
    }),
  ),
  /** A tutor plan that arrived after the learner edited; the learner keeps or takes it. */
  pendingAssistantProposal: Schema.optional(
    Schema.Struct({ messageId: MessageId, proposal: LearnDraftProposal }),
  ),
  /** What the wizard collected; a course generates from it without a proposal. */
  brief: Schema.optional(LearnDraftBrief),
  wizard: Schema.optional(LearnDraftWizard),
  /** The agent the learner picked with the topic: it plans the wizard, then writes the course. */
  modelSelection: Schema.optional(ModelSelection),
  sources: Schema.Array(LearnDraftSourceRef).check(Schema.isMaxLength(100)),
  linkedCourses: Schema.Array(LearnDraftLinkedCourse).check(Schema.isMaxLength(50)),
  nextMaterialNumber: Schema.optional(PositiveInt),
  removedMaterials: Schema.optional(Schema.Array(LearnRemovedMaterial)),
  /** Claimed by the first generation attempt and reused by every retry. */
  destination: Schema.optional(LearnDraftDestination),
  frozenPlanningSummary: Schema.optional(Schema.String.check(Schema.isMaxLength(8_000))),
  lastAttempt: Schema.optional(LearnGenerationAttempt),
  archivedAt: Schema.optional(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnDraft = typeof LearnDraft.Type;

/** `Stale` carries the draft as it is now, so the client can show what changed. */
export const LearnDraftWriteResult = Schema.Union([
  Schema.TaggedStruct("Written", { draft: LearnDraft }),
  Schema.TaggedStruct("Stale", { current: LearnDraft }),
]);
export type LearnDraftWriteResult = typeof LearnDraftWriteResult.Type;

export const LearnLibraryCourseStatus = Schema.Literals(["active", "completed", "archived"]);
export type LearnLibraryCourseStatus = typeof LearnLibraryCourseStatus.Type;

/**
 * `duplicate`: another live folder holds the same course (a copy); `missing_folder`: the folder
 * is gone and was not found elsewhere; `unreadable`: the folder is there but the course won't load.
 */
export const LearnLibraryCourseIssue = Schema.Literals([
  "duplicate",
  "missing_folder",
  "unreadable",
]);
export type LearnLibraryCourseIssue = typeof LearnLibraryCourseIssue.Type;

const LearnChapterWritingEndedOutcome = Schema.Literals(["unfinished", "failed", "stopped"]);
export type LearnChapterWritingEndedOutcome = typeof LearnChapterWritingEndedOutcome.Type;

const LearnChapterWritingEnded = Schema.Struct({
  at: IsoDateTime,
  outcome: LearnChapterWritingEndedOutcome,
  message: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
});
export type LearnChapterWritingEnded = typeof LearnChapterWritingEnded.Type;

/**
 * Server-owned record of a staged chapter (or repair) write on a course. Works, paused, and
 * waiting-for-learner states come from the thread itself and are never stored here.
 */
export const LearnChapterWriting = Schema.Struct({
  /** `learnStagedStageKey` of the stage this write targets, e.g. `continue:functions,closures`. */
  stage: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  slugs: Schema.Array(LearnSlug).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  clusterTitle: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  threadId: ThreadId,
  startedBy: Schema.Literals(["learner", "heurel"]),
  startedAt: IsoDateTime,
  closedAt: Schema.optional(IsoDateTime),
  ended: Schema.optional(LearnChapterWritingEnded),
  /** Present only while a moved course's old writing chat is still closing. */
  moved: Schema.optional(Schema.Literal(true)),
});
export type LearnChapterWriting = typeof LearnChapterWriting.Type;

/** One course on Library Home. Two copies of a course share `courseUid`: key rows by `workspaceRoot`. */
export const LearnLibraryCourse = Schema.Struct({
  courseUid: LearnCourseUid,
  courseId: LearnCourseId,
  courseIdSource: LearnCourseIdSource,
  projectId: Schema.optional(ProjectId),
  workspaceRoot: Schema.String,
  title: Schema.String,
  goal: Schema.optional(Schema.String),
  edition: PositiveInt,
  status: LearnLibraryCourseStatus,
  progress: Schema.Struct({ mastered: NonNegativeInt, total: NonNegativeInt }),
  nextNodeSlug: Schema.optional(LearnSlug),
  nextNodeTitle: Schema.optional(Schema.String),
  activeNodeSlug: Schema.optional(LearnSlug),
  activeNodeTitle: Schema.optional(Schema.String),
  lastActiveAt: Schema.optional(IsoDateTime),
  introSeenAt: Schema.optional(IsoDateTime),
  planningThreadId: Schema.optional(ThreadId),
  tutorThreadId: Schema.optional(ThreadId),
  authoringThreadIds: Schema.Array(ThreadId),
  archivedAt: Schema.optional(IsoDateTime),
  issue: Schema.optional(LearnLibraryCourseIssue),
  /** While set, `progress` says nothing about what the learner has done. The course opens. */
  resultsIssue: Schema.optional(LearnResultsIssue),
  /** Active or recently ended server-owned chapter write, when not a copy or moved course. */
  writing: Schema.optional(LearnChapterWriting),
  /** `learn.deleteCourse` would accept this row: Learn made its folder, or the folder is gone. */
  canDelete: Schema.optional(Schema.Boolean),
});
export type LearnLibraryCourse = typeof LearnLibraryCourse.Type;

/** The lesson Library Home offers to resume: the most recently active course that is not archived. */
export const LearnLibraryResumeTarget = Schema.Struct({
  courseUid: LearnCourseUid,
  courseId: LearnCourseId,
  projectId: Schema.optional(ProjectId),
  workspaceRoot: Schema.String,
  courseTitle: Schema.String,
  nodeSlug: LearnSlug,
  nodeTitle: Schema.optional(Schema.String),
  handoffSummary: Schema.optional(Schema.String),
  lastActiveAt: IsoDateTime,
});
export type LearnLibraryResumeTarget = typeof LearnLibraryResumeTarget.Type;

/** One item on the learner's shelves: a draft's id, or a course's `courseUid`. */
export const LearnShelfKey = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
export type LearnShelfKey = typeof LearnShelfKey.Type;

/**
 * How the learner arranged their library. Drafts and courses share one `order`; only the relative
 * order of keys in the same section matters, and an item missing from it is newer than the rest.
 */
export const LearnShelf = Schema.Struct({
  pinned: Schema.Array(LearnShelfKey),
  order: Schema.Array(LearnShelfKey),
});
export type LearnShelf = typeof LearnShelf.Type;

/** `drafts` leaves out drafts whose course is ready, which `courses` already lists. */
export const LearnLibrarySnapshot = Schema.Struct({
  courses: Schema.Array(LearnLibraryCourse),
  drafts: Schema.Array(LearnDraft),
  resume: Schema.optional(LearnLibraryResumeTarget),
  shelf: Schema.optional(LearnShelf),
});
export type LearnLibrarySnapshot = typeof LearnLibrarySnapshot.Type;

export const LearnListLibraryInput = Schema.Struct({});
export type LearnListLibraryInput = typeof LearnListLibraryInput.Type;

/** What the learner showed for one lesson. Its own result, whether or not the lesson is locked now. */
const LearnKnowledgeState = Schema.Literals([
  /** The course's results cannot be read. */
  "unknown",
  /** Passed alone, and the check changed since. */
  "changed",
  "tested-out",
  "alone",
  "with-help",
  /** An article that was read. Reading never proves anything. */
  "read",
  "none",
]);

export const LearnKnowledgeLesson = Schema.Struct({
  slug: LearnSlug,
  lessonId: Schema.optional(LearnLessonId),
  title: Schema.String,
  cluster: Schema.optional(LearnSlug),
  kind: LearnNodeKind,
  role: Schema.optional(LearnNodeRole),
  /** False while the lesson is only planned. */
  written: Schema.Boolean,
  hasCheck: Schema.Boolean,
  state: LearnKnowledgeState,
  /** The practice lesson that proved this article. */
  shownIn: Schema.optional(LearnSlug),
});
export type LearnKnowledgeLesson = typeof LearnKnowledgeLesson.Type;

/** A course as the map of all courses shows it: titles and results, never a lesson's text. */
export const LearnKnowledgeCourse = Schema.Struct({
  courseUid: LearnCourseUid,
  courseId: LearnCourseId,
  title: Schema.String,
  workspaceRoot: Schema.String,
  /** A course that is not available keeps its last picture. */
  source: Schema.Literals(["available", "missing", "unreadable"]),
  isArchived: Schema.Boolean,
  createdAt: IsoDateTime,
  /** When Heurel last read the course. Missing when nothing was ever saved of it. */
  readAt: Schema.optional(IsoDateTime),
  chapters: Schema.Array(
    Schema.Struct({ id: LearnCluster.fields.id, title: LearnCluster.fields.title }),
  ),
  /** In course order, without the lessons that the learner split off. */
  lessons: Schema.Array(LearnKnowledgeLesson),
});
export type LearnKnowledgeCourse = typeof LearnKnowledgeCourse.Type;

const LearnLandPlaceFields = {
  /** The island's middle, in map pixels at 100% zoom. */
  x: Schema.Finite,
  y: Schema.Finite,
  /** Which of the map's colors it has. */
  color: NonNegativeInt,
};

/** An island without words. Lessons are numbers: their position in the course's lesson list. */
const LearnIslandFields = {
  /** Changes with the lesson list, so that a number is never used with another list. */
  listKey: NonNegativeInt,
  /** For each lesson x, then y, in hundredths of a map unit. */
  places: Schema.Array(Schema.Int),
  /** For each lesson the number of its chapter. */
  chapterOf: Schema.Array(NonNegativeInt),
  main: Schema.Array(NonNegativeInt),
  /** Pairs: the lesson that comes first, then the one that needs it. */
  links: Schema.Array(NonNegativeInt),
  written: NonNegativeInt,
};

export const LearnLandCourse = Schema.Struct({
  courseUid: LearnCourseUid,
  title: Schema.String,
  source: LearnKnowledgeCourse.fields.source,
  isArchived: Schema.Boolean,
  ...LearnLandPlaceFields,
  /** Missing until Heurel could read the course once. */
  island: Schema.optional(
    Schema.Struct({
      ...LearnIslandFields,
      done: Schema.Array(NonNegativeInt),
      next: Schema.optional(NonNegativeInt),
      reviews: Schema.Array(Schema.Struct({ lesson: NonNegativeInt, dueAt: IsoDateTime })),
      mistakes: Schema.Array(NonNegativeInt),
    }),
  ),
});
export type LearnLandCourse = typeof LearnLandCourse.Type;

export const LearnLandDraft = Schema.Struct({
  draftId: LearnDraftId,
  ...LearnLandPlaceFields,
  /** What the tutor has laid out so far. */
  island: Schema.optional(Schema.Struct(LearnIslandFields)),
});
export type LearnLandDraft = typeof LearnLandDraft.Type;

/** Not live answers at once from what was saved last; live reads every course first. */
export const LearnGetLandInput = Schema.Struct({ live: Schema.Boolean });
export type LearnGetLandInput = typeof LearnGetLandInput.Type;

/** The map of all courses. Copies are left out: only the library lists them. */
export const LearnLand = Schema.Struct({
  courses: Schema.Array(LearnLandCourse),
  drafts: Schema.Array(LearnLandDraft),
  /** Ideas that courses share, and pairs of lessons that may be the same idea. */
  ideas: NonNegativeInt,
  suggestions: NonNegativeInt,
  /** Where the next course will stand. */
  next: Schema.Struct(LearnLandPlaceFields),
});
export type LearnLand = typeof LearnLand.Type;

const MAX_IDEA_LESSONS = 1_000;

/** Names a lesson. The id finds it after a rename; a lesson can be without one. */
export const LearnIdeaLessonRef = Schema.Struct({
  courseUid: LearnCourseUid,
  lessonId: Schema.optional(LearnLessonId),
  slug: LearnSlug,
});
export type LearnIdeaLessonRef = typeof LearnIdeaLessonRef.Type;

const LearnIdeaLessonRefs = Schema.Array(LearnIdeaLessonRef).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_IDEA_LESSONS),
);

export const LearnIdeaLesson = Schema.Struct({
  ...LearnIdeaLessonRef.fields,
  title: Schema.String,
  /** "gone" is no longer in its course. "unknown" means that nothing of the course is saved now. */
  status: Schema.Literals(["here", "gone", "unknown"]),
});
export type LearnIdeaLesson = typeof LearnIdeaLesson.Type;

/** Lessons of different courses that the learner called the same idea. Each keeps its own result. */
const LearnIdea = Schema.Struct({ id: Schema.String, lessons: Schema.Array(LearnIdeaLesson) });

/** `lesson` may be the same idea as the others, which are one lesson or a whole idea. */
export const LearnIdeaSuggestion = Schema.Struct({
  lesson: LearnIdeaLesson,
  others: Schema.Array(LearnIdeaLesson),
});
export type LearnIdeaSuggestion = typeof LearnIdeaSuggestion.Type;

/** Not live answers from what was saved last; live reads every course first. */
export const LearnGetKnowledgeInput = Schema.Struct({ live: Schema.Boolean });
export type LearnGetKnowledgeInput = typeof LearnGetKnowledgeInput.Type;

export const LearnKnowledge = Schema.Struct({
  /** The oldest course first, so a course keeps its place. */
  courses: Schema.Array(LearnKnowledgeCourse),
  ideas: Schema.Array(LearnIdea),
  /** At most one for a title, and first those with a lesson that was passed alone. */
  suggestions: Schema.Array(LearnIdeaSuggestion),
  /** The learner's ideas could not be read; when possible, the file was set aside. */
  areIdeasDamaged: Schema.optional(Schema.Boolean),
});
export type LearnKnowledge = typeof LearnKnowledge.Type;

export const LearnJoinIdeasInput = Schema.Struct({
  /** Every lesson of the new idea, as the learner saw it, with those already joined. */
  lessons: Schema.Array(LearnIdeaLessonRef).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(MAX_IDEA_LESSONS),
  ),
  /** After the learner was told that they kept some of these apart. */
  evenIfKeptApart: Schema.optional(Schema.Boolean),
});
export type LearnJoinIdeasInput = typeof LearnJoinIdeasInput.Type;

export const LearnKeepIdeasApartInput = Schema.Struct({
  lesson: LearnIdeaLessonRef,
  others: LearnIdeaLessonRefs,
});
export type LearnKeepIdeasApartInput = typeof LearnKeepIdeasApartInput.Type;

export const LearnSeparateIdeaInput = Schema.Struct({
  lesson: LearnIdeaLessonRef,
  /** Every lesson of the idea, as the learner saw it, with this one. */
  lessons: LearnIdeaLessonRefs,
});
export type LearnSeparateIdeaInput = typeof LearnSeparateIdeaInput.Type;

/** Only "saved" changed something, or found it so already. */
export const LearnIdeaChange = Schema.Struct({
  outcome: Schema.Literals([
    "saved",
    /** The ideas are not as the learner saw them, so they must look again. */
    "changed",
    /** The learner said before that two of these are not the same. */
    "kept-apart",
    /** An idea has one lesson of a course at most. */
    "one-per-course",
  ]),
});
export type LearnIdeaChange = typeof LearnIdeaChange.Type;

const LearnKnownIdeaLesson = Schema.Struct({
  ...LearnIdeaLesson.fields,
  courseTitle: Schema.String,
});

/** The article that the learner opened. A copy of a course shares its uid, so the folder counts too. */
export const LearnGetKnownIdeasInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
  courseUid: LearnCourseUid,
});
export type LearnGetKnownIdeasInput = typeof LearnGetKnownIdeasInput.Type;

/** Every choice question of a chapter's check-in, for an idea that the learner showed elsewhere. */
export const LearnKnownIdeaCheck = Schema.TaggedStruct("Check", {
  /** Passed alone in another course. */
  source: LearnKnownIdeaLesson,
  /** The practice lesson that proves it, when the source is an article. */
  shownInTitle: Schema.optional(Schema.String),
  articleTitle: Schema.String,
  checkInTitle: Schema.String,
  /** False while the check-in is locked: it then still comes later. */
  checkInCounts: Schema.Boolean,
  sampleRevision: LearnAssessmentRevision,
  questions: Schema.Array(LearnPretestQuestion),
});
export type LearnKnownIdeaCheck = typeof LearnKnownIdeaCheck.Type;

export const LearnGetKnownIdeasResult = Schema.Struct({
  /** Missing when there is nothing to offer for this article. */
  offer: Schema.optional(
    Schema.Union([
      LearnKnownIdeaCheck,
      /** Not joined yet. The answer is `learn.joinIdeas` or `learn.keepApart` with all of these. */
      Schema.TaggedStruct("Ask", {
        lesson: LearnKnownIdeaLesson,
        others: Schema.Array(LearnKnownIdeaLesson),
      }),
    ]),
  ),
});
export type LearnGetKnownIdeasResult = typeof LearnGetKnownIdeasResult.Type;

export const LearnSubmitKnownIdeasInput = Schema.Struct({
  ...LearnGetKnownIdeasInput.fields,
  source: LearnIdeaLessonRef,
  sampleRevision: LearnAssessmentRevision,
  answers: Schema.Array(LearnPretestAnswer).check(Schema.isMaxLength(200)),
  unassisted: Schema.Boolean,
});
export type LearnSubmitKnownIdeasInput = typeof LearnSubmitKnownIdeasInput.Type;

/** Only "Passed" saved something. */
export const LearnSubmitKnownIdeasResult = Schema.Union([
  Schema.TaggedStruct("Passed", { checkInCounted: Schema.Boolean, tree: LearnTreeSnapshot }),
  Schema.TaggedStruct("Failed", {}),
  /** The offer is not what the learner saw any more, so they must look again. */
  Schema.TaggedStruct("Changed", {}),
  /** The other course cannot be read now. */
  Schema.TaggedStruct("SourceUnavailable", {}),
]);
export type LearnSubmitKnownIdeasResult = typeof LearnSubmitKnownIdeasResult.Type;

export const LearnGetDraftInput = Schema.Struct({
  draftId: Schema.optional(LearnDraftId),
  planningThreadId: Schema.optional(ThreadId),
}).check(
  Schema.makeFilter(
    (input) =>
      input.draftId !== undefined ||
      input.planningThreadId !== undefined ||
      "Name the draft by draftId or planningThreadId.",
  ),
);
export type LearnGetDraftInput = typeof LearnGetDraftInput.Type;

export const LearnSubscribeDraftsInput = Schema.Struct({});
export type LearnSubscribeDraftsInput = typeof LearnSubscribeDraftsInput.Type;

/** `Snapshot` comes first on every subscription, then one event per change. */
export const LearnDraftStreamEvent = Schema.Union([
  Schema.TaggedStruct("Snapshot", { drafts: Schema.Array(LearnDraft) }),
  Schema.TaggedStruct("Upsert", { draft: LearnDraft }),
  Schema.TaggedStruct("Removed", { draftId: LearnDraftId }),
]);
export type LearnDraftStreamEvent = typeof LearnDraftStreamEvent.Type;

/**
 * Idempotent on `draftId` (client-minted for wizard drafts), else on a legacy `planningThreadId`:
 * a second call returns the draft the first made. `brief` counts as the learner's own words.
 */
export const LearnEnsureDraftInput = Schema.Struct({
  draftId: Schema.optional(LearnDraftId),
  planningThreadId: Schema.optional(ThreadId),
  title: Schema.optional(LearnDraftTitle),
  topic: Schema.optional(LearnDraftTopic),
  /** Saves typed text as an unsent draft; ignored beside a `topic`. */
  unsentTopic: Schema.optional(LearnDraftTopic),
  topicText: Schema.optional(LearnDraftTopicText),
  brief: Schema.optional(LearnDraftBriefPatch),
  proposal: Schema.optional(LearnDraftProposal),
  modelSelection: Schema.optional(ModelSelection),
}).check(
  Schema.makeFilter(
    (input) =>
      input.draftId !== undefined ||
      input.planningThreadId !== undefined ||
      "Name the draft by draftId or planningThreadId.",
  ),
);
export type LearnEnsureDraftInput = typeof LearnEnsureDraftInput.Type;

/** A learner edit; a `proposal` here becomes the learner's own plan. */
export const LearnUpdateDraftInput = Schema.Struct({
  draftId: LearnDraftId,
  expectedRevision: PositiveInt,
  title: Schema.optional(LearnDraftTitle),
  topic: Schema.optional(LearnDraftTopic),
  /** Newer typed text for an unsent draft; ignored once the draft was sent. */
  unsentTopic: Schema.optional(LearnDraftTopic),
  /** Belongs to the `topic` or `unsentTopic` beside it. Without it the draft keeps none. */
  topicText: Schema.optional(LearnDraftTopicText),
  /** The learner emptied an unsent draft's text; ignored once the draft was sent. */
  clearUnsentTopic: Schema.optional(Schema.Boolean),
  proposal: Schema.optional(LearnDraftProposal),
  acceptPendingProposal: Schema.optional(Schema.Boolean),
  discardPendingProposal: Schema.optional(Schema.Boolean),
  /** Merged into the draft's brief; list fields replace, other fields left out are kept. */
  brief: Schema.optional(LearnDraftBriefPatch),
  /** Replies to `draft.wizard` steps, kept verbatim; `outcome` and `background` steps also fill the brief. */
  wizardAnswers: Schema.optional(
    Schema.Array(LearnDraftWizardAnswer).check(Schema.isMaxLength(LEARN_WIZARD_MAX_STEPS)),
  ),
  modelSelection: Schema.optional(ModelSelection),
}).check(
  Schema.makeFilter(
    (input) =>
      input.acceptPendingProposal !== true ||
      input.discardPendingProposal !== true ||
      "Accept or discard the pending proposal, not both.",
  ),
);
export type LearnUpdateDraftInput = typeof LearnUpdateDraftInput.Type;

/**
 * Generates the wizard's questions from the learner's topic and keeps what the topic already said
 * in the brief. A slow, unavailable, or confused provider yields fallback questions, never an error.
 */
export const LearnPlanDraftWizardInput = Schema.Struct({
  draftId: LearnDraftId,
  topic: LearnDraftTopic,
  modelSelection: Schema.optional(ModelSelection),
});
export type LearnPlanDraftWizardInput = typeof LearnPlanDraftWizardInput.Type;

/** Starts, or on a failed draft retries, writing the course; repeat calls return the running attempt. */
export const LearnGenerateDraftInput = Schema.Struct({
  draftId: LearnDraftId,
  expectedRevision: PositiveInt,
  modelSelection: Schema.optional(ModelSelection),
});
export type LearnGenerateDraftInput = typeof LearnGenerateDraftInput.Type;

export const LearnSetDraftArchivedInput = Schema.Struct({
  draftId: LearnDraftId,
  archived: Schema.Boolean,
});
export type LearnSetDraftArchivedInput = typeof LearnSetDraftArchivedInput.Type;

/** Ends the attempt that is being written or paused. The plan and the written lessons stay. */
export const LearnStopGenerationInput = Schema.Struct({
  draftId: LearnDraftId,
  attemptId: LearnGenerationAttempt.fields.attemptId,
});
export type LearnStopGenerationInput = typeof LearnStopGenerationInput.Type;

/** Why an automatic next chapter is currently waiting on the server before starting. */
const LearnAutoWriteWaiting = Schema.Union([
  Schema.Literal("tutor-busy"),
  Schema.Literal("other-course"),
  Schema.Struct({ limitUntil: Schema.NullOr(IsoDateTime) }),
]);
export type LearnAutoWriteWaiting = typeof LearnAutoWriteWaiting.Type;

/** One course's live chapter-writing record in `learn.subscribeWriting`. */
const LearnCourseWritingEntry = Schema.Struct({
  courseUid: LearnCourseUid,
  workspaceRoot: Schema.String,
  writing: LearnChapterWriting,
});
export type LearnCourseWritingEntry = typeof LearnCourseWritingEntry.Type;

/** One course waiting in memory for an automatic next chapter on `learn.subscribeWriting`. */
const LearnCourseAutoWriteEntry = Schema.Struct({
  courseUid: LearnCourseUid,
  workspaceRoot: Schema.String,
  autoWrite: LearnAutoWriteWaiting,
});
export type LearnCourseAutoWriteEntry = typeof LearnCourseAutoWriteEntry.Type;

export const LearnSubscribeWritingInput = Schema.Struct({
  /** Opt in to automatic next-chapter waiting events (`AutoWriteUpsert` / `AutoWriteRemoved`). */
  includeAutoWrite: Schema.optional(Schema.Boolean),
});
export type LearnSubscribeWritingInput = typeof LearnSubscribeWritingInput.Type;

/** `Snapshot` comes first on every subscription, then one event per change. */
export const LearnWritingStreamEvent = Schema.Union([
  Schema.TaggedStruct("Snapshot", {
    courses: Schema.Array(LearnCourseWritingEntry),
    autoWrite: Schema.optional(Schema.Array(LearnCourseAutoWriteEntry)),
  }),
  Schema.TaggedStruct("Upsert", { course: LearnCourseWritingEntry }),
  Schema.TaggedStruct("Removed", { courseUid: LearnCourseUid, workspaceRoot: Schema.String }),
  Schema.TaggedStruct("AutoWriteUpsert", { course: LearnCourseAutoWriteEntry }),
  Schema.TaggedStruct("AutoWriteRemoved", {
    courseUid: LearnCourseUid,
    workspaceRoot: Schema.String,
  }),
]);
export type LearnWritingStreamEvent = typeof LearnWritingStreamEvent.Type;

/** Starts writing the next staged chapter or repair; repeat clicks return the running writer. */
export const LearnWriteNextChapterInput = Schema.Struct({
  workspaceRoot: LearnWorkspaceRoot,
  courseUid: LearnCourseUid,
  stage: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
});
export type LearnWriteNextChapterInput = typeof LearnWriteNextChapterInput.Type;

/** `Stale` means the course's next stage changed since the client read it, so nothing started. */
export const LearnWriteNextChapterResult = Schema.Union([
  Schema.TaggedStruct("Started", { writing: LearnChapterWriting }),
  Schema.TaggedStruct("Stale", {
    nextStage: Schema.optional(TrimmedNonEmptyString),
    writing: Schema.optional(LearnChapterWriting),
  }),
]);
export type LearnWriteNextChapterResult = typeof LearnWriteNextChapterResult.Type;

/** Stops the course's open chapter writer; one that just finished stays ready. */
export const LearnStopChapterInput = Schema.Struct({
  workspaceRoot: LearnWorkspaceRoot,
  courseUid: LearnCourseUid,
});
export type LearnStopChapterInput = typeof LearnStopChapterInput.Type;

export const LearnStopChapterResult = Schema.Struct({
  writing: Schema.optional(LearnChapterWriting),
});
export type LearnStopChapterResult = typeof LearnStopChapterResult.Type;

export const LearnDeleteDraftInput = Schema.Struct({
  draftId: LearnDraftId,
  /** Also removes the course folder a failed attempt left, when no ready course lives there. */
  removePartialFolder: Schema.optional(Schema.Boolean),
  /**
   * Deletes the draft only when nothing was sent and no material is attached, which another window
   * may have done. An unsent draft with material stays, without its text.
   */
  onlyIfEmpty: Schema.optional(Schema.Boolean),
});
export type LearnDeleteDraftInput = typeof LearnDeleteDraftInput.Type;

export const LearnSetCourseArchivedInput = Schema.Struct({
  courseUid: LearnCourseUid,
  archived: Schema.Boolean,
});
export type LearnSetCourseArchivedInput = typeof LearnSetCourseArchivedInput.Type;

/** The learner opened a course: saves where they are, so Library Home can offer to resume it. */
export const LearnRecordCourseOpenedInput = Schema.Struct({
  workspaceRoot: LearnWorkspaceRoot,
  courseUid: Schema.optional(LearnCourseUid),
  nodeSlug: Schema.optional(LearnSlug),
  /** The learner has seen the course. Without a `nodeSlug` it leaves the resume lesson alone. */
  introSeen: Schema.optional(Schema.Boolean),
  tutorThreadId: Schema.optional(ThreadId),
});
export type LearnRecordCourseOpenedInput = typeof LearnRecordCourseOpenedInput.Type;

/** Gives the copy at `workspaceRoot` its own identity, keeping its progress. */
export const LearnSeparateDuplicateCourseInput = Schema.Struct({
  workspaceRoot: LearnWorkspaceRoot,
  courseUid: LearnCourseUid,
});
export type LearnSeparateDuplicateCourseInput = typeof LearnSeparateDuplicateCourseInput.Type;

/**
 * `Arrange` names one section's items in their new order and leaves every other item's relative
 * order alone, so two devices arranging different sections never undo each other.
 */
export const LearnUpdateShelfInput = Schema.Union([
  Schema.TaggedStruct("Pin", { key: LearnShelfKey, pinned: Schema.Boolean }),
  Schema.TaggedStruct("Arrange", {
    keys: Schema.Array(LearnShelfKey).check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
  }),
]);
export type LearnUpdateShelfInput = typeof LearnUpdateShelfInput.Type;

/** Renames the course itself, so its map and lessons show the new name too. */
export const LearnRenameCourseInput = Schema.Struct({
  courseUid: LearnCourseUid,
  title: LearnDraftTitle,
});
export type LearnRenameCourseInput = typeof LearnRenameCourseInput.Type;

/** Removes a course, its folder and its progress; refused unless the row says `canDelete`. */
export const LearnDeleteCourseInput = Schema.Struct({ courseUid: LearnCourseUid });
export type LearnDeleteCourseInput = typeof LearnDeleteCourseInput.Type;

/** Has a model name a draft or course again from what it is about, and saves the new name. */
export const LearnRegenerateTitleInput = Schema.Union([
  Schema.TaggedStruct("Draft", { draftId: LearnDraftId }),
  Schema.TaggedStruct("Course", { courseUid: LearnCourseUid }),
]);
export type LearnRegenerateTitleInput = typeof LearnRegenerateTitleInput.Type;

export const LearnRegenerateTitleResult = Schema.Struct({ title: LearnDraftTitle });
export type LearnRegenerateTitleResult = typeof LearnRegenerateTitleResult.Type;

export const LEARN_LEARNER_PROFILE_FIELD_MAX_CHARS = 1_000;

const LearnLearnerProfileField = Schema.String.check(
  Schema.isMaxLength(LEARN_LEARNER_PROFILE_FIELD_MAX_CHARS),
);

/** Private learner profile stored in `<stateDir>/learn-state/profile.json`, never in Git. */
export const LearnLearnerProfile = Schema.Struct({
  version: Schema.Literal(1),
  updatedAt: IsoDateTime,
  background: LearnLearnerProfileField,
  learningStyle: LearnLearnerProfileField,
  goals: LearnLearnerProfileField,
  includeInAi: Schema.Boolean,
});
export type LearnLearnerProfile = typeof LearnLearnerProfile.Type;

export const LearnUpdateProfileInput = Schema.Struct({
  background: LearnLearnerProfileField,
  learningStyle: LearnLearnerProfileField,
  goals: LearnLearnerProfileField,
  includeInAi: Schema.Boolean,
});
export type LearnUpdateProfileInput = typeof LearnUpdateProfileInput.Type;

export const LearnProfileProblem = Schema.Literals(["likely-secret"]);
export type LearnProfileProblem = typeof LearnProfileProblem.Type;

export const LEARN_PRACTICE_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024;
export const LEARN_PRACTICE_SNAPSHOT_QUESTION_MAX_CHARS = 300;
const LEARN_PRACTICE_SNAPSHOT_MAX_BASE64_CHARS =
  Math.ceil(LEARN_PRACTICE_SNAPSHOT_MAX_BYTES / 3) * 4;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function decodedBase64ByteLength(encoded: string): number {
  if (encoded.length === 0 || encoded.length % 4 !== 0 || !BASE64_PATTERN.test(encoded)) {
    return -1;
  }
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return (encoded.length / 4) * 3 - padding;
}

export const LearnPracticeSnapshotMimeType = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
export type LearnPracticeSnapshotMimeType = typeof LearnPracticeSnapshotMimeType.Type;

export const LearnPracticeSnapshotVerdict = Schema.Literals(["pass", "not_yet", "unclear"]);
export type LearnPracticeSnapshotVerdict = typeof LearnPracticeSnapshotVerdict.Type;

/** Input to `learn.reviewPracticeSnapshot`: one in-memory screenshot from the learner-only practice tab. */
export const LearnReviewPracticeSnapshotInput = Schema.Struct({
  ...LearnWorkspaceFields,
  ...LearnLessonFields,
  imageBase64: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(LEARN_PRACTICE_SNAPSHOT_MAX_BASE64_CHARS),
    Schema.makeFilter((value) => {
      const bytes = decodedBase64ByteLength(value);
      return (
        (bytes > 0 && bytes <= LEARN_PRACTICE_SNAPSHOT_MAX_BYTES) ||
        `Screenshot must be valid base64 and at most ${LEARN_PRACTICE_SNAPSHOT_MAX_BYTES} bytes.`
      );
    }),
  ),
  mimeType: LearnPracticeSnapshotMimeType,
  learnerQuestion: Schema.optional(
    TrimmedString.check(
      Schema.isMaxLength(LEARN_PRACTICE_SNAPSHOT_QUESTION_MAX_CHARS),
      Schema.isPattern(/^[^\r\n\u2028\u2029]*$/),
    ),
  ),
  /** When true, also records a Silver-capped `agent` verdict (or `inconclusive` if unclear). */
  recordAsCheck: Schema.optional(Schema.Boolean),
  /** The learner's selected tutor model; never silently substituted with another provider. */
  modelSelection: Schema.optional(ModelSelection),
});
export type LearnReviewPracticeSnapshotInput = typeof LearnReviewPracticeSnapshotInput.Type;

/** Result of `learn.reviewPracticeSnapshot`: an ephemeral hint and optional Silver-capped check update. */
export const LearnReviewPracticeSnapshotResult = Schema.Struct({
  hint: TrimmedNonEmptyString,
  verdict: Schema.optional(LearnPracticeSnapshotVerdict),
  recordedCheck: Schema.optional(Schema.Boolean),
  node: Schema.optional(LearnNodeDocument),
});
export type LearnReviewPracticeSnapshotResult = typeof LearnReviewPracticeSnapshotResult.Type;

/** A follow-up belongs to its thread until it has this many answers; then the tutor chat takes over. */
export const LEARN_MARGIN_MAX_TURNS = 5;
export const LEARN_MARGIN_QUESTION_MAX_CHARS = 1_000;
export const LEARN_NOTE_MAX_CHARS = 4_000;

export const LearnMarginTurn = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(LEARN_MARGIN_QUESTION_MAX_CHARS)),
  answer: TrimmedNonEmptyString.check(Schema.isMaxLength(8_000)),
  createdAt: IsoDateTime,
});
export type LearnMarginTurn = typeof LearnMarginTurn.Type;

const LearnSimplificationId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const LearnNoteId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

const LearnNoteFields = {
  id: LearnNoteId,
  courseId: LearnCourseId,
  lessonId: Schema.optional(LearnLessonId),
  /** Never in the course folder, which a tutor can read. */
  isPrivate: Schema.Boolean,
  /** The lesson no longer has the text that this note is about. */
  orphaned: Schema.optional(Schema.Boolean),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
};

/** The simplified text the learner was reading. The note's anchor still names the original text. */
export const LearnSimplifiedQuote = Schema.Struct({
  simplificationId: LearnSimplificationId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  /** Where `text` was in the simplified text, which can hold the same words more than once. */
  start: NonNegativeInt,
});
export type LearnSimplifiedQuote = typeof LearnSimplifiedQuote.Type;

/** Questions about one passage, answered beside it. */
export const LearnMarginQaNote = Schema.Struct({
  ...LearnNoteFields,
  kind: Schema.Literal("margin-qa"),
  nodeSlug: LearnSlug,
  anchor: LearnSelectionAnchor,
  simplified: Schema.optional(LearnSimplifiedQuote),
  turns: Schema.Array(LearnMarginTurn).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(LEARN_MARGIN_MAX_TURNS),
  ),
});
export type LearnMarginQaNote = typeof LearnMarginQaNote.Type;

/** The learner's own words, about a passage, a lesson, or the whole course. */
export const LearnManualNote = Schema.Struct({
  ...LearnNoteFields,
  kind: Schema.Literal("note"),
  nodeSlug: Schema.optional(LearnSlug),
  anchor: Schema.optional(LearnSelectionAnchor),
  simplified: Schema.optional(LearnSimplifiedQuote),
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(LEARN_NOTE_MAX_CHARS)),
});
export type LearnManualNote = typeof LearnManualNote.Type;

/** A note that can stand beside a lesson. */
export const LearnLessonNote = Schema.Union([LearnMarginQaNote, LearnManualNote]);
export type LearnLessonNote = typeof LearnLessonNote.Type;

/** A journal entry as the Notebook shows it. A shared one stays in `.heurel-learn/journal.md`. */
export const LearnJournalNote = Schema.Struct({
  ...LearnNoteFields,
  kind: Schema.Literal("journal"),
  entryKind: LearnJournalEntryKind,
  nodeSlug: Schema.optional(LearnSlug),
  body: LearnJournalEntry.fields.text,
});
export type LearnJournalNote = typeof LearnJournalNote.Type;

export const LearnNoteRecord = Schema.Union([LearnMarginQaNote, LearnManualNote, LearnJournalNote]);
export type LearnNoteRecord = typeof LearnNoteRecord.Type;

const LearnNoteRefFields = { ...LearnWorkspaceFields, noteId: LearnNoteId };

export const LearnListNotesInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** Only this lesson's notes. */
  nodeSlug: Schema.optional(LearnSlug),
});
export type LearnListNotesInput = typeof LearnListNotesInput.Type;

export const LearnGetNotebookInput = Schema.Struct(LearnWorkspaceFields);
export type LearnGetNotebookInput = typeof LearnGetNotebookInput.Type;

export const LearnNotebook = Schema.Struct({
  courseId: LearnCourseId,
  courseTitle: Schema.String,
  /** Every note of the course in reading order. */
  items: Schema.Array(LearnNoteRecord),
  /** Text that the learner made private is still in the course folder, because cleaning up failed. */
  isMoveUnfinished: Schema.optional(Schema.Boolean),
});
export type LearnNotebook = typeof LearnNotebook.Type;

export const LEARN_NOTES_COURSE_MAX_NOTES = 50;

/** Copies notes into the material of a new draft. The notes themselves stay as they are. */
export const LearnCreateDraftFromNotesInput = Schema.Struct({
  ...LearnWorkspaceFields,
  noteIds: Schema.Array(LearnNoteId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(LEARN_NOTES_COURSE_MAX_NOTES),
  ),
  /**
   * The private notes that the learner agreed to give to the model. Any other private one
   * refuses the request, because it became private after they saw the list.
   */
  privateNoteIds: Schema.Array(LearnNoteId).check(Schema.isMaxLength(LEARN_NOTES_COURSE_MAX_NOTES)),
  /** What the learner finds typed in the new draft, and the name of its notes, in their language. */
  topic: LearnDraftTopic,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(190)),
});
export type LearnCreateDraftFromNotesInput = typeof LearnCreateDraftFromNotesInput.Type;

export const LearnAskMarginQuestionInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  lessonId: Schema.optional(LearnLessonId),
  /** Asks on in this thread, which keeps its own passage and privacy. */
  noteId: Schema.optional(LearnNoteId),
  anchor: LearnSelectionAnchor,
  simplified: Schema.optional(LearnSimplifiedQuote),
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(LEARN_MARGIN_QUESTION_MAX_CHARS)),
  /** What the learner saw. A thread that has another privacy by now refuses the question. */
  isPrivate: Schema.optional(Schema.Boolean),
  modelSelection: ModelSelection,
});
export type LearnAskMarginQuestionInput = typeof LearnAskMarginQuestionInput.Type;

export const LearnCreateNoteInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: Schema.optional(LearnSlug),
  lessonId: Schema.optional(LearnLessonId),
  anchor: Schema.optional(LearnSelectionAnchor),
  simplified: Schema.optional(LearnSimplifiedQuote),
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(LEARN_NOTE_MAX_CHARS)),
  isPrivate: Schema.Boolean,
});
export type LearnCreateNoteInput = typeof LearnCreateNoteInput.Type;

export const LearnUpdateNoteInput = Schema.Struct({
  ...LearnNoteRefFields,
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(LEARN_NOTE_MAX_CHARS)),
  /** What the learner saw. A note that has another privacy by now refuses the text. */
  isPrivate: Schema.Boolean,
});
export type LearnUpdateNoteInput = typeof LearnUpdateNoteInput.Type;

export const LearnSetNotePrivacyInput = Schema.Struct({
  ...LearnNoteRefFields,
  isPrivate: Schema.Boolean,
});
export type LearnSetNotePrivacyInput = typeof LearnSetNotePrivacyInput.Type;

export const LearnReanchorNoteInput = Schema.Struct({
  ...LearnNoteRefFields,
  anchor: LearnSelectionAnchor,
});
export type LearnReanchorNoteInput = typeof LearnReanchorNoteInput.Type;

export const LearnDeleteNoteInput = Schema.Struct(LearnNoteRefFields);
export type LearnDeleteNoteInput = typeof LearnDeleteNoteInput.Type;

export const LearnSimplifyScope = Schema.Literals(["sentence", "paragraph", "section"]);
export type LearnSimplifyScope = typeof LearnSimplifyScope.Type;

export const LearnHardTerm = Schema.Struct({
  term: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  definition: TrimmedNonEmptyString.check(Schema.isMaxLength(280)),
});
export type LearnHardTerm = typeof LearnHardTerm.Type;

/** A simpler version of one part of a lesson, shown in place of it. `course/` keeps the original. */
export const LearnSimplification = Schema.Struct({
  id: LearnSimplificationId,
  courseId: LearnCourseId,
  lessonId: Schema.optional(LearnLessonId),
  nodeSlug: LearnSlug,
  scope: LearnSimplifyScope,
  anchor: LearnSelectionAnchor,
  simplifiedMarkdown: LearnMarkdown,
  hardTerms: Schema.Array(LearnHardTerm).check(Schema.isMaxLength(5)),
  /** False while the learner reads the original. */
  active: Schema.Boolean,
  createdAt: IsoDateTime,
});
export type LearnSimplification = typeof LearnSimplification.Type;

export const LearnListSimplificationsInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
});
export type LearnListSimplificationsInput = typeof LearnListSimplificationsInput.Type;

export const LearnSimplifyPassageInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  scope: LearnSimplifyScope,
  anchor: LearnSelectionAnchor,
  /** Asks the model again for a passage that has a simpler version already. */
  regenerate: Schema.optional(Schema.Boolean),
  modelSelection: ModelSelection,
});
export type LearnSimplifyPassageInput = typeof LearnSimplifyPassageInput.Type;

const LearnSimplificationRefFields = {
  ...LearnWorkspaceFields,
  simplificationId: LearnSimplificationId,
};

export const LearnSetSimplificationActiveInput = Schema.Struct({
  ...LearnSimplificationRefFields,
  active: Schema.Boolean,
});
export type LearnSetSimplificationActiveInput = typeof LearnSetSimplificationActiveInput.Type;

export const LearnDeleteSimplificationInput = Schema.Struct(LearnSimplificationRefFields);
export type LearnDeleteSimplificationInput = typeof LearnDeleteSimplificationInput.Type;

/** Asks a model what one of the course's files or pages could change in its written lessons. */
export const LearnSuggestChangesFromSourceInput = Schema.Struct({
  ...LearnWorkspaceFields,
  sourceId: LearnMaterialId,
  modelSelection: Schema.optional(ModelSelection),
});
export type LearnSuggestChangesFromSourceInput = typeof LearnSuggestChangesFromSourceInput.Type;

/** `proposedPatches` are saved and pending; none when the source adds nothing new. */
export const LearnSuggestChangesFromSourceResult = Schema.Struct({
  proposedPatches: Schema.Array(LearnPatchRecord),
  summary: Schema.String,
});
export type LearnSuggestChangesFromSourceResult = typeof LearnSuggestChangesFromSourceResult.Type;

export const LearnConflictResolution = Schema.Literals([
  "unresolved",
  "keep-both",
  "prefer-a",
  "prefer-b",
  "dismissed",
]);
export type LearnConflictResolution = typeof LearnConflictResolution.Type;

/** What one source or lesson says. Only `claim` is a model's words; the quote was found in the text. */
export const LearnConflictSide = Schema.Struct({
  kind: Schema.Literals(["material", "lesson"]),
  /** The `sourceId` of a material, or the slug of a lesson. */
  refId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** Finds the lesson again after a rename. */
  lessonId: Schema.optional(LearnLessonId),
  /** A lesson's title, or "File 2": the tutor can read this file, so never the learner's file name. */
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  origin: Schema.Literals(["file", "page", "course", "lesson"]),
  site: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  /** When the page was read or the file came in, if that was kept. */
  date: Schema.optional(IsoDateTime),
  quote: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  claim: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  /** The source or lesson is gone. Found out on every read, never saved. */
  sourceRemoved: Schema.optional(Schema.Boolean),
  /** The text no longer has the quote. Found out on every read, never saved. */
  textChanged: Schema.optional(Schema.Boolean),
});
export type LearnConflictSide = typeof LearnConflictSide.Type;

const LearnConflictId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

/** Two texts of one course that contradict each other. Only the learner chooses a side. */
export const LearnSourceConflict = Schema.Struct({
  id: LearnConflictId,
  courseId: LearnCourseId,
  topic: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  summary: TrimmedNonEmptyString.check(Schema.isMaxLength(600)),
  sideA: LearnConflictSide,
  sideB: LearnConflictSide,
  affectedLessonSlugs: Schema.Array(LearnSlug).check(Schema.isMaxLength(10)),
  resolution: LearnConflictResolution,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnSourceConflict = typeof LearnSourceConflict.Type;

export const LearnListSourceConflictsInput = Schema.Struct(LearnWorkspaceFields);
export type LearnListSourceConflictsInput = typeof LearnListSourceConflictsInput.Type;

export const LearnListSourceConflictsResult = Schema.Struct({
  conflicts: Schema.Array(LearnSourceConflict),
});
export type LearnListSourceConflictsResult = typeof LearnListSourceConflictsResult.Type;

/** One source is always compared with the lessons; more of them only when `includeLessons` is set. */
export const LearnCompareCourseSourcesInput = Schema.Struct({
  ...LearnWorkspaceFields,
  sourceIds: Schema.Array(LearnMaterialId).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  includeLessons: Schema.optional(Schema.Boolean),
  modelSelection: Schema.optional(ModelSelection),
});
export type LearnCompareCourseSourcesInput = typeof LearnCompareCourseSourcesInput.Type;

export const LearnCompareCourseSourcesResult = Schema.Struct({
  /** Every conflict of the course, not only new ones. */
  conflicts: Schema.Array(LearnSourceConflict),
  /** How many of them this comparison found first. */
  added: NonNegativeInt,
  /** The texts of which only the first part was compared. */
  cutTexts: Schema.Array(
    Schema.Struct({
      kind: LearnConflictSide.fields.kind,
      refId: LearnConflictSide.fields.refId,
      label: LearnConflictSide.fields.label,
    }),
  ),
  /** Set when lessons were asked for: how many were compared, of all that are open. */
  lessons: Schema.optional(Schema.Struct({ compared: NonNegativeInt, open: NonNegativeInt })),
  /** No lesson is open yet that the only source could be compared with. */
  nothingToCompare: Schema.optional(Schema.Boolean),
});
export type LearnCompareCourseSourcesResult = typeof LearnCompareCourseSourcesResult.Type;

export const LearnResolveSourceConflictInput = Schema.Struct({
  ...LearnWorkspaceFields,
  conflictId: LearnConflictId,
  resolution: LearnConflictResolution,
});
export type LearnResolveSourceConflictInput = typeof LearnResolveSourceConflictInput.Type;

const LearnOutdatedLesson = Schema.Struct({
  slug: LearnSlug,
  /** A model's words. */
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  /** The page or app that changed. */
  sourceTitle: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});
export type LearnOutdatedLesson = typeof LearnOutdatedLesson.Type;

/** `freshness.json` in the course's private data folder. */
export const LearnFreshnessFile = Schema.Struct({
  version: Schema.Literal(1),
  /** The last check that worked. */
  checkedAt: Schema.optional(IsoDateTime),
  /** The checks that failed since then: each one makes the next wait longer. */
  failure: Schema.optional(Schema.Struct({ at: IsoDateTime, count: NonNegativeInt })),
  /** The learner put the lessons below aside. A check that finds more takes it away. */
  dismissedAt: Schema.optional(IsoDateTime),
  /** What each page said last time, by `sourceId`, and which version of the app was seen. */
  sourceState: Schema.Record(
    Schema.String,
    Schema.Struct({
      etag: Schema.optional(Schema.String),
      lastModified: Schema.optional(Schema.String),
      /** Missing while a part of the change still has to be sent to a model. */
      textHash: Schema.optional(Schema.String),
      askedAt: Schema.optional(IsoDateTime),
      /** Hashes of the changed parts that a model has seen. */
      askedParts: Schema.optional(Schema.Array(Schema.String)),
      /** Hashes of the parts that did not fit, to send before anything newer. */
      waitingParts: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
  flaggedLessons: Schema.Array(LearnOutdatedLesson),
});
export type LearnFreshnessFile = typeof LearnFreshnessFile.Type;

export const LearnFreshnessInput = Schema.Struct(LearnWorkspaceFields);
export type LearnFreshnessInput = typeof LearnFreshnessInput.Type;

/** Which lessons may be out of date. No lesson ever changes because of it. */
export const LearnFreshness = Schema.Struct({
  checkedAt: Schema.optional(IsoDateTime),
  isDismissed: Schema.Boolean,
  flaggedLessons: Schema.Array(LearnOutdatedLesson),
});
export type LearnFreshness = typeof LearnFreshness.Type;

export const LearnCheckFreshnessInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** The course's app on the learner's computer. Only the desktop app knows its version. */
  discoveredApps: Schema.optional(
    Schema.Array(
      Schema.Struct({
        appId: Schema.String.check(Schema.isMaxLength(100)),
        displayName: Schema.String.check(Schema.isMaxLength(200)),
        version: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
      }),
    ).check(Schema.isMaxLength(20)),
  ),
});
export type LearnCheckFreshnessInput = typeof LearnCheckFreshnessInput.Type;

export const LearnCheckFreshnessResult = Schema.Struct({
  freshness: LearnFreshness,
  /** The web pages this course has. */
  pages: NonNegativeInt,
  /** Pages that could not be read this time. */
  unreadablePages: NonNegativeInt,
  /** Pages with a change that waits, in part or as a whole, for the next check. */
  postponedPages: NonNegativeInt,
  /** Pages and apps that could be compared with what the course was written from. */
  comparedSources: NonNegativeInt,
});
export type LearnCheckFreshnessResult = typeof LearnCheckFreshnessResult.Type;

export const LearnRpcErrorCode = Schema.Literals([
  "invalid_request",
  "not_found",
  "conflict",
  "unavailable",
  "vision_unsupported",
  "rate_limited",
]);
export type LearnRpcErrorCode = typeof LearnRpcErrorCode.Type;

/** Why an answer was not saved, for a client that keeps it on the screen and offers to try again. */
export const LearnSaveProblem = Schema.Union([
  Schema.Literals(["disk-full", "no-permission", "busy", "failed"]),
  LearnResultsIssue,
  /** The folder does not hold the course that the answer was given in any more. */
  Schema.Literal("other-course"),
  /** The learner chose which results the course uses after the answer was given. */
  Schema.Literal("results-changed"),
  /** The course map is gone or broken, maybe only while someone writes it. */
  Schema.Literal("course-unreadable"),
]);
export type LearnSaveProblem = typeof LearnSaveProblem.Type;

/** Why a file or course could not be added. The client has a sentence for each. */
export const LearnMaterialProblem = Schema.Literals([
  "encrypted",
  "no-text",
  "only-pictures",
  "convert-first",
  "too-large",
  "timeout",
  "unreadable",
  "unsupported",
  "failed",
  "already-added",
  "too-many-files",
  "too-many-courses",
  "too-much-together",
  "upload-gone",
  "course-unreadable",
  "course-writing",
  "same-course",
  "disk-full",
  "not-editable",
  // Only in the answer to a `Page`, so an older client never gets one.
  "bad-address",
  "private-address",
  "no-such-site",
  "no-connection",
  "needs-sign-in",
  "page-not-found",
  "site-refused",
  "site-down",
  "needs-browser",
  "video",
]);
export type LearnMaterialProblem = typeof LearnMaterialProblem.Type;

/** Why a draft refused, when the client has a sentence for it. */
export const LearnDraftProblem = Schema.Literals(["tutor-stopping", "no-tutor"]);
export type LearnDraftProblem = typeof LearnDraftProblem.Type;

/** Why starting a chapter write refused, when the client has a sentence for it. */
export const LearnChapterProblem = Schema.Literals([
  "archived",
  "duplicate",
  "tutor-busy",
  "tutor-stopping",
  "no-tutor",
  "missing-folder",
]);
export type LearnChapterProblem = typeof LearnChapterProblem.Type;

/** Why a request about a note or the course's own material was refused, when the client has a sentence for it. */
export const LearnRequestProblem = Schema.Literals([
  "likely-secret",
  "node-locked",
  "anchor-unresolved",
  "note-full",
  "note-changed",
  "journal-entry-not-whole",
  "private-notes-require-confirmation",
  "simplify-scope-too-large",
  "simplify-nothing-to-rewrite",
  "simplify-overlap",
  "course-writing",
  "material-needs-consent",
  "material-missing",
  "conflict-missing",
]);
export type LearnRequestProblem = typeof LearnRequestProblem.Type;

export class LearnRpcError extends Schema.TaggedError<LearnRpcError>()("LearnRpcError", {
  code: LearnRpcErrorCode,
  message: TrimmedNonEmptyString,
  saveProblem: Schema.optional(LearnSaveProblem),
  materialProblem: Schema.optional(LearnMaterialProblem),
  draftProblem: Schema.optional(LearnDraftProblem),
  chapterProblem: Schema.optional(LearnChapterProblem),
  profileProblem: Schema.optional(LearnProfileProblem),
  requestProblem: Schema.optional(LearnRequestProblem),
}) {}
