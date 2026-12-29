import {
  LEARN_PRACTICE_SNAPSHOT_MAX_BYTES,
  type LearnPracticeSnapshotMimeType,
  type LearnReviewPracticeSnapshotInput,
  type LearnReviewPracticeSnapshotResult,
} from "@heurel/contracts/learn";
import { imageMimeTypeFromBytes } from "@heurel/shared/image";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { type LearnError, LearnGenerationError, LearnInvalidRequestError } from "./LearnErrors.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import * as LearnService from "./LearnService.ts";

const PRACTICE_SNAPSHOT_RESPONSE_TIMEOUT = "60 seconds" as const;
const STRICT_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
// Fixed server-owned check summaries: never persist model-generated hint text into progress,
// evidence, or `lastSessionHandoff` (which full-access tutor chats can read).
const CHECK_SUMMARY_PASS = "Practice tab picture check passed (Silver).";
const CHECK_SUMMARY_UNCLEAR = "Practice tab picture check was unclear (not counted as a mistake).";
const CHECK_SUMMARY_NOT_YET = "Practice tab picture check did not pass yet.";

function isAllowedPracticeSnapshotMimeType(
  value: string | null | undefined,
): value is LearnPracticeSnapshotMimeType {
  return value === "image/png" || value === "image/jpeg" || value === "image/webp";
}

function decodeValidatedPracticeImage(
  imageBase64: string,
  declaredMimeType: LearnPracticeSnapshotMimeType,
): Effect.Effect<
  { readonly bytes: Uint8Array; readonly mimeType: LearnPracticeSnapshotMimeType },
  LearnInvalidRequestError
> {
  return Effect.suspend(() => {
    if (
      imageBase64.length === 0 ||
      imageBase64.length % 4 !== 0 ||
      !STRICT_BASE64_PATTERN.test(imageBase64)
    ) {
      return Effect.fail(new LearnInvalidRequestError({ reason: "invalid-image" }));
    }
    const padding = imageBase64.endsWith("==") ? 2 : imageBase64.endsWith("=") ? 1 : 0;
    const expectedByteLength = (imageBase64.length / 4) * 3 - padding;
    if (expectedByteLength <= 0) {
      return Effect.fail(new LearnInvalidRequestError({ reason: "invalid-image" }));
    }
    if (expectedByteLength > LEARN_PRACTICE_SNAPSHOT_MAX_BYTES) {
      return Effect.fail(new LearnInvalidRequestError({ reason: "image-too-large" }));
    }
    const bytes = new Uint8Array(Buffer.from(imageBase64, "base64"));
    if (bytes.byteLength === 0 || bytes.byteLength > LEARN_PRACTICE_SNAPSHOT_MAX_BYTES) {
      return Effect.fail(
        new LearnInvalidRequestError({
          reason: bytes.byteLength === 0 ? "invalid-image" : "image-too-large",
        }),
      );
    }
    const detectedMime = imageMimeTypeFromBytes(bytes);
    if (!isAllowedPracticeSnapshotMimeType(detectedMime)) {
      return Effect.fail(new LearnInvalidRequestError({ reason: "invalid-image" }));
    }
    if (detectedMime !== declaredMimeType) {
      return Effect.fail(new LearnInvalidRequestError({ reason: "invalid-image" }));
    }
    return Effect.succeed({ bytes, mimeType: detectedMime });
  });
}

export class LearnPracticeReviewService extends Context.Service<
  LearnPracticeReviewService,
  {
    readonly reviewPracticeSnapshot: (
      input: LearnReviewPracticeSnapshotInput,
    ) => Effect.Effect<LearnReviewPracticeSnapshotResult, LearnError>;
  }
>()("heurel/learn/LearnPracticeReviewService") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const learn = yield* LearnService.LearnService;

  const reviewPracticeSnapshot: LearnPracticeReviewService["Service"]["reviewPracticeSnapshot"] =
    Effect.fn("LearnPracticeReviewService.reviewPracticeSnapshot")(function* (input) {
      const inlineImage = yield* decodeValidatedPracticeImage(input.imageBase64, input.mimeType);
      const node = yield* learn.readNode({
        workspaceRoot: input.workspaceRoot,
        nodeSlug: input.nodeSlug,
        ...(input.courseId === undefined ? {} : { courseId: input.courseId }),
        ...(input.lessonId === undefined ? {} : { lessonId: input.lessonId }),
        ...(input.resultsKey === undefined ? {} : { resultsKey: input.resultsKey }),
      });
      if (node.status === "locked") {
        return yield* new LearnInvalidRequestError({
          reason: "node-locked",
          nodeSlug: node.slug,
        });
      }

      if (input.recordAsCheck && !node.hasCheck) {
        return yield* new LearnInvalidRequestError({
          reason: "lesson-has-no-check",
          nodeSlug: node.slug,
        });
      }

      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError((cause) => classifyLearnGenerationFailure("reviewPracticeSnapshot", cause)),
      );
      // Never silently route a practice screenshot to the background `textGenerationModelSelection`.
      const modelSelection = input.modelSelection ?? settings.defaultModelSelection ?? undefined;
      if (modelSelection === undefined) {
        return yield* new LearnGenerationError({
          operation: "reviewPracticeSnapshot",
          reason: "provider_unavailable",
        });
      }

      const lessonGoal =
        node.summary?.trim() ||
        node.zoomContent.sheet?.trim().slice(0, 800) ||
        node.zoomContent.material.trim().slice(0, 800) ||
        undefined;
      const lessonSteps = node.steps?.map((step) =>
        step.intent?.trim()
          ? `${step.title}: ${step.intent.trim()}`
          : step.detail?.trim()
            ? `${step.title}: ${step.detail.trim()}`
            : step.title,
      );
      const recordAsCheck = input.recordAsCheck === true;

      // Always run in an isolated empty temp directory so no CLI driver can ever inspect the
      // learner's workspace, `.heurel-learn/`, `attachmentsDir`, or Git repo.
      const review = yield* Effect.gen(function* () {
        const cwd = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "heurel-learn-practice-review-",
        });
        return yield* textGeneration.reviewLearnPracticeSnapshot({
          cwd,
          lessonTitle: node.title,
          ...(lessonGoal === undefined ? {} : { lessonGoal }),
          ...(lessonSteps === undefined || lessonSteps.length === 0 ? {} : { lessonSteps }),
          ...(input.learnerQuestion === undefined
            ? {}
            : { learnerQuestion: input.learnerQuestion }),
          recordAsCheck,
          inlineImage,
          modelSelection,
          responseTimeout: PRACTICE_SNAPSHOT_RESPONSE_TIMEOUT,
        });
      }).pipe(
        Effect.scoped,
        // Provider errors and nested HTTP spans can echo the screenshot.
        Effect.withTracerEnabled(false),
        Effect.mapError((cause) => classifyLearnGenerationFailure("reviewPracticeSnapshot", cause)),
        Effect.tapError((error) =>
          // Never log raw provider causes: some providers echo the request image data URL on 4xx errors.
          Effect.logWarning("Learn practice snapshot review failed", {
            operation: error.operation,
            reason: error.reason,
          }),
        ),
      );

      if (!recordAsCheck || review.verdict === undefined) {
        return {
          hint: review.hint,
          ...(review.verdict === undefined ? {} : { verdict: review.verdict }),
        } satisfies LearnReviewPracticeSnapshotResult;
      }

      const checkLessonId = input.lessonId ?? node.lessonId;
      const checkResultsKey = input.resultsKey ?? node.resultsKey;
      const checkRef = {
        workspaceRoot: input.workspaceRoot,
        nodeSlug: node.slug,
        courseId: node.courseId,
        ...(checkLessonId === undefined ? {} : { lessonId: checkLessonId }),
        ...(checkResultsKey === undefined ? {} : { resultsKey: checkResultsKey }),
      };

      const { attempt: _attempt, ...updatedNode } = yield* learn.recordExternalCheck(
        {
          ...checkRef,
          passed: review.verdict === "pass",
          verifier: "agent",
          ...(review.verdict === "unclear" ? { outcomeStatus: "inconclusive" as const } : {}),
          summary:
            review.verdict === "pass"
              ? CHECK_SUMMARY_PASS
              : review.verdict === "unclear"
                ? CHECK_SUMMARY_UNCLEAR
                : CHECK_SUMMARY_NOT_YET,
        },
        { requireCheck: true },
      );
      // A retained Gold or Silver pass can leave lastCheck pointing at an older attempt.
      const committed = updatedNode.evidence?.at(-1)?.verdict;
      return {
        hint: review.hint,
        verdict:
          committed === "supports" ? "pass" : committed === "contradicts" ? "not_yet" : "unclear",
        recordedCheck: true,
        node: updatedNode,
      } satisfies LearnReviewPracticeSnapshotResult;
    });

  return LearnPracticeReviewService.of({ reviewPracticeSnapshot });
});

export const layer = Layer.effect(LearnPracticeReviewService, make);
