import type {
  LearnCompareCourseSourcesInput,
  LearnCompareCourseSourcesResult,
  LearnConflictSide,
  LearnListSourceConflictsInput,
  LearnListSourceConflictsResult,
  LearnMaterial,
  LearnResolveSourceConflictInput,
  LearnSourceConflict,
} from "@heurel/contracts/learn";
import { limitLearnComparedTexts } from "@heurel/provider-core/server/learnConflictPrompts";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { learnMaterialLabel } from "@heurel/shared/learnMaterials";
import { isSameLearnQuote, learnQuoteFinder } from "@heurel/shared/learnQuoteVerify";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { type LearnError, LearnInvalidRequestError } from "./LearnErrors.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

const COMPARE_RESPONSE_TIMEOUT = "120 seconds" as const;
const COMPARED_LESSON_LIMIT = 5;

/** Where the learner's sources and lessons contradict each other. The learner decides, not Heurel. */
export class LearnSourceConflictService extends Context.Service<
  LearnSourceConflictService,
  {
    readonly list: (
      input: LearnListSourceConflictsInput,
    ) => Effect.Effect<LearnListSourceConflictsResult, LearnError>;
    /** Keeps only conflicts whose two quotes are really in their texts. */
    readonly compare: (
      input: LearnCompareCourseSourcesInput,
    ) => Effect.Effect<LearnCompareCourseSourcesResult, LearnError>;
    readonly resolve: (
      input: LearnResolveSourceConflictInput,
    ) => Effect.Effect<LearnSourceConflict, LearnError>;
  }
>()("heurel/learn/LearnSourceConflictService") {}

interface ComparedText {
  /** The name a model gets for it, never the learner's own file name. */
  readonly ref: string;
  readonly text: string;
  readonly side: Pick<
    LearnConflictSide,
    "kind" | "refId" | "lessonId" | "label" | "origin" | "site" | "date"
  >;
}

/** Words, or pairs of characters in scripts with very short words or no spaces between them. */
const WORDS =
  /(?=([\p{sc=Hangul}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]{2}))|(?<![\p{L}\p{N}])[\p{L}\p{N}]{4,}/gu;
const wordsOf = (text: string) =>
  new Set(Array.from(text.toLowerCase().matchAll(WORDS), ([word, pair]) => pair ?? word));

/**
 * The lessons that share the most words with the source. A lesson in another language shares none
 * and can still disagree, so the others fill what is left, in course order.
 */
const pickLessons = <Lesson extends { readonly title: string; readonly material: string }>(
  lessons: ReadonlyArray<Lesson>,
  source: string,
): ReadonlyArray<Lesson> => {
  const known = wordsOf(source);
  return lessons
    .map((lesson) => {
      let shared = 0;
      for (const word of wordsOf(`${lesson.title} ${lesson.material}`)) {
        if (known.has(word)) shared += 1;
      }
      return { lesson, shared };
    })
    .toSorted((a, b) => b.shared - a.shared)
    .slice(0, COMPARED_LESSON_LIMIT)
    .map(({ lesson }) => lesson);
};

const isSameSide = (one: LearnConflictSide, other: LearnConflictSide) =>
  (one.lessonId ?? one.refId) === (other.lessonId ?? other.refId) &&
  isSameLearnQuote(one.quote, other.quote);

/** A model quotes the same place a little differently each time. */
const isSameConflict = (one: LearnSourceConflict, other: LearnSourceConflict) =>
  (isSameSide(one.sideA, other.sideA) && isSameSide(one.sideB, other.sideB)) ||
  (isSameSide(one.sideA, other.sideB) && isSameSide(one.sideB, other.sideA));

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const comparisons = yield* KeyedLock.make<string>();
  const writes = yield* KeyedLock.make<string>();

  /** The course on disk, with its own material. A copied folder has none: it is the original's. */
  const open = Effect.fnUntraced(function* (input: LearnListSourceConflictsInput) {
    const texts = yield* learn.readLessonTexts(input);
    const workspace = yield* overlay.resolveWorkspace(texts.workspaceRoot);
    const { courseUid } = yield* learn.findCourseUid({ workspaceRoot: texts.workspaceRoot });
    const entry = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
      yield* registry.list,
      texts.workspaceRoot,
    );
    const owner =
      entry === undefined || (courseUid !== undefined && entry.courseUid !== courseUid)
        ? undefined
        : ({ _tag: "Course", courseUid: entry.courseUid } as const);
    const items = owner === undefined ? [] : (yield* materials.list(owner)).materials;
    return { ...texts, workspace, owner, items };
  });
  type Course = Effect.Success<ReturnType<typeof open>>;

  /** Follows a renamed lesson, and says when what a side quotes is gone. */
  const refreshSide = Effect.fnUntraced(function* (
    course: Course,
    { sourceRemoved: _removed, textChanged: _changed, ...side }: LearnConflictSide,
  ) {
    const checked = (kept: typeof side, text: string | undefined): LearnConflictSide =>
      text === undefined || learnQuoteFinder(text)(kept.quote)
        ? kept
        : { ...kept, textChanged: true };
    if (side.kind === "material") {
      if (!course.items.some((item) => item.sourceId === side.refId)) {
        return { ...side, sourceRemoved: true };
      }
      // Only a past course gets new text under the same id.
      return side.origin === "course" && course.owner !== undefined
        ? checked(side, yield* materials.read(course.owner, side.refId))
        : side;
    }
    const slug = course.currentSlug(side.refId);
    const lesson =
      course.lessons.find(
        (entry) => entry.lessonId !== undefined && entry.lessonId === side.lessonId,
      ) ?? course.lessons.find((entry) => entry.slug === slug);
    if (lesson !== undefined) {
      return checked({ ...side, refId: lesson.slug, label: lesson.title }, lesson.material);
    }
    // A locked lesson has no text here, but it is still in the course.
    return course.usedSlugs.has(slug) ? { ...side, refId: slug } : { ...side, sourceRemoved: true };
  });
  const refreshConflict = Effect.fnUntraced(function* (
    course: Course,
    conflict: LearnSourceConflict,
  ) {
    return {
      ...conflict,
      sideA: yield* refreshSide(course, conflict.sideA),
      sideB: yield* refreshSide(course, conflict.sideB),
      affectedLessonSlugs: [...new Set(conflict.affectedLessonSlugs.map(course.currentSlug))],
    };
  });

  const list: LearnSourceConflictService["Service"]["list"] = Effect.fn(
    "LearnSourceConflictService.list",
  )(function* (input) {
    const course = yield* open(input);
    const conflicts = yield* overlay.readSourceConflicts(course.workspace, course.courseId);
    return {
      conflicts: yield* Effect.forEach(conflicts, (conflict) => refreshConflict(course, conflict)),
    };
  });

  const readSource = Effect.fnUntraced(function* (course: Course, sourceId: string) {
    const item = course.items.find((entry) => entry.sourceId === sourceId);
    if (item?.needsConsent === true) {
      return yield* new LearnInvalidRequestError({ reason: "material-needs-consent" });
    }
    const text =
      item === undefined || course.owner === undefined
        ? undefined
        : yield* materials.read(course.owner, sourceId);
    if (item === undefined || text === undefined || text.trim() === "") {
      return yield* new LearnInvalidRequestError({ reason: "material-missing" });
    }
    return { item, text };
  });

  const sourceText = ({ item, text }: { item: LearnMaterial; text: string }): ComparedText => {
    const date = item.page?.readAt ?? item.addedAt;
    const ref = item.kind === "file" ? learnMaterialLabel(item) : `Course ${item.number}`;
    return {
      ref,
      text,
      side: {
        kind: "material",
        refId: item.sourceId,
        label: ref,
        origin: item.kind === "course" ? "course" : item.page === undefined ? "file" : "page",
        ...(item.page === undefined ? {} : { site: item.page.site }),
        ...(date === undefined ? {} : { date }),
      },
    };
  };

  const compare: LearnSourceConflictService["Service"]["compare"] = Effect.fn(
    "LearnSourceConflictService.compare",
  )(function* ({ includeLessons, modelSelection, sourceIds, ...input }) {
    const { workspaceRoot } = yield* learn.readLessonTexts(input);
    const run = Effect.gen(function* () {
      const course = yield* open(input);
      const sources = yield* Effect.forEach(new Set(sourceIds), (id) => readSource(course, id));
      const wantsLessons = includeLessons === true || sources.length === 1;
      const lessons = wantsLessons
        ? pickLessons(course.lessons, sources.map(({ text }) => text).join("\n"))
        : [];
      const comparedLessons = wantsLessons
        ? { lessons: { compared: lessons.length, open: course.lessons.length } }
        : {};
      const texts: ComparedText[] = [
        ...sources.map(sourceText),
        ...lessons.map(({ lessonId, material, slug, title }): ComparedText => ({
          ref: `Lesson ${slug}`,
          text: material,
          side: {
            kind: "lesson",
            refId: slug,
            ...(lessonId === undefined ? {} : { lessonId }),
            label: title,
            origin: "lesson",
          },
        })),
      ];
      if (texts.length < 2) {
        const { conflicts } = yield* list(input);
        return { conflicts, added: 0, cutTexts: [], ...comparedLessons, nothingToCompare: true };
      }
      const limited = limitLearnComparedTexts(texts);
      const cutTexts = texts.flatMap(({ side: { kind, label, refId } }, index) =>
        sources[index]?.item.cut === true || limited[index]?.isCut === true
          ? [{ kind, label, refId }]
          : [],
      );

      const answer = yield* Effect.gen(function* () {
        const settings = yield* serverSettings.getSettings;
        // An empty folder, so a CLI provider cannot look at the course or the learner's notes.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-compare-" });
        return yield* textGeneration.compareLearnSources({
          cwd,
          texts: texts.map(({ ref, text }) => ({ ref, text })),
          lessonSlugs: course.lessons.map(({ slug }) => slug),
          modelSelection: modelSelection ?? settings.textGenerationModelSelection,
          responseTimeout: COMPARE_RESPONSE_TIMEOUT,
        });
      }).pipe(
        Effect.scoped,
        // Provider errors and nested HTTP spans can echo the learner's sources.
        Effect.withTracerEnabled(false),
        Effect.mapError((cause) => classifyLearnGenerationFailure("compareSources", cause)),
        Effect.tapError(({ operation, reason }) =>
          Effect.logWarning("Learn source comparison failed", { operation, reason }),
        ),
      );

      const now = DateTime.formatIso(yield* DateTime.now);
      const finders = new Map(texts.map(({ ref, text }) => [ref, learnQuoteFinder(text)]));
      const slugs = new Set(course.lessons.map(({ slug }) => slug));
      const found = yield* Effect.forEach(answer.conflicts, (candidate) =>
        Effect.gen(function* () {
          const [a, b] = [candidate.a, candidate.b].map((side) => {
            const compared = texts.find(({ ref }) => ref === side.text);
            return compared !== undefined && finders.get(compared.ref)?.(side.quote)
              ? { ...compared.side, quote: side.quote, claim: side.claim }
              : undefined;
          });
          if (!a || !b || a.refId === b.refId) return [];
          const affected = [a, b].flatMap((side) => (side.kind === "lesson" ? [side.refId] : []));
          const conflict: LearnSourceConflict = {
            id: `conflict-${yield* random.uuidV4()}`,
            courseId: course.courseId,
            topic: candidate.topic,
            summary: candidate.summary,
            sideA: a,
            sideB: b,
            affectedLessonSlugs: [
              ...new Set([...affected, ...candidate.lessons.filter((slug) => slugs.has(slug))]),
            ].slice(0, 10),
            resolution: "unresolved",
            createdAt: now,
            updatedAt: now,
          };
          return [conflict];
        }),
      ).pipe(Effect.map((conflicts) => conflicts.flat()));

      // The learner can have removed a source while the model read it.
      const current = yield* open(input);
      yield* Effect.forEach(sources, ({ item }) => readSource(current, item.sourceId));
      const { added, all } = yield* writes.withLock(
        workspaceRoot,
        Effect.gen(function* () {
          const saved = yield* overlay.readSourceConflicts(course.workspace, course.courseId);
          // The learner already decided about one they have seen before. Two of one answer are only
          // compared with those, because one sentence can hold two disagreements.
          const added = found.filter(
            (conflict) => !saved.some((known) => isSameConflict(known, conflict)),
          );
          const all = [...saved, ...added];
          if (added.length > 0) {
            yield* overlay.writeSourceConflicts(course.workspace, course.courseId, all);
          }
          return { added: added.length, all };
        }),
      );
      return {
        conflicts: yield* Effect.forEach(all, (conflict) => refreshConflict(current, conflict)),
        added,
        cutTexts,
        ...comparedLessons,
      };
    });
    return yield* comparisons.withLock(workspaceRoot, run);
  });

  const resolve: LearnSourceConflictService["Service"]["resolve"] = Effect.fn(
    "LearnSourceConflictService.resolve",
  )(function* ({ conflictId, resolution, ...input }) {
    const course = yield* open(input);
    return yield* writes.withLock(
      course.workspaceRoot,
      Effect.gen(function* () {
        const saved = yield* overlay.readSourceConflicts(course.workspace, course.courseId);
        const conflict = saved.find(({ id }) => id === conflictId);
        if (conflict === undefined) {
          return yield* new LearnInvalidRequestError({ reason: "conflict-missing" });
        }
        const next = {
          ...conflict,
          resolution,
          updatedAt: DateTime.formatIso(yield* DateTime.now),
        };
        yield* overlay.writeSourceConflicts(
          course.workspace,
          course.courseId,
          saved.map((entry) => (entry.id === conflictId ? next : entry)),
        );
        return yield* refreshConflict(course, next);
      }),
    );
  });

  return LearnSourceConflictService.of({ list, compare, resolve });
});

export const layer = Layer.effect(LearnSourceConflictService, make).pipe(
  Layer.provide(Layer.mergeAll(LearnOverlayService.layer, LearnRegistryRepository.layer)),
);
