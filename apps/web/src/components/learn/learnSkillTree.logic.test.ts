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
import { overviewCanvasLabelFontSize } from "./learnMapPaint";

import {
  centerLearnSkillTreeView,
  DEFAULT_LEARN_GRAPH_SETTINGS,
  diffLearnUnlocks,
  estimateLearnRouteMinutes,
  fitLearnSkillTree,
  focusLearnSkillTree,
  isLearnStepUnavailable,
  learnCourseLocationKey,
  learnMapNodeKey,
  learnMapResultMark,
  layoutLearnSkillTree,
  layoutLearnSkillTreeGeometry,
  LEARN_SKILL_LABEL_GAP,
  LEARN_SKILL_LANDMARK_SIZE,
  LEARN_SKILL_TOKEN_SIZE,
  LEARN_SKILL_TREE_CUE_SCALE,
  LEARN_SKILL_TREE_FOCUS_MAX_SCALE,
  LEARN_SKILL_TREE_FOCUS_MIN_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
  type LearnSkillTreeGeometryNode,
  learnNodeVisual,
  learnPathSuggestions,
  learnRetrievabilityPercent,
  learnSkillTokenSize,
  learnSkillTreeLod,
  learnSkillTreeOpenRegion,
  learnSkillTreeRouteRegion,
  matchesLearnSkillTreeFilter,
  nearestLearnMapNode,
  nearestLearnSkillNode,
  refocusLearnSkillTree,
  resolveGraphOverlaps,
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
  it("settles named groups without changing positions during route focus or progress updates", () => {
    const clusters = [
      { id: "model", title: "Model", color: "amber" },
      { id: "finish", title: "Finish", color: "blue" },
    ] as const;
    const nodes = Array.from({ length: 32 }, (_, i) =>
      node(String(i), {
        cluster: i < 12 ? "model" : "finish",
        prerequisites: i === 0 ? [] : [String(i - 1)],
      }),
    );
    const geometry = layoutLearnSkillTreeGeometry(nodes, clusters);
    expect(geometry.groups).toHaveLength(2);
    expect(geometry.edges).toHaveLength(31);
    const moved = layoutLearnSkillTreeGeometry(
      nodes.map((entry) => ({ ...entry, status: "owned" })),
      clusters,
    );
    const route = layoutLearnSkillTree(nodes, "4", { routeGoalSlug: "17" }, geometry);
    const coords = ({ x, y }: { x: number; y: number }) => [x, y];
    expect(route.nodes.map(coords)).toEqual(geometry.nodes.map(coords));
    expect(moved.nodes.map(coords)).toEqual(geometry.nodes.map(coords));
    for (const [i, a] of geometry.nodes.entries()) {
      for (const b of geometry.nodes.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(190);
      }
    }
  });

  it("ranks each node below its deepest prerequisite, top to bottom", () => {
    const layout = layoutLearnSkillTree(
      [
        node("viewport"),
        node("extrude"),
        node("bevel", { prerequisites: ["viewport", "modifiers"] }),
        node("modifiers", { parentSlug: "extrude" }),
      ],
      null,
    );
    const at = (slug: string) => layout.nodes.find((entry) => entry.node.slug === slug)!;
    // A late foundation sits just above what needs it instead of at the top.
    expect(
      [at("extrude"), at("viewport"), at("modifiers"), at("bevel")].map((e) => e.tier),
    ).toEqual([0, 1, 1, 2]);
    expect(at("modifiers").y).toBeGreaterThan(at("extrude").y);
    expect(at("bevel").y).toBeGreaterThan(at("modifiers").y);
    expect(at("bevel").x + at("bevel").width).toBeLessThan(layout.width);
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
    const tierOf = (slug: string) => layout.nodes.find((entry) => entry.node.slug === slug)!.tier;
    expect(tierOf("c")).toBeGreaterThan(Math.max(tierOf("a"), tierOf("b")));
    for (const edge of layout.edges) expect(edge.path).toMatch(/^M[\d.-]+,[\d.-]+C/);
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

  it("sizes landmarks and the capstone a step up from every other token", () => {
    expect(learnSkillTokenSize({ role: "core" })).toBe(LEARN_SKILL_TOKEN_SIZE);
    expect(learnSkillTokenSize({ landmark: true })).toBe(LEARN_SKILL_LANDMARK_SIZE);
    expect(learnSkillTokenSize({ role: "capstone" })).toBe(LEARN_SKILL_LANDMARK_SIZE);
    expect([LEARN_SKILL_TOKEN_SIZE, LEARN_SKILL_LANDMARK_SIZE]).toEqual([44, 52]);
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

  it("keys map nodes and session state by course location and keeps overview landmark labels at least 12px", () => {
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

    for (const zoom of [0.12, 0.25, 0.5]) {
      expect(overviewCanvasLabelFontSize(zoom, true, "auto") * zoom).toBeGreaterThanOrEqual(12);
      expect(overviewCanvasLabelFontSize(zoom, true, "all") * zoom).toBeGreaterThanOrEqual(12);
    }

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
    const locked = layout.nodes.find((entry) => entry.node.slug === "step-5")!;
    expect(locked.y).toBeGreaterThan(region.y + region.height);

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

  it("skips a selection outside the active route when refocusing", () => {
    const viewport = { width: 1200, height: 800 };
    const inset = { left: 150, right: 320 };
    const layout = layoutLearnSkillTree(
      [node("side"), node("start"), node("goal", { status: "locked", prerequisites: ["start"] })],
      null,
      { routeGoalSlug: "goal" },
    );
    const start = layout.nodes.find((entry) => entry.node.slug === "start")!;
    expect(refocusLearnSkillTree(layout, "side", viewport, inset)).toEqual(
      centerLearnSkillTreeView(start, viewport, inset, 1),
    );
    expect(
      refocusLearnSkillTree({ ...layout, upNextSlug: null }, "side", viewport, inset),
    ).toBeNull();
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

/** A straight chain of cluster landmarks, the biggest tokens: the tightest rank stack. */
function landmarkChain(): ReadonlyArray<LearnTreeNodeSummary> {
  return Array.from({ length: 24 }, (_, index) =>
    node(`chapter-${index}`, {
      title: `Chapter ${index} with a title long enough to wrap`,
      cluster: `cluster-${index}`,
      landmark: true,
      prerequisites: index === 0 ? [] : [`chapter-${index - 1}`],
    }),
  );
}

type Box = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** Each node's token and label, as boxes in canvas space. */
function footprints(layout: ReturnType<typeof layoutLearnSkillTree>) {
  return layout.nodes.flatMap((entry) => {
    const cx = entry.x + entry.size / 2;
    const labelTop = entry.y + entry.size + LEARN_SKILL_LABEL_GAP;
    const token: Box = {
      left: entry.x,
      top: entry.y,
      right: entry.x + entry.size,
      bottom: entry.y + entry.size,
    };
    const label: Box = {
      left: cx - entry.labelWidth / 2,
      top: labelTop,
      right: cx + entry.labelWidth / 2,
      bottom: labelTop + entry.labelHeight,
    };
    return [
      { slug: entry.node.slug, box: token },
      { slug: entry.node.slug, box: label },
    ];
  });
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

describe.each([
  ["the authoring pack's 19-node example", authoringExample()],
  ["a 32-node, four-cluster course", deepCourse()],
  ["a 24-step chain of cluster landmarks", landmarkChain()],
] as const)("map layout on %s", (_name, course) => {
  it("never overlaps tokens or labels, and threads long edges between them", () => {
    expect(course.length).toBeGreaterThanOrEqual(19);
    const layout = layoutLearnSkillTree(course, null);
    const boxes = footprints(layout);
    for (const [index, a] of boxes.entries()) {
      expect(a.box.left).toBeGreaterThanOrEqual(0);
      expect(a.box.top).toBeGreaterThanOrEqual(0);
      expect(a.box.right).toBeLessThanOrEqual(layout.width);
      expect(a.box.bottom).toBeLessThanOrEqual(layout.height);
      for (const b of boxes.slice(index + 1)) {
        if (a.slug === b.slug) continue;
        expect(overlaps(a.box, b.box), `${a.slug} overlaps ${b.slug}`).toBe(false);
      }
    }
    for (const edge of layout.edges) {
      const inner = edge.points.slice(2, -1);
      // Each rank a long edge crosses is one straight run from above its band to below it.
      for (let index = 0; index < inner.length; index += 2) {
        const top = inner[index]!;
        const bottom = inner[index + 1]!;
        expect(bottom.x).toBe(top.x);
        expect(top.x).toBeGreaterThanOrEqual(0);
        expect(top.x).toBeLessThanOrEqual(layout.width);
        for (const { slug, box } of boxes) {
          const crosses =
            top.x > box.left && top.x < box.right && top.y < box.bottom && bottom.y > box.top;
          expect(crosses, `${edge.id} runs through ${slug}`).toBe(false);
        }
      }
    }
  });

  it("ranks prerequisites above, keeps clusters in one run per rank, and draws the same map", () => {
    const layout = layoutLearnSkillTree(course, null);
    const bySlug = new Map(layout.nodes.map((entry) => [entry.node.slug, entry]));
    for (const edge of layout.edges) {
      const from = bySlug.get(edge.from)!;
      const to = bySlug.get(edge.to)!;
      expect(to.tier, edge.id).toBeGreaterThan(from.tier);
      // A straight drop past its own label, a straight run through each rank between, then the step.
      expect(edge.points).toHaveLength(2 * (to.tier - from.tier - 1) + 3);
      expect(edge.points[0]).toEqual({ x: from.x + from.size / 2, y: from.y + from.size });
      expect(edge.points[1]!.x).toBe(edge.points[0]!.x);
      expect(edge.points.at(-1)).toEqual({ x: to.x + to.size / 2, y: to.y });
      for (const [index, point] of edge.points.slice(1).entries()) {
        expect(point.y).toBeGreaterThan(edge.points[index]!.y);
      }
      expect(edge.path).toMatch(/^M[\d.-]+,[\d.-]+(C[\d.,-]+)+$/);
    }
    const tiers = new Set(layout.nodes.map((entry) => entry.tier));
    for (const tier of tiers) {
      const rank = layout.nodes.filter((entry) => entry.tier === tier);
      const clusters = rank
        .toSorted((left, right) => left.x - right.x)
        .map((entry) => entry.node.cluster);
      const runs = clusters.filter((cluster, index) => cluster !== clusters[index - 1]);
      expect(new Set(runs).size, clusters.join(",")).toBe(runs.length);
    }
    expect(layoutLearnSkillTree(course, null)).toEqual(layout);
    // Progress and selection never move a step: the map reads the same all course long.
    const progressed = layoutLearnSkillTree(
      course.map((entry) => ({ ...entry, status: "owned" as const })),
      course[3]!.slug,
    );
    expect(progressed.nodes.map((entry) => [entry.x, entry.y])).toEqual(
      layout.nodes.map((entry) => [entry.x, entry.y]),
    );
    expect(progressed.edges.map((edge) => edge.path)).toEqual(
      layout.edges.map((edge) => edge.path),
    );
  });
});

describe("map layout", () => {
  it("orders a crossed pair so their edges never cross", () => {
    const layout = layoutLearnSkillTree(
      [
        node("a1"),
        node("a2"),
        node("b1", { prerequisites: ["a2"] }),
        node("b2", { prerequisites: ["a1"] }),
      ],
      null,
    );
    const x = (slug: string) => layout.nodes.find((entry) => entry.node.slug === slug)!.x;
    expect(Math.sign(x("a1") - x("a2"))).toBe(Math.sign(x("b2") - x("b1")));
  });

  it("keeps every position in route focus and frames the route in a smaller region", () => {
    const course = authoringExample();
    const full = layoutLearnSkillTree(course, null);
    const routed = layoutLearnSkillTree(course, null, { routeGoalSlug: "lifetimes" });
    expect(routed.routeSlugs).toEqual([
      "ownership-map",
      "moves",
      "copy-types",
      "fix-a-move",
      "move-quiz",
      "borrowing-map",
      "shared-borrows",
      "mutable-borrows",
      "borrow-quiz",
      "lifetimes",
    ]);
    expect(routed.nodes.map((entry) => [entry.x, entry.y])).toEqual(
      full.nodes.map((entry) => [entry.x, entry.y]),
    );
    expect(routed.nodes.filter((entry) => entry.inRoute).map((entry) => entry.routeStep)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    const region = learnSkillTreeRouteRegion(routed)!;
    expect(region.width * region.height).toBeLessThan(full.width * full.height);
    for (const entry of routed.nodes.filter((candidate) => candidate.inRoute)) {
      expect(entry.x).toBeGreaterThanOrEqual(region.x);
      expect(entry.x + entry.size).toBeLessThanOrEqual(region.x + region.width);
    }
    expect(learnSkillTreeRouteRegion(full)).toBeUndefined();
  });

  it("draws the selection and route loud, the suggested and walked paths quieter, the rest faint", () => {
    const read = "2026-01-01T00:00:00Z";
    const dag = [
      node("a", { kind: "article", hasCheck: false, status: "stub", readAt: read }),
      node("b", { status: "owned", prerequisites: ["a"] }),
      node("c", { status: "active", prerequisites: ["b"] }),
      node("d", { role: "capstone", status: "locked", prerequisites: ["c"] }),
      node("side", { role: "side", status: "active", prerequisites: ["b"] }),
    ];
    const emphasis = (layout: ReturnType<typeof layoutLearnSkillTree>) =>
      Object.fromEntries(layout.edges.map((edge) => [edge.id, edge.emphasis]));
    const idle = layoutLearnSkillTree(dag, null);
    expect(idle.edges.find((edge) => edge.id === "a->b")?.walked).toBe(true);
    expect(emphasis(idle)).toEqual({
      "a->b": "normal",
      "b->c": "normal",
      "c->d": "normal",
      "b->side": "faint",
    });
    expect(emphasis(layoutLearnSkillTree(dag, "c"))).toEqual({
      "a->b": "strong",
      "b->c": "strong",
      "c->d": "strong",
      "b->side": "faint",
    });
    expect(emphasis(layoutLearnSkillTree(dag, null, { routeGoalSlug: "side" }))).toMatchObject({
      "a->b": "strong",
      "b->side": "strong",
    });
    expect(idle.nodes.map((entry) => entry.done)).toEqual([true, true, false, false, false]);
  });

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

function meanPairwiseDistance(
  entries: ReadonlyArray<{ readonly x: number; readonly y: number; readonly size: number }>,
): number {
  let total = 0;
  let count = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const a = nodeCenter(entries[i]!);
    for (let j = i + 1; j < entries.length; j += 1) {
      const b = nodeCenter(entries[j]!);
      total += Math.hypot(a.x - b.x, a.y - b.y);
      count += 1;
    }
  }
  return count === 0 ? 0 : total / count;
}

function meanEdgeLength(layout: ReturnType<typeof layoutLearnSkillTree>): number {
  const bySlug = new Map(layout.nodes.map((entry) => [entry.node.slug, nodeCenter(entry)]));
  let total = 0;
  let count = 0;
  for (const edge of layout.edges) {
    const a = bySlug.get(edge.from);
    const b = bySlug.get(edge.to);
    if (!a || !b) continue;
    total += Math.hypot(a.x - b.x, a.y - b.y);
    count += 1;
  }
  return count === 0 ? 0 : total / count;
}

describe("knowledge graph layout", () => {
  const crossLinks: ReadonlyArray<LearnKnowledgeRelationship> = [
    { from: "alpha-1", to: "gamma-2", kind: "related" },
    { from: "beta-3", to: "delta-1", kind: "applies-to" },
    { from: "alpha-5", to: "beta-2", kind: "alternative" },
    { from: "gamma-4", to: "delta-5", kind: "uses" },
    { from: "beta-6", to: "gamma-0", kind: "combines" },
  ];

  it("keeps omitted legacy mode and explicit Path untouched by relationships or graphSettings", () => {
    const course = deepCourse();
    const legacyBaseline = layoutLearnSkillTree(course, "beta-2", { routeGoalSlug: "delta-7" });
    const legacyWithGraphOptions = layoutLearnSkillTree(course, "beta-2", {
      routeGoalSlug: "delta-7",
      relationships: crossLinks,
      graphSettings: { spacing: 2, attraction: 2, repulsion: 2 },
    });
    expect(legacyWithGraphOptions).toEqual(legacyBaseline);
    expect(legacyWithGraphOptions.edges.every((edge) => !("relationship" in edge))).toBe(true);

    const pathBaseline = layoutLearnSkillTree(course, "beta-2", {
      mode: "path",
      routeGoalSlug: "delta-7",
    });
    const pathWithGraphOptions = layoutLearnSkillTree(course, "beta-2", {
      mode: "path",
      routeGoalSlug: "delta-7",
      relationships: crossLinks,
      graphSettings: { spacing: 2, attraction: 2, repulsion: 2 },
    });
    expect(pathWithGraphOptions).toEqual(pathBaseline);
    expect(pathWithGraphOptions.edges.every((edge) => !("relationship" in edge))).toBe(true);
  });

  it("lays out multi-cluster and single-cluster graphs organically with bounded non-overlapping labels", () => {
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
        mode: "graph",
        relationships,
      });
      expect(layout.nodes).toHaveLength(course.length);
      expect(Number.isFinite(layout.width)).toBe(true);
      expect(Number.isFinite(layout.height)).toBe(true);
      expect(layout.width).toBeGreaterThan(0);
      expect(layout.height).toBeGreaterThan(0);
      expect(layout.width).toBeLessThan(8_000);
      expect(layout.height).toBeLessThan(8_000);

      const boxes = footprints(layout);
      for (const [index, a] of boxes.entries()) {
        expect(a.box.left).toBeGreaterThanOrEqual(0);
        expect(a.box.top).toBeGreaterThanOrEqual(0);
        expect(a.box.right).toBeLessThanOrEqual(layout.width);
        expect(a.box.bottom).toBeLessThanOrEqual(layout.height);
        for (const b of boxes.slice(index + 1)) {
          if (a.slug === b.slug) continue;
          expect(overlaps(a.box, b.box), `${a.slug} overlaps ${b.slug}`).toBe(false);
        }
      }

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
      expect(layoutLearnSkillTree(course, null, { mode: "graph", relationships })).toEqual(layout);
    }

    // Cluster attraction keeps nodes closer to their own cluster than to other clusters.
    const multiLayout = layoutLearnSkillTree(multiCluster, null, {
      mode: "graph",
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

  it("integrates cross-links into force positions and responds to spacing, attraction and repulsion", () => {
    const chain = Array.from({ length: 8 }, (_, index) =>
      node(`step-${index}`, {
        title: `Step ${index}`,
        prerequisites: index === 0 ? [] : [`step-${index - 1}`],
      }),
    );
    const distBetween = (
      layout: ReturnType<typeof layoutLearnSkillTree>,
      slugA: string,
      slugB: string,
    ) => {
      const a = nodeCenter(layout.nodes.find((entry) => entry.node.slug === slugA)!);
      const b = nodeCenter(layout.nodes.find((entry) => entry.node.slug === slugB)!);
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const withoutCross = layoutLearnSkillTree(chain, null, { mode: "graph" });
    const withCross = layoutLearnSkillTree(chain, null, {
      mode: "graph",
      relationships: [{ from: "step-0", to: "step-7", kind: "related" }],
    });
    expect(distBetween(withCross, "step-0", "step-7")).toBeLessThan(
      distBetween(withoutCross, "step-0", "step-7"),
    );

    const course = [
      node("a1", { cluster: "a" }),
      node("a2", { cluster: "a", prerequisites: ["a1"] }),
      node("a3", { cluster: "a", prerequisites: ["a2"] }),
      node("b1", { cluster: "b" }),
      node("b2", { cluster: "b", prerequisites: ["b1"] }),
      node("b3", { cluster: "b", prerequisites: ["b2"] }),
      node("c1", { cluster: "c" }),
      node("c2", { cluster: "c", prerequisites: ["c1"] }),
      node("c3", { cluster: "c", prerequisites: ["c2"] }),
    ];

    const base = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: DEFAULT_LEARN_GRAPH_SETTINGS,
    });
    const wider = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: { spacing: 1.8, attraction: 1, repulsion: 1 },
    });
    expect(meanPairwiseDistance(wider.nodes)).toBeGreaterThan(meanPairwiseDistance(base.nodes));

    const weakPull = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: { spacing: 1, attraction: 0.3, repulsion: 1 },
    });
    const strongPull = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: { spacing: 1, attraction: 2.5, repulsion: 1 },
    });
    expect(meanEdgeLength(strongPull)).toBeLessThan(meanEdgeLength(weakPull));

    const lowRepulse = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: { spacing: 1, attraction: 1, repulsion: 0.3 },
    });
    const highRepulse = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: { spacing: 1, attraction: 1, repulsion: 2.5 },
    });
    expect(meanPairwiseDistance(highRepulse.nodes)).toBeGreaterThan(
      meanPairwiseDistance(lowRepulse.nodes),
    );

    // Non-positive or NaN multipliers fall back to default 1.
    const invalidSettings = layoutLearnSkillTree(course, null, {
      mode: "graph",
      relationships: [{ from: "a2", to: "b2", kind: "related" }],
      graphSettings: { spacing: 0, attraction: -2, repulsion: Number.NaN },
    });
    expect(invalidSettings).toEqual(base);
  });

  it("never lets an active route filter or dominate graph mode, and highlights only selection and immediate neighbors", () => {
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

    const idleWithRoute = layoutLearnSkillTree(dag, null, {
      mode: "graph",
      routeGoalSlug: "d",
      routeSlugs: ["a", "b", "c", "d"],
      relationships,
    });
    expect(idleWithRoute.routeSlugs).toEqual([]);
    expect(learnSkillTreeRouteRegion(idleWithRoute)).toBeUndefined();
    expect(
      idleWithRoute.nodes.every((entry) => entry.inRoute && entry.routeStep === undefined),
    ).toBe(true);
    expect(idleWithRoute.edges.every((edge) => edge.inRoute)).toBe(true);
    expect(
      idleWithRoute.edges.every(
        (edge) => !edge.highlighted && edge.highlightKind === "none" && edge.emphasis !== "strong",
      ),
    ).toBe(true);

    // Selecting `c` highlights `c` and its immediate neighbors (`b`, `d`, `bridge`, `a` via direct link),
    // never 2-hop non-incident edges like `a->b` or `bridge->far`.
    const selected = layoutLearnSkillTree(dag, "c", {
      mode: "graph",
      routeGoalSlug: "d",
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

  it("never treats typed relationships as prerequisites or route order", () => {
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

    const pathWithRels = layoutLearnSkillTree(nodes, "goal", {
      mode: "path",
      routeGoalSlug: "goal",
      relationships,
    });
    expect(pathWithRels.routeSlugs).toEqual(["foundations", "goal"]);
    expect([...pathWithRels.ancestorSlugs]).toEqual(["foundations"]);

    const graphWithRels = layoutLearnSkillTree(nodes, "goal", {
      mode: "graph",
      routeGoalSlug: "goal",
      relationships,
    });
    expect([...graphWithRels.ancestorSlugs]).toEqual(["foundations"]);
    expect(graphWithRels.nodes.find((entry) => entry.node.slug === "goal")?.tier).toBe(1);
    expect(graphWithRels.nodes.find((entry) => entry.node.slug === "peer")?.tier).toBe(0);
    expect([...graphWithRels.spineSlugs]).not.toContain("peer");
    expect([...graphWithRels.spineSlugs]).not.toContain("alt");
  });

  it("never reflows on selection or progress changes and reuses cached geometry", () => {
    const course = authoringExample();
    const relationships: ReadonlyArray<LearnKnowledgeRelationship> = [
      { from: "moves", to: "shared-borrows", kind: "related" },
      { from: "copy-types", to: "lifetimes", kind: "alternative" },
    ];
    const firstGeometry = layoutLearnSkillTreeGeometry(course, undefined, {
      mode: "graph",
      relationships,
    });
    const sameRefGeometry = layoutLearnSkillTreeGeometry(course, undefined, {
      mode: "graph",
      relationships,
    });
    expect(sameRefGeometry).toBe(firstGeometry);

    const progressedNodes = course.map((entry) => ({ ...entry, status: "owned" as const }));
    const progressedGeometry = layoutLearnSkillTreeGeometry(progressedNodes, undefined, {
      mode: "graph",
      relationships,
    });
    expect(progressedGeometry.edges).toBe(firstGeometry.edges);

    const idle = layoutLearnSkillTree(course, null, { mode: "graph", relationships });
    const selected = layoutLearnSkillTree(course, "moves", { mode: "graph", relationships });
    const progressed = layoutLearnSkillTree(progressedNodes, "lifetimes", {
      mode: "graph",
      relationships,
      routeGoalSlug: "lifetimes",
    });
    const coords = (layout: ReturnType<typeof layoutLearnSkillTree>) =>
      layout.nodes.map((entry) => [entry.x, entry.y]);
    expect(coords(selected)).toEqual(coords(idle));
    expect(coords(progressed)).toEqual(coords(idle));
    expect(selected.edges.map((edge) => edge.path)).toEqual(idle.edges.map((edge) => edge.path));

    // Passing stale geometry from another mode recomputes the requested mode instead.
    const legacyGeometry = layoutLearnSkillTreeGeometry(course);
    const pathGeometry = layoutLearnSkillTreeGeometry(course, undefined, { mode: "path" });
    expect(legacyGeometry.mode).toBeUndefined();
    expect(pathGeometry.mode).toBe("path");
    expect(firstGeometry.mode).toBe("graph");
    for (const staleGeometry of [legacyGeometry, pathGeometry]) {
      const graphOverStale = layoutLearnSkillTree(
        course,
        null,
        { mode: "graph", relationships },
        staleGeometry,
      );
      expect(graphOverStale.edges.filter((edge) => edge.relationship !== undefined)).toHaveLength(
        2,
      );
      expect(coords(graphOverStale)).toEqual(coords(idle));
    }

    const legacyBaseline = layoutLearnSkillTree(course, null);
    for (const staleGeometry of [firstGeometry, pathGeometry]) {
      const legacyOverStale = layoutLearnSkillTree(course, null, undefined, staleGeometry);
      expect(legacyOverStale.edges.every((edge) => edge.relationship === undefined)).toBe(true);
      expect(coords(legacyOverStale)).toEqual(coords(legacyBaseline));
    }

    const pathBaseline = layoutLearnSkillTree(course, null, { mode: "path" });
    for (const staleGeometry of [firstGeometry, legacyGeometry]) {
      const pathOverStale = layoutLearnSkillTree(course, null, { mode: "path" }, staleGeometry);
      expect(pathOverStale.edges.every((edge) => edge.relationship === undefined)).toBe(true);
      expect(coords(pathOverStale)).toEqual(coords(pathBaseline));
    }
  });

  it("ignores bad endpoints, self-loops, and duplicates, and handles cycles and small graphs", () => {
    const empty = layoutLearnSkillTree([], null, { mode: "graph" });
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);

    const single = layoutLearnSkillTree([node("solo")], "solo", {
      mode: "graph",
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
      mode: "graph",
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
    const boxes = footprints(layout);
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        if (a.slug === b.slug) continue;
        expect(overlaps(a.box, b.box)).toBe(false);
      }
    }
    // Parallel edges between `a` and `b` curve apart instead of collapsing onto one line.
    const abPaths = layout.edges
      .filter(
        (edge) => (edge.from === "a" && edge.to === "b") || (edge.from === "b" && edge.to === "a"),
      )
      .map((edge) => edge.path);
    expect(abPaths.length).toBeGreaterThanOrEqual(3);
    expect(new Set(abPaths).size).toBe(abPaths.length);
  });

  function graphVisualBox(
    entry: Pick<LearnSkillTreeGeometryNode, "x" | "y" | "size" | "labelWidth" | "labelHeight">,
    nodeScale = 1,
  ): Box {
    const cx = entry.x + entry.size / 2;
    const cy = entry.y + entry.size / 2;
    const halfToken = (entry.size * nodeScale) / 2;
    const halfW = Math.max(halfToken + 12, entry.labelWidth / 2);
    return {
      left: cx - halfW,
      top: cy - halfToken - 18,
      right: cx + halfW,
      bottom: cy + halfToken + LEARN_SKILL_LABEL_GAP + entry.labelHeight + 4,
    };
  }

  function expectNoGraphVisualOverlaps(
    entries: ReadonlyArray<
      Pick<LearnSkillTreeGeometryNode, "node" | "x" | "y" | "size" | "labelWidth" | "labelHeight">
    >,
    nodeScale = 1,
  ) {
    const boxes = entries.map((entry) => ({
      slug: entry.node.slug,
      box: graphVisualBox(entry, nodeScale),
    }));
    for (let i = 0; i < boxes.length; i += 1) {
      const a = boxes[i]!;
      for (let j = i + 1; j < boxes.length; j += 1) {
        const b = boxes[j]!;
        expect(overlaps(a.box, b.box), `${a.slug} overlaps ${b.slug} at scale ${nodeScale}`).toBe(
          false,
        );
      }
    }
  }

  it("keeps zero visual overlaps across nodeScale and spacing combinations including badge clearance", () => {
    const course = deepCourse();
    const denseLinks: ReadonlyArray<LearnKnowledgeRelationship> = [
      ...crossLinks,
      { from: "alpha-0", to: "beta-0", kind: "related" },
      { from: "beta-4", to: "gamma-3", kind: "uses" },
      { from: "gamma-7", to: "delta-2", kind: "combines" },
    ];
    for (const nodeScale of [0.75, 1, 1.25] as const) {
      for (const spacing of [0.5, 1, 2] as const) {
        const layout = layoutLearnSkillTree(course, null, {
          mode: "graph",
          relationships: denseLinks,
          nodeScale,
          graphSettings: { ...DEFAULT_LEARN_GRAPH_SETTINGS, spacing },
        });
        expect(layout.nodes).toHaveLength(course.length);
        expect(layout.width).toBeGreaterThan(0);
        expect(layout.height).toBeGreaterThan(0);
        expect(layout.width).toBeLessThan(8_000);
        expect(layout.height).toBeLessThan(8_000);
        expectNoGraphVisualOverlaps(layout.nodes, nodeScale);
        for (const entry of layout.nodes) {
          const box = graphVisualBox(entry, nodeScale);
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.top).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(layout.width);
          expect(box.bottom).toBeLessThanOrEqual(layout.height);
        }
      }
    }

    // Cold-start geometry cache differentiates normalized nodeScale and clamps out-of-range values.
    const small = layoutLearnSkillTreeGeometry(course, undefined, {
      mode: "graph",
      relationships: denseLinks,
      nodeScale: 0.75,
    });
    const clampedSmall = layoutLearnSkillTreeGeometry(course, undefined, {
      mode: "graph",
      relationships: denseLinks,
      nodeScale: 0.2,
    });
    const large = layoutLearnSkillTreeGeometry(course, undefined, {
      mode: "graph",
      relationships: denseLinks,
      nodeScale: 1.25,
    });
    const clampedLarge = layoutLearnSkillTreeGeometry(course, undefined, {
      mode: "graph",
      relationships: denseLinks,
      nodeScale: 3,
    });
    expect(clampedSmall).toBe(small);
    expect(clampedLarge).toBe(large);
    expect(large.nodes.map((entry) => [entry.x, entry.y])).not.toEqual(
      small.nodes.map((entry) => [entry.x, entry.y]),
    );
  });

  it("preserves mental map and pinned coordinates on warm-started incremental additions", () => {
    const baseCourse = deepCourse();
    const before = layoutLearnSkillTreeGeometry(baseCourse, undefined, {
      mode: "graph",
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
    const pinnedSlugs = new Set(["alpha-0", "delta-7"]);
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
      mode: "graph",
      relationships: expandedLinks,
      previousPositions,
      pinnedSlugs,
    });
    expect(after.nodes).toHaveLength(expandedCourse.length);
    expectNoGraphVisualOverlaps(after.nodes, 1);

    const afterBySlug = new Map(after.nodes.map((entry) => [entry.node.slug, entry]));
    for (const slug of pinnedSlugs) {
      const prev = previousPositions.get(slug)!;
      const next = afterBySlug.get(slug)!;
      expect(next.x).toBe(prev.x);
      expect(next.y).toBe(prev.y);
    }

    const oneHopSlugs = new Set(["beta-2", "gamma-1"]);
    const displacements = baseCourse
      .filter((entry) => !oneHopSlugs.has(entry.slug) && !pinnedSlugs.has(entry.slug))
      .map((entry) => {
        const prev = previousPositions.get(entry.slug)!;
        const next = afterBySlug.get(entry.slug)!;
        return Math.hypot(next.x - prev.x, next.y - prev.y);
      })
      .toSorted((left, right) => left - right);
    const medianDisplacement = displacements[Math.floor(displacements.length / 2)]!;
    expect(medianDisplacement).toBeLessThan(20);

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

  it("keeps dropped pinned nodes stationary in resolveGraphOverlaps while clearing neighbors and separating colliding pins", () => {
    const course = authoringExample();
    const base = layoutLearnSkillTreeGeometry(course, undefined, { mode: "graph" });
    const victim = base.nodes[3]!;
    const mover = base.nodes[0]!;
    const dropped = base.nodes.map((entry) =>
      entry.node.slug === mover.node.slug ? { ...entry, x: victim.x, y: victim.y } : { ...entry },
    );
    const snapshot = dropped.map((entry) => ({ slug: entry.node.slug, x: entry.x, y: entry.y }));

    for (const nodeScale of [1, 1.25] as const) {
      const resolved = resolveGraphOverlaps(dropped, {
        spacing: 1,
        nodeScale,
        pinnedSlugs: new Set([mover.node.slug]),
      });
      // Input entries remain unmutated.
      expect(dropped.map((entry) => ({ slug: entry.node.slug, x: entry.x, y: entry.y }))).toEqual(
        snapshot,
      );
      const resolvedMover = resolved.find((entry) => entry.node.slug === mover.node.slug)!;
      const resolvedVictim = resolved.find((entry) => entry.node.slug === victim.node.slug)!;
      expect(resolvedMover.x).toBe(victim.x);
      expect(resolvedMover.y).toBe(victim.y);
      expect(Math.hypot(resolvedVictim.x - victim.x, resolvedVictim.y - victim.y)).toBeGreaterThan(
        0,
      );
      expectNoGraphVisualOverlaps(resolved, nodeScale);
    }

    // Two pinned nodes dropped directly on top of each other still separate deterministically.
    const pinA: LearnSkillTreeGeometryNode = { ...base.nodes[0]!, x: 200, y: 200 };
    const pinB: LearnSkillTreeGeometryNode = { ...base.nodes[1]!, x: 200, y: 200 };
    const pinnedPair = new Set([pinA.node.slug, pinB.node.slug]);
    const separatedA = resolveGraphOverlaps([pinA, pinB], { pinnedSlugs: pinnedPair });
    const separatedB = resolveGraphOverlaps([pinA, pinB], { pinnedSlugs: pinnedPair });
    expect(separatedA).toEqual(separatedB);
    expectNoGraphVisualOverlaps(separatedA, 1);
    expect([separatedA[0]!.x, separatedA[0]!.y]).not.toEqual([200, 200]);
    expect([separatedA[1]!.x, separatedA[1]!.y]).not.toEqual([200, 200]);

    // Dense coincident stack with one pin resolves strictly overlap-free and keeps the pin exact.
    const stack = base.nodes.slice(0, 12).map((entry) => ({ ...entry, x: 150, y: 150 }));
    const anchorSlug = stack[0]!.node.slug;
    const unstacked = resolveGraphOverlaps(stack, { pinnedSlugs: new Set([anchorSlug]) });
    expect(unstacked[0]!.x).toBe(150);
    expect(unstacked[0]!.y).toBe(150);
    expectNoGraphVisualOverlaps(unstacked, 1);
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

    const coldBefore = layoutLearnSkillTreeGeometry(initial, undefined, {
      mode: "graph",
      relationships: crossLinks,
      nodeScale: 1.25,
    });
    const coldAfter = layoutLearnSkillTreeGeometry(updated, undefined, {
      mode: "graph",
      relationships: crossLinks,
      nodeScale: 1.25,
    });
    expect(coldAfter.edges).toBe(coldBefore.edges);
    expect(coldAfter.nodes.map((entry) => [entry.x, entry.y])).toEqual(
      coldBefore.nodes.map((entry) => [entry.x, entry.y]),
    );

    const previousPositions = new Map(
      coldBefore.nodes.slice(0, -2).map((entry) => [entry.node.slug, { x: entry.x, y: entry.y }]),
    );
    const pinnedSlugs = new Set([initial[0]!.slug]);
    const warmBefore = layoutLearnSkillTreeGeometry(initial, undefined, {
      mode: "graph",
      relationships: crossLinks,
      nodeScale: 1.25,
      previousPositions,
      pinnedSlugs,
    });
    const warmAfter = layoutLearnSkillTreeGeometry(updated, undefined, {
      mode: "graph",
      relationships: crossLinks,
      nodeScale: 1.25,
      previousPositions,
      pinnedSlugs,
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

describe("linear path mode", () => {
  it("lays out one centered vertical sequence top to bottom with consecutive edges only and no branches", () => {
    const course = authoringCourseSnapshot();
    const geometry = layoutLearnSkillTreeGeometry(course.nodes, course.clusters, {
      mode: "path",
      routeGoalSlug: "lifetimes",
    });
    expect(geometry.mode).toBe("path");
    expect(geometry.groups).toBeUndefined();

    const layout = layoutLearnSkillTree(
      course.nodes,
      null,
      {
        mode: "path",
        clusters: course.clusters,
        routeGoalSlug: "lifetimes",
        recommendedGoal: course.recommendedGoal,
      },
      geometry,
    );
    const expectedSlugs = buildLearnRouteSlugs(course.nodes, "lifetimes");
    expect(layout.routeSlugs).toEqual(expectedSlugs);
    expect(layout.nodes.map((entry) => entry.node.slug)).toEqual(expectedSlugs);
    expect(layout.nodes.map((entry) => entry.tier)).toEqual(expectedSlugs.map((_, index) => index));
    expect(layout.nodes.map((entry) => entry.routeStep)).toEqual(
      expectedSlugs.map((_, index) => index + 1),
    );
    expect(layout.nodes.every((entry) => entry.inRoute)).toBe(true);

    // Every token shares the exact centered vertical axis and steps strictly downward.
    const expectedCenterX = layout.width / 2;
    for (let index = 0; index < layout.nodes.length; index += 1) {
      const current = layout.nodes[index]!;
      expect(current.x + current.size / 2).toBeCloseTo(expectedCenterX, 5);
      if (index > 0) {
        const previous = layout.nodes[index - 1]!;
        expect(current.y).toBeGreaterThan(
          previous.y + previous.size + LEARN_SKILL_LABEL_GAP + previous.labelHeight,
        );
      }
    }

    // Only consecutive edges exist — no skip edges, no branches, no cross-links.
    expect(layout.edges).toHaveLength(expectedSlugs.length - 1);
    expect(layout.edges.map((edge) => [edge.from, edge.to])).toEqual(
      expectedSlugs.slice(0, -1).map((slug, index) => [slug, expectedSlugs[index + 1]!]),
    );
    for (const edge of layout.edges) {
      expect(edge.inRoute).toBe(true);
      expect("relationship" in edge).toBe(false);
      for (const point of edge.points) {
        expect(point.x).toBeCloseTo(expectedCenterX, 5);
      }
      for (let index = 1; index < edge.points.length; index += 1) {
        expect(edge.points[index]!.y).toBeGreaterThan(edge.points[index - 1]!.y);
      }
    }

    // Zero overlaps and all boxes stay inside canvas bounds.
    const boxes = footprints(layout);
    for (const [index, a] of boxes.entries()) {
      expect(a.box.left).toBeGreaterThanOrEqual(0);
      expect(a.box.top).toBeGreaterThanOrEqual(0);
      expect(a.box.right).toBeLessThanOrEqual(layout.width);
      expect(a.box.bottom).toBeLessThanOrEqual(layout.height);
      for (const b of boxes.slice(index + 1)) {
        if (a.slug === b.slug) continue;
        expect(overlaps(a.box, b.box), `${a.slug} overlaps ${b.slug}`).toBe(false);
      }
    }
  });

  it("prefers supplied routeSlugs order, else routeGoalSlug, else default recommended route", () => {
    const dag = [
      node("a", { status: "owned" }),
      node("b", { status: "active", prerequisites: ["a"] }),
      node("c", { status: "locked", prerequisites: ["a"] }),
      node("side", { role: "side", status: "active", prerequisites: ["a"] }),
      node("cap", { role: "capstone", status: "locked", prerequisites: ["b", "c"] }),
    ];

    // User saved order wins over routeGoalSlug and preserves arbitrary order, deduping and dropping missing slugs.
    const saved = layoutLearnSkillTree(dag, null, {
      mode: "path",
      routeSlugs: ["side", "missing", "c", "a", "c"],
      routeGoalSlug: "b",
      recommendedGoal: "cap",
    });
    expect(saved.routeSlugs).toEqual(["side", "c", "a"]);
    expect(saved.nodes.map((entry) => entry.node.slug)).toEqual(["side", "c", "a"]);
    expect(saved.edges.map((edge) => edge.id)).toEqual(["side->c", "c->a"]);

    // Empty or all-missing routeSlugs falls through to routeGoalSlug prerequisite order.
    const goal = layoutLearnSkillTree(dag, null, {
      mode: "path",
      routeSlugs: ["missing"],
      routeGoalSlug: "b",
      recommendedGoal: "cap",
    });
    expect(goal.routeSlugs).toEqual(["a", "b"]);
    expect(goal.edges.map((edge) => edge.id)).toEqual(["a->b"]);

    // Missing or omitted routeGoalSlug falls back to the default recommended route.
    for (const routeGoalSlug of [undefined, null, "missing"] as const) {
      const fallback = layoutLearnSkillTree(dag, null, {
        mode: "path",
        routeGoalSlug,
        recommendedGoal: "cap",
      });
      expect(fallback.routeSlugs).toEqual(["a", "b", "c", "cap"]);
      expect(fallback.edges.map((edge) => edge.id)).toEqual(["a->b", "b->c", "c->cap"]);
    }

    // Empty and single-node courses stay well-formed.
    const empty = layoutLearnSkillTree([], null, { mode: "path" });
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);
    expect(empty.routeSlugs).toEqual([]);

    const single = layoutLearnSkillTree([node("solo")], "solo", { mode: "path" });
    expect(single.routeSlugs).toEqual(["solo"]);
    expect(single.nodes).toHaveLength(1);
    expect(single.edges).toEqual([]);
    expect(single.nodes[0]?.inSelectedRoute).toBe(true);
  });

  it("keeps planned steps represented on the path while not openable and skipped by upNextSlug", () => {
    const staged = [
      node("intro", { status: "owned", readiness: "ready" }),
      node("outline-next", { status: "active", readiness: "planned", prerequisites: ["intro"] }),
      node("ready-later", { status: "active", readiness: "ready", prerequisites: ["intro"] }),
      node("capstone", {
        role: "capstone",
        status: "locked",
        readiness: "planned",
        prerequisites: ["outline-next", "ready-later"],
      }),
    ];
    const layout = layoutLearnSkillTree(staged, "outline-next", {
      mode: "path",
      routeGoalSlug: "capstone",
    });
    expect(layout.routeSlugs).toEqual(["intro", "outline-next", "ready-later", "capstone"]);
    const plannedEntry = layout.nodes.find((entry) => entry.node.slug === "outline-next")!;
    expect(plannedEntry).toBeDefined();
    expect(isLearnStepUnavailable(plannedEntry.node)).toBe(true);
    expect(plannedEntry.inSelectedRoute).toBe(true);
    // Continue skips planned steps and lands on the next openable step.
    expect(layout.upNextSlug).toBe("ready-later");
    // Keyboard navigation still steps onto and past the planned outline step.
    expect(nearestLearnSkillNode(layout.nodes, "intro", "down")).toBe("outline-next");
    expect(nearestLearnSkillNode(layout.nodes, "outline-next", "down")).toBe("ready-later");
  });

  it("maintains selection highlights, route camera framing, keyboard navigation, and geometry reuse", () => {
    const dag = [
      node("a", { status: "owned" }),
      node("b", { status: "owned", prerequisites: ["a"] }),
      node("c", { status: "active", prerequisites: ["a"] }),
      node("d", { role: "capstone", status: "locked", prerequisites: ["b", "c"] }),
      node("side", { role: "side", status: "active", prerequisites: ["a"] }),
    ];
    const viewport = { width: 1200, height: 800 };
    const inset = { left: 120, right: 300 };

    const idle = layoutLearnSkillTree(dag, null, { mode: "path", routeGoalSlug: "d" });
    const selected = layoutLearnSkillTree(dag, "c", { mode: "path", routeGoalSlug: "d" });
    expect(selected.nodes.map((entry) => [entry.x, entry.y])).toEqual(
      idle.nodes.map((entry) => [entry.x, entry.y]),
    );
    expect(
      selected.nodes.filter((entry) => entry.inSelectedRoute).map((entry) => entry.node.slug),
    ).toEqual(["a", "b", "c"]);
    expect(Object.fromEntries(selected.edges.map((edge) => [edge.id, edge.highlightKind]))).toEqual(
      {
        "a->b": "prereq",
        "b->c": "prereq",
        "c->d": "unlocks",
      },
    );

    // Camera helpers frame and refocus the linear path cleanly.
    const routeRegion = learnSkillTreeRouteRegion(selected);
    expect(routeRegion).toBeDefined();
    const fitted = fitLearnSkillTree(selected, viewport, inset, routeRegion);
    const centerInViewport = fitted.x + (selected.width / 2) * fitted.scale;
    expect(centerInViewport).toBeCloseTo(
      inset.left + (viewport.width - inset.left - inset.right) / 2,
    );
    const entryC = selected.nodes.find((entry) => entry.node.slug === "c")!;
    expect(refocusLearnSkillTree(selected, "c", viewport, inset)).toEqual(
      centerLearnSkillTreeView(entryC, viewport, inset, 1),
    );
    // An off-path selection falls back to upNextSlug on refocus.
    expect(refocusLearnSkillTree(selected, "side", viewport, inset)).toEqual(
      centerLearnSkillTreeView(entryC, viewport, inset, 1),
    );
    expect(focusLearnSkillTree(selected, viewport, inset).scale).toBeGreaterThanOrEqual(
      LEARN_SKILL_TREE_FOCUS_MIN_SCALE,
    );

    // Vertical keyboard navigation steps cleanly along the path; left/right never branch.
    expect(nearestLearnSkillNode(selected.nodes, "a", "down")).toBe("b");
    expect(nearestLearnSkillNode(selected.nodes, "b", "down")).toBe("c");
    expect(nearestLearnSkillNode(selected.nodes, "c", "up")).toBe("b");
    expect(nearestLearnSkillNode(selected.nodes, "a", "up")).toBeNull();
    expect(nearestLearnSkillNode(selected.nodes, "d", "down")).toBeNull();
    expect(nearestLearnSkillNode(selected.nodes, "b", "left")).toBeNull();
    expect(nearestLearnSkillNode(selected.nodes, "b", "right")).toBeNull();

    // Cached path geometry is reused for the same path and recomputed when the route goal changes.
    const geoD = layoutLearnSkillTreeGeometry(dag, undefined, { mode: "path", routeGoalSlug: "d" });
    const geoDAgain = layoutLearnSkillTreeGeometry(
      dag.map((entry) => ({ ...entry, status: "owned" as const })),
      undefined,
      { mode: "path", routeGoalSlug: "d" },
    );
    expect(geoDAgain.edges).toBe(geoD.edges);
    const switchedToB = layoutLearnSkillTree(dag, null, { mode: "path", routeGoalSlug: "b" }, geoD);
    expect(switchedToB.routeSlugs).toEqual(["a", "b"]);
    expect(switchedToB.edges.map((edge) => edge.id)).toEqual(["a->b"]);
  });
});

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

    // Every suggestion's steps match buildLearnRouteSlugs and what Path mode renders for that goal.
    for (const suggestion of suggestions) {
      const expected = buildLearnRouteSlugs(course.nodes, suggestion.goalSlug);
      expect(suggestion.steps).toEqual(expected);
      expect(suggestion.steps.at(-1)).toBe(suggestion.goalSlug);
      const pathLayout = layoutLearnSkillTree(course.nodes, null, {
        mode: "path",
        routeGoalSlug: suggestion.goalSlug,
        recommendedGoal: course.recommendedGoal,
      });
      expect(pathLayout.routeSlugs).toEqual(suggestion.steps);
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
