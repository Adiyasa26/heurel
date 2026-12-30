import type {
  LearnDeleteSimplificationInput,
  LearnListSimplificationsInput,
  LearnSetSimplificationActiveInput,
  LearnSimplification,
  LearnSimplifyPassageInput,
} from "@heurel/contracts/learn";
import { TextGenerationError } from "@heurel/contracts/git";
import { LEARN_PROFILE_GENERATION_MAX_CHARS } from "@heurel/shared/learnProfile";
import {
  isLearnPassageTooLarge,
  prepareLearnSimplifySource,
  restoreLearnSimplified,
} from "@heurel/shared/learnSimplify";
import { type LearnTextRange, resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  type LearnError,
  LearnInvalidRequestError,
  LearnNodeNotFoundError,
} from "./LearnErrors.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import { learnPassageContext } from "./LearnNoteService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import * as LearnService from "./LearnService.ts";

const SIMPLIFY_RESPONSE_TIMEOUT = "60 seconds" as const;

/** Simpler versions of single parts of a lesson. The lesson files keep the original text. */
export class LearnSimplifyService extends Context.Service<
  LearnSimplifyService,
  {
    /** Those whose original text is still in the lesson, under the lesson's name of today. */
    readonly listSimplifications: (
      input: LearnListSimplificationsInput,
    ) => Effect.Effect<ReadonlyArray<LearnSimplification>, LearnError>;
    /** Asks the selected model, without tools, unless this part has a simpler version already. */
    readonly simplifyPassage: (
      input: LearnSimplifyPassageInput,
    ) => Effect.Effect<LearnSimplification, LearnError>;
    readonly setSimplificationActive: (
      input: LearnSetSimplificationActiveInput,
    ) => Effect.Effect<LearnSimplification, LearnError>;
    readonly deleteSimplification: (
      input: LearnDeleteSimplificationInput,
    ) => Effect.Effect<void, LearnError>;
  }
>()("heurel/learn/LearnSimplifyService") {}

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const learnProfile = yield* LearnProfileService.LearnProfileService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const writes = yield* Semaphore.make(1);
  const locked = writes.withPermits(1);

  const findLesson = Effect.fnUntraced(function* (
    course: LearnService.LearnNoteCourse,
    nodeSlug: string,
  ) {
    const lesson = course.findLesson({ nodeSlug });
    if (lesson === undefined) {
      return yield* new LearnNodeNotFoundError({ courseId: course.courseId, nodeSlug });
    }
    if (lesson.locked) {
      return yield* new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: lesson.slug });
    }
    return lesson;
  });

  /** The simplifications of a lesson that can be shown today, and where their original text is. */
  const placedIn = (
    course: LearnService.LearnNoteCourse,
    lesson: LearnService.LearnNoteLesson,
    stored: ReadonlyArray<LearnSimplification>,
  ) =>
    stored.flatMap((record) => {
      const own = course.findLesson({ nodeSlug: record.nodeSlug, lessonId: record.lessonId });
      if (own?.slug !== lesson.slug) return [];
      const range = resolveLearnSelectionAnchor(lesson.material, record.anchor);
      return range === null ? [] : [{ range, record: { ...record, nodeSlug: lesson.slug } }];
    });

  /** The simpler version of exactly this part. Fails when another one has some of the text. */
  const findSame = Effect.fnUntraced(function* (
    course: LearnService.LearnNoteCourse,
    lesson: LearnService.LearnNoteLesson,
    range: LearnTextRange,
  ) {
    const stored = yield* overlay.readSimplifications(course.workspace, course.courseId);
    const touching = placedIn(course, lesson, stored).filter(
      (other) => other.range.start < range.end && range.start < other.range.end,
    );
    const same = touching.find(
      (other) => other.range.start === range.start && other.range.end === range.end,
    );
    if (touching.length > (same === undefined ? 0 : 1)) {
      return yield* new LearnInvalidRequestError({
        reason: "simplify-overlap",
        nodeSlug: lesson.slug,
      });
    }
    return { stored, same: same?.record };
  });

  const store = Effect.fnUntraced(function* (
    course: LearnService.LearnNoteCourse,
    stored: ReadonlyArray<LearnSimplification>,
    record: LearnSimplification,
  ) {
    yield* overlay.writeSimplifications(
      course.workspace,
      course.courseId,
      stored.some(({ id }) => id === record.id)
        ? stored.map((other) => (other.id === record.id ? record : other))
        : [...stored, record],
    );
    return record;
  });

  const listSimplifications: LearnSimplifyService["Service"]["listSimplifications"] = Effect.fn(
    "LearnSimplifyService.listSimplifications",
  )(function* (input) {
    const course = yield* learn.readNoteCourse(input);
    const lesson = course.findLesson({ nodeSlug: input.nodeSlug });
    if (lesson === undefined || lesson.locked) return [];
    const stored = yield* overlay.readSimplifications(course.workspace, course.courseId);
    return placedIn(course, lesson, stored).map(({ record }) => record);
  });

  const rewrite = Effect.fnUntraced(
    function* (
      input: Omit<TextGeneration.LearnSimplifyInput, "cwd" | "passage" | "isRetry">,
      source: NonNullable<ReturnType<typeof prepareLearnSimplifySource>>,
    ) {
      // An empty folder, so a provider's CLI does not find the course.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-simplify-" });
      for (const isRetry of [false, true]) {
        const generated = yield* textGeneration.simplifyLearnPassage({
          ...input,
          cwd,
          passage: source.text,
          isRetry,
        });
        const simplifiedMarkdown = restoreLearnSimplified(source, generated.simplifiedMarkdown);
        if (simplifiedMarkdown === null) continue;
        const written = simplifiedMarkdown.toLowerCase();
        const hardTerms = generated.hardTerms.filter(({ term }) =>
          written.includes(term.toLowerCase()),
        );
        return { simplifiedMarkdown, hardTerms };
      }
      return yield* new TextGenerationError({
        operation: "simplifyLearnPassage",
        detail: "Invalid simplified text: a part that must stay as it is was changed.",
      });
    },
    Effect.scoped,
    // Provider errors and nested HTTP spans can echo the learner profile.
    Effect.withTracerEnabled(false),
    Effect.mapError((cause) => classifyLearnGenerationFailure("simplifyPassage", cause)),
  );

  const simplifyPassage: LearnSimplifyService["Service"]["simplifyPassage"] = Effect.fn(
    "LearnSimplifyService.simplifyPassage",
  )(function* (input) {
    const locate = Effect.fnUntraced(function* () {
      const course = yield* learn.readNoteCourse(input, { forChange: true });
      const lesson = yield* findLesson(course, input.nodeSlug);
      const range = resolveLearnSelectionAnchor(lesson.material, input.anchor);
      if (range === null) {
        return yield* new LearnInvalidRequestError({
          reason: "anchor-unresolved",
          nodeSlug: lesson.slug,
        });
      }
      return { course, lesson, range, ...(yield* findSame(course, lesson, range)) };
    });

    const { lesson, range, same } = yield* locate();
    if (isLearnPassageTooLarge(range.end - range.start, lesson.material.length)) {
      return yield* new LearnInvalidRequestError({
        reason: "simplify-scope-too-large",
        nodeSlug: lesson.slug,
      });
    }
    if (same === undefined && input.regenerate === true) {
      return yield* new LearnInvalidRequestError({ reason: "simplification-unknown" });
    }
    if (same !== undefined && input.regenerate !== true) {
      return same.active
        ? same
        : yield* setSimplificationActive({ ...input, simplificationId: same.id, active: true });
    }
    const passage = lesson.material.slice(range.start, range.end);
    let nonce = "";
    do {
      nonce = (yield* random.uuidV4()).slice(0, 8);
    } while (passage.includes(nonce));
    const source = prepareLearnSimplifySource(passage, input.scope, nonce, lesson.material);
    if (source === null) {
      return yield* new LearnInvalidRequestError({
        reason: "simplify-nothing-to-rewrite",
        nodeSlug: lesson.slug,
      });
    }
    const rewritten = yield* rewrite(
      {
        lessonTitle: lesson.title,
        headingPath: input.anchor.headingPath,
        scope: input.scope,
        surrounding: learnPassageContext(lesson.material, range),
        learnerProfile: yield* learnProfile.formatForPrompt(LEARN_PROFILE_GENERATION_MAX_CHARS),
        modelSelection: input.modelSelection,
        responseTimeout: SIMPLIFY_RESPONSE_TIMEOUT,
      },
      source,
    );
    return yield* locked(
      Effect.gen(function* () {
        // The lesson and its other simplifications can have changed while the model answered.
        const { course, lesson, same: current, stored } = yield* locate();
        if (same !== undefined && current === undefined) {
          return yield* new LearnInvalidRequestError({ reason: "simplification-unknown" });
        }
        return yield* store(course, stored, {
          id: current?.id ?? `simplified-${yield* random.uuidV4()}`,
          courseId: course.courseId,
          nodeSlug: lesson.slug,
          ...(lesson.lessonId === undefined ? {} : { lessonId: lesson.lessonId }),
          scope: input.scope,
          anchor: input.anchor,
          ...rewritten,
          active: current?.active ?? true,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        });
      }),
    );
  });

  const setSimplificationActive: LearnSimplifyService["Service"]["setSimplificationActive"] =
    Effect.fn("LearnSimplifyService.setSimplificationActive")(function* (input) {
      return yield* locked(
        Effect.gen(function* () {
          const course = yield* learn.readNoteCourse(input, { forChange: true });
          const stored = yield* overlay.readSimplifications(course.workspace, course.courseId);
          const record = stored.find(({ id }) => id === input.simplificationId);
          if (record === undefined) {
            return yield* new LearnInvalidRequestError({ reason: "simplification-unknown" });
          }
          return yield* store(course, stored, { ...record, active: input.active });
        }),
      );
    });

  const deleteSimplification: LearnSimplifyService["Service"]["deleteSimplification"] = Effect.fn(
    "LearnSimplifyService.deleteSimplification",
  )(function* (input) {
    yield* locked(
      Effect.gen(function* () {
        const course = yield* learn.readNoteCourse(input, { forChange: true });
        const stored = yield* overlay.readSimplifications(course.workspace, course.courseId);
        const left = stored.filter(({ id }) => id !== input.simplificationId);
        if (left.length < stored.length) {
          yield* overlay.writeSimplifications(course.workspace, course.courseId, left);
        }
      }),
    );
  });

  return LearnSimplifyService.of({
    listSimplifications,
    simplifyPassage,
    setSimplificationActive,
    deleteSimplification,
  });
});

export const layer = Layer.effect(LearnSimplifyService, make).pipe(
  Layer.provide(LearnOverlayService.layer),
);
