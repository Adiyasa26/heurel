import { ThreadId } from "@heurel/contracts";
import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@heurel/contracts/learn";
import { resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnBreadcrumb,
  buildLearnSelectionAnchor,
  buildLearnTreeDisplayRows,
  clampLearnSplitRatio,
  closeLearnThreadTab,
  countTreePendingItems,
  findAdjacentLearnNodes,
  isLearnNodeAssistedAwaitingTwinRep,
  isLearnSaveShortcut,
  isLiveLearnDraftTab,
  type LearnThreadTab,
  learnPathBasename,
  learnThreadTabKey,
  nextLearnHintKindLabel,
  nodeDirectionForShortcutKey,
  normalizeLearnWorkspaceRelativePath,
  parseLearnNodeHref,
  pickInitialLearnNodeSlug,
  promoteLearnThreadTabs,
  resolveLearnEditorFilePath,
  resolveLearnThreadTabs,
  isSameLearnWorkspaceRoot,
  resolveLearnWorkspaceProject,
  sameLearnThreadTab,
  selectRecentLearnWorkspaceThreads,
  summarizeLearnTreeProgress,
  zoomLevelForShortcutKey,
} from "./learnPane.logic";
import { DraftId } from "~/composerDraftStore";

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

  it("orders rows by routeStep in Route Mode and groups flat prerequisites-only DAGs by tier", () => {
    const dagNodes: ReadonlyArray<LearnTreeNodeSummary> = [
      {
        slug: "capstone",
        title: "Capstone",
        childrenSlugs: [],
        prerequisites: ["modeling", "uv"],
        role: "capstone",
        status: "locked",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "shortcuts",
        title: "Shortcuts Side Quest",
        childrenSlugs: [],
        prerequisites: ["basics"],
        role: "side",
        status: "active",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "modeling",
        title: "Modeling",
        childrenSlugs: [],
        prerequisites: ["basics"],
        role: "core",
        status: "active",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "uv",
        title: "UV Unwrap",
        childrenSlugs: [],
        prerequisites: ["basics"],
        role: "core",
        status: "active",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "basics",
        title: "Basics",
        childrenSlugs: [],
        role: "core",
        status: "owned",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "bonus-pack",
        title: "Multi-Prereq Side",
        childrenSlugs: [],
        prerequisites: ["modeling", "uv"],
        role: "side",
        status: "locked",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
    ];

    const routeRows = buildLearnTreeDisplayRows(dagNodes, null, {
      routeSlugs: ["basics", "modeling", "capstone", "missing"],
    });
    expect(routeRows.map((row) => [row.node.slug, row.depth, row.routeStep])).toEqual([
      ["basics", 0, 1],
      ["modeling", 0, 2],
      ["capstone", 0, 3],
    ]);

    const dagRows = buildLearnTreeDisplayRows(dagNodes, null);
    expect(dagRows.map((row) => [row.node.slug, row.depth])).toEqual([
      ["basics", 0],
      ["shortcuts", 1],
      ["modeling", 0],
      ["uv", 0],
      ["capstone", 0],
      ["bonus-pack", 0],
    ]);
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

    // Planned nodes have no lesson to land on; a followed route orders the steps on it.
    const planned = SAMPLE_NODES.map((node) =>
      node.slug === "tagged-errors" ? { ...node, readiness: "planned" as const } : node,
    );
    expect(slugs(findAdjacentLearnNodes(planned, null, "discriminated-unions"))).toEqual([
      "type-narrowing",
      "exhaustiveness",
    ]);
    const route = ["exhaustiveness", "tagged-errors", "type-narrowing"];
    expect(slugs(findAdjacentLearnNodes(planned, null, "exhaustiveness", route))).toEqual([
      null,
      "type-narrowing",
    ]);
    // Off the route, the tree order applies.
    expect(slugs(findAdjacentLearnNodes(planned, null, "discriminated-unions", route))).toEqual([
      "type-narrowing",
      "exhaustiveness",
    ]);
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

  it("anchors a page selection to the same copy in the Markdown, or to none", () => {
    /** Selects the copy of `text` numbered `copy` on the page and returns what an edit would replace. */
    const edited = (material: string, page: string, text: string, copy = 0) => {
      let start = page.indexOf(text);
      for (let seen = 0; seen < copy; seen += 1) start = page.indexOf(text, start + 1);
      const anchor = buildLearnSelectionAnchor(material, {
        text: page,
        start,
        end: start + text.length,
        headingPath: "Tuples",
      });
      if (anchor === null) return null;
      expect(anchor.headingPath).toBe("Tuples");
      const range = resolveLearnSelectionAnchor(material, anchor)!;
      expect(range).toEqual({ start: anchor.start, end: anchor.end });
      return material.slice(0, range.start) + "@" + material.slice(range.end);
    };

    // Formatting around, and an address that repeats the word.
    const link = "A tuple.\n\nThe **first** tuple. See [a tuple](https://x.dev/tuple_(js)).\n";
    const linkPage = "A tuple.\nThe first tuple. See a tuple.\n";
    expect(edited(link, linkPage, "tuple", 1)).toBe(link.replace("** tuple", "** @"));
    expect(edited(link, linkPage, "a tuple")).toBe(link.replace("[a tuple]", "[@]"));
    expect(edited(link, linkPage, "See a tuple")).toBe("A tuple.\n\nThe **first** tuple. @.\n");
    // Marks the page does show are text, not formatting.
    expect(edited("Set `max_size` to 2 * 3.\n", "Set max_size to 2 * 3.\n", "max_size")).toBe(
      "Set `@` to 2 * 3.\n",
    );
    // Formatting inside, while a heading holds the only plain copy.
    const code = "## Narrowing with typeof\n\nNarrowing with `typeof` is safe.\n";
    const codePage = "Narrowing with typeof\nNarrowing with typeof is safe.\n";
    expect(edited(code, codePage, "Narrowing with typeof", 1)).toBe(
      "## Narrowing with typeof\n\n@ is safe.\n",
    );
    // Same surroundings, far apart in the Markdown only.
    const far =
      "Run npm test now.\n\n[docs](https://x.dev/" + "a".repeat(200) + ")\n\nRun npm test now.\n";
    const farPage = "Run npm test now.\ndocs\nRun npm test now.\n";
    expect(edited(far, farPage, "npm test", 1)).toBe(far.slice(0, -14) + "@ now.\n");
    // Fences and table rules are not on the page.
    const fence =
      "~~~ts title=total\nlet total = 1;\n~~~\n\n| total | n |\n| --- | --- |\n\n- Now add total\n";
    const fencePage = "let total = 1;\ntotal\nn\nNow add total\n";
    expect(edited(fence, fencePage, "total", 1)).toBe(fence.replace("| total", "| @"));
    expect(edited(fence, fencePage, "total", 2)).toBe(fence.replace("add total", "add @"));
    const twice = "Intro.\n\n~~~total\nGo total on.\n~~~\n\n> - Go total on.\n";
    expect(edited(twice, "Intro.\nGo total on.\nGo total on.\n", "total", 1)).toBe(
      twice.replace("> - Go total", "> - Go @"),
    );
    // The page does not show one copy and the surroundings are the same: no guess.
    expect(edited("Go on.\n\nGo on.\n\nGo on.\n", "Go on.\nGo on.\n", "Go", 1)).toBeNull();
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
        { status: "assisted", hasCheck: true },
        { status: "active", hasCheck: true },
        { status: "stub", hasCheck: false },
        { status: "owned", hasCheck: false },
      ]),
    ).toEqual({ ownedCount: 2, verifiedCount: 2, totalCheckableCount: 5, progressPercent: 40 });
    expect(summarizeLearnTreeProgress([{ status: "stub", hasCheck: false }])).toEqual({
      ownedCount: 0,
      verifiedCount: 0,
      totalCheckableCount: 0,
      progressPercent: 0,
    });
  });

  it("picks the URL workspace, then the URL or primary environment, then any project", () => {
    const projects = [
      { environmentId: "env-remote", workspaceRoot: "/repo" },
      { environmentId: "env-local", workspaceRoot: "/repo" },
      { environmentId: "env-local", workspaceRoot: "/other" },
    ];
    expect({
      exact: resolveLearnWorkspaceProject(projects, { env: "env-local", workspace: "/repo" }, null),
      anyEnvironment: resolveLearnWorkspaceProject(projects, { workspace: "/other" }, null),
      primary: resolveLearnWorkspaceProject(projects, {}, "env-local"),
      urlEnvironment: resolveLearnWorkspaceProject(projects, { env: "env-remote" }, "env-local"),
      unknownEnvironment: resolveLearnWorkspaceProject(projects, { env: "env-gone" }, "env-local"),
      first: resolveLearnWorkspaceProject(projects, {}, null),
      unmatchedWorkspace: resolveLearnWorkspaceProject(projects, { workspace: "/missing" }, null),
      none: resolveLearnWorkspaceProject([], {}, "env-local"),
    }).toEqual({
      exact: projects[1],
      anyEnvironment: projects[2],
      primary: projects[1],
      urlEnvironment: projects[0],
      unknownEnvironment: null,
      first: projects[0],
      unmatchedWorkspace: null,
      none: null,
    });
  });

  it("matches a Windows workspace across slash styles and drive-letter case", () => {
    const projects = [
      { environmentId: "env-local", workspaceRoot: "D:\\Code\\other" },
      { environmentId: "env-local", workspaceRoot: "D:\\Code\\Rust-Course" },
    ];
    expect(
      resolveLearnWorkspaceProject(
        projects,
        { env: "env-local", workspace: "d:/code/rust-course/" },
        null,
      ),
    ).toBe(projects[1]);
    expect(isSameLearnWorkspaceRoot("D:\\Code\\Rust-Course", "d:/code/rust-course")).toBe(true);
    expect(isSameLearnWorkspaceRoot("/home/me/Repo", "/home/me/repo")).toBe(false);
    expect(isSameLearnWorkspaceRoot("/repo/", "/repo")).toBe(true);
    expect(isSameLearnWorkspaceRoot(null, "/repo")).toBe(false);
    expect(isSameLearnWorkspaceRoot(null, null)).toBe(true);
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

const thread = (id: string): LearnThreadTab => ({ kind: "thread", threadId: ThreadId.make(id) });
const draft = (id: string): LearnThreadTab => ({ kind: "draft", draftId: DraftId.make(id) });

describe("learnThreadTabKey", () => {
  it("keeps threads and drafts with the same id apart", () => {
    expect(learnThreadTabKey(thread("a"))).toBe("a");
    expect(learnThreadTabKey(draft("a"))).toBe("draft:a");
    expect(sameLearnThreadTab(thread("a"), draft("a"))).toBe(false);
    expect(sameLearnThreadTab(draft("a"), draft("a"))).toBe(true);
    expect(sameLearnThreadTab(null, null)).toBe(true);
    expect(sameLearnThreadTab(thread("a"), null)).toBe(false);
  });
});

describe("resolveLearnThreadTabs", () => {
  const live = (tab: LearnThreadTab) => learnThreadTabKey(tab) !== "deleted";

  it("adds the chat on screen once and drops dead tabs", () => {
    expect(resolveLearnThreadTabs([thread("a"), thread("deleted")], thread("b"), live)).toEqual([
      thread("a"),
      thread("b"),
    ]);
    expect(resolveLearnThreadTabs([thread("a"), thread("b")], thread("a"), live)).toEqual([
      thread("a"),
      thread("b"),
    ]);
    expect(resolveLearnThreadTabs([thread("a")], null, live)).toEqual([thread("a")]);
  });

  it("shows a draft on screen beside the stored threads", () => {
    expect(resolveLearnThreadTabs([thread("a")], draft("d"), live)).toEqual([
      thread("a"),
      draft("d"),
    ]);
    expect(resolveLearnThreadTabs([draft("d"), thread("a")], draft("d"), live)).toEqual([
      draft("d"),
      thread("a"),
    ]);
  });
});

describe("closeLearnThreadTab", () => {
  it("falls back to the next tab, then the previous one, then none", () => {
    expect(closeLearnThreadTab([thread("a"), draft("b"), thread("c")], draft("b"))).toEqual({
      tabs: [thread("a"), thread("c")],
      neighbor: thread("c"),
    });
    expect(closeLearnThreadTab([thread("a"), thread("b")], thread("b"))).toEqual({
      tabs: [thread("a")],
      neighbor: thread("a"),
    });
    expect(closeLearnThreadTab([draft("a")], draft("a"))).toEqual({ tabs: [], neighbor: null });
    expect(closeLearnThreadTab([thread("a")], draft("a"))).toEqual({
      tabs: [thread("a")],
      neighbor: null,
    });
  });
});

describe("promoteLearnThreadTabs", () => {
  it("turns a sent draft's tab into its thread's in place", () => {
    expect(
      promoteLearnThreadTabs(
        [thread("a"), draft("d"), thread("b")],
        DraftId.make("d"),
        ThreadId.make("t"),
      ),
    ).toEqual([thread("a"), thread("t"), thread("b")]);
  });

  it("keeps one tab when the thread was already open", () => {
    expect(
      promoteLearnThreadTabs([thread("t"), draft("d")], DraftId.make("d"), ThreadId.make("t")),
    ).toEqual([thread("t")]);
  });

  it("leaves tabs alone when the draft is not open", () => {
    const tabs = [thread("a")];
    expect(promoteLearnThreadTabs(tabs, DraftId.make("d"), ThreadId.make("t"))).toEqual(tabs);
  });
});

describe("isLiveLearnDraftTab", () => {
  const input = { session: {}, hasUserContent: false, hasTerminal: false, active: false };

  it("keeps a draft that is on screen, sending, or holding work", () => {
    expect(isLiveLearnDraftTab(input)).toBe(false);
    expect(isLiveLearnDraftTab({ ...input, active: true })).toBe(true);
    expect(isLiveLearnDraftTab({ ...input, hasUserContent: true })).toBe(true);
    expect(isLiveLearnDraftTab({ ...input, hasTerminal: true })).toBe(true);
    expect(isLiveLearnDraftTab({ ...input, session: { promotedTo: {} } })).toBe(true);
  });

  it("drops a draft that was sent or discarded", () => {
    expect(
      isLiveLearnDraftTab({ ...input, session: null, active: true, hasUserContent: true }),
    ).toBe(false);
  });
});
