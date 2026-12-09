import type {
  LearnCluster,
  LearnNodeRole,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import {
  buildLearnRouteSlugs,
  collectLearnTransitivePrerequisites,
  learnNodeDirectPrerequisites,
  learnContinueSlug,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
} from "@t3tools/shared/learnTree";

import type { LearnSkillTreeFilter } from "~/learnStudioStore";

export type LearnNodeVisual = "owned" | "assisted" | "active" | "reading" | "locked";

/** Verified reads as owned; a stub is open reading with nothing to master, never locked. */
export function learnNodeVisual(status: LearnTreeNodeSummary["status"]): LearnNodeVisual {
  switch (status) {
    case "owned":
    case "verified":
      return "owned";
    case "assisted":
      return "assisted";
    case "active":
      return "active";
    case "stub":
      return "reading";
    case "locked":
      return "locked";
  }
}

/** Nodes that were locked in `before` and are open in `after`: what a pass just opened. */
export function diffLearnUnlocks(
  before: ReadonlyArray<Pick<LearnTreeNodeSummary, "slug" | "status">>,
  after: ReadonlyArray<Pick<LearnTreeNodeSummary, "slug" | "status">>,
): ReadonlyArray<string> {
  const wasLocked = new Set(
    before.filter((node) => node.status === "locked").map((node) => node.slug),
  );
  return after
    .filter((node) => node.status !== "locked" && wasLocked.has(node.slug))
    .map((node) => node.slug);
}

/** Retention only means something once a node is owned; anything else reads as no review yet. */
export function learnRetrievabilityPercent(node: Pick<LearnTreeNodeSummary, "fsrs" | "status">) {
  return node.status === "owned" && node.fsrs ? Math.round(node.fsrs.retrievability * 100) : null;
}

export interface LearnSkillTreeSummary {
  readonly total: number;
  readonly owned: number;
  readonly coreTotal: number;
  readonly coreOwned: number;
  readonly sideTotal: number;
  readonly sideOwned: number;
  readonly assisted: number;
  readonly coreAssisted: number;
  readonly due: number;
  readonly mistakes: number;
  readonly progressPercent: number;
}

export function isLearnNodeDue(
  node: Pick<LearnTreeNodeSummary, "slug" | "fsrs" | "status">,
  dueSlugs: ReadonlySet<string>,
): boolean {
  return node.status === "owned" && (dueSlugs.has(node.slug) || node.fsrs?.isDue === true);
}

export function learnDueSlugSet(tree: Pick<LearnTreeSnapshot, "dueReviewSlugs">) {
  return new Set(tree.dueReviewSlugs ?? []);
}

export function activeLearnMistakes(tree: Pick<LearnTreeSnapshot, "mistakes">) {
  return (tree.mistakes ?? []).filter((mistake) => mistake.status !== "resolved");
}

export function summarizeLearnSkillTree(tree: LearnTreeSnapshot): LearnSkillTreeSummary {
  const dueSlugs = learnDueSlugSet(tree);
  let owned = 0;
  let coreTotal = 0;
  let coreOwned = 0;
  let sideTotal = 0;
  let sideOwned = 0;
  let assisted = 0;
  let coreAssisted = 0;
  let due = 0;
  for (const node of tree.nodes) {
    const visual = learnNodeVisual(node.status);
    const isSide = resolveLearnNodeRole(node) === "side";
    if (isSide) {
      sideTotal += 1;
      if (visual === "owned") sideOwned += 1;
    } else {
      coreTotal += 1;
      if (visual === "owned") coreOwned += 1;
      else if (visual === "assisted") coreAssisted += 1;
    }
    if (visual === "owned") owned += 1;
    else if (visual === "assisted") assisted += 1;
    if (isLearnNodeDue(node, dueSlugs)) due += 1;
  }
  const total = tree.nodes.length;
  return {
    total,
    owned,
    coreTotal,
    coreOwned,
    sideTotal,
    sideOwned,
    assisted,
    coreAssisted,
    due,
    // Courses without a journal still report per-node counts.
    mistakes: tree.mistakes
      ? activeLearnMistakes(tree).length
      : tree.nodes.reduce((sum, node) => sum + (node.mistakeCount ?? 0), 0),
    progressPercent:
      coreTotal > 0
        ? Math.round((coreOwned / coreTotal) * 100)
        : total === 0
          ? 0
          : Math.round((owned / total) * 100),
  };
}

export interface LearnClusterSummary {
  readonly cluster: LearnCluster;
  readonly total: number;
  readonly owned: number;
}

/** Clusters that hold at least one node, so a cluster filter never empties the canvas. */
export function summarizeLearnClusters(
  tree: Pick<LearnTreeSnapshot, "clusters" | "nodes">,
): ReadonlyArray<LearnClusterSummary> {
  return (tree.clusters ?? []).flatMap((cluster) => {
    const members = tree.nodes.filter((node) => node.cluster === cluster.id);
    if (members.length === 0) return [];
    const owned = members.filter((node) => learnNodeVisual(node.status) === "owned").length;
    return [{ cluster, total: members.length, owned }];
  });
}

export function matchesLearnSkillTreeFilter(
  node: LearnTreeNodeSummary,
  filter: LearnSkillTreeFilter,
  dueSlugs: ReadonlySet<string>,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "core":
      return resolveLearnNodeRole(node) !== "side";
    case "due":
      return isLearnNodeDue(node, dueSlugs);
    case "mistakes":
      return (node.mistakeCount ?? 0) > 0;
  }
}

export const LEARN_SKILL_NODE_WIDTH = 228;
export const LEARN_SKILL_NODE_HEIGHT = 84;
/** Below this zoom, cards drop their subtitles and the canvas reads as an overview. */
export const LEARN_SKILL_TREE_OVERVIEW_SCALE = 0.65;
/** At or above this zoom, cards also show their cue and the chosen analogy lens. */
export const LEARN_SKILL_TREE_CUE_SCALE = 1.15;

const SIDE_NODE_WIDTH = 196;
const SIDE_NODE_HEIGHT = 68;
const CAPSTONE_NODE_WIDTH = 248;
const CAPSTONE_NODE_HEIGHT = 92;
const PADDING = 48;
/** Room between depth columns and stacked stars inside one cluster island. */
const COLUMN_GAP = 64;
const STACK_GAP = 40;
/** Seeded wobble, kept under half of each gap so stars never collide. */
const JITTER_X = 18;
const JITTER_Y = 14;
const ISLAND_GAP = 120;
const ISLAND_WAVE = 72;
const MAX_ROW_WIDTH = 2_600;
const HULL_PADDING = 28;
const HULL_LABEL_ROOM = 22;
const LOOSE_GROUP = "";

/** Semantic zoom tier: overview (titles only), detail (status), cue (cue and analogy). */
export type LearnSkillTreeLod = "overview" | "detail" | "cue";

export function learnSkillTreeLod(scale: number): LearnSkillTreeLod {
  if (scale < LEARN_SKILL_TREE_OVERVIEW_SCALE) return "overview";
  return scale >= LEARN_SKILL_TREE_CUE_SCALE ? "cue" : "detail";
}

export function learnSkillNodeSize(role: LearnNodeRole): {
  readonly width: number;
  readonly height: number;
} {
  switch (role) {
    case "core":
      return { width: LEARN_SKILL_NODE_WIDTH, height: LEARN_SKILL_NODE_HEIGHT };
    case "side":
      return { width: SIDE_NODE_WIDTH, height: SIDE_NODE_HEIGHT };
    case "capstone":
      return { width: CAPSTONE_NODE_WIDTH, height: CAPSTONE_NODE_HEIGHT };
  }
}

export type LearnSkillTreeEdgeHighlight = "prereq" | "unlocks" | "spine" | "none";

export interface LearnSkillTreeLayoutNode {
  readonly node: LearnTreeNodeSummary;
  readonly tier: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly role: LearnNodeRole;
  readonly onSpine: boolean;
  readonly inSelectedRoute: boolean;
  /** On the active Route Mode path; every node is when no route is active. */
  readonly inRoute: boolean;
  readonly routeStep?: number | undefined;
}

export interface LearnSkillTreeLayoutEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly path: string;
  /** Touches the selected node or sits on its transitive prerequisite path. */
  readonly highlighted: boolean;
  readonly highlightKind: LearnSkillTreeEdgeHighlight;
  readonly isSide: boolean;
  /** Both ends sit on the active route; every edge does when no route is active. */
  readonly inRoute: boolean;
  readonly midX: number;
  readonly midY: number;
}

/** The translucent island drawn behind one cluster's stars. */
export interface LearnSkillTreeHull {
  readonly clusterId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LearnSkillTreeLayout {
  readonly nodes: ReadonlyArray<LearnSkillTreeLayoutNode>;
  readonly edges: ReadonlyArray<LearnSkillTreeLayoutEdge>;
  readonly hulls: ReadonlyArray<LearnSkillTreeHull>;
  readonly width: number;
  readonly height: number;
  readonly routeSlugs: ReadonlyArray<string>;
  readonly ancestorSlugs: ReadonlySet<string>;
  readonly spineSlugs: ReadonlySet<string>;
  readonly recommendedGoalSlug: string | null;
  readonly upNextSlug: string | null;
}

const isValidPinnedTier = (tier: number | undefined): tier is number =>
  tier !== undefined && Number.isInteger(tier) && tier >= 0;

const roundCoord = (value: number): number => Math.round(value * 10) / 10;

/** A stable `[-1, 1)` wobble from a slug, so the same course always draws the same sky. */
function seededUnit(seed: string, salt: number): number {
  let hash = 2_166_136_261 ^ salt;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return ((hash >>> 0) % 2_000) / 1_000 - 1;
}

/** Depth below the deepest prerequisite, honoring authored tiers and surviving cycles. */
function computeTiers(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
  prereqsBySlug: ReadonlyMap<string, ReadonlyArray<string>>,
): Map<string, number> {
  const tiers = new Map<string, number>();
  const visiting = new Set<string>();
  const tierOf = (slug: string): number => {
    const known = tiers.get(slug);
    if (known !== undefined) return known;
    const node = bySlug.get(slug);
    if (!node || visiting.has(slug)) return 0;
    if (isValidPinnedTier(node.tier)) {
      tiers.set(slug, node.tier);
      return node.tier;
    }
    visiting.add(slug);
    let tier = 0;
    for (const prerequisite of prereqsBySlug.get(slug) ?? []) {
      if (bySlug.has(prerequisite) && !visiting.has(prerequisite)) {
        tier = Math.max(tier, tierOf(prerequisite) + 1);
      }
    }
    visiting.delete(slug);
    tiers.set(slug, tier);
    return tier;
  };
  for (const node of nodes) tierOf(node.slug);
  return tiers;
}

interface Star {
  readonly node: LearnTreeNodeSummary;
  readonly role: LearnNodeRole;
  readonly tier: number;
  readonly width: number;
  readonly height: number;
  /** Center, relative to its island's top-left until islands are placed. */
  cx: number;
  cy: number;
}

interface Island {
  readonly clusterId: string;
  readonly stars: Star[];
  width: number;
  height: number;
  x: number;
  y: number;
}

/** Lays one cluster's stars out left to right by depth, stacked and gently wobbled per column. */
function layoutIsland(clusterId: string, stars: Star[]): Island {
  const minTier = Math.min(...stars.map((star) => star.tier));
  const columns = new Map<number, Star[]>();
  for (const star of stars) {
    const column = star.tier - minTier;
    const list = columns.get(column);
    if (list) list.push(star);
    else columns.set(column, [star]);
  }
  const ordered = [...columns.entries()].toSorted(([left], [right]) => left - right);
  const columnHeights = ordered.map(
    ([, column]) =>
      column.reduce((sum, star) => sum + star.height, 0) + (column.length - 1) * STACK_GAP,
  );
  const tallest = Math.max(...columnHeights);
  let cursorX = 0;
  ordered.forEach(([, column], index) => {
    const columnWidth = Math.max(...column.map((star) => star.width));
    let cursorY = (tallest - (columnHeights[index] ?? 0)) / 2;
    for (const star of column) {
      star.cx = cursorX + columnWidth / 2 + seededUnit(star.node.slug, 1) * JITTER_X;
      star.cy = cursorY + star.height / 2 + seededUnit(star.node.slug, 2) * JITTER_Y;
      cursorY += star.height + STACK_GAP;
    }
    cursorX += columnWidth + COLUMN_GAP;
  });
  const left = Math.min(...stars.map((star) => star.cx - star.width / 2));
  const top = Math.min(...stars.map((star) => star.cy - star.height / 2));
  for (const star of stars) {
    star.cx -= left;
    star.cy -= top;
  }
  return {
    clusterId,
    stars,
    width: Math.max(...stars.map((star) => star.cx + star.width / 2)),
    height: Math.max(...stars.map((star) => star.cy + star.height / 2)),
    x: 0,
    y: 0,
  };
}

/** A curve leaving and entering through the card sides that face each other. */
function edgePath(
  source: LearnSkillTreeLayoutNode,
  target: LearnSkillTreeLayoutNode,
): { readonly path: string; readonly midX: number; readonly midY: number } {
  const sx = source.x + source.width / 2;
  const sy = source.y + source.height / 2;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  const horizontal = Math.abs(tx - sx) >= Math.abs(ty - sy);
  const direction = horizontal ? Math.sign(tx - sx) || 1 : Math.sign(ty - sy) || 1;
  const x1 = roundCoord(horizontal ? sx + (direction * source.width) / 2 : sx);
  const y1 = roundCoord(horizontal ? sy : sy + (direction * source.height) / 2);
  const x2 = roundCoord(horizontal ? tx - (direction * target.width) / 2 : tx);
  const y2 = roundCoord(horizontal ? ty : ty - (direction * target.height) / 2);
  const bend = roundCoord(
    Math.max(28, (horizontal ? Math.abs(x2 - x1) : Math.abs(y2 - y1)) / 2) * direction,
  );
  const c1 = horizontal ? `${roundCoord(x1 + bend)} ${y1}` : `${x1} ${roundCoord(y1 + bend)}`;
  const c2 = horizontal ? `${roundCoord(x2 - bend)} ${y2}` : `${x2} ${roundCoord(y2 - bend)}`;
  return {
    path: `M ${x1} ${y1} C ${c1}, ${c2}, ${x2} ${y2}`,
    midX: roundCoord((x1 + x2) / 2),
    midY: roundCoord((y1 + y2) / 2),
  };
}

/**
 * The course as a constellation: each cluster is an island of stars flowing left to right by
 * prerequisite depth, islands follow learning order along a gentle wave, and every position comes
 * from the slugs alone so the sky never reshuffles. Route Mode keeps the whole archipelago and
 * marks the route; the canvas dims the rest.
 */
export function layoutLearnSkillTree(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  selectedSlug: string | null,
  options?: {
    readonly routeGoalSlug?: string | null | undefined;
    readonly recommendedGoal?: string | null | undefined;
  },
): LearnSkillTreeLayout {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const recommendedGoalSlug = resolveLearnRecommendedGoal(
    nodes,
    options?.recommendedGoal ?? undefined,
  );
  const spineSlugs: ReadonlySet<string> = new Set(
    recommendedGoalSlug !== null ? buildLearnRouteSlugs(nodes, recommendedGoalSlug) : [],
  );
  const routeSlugs: ReadonlyArray<string> = options?.routeGoalSlug
    ? buildLearnRouteSlugs(nodes, options.routeGoalSlug)
    : [];
  const inRouteMode = routeSlugs.length > 0;
  const routeStepBySlug = new Map(routeSlugs.map((slug, index) => [slug, index + 1]));
  const ancestorSlugs: ReadonlySet<string> =
    selectedSlug !== null && bySlug.has(selectedSlug)
      ? collectLearnTransitivePrerequisites(nodes, selectedSlug)
      : new Set();
  // The same Continue as the reader's pager; a finished route has nothing next on it.
  const upNextSlug = learnContinueSlug(
    { nodes, recommendedGoal: options?.recommendedGoal },
    { routeGoal: inRouteMode ? options?.routeGoalSlug : null },
  );
  const base = {
    routeSlugs,
    ancestorSlugs,
    spineSlugs,
    recommendedGoalSlug,
    upNextSlug,
  };
  if (nodes.length === 0) {
    return { ...base, nodes: [], edges: [], hulls: [], width: PADDING * 2, height: PADDING * 2 };
  }

  const prereqsBySlug = new Map<string, ReadonlyArray<string>>();
  for (const node of nodes) {
    prereqsBySlug.set(node.slug, learnNodeDirectPrerequisites(node, bySlug));
  }
  const tiers = computeTiers(nodes, bySlug, prereqsBySlug);

  const groups = new Map<string, Star[]>();
  for (const node of nodes) {
    const role = resolveLearnNodeRole(node);
    const { width, height } = learnSkillNodeSize(role);
    const star: Star = { node, role, tier: tiers.get(node.slug) ?? 0, width, height, cx: 0, cy: 0 };
    const key = node.cluster ?? LOOSE_GROUP;
    const list = groups.get(key);
    if (list) list.push(star);
    else groups.set(key, [star]);
  }
  // Islands follow learning order: the one whose first star comes earliest leads.
  const islands = [...groups.entries()]
    .map(([clusterId, stars]) =>
      layoutIsland(
        clusterId,
        stars.toSorted((left, right) => left.tier - right.tier),
      ),
    )
    .toSorted(
      (left, right) =>
        Math.min(...left.stars.map((star) => star.tier)) -
          Math.min(...right.stars.map((star) => star.tier)) ||
        nodes.indexOf(left.stars[0]!.node) - nodes.indexOf(right.stars[0]!.node),
    );

  let cursorX = 0;
  let rowTop = 0;
  let rowHeight = 0;
  islands.forEach((island, index) => {
    const framedWidth = island.width + HULL_PADDING * 2;
    if (cursorX > 0 && cursorX + framedWidth > MAX_ROW_WIDTH) {
      cursorX = 0;
      rowTop += rowHeight + ISLAND_GAP;
      rowHeight = 0;
    }
    const wave = Math.sin(index * 1.3) * ISLAND_WAVE;
    island.x = cursorX + HULL_PADDING;
    island.y = rowTop + ISLAND_WAVE + wave + HULL_PADDING + HULL_LABEL_ROOM;
    cursorX += framedWidth + ISLAND_GAP;
    rowHeight = Math.max(
      rowHeight,
      island.height + ISLAND_WAVE * 2 + HULL_PADDING * 2 + HULL_LABEL_ROOM,
    );
  });

  const allStars = islands.flatMap((island) =>
    island.stars.map((star) => ({
      star,
      left: island.x + star.cx - star.width / 2,
      top: island.y + star.cy - star.height / 2,
    })),
  );
  const shiftX = PADDING - Math.min(...islands.map((island) => island.x - HULL_PADDING));
  const shiftY =
    PADDING - Math.min(...islands.map((island) => island.y - HULL_PADDING - HULL_LABEL_ROOM));

  const placedBySlug = new Map<string, LearnSkillTreeLayoutNode>();
  const unordered = allStars.map(({ star, left, top }) => {
    const routeStep = routeStepBySlug.get(star.node.slug);
    const entry: LearnSkillTreeLayoutNode = {
      node: star.node,
      tier: star.tier,
      x: roundCoord(left + shiftX),
      y: roundCoord(top + shiftY),
      width: star.width,
      height: star.height,
      role: star.role,
      onSpine: spineSlugs.has(star.node.slug),
      inSelectedRoute:
        selectedSlug !== null &&
        (star.node.slug === selectedSlug || ancestorSlugs.has(star.node.slug)),
      inRoute: !inRouteMode || routeStep !== undefined,
      ...(routeStep === undefined ? {} : { routeStep }),
    };
    placedBySlug.set(star.node.slug, entry);
    return entry;
  });
  // Authored order keeps DOM order, and so tab order, stable across layouts.
  const placed = unordered.toSorted(
    (left, right) => nodes.indexOf(left.node) - nodes.indexOf(right.node),
  );

  const hulls: LearnSkillTreeHull[] = islands.flatMap((island) =>
    island.clusterId === LOOSE_GROUP
      ? []
      : [
          {
            clusterId: island.clusterId,
            x: roundCoord(island.x - HULL_PADDING + shiftX),
            y: roundCoord(island.y - HULL_PADDING - HULL_LABEL_ROOM + shiftY),
            width: roundCoord(island.width + HULL_PADDING * 2),
            height: roundCoord(island.height + HULL_PADDING * 2 + HULL_LABEL_ROOM),
          },
        ],
  );

  const edges: LearnSkillTreeLayoutEdge[] = [];
  for (const node of nodes) {
    const target = placedBySlug.get(node.slug);
    if (!target) continue;
    for (const prerequisite of prereqsBySlug.get(node.slug) ?? []) {
      const source = placedBySlug.get(prerequisite);
      if (!source) continue;
      const isSelectedPrereq =
        selectedSlug !== null &&
        (node.slug === selectedSlug || ancestorSlugs.has(node.slug)) &&
        ancestorSlugs.has(prerequisite);
      const inRoute = source.inRoute && target.inRoute;
      const highlightKind: LearnSkillTreeEdgeHighlight = isSelectedPrereq
        ? "prereq"
        : selectedSlug !== null && prerequisite === selectedSlug
          ? "unlocks"
          : inRouteMode && inRoute
            ? "prereq"
            : spineSlugs.has(prerequisite) && spineSlugs.has(node.slug)
              ? "spine"
              : "none";
      edges.push({
        id: `${prerequisite}->${node.slug}`,
        from: prerequisite,
        to: node.slug,
        ...edgePath(source, target),
        highlightKind,
        highlighted: highlightKind === "prereq" || highlightKind === "unlocks",
        isSide: source.role === "side" || target.role === "side",
        inRoute,
      });
    }
  }

  const right = Math.max(
    ...placed.map((entry) => entry.x + entry.width),
    ...hulls.map((hull) => hull.x + hull.width),
  );
  const bottom = Math.max(
    ...placed.map((entry) => entry.y + entry.height),
    ...hulls.map((hull) => hull.y + hull.height),
  );
  return {
    ...base,
    nodes: placed,
    edges,
    hulls,
    width: roundCoord(right + PADDING),
    height: roundCoord(bottom + PADDING),
  };
}

/** Keyboard travel between stars: the nearest one whose center lies in that direction. */
export function nearestLearnSkillNode(
  nodes: ReadonlyArray<Pick<LearnSkillTreeLayoutNode, "node" | "x" | "y" | "width" | "height">>,
  fromSlug: string | null,
  direction: "left" | "right" | "up" | "down",
): string | null {
  const from = nodes.find((entry) => entry.node.slug === fromSlug);
  if (from === undefined) return nodes[0]?.node.slug ?? null;
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  let best: { readonly slug: string; readonly cost: number } | null = null;
  for (const entry of nodes) {
    if (entry === from) continue;
    const dx = entry.x + entry.width / 2 - fx;
    const dy = entry.y + entry.height / 2 - fy;
    const along =
      direction === "left" ? -dx : direction === "right" ? dx : direction === "up" ? -dy : dy;
    const across = direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
    if (along <= 0) continue;
    // Straight ahead beats diagonal: sideways drift costs double.
    const cost = along + across * 2;
    if (best === null || cost < best.cost) best = { slug: entry.node.slug, cost };
  }
  return best?.slug ?? null;
}

export interface LearnSkillTreeView {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export const LEARN_SKILL_TREE_MIN_SCALE = 0.25;
const LEARN_SKILL_TREE_MAX_SCALE = 1.6;

function clampLearnSkillTreeScale(scale: number): number {
  return Math.min(LEARN_SKILL_TREE_MAX_SCALE, Math.max(LEARN_SKILL_TREE_MIN_SCALE, scale));
}

export interface LearnSkillTreeRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Centers the whole tree, or one region of it, between the controls floating over each side of
 * the viewport, never enlarging it past 100%.
 */
export function fitLearnSkillTree(
  layout: Pick<LearnSkillTreeLayout, "width" | "height">,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left?: number; readonly right?: number } = {},
  region: LearnSkillTreeRegion = { x: 0, y: 0, width: layout.width, height: layout.height },
): LearnSkillTreeView {
  const left = Math.max(0, inset.left ?? 0);
  const width = viewport.width - left - Math.max(0, inset.right ?? 0);
  if (width <= 0 || viewport.height <= 0) return { x: left, y: 0, scale: 1 };
  const scale = clampLearnSkillTreeScale(
    Math.min(1, width / region.width, viewport.height / region.height),
  );
  return {
    // A tree wider than the room at minimum zoom starts at its left flank, clear of the rail.
    x: Math.max(left, left + (width - region.width * scale) / 2) - region.x * scale,
    y: Math.max(0, (viewport.height - region.height * scale) / 2) - region.y * scale,
    scale,
  };
}

/** The padded box around the active route's stars, so entering Route Mode frames just the path. */
export function learnSkillTreeRouteRegion(
  layout: Pick<LearnSkillTreeLayout, "nodes" | "routeSlugs">,
): LearnSkillTreeRegion | undefined {
  if (layout.routeSlugs.length === 0) return undefined;
  const route = layout.nodes.filter((entry) => entry.inRoute);
  if (route.length === 0) return undefined;
  const left = Math.min(...route.map((entry) => entry.x)) - PADDING;
  const top = Math.min(...route.map((entry) => entry.y)) - PADDING;
  return {
    x: left,
    y: top,
    width: Math.max(...route.map((entry) => entry.x + entry.width)) + PADDING - left,
    height: Math.max(...route.map((entry) => entry.y + entry.height)) + PADDING - top,
  };
}

/** Zooms around a viewport point so the content under it stays put. */
export function zoomLearnSkillTreeView(
  view: LearnSkillTreeView,
  nextScale: number,
  origin: { readonly x: number; readonly y: number },
): LearnSkillTreeView {
  const scale = clampLearnSkillTreeScale(nextScale);
  const ratio = scale / view.scale;
  return {
    x: origin.x - (origin.x - view.x) * ratio,
    y: origin.y - (origin.y - view.y) * ratio,
    scale,
  };
}
