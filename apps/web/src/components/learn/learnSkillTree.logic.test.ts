import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnKnowledgeRelationship,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { DraftId } from "~/composerDraftStore";
import { useLearnStudioStore } from "~/learnStudioStore";

import { LEARN_AUTHORING_PACK } from "@heurel/shared/learnAuthoring";
import { buildLearnRouteSlugs, learnContinueSlug } from "@heurel/shared/learnTree";

import {
  centerLearnSkillTreeView,
  diffLearnUnlocks,
  estimateLearnRouteMinutes,
  fitLearnSkillTree,
  focusLearnSkillTree,
  learnCourseLocationKey,
  learnMapNodeKey,
  learnMapResultMark,
  layoutLearnSkillTree,
  layoutLearnSkillTreeGeometry,
  LEARN_SKILL_TREE_CUE_SCALE,
  LEARN_SKILL_TREE_FOCUS_MAX_SCALE,
  LEARN_SKILL_TREE_FOCUS_MIN_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
  type LearnSkillTreeGeometryNode,
  learnNodeVisual,
  learnPathSuggestions,
  learnRetrievabilityPercent,
  learnSkillTreeLod,
  learnSkillTreeOpenRegion,
  matchesLearnSkillTreeFilter,
  nearestLearnMapNode,
  nearestLearnSkillNode,
  refocusLearnSkillTree,
  revealLearnSkillTreeNode,
  summarizeLearnClusters,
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
    const tierOf = (slug: string) => layout.nodes.find((entry) => entry.node.slug === slug)!.tier;
    expect(tierOf("c")).toBeGreaterThan(Math.max(tierOf("a"), tierOf("b")));
    for (const edge of layout.edges) expect(edge.path).toMatch(/^M[\d.-]+,[\d.-]+Q/);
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
    expect(edge("uv").path.startsWith("M")).toBe(true);
  });
});

describe("summarizeLearnSkillTree and filters", () => {
  const nodes = [
    node("owned", { status: "owned", fsrs: FSRS_DUE }),
    node("verified", { status: "verified" }),
    node("assisted", { status: "assisted", mistakeCount: 2 }),
    node("locked", { status: "locked" }),
  ];

  it("counts verified as assisted, and only owned nodes as due", () => {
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
      owned: 1,
      coreTotal: 4,
      coreOwned: 1,
      sideTotal: 0,
      sideOwned: 0,
      checkableTotal: 4,
      coreCheckableTotal: 4,
      sideCheckableTotal: 0,
      assisted: 2,
      coreAssisted: 2,
      due: 1,
      mistakes: 1,
      progressPercent: 25,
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
      checkableTotal: 5,
      coreCheckableTotal: 2,
      sideCheckableTotal: 3,
      progressPercent: 100,
    });
    expect(
      mixed.nodes
        .filter((entry) => matchesLearnSkillTreeFilter(entry, "core", new Set()))
        .map((entry) => entry.slug),
    ).toEqual(["core-1", "capstone"]);
  });

  it("leaves reading out of mastery while still counting it as a step", () => {
    const summary = summarizeLearnSkillTree(
      tree([
        node("intro", { kind: "article", hasCheck: false, status: "stub", role: "core" }),
        node("core-1", { status: "owned", role: "core", prerequisites: ["intro"] }),
        node("core-2", { status: "active", role: "core", prerequisites: ["core-1"] }),
        node("aside", { status: "active", hasCheck: false, role: "side" }),
        node("side-read", { kind: "article", hasCheck: false, status: "stub", role: "side" }),
      ]),
    );
    expect(summary).toMatchObject({
      total: 5,
      coreTotal: 3,
      sideTotal: 2,
      checkableTotal: 2,
      coreCheckableTotal: 2,
      sideCheckableTotal: 0,
      owned: 1,
      coreOwned: 1,
      progressPercent: 50,
    });

    // Reading-only side missions keep the course's side count, and an all-reading course reads 0%.
    const readingOnly = summarizeLearnSkillTree(
      tree([node("a", { hasCheck: false, status: "stub" }), node("b", { status: "stub" })]),
    );
    expect(readingOnly).toMatchObject({ total: 2, checkableTotal: 0, progressPercent: 0 });
  });

  it("counts owned and assisted per cluster over its checkable members", () => {
    const summaries = summarizeLearnClusters({
      clusters: [
        { id: "basics", title: "Basics", color: "blue" },
        { id: "empty", title: "Empty", color: "amber" },
        { id: "advanced", title: "Advanced", color: "emerald" },
      ],
      nodes: [
        node("read", { cluster: "basics", hasCheck: false, status: "stub" }),
        node("solo", { cluster: "basics", status: "owned" }),
        node("helped", { cluster: "basics", status: "assisted" }),
        node("legacy", { cluster: "basics", status: "verified" }),
        node("next", { cluster: "advanced", status: "active" }),
      ],
    });
    expect(
      summaries.map(({ cluster, total, owned, assisted }) => ({
        id: cluster.id,
        total,
        owned,
        assisted,
      })),
    ).toEqual([
      { id: "basics", total: 4, owned: 1, assisted: 2 },
      { id: "advanced", total: 1, owned: 0, assisted: 0 },
    ]);
  });

  it("reads stubs as unlocked reading, never as locked, and verified as assisted", () => {
    expect(learnNodeVisual("stub")).toBe("reading");
    expect(learnNodeVisual("locked")).toBe("locked");
    expect(learnNodeVisual("verified")).toBe("assisted");
    expect(learnNodeVisual("owned")).toBe("owned");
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
    expect(LEARN_SKILL_TREE_OVERVIEW_SCALE).toBe(0.55);
    expect(LEARN_SKILL_TREE_MIN_SCALE).toBe(0.12);
    expect(
      fitLearnSkillTree({ width: 10000, height: 2000 }, { width: 800, height: 600 }).scale,
    ).toBe(0.12);
  });

  it("keeps a tree wider than the room at minimum zoom clear of the left rail", () => {
    const fitted = fitLearnSkillTree(
      { width: 6000, height: 400 },
      { width: 800, height: 600 },
      { left: 92, right: 312 },
    );
    expect(fitted.scale).toBe(0.12);
    expect(6000 * fitted.scale).toBeGreaterThan(800 - 92 - 312);
    expect(fitted.x).toBe(92);
  });

  it("keys map nodes and session state by course location", () => {
    expect(learnMapNodeKey(null, "intro")).toBe("intro");
    expect(learnMapNodeKey("src-js", "intro")).toBe("connected:src-js:intro");
    expect(learnMapNodeKey("src-js", "intro")).not.toBe(learnMapNodeKey(null, "intro"));
    expect(learnMapNodeKey("src-js", "intro")).not.toBe(learnMapNodeKey("src-py", "intro"));

    expect(learnCourseLocationKey("env-a", "/courses/ts", "ts")).not.toBe(
      learnCourseLocationKey("env-b", "/courses/ts", "ts"),
    );
    expect(learnCourseLocationKey("env-a", "/courses/ts-1", "ts")).not.toBe(
      learnCourseLocationKey("env-a", "/courses/ts-2", "ts"),
    );

    expect(learnMapResultMark({ status: "owned" }, true)).toBe("alone");
    expect(learnMapResultMark({ status: "assisted" }, true)).toBe("helped");
    expect(learnMapResultMark({ status: "active" }, false)).toBe("none");
    expect(learnMapResultMark({ status: "active" }, false, "unknown")).toBe("unknown");

    expect(
      nearestLearnMapNode(
        [
          { id: "connected:js:a", x: 0, y: 0, width: 44, height: 44 },
          { id: "connected:js:b", x: 120, y: 0, width: 44, height: 44 },
        ],
        "connected:js:a",
        "right",
      ),
    ).toBe("connected:js:b");
  });

  it("centers one node in the room between the controls", () => {
    const view = centerLearnSkillTreeView(
      { x: 100, y: 200, size: 44 },
      { width: 1000, height: 600 },
      { left: 100, right: 300 },
      0.5,
    );
    expect(view.x + (100 + 22) * 0.5).toBe(400);
    expect(view.y + (200 + 22) * 0.5).toBe(300);
  });

  it("opens on the steps not locked plus the one up next, at a zoom labels read at", () => {
    expect(LEARN_SKILL_TREE_FOCUS_MAX_SCALE).toBeLessThan(LEARN_SKILL_TREE_CUE_SCALE);
    // A long chain with only its first steps open: the open region is small, framed at the cap.
    const chain = Array.from({ length: 12 }, (_, index) =>
      node(`step-${index}`, {
        status: index === 0 ? "owned" : index === 1 ? "active" : "locked",
        prerequisites: index === 0 ? [] : [`step-${index - 1}`],
      }),
    );
    const layout = layoutLearnSkillTree(chain, null);
    expect(layout.upNextSlug).toBe("step-1");
    const region = learnSkillTreeOpenRegion(layout)!;
    for (const entry of layout.nodes.filter((candidate) => candidate.node.status !== "locked")) {
      expect(entry.y).toBeGreaterThanOrEqual(region.y);
      expect(entry.y + entry.size).toBeLessThanOrEqual(region.y + region.height);
    }
    expect(region).toEqual(
      learnSkillTreeOpenRegion({
        ...layout,
        nodes: layout.nodes.filter((entry) => entry.node.status !== "locked"),
      }),
    );

    const viewport = { width: 1200, height: 800 };
    const inset = { left: 150, right: 320 };
    const view = focusLearnSkillTree(layout, viewport, inset);
    expect(view.scale).toBe(LEARN_SKILL_TREE_FOCUS_MAX_SCALE);
    // The region centers in the room between the rail and the details card.
    const middle = view.x + (region.x + region.width / 2) * view.scale;
    expect(middle).toBeCloseTo(inset.left + (viewport.width - inset.left - inset.right) / 2);

    // In between, the open region fits exactly.
    const roomy = { width: inset.left + inset.right + region.width * 0.95, height: 2000 };
    expect(focusLearnSkillTree(layout, roomy, inset).scale).toBeCloseTo(0.95);

    // A region that fits only below the minimum zoom centers the step up next at that minimum.
    const wideLayout = layoutLearnSkillTree(
      Array.from({ length: 24 }, (_, index) => node(`entry-${index}`)),
      null,
    );
    const tight = focusLearnSkillTree(wideLayout, viewport, inset);
    const upNext = wideLayout.nodes.find((entry) => entry.node.slug === wideLayout.upNextSlug)!;
    expect(tight).toEqual(
      centerLearnSkillTreeView(upNext, viewport, inset, LEARN_SKILL_TREE_FOCUS_MIN_SCALE),
    );
  });

  it("refocuses the selection or next step at 100%, otherwise restores automatic framing", () => {
    const viewport = { width: 1200, height: 800 };
    const inset = { left: 150, right: 320 };
    const layout = layoutLearnSkillTree(
      [node("start", { status: "owned" }), node("next", { prerequisites: ["start"] })],
      null,
    );
    const start = layout.nodes.find((entry) => entry.node.slug === "start")!;
    const next = layout.nodes.find((entry) => entry.node.slug === "next")!;
    const view = refocusLearnSkillTree(layout, "start", viewport, inset)!;
    expect(view.scale).toBe(1);
    expect(view.x + start.x + start.size / 2).toBe((inset.left + viewport.width - inset.right) / 2);
    expect(view.y + start.y + start.size / 2).toBe(viewport.height / 2);
    expect(refocusLearnSkillTree(layout, null, viewport, inset)).toEqual(
      centerLearnSkillTreeView(next, viewport, inset, 1),
    );

    const finished = { ...layout, upNextSlug: null };
    expect(refocusLearnSkillTree(finished, null, viewport, inset)).toBeNull();
  });

  it("pans a token into view only when it is off screen, keeping the zoom", () => {
    const viewport = { width: 1000, height: 600 };
    const inset = { left: 100, right: 300 };
    const shown = { x: 0, y: 0, scale: 0.8 };
    const entry = { x: 300, y: 200, size: 44 };
    expect(revealLearnSkillTreeNode(entry, shown, viewport, inset)).toBe(shown);
    const away = { x: -2000, y: 0, scale: 0.8 };
    expect(revealLearnSkillTreeNode(entry, away, viewport, inset)).toEqual(
      centerLearnSkillTreeView(entry, viewport, inset, 0.8),
    );
    // Under the details card counts as off screen.
    expect(revealLearnSkillTreeNode({ ...entry, x: 900 }, shown, viewport, inset)).not.toBe(shown);
  });
});

/** The 19-node example course in the authoring pack's `forms/tree.md`. */
function authoringExample(): ReadonlyArray<LearnTreeNodeSummary> {
  const json = /```json title="course\/tree.json"\n([\s\S]*?)\n```/.exec(
    LEARN_AUTHORING_PACK["forms/tree.md"],
  )?.[1];
  const course = JSON.parse(json!) as {
    readonly nodes: ReadonlyArray<Partial<LearnTreeNodeSummary> & { readonly slug: string }>;
  };
  return course.nodes.map((entry) => node(entry.slug, entry));
}

/** 32 nodes in four clusters, eight ranks deep, with long titles, fan-outs, merges, and a side node. */
function deepCourse(): ReadonlyArray<LearnTreeNodeSummary> {
  const clusters = ["alpha", "beta", "gamma", "delta"];
  const nodes: LearnTreeNodeSummary[] = [];
  for (const [c, cluster] of clusters.entries()) {
    const entry = c === 0 ? [] : [`${clusters[c - 1]}-7`];
    for (let index = 0; index < 8; index += 1) {
      const slug = `${cluster}-${index}`;
      const prerequisites =
        index === 0
          ? entry
          : index < 3
            ? [`${cluster}-0`]
            : index < 7
              ? [`${cluster}-${index - 2}`, `${cluster}-${index - 1}`]
              : [`${cluster}-5`, `${cluster}-6`];
      nodes.push(
        node(slug, {
          title: `${cluster} step ${index} with a long-ish title`,
          cluster,
          landmark: index === 0,
          ...(index === 4 ? { role: "side" as const } : {}),
          prerequisites:
            index === 5 || index === 6
              ? prerequisites.filter((p) => !p.endsWith("-4"))
              : prerequisites,
        }),
      );
    }
  }
  return nodes;
}

describe("map layout", () => {
  it("estimates a route at two minutes an article, three a quiz, and ten a practice", () => {
    expect(
      estimateLearnRouteMinutes([
        node("a", { kind: "article" }),
        node("q", { kind: "quiz" }),
        node("p", { kind: "hands-on" }),
      ]),
    ).toBe(15);
  });
});

describe("route focus and Continue", () => {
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
    {
      let nodes: ReadonlyArray<LearnTreeNodeSummary> = course;
      for (const from of ["moves", "fix-a-move", "borrows"]) {
        // The pager names its Continue before the learner leaves; the map shows it after.
        const pager = learnContinueSlug({ nodes }, { from });
        nodes = leave(nodes, from);
        const map = layoutLearnSkillTree(nodes, null).upNextSlug;
        expect(map, `leaving ${from}`).toBe(pager);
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
    store.setActiveDraftId(DraftId.make("course-draft"));
    sync("/sheets", null);
    expect(useLearnStudioStore.getState()).toMatchObject({
      workspaceRoot: "/sheets",
      activeSlug: null,
      lessonOpen: false,
      selectedFilter: "all",
      handsOnPreviewOpen: false,
      activeDraftId: null,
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

function nodeCenter(entry: { readonly x: number; readonly y: number; readonly size: number }) {
  return { x: entry.x + entry.size / 2, y: entry.y + entry.size / 2 };
}

describe("knowledge graph layout", () => {
  const expectLessonsApart = (nodes: ReadonlyArray<LearnSkillTreeGeometryNode>) => {
    for (const [index, a] of nodes.entries()) {
      for (const b of nodes.slice(index + 1)) {
        const from = nodeCenter(a);
        const to = nodeCenter(b);
        expect(
          Math.hypot(from.x - to.x, from.y - to.y),
          `${a.node.slug} touches ${b.node.slug}`,
        ).toBeGreaterThan((a.size + b.size) / 2 + 20);
      }
    }
  };
  const crossLinks: ReadonlyArray<LearnKnowledgeRelationship> = [
    { from: "alpha-1", to: "gamma-2", kind: "related" },
    { from: "beta-3", to: "delta-1", kind: "applies-to" },
    { from: "alpha-5", to: "beta-2", kind: "alternative" },
    { from: "gamma-4", to: "delta-5", kind: "uses" },
    { from: "beta-6", to: "gamma-0", kind: "combines" },
  ];

  it("lays out multi-cluster and single-cluster graphs organically without lessons on top of each other", () => {
    const multiCluster = deepCourse();
    const singleCluster = Array.from({ length: 14 }, (_, index) =>
      node(`concept-${index}`, {
        title: `Concept ${index} with a readable title`,
        cluster: "only-cluster",
        landmark: index === 0 || index === 7,
        prerequisites: index === 0 ? [] : [`concept-${Math.floor((index - 1) / 2)}`],
      }),
    );
    const singleLinks: ReadonlyArray<LearnKnowledgeRelationship> = [
      { from: "concept-3", to: "concept-11", kind: "related" },
      { from: "concept-5", to: "concept-9", kind: "uses" },
      { from: "concept-2", to: "concept-13", kind: "combines" },
    ];

    for (const [course, relationships] of [
      [multiCluster, crossLinks],
      [singleCluster, singleLinks],
    ] as const) {
      const layout = layoutLearnSkillTree(course, null, {
        relationships,
      });
      expect(layout.nodes).toHaveLength(course.length);
      expect(Number.isFinite(layout.width)).toBe(true);
      expect(Number.isFinite(layout.height)).toBe(true);
      expect(layout.width).toBeGreaterThan(0);
      expect(layout.height).toBeGreaterThan(0);
      expect(layout.width).toBeLessThan(8_000);
      expect(layout.height).toBeLessThan(8_000);

      expectLessonsApart(layout.nodes);

      const xs = layout.nodes.map((entry) => entry.x);
      const ys = layout.nodes.map((entry) => entry.y);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(200);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(200);

      const typedEdges = layout.edges.filter((edge) => edge.relationship !== undefined);
      const prereqEdges = layout.edges.filter((edge) => edge.relationship === undefined);
      expect(typedEdges).toHaveLength(relationships.length);
      expect(prereqEdges.length).toBeGreaterThan(0);
      for (const edge of prereqEdges) {
        expect("relationship" in edge).toBe(false);
      }
      for (const rel of relationships) {
        expect(
          typedEdges.find(
            (edge) =>
              edge.from === rel.from && edge.to === rel.to && edge.relationship === rel.kind,
          ),
        ).toBeDefined();
      }
      expect(layoutLearnSkillTree(course, null, { relationships })).toEqual(layout);
    }

    // Cluster attraction keeps nodes closer to their own cluster than to other clusters.
    const multiLayout = layoutLearnSkillTree(multiCluster, null, {
      relationships: crossLinks,
    });
    let intraSum = 0;
    let intraCount = 0;
    let interSum = 0;
    let interCount = 0;
    for (let i = 0; i < multiLayout.nodes.length; i += 1) {
      const a = multiLayout.nodes[i]!;
      const ca = nodeCenter(a);
      for (let j = i + 1; j < multiLayout.nodes.length; j += 1) {
        const b = multiLayout.nodes[j]!;
        const cb = nodeCenter(b);
        const dist = Math.hypot(ca.x - cb.x, ca.y - cb.y);
        if (a.node.cluster === b.node.cluster) {
          intraSum += dist;
          intraCount += 1;
        } else {
          interSum += dist;
          interCount += 1;
        }
      }
    }
    expect(intraSum / intraCount).toBeLessThan(interSum / interCount);
  });

  it("highlights only selection and immediate neighbors", () => {
    const dag = [
      node("a", { status: "owned" }),
      node("b", { status: "owned", prerequisites: ["a"] }),
      node("c", { status: "active", prerequisites: ["b"] }),
      node("d", { role: "capstone", status: "locked", prerequisites: ["c"] }),
      node("bridge", { status: "active" }),
      node("far", { status: "active", prerequisites: ["bridge"] }),
    ];
    const relationships: ReadonlyArray<LearnKnowledgeRelationship> = [
      { from: "bridge", to: "c", kind: "applies-to" },
      { from: "c", to: "a", kind: "alternative" },
    ];

    const idle = layoutLearnSkillTree(dag, null, {
      relationships,
    });
    expect(
      idle.edges.every(
        (edge) => !edge.highlighted && edge.highlightKind === "none" && edge.emphasis !== "strong",
      ),
    ).toBe(true);

    // Selecting `c` highlights `c` and its immediate neighbors (`b`, `d`, `bridge`, `a` via direct link),
    // never 2-hop non-incident edges like `a->b` or `bridge->far`.
    const selected = layoutLearnSkillTree(dag, "c", {
      relationships,
    });
    expect(
      selected.nodes
        .filter((entry) => entry.inSelectedRoute)
        .map((entry) => entry.node.slug)
        .toSorted(),
    ).toEqual(["a", "b", "bridge", "c", "d"]);
    expect(selected.nodes.find((entry) => entry.node.slug === "far")?.inSelectedRoute).toBe(false);

    const byId = new Map(selected.edges.map((edge) => [edge.id, edge]));
    expect(byId.get("b->c")).toMatchObject({
      highlighted: true,
      emphasis: "strong",
      highlightKind: "prereq",
    });
    expect(byId.get("c->d")).toMatchObject({
      highlighted: true,
      emphasis: "strong",
      highlightKind: "unlocks",
    });
    expect(byId.get("bridge->c:applies-to")).toMatchObject({
      highlighted: true,
      emphasis: "strong",
      relationship: "applies-to",
    });
    expect(byId.get("c->a:alternative")).toMatchObject({
      highlighted: true,
      emphasis: "strong",
      relationship: "alternative",
    });
    expect(byId.get("a->b")).toMatchObject({
      highlighted: false,
      emphasis: "faint",
      highlightKind: "none",
    });
    expect(byId.get("bridge->far")).toMatchObject({
      highlighted: false,
      emphasis: "faint",
      highlightKind: "none",
    });
  });

  it("never treats typed relationships as prerequisites", () => {
    const nodes = [
      node("foundations", { status: "owned" }),
      node("goal", { status: "active", prerequisites: ["foundations"] }),
      node("peer", { status: "active" }),
      node("alt", { status: "active" }),
    ];
    const relationships: ReadonlyArray<LearnKnowledgeRelationship> = [
      { from: "peer", to: "goal", kind: "uses" },
      { from: "alt", to: "goal", kind: "applies-to" },
      { from: "peer", to: "foundations", kind: "combines" },
    ];

    const graphWithRels = layoutLearnSkillTree(nodes, "goal", {
      relationships,
    });
    expect(graphWithRels.nodes.find((entry) => entry.node.slug === "goal")?.tier).toBe(1);
    expect(graphWithRels.nodes.find((entry) => entry.node.slug === "peer")?.tier).toBe(0);
  });

  it("never reflows on selection or progress changes and reuses cached geometry", () => {
    const course = authoringExample();
    const relationships: ReadonlyArray<LearnKnowledgeRelationship> = [
      { from: "moves", to: "shared-borrows", kind: "related" },
      { from: "copy-types", to: "lifetimes", kind: "alternative" },
    ];
    const firstGeometry = layoutLearnSkillTreeGeometry(course, {
      relationships,
    });
    const sameRefGeometry = layoutLearnSkillTreeGeometry(course, {
      relationships,
    });
    expect(sameRefGeometry).toBe(firstGeometry);

    const progressedNodes = course.map((entry) => ({ ...entry, status: "owned" as const }));
    const progressedGeometry = layoutLearnSkillTreeGeometry(progressedNodes, {
      relationships,
    });
    expect(progressedGeometry.edges).toBe(firstGeometry.edges);

    const idle = layoutLearnSkillTree(course, null, { relationships });
    const selected = layoutLearnSkillTree(course, "moves", { relationships });
    const progressed = layoutLearnSkillTree(progressedNodes, "lifetimes", {
      relationships,
    });
    const coords = (layout: ReturnType<typeof layoutLearnSkillTree>) =>
      layout.nodes.map((entry) => [entry.x, entry.y]);
    expect(coords(selected)).toEqual(coords(idle));
    expect(coords(progressed)).toEqual(coords(idle));
    expect(selected.edges.map((edge) => edge.path)).toEqual(idle.edges.map((edge) => edge.path));
  });

  it("ignores bad endpoints, self-loops, and duplicates, and handles cycles and small graphs", () => {
    const empty = layoutLearnSkillTree([], null);
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);

    const single = layoutLearnSkillTree([node("solo")], "solo", {
      relationships: [{ from: "solo", to: "solo", kind: "related" }],
    });
    expect(single.nodes).toHaveLength(1);
    expect(single.edges).toEqual([]);
    expect(single.nodes[0]?.inSelectedRoute).toBe(true);

    const cyclicNodes = [
      node("a", { prerequisites: ["b"] }),
      node("b", { prerequisites: ["a"] }),
      node("c", { prerequisites: ["b"] }),
    ];
    const noisyRelationships: ReadonlyArray<LearnKnowledgeRelationship> = [
      { from: "a", to: "missing", kind: "related" },
      { from: "missing", to: "b", kind: "uses" },
      { from: "a", to: "a", kind: "combines" },
      { from: "a", to: "c", kind: "related" },
      { from: "a", to: "c", kind: "related" },
      { from: "c", to: "a", kind: "related" },
      { from: "a", to: "b", kind: "uses" },
      { from: "b", to: "a", kind: "uses" },
      { from: "b", to: "c", kind: "applies-to" },
      { from: "c", to: "a", kind: "applies-to" },
      { from: "a", to: "c", kind: "combines" },
      { from: "a", to: "c", kind: "combines" },
      { from: "c", to: "a", kind: "combines" },
    ];
    const layout = layoutLearnSkillTree(cyclicNodes, "a", {
      relationships: noisyRelationships,
    });
    expect(layout.nodes).toHaveLength(3);
    const typed = layout.edges.filter((edge) => edge.relationship !== undefined);
    // Deduped symmetric `a<->c:related` (1) + directed `uses` (2), `applies-to` (2), and `combines` (2).
    expect(typed).toHaveLength(7);
    expect(
      typed
        .filter((edge) => edge.relationship === "combines")
        .map((edge) => `${edge.from}->${edge.to}`),
    ).toEqual(["a->c", "c->a"]);
    expect(new Set(layout.edges.map((edge) => edge.id)).size).toBe(layout.edges.length);
    for (const entry of layout.nodes) {
      expect(Number.isFinite(entry.x)).toBe(true);
      expect(Number.isFinite(entry.y)).toBe(true);
    }
    expectLessonsApart(layout.nodes);
    // Parallel edges between `a` and `b` curve apart instead of collapsing onto one line.
    const abPaths = layout.edges
      .filter(
        (edge) => (edge.from === "a" && edge.to === "b") || (edge.from === "b" && edge.to === "a"),
      )
      .map((edge) => edge.path);
    expect(abPaths.length).toBeGreaterThanOrEqual(3);
    expect(new Set(abPaths).size).toBe(abPaths.length);
  });

  it("keeps every known lesson exactly in place when new ones arrive", () => {
    const baseCourse = deepCourse();
    const before = layoutLearnSkillTreeGeometry(baseCourse, {
      relationships: crossLinks,
    });
    // Shift previous coordinates to verify warm start keeps the existing world origin.
    const worldOffset = { x: -320, y: 180 };
    const previousPositions = new Map(
      before.nodes.map((entry) => [
        entry.node.slug,
        { x: entry.x + worldOffset.x, y: entry.y + worldOffset.y },
      ]),
    );
    const newNodes = [
      node("beta-extra-a", {
        title: "Beta follow-up concept A",
        cluster: "beta",
        prerequisites: ["beta-2"],
      }),
      node("beta-extra-b", {
        title: "Beta follow-up concept B",
        cluster: "beta",
        prerequisites: ["beta-2"],
      }),
      node("delta-aside", {
        title: "Delta cluster aside",
        cluster: "delta",
      }),
      node("orphan-topic", {
        title: "Standalone concept",
      }),
    ];
    const expandedCourse = [...baseCourse, ...newNodes];
    const expandedLinks: ReadonlyArray<LearnKnowledgeRelationship> = [
      ...crossLinks,
      { from: "beta-extra-a", to: "gamma-1", kind: "related" },
    ];
    const after = layoutLearnSkillTree(expandedCourse, null, {
      relationships: expandedLinks,
      previousPositions,
    });
    expect(after.nodes).toHaveLength(expandedCourse.length);
    expectLessonsApart(after.nodes);
    for (const { node: lesson, x, y } of after.nodes) {
      const before = previousPositions.get(lesson.slug);
      if (before) expect({ x, y }).toEqual(before);
    }

    // Fitting a warm-started layout with shifted/negative coordinates still centers every node in view.
    const viewport = { width: 1200, height: 800 };
    const fitted = fitLearnSkillTree(after, viewport);
    const minScreenX = Math.min(...after.nodes.map((entry) => fitted.x + entry.x * fitted.scale));
    const maxScreenX = Math.max(
      ...after.nodes.map((entry) => fitted.x + (entry.x + entry.size) * fitted.scale),
    );
    expect(minScreenX).toBeGreaterThanOrEqual(0);
    expect(maxScreenX).toBeLessThanOrEqual(viewport.width);
  });

  it("keeps graph positions invariant across status and readiness transitions", () => {
    const initial = deepCourse().map((entry, index) => ({
      ...entry,
      status: (index % 3 === 0 ? "locked" : index % 3 === 1 ? "active" : "assisted") as
        | "locked"
        | "active"
        | "assisted",
      readiness: (index % 3 === 0 ? "planned" : index % 3 === 1 ? "needs-repair" : "ready") as
        | "planned"
        | "needs-repair"
        | "ready",
    }));
    const updated = initial.map((entry) => ({
      ...entry,
      status: "owned" as const,
      readiness: "ready" as const,
    }));

    const coldBefore = layoutLearnSkillTreeGeometry(initial, {
      relationships: crossLinks,
    });
    const coldAfter = layoutLearnSkillTreeGeometry(updated, {
      relationships: crossLinks,
    });
    expect(coldAfter.edges).toBe(coldBefore.edges);
    expect(coldAfter.nodes.map((entry) => [entry.x, entry.y])).toEqual(
      coldBefore.nodes.map((entry) => [entry.x, entry.y]),
    );

    const previousPositions = new Map(
      coldBefore.nodes.slice(0, -2).map((entry) => [entry.node.slug, { x: entry.x, y: entry.y }]),
    );
    const warmBefore = layoutLearnSkillTreeGeometry(initial, {
      relationships: crossLinks,
      previousPositions,
    });
    const warmAfter = layoutLearnSkillTreeGeometry(updated, {
      relationships: crossLinks,
      previousPositions,
    });
    expect(warmAfter.nodes.map((entry) => [entry.x, entry.y])).toEqual(
      warmBefore.nodes.map((entry) => [entry.x, entry.y]),
    );
  });
});

function authoringCourseSnapshot(): LearnTreeSnapshot {
  const json = /```json title="course\/tree.json"\n([\s\S]*?)\n```/.exec(
    LEARN_AUTHORING_PACK["forms/tree.md"],
  )?.[1];
  const parsed = JSON.parse(json!) as {
    readonly id: string;
    readonly title: string;
    readonly recommendedGoal?: string;
    readonly clusters?: LearnTreeSnapshot["clusters"];
    readonly nodes: ReadonlyArray<Partial<LearnTreeNodeSummary> & { readonly slug: string }>;
  };
  return {
    ...tree(parsed.nodes.map((entry) => node(entry.slug, entry))),
    courseId: parsed.id,
    title: parsed.title,
    recommendedGoal: parsed.recommendedGoal,
    clusters: parsed.clusters,
  };
}

describe("learnPathSuggestions", () => {
  it("returns default recommendation first then distinct cluster alternatives with prerequisite context", () => {
    const course = authoringCourseSnapshot();
    const suggestions = learnPathSuggestions(course);
    expect(suggestions.map(({ goalSlug, clusterTitle }) => ({ goalSlug, clusterTitle }))).toEqual([
      { goalSlug: "inventory-cli", clusterTitle: null },
      { goalSlug: "move-quiz", clusterTitle: "Ownership" },
      { goalSlug: "lifetimes", clusterTitle: "Borrowing" },
      { goalSlug: "trait-quiz", clusterTitle: "Traits" },
    ]);

    // Every suggestion's steps match buildLearnRouteSlugs.
    for (const suggestion of suggestions) {
      const expected = buildLearnRouteSlugs(course.nodes, suggestion.goalSlug);
      expect(suggestion.steps).toEqual(expected);
      expect(suggestion.steps.at(-1)).toBe(suggestion.goalSlug);
    }

    // Borrowing and Traits focus paths carry the Ownership prerequisite context.
    const borrowing = suggestions.find((entry) => entry.clusterTitle === "Borrowing")!;
    expect(borrowing.steps).toContain("ownership-map");
    expect(borrowing.steps).toContain("move-quiz");
    const traits = suggestions.find((entry) => entry.clusterTitle === "Traits")!;
    expect(traits.steps).toContain("ownership-map");
    expect(traits.steps).not.toContain("borrowing-map");
  });

  it("is deterministic for generated and staged courses regardless of learner progress or planned readiness", () => {
    const clusters = [
      { id: "setup", title: "Setup", color: "blue" as const },
      { id: "empty", title: "Empty", color: "amber" as const },
      { id: "modeling", title: "Modeling", color: "emerald" as const },
      { id: "export", title: "Export", color: "violet" as const },
      { id: "extras", title: "Extras", color: "rose" as const },
    ];
    const generated: LearnTreeSnapshot = {
      ...tree([
        node("intro", { cluster: "setup", kind: "article", hasCheck: false, readiness: "ready" }),
        node("first-win", {
          cluster: "setup",
          kind: "hands-on",
          prerequisites: ["intro"],
          readiness: "ready",
        }),
        node("mesh-basics", {
          cluster: "modeling",
          kind: "article",
          hasCheck: false,
          prerequisites: ["first-win"],
          readiness: "planned",
        }),
        node("bevel-lab", {
          cluster: "modeling",
          kind: "hands-on",
          prerequisites: ["mesh-basics"],
          readiness: "planned",
        }),
        node("export-capstone", {
          cluster: "export",
          role: "capstone",
          kind: "hands-on",
          prerequisites: ["bevel-lab"],
          readiness: "planned",
        }),
        node("shortcuts-tip", {
          cluster: "extras",
          role: "side",
          kind: "article",
          hasCheck: false,
          prerequisites: ["first-win"],
          readiness: "planned",
        }),
      ]),
      recommendedGoal: "export-capstone",
      clusters,
    };

    const first = learnPathSuggestions(generated);
    expect(first).toEqual([
      {
        goalSlug: "export-capstone",
        clusterTitle: null,
        steps: ["intro", "first-win", "mesh-basics", "bevel-lab", "export-capstone"],
      },
      {
        goalSlug: "first-win",
        clusterTitle: "Setup",
        steps: ["intro", "first-win"],
      },
      {
        goalSlug: "bevel-lab",
        clusterTitle: "Modeling",
        steps: ["intro", "first-win", "mesh-basics", "bevel-lab"],
      },
      {
        goalSlug: "shortcuts-tip",
        clusterTitle: "Extras",
        steps: ["intro", "first-win", "shortcuts-tip"],
      },
    ]);

    // Progress updates and planned -> ready transitions never reshuffle suggestions.
    const progressed: LearnTreeSnapshot = {
      ...generated,
      nodes: generated.nodes.map((entry) => ({
        ...entry,
        status: "owned",
        readiness: "ready",
      })),
    };
    expect(learnPathSuggestions(progressed)).toEqual(first);
  });

  it("handles empty, unclustered, and single-cluster courses without duplicate suggestions", () => {
    expect(learnPathSuggestions(tree([]))).toEqual([]);

    const unclustered = tree([
      node("a"),
      node("b", { prerequisites: ["a"] }),
      node("c", { role: "capstone", prerequisites: ["b"] }),
    ]);
    expect(learnPathSuggestions(unclustered)).toEqual([
      { goalSlug: "c", clusterTitle: null, steps: ["a", "b", "c"] },
    ]);

    const singleCluster: LearnTreeSnapshot = {
      ...unclustered,
      clusters: [{ id: "only", title: "Only Cluster", color: "blue" }],
      nodes: unclustered.nodes.map((entry) => ({ ...entry, cluster: "only" })),
    };
    expect(learnPathSuggestions(singleCluster)).toEqual([
      { goalSlug: "c", clusterTitle: null, steps: ["a", "b", "c"] },
    ]);
  });
});
