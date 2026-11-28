import {
  LEARN_SLUG_PATTERN,
  type LearnNodeDocument,
  type LearnSelectionAnchor,
  type LearnTreeNodeSummary,
  type LearnTreeSnapshot,
  type LearnZoomLevel,
} from "@t3tools/contracts/learn";
import { resolveLearnSelectionAnchor } from "@t3tools/shared/learnTree";
import { isAbsolutePath, workspaceRelativeFilePath } from "@t3tools/shared/path";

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
}

/**
 * Builds the flat tree rows in display order, optionally hoisted to a subtree rooted at `hoistSlug`.
 * Falls back to the full tree if `hoistSlug` is no longer present in `nodes`.
 */
export function buildLearnTreeDisplayRows(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  hoistSlug: string | null,
): ReadonlyArray<LearnTreeDisplayRow> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const effectiveHoist = hoistSlug !== null && bySlug.has(hoistSlug) ? hoistSlug : null;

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
  return tree.nodes[0]?.slug ?? null;
}

export function learnPathBasename(filePath: string): string {
  return (
    filePath
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .at(-1) ?? filePath
  );
}

/**
 * Resolves a DOM text selection into a `LearnSelectionAnchor` aligned with the node's markdown
 * `material` whenever possible so server-side `resolveLearnSelectionAnchor` succeeds reliably.
 */
export function buildLearnSelectionAnchor(
  material: string,
  captured: {
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly prefix: string;
    readonly suffix: string;
    readonly headingPath?: string | undefined;
  },
): LearnSelectionAnchor {
  const direct = resolveLearnSelectionAnchor(material, captured);
  if (direct !== null) {
    return {
      text: material.slice(direct.start, direct.end),
      start: direct.start,
      end: direct.end,
      prefix: material.slice(Math.max(0, direct.start - 32), direct.start),
      suffix: material.slice(direct.end, Math.min(material.length, direct.end + 32)),
      ...(captured.headingPath ? { headingPath: captured.headingPath } : {}),
    };
  }

  // Try matching trimmed text inside markdown when rendered whitespace differs slightly.
  const trimmed = captured.text.trim();
  if (trimmed.length > 0) {
    const idx = material.indexOf(trimmed);
    if (idx !== -1) {
      const end = idx + trimmed.length;
      return {
        text: trimmed,
        start: idx,
        end,
        prefix: material.slice(Math.max(0, idx - 32), idx),
        suffix: material.slice(end, Math.min(material.length, end + 32)),
        ...(captured.headingPath ? { headingPath: captured.headingPath } : {}),
      };
    }
  }

  return {
    text: captured.text.slice(0, 20_000),
    start: Math.max(0, Math.floor(captured.start)),
    end: Math.max(Math.max(0, Math.floor(captured.start)), Math.floor(captured.end)),
    prefix: captured.prefix.slice(-512),
    suffix: captured.suffix.slice(0, 512),
    ...(captured.headingPath ? { headingPath: captured.headingPath.slice(0, 512) } : {}),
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

/** The nodes before and after `activeSlug` in the Living Tree's display order. */
export function findAdjacentLearnNodes(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  hoistSlug: string | null,
  activeSlug: string | null,
): LearnAdjacentNodes {
  const rows = buildLearnTreeDisplayRows(nodes, hoistSlug);
  const index = rows.findIndex((row) => row.node.slug === activeSlug);
  if (index === -1) return { previous: null, next: null };
  return {
    previous: rows[index - 1]?.node ?? null,
    next: rows[index + 1]?.node ?? null,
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
    else if (node.status === "verified") verifiedCount += 1;
  }
  const progressPercent =
    totalCheckableCount === 0 ? 0 : Math.round((ownedCount / totalCheckableCount) * 100);
  return { ownedCount, verifiedCount, totalCheckableCount, progressPercent };
}

export interface LearnWorkspaceSearchParams {
  readonly env?: string | undefined;
  readonly workspace?: string | undefined;
}

/** The project T3 Learn shows: the one named in the URL, else one on the primary environment. */
export function resolveLearnWorkspaceProject<
  Project extends { readonly environmentId: string; readonly workspaceRoot: string },
>(
  projects: ReadonlyArray<Project>,
  search: LearnWorkspaceSearchParams,
  primaryEnvironmentId: string | null,
): Project | null {
  return (
    projects.find(
      (project) =>
        project.workspaceRoot === search.workspace &&
        (search.env === undefined || project.environmentId === search.env),
    ) ??
    projects.find((project) => project.environmentId === primaryEnvironmentId) ??
    projects[0] ??
    null
  );
}

export function learnWorkspaceProjectKey(project: {
  readonly environmentId: string;
  readonly workspaceRoot: string;
}): string {
  return `${project.environmentId}\u0000${project.workspaceRoot}`;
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
