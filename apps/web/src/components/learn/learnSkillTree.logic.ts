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
  nextLearnSlug,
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
export const LEARN_SKILL_TREE_OVERVIEW_SCALE = 0.65;

const SIDE_NODE_WIDTH = 196;
const SIDE_NODE_HEIGHT = 68;
const CAPSTONE_NODE_WIDTH = 248;
const CAPSTONE_NODE_HEIGHT = 92;
const DUMMY_NODE_WIDTH = 24;
const SIDE_GUTTER = 64;
const COLUMN_GAP = 48;
const ROW_GAP = 92;
const PADDING = 48;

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
  /** A locked node waits on an assisted prerequisite's Twin-Rep. */
  readonly gated: boolean;
  readonly isSide: boolean;
  readonly midX: number;
  readonly midY: number;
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

type LayoutBand = "left" | "core" | "right";

interface LayoutItem {
  readonly id: string;
  readonly isDummy: boolean;
  readonly node?: LearnTreeNodeSummary | undefined;
  readonly role: LearnNodeRole;
  readonly tier: number;
  readonly width: number;
  readonly height: number;
  readonly onSpine: boolean;
  readonly originalIndex: number;
  band: LayoutBand;
  centerX: number;
}

interface RawLayoutEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly dummyIds: ReadonlyArray<string>;
  readonly isSide: boolean;
}

const isValidPinnedTier = (tier: number | undefined): tier is number =>
  tier !== undefined && Number.isInteger(tier) && tier >= 0;

const roundCoord = (value: number): number => Math.round(value * 10) / 10;

function computeLayeredTiers(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
  prereqsBySlug: ReadonlyMap<string, ReadonlyArray<string>>,
  spineSlugs: ReadonlySet<string>,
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

  const dependentsBySlug = new Map<string, string[]>();
  for (const node of nodes) {
    for (const prereq of prereqsBySlug.get(node.slug) ?? []) {
      const list = dependentsBySlug.get(prereq);
      if (list) list.push(node.slug);
      else dependentsBySlug.set(prereq, [node.slug]);
    }
  }

  // Pull non-root, non-spine nodes closer to their earliest child to avoid long hanging upper edges.
  const descending = [...nodes].toSorted(
    (left, right) => (tiers.get(right.slug) ?? 0) - (tiers.get(left.slug) ?? 0),
  );
  for (const node of descending) {
    if (isValidPinnedTier(node.tier)) continue;
    if (spineSlugs.has(node.slug)) continue;
    if ((prereqsBySlug.get(node.slug)?.length ?? 0) === 0) continue;
    const dependents = dependentsBySlug.get(node.slug);
    if (!dependents || dependents.length === 0) continue;
    const currentTier = tiers.get(node.slug) ?? 0;
    const childTiers = dependents.map((child) => tiers.get(child) ?? 0);
    if (childTiers.some((childTier) => childTier <= currentTier)) continue;
    const minChildTier = Math.min(...childTiers);
    if (minChildTier - 1 > currentTier) {
      tiers.set(node.slug, minChildTier - 1);
    }
  }

  return tiers;
}

function addAdjacency(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function orderBySpineCentering(
  items: ReadonlyArray<LayoutItem>,
  groupBarycenter: number,
  neighborMid: number,
  slotKey: (item: LayoutItem) => number,
): LayoutItem[] {
  const spine = items
    .filter((item) => item.onSpine)
    .toSorted(
      (left, right) => slotKey(left) - slotKey(right) || left.originalIndex - right.originalIndex,
    );
  const nonSpine = items
    .filter((item) => !item.onSpine)
    .toSorted(
      (left, right) => slotKey(left) - slotKey(right) || left.originalIndex - right.originalIndex,
    );
  if (spine.length === 0) return nonSpine;
  if (nonSpine.length === 0) return spine;
  const leftCount =
    groupBarycenter < neighborMid - 1e-6
      ? Math.ceil(nonSpine.length / 2)
      : Math.floor(nonSpine.length / 2);
  return [...nonSpine.slice(0, leftCount), ...spine, ...nonSpine.slice(leftCount)];
}

function sortRowByBarycenter(
  row: ReadonlyArray<LayoutItem>,
  neighborSlots: ReadonlyMap<string, number>,
  neighborCount: number,
  neighborsOf: (id: string) => ReadonlyArray<string>,
  useOriginalTieBreak: boolean,
): LayoutItem[] {
  if (row.length <= 1) return [...row];
  const neighborMid = Math.max(0, neighborCount - 1) / 2;
  const entries = row.map((item, currentSlot) => {
    const slots: number[] = [];
    for (const neighborId of neighborsOf(item.id)) {
      const slot = neighborSlots.get(neighborId);
      if (slot !== undefined) slots.push(slot);
    }
    const fallbackSlot =
      row.length > 1 && neighborCount > 1
        ? (currentSlot / (row.length - 1)) * (neighborCount - 1)
        : currentSlot;
    const barycenter =
      slots.length > 0 ? slots.reduce((sum, value) => sum + value, 0) / slots.length : fallbackSlot;
    return { item, currentSlot, barycenter };
  });

  entries.sort(
    (left, right) =>
      left.barycenter - right.barycenter ||
      (useOriginalTieBreak
        ? left.item.originalIndex - right.item.originalIndex
        : left.currentSlot - right.currentSlot),
  );

  const ordered: LayoutItem[] = [];
  let index = 0;
  while (index < entries.length) {
    let end = index + 1;
    const anchor = entries[index]!.barycenter;
    while (end < entries.length && Math.abs(entries[end]!.barycenter - anchor) < 1e-6) {
      end += 1;
    }
    const group = entries.slice(index, end);
    if (group.length === 1) {
      ordered.push(group[0]!.item);
    } else {
      const slotMap = new Map(group.map((entry) => [entry.item.id, entry.currentSlot]));
      ordered.push(
        ...orderBySpineCentering(
          group.map((entry) => entry.item),
          anchor,
          neighborMid,
          (item) => (useOriginalTieBreak ? item.originalIndex : (slotMap.get(item.id) ?? 0)),
        ),
      );
    }
    index = end;
  }
  return ordered;
}

function countRowCrossings(
  rowsByTier: ReadonlyMap<number, ReadonlyArray<LayoutItem>>,
  sortedTiers: ReadonlyArray<number>,
  lowerNeighbors: ReadonlyMap<string, ReadonlyArray<string>>,
): number {
  let crossings = 0;
  for (let tierIndex = 0; tierIndex < sortedTiers.length - 1; tierIndex += 1) {
    const topTier = sortedTiers[tierIndex]!;
    const bottomTier = sortedTiers[tierIndex + 1]!;
    if (bottomTier !== topTier + 1) continue;
    const topRow = rowsByTier.get(topTier) ?? [];
    const bottomRow = rowsByTier.get(bottomTier) ?? [];
    if (topRow.length <= 1 || bottomRow.length <= 1) continue;
    const bottomIndex = new Map(bottomRow.map((item, idx) => [item.id, idx]));
    const pairs: Array<readonly [number, number]> = [];
    for (let topIdx = 0; topIdx < topRow.length; topIdx += 1) {
      for (const childId of lowerNeighbors.get(topRow[topIdx]!.id) ?? []) {
        const botIdx = bottomIndex.get(childId);
        if (botIdx !== undefined) pairs.push([topIdx, botIdx]);
      }
    }
    for (let left = 0; left < pairs.length; left += 1) {
      const [u1, v1] = pairs[left]!;
      for (let right = left + 1; right < pairs.length; right += 1) {
        const [u2, v2] = pairs[right]!;
        if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) crossings += 1;
      }
    }
  }
  return crossings;
}

function runBarycenterSweeps(
  initialRows: Map<number, LayoutItem[]>,
  sortedTiers: ReadonlyArray<number>,
  upperNeighbors: ReadonlyMap<string, ReadonlyArray<string>>,
  lowerNeighbors: ReadonlyMap<string, ReadonlyArray<string>>,
  globalSlotsForTier?: (
    tier: number,
    workingRows: ReadonlyMap<number, LayoutItem[]>,
  ) => ReadonlyMap<string, number>,
): Map<number, LayoutItem[]> {
  const cloneRows = (source: ReadonlyMap<number, ReadonlyArray<LayoutItem>>) =>
    new Map([...source.entries()].map(([tier, row]) => [tier, [...row]]));

  const slotsFor = (tier: number, working: ReadonlyMap<number, LayoutItem[]>) => {
    if (globalSlotsForTier) return globalSlotsForTier(tier, working);
    const row = working.get(tier) ?? [];
    return new Map(row.map((item, idx) => [item.id, idx]));
  };

  let working = cloneRows(initialRows);
  const firstTier = sortedTiers[0];
  if (firstTier !== undefined) {
    const firstRow = working.get(firstTier) ?? [];
    if (firstRow.length > 1) {
      working.set(
        firstTier,
        orderBySpineCentering(
          firstRow,
          (firstRow.length - 1) / 2,
          (firstRow.length - 1) / 2,
          (item) => item.originalIndex,
        ),
      );
    }
  }

  let bestRows = cloneRows(working);
  let bestCrossings = countRowCrossings(bestRows, sortedTiers, lowerNeighbors);

  for (let sweep = 0; sweep < 4; sweep += 1) {
    const topDown = sweep % 2 === 0;
    const useOriginalTieBreak = sweep === 0;
    if (topDown) {
      for (let index = 1; index < sortedTiers.length; index += 1) {
        const tier = sortedTiers[index]!;
        const prevTier = sortedTiers[index - 1]!;
        if (tier !== prevTier + 1) continue;
        const row = working.get(tier) ?? [];
        const prevSlots = slotsFor(prevTier, working);
        working.set(
          tier,
          sortRowByBarycenter(
            row,
            prevSlots,
            prevSlots.size,
            (id) => upperNeighbors.get(id) ?? [],
            useOriginalTieBreak,
          ),
        );
      }
    } else {
      for (let index = sortedTiers.length - 2; index >= 0; index -= 1) {
        const tier = sortedTiers[index]!;
        const nextTier = sortedTiers[index + 1]!;
        if (nextTier !== tier + 1) continue;
        const row = working.get(tier) ?? [];
        const nextSlots = slotsFor(nextTier, working);
        working.set(
          tier,
          sortRowByBarycenter(
            row,
            nextSlots,
            nextSlots.size,
            (id) => lowerNeighbors.get(id) ?? [],
            useOriginalTieBreak,
          ),
        );
      }
    }
    const crossings = countRowCrossings(working, sortedTiers, lowerNeighbors);
    if (crossings < bestCrossings) {
      bestCrossings = crossings;
      bestRows = cloneRows(working);
    }
  }

  return bestRows;
}

function enforceMinGaps(
  row: ReadonlyArray<LayoutItem>,
  desired: ReadonlyArray<number>,
  bounds?: { readonly minLeft?: number; readonly maxRight?: number },
): number[] {
  const count = row.length;
  if (count === 0) return [];
  const posL = new Array<number>(count);
  posL[0] = desired[0]!;
  if (bounds?.minLeft !== undefined) {
    posL[0] = Math.max(posL[0], bounds.minLeft + row[0]!.width / 2);
  }
  for (let index = 1; index < count; index += 1) {
    const minCenter =
      posL[index - 1]! + row[index - 1]!.width / 2 + COLUMN_GAP + row[index]!.width / 2;
    posL[index] = Math.max(desired[index]!, minCenter);
  }

  const posR = new Array<number>(count);
  const lastDesired = desired[count - 1]!;
  posR[count - 1] =
    bounds?.maxRight !== undefined
      ? Math.min(lastDesired, bounds.maxRight - row[count - 1]!.width / 2)
      : lastDesired;
  for (let index = count - 2; index >= 0; index -= 1) {
    const maxCenter =
      posR[index + 1]! - row[index + 1]!.width / 2 - COLUMN_GAP - row[index]!.width / 2;
    posR[index] = Math.min(desired[index]!, maxCenter);
  }

  const merged = posL.map((left, index) => (left + posR[index]!) / 2);
  if (bounds?.minLeft !== undefined) {
    merged[0] = Math.max(merged[0]!, bounds.minLeft + row[0]!.width / 2);
    for (let index = 1; index < count; index += 1) {
      const minCenter =
        merged[index - 1]! + row[index - 1]!.width / 2 + COLUMN_GAP + row[index]!.width / 2;
      if (merged[index]! < minCenter) merged[index] = minCenter;
    }
  }
  if (bounds?.maxRight !== undefined) {
    merged[count - 1] = Math.min(merged[count - 1]!, bounds.maxRight - row[count - 1]!.width / 2);
    for (let index = count - 2; index >= 0; index -= 1) {
      const maxCenter =
        merged[index + 1]! - row[index + 1]!.width / 2 - COLUMN_GAP - row[index]!.width / 2;
      if (merged[index]! > maxCenter) merged[index] = maxCenter;
    }
  }
  return merged;
}

function weightedNeighborCenter(
  neighborIds: ReadonlyArray<string>,
  itemsById: ReadonlyMap<string, LayoutItem>,
  allowedBand?: LayoutBand,
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const id of neighborIds) {
    const neighbor = itemsById.get(id);
    if (!neighbor) continue;
    if (allowedBand !== undefined && neighbor.band !== allowedBand) continue;
    const weight = neighbor.onSpine ? 2 : 1;
    weightedSum += neighbor.centerX * weight;
    totalWeight += weight;
  }
  return totalWeight > 0 ? weightedSum / totalWeight : null;
}

function relaxBandPositions(
  bandRows: ReadonlyMap<number, ReadonlyArray<LayoutItem>>,
  sortedTiers: ReadonlyArray<number>,
  itemsById: ReadonlyMap<string, LayoutItem>,
  upperNeighbors: ReadonlyMap<string, ReadonlyArray<string>>,
  lowerNeighbors: ReadonlyMap<string, ReadonlyArray<string>>,
  options: {
    readonly allowedNeighborBand?: LayoutBand;
    readonly bounds?: { readonly minLeft?: number; readonly maxRight?: number };
  },
): void {
  const applyRow = (tier: number, desired: ReadonlyArray<number>) => {
    const row = bandRows.get(tier);
    if (!row || row.length === 0) return;
    const placed = enforceMinGaps(row, desired, options.bounds);
    for (let index = 0; index < row.length; index += 1) {
      row[index]!.centerX = placed[index]!;
    }
  };

  for (let sweep = 0; sweep < 2; sweep += 1) {
    for (const tier of sortedTiers) {
      const row = bandRows.get(tier);
      if (!row || row.length === 0) continue;
      const desired = row.map((item) => {
        const parentAvg = weightedNeighborCenter(
          upperNeighbors.get(item.id) ?? [],
          itemsById,
          options.allowedNeighborBand,
        );
        return parentAvg ?? item.centerX;
      });
      applyRow(tier, desired);
    }

    for (let index = sortedTiers.length - 1; index >= 0; index -= 1) {
      const tier = sortedTiers[index]!;
      const row = bandRows.get(tier);
      if (!row || row.length === 0) continue;
      const desired = row.map((item) => {
        const parentAvg = weightedNeighborCenter(
          upperNeighbors.get(item.id) ?? [],
          itemsById,
          options.allowedNeighborBand,
        );
        if (item.role === "capstone" && parentAvg !== null) return parentAvg;
        const childAvg = weightedNeighborCenter(
          lowerNeighbors.get(item.id) ?? [],
          itemsById,
          options.allowedNeighborBand,
        );
        if (childAvg === null) return item.centerX;
        if (parentAvg === null) return childAvg;
        const spineWeight = item.onSpine ? 2 : 1;
        return (parentAvg * spineWeight + childAvg) / (spineWeight + 1);
      });
      applyRow(tier, desired);
    }
  }

  // Final pass centers capstones beneath their converging parents after bottom-up adjustments.
  for (const tier of sortedTiers) {
    const row = bandRows.get(tier);
    if (!row || !row.some((item) => item.role === "capstone")) continue;
    const desired = row.map((item) => {
      if (item.role !== "capstone") return item.centerX;
      const parentAvg = weightedNeighborCenter(
        upperNeighbors.get(item.id) ?? [],
        itemsById,
        options.allowedNeighborBand,
      );
      return parentAvg ?? item.centerX;
    });
    applyRow(tier, desired);
  }
}

export function layoutLearnSkillTree(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  selectedSlug: string | null,
  options?: {
    readonly routeGoalSlug?: string | null | undefined;
    readonly recommendedGoal?: string | null | undefined;
  },
): LearnSkillTreeLayout {
  const allBySlug = new Map(nodes.map((node) => [node.slug, node]));
  const recommendedGoalSlug = resolveLearnRecommendedGoal(
    nodes,
    options?.recommendedGoal ?? undefined,
  );
  const spineSlugs: ReadonlySet<string> = new Set(
    recommendedGoalSlug !== null ? buildLearnRouteSlugs(nodes, recommendedGoalSlug) : [],
  );

  const rawRouteSlugs = options?.routeGoalSlug
    ? buildLearnRouteSlugs(nodes, options.routeGoalSlug)
    : [];
  const inRouteMode = rawRouteSlugs.length > 0;
  const routeSlugs: ReadonlyArray<string> = inRouteMode ? rawRouteSlugs : [];
  const routeStepBySlug = new Map(routeSlugs.map((slug, index) => [slug, index + 1]));

  const activeNodes = inRouteMode
    ? routeSlugs.flatMap((slug) => {
        const found = allBySlug.get(slug);
        return found ? [found] : [];
      })
    : nodes;
  const activeBySlug = new Map(activeNodes.map((node) => [node.slug, node]));

  const ancestorSlugs: ReadonlySet<string> =
    selectedSlug !== null && activeBySlug.has(selectedSlug)
      ? collectLearnTransitivePrerequisites(activeNodes, selectedSlug)
      : new Set();
  const nextSlug = nextLearnSlug(nodes, {
    routeGoal: inRouteMode ? options?.routeGoalSlug : null,
    recommendedGoal: options?.recommendedGoal,
  });
  // A finished route has nothing next on it; the course-wide pick would sit off the canvas.
  const upNextSlug =
    nextSlug !== null && (!inRouteMode || routeStepBySlug.has(nextSlug)) ? nextSlug : null;

  if (activeNodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      width: PADDING * 2,
      height: PADDING * 2,
      routeSlugs,
      ancestorSlugs,
      spineSlugs,
      recommendedGoalSlug,
      upNextSlug,
    };
  }

  const prereqsBySlug = new Map<string, ReadonlyArray<string>>();
  for (const node of activeNodes) {
    prereqsBySlug.set(node.slug, learnNodeDirectPrerequisites(node, activeBySlug));
  }

  const tiers = computeLayeredTiers(activeNodes, activeBySlug, prereqsBySlug, spineSlugs);
  const itemsById = new Map<string, LayoutItem>();
  const realItems: LayoutItem[] = [];

  activeNodes.forEach((node, originalIndex) => {
    const role = resolveLearnNodeRole(node);
    const { width, height } = learnSkillNodeSize(role);
    const item: LayoutItem = {
      id: node.slug,
      isDummy: false,
      node,
      role,
      tier: tiers.get(node.slug) ?? 0,
      width,
      height,
      onSpine: spineSlugs.has(node.slug),
      originalIndex,
      band: inRouteMode || role !== "side" ? "core" : "right",
      centerX: 0,
    };
    itemsById.set(item.id, item);
    realItems.push(item);
  });

  const rawEdges: RawLayoutEdge[] = [];
  const upperNeighbors = new Map<string, string[]>();
  const lowerNeighbors = new Map<string, string[]>();
  let dummyOrderCounter = activeNodes.length;

  for (const target of activeNodes) {
    const targetItem = itemsById.get(target.slug)!;
    for (const prerequisite of prereqsBySlug.get(target.slug) ?? []) {
      const sourceItem = itemsById.get(prerequisite);
      if (!sourceItem) continue;
      const edgeId = `${prerequisite}->${target.slug}`;
      const isSide = sourceItem.role === "side" || targetItem.role === "side";
      const span = targetItem.tier - sourceItem.tier;
      const dummyIds: string[] = [];

      if (span > 1) {
        let prevId = sourceItem.id;
        for (let stepTier = sourceItem.tier + 1; stepTier < targetItem.tier; stepTier += 1) {
          const dummyId = `__dummy__:${edgeId}@${stepTier}`;
          const dummyItem: LayoutItem = {
            id: dummyId,
            isDummy: true,
            role: isSide ? "side" : "core",
            tier: stepTier,
            width: DUMMY_NODE_WIDTH,
            height: 0,
            onSpine: sourceItem.onSpine && targetItem.onSpine,
            originalIndex: dummyOrderCounter,
            band: inRouteMode || !isSide ? "core" : "right",
            centerX: 0,
          };
          dummyOrderCounter += 1;
          itemsById.set(dummyId, dummyItem);
          dummyIds.push(dummyId);
          addAdjacency(lowerNeighbors, prevId, dummyId);
          addAdjacency(upperNeighbors, dummyId, prevId);
          prevId = dummyId;
        }
        addAdjacency(lowerNeighbors, prevId, targetItem.id);
        addAdjacency(upperNeighbors, targetItem.id, prevId);
      } else if (span === 1) {
        addAdjacency(lowerNeighbors, sourceItem.id, targetItem.id);
        addAdjacency(upperNeighbors, targetItem.id, sourceItem.id);
      }

      rawEdges.push({
        id: edgeId,
        from: prerequisite,
        to: target.slug,
        dummyIds,
        isSide,
      });
    }
  }

  const allTiers = [...new Set([...itemsById.values()].map((item) => item.tier))].toSorted(
    (left, right) => left - right,
  );

  // Stage 1: Order Core & Capstone Band with 4 alternating barycenter sweeps.
  const initialCoreRows = new Map<number, LayoutItem[]>();
  for (const tier of allTiers) initialCoreRows.set(tier, []);
  for (const item of itemsById.values()) {
    if (item.band === "core") initialCoreRows.get(item.tier)!.push(item);
  }
  const coreRows = runBarycenterSweeps(initialCoreRows, allTiers, upperNeighbors, lowerNeighbors);

  // Stage 2: In Full-Tree Mode, assign side nodes to Right Flank (default) or Left Flank by anchor side.
  const leftRows = new Map<number, LayoutItem[]>();
  const rightRows = new Map<number, LayoutItem[]>();
  for (const tier of allTiers) {
    leftRows.set(tier, []);
    rightRows.set(tier, []);
  }

  if (!inRouteMode) {
    const coreSlotNorm = new Map<string, number>();
    for (const tier of allTiers) {
      const row = (coreRows.get(tier) ?? []).filter((item) => !item.isDummy);
      const count = row.length;
      row.forEach((item, index) => {
        coreSlotNorm.set(item.id, count <= 1 ? 0.5 : index / (count - 1));
      });
    }

    const sideRealItems = realItems
      .filter((item) => item.role === "side")
      .toSorted(
        (left, right) => left.tier - right.tier || left.originalIndex - right.originalIndex,
      );
    const sideBandBySlug = new Map<string, "left" | "right">();
    const leftCountByTier = new Map<number, number>();
    const rightCountByTier = new Map<number, number>();

    for (const item of sideRealItems) {
      const prereqs = prereqsBySlug.get(item.id) ?? [];
      const inheritedSide = prereqs
        .map((slug) => sideBandBySlug.get(slug))
        .find((band) => band !== undefined);
      let chosen: "left" | "right";
      if (inheritedSide !== undefined) {
        chosen = inheritedSide;
      } else {
        const anchorNorms = prereqs
          .map((slug) => coreSlotNorm.get(slug))
          .filter((value): value is number => value !== undefined);
        const avgNorm =
          anchorNorms.length > 0
            ? anchorNorms.reduce((sum, value) => sum + value, 0) / anchorNorms.length
            : 0.5;
        if (avgNorm < 0.49) {
          chosen = "left";
        } else if (avgNorm > 0.51) {
          chosen = "right";
        } else {
          const leftCount = leftCountByTier.get(item.tier) ?? 0;
          const rightCount = rightCountByTier.get(item.tier) ?? 0;
          chosen = rightCount > leftCount ? "left" : "right";
        }
      }
      item.band = chosen;
      sideBandBySlug.set(item.id, chosen);
      if (chosen === "left") {
        leftCountByTier.set(item.tier, (leftCountByTier.get(item.tier) ?? 0) + 1);
      } else {
        rightCountByTier.set(item.tier, (rightCountByTier.get(item.tier) ?? 0) + 1);
      }
    }

    for (const edge of rawEdges) {
      if (!edge.isSide || edge.dummyIds.length === 0) continue;
      const flank = sideBandBySlug.get(edge.to) ?? sideBandBySlug.get(edge.from) ?? "right";
      for (const dummyId of edge.dummyIds) {
        const dummy = itemsById.get(dummyId);
        if (dummy) dummy.band = flank;
      }
    }

    for (const item of itemsById.values()) {
      if (item.band === "left") leftRows.get(item.tier)!.push(item);
      else if (item.band === "right") rightRows.get(item.tier)!.push(item);
    }

    const globalSlotsWithWorking = (
      band: "left" | "right",
      tier: number,
      workingFlank: ReadonlyMap<number, LayoutItem[]>,
    ) => {
      const left = band === "left" ? (workingFlank.get(tier) ?? []) : (leftRows.get(tier) ?? []);
      const core = coreRows.get(tier) ?? [];
      const right = band === "right" ? (workingFlank.get(tier) ?? []) : (rightRows.get(tier) ?? []);
      const combined = [...left, ...core, ...right];
      return new Map(combined.map((item, idx) => [item.id, idx]));
    };

    const sweptLeft = runBarycenterSweeps(
      leftRows,
      allTiers,
      upperNeighbors,
      lowerNeighbors,
      (tier, working) => globalSlotsWithWorking("left", tier, working),
    );
    const sweptRight = runBarycenterSweeps(
      rightRows,
      allTiers,
      upperNeighbors,
      lowerNeighbors,
      (tier, working) => globalSlotsWithWorking("right", tier, working),
    );
    for (const tier of allTiers) {
      leftRows.set(tier, sweptLeft.get(tier) ?? []);
      rightRows.set(tier, sweptRight.get(tier) ?? []);
    }
  }

  // Stage 3: Pack initial X and relax Core Band, then place Left & Right Side Flanks with SIDE_GUTTER.
  for (const tier of allTiers) {
    const row = coreRows.get(tier) ?? [];
    if (row.length === 0) continue;
    const bandWidth =
      row.reduce((sum, item) => sum + item.width, 0) + Math.max(0, row.length - 1) * COLUMN_GAP;
    let cursor = -bandWidth / 2;
    for (const item of row) {
      item.centerX = cursor + item.width / 2;
      cursor += item.width + COLUMN_GAP;
    }
  }

  relaxBandPositions(coreRows, allTiers, itemsById, upperNeighbors, lowerNeighbors, {
    allowedNeighborBand: "core",
  });

  const allCoreItems = [...coreRows.values()].flat();
  const coreMinLeft =
    allCoreItems.length > 0
      ? Math.min(...allCoreItems.map((item) => item.centerX - item.width / 2))
      : 0;
  const coreMaxRight =
    allCoreItems.length > 0
      ? Math.max(...allCoreItems.map((item) => item.centerX + item.width / 2))
      : 0;

  if (!inRouteMode) {
    const leftBound = allCoreItems.length > 0 ? coreMinLeft - SIDE_GUTTER : -SIDE_GUTTER / 2;
    for (const tier of allTiers) {
      const row = leftRows.get(tier) ?? [];
      let cursor = leftBound;
      for (let index = row.length - 1; index >= 0; index -= 1) {
        const item = row[index]!;
        item.centerX = cursor - item.width / 2;
        cursor -= item.width + COLUMN_GAP;
      }
    }
    relaxBandPositions(leftRows, allTiers, itemsById, upperNeighbors, lowerNeighbors, {
      bounds: { maxRight: leftBound },
    });

    const rightBound = allCoreItems.length > 0 ? coreMaxRight + SIDE_GUTTER : SIDE_GUTTER / 2;
    for (const tier of allTiers) {
      const row = rightRows.get(tier) ?? [];
      let cursor = rightBound;
      for (const item of row) {
        item.centerX = cursor + item.width / 2;
        cursor += item.width + COLUMN_GAP;
      }
    }
    relaxBandPositions(rightRows, allTiers, itemsById, upperNeighbors, lowerNeighbors, {
      bounds: { minLeft: rightBound },
    });
  }

  // Stage 4: Compute per-tier row heights & vertical positions, then normalize minX/minY to PADDING.
  const minTier = allTiers[0]!;
  const maxTier = allTiers.at(-1)!;
  const rowHeightByTier = new Map<number, number>();
  const rowTopByTier = new Map<number, number>();
  let cursorY = PADDING;
  for (let tier = minTier; tier <= maxTier; tier += 1) {
    const tierRealItems = realItems.filter((item) => item.tier === tier);
    const rowHeight =
      tierRealItems.length > 0
        ? Math.max(...tierRealItems.map((item) => item.height))
        : LEARN_SKILL_NODE_HEIGHT;
    rowHeightByTier.set(tier, rowHeight);
    rowTopByTier.set(tier, cursorY);
    cursorY += rowHeight + ROW_GAP;
  }

  const allItems = [...itemsById.values()];
  const rawMinLeft = Math.min(...allItems.map((item) => item.centerX - item.width / 2));
  const shiftX = PADDING - rawMinLeft;
  const rawMinTop = Math.min(
    ...realItems.map((item) => {
      const top = rowTopByTier.get(item.tier) ?? PADDING;
      const rowHeight = rowHeightByTier.get(item.tier) ?? item.height;
      return top + (rowHeight - item.height) / 2;
    }),
  );
  const shiftY = PADDING - rawMinTop;

  const placed: LearnSkillTreeLayoutNode[] = [];
  const placedBySlug = new Map<string, LearnSkillTreeLayoutNode>();

  for (const tier of allTiers) {
    const orderedTierItems = [
      ...(leftRows.get(tier) ?? []),
      ...(coreRows.get(tier) ?? []),
      ...(rightRows.get(tier) ?? []),
    ];
    const rowTop = (rowTopByTier.get(tier) ?? PADDING) + shiftY;
    const rowHeight = rowHeightByTier.get(tier) ?? LEARN_SKILL_NODE_HEIGHT;
    for (const item of orderedTierItems) {
      if (item.isDummy || !item.node) continue;
      const routeStep = routeStepBySlug.get(item.node.slug);
      const entry: LearnSkillTreeLayoutNode = {
        node: item.node,
        tier: item.tier,
        x: roundCoord(item.centerX - item.width / 2 + shiftX),
        y: roundCoord(rowTop + (rowHeight - item.height) / 2),
        width: item.width,
        height: item.height,
        role: item.role,
        onSpine: item.onSpine,
        inSelectedRoute:
          selectedSlug !== null &&
          (item.node.slug === selectedSlug || ancestorSlugs.has(item.node.slug)),
        ...(routeStep === undefined ? {} : { routeStep }),
      };
      placed.push(entry);
      placedBySlug.set(item.node.slug, entry);
    }
  }

  // Stage 5: Distribute multi-edge ports & generate cubic/spline paths.
  const outgoingEdgesBySlug = new Map<string, RawLayoutEdge[]>();
  const incomingEdgesBySlug = new Map<string, RawLayoutEdge[]>();
  for (const edge of rawEdges) {
    const outList = outgoingEdgesBySlug.get(edge.from);
    if (outList) outList.push(edge);
    else outgoingEdgesBySlug.set(edge.from, [edge]);
    const inList = incomingEdgesBySlug.get(edge.to);
    if (inList) inList.push(edge);
    else incomingEdgesBySlug.set(edge.to, [edge]);
  }

  const sourcePortOffset = new Map<string, number>();
  for (const [slug, edges] of outgoingEdgesBySlug) {
    const sourceNode = placedBySlug.get(slug);
    if (!sourceNode || edges.length <= 1) continue;
    const maxSpread = Math.min(28, sourceNode.width * 0.22);
    const sorted = [...edges].toSorted((left, right) => {
      const leftPeer =
        left.dummyIds.length > 0
          ? (itemsById.get(left.dummyIds[0]!)?.centerX ?? 0)
          : (itemsById.get(left.to)?.centerX ?? 0);
      const rightPeer =
        right.dummyIds.length > 0
          ? (itemsById.get(right.dummyIds[0]!)?.centerX ?? 0)
          : (itemsById.get(right.to)?.centerX ?? 0);
      return leftPeer - rightPeer || left.to.localeCompare(right.to);
    });
    sorted.forEach((edge, index) => {
      sourcePortOffset.set(edge.id, -maxSpread + (2 * maxSpread * index) / (sorted.length - 1));
    });
  }

  const targetPortOffset = new Map<string, number>();
  for (const [slug, edges] of incomingEdgesBySlug) {
    const targetNode = placedBySlug.get(slug);
    if (!targetNode || edges.length <= 1) continue;
    const maxSpread = Math.min(28, targetNode.width * 0.22);
    const sorted = [...edges].toSorted((left, right) => {
      const leftPeer =
        left.dummyIds.length > 0
          ? (itemsById.get(left.dummyIds.at(-1)!)?.centerX ?? 0)
          : (itemsById.get(left.from)?.centerX ?? 0);
      const rightPeer =
        right.dummyIds.length > 0
          ? (itemsById.get(right.dummyIds.at(-1)!)?.centerX ?? 0)
          : (itemsById.get(right.from)?.centerX ?? 0);
      return leftPeer - rightPeer || left.from.localeCompare(right.from);
    });
    sorted.forEach((edge, index) => {
      targetPortOffset.set(edge.id, -maxSpread + (2 * maxSpread * index) / (sorted.length - 1));
    });
  }

  const edges: LearnSkillTreeLayoutEdge[] = [];
  for (const edge of rawEdges) {
    const source = placedBySlug.get(edge.from);
    const target = placedBySlug.get(edge.to);
    if (!source || !target) continue;

    const x1 = roundCoord(source.x + source.width / 2 + (sourcePortOffset.get(edge.id) ?? 0));
    const y1 = roundCoord(source.y + source.height);
    const x2 = roundCoord(target.x + target.width / 2 + (targetPortOffset.get(edge.id) ?? 0));
    const y2 = roundCoord(target.y);

    let path: string;
    let midX: number;
    let midY: number;

    if (edge.dummyIds.length > 0) {
      const waypoints: Array<{ readonly x: number; readonly y: number }> = [{ x: x1, y: y1 }];
      for (const dummyId of edge.dummyIds) {
        const dummy = itemsById.get(dummyId);
        if (!dummy) continue;
        const dummyLeft = dummy.centerX - dummy.width / 2 + shiftX;
        const dummyRowTop = (rowTopByTier.get(dummy.tier) ?? PADDING) + shiftY;
        const dummyRowHeight = rowHeightByTier.get(dummy.tier) ?? LEARN_SKILL_NODE_HEIGHT;
        waypoints.push({
          x: roundCoord(dummyLeft + DUMMY_NODE_WIDTH / 2),
          y: roundCoord(dummyRowTop + dummyRowHeight / 2),
        });
      }
      waypoints.push({ x: x2, y: y2 });

      const segments: string[] = [`M ${x1} ${y1}`];
      for (let index = 0; index < waypoints.length - 1; index += 1) {
        const start = waypoints[index]!;
        const end = waypoints[index + 1]!;
        const bend = roundCoord(Math.max(20, Math.abs(end.y - start.y) / 2));
        segments.push(
          `C ${start.x} ${roundCoord(start.y + bend)}, ${end.x} ${roundCoord(end.y - bend)}, ${end.x} ${end.y}`,
        );
      }
      path = segments.join(" ");

      if (waypoints.length % 2 === 1) {
        const center = waypoints[(waypoints.length - 1) / 2]!;
        midX = center.x;
        midY = center.y;
      } else {
        const leftMid = waypoints[waypoints.length / 2 - 1]!;
        const rightMid = waypoints[waypoints.length / 2]!;
        midX = roundCoord((leftMid.x + rightMid.x) / 2);
        midY = roundCoord((leftMid.y + rightMid.y) / 2);
      }
    } else {
      const bend = roundCoord(Math.max(24, Math.abs(y2 - y1) / 2));
      path = `M ${x1} ${y1} C ${x1} ${roundCoord(y1 + bend)}, ${x2} ${roundCoord(y2 - bend)}, ${x2} ${y2}`;
      midX = roundCoord((x1 + x2) / 2);
      midY = roundCoord((y1 + y2) / 2);
    }

    const isSelectedPrereq =
      selectedSlug !== null &&
      (edge.to === selectedSlug || ancestorSlugs.has(edge.to)) &&
      ancestorSlugs.has(edge.from);
    const isSelectedUnlocks = selectedSlug !== null && edge.from === selectedSlug;
    let highlightKind: LearnSkillTreeEdgeHighlight;
    if (isSelectedPrereq) {
      highlightKind = "prereq";
    } else if (isSelectedUnlocks) {
      highlightKind = "unlocks";
    } else if (inRouteMode) {
      highlightKind = "prereq";
    } else if (spineSlugs.has(edge.from) && spineSlugs.has(edge.to)) {
      highlightKind = "spine";
    } else {
      highlightKind = "none";
    }

    edges.push({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      path,
      highlightKind,
      highlighted: highlightKind === "prereq" || highlightKind === "unlocks",
      gated:
        target.node.status === "locked" &&
        (source.node.status === "assisted" || source.node.hasPendingTwinRep),
      isSide: edge.isSide,
      midX,
      midY,
    });
  }

  const maxRight = Math.max(
    ...allItems.map((item) => item.centerX + item.width / 2 + shiftX),
    ...placed.map((entry) => entry.x + entry.width),
  );
  const maxBottom = Math.max(...placed.map((entry) => entry.y + entry.height));

  return {
    nodes: placed,
    edges,
    width: roundCoord(maxRight + PADDING),
    height: roundCoord(maxBottom + PADDING),
    routeSlugs,
    ancestorSlugs,
    spineSlugs,
    recommendedGoalSlug,
    upNextSlug,
  };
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

/**
 * Centers the whole tree between the controls floating over each side of the viewport, never
 * enlarging it past 100%.
 */
export function fitLearnSkillTree(
  layout: Pick<LearnSkillTreeLayout, "width" | "height">,
  viewport: { readonly width: number; readonly height: number },
  inset: { readonly left?: number; readonly right?: number } = {},
): LearnSkillTreeView {
  const left = Math.max(0, inset.left ?? 0);
  const width = viewport.width - left - Math.max(0, inset.right ?? 0);
  if (width <= 0 || viewport.height <= 0) return { x: left, y: 0, scale: 1 };
  const scale = clampLearnSkillTreeScale(
    Math.min(1, width / layout.width, viewport.height / layout.height),
  );
  return {
    // A tree wider than the room at minimum zoom starts at its left flank, clear of the rail.
    x: Math.max(left, left + (width - layout.width * scale) / 2),
    y: Math.max(0, (viewport.height - layout.height * scale) / 2),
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
