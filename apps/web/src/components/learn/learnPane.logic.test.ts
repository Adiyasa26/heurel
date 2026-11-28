import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { resolveLearnSelectionAnchor } from "@t3tools/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnBreadcrumb,
  buildLearnSelectionAnchor,
  buildLearnTreeDisplayRows,
  clampLearnSplitRatio,
  countTreePendingItems,
  findAdjacentLearnNodes,
  isLearnNodeAssistedAwaitingTwinRep,
  isLearnSaveShortcut,
  learnPathBasename,
  nextLearnHintKindLabel,
  nodeDirectionForShortcutKey,
  normalizeLearnWorkspaceRelativePath,
  parseLearnNodeHref,
  pickInitialLearnNodeSlug,
  resolveLearnEditorFilePath,
  resolveLearnWorkspaceProject,
  selectRecentLearnWorkspaceThreads,
  summarizeLearnTreeProgress,
  zoomLevelForShortcutKey,
} from "./learnPane.logic";

const SAMPLE_NODES: ReadonlyArray<LearnTreeNodeSummary> = [
  {
    slug: "type-narrowing",
    title: "Type Narrowing",
    childrenSlugs: ["discriminated-unions", "exhaustiveness"],
    status: "owned",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 1,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
  },
  {
    slug: "discriminated-unions",
    title: "Discriminated Unions",
    parentSlug: "type-narrowing",
    childrenSlugs: ["tagged-errors"],
    status: "active",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 2,
    orphanedPatchCount: 1,
    hasPendingTwinRep: false,
  },
  {
    slug: "tagged-errors",
    title: "Tagged Errors",
    parentSlug: "discriminated-unions",
    childrenSlugs: [],
    status: "locked",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
  },
  {
    slug: "exhaustiveness",
    title: "Exhaustiveness",
    parentSlug: "type-narrowing",
    childrenSlugs: [],
    status: "assisted",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: true,
  },
];

describe("learnPane.logic", () => {
  it("parses valid #learn/<slug> links and ignores invalid ones", () => {
    expect(parseLearnNodeHref("#learn/type-narrowing")).toBe("type-narrowing");
    expect(parseLearnNodeHref("#learn/01-numbered")).toBeNull();
    expect(parseLearnNodeHref("#section-heading")).toBeNull();
    expect(parseLearnNodeHref("https://example.com/#learn/foo")).toBeNull();
    expect(parseLearnNodeHref(null)).toBeNull();
  });

  it("builds full tree rows and hoists cleanly into a branch", () => {
    const full = buildLearnTreeDisplayRows(SAMPLE_NODES, null);
    expect(full.map((row) => [row.node.slug, row.depth])).toEqual([
      ["type-narrowing", 0],
      ["discriminated-unions", 1],
      ["tagged-errors", 2],
      ["exhaustiveness", 1],
    ]);

    const hoisted = buildLearnTreeDisplayRows(SAMPLE_NODES, "discriminated-unions");
    expect(hoisted.map((row) => [row.node.slug, row.depth])).toEqual([
      ["discriminated-unions", 0],
      ["tagged-errors", 1],
    ]);

    // Missing hoist slug falls back to the full tree.
    expect(buildLearnTreeDisplayRows(SAMPLE_NODES, "missing")).toEqual(full);
  });

  it("finds the previous and next node in display order, inside a zoomed subtree too", () => {
    const slugs = (adjacent: ReturnType<typeof findAdjacentLearnNodes>) => [
      adjacent.previous?.slug ?? null,
      adjacent.next?.slug ?? null,
    ];
    expect(slugs(findAdjacentLearnNodes(SAMPLE_NODES, null, "type-narrowing"))).toEqual([
      null,
      "discriminated-unions",
    ]);
    // Depth-first: a nested child comes before its parent's next sibling.
    expect(slugs(findAdjacentLearnNodes(SAMPLE_NODES, null, "tagged-errors"))).toEqual([
      "discriminated-unions",
      "exhaustiveness",
    ]);
    expect(slugs(findAdjacentLearnNodes(SAMPLE_NODES, null, "exhaustiveness"))).toEqual([
      "tagged-errors",
      null,
    ]);

    // Zoomed into a branch, navigation stays inside it.
    expect(
      slugs(findAdjacentLearnNodes(SAMPLE_NODES, "discriminated-unions", "discriminated-unions")),
    ).toEqual([null, "tagged-errors"]);
    expect(
      slugs(findAdjacentLearnNodes(SAMPLE_NODES, "discriminated-unions", "tagged-errors")),
    ).toEqual(["discriminated-unions", null]);
    // A node outside the zoomed branch, or no node, has no neighbours.
    expect(
      slugs(findAdjacentLearnNodes(SAMPLE_NODES, "discriminated-unions", "exhaustiveness")),
    ).toEqual([null, null]);
    expect(slugs(findAdjacentLearnNodes(SAMPLE_NODES, null, null))).toEqual([null, null]);
  });

  it("builds ancestor breadcrumbs and picks initial node slugs", () => {
    expect(buildLearnBreadcrumb(SAMPLE_NODES, "tagged-errors").map((n) => n.slug)).toEqual([
      "type-narrowing",
      "discriminated-unions",
      "tagged-errors",
    ]);

    const tree: LearnTreeSnapshot = {
      courseId: "typescript-basics",
      title: "TypeScript Basics",
      workspaceRoot: "/workspace/ts",
      courseDir: "/workspace/ts/course",
      activeNodeSlug: "discriminated-unions",
      nodes: [...SAMPLE_NODES],
      updatedAt: "2026-11-28T00:00:00.000Z",
    };
    expect(pickInitialLearnNodeSlug(tree, "exhaustiveness")).toBe("exhaustiveness");
    expect(pickInitialLearnNodeSlug(tree, "missing")).toBe("discriminated-unions");
    expect(pickInitialLearnNodeSlug(tree)).toBe("discriminated-unions");
  });

  it("aligns DOM selection anchors with the source markdown so server resolution succeeds", () => {
    const material =
      "# Type Narrowing\n\nTypeScript narrows union types using control flow analysis and discriminant tags.\n";
    const anchor = buildLearnSelectionAnchor(material, {
      text: "control flow analysis",
      start: 42,
      end: 63,
      prefix: "union types using ",
      suffix: " and discriminant",
      headingPath: "Type Narrowing",
    });

    const resolved = resolveLearnSelectionAnchor(material, anchor);
    expect(resolved).not.toBeNull();
    expect(material.slice(resolved!.start, resolved!.end)).toBe("control flow analysis");
    expect(anchor.headingPath).toBe("Type Narrowing");
  });

  it("maps zoom keys, hint ladder steps, basenames, and pending counts", () => {
    expect(zoomLevelForShortcutKey("1")).toBe("material");
    expect(zoomLevelForShortcutKey("2")).toBe("sheet");
    expect(zoomLevelForShortcutKey("3")).toBe("cue");
    expect(zoomLevelForShortcutKey("4")).toBeNull();
    expect(nodeDirectionForShortcutKey("[")).toBe("previous");
    expect(nodeDirectionForShortcutKey("]")).toBe("next");
    expect(nodeDirectionForShortcutKey("{")).toBeNull();
    expect(nodeDirectionForShortcutKey("1")).toBeNull();

    expect(nextLearnHintKindLabel(0)).toBe("nudge");
    expect(nextLearnHintKindLabel(1)).toBe("concept");
    expect(nextLearnHintKindLabel(2)).toBe("fragment");
    expect(nextLearnHintKindLabel(3)).toBe("reveal");
    expect(nextLearnHintKindLabel(4)).toBeNull();

    expect(
      isLearnNodeAssistedAwaitingTwinRep({
        hintLevel: 3,
        twinRep: {
          id: "tr-1",
          nodeSlug: "exhaustiveness",
          conceptTag: "never",
          prompt: "Redo with another union",
          status: "pending",
          createdAt: "2026-11-28T00:00:00.000Z",
        },
      }),
    ).toBe(true);
    expect(
      isLearnNodeAssistedAwaitingTwinRep({
        hintLevel: 3,
        twinRep: {
          id: "tr-1",
          nodeSlug: "exhaustiveness",
          conceptTag: "never",
          prompt: "Redo with another union",
          status: "passed",
          createdAt: "2026-11-28T00:00:00.000Z",
        },
      }),
    ).toBe(false);

    expect(learnPathBasename("C:\\repo\\exercises\\narrowing.ts")).toBe("narrowing.ts");
    expect(countTreePendingItems(SAMPLE_NODES)).toEqual({
      pendingProposals: 3,
      orphanedPatches: 1,
    });
  });
});

describe("learn studio sidebar helpers", () => {
  it("counts mastery over checkable nodes only", () => {
    expect(
      summarizeLearnTreeProgress([
        { status: "owned", hasCheck: true },
        { status: "owned", hasCheck: true },
        { status: "verified", hasCheck: true },
        { status: "active", hasCheck: true },
        { status: "stub", hasCheck: false },
        { status: "owned", hasCheck: false },
      ]),
    ).toEqual({ ownedCount: 2, verifiedCount: 1, totalCheckableCount: 4, progressPercent: 50 });
    expect(summarizeLearnTreeProgress([{ status: "stub", hasCheck: false }])).toEqual({
      ownedCount: 0,
      verifiedCount: 0,
      totalCheckableCount: 0,
      progressPercent: 0,
    });
  });

  it("picks the URL workspace, then the primary environment, then any project", () => {
    const projects = [
      { environmentId: "env-remote", workspaceRoot: "/repo" },
      { environmentId: "env-local", workspaceRoot: "/repo" },
      { environmentId: "env-local", workspaceRoot: "/other" },
    ];
    expect({
      exact: resolveLearnWorkspaceProject(projects, { env: "env-local", workspace: "/repo" }, null),
      anyEnvironment: resolveLearnWorkspaceProject(projects, { workspace: "/other" }, null),
      primary: resolveLearnWorkspaceProject(projects, {}, "env-local"),
      first: resolveLearnWorkspaceProject(projects, { workspace: "/missing" }, null),
      none: resolveLearnWorkspaceProject([], {}, "env-local"),
    }).toEqual({
      exact: projects[1],
      anyEnvironment: projects[2],
      primary: projects[1],
      first: projects[0],
      none: null,
    });
  });

  it("lists the newest top-level threads of one project", () => {
    const thread = (
      id: string,
      overrides: {
        readonly environmentId?: string;
        readonly projectId?: string;
        readonly archivedAt?: string;
        readonly updatedAt?: string;
        readonly latestUserMessageAt?: string;
        readonly parentThreadId?: string;
      } = {},
    ) => ({
      id,
      environmentId: overrides.environmentId ?? "env-1",
      projectId: overrides.projectId ?? "project-1",
      archivedAt: overrides.archivedAt ?? null,
      updatedAt: overrides.updatedAt ?? "2026-11-01T00:00:00.000Z",
      latestUserMessageAt: overrides.latestUserMessageAt ?? null,
      lineage: { parentThreadId: overrides.parentThreadId ?? null },
    });
    const threads = [
      thread("old"),
      thread("recent-message", { latestUserMessageAt: "2026-11-20T00:00:00.000Z" }),
      thread("recent-update", { updatedAt: "2026-11-10T00:00:00.000Z" }),
      thread("newest", { updatedAt: "2026-11-25T00:00:00.000Z" }),
      thread("archived", {
        archivedAt: "2026-11-26T00:00:00.000Z",
        updatedAt: "2026-11-26T00:00:00.000Z",
      }),
      thread("side-chat", { parentThreadId: "newest", updatedAt: "2026-11-27T00:00:00.000Z" }),
      thread("other-project", { projectId: "project-2", updatedAt: "2026-11-27T00:00:00.000Z" }),
      thread("other-environment", {
        environmentId: "env-2",
        updatedAt: "2026-11-27T00:00:00.000Z",
      }),
    ];
    expect(
      selectRecentLearnWorkspaceThreads(
        threads,
        { environmentId: "env-1", id: "project-1" },
        3,
      ).map((entry) => entry.id),
    ).toEqual(["newest", "recent-message", "recent-update"]);
  });

  it("keeps the studio split between 30% and 70%, halving it for unreadable ratios", () => {
    expect(clampLearnSplitRatio(0.42)).toBe(0.42);
    expect(clampLearnSplitRatio(0.1)).toBe(0.3);
    expect(clampLearnSplitRatio(0.95)).toBe(0.7);
    for (const ratio of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(clampLearnSplitRatio(ratio)).toBe(0.5);
    }
  });

  it("shows the opened file for its own node and falls back to each node's exercise", () => {
    const openedFile = { nodeSlug: "type-narrowing", relativePath: "notes.md", requestId: 1 };
    const base = { editorDismissed: false, openedFile, nodeExercisePath: "exercises/a.ts" };
    expect(resolveLearnEditorFilePath({ ...base, activeSlug: "type-narrowing" })).toBe("notes.md");
    expect(resolveLearnEditorFilePath({ ...base, activeSlug: "generic-unwrap" })).toBe(
      "exercises/a.ts",
    );
    expect(
      resolveLearnEditorFilePath({ ...base, openedFile: null, activeSlug: "type-narrowing" }),
    ).toBe("exercises/a.ts");
    expect(
      resolveLearnEditorFilePath({
        ...base,
        openedFile: null,
        activeSlug: "x",
        nodeExercisePath: undefined,
      }),
    ).toBeNull();
    expect(
      resolveLearnEditorFilePath({ ...base, editorDismissed: true, activeSlug: "type-narrowing" }),
    ).toBeNull();
  });

  it("normalizes material file links to workspace-relative paths", () => {
    expect(normalizeLearnWorkspaceRelativePath("./exercises\\a.ts", "/work")).toBe(
      "exercises/a.ts",
    );
    expect(normalizeLearnWorkspaceRelativePath("/work/exercises/a.ts", "/work")).toBe(
      "exercises/a.ts",
    );
    expect(normalizeLearnWorkspaceRelativePath("C:\\Work\\exercises\\a.ts", "c:\\work")).toBe(
      "exercises/a.ts",
    );
    for (const outside of ["/other/a.ts", "/work", "../a.ts", "a/../../b.ts", " "]) {
      expect(normalizeLearnWorkspaceRelativePath(outside, "/work"), outside).toBeNull();
    }
  });

  it("matches Mod+S without Alt, in either case", () => {
    const key = (init: Partial<Parameters<typeof isLearnSaveShortcut>[0]>) =>
      isLearnSaveShortcut({ altKey: false, ctrlKey: false, metaKey: false, key: "s", ...init });
    expect(key({ ctrlKey: true })).toBe(true);
    expect(key({ metaKey: true, key: "S" })).toBe(true);
    expect(key({})).toBe(false);
    expect(key({ ctrlKey: true, altKey: true })).toBe(false);
    expect(key({ ctrlKey: true, key: "d" })).toBe(false);
  });
});
