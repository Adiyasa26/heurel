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
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { learnMaterialLabel } from "@heurel/shared/learnMaterials";
import { isLearnQuoteInText } from "@heurel/shared/learnQuoteVerify";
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

const wordsOf = (text: string) =>
  new Set(Array.from(text.toLowerCase().matchAll(/[\p{L}\p{N}]{4,}/gu), ([word]) => word));

/** The lessons that share the most words with the source, longest shared vocabulary first. */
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
    .filter(({ shared }) => shared > 0)
    .toSorted((a, b) => b.shared - a.shared)
    .slice(0, COMPARED_LESSON_LIMIT)
    .map(({ lesson }) => lesson);
};

const conflictKey = ({ sideA, sideB }: Pick<LearnSourceConflict, "sideA" | "sideB">) =>
  JSON.stringify(
    [sideA, sideB].map(({ lessonId, quote, refId }) => [lessonId ?? refId, quote]).toSorted(),
  );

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
  const refreshSide = (course: Course, side: LearnConflictSide): LearnConflictSide => {
    if (side.kind === "material") {
      const { sourceRemoved: _, ...kept } = side;
      return course.items.some((item) => item.sourceId === side.refId)
        ? kept
        : { ...kept, sourceRemoved: true };
    }
    const lesson =
      course.lessons.find(
        (entry) => entry.lessonId !== undefined && entry.lessonId === side.lessonId,
      ) ?? course.lessons.find((entry) => entry.slug === side.refId);
    const { sourceRemoved: _, ...kept } = side;
    if (lesson !== undefined) return { ...kept, refId: lesson.slug, label: lesson.title };
    // A locked lesson has no text here, but it is still in the course.
    return course.usedSlugs.has(side.refId) ? kept : { ...kept, sourceRemoved: true };
  };
  const refreshConflict = (course: Course, conflict: LearnSourceConflict): LearnSourceConflict => ({
    ...conflict,
    sideA: refreshSide(course, conflict.sideA),
    sideB: refreshSide(course, conflict.sideB),
  });

  const list: LearnSourceConflictService["Service"]["list"] = Effect.fn(
    "LearnSourceConflictService.list",
  )(function* (input) {
    const course = yield* open(input);
    const conflicts = yield* overlay.readSourceConflicts(course.workspace, course.courseId);
    return { conflicts: conflicts.map((conflict) => refreshConflict(course, conflict)) };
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
    return {
      ref: item.kind === "file" ? learnMaterialLabel(item) : `Course ${item.number}`,
      text,
      side: {
        kind: "material",
        refId: item.sourceId,
        label: item.name,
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
      const lessons =
        includeLessons === true || sources.length === 1
          ? pickLessons(course.lessons, sources.map(({ text }) => text).join("\n"))
          : [];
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
      const cutSourceLabels = sources.flatMap(({ item }) => (item.cut === true ? [item.name] : []));

      if (texts.length < 2) {
        const { conflicts } = yield* list(input);
        return { conflicts, added: 0, cutSourceLabels };
      }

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
      const slugs = new Set(course.lessons.map(({ slug }) => slug));
      const found = yield* Effect.forEach(answer.conflicts, (candidate) =>
        Effect.gen(function* () {
          const [a, b] = [candidate.a, candidate.b].map((side) => {
            const compared = texts.find(({ ref }) => ref === side.text);
            return compared !== undefined && isLearnQuoteInText(side.quote, compared.text)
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
          const known = new Set(saved.map(conflictKey));
          // The learner already decided about one they have seen before.
          const added = found.filter((conflict) => {
            const key = conflictKey(conflict);
            return !known.has(key) && known.add(key);
          });
          const all = [...saved, ...added];
          if (added.length > 0) {
            yield* overlay.writeSourceConflicts(course.workspace, course.courseId, all);
          }
          return { added: added.length, all };
        }),
      );
      return {
        conflicts: all.map((conflict) => refreshConflict(current, conflict)),
        added,
        cutSourceLabels,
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
        return refreshConflict(course, next);
      }),
    );
  });

  return LearnSourceConflictService.of({ list, compare, resolve });
});

export const layer = Layer.effect(LearnSourceConflictService, make).pipe(
  Layer.provide(Layer.mergeAll(LearnOverlayService.layer, LearnRegistryRepository.layer)),
);
