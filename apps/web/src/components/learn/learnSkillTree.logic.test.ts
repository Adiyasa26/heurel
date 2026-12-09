import { EnvironmentId } from "@t3tools/contracts";
import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { useLearnStudioStore } from "~/learnStudioStore";

import { learnContinueSlug } from "@t3tools/shared/learnTree";

import {
  diffLearnUnlocks,
  fitLearnSkillTree,
  layoutLearnSkillTree,
  LEARN_SKILL_NODE_HEIGHT,
  LEARN_SKILL_NODE_WIDTH,
  LEARN_SKILL_TREE_CUE_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
  learnNodeVisual,
  learnRetrievabilityPercent,
  learnSkillNodeSize,
  learnSkillTreeLod,
  matchesLearnSkillTreeFilter,
  nearestLearnSkillNode,
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";

function node(slug: string, patch: Partial<LearnTreeNodeSummary> = {}): LearnTreeNodeSummary {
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

const FSRS_DUE = {
  stability: 2,
  difficulty: 5,
  retrievability: 0.79,
  dueAt: "2026-11-28T00:00:00.000Z",
  reps: 2,
  lapses: 0,
  isDue: true,
};

function tree(nodes: ReadonlyArray<LearnTreeNodeSummary>): LearnTreeSnapshot {
  return {
    courseId: "blender",
    title: "Blender",
    workspaceRoot: "/w",
    courseDir: "/w/course",
    nodes,
    updatedAt: "2026-11-28T00:00:00.000Z",
  };
}

describe("layoutLearnSkillTree", () => {
  it("puts each node one tier below its deepest prerequisite", () => {
    const layout = layoutLearnSkillTree(
      [
        node("viewport"),
        node("extrude"),
        node("bevel", { prerequisites: ["viewport", "modifiers"] }),
        node("modifiers", { parentSlug: "extrude" }),
      ],
      null,
    );
    const tierOf = (slug: string) => layout.nodes.find((entry) => entry.node.slug === slug)?.tier;
    expect([tierOf("viewport"), tierOf("extrude"), tierOf("modifiers"), tierOf("bevel")]).toEqual([
      0, 0, 1, 2,
    ]);
    // Rows are centered on the widest one, so a lone node sits in the middle.
    const viewport = layout.nodes.find((entry) => entry.node.slug === "viewport")!;
    const bevel = layout.nodes.find((entry) => entry.node.slug === "bevel")!;
    expect(bevel.x).toBeGreaterThan(viewport.x);
    expect(bevel.x + LEARN_SKILL_NODE_WIDTH).toBeLessThan(layout.width);
  });

  it("honours a pinned tier and survives prerequisite cycles", () => {
    const layout = layoutLearnSkillTree(
      [
        node("a", { prerequisites: ["b"] }),
        node("b", { prerequisites: ["a"] }),
        node("c", { tier: 3 }),
      ],
      null,
    );
    expect(layout.nodes).toHaveLength(3);
    expect(layout.nodes.find((entry) => entry.node.slug === "c")?.tier).toBe(3);
  });

  it("highlights edges touching the selection", () => {
    const layout = layoutLearnSkillTree(
      [
        node("bevel", { status: "assisted", hasPendingTwinRep: true }),
        node("boolean", { status: "locked", prerequisites: ["bevel"] }),
        node("uv", { status: "active", prerequisites: ["bevel"] }),
      ],
      "uv",
    );
    const edge = (to: string) => layout.edges.find((candidate) => candidate.to === to)!;
    expect(edge("boolean")).toMatchObject({ highlighted: false });
    expect(edge("uv")).toMatchObject({ highlighted: true });
    expect(edge("uv").path.startsWith("M ")).toBe(true);
  });
});

describe("summarizeLearnSkillTree and filters", () => {
  const nodes = [
    node("owned", { status: "owned", fsrs: FSRS_DUE }),
    node("verified", { status: "verified" }),
    node("assisted", { status: "assisted", mistakeCount: 2 }),
    node("locked", { status: "locked" }),
  ];

  it("counts verified as owned, and only owned nodes as due", () => {
    const snapshot = {
      ...tree(nodes),
      dueReviewSlugs: ["locked"],
      mistakes: [
        {
          id: "m1",
          nodeSlug: "assisted",
          category: "application" as const,
          summary: "Scaled after bevel",
          status: "active" as const,
          cleanReps: 0,
          requiredCleanReps: 2,
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
        {
          id: "m2",
          nodeSlug: "assisted",
          category: "concept" as const,
          summary: "Old",
          status: "resolved" as const,
          cleanReps: 2,
          requiredCleanReps: 2,
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
      ],
    };
    expect(summarizeLearnSkillTree(snapshot)).toEqual({
      total: 4,
      owned: 2,
      coreTotal: 4,
      coreOwned: 2,
      sideTotal: 0,
      sideOwned: 0,
      assisted: 1,
      coreAssisted: 1,
      due: 1,
      mistakes: 1,
      progressPercent: 50,
    });
  });

  it("keeps assisted side missions out of the core assisted count", () => {
    const summary = summarizeLearnSkillTree(
      tree([
        node("core-1", { status: "owned", role: "core" }),
        node("core-2", { status: "assisted", role: "core", prerequisites: ["core-1"] }),
        node("side-1", { status: "assisted", role: "side", prerequisites: ["core-1"] }),
        node("side-2", { status: "assisted", role: "side", prerequisites: ["core-1"] }),
      ]),
    );
    expect(summary).toMatchObject({ coreTotal: 2, coreAssisted: 1, assisted: 3, sideTotal: 2 });
  });

  it("computes core-only progressPercent so optional side and split nodes never dilute completion", () => {
    const mixed = tree([
      node("core-1", { status: "owned", role: "core" }),
      node("capstone", { status: "owned", role: "capstone", prerequisites: ["core-1"] }),
      node("side-1", { status: "active", role: "side", prerequisites: ["core-1"] }),
      node("split-1", { status: "active", isOverlaySplit: true, parentSlug: "core-1" }),
      node("side-2", { status: "owned", role: "side", prerequisites: ["core-1"] }),
    ]);
    expect(summarizeLearnSkillTree(mixed)).toMatchObject({
      total: 5,
      owned: 3,
      coreTotal: 2,
      coreOwned: 2,
      sideTotal: 3,
      sideOwned: 1,
      progressPercent: 100,
    });
    expect(
      mixed.nodes
        .filter((entry) => matchesLearnSkillTreeFilter(entry, "core", new Set()))
        .map((entry) => entry.slug),
    ).toEqual(["core-1", "capstone"]);
  });

  it("reads stubs as unlocked reading, never as locked", () => {
    expect(learnNodeVisual("stub")).toBe("reading");
    expect(learnNodeVisual("locked")).toBe("locked");
    expect(learnNodeVisual("verified")).toBe("owned");
  });

  it("shows retention only once a node is owned", () => {
    expect(learnRetrievabilityPercent({ status: "owned", fsrs: FSRS_DUE })).toBe(79);
    expect(learnRetrievabilityPercent({ status: "locked", fsrs: FSRS_DUE })).toBeNull();
    expect(learnRetrievabilityPercent({ status: "active", fsrs: FSRS_DUE })).toBeNull();
  });

  it("matches due and mistake filters", () => {
    const due = new Set<string>();
    expect(
      nodes
        .filter((entry) => matchesLearnSkillTreeFilter(entry, "due", due))
        .map((entry) => entry.slug),
    ).toEqual(["owned"]);
    expect(
      nodes
        .filter((entry) => matchesLearnSkillTreeFilter(entry, "mistakes", due))
        .map((entry) => entry.slug),
    ).toEqual(["assisted"]);
    expect(nodes.every((entry) => matchesLearnSkillTreeFilter(entry, "all", due))).toBe(true);
  });
});

describe("skill tree view", () => {
  it("fits without enlarging past 100% and zooms around a point", () => {
    expect(fitLearnSkillTree({ width: 400, height: 200 }, { width: 800, height: 600 })).toEqual({
      x: 200,
      y: 200,
      scale: 1,
    });
    const fitted = fitLearnSkillTree({ width: 1600, height: 600 }, { width: 800, height: 600 });
    expect(fitted.scale).toBe(0.5);
    // Floating controls on either side narrow the room the tree centers in.
    expect(
      fitLearnSkillTree(
        { width: 400, height: 200 },
        { width: 800, height: 600 },
        { left: 84, right: 312 },
      ),
    ).toEqual({ x: 86, y: 200, scale: 1 });
    expect(
      fitLearnSkillTree({ width: 808, height: 600 }, { width: 900, height: 600 }, { left: 92 })
        .scale,
    ).toBe(1);

    const zoomed = zoomLearnSkillTreeView({ x: 0, y: 0, scale: 1 }, 2, { x: 100, y: 100 });
    expect(zoomed.scale).toBe(1.6);
    // The point under the cursor stays put.
    expect((100 - zoomed.x) / zoomed.scale).toBeCloseTo(100);
    expect(LEARN_SKILL_NODE_WIDTH).toBe(228);
    expect(LEARN_SKILL_NODE_HEIGHT).toBe(84);
    expect(LEARN_SKILL_TREE_OVERVIEW_SCALE).toBe(0.65);
    expect(LEARN_SKILL_TREE_MIN_SCALE).toBe(0.25);
    expect(learnSkillNodeSize("core")).toEqual({ width: 228, height: 84 });
    expect(learnSkillNodeSize("side")).toEqual({ width: 196, height: 68 });
    expect(learnSkillNodeSize("capstone")).toEqual({ width: 248, height: 92 });
    expect(
      fitLearnSkillTree({ width: 4000, height: 2000 }, { width: 800, height: 600 }).scale,
    ).toBe(0.25);
  });

  it("keeps a tree wider than the room at minimum zoom clear of the left rail", () => {
    const fitted = fitLearnSkillTree(
      { width: 6000, height: 400 },
      { width: 800, height: 600 },
      { left: 92, right: 312 },
    );
    expect(fitted.scale).toBe(0.25);
    expect(6000 * fitted.scale).toBeGreaterThan(800 - 92 - 312);
    expect(fitted.x).toBe(92);
  });
});

describe("constellation layout and Route Mode", () => {
  const constellation = [
    node("n1", { cluster: "basics", status: "owned" }),
    node("n2", { cluster: "basics", status: "owned", prerequisites: ["n1"] }),
    node("n3", { cluster: "basics", status: "active", prerequisites: ["n1"] }),
    node("n4", { cluster: "shapes", status: "locked", prerequisites: ["n2"] }),
    node("n5", { cluster: "shapes", status: "locked", prerequisites: ["n2", "n3"] }),
    node("n6", { cluster: "shapes", status: "locked", prerequisites: ["n3"] }),
    node("n7", { cluster: "finish", status: "locked", prerequisites: ["n4", "n5"] }),
    node("n8", { cluster: "finish", role: "capstone", prerequisites: ["n5", "n6", "n7"] }),
    node("s-left", { role: "side", prerequisites: ["n2"] }),
    node("s-right", { role: "side", cluster: "shapes", prerequisites: ["n3"] }),
  ];

  it("draws one hull per cluster around its stars with no overlapping cards", () => {
    const layout = layoutLearnSkillTree(constellation, null);
    expect(layout.nodes.map((entry) => entry.node.slug)).toEqual(
      constellation.map((entry) => entry.slug),
    );
    expect(layout.hulls.map((hull) => hull.clusterId)).toEqual(["basics", "shapes", "finish"]);

    for (const [index, a] of layout.nodes.entries()) {
      for (const b of layout.nodes.slice(index + 1)) {
        const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapsX && overlapsY, `${a.node.slug} overlaps ${b.node.slug}`).toBe(false);
      }
    }
    for (const entry of layout.nodes) {
      const hull = layout.hulls.find((candidate) => candidate.clusterId === entry.node.cluster);
      if (hull === undefined) continue;
      expect(entry.x).toBeGreaterThanOrEqual(hull.x);
      expect(entry.y).toBeGreaterThanOrEqual(hull.y);
      expect(entry.x + entry.width).toBeLessThanOrEqual(hull.x + hull.width);
      expect(entry.y + entry.height).toBeLessThanOrEqual(hull.y + hull.height);
    }
    for (const hull of layout.hulls) {
      expect(hull.x + hull.width).toBeLessThanOrEqual(layout.width);
      expect(hull.y + hull.height).toBeLessThanOrEqual(layout.height);
    }
  });

  it("flows each island left to right by depth and draws the same sky every time", () => {
    const layout = layoutLearnSkillTree(constellation, null);
    const bySlug = new Map(layout.nodes.map((entry) => [entry.node.slug, entry]));
    expect(bySlug.get("n2")!.x).toBeGreaterThan(bySlug.get("n1")!.x);
    expect(bySlug.get("n8")!.x).toBeGreaterThan(bySlug.get("n7")!.x);
    expect(layoutLearnSkillTree(constellation, null)).toEqual(layout);
    for (const edge of layout.edges) expect(edge.path).toMatch(/^M [\d.-]+ [\d.-]+ C /);
  });

  it("keeps the whole tree in Route Mode and marks the route for dimming", () => {
    const dag = [
      node("a", { role: "core", status: "owned" }),
      node("b", { role: "core", status: "active", prerequisites: ["a"] }),
      node("c", { role: "core", status: "active", prerequisites: ["a"] }),
      node("side-goal", { role: "side", status: "locked", prerequisites: ["b"] }),
      node("cap", { role: "capstone", status: "locked", prerequisites: ["b", "c"] }),
    ];
    const routeLayout = layoutLearnSkillTree(dag, null, { routeGoalSlug: "side-goal" });
    expect(routeLayout.routeSlugs).toEqual(["a", "b", "side-goal"]);
    expect(
      routeLayout.nodes.map((entry) => [entry.node.slug, entry.inRoute, entry.routeStep]),
    ).toEqual([
      ["a", true, 1],
      ["b", true, 2],
      ["c", false, undefined],
      ["side-goal", true, 3],
      ["cap", false, undefined],
    ]);
    const edge = (id: string) => routeLayout.edges.find((candidate) => candidate.id === id)!;
    expect(edge("a->b")).toMatchObject({ inRoute: true, highlightKind: "prereq" });
    expect(edge("b->cap")).toMatchObject({ inRoute: false });
    expect(routeLayout.upNextSlug).toBe("b");

    const finishedRoute = layoutLearnSkillTree(
      dag.map((entry) => (entry.slug === "b" ? { ...entry, status: "owned" as const } : entry)),
      null,
      { routeGoalSlug: "b" },
    );
    expect(finishedRoute.routeSlugs).toEqual(["a", "b"]);
    expect(finishedRoute.upNextSlug).toBeNull();

    const fallbackLayout = layoutLearnSkillTree(dag, null, { routeGoalSlug: "missing" });
    expect(fallbackLayout.routeSlugs).toEqual([]);
    expect(fallbackLayout.nodes.every((entry) => entry.inRoute)).toBe(true);
  });

  it("picks a semantic zoom tier from the scale", () => {
    expect(learnSkillTreeLod(LEARN_SKILL_TREE_OVERVIEW_SCALE - 0.01)).toBe("overview");
    expect(learnSkillTreeLod(1)).toBe("detail");
    expect(learnSkillTreeLod(LEARN_SKILL_TREE_CUE_SCALE)).toBe("cue");
  });

  it("steps to the nearest star in a direction, preferring straight ahead", () => {
    const at = (slug: string, x: number, y: number) => ({
      node: node(slug),
      x,
      y,
      width: 100,
      height: 50,
    });
    const stars = [
      at("center", 300, 300),
      at("ahead", 500, 310),
      at("diagonal", 420, 480),
      at("up", 300, 100),
    ];
    expect(nearestLearnSkillNode(stars, "center", "right")).toBe("ahead");
    expect(nearestLearnSkillNode(stars, "center", "up")).toBe("up");
    expect(nearestLearnSkillNode(stars, "center", "left")).toBeNull();
    expect(nearestLearnSkillNode(stars, null, "down")).toBe("center");
  });

  it("highlights transitive prerequisite paths, direct unlocks, and idle spine edges", () => {
    const dag = [
      node("a", { role: "core", status: "owned" }),
      node("b", { role: "core", status: "owned", prerequisites: ["a"] }),
      node("c", { role: "core", status: "active", prerequisites: ["b"] }),
      node("d", { role: "capstone", status: "locked", prerequisites: ["c"] }),
      node("side", { role: "side", status: "active", prerequisites: ["b"] }),
    ];
    const selectedLayout = layoutLearnSkillTree(dag, "c");
    expect([...selectedLayout.ancestorSlugs].toSorted()).toEqual(["a", "b"]);
    const edgeKind = (id: string) =>
      selectedLayout.edges.find((edge) => edge.id === id)?.highlightKind;
    expect(edgeKind("a->b")).toBe("prereq");
    expect(edgeKind("b->c")).toBe("prereq");
    expect(edgeKind("c->d")).toBe("unlocks");
    expect(edgeKind("b->side")).toBe("none");
    expect(selectedLayout.edges.find((edge) => edge.id === "b->side")?.isSide).toBe(true);
    expect(
      selectedLayout.nodes.filter((entry) => entry.inSelectedRoute).map((entry) => entry.node.slug),
    ).toEqual(["a", "b", "c"]);

    const idleLayout = layoutLearnSkillTree(dag, null);
    expect(idleLayout.edges.find((edge) => edge.id === "a->b")?.highlightKind).toBe("spine");
    expect(idleLayout.edges.find((edge) => edge.id === "b->side")?.highlightKind).toBe("none");
    expect(idleLayout.recommendedGoalSlug).toBe("d");
    expect(idleLayout.upNextSlug).toBe("c");
  });

  it("names the same next step on the map as the pager names on the way out", () => {
    const read = "2026-01-01T00:00:00Z";
    const course = [
      node("moves", { kind: "article", hasCheck: false, status: "stub" }),
      node("fix-a-move", {
        kind: "hands-on",
        companionOf: "moves",
        prerequisites: ["moves"],
      }),
      node("drill", { kind: "hands-on", role: "side", prerequisites: ["moves"] }),
      node("borrows", {
        kind: "article",
        hasCheck: false,
        status: "stub",
        prerequisites: ["fix-a-move"],
      }),
      node("check-in", { kind: "quiz", status: "locked", prerequisites: ["borrows"] }),
      node("cli", { role: "capstone", status: "locked", prerequisites: ["check-in"] }),
    ];
    const leave = (nodes: ReadonlyArray<LearnTreeNodeSummary>, slug: string) =>
      nodes.map((entry) =>
        entry.slug !== slug
          ? entry
          : entry.hasCheck
            ? { ...entry, status: "owned" as const }
            : { ...entry, readAt: read },
      );
    for (const routeGoal of [null, "cli"]) {
      let nodes: ReadonlyArray<LearnTreeNodeSummary> = course;
      for (const from of ["moves", "fix-a-move", "borrows"]) {
        // The pager names its Continue before the learner leaves; the map shows it after.
        const pager = learnContinueSlug({ nodes }, { routeGoal, from });
        nodes = leave(nodes, from);
        const map = layoutLearnSkillTree(nodes, null, { routeGoalSlug: routeGoal }).upNextSlug;
        expect(map, `leaving ${from} on route ${routeGoal}`).toBe(pager);
      }
    }
    expect(layoutLearnSkillTree(course, null).upNextSlug).toBe("moves");
  });

  it("finds the nodes a pass just opened", () => {
    const before = [node("a", { status: "active" }), node("b", { status: "locked" })];
    const after = [node("a", { status: "owned" }), node("b", { status: "active" })];
    expect(diffLearnUnlocks(before, after)).toEqual(["b"]);
    expect(diffLearnUnlocks(after, after)).toEqual([]);
  });

  it("tracks and clears activeRouteGoalSlug across course/workspace syncs in learnStudioStore", () => {
    const store = useLearnStudioStore.getState();
    store.reset();
    const env = EnvironmentId.make("env-1");
    const snapshotA = tree([node("a"), node("b", { prerequisites: ["a"] })]);
    store.syncCourseSnapshot({
      environmentId: env,
      workspaceRoot: "/w",
      tree: snapshotA,
      activeSlug: "a",
      loadingTree: false,
      courseMissing: false,
    });
    store.setActiveRouteGoalSlug("b");
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("b");

    // Same workspace & course where goal still exists keeps activeRouteGoalSlug.
    store.syncCourseSnapshot({
      environmentId: env,
      workspaceRoot: "/w",
      tree: snapshotA,
      activeSlug: "a",
      loadingTree: false,
      courseMissing: false,
    });
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("b");

    // Removing the target node clears activeRouteGoalSlug.
    store.syncCourseSnapshot({
      environmentId: env,
      workspaceRoot: "/w",
      tree: tree([node("a")]),
      activeSlug: "a",
      loadingTree: false,
      courseMissing: false,
    });
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();

    // Switching courseId on the same workspace clears activeRouteGoalSlug even if slug matches.
    store.syncCourseSnapshot({
      environmentId: env,
      workspaceRoot: "/w",
      tree: snapshotA,
      activeSlug: "a",
      loadingTree: false,
      courseMissing: false,
    });
    store.setActiveRouteGoalSlug("b");
    store.syncCourseSnapshot({
      environmentId: env,
      workspaceRoot: "/w",
      tree: { ...snapshotA, courseId: "other-course" },
      activeSlug: "a",
      loadingTree: false,
      courseMissing: false,
    });
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    store.reset();
  });

  it("drops the Core filter once a course has no side missions to filter out", () => {
    const store = useLearnStudioStore.getState();
    store.reset();
    const sync = (nodes: ReadonlyArray<LearnTreeNodeSummary>) =>
      store.syncCourseSnapshot({
        environmentId: EnvironmentId.make("env-1"),
        workspaceRoot: "/w",
        tree: tree(nodes),
        activeSlug: "a",
        loadingTree: false,
        courseMissing: false,
      });
    sync([node("a"), node("tip", { role: "side", prerequisites: ["a"] })]);
    store.setSelectedFilter("core");
    sync([node("a"), node("tip", { role: "side", prerequisites: ["a"] })]);
    expect(useLearnStudioStore.getState().selectedFilter).toBe("core");
    sync([node("a")]);
    expect(useLearnStudioStore.getState().selectedFilter).toBe("all");
    store.setSelectedFilter("due");
    sync([node("a")]);
    expect(useLearnStudioStore.getState().selectedFilter).toBe("due");
    store.reset();
  });

  it("drops a selection and view state that belong to another workspace or course", () => {
    const store = useLearnStudioStore.getState();
    store.reset();
    const env = EnvironmentId.make("env-1");
    const sync = (
      workspaceRoot: string,
      snapshot: LearnTreeSnapshot | null,
      activeSlug: string | null = null,
    ) =>
      store.syncCourseSnapshot({
        environmentId: env,
        workspaceRoot,
        tree: snapshot,
        activeSlug,
        loadingTree: snapshot === null,
        courseMissing: false,
      });
    const figma = {
      ...tree([node("tokens-map"), node("tip", { role: "side" })]),
      courseId: "figma",
    };
    const sheets = { ...tree([node("why-formulas-break")]), courseId: "sheets" };

    // A page mounting fresh keeps the view it was opened with.
    store.setLessonOpen(true);
    sync("/figma", figma);
    expect(useLearnStudioStore.getState().lessonOpen).toBe(true);

    store.setActiveSlug("tokens-map");
    store.setSelectedFilter("core");
    store.setHandsOnPreviewOpen(true);
    store.setGenerateCourseDialogOpen(true);
    sync("/sheets", null);
    expect(useLearnStudioStore.getState()).toMatchObject({
      workspaceRoot: "/sheets",
      activeSlug: null,
      lessonOpen: false,
      selectedFilter: "all",
      handsOnPreviewOpen: false,
      generateCourseDialogOpen: true,
    });

    // Another course on the same workspace, and a slug missing from the tree, drop the selection.
    sync("/sheets", sheets);
    store.setActiveSlug("why-formulas-break");
    sync("/sheets", { ...figma, courseId: "other" });
    expect(useLearnStudioStore.getState().activeSlug).toBeNull();
    sync("/sheets", sheets, "tokens-map");
    expect(useLearnStudioStore.getState().activeSlug).toBeNull();
    store.reset();
  });
});
