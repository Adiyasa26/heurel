import { TextGenerationError } from "@heurel/contracts/git";
import type {
  LearnGenerateWarmupInput,
  LearnGenerateWarmupResult,
  LearnPlanIntakeInput,
  LearnPlanIntakeResult,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import {
  buildWizardFallback,
  deriveLearnTitleFromTopic,
  type LearnWizardPlan,
  parseLearnWizardPlan,
} from "@heurel/shared/learnPlanning";
import { LEARN_PROFILE_GENERATION_MAX_CHARS } from "@heurel/shared/learnProfile";
import type { LearnWizardGenerationInput } from "@heurel/provider-core/server/textGeneration";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { LearnGenerationError } from "./LearnErrors.ts";
import * as LearnProfileService from "./LearnProfileService.ts";

const INTAKE_RESPONSE_TIMEOUT = "60 seconds" as const;
const WARMUP_RESPONSE_TIMEOUT = "90 seconds" as const;
// The learner waits on step 1 with a loading state until planning returns and names the course.
const WIZARD_RESPONSE_TIMEOUT = "40 seconds" as const;
const WIZARD_TOTAL_TIMEOUT = "50 seconds" as const;

const isTextGenerationError = Schema.is(TextGenerationError);
const TIMEOUT_DETAIL = /\b(?:timed out|took too long|did not answer in time)\b/iu;
const UNAVAILABLE_DETAIL =
  /\b(?:no text generation provider|no provider instance|is off|turned off|not ready|rate-limited|not available on path|does not provide application text generation|sign in|unauthenticated|rejected the api key)\b/iu;
const INVALID_OUTPUT_DETAIL =
  /\b(?:invalid structured output|invalid learn intake|invalid practice snapshot|invalid margin answer|placeholder title|warm-up|heurel-learn:result)\b/iu;

const failureReason = (cause: unknown): LearnGenerationError["reason"] =>
  !isTextGenerationError(cause)
    ? "failed"
    : cause.reason === "vision_unsupported"
      ? "vision_unsupported"
      : cause.reason === "rate_limited"
        ? "rate_limited"
        : TIMEOUT_DETAIL.test(cause.detail)
          ? "timeout"
          : UNAVAILABLE_DETAIL.test(cause.detail)
            ? "provider_unavailable"
            : INVALID_OUTPUT_DETAIL.test(cause.detail)
              ? "invalid_output"
              : "failed";

export const classifyLearnGenerationFailure = (
  operation: LearnGenerationError["operation"],
  cause: unknown,
): LearnGenerationError =>
  new LearnGenerationError({
    operation,
    reason: failureReason(cause),
    ...(operation === "reviewPracticeSnapshot" ||
    operation === "answerMarginQuestion" ||
    operation === "simplifyPassage" ||
    operation === "proposeSourcePatches" ||
    operation === "compareSources" ||
    operation === "checkFreshness"
      ? {}
      : { cause }),
  });

export class LearnIntakeService extends Context.Service<
  LearnIntakeService,
  {
    readonly planIntake: (
      input: LearnPlanIntakeInput,
    ) => Effect.Effect<LearnPlanIntakeResult, LearnGenerationError>;
    readonly generateWarmup: (
      input: LearnGenerateWarmupInput,
    ) => Effect.Effect<LearnGenerateWarmupResult, LearnGenerationError>;
    /**
     * The New Course wizard's questions and the facts the topic already states. Never fails: a
     * slow, unavailable, or confused provider yields {@link buildWizardFallback}'s questions.
     */
    readonly planWizard: (input: {
      readonly topic: string;
      readonly modelSelection?: ModelSelection | undefined;
      readonly references?: string | undefined;
      readonly answered?: LearnWizardGenerationInput["answered"];
    }) => Effect.Effect<LearnWizardPlan>;
  }
>()("heurel/learn/LearnIntakeService") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const learnProfile = yield* LearnProfileService.LearnProfileService;

  const planIntake: LearnIntakeService["Service"]["planIntake"] = Effect.fn(
    "LearnIntakeService.planIntake",
  )(
    function* (input) {
      const settings = yield* serverSettings.getSettings;
      const learnerProfile = yield* learnProfile.formatForPrompt(
        LEARN_PROFILE_GENERATION_MAX_CHARS,
      );
      // Providers spawn in a working directory; intake planning must never read a checkout.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-intake-" });
      return yield* textGeneration.generateLearnIntake({
        cwd,
        goal: input.goal,
        ...(input.background === undefined ? {} : { background: input.background }),
        ...(learnerProfile === undefined ? {} : { learnerProfile }),
        ...(input.history === undefined ? {} : { history: input.history }),
        ...(input.intent === undefined ? {} : { intent: input.intent }),
        modelSelection: input.modelSelection ?? settings.textGenerationModelSelection,
        references: input.references,
        responseTimeout: INTAKE_RESPONSE_TIMEOUT,
      });
    },
    Effect.scoped,
    Effect.mapError((cause) => classifyLearnGenerationFailure("planIntake", cause)),
    Effect.tapError((error) =>
      Effect.logWarning("Learn intake planning failed", {
        operation: error.operation,
        reason: error.reason,
        cause: error.cause,
      }),
    ),
  );

  const generateWarmup: LearnIntakeService["Service"]["generateWarmup"] = Effect.fn(
    "LearnIntakeService.generateWarmup",
  )(
    function* (input) {
      const settings = yield* serverSettings.getSettings;
      // Providers spawn in a working directory; warm-up generation must never read a checkout.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-warmup-" });
      return yield* textGeneration.generateLearnWarmup({
        cwd,
        goal: input.goal,
        language: input.language,
        activity: input.activity,
        answers: input.answers,
        modelSelection: input.modelSelection ?? settings.textGenerationModelSelection,
        references: input.references,
        responseTimeout: WARMUP_RESPONSE_TIMEOUT,
      });
    },
    Effect.scoped,
    Effect.mapError((cause) => classifyLearnGenerationFailure("generateWarmup", cause)),
    Effect.tapError((error) =>
      Effect.logWarning("Learn warm-up generation failed", {
        operation: error.operation,
        reason: error.reason,
        cause: error.cause,
      }),
    ),
  );

  const planWizard: LearnIntakeService["Service"]["planWizard"] = Effect.fn(
    "LearnIntakeService.planWizard",
  )(function* (input) {
    const generated = yield* Effect.exit(
      Effect.gen(function* () {
        const settings = yield* serverSettings.getSettings;
        const learnerProfile = yield* learnProfile.formatForPrompt(
          LEARN_PROFILE_GENERATION_MAX_CHARS,
        );
        // Providers spawn in a working directory; wizard planning must never read a checkout.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-wizard-" });
        return yield* textGeneration.generateLearnWizard({
          cwd,
          topic: input.topic,
          ...(input.references === undefined ? {} : { references: input.references }),
          ...(learnerProfile === undefined ? {} : { learnerProfile }),
          ...(input.answered === undefined ? {} : { answered: input.answered }),
          modelSelection: input.modelSelection ?? settings.textGenerationModelSelection,
          responseTimeout: WIZARD_RESPONSE_TIMEOUT,
        });
      }).pipe(
        Effect.scoped,
        // Bounds provider startup too, which a runner's own response timeout leaves out.
        Effect.timeoutOrElse({
          duration: WIZARD_TOTAL_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new TextGenerationError({
                operation: "generateLearnWizard",
                detail: `Timed out after ${WIZARD_TOTAL_TIMEOUT}.`,
              }),
            ),
        }),
      ),
    );
    // A cancelled request (a client that disconnected) wants no questions at all.
    if (Exit.isFailure(generated) && Cause.hasInterruptsOnly(generated.cause)) {
      return yield* Effect.interrupt;
    }
    const generatedAt = DateTime.formatIso(yield* DateTime.now);
    if (Exit.isSuccess(generated)) {
      const plan = parseLearnWizardPlan(generated.value, input.topic, generatedAt);
      if (plan !== null) return plan;
      yield* Effect.logWarning("Learn wizard planning returned an unusable plan; using fallback");
    } else if (Cause.hasDies(generated.cause)) {
      yield* Effect.logError("Learn wizard planning crashed; using fallback", {
        cause: generated.cause,
      });
    } else {
      yield* Effect.logWarning("Learn wizard planning failed; using fallback", {
        reason: failureReason(Cause.squash(generated.cause)),
        cause: generated.cause,
      });
    }
    return {
      extractedBrief: { title: deriveLearnTitleFromTopic(input.topic) },
      wizard: buildWizardFallback(input.topic, generatedAt),
    };
  });

  return LearnIntakeService.of({ planIntake, generateWarmup, planWizard });
});

export const layer = Layer.effect(LearnIntakeService, make);
