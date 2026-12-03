import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import type {
  LearnCourseDepth,
  LearnNodeDocument,
  LearnTreeSnapshot,
  LearnZoomLevel,
} from "@t3tools/contracts/learn";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useLearnStudioStore } from "../../learnStudioStore";
import { desktopLearnOverlay } from "../../lib/desktopLearnOverlay";
import type { LearnStudioPermissions, LearnStudioRpcClient } from "../../rpc/learn";
import type { SidebarEmbedding } from "../Sidebar";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { learnShortcutLabel } from "./learnShortcuts";

const rpc = vi.hoisted(() => ({
  client: null as LearnStudioRpcClient | null,
}));
vi.mock(import("../../rpc/learn"), async (original) => ({
  ...(await original()),
  useLearnRpcClient: () => rpc.client!,
  useLearnPermissions: (): LearnStudioPermissions => ({
    canProposePatch: true,
    canResolvePatch: true,
    canRequestHint: true,
    canRunCheck: true,
    canInitStarterCourse: true,
    canSetDepth: true,
    canRecordReview: true,
    canRecordMistake: true,
    canResolveMistake: true,
    canRecordExternalCheck: true,
  }),
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make(() => ({
    availableEditors: [],
    shellRevealInFileManager: true,
    environment: { platform: { os: "linux" }, capabilities: {} },
  }));
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => config) as never },
  };
});
vi.mock(import("../chat/OpenInPicker"), () => ({
  OpenInPicker: (({
    openInCwd,
    fileManagerAction,
    projectRoot,
  }: {
    readonly openInCwd: string | null;
    readonly fileManagerAction?: string;
    readonly projectRoot?: string;
  }) => (
    <div
      data-testid="learn-open-in"
      data-path={openInCwd ?? ""}
      data-file-manager-action={fileManagerAction ?? ""}
      data-project-root={projectRoot ?? ""}
    />
  )) as never,
}));
const tutor = vi.hoisted(() => ({
  canUseTutor: false,
  activeTutorThreadId: null as ThreadId | null,
  startNewTutorThread: async (): Promise<ThreadId | null> => null,
  selectTutorThread: (_threadId: ThreadId | null): void => {},
}));
// The tutor drives real threads; these tests cover the workspace around it.
vi.mock(import("./useLearnTutor"), async () => {
  const { useReducer } = await import("react");
  return {
    useLearnTutor: () => {
      // The real hook re-renders its owner when the tutor thread changes.
      const [, rerender] = useReducer((count: number) => count + 1, 0);
      return {
        canUseTutor: tutor.canUseTutor,
        activeTutorThreadId: tutor.activeTutorThreadId,
        recentProjectThreads: [],
        busy: false,
        error: null,
        clearError: () => {},
        isLiveThread: () => true,
        selectTutorThread: (threadId: ThreadId | null) => {
          tutor.selectTutorThread(threadId);
          tutor.activeTutorThreadId = threadId;
          rerender();
        },
        startNewTutorThread: () => tutor.startNewTutorThread(),
        sendToTutor: async () => true,
      };
    },
  };
});
const sidebarPicks = vi.hoisted(() => ({
  threadId: "picked",
  draftId: null as DraftId | null,
}));
// The thread list and chat room read real threads; Sidebar.browser.test.tsx covers the embedded list.
vi.mock(import("../Sidebar"), () => ({
  default: ({ embedded }: { readonly embedded?: SidebarEmbedding | null }) => (
    <div
      data-testid="embedded-thread-list"
      data-project={embedded ? scopedProjectKey(embedded.projectRef) : ""}
      data-active={embedded?.activeThreadRef?.threadId ?? ""}
      data-active-draft={embedded?.activeDraftId ?? ""}
    >
      <button
        type="button"
        onClick={() =>
          embedded?.onSelectThread({
            environmentId: embedded.projectRef.environmentId,
            threadId: ThreadId.make(sidebarPicks.threadId),
          })
        }
      >
        Pick thread
      </button>
      <button
        type="button"
        onClick={() => {
          if (sidebarPicks.draftId !== null) embedded?.onSelectDraft?.(sidebarPicks.draftId);
        }}
      >
        Pick draft
      </button>
      <button
        type="button"
        disabled={embedded?.newThreadDisabled ?? true}
        onClick={() => embedded?.onNewThread()}
      >
        Embedded new thread
      </button>
    </div>
  ),
}));
const chatRoomMounts = vi.hoisted(() => ({ count: 0 }));
// The real pane loads the whole chat view, which these tests leave alone.
vi.mock(import("./LearnTutorPane"), async () => {
  const { useState } = await import("react");
  return {
    LearnTutorThread: ({
      threadRef,
      draftId,
    }: {
      readonly threadRef: ScopedThreadRef;
      readonly draftId?: DraftId | null;
    }) => {
      const [mount] = useState(() => ++chatRoomMounts.count);
      return (
        <div data-testid="learn-chat-room" data-draft={draftId ?? ""} data-mount={mount}>
          {threadRef.threadId}
        </div>
      );
    },
    useLearnTutorTurnSettled: () => {},
  };
});

import { LearnWorkspaceView } from "./LearnWorkspaceView";

const ENVIRONMENT = EnvironmentId.make("learn-workspace");
const PROJECT = ProjectId.make("learn-project");
const MOD = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

function makeTree(
  depth: LearnCourseDepth = "standard",
  extra: Partial<LearnTreeSnapshot> = {},
): LearnTreeSnapshot {
  return {
    courseId: "hard-surface",
    title: "Hard Surface Modeling",
    workspaceRoot: "/workspace/blender",
    courseDir: "/workspace/blender/course",
    depth,
    targetApp: "Blender",
    nodes: [
      {
        slug: "bevel",
        title: "Bevel & Weighted Normals",
        childrenSlugs: [],
        status: "active",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
    ],
    updatedAt: "2026-11-28T00:00:00.000Z",
    ...extra,
  };
}

const NODE: LearnNodeDocument = {
  courseId: "hard-surface",
  slug: "bevel",
  title: "Bevel & Weighted Normals",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "# Bevel", sheet: "- Bevel", cue: "Even chamfers." },
  baseMaterial: "# Bevel",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 0,
  hints: [],
  steps: [
    { id: "scale", title: "Apply scale", done: true },
    { id: "bevel", title: "Add a 3-segment Bevel", done: false },
  ],
};

function makeRouteTree(): LearnTreeSnapshot {
  const summary = (
    slug: string,
    title: string,
    patch: Partial<LearnTreeSnapshot["nodes"][number]>,
  ): LearnTreeSnapshot["nodes"][number] => ({
    slug,
    title,
    childrenSlugs: [],
    status: "active",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
    ...patch,
  });
  return makeTree("standard", {
    nodes: [
      summary("basics", "Viewport Basics", { status: "owned" }),
      summary("bevel", "Bevel & Weighted Normals", { prerequisites: ["basics"] }),
      summary("boolean", "Clean Boolean Cutouts", {
        status: "locked",
        prerequisites: ["bevel"],
      }),
      summary("tips", "Quick Tips", { role: "side", prerequisites: ["basics"] }),
    ],
  });
}

const LOCKED_NODE: LearnNodeDocument = {
  ...NODE,
  slug: "boolean",
  title: "Clean Boolean Cutouts",
  status: "locked",
  prerequisites: ["bevel"],
};

const FIGMA_ICON = "data:image/png;base64,iVBORw0KGgo=";

function createClient(tree: LearnTreeSnapshot, node: LearnNodeDocument = NODE) {
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  return {
    getTree: vi.fn(async () => ok(tree)),
    readNode: vi.fn(async () => ok(node)),
    runCheck: vi.fn(async () => ok(NODE)),
    setDepth: vi.fn(async ({ depth }: { readonly depth: LearnCourseDepth }) =>
      ok({ ...tree, depth }),
    ),
  } as unknown as LearnStudioRpcClient & {
    readonly getTree: ReturnType<typeof vi.fn>;
    readonly runCheck: ReturnType<typeof vi.fn>;
    readonly setDepth: ReturnType<typeof vi.fn>;
  };
}

function Workspace({
  workspaceRoot = "/workspace/blender",
  projectId = null,
  zoomLevel,
  onZoomChange = () => {},
  initialNodeSlug = "bevel",
  followSelection = false,
}: {
  readonly workspaceRoot?: string | null;
  readonly projectId?: ProjectId | null;
  readonly zoomLevel?: LearnZoomLevel | undefined;
  readonly onZoomChange?: (zoom: LearnZoomLevel) => void;
  readonly initialNodeSlug?: string;
  /** Moves the URL's node with the selection, as the Learn route does. */
  readonly followSelection?: boolean;
}) {
  const [nodeSlug, setNodeSlug] = useState(initialNodeSlug);
  return (
    <SharedTooltipProvider>
      <LearnWorkspaceView
        environmentId={ENVIRONMENT}
        workspaceRoot={workspaceRoot}
        projectId={projectId}
        projectName="blender"
        courseId={undefined}
        nodeSlug={nodeSlug}
        zoomLevel={zoomLevel}
        onNodeChange={(slug) => {
          if (followSelection) setNodeSlug(slug);
        }}
        onZoomChange={onZoomChange}
      />
    </SharedTooltipProvider>
  );
}

async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1400, 900);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

const INITIAL_DRAFT_STATE = useComposerDraftStore.getState();

async function reset(tree = makeTree(), node: LearnNodeDocument = NODE) {
  useLearnStudioStore.getState().reset();
  useComposerDraftStore.setState(INITIAL_DRAFT_STATE, true);
  tutor.canUseTutor = false;
  tutor.activeTutorThreadId = null;
  tutor.startNewTutorThread = async () => null;
  tutor.selectTutorThread = () => {};
  sidebarPicks.threadId = "picked";
  sidebarPicks.draftId = null;
  await desktopLearnOverlay.endHandsOn();
  const client = createClient(tree, node);
  rpc.client = client;
  return client;
}

describe("LearnWorkspaceView", () => {
  it("flips Start Hands-On to Stop Hands-On and back", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);

    const start = page.getByRole("button", { name: /Start Hands-On/ }).first();
    await expect.element(start).toBeEnabled();
    const shortcut = learnShortcutLabel("toggle-hands-on");
    expect(start.element().textContent).toBe("Start Hands-On");
    expect(shortcut).toContain(isMacPlatform(navigator.platform) ? "⌘" : "Ctrl");
    await userEvent.hover(start);
    await expect.element(page.getByText(`Start Hands-On (${shortcut})`)).toBeVisible();

    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    const stop = page.getByRole("button", { name: /Stop Hands-On/ }).first();
    await expect.element(stop).toBeVisible();
    expect(stop.element().textContent).toBe("Stop Hands-On");
    await userEvent.click(stop);
    await expect
      .element(page.getByRole("button", { name: /Start Hands-On/ }).first())
      .toBeVisible();
  });

  it("names the session's module on Stop Hands-On only when another module is shown", async () => {
    const tree = makeTree();
    await reset({
      ...tree,
      nodes: [
        ...tree.nodes,
        { ...tree.nodes[0]!, slug: "edge-flow", title: "Edge Flow", status: "active" },
      ],
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect.element(page.getByText("Hard Surface Modeling")).toBeVisible();

    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    const stop = page.getByRole("button", { name: /Stop Hands-On/ }).first();
    await expect.element(stop).toBeVisible();
    expect(stop.element().textContent).not.toContain("·");

    await desktopLearnOverlay.updateNotch({ activeNodeSlug: "edge-flow" });
    await expect
      .poll(
        () =>
          page
            .getByRole("button", { name: /Stop Hands-On/ })
            .first()
            .element().textContent,
      )
      .toContain("Stop Hands-On · Edge Flow");
  });

  it("starts Hands-On from the shortcut, but not while typing", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect.element(page.getByText("Hard Surface Modeling")).toBeVisible();
    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");

    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "L",
        code: "KeyL",
        shiftKey: true,
        bubbles: true,
        ...MOD,
      }),
    );
    input.remove();
    expect(startHandsOn).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
    );
    await expect.poll(() => startHandsOn.mock.calls.length).toBe(1);
    expect(startHandsOn.mock.calls[0]?.[0]).toMatchObject({ activeNodeSlug: "bevel" });
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
  });

  it("re-reads the course when a Hands-On session ends", async () => {
    const client = await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect.element(page.getByText("Hard Surface Modeling")).toBeVisible();
    await desktopLearnOverlay.startHandsOn({ workspaceRoot: "/workspace/blender" });
    await expect.element(page.getByRole("button", { name: /Stop Hands-On/ }).first()).toBeVisible();
    const loadsBefore = client.getTree.mock.calls.length;

    await desktopLearnOverlay.endHandsOn();
    await expect.poll(() => client.getTree.mock.calls.length).toBe(loadsBefore + 1);
  });

  it("labels the course default as a target and locks to a picked window", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const trigger = page.getByRole("button", { name: "Change target app" });
    await expect.element(trigger).toHaveTextContent("Blender");

    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("menuitem", { name: /Figma/ }));
    await expect.element(trigger).toHaveTextContent("Figma");
  });

  it("shows each picked window's app icon in the menu and on the target row", async () => {
    await reset();
    using _windows = vi.spyOn(desktopLearnOverlay, "listTargetWindows").mockResolvedValue([
      {
        id: "hwnd:7",
        appName: "Figma",
        title: "Logo.fig",
        platform: "windows",
        iconDataUrl: FIGMA_ICON,
      },
      { id: "hwnd:8", appName: "Notepad", title: "notes.txt", platform: "windows" },
    ]);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const trigger = page.getByRole("button", { name: "Change target app" });
    await expect.element(trigger).toHaveTextContent("Blender");
    expect(trigger.element().querySelector("img")).toBeNull();

    await userEvent.click(trigger);
    const figma = page.getByRole("menuitem", { name: /Figma/ });
    await expect.element(figma).toBeVisible();
    expect(figma.element().querySelector("img")?.getAttribute("src")).toBe(FIGMA_ICON);
    expect(
      page
        .getByRole("menuitem", { name: /Notepad/ })
        .element()
        .querySelector("img"),
    ).toBeNull();

    await userEvent.click(figma);
    await expect.element(trigger).toHaveTextContent("Figma");
    expect(trigger.element().querySelector("img")?.getAttribute("src")).toBe(FIGMA_ICON);
    expect(useLearnStudioStore.getState().targetAppIconDataUrl).toBe(FIGMA_ICON);
  });

  it("reveals a module's exercise file in the file manager and opens the workspace folder", async () => {
    await using _viewport = await widenViewport();
    const openIn = page.getByTestId("learn-open-in");
    {
      await reset(makeTree(), { ...NODE, exercisePath: "exercises/bevel.py" });
      await using _screen = await render(<Workspace />);
      await expect
        .element(openIn)
        .toHaveAttribute("data-path", "/workspace/blender/exercises/bevel.py");
      await expect.element(openIn).toHaveAttribute("data-file-manager-action", "reveal");
      // The editor opens the workspace as the project, so its language server sees the config.
      await expect.element(openIn).toHaveAttribute("data-project-root", "/workspace/blender");
    }
    await reset();
    await using _screen = await render(<Workspace />);
    await expect.element(openIn).toHaveAttribute("data-path", "/workspace/blender");
    await expect.element(openIn).toHaveAttribute("data-file-manager-action", "open");
  });

  it("opens a native exercise file in its own app instead of offering editors", async () => {
    await using _viewport = await widenViewport();
    await reset(makeTree(), { ...NODE, exercisePath: "scenes/bevel.blend", targetApp: "Blender" });
    await using _screen = await render(<Workspace />);
    const actions = page
      .getByTestId("learn-course-details")
      .getByRole("region", { name: "Actions" });
    await expect
      .element(actions.getByTestId("learn-open-native-app"))
      .toHaveTextContent("Open in Blender");
    await expect.element(actions.getByTestId("learn-open-in")).not.toBeInTheDocument();
  });

  it("keeps the sidebar check unfinished while Rep 2 is pending or failing", async () => {
    await using _viewport = await widenViewport();
    const twinRep = {
      id: "twin-1",
      nodeSlug: "bevel",
      conceptTag: "bevel",
      prompt: "Bevel a second edge",
      status: "pending",
      createdAt: "2026-11-28T00:00:00.000Z",
    } as const;
    const passed = {
      passed: true,
      exitCode: 0,
      output: "",
      truncated: false,
      usedDirenv: false,
      ranAt: "2026-11-28T00:00:00.000Z",
    };
    const status = page.getByTestId("learn-check-status");
    {
      await reset(makeTree(), { ...NODE, lastCheck: passed, twinRep });
      await using _screen = await render(<Workspace />);
      await expect.element(status).toMatchTextContent(/Rep 1 passed · Rep 2 not checked yet/);
      await expect
        .element(page.getByTestId("learn-check-status-twin-rep"))
        .toHaveAttribute("data-state", "pending");
    }
    await reset(makeTree(), {
      ...NODE,
      lastCheck: passed,
      twinRep: {
        ...twinRep,
        lastCheck: { ...passed, passed: false, exitCode: 1, output: "FAIL second edge\n" },
      },
    });
    await using _screen = await render(<Workspace />);
    await expect.element(status).toMatchTextContent(/Rep 1 passed · Rep 2 failed/);
    await expect.element(status).toMatchTextContent(/second edge/);
    await expect.element(status).not.toMatchTextContent(/Last check passed/);
  });

  it("separates course details into module, actions, session, and check sections", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Selected module" });
    const actions = details.getByRole("region", { name: "Actions" });
    const session = details.getByRole("region", { name: "Session" });
    const check = details.getByRole("region", { name: "Check" });
    await expect.element(module.getByRole("button", { name: "Open Lesson" })).toBeVisible();
    await expect.element(actions.getByTestId("learn-open-in")).toBeInTheDocument();
    await expect.element(actions.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    await expect.element(session.getByRole("button", { name: "Change target app" })).toBeVisible();
    await expect.element(session.getByRole("group", { name: "Course depth" })).toBeVisible();
    await expect.element(check.getByTestId("learn-check-status")).toBeVisible();
    const sections = [module, actions, session, check].map((section) => section.element());
    expect(sections.map((section) => section.parentElement)).toEqual(
      sections.map(() => sections[0]!.parentElement),
    );
    expect(sections.map((section) => getComputedStyle(section).borderTopWidth)).toEqual([
      "0px",
      "1px",
      "1px",
      "1px",
    ]);
  });

  it("moves a pinned lesson zoom to the new depth's default and restores it when the change fails", async () => {
    const client = await reset();
    const onZoomChange = vi.fn();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace projectId={PROJECT} zoomLevel="cue" onZoomChange={onZoomChange} />,
    );
    const depth = page.getByRole("group", { name: "Course depth" });
    await expect
      .element(depth.getByRole("button", { name: "Standard" }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(depth.getByRole("button", { name: "Guided" }));
    await expect.poll(() => client.setDepth.mock.calls.length).toBe(1);
    expect(onZoomChange.mock.calls).toEqual([["material"]]);
    await expect
      .element(depth.getByRole("button", { name: "Guided" }))
      .toHaveAttribute("aria-pressed", "true");

    onZoomChange.mockClear();
    client.setDepth.mockResolvedValueOnce({ ok: false, message: "Depth is locked" });
    await userEvent.click(depth.getByRole("button", { name: "Fast-Track" }));
    await expect.poll(() => onZoomChange.mock.calls).toEqual([["cue"], ["cue"]]);
    await expect
      .element(depth.getByRole("button", { name: "Guided" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("opens a lesson on the center stage and puts zoom and Ask Tutor inside course details", async () => {
    await reset(makeTree("guided"));
    tutor.canUseTutor = true;
    const onZoomChange = vi.fn();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace projectId={PROJECT} onZoomChange={onZoomChange} />,
    );
    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    const details = page.getByTestId("learn-course-details");
    await expect.element(breadcrumb).toHaveTextContent("blender/Hard Surface Modeling");
    expect(breadcrumb.element().textContent).not.toContain("Learn");
    await expect.element(details.getByRole("button", { name: "Open Lesson" })).toBeVisible();
    await expect.element(details.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    await expect
      .element(details.getByRole("group", { name: "Zoom level" }))
      .not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Open Bevel & Weighted Normals" }));
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader).toBeVisible();
    await expect
      .element(breadcrumb)
      .toHaveTextContent("blender/Hard Surface Modeling/Bevel & Weighted Normals");
    await expect.element(reader.getByRole("group", { name: "Zoom level" })).not.toBeInTheDocument();
    await expect.element(reader.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();

    await expect
      .element(details.getByRole("button", { name: "Open Lesson" }))
      .not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    // Guided opens lessons at full material.
    await expect
      .element(details.getByRole("button", { name: "Material", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(details.getByRole("button", { name: "Sheet", exact: true }));
    expect(onZoomChange).toHaveBeenCalledWith("sheet");

    await userEvent.click(page.getByRole("button", { name: "Hard Surface Modeling" }));
    await expect.element(page.getByTestId("learn-skill-tree")).toBeVisible();
    await expect.element(reader).not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Open Lesson" })).toBeVisible();
    await expect
      .element(details.getByRole("group", { name: "Zoom level" }))
      .not.toBeInTheDocument();

    await userEvent.click(details.getByRole("button", { name: "Open Lesson" }));
    await expect.element(reader).toBeVisible();
    await expect
      .element(details.getByRole("button", { name: "Open Lesson" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Skill Tree" }));
    await expect.element(page.getByTestId("learn-skill-tree")).toBeVisible();
  });

  it("shows session setup once, in the details card, and hides an empty practice queue", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const details = page.getByTestId("learn-course-details");
    await expect.element(details).toBeVisible();
    expect(page.getByRole("group", { name: "Course depth" }).elements()).toHaveLength(1);
    expect(page.getByRole("button", { name: "Change target app" }).elements()).toHaveLength(1);
    await expect.element(page.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
    expect(page.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(1);
    await expect.element(page.getByText("Regenerate")).not.toBeInTheDocument();
    await expect.element(page.getByText(/Practice Queue/)).not.toBeInTheDocument();
    await expect.element(page.getByText(/FSRS|Retrievability/)).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Hide course details" }).first());
    await expect.element(details).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Show course details" }));
    await expect.element(details).toBeVisible();
  });

  it("merges due reviews and open mistakes into one practice queue", async () => {
    await reset(
      makeTree("standard", {
        mistakes: [
          {
            id: "mistake-1",
            nodeSlug: "bevel",
            category: "application",
            summary: "Beveled before applying scale",
            status: "active",
            cleanReps: 0,
            requiredCleanReps: 2,
            createdAt: "2026-11-28T00:00:00.000Z",
            updatedAt: "2026-11-28T00:00:00.000Z",
          },
        ],
      }),
    );
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const queue = page.getByRole("button", { name: "Practice Queue · 1" });
    await expect.element(queue).toBeVisible();
    await userEvent.click(queue);
    await expect.element(page.getByText("Beveled before applying scale")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Practice", exact: true }));
    await expect.element(page.getByTestId("learn-lesson-reader")).toBeVisible();
  });

  it("lists the project's threads in the thread list and opens them as a chat room in place", async () => {
    await reset();
    tutor.canUseTutor = true;
    const startNewTutorThread = vi.fn(async () => {
      tutor.activeTutorThreadId = ThreadId.make("started");
      return tutor.activeTutorThreadId;
    });
    tutor.startNewTutorThread = startNewTutorThread;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const list = page.getByTestId("embedded-thread-list");
    const listTrigger = page.getByRole("button", { name: "Thread list" });
    await expect
      .element(list)
      .toHaveAttribute("data-project", scopedProjectKey(scopeProjectRef(ENVIRONMENT, PROJECT)));
    expect(list.element().closest("[data-app-sidebar]")).not.toBeNull();
    await expect.element(listTrigger).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("picked");
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(listTrigger).toBeVisible();

    await userEvent.click(listTrigger);
    await expect.element(list).toHaveAttribute("data-active", "picked");
    await expect.element(listTrigger).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Embedded new thread" }));
    await expect
      .poll(() => page.getByTestId("learn-chat-room").query()?.getAttribute("data-draft"))
      .toMatch(/.+/);
    expect(startNewTutorThread).not.toHaveBeenCalled();
  });

  it("keeps Hands-On and the details toggle in the header, and the panel controls at the top right", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const header = page.elementLocator(document.querySelector("header")!);
    await expect.element(header.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
    const details = header.getByRole("button", { name: "Hide course details" });
    await expect.element(details).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(details);
    await expect
      .element(header.getByRole("button", { name: "Show course details" }))
      .toHaveAttribute("aria-pressed", "false");

    const toggle = page.getByRole("button", { name: "Show threads" });
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.element().closest("[data-workspace-titlebar-controls]")).not.toBeNull();
    expect(page.getByRole("button", { name: "Toggle terminal drawer" }).elements()).toHaveLength(0);

    await userEvent.click(toggle);
    const sidebar = page.getByTestId("learn-threads-sidebar");
    await expect.element(sidebar).toBeVisible();
    const hide = page.getByRole("button", { name: "Hide threads" });
    await expect.element(hide).toHaveAttribute("aria-pressed", "true");
    expect(hide.element().closest("[data-workspace-titlebar-controls]")).not.toBeNull();
    // One way to close the panel: the toggle beside the window controls.
    expect(page.getByRole("button", { name: "Close threads" }).elements()).toHaveLength(0);

    await userEvent.click(page.getByRole("button", { name: "Maximize panel" }));
    await expect
      .element(page.getByRole("button", { name: "Restore panel size" }))
      .toHaveAttribute("aria-pressed", "true");
    const panel = document.querySelector<HTMLElement>("[data-preview-panel-mode='inline']")!;
    expect(panel.dataset.previewPanelMaximized).toBe("true");
    await userEvent.click(page.getByRole("button", { name: "Restore panel size" }));
    await expect.poll(() => panel.dataset.previewPanelMaximized).toBe("false");

    await userEvent.click(hide);
    await expect.element(sidebar).not.toBeInTheDocument();
  });

  it("resizes the threads panel from its edge and remembers the width", async () => {
    await reset();
    tutor.canUseTutor = true;
    localStorage.removeItem("t3code:learn-threads-panel-width");
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await expect.element(page.getByTestId("learn-threads-sidebar")).toBeVisible();

    const panel = document.querySelector<HTMLElement>("[data-preview-panel-mode='inline']")!;
    const handle = panel.querySelector<HTMLElement>('[role="separator"]')!;
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");
    // Synthetic drag events have no active browser pointer to capture.
    using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
    const pointer = { bubbles: true, pointerId: 1, button: 0 };
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: 900 }));
      handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: 800 }));
    });
    expect(localStorage.getItem("t3code:learn-threads-panel-width")).toBe("580");
    localStorage.removeItem("t3code:learn-threads-panel-width");
  });

  it("opens threads as tabs, switches and closes them, and walks back through the breadcrumb", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const tab = (threadId: string) =>
      document.querySelector<HTMLElement>(`[data-learn-thread-tab="${threadId}"]`);
    const room = page.getByTestId("learn-chat-room");
    const listTrigger = page.getByRole("button", { name: "Thread list" });
    await expect.element(listTrigger).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("picked");
    await expect.poll(() => tab("picked")?.dataset.activeTab).toBe("true");
    await expect.element(listTrigger).toBeVisible();

    const breadcrumb = page.getByRole("navigation", { name: "Thread breadcrumb" });
    await expect.element(breadcrumb).toHaveTextContent("ThreadsNew thread");
    expect(breadcrumb.element().querySelector("[aria-current='page']")?.textContent).toBe(
      "New thread",
    );
    await userEvent.click(breadcrumb.getByRole("button", { name: "Threads" }));
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    await expect.element(breadcrumb).not.toBeInTheDocument();
    await expect.element(listTrigger).not.toBeInTheDocument();
    expect(tab("picked")?.dataset.activeTab).toBe("false");

    sidebarPicks.threadId = "second";
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("second");
    await expect.poll(() => tab("second")?.dataset.activeTab).toBe("true");

    await userEvent.click(listTrigger);
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    await expect.element(listTrigger).not.toBeInTheDocument();
    expect(tab("picked")).not.toBeNull();
    expect(tab("second")?.dataset.activeTab).toBe("false");

    await userEvent.click(tab("picked")!.querySelector<HTMLElement>("button[aria-pressed]")!);
    await expect.element(room).toHaveTextContent("picked");

    await act(() => {
      tab("picked")!.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    });
    await expect.element(room).toHaveTextContent("second");
    expect(tab("picked")).toBeNull();

    await userEvent.click(
      tab("second")!.querySelector<HTMLElement>("button[aria-label='Close New thread']")!,
    );
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    expect(tab("second")).toBeNull();
  });

  it("scrolls overflowing thread tabs with arrows and keeps the active tab in view", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    const threadIds = Array.from({ length: 12 }, (_, index) => `overflow-${index}`);
    await act(() => {
      useLearnStudioStore
        .getState()
        .setThreadTabs(
          threadIds.map((threadId) => ({ kind: "thread", threadId: ThreadId.make(threadId) })),
        );
    });
    sidebarPicks.threadId = threadIds.at(-1)!;
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("overflow-11");

    const scrollLeft = page.getByRole("button", { name: "Scroll tabs left" });
    const scrollRight = page.getByRole("button", { name: "Scroll tabs right" });
    await expect.element(scrollLeft).toBeVisible();
    await expect.element(scrollRight).toBeVisible();
    const viewport = document.querySelector<HTMLElement>(
      "[data-testid='learn-threads-sidebar'] [data-right-panel-tab-list] [data-slot='scroll-area-viewport']",
    )!;
    await expect.poll(() => viewport.scrollLeft).toBeGreaterThan(0);
    const activeTab = document.querySelector<HTMLElement>('[data-learn-thread-tab="overflow-11"]')!;
    expect(activeTab.dataset.activeTab).toBe("true");
    expect(activeTab.getBoundingClientRect().right).toBeLessThanOrEqual(
      viewport.getBoundingClientRect().right + 1,
    );
    await expect.element(scrollLeft).toBeEnabled();

    const scrolledTo = viewport.scrollLeft;
    await userEvent.click(scrollLeft);
    await expect.poll(() => viewport.scrollLeft).toBeLessThan(scrolledTo);
  });

  it("starts New thread as a client draft that keeps its tab once typed and becomes its thread when sent", async () => {
    await reset();
    tutor.canUseTutor = true;
    const startNewTutorThread = vi.fn(async () => null);
    tutor.startNewTutorThread = startNewTutorThread;
    const selectTutorThread = vi.fn();
    tutor.selectTutorThread = selectTutorThread;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} />, { router: "/learn" });
    const navigate = vi.spyOn(screen.router!, "navigate");
    const draftTab = (draftId: string) =>
      document.querySelector<HTMLElement>(`[data-learn-thread-tab="draft:${draftId}"]`);
    const room = page.getByTestId("learn-chat-room");
    const list = page.getByTestId("embedded-thread-list");
    const listTrigger = page.getByRole("button", { name: "Thread list" });
    const newThread = page.getByRole("button", { name: "Embedded new thread" });
    const shownDraft = () => room.query()?.getAttribute("data-draft") ?? "";

    await userEvent.click(newThread);
    await expect.poll(shownDraft).not.toBe("");
    const firstDraftId = shownDraft() as DraftId;
    const firstSession = useComposerDraftStore.getState().getDraftSession(firstDraftId);
    expect(firstSession).toMatchObject({ environmentId: ENVIRONMENT, projectId: PROJECT });
    await expect.element(room).toHaveTextContent(firstSession!.threadId);
    await expect.poll(() => draftTab(firstDraftId)?.dataset.activeTab).toBe("true");
    await expect
      .element(page.getByRole("navigation", { name: "Thread breadcrumb" }))
      .toHaveTextContent("ThreadsNew thread");
    expect(startNewTutorThread).not.toHaveBeenCalled();

    // An untouched draft leaves with the chat, and New thread opens it again.
    await userEvent.click(listTrigger);
    await expect.element(list).toBeVisible();
    expect(draftTab(firstDraftId)).toBeNull();
    await userEvent.click(newThread);
    await expect.poll(shownDraft).toBe(firstDraftId);

    // A typed draft keeps its tab, titled by its prompt, and opens again from the list or its tab.
    await act(() => useComposerDraftStore.getState().setPrompt(firstDraftId, "Explain bevels"));
    await expect.poll(() => draftTab(firstDraftId)?.textContent).toBe("Explain bevels");
    await userEvent.click(listTrigger);
    await expect.element(list).toHaveAttribute("data-active-draft", firstDraftId);
    await expect.poll(() => draftTab(firstDraftId)?.dataset.activeTab).toBe("false");
    sidebarPicks.draftId = firstDraftId;
    await userEvent.click(page.getByRole("button", { name: "Pick draft" }));
    await expect.poll(shownDraft).toBe(firstDraftId);
    await userEvent.click(listTrigger);
    await userEvent.click(
      draftTab(firstDraftId)!.querySelector<HTMLElement>("button[aria-pressed]")!,
    );
    await expect.poll(shownDraft).toBe(firstDraftId);

    await userEvent.click(listTrigger);
    await userEvent.click(newThread);
    await expect.poll(shownDraft).not.toBe(firstDraftId);
    const secondDraftId = shownDraft();
    expect(secondDraftId).not.toBe("");
    expect(draftTab(firstDraftId)).not.toBeNull();
    expect(useComposerDraftStore.getState().getDraftSession(firstDraftId)).not.toBeNull();

    // Sending promotes the draft: its tab and room become the thread's, in place.
    await userEvent.click(
      draftTab(firstDraftId)!.querySelector<HTMLElement>("button[aria-pressed]")!,
    );
    await expect.poll(shownDraft).toBe(firstDraftId);
    const mountBefore = room.element().getAttribute("data-mount");
    const threadId = firstSession!.threadId;
    await act(() => {
      const store = useComposerDraftStore.getState();
      store.markDraftThreadPromoting(firstDraftId);
      store.finalizePromotedDraftThread(firstDraftId);
    });
    await expect.poll(shownDraft).toBe("");
    await expect.element(room).toHaveTextContent(threadId);
    expect(room.element().getAttribute("data-mount")).toBe(mountBefore);
    await expect
      .poll(
        () =>
          document.querySelector<HTMLElement>(`[data-learn-thread-tab="${threadId}"]`)?.dataset
            .activeTab,
      )
      .toBe("true");
    expect(draftTab(firstDraftId)).toBeNull();
    expect(selectTutorThread).toHaveBeenCalledWith(threadId);
    expect(useLearnStudioStore.getState().activeDraftId).toBeNull();
    expect(useLearnStudioStore.getState().threadTabs).toContainEqual({ kind: "thread", threadId });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.router!.state.location.pathname).toBe("/learn");
  });

  it("offers to add a project when there is no workspace", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace workspaceRoot={null} />);
    await expect.element(page.getByRole("button", { name: "Add project" })).toBeVisible();
  });

  it("builds a route from the details card, steps along it, and leaves it with Escape", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const details = page.getByTestId("learn-course-details");
    await expect.element(details.getByTestId("learn-details-blocked")).toBeVisible();
    await userEvent.click(details.getByRole("button", { name: "Bevel & Weighted Normals" }));
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }));
    await userEvent.click(details.getByRole("button", { name: "Build route to here" }));
    const hud = page.getByTestId("learn-route-hud");
    await expect.element(hud).toHaveAttribute("data-route-goal", "boolean");
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("boolean");
    // The route opens on its first step still to do, not on the goal it leads to.
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(page.getByRole("button", { name: /^Quick Tips, / }))
      .not.toBeInTheDocument();

    await userEvent.keyboard("]");
    await expect
      .element(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("[[");
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard("{Escape}");
    await expect.element(hud).not.toHaveAttribute("data-route-goal");
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    await expect.element(page.getByRole("button", { name: /^Quick Tips, / })).toBeVisible();
  });

  it("lets a locked lesson be read and builds its route from the banner", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const banner = page.getByTestId("learn-locked-lesson-banner");
    await expect.element(banner).toBeVisible();
    await expect
      .element(banner.getByRole("button", { name: "Bevel & Weighted Normals" }))
      .toBeVisible();
    await userEvent.click(banner.getByRole("button", { name: "Build route (3 steps)" }));

    await expect.element(page.getByTestId("learn-lesson-reader")).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId("learn-route-hud"))
      .toHaveAttribute("data-route-goal", "boolean");
    expect(useLearnStudioStore.getState().lessonOpen).toBe(false);
  });

  it("filters to core modules and drops the Core filter when side missions disappear", async () => {
    const client = await reset(makeRouteTree(), LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="bevel" />);

    await userEvent.click(page.getByRole("button", { name: "Core" }));
    expect(useLearnStudioStore.getState().selectedFilter).toBe("core");
    await expect
      .element(page.getByRole("button", { name: /^Quick Tips, / }))
      .toHaveClass(/opacity-35/);

    // A check refreshes the tree; this one comes back without its side mission.
    const coreOnly = makeRouteTree();
    client.getTree.mockResolvedValue({
      ok: true,
      data: { ...coreOnly, nodes: coreOnly.nodes.filter((node) => node.slug !== "tips") },
    });
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "C", code: "KeyC", shiftKey: true, ...MOD }),
    );
    await expect.element(page.getByRole("button", { name: "Core" })).not.toBeInTheDocument();
    expect(useLearnStudioStore.getState().selectedFilter).toBe("all");
  });
});
