import {
  LEARN_SLUG_PATTERN,
  type LearnNodeDocument,
  type LearnSelectionAnchor,
  type LearnTreeNodeSummary,
  type LearnTreeSnapshot,
  type LearnZoomLevel,
} from "@heurel/contracts/learn";
import {
  isLearnNodeOpenable,
  learnNodeDirectPrerequisites,
  resolveLearnNodeRole,
} from "@heurel/shared/learnTree";
import {
  isAbsolutePath,
  normalizeProjectPathForComparison,
  workspaceRelativeFilePath,
} from "@heurel/shared/path";
import type { ThreadId } from "@heurel/contracts";

import type { DraftId } from "~/composerDraftStore";
import { isEditableFocused } from "~/lib/editableFocus";

const LEARN_NODE_HREF_PREFIX = "#learn/";

/** Extracts a valid node slug from an in-material `#learn/<slug>` link. */
export function parseLearnNodeHref(href: string | null | undefined): string | null {
  if (!href || !href.startsWith(LEARN_NODE_HREF_PREFIX)) return null;
  const slug = href.slice(LEARN_NODE_HREF_PREFIX.length).trim();
  return slug.length > 0 && slug.length <= 64 && LEARN_SLUG_PATTERN.test(slug) ? slug : null;
}

export interface LearnTreeDisplayRow {
  readonly node: LearnTreeNodeSummary;
  readonly depth: number;
  readonly routeStep?: number | undefined;
}

const ROLE_DISPLAY_ORDER = { core: 0, capstone: 1, side: 2 } as const;

function buildDagDisplayRows(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  bySlug: ReadonlyMap<string, LearnTreeNodeSummary>,
): ReadonlyArray<LearnTreeDisplayRow> {
  const indexBySlug = new Map(nodes.map((node, index) => [node.slug, index]));
  const prereqsBySlug = new Map<string, ReadonlyArray<string>>();
  for (const node of nodes) {
    prereqsBySlug.set(node.slug, learnNodeDirectPrerequisites(node, bySlug));
  }

  const tiers = new Map<string, number>();
  const visiting = new Set<string>();
  const resolveTier = (slug: string): number => {
    const cached = tiers.get(slug);
    if (cached !== undefined) return cached;
    const node = bySlug.get(slug);
    if (!node || visiting.has(slug)) return 0;
    if (node.tier !== undefined && Number.isInteger(node.tier) && node.tier >= 0) {
      tiers.set(slug, node.tier);
      return node.tier;
    }
    visiting.add(slug);
    let tier = 0;
    for (const prereq of prereqsBySlug.get(slug) ?? []) {
      if (bySlug.has(prereq) && !visiting.has(prereq)) {
        tier = Math.max(tier, resolveTier(prereq) + 1);
      }
    }
    visiting.delete(slug);
    tiers.set(slug, tier);
    return tier;
  };
  for (const node of nodes) resolveTier(node.slug);

  const attachedSideByCore = new Map<string, LearnTreeNodeSummary[]>();
  const attachedSideSlugs = new Set<string>();
  for (const node of nodes) {
    if (resolveLearnNodeRole(node) !== "side") continue;
    const prereqs = prereqsBySlug.get(node.slug) ?? [];
    if (prereqs.length !== 1) continue;
    const anchor = bySlug.get(prereqs[0]!);
    if (!anchor || resolveLearnNodeRole(anchor) === "side") continue;
    attachedSideSlugs.add(node.slug);
    const list = attachedSideByCore.get(anchor.slug);
    if (list) list.push(node);
    else attachedSideByCore.set(anchor.slug, [node]);
  }

  const topLevelNodes = nodes.filter((node) => !attachedSideSlugs.has(node.slug));
  const topLevelSet = new Set(topLevelNodes.map((node) => node.slug));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const node of topLevelNodes) {
    const deps = (prereqsBySlug.get(node.slug) ?? []).filter((dep) => topLevelSet.has(dep));
    inDegree.set(node.slug, deps.length);
    for (const dep of deps) {
      const list = dependents.get(dep);
      if (list) list.push(node.slug);
      else dependents.set(dep, [node.slug]);
    }
  }

  const comparePriority = (leftSlug: string, rightSlug: string): number => {
    const tierDiff = (tiers.get(leftSlug) ?? 0) - (tiers.get(rightSlug) ?? 0);
    if (tierDiff !== 0) return tierDiff;
    const leftNode = bySlug.get(leftSlug);
    const rightNode = bySlug.get(rightSlug);
    const roleDiff =
      (leftNode ? ROLE_DISPLAY_ORDER[resolveLearnNodeRole(leftNode)] : 0) -
      (rightNode ? ROLE_DISPLAY_ORDER[resolveLearnNodeRole(rightNode)] : 0);
    if (roleDiff !== 0) return roleDiff;
    return (indexBySlug.get(leftSlug) ?? 0) - (indexBySlug.get(rightSlug) ?? 0);
  };

  const remaining = new Set(topLevelSet);
  const rows: LearnTreeDisplayRow[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining].filter((slug) => (inDegree.get(slug) ?? 0) === 0);
    const nextSlug =
      ready.length > 0
        ? ready.toSorted(comparePriority)[0]!
        : [...remaining].toSorted(
            (left, right) =>
              (inDegree.get(left) ?? 0) - (inDegree.get(right) ?? 0) ||
              comparePriority(left, right),
          )[0]!;
    remaining.delete(nextSlug);
    const nextNode = bySlug.get(nextSlug);
    if (nextNode) {
      rows.push({ node: nextNode, depth: 0 });
      const attachedSides = (attachedSideByCore.get(nextSlug) ?? []).toSorted(
        (left, right) =>
          (tiers.get(left.slug) ?? 0) - (tiers.get(right.slug) ?? 0) ||
          (indexBySlug.get(left.slug) ?? 0) - (indexBySlug.get(right.slug) ?? 0),
      );
      for (const sideNode of attachedSides) {
        rows.push({ node: sideNode, depth: 1 });
      }
    }
    for (const dependent of dependents.get(nextSlug) ?? []) {
      if (remaining.has(dependent)) {
        inDegree.set(dependent, Math.max(0, (inDegree.get(dependent) ?? 0) - 1));
      }
    }
  }
  return rows;
}

/**
 * Builds the flat tree rows in display order, optionally hoisted to a subtree rooted at `hoistSlug`
 * or ordered along an active learning route (`options.routeSlugs`). Falls back to the full tree
 * if `hoistSlug` is no longer present in `nodes`.
 */
export function buildLearnTreeDisplayRows(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  hoistSlug: string | null,
  options?: { readonly routeSlugs?: ReadonlyArray<string> | undefined },
): ReadonlyArray<LearnTreeDisplayRow> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const effectiveHoist = hoistSlug !== null && bySlug.has(hoistSlug) ? hoistSlug : null;

  if (effectiveHoist === null && options?.routeSlugs && options.routeSlugs.length > 0) {
    const seen = new Set<string>();
    const routeRows: LearnTreeDisplayRow[] = [];
    for (const slug of options.routeSlugs) {
      if (seen.has(slug)) continue;
      const node = bySlug.get(slug);
      if (!node) continue;
      seen.add(slug);
      routeRows.push({ node, depth: 0, routeStep: routeRows.length + 1 });
    }
    if (routeRows.length > 0) return routeRows;
  }

  const hasParentHierarchy = nodes.some(
    (node) => node.parentSlug !== undefined && bySlug.has(node.parentSlug),
  );
  if (effectiveHoist === null && !hasParentHierarchy) {
    const hasDagMetadata = nodes.some(
      (node) =>
        (node.prerequisites !== undefined && node.prerequisites.length > 0) ||
        node.tier !== undefined ||
        resolveLearnNodeRole(node) === "side",
    );
    return hasDagMetadata
      ? buildDagDisplayRows(nodes, bySlug)
      : nodes.map((node) => ({ node, depth: 0 }));
  }

  const childrenByParent = new Map<string | null, LearnTreeNodeSummary[]>();
  for (const node of nodes) {
    const parentKey =
      node.parentSlug !== undefined && bySlug.has(node.parentSlug) ? node.parentSlug : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(node);
    childrenByParent.set(parentKey, list);
  }

  const rows: LearnTreeDisplayRow[] = [];
  const visited = new Set<string>();

  const visit = (node: LearnTreeNodeSummary, depth: number) => {
    if (visited.has(node.slug)) return;
    visited.add(node.slug);
    rows.push({ node, depth });
    const children = childrenByParent.get(node.slug) ?? [];
    for (const child of children) {
      visit(child, depth + 1);
    }
  };

  if (effectiveHoist !== null) {
    const root = bySlug.get(effectiveHoist);
    if (root) visit(root, 0);
    return rows;
  }

  const roots = childrenByParent.get(null) ?? [];
  for (const root of roots) {
    visit(root, 0);
  }
  return rows;
}

/** Ancestor breadcrumb chain from root to `slug` (inclusive). */
export function buildLearnBreadcrumb(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  slug: string | null,
): ReadonlyArray<LearnTreeNodeSummary> {
  if (slug === null) return [];
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const trail: LearnTreeNodeSummary[] = [];
  const seen = new Set<string>();
  let current = bySlug.get(slug);
  while (current !== undefined && !seen.has(current.slug)) {
    seen.add(current.slug);
    trail.unshift(current);
    current = current.parentSlug !== undefined ? bySlug.get(current.parentSlug) : undefined;
  }
  return trail;
}

/** Picks which node to show when a tree loads or refreshes. */
export function pickInitialLearnNodeSlug(
  tree: LearnTreeSnapshot,
  preferredSlug?: string | null,
): string | null {
  if (preferredSlug && tree.nodes.some((node) => node.slug === preferredSlug)) {
    return preferredSlug;
  }
  if (tree.activeNodeSlug && tree.nodes.some((node) => node.slug === tree.activeNodeSlug)) {
    return tree.activeNodeSlug;
  }
  return (tree.nodes.find(isLearnNodeOpenable) ?? tree.nodes[0])?.slug ?? null;
}

export function learnPathBasename(filePath: string): string {
  return (
    filePath
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .at(-1) ?? filePath
  );
}

export const isSameLesson = (
  a: Pick<LearnNodeDocument, "courseId" | "slug">,
  b: Pick<LearnNodeDocument, "courseId" | "slug">,
): boolean => a.slug === b.slug && a.courseId === b.courseId;

// What a rendered page leaves out of its Markdown: fence lines, table rules, list markers, link
// targets, tags and marks. Both sides go through it, so text a code block does show still matches.
const UNRENDERED_MARKDOWN =
  /^[ \t>]*(?:`{3,}|~{3,})[^\n]*$|^[ \t>|:-]*-{2,}[ \t|:-]*$|^[ \t>]*(?:[-+*]|\d+[.)])[ \t]+|\]\((?:[^()\n]|\([^()\n]*\))*\)|<\/?[a-z][^<>\n]*>|\n|[^\S\n]+|[*_`~[\]#>|\\!]+/gim;

interface ComparableText {
  readonly text: string;
  /** Where each kept character stands in the original. */
  readonly offsets: ReadonlyArray<number>;
}

function comparableText(source: string): ComparableText {
  const parts: string[] = [];
  const offsets: number[] = [];
  const keep = (from: number, to: number) => {
    parts.push(source.slice(from, to));
    for (let at = from; at < to; at += 1) offsets.push(at);
  };
  let kept = 0;
  for (const match of source.matchAll(UNRENDERED_MARKDOWN)) {
    keep(kept, match.index);
    kept = match.index + match[0].length;
  }
  keep(kept, source.length);
  return { text: parts.join(""), offsets };
}

function occurrencesOf(text: string, needle: string): ReadonlyArray<number> {
  const starts: number[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) starts.push(at);
  return starts;
}

const COMPARED_CONTEXT = 32;

const FORMAT_MARKS = ["*", "_", "~", "`"] as const;

/** Whether replacing `slice` leaves no half of a bold, code or link pair the page does not show. */
function hasWholeFormatting(slice: string, shown: string): boolean {
  // An address may hold any of these marks as plain characters.
  const marked = slice.replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "]");
  const hidden = (mark: string) => marked.split(mark).length - shown.split(mark).length;
  return FORMAT_MARKS.every((mark) => hidden(mark) % 2 === 0) && hidden("[") === hidden("]");
}

/**
 * Finds the selected passage in the Markdown behind the page: the same copy, counted from the
 * top, or the only one with the same surroundings. Null rather than a guess.
 */
function locateLearnSelection(
  material: string,
  page: { readonly text: string; readonly start: number; readonly end: number },
): { readonly start: number; readonly end: number } | null {
  const rendered = comparableText(page.text);
  const from = rendered.offsets.findIndex((offset) => offset >= page.start);
  if (from === -1) return null;
  const past = rendered.offsets.findIndex((offset) => offset >= page.end);
  const to = past === -1 ? rendered.text.length : past;
  const needle = rendered.text.slice(from, to);
  if (needle.length === 0) return null;

  const source = comparableText(material);
  const copies = occurrencesOf(source.text, needle);
  const pageCopies = occurrencesOf(rendered.text, needle);
  let copy: number | undefined;
  if (copies.length === pageCopies.length) {
    copy = copies[pageCopies.indexOf(from)];
  } else {
    const before = rendered.text.slice(Math.max(0, from - COMPARED_CONTEXT), from);
    const after = rendered.text.slice(to, to + COMPARED_CONTEXT);
    const alike = copies.filter(
      (at) =>
        source.text.slice(0, at).endsWith(before) &&
        source.text.startsWith(after, at + needle.length),
    );
    if (alike.length === 1) copy = alike[0];
  }
  if (copy === undefined) return null;

  const shown = page.text.slice(page.start, page.end);
  const start = source.offsets[copy]!;
  const end = source.offsets[copy + needle.length - 1]! + 1;
  const opening = /[*_~`[]*$/.exec(material.slice(0, start))![0].length;
  const closing = /^[*_~`]*(?:\]\((?:[^()\n]|\([^()\n]*\))*\))?[*_~`]*/.exec(
    material.slice(end),
  )![0].length;
  for (const [left, right] of [
    [0, 0],
    [0, closing],
    [opening, 0],
    [opening, closing],
  ] as const) {
    if (hasWholeFormatting(material.slice(start - left, end + right), shown)) {
      return { start: start - left, end: end + right };
    }
  }
  return null;
}

/**
 * The anchor of a page selection in the node's Markdown, which the server resolves an edit with.
 * Null when the passage cannot be told apart: an edit there could change the wrong one.
 */
export function buildLearnSelectionAnchor(
  material: string,
  page: {
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly headingPath?: string | undefined;
  },
): LearnSelectionAnchor | null {
  const range = locateLearnSelection(material, page);
  if (range === null) return null;
  return {
    text: material.slice(range.start, range.end),
    start: range.start,
    end: range.end,
    prefix: material.slice(Math.max(0, range.start - 32), range.start),
    suffix: material.slice(range.end, range.end + 32),
    ...(page.headingPath ? { headingPath: page.headingPath.slice(0, 512) } : {}),
  };
}

/** Maps keyboard keys `1`/`2`/`3` to zoom levels when focus is outside editable fields. */
export function zoomLevelForShortcutKey(key: string): LearnZoomLevel | null {
  switch (key) {
    case "1":
      return "material";
    case "2":
      return "sheet";
    case "3":
      return "cue";
    default:
      return null;
  }
}

export interface LearnAdjacentNodes {
  readonly previous: LearnTreeNodeSummary | null;
  readonly next: LearnTreeNodeSummary | null;
}

/**
 * The openable nodes before and after `activeSlug`: in the followed route's order while the node
 * is on it, else in the Living Tree's display order. Planned nodes have no lesson to land on.
 */
export function findAdjacentLearnNodes(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  hoistSlug: string | null,
  activeSlug: string | null,
  routeSlugs: ReadonlyArray<string> = [],
): LearnAdjacentNodes {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const onRoute = activeSlug !== null && routeSlugs.includes(activeSlug);
  const order = onRoute
    ? routeSlugs.flatMap((slug) => bySlug.get(slug) ?? [])
    : buildLearnTreeDisplayRows(nodes, hoistSlug).map((row) => row.node);
  const steps = order.filter((node) => node.slug === activeSlug || isLearnNodeOpenable(node));
  const index = steps.findIndex((node) => node.slug === activeSlug);
  if (index === -1) return { previous: null, next: null };
  return {
    previous: steps[index - 1] ?? null,
    next: steps[index + 1] ?? null,
  };
}

/** Maps `[` and `]` to the previous and next node in the Living Tree. */
export function nodeDirectionForShortcutKey(key: string): "previous" | "next" | null {
  switch (key) {
    case "[":
      return "previous";
    case "]":
      return "next";
    default:
      return null;
  }
}

const DIALOG_SELECTOR = "[role='dialog'], [role='alertdialog']";
// Popovers are dialogs too, but a lesson's selection toolbar should not swallow page keys.
const MODAL_DIALOG_SELECTOR =
  "[role='dialog']:not([data-slot='popover-popup']), [role='alertdialog']";

/** A modal dialog owns the keyboard while it is open, even when focus has left it. */
export function isLearnDialogOpen(target: EventTarget | null, root: ParentNode): boolean {
  return (
    (target instanceof Element && target.closest(DIALOG_SELECTOR) !== null) ||
    root.querySelector(MODAL_DIALOG_SELECTOR) !== null
  );
}

/** Follows focus into open shadow roots, where an editor's keys arrive targeted at its host. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (isEditableFocused(target)) return true;
  let element = target instanceof Element ? target : null;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element instanceof HTMLElement && element.isContentEditable;
}

export function isLearnSaveShortcut(
  event: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "key" | "metaKey">,
): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s";
}

export const LEARN_SPLIT_RATIO_DEFAULT = 0.5;
const LEARN_SPLIT_RATIO_MIN = 0.3;
const LEARN_SPLIT_RATIO_MAX = 0.7;

/** The lesson column's share of the studio width. */
export function clampLearnSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return LEARN_SPLIT_RATIO_DEFAULT;
  return Math.min(LEARN_SPLIT_RATIO_MAX, Math.max(LEARN_SPLIT_RATIO_MIN, ratio));
}

export interface LearnOpenedFile {
  readonly nodeSlug: string | null;
  readonly relativePath: string;
  readonly line?: number | undefined;
  readonly requestId: number;
}

/** The file the studio editor shows: one opened from this node's material, else its exercise. */
export function resolveLearnEditorFilePath(input: {
  readonly editorDismissed: boolean;
  readonly openedFile: LearnOpenedFile | null;
  readonly activeSlug: string | null;
  readonly nodeExercisePath: string | undefined;
}): string | null {
  if (input.editorDismissed) return null;
  if (input.openedFile !== null && input.openedFile.nodeSlug === input.activeSlug) {
    return input.openedFile.relativePath;
  }
  return input.nodeExercisePath ?? null;
}

/** A workspace-relative `/` path, or null for one outside the workspace or naming its root. */
export function normalizeLearnWorkspaceRelativePath(
  filePath: string,
  workspaceRoot: string,
): string | null {
  const trimmed = filePath.trim();
  const relative = isAbsolutePath(trimmed)
    ? workspaceRelativeFilePath(trimmed, workspaceRoot)
    : trimmed.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  if (relative === null || relative === "" || relative === ".") return null;
  return relative.split("/").includes("..") ? null : relative;
}

export function isLearnNodeAssistedAwaitingTwinRep(
  node: Pick<LearnNodeDocument, "hintLevel" | "twinRep">,
): boolean {
  return node.hintLevel >= 3 && node.twinRep?.status !== "passed";
}

export function nextLearnHintKindLabel(
  hintLevel: LearnNodeDocument["hintLevel"],
): "nudge" | "concept" | "fragment" | "reveal" | null {
  switch (hintLevel) {
    case 0:
      return "nudge";
    case 1:
      return "concept";
    case 2:
      return "fragment";
    case 3:
      return "reveal";
    case 4:
      return null;
  }
}

export function countTreePendingItems(nodes: ReadonlyArray<LearnTreeNodeSummary>): {
  readonly pendingProposals: number;
  readonly orphanedPatches: number;
} {
  let pendingProposals = 0;
  let orphanedPatches = 0;
  for (const node of nodes) {
    pendingProposals += node.pendingProposalCount;
    orphanedPatches += node.orphanedPatchCount;
  }
  return { pendingProposals, orphanedPatches };
}

export interface LearnTreeProgress {
  readonly ownedCount: number;
  readonly verifiedCount: number;
  readonly totalCheckableCount: number;
  readonly progressPercent: number;
}

/** Mastery across nodes that have a check; reading stubs have nothing to own. */
export function summarizeLearnTreeProgress(
  nodes: ReadonlyArray<Pick<LearnTreeNodeSummary, "status" | "hasCheck">>,
): LearnTreeProgress {
  let ownedCount = 0;
  let verifiedCount = 0;
  let totalCheckableCount = 0;
  for (const node of nodes) {
    if (!node.hasCheck || node.status === "stub") continue;
    totalCheckableCount += 1;
    if (node.status === "owned") ownedCount += 1;
    // A pass with help is `assisted` until its twin rep; older progress may still say `verified`.
    else if (node.status === "assisted" || node.status === "verified") verifiedCount += 1;
  }
  const progressPercent =
    totalCheckableCount === 0 ? 0 : Math.round((ownedCount / totalCheckableCount) * 100);
  return { ownedCount, verifiedCount, totalCheckableCount, progressPercent };
}

export interface LearnWorkspaceSearchParams {
  readonly env?: string | undefined;
  readonly workspace?: string | undefined;
}

/** Whether two workspace roots name the same folder, ignoring Windows slash style and case. */
export function isSameLearnWorkspaceRoot(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (left === null || left === undefined || right === null || right === undefined) {
    return left === right;
  }
  return normalizeProjectPathForComparison(left) === normalizeProjectPathForComparison(right);
}

/**
 * The project Heurel shows: the one named in the URL, else one on the URL's or primary
 * environment. A URL workspace no project matches binds no project rather than an unrelated one.
 */
export function resolveLearnWorkspaceProject<
  Project extends { readonly environmentId: string; readonly workspaceRoot: string },
>(
  projects: ReadonlyArray<Project>,
  search: LearnWorkspaceSearchParams,
  primaryEnvironmentId: string | null,
): Project | null {
  if (search.workspace !== undefined) {
    return (
      projects.find(
        (project) =>
          isSameLearnWorkspaceRoot(project.workspaceRoot, search.workspace) &&
          (search.env === undefined || project.environmentId === search.env),
      ) ?? null
    );
  }
  const environmentId = search.env ?? primaryEnvironmentId;
  return (
    projects.find((project) => project.environmentId === environmentId) ??
    (search.env === undefined ? projects[0] : undefined) ??
    null
  );
}

/** The most recently used top-level threads of a project, newest first. */
export function selectRecentLearnWorkspaceThreads<
  Thread extends {
    readonly environmentId: string;
    readonly projectId: string;
    readonly archivedAt: string | null;
    readonly updatedAt: string;
    readonly latestUserMessageAt: string | null;
    readonly lineage: { readonly parentThreadId: string | null };
  },
>(
  threads: ReadonlyArray<Thread>,
  project: { readonly environmentId: string; readonly id: string },
  limit: number,
): ReadonlyArray<Thread> {
  const recency = (thread: Thread) => thread.latestUserMessageAt ?? thread.updatedAt;
  return threads
    .filter(
      (thread) =>
        thread.environmentId === project.environmentId &&
        thread.projectId === project.id &&
        thread.archivedAt === null &&
        thread.lineage.parentThreadId === null,
    )
    .toSorted((left, right) => recency(right).localeCompare(recency(left)))
    .slice(0, limit);
}

/** A tab in the threads sidebar: a project thread, or an unsent draft that becomes one. */
export type LearnThreadTab =
  | { readonly kind: "thread"; readonly threadId: ThreadId }
  | { readonly kind: "draft"; readonly draftId: DraftId };

export function learnThreadTabKey(tab: LearnThreadTab): string {
  return tab.kind === "thread" ? tab.threadId : `draft:${tab.draftId}`;
}

export function sameLearnThreadTab(left: LearnThreadTab | null, right: LearnThreadTab | null) {
  return left === null || right === null
    ? left === right
    : learnThreadTabKey(left) === learnThreadTabKey(right);
}

/** The threads sidebar's open tabs: dead ones drop, and the chat on screen always has one. */
export function resolveLearnThreadTabs(
  stored: ReadonlyArray<LearnThreadTab>,
  shown: LearnThreadTab | null,
  isLive: (tab: LearnThreadTab) => boolean,
): ReadonlyArray<LearnThreadTab> {
  const live = stored.filter(isLive);
  return shown === null || live.some((tab) => sameLearnThreadTab(tab, shown))
    ? live
    : [...live, shown];
}

/** A draft tab stays while its draft does and is on screen, sending, or holding unsent work. */
export function isLiveLearnDraftTab(input: {
  readonly session: { readonly promotedTo?: unknown } | null;
  readonly hasUserContent: boolean;
  readonly hasTerminal: boolean;
  readonly active: boolean;
}): boolean {
  return (
    input.session !== null &&
    (input.active || input.session.promotedTo != null || input.hasUserContent || input.hasTerminal)
  );
}

/** Closes a tab, naming the neighbor that takes its place if it was on screen. */
export function closeLearnThreadTab(
  tabs: ReadonlyArray<LearnThreadTab>,
  closed: LearnThreadTab,
): { readonly tabs: ReadonlyArray<LearnThreadTab>; readonly neighbor: LearnThreadTab | null } {
  const index = tabs.findIndex((tab) => sameLearnThreadTab(tab, closed));
  if (index === -1) return { tabs, neighbor: null };
  return {
    tabs: tabs.filter((_, tabIndex) => tabIndex !== index),
    neighbor: tabs[index + 1] ?? tabs[index - 1] ?? null,
  };
}

/** A sent draft's tab becomes its thread's, keeping one tab if that thread was already open. */
export function promoteLearnThreadTabs(
  tabs: ReadonlyArray<LearnThreadTab>,
  draftId: DraftId,
  threadId: ThreadId,
): ReadonlyArray<LearnThreadTab> {
  const promoted = tabs.map((tab): LearnThreadTab =>
    tab.kind === "draft" && tab.draftId === draftId ? { kind: "thread", threadId } : tab,
  );
  return promoted.filter(
    (tab, index) => promoted.findIndex((other) => sameLearnThreadTab(other, tab)) === index,
  );
}
