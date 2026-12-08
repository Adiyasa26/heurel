import { EnvironmentId } from "@t3tools/contracts";
import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { useLearnStudioStore } from "~/learnStudioStore";

import {
  fitLearnSkillTree,
  layoutLearnSkillTree,
  LEARN_SKILL_NODE_HEIGHT,
  LEARN_SKILL_NODE_WIDTH,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
  learnNodeVisual,
  learnRetrievabilityPercent,
  learnSkillNodeSize,
  matchesLearnSkillTreeFilter,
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

  it("highlights edges touching the selection and dashes Twin-Rep gates", () => {
    const layout = layoutLearnSkillTree(
      [
        node("bevel", { status: "assisted", hasPendingTwinRep: true }),
        node("boolean", { status: "locked", prerequisites: ["bevel"] }),
        node("uv", { status: "active", prerequisites: ["bevel"] }),
      ],
      "uv",
    );
    const edge = (to: string) => layout.edges.find((candidate) => candidate.to === to)!;
    expect(edge("boolean")).toMatchObject({ gated: true, highlighted: false });
    expect(edge("uv")).toMatchObject({ gated: false, highlighted: true });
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

describe("Sugiyama-lite DAG layout and Route Mode", () => {
  it("untangles crossed diamond DAGs via barycenter crossing reduction", () => {
    const layout = layoutLearnSkillTree(
      [
        node("root", { role: "core" }),
        node("left", { role: "core", prerequisites: ["root"] }),
        node("right", { role: "core", prerequisites: ["root"] }),
        // Deliberately reversed order relative to parents to force a crossing if unsorted.
        node("right-child", { role: "core", prerequisites: ["right"] }),
        node("left-child", { role: "core", prerequisites: ["left"] }),
        node("capstone", { role: "capstone", prerequisites: ["right-child", "left-child"] }),
      ],
      null,
    );
    const bySlug = new Map(layout.nodes.map((entry) => [entry.node.slug, entry]));
    const left = bySlug.get("left")!;
    const right = bySlug.get("right")!;
    const leftChild = bySlug.get("left-child")!;
    const rightChild = bySlug.get("right-child")!;
    expect(Math.sign(left.x - right.x)).toBe(Math.sign(leftChild.x - rightChild.x));
    expect(left.x).not.toBe(right.x);
  });

  it("routes multi-tier edges through dummy waypoints clear of intermediate cards", () => {
    const layout = layoutLearnSkillTree(
      [
        node("root", { role: "core" }),
        node("mid", { role: "core", prerequisites: ["root"] }),
        node("goal", { role: "capstone", prerequisites: ["root", "mid"] }),
      ],
      null,
    );
    const mid = layout.nodes.find((entry) => entry.node.slug === "mid")!;
    const longEdge = layout.edges.find((edge) => edge.id === "root->goal")!;
    // Two cubic segments indicate an intermediate dummy waypoint at tier 1.
    expect(longEdge.path.match(/ C /g)?.length).toBe(2);
    // The waypoint midpoint detours horizontally outside the middle card's bounding box.
    expect(longEdge.midX < mid.x || longEdge.midX > mid.x + mid.width).toBe(true);
  });

  it("separates left/right side flanks from the core band with zero overlaps on a 12-node DAG", () => {
    const dag = [
      node("n1", { role: "core", status: "owned" }),
      node("n2", { role: "core", status: "owned", prerequisites: ["n1"] }),
      node("n3", { role: "core", status: "active", prerequisites: ["n1"] }),
      node("n4", { role: "core", status: "locked", prerequisites: ["n2"] }),
      node("n5", { role: "core", status: "locked", prerequisites: ["n2", "n3"] }),
      node("n6", { role: "core", status: "locked", prerequisites: ["n3"] }),
      node("n7", { role: "core", status: "locked", prerequisites: ["n4", "n5"] }),
      node("n8", { role: "capstone", status: "locked", prerequisites: ["n5", "n6", "n7"] }),
      node("s-left", { role: "side", status: "active", prerequisites: ["n2"] }),
      node("s-right", { role: "side", status: "active", prerequisites: ["n3"] }),
      node("s-deep-left", { role: "side", status: "locked", prerequisites: ["n4"] }),
      node("s-default", { role: "side", status: "active", prerequisites: ["n1"] }),
    ];
    const layout = layoutLearnSkillTree(dag, null);
    expect(layout.nodes).toHaveLength(12);

    // Every pair of placed nodes must have non-overlapping bounding boxes.
    for (let leftIdx = 0; leftIdx < layout.nodes.length; leftIdx += 1) {
      const a = layout.nodes[leftIdx]!;
      for (let rightIdx = leftIdx + 1; rightIdx < layout.nodes.length; rightIdx += 1) {
        const b = layout.nodes[rightIdx]!;
        const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapsX && overlapsY, `${a.node.slug} overlaps ${b.node.slug}`).toBe(false);
      }
    }

    const coreNodes = layout.nodes.filter((entry) => entry.role !== "side");
    const coreMinX = Math.min(...coreNodes.map((entry) => entry.x));
    const coreMaxRight = Math.max(...coreNodes.map((entry) => entry.x + entry.width));
    const bySlug = new Map(layout.nodes.map((entry) => [entry.node.slug, entry]));

    // Every side node sits strictly outside the core band by at least SIDE_GUTTER (64px).
    for (const sideEntry of layout.nodes.filter((entry) => entry.role === "side")) {
      const leftClear = sideEntry.x + sideEntry.width <= coreMinX - 64 + 0.2;
      const rightClear = sideEntry.x >= coreMaxRight + 64 - 0.2;
      expect(leftClear || rightClear, `${sideEntry.node.slug} sits inside core gutter`).toBe(true);
    }

    // Left-anchored side mission sits in left flank; right-anchored sits in right flank.
    const leftAnchor = bySlug.get("n2")!;
    const rightAnchor = bySlug.get("n3")!;
    const leftSide = bySlug.get(leftAnchor.x < rightAnchor.x ? "s-left" : "s-right")!;
    const rightSide = bySlug.get(leftAnchor.x < rightAnchor.x ? "s-right" : "s-left")!;
    expect(leftSide.x + leftSide.width).toBeLessThanOrEqual(coreMinX - 64 + 0.2);
    expect(rightSide.x).toBeGreaterThanOrEqual(coreMaxRight + 64 - 0.2);
  });

  it("filters and re-lays out a numbered subgraph in Option A Route Mode", () => {
    const dag = [
      node("a", { role: "core", status: "owned" }),
      node("b", { role: "core", status: "active", prerequisites: ["a"] }),
      node("c", { role: "core", status: "active", prerequisites: ["a"] }),
      node("side-goal", { role: "side", status: "locked", prerequisites: ["b"] }),
      node("cap", { role: "capstone", status: "locked", prerequisites: ["b", "c"] }),
    ];
    const routeLayout = layoutLearnSkillTree(dag, null, { routeGoalSlug: "side-goal" });
    expect(routeLayout.routeSlugs).toEqual(["a", "b", "side-goal"]);
    expect(routeLayout.nodes.map((entry) => [entry.node.slug, entry.routeStep])).toEqual([
      ["a", 1],
      ["b", 2],
      ["side-goal", 3],
    ]);
    expect(routeLayout.edges.every((edge) => edge.highlightKind === "prereq")).toBe(true);
    expect(routeLayout.upNextSlug).toBe("b");

    // A finished route has nothing up next, even while the rest of the course does.
    const finishedRoute = layoutLearnSkillTree(
      dag.map((entry) => (entry.slug === "b" ? { ...entry, status: "owned" as const } : entry)),
      null,
      { routeGoalSlug: "b" },
    );
    expect(finishedRoute.routeSlugs).toEqual(["a", "b"]);
    expect(finishedRoute.upNextSlug).toBeNull();

    // Unknown route goal gracefully falls back to full tree with empty routeSlugs.
    const fallbackLayout = layoutLearnSkillTree(dag, null, { routeGoalSlug: "missing" });
    expect(fallbackLayout.routeSlugs).toEqual([]);
    expect(fallbackLayout.nodes).toHaveLength(5);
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
