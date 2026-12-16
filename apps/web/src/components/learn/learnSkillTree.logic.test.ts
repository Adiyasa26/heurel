import { EnvironmentId } from "@t3tools/contracts";
import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { useLearnStudioStore } from "~/learnStudioStore";

import { LEARN_AUTHORING_PACK } from "@t3tools/shared/learnAuthoring";
import { learnContinueSlug } from "@t3tools/shared/learnTree";

import {
  centerLearnSkillTreeView,
  diffLearnUnlocks,
  estimateLearnRouteMinutes,
  fitLearnSkillTree,
  focusLearnSkillTree,
  layoutLearnSkillTree,
  LEARN_SKILL_LABEL_GAP,
  LEARN_SKILL_LANDMARK_SIZE,
  LEARN_SKILL_TOKEN_SIZE,
  LEARN_SKILL_TREE_CUE_SCALE,
  LEARN_SKILL_TREE_FOCUS_MAX_SCALE,
  LEARN_SKILL_TREE_FOCUS_MIN_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
  learnNodeVisual,
  learnRetrievabilityPercent,
  learnSkillTokenSize,
  learnSkillTreeLod,
  learnSkillTreeOpenRegion,
  learnSkillTreeRouteRegion,
  matchesLearnSkillTreeFilter,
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
    expect(LEARN_SKILL_TREE_MIN_SCALE).toBe(0.25);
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
