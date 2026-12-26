import type {
  LearnDraft,
  LearnGlossaryEntry,
  LearnMaterial,
  LearnTreeSnapshot,
} from "@heurel/contracts";

/** The only name of an item that lessons and models get. */
export const learnMaterialLabel = (item: Pick<LearnMaterial, "number">) => `File ${item.number}`;

/** A draft's files and courses, in the order they were added. */
export function learnDraftMaterials(
  draft: Pick<LearnDraft, "sources" | "linkedCourses">,
): ReadonlyArray<LearnMaterial> {
  const files = draft.sources.flatMap((source): LearnMaterial[] => {
    const { kind, label, number, sourceId, sizeBytes, pages, textPages, cut, needsConsent } =
      source;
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

type CourseTree = Pick<
  LearnTreeSnapshot,
  "title" | "goal" | "targetApp" | "nodes" | "clusters" | "mistakes" | "resultsIssue"
>;

const isPassedAlone = (node: CourseTree["nodes"][number]) =>
  node.testedOut === true || node.status === "owned";

export function learnCourseMaterialProgress(tree: CourseTree) {
  return {
    passed: tree.resultsIssue === undefined ? tree.nodes.filter(isPassedAlone).length : 0,
    total: tree.nodes.length,
  };
}

/**
 * What a new course may know about an older one: what it taught, and what the learner showed there.
 * Never an answer, an exercise, a lesson's text, or a date.
 */
export function formatLearnCourseMaterial(
  tree: CourseTree,
  glossary: ReadonlyArray<LearnGlossaryEntry>,
): string {
  const openMistakes = new Map(
    (tree.mistakes ?? [])
      .filter((mistake) => mistake.status === "active" || mistake.status === "retrying")
      .map((mistake) => [mistake.nodeSlug, mistake.category]),
  );
  const resultOf = (node: CourseTree["nodes"][number]) => {
    if (tree.resultsIssue !== undefined) return "no result known";
    const mistake = openMistakes.get(node.slug);
    if (mistake !== undefined) return `open mistake (${mistake})`;
    if (isPassedAlone(node)) return "passed alone";
    return node.status === "assisted" || node.status === "verified"
      ? "passed with help"
      : "no result";
  };
  const clusters = tree.clusters ?? [];
  const known = new Set<string>(clusters.map((cluster) => cluster.id));
  const chapters = [
    ...clusters.map(({ id, title }) => ({
      title,
      nodes: tree.nodes.filter((node) => node.cluster === id),
    })),
    {
      title: clusters.length === 0 ? "Lessons" : "Other lessons",
      nodes: tree.nodes.filter((node) => node.cluster === undefined || !known.has(node.cluster)),
    },
  ].filter((chapter) => chapter.nodes.length > 0);
  return [
    `Course that the learner already has: ${tree.title}`,
    ...(tree.goal === undefined ? [] : [`Goal: ${tree.goal}`]),
    ...(tree.targetApp === undefined ? [] : [`Practised in: ${tree.targetApp}`]),
    "After each lesson stands what the learner showed there.",
    ...chapters.flatMap((chapter) => [
      "",
      `## ${chapter.title}`,
      ...chapter.nodes.map((node) => `- ${node.title}: ${resultOf(node)}`),
    ]),
    ...(glossary.length === 0
      ? []
      : ["", `Words it explained: ${glossary.map((entry) => entry.term).join(", ")}`]),
  ].join("\n");
}
