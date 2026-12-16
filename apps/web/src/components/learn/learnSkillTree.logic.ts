import type {
  LearnCluster,
  LearnNodeRole,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import {
  buildLearnRouteSlugs,
  collectLearnTransitivePrerequisites,
  isLearnNodeDone,
  learnNodeDirectPrerequisites,
  learnContinueSlug,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
} from "@t3tools/shared/learnTree";
import {
  forceLink,
  forceSimulation,
  forceX,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { curveBumpY, line } from "d3-shape";

import type { LearnSkillTreeFilter } from "~/learnStudioStore";

export type LearnNodeVisual = "owned" | "assisted" | "active" | "reading" | "locked";

/**
 * Legacy `verified` reads as assisted, as in progress and unlocking: only `owned` is mastery with
 * a review schedule. A stub is open reading with nothing to master, never locked.
 */
export function learnNodeVisual(status: LearnTreeNodeSummary["status"]): LearnNodeVisual {
  switch (status) {
    case "owned":
      return "owned";
    case "assisted":
    case "verified":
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
  /** Every node, reading stubs included; the checkable counts and mastery skip them. */
  readonly total: number;
  readonly owned: number;
  readonly coreTotal: number;
  readonly coreOwned: number;
  readonly sideTotal: number;
  readonly sideOwned: number;
  readonly checkableTotal: number;
  readonly coreCheckableTotal: number;
  readonly sideCheckableTotal: number;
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
  return (tree.mistakes ?? []).filter(
    (mistake) => mistake.status !== "resolved" && mistake.status !== "dismissed",
  );
}

export function summarizeLearnSkillTree(tree: LearnTreeSnapshot): LearnSkillTreeSummary {
  const dueSlugs = learnDueSlugSet(tree);
  let owned = 0;
  let coreTotal = 0;
  let coreOwned = 0;
  let sideTotal = 0;
  let sideOwned = 0;
  let checkableTotal = 0;
  let coreCheckableTotal = 0;
  let sideCheckableTotal = 0;
  let assisted = 0;
  let coreAssisted = 0;
  let due = 0;
  for (const node of tree.nodes) {
    const isSide = resolveLearnNodeRole(node) === "side";
    if (isSide) sideTotal += 1;
    else coreTotal += 1;
    if (isLearnNodeDue(node, dueSlugs)) due += 1;
    // The same checkable set as `summarizeLearnTreeProgress`: reading has nothing to master.
    if (!node.hasCheck || node.status === "stub") continue;
    const visual = learnNodeVisual(node.status);
    checkableTotal += 1;
    if (visual === "owned") owned += 1;
    else if (visual === "assisted") assisted += 1;
    if (isSide) {
      sideCheckableTotal += 1;
      if (visual === "owned") sideOwned += 1;
    } else {
      coreCheckableTotal += 1;
      if (visual === "owned") coreOwned += 1;
      else if (visual === "assisted") coreAssisted += 1;
    }
  }
  return {
    total: tree.nodes.length,
    owned,
    coreTotal,
    coreOwned,
    sideTotal,
    sideOwned,
    checkableTotal,
    coreCheckableTotal,
    sideCheckableTotal,
    assisted,
    coreAssisted,
    due,
    // Courses without a journal still report per-node counts.
    mistakes: tree.mistakes
      ? activeLearnMistakes(tree).length
      : tree.nodes.reduce((sum, node) => sum + (node.mistakeCount ?? 0), 0),
    progressPercent:
      coreCheckableTotal > 0
        ? Math.round((coreOwned / coreCheckableTotal) * 100)
        : checkableTotal > 0
          ? Math.round((owned / checkableTotal) * 100)
          : 0,
  };
}

export interface LearnClusterSummary {
  readonly cluster: LearnCluster;
  readonly total: number;
  /** Read or passed, the same done a route counts. */
  readonly done: number;
  /** Mastery over the cluster's checkable members; reading stubs count toward neither. */
  readonly owned: number;
  readonly assisted: number;
}

/** Clusters that hold at least one node, so a cluster filter never empties the canvas. */
export function summarizeLearnClusters(
  tree: Pick<LearnTreeSnapshot, "clusters" | "nodes">,
): ReadonlyArray<LearnClusterSummary> {
  return (tree.clusters ?? []).flatMap((cluster) => {
    const members = tree.nodes.filter((node) => node.cluster === cluster.id);
    if (members.length === 0) return [];
    let owned = 0;
    let assisted = 0;
    for (const member of members) {
      if (!member.hasCheck || member.status === "stub") continue;
      const visual = learnNodeVisual(member.status);
      if (visual === "owned") owned += 1;
      else if (visual === "assisted") assisted += 1;
    }
    return [
      {
        cluster,
        total: members.length,
        done: members.filter(isLearnNodeDone).length,
        owned,
        assisted,
      },
    ];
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

export const LEARN_SKILL_TOKEN_SIZE = 44;
export const LEARN_SKILL_LANDMARK_SIZE = 52;
/** Below this zoom only landmark, capstone, selected, Up next and route labels stay. */
export const LEARN_SKILL_TREE_OVERVIEW_SCALE = 0.55;
/** At or above this zoom, tokens also show the chosen analogy lens. */
export const LEARN_SKILL_TREE_CUE_SCALE = 1.15;
/** Space between a token and its label, and one label line: a title takes two. */
export const LEARN_SKILL_LABEL_GAP = 8;
const LEARN_SKILL_LABEL_LINE = 16;

const PADDING = 56;
// Clears a landmark's two-line label and an analogy line over a landmark below
// (26 + 8 + 32 + 14 + 26), with room to spare; the Up next tag may sit over the label's last line.
const RANK_GAP = 120;
const LABEL_MAX_WIDTH = 144;
const LABEL_CHAR_WIDTH = 7;
const COLUMN_GAP = 32;
const CLUSTER_GAP = 40;
/** The room a long edge takes as it passes through a rank. */
const STRAND_WIDTH = 16;
/** A rank's busiest band around its center line: a landmark above, its two-line label below. */
const STRAND_BAND_ABOVE = LEARN_SKILL_LANDMARK_SIZE / 2;
const STRAND_BAND_BELOW =
  LEARN_SKILL_LANDMARK_SIZE / 2 + LEARN_SKILL_LABEL_GAP + 2 * LEARN_SKILL_LABEL_LINE;
const ORDER_SWEEPS = 4;
const RELAX_TICKS = 160;
/** How hard a vertex keeps to its ordered slot, against the pull of its parents and children. */
const SLOT_STRENGTH = 0.08;
const LINK_STRENGTH = 0.5;

/** Semantic zoom tier: overview (landmark labels only), detail (every label), cue (analogy line). */
export type LearnSkillTreeLod = "overview" | "detail" | "cue";

export function learnSkillTreeLod(scale: number): LearnSkillTreeLod {
  if (scale < LEARN_SKILL_TREE_OVERVIEW_SCALE) return "overview";
  return scale >= LEARN_SKILL_TREE_CUE_SCALE ? "cue" : "detail";
}

/** Landmarks and the capstone are the map's waypoints, a size up from every other step. */
export function learnSkillTokenSize(node: {
  readonly landmark?: boolean | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly isOverlaySplit?: boolean | undefined;
}): number {
  return node.landmark === true || resolveLearnNodeRole(node) === "capstone"
    ? LEARN_SKILL_LANDMARK_SIZE
    : LEARN_SKILL_TOKEN_SIZE;
}

/** The label box under a token, estimated without the DOM; the label renders at this width. */
function labelBox(
  node: Pick<LearnTreeNodeSummary, "title">,
  size: number,
): { readonly width: number; readonly height: number } {
  const oneLine = Math.ceil(node.title.length * LABEL_CHAR_WIDTH) + 8;
  return {
    width: Math.max(size, Math.min(LABEL_MAX_WIDTH, oneLine)),
    height: 2 * LEARN_SKILL_LABEL_LINE,
  };
}

export type LearnSkillTreeEdgeHighlight = "prereq" | "unlocks" | "spine" | "none";
/** How loud an edge draws: the selection or route, the suggested or walked path, the rest. */
export type LearnSkillTreeEdgeEmphasis = "strong" | "normal" | "faint";

export interface LearnSkillTreeGeometryNode {
  readonly node: LearnTreeNodeSummary;
  /** The node's rank, top to bottom. */
  readonly tier: number;
  /** The token's box; its center is `x + size / 2`, `y + size / 2`. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly labelWidth: number;
  readonly labelHeight: number;
  readonly role: LearnNodeRole;
}

export interface LearnSkillTreePoint {
  readonly x: number;
  readonly y: number;
}

export interface LearnSkillTreeGeometryEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** Source token's bottom center, each rank a long edge crosses, then the target's top center. */
  readonly points: ReadonlyArray<LearnSkillTreePoint>;
  /** SVG path data: a vertical-tangent curve through `points`. */
  readonly path: string;
}

export interface LearnSkillTreeGeometry {
  readonly nodes: ReadonlyArray<LearnSkillTreeGeometryNode>;
  readonly edges: ReadonlyArray<LearnSkillTreeGeometryEdge>;
  readonly width: number;
  readonly height: number;
}

export interface LearnSkillTreeLayoutNode extends LearnSkillTreeGeometryNode {
  readonly done: boolean;
  readonly onSpine: boolean;
  readonly inSelectedRoute: boolean;
  /** On the active route; every node is when no route is active. */
  readonly inRoute: boolean;
  readonly routeStep?: number | undefined;
}

export interface LearnSkillTreeLayoutEdge extends LearnSkillTreeGeometryEdge {
  /** Touches the selected node or sits on its transitive prerequisite path. */
  readonly highlighted: boolean;
  readonly highlightKind: LearnSkillTreeEdgeHighlight;
  readonly emphasis: LearnSkillTreeEdgeEmphasis;
  /** Both ends are done. */
  readonly walked: boolean;
  readonly isSide: boolean;
  /** Both ends sit on the active route; every edge does when no route is active. */
  readonly inRoute: boolean;
}

export interface LearnSkillTreeLayout {
  readonly nodes: ReadonlyArray<LearnSkillTreeLayoutNode>;
  readonly edges: ReadonlyArray<LearnSkillTreeLayoutEdge>;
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

/** A `[0, 1)` source seeded from the course's slugs, so the same course always draws the same map. */
function seededRandom(slugs: ReadonlyArray<string>): () => number {
  let state = 2_166_136_261;
  for (const slug of slugs.toSorted()) {
    for (let index = 0; index < slug.length; index += 1) {
      state = Math.imul(state ^ slug.charCodeAt(index), 16_777_619);
    }
    state = Math.imul(state ^ 0x1f, 16_777_619);
  }
  return () => {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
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

/** A node, or a point a long edge passes through on a rank between its ends. */
interface Vertex extends SimulationNodeDatum {
  readonly id: string;
  readonly node: LearnTreeNodeSummary | null;
  readonly rank: number;
  readonly cluster: string;
  /** Room it takes on its rank: the wider of its token and label, or a strand. */
  readonly width: number;
  readonly order: number;
  readonly up: string[];
  readonly down: string[];
  x: number;
}

/** Center-to-center room two neighbours on a rank need: tokens, labels and strands never touch. */
const rankGap = (left: Vertex, right: Vertex) =>
  (left.width + right.width) / 2 +
  (left.node === null || right.node === null ? 8 : COLUMN_GAP) +
  (left.cluster === right.cluster ? 0 : CLUSTER_GAP);

/** Packs a rank toward `desired` without overlaps or reordering, keeping its mean in place. */
function placeRank(rank: ReadonlyArray<Vertex>, desired: ReadonlyArray<number>) {
  const xs: number[] = [];
  rank.forEach((vertex, index) => {
    const previous = rank[index - 1];
    const want = desired[index] ?? 0;
    xs.push(
      previous === undefined ? want : Math.max(want, xs[index - 1]! + rankGap(previous, vertex)),
    );
  });
  const shift =
    (desired.reduce((sum, x) => sum + x, 0) - xs.reduce((sum, x) => sum + x, 0)) / rank.length;
  rank.forEach((vertex, index) => {
    vertex.x = xs[index]! + shift;
  });
}

/**
 * d3's `forceCollide` keeps circles apart; a rank needs boxes as wide as their labels kept apart
 * along x only, in their ordered sequence. Pushes each overlapping neighbour pair apart.
 */
function forceRankCollide(ranks: ReadonlyArray<ReadonlyArray<Vertex>>) {
  const separate = (left: Vertex, right: Vertex) => {
    const overlap = rankGap(left, right) - (right.x + (right.vx ?? 0) - left.x - (left.vx ?? 0));
    if (overlap <= 0) return;
    left.vx = (left.vx ?? 0) - overlap / 2;
    right.vx = (right.vx ?? 0) + overlap / 2;
  };
  // Sweeping both ways lets a push cross a wide rank in one tick instead of one neighbour a tick.
  return () => {
    for (const rank of ranks) {
      for (let index = 1; index < rank.length; index += 1) separate(rank[index - 1]!, rank[index]!);
      for (let index = rank.length - 1; index > 0; index -= 1)
        separate(rank[index - 1]!, rank[index]!);
    }
  };
}

/**
 * The course as a top-to-bottom map: longest-path ranks, barycenter sweeps keeping each cluster in
 * one run per rank, then a seeded force relaxation along x. Long edges get their own room on each
 * rank they cross. Positions depend on node shape alone (never status, selection or route), so the
 * map never reshuffles as the learner moves through it.
 */
export function layoutLearnSkillTreeGeometry(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
): LearnSkillTreeGeometry {
  if (nodes.length === 0) {
    return { nodes: [], edges: [], width: PADDING * 2, height: PADDING * 2 };
  }
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const authored = new Map(nodes.map((node, index) => [node.slug, index]));
  const prereqsBySlug = new Map<string, ReadonlyArray<string>>();
  const dependents = new Map<string, string[]>();
  for (const node of nodes) {
    const prereqs = learnNodeDirectPrerequisites(node, bySlug);
    prereqsBySlug.set(node.slug, prereqs);
    for (const prereq of prereqs) {
      const list = dependents.get(prereq);
      if (list) list.push(node.slug);
      else dependents.set(prereq, [node.slug]);
    }
  }
  const tiers = computeTiers(nodes, bySlug, prereqsBySlug);
  // A late foundation sits just above what needs it, not at the top with a long wire down.
  for (const node of nodes) {
    if (isValidPinnedTier(node.tier) || node.landmark === true) continue;
    const below = dependents.get(node.slug) ?? [];
    if ((prereqsBySlug.get(node.slug) ?? []).length > 0 || below.length === 0) continue;
    tiers.set(node.slug, Math.max(0, Math.min(...below.map((slug) => tiers.get(slug) ?? 1)) - 1));
  }
  const distinct = [...new Set(tiers.values())].toSorted((left, right) => left - right);
  const rankOfTier = new Map(distinct.map((tier, index) => [tier, index]));
  const rankOf = (slug: string) => rankOfTier.get(tiers.get(slug) ?? 0) ?? 0;

  // A node without a cluster travels with its first prerequisite's.
  const clusterOf = new Map<string, string>();
  for (const node of nodes.toSorted((left, right) => rankOf(left.slug) - rankOf(right.slug))) {
    const first = prereqsBySlug.get(node.slug)?.[0];
    clusterOf.set(node.slug, node.cluster ?? (first ? clusterOf.get(first) : undefined) ?? "");
  }
  const clusterHome = new Map<string, number>();
  for (const node of nodes.toSorted(
    (left, right) =>
      rankOf(left.slug) - rankOf(right.slug) ||
      (authored.get(left.slug) ?? 0) - (authored.get(right.slug) ?? 0),
  )) {
    const cluster = clusterOf.get(node.slug) ?? "";
    if (!clusterHome.has(cluster)) clusterHome.set(cluster, clusterHome.size);
  }

  const vertices = new Map<string, Vertex>();
  const ranks: Vertex[][] = distinct.map(() => []);
  const sizes = new Map<string, { size: number; label: { width: number; height: number } }>();
  const add = (vertex: Vertex) => {
    vertices.set(vertex.id, vertex);
    ranks[vertex.rank]!.push(vertex);
  };
  for (const node of nodes) {
    const size = learnSkillTokenSize(node);
    const label = labelBox(node, size);
    sizes.set(node.slug, { size, label });
    add({
      id: node.slug,
      node,
      rank: rankOf(node.slug),
      cluster: clusterOf.get(node.slug) ?? "",
      width: Math.max(size, label.width),
      order: authored.get(node.slug) ?? 0,
      up: [],
      down: [],
      x: 0,
    });
  }
  const strandsByEdge = new Map<string, ReadonlyArray<Vertex>>();
  for (const node of nodes) {
    const target = vertices.get(node.slug)!;
    for (const prereq of prereqsBySlug.get(node.slug) ?? []) {
      const source = vertices.get(prereq);
      if (!source || target.rank <= source.rank) continue;
      let previous = source;
      const strands: Vertex[] = [];
      for (let rank = source.rank + 1; rank < target.rank; rank += 1) {
        const strand: Vertex = {
          id: `${prereq}->${node.slug}@${rank}`,
          node: null,
          rank,
          cluster: source.cluster,
          width: STRAND_WIDTH,
          order: source.order + 0.5,
          up: [previous.id],
          down: [],
          x: 0,
        };
        previous.down.push(strand.id);
        add(strand);
        strands.push(strand);
        previous = strand;
      }
      previous.down.push(target.id);
      target.up.push(previous.id);
      strandsByEdge.set(`${prereq}->${node.slug}`, strands);
    }
  }

  const slot = new Map<string, number>();
  const renumber = (rank: ReadonlyArray<Vertex>) =>
    rank.forEach((vertex, index) => slot.set(vertex.id, index));
  for (const rank of ranks) {
    rank.sort(
      (left, right) =>
        (clusterHome.get(left.cluster) ?? 0) - (clusterHome.get(right.cluster) ?? 0) ||
        left.order - right.order,
    );
    renumber(rank);
  }
  const mean = (values: ReadonlyArray<number>) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  // Each sweep orders a rank by its neighbours' mean slot, moving whole clusters as blocks.
  const orderRank = (index: number, by: "up" | "down") => {
    const rank = ranks[index]!;
    const bary = new Map(
      rank.map((vertex) => {
        const neighbours = vertex[by].map((id) => slot.get(id) ?? 0);
        return [vertex.id, neighbours.length > 0 ? mean(neighbours) : (slot.get(vertex.id) ?? 0)];
      }),
    );
    const blocks = new Map<string, Vertex[]>();
    for (const vertex of rank) {
      const block = blocks.get(vertex.cluster);
      if (block) block.push(vertex);
      else blocks.set(vertex.cluster, [vertex]);
    }
    const byBary = (left: Vertex, right: Vertex) =>
      (bary.get(left.id) ?? 0) - (bary.get(right.id) ?? 0) ||
      (slot.get(left.id) ?? 0) - (slot.get(right.id) ?? 0);
    ranks[index] = [...blocks.entries()]
      .map(([cluster, members]) => ({
        cluster,
        members: members.toSorted(byBary),
        key: mean(members.map((vertex) => bary.get(vertex.id) ?? 0)),
      }))
      .toSorted(
        (left, right) =>
          left.key - right.key ||
          (clusterHome.get(left.cluster) ?? 0) - (clusterHome.get(right.cluster) ?? 0),
      )
      .flatMap((block) => block.members);
    renumber(ranks[index]!);
  };
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep += 1) {
    if (sweep % 2 === 0)
      for (let index = 1; index < ranks.length; index += 1) orderRank(index, "up");
    else for (let index = ranks.length - 2; index >= 0; index -= 1) orderRank(index, "down");
  }

  for (const rank of ranks)
    placeRank(
      rank,
      rank.map(() => 0),
    );
  for (const rank of ranks) {
    // Packing from zero leaves each rank flush left; start them centered on one axis.
    const center = mean(rank.map((vertex) => vertex.x));
    for (const vertex of rank) vertex.x -= center;
  }
  const yOf = (rank: number) => rank * RANK_GAP;
  // One-shot relaxation from the packed slots: links draw parents and children into line, the
  // slot force keeps the barycenter shape, and `fy` holds every vertex on its rank. It runs to a
  // fixed tick count here and never again, so the map cannot drift while it is on screen.
  const slotX = new Map([...vertices.values()].map((vertex) => [vertex.id, vertex.x]));
  for (const vertex of vertices.values()) vertex.fy = yOf(vertex.rank);
  const links = [...vertices.values()].flatMap((vertex) =>
    vertex.down.map((id): SimulationLinkDatum<Vertex> => ({ source: vertex.id, target: id })),
  );
  forceSimulation([...vertices.values()])
    .stop()
    .randomSource(seededRandom(nodes.map((node) => node.slug)))
    .alphaDecay(1 - 0.001 ** (1 / RELAX_TICKS))
    .force("slot", forceX<Vertex>((vertex) => slotX.get(vertex.id) ?? 0).strength(SLOT_STRENGTH))
    .force(
      "link",
      forceLink<Vertex, SimulationLinkDatum<Vertex>>(links)
        .id((vertex) => vertex.id)
        // `fy` pins the vertical gap, so a zero length only pulls along x.
        .distance(0)
        .strength(LINK_STRENGTH),
    )
    .force("collide", forceRankCollide(ranks))
    .tick(RELAX_TICKS);
  // The force leaves only near-misses; this guarantees the gaps and the barycenter order.
  for (const rank of ranks)
    placeRank(
      rank,
      rank.map((vertex) => vertex.x),
    );

  const left = Math.min(...[...vertices.values()].map((vertex) => vertex.x - vertex.width / 2));
  const shiftX = PADDING - left;
  const shiftY = PADDING + LEARN_SKILL_LANDMARK_SIZE / 2;
  const right =
    Math.max(...[...vertices.values()].map((vertex) => vertex.x + vertex.width / 2)) + shiftX;
  let bottom = 0;
  const placedBySlug = new Map<string, LearnSkillTreeGeometryNode>();
  const placed = nodes.map((node) => {
    const vertex = vertices.get(node.slug)!;
    const { size, label } = sizes.get(node.slug)!;
    const cx = vertex.x + shiftX;
    const cy = yOf(vertex.rank) + shiftY;
    bottom = Math.max(bottom, cy + size / 2 + LEARN_SKILL_LABEL_GAP + label.height);
    const entry: LearnSkillTreeGeometryNode = {
      node,
      tier: vertex.rank,
      x: roundCoord(cx - size / 2),
      y: roundCoord(cy - size / 2),
      width: size,
      height: size,
      size,
      labelWidth: label.width,
      labelHeight: label.height,
      role: resolveLearnNodeRole(node),
    };
    placedBySlug.set(node.slug, entry);
    return entry;
  });

  const edges: LearnSkillTreeGeometryEdge[] = [];
  for (const node of nodes) {
    const target = placedBySlug.get(node.slug)!;
    for (const prereq of prereqsBySlug.get(node.slug) ?? []) {
      const source = placedBySlug.get(prereq);
      if (!source) continue;
      const id = `${prereq}->${node.slug}`;
      // An edge drops straight past its source's label and through each rank's token-and-label
      // band, bending only in the empty gap between ranks, so it never sweeps across a label.
      const sourceX = source.x + source.size / 2;
      const labelBottom = source.y + source.size + LEARN_SKILL_LABEL_GAP + source.labelHeight;
      const points = [
        { x: sourceX, y: source.y + source.size },
        ...(target.y > labelBottom ? [{ x: sourceX, y: roundCoord(labelBottom) }] : []),
        ...(strandsByEdge.get(id) ?? []).flatMap((strand) => {
          const x = roundCoord(strand.x + shiftX);
          const cy = yOf(strand.rank) + shiftY;
          return [
            { x, y: roundCoord(cy - STRAND_BAND_ABOVE) },
            { x, y: roundCoord(cy + STRAND_BAND_BELOW) },
          ];
        }),
        { x: target.x + target.size / 2, y: target.y },
      ];
      edges.push({ id, from: prereq, to: node.slug, points, path: edgePath(points) ?? "" });
    }
  }

  return {
    nodes: placed,
    edges,
    width: roundCoord(right + PADDING),
    height: roundCoord(bottom + PADDING),
  };
}

/** Vertical-tangent curves through each point: no corners, no arrowheads. */
const edgePath = line<LearnSkillTreePoint>()
  .x((point) => point.x)
  .y((point) => point.y)
  .curve(curveBumpY)
  .digits(1);

/**
 * Status, selection and route on top of the geometry, so selecting a node never lays the map out
 * again. Route focus keeps every position: the canvas hides what is off the route.
 */
export function layoutLearnSkillTree(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  selectedSlug: string | null,
  options?: {
    readonly routeGoalSlug?: string | null | undefined;
    readonly recommendedGoal?: string | null | undefined;
  },
  geometry: LearnSkillTreeGeometry = layoutLearnSkillTreeGeometry(nodes),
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

  const placedBySlug = new Map<string, LearnSkillTreeLayoutNode>();
  const placed = geometry.nodes.map((entry) => {
    // The geometry may come from a cached layout; status and progress come from these nodes.
    const node = bySlug.get(entry.node.slug) ?? entry.node;
    const routeStep = routeStepBySlug.get(node.slug);
    const decorated: LearnSkillTreeLayoutNode = {
      ...entry,
      node,
      done: isLearnNodeDone(node),
      onSpine: spineSlugs.has(node.slug),
      inSelectedRoute:
        selectedSlug !== null && (node.slug === selectedSlug || ancestorSlugs.has(node.slug)),
      inRoute: !inRouteMode || routeStep !== undefined,
      ...(routeStep === undefined ? {} : { routeStep }),
    };
    placedBySlug.set(node.slug, decorated);
    return decorated;
  });

  const edges = geometry.edges.flatMap((edge): ReadonlyArray<LearnSkillTreeLayoutEdge> => {
    const source = placedBySlug.get(edge.from);
    const target = placedBySlug.get(edge.to);
    if (!source || !target) return [];
    const isSelectedPrereq =
      selectedSlug !== null &&
      (edge.to === selectedSlug || ancestorSlugs.has(edge.to)) &&
      ancestorSlugs.has(edge.from);
    const inRoute = source.inRoute && target.inRoute;
    const highlightKind: LearnSkillTreeEdgeHighlight = isSelectedPrereq
      ? "prereq"
      : selectedSlug !== null && edge.from === selectedSlug
        ? "unlocks"
        : inRouteMode && inRoute
          ? "prereq"
          : spineSlugs.has(edge.from) && spineSlugs.has(edge.to)
            ? "spine"
            : "none";
    const walked = source.done && target.done;
    return [
      {
        ...edge,
        highlightKind,
        highlighted: highlightKind === "prereq" || highlightKind === "unlocks",
        emphasis:
          highlightKind === "prereq" || highlightKind === "unlocks"
            ? "strong"
            : highlightKind === "spine" || walked
              ? "normal"
              : "faint",
        walked,
        isSide: source.role === "side" || target.role === "side",
        inRoute,
      },
    ];
  });

  return {
    nodes: placed,
    edges,
    width: geometry.width,
    height: geometry.height,
    routeSlugs,
    ancestorSlugs,
    spineSlugs,
    recommendedGoalSlug,
    upNextSlug,
  };
}

/** Keyboard travel between tokens: the nearest one whose center lies in that direction. */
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
export const LEARN_SKILL_TREE_MAX_SCALE = 1.6;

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
  const height = viewport.height;
  if (width <= 0 || height <= 0) return { x: left, y: 0, scale: 1 };
  const scale = clampLearnSkillTreeScale(Math.min(1, width / region.width, height / region.height));
  return {
    // A tree wider than the room at minimum zoom starts at its left flank, clear of the rail.
    x: Math.max(left, left + (width - region.width * scale) / 2) - region.x * scale,
    y: Math.max(0, (height - region.height * scale) / 2) - region.y * scale,
    scale,
  };
}

/** The box around some tokens and their labels, with the tree's padding. */
function learnSkillTreeRegionAround(
  entries: ReadonlyArray<LearnSkillTreeLayoutNode>,
): LearnSkillTreeRegion | undefined {
  if (entries.length === 0) return undefined;
  const half = (entry: LearnSkillTreeLayoutNode) => Math.max(entry.size, entry.labelWidth) / 2;
  const left =
    Math.min(...entries.map((entry) => entry.x + entry.size / 2 - half(entry))) - PADDING;
  const top = Math.min(...entries.map((entry) => entry.y)) - PADDING;
  return {
    x: left,
    y: top,
    width:
      Math.max(...entries.map((entry) => entry.x + entry.size / 2 + half(entry))) + PADDING - left,
    height:
      Math.max(
        ...entries.map((entry) => entry.y + entry.size + LEARN_SKILL_LABEL_GAP + entry.labelHeight),
      ) +
      PADDING -
      top,
  };
}

/** The box around the active route's tokens and labels, so route focus frames just the path. */
export function learnSkillTreeRouteRegion(
  layout: Pick<LearnSkillTreeLayout, "nodes" | "routeSlugs">,
): LearnSkillTreeRegion | undefined {
  if (layout.routeSlugs.length === 0) return undefined;
  return learnSkillTreeRegionAround(layout.nodes.filter((entry) => entry.inRoute));
}

/** The first view's zoom range: labels read, and the cue tier stays for a deliberate zoom in. */
export const LEARN_SKILL_TREE_FOCUS_MIN_SCALE = 0.85;
export const LEARN_SKILL_TREE_FOCUS_MAX_SCALE = 1.1;

/** The box around every step that is not locked, plus the step up next. */
export function learnSkillTreeOpenRegion(
  layout: Pick<LearnSkillTreeLayout, "nodes" | "upNextSlug">,
): LearnSkillTreeRegion | undefined {
  return learnSkillTreeRegionAround(
    layout.nodes.filter(
      (entry) => entry.node.status !== "locked" || entry.node.slug === layout.upNextSlug,
    ),
  );
}

/**
 * The first view of a course: the open steps framed at a readable zoom. When they need less than
 * the minimum zoom to fit, the step up next is centered at that minimum instead.
 */
export function focusLearnSkillTree(
  layout: Pick<LearnSkillTreeLayout, "width" | "height" | "nodes" | "upNextSlug">,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left: number; readonly right: number },
): LearnSkillTreeView {
  const region = learnSkillTreeOpenRegion(layout);
  const width = viewport.width - inset.left - inset.right;
  if (region === undefined || width <= 0 || viewport.height <= 0) {
    return fitLearnSkillTree(layout, viewport, inset);
  }
  const fitScale = Math.min(width / region.width, viewport.height / region.height);
  const upNext = layout.nodes.find((entry) => entry.node.slug === layout.upNextSlug);
  if (fitScale < LEARN_SKILL_TREE_FOCUS_MIN_SCALE && upNext !== undefined) {
    return centerLearnSkillTreeView(upNext, viewport, inset, LEARN_SKILL_TREE_FOCUS_MIN_SCALE);
  }
  const scale = Math.min(
    LEARN_SKILL_TREE_FOCUS_MAX_SCALE,
    Math.max(LEARN_SKILL_TREE_FOCUS_MIN_SCALE, fitScale),
  );
  return {
    x: inset.left + (width - region.width * scale) / 2 - region.x * scale,
    y: (viewport.height - region.height * scale) / 2 - region.y * scale,
    scale,
  };
}

/** Center the selected or next step, or release the camera to automatic framing. */
export function refocusLearnSkillTree(
  layout: Pick<LearnSkillTreeLayout, "nodes" | "upNextSlug" | "routeSlugs">,
  selectedSlug: string | null,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left: number; readonly right: number },
): LearnSkillTreeView | null {
  const routeActive = layout.routeSlugs.length > 0;
  const isVisible = (entry: LearnSkillTreeLayoutNode) => !routeActive || entry.inRoute;
  const target =
    (selectedSlug !== null
      ? layout.nodes.find((entry) => entry.node.slug === selectedSlug && isVisible(entry))
      : undefined) ??
    (layout.upNextSlug !== null
      ? layout.nodes.find((entry) => entry.node.slug === layout.upNextSlug && isVisible(entry))
      : undefined);
  if (
    target !== undefined &&
    viewport.width - inset.left - inset.right > 0 &&
    viewport.height > 0
  ) {
    return centerLearnSkillTreeView(target, viewport, inset, 1);
  }
  return null;
}

/** The same view when the token already shows in full, else one panned to center it. */
export function revealLearnSkillTreeNode(
  entry: Pick<LearnSkillTreeLayoutNode, "x" | "y" | "size">,
  view: LearnSkillTreeView,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left: number; readonly right: number },
): LearnSkillTreeView {
  const left = view.x + entry.x * view.scale;
  const top = view.y + entry.y * view.scale;
  const right = left + entry.size * view.scale;
  const bottom = top + entry.size * view.scale;
  const shown =
    left >= inset.left &&
    right <= viewport.width - inset.right &&
    top >= 0 &&
    bottom <= viewport.height;
  return shown ? view : centerLearnSkillTreeView(entry, viewport, inset, view.scale);
}

/** The view that puts one node at the middle of the room, at the given scale. */
export function centerLearnSkillTreeView(
  entry: Pick<LearnSkillTreeLayoutNode, "x" | "y" | "size">,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left: number; readonly right: number },
  scale: number,
): LearnSkillTreeView {
  const centerX = inset.left + Math.max(0, viewport.width - inset.left - inset.right) / 2;
  return {
    x: centerX - (entry.x + entry.size / 2) * scale,
    y: viewport.height / 2 - (entry.y + entry.size / 2) * scale,
    scale,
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

/** Minutes a route takes at the review's rough pace: 2 per article, 3 per quiz, 10 per practice. */
export function estimateLearnRouteMinutes(
  nodes: ReadonlyArray<Pick<LearnTreeNodeSummary, "kind" | "role" | "handsOn" | "hasQuiz">>,
): number {
  return nodes.reduce((sum, node) => {
    const kind = resolveLearnNodeKind(node);
    return sum + (kind === "article" ? 2 : kind === "quiz" ? 3 : 10);
  }, 0);
}
