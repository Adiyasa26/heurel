import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnConnectedCourse, LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";
import {
  CONNECTED_CLOSED_HEIGHT,
  CONNECTED_CLOSED_WIDTH,
  CONNECTED_COURSE_GAP,
  CONNECTED_OWN_COURSE_GAP,
  clearLearnConnectedRestore,
  fitLearnMapWithConnected,
  forgetLearnConnectedSession,
  layoutLearnConnectedCourses,
  peekLearnConnectedRestore,
  readLearnConnectedReturn,
  resolveConnectedLessonResultMark,
  resolveLearnBuildsOn,
  revealLearnConnectedRect,
  saveLearnConnectedReturn,
  summarizeLearnConnectedCourse,
  triggerLearnConnectedReturn,
  type LearnConnectedLayoutCache,
} from "./learnConnectedCourses.logic";
import { layoutLearnSkillTree } from "./learnSkillTree.logic";

function ownNode(slug: string, patch: Partial<LearnTreeNodeSummary> = {}): LearnTreeNodeSummary {
  return {
    slug,
    title: slug,
    childrenSlugs: [],
    status: "active",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
    ...patch,
  };
}

function makeConnectedCourse(
  sourceId: string,
  title: string,
  lessonCount: number,
  options: {
    readonly clusters?: number;
    readonly results?: Record<string, "alone" | "helped" | "none"> | undefined;
    readonly source?: LearnConnectedCourse["source"];
    readonly codes?: Record<number, string>;
  } = {},
): LearnConnectedCourse {
  const clusterCount = options.clusters ?? 2;
  const clusters = Array.from({ length: clusterCount }, (_, idx) => ({
    id: `c-${idx}`,
    title: `Chapter ${idx + 1}`,
    color: (idx % 2 === 0 ? "blue" : "violet") as "blue" | "violet",
  }));
  const lessons = Array.from({ length: lessonCount }, (_, idx) => ({
    slug: `l-${idx}`,
    title: `Lesson ${idx + 1}`,
    written: true,
    ...(options.codes?.[idx] ? { code: options.codes[idx] } : {}),
    ...(clusters.length > 0 ? { cluster: clusters[idx % clusters.length]!.id } : {}),
    prerequisites: idx > 0 ? [`l-${Math.floor((idx - 1) / 2)}`] : [],
  }));
  return {
    sourceId,
    title,
    source: options.source ?? "available",
    workspaceRoot: `/courses/${sourceId}`,
    picture: {
      title,
      clusters,
      lessons,
      relationships: [],
    },
    ...(options.results !== undefined ? { results: options.results } : {}),
    newer: false,
    isWriting: false,
  };
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

describe("learnConnectedCourses.logic", () => {
  const ownLayout = layoutLearnSkillTree(
    [
      ownNode("basics", { title: "Basics" }),
      ownNode("types", {
        title: "Types",
        prerequisites: ["basics"],
        buildsOn: ["11111111", "22222222"],
      }),
      ownNode("async", {
        title: "Async",
        prerequisites: ["types"],
        buildsOn: ["33333333"],
      }),
    ],
    null,
    { mode: "graph" },
  );

  it("places connected courses beside the own course with zero overlap across open/close combinations", () => {
    const cache: LearnConnectedLayoutCache = new Map();
    const courses = [
      makeConnectedCourse("src-1", "JavaScript", 6),
      makeConnectedCourse("src-2", "HTML & CSS", 6),
      makeConnectedCourse("src-3", "HTTP", 6),
    ];

    // All three open, then close the middle one (Case 31).
    for (const openSet of [
      new Set<string>(),
      new Set(["src-1", "src-2", "src-3"]),
      new Set(["src-1", "src-3"]),
    ]) {
      const arranged = layoutLearnConnectedCourses(ownLayout, courses, openSet, { cache });
      expect(arranged.boxes).toHaveLength(3);
      const ownMinX = Math.min(
        ...ownLayout.nodes.map((n) => n.x + n.size / 2 - Math.max(n.size, n.labelWidth) / 2),
      );
      for (const box of arranged.boxes) {
        expect(box.x + box.width).toBeLessThanOrEqual(ownMinX - CONNECTED_OWN_COURSE_GAP + 0.01);
      }
      for (let i = 0; i < arranged.boxes.length; i++) {
        for (let j = i + 1; j < arranged.boxes.length; j++) {
          expect(rectsOverlap(arranged.boxes[i]!, arranged.boxes[j]!)).toBe(false);
        }
      }
      expect(arranged.boxes[1]!.y - (arranged.boxes[0]!.y + arranged.boxes[0]!.height)).toBeCloseTo(
        CONNECTED_COURSE_GAP,
        3,
      );
    }

    // Opening and closing five times returns the exact same closed box coordinates (Case 2).
    const closedFirst = layoutLearnConnectedCourses(ownLayout, [courses[0]!], new Set(), { cache });
    for (let i = 0; i < 5; i++) {
      layoutLearnConnectedCourses(ownLayout, [courses[0]!], new Set(["src-1"]), { cache });
      const closedAgain = layoutLearnConnectedCourses(ownLayout, [courses[0]!], new Set(), {
        cache,
      });
      expect(closedAgain.boxes[0]).toEqual(closedFirst.boxes[0]);
      expect(closedAgain.boxes[0]!.width).toBe(CONNECTED_CLOSED_WIDTH);
      expect(closedAgain.boxes[0]!.height).toBe(CONNECTED_CLOSED_HEIGHT);
    }
  });

  it("stacks connected courses above the own course on narrow viewports", () => {
    const cache: LearnConnectedLayoutCache = new Map();
    const courses = [
      makeConnectedCourse("src-1", "JavaScript", 4),
      makeConnectedCourse("src-2", "HTTP", 4),
    ];
    const arranged = layoutLearnConnectedCourses(ownLayout, courses, new Set(["src-1"]), {
      narrow: true,
      cache,
    });
    const ownMinY = Math.min(...ownLayout.nodes.map((n) => n.y));
    for (const box of arranged.boxes) {
      expect(box.y + box.height).toBeLessThanOrEqual(ownMinY - CONNECTED_OWN_COURSE_GAP + 0.01);
    }
    expect(rectsOverlap(arranged.boxes[0]!, arranged.boxes[1]!)).toBe(false);
  });

  it("merges multiple closed-course buildsOn lines to one own lesson and lets the first course win on shared codes", () => {
    const cache: LearnConnectedLayoutCache = new Map();
    const js = makeConnectedCourse("src-js", "JavaScript", 3, {
      codes: { 0: "11111111", 1: "22222222" },
    });
    const copy = makeConnectedCourse("src-copy", "JS Copy", 3, {
      codes: { 0: "11111111", 2: "33333333" },
    });

    const buildsOn = resolveLearnBuildsOn(
      ownLayout.nodes.map((n) => n.node),
      [js, copy],
    );
    expect(buildsOn.get("types")?.map((l) => `${l.sourceId}:${l.slug}`)).toEqual([
      "src-js:l-0",
      "src-js:l-1",
    ]);
    expect(buildsOn.get("async")?.map((l) => `${l.sourceId}:${l.slug}`)).toEqual(["src-copy:l-2"]);

    // Closed: two links from src-js to `types` merge into ONE cross-course edge.
    const closed = layoutLearnConnectedCourses(ownLayout, [js, copy], new Set(), { cache });
    const closedJsToTypes = closed.crossEdges.filter(
      (edge) => edge.sourceId === "src-js" && edge.toKey === "types",
    );
    expect(closedJsToTypes).toHaveLength(1);
    expect(closedJsToTypes[0]!.connectedSlugs).toEqual(["l-0", "l-1"]);
    expect(closedJsToTypes[0]!.fromPoint).toBeDefined();

    // Open: expands into two distinct per-lesson dashed edges.
    const opened = layoutLearnConnectedCourses(ownLayout, [js, copy], new Set(["src-js"]), {
      cache,
    });
    const openJsToTypes = opened.crossEdges.filter(
      (edge) => edge.sourceId === "src-js" && edge.toKey === "types",
    );
    expect(openJsToTypes).toHaveLength(2);
    expect(openJsToTypes.every((edge) => edge.fromPoint === undefined)).toBe(true);
  });

  it("omits chapters for courses with no clusters or one lesson and never counts above total", () => {
    const oneLesson = makeConnectedCourse("src-one", "Tiny", 1, {
      clusters: 1,
      results: { "l-0": "alone", "deleted-lesson": "alone" },
    });
    expect(summarizeLearnConnectedCourse(oneLesson)).toEqual({
      totalLessons: 1,
      chaptersCount: 0,
      passedAloneCount: 1,
    });

    const noChapters = makeConnectedCourse("src-flat", "Flat", 5, {
      clusters: 0,
      results: undefined,
    });
    expect(summarizeLearnConnectedCourse(noChapters)).toEqual({
      totalLessons: 5,
      chaptersCount: 0,
      passedAloneCount: null,
    });
    const unchecked = makeConnectedCourse("src-unchecked", "Unchecked", 2, {
      source: "unchecked",
      results: undefined,
    });
    expect(resolveConnectedLessonResultMark(unchecked, "l-0")).toBeUndefined();
  });

  it("refreshes renamed chapter titles without re-laying out cached connected courses", () => {
    const cache: LearnConnectedLayoutCache = new Map();
    const initial = makeConnectedCourse("src-js", "JavaScript", 3, { clusters: 1 });
    const first = layoutLearnConnectedCourses(ownLayout, [initial], new Set(["src-js"]), { cache });
    const renamed: LearnConnectedCourse = {
      ...initial,
      picture: {
        ...initial.picture!,
        clusters: [{ id: "c-0", title: "Foundations Renamed", color: "blue" }],
      },
    };
    const second = layoutLearnConnectedCourses(ownLayout, [renamed], new Set(["src-js"]), {
      cache,
    });
    expect(second.layers[0]?.nodes[0]?.cluster?.title).toBe("Foundations Renamed");
    expect(second.layers[0]?.nodes[0]?.x).toBe(first.layers[0]?.nodes[0]?.x);
    expect(second.layers[0]?.nodes[0]?.y).toBe(first.layers[0]?.nodes[0]?.y);
  });

  it("fits open connected frames down to 12% zoom and pans just far enough to reveal an off-screen box", () => {
    const cache: LearnConnectedLayoutCache = new Map();
    const threeBig = [
      makeConnectedCourse("src-1", "Course 1", 200),
      makeConnectedCourse("src-2", "Course 2", 200),
      makeConnectedCourse("src-3", "Course 3", 200),
    ];
    const arranged = layoutLearnConnectedCourses(
      ownLayout,
      threeBig,
      new Set(["src-1", "src-2", "src-3"]),
      { cache },
    );
    expect(arranged.layers.reduce((sum, l) => sum + l.nodes.length, 0)).toBe(600);

    const fitView = fitLearnMapWithConnected(
      ownLayout,
      arranged.boxes,
      { width: 1200, height: 800 },
      { right: 288 },
    );
    expect(fitView.scale).toBeGreaterThanOrEqual(0.12);
    expect(fitView.scale).toBeLessThanOrEqual(1);

    // Reveal keeps zoom identical and returns same reference when already visible.
    const box = arranged.boxes[0]!;
    const current = { x: 1000, y: 500, scale: 0.7 };
    const panned = revealLearnConnectedRect(
      box.revealRect,
      current,
      { width: 1200, height: 800 },
      { right: 288 },
    );
    expect(panned.scale).toBe(0.7);
    expect(panned).not.toBe(current);
    const alreadyVisible = revealLearnConnectedRect(
      box.revealRect,
      panned,
      { width: 1200, height: 800 },
      { right: 288 },
    );
    expect(alreadyVisible).toBe(panned);
  });

  it("keeps Back to return targets isolated per computer and folder", () => {
    forgetLearnConnectedSession();
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");

    saveLearnConnectedReturn(envA, "/courses/js", {
      fromEnvironmentId: envA,
      fromWorkspaceRoot: "/courses/ts",
      fromCourseUid: "uid-ts",
      fromCourseTitle: "TypeScript",
      mapMode: "graph",
      selectedSlug: "types",
      selectedConnected: { sourceId: "src-js", slug: "l-0" },
      openSourceIds: ["src-js"],
    });

    expect(readLearnConnectedReturn(envB, "/courses/js")).toBeNull();
    expect(readLearnConnectedReturn(envA, "/courses/js")?.fromCourseTitle).toBe("TypeScript");

    const triggered = triggerLearnConnectedReturn(envA, "/courses/js");
    expect(triggered?.fromWorkspaceRoot).toBe("/courses/ts");
    expect(readLearnConnectedReturn(envA, "/courses/js")).toBeNull();

    // StrictMode-safe: peeking twice returns the same restore until explicitly cleared after commit.
    const firstPeek = peekLearnConnectedRestore(envA, "/courses/ts");
    const secondPeek = peekLearnConnectedRestore(envA, "/courses/ts");
    expect(firstPeek).toEqual({
      mapMode: "graph",
      selectedSlug: "types",
      selectedConnected: { sourceId: "src-js", slug: "l-0" },
      openSourceIds: ["src-js"],
    });
    expect(secondPeek).toBe(firstPeek);
    clearLearnConnectedRestore(envA, "/courses/ts", firstPeek);
    expect(peekLearnConnectedRestore(envA, "/courses/ts")).toBeNull();
  });
});
