import {
  type ComposerContextId,
  LEARN_SLUG_PATTERN,
  type LearnDraft,
  type LearnMaterial,
} from "@heurel/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  replaceComposerContextReferences,
} from "@heurel/shared/composerContextReferences";
import { learnMaterialLabel } from "@heurel/shared/learnMaterials";

/** A whole file or course that the learner named in their topic. */
export const LEARN_MATERIAL_REFERENCE_KIND = "learn-material";
/** One lesson of a linked course. Its course is the item that the tutor reads. */
export const LEARN_LESSON_REFERENCE_KIND = "learn-lesson";

export const LEARN_TOPIC_MAX_CHARS = 300;

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

export const formatLearnMaterialReference = (item: Pick<LearnMaterial, "sourceId" | "name">) =>
  formatComposerContextReference({
    kind: LEARN_MATERIAL_REFERENCE_KIND,
    contextId: item.sourceId as string as ComposerContextId,
    label: item.name,
  });

export const formatLearnLessonReference = (
  course: Pick<LearnMaterial, "sourceId">,
  lesson: { readonly slug: string; readonly title: string },
) =>
  formatComposerContextReference({
    kind: LEARN_LESSON_REFERENCE_KIND,
    contextId: `${course.sourceId}_${lesson.slug}` as ComposerContextId,
    label: lesson.title,
  });

/** Which item, and which of its lessons, a reference names. */
export function parseLearnTopicReference(reference: {
  readonly kind: string;
  readonly contextId: string;
}): { readonly sourceId: string; readonly lessonSlug?: string } | null {
  if (reference.kind === LEARN_MATERIAL_REFERENCE_KIND) return { sourceId: reference.contextId };
  if (reference.kind !== LEARN_LESSON_REFERENCE_KIND) return null;
  const split = reference.contextId.indexOf("_");
  const lessonSlug = reference.contextId.slice(split + 1);
  return split > 0 && LEARN_SLUG_PATTERN.test(lessonSlug)
    ? { sourceId: reference.contextId.slice(0, split), lessonSlug }
    : null;
}

/** The IDs of the items that the learner's text names, each once. */
export const learnTopicSourceIds = (topicText: string): ReadonlySet<string> =>
  new Set(
    collectComposerContextReferences(topicText).flatMap((reference) => {
      const target = parseLearnTopicReference(reference);
      return target === null ? [] : [target.sourceId];
    }),
  );

/**
 * The topic that models get. A file becomes "File 1", never its real name, which can be private.
 * Quoted titles rather than a sentence keep the learner's language the only one in it.
 */
export function learnTopicFromText(
  topicText: string,
  materials: ReadonlyArray<LearnMaterial>,
): string {
  const items = new Map(materials.map((item) => [item.sourceId as string, item]));
  return collapse(
    replaceComposerContextReferences(topicText, (reference) => {
      const target = parseLearnTopicReference(reference);
      const item = target === null ? undefined : items.get(target.sourceId);
      if (target === null || item === undefined) return "";
      if (item.kind === "file") return learnMaterialLabel(item);
      return target.lessonSlug === undefined
        ? `"${item.name}"`
        : `"${reference.label}" ("${item.name}")`;
    }),
  );
}

/** The learner's topic as they see it, with the real names. For their screen only. */
export function learnDraftTopicForDisplay(
  draft: Pick<LearnDraft, "topic" | "topicText" | "unsentTopic">,
): string | undefined {
  if (draft.topicText === undefined) return draft.unsentTopic ?? draft.topic;
  return (
    collapse(replaceComposerContextReferences(draft.topicText, ({ label }) => label)) || undefined
  );
}
