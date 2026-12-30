import {
  type LearnSelectionAnchor,
  LearnSlug,
  type LearnSuggestChangesFromSourceInput,
  type LearnSuggestChangesFromSourceResult,
} from "@heurel/contracts/learn";
import type { LearnSourceSuggestion } from "@heurel/provider-core/server/textGeneration";
import { plainLearnTitle } from "@heurel/provider-core/server/learnSourcePrompts";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import {
  paragraphEnd,
  paragraphStart,
  resolveLearnSelectionAnchor,
  slugifyLearnName,
} from "@heurel/shared/learnTree";
import { isMarkdownProseRange } from "@heurel/shared/markdownProseRange";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { findLearnCourseProjectId, isLearnCourseWriting } from "./learnCourseRuns.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import { type LearnError, LearnInvalidRequestError, LearnMaterialError } from "./LearnErrors.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

const SUGGEST_RESPONSE_TIMEOUT = "120 seconds" as const;
const QUOTE_MIN_CHARS = 20;
const QUOTE_MAX_CHARS = 600;
const ANCHOR_CONTEXT_CHARS = 64;

const isLearnSlug = Schema.is(LearnSlug);

/** What the learner's own files and pages could change in lessons that are already written. */
export class LearnSourceReviewService extends Context.Service<
  LearnSourceReviewService,
  {
    /** Saves pending proposals only: the course's files and the learner's results stay as they are. */
    readonly suggestChanges: (
      input: LearnSuggestChangesFromSourceInput,
    ) => Effect.Effect<LearnSuggestChangesFromSourceResult, LearnError>;
  }
>()("heurel/learn/LearnSourceReviewService") {}

/** The one place in the lesson with this text, or undefined when a model misquoted it. */
const anchorQuote = (material: string, quoted: string): LearnSelectionAnchor | undefined => {
  const text = quoted.trim();
  if (text.length < QUOTE_MIN_CHARS || text.length > QUOTE_MAX_CHARS) return undefined;
  const range = resolveLearnSelectionAnchor(material, {
    text,
    start: 0,
    end: 0,
    prefix: "",
    suffix: "",
  });
  if (range === null) return undefined;
  const { end, start } = range;
  return {
    text,
    start,
    end,
    prefix: material.slice(Math.max(0, start - ANCHOR_CONTEXT_CHARS), start),
    suffix: material.slice(end, end + ANCHOR_CONTEXT_CHARS),
  };
};

/** Whether the change stays in prose and leaves most of the lesson as it is. */
const canChangeAt = (op: "insert" | "rewrite", material: string, anchor: LearnSelectionAnchor) => {
  // An insert goes around the whole paragraph, which can run on into a code block.
  const start = paragraphStart(material, anchor.start);
  const end = paragraphEnd(material, anchor.end);
  if (!isMarkdownProseRange(material, start, end)) return false;
  if (op === "insert") return true;
  // Only whole paragraphs: two rewrites that touch could join into a picture or a running block.
  return (
    material.slice(start, end).trim() === anchor.text &&
    anchor.text.length * 2 <= material.trim().length &&
    !/^---/m.test(anchor.text)
  );
};

/** Turns what a model answered into proposals that can only ever add or replace prose. */
const toSourcePatches = (
  suggestions: ReadonlyArray<LearnSourceSuggestion>,
  { lessons, usedSlugs }: Pick<LearnService.LearnLessonTexts, "lessons" | "usedSlugs">,
): ReadonlyArray<LearnService.LearnSourcePatch> => {
  const bySlug = new Map(lessons.map((lesson) => [lesson.slug, lesson]));
  const taken = new Set(usedSlugs);
  return suggestions.flatMap((suggestion): ReadonlyArray<LearnService.LearnSourcePatch> => {
    const { lesson: nodeSlug, markdown, summary } = suggestion;
    const lesson = bySlug.get(nodeSlug);
    if (lesson === undefined) return [];
    const { lessonId, material } = lesson;
    switch (suggestion.op) {
      case "attach": {
        const { kind, title } = suggestion;
        return [{ nodeSlug, lessonId, op: { op: "attach", kind, title, markdown }, summary }];
      }
      case "split": {
        const { childSlug: wanted, title: childTitle } = suggestion;
        const childSlug = isLearnSlug(wanted) ? wanted : slugifyLearnName(childTitle);
        if (!isLearnSlug(childSlug) || taken.has(childSlug)) return [];
        taken.add(childSlug);
        return [
          {
            nodeSlug,
            lessonId,
            op: { op: "split", childSlug, childTitle, childMaterial: markdown },
            summary,
          },
        ];
      }
      case "insert":
      case "rewrite": {
        const anchor = anchorQuote(material, suggestion.quote);
        // Without its anchor a rewrite would replace the whole lesson.
        if (anchor === undefined || !canChangeAt(suggestion.op, material, anchor)) {
          const title = plainLearnTitle(summary);
          if (title === "") return [];
          return [
            {
              nodeSlug,
              lessonId,
              op: { op: "attach", kind: "reference", title, markdown },
              summary,
            },
          ];
        }
        const op =
          suggestion.op === "insert"
            ? ({ op: "insert", markdown, position: suggestion.position } as const)
            : ({ op: "rewrite", replacement: markdown } as const);
        return [{ nodeSlug, lessonId, op, anchor, summary }];
      }
    }
  });
};

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const reviews = yield* KeyedLock.make<string>();

  const requireCourse = Effect.fnUntraced(function* (workspaceRoot: string) {
    const { courseUid } = yield* learn.findCourseUid({ workspaceRoot });
    const entry = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
      yield* registry.list,
      workspaceRoot,
    );
    // Without its own entry this folder is a copy, and the material belongs to the original.
    return entry === undefined || (courseUid !== undefined && entry.courseUid !== courseUid)
      ? yield* new LearnInvalidRequestError({ reason: "material-missing" })
      : entry;
  });

  /** A failed read counts as writing. A paused chapter does too: its writer goes on later. */
  const requireIdle = Effect.fnUntraced(function* (
    entry: LearnRegistryRepository.LearnRegistryEntry,
  ) {
    const isBusy =
      entry.writing !== undefined ||
      (yield* drafts.list).some(
        (draft) => draft.destination?.courseUid === entry.courseUid && draft.phase !== "ready",
      ) ||
      (yield* findLearnCourseProjectId(entry).pipe(
        Effect.flatMap((projectId) => isLearnCourseWriting({ ...entry, projectId })),
        Effect.provideService(ProjectService.ProjectService, projects),
        Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
        Effect.orElseSucceed(() => true),
      ));
    if (isBusy) return yield* new LearnMaterialError({ reason: "course-writing" });
  });

  const readSource = Effect.fnUntraced(function* (courseUid: string, sourceId: string) {
    const owner = { _tag: "Course", courseUid } as const;
    const { materials: items } = yield* materials.list(owner);
    const item = items.find((entry) => entry.sourceId === sourceId);
    if (item?.needsConsent === true) {
      return yield* new LearnInvalidRequestError({ reason: "material-needs-consent" });
    }
    const text = item === undefined ? undefined : yield* materials.read(owner, sourceId);
    if (item === undefined || text === undefined || text.trim() === "") {
      return yield* new LearnInvalidRequestError({ reason: "material-missing" });
    }
    return { label: `${item.kind === "file" ? "File" : "Course"} ${item.number}`, text };
  });

  const suggestChanges: LearnSourceReviewService["Service"]["suggestChanges"] = Effect.fn(
    "LearnSourceReviewService.suggestChanges",
  )(function* ({ modelSelection, sourceId, ...course }) {
    const { workspaceRoot } = yield* learn.readLessonTexts(course);
    const { courseUid } = yield* requireCourse(workspaceRoot);
    const review = Effect.gen(function* () {
      yield* requireIdle(yield* requireCourse(workspaceRoot));
      const source = yield* readSource(courseUid, sourceId);
      const texts = yield* learn.readLessonTexts(course);
      if (texts.lessons.length === 0) return { proposedPatches: [], summary: "" };

      const answer = yield* Effect.gen(function* () {
        const settings = yield* serverSettings.getSettings;
        // An empty folder, so a CLI provider cannot look at the course or the learner's notes.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "heurel-learn-source-review-",
        });
        return yield* textGeneration.proposeLearnSourcePatches({
          cwd,
          sourceLabel: source.label,
          sourceText: source.text,
          lessons: texts.lessons,
          modelSelection: modelSelection ?? settings.textGenerationModelSelection,
          responseTimeout: SUGGEST_RESPONSE_TIMEOUT,
        });
      }).pipe(
        Effect.scoped,
        // Provider errors and nested HTTP spans can echo the learner's source.
        Effect.withTracerEnabled(false),
        Effect.mapError((cause) => classifyLearnGenerationFailure("proposeSourcePatches", cause)),
        Effect.tapError(({ operation, reason }) =>
          Effect.logWarning("Learn source review failed", { operation, reason }),
        ),
      );

      // The learner can have removed the source while the model read it.
      yield* readSource(courseUid, sourceId);
      const proposedPatches = yield* learn.proposePatches({
        ...course,
        sourceId,
        patches: toSourcePatches(answer.suggestions, texts),
      });
      return { proposedPatches, summary: answer.summary };
    });
    return yield* reviews.withLock(courseUid, review);
  });

  return LearnSourceReviewService.of({ suggestChanges });
});

export const layer = Layer.effect(LearnSourceReviewService, make).pipe(
  Layer.provide(Layer.mergeAll(LearnDraftRepository.layer, LearnRegistryRepository.layer)),
);
