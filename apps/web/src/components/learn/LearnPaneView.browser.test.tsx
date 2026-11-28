import type {
  LearnNodeDocument,
  LearnPatchRecord,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { LearnTreeViewState } from "../../learnStudioStore";
import { createLearnHostBridge, type LearnHostBridgeWindow } from "../../lib/learnHostBridge";
import type { LearnPermissions, LearnRpcClient } from "../../rpc/learn";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { LearnPaneView } from "./LearnPaneView";

const FULL_PERMISSIONS: LearnPermissions = {
  canProposePatch: true,
  canResolvePatch: true,
  canRequestHint: true,
  canRunCheck: true,
  canInitStarterCourse: true,
};

function makeTree(): LearnTreeSnapshot {
  return {
    courseId: "ts-starter",
    title: "TypeScript Starter",
    workspaceRoot: "/workspace/ts-starter",
    courseDir: "/workspace/ts-starter/course",
    activeNodeSlug: "type-narrowing",
    nodes: [
      {
        slug: "type-narrowing",
        title: "Type Narrowing",
        childrenSlugs: ["exhaustiveness"],
        status: "active",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 1,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "exhaustiveness",
        title: "Exhaustiveness",
        parentSlug: "type-narrowing",
        childrenSlugs: [],
        status: "locked",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
    ],
    updatedAt: "2026-11-28T00:00:00.000Z",
  };
}

function makeNarrowingNode(overrides: Partial<LearnNodeDocument> = {}): LearnNodeDocument {
  const pendingPatch: LearnPatchRecord = {
    id: "patch-1",
    courseId: "ts-starter",
    nodeSlug: "type-narrowing",
    op: { op: "answer", explanation: "Use `typeof` or discriminant properties." },
    anchor: {
      text: "control flow",
      start: 20,
      end: 32,
      prefix: "narrows via ",
      suffix: " analysis.",
    },
    status: "pending",
    summary: "Clarify narrowing mechanism",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
  };
  return {
    courseId: "ts-starter",
    slug: "type-narrowing",
    title: "Type Narrowing",
    childrenSlugs: ["exhaustiveness"],
    status: "active",
    hasCheck: true,
    zoomContent: {
      material:
        "# Type Narrowing\n\nTypeScript narrows via control flow analysis.\n\nNext: [Exhaustiveness](#learn/exhaustiveness)\n",
      sheet: "- Narrow unions using `typeof`, `in`, or tagged fields.",
      cue: "Narrow before reading variant fields.",
    },
    baseMaterial: "# Type Narrowing\n\nTypeScript narrows via control flow analysis.\n",
    activePatches: [],
    pendingProposals: [pendingPatch],
    orphanedPatches: [],
    checkSpec: { command: "pnpm test narrowing" },
    hintLevel: 0,
    hints: [],
    ...overrides,
  };
}

function makeExhaustivenessNode(): LearnNodeDocument {
  return {
    courseId: "ts-starter",
    slug: "exhaustiveness",
    title: "Exhaustiveness",
    parentSlug: "type-narrowing",
    childrenSlugs: [],
    status: "locked",
    hasCheck: true,
    zoomContent: {
      material: "# Exhaustiveness\n\nAssign unhandled cases to `never`.\n",
      sheet: "- Bind default branch to `never`.",
      cue: "Use `never` to catch missing branches.",
    },
    baseMaterial: "# Exhaustiveness\n\nAssign unhandled cases to `never`.\n",
    activePatches: [],
    pendingProposals: [],
    orphanedPatches: [],
    checkSpec: { command: "pnpm test exhaustiveness" },
    hintLevel: 0,
    hints: [],
  };
}

function createFakeClient(initial: {
  tree?: LearnTreeSnapshot | null;
  nodes?: Record<string, LearnNodeDocument>;
}): LearnRpcClient {
  let currentTree = initial.tree ?? null;
  const nodes = new Map(Object.entries(initial.nodes ?? {}));

  return {
    getTree: vi.fn(async () => {
      if (!currentTree) {
        return { ok: false as const, code: "not_found" as const, message: "Course not found" };
      }
      return { ok: true as const, data: currentTree };
    }),
    readNode: vi.fn(async ({ nodeSlug }) => {
      const doc = nodes.get(nodeSlug);
      if (!doc) {
        return { ok: false as const, code: "not_found" as const, message: "Node not found" };
      }
      return { ok: true as const, data: doc };
    }),
    proposePatch: vi.fn(async ({ courseId, nodeSlug, op, anchor, summary }) => {
      const record: LearnPatchRecord = {
        id: `patch-${Date.now()}`,
        courseId: courseId ?? "ts-starter",
        nodeSlug,
        op,
        ...(anchor ? { anchor } : {}),
        status: "pending",
        summary,
        createdAt: "2026-11-28T00:00:00.000Z",
        updatedAt: "2026-11-28T00:00:00.000Z",
      };
      const existing = nodes.get(nodeSlug);
      if (existing) {
        nodes.set(nodeSlug, {
          ...existing,
          pendingProposals: [...existing.pendingProposals, record],
        });
      }
      return { ok: true as const, data: record };
    }),
    resolvePatch: vi.fn(async ({ patchId, action }) => {
      const doc = nodes.get("type-narrowing")!;
      if (action === "accept") {
        const target = doc.pendingProposals.find((p) => p.id === patchId)!;
        const accepted: LearnPatchRecord = { ...target, status: "accepted" };
        const updated: LearnNodeDocument = {
          ...doc,
          pendingProposals: doc.pendingProposals.filter((p) => p.id !== patchId),
          activePatches: [...doc.activePatches, accepted],
        };
        nodes.set(doc.slug, updated);
        return { ok: true as const, data: updated };
      }
      if (action === "revert") {
        const updated: LearnNodeDocument = {
          ...doc,
          activePatches: doc.activePatches.filter((p) => p.id !== patchId),
        };
        nodes.set(doc.slug, updated);
        return { ok: true as const, data: updated };
      }
      const updated: LearnNodeDocument = {
        ...doc,
        pendingProposals: doc.pendingProposals.filter((p) => p.id !== patchId),
        orphanedPatches: doc.orphanedPatches.filter((p) => p.id !== patchId),
      };
      nodes.set(doc.slug, updated);
      return { ok: true as const, data: updated };
    }),
    requestHint: vi.fn(async ({ nodeSlug }) => {
      const doc = nodes.get(nodeSlug)!;
      const nextLevel = Math.min(4, doc.hintLevel + 1) as LearnNodeDocument["hintLevel"];
      const kinds = ["nudge", "concept", "fragment", "reveal"] as const;
      const step = {
        level: nextLevel as 1 | 2 | 3 | 4,
        kind: kinds[nextLevel - 1]!,
        text: `Hint text for rung ${nextLevel}`,
        marksAssisted: nextLevel >= 3,
      };
      const updated: LearnNodeDocument = {
        ...doc,
        hintLevel: nextLevel,
        hints: [...doc.hints, step],
        status: nextLevel >= 3 ? "assisted" : doc.status,
        twinRep:
          nextLevel >= 3
            ? {
                id: "twin-1",
                nodeSlug,
                conceptTag: "discriminant-check",
                prompt: "Redo narrowing on a new Result union without hints.",
                status: "pending",
                createdAt: "2026-11-28T00:00:00.000Z",
              }
            : doc.twinRep,
      };
      nodes.set(nodeSlug, updated);
      return { ok: true as const, data: updated };
    }),
    runCheck: vi.fn(async ({ nodeSlug }) => {
      const slug = nodeSlug ?? "type-narrowing";
      const doc = nodes.get(slug)!;
      const updated: LearnNodeDocument = {
        ...doc,
        lastCheck: {
          passed: false,
          exitCode: 1,
          output: "FAIL narrowing.test.ts: expected never check",
          truncated: false,
          reasonCode: "exit_nonzero",
          misconceptionTag: "missing-exhaustiveness",
          feedback: "Handle the remaining union variant or assert `never`.",
          usedDirenv: false,
          ranAt: "2026-11-28T00:00:00.000Z",
        },
      };
      nodes.set(slug, updated);
      return { ok: true as const, data: updated };
    }),
    initStarterCourse: vi.fn(async () => {
      currentTree = makeTree();
      nodes.set("type-narrowing", makeNarrowingNode());
      nodes.set("exhaustiveness", makeExhaustivenessNode());
      return { ok: true as const, data: currentTree };
    }),
  };
}

describe("LearnPaneView", () => {
  it("shows empty starter onboarding and initializes the TypeScript starter course", async () => {
    const client = createFakeClient({ tree: null });
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
        />
      </SharedTooltipProvider>,
    );

    const createButton = screen.getByRole("button", { name: "Create TypeScript Starter Course" });
    await expect.element(createButton).toBeVisible();
    await userEvent.click(createButton);

    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    expect(client.initStarterCourse).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/ts-starter",
    });
  });

  it("switches zoom levels, intercepts #learn/<slug> links, and supports hoist + Exit zoom", async () => {
    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": makeNarrowingNode(),
        exhaustiveness: makeExhaustivenessNode(),
      },
    });
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
        />
      </SharedTooltipProvider>,
    );

    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();

    // Switch zoom modes: Sheet and Cue.
    await userEvent.click(screen.getByRole("button", { name: "Sheet zoom (2)" }));
    await expect.element(screen.getByText(/Narrow unions using/)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Cue zoom (3)" }));
    await expect.element(screen.getByText("Narrow before reading variant fields.")).toBeVisible();

    // Return to Material via keyboard shortcut `1`.
    await userEvent.keyboard("1");
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();

    // Intercept in-material `#learn/exhaustiveness` link.
    await userEvent.click(screen.getByRole("link", { name: "Exhaustiveness" }));
    await expect.element(screen.getByText(/Assign unhandled cases to/)).toBeVisible();

    // Open Living Tree drawer if collapsed on narrow viewports, hoist into branch, and Exit zoom.
    const showTreeButton = screen.getByRole("button", { name: "Show Living Tree" });
    if (showTreeButton.query()) {
      await userEvent.click(showTreeButton);
    }
    const hoistButton = screen.getByRole("button", { name: "Zoom into Type Narrowing" });
    await userEvent.click(hoistButton);
    const exitZoomButton = screen.getByRole("button", { name: "Exit zoom" }).first();
    await expect.element(exitZoomButton).toBeVisible();
    await userEvent.click(exitZoomButton);
    await expect.element(screen.getByRole("button", { name: "Exit zoom" })).not.toBeInTheDocument();
  });

  it("hands the tree to its host: hides the in-pane tree, follows the host's node, and reports snapshots", async () => {
    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": makeNarrowingNode(),
        exhaustiveness: makeExhaustivenessNode(),
      },
    });
    const snapshots: LearnTreeViewState[] = [];
    const onNodeChange = vi.fn();
    const view = (externalActiveSlug: string | null) => (
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
          hideTreeSidebar
          externalActiveSlug={externalActiveSlug}
          hoistSlug={null}
          onNodeChange={onNodeChange}
          onTreeSnapshotChange={(snapshot) => snapshots.push(snapshot)}
        />
      </SharedTooltipProvider>
    );
    await using screen = await render(view(null));

    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    expect(screen.getByLabelText("Living Tree navigation").query()).toBeNull();
    expect(screen.getByRole("button", { name: "Show Living Tree" }).query()).toBeNull();
    expect(screen.getByRole("button", { name: "Hide Living Tree" }).query()).toBeNull();
    expect(snapshots[0]).toMatchObject({ tree: null, loadingTree: true });
    expect(snapshots.at(-1)).toMatchObject({
      tree: { courseId: "ts-starter" },
      activeSlug: "type-narrowing",
      loadingTree: false,
      courseMissing: false,
    });
    expect(onNodeChange).toHaveBeenLastCalledWith("type-narrowing");

    await screen.rerender(view("exhaustiveness"));
    await expect.element(screen.getByText(/Assign unhandled cases to/)).toBeVisible();
    expect(client.getTree).toHaveBeenCalledTimes(1);
  });

  it("drives the single Hint ladder to Assisted + Twin Rep, accepts/reverts proposals, and shows check feedback", async () => {
    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": makeNarrowingNode(),
        exhaustiveness: makeExhaustivenessNode(),
      },
    });
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
        />
      </SharedTooltipProvider>,
    );

    // Accept pending proposal, then open Accepted overlay patches and Revert it.
    await expect.element(screen.getByText("Clarify narrowing mechanism")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    await expect
      .element(screen.getByRole("button", { name: /Accepted overlay patches \(1\)/ }))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Accepted overlay patches \(1\)/ }));
    await userEvent.click(screen.getByRole("button", { name: "Revert" }));
    expect(client.resolvePatch).toHaveBeenCalledWith(
      expect.objectContaining({ patchId: "patch-1", action: "revert" }),
    );

    // Hint ladder rungs 1 -> 2 -> 3 triggers Assisted · Twin Rep required.
    await userEvent.click(screen.getByRole("button", { name: "Hint (0/4)" }));
    await expect.element(screen.getByText("Hint text for rung 1")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Hint (1/4)" }));
    await userEvent.click(screen.getByRole("button", { name: "Hint (2/4)" }));
    await expect.element(screen.getByText("Assisted · Twin Rep required")).toBeVisible();
    await expect
      .element(screen.getByText("Redo narrowing on a new Result union without hints."))
      .toBeVisible();

    // Run check shows misconception callout and output tail.
    await userEvent.click(screen.getByRole("button", { name: "Run Check" }));
    await expect.element(screen.getByText("missing-exhaustiveness")).toBeVisible();
    await expect
      .element(screen.getByText("Handle the remaining union variant or assert `never`."))
      .toBeVisible();
    await expect
      .element(screen.getByText("FAIL narrowing.test.ts: expected never check"))
      .toBeVisible();
  });

  it("auto-runs check on host:fileSaved when bridged and respects narrow permissions", async () => {
    const listeners = new Set<(event: MessageEvent<unknown>) => void>();
    const parentWindow = { postMessage: vi.fn() };
    const fakeWin: LearnHostBridgeWindow = {
      parent: parentWindow,
      addEventListener: (_t, fn) => listeners.add(fn),
      removeEventListener: (_t, fn) => listeners.delete(fn),
    };
    const bridge = createLearnHostBridge({
      targetWindow: fakeWin,
      referrer: "vscode-webview://panel-1/",
    });
    for (const fn of listeners) {
      fn({
        origin: "vscode-webview://panel-1",
        source: parentWindow,
        data: {
          type: "host:hello",
          protocolVersion: 1,
          hostKind: "vscode",
          workspaceRoot: "/workspace/ts-starter",
        },
      } as unknown as MessageEvent<unknown>);
    }

    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": makeNarrowingNode(),
      },
    });

    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
          hostBridge={bridge}
          hostBridgeState={bridge.getState()}
        />
      </SharedTooltipProvider>,
    );

    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();

    for (const fn of listeners) {
      fn({
        origin: "vscode-webview://panel-1",
        source: parentWindow,
        data: { type: "host:fileSaved", filePath: "exercises/narrowing.ts" },
      } as unknown as MessageEvent<unknown>);
    }

    await vi.waitFor(() => {
      expect(client.runCheck).toHaveBeenCalledWith({
        workspaceRoot: "/workspace/ts-starter",
        courseId: "ts-starter",
        filePath: "exercises/narrowing.ts",
      });
    });

    bridge.dispose();

    // Narrow permissions disable Run Check and Hint cleanly.
    await screen.rerender(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={{
            canProposePatch: false,
            canResolvePatch: false,
            canRequestHint: false,
            canRunCheck: false,
            canInitStarterCourse: false,
          }}
        />
      </SharedTooltipProvider>,
    );
    await expect.element(screen.getByRole("button", { name: "Run Check" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: /Hint \(/ })).toBeDisabled();
  });
});
