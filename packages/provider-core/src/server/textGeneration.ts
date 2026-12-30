import type { ProjectId } from "@heurel/contracts/baseSchemas";
import type { ChatAttachment } from "@heurel/contracts/chatAttachment";
import type { TextGenerationError } from "@heurel/contracts/git";
import type {
  LearnGenerateWarmupResult,
  LearnHardTerm,
  LearnIntakeHistoryTurn,
  LearnIntakeIntent,
  LearnPlanIntakeResult,
  LearnPracticeSnapshotMimeType,
  LearnPracticeSnapshotVerdict,
  LearnSimplifyScope,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { PullRequestReviewGuide } from "@heurel/contracts/pullRequestReviewGuide";
import type { BranchNamingOptions } from "@heurel/contracts/settings";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";

import type { LearnWizardRawOutput } from "./learnGenerationPrompts.ts";
import type { TextGenerationPolicy } from "./textGenerationPolicy.ts";
import type { ChangeProducer, ThreadTitleForkSource } from "./textGenerationPrompts.ts";

export interface CommitMessageGenerationInput {
  cwd: string;
  branch: string | null;
  stagedSummary: string;
  stagedPatch: string;
  includeBranch?: boolean;
  policy?: TextGenerationPolicy | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface CommitMessageGenerationResult {
  subject: string;
  body: string;
  branch?: string | undefined;
}

export interface PrContentGenerationInput {
  cwd: string;
  baseBranch: string;
  headBranch: string;
  commitSummary: string;
  diffSummary: string;
  diffPatch: string;
  changeRequestTemplate?: string | undefined;
  threadContext?: string | undefined;
  producedBy?: ReadonlyArray<ChangeProducer> | undefined;
  policy?: TextGenerationPolicy | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface PrContentGenerationResult {
  title: string;
  body: string;
}

export interface BranchNameGenerationInput {
  naming?: BranchNamingOptions | undefined;
  cwd: string;
  message: string;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
  /** Limits the model's answer, and separately any wait for a provider update. Startup is not counted. */
  responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface BranchNameGenerationResult {
  branch: string;
}

export interface ThreadTitleGenerationInput {
  linkedContext?: string | undefined;
  cwd: string;
  message: string;
  projectTitle?: string | undefined;
  previousTitle?: string | undefined;
  forkSource?: ThreadTitleForkSource | undefined;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  instructions?: string | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface ThreadTitleGenerationResult {
  title: string;
  needsRefinement?: boolean | undefined;
  /** The model would not title the thread, so `title` is not one. */
  declined?: boolean | undefined;
}

export interface ReviewGuideStackLayer {
  readonly number: number;
  readonly title: string | null;
  readonly headSha: string | null;
  readonly state: "open" | "closed" | "merged";
}

export interface ReviewGuideGenerationInput {
  /** A scratch checkout of the pull request's head. */
  cwd: string;
  /** The project folder the checkout was made from; the user's own relative paths resolve here. */
  projectCwd: string;
  number: number;
  title: string;
  description: string;
  baseBranch: string;
  baseCommit: string;
  settledReview: string;
  instructions?: string | undefined;
  stack?: ReadonlyArray<ReviewGuideStackLayer> | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export type ReviewGuideGenerationResult = Omit<
  PullRequestReviewGuide,
  "headSha" | "generatedAt" | "modelSelection"
>;

export interface TranscriptionPostProcessingInput {
  cwd: string;
  prompt: string;
  modelSelection: ModelSelection;
}

export interface TranscriptionPostProcessingResult {
  transcription: string;
}

export interface LearnIntakeGenerationInput {
  references?: string | undefined;
  cwd: string;
  goal: string;
  background?: string | undefined;
  learnerProfile?: string | undefined;
  history?: ReadonlyArray<LearnIntakeHistoryTurn> | undefined;
  intent?: LearnIntakeIntent | undefined;
  modelSelection: ModelSelection;
  responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export type LearnIntakeGenerationResult = LearnPlanIntakeResult;

export interface LearnWarmupGenerationInput {
  references?: string | undefined;
  cwd: string;
  goal: string;
  language?: string | undefined;
  activity: string;
  answers: ReadonlyArray<string>;
  modelSelection: ModelSelection;
  responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export type LearnWarmupGenerationResult = LearnGenerateWarmupResult;

export interface LearnWizardGenerationInput {
  cwd: string;
  topic: string;
  /** Text of the learner's own files and courses. */
  references?: string | undefined;
  /** Private learner profile block (`<learner_profile>`), omitted when empty or off. */
  learnerProfile?: string | undefined;
  /** What the learner answered before they changed that material. */
  answered?: ReadonlyArray<LearnWizardGivenAnswer> | undefined;
  modelSelection: ModelSelection;
  responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnWizardGivenAnswer {
  readonly question: string;
  /** Empty when the learner skipped the question. */
  readonly answer: string;
}

/** The model's plan as it answered; the server normalizes it and falls back when unusable. */
export type LearnWizardGenerationResult = LearnWizardRawOutput;

export interface TextGenerationInlineImage {
  readonly bytes: Uint8Array;
  readonly mimeType: LearnPracticeSnapshotMimeType;
}

export interface LearnPracticeSnapshotReviewInput {
  readonly cwd: string;
  readonly lessonTitle: string;
  readonly lessonGoal?: string | undefined;
  readonly lessonSteps?: ReadonlyArray<string> | undefined;
  readonly learnerQuestion?: string | undefined;
  readonly recordAsCheck: boolean;
  readonly inlineImage: TextGenerationInlineImage;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnPracticeSnapshotReviewResult {
  readonly hint: string;
  readonly verdict?: LearnPracticeSnapshotVerdict | undefined;
}

export interface LearnMarginAnswerInput {
  readonly cwd: string;
  readonly lessonTitle: string;
  readonly headingPath?: string | undefined;
  readonly passage: string;
  /** The words the learner was reading, when the lesson shows a simpler version of the passage. */
  readonly simplifiedPassage?: string | undefined;
  /** The passage with the paragraph before and after it. */
  readonly surrounding: string;
  /** Earlier questions in this thread, oldest first. */
  readonly priorTurns: ReadonlyArray<{ readonly question: string; readonly answer: string }>;
  /** Private learner profile block (`<learner_profile>`), omitted when empty or off. */
  readonly learnerProfile?: string | undefined;
  readonly question: string;
  /** False keeps the question from every provider but the selected one. */
  readonly allowCrossProviderFallback: boolean;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnSourceLesson {
  readonly slug: string;
  readonly title: string;
  readonly material: string;
}

export interface LearnSourcePatchesGenerationInput {
  readonly cwd: string;
  /** "File 2": never the learner's own file name. */
  readonly sourceLabel: string;
  readonly sourceText: string;
  readonly lessons: ReadonlyArray<LearnSourceLesson>;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnMarginAnswerResult {
  readonly answer: string;
}

export interface LearnSimplifyInput {
  readonly cwd: string;
  readonly lessonTitle: string;
  readonly headingPath?: string | undefined;
  readonly scope: LearnSimplifyScope;
  /** The passage, with a token in place of each part that has to stay as it is. */
  readonly passage: string;
  /** The passage with the paragraph before and after it. */
  readonly surrounding: string;
  /** Private learner profile block (`<learner_profile>`), omitted when empty or off. */
  readonly learnerProfile?: string | undefined;
  /** An earlier reply lost or changed a token. */
  readonly isRetry: boolean;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnSimplifyResult {
  readonly simplifiedMarkdown: string;
  readonly hardTerms: ReadonlyArray<LearnHardTerm>;
}

export interface LearnSourceComparisonInput {
  readonly cwd: string;
  readonly texts: ReadonlyArray<{
    /** "File 2" or "Lesson frames": never the learner's own file name. */
    readonly ref: string;
    readonly text: string;
  }>;
  readonly lessonSlugs: ReadonlyArray<string>;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnSourceDisagreementSide {
  readonly text: string;
  readonly quote: string;
  readonly claim: string;
}

/** What a model claims. Its quotes are not checked yet, so never show it to the learner. */
export interface LearnSourceDisagreement {
  readonly topic: string;
  readonly summary: string;
  readonly a: LearnSourceDisagreementSide;
  readonly b: LearnSourceDisagreementSide;
  readonly lessons: ReadonlyArray<string>;
}

export interface LearnSourceComparisonResult {
  readonly conflicts: ReadonlyArray<LearnSourceDisagreement>;
}

export interface LearnOutdatedLessonsInput {
  readonly cwd: string;
  /** What changed since the lessons were written, longest first. */
  readonly changes: ReadonlyArray<{
    /** "File 2" or "App": never a name that the learner gave. */
    readonly ref: string;
    readonly removed: string;
    readonly added: string;
  }>;
  readonly lessons: ReadonlyArray<{
    readonly slug: string;
    readonly title: string;
    readonly headings: ReadonlyArray<string>;
  }>;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface LearnOutdatedLessonsResult {
  /** The slugs are what the model wrote, so they can be invented. */
  readonly flaggedLessons: ReadonlyArray<{
    readonly slug: string;
    readonly reason: string;
    readonly source: string;
  }>;
}

/** Prose only: no shape here can hold a command or a check. */
export type LearnSourceSuggestion = { readonly lesson: string; readonly summary: string } & (
  | {
      readonly op: "insert";
      readonly quote: string;
      readonly position: "before" | "after";
      readonly markdown: string;
    }
  | { readonly op: "rewrite"; readonly quote: string; readonly markdown: string }
  | {
      readonly op: "attach";
      readonly kind: "example" | "reference";
      readonly title: string;
      readonly markdown: string;
    }
  | {
      readonly op: "split";
      readonly childSlug: string;
      readonly title: string;
      readonly markdown: string;
    }
);

export interface LearnSourcePatchesGenerationResult {
  readonly summary: string;
  readonly suggestions: ReadonlyArray<LearnSourceSuggestion>;
}

export interface ProviderTextGeneration {
  readonly generateTranscriptionPostProcessing: (
    input: TranscriptionPostProcessingInput,
  ) => Effect.Effect<TranscriptionPostProcessingResult, TextGenerationError>;

  readonly generateCommitMessage: (
    input: CommitMessageGenerationInput,
  ) => Effect.Effect<CommitMessageGenerationResult, TextGenerationError>;

  readonly generatePrContent: (
    input: PrContentGenerationInput,
  ) => Effect.Effect<PrContentGenerationResult, TextGenerationError>;

  readonly generateBranchName: (
    input: BranchNameGenerationInput,
  ) => Effect.Effect<BranchNameGenerationResult, TextGenerationError>;

  readonly generateThreadTitle: (
    input: ThreadTitleGenerationInput,
  ) => Effect.Effect<ThreadTitleGenerationResult, TextGenerationError>;

  readonly generateReviewGuide: (
    input: ReviewGuideGenerationInput,
  ) => Effect.Effect<ReviewGuideGenerationResult, TextGenerationError>;

  readonly generateLearnIntake: (
    input: LearnIntakeGenerationInput,
  ) => Effect.Effect<LearnIntakeGenerationResult, TextGenerationError>;

  readonly generateLearnWarmup: (
    input: LearnWarmupGenerationInput,
  ) => Effect.Effect<LearnWarmupGenerationResult, TextGenerationError>;

  readonly generateLearnWizard: (
    input: LearnWizardGenerationInput,
  ) => Effect.Effect<LearnWizardGenerationResult, TextGenerationError>;

  readonly reviewLearnPracticeSnapshot: (
    input: LearnPracticeSnapshotReviewInput,
  ) => Effect.Effect<LearnPracticeSnapshotReviewResult, TextGenerationError>;

  readonly answerLearnMarginQuestion: (
    input: LearnMarginAnswerInput,
  ) => Effect.Effect<LearnMarginAnswerResult, TextGenerationError>;

  readonly simplifyLearnPassage: (
    input: LearnSimplifyInput,
  ) => Effect.Effect<LearnSimplifyResult, TextGenerationError>;
  readonly compareLearnSources: (
    input: LearnSourceComparisonInput,
  ) => Effect.Effect<LearnSourceComparisonResult, TextGenerationError>;
  readonly findOutdatedLearnLessons: (
    input: LearnOutdatedLessonsInput,
  ) => Effect.Effect<LearnOutdatedLessonsResult, TextGenerationError>;
  readonly proposeLearnSourcePatches: (
    input: LearnSourcePatchesGenerationInput,
  ) => Effect.Effect<LearnSourcePatchesGenerationResult, TextGenerationError>;
}
