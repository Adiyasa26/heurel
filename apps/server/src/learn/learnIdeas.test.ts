import type { LearnKnowledgeCourse, LearnKnowledgeLesson } from "@heurel/contracts/learn";
import { describe, expect, it } from "@effect/vitest";

import {
  EMPTY_IDEA_LINKS,
  joinIdeas,
  keepIdeasApart,
  learnIdeaCourses,
  learnIdeasAnswer,
  rememberLessonIds,
  separateIdea,
} from "./learnIdeas.ts";

type Lesson = Partial<LearnKnowledgeLesson> & { readonly title: string };

const course = (courseUid: string, ...lessons: ReadonlyArray<Lesson>): LearnKnowledgeCourse => ({
  courseUid,
  courseId: courseUid,
  title: courseUid,
  workspaceRoot: `/${courseUid}`,
  source: "available",
  isArchived: false,
  createdAt: "2026-12-30T10:00:00.000Z",
  readAt: "2026-12-30T10:00:00.000Z",
  chapters: [],
  lessons: lessons.map((lesson) => ({
    slug: lesson.title.toLowerCase().replaceAll(" ", "-"),
    kind: "article",
    written: true,
    hasCheck: false,
    state: "none",
    ...lesson,
  })),
});

const know = (...courses: ReadonlyArray<LearnKnowledgeCourse>) =>
  learnIdeaCourses(courses, new Map());
const at = (courseUid: string, slug = "loops") => ({ courseUid, slug });

/** Suggestions and ideas in short: which courses are asked about, and which are one. */
const show = (links: typeof EMPTY_IDEA_LINKS, courses: ReturnType<typeof know>) => {
  const answer = learnIdeasAnswer(links, courses);
  return {
    asked: answer.suggestions.map(
      ({ lesson, others }) => `${lesson.courseUid} + ${others.map((one) => one.courseUid).join()}`,
    ),
    ideas: answer.ideas.map(({ lessons }) => lessons.map((lesson) => lesson.courseUid).join()),
  };
};

const three = know(
  course("a", { title: "Loops" }),
  course("b", { title: "The loop" }, { title: "Loops in depth" }),
  course("c", { title: "Loops", state: "alone" }),
);
const inB = at("b", "the-loop");
const join = (links: typeof EMPTY_IDEA_LINKS, ...lessons: ReadonlyArray<ReturnType<typeof at>>) =>
  joinIdeas(links, three, { lessons, evenIfKeptApart: false, id: "idea" });

describe("learnIdeas", () => {
  it("suggests one pair, then the third lesson for the whole idea", () => {
    expect(show(EMPTY_IDEA_LINKS, three)).toEqual({ asked: ["c + a"], ideas: [] });
    const two = join(EMPTY_IDEA_LINKS, at("c"), at("a")).next!;
    expect(show(two, three)).toEqual({ asked: ["b + c,a"], ideas: ["c,a"] });
    const all = join(two, inB, at("c"), at("a")).next!;
    expect(show(all, three)).toEqual({ asked: [], ideas: ["b,c,a"] });
  });

  it("suggests only equal words, and never check-ins, final projects or copies", () => {
    const suggested = (a: Lesson, b: Lesson) =>
      show(EMPTY_IDEA_LINKS, know(course("a", a), course("b", b))).asked.length;
    const titles = [
      ["Loops", "The Loop!", 1],
      ["Queries in SQL", "SQL query", 0],
      ["Pointers to C", "Pointers to C++", 0],
      ["Class", "Clas", 0],
      ["Route limits", "The limit", 0],
      ["In and on", "To the", 0],
    ] as const;
    for (const [a, b, count] of titles) {
      expect([a, b, suggested({ title: a }, { title: b })]).toEqual([a, b, count]);
    }
    expect(suggested({ title: "Loops", kind: "quiz" }, { title: "Loops" })).toBe(0);
    expect(
      suggested({ title: "Loops", kind: "hands-on", role: "capstone" }, { title: "Loops" }),
    ).toBe(0);
    const pair = [course("a", { title: "Loops" }), course("b", { title: "Loops" })];
    // Both are copies of a course that is deleted.
    const copies = learnIdeaCourses(
      pair,
      new Map([
        ["a", "old"],
        ["b", "old"],
      ]),
    );
    expect(show(EMPTY_IDEA_LINKS, copies).asked).toEqual([]);
  });

  it("does not ask again about a lesson that is not the same, also through another member", () => {
    const noted = keepIdeasApart(EMPTY_IDEA_LINKS, three, { lesson: inB, others: [at("a")] }).next!;
    const apart = join(noted, at("a"), at("c")).next!;
    expect(show(apart, three)).toEqual({ asked: [], ideas: ["a,c"] });
    expect(join(apart, inB, at("a"), at("c")).outcome).toBe("kept-apart");
    const byHand = joinIdeas(apart, three, {
      lessons: [inB, at("a"), at("c")],
      evenIfKeptApart: true,
      id: "idea",
    });
    expect(byHand.next).toMatchObject({ apart: [], ideas: [{ lessons: { length: 3 } }] });

    const separated = separateIdea(byHand.next!, three, {
      lesson: at("a"),
      lessons: [inB, at("a"), at("c")],
    }).next!;
    expect(show(separated, three)).toEqual({ asked: [], ideas: ["b,c"] });
    const last = separateIdea(separated, three, { lesson: inB, lessons: [inB, at("c")] }).next!;
    expect(show(last, three)).toEqual({ asked: [], ideas: [] });
  });

  it("refuses what no longer fits the ideas that the learner saw", () => {
    const two = join(EMPTY_IDEA_LINKS, at("a"), at("c")).next!;
    const outcomes = [
      join(two, at("a"), inB),
      join(two, at("a"), at("c", "deleted")),
      keepIdeasApart(two, three, { lesson: at("a"), others: [at("c")] }),
      separateIdea(two, three, { lesson: at("a"), lessons: [at("a"), at("c"), inB] }),
      separateIdea(EMPTY_IDEA_LINKS, three, { lesson: at("a"), lessons: [at("a"), at("c")] }),
    ];
    expect(outcomes).toEqual(outcomes.map(() => ({ outcome: "changed" })));
    expect(join(EMPTY_IDEA_LINKS, at("a"), inB, at("b", "loops-in-depth"))).toEqual({
      outcome: "one-per-course",
    });
    // Two windows with the same answer are not a conflict.
    expect(join(two, at("c"), at("a"))).toEqual({ outcome: "saved" });
  });

  it("follows a lesson by its id, and by name only until it has one", () => {
    const a = course("a", { title: "Loops" });
    const saved = joinIdeas(
      EMPTY_IDEA_LINKS,
      know(a, course("b", { title: "Loops", lessonId: "id-1" })),
      { lessons: [at("a"), { ...at("b"), lessonId: "id-1" }], evenIfKeptApart: false, id: "idea" },
    ).next!;
    const later = know(
      course("a", { title: "Loops", lessonId: "id-9" }),
      // Renamed, and a new lesson has the old name.
      course(
        "b",
        { title: "Loops", lessonId: "id-2" },
        { title: "Repeating", lessonId: "id-1", state: "alone" },
      ),
    );
    expect(learnIdeasAnswer(saved, later).ideas[0]?.lessons).toEqual([
      { courseUid: "a", lessonId: "id-9", slug: "loops", title: "Loops", status: "here" },
      { courseUid: "b", lessonId: "id-1", slug: "repeating", title: "Repeating", status: "here" },
    ]);
    // The course got its ids, and was renamed before the learner decided anything else.
    const noted = rememberLessonIds(saved, course("a", { title: "Loops", lessonId: "id-9" }))!;
    const renamed = know(course("a", { title: "Repeating", lessonId: "id-9" }));
    expect(learnIdeasAnswer(noted, renamed).ideas[0]?.lessons[0]).toMatchObject({
      title: "Repeating",
      status: "here",
    });
    const gone = know(a, course("b", { title: "Other" }));
    const { lessons = [] } = learnIdeasAnswer(saved, gone).ideas[0] ?? {};
    expect(lessons.map((lesson) => lesson.status)).toEqual(["here", "gone"]);
    expect(separateIdea(saved, gone, { lesson: lessons[1]!, lessons }).next?.ideas).toEqual([]);
    const unread = learnIdeasAnswer(saved, know(a));
    expect(unread.ideas[0]?.lessons.map((lesson) => lesson.status)).toEqual(["here", "unknown"]);
  });
});
