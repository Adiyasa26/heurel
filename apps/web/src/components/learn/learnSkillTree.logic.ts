import {
  LearnKnowledgeRelationshipKind,
  type LearnCluster,
  type LearnKnowledgeRelationship,
  type LearnNodeKind,
  type LearnNodeRole,
  type LearnTreeNodeSummary,
  type LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import {
  buildLearnRouteSlugs,
  collectLearnTransitivePrerequisites,
  isLearnNodeDone,
  isLearnNodeOpenable,
  learnNodeDirectPrerequisites,
  learnContinueSlug,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
} from "@heurel/shared/learnTree";
import {
  forceCollide,
  forceLink,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { curveBumpY, line } from "d3-shape";

import {
  layoutLearnIsland,
  LEARN_ISLAND_SHORE,
  LEARN_MAP_UNIT,
  type LearnMapPoint,
} from "./learnMapIslands.logic";
import type { LearnSkillTreeFilter } from "~/learnStudioStore";

/**
 * Unique key for a lesson on the map. Own lessons keep their plain slug (which has no `:`), while
 * connected-course lessons are scoped by `sourceId` so two courses sharing a slug never collide.
 */
export function learnMapNodeKey(sourceId: string | null | undefined, slug: string): string {
  return sourceId ? `connected:${sourceId}:${slug}` : slug;
}

/** A selected lesson belonging to a connected course, kept separate from own-course selection. */
export interface LearnConnectedLessonSelection {
  readonly sourceId: string;
  readonly slug: string;
}

/** The four result marks a map token can display: passed alone, with help, none, or unknown. */
export type LearnMapResultMark = "alone" | "helped" | "none" | "unknown";

export function learnMapResultMark(
  node: Pick<LearnTreeNodeSummary, "status">,
  done: boolean,
  explicit?: LearnMapResultMark | undefined,
): LearnMapResultMark {
  if (explicit !== undefined) return explicit;
  if (node.status === "owned" || (node.status === "stub" && done)) return "alone";
  if (node.status === "assisted" || node.status === "verified") return "helped";
  return "none";
}

/** Session storage key per computer and course folder, so copies and different machines stay apart. */
export function learnCourseLocationKey(
  environmentId: string | null | undefined,
  workspaceRoot: string | null | undefined,
  courseId?: string | null | undefined,
): string {
  const normalizedRoot = workspaceRoot ? normalizeProjectPathForComparison(workspaceRoot) : "";
  return JSON.stringify([environmentId ?? "", normalizedRoot, courseId ?? ""]);
}

export interface LearnConnectedMapNode {
  readonly slug: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly labelWidth: number;
  readonly labelHeight: number;
  readonly kind?: LearnNodeKind | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly landmark?: boolean | undefined;
  readonly written: boolean;
  readonly cluster?: LearnCluster | undefined;
  /** Undefined while the connected course has not been checked live yet (`source === "unchecked"`). */
  readonly result?: LearnMapResultMark | undefined;
}

export interface LearnConnectedMapEdge {
  readonly id: string;
  readonly fromKey: string;
  readonly toKey: string;
  readonly points: ReadonlyArray<LearnSkillTreePoint>;
  readonly path: string;
  readonly relationship?: LearnKnowledgeRelationshipKind | undefined;
  readonly crossCourse?: boolean | undefined;
}

export interface LearnConnectedMapLayer {
  readonly sourceId: string;
  readonly title: string;
  readonly nodes: ReadonlyArray<LearnConnectedMapNode>;
  readonly edges: ReadonlyArray<LearnConnectedMapEdge>;
}

/** A planned step has no lesson to open yet; a step that needs repair still opens, with a warning. */
export function isLearnStepUnavailable(node: Pick<LearnTreeNodeSummary, "readiness">) {
  return !isLearnNodeOpenable(node);
}

export function learnStepNeedsRepair(node: Pick<LearnTreeNodeSummary, "readiness">) {
  return node.readiness === "needs-repair";
}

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

export type LearnSkillTreeMode = "path" | "graph";

export interface LearnSkillTreeGeometryOptions {
  readonly mode?: LearnSkillTreeMode | undefined;
  readonly relationships?: ReadonlyArray<LearnKnowledgeRelationship> | undefined;
  /** Top-left corners from the last layout, keyed by slug: those lessons keep their place. */
  readonly previousPositions?: ReadonlyMap<string, LearnSkillTreePoint> | undefined;
  readonly routeGoalSlug?: string | null | undefined;
  readonly recommendedGoal?: string | null | undefined;
  readonly courseCompletion?: LearnTreeSnapshot["courseCompletion"];
  /** A followed saved route's steps, in the learner's order; it wins over `routeGoalSlug`. */
  readonly routeSlugs?: ReadonlyArray<string> | undefined;
}

export interface LearnSkillTreeLayoutOptions extends LearnSkillTreeGeometryOptions {
  readonly clusters?: ReadonlyArray<LearnCluster> | undefined;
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
  /** Ranked paths visit intervening ranks. Spatial links connect the token centers. */
  readonly points: ReadonlyArray<LearnSkillTreePoint>;
  /** SVG path data through `points`. */
  readonly path: string;
  /** Present only on typed knowledge cross-links; prerequisite edges omit it. */
  readonly relationship?: LearnKnowledgeRelationshipKind | undefined;
}

export interface LearnMapGroup extends LearnSkillTreeRegion {
  readonly cluster: LearnCluster;
}

export interface LearnSkillTreeGeometry {
  readonly mode?: LearnSkillTreeMode | undefined;
  readonly groups?: ReadonlyArray<LearnMapGroup>;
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

const GRAPH_TOKEN_SIZE = 44;
const GRAPH_MAIN_TOKEN_SIZE = 68;
const GRAPH_LABEL_MAX_WIDTH = 184;
const GRAPH_LABEL_CHAR_WIDTH = 9.5;
const GRAPH_LABEL_LINE = 18;
const MAX_GEOMETRY_CACHE_SIZE = 12;

const VALID_RELATIONSHIP_KINDS = new Set<LearnKnowledgeRelationshipKind>(
  LearnKnowledgeRelationshipKind.literals,
);

const SYMMETRIC_RELATIONSHIP_KINDS = new Set<LearnKnowledgeRelationshipKind>([
  "related",
  "alternative",
]);

const geometryCache = new Map<string, LearnSkillTreeGeometry>();

function graphLabelBox(
  node: Pick<LearnTreeNodeSummary, "title">,
  size: number,
): { readonly width: number; readonly height: number } {
  const oneLine = Math.ceil(node.title.length * GRAPH_LABEL_CHAR_WIDTH) + 12;
  return {
    width: Math.max(size, Math.min(GRAPH_LABEL_MAX_WIDTH, oneLine)),
    height: 2 * GRAPH_LABEL_LINE,
  };
}

function normalizeGraphRelationships(
  relationships: ReadonlyArray<LearnKnowledgeRelationship> | undefined,
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
): ReadonlyArray<LearnKnowledgeRelationship> {
  if (!relationships || relationships.length === 0) return [];
  const seen = new Set<string>();
  const result: LearnKnowledgeRelationship[] = [];
  for (const rel of relationships) {
    if (!rel || typeof rel.from !== "string" || typeof rel.to !== "string") continue;
    if (!VALID_RELATIONSHIP_KINDS.has(rel.kind)) continue;
    if (rel.from === rel.to) continue;
    if (!bySlug.has(rel.from) || !bySlug.has(rel.to)) continue;
    const key = SYMMETRIC_RELATIONSHIP_KINDS.has(rel.kind)
      ? rel.from < rel.to
        ? `${rel.from}\u001f${rel.to}\u001f${rel.kind}`
        : `${rel.to}\u001f${rel.from}\u001f${rel.kind}`
      : `${rel.from}\u001f${rel.to}\u001f${rel.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ from: rel.from, to: rel.to, kind: rel.kind });
  }
  return result;
}

function resolveLinearPathSlugs(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
  options?: Pick<LearnSkillTreeGeometryOptions, "routeSlugs" | "routeGoalSlug" | "recommendedGoal">,
): ReadonlyArray<string> {
  if (nodes.length === 0) return [];
  const savedSlugs: string[] = [];
  const seen = new Set<string>();
  for (const slug of options?.routeSlugs ?? []) {
    if (!bySlug.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    savedSlugs.push(slug);
  }
  if (savedSlugs.length > 0) return savedSlugs;
  if (options?.routeGoalSlug) {
    const goalRoute = buildLearnRouteSlugs(nodes, options.routeGoalSlug);
    if (goalRoute.length > 0) return goalRoute;
  }
  const recommendedGoal = resolveLearnRecommendedGoal(nodes, options?.recommendedGoal ?? undefined);
  return recommendedGoal !== null ? buildLearnRouteSlugs(nodes, recommendedGoal) : [];
}

function buildGeometryCacheKey(
  mode: LearnSkillTreeMode | undefined,
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  clusters: ReadonlyArray<LearnCluster> | undefined,
  relationships: ReadonlyArray<LearnKnowledgeRelationship>,
  pathSlugs: ReadonlyArray<string>,
): string {
  if (mode === "path") {
    const bySlug = new Map(nodes.map((node) => [node.slug, node]));
    const orderedShape = pathSlugs.flatMap((slug) => {
      const node = bySlug.get(slug);
      return node === undefined
        ? []
        : [
            [
              node.slug,
              node.title,
              node.landmark === true ? 1 : 0,
              node.role ?? "",
              node.isOverlaySplit ? 1 : 0,
            ],
          ];
    });
    return JSON.stringify(["path", orderedShape]);
  }
  const nodeShape = nodes.map((node) => [
    node.slug,
    node.title,
    node.parentSlug ?? "",
    node.prerequisites ?? [],
    node.tier ?? "",
    node.landmark === true ? 1 : 0,
    node.role ?? "",
    node.isOverlaySplit ? 1 : 0,
    node.cluster ?? "",
  ]);
  if (mode === "graph") {
    return JSON.stringify([
      "graph",
      nodeShape,
      relationships.map((rel) => [rel.from, rel.to, rel.kind]),
    ]);
  }
  return JSON.stringify(["legacy", nodeShape, clusters?.map((cluster) => cluster.id) ?? []]);
}

function cacheGeometry(key: string, geometry: LearnSkillTreeGeometry): LearnSkillTreeGeometry {
  if (geometryCache.has(key)) geometryCache.delete(key);
  geometryCache.set(key, geometry);
  if (geometryCache.size > MAX_GEOMETRY_CACHE_SIZE) {
    const oldest = geometryCache.keys().next().value;
    if (oldest !== undefined) geometryCache.delete(oldest);
  }
  return geometry;
}

function hydrateCachedGeometry(
  cached: LearnSkillTreeGeometry,
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
  clusters: ReadonlyArray<LearnCluster> | undefined,
): LearnSkillTreeGeometry {
  let nodesChanged = false;
  const hydratedNodes = cached.nodes.map((entry) => {
    const current = bySlug.get(entry.node.slug);
    if (current === undefined || current === entry.node) return entry;
    nodesChanged = true;
    return { ...entry, node: current };
  });
  let groupsChanged = false;
  const clusterById =
    cached.groups && clusters ? new Map(clusters.map((cluster) => [cluster.id, cluster])) : null;
  const hydratedGroups = cached.groups?.map((group) => {
    const current = clusterById?.get(group.cluster.id);
    if (current === undefined || current === group.cluster) return group;
    groupsChanged = true;
    return { ...group, cluster: current };
  });
  if (!nodesChanged && !groupsChanged) return cached;
  return {
    ...cached,
    nodes: hydratedNodes,
    ...(hydratedGroups === undefined ? {} : { groups: hydratedGroups }),
  };
}

/**
 * Single centered top-to-bottom sequence with consecutive edges only (no branches or cross-links).
 */
function layoutLinearPath(
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
  pathSlugs: ReadonlyArray<string>,
): LearnSkillTreeGeometry {
  const sequence = pathSlugs.flatMap((slug) => {
    const node = bySlug.get(slug);
    if (node === undefined) return [];
    const size = learnSkillTokenSize(node);
    const label = labelBox(node, size);
    return [{ node, size, label, halfWidth: Math.max(size, label.width) / 2 }];
  });
  if (sequence.length === 0) {
    return {
      mode: "path",
      nodes: [],
      edges: [],
      width: PADDING * 2,
      height: PADDING * 2,
    };
  }
  const maxHalfWidth = Math.max(...sequence.map((entry) => entry.halfWidth));
  const centerX = roundCoord(PADDING + maxHalfWidth);
  const startCenterY = PADDING + LEARN_SKILL_LANDMARK_SIZE / 2;
  let bottom = 0;
  const placed: LearnSkillTreeGeometryNode[] = sequence.map((entry, index) => {
    const cy = startCenterY + index * RANK_GAP;
    const x = roundCoord(centerX - entry.size / 2);
    const y = roundCoord(cy - entry.size / 2);
    bottom = Math.max(bottom, y + entry.size + LEARN_SKILL_LABEL_GAP + entry.label.height);
    return {
      node: entry.node,
      tier: index,
      x,
      y,
      width: entry.size,
      height: entry.size,
      size: entry.size,
      labelWidth: entry.label.width,
      labelHeight: entry.label.height,
      role: resolveLearnNodeRole(entry.node),
    };
  });

  const edges: LearnSkillTreeGeometryEdge[] = [];
  for (let index = 0; index < placed.length - 1; index += 1) {
    const source = placed[index]!;
    const target = placed[index + 1]!;
    const id = `${source.node.slug}->${target.node.slug}`;
    const labelBottom = source.y + source.size + LEARN_SKILL_LABEL_GAP + source.labelHeight;
    const points: LearnSkillTreePoint[] = [
      { x: centerX, y: roundCoord(source.y + source.size) },
      ...(target.y > labelBottom ? [{ x: centerX, y: roundCoord(labelBottom) }] : []),
      { x: centerX, y: target.y },
    ];
    edges.push({
      id,
      from: source.node.slug,
      to: target.node.slug,
      points,
      path: edgePath(points) ?? "",
    });
  }

  return {
    mode: "path",
    nodes: placed,
    edges,
    width: roundCoord(centerX + maxHalfWidth + PADDING),
    height: roundCoord(bottom + PADDING),
  };
}

/**
 * The course as a linear Path, a Graph of chapters on one island, or (when `mode` is omitted)
 * the legacy ranked/grouped DAG map. Positions depend on structural shape alone, never status
 * or selection, so cached geometry is reused across status and selection updates.
 */
export function layoutLearnSkillTreeGeometry(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  clusters?: ReadonlyArray<LearnCluster>,
  options?: LearnSkillTreeGeometryOptions,
): LearnSkillTreeGeometry {
  const mode: LearnSkillTreeMode | undefined = options?.mode;
  if (nodes.length === 0) {
    return {
      ...(mode === undefined ? {} : { mode }),
      nodes: [],
      edges: [],
      width: PADDING * 2,
      height: PADDING * 2,
    };
  }
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const pathSlugs = mode === "path" ? resolveLinearPathSlugs(nodes, bySlug, options) : [];
  const relationships =
    mode === "graph" ? normalizeGraphRelationships(options?.relationships, bySlug) : [];
  const previousPositions = mode === "graph" ? options?.previousPositions : undefined;
  const isWarmGraph =
    previousPositions !== undefined &&
    previousPositions.size > 0 &&
    nodes.some((node) => {
      const point = previousPositions.get(node.slug);
      return point !== undefined && Number.isFinite(point.x) && Number.isFinite(point.y);
    });
  const cacheKey = isWarmGraph
    ? null
    : buildGeometryCacheKey(mode, nodes, clusters, relationships, pathSlugs);
  if (cacheKey !== null) {
    const cached = geometryCache.get(cacheKey);
    if (cached !== undefined && cached.mode === mode) {
      geometryCache.delete(cacheKey);
      geometryCache.set(cacheKey, cached);
      return hydrateCachedGeometry(cached, bySlug, clusters);
    }
  }
  if (mode === "path") {
    return cacheGeometry(cacheKey!, layoutLinearPath(bySlug, pathSlugs));
  }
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
  if (mode === "graph") {
    const graphGeometry = layoutGraph(
      nodes,
      prereqsBySlug,
      tiers,
      relationships,
      isWarmGraph ? previousPositions : undefined,
    );
    return cacheKey === null ? graphGeometry : cacheGeometry(cacheKey, graphGeometry);
  }
  if (clusters && clusters.length > 1) {
    const grouped = layoutGroups(nodes, clusters, prereqsBySlug, tiers);
    if (grouped) return cacheGeometry(cacheKey!, grouped);
  }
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

  return cacheGeometry(cacheKey!, {
    nodes: placed,
    edges,
    width: roundCoord(right + PADDING),
    height: roundCoord(bottom + PADDING),
  });
}

interface RawGraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly relationship?: LearnKnowledgeRelationshipKind | undefined;
}

/**
 * The course as one island: lessons of a chapter close together, chapters further apart. See
 * `layoutLearnIsland` for what keeps a lesson in its place.
 */
function layoutGraph(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  prereqsBySlug: ReadonlyMap<string, ReadonlyArray<string>>,
  tiers: ReadonlyMap<string, number>,
  relationships: ReadonlyArray<LearnKnowledgeRelationship>,
  previousPositions: ReadonlyMap<string, LearnSkillTreePoint> | undefined,
): LearnSkillTreeGeometry {
  const chapters = new Set<string>();
  const sized = nodes.map((node) => {
    const chapter = node.cluster ?? "";
    const opensChapter = node.cluster !== undefined && !chapters.has(chapter);
    chapters.add(chapter);
    const role = resolveLearnNodeRole(node);
    const main = opensChapter || node.landmark === true || role === "capstone";
    const size = main ? GRAPH_MAIN_TOKEN_SIZE : GRAPH_TOKEN_SIZE;
    return { node, chapter, main, role, size };
  });
  const rawEdges: RawGraphEdge[] = [];
  for (const node of nodes) {
    for (const prereq of prereqsBySlug.get(node.slug) ?? []) {
      if (prereq === node.slug) continue;
      rawEdges.push({ id: `${prereq}->${node.slug}`, from: prereq, to: node.slug });
    }
  }
  for (const rel of relationships) {
    rawEdges.push({
      id: `${rel.from}->${rel.to}:${rel.kind}`,
      from: rel.from,
      to: rel.to,
      relationship: rel.kind,
    });
  }

  let previous: Map<string, LearnMapPoint> | undefined;
  if (previousPositions) {
    previous = new Map();
    for (const { node, size } of sized) {
      const point = previousPositions.get(node.slug);
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      previous.set(node.slug, {
        x: (point.x + size / 2) / LEARN_MAP_UNIT,
        y: (point.y + size / 2) / LEARN_MAP_UNIT,
      });
    }
  }
  const units = layoutLearnIsland(
    sized.map(({ node, chapter, main }) => ({ id: node.slug, chapter, main })),
    rawEdges.filter((edge) => edge.relationship === undefined).map(({ from, to }) => [from, to]),
    previous,
  );
  const kept =
    previous !== undefined &&
    [...previous].some(([slug, point]) => {
      const now = units.get(slug);
      return now?.x === point.x && now.y === point.y;
    });
  const xs = [...units.values()].map((point) => point.x * LEARN_MAP_UNIT);
  const ys = [...units.values()].map((point) => point.y * LEARN_MAP_UNIT);
  const shiftX = kept ? 0 : LEARN_ISLAND_SHORE - Math.min(...xs);
  const shiftY = kept ? 0 : LEARN_ISLAND_SHORE - Math.min(...ys);
  const centers = new Map<string, LearnSkillTreePoint>();
  const placed: LearnSkillTreeGeometryNode[] = sized.map(({ node, role, size }) => {
    const unit = units.get(node.slug)!;
    const before = kept ? previousPositions?.get(node.slug) : undefined;
    const x = before?.x ?? roundCoord(unit.x * LEARN_MAP_UNIT + shiftX - size / 2);
    const y = before?.y ?? roundCoord(unit.y * LEARN_MAP_UNIT + shiftY - size / 2);
    centers.set(node.slug, { x: x + size / 2, y: y + size / 2 });
    const label = graphLabelBox(node, size);
    return {
      node,
      tier: tiers.get(node.slug) ?? 0,
      x,
      y,
      width: size,
      height: size,
      size,
      labelWidth: label.width,
      labelHeight: label.height,
      role,
    };
  });

  const pairKey = (raw: RawGraphEdge) =>
    raw.from < raw.to ? `${raw.from}\u001f${raw.to}` : `${raw.to}\u001f${raw.from}`;
  const pairCounts = new Map<string, number>();
  for (const raw of rawEdges) {
    pairCounts.set(pairKey(raw), (pairCounts.get(pairKey(raw)) ?? 0) + 1);
  }
  const pairSeen = new Map<string, number>();
  const edges = rawEdges.map((raw, index): LearnSkillTreeGeometryEdge => {
    const a = centers.get(raw.from)!;
    const b = centers.get(raw.to)!;
    const key = pairKey(raw);
    const ordinal = pairSeen.get(key) ?? 0;
    pairSeen.set(key, ordinal + 1);
    const count = pairCounts.get(key) ?? 1;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // Parallel links between the same two lessons spread apart; a single one bends a little.
    const bend =
      count === 1
        ? index % 2
          ? -0.07
          : 0.07
        : ((ordinal - (count - 1) / 2) * 28 * (raw.from < raw.to ? -1 : 1)) /
          (Math.hypot(dx, dy) || 1);
    const middle = {
      x: roundCoord((a.x + b.x) / 2 + dy * bend),
      y: roundCoord((a.y + b.y) / 2 - dx * bend),
    };
    return {
      id: raw.id,
      from: raw.from,
      to: raw.to,
      points: [a, middle, b],
      path: `M${a.x},${a.y}Q${middle.x},${middle.y} ${b.x},${b.y}`,
      ...(raw.relationship === undefined ? {} : { relationship: raw.relationship }),
    };
  });

  return {
    mode: "graph",
    nodes: placed,
    edges,
    width: roundCoord(Math.max(...xs) + shiftX + LEARN_ISLAND_SHORE),
    height: roundCoord(Math.max(...ys) + shiftY + LEARN_ISLAND_SHORE),
  };
}

interface MapPoint extends SimulationNodeDatum {
  x: number;
  y: number;
  radius: number;
}

type MapLink = { source: MapPoint; target: MapPoint };

function settle(points: MapPoint[], links: MapLink[], random: () => number) {
  if (points.length < 2) return;
  forceSimulation(points)
    .stop()
    .randomSource(random)
    .force("x", forceX<MapPoint>(0).strength(0.05))
    .force("y", forceY<MapPoint>(0).strength(0.08))
    .force(
      "links",
      forceLink<MapPoint, MapLink>(links)
        .distance(({ source, target }) => source.radius + target.radius + 12)
        .strength(0.32),
    )
    .force("space", forceCollide<MapPoint>((point) => point.radius).iterations(2))
    .alphaDecay(0.08)
    .tick(96);
}

// Settle members locally first so a cross-group dependency pulls whole groups together
// without dragging individual steps out of their group.
function layoutGroups(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  clusters: ReadonlyArray<LearnCluster>,
  prerequisites: ReadonlyMap<string, ReadonlyArray<string>>,
  tiers: ReadonlyMap<string, number>,
): LearnSkillTreeGeometry | undefined {
  const named = new Map(clusters.map((cluster) => [cluster.id, cluster]));
  const members = new Map<string | undefined, LearnTreeNodeSummary[]>();
  for (const node of nodes) {
    const id = node.cluster && named.has(node.cluster) ? node.cluster : undefined;
    const entries = members.get(id);
    if (entries) entries.push(node);
    else members.set(id, [node]);
  }
  if (members.size - Number(members.has(undefined)) < 2) return undefined;
  const random = seededRandom(nodes.map((node) => node.slug));
  const points = new Map<string, MapPoint>();
  const centers = new Map<string, MapPoint>();
  const groups = Array.from(members, ([id, entries], index) => {
    const angle = index * 2.4;
    const center = {
      x: Math.cos(angle) * Math.sqrt(index) * 400,
      y: Math.sin(angle) * Math.sqrt(index) * 400,
      radius: 0,
    };
    const local = entries.map((node, i) => {
      const phase = i * 2.4 + angle;
      const point = {
        x: Math.cos(phase) * Math.sqrt(i) * 120,
        y: Math.sin(phase) * Math.sqrt(i) * 120,
        radius: 105,
      };
      points.set(node.slug, point);
      centers.set(node.slug, center);
      return point;
    });
    return { cluster: id ? named.get(id) : undefined, center, local, links: [] as MapLink[] };
  });
  const byCenter = new Map(groups.map((group) => [group.center, group]));
  const bridges: MapLink[] = [];
  const connections: { from: string; to: string }[] = [];
  for (const [to, parents] of prerequisites) {
    const target = centers.get(to)!;
    for (const from of parents) {
      const source = centers.get(from);
      if (!source || from === to) continue;
      connections.push({ from, to });
      if (source === target)
        byCenter.get(target)!.links.push({ source: points.get(from)!, target: points.get(to)! });
      else bridges.push({ source, target });
    }
  }
  for (const { local, links, center } of groups) {
    settle(local, links, random);
    center.radius = Math.max(...local.map((point) => Math.hypot(point.x, point.y))) + 144;
  }
  settle(
    groups.map((group) => group.center),
    bridges,
    random,
  );
  const left = Math.min(...groups.map(({ center }) => center.x - center.radius));
  const top = Math.min(...groups.map(({ center }) => center.y - center.radius));
  for (const { center } of groups) {
    center.x -= left;
    center.y -= top;
  }
  const placed = nodes.map((node) => {
    const point = points.get(node.slug)!;
    const center = centers.get(node.slug)!;
    const size = learnSkillTokenSize(node);
    const label = labelBox(node, size);
    point.x = roundCoord(point.x + center.x);
    point.y = roundCoord(point.y + center.y - 6);
    return {
      node,
      tier: tiers.get(node.slug) ?? 0,
      size,
      width: size,
      height: size,
      labelWidth: label.width,
      labelHeight: label.height,
      role: resolveLearnNodeRole(node),
      x: point.x - size / 2,
      y: point.y - size / 2,
    };
  });
  const edges = connections.map(({ from, to }) => {
    const a = points.get(from)!;
    const b = points.get(to)!;
    return {
      from,
      to,
      id: from + "->" + to,
      points: [
        { x: a.x, y: a.y },
        { x: b.x, y: b.y },
      ],
      path: "M" + a.x + "," + a.y + "L" + b.x + "," + b.y,
    };
  });
  return {
    nodes: placed,
    edges,
    groups: groups.flatMap(({ cluster, center }) =>
      cluster
        ? [
            {
              cluster,
              x: center.x - center.radius,
              y: center.y - center.radius,
              width: center.radius * 2,
              height: center.radius * 2,
            },
          ]
        : [],
    ),
    width: Math.max(...groups.map(({ center }) => center.x + center.radius)),
    height: Math.max(...groups.map(({ center }) => center.y + center.radius)),
  };
}

/** Vertical-tangent curves through each point: no corners, no arrowheads. */
const edgePath = line<LearnSkillTreePoint>()
  .x((point) => point.x)
  .y((point) => point.y)
  .curve(curveBumpY)
  .digits(1);

function geometryMatchesPathSlugs(
  geometry: LearnSkillTreeGeometry,
  pathSlugs: ReadonlyArray<string>,
): boolean {
  return (
    geometry.mode === "path" &&
    geometry.nodes.length === pathSlugs.length &&
    geometry.nodes.every((entry, index) => entry.node.slug === pathSlugs[index])
  );
}

/**
 * Status, selection and route on top of the geometry, so selecting a node never lays the map out
 * again. Path mode renders one vertical linear sequence; Graph mode keeps the whole constellation
 * visible and highlights the selection with its immediate neighbors; omitted mode preserves the
 * legacy ranked/grouped DAG map.
 */
export function layoutLearnSkillTree(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  selectedSlug: string | null,
  options?: LearnSkillTreeLayoutOptions,
  geometry?: LearnSkillTreeGeometry,
): LearnSkillTreeLayout {
  const mode: LearnSkillTreeMode | undefined = options?.mode;
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const recommendedGoalSlug = resolveLearnRecommendedGoal(
    nodes,
    options?.recommendedGoal ?? undefined,
  );
  const spineSlugs: ReadonlySet<string> = new Set(
    recommendedGoalSlug !== null ? buildLearnRouteSlugs(nodes, recommendedGoalSlug) : [],
  );
  const savedSlugs = options?.routeSlugs?.filter((slug) => bySlug.has(slug)) ?? [];
  const routeSlugs: ReadonlyArray<string> =
    mode === "graph"
      ? []
      : mode === "path"
        ? resolveLinearPathSlugs(nodes, bySlug, options)
        : savedSlugs.length > 0
          ? savedSlugs
          : options?.routeGoalSlug
            ? buildLearnRouteSlugs(nodes, options.routeGoalSlug)
            : [];
  const canReuseGeometry =
    geometry !== undefined &&
    (mode === "path" ? geometryMatchesPathSlugs(geometry, routeSlugs) : geometry.mode === mode);
  const resolvedGeometry = canReuseGeometry
    ? geometry
    : layoutLearnSkillTreeGeometry(nodes, options?.clusters, {
        mode,
        relationships: options?.relationships,
        previousPositions: options?.previousPositions,
        ...(mode === "path" ? { routeSlugs } : {}),
      });
  const inRouteMode = routeSlugs.length > 0;
  const routeStepBySlug = new Map(routeSlugs.map((slug, index) => [slug, index + 1]));
  const activeSelection = selectedSlug !== null && bySlug.has(selectedSlug) ? selectedSlug : null;
  const selectedPathStep =
    mode === "path" && activeSelection !== null ? routeStepBySlug.get(activeSelection) : undefined;
  const ancestorSlugs: ReadonlySet<string> =
    activeSelection !== null
      ? collectLearnTransitivePrerequisites(nodes, activeSelection)
      : new Set();
  const selectedNeighborSlugs = new Set<string>();
  if (mode === "graph" && activeSelection !== null) {
    for (const edge of resolvedGeometry.edges) {
      if (edge.from === activeSelection && bySlug.has(edge.to)) {
        selectedNeighborSlugs.add(edge.to);
      } else if (edge.to === activeSelection && bySlug.has(edge.from)) {
        selectedNeighborSlugs.add(edge.from);
      }
    }
  }
  // The same Continue as the reader's pager: never a planned step, and nothing past a finished route.
  const upNextSlug = learnContinueSlug(
    {
      nodes,
      recommendedGoal: options?.recommendedGoal,
      courseCompletion: options?.courseCompletion,
    },
    inRouteMode ? { routeSlugs } : {},
  );
  const placedBySlug = new Map<string, LearnSkillTreeLayoutNode>();
  const placed = resolvedGeometry.nodes.map((entry) => {
    // The geometry may come from a cached layout; status and progress come from these nodes.
    const node = bySlug.get(entry.node.slug) ?? entry.node;
    const routeStep = routeStepBySlug.get(node.slug);
    const decorated: LearnSkillTreeLayoutNode = {
      ...entry,
      node,
      done: isLearnNodeDone(node),
      onSpine: spineSlugs.has(node.slug),
      inSelectedRoute:
        mode === "path"
          ? selectedPathStep !== undefined &&
            routeStep !== undefined &&
            routeStep <= selectedPathStep
          : activeSelection !== null &&
            (node.slug === activeSelection ||
              (mode === "graph"
                ? selectedNeighborSlugs.has(node.slug)
                : ancestorSlugs.has(node.slug))),
      inRoute: !inRouteMode || routeStep !== undefined,
      ...(routeStep === undefined ? {} : { routeStep }),
    };
    placedBySlug.set(node.slug, decorated);
    return decorated;
  });

  const edges = resolvedGeometry.edges.flatMap((edge): ReadonlyArray<LearnSkillTreeLayoutEdge> => {
    const source = placedBySlug.get(edge.from);
    const target = placedBySlug.get(edge.to);
    if (!source || !target) return [];
    const walked = edge.relationship === undefined && source.done && target.done;
    if (mode === "graph") {
      const touchesSelection =
        activeSelection !== null && (edge.from === activeSelection || edge.to === activeSelection);
      const highlightKind: LearnSkillTreeEdgeHighlight = touchesSelection
        ? edge.to === activeSelection
          ? "prereq"
          : "unlocks"
        : "none";
      return [
        {
          ...edge,
          highlightKind,
          highlighted: touchesSelection,
          emphasis: touchesSelection
            ? "strong"
            : activeSelection === null && walked
              ? "normal"
              : "faint",
          walked,
          isSide: source.role === "side" || target.role === "side",
          inRoute: true,
        },
      ];
    }
    if (mode === "path") {
      const fromStep = source.routeStep;
      const toStep = target.routeStep;
      const highlightKind: LearnSkillTreeEdgeHighlight =
        selectedPathStep !== undefined && fromStep !== undefined && toStep !== undefined
          ? toStep <= selectedPathStep
            ? "prereq"
            : fromStep === selectedPathStep
              ? "unlocks"
              : spineSlugs.has(edge.from) && spineSlugs.has(edge.to)
                ? "spine"
                : "none"
          : "prereq";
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
          inRoute: true,
        },
      ];
    }
    const isSelectedPrereq =
      activeSelection !== null &&
      (edge.to === activeSelection || ancestorSlugs.has(edge.to)) &&
      ancestorSlugs.has(edge.from);
    const inRoute = source.inRoute && target.inRoute;
    const highlightKind: LearnSkillTreeEdgeHighlight = isSelectedPrereq
      ? "prereq"
      : activeSelection !== null && edge.from === activeSelection
        ? "unlocks"
        : inRouteMode && inRoute
          ? "prereq"
          : spineSlugs.has(edge.from) && spineSlugs.has(edge.to)
            ? "spine"
            : "none";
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
    width: resolvedGeometry.width,
    height: resolvedGeometry.height,
    routeSlugs,
    ancestorSlugs,
    spineSlugs,
    recommendedGoalSlug,
    upNextSlug,
  };
}

/** Keyboard travel between tokens by unique map key: nearest center in that direction. */
export function nearestLearnMapNode(
  nodes: ReadonlyArray<{
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>,
  fromId: string | null,
  direction: "left" | "right" | "up" | "down",
): string | null {
  const from = nodes.find((entry) => entry.id === fromId);
  if (from === undefined) return nodes[0]?.id ?? null;
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  let best: { readonly id: string; readonly cost: number } | null = null;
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
    if (best === null || cost < best.cost) best = { id: entry.id, cost };
  }
  return best?.id ?? null;
}

/** Keyboard travel between tokens: the nearest one whose center lies in that direction. */
export function nearestLearnSkillNode(
  nodes: ReadonlyArray<Pick<LearnSkillTreeLayoutNode, "node" | "x" | "y" | "width" | "height">>,
  fromSlug: string | null,
  direction: "left" | "right" | "up" | "down",
): string | null {
  return nearestLearnMapNode(
    nodes.map((entry) => ({
      id: entry.node.slug,
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
    })),
    fromSlug,
    direction,
  );
}

export interface LearnSkillTreeView {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export const LEARN_SKILL_TREE_MIN_SCALE = 0.12;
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
  layout: Pick<LearnSkillTreeLayout, "width" | "height"> & {
    readonly nodes?: ReadonlyArray<LearnSkillTreeGeometryNode> | undefined;
  },
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left?: number; readonly right?: number } = {},
  region: LearnSkillTreeRegion = (layout.nodes && layout.nodes.length > 0
    ? learnSkillTreeRegionAround(layout.nodes)
    : undefined) ?? { x: 0, y: 0, width: layout.width, height: layout.height },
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
  entries: ReadonlyArray<LearnSkillTreeGeometryNode>,
): LearnSkillTreeRegion | undefined {
  if (entries.length === 0) return undefined;
  const half = (entry: LearnSkillTreeGeometryNode) => Math.max(entry.size, entry.labelWidth) / 2;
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

export interface LearnPathSuggestion {
  readonly goalSlug: string;
  readonly clusterTitle: string | null;
  readonly steps: readonly string[];
}

/**
 * Deterministic path choices for a course: the default recommended path first (`clusterTitle: null`),
 * then distinct cluster-focused alternatives carrying each cluster target's prerequisite context.
 */
export function learnPathSuggestions(tree: LearnTreeSnapshot): readonly LearnPathSuggestion[] {
  const { nodes } = tree;
  if (nodes.length === 0) return [];
  const recommendedGoal = resolveLearnRecommendedGoal(nodes, tree.recommendedGoal ?? undefined);
  if (recommendedGoal === null) return [];
  const recommendedSteps = buildLearnRouteSlugs(nodes, recommendedGoal);
  if (recommendedSteps.length === 0) return [];

  const suggestions: LearnPathSuggestion[] = [
    { goalSlug: recommendedGoal, clusterTitle: null, steps: recommendedSteps },
  ];
  const clusters = tree.clusters ?? [];
  if (clusters.length === 0) return suggestions;

  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const authoredIndex = new Map(nodes.map((node, index) => [node.slug, index]));
  const prereqsBySlug = new Map(
    nodes.map((node) => [node.slug, learnNodeDirectPrerequisites(node, bySlug)]),
  );
  const tiers = computeTiers(nodes, bySlug, prereqsBySlug);
  const seenGoals = new Set<string>([recommendedGoal]);
  const seenStepKeys = new Set<string>([recommendedSteps.join("\u001f")]);
  const seenClusters = new Set<string>();

  for (const cluster of clusters) {
    if (seenClusters.has(cluster.id)) continue;
    seenClusters.add(cluster.id);
    const members = nodes.filter((node) => node.cluster === cluster.id);
    if (members.length === 0) continue;
    const nonSide = members.filter((node) => resolveLearnNodeRole(node) !== "side");
    const pool = nonSide.length > 0 ? nonSide : members;
    const poolSlugs = new Set(pool.map((node) => node.slug));
    const hasPoolDependent = new Set<string>();
    for (const node of pool) {
      for (const prereq of prereqsBySlug.get(node.slug) ?? []) {
        if (poolSlugs.has(prereq)) hasPoolDependent.add(prereq);
      }
    }
    const sinks = pool.filter((node) => !hasPoolDependent.has(node.slug));
    const candidates = (sinks.length > 0 ? sinks : pool)
      .map((node) => {
        const steps = buildLearnRouteSlugs(nodes, node.slug);
        const inCluster = steps.filter((slug) => poolSlugs.has(slug)).length;
        return {
          node,
          steps,
          inCluster,
          external: steps.length - inCluster,
          isCapstone: resolveLearnNodeRole(node) === "capstone" ? 1 : 0,
          tier: tiers.get(node.slug) ?? 0,
          isMilestone: node.hasCheck || resolveLearnNodeKind(node) !== "article" ? 1 : 0,
          order: authoredIndex.get(node.slug) ?? 0,
        };
      })
      .filter((candidate) => candidate.steps.length > 0);
    if (candidates.length === 0) continue;

    candidates.sort(
      (left, right) =>
        right.inCluster - left.inCluster ||
        right.isCapstone - left.isCapstone ||
        left.external - right.external ||
        right.tier - left.tier ||
        right.isMilestone - left.isMilestone ||
        right.order - left.order,
    );
    const best = candidates[0]!;
    const stepKey = best.steps.join("\u001f");
    if (seenGoals.has(best.node.slug) || seenStepKeys.has(stepKey)) continue;
    seenGoals.add(best.node.slug);
    seenStepKeys.add(stepKey);
    suggestions.push({
      goalSlug: best.node.slug,
      clusterTitle: cluster.title.trim() || cluster.id,
      steps: best.steps,
    });
  }

  return suggestions;
}
