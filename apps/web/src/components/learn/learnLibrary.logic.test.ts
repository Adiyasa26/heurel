import type { LearnDraft } from "@heurel/contracts/learn";
import { expect, it } from "vite-plus/test";

import {
  courseCoverIndex,
  filterLibrary,
  groupCourses,
  learnPaperStatus,
  sortLearnShelf,
} from "./learnLibrary.logic";

it("keeps a course's artwork across renames and uses all six covers", () => {
  const seeds = Array.from({ length: 32 }, (_, index) => "course-" + index);
  expect(new Set(seeds.map(courseCoverIndex))).toEqual(new Set([0, 1, 2, 3, 4, 5]));
  expect(courseCoverIndex("course-1")).toBe(4);
});

it("keeps completed and archived courses out of the active list without losing search matches", () => {
  const courses = [
    { status: "archived", title: "Stars" },
    { status: "active", title: "Stargazing" },
    { status: "completed", title: "Navigation", goal: "Read the stars" },
    { status: "active", title: "Sailing" },
  ] as const;
  expect(groupCourses(filterLibrary(courses, " STAR "))).toEqual({
    active: [courses[1]],
    completed: [courses[2]],
    archived: [courses[0]],
  });
  expect(filterLibrary([{ topic: "Light" }, {}], "light")).toEqual([{ topic: "Light" }]);
  expect(filterLibrary(courses, " ")).toEqual(courses);
});

it("keeps pins first and puts new arrivals ahead of the saved order in each group", () => {
  const courses = ["a", "b", "c", "d", "e", "f"].map((courseUid, index) => ({
    courseUid,
    lastActiveAt: new Date(index).toISOString(),
  }));
  expect(
    sortLearnShelf(courses, { pinned: ["b", "c"], order: ["a", "b", "d"] }).map((c) => c.courseUid),
  ).toEqual(["c", "b", "f", "e", "a", "d"]);
});

it("maps generating drafts with pending approval or question to distinct paper statuses", () => {
  const generating: LearnDraft = {
    id: "d1",
    revision: 2,
    phase: "generating",
    topic: "TypeScript",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    sources: [],
    linkedCourses: [],
  };
  expect(learnPaperStatus(generating)).toBe("working");
  expect(learnPaperStatus(generating, "approval")).toBe("approval");
  expect(learnPaperStatus(generating, "user_input")).toBe("question");
});
