import { EnvironmentId, ProjectId, type ThreadId } from "@heurel/contracts/baseSchemas";
import type { KnownComposerContextRecord } from "@heurel/contracts/composerContext";
import type {
  LearnNodeDocument,
  LearnPatchRecord,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import type { LearnTreeViewState } from "../../learnStudioStore";
import { desktopLearnOverlay } from "../../lib/desktopLearnOverlay";
import { createLearnHostBridge, type LearnHostBridgeWindow } from "../../lib/learnHostBridge";
import type { LearnPermissions, LearnRpcClient } from "../../rpc/learn";
import type { FileSaveTarget } from "../files/fileSaveSessions";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import {
  clearLearnQuickHelp,
  readLocalLearnQuickHelp,
  setLearnQuickHelp,
} from "./learnQuickHelpStore";

const flushFileSaveSession = vi.hoisted(() =>
  vi.fn<(target: FileSaveTarget) => Promise<boolean>>(async () => true),
);
vi.mock(import("../files/fileSaveSessions"), async (original) => ({
  ...(await original()),
  flushFileSaveSession,
}));
// The real editor reads and writes over the environment; these tests cover what the pane shows.
vi.mock(import("./LearnExerciseEditor"), () => ({
  LearnExerciseEditor: (props) => (
    <section aria-label="Exercise editor">
      <output aria-label="Editor file">{props.relativePath}</output>
      <output aria-label="Reveal line">{props.revealLine ?? ""}</output>
      {props.exercisePath !== props.relativePath && props.onOpenExerciseFile ? (
        <button type="button" onClick={props.onOpenExerciseFile}>
          Back to exercise
        </button>
      ) : null}
      <button type="button" onClick={props.onSaveAndCheck}>
        Save & Check
      </button>
      <button type="button" onClick={props.onClose}>
        Close editor
      </button>
    </section>
  ),
}));

// The tutor drives real threads; these tests cover what the lesson sends it and shows.
const tutor = vi.hoisted(() => ({
  sendToTutor: vi.fn<
    (request: {
      readonly prompt: string;
      readonly titleSeed: string;
      readonly forceNewThread?: boolean;
      readonly learnContext?: KnownComposerContextRecord | null;
    }) => Promise<ThreadId | null>
  >(async () => null),
  startNewTutorThread: vi.fn(async (): Promise<ThreadId | null> => null),
  selectTutorThread: vi.fn(),
  startTutorThreadIn: vi.fn(
    async (
      _target: { readonly projectId: ProjectId; readonly workspaceRoot: string },
      _request: {
        readonly prompt: string;
        readonly titleSeed: string;
        readonly learnContext?: KnownComposerContextRecord | null | undefined;
      },
    ): Promise<ThreadId | null> => null,
  ),
}));
const courseFolder = vi.hoisted(() => ({
  open: vi.fn(
    async (
      _environmentId: EnvironmentId,
      _name: string,
    ): Promise<{ readonly projectId: ProjectId; readonly workspaceRoot: string } | null> => null,
  ),
}));
vi.mock(import("./useLearnCourseFolder"), () => ({
  useLearnCourseFolder: () => courseFolder.open,
}));
vi.mock(import("./useLearnTutor"), () => ({
  readTutorExplicitModelSelection: () => undefined,
  useLearnTutor: (input) => ({
    canUseTutor: input.environmentId !== null,
    activeTutorThreadId: null,
    recentProjectThreads: [],
    busy: false,
    error: null,
    clearError: () => {},
    isLiveThread: () => true,
    selectTutorThread: tutor.selectTutorThread,
    startNewTutorThread: tutor.startNewTutorThread,
    startFreshTutorThread: async () => null,
    sendToTutor: tutor.sendToTutor,
    canStartTutorElsewhere: input.environmentId !== null,
    startTutorThreadIn: tutor.startTutorThreadIn,
  }),
  useLearnTutorRotationReason: () => null,
}));
vi.mock(import("./LearnTutorPane"), () => ({
  LearnTutorPane: (props) => (
    <section aria-label="Tutor pane" data-side-chat-pane="learn-tutor">
      <button type="button">Tutor composer</button>
      {props.onGenerateCourse ? (
        <button type="button" onClick={props.onGenerateCourse}>
          Generate a course
        </button>
      ) : null}
      <button type="button" onClick={props.onTutorTurnSettled}>
        Settle tutor turn
      </button>
      {props.onOpenWorkspaceFile ? (
        <button type="button" onClick={() => props.onOpenWorkspaceFile?.("exercises/notes.md", 4)}>
          Tutor reply file link
        </button>
      ) : null}
      <button type="button" onClick={props.onClose}>
        Close tutor
      </button>
    </section>
  ),
  useLearnTutorTurnSettled: () => {},
}));

import { isEditableEventTarget } from "./learnPane.logic";
import { LearnPaneView } from "./LearnPaneView";
import { LearnMaterialCanvas } from "./LearnMaterialCanvas";
import { LearnSources } from "./LearnSourceLink";

const STUDIO_ENVIRONMENT = EnvironmentId.make("learn-studio");
const EXERCISE_PATH = "exercises/type-narrowing.ts";

const FULL_PERMISSIONS: LearnPermissions = {
  canProposePatch: true,
  canResolvePatch: true,
  canRequestHint: true,
  canStartTwinRep: true,
  canRunCheck: true,
  canVerifyObservation: true,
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
    hasCheck: false,
    previewOnly: true,
    teaser: "Can TypeScript spot a missing branch?",
    blockingPrerequisites: [
      {
        slug: "type-narrowing",
        title: "Type Narrowing",
        kind: "quiz",
        cognitiveType: "concept",
        canUnlockByQuiz: true,
      },
    ],
    canUnlockByCheck: true,
    zoomContent: { material: "", sheet: "", cue: "Can TypeScript spot a missing branch?" },
    baseMaterial: "",
    activePatches: [],
    pendingProposals: [],
    orphanedPatches: [],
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
    verifyObservation: vi.fn(async () => ({
      ok: true as const,
      data: { verdict: "inconclusive" as const },
    })),
    startTwinRep: vi.fn(async ({ nodeSlug }) => {
      const doc = nodes.get(nodeSlug)!;
      const updated: LearnNodeDocument = {
        ...doc,
        ...(doc.twinRep === undefined
          ? {}
          : { twinRep: { ...doc.twinRep, startedAt: "2026-11-28T00:10:00.000Z" } }),
      };
      nodes.set(nodeSlug, updated);
      return { ok: true as const, data: updated };
    }),
  };
}

vi.mock(import("../../rpc/learn"), async (original) => ({
  ...(await original()),
  planLearnIntake: vi.fn(async () => ({
    offerWarmup: true,
    proposal: {
      summary: "Build something",
      capstone: "Complete the project",
      level: "Beginner",
      pace: "Weekly",
      approach: "Practice",
      modules: ["First lesson"],
    },
    title: "Linear Functions",
    questions: [],
    activity: { title: "Change the slope", description: "Move a point." },
  })),
}));

describe("LearnPaneView", () => {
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
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();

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
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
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
    await expect.element(screen.getByText("Assisted · a solo lap makes it Mastered")).toBeVisible();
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
    // Rep 1 has not passed yet, so there is nothing to start.
    expect(screen.getByRole("button", { name: "Start solo lap" }).query()).toBeNull();
  });

  it("offers Start Twin Rep only after Rep 1 passes, then shows Rep 2 in progress", async () => {
    const twinRep = {
      id: "twin-1",
      nodeSlug: "type-narrowing",
      conceptTag: "discriminant-check",
      prompt: "Redo narrowing on a new Result union without hints.",
      status: "pending" as const,
      createdAt: "2026-11-28T00:00:00.000Z",
      assistedPassAt: "2026-11-28T00:05:00.000Z",
    };
    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": {
          ...makeNarrowingNode(),
          status: "assisted",
          hintLevel: 3,
          twinRep,
        },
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

    const start = screen.getByRole("button", { name: "Start solo lap" });
    await expect.element(start).toBeEnabled();
    await userEvent.click(start);
    expect(client.startTwinRep).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: "ts-starter", nodeSlug: "type-narrowing" }),
    );
    await expect
      .element(screen.getByText("Solo lap running · redo it from memory, then Check"))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Start solo lap" }).query()).toBeNull();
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
            canStartTwinRep: false,
            canRunCheck: false,
            canVerifyObservation: false,
          }}
        />
      </SharedTooltipProvider>,
    );
    await expect.element(screen.getByRole("button", { name: "Run Check" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: /Hint \(/ })).toBeDisabled();
  });
  it("keeps Check off for a tutor-graded step without a tutor, and stays quiet when a save lands on one", async () => {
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
    const post = (data: unknown) => {
      for (const fn of listeners) {
        fn({
          origin: "vscode-webview://panel-1",
          source: parentWindow,
          data,
        } as unknown as MessageEvent<unknown>);
      }
    };
    post({
      type: "host:hello",
      protocolVersion: 1,
      hostKind: "vscode",
      workspaceRoot: "/workspace/ts-starter",
    });
    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": makeNarrowingNode({ checkSpec: undefined, verifierKind: "visual-uia" }),
      },
    });
    const observationMessage =
      "Node type-narrowing is checked by observation, not a command: snap the target window.";
    vi.mocked(client.runCheck).mockResolvedValue({
      ok: false,
      code: "invalid_request",
      message: observationMessage,
    });
    const view = (
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
          hostBridge={bridge}
          hostBridgeState={bridge.getState()}
        />
      </SharedTooltipProvider>
    );
    await using screen = await render(view);
    using _dispose = { [Symbol.dispose]: () => bridge.dispose() };

    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    // Only a tutor can grade this step, and none is hosted here.
    await expect.element(screen.getByRole("button", { name: "Run Check" })).toBeDisabled();

    post({ type: "host:fileSaved", filePath: "exercises/type-narrowing.ts" });
    await vi.waitFor(() => expect(client.runCheck).toHaveBeenCalledOnce());
    await vi.mocked(client.runCheck).mock.results[0]!.value;
    await screen.rerender(view);
    expect(screen.getByText(observationMessage).elements()).toHaveLength(0);
    expect(client.runCheck).toHaveBeenCalledOnce();
  });

  it("ignores zoom keys typed into an editor inside an open shadow root", async () => {
    const client = createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": makeNarrowingNode() },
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

    const host = document.createElement("div");
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    host.attachShadow({ mode: "open" }).append(editable);
    document.body.append(host);
    using _host = { [Symbol.dispose]: () => host.remove() };
    editable.focus();
    expect(isEditableEventTarget(host)).toBe(true);
    expect(isEditableEventTarget(document.body)).toBe(false);

    await userEvent.keyboard("2");
    await expect
      .element(screen.getByRole("button", { name: "Sheet zoom (2)" }))
      .toHaveAttribute("aria-pressed", "false");
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
  });
});

describe("LearnPaneView exercise studio", () => {
  const studioNode = () =>
    makeNarrowingNode({
      exercisePath: EXERCISE_PATH,
      zoomContent: {
        material:
          "# Type Narrowing\n\nTypeScript narrows via control flow analysis.\n\nRead [the notes](exercises/notes.md:4) first.\n\nNext: [Exhaustiveness](#learn/exhaustiveness)\n",
        sheet: "- Narrow unions.",
        cue: "Narrow first.",
      },
    });
  const useViewport = async (width: number, height: number) => {
    const previous = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, height);
    return { [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height) };
  };
  const renderStudio = async (client: LearnRpcClient) => {
    const screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          environmentId={STUDIO_ENVIRONMENT}
          client={client}
          permissions={FULL_PERMISSIONS}
          enableExerciseEditor
        />
      </SharedTooltipProvider>,
    );
    await expect.element(screen.getByLabelText("Editor file")).toHaveTextContent(EXERCISE_PATH);
    return screen;
  };
  const studioClient = () =>
    createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": studioNode(), exhaustiveness: makeExhaustivenessNode() },
    });

  it("opens the node's exercise beside the lesson and lets the learner hide and reopen it", async () => {
    await using _viewport = await useViewport(1280, 800);
    await using screen = await renderStudio(studioClient());

    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("separator", { name: "Resize lesson and code" }))
      .toBeVisible();
    const codeToggle = screen.getByRole("button", { name: "Code", exact: true });
    await expect.element(codeToggle).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(codeToggle);
    await expect.element(screen.getByLabelText("Exercise editor")).not.toBeInTheDocument();
    await expect.element(codeToggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(codeToggle);
    await expect.element(screen.getByLabelText("Editor file")).toHaveTextContent(EXERCISE_PATH);

    await userEvent.click(screen.getByRole("button", { name: "Close editor" }));
    await expect.element(screen.getByLabelText("Exercise editor")).not.toBeInTheDocument();
    await expect.element(codeToggle).toHaveAttribute("aria-pressed", "false");

    // A node without an exercise has no editor to toggle.
    await userEvent.click(screen.getByRole("link", { name: "Exhaustiveness" }));
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Code", exact: true }))
      .not.toBeInTheDocument();
  });

  it("saves the exercise before running the check and skips the check when the save fails", async () => {
    await using _viewport = await useViewport(1280, 800);
    const client = studioClient();
    const save = Promise.withResolvers<boolean>();
    flushFileSaveSession.mockReset().mockReturnValueOnce(save.promise).mockResolvedValue(false);
    using _flush = {
      [Symbol.dispose]: () => flushFileSaveSession.mockReset().mockResolvedValue(true),
    };
    await using screen = await renderStudio(client);

    await userEvent.click(screen.getByRole("button", { name: "Run Check" }));
    expect(flushFileSaveSession).toHaveBeenCalledExactlyOnceWith({
      environmentId: STUDIO_ENVIRONMENT,
      cwd: "/workspace/ts-starter",
      relativePath: EXERCISE_PATH,
    });
    expect(client.runCheck).not.toHaveBeenCalled();
    save.resolve(true);
    await expect
      .element(screen.getByText("FAIL narrowing.test.ts: expected never check"))
      .toBeVisible();
    expect(client.runCheck).toHaveBeenCalledOnce();

    await userEvent.click(screen.getByRole("button", { name: "Save & Check" }));
    await expect
      .element(screen.getByText("Your edits could not be saved, so the check did not run."))
      .toBeVisible();
    expect(client.runCheck).toHaveBeenCalledOnce();
  });

  it("opens a file linked from the lesson in the editor at its line, with a way back", async () => {
    await using _viewport = await useViewport(1280, 800);
    const client = studioClient();
    flushFileSaveSession.mockClear();
    await using screen = await renderStudio(client);

    await userEvent.click(screen.getByRole("link", { name: "the notes" }));
    await expect
      .element(screen.getByLabelText("Editor file"))
      .toHaveTextContent("exercises/notes.md");
    await expect.element(screen.getByLabelText("Reveal line")).toHaveTextContent("4");

    await userEvent.click(screen.getByRole("button", { name: "Run Check" }));
    await vi.waitFor(() => expect(client.runCheck).toHaveBeenCalledOnce());
    expect(flushFileSaveSession.mock.calls.map(([target]) => target.relativePath)).toEqual([
      "exercises/notes.md",
      EXERCISE_PATH,
    ]);

    await userEvent.click(screen.getByRole("button", { name: "Back to exercise" }));
    await expect.element(screen.getByLabelText("Editor file")).toHaveTextContent(EXERCISE_PATH);
    await expect.element(screen.getByLabelText("Reveal line")).toHaveTextContent("");
  });

  it("switches between the lesson and the code on narrow screens", async () => {
    await using _viewport = await useViewport(600, 800);
    await using screen = await renderStudio(studioClient());
    const lesson = screen.getByText("TypeScript narrows via control flow analysis.");
    const editor = screen.getByLabelText("Exercise editor");
    const panes = screen.getByRole("group", { name: "Show the lesson or the code" });

    await expect.element(lesson).toBeVisible();
    await expect.element(editor).not.toBeVisible();

    await userEvent.click(panes.getByRole("button", { name: "Code" }));
    await expect.element(editor).toBeVisible();
    await expect.element(lesson).not.toBeVisible();

    await userEvent.click(panes.getByRole("button", { name: "Lesson" }));
    await expect.element(lesson).toBeVisible();
    await expect.element(editor).not.toBeVisible();

    // A lesson link brings the code forward on its own.
    await userEvent.click(screen.getByRole("link", { name: "the notes" }));
    await expect.element(editor).toBeVisible();
    await expect
      .element(screen.getByLabelText("Editor file"))
      .toHaveTextContent("exercises/notes.md");
  });
});

async function chooseEdit(name: string) {
  await userEvent.click(page.getByRole("button", { name: "Edit", exact: true }));
  await userEvent.click(page.getByRole("menuitem", { name }));
}

describe("LearnPaneView AI tutor", () => {
  const TUTOR_PROJECT = ProjectId.make("learn-project");
  const useViewport = async (width: number, height: number) => {
    const previous = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, height);
    return { [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height) };
  };
  const failedNode = () =>
    makeNarrowingNode({
      exercisePath: EXERCISE_PATH,
      lastCheck: {
        passed: false,
        exitCode: 1,
        output: "FAIL describe([1, 2]): expected list(2)",
        truncated: false,
        misconceptionTag: "typeof-array",
        feedback: "Test arrays with Array.isArray first.",
        usedDirenv: false,
        ranAt: "2026-11-28T00:00:00.000Z",
      },
    });
  const tutorView = (client: LearnRpcClient, projectId: ProjectId | null = TUTOR_PROJECT) => (
    <SharedTooltipProvider>
      <LearnPaneView
        workspaceRoot="/workspace/ts-starter"
        environmentId={STUDIO_ENVIRONMENT}
        projectId={projectId}
        client={client}
        permissions={FULL_PERMISSIONS}
        enableTutor
      />
    </SharedTooltipProvider>
  );
  const resetTutor = () => {
    tutor.sendToTutor.mockClear();
    tutor.startNewTutorThread.mockClear();
  };

  it("opens and closes the docked tutor from the header, only where a project hosts it", async () => {
    await using _viewport = await useViewport(1280, 800);
    const client = createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": failedNode() },
    });
    await using screen = await render(tutorView(client));
    const toggle = screen.getByRole("button", { name: "Tutor", exact: true });

    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    await expect.element(screen.getByRole("region", { name: "Tutor pane" })).toBeVisible();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    // Docked beside the lesson, not over it.
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Close tutor" }));
    await expect
      .element(screen.getByRole("region", { name: "Tutor pane" }))
      .not.toBeInTheDocument();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");

    // Without a project there is no thread to tutor in.
    await screen.rerender(tutorView(client, null));
    await expect
      .element(screen.getByRole("button", { name: "Tutor", exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Explain failure" }))
      .not.toBeInTheDocument();
  });

  it("keeps rewrite instructions out of the direct replacement channel", async () => {
    await using _viewport = await useViewport(1280, 800);
    resetTutor();
    const client = createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": makeNarrowingNode() },
    });
    await using screen = await render(tutorView(client));
    const passage = screen.getByText("TypeScript narrows via control flow analysis.");
    await userEvent.tripleClick(passage);
    await chooseEdit("Rewrite with AI");
    await userEvent.fill(page.getByLabelText("Rewrite instructions"), "Give a concrete example");
    await userEvent.click(page.getByRole("button", { name: "Rewrite with AI" }));
    await vi.waitFor(() => expect(tutor.sendToTutor).toHaveBeenCalledOnce());
    const prompt = tutor.sendToTutor.mock.calls[0]![0].prompt;
    expect(prompt).toContain('op: "rewrite"');
    expect(prompt).toContain("Give a concrete example");
    expect(client.proposePatch).not.toHaveBeenCalled();
    await userEvent.tripleClick(passage);
    await chooseEdit("Edit text directly");
    const editor = page.getByLabelText("Proposal content");
    await expect.element(editor).toHaveValue("TypeScript narrows via control flow analysis.");
    await userEvent.fill(editor, "TypeScript tracks branches.");
    await userEvent.click(page.getByRole("button", { name: "Propose", exact: true }));
    expect(client.proposePatch).toHaveBeenCalledWith(
      expect.objectContaining({
        op: { op: "rewrite", replacement: "TypeScript tracks branches." },
      }),
    );
    expect(tutor.sendToTutor).toHaveBeenCalledOnce();
  });
  it("keeps private source names out of tutor quotes, headings and proposed edits", async () => {
    const name = "personal-notes.pdf";
    const file = { kind: "file", number: 1, sourceId: "source", name } as const;
    const link = "[File 1, page 4](#learn-file/source)";
    const material = `## Chapter ${link}\n\nRead ${link} for context.`;
    const ask = vi.fn();
    const openFile = vi.fn();
    const propose = vi.fn(async () => true);
    const node = makeNarrowingNode({
      zoomContent: { ...makeNarrowingNode().zoomContent, material },
    });
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnSources
          value={{
            environmentId: STUDIO_ENVIRONMENT,
            courseUid: "ts",
            list: { materials: [file], removed: [] },
            show: vi.fn(),
            openFile,
          }}
        >
          <LearnMaterialCanvas
            node={node}
            cwd="/workspace/ts-starter"
            environmentId={STUDIO_ENVIRONMENT}
            canProposePatch
            reanchoringPatch={null}
            submittingProposal={false}
            onCancelReanchor={vi.fn()}
            onSelectNode={vi.fn()}
            onProposePatch={propose}
            onReanchorPatch={async () => false}
            onAskTutor={ask}
          />
        </LearnSources>
      </SharedTooltipProvider>,
    );
    const passage = screen.getByText(/for context\./);
    await expect.element(passage).toHaveTextContent(`Read ${name}, page 4 for context.`);
    await userEvent.click(passage.getByRole("button", { name: `${name}, page 4` }));
    expect(openFile).toHaveBeenCalledWith(file, 4);
    const selectPassage = async () => {
      await userEvent.click(passage, { position: { x: 6, y: 8 } });
      const range = document.createRange();
      range.selectNodeContents(passage.element());
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      await expect
        .element(page.getByRole("button", { name: "Explain", exact: true }))
        .toBeVisible();
    };
    await selectPassage();
    await userEvent.click(page.getByRole("button", { name: "Explain", exact: true }));
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        text: `Read ${link} for context.`,
        headingPath: "Chapter File 1, page 4",
      }),
    );
    expect(JSON.stringify(ask.mock.calls)).not.toContain(name);
    await selectPassage();
    await chooseEdit("Edit text directly");
    await expect
      .element(page.getByLabelText("Proposal content"))
      .toHaveValue(`Read ${link} for context.`);
    await userEvent.fill(page.getByLabelText("Proposal content"), "New explanation.");
    await userEvent.click(page.getByRole("button", { name: "Propose", exact: true }));
    expect(propose).toHaveBeenCalledOnce();
    expect(JSON.stringify(propose.mock.calls)).not.toContain(name);
  });

  it("offers Explain beside the Edit menu on a selection and sends the quoted passage", async () => {
    await using _viewport = await useViewport(1280, 800);
    resetTutor();
    await using screen = await render(
      tutorView(
        createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": makeNarrowingNode() } }),
      ),
    );
    const passage = screen.getByText("TypeScript narrows via control flow analysis.");
    await expect.element(passage).toBeVisible();

    await userEvent.tripleClick(passage);
    const ask = page.getByRole("button", { name: "Explain", exact: true });
    await expect.element(ask).toBeVisible();

    // The menu keeps the passage selected, and Escape goes back to the toolbar first.
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    await userEvent.click(edit);
    await expect.element(page.getByRole("menuitem", { name: "Edit text directly" })).toBeVisible();
    expect(window.getSelection()?.toString()).toContain("TypeScript narrows");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(ask).toBeVisible();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(ask).toHaveFocus();

    // A press elsewhere takes an open menu along, so the next selection starts without it.
    await userEvent.click(edit);
    await userEvent.tripleClick(passage);
    await expect.element(ask).toBeVisible();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(ask);
    await vi.waitFor(() => expect(tutor.sendToTutor).toHaveBeenCalledOnce());
    const [request] = tutor.sendToTutor.mock.calls[0]!;
    expect(request.prompt).toContain("> TypeScript narrows via control flow analysis.");
    expect(request.prompt).toContain("nodeSlug `type-narrowing`");
    expect(request.forceNewThread).toBeUndefined();
    await expect.element(screen.getByRole("region", { name: "Tutor pane" })).toBeVisible();
    await expect.element(ask).not.toBeInTheDocument();
  });

  it("renders interactive HTML in the material and keeps the selection popover off it", async () => {
    await using _viewport = await useViewport(1280, 800);
    resetTutor();
    const material = [
      "# Type Narrowing",
      "",
      "TypeScript narrows via control flow analysis.",
      "",
      '```html-interactive title="Narrowing playground"',
      "<label>Value <input type='range'></label>",
      "```",
      "",
    ].join("\n");
    const node = makeNarrowingNode({
      zoomContent: { ...makeNarrowingNode().zoomContent, material },
    });
    await using screen = await render(
      tutorView(createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": node } })),
    );

    const title = screen.getByText("Narrowing playground");
    await expect.element(title).toBeVisible();
    expect(
      document.querySelector("[data-learn-interactive-html] iframe")?.getAttribute("sandbox"),
    ).toBe("allow-scripts allow-forms");
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("[data-learn-interactive-html]")!);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    expect(window.getSelection()?.isCollapsed).toBe(false);
    expect(page.getByRole("button", { name: "Explain", exact: true }).elements()).toHaveLength(0);

    await userEvent.tripleClick(screen.getByText("TypeScript narrows via control flow analysis."));
    await expect.element(page.getByRole("button", { name: "Explain", exact: true })).toBeVisible();
  });

  it("sends a failed check to the tutor from the challenge bar", async () => {
    await using _viewport = await useViewport(1280, 800);
    resetTutor();
    await using screen = await render(
      tutorView(createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": failedNode() } })),
    );

    await userEvent.click(screen.getByRole("button", { name: "Explain failure" }));
    await vi.waitFor(() => expect(tutor.sendToTutor).toHaveBeenCalledOnce());
    const [request] = tutor.sendToTutor.mock.calls[0]!;
    expect(request.prompt).toContain("Exit code: 1");
    expect(request.prompt).toContain("FAIL describe([1, 2]): expected list(2)");
    expect(request.prompt).toContain("Detected misconception: `typeof-array`");
    expect(request.prompt).toContain("Check command: `pnpm test narrowing`");
    expect(request.prompt).toContain(`Read my current \`${EXERCISE_PATH}\``);
    await expect.element(screen.getByRole("region", { name: "Tutor pane" })).toBeVisible();
  });

  it("navigates to /learn/new when New course is clicked", async () => {
    await using _viewport = await useViewport(1280, 800);
    resetTutor();
    await using screen = await render(tutorView(createFakeClient({ tree: null })));

    await userEvent.click(screen.getByRole("button", { name: "New course" }));
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/learn/new"));
  });

  it("leaves zoom keys alone while focus is inside the tutor", async () => {
    await using _viewport = await useViewport(1280, 800);
    await using screen = await render(
      tutorView(
        createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": makeNarrowingNode() } }),
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: "Tutor", exact: true }));
    const sheetZoom = screen.getByRole("button", { name: "Sheet zoom (2)" });
    const composer = screen.getByRole("button", { name: "Tutor composer" });
    await expect.element(composer).toBeVisible();

    composer.element().focus();
    await userEvent.keyboard("2");
    await expect.element(sheetZoom).toHaveAttribute("aria-pressed", "false");

    composer.element().blur();
    await userEvent.keyboard("2");
    await expect.element(sheetZoom).toHaveAttribute("aria-pressed", "true");
  });

  it("reads the course again when a tutor run settles", async () => {
    await using _viewport = await useViewport(1280, 800);
    const client = createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": makeNarrowingNode() },
    });
    await using screen = await render(tutorView(client));
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Tutor", exact: true }));
    const treeReads = vi.mocked(client.getTree).mock.calls.length;
    const nodeReads = vi.mocked(client.readNode).mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "Settle tutor turn" }));
    await vi.waitFor(() => expect(client.getTree).toHaveBeenCalledTimes(treeReads + 1));
    await vi.waitFor(() => expect(client.readNode).toHaveBeenCalledTimes(nodeReads + 1));
  });

  it("switches between the lesson and the tutor on narrow screens", async () => {
    await using _viewport = await useViewport(600, 800);
    await using screen = await render(
      tutorView(
        createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": makeNarrowingNode() } }),
      ),
    );
    const lesson = screen.getByText("TypeScript narrows via control flow analysis.");
    await expect.element(lesson).toBeVisible();

    const toggle = screen.getByRole("button", { name: "Tutor", exact: true });
    await userEvent.click(toggle);
    const pane = screen.getByLabelText("Tutor pane");
    await expect.element(pane).toBeVisible();
    await expect.element(lesson).not.toBeVisible();
    // Its tooltip would cover the pane switcher below the header.
    await userEvent.unhover(toggle);

    const panes = screen.getByRole("group", { name: "Show the lesson, the code, or the tutor" });
    await userEvent.click(panes.getByRole("button", { name: "Lesson" }));
    await expect.element(lesson).toBeVisible();
    await expect.element(pane).not.toBeVisible();
  });
});

describe("LearnPaneView Quick Help", () => {
  const ON_NARROWING = { courseId: "ts-starter", nodeSlug: "type-narrowing" };
  const paneView = (
    client: LearnRpcClient,
    extra: Partial<Parameters<typeof LearnPaneView>[0]> = {},
  ) => (
    <SharedTooltipProvider>
      <LearnPaneView
        workspaceRoot="/workspace/ts-starter"
        client={client}
        permissions={FULL_PERMISSIONS}
        {...extra}
      />
    </SharedTooltipProvider>
  );
  const chip = (screen: { getByTestId: typeof page.getByTestId }) =>
    screen.getByTestId("learn-quick-help-chip");

  it("shows the amber chip on its step and is gone after a -> b -> a", async () => {
    await using screen = await render(
      paneView(
        createFakeClient({
          tree: makeTree(),
          nodes: {
            "type-narrowing": makeNarrowingNode(),
            exhaustiveness: makeExhaustivenessNode(),
          },
        }),
      ),
    );
    const pager = screen.getByRole("navigation", { name: "Lesson navigation" });
    const next = pager.getByRole("button", { name: /Next\s*Exhaustiveness/ });
    await expect.element(next).toBeVisible();
    setLearnQuickHelp(ON_NARROWING);
    await expect.element(chip(screen)).toBeVisible();

    await userEvent.click(next);
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
    expect(readLocalLearnQuickHelp()).toBeNull();
    await userEvent.click(pager.getByRole("button", { name: /Previous\s*Type Narrowing/ }));
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    await expect.element(chip(screen)).not.toBeInTheDocument();
  });

  it("goes back to Mastery from the chip", async () => {
    await using screen = await render(
      paneView(
        createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": makeNarrowingNode() } }),
      ),
    );
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    setLearnQuickHelp(ON_NARROWING);
    await userEvent.click(screen.getByRole("button", { name: "Back to Mastery" }));
    await expect.element(chip(screen)).not.toBeInTheDocument();
    expect(readLocalLearnQuickHelp()).toBeNull();
  });

  it("ends Quick Help when the learner starts the Twin Rep", async () => {
    const client = createFakeClient({
      tree: makeTree(),
      nodes: {
        "type-narrowing": {
          ...makeNarrowingNode(),
          status: "assisted",
          hintLevel: 3,
          twinRep: {
            id: "twin-1",
            nodeSlug: "type-narrowing",
            conceptTag: "discriminant-check",
            prompt: "Redo narrowing on a new Result union without hints.",
            status: "pending",
            createdAt: "2026-11-28T00:00:00.000Z",
            assistedPassAt: "2026-11-28T00:05:00.000Z",
          },
        },
      },
    });
    await using screen = await render(paneView(client));
    const start = screen.getByRole("button", { name: "Start solo lap" });
    await expect.element(start).toBeEnabled();
    setLearnQuickHelp(ON_NARROWING);
    await expect.element(chip(screen)).toBeVisible();

    await userEvent.click(start);
    await expect.element(chip(screen)).not.toBeInTheDocument();
    expect(readLocalLearnQuickHelp()).toBeNull();
    expect(client.startTwinRep).toHaveBeenCalledTimes(1);
  });

  it("ends Quick Help when a saved file checks another module and the pane follows it", async () => {
    const listeners = new Set<(event: MessageEvent<unknown>) => void>();
    const parentWindow = { postMessage: vi.fn() };
    const bridge = createLearnHostBridge({
      targetWindow: {
        parent: parentWindow,
        addEventListener: (_t, fn) => listeners.add(fn),
        removeEventListener: (_t, fn) => listeners.delete(fn),
      },
      referrer: "vscode-webview://panel-1/",
    });
    const post = (data: unknown) => {
      for (const fn of listeners) {
        fn({
          origin: "vscode-webview://panel-1",
          source: parentWindow,
          data,
        } as unknown as MessageEvent<unknown>);
      }
    };
    post({
      type: "host:hello",
      protocolVersion: 1,
      hostKind: "vscode",
      workspaceRoot: "/workspace/ts-starter",
    });
    const client = createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": makeNarrowingNode(), exhaustiveness: makeExhaustivenessNode() },
    });
    vi.mocked(client.runCheck).mockResolvedValue({ ok: true, data: makeExhaustivenessNode() });
    await using screen = await render(
      paneView(client, { hostBridge: bridge, hostBridgeState: bridge.getState() }),
    );
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    setLearnQuickHelp(ON_NARROWING);
    await expect.element(chip(screen)).toBeVisible();

    post({ type: "host:fileSaved", filePath: "exercises/exhaustiveness.ts" });
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
    expect(readLocalLearnQuickHelp()).toBeNull();
    bridge.dispose();
    clearLearnQuickHelp(ON_NARROWING);
  });
});

describe("LearnPaneView node navigation", () => {
  const pressKey = (target: EventTarget, key: string) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const navClient = () =>
    createFakeClient({
      tree: makeTree(),
      nodes: { "type-narrowing": makeNarrowingNode(), exhaustiveness: makeExhaustivenessNode() },
    });

  it("checks prerequisites in the pane and loads the unlocked document", async () => {
    const tree = makeTree();
    const client = {
      ...navClient(),
      getUnlockCheck: vi.fn(async () => ({
        ok: true as const,
        data: {
          sampleRevision: "sample",
          questions: [
            {
              nodeSlug: "type-narrowing",
              nodeTitle: "Type Narrowing",
              questionId: "q",
              kind: "single-choice" as const,
              prompt: "Which operator checks the type?",
              options: ["typeof", "void"],
            },
          ],
        },
      })),
      unlockByCheck: vi.fn(async () => ({
        ok: true as const,
        data: {
          ...tree,
          nodes: tree.nodes.map((node) =>
            node.slug === "exhaustiveness" ? { ...node, status: "active" as const } : node,
          ),
        },
      })),
    };
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot={tree.workspaceRoot}
          client={client}
          permissions={{ ...FULL_PERMISSIONS, canGetUnlockCheck: true, canUnlockByCheck: true }}
        />
      </SharedTooltipProvider>,
    );
    await userEvent.click(screen.getByRole("link", { name: "Exhaustiveness" }));
    await userEvent.click(screen.getByRole("button", { name: "Go to Type Narrowing" }));
    await userEvent.click(screen.getByRole("link", { name: "Exhaustiveness" }));
    await userEvent.click(screen.getByRole("button", { name: "Check now to unlock" }));
    await userEvent.click(page.getByLabelText("typeof"));
    vi.mocked(client.readNode).mockResolvedValueOnce({
      ok: true,
      data: {
        ...makeExhaustivenessNode(),
        status: "active",
        previewOnly: false,
        zoomContent: { material: "Assign unhandled cases to never.", sheet: "", cue: "" },
      },
    });
    await userEvent.click(page.getByRole("button", { name: "Finish and check" }));
    await expect.element(screen.getByText("Assign unhandled cases to never.")).toBeVisible();
    expect(client.unlockByCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeSlug: "exhaustiveness",
        sampleRevision: "sample",
        unassisted: true,
      }),
    );
  });

  it("steps to the previous and next node from the lesson footer and the [ and ] keys", async () => {
    const onNodeChange = vi.fn();
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={navClient()}
          permissions={FULL_PERMISSIONS}
          onNodeChange={onNodeChange}
        />
      </SharedTooltipProvider>,
    );
    const pager = screen.getByRole("navigation", { name: "Lesson navigation" });
    await expect
      .element(pager.getByRole("button", { name: /Next\s*Exhaustiveness/ }))
      .toBeVisible();
    await expect.element(pager.getByRole("button", { name: /Previous/ })).not.toBeInTheDocument();

    await userEvent.click(pager.getByRole("button", { name: /Next\s*Exhaustiveness/ }));
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
    expect(onNodeChange).toHaveBeenLastCalledWith("exhaustiveness");
    await expect
      .element(pager.getByRole("button", { name: /Previous\s*Type Narrowing/ }))
      .toBeVisible();
    await expect.element(pager.getByRole("button", { name: /Next/ })).not.toBeInTheDocument();

    pressKey(document.body, "[");
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    expect(onNodeChange).toHaveBeenLastCalledWith("type-narrowing");

    pressKey(document.body, "]");
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
    // Modified keys belong to the browser and the app.
    onNodeChange.mockClear();
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "[", ctrlKey: true, bubbles: true }),
    );
    expect(onNodeChange).not.toHaveBeenCalled();
  });

  it("keeps the lesson the learner went on to when an earlier lesson's hint arrives", async () => {
    const client = navClient();
    const hint = Promise.withResolvers<Awaited<ReturnType<LearnRpcClient["requestHint"]>>>();
    vi.mocked(client.requestHint).mockReturnValue(hint.promise);
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          client={client}
          permissions={FULL_PERMISSIONS}
        />
      </SharedTooltipProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Hint (0/4)" }));
    await userEvent.click(screen.getByRole("button", { name: /Next\s*Exhaustiveness/ }));
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();

    const treeReads = vi.mocked(client.getTree).mock.calls.length;
    hint.resolve({ ok: true, data: makeNarrowingNode({ hintLevel: 1 }) });
    await vi.waitFor(() =>
      expect(vi.mocked(client.getTree).mock.calls.length).toBeGreaterThan(treeReads),
    );
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
  });

  it("leaves node and zoom keys alone while a dialog is open", async () => {
    const view = (generateCourseDialogOpen: boolean) => (
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          environmentId={STUDIO_ENVIRONMENT}
          projectId={ProjectId.make("learn-project")}
          client={navClient()}
          permissions={FULL_PERMISSIONS}
          enableTutor
          generateCourseDialogOpen={generateCourseDialogOpen}
        />
      </SharedTooltipProvider>
    );
    await using screen = await render(view(true));
    pressKey(document.body, "]");
    pressKey(document.body, "2");

    await screen.rerender(view(false));
    await expect
      .element(screen.getByRole("button", { name: "Sheet zoom (2)" }))
      .toHaveAttribute("aria-pressed", "false");
    await expect
      .element(screen.getByText("TypeScript narrows via control flow analysis."))
      .toBeVisible();
    pressKey(document.body, "]");
    await expect.element(screen.getByText("Can TypeScript spot a missing branch?")).toBeVisible();
  });
});

describe("LearnPaneView tutor file links", () => {
  const useViewport = async (width: number, height: number) => {
    const previous = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, height);
    return { [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height) };
  };

  it("opens a file the tutor links in the split editor, bringing the code forward on narrow screens", async () => {
    await using _viewport = await useViewport(600, 800);
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnPaneView
          workspaceRoot="/workspace/ts-starter"
          environmentId={STUDIO_ENVIRONMENT}
          projectId={ProjectId.make("learn-project")}
          client={createFakeClient({
            tree: makeTree(),
            nodes: { "type-narrowing": makeNarrowingNode({ exercisePath: EXERCISE_PATH }) },
          })}
          permissions={FULL_PERMISSIONS}
          enableExerciseEditor
          enableTutor
        />
      </SharedTooltipProvider>,
    );
    await expect.element(screen.getByLabelText("Editor file")).toHaveTextContent(EXERCISE_PATH);
    const toggle = screen.getByRole("button", { name: "Tutor", exact: true });
    await userEvent.click(toggle);
    await userEvent.unhover(toggle);
    const pane = screen.getByLabelText("Tutor pane");
    await expect.element(pane).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Tutor reply file link" }));
    await expect
      .element(screen.getByLabelText("Editor file"))
      .toHaveTextContent("exercises/notes.md");
    await expect.element(screen.getByLabelText("Reveal line")).toHaveTextContent("4");
    await expect.element(screen.getByLabelText("Exercise editor")).toBeVisible();
    await expect.element(pane).not.toBeVisible();
  });
});

describe("LearnPaneView lesson surfaces", () => {
  const TUTOR_PROJECT = ProjectId.make("learn-project");
  const STUDIO_PERMISSIONS = {
    ...FULL_PERMISSIONS,
    canRecordExternalCheck: true,
    canAppendJournal: true,
    canRemoveJournalEntry: true,
  };
  const studioClient = (client: LearnRpcClient, doc: LearnNodeDocument) => ({
    ...client,
    recordExternalCheck: vi.fn(async () => ({ ok: true as const, data: doc })),
    appendJournal: vi.fn(async () => ({ ok: true as const, data: makeTree() })),
    removeJournalEntry: vi.fn(async () => ({ ok: true as const, data: makeTree() })),
  });
  const paneView = (client: LearnRpcClient) => (
    <SharedTooltipProvider>
      <LearnPaneView
        workspaceRoot="/workspace/ts-starter"
        environmentId={STUDIO_ENVIRONMENT}
        projectId={TUTOR_PROJECT}
        client={client}
        permissions={STUDIO_PERMISSIONS}
        enableTutor
      />
    </SharedTooltipProvider>
  );

  it("renders a beats lesson as a Beat Lesson", async () => {
    const node = makeNarrowingNode({
      format: "beats",
      pendingProposals: [],
      zoomContent: {
        ...makeNarrowingNode().zoomContent,
        material: "## Narrow\n\nCheck the tag first.\n+++\nThen read the variant.\n",
      },
    });
    await using screen = await render(
      paneView(createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": node } })),
    );
    await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
    await expect.element(screen.getByText("Check the tag first.")).toBeVisible();
  });

  it("records a confirmed widget result through an injected client", async () => {
    const material = [
      "# Type Narrowing",
      "",
      '```html-interactive title="Narrowing playground"',
      "<button>Go</button>",
      "```",
      "",
    ].join("\n");
    const node = makeNarrowingNode({
      pendingProposals: [],
      zoomContent: { ...makeNarrowingNode().zoomContent, material },
    });
    const client = studioClient(
      createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": node } }),
      node,
    );
    await using screen = await render(paneView(client));
    await expect.element(screen.getByText("Narrowing playground")).toBeVisible();
    const frame = document.querySelector<HTMLIFrameElement>(
      "[data-learn-interactive-html] iframe",
    )!;
    await userEvent.click(frame);
    await act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: { type: "heurel-learn:result", passed: true, summary: "Narrowed every case." },
        }),
      );
    });
    await userEvent.click(screen.getByRole("button", { name: "Record result" }));
    await expect.poll(() => client.recordExternalCheck.mock.calls.length).toBe(1);
    expect(client.recordExternalCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeSlug: "type-narrowing",
        passed: true,
        summary: "Narrowed every case.",
        verifier: "widget",
      }),
    );
  });

  it("shows this lesson's journal proposals and accepts one", async () => {
    const tree: LearnTreeSnapshot = {
      ...makeTree(),
      pendingJournalProposals: [
        {
          id: "journal-proposal-1",
          courseId: "ts-starter",
          kind: "insight",
          text: "Check the tag before reading a variant.",
          summary: "Tag first",
          nodeSlug: "type-narrowing",
          status: "pending",
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
      ],
    };
    const node = makeNarrowingNode({ pendingProposals: [] });
    const client = studioClient(
      createFakeClient({ tree, nodes: { "type-narrowing": node } }),
      node,
    );
    await using screen = await render(paneView(client));
    await expect.element(screen.getByText("Journal proposals (1)")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    await expect.poll(() => client.appendJournal.mock.calls.length).toBe(1);
    expect(client.appendJournal).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: "ts-starter",
        kind: "insight",
        nodeSlug: "type-narrowing",
        proposalId: "journal-proposal-1",
      }),
    );
  });

  it("snaps a Hands-On step without UIA predicates instead of asking without a snap", async () => {
    tutor.sendToTutor.mockClear();
    const node = makeNarrowingNode({
      pendingProposals: [],
      checkSpec: undefined,
      verifierKind: "visual-uia",
    });
    const client = createFakeClient({ tree: makeTree(), nodes: { "type-narrowing": node } });
    using snap = vi.spyOn(desktopLearnOverlay, "snapToTutor").mockResolvedValue({
      captured: true,
      checkStep: true,
    });
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/ts-starter",
      courseId: "ts-starter",
      activeNodeSlug: "type-narrowing",
    });
    await using screen = await render(paneView(client));
    await userEvent.click(screen.getByRole("button", { name: "Run Check" }));
    await expect.poll(() => snap.mock.calls.length).toBe(1);
    expect(snap).toHaveBeenCalledWith({ checkStep: true });
    expect(tutor.sendToTutor).not.toHaveBeenCalled();
    expect(client.runCheck).not.toHaveBeenCalled();
  });
});
