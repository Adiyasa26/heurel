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
import { layoutLearnIsland, learnIslandOf, type LearnMapPoint } from "@heurel/shared/learnIsland";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  isLearnNodeOpenable,
  learnNodeDirectPrerequisites,
  learnContinueSlug,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
} from "@heurel/shared/learnTree";
import { LEARN_ISLAND_SHORE, LEARN_MAP_UNIT } from "./learnMapIslands.logic";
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

/** Below this zoom only landmark, capstone, selected, Up next and route labels stay. */
export const LEARN_SKILL_TREE_OVERVIEW_SCALE = 0.55;
/** At or above this zoom, tokens also show the chosen analogy lens. */
export const LEARN_SKILL_TREE_CUE_SCALE = 1.15;
/** Space between a token and its label, and one label line: a title takes two. */
export const LEARN_SKILL_LABEL_GAP = 8;
const PADDING = 56;

/** Semantic zoom tier: overview (landmark labels only), detail (every label), cue (analogy line). */
export type LearnSkillTreeLod = "overview" | "detail" | "cue";

export function learnSkillTreeLod(scale: number): LearnSkillTreeLod {
  if (scale < LEARN_SKILL_TREE_OVERVIEW_SCALE) return "overview";
  return scale >= LEARN_SKILL_TREE_CUE_SCALE ? "cue" : "detail";
}

export interface LearnSkillTreeGeometryOptions {
  readonly relationships?: ReadonlyArray<LearnKnowledgeRelationship> | undefined;
  /** Top-left corners from the last layout, keyed by slug: those lessons keep their place. */
  readonly previousPositions?: ReadonlyMap<string, LearnSkillTreePoint> | undefined;
}

export type LearnSkillTreeEdgeHighlight = "prereq" | "unlocks" | "none";
/** How loud an edge draws: the selection, the walked path, the rest. */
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
  /** Spatial links connect the token centers. */
  readonly points: ReadonlyArray<LearnSkillTreePoint>;
  /** SVG path data through `points`. */
  readonly path: string;
  /** Present only on typed knowledge cross-links; prerequisite edges omit it. */
  readonly relationship?: LearnKnowledgeRelationshipKind | undefined;
}

export interface LearnSkillTreeGeometry {
  readonly nodes: ReadonlyArray<LearnSkillTreeGeometryNode>;
  readonly edges: ReadonlyArray<LearnSkillTreeGeometryEdge>;
  readonly width: number;
  readonly height: number;
}

export interface LearnSkillTreeLayoutNode extends LearnSkillTreeGeometryNode {
  readonly done: boolean;
  readonly inSelectedRoute: boolean;
}

export interface LearnSkillTreeLayoutEdge extends LearnSkillTreeGeometryEdge {
  /** Touches the selected node. */
  readonly highlighted: boolean;
  readonly highlightKind: LearnSkillTreeEdgeHighlight;
  readonly emphasis: LearnSkillTreeEdgeEmphasis;
  /** Both ends are done. */
  readonly walked: boolean;
  readonly isSide: boolean;
}

export interface LearnSkillTreeLayout {
  readonly nodes: ReadonlyArray<LearnSkillTreeLayoutNode>;
  readonly edges: ReadonlyArray<LearnSkillTreeLayoutEdge>;
  readonly width: number;
  readonly height: number;
  readonly upNextSlug: string | null;
}

const isValidPinnedTier = (tier: number | undefined): tier is number =>
  tier !== undefined && Number.isInteger(tier) && tier >= 0;

const roundCoord = (value: number): number => Math.round(value * 10) / 10;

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

function buildGeometryCacheKey(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  relationships: ReadonlyArray<LearnKnowledgeRelationship>,
): string {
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
  return JSON.stringify([nodeShape, relationships.map((rel) => [rel.from, rel.to, rel.kind])]);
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
): LearnSkillTreeGeometry {
  let nodesChanged = false;
  const hydratedNodes = cached.nodes.map((entry) => {
    const current = bySlug.get(entry.node.slug);
    if (current === undefined || current === entry.node) return entry;
    nodesChanged = true;
    return { ...entry, node: current };
  });
  return nodesChanged ? { ...cached, nodes: hydratedNodes } : cached;
}

export function layoutLearnSkillTreeGeometry(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  options?: LearnSkillTreeGeometryOptions,
): LearnSkillTreeGeometry {
  if (nodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      width: PADDING * 2,
      height: PADDING * 2,
    };
  }
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const relationships = normalizeGraphRelationships(options?.relationships, bySlug);
  const previousPositions = options?.previousPositions;
  const isWarmGraph =
    previousPositions !== undefined &&
    previousPositions.size > 0 &&
    nodes.some((node) => {
      const point = previousPositions.get(node.slug);
      return point !== undefined && Number.isFinite(point.x) && Number.isFinite(point.y);
    });
  const cacheKey = isWarmGraph ? null : buildGeometryCacheKey(nodes, relationships);
  if (cacheKey !== null) {
    const cached = geometryCache.get(cacheKey);
    if (cached !== undefined) {
      geometryCache.delete(cacheKey);
      geometryCache.set(cacheKey, cached);
      return hydrateCachedGeometry(cached, bySlug);
    }
  }

  const prereqsBySlug = new Map(
    nodes.map((node) => [node.slug, learnNodeDirectPrerequisites(node, bySlug)]),
  );
  const tiers = computeTiers(nodes, bySlug, prereqsBySlug);
  const graph = layoutGraph(
    nodes,
    prereqsBySlug,
    tiers,
    relationships,
    isWarmGraph ? previousPositions : undefined,
  );
  return cacheKey === null ? graph : cacheGeometry(cacheKey, graph);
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
  const island = learnIslandOf(nodes);
  const sized = nodes.map((node, index) => {
    const size = island.lessons[index]!.main ? GRAPH_MAIN_TOKEN_SIZE : GRAPH_TOKEN_SIZE;
    return { node, role: resolveLearnNodeRole(node), size };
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
  const units = layoutLearnIsland(island.lessons, island.links, previous);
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
    nodes: placed,
    edges,
    width: roundCoord(Math.max(...xs) + shiftX + LEARN_ISLAND_SHORE),
    height: roundCoord(Math.max(...ys) + shiftY + LEARN_ISLAND_SHORE),
  };
}

export function layoutLearnSkillTree(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  selectedSlug: string | null,
  options?: LearnSkillTreeGeometryOptions,
  geometry?: LearnSkillTreeGeometry,
): LearnSkillTreeLayout {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const resolvedGeometry = geometry ?? layoutLearnSkillTreeGeometry(nodes, options);
  const activeSelection = selectedSlug !== null && bySlug.has(selectedSlug) ? selectedSlug : null;
  const selectedNeighborSlugs = new Set<string>();
  if (activeSelection !== null) {
    for (const edge of resolvedGeometry.edges) {
      if (edge.from === activeSelection && bySlug.has(edge.to)) {
        selectedNeighborSlugs.add(edge.to);
      } else if (edge.to === activeSelection && bySlug.has(edge.from)) {
        selectedNeighborSlugs.add(edge.from);
      }
    }
  }
  const upNextSlug = learnContinueSlug({ nodes });
  const placedBySlug = new Map<string, LearnSkillTreeLayoutNode>();
  const placed = resolvedGeometry.nodes.map((entry) => {
    // The geometry may come from a cached layout; status and progress come from these nodes.
    const node = bySlug.get(entry.node.slug) ?? entry.node;
    const decorated: LearnSkillTreeLayoutNode = {
      ...entry,
      node,
      done: isLearnNodeDone(node),
      inSelectedRoute: node.slug === activeSelection || selectedNeighborSlugs.has(node.slug),
    };
    placedBySlug.set(node.slug, decorated);
    return decorated;
  });

  const edges = resolvedGeometry.edges.flatMap((edge): ReadonlyArray<LearnSkillTreeLayoutEdge> => {
    const source = placedBySlug.get(edge.from);
    const target = placedBySlug.get(edge.to);
    if (!source || !target) return [];
    const walked = edge.relationship === undefined && source.done && target.done;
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
      },
    ];
  });

  return {
    nodes: placed,
    edges,
    width: resolvedGeometry.width,
    height: resolvedGeometry.height,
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
  layout: Pick<LearnSkillTreeLayout, "nodes" | "upNextSlug">,
  selectedSlug: string | null,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left: number; readonly right: number },
): LearnSkillTreeView | null {
  const target =
    (selectedSlug !== null
      ? layout.nodes.find((entry) => entry.node.slug === selectedSlug)
      : undefined) ??
    (layout.upNextSlug !== null
      ? layout.nodes.find((entry) => entry.node.slug === layout.upNextSlug)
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
