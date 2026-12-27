import {
  LEARN_CHECK_MAX_FILE_BYTES,
  LEARN_SLUG_PATTERN,
  type LearnDraft,
  type LearnMaterial,
  type LearnMaterialList,
  type LearnMaterialProblem,
  type LearnLibraryCourse,
  type LearnTreeSnapshot,
  LEARN_MATERIAL_MAX_FILES,
  LEARN_MATERIAL_MAX_COURSES,
  LEARN_MATERIAL_MAX_TOTAL_BYTES,
} from "@heurel/contracts/learn";
import type { ComposerContextId } from "@heurel/contracts/composerContext";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  type ComposerContextReferenceOccurrence,
} from "@heurel/shared/composerContextReferences";
import { learnMaterialKey, learnMaterialLabel } from "@heurel/shared/learnMaterials";
import { pageAddressKey, pageSite, parsePageAddress } from "@heurel/shared/pageAddress";
import { ensureInlineContextReferences } from "./composerEditor/inlineContextReferences.ts";

/** A whole file or course that the learner named in their topic. */
export const LEARN_MATERIAL_REFERENCE_KIND = "learn-material";
/** One lesson of a linked course. Its course is the item that the tutor reads. */
export const LEARN_LESSON_REFERENCE_KIND = "learn-lesson";

const LEARN_TOPIC_MAX_CHARS = 300;
const LEARN_TOPIC_TEXT_MAX_CHARS = 8000;

export function learnPlanMatches(draft: LearnDraft, topic: string) {
  return draft.wizard?.topic === topic && draft.wizard.materialKey === learnMaterialKey(draft);
}

type MaterialSize = Pick<LearnMaterial, "kind" | "sizeBytes">;
export function learnMaterialLimit(
  items: readonly MaterialSize[],
  next: MaterialSize,
): LearnMaterialProblem | null {
  const same = items.filter((item) => item.kind === next.kind);
  if (next.kind === "course")
    return same.length >= LEARN_MATERIAL_MAX_COURSES ? "too-many-courses" : null;
  if ((next.sizeBytes ?? 0) > LEARN_CHECK_MAX_FILE_BYTES) return "too-large";
  if (same.length >= LEARN_MATERIAL_MAX_FILES) return "too-many-files";
  if (
    same.reduce((total, item) => total + (item.sizeBytes ?? 0), next.sizeBytes ?? 0) >
    LEARN_MATERIAL_MAX_TOTAL_BYTES
  )
    return "too-much-together";
  return null;
}

// Topics are plain text. Chat's Markdown parser skips closed fences, where a private file
// name would otherwise pass straight through to the tutor. References never span lines.
function topicReferences(text: string) {
  if (!text.includes("```") && !text.includes("~~~")) return collectComposerContextReferences(text);
  return Array.from(text.matchAll(/[^\r\n]+/g)).flatMap((line) =>
    collectComposerContextReferences(line[0]).map((ref) => ({
      ...ref,
      start: ref.start + line.index,
      end: ref.end + line.index,
    })),
  );
}

export function replaceLearnTopicReferences(
  text: string,
  replace: (ref: ComposerContextReferenceOccurrence) => string,
) {
  let start = 0;
  let result = "";
  for (const ref of topicReferences(text)) {
    result += text.slice(start, ref.start) + replace(ref);
    start = ref.end;
  }
  return result + text.slice(start);
}

export function learnTopicStarter(starter: string, text: string) {
  return [starter, ...topicReferences(text).map((ref) => ref.source)].join(" ");
}

export function learnTopicEdit(text: string, items: readonly LearnMaterial[]) {
  const ids = learnTopicSourceIds(text);
  const topic = learnTopicFromText(text, items);
  return {
    topic,
    topicText: ids.size ? text : undefined,
    hasWords: /[\p{Letter}\p{Number}]/u.test(replaceLearnTopicReferences(text, () => "")),
    tooLong: topic.length > LEARN_TOPIC_MAX_CHARS || text.length > LEARN_TOPIC_TEXT_MAX_CHARS,
    attached: items.filter((item) => ids.has(item.sourceId)),
  };
}

export function reconcileLearnTopic(
  text: string,
  items: readonly LearnMaterial[],
  shown: ReadonlySet<string>,
) {
  const ids = learnTopicSourceIds(text);
  const omitted = items.filter((item) => !ids.has(item.sourceId));
  return {
    text: ensureInlineContextReferences(
      text,
      omitted
        .filter((item) => !shown.has(item.sourceId))
        .map((item) => ({
          kind: LEARN_MATERIAL_REFERENCE_KIND,
          contextId: item.sourceId,
          label: item.page?.site ?? item.name,
        })),
    ),
    remove: omitted.filter((item) => shown.has(item.sourceId)),
  };
}

export function learnTopicCourses(
  courses: readonly LearnLibraryCourse[],
  drafts: readonly LearnDraft[],
  exclude?: { courseUid: string; materials: readonly LearnMaterial[] },
) {
  const writing = new Set(
    drafts
      .filter((draft) => draft.phase === "generating")
      .map((draft) => draft.destination?.courseUid),
  );
  return courses
    .filter(
      (course) =>
        !course.issue &&
        !writing.has(course.courseUid) &&
        course.courseUid !== exclude?.courseUid &&
        !exclude?.materials.some((item) => item.courseUid === course.courseUid),
    )
    .sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? ""));
}

export type LearnTopicSuggestion =
  | { id: string; label: string; file: LearnMaterial }
  | {
      id: string;
      label: string;
      course: LearnLibraryCourse;
      lesson?: { slug: string; title: string; chapter: number };
    };

export function learnTopicSuggestions(
  courses: readonly LearnLibraryCourse[],
  trees: readonly (LearnTreeSnapshot | null)[],
  materials: readonly LearnMaterial[],
  query: string,
  coursesOnly: boolean,
) {
  const rows: LearnTopicSuggestion[] = [];
  for (const [i, course] of courses.entries()) {
    rows.push({ id: course.courseUid, label: course.title, course });
    const tree = trees[i];
    if (coursesOnly || !tree) continue;
    const chapters = new Map(tree.clusters?.map((cluster, index) => [cluster.id, index + 1]));
    for (const { slug, title, cluster } of tree.nodes) {
      rows.push({
        id: course.courseUid + "/" + slug,
        label: title,
        course,
        lesson: { slug, title, chapter: (cluster && chapters.get(cluster)) || chapters.size + 1 },
      });
    }
  }
  if (!coursesOnly)
    for (const file of materials) {
      if (file.kind === "file") rows.push({ id: "file/" + file.sourceId, label: file.name, file });
    }
  const needle = query.toLowerCase().trim();
  const rank = (row: LearnTopicSuggestion) => {
    const name = row.label.toLowerCase();
    return name.startsWith(needle)
      ? 0
      : name.includes(needle)
        ? 1
        : "course" in row && row.course.title.toLowerCase().includes(needle)
          ? 2
          : 3;
  };
  return rows
    .filter((row) => rank(row) < 3)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 60);
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

export const formatLearnMaterialReference = (
  item: Pick<LearnMaterial, "sourceId" | "name" | "page">,
) =>
  formatComposerContextReference({
    kind: LEARN_MATERIAL_REFERENCE_KIND,
    contextId: item.sourceId as string as ComposerContextId,
    label: item.page?.site ?? item.name,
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

export function resolveLearnTopicReferences(
  text: string,
  added: ReadonlyMap<string, LearnMaterial>,
) {
  return replaceLearnTopicReferences(text, (reference) => {
    const target = parseLearnTopicReference(reference);
    const item = target && added.get(target.sourceId);
    if (!item) return text.slice(reference.start, reference.end);
    return target.lessonSlug
      ? formatLearnLessonReference(item, { slug: target.lessonSlug, title: reference.label })
      : formatLearnMaterialReference(item);
  });
}

/** Where a topic names an item, so a chip can be swapped for another. */
export function findLearnTopicReference(text: string, sourceId: string) {
  return topicReferences(text).find(
    (reference) => parseLearnTopicReference(reference)?.sourceId === sourceId,
  );
}

const ADDRESS_IN_TEXT =
  /(?<![\p{L}\p{N}@./-])(?:https?:\/\/|www\.)[^\s<>"“”„«»、。，；：！？「」『』（）،؛؟۔।]+/giu;

/** Punctuation after an address belongs to the sentence, and so does a bracket it did not open. */
function trimAddress(text: string): string {
  const trimmed = text.replace(/[.,;:!?'’*`…]+$/u, "");
  const last = trimmed.at(-1);
  const open = last === ")" ? "(" : last === "]" ? "[" : undefined;
  const isUnopened = open !== undefined && trimmed.split(last!).length > trimmed.split(open).length;
  return isUnopened ? trimAddress(trimmed.slice(0, -1)) : trimmed;
}

/** The first address in the topic's words that Heurel can offer to read, and where it is. */
export function findLearnPageOffer(text: string, hidden: ReadonlySet<string>) {
  const references = topicReferences(text);
  for (const match of text.matchAll(ADDRESS_IN_TEXT)) {
    const start = match.index;
    if (references.some((reference) => start >= reference.start && start < reference.end)) continue;
    const address = trimAddress(match[0]);
    const url = parsePageAddress(address);
    if (url === undefined) continue;
    const key = pageAddressKey(url);
    if (!hidden.has(key))
      return { url: url.href, site: pageSite(url), key, start, end: start + address.length };
  }
  return null;
}

/** What a learner can do about a page that could not be read. Removing it is always possible. */
export type LearnPageRecovery = "retry" | "edit" | "paste" | "file";

export function learnPageRecoveries(
  problem: LearnMaterialProblem = "failed",
): readonly LearnPageRecovery[] {
  switch (problem) {
    case "bad-address":
    case "no-such-site":
    case "page-not-found":
      return ["edit"];
    case "no-connection":
    case "site-down":
    case "failed":
      return ["retry"];
    case "timeout":
      return ["retry", "paste"];
    case "video":
      return ["paste"];
    case "encrypted":
      return ["file"];
    case "private-address":
    case "needs-sign-in":
    case "site-refused":
    case "needs-browser":
    case "no-text":
    case "only-pictures":
    case "too-large":
    case "unsupported":
    case "unreadable":
      return ["paste", "file"];
    default:
      return [];
  }
}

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
    topicReferences(topicText).flatMap((reference) => {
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
    replaceLearnTopicReferences(topicText, (reference) => {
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
  return collapse(replaceLearnTopicReferences(draft.topicText, ({ label }) => label)) || undefined;
}

export function parseLearnFileHref(href: string) {
  return /^#learn-file\/([a-z0-9-]{1,64})$/.exec(href)?.[1] ?? null;
}

export function resolveLearnFileSource(
  sourceId: string,
  label: string,
  list: LearnMaterialList | undefined,
) {
  if (!list) return { state: "unavailable" } as const;
  const match = /^File ([1-9]\d{0,8})(?:, page ([1-9]\d{0,8}))?$/i.exec(label.trim());
  const item = list.materials.find((entry) => entry.sourceId === sourceId);
  if (item) {
    return {
      state: item.missing ? "missing" : "present",
      item,
      page: match?.[2],
    } as const;
  }
  const removed = list.removed.find((entry) => entry.sourceId === sourceId);
  return removed
    ? ({ state: "removed", number: removed.number } as const)
    : ({ state: "unknown", number: match?.[1] } as const);
}

export function learnHasMaterial(
  list: LearnMaterialList | undefined,
  tree: LearnTreeSnapshot | null,
) {
  return list?.materials.some((item) => !item.needsConsent && !item.missing) ?? tree?.hasMaterial;
}
