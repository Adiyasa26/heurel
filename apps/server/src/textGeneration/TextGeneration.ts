import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ProjectId } from "@heurel/contracts/baseSchemas";
import { TextGenerationError } from "@heurel/contracts/git";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { isProviderAvailable, isProviderTextGenerationCapable } from "@heurel/contracts/server";
import { resolveProjectProviderInstanceEnabled } from "@heurel/contracts/settings";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@heurel/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@heurel/shared/serverSettings";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@heurel/provider-core/server/textGeneration";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@heurel/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@heurel/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  LearnIntakeGenerationInput,
  LearnIntakeGenerationResult,
  LearnMarginAnswerInput,
  LearnMarginAnswerResult,
  LearnSimplifyInput,
  LearnSimplifyResult,
  LearnPracticeSnapshotReviewInput,
  LearnPracticeSnapshotReviewResult,
  LearnSourceComparisonInput,
  LearnSourceComparisonResult,
  LearnOutdatedLessonsInput,
  LearnOutdatedLessonsResult,
  LearnSourceLesson,
  LearnSourcePatchesGenerationInput,
  LearnSourcePatchesGenerationResult,
  LearnSourceSuggestion,
  LearnWarmupGenerationInput,
  LearnWarmupGenerationResult,
  LearnWizardGenerationInput,
  LearnWizardGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  TextGenerationInlineImage,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@heurel/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "heurel/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing"
  | "generateLearnIntake"
  | "generateLearnWarmup"
  | "generateLearnWizard"
  | "reviewLearnPracticeSnapshot"
  | "answerLearnMarginQuestion"
  | "simplifyLearnPassage"
  | "proposeLearnSourcePatches"
  | "compareLearnSources"
  | "findOutdatedLearnLessons";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
    allowCrossProviderFallback = true,
  ) {
    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    const rejectedId = selection.instanceId;
    if (textGenerator !== undefined && operation !== "generateReviewGuide") {
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", textGenerator, {
          supportsInlineImage: true,
        }),
        selection,
      );
    }
    const instances = yield* registry.listInstances;
    const snapshots = yield* Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    const investigates = (instanceId: string) =>
      instances.some(
        (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
      );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    const selectedModel = selected?.models.find((model) => model.slug === selection.model);
    // Practice screenshots never silently fall back to a different AI provider or model.
    if (operation === "reviewLearnPracticeSnapshot") {
      if (selectedDisabled) {
        return yield* new TextGenerationError({
          operation,
          detail:
            "Your selected tutor provider is turned off. Enable it or switch tutor models in Settings → Providers.",
        });
      }
      if (
        selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selectedModel?.supportsTextGeneration === false ||
          selectedModel?.capabilities?.imageInput === false)
      ) {
        return yield* TextGenerationOperations.visionUnsupported(operation);
      }
      if (
        selected?.enabled === true &&
        selected.status === "error" &&
        (!selected.installed || selected.auth.status === "unauthenticated")
      ) {
        return yield* new TextGenerationError({
          operation,
          detail:
            "Your selected tutor provider is not ready. Sign in or switch tutor models in Settings → Providers.",
        });
      }
      if (exhaustedUsageWindow(selected, now, selection.model)) {
        return yield* new TextGenerationError({
          operation,
          reason: "rate_limited",
          detail:
            "Your selected tutor model is currently rate-limited. Wait or switch tutor models in Settings → Providers.",
        });
      }
      return yield* installationGate.execute(
        selection.instanceId,
        resolveInstance(registry, operation, selection.instanceId).pipe(
          Effect.flatMap((service) => invoke(service, selection)),
        ),
      );
    }
    // A review guide reaches a text generator or non-investigating agent only through a fallback.
    const cannotInvestigate =
      operation === "generateReviewGuide" &&
      (textGenerator !== undefined ||
        (selected !== undefined && !investigates(selected.instanceId)));
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      cannotInvestigate ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selectedModel?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    const exhausted = exhaustedUsageWindow(selected, now, selection.model);
    if (!allowCrossProviderFallback && (unusable || exhausted)) {
      return yield* new TextGenerationError({
        operation,
        ...(unusable ? {} : { reason: "rate_limited" as const }),
        detail: unusable
          ? "The selected provider is not ready, and this text goes to no other one."
          : "The selected model is currently rate-limited, and this text goes to no other one.",
      });
    }
    if (unusable || exhausted) {
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Could not read fallback model settings.",
              cause,
            }),
        ),
      );
      const rejected = selection;
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, _driver, model) => {
            const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
            return (
              (sameInstance ? model !== rejected.model : instanceId !== rejected.instanceId) &&
              provider?.enabled === true &&
              resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              isProviderAvailable(provider) &&
              isProviderTextGenerationCapable(provider) &&
              provider.models.find((candidate) => candidate.slug === model)
                ?.supportsTextGeneration !== false &&
              (operation !== "generateReviewGuide" || investigates(instanceId)) &&
              !exhaustedUsageWindow(provider, now, model)
            );
          },
          { defaultModelSelection: settings.defaultModelSelection },
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      selection = fallbackWhere(false) ?? fallbackWhere(true) ?? selection;
    }
    if (cannotInvestigate && selection.instanceId === rejectedId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
      });
    }
    return yield* installationGate.execute(
      selection.instanceId,
      resolveInstance(registry, operation, selection.instanceId).pipe(
        Effect.flatMap((service) => invoke(service, selection)),
      ),
    );
  });
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function* (input) {
      // The provider starts its own limit only once the installation gate lets the call in, so the
      // wait for a provider update needs one too.
      const admitted = yield* Deferred.make<void>();
      const admissionTimeout = Deferred.await(admitted).pipe(
        TextGenerationOperations.timeoutResponse({
          operation: "generateBranchName",
          responseTimeout: input.responseTimeout,
        }),
        Effect.andThen(Effect.never),
      );
      return yield* generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) =>
          Deferred.succeed(admitted, undefined).pipe(
            Effect.andThen(service.generateBranchName({ ...input, modelSelection })),
          ),
      ).pipe(Effect.raceFirst(admissionTimeout));
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateLearnIntake: Effect.fn("TextGeneration.generateLearnIntake")(function (input) {
      return generate(
        "generateLearnIntake",
        input.modelSelection,
        null,
        (service, modelSelection) => service.generateLearnIntake({ ...input, modelSelection }),
      );
    }),
    generateLearnWarmup: Effect.fn("TextGeneration.generateLearnWarmup")(function (input) {
      return generate(
        "generateLearnWarmup",
        input.modelSelection,
        null,
        (service, modelSelection) => service.generateLearnWarmup({ ...input, modelSelection }),
      );
    }),
    generateLearnWizard: Effect.fn("TextGeneration.generateLearnWizard")(function (input) {
      return generate(
        "generateLearnWizard",
        input.modelSelection,
        null,
        (service, modelSelection) => service.generateLearnWizard({ ...input, modelSelection }),
      );
    }),
    reviewLearnPracticeSnapshot: Effect.fn("TextGeneration.reviewLearnPracticeSnapshot")(
      function (input) {
        return generate(
          "reviewLearnPracticeSnapshot",
          input.modelSelection,
          null,
          (service, modelSelection) =>
            service.reviewLearnPracticeSnapshot({ ...input, modelSelection }),
        );
      },
    ),
    answerLearnMarginQuestion: Effect.fn("TextGeneration.answerLearnMarginQuestion")(
      function (input) {
        return generate(
          "answerLearnMarginQuestion",
          input.modelSelection,
          null,
          (service, modelSelection) =>
            service.answerLearnMarginQuestion({ ...input, modelSelection }),
          input.allowCrossProviderFallback,
        );
      },
    ),
    simplifyLearnPassage: Effect.fn("TextGeneration.simplifyLearnPassage")(function (input) {
      return generate(
        "simplifyLearnPassage",
        input.modelSelection,
        null,
        (service, modelSelection) => service.simplifyLearnPassage({ ...input, modelSelection }),
      );
    }),
    compareLearnSources: Effect.fn("TextGeneration.compareLearnSources")(function (input) {
      return generate(
        "compareLearnSources",
        input.modelSelection,
        null,
        (service, modelSelection) => service.compareLearnSources({ ...input, modelSelection }),
        // The learner agreed to send their files to the model they were shown.
        false,
      );
    }),
    findOutdatedLearnLessons: Effect.fn("TextGeneration.findOutdatedLearnLessons")(
      function (input) {
        return generate(
          "findOutdatedLearnLessons",
          input.modelSelection,
          null,
          (service, modelSelection) =>
            service.findOutdatedLearnLessons({ ...input, modelSelection }),
          // One small call: a second provider must not get the text as well.
          false,
        );
      },
    ),
    proposeLearnSourcePatches: Effect.fn("TextGeneration.proposeLearnSourcePatches")(
      function (input) {
        return generate(
          "proposeLearnSourcePatches",
          input.modelSelection,
          null,
          (service, modelSelection) =>
            service.proposeLearnSourcePatches({ ...input, modelSelection }),
          // The learner agreed to send their file to the model they were shown.
          false,
        );
      },
    ),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate(
        "generateThreadTitle",
        input.modelSelection,
        input.projectId,
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
