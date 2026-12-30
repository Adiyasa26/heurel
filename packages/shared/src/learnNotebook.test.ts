import type { LearnNoteRecord } from "@heurel/contracts/learn";
import { LearnCourseId, LearnSlug } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { formatLearnNotebookMarkdown, sortLearnNotebook } from "./learnNotebook.ts";

const course = {
  title: "Stock basics",
  // The map lists its lessons in another order than its chapters.
  clusters: [
    { id: "bad-weeks", title: "Bad weeks" },
    { id: "enough", title: "Keeping enough" },
  ],
  nodes: [
    { slug: "lead", title: "Lead time", cluster: "enough" },
    { slug: "safety", title: "Safety stock", cluster: "bad-weeks" },
    { slug: "reorder", title: "Reorder point", cluster: "enough" },
  ],
};

const note = (
  id: string,
  {
    minute = 0,
    slug,
    start,
    ...rest
  }: { slug?: string; start?: number; minute?: number } & Partial<
    Pick<LearnNoteRecord, "orphaned">
  > = {},
): LearnNoteRecord => {
  const at = `2026-12-30T10:0${minute}:00.000Z`;
  return {
    id,
    kind: "note",
    courseId: LearnCourseId.make("stock-basics"),
    ...(slug === undefined ? {} : { nodeSlug: LearnSlug.make(slug) }),
    ...(start === undefined
      ? {}
      : {
          anchor: { text: `${id} one\n${id} two`, start, end: start + 1, prefix: "", suffix: "" },
        }),
    body: `Body of ${id}`,
    isPrivate: false,
    createdAt: at,
    updatedAt: at,
    ...rest,
  };
};

const startOf = (record: LearnNoteRecord) =>
  record.kind === "journal" ? undefined : record.anchor?.start;

describe("learnNotebook", () => {
  it("reads like the course: course notes, then chapter, lesson and passage", () => {
    const sorted = sortLearnNotebook(
      course,
      [
        note("gone", { slug: "lead", start: 1, orphaned: true }),
        note("removed-lesson", { slug: "old" }),
        note("safety", { slug: "safety", start: 0 }),
        note("reorder", { slug: "reorder", start: 0 }),
        note("lead-loose", { slug: "lead", minute: 1 }),
        note("lead-late", { slug: "lead", start: 90 }),
        note("lead-same-later", { slug: "lead", start: 5, minute: 9 }),
        note("lead-same", { slug: "lead", start: 5, minute: 2 }),
        note("course", { minute: 8 }),
      ],
      startOf,
    );
    expect(sorted.map(({ id }) => id)).toEqual([
      "course",
      "lead-same",
      "lead-same-later",
      "lead-late",
      "lead-loose",
      "reorder",
      "safety",
      "gone",
      "removed-lesson",
    ]);
  });

  it("copies notes under their chapter and lesson, with the passage as a quote", () => {
    const question: LearnNoteRecord = {
      ...note("asked"),
      kind: "margin-qa",
      nodeSlug: LearnSlug.make("lead"),
      anchor: { text: "needs 80", start: 1, end: 9, prefix: "", suffix: "" },
      turns: [
        {
          id: "turn-1",
          question: "Why 80?",
          answer: "- 10 a day\n- for 8 days",
          createdAt: "2026-12-30T10:00:00.000Z",
        },
      ],
    };
    const labels = {
      courseNotes: "Course notes",
      otherLessons: "Other lessons",
      changed: "Text changed",
      question: "Question:",
    };
    expect(
      formatLearnNotebookMarkdown(
        course,
        [note("course"), question, note("quoted", { slug: "lead", start: 20 })],
        labels,
      ),
    ).toBe(`# Stock basics

## Course notes

Body of course

## Keeping enough

### Lead time

> needs 80

**Question:** Why 80?

- 10 a day
- for 8 days

---

> quoted one
> quoted two

Body of quoted
`);

    const typed = (body: string, slug: string): LearnNoteRecord => ({
      ...note("typed", { slug, orphaned: slug === "lead" }),
      kind: "note",
      body,
    });
    const text = formatLearnNotebookMarkdown(
      { ...course, title: "Array<T>" },
      [typed("# not a title\n```sh\n# a comment", "safety"), typed("After it", "lead")],
      labels,
    );
    expect(text).toContain("# Array\\<T\\>\n");
    expect(text).toContain("\\# not a title\n```sh\n# a comment\n```\n\n## Text changed");
    expect(text).toContain("**Lead time**\n\nAfter it");
  });
});
