/** The only name of an item that lessons and models get. */
export const learnMaterialLabel = (item: Pick<LearnMaterial, "number">) => `File ${item.number}`;

/** A draft's files and courses, in the order they were added. */
export function learnDraftMaterials(
  draft: Pick<LearnDraft, "sources" | "linkedCourses">,
): ReadonlyArray<LearnMaterial> {
  const files = draft.sources.flatMap((source): LearnMaterial[] => {
    const { kind, label, number, sourceId, sizeBytes, pages, textPages, cut } = source;
    const { addedAt, needsConsent, page } = source;
    if (kind !== "file" || number === undefined) return [];
    return [
      {
        sourceId,
        kind,
        number,
        name: label ?? learnMaterialLabel({ number }),
        ...(sizeBytes === undefined ? {} : { sizeBytes }),
        ...(pages === undefined ? {} : { pages }),
        ...(textPages === undefined ? {} : { textPages }),
        ...(cut === undefined ? {} : { cut }),
        ...(needsConsent === undefined ? {} : { needsConsent }),
        ...(page === undefined ? {} : { page }),
        ...(addedAt === undefined ? {} : { addedAt }),
      },
    ];
  });
  const courses = draft.linkedCourses.flatMap((link): LearnMaterial[] => {
    const { course, number, needsConsent, progress, sourceId, title } = link;
    if (sourceId === undefined || number === undefined) return [];
    return [
      {
        sourceId,
        kind: "course",
        number,
        name: title ?? course.courseId,
        ...(course.courseUid === undefined ? {} : { courseUid: course.courseUid }),
        ...(progress === undefined ? {} : { progress }),
        ...(needsConsent === undefined ? {} : { needsConsent }),
      },
    ];
  });
  return [...files, ...courses].sort((a, b) => a.number - b.number);
}

/**
 * Which items the tutor's questions were written from. An item that waits for the learner's
 * consent was not read, so allowing it asks for new questions.
 */
export function learnMaterialKey(draft: Pick<LearnDraft, "sources" | "linkedCourses">) {
  const ids = learnDraftMaterials(draft)
    .filter((item) => item.needsConsent !== true)
    .map((item) => item.sourceId);
  return ids.length === 0 ? undefined : ids.join(",");
}

const FILE_TYPES: Record<string, string> = {
  pdf: "PDF",
  docx: "Word",
  pptx: "PowerPoint",
  xlsx: "Excel",
};

/**
 * For each text that was read from a web page before another one of the same address: the number of
 * the newest. Needs the addresses, which only `learn.listMaterials` has.
 */
export function newerLearnPages(
  items: ReadonlyArray<Pick<LearnMaterial, "number" | "page">>,
): ReadonlyMap<number, number> {
  const versions = Map.groupBy(
    items.flatMap(({ number, page }) => {
      const url = page?.url === undefined ? undefined : parsePageAddress(page.url);
      return page === undefined || url === undefined
        ? []
        : [{ number, readAt: Date.parse(page.readAt), key: pageAddressKey(url) }];
    }),
    ({ key }) => key,
  );
  return new Map(
    [...versions.values()].flatMap((texts) => {
      const [newest, ...older] = texts.sort((a, b) => b.readAt - a.readAt || b.number - a.number);
      return older.map(({ number }): [number, number] => [number, newest!.number]);
    }),
  );
}

/**
 * "File 1 (PDF, 34 pages)": all that a model learns about an item besides its text. Of a web page
 * it also gets the site, which helps it judge the text, but never the address or the title.
 */
export function describeLearnMaterial(
  item: Pick<LearnMaterial, "number" | "kind" | "name" | "pages" | "cut" | "page">,
  newerNumber?: number,
): string {
  if (item.kind === "course") {
    return `${learnMaterialLabel(item)} (a course the learner already has)`;
  }
  const extension = item.name.split(".").at(-1)?.toLowerCase() ?? "";
  const { page } = item;
  // A page's title can end like a file's name.
  const type = page?.type === "html" ? "web page" : (FILE_TYPES[extension] ?? "text");
  const facts = [
    page === undefined ? type : `${type} from ${page.site}`,
    ...(page === undefined ? [] : [`read ${page.readAt.slice(0, 10)}`]),
    ...(item.pages === undefined ? [] : [`${item.pages} pages`]),
    ...(newerNumber === undefined
      ? []
      : [`older version of ${learnMaterialLabel({ number: newerNumber })}`]),
    ...(item.cut === true ? ["only the first part could be read"] : []),
  ];
  return `${learnMaterialLabel(item)} (${facts.join(", ")})`;
}

const PAGE_BREAK = "\f";
const OUTLINE_LINE_MAX_CHARS = 100;

/** Only a PDF has pages; an old text file can hold the same page break and is still one text. */
const splitLearnPages = (item: Pick<LearnMaterial, "pages">, text: string) =>
  item.pages === undefined ? [text] : text.split(PAGE_BREAK);

/** The first line of each page, or a text's own headings. */
export function learnMaterialOutline(
  item: Pick<LearnMaterial, "pages">,
  text: string,
): ReadonlyArray<string> {
  const pages = splitLearnPages(item, text);
  const lines =
    pages.length > 1
      ? pages.flatMap((page, index) => {
          const first = page.trimStart().split("\n", 1)[0]!.trim();
          return first === "" ? [] : [`page ${index + 1}: ${first}`];
        })
      : Array.from(text.matchAll(/^#{1,6}[ \t]+(\S.*)$/gm), (match) => match[1]!.trim());
  return lines.map((line) => clipText(line, OUTLINE_LINE_MAX_CHARS));
}

// Half an emoji serializes to a lone surrogate, which provider JSON parsers reject.
export const clipText = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

const REFERENCE_OUTLINE_MAX_CHARS = 600;

/**
 * Several items in one request of `maxChars`: each has its number, type, and headings, and the
 * room left is shared evenly. What a short item does not need goes to the longer ones.
 */
export function formatLearnReferences(
  items: ReadonlyArray<{ readonly item: LearnMaterial; readonly text: string }>,
  maxChars: number,
): string {
  const entries = items.map(({ item, text }) => {
    const outline = item.kind === "course" ? [] : learnMaterialOutline(item, text);
    const pages = splitLearnPages(item, text);
    return {
      head: [
        `## ${describeLearnMaterial(item)}`,
        ...(outline.length === 0
          ? []
          : [clipText(`Contents: ${outline.join(" | ")}`, REFERENCE_OUTLINE_MAX_CHARS)]),
        "",
      ].join("\n"),
      body:
        pages.length === 1
          ? text.trim()
          : pages.map((page, index) => `[page ${index + 1}]\n${page.trim()}`).join("\n"),
    };
  });
  const separator = "\n\n";
  let left =
    maxChars -
    entries.reduce((total, { head }) => total + head.length, 0) -
    separator.length * Math.max(0, entries.length - 1);
  const shares = new Map<(typeof entries)[number], number>();
  const shortestFirst = [...entries].sort((a, b) => a.body.length - b.body.length);
  shortestFirst.forEach((entry, index) => {
    const even = Math.max(0, Math.floor(left / (entries.length - index)));
    const share = Math.min(entry.body.length, even);
    shares.set(entry, share);
    left -= share;
  });
  return entries
    .map((entry) => entry.head + clipText(entry.body, shares.get(entry)!))
    .join(separator);
}

type CourseTree = Pick<
  LearnTreeSnapshot,
  | "title"
  | "goal"
  | "targetApp"
  | "nodes"
  | "clusters"
  | "mistakes"
  | "resultsIssue"
  | "relationships"
>;
type CourseNode = CourseTree["nodes"][number];

const isPassedAlone = (node: CourseNode) => node.testedOut === true || node.status === "owned";

/** A lesson the learner split for themselves belongs to them, not to the course. */
const courseLessons = (tree: CourseTree) => tree.nodes.filter((node) => !node.isOverlaySplit);

export function learnCourseMaterialProgress(tree: CourseTree) {
  if (tree.resultsIssue !== undefined) return undefined;
  const lessons = courseLessons(tree);
  return { passed: lessons.filter(isPassedAlone).length, total: lessons.length };
}

/** What another course may draw of this one: its map, never a result, a date, or a lesson's text. */
export function learnConnectedCoursePicture(
  tree: CourseTree,
  codes: ReadonlyMap<string, string>,
): LearnConnectedCoursePicture {
  const lessons = courseLessons(tree);
  const inPicture = new Set(lessons.map((node) => node.slug));
  return {
    title: tree.title,
    clusters: (tree.clusters ?? []).map(({ id, title, color }) => ({ id, title, color })),
    lessons: lessons.map((node) => {
      const { lessonId, slug, title, cluster, kind, role, landmark, parentSlug } = node;
      const code = codes.get(slug);
      return {
        ...(lessonId === undefined ? {} : { id: lessonId }),
        slug,
        ...(code === undefined ? {} : { code }),
        title,
        written: node.readiness !== "planned",
        ...(cluster === undefined ? {} : { cluster }),
        ...(kind === undefined ? {} : { kind }),
        ...(role === undefined ? {} : { role }),
        ...(landmark === undefined ? {} : { landmark }),
        prerequisites: (node.prerequisites ?? []).filter((prerequisite) =>
          inPicture.has(prerequisite),
        ),
        ...(parentSlug === undefined || !inPicture.has(parentSlug) ? {} : { parentSlug }),
      };
    }),
    relationships: (tree.relationships ?? []).filter(
      ({ from, to }) => inPicture.has(from) && inPicture.has(to),
    ),
  };
}

export function learnConnectedResults(tree: CourseTree): LearnConnectedResults {
  if (tree.resultsIssue !== undefined) return null;
  return Object.fromEntries(
    courseLessons(tree).map((node): [string, LearnConnectedLessonResult] => [
      node.slug,
      isPassedAlone(node)
        ? "alone"
        : node.status === "assisted" || node.status === "verified"
          ? "helped"
          : "none",
    ]),
  );
}

/**
 * The same text for the same map however the picture was built: every key is written here in a
 * fixed order. A lesson's `id` and `code` are left out because they name it rather than draw it.
 */
export function learnConnectedFingerprintText(picture: LearnConnectedCoursePicture): string {
  return JSON.stringify({
    title: picture.title,
    clusters: picture.clusters.map(({ id, title, color }) => ({ id, title, color })),
    lessons: picture.lessons.map((lesson) => ({
      slug: lesson.slug,
      title: lesson.title,
      written: lesson.written,
      cluster: lesson.cluster,
      kind: lesson.kind,
      role: lesson.role,
      landmark: lesson.landmark,
      prerequisites: lesson.prerequisites,
      parentSlug: lesson.parentSlug,
    })),
    relationships: picture.relationships.map(({ from, to, kind }) => ({ from, to, kind })),
  });
}

/**
 * What a new course may know about an older one: what it taught, and what the learner showed there.
 * Never an answer, an exercise, a lesson's text, or a date.
 */
export function formatLearnCourseMaterial(
  tree: CourseTree,
  glossary: ReadonlyArray<LearnGlossaryEntry>,
  codes?: ReadonlyMap<string, string>,
): string {
  const openMistakes = new Map(
    (tree.mistakes ?? [])
      .filter((mistake) => mistake.status === "active" || mistake.status === "retrying")
      .map((mistake) => [mistake.nodeSlug, mistake.category]),
  );
  const resultOf = (node: CourseNode) => {
    if (tree.resultsIssue !== undefined) return "no result known";
    const mistake = openMistakes.get(node.slug);
    if (mistake !== undefined) return `open mistake (${mistake})`;
    if (isPassedAlone(node)) return "passed alone";
    return node.status === "assisted" || node.status === "verified"
      ? "passed with help"
      : "no result";
  };
  const lessons = courseLessons(tree);
  const hasCodes = lessons.some((node) => codes?.has(node.slug));
  const clusters = tree.clusters ?? [];
  const known = new Set<string>(clusters.map((cluster) => cluster.id));
  const chapters = [
    ...clusters.map(({ id, title }) => ({
      title,
      nodes: lessons.filter((node) => node.cluster === id),
    })),
    {
      title: clusters.length === 0 ? "Lessons" : "Other lessons",
      nodes: lessons.filter((node) => node.cluster === undefined || !known.has(node.cluster)),
    },
  ].filter((chapter) => chapter.nodes.length > 0);
  return [
    `Course that the learner already has: ${tree.title}`,
    ...(tree.goal === undefined ? [] : [`Goal: ${tree.goal}`]),
    ...(tree.targetApp === undefined ? [] : [`Practised in: ${tree.targetApp}`]),
    hasCodes
      ? "After each lesson stands its code (for buildsOn) and what the learner showed there."
      : "After each lesson stands what the learner showed there.",
    ...chapters.flatMap((chapter) => [
      "",
      `## ${chapter.title}`,
      ...chapter.nodes.map((node) => {
        const code = codes?.get(node.slug);
        return code === undefined
          ? `- ${node.title}: ${resultOf(node)}`
          : `- ${node.title} [${code}]: ${resultOf(node)}`;
      }),
    ]),
    ...(glossary.length === 0
      ? []
      : ["", `Words it explained: ${glossary.map((entry) => entry.term).join(", ")}`]),
  ].join("\n");
}
import type {
  LearnConnectedCoursePicture,
  LearnConnectedLessonResult,
  LearnConnectedResults,
  LearnDraft,
  LearnGlossaryEntry,
  LearnMaterial,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";

import { pageAddressKey, parsePageAddress } from "./pageAddress.ts";
