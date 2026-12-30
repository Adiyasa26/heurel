import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ChatAttachment } from "@heurel/contracts/chatAttachment";
import { TextGenerationError } from "@heurel/contracts/git";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { formatGeneratedBranchName, sanitizeFeatureBranchName } from "@heurel/shared/git";
import { extractJsonObject } from "@heurel/shared/schemaJson";

import type { ProviderTextGeneration, TextGenerationInlineImage } from "./textGeneration.ts";
import {
  buildLearnIntakePrompt,
  buildLearnMarginAnswerPrompt,
  buildLearnPracticeSnapshotPrompt,
  buildLearnSimplifyPrompt,
  isLearnIntakeConversation,
  buildLearnWarmupPrompt,
  buildLearnWizardPrompt,
  LearnPracticeSnapshotReviewLenientRawOutput,
  LearnWizardLenientRawOutput,
  normalizeLearnWizardRawOutput,
  validateLearnIntakeOutput,
  validateLearnMarginAnswer,
  validateLearnPracticeSnapshotOutput,
  validateLearnSimplified,
  validateLearnWarmupHtml,
} from "./learnGenerationPrompts.ts";
import {
  buildLearnSourceComparisonPrompt,
  LearnSourceComparisonLenientRawOutput,
  normalizeLearnSourceComparison,
} from "./learnConflictPrompts.ts";
import {
  buildLearnOutdatedLessonsPrompt,
  LearnOutdatedLessonsLenientRawOutput,
  normalizeLearnOutdatedLessons,
} from "./learnFreshnessPrompts.ts";
import {
  buildLearnSourcePatchesPrompt,
  LearnSourcePatchesLenientRawOutput,
  normalizeLearnSourcePatches,
} from "./learnSourcePrompts.ts";
import {
  buildBranchNamePrompt,
  buildCommitMessagePrompt,
  buildPrContentPrompt,
  buildReviewGuidePrompt,
  buildThreadTitlePrompt,
} from "./textGenerationPrompts.ts";
import {
  sanitizeCommitSubject,
  sanitizePrTitle,
  sanitizeThreadTitle,
} from "./textGenerationUtils.ts";

export const TranscriptionPostProcessingOutput = Schema.Struct({ transcription: Schema.String });

// Only for runners that decode JSON from plain text: with an enforced schema, also asking for
// a JSON object makes some models put a JSON string inside the "transcription" field.
const TRANSCRIPTION_JSON_REPLY_INSTRUCTION =
  'Return only a JSON object with a single "transcription" string containing the cleaned transcript. This response format overrides any output-format instructions above. Do not include Markdown fences or commentary.';

export type Operation = keyof ProviderTextGeneration;

export type InlineImage = TextGenerationInlineImage;

export interface Request<S extends Schema.Top> {
  readonly operation: Operation;
  readonly cwd: string;
  readonly prompt: string;
  readonly outputSchema: S;
  readonly modelSelection: ModelSelection;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  /** In-memory image that MUST NOT be dropped silently; runners without vision opt-in fail closed. */
  readonly inlineImage?: InlineImage | undefined;
  /** Bounds the model's answer; a runner that times it itself excludes its provider's startup. */
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
  /** Investigate cwd with read-only tools across turns; fail if the runner cannot guarantee read-only access. */
  readonly investigate?:
    | {
        readonly timeoutMs: number;
        /** cwd holds the content under review; paths the user configured resolve here instead. */
        readonly projectCwd: string;
      }
    | undefined;
}

const INVESTIGATION_TIMEOUT_MS = 15 * 60_000;

export const investigationUnsupported = (operation: Operation, provider: string) =>
  new TextGenerationError({
    operation,
    detail: `${provider} cannot investigate a checkout read-only. Choose another review guide model, or source control writer model when none is set.`,
  });

export const visionUnsupported = (operation: Operation, detail?: string) =>
  new TextGenerationError({
    operation,
    reason: "vision_unsupported",
    detail:
      detail ??
      "Your selected tutor model doesn't support pictures. Switch to a vision-capable model to use 'Show my tutor'.",
  });

export type Runner = <S extends Schema.Top>(
  request: Request<S>,
) => Effect.Effect<S["Type"], TextGenerationError, S["DecodingServices"]>;

export const withoutInvestigation =
  (provider: string, run: Runner): Runner =>
  (request) =>
    request.investigate
      ? Effect.fail(investigationUnsupported(request.operation, provider))
      : run(request);

export const timeoutResponse =
  (request: Pick<Request<Schema.Top>, "operation" | "responseTimeout">) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | TextGenerationError, R> => {
    const duration = request.responseTimeout;
    return duration === undefined
      ? effect
      : effect.pipe(
          Effect.timeoutOrElse({
            duration,
            orElse: () =>
              Effect.fail(
                new TextGenerationError({
                  operation: request.operation,
                  detail: `Timed out after ${duration}.`,
                }),
              ),
          }),
        );
  };

export const decodeJsonReply = <S extends Schema.Top>(
  request: Pick<Request<S>, "operation" | "outputSchema">,
  provider: string,
  text: string,
) => {
  const decodeOutput = Schema.decodeEffect(Schema.fromJsonString(request.outputSchema));
  return decodeOutput(extractJsonObject(text)).pipe(
    Effect.mapError(
      (cause) =>
        new TextGenerationError({
          operation: request.operation,
          detail: `${provider} returned invalid structured output.`,
          cause,
        }),
    ),
  );
};

export const generatedThreadTitle = (raw: string) => {
  const title = sanitizeThreadTitle(raw);
  // Some models echo the output schema's key instead of a title.
  return title.toLowerCase() === "title"
    ? Effect.fail(
        new TextGenerationError({
          operation: "generateThreadTitle",
          detail: 'The model returned the placeholder title "title".',
        }),
      )
    : Effect.succeed(title);
};

export function fromRunner(
  name: string,
  runner: Runner,
  options?: {
    readonly timesResponse?: boolean;
    /** The runner makes the model reply in `outputSchema`, so prompts need not ask for JSON. */
    readonly enforcesOutputSchema?: boolean;
    /** Set true only for runners that send `request.inlineImage` to the model without silent drops. */
    readonly supportsInlineImage?: boolean;
  },
): ProviderTextGeneration {
  const guardedRunner: Runner = (request) => {
    if (request.inlineImage === undefined) return runner(request);
    if (options?.supportsInlineImage !== true)
      return Effect.fail(visionUnsupported(request.operation));
    // Structured-output errors can retain the entire provider response in a nested cause.
    return runner(request).pipe(
      Effect.withTracerEnabled(false),
      Effect.mapError(
        (error) =>
          new TextGenerationError({
            operation: request.operation,
            detail: error.detail,
            ...(error.reason === undefined ? {} : { reason: error.reason }),
          }),
      ),
    );
  };
  const run: Runner = options?.timesResponse
    ? guardedRunner
    : (request) => guardedRunner(request).pipe(timeoutResponse(request));

  const generateCommitMessage: ProviderTextGeneration["generateCommitMessage"] = Effect.fn(
    `${name}.generateCommitMessage`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateCommitMessage",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      ...buildCommitMessagePrompt({
        branch: input.branch,
        stagedSummary: input.stagedSummary,
        stagedPatch: input.stagedPatch,
        includeBranch: input.includeBranch === true,
        policy: input.policy,
      }),
    });
    return {
      subject: sanitizeCommitSubject(generated.subject),
      body: generated.body.trim(),
      ...("branch" in generated && typeof generated.branch === "string"
        ? { branch: sanitizeFeatureBranchName(generated.branch) }
        : {}),
    };
  });

  const generatePrContent: ProviderTextGeneration["generatePrContent"] = Effect.fn(
    `${name}.generatePrContent`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generatePrContent",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      ...buildPrContentPrompt({
        baseBranch: input.baseBranch,
        headBranch: input.headBranch,
        commitSummary: input.commitSummary,
        diffSummary: input.diffSummary,
        diffPatch: input.diffPatch,
        policy: input.policy,
        changeRequestTemplate: input.changeRequestTemplate,
        threadContext: input.threadContext,
        producedBy: input.producedBy,
      }),
    });
    return { title: sanitizePrTitle(generated.title), body: generated.body.trim() };
  });

  const generateBranchName: ProviderTextGeneration["generateBranchName"] = Effect.fn(
    `${name}.generateBranchName`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateBranchName",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      attachments: input.attachments,
      responseTimeout: input.responseTimeout,
      ...buildBranchNamePrompt({
        message: input.message,
        attachments: input.attachments,
        naming: input.naming,
      }),
    });
    return { branch: formatGeneratedBranchName(generated.branch, input.naming) };
  });

  const generateThreadTitle: ProviderTextGeneration["generateThreadTitle"] = Effect.fn(
    `${name}.generateThreadTitle`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateThreadTitle",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      attachments: input.attachments,
      ...buildThreadTitlePrompt({
        message: input.message,
        projectTitle: input.projectTitle,
        previousTitle: input.previousTitle,
        forkSource: input.forkSource,
        linkedContext: input.linkedContext,
        attachments: input.attachments,
        instructions: input.instructions,
      }),
    });
    return {
      title: yield* generatedThreadTitle(generated.title),
      ...(generated.needsRefinement ? { needsRefinement: true } : {}),
      ...("declined" in generated && generated.declined ? { declined: true } : {}),
    };
  });

  const generateTranscriptionPostProcessing: ProviderTextGeneration["generateTranscriptionPostProcessing"] =
    Effect.fn(`${name}.generateTranscriptionPostProcessing`)(function* (input) {
      return yield* run({
        operation: "generateTranscriptionPostProcessing",
        cwd: input.cwd,
        prompt: options?.enforcesOutputSchema
          ? input.prompt
          : `${input.prompt}\n\n${TRANSCRIPTION_JSON_REPLY_INSTRUCTION}`,
        outputSchema: TranscriptionPostProcessingOutput,
        modelSelection: input.modelSelection,
      });
    });

  const generateReviewGuide: ProviderTextGeneration["generateReviewGuide"] = Effect.fn(
    `${name}.generateReviewGuide`,
  )(function* (input) {
    return yield* run({
      operation: "generateReviewGuide",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      investigate: { timeoutMs: INVESTIGATION_TIMEOUT_MS, projectCwd: input.projectCwd },
      ...buildReviewGuidePrompt(input),
    });
  });

  const generateLearnIntake: ProviderTextGeneration["generateLearnIntake"] = Effect.fn(
    `${name}.generateLearnIntake`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateLearnIntake",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      ...buildLearnIntakePrompt({
        references: input.references,
        goal: input.goal,
        background: input.background,
        learnerProfile: input.learnerProfile,
        history: input.history,
        intent: input.intent,
      }),
    });
    return yield* validateLearnIntakeOutput(generated, {
      conversational: isLearnIntakeConversation(input),
      intent: input.intent,
    });
  });

  const generateLearnWarmup: ProviderTextGeneration["generateLearnWarmup"] = Effect.fn(
    `${name}.generateLearnWarmup`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateLearnWarmup",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      ...buildLearnWarmupPrompt({
        references: input.references,
        goal: input.goal,
        language: input.language,
        activity: input.activity,
        answers: input.answers,
      }),
    });
    return yield* validateLearnWarmupHtml(generated.html, input.language);
  });

  const generateLearnWizard: ProviderTextGeneration["generateLearnWizard"] = Effect.fn(
    `${name}.generateLearnWizard`,
  )(function* (input) {
    const { prompt, outputSchema } = buildLearnWizardPrompt(input);
    const request = {
      operation: "generateLearnWizard",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      prompt,
    } as const;
    if (options?.enforcesOutputSchema) return yield* run({ ...request, outputSchema });
    // Prompt-only models drop null keys; decode leniently and let the server normalize the rest.
    const generated = yield* run({ ...request, outputSchema: LearnWizardLenientRawOutput });
    return normalizeLearnWizardRawOutput(generated);
  });

  const reviewLearnPracticeSnapshot: ProviderTextGeneration["reviewLearnPracticeSnapshot"] =
    Effect.fn(`${name}.reviewLearnPracticeSnapshot`)(function* (input) {
      const { prompt, outputSchema } = buildLearnPracticeSnapshotPrompt({
        lessonTitle: input.lessonTitle,
        lessonGoal: input.lessonGoal,
        lessonSteps: input.lessonSteps,
        learnerQuestion: input.learnerQuestion,
        recordAsCheck: input.recordAsCheck,
      });
      const request = {
        operation: "reviewLearnPracticeSnapshot",
        cwd: input.cwd,
        modelSelection: input.modelSelection,
        inlineImage: input.inlineImage,
        responseTimeout: input.responseTimeout,
        prompt,
      } as const;
      const generated = options?.enforcesOutputSchema
        ? yield* run({ ...request, outputSchema })
        : yield* run({ ...request, outputSchema: LearnPracticeSnapshotReviewLenientRawOutput });
      return yield* validateLearnPracticeSnapshotOutput(generated, {
        recordAsCheck: input.recordAsCheck,
      });
    });

  const answerLearnMarginQuestion: ProviderTextGeneration["answerLearnMarginQuestion"] = Effect.fn(
    `${name}.answerLearnMarginQuestion`,
  )(function* (input) {
    const generated = yield* run({
      operation: "answerLearnMarginQuestion",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      ...buildLearnMarginAnswerPrompt(input),
    });
    return yield* validateLearnMarginAnswer(generated);
  });

  const simplifyLearnPassage: ProviderTextGeneration["simplifyLearnPassage"] = Effect.fn(
    `${name}.simplifyLearnPassage`,
  )(function* (input) {
    const generated = yield* run({
      operation: "simplifyLearnPassage",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      ...buildLearnSimplifyPrompt(input),
    });
    return yield* validateLearnSimplified(generated);
  });

  const compareLearnSources: ProviderTextGeneration["compareLearnSources"] = Effect.fn(
    `${name}.compareLearnSources`,
  )(function* (input) {
    const { prompt, outputSchema } = buildLearnSourceComparisonPrompt(input);
    const request = {
      operation: "compareLearnSources",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      prompt,
    } as const;
    return normalizeLearnSourceComparison(
      options?.enforcesOutputSchema
        ? yield* run({ ...request, outputSchema })
        : yield* run({ ...request, outputSchema: LearnSourceComparisonLenientRawOutput }),
    );
  });

  const findOutdatedLearnLessons: ProviderTextGeneration["findOutdatedLearnLessons"] = Effect.fn(
    `${name}.findOutdatedLearnLessons`,
  )(function* (input) {
    const { prompt, outputSchema } = buildLearnOutdatedLessonsPrompt(input);
    const request = {
      operation: "findOutdatedLearnLessons",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      prompt,
    } as const;
    return normalizeLearnOutdatedLessons(
      options?.enforcesOutputSchema
        ? yield* run({ ...request, outputSchema })
        : yield* run({ ...request, outputSchema: LearnOutdatedLessonsLenientRawOutput }),
    );
  });

  const proposeLearnSourcePatches: ProviderTextGeneration["proposeLearnSourcePatches"] = Effect.fn(
    `${name}.proposeLearnSourcePatches`,
  )(function* (input) {
    const { prompt, outputSchema } = buildLearnSourcePatchesPrompt(input);
    const request = {
      operation: "proposeLearnSourcePatches",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: input.responseTimeout,
      prompt,
    } as const;
    return normalizeLearnSourcePatches(
      options?.enforcesOutputSchema
        ? yield* run({ ...request, outputSchema })
        : yield* run({ ...request, outputSchema: LearnSourcePatchesLenientRawOutput }),
    );
  });

  return {
    generateCommitMessage,
    generatePrContent,
    generateBranchName,
    generateThreadTitle,
    generateReviewGuide,
    generateTranscriptionPostProcessing,
    generateLearnIntake,
    generateLearnWarmup,
    generateLearnWizard,
    reviewLearnPracticeSnapshot,
    answerLearnMarginQuestion,
    simplifyLearnPassage,
    proposeLearnSourcePatches,
    compareLearnSources,
    findOutdatedLearnLessons,
  } satisfies ProviderTextGeneration;
}
