import type { LearnNoteRecord } from "@heurel/contracts/learn";

/** What the Notebook needs to know of a course map. A `LearnTreeSnapshot` has all of it. */
export interface LearnNotebookCourse {
  readonly title: string;
  readonly clusters?: ReadonlyArray<{ readonly id: string; readonly title: string }> | undefined;
  readonly nodes: ReadonlyArray<{
    readonly slug: string;
    readonly title: string;
    readonly cluster?: string | undefined;
  }>;
}

export interface LearnNotebookLesson {
  readonly slug: string;
  readonly title: string;
  readonly notes: ReadonlyArray<LearnNoteRecord>;
}

export interface LearnNotebookChapter {
  readonly id: string;
  /** Null for the lessons that belong to no chapter. */
  readonly title: string | null;
  readonly count: number;
  readonly lessons: ReadonlyArray<LearnNotebookLesson>;
}

export interface LearnNotebookGroups {
  readonly courseNotes: ReadonlyArray<LearnNoteRecord>;
  readonly chapters: ReadonlyArray<LearnNotebookChapter>;
  /** Notes whose lesson, or whose passage in it, is gone. */
  readonly changed: ReadonlyArray<LearnNoteRecord>;
}

/** Puts notes under their chapter and lesson. Notes of one lesson keep the order they come in. */
export function groupLearnNotebook(
  course: LearnNotebookCourse,
  items: ReadonlyArray<LearnNoteRecord>,
): LearnNotebookGroups {
  const slugs = new Set(course.nodes.map((node) => node.slug));
  const courseNotes: Array<LearnNoteRecord> = [];
  const changed: Array<LearnNoteRecord> = [];
  const byLesson = new Map<string, Array<LearnNoteRecord>>();
  for (const note of items) {
    if (note.orphaned === true || (note.nodeSlug !== undefined && !slugs.has(note.nodeSlug))) {
      changed.push(note);
    } else if (note.nodeSlug === undefined) {
      courseNotes.push(note);
    } else {
      const notes = byLesson.get(note.nodeSlug);
      if (notes === undefined) byLesson.set(note.nodeSlug, [note]);
      else notes.push(note);
    }
  }
  const titles = new Map(course.clusters?.map(({ id, title }) => [id, title]));
  const chapters = new Map<string, Array<LearnNotebookLesson>>();
  for (const { cluster, slug, title } of course.nodes) {
    const id = cluster !== undefined && titles.has(cluster) ? cluster : "";
    // A chapter stands where its first lesson does, also when that lesson has no notes.
    const lessons = chapters.get(id) ?? [];
    chapters.set(id, lessons);
    const notes = byLesson.get(slug);
    if (notes !== undefined) lessons.push({ slug, title, notes });
  }
  return {
    courseNotes,
    changed,
    chapters: [...chapters].flatMap(([id, lessons]) =>
      lessons.length === 0
        ? []
        : [
            {
              id,
              title: titles.get(id) ?? null,
              count: lessons.reduce((sum, { notes }) => sum + notes.length, 0),
              lessons,
            },
          ],
    ),
  };
}

export type LearnNotebookFilter = "all" | "questions" | "notes" | "journal" | "private";

const passesFilter: Record<LearnNotebookFilter, (note: LearnNoteRecord) => boolean> = {
  all: () => true,
  questions: ({ kind }) => kind === "margin-qa",
  notes: ({ kind }) => kind === "note",
  journal: ({ kind }) => kind === "journal",
  private: ({ isPrivate }) => isPrivate,
};

export const countLearnNotebook = (
  items: ReadonlyArray<LearnNoteRecord>,
  filter: LearnNotebookFilter,
): number => items.filter(passesFilter[filter]).length;

/** The notes that hold every word of `query`, in the note itself or in the title of its lesson. */
export function searchLearnNotebook(
  course: LearnNotebookCourse,
  items: ReadonlyArray<LearnNoteRecord>,
  { filter, query }: { readonly filter: LearnNotebookFilter; readonly query: string },
): ReadonlyArray<LearnNoteRecord> {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const titles = new Map(course.nodes.map(({ slug, title }) => [slug, title]));
  return items.filter((note) => {
    if (!passesFilter[filter](note)) return false;
    if (words.length === 0) return true;
    const text = [
      note.nodeSlug === undefined ? "" : titles.get(note.nodeSlug),
      note.kind === "journal" ? "" : note.anchor?.text,
      ...(note.kind === "margin-qa"
        ? note.turns.flatMap(({ answer, question }) => [question, answer])
        : [note.body]),
    ]
      .join("\n")
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const flatten = ({ changed, chapters, courseNotes }: LearnNotebookGroups) => [
  ...courseNotes,
  ...chapters.flatMap(({ lessons }) => lessons.flatMap(({ notes }) => notes)),
  ...changed,
];

/**
 * Reading order: notes on the course, then by chapter, lesson and passage. A note without a passage
 * comes after the others of its lesson. `startOf` says where a passage is in the lesson now.
 */
export function sortLearnNotebook(
  course: LearnNotebookCourse,
  items: ReadonlyArray<LearnNoteRecord>,
  startOf: (note: LearnNoteRecord) => number | undefined,
): ReadonlyArray<LearnNoteRecord> {
  const placed = items.map((note) => ({
    note,
    start: startOf(note) ?? Number.POSITIVE_INFINITY,
  }));
  const inLesson = [...placed]
    .sort((a, b) => {
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      if (a.note.createdAt === b.note.createdAt) return 0;
      return a.note.createdAt < b.note.createdAt ? -1 : 1;
    })
    .map(({ note }) => note);
  return flatten(groupLearnNotebook(course, inLesson));
}

/** The words that the copied text adds, in the learner's language. */
export interface LearnNotebookLabels {
  readonly courseNotes: string;
  readonly otherLessons: string;
  readonly changed: string;
  readonly question: string;
}

const quote = (text: string) =>
  text
    .trim()
    .split(/\r\n?|\n/)
    .map((line) => `> ${line}`.trimEnd())
    .join("\n");

/** Keeps a title one line of plain text, such as "Array<T>". */
const escapeTitle = (title: string) => title.replace(/\s+/g, " ").replace(/[\\`*_[\]<>#]/g, "\\$&");

/**
 * Closes a code block that the text leaves open, which would take in all that follows. In typed
 * text, a "#" at the start of a line was no heading on the page, so it does not become one.
 */
const formatText = (text: string, { isTyped = false } = {}) => {
  let open: string | undefined;
  const lines = text.split(/\r\n?|\n/).map((line) => {
    const [, fence, rest = ""] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (open !== undefined) {
      if (fence?.startsWith(open) && rest.trim() === "") open = undefined;
      return line;
    }
    if (fence !== undefined && (fence.startsWith("~") || !rest.includes("`"))) open = fence;
    return isTyped ? line.replace(/^( {0,3})(?=#{1,6}(\s|$))/, "$1\\") : line;
  });
  return [...lines, ...(open === undefined ? [] : [open])].join("\n");
};

const formatNote = (note: LearnNoteRecord, labels: LearnNotebookLabels, lesson?: string) =>
  [
    ...(lesson === undefined ? [] : [`**${escapeTitle(lesson)}**`]),
    ...(note.kind === "journal" || note.anchor === undefined
      ? []
      : [quote(formatText(note.anchor.text))]),
    ...(note.kind === "margin-qa"
      ? note.turns.flatMap(({ answer, question }) => [
          formatText(`**${labels.question}** ${question}`, { isTyped: true }),
          formatText(answer),
        ])
      : [formatText(note.body, { isTyped: true })]),
  ].join("\n\n");

/** The given notes as one Markdown text, in the order and under the headings of the Notebook. */
export function formatLearnNotebookMarkdown(
  course: LearnNotebookCourse,
  items: ReadonlyArray<LearnNoteRecord>,
  labels: LearnNotebookLabels,
): string {
  const { changed, chapters, courseNotes } = groupLearnNotebook(course, items);
  const titles = new Map(course.nodes.map(({ slug, title }) => [slug, title]));
  const formatNotes = (notes: ReadonlyArray<LearnNoteRecord>) =>
    notes
      .map((note) =>
        formatNote(
          note,
          labels,
          notes === changed && note.nodeSlug !== undefined ? titles.get(note.nodeSlug) : undefined,
        ),
      )
      .join("\n\n---\n\n");
  const hasChapters = chapters.some(({ title }) => title !== null);
  const section = (heading: string, notes: ReadonlyArray<LearnNoteRecord>) =>
    notes.length === 0 ? [] : [heading, formatNotes(notes)];
  return `${[
    `# ${escapeTitle(course.title)}`,
    ...section(`## ${labels.courseNotes}`, courseNotes),
    ...chapters.flatMap(({ lessons, title }) => [
      ...(hasChapters ? [`## ${title === null ? labels.otherLessons : escapeTitle(title)}`] : []),
      ...lessons.flatMap((lesson) =>
        section(`${hasChapters ? "###" : "##"} ${escapeTitle(lesson.title)}`, lesson.notes),
      ),
    ]),
    ...section(`## ${labels.changed}`, changed),
  ].join("\n\n")}\n`;
}
