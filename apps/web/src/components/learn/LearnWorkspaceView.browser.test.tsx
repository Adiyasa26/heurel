import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import type {
  LearnCourseDepth,
  LearnNodeDocument,
  LearnPatchRecord,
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
const tutor = vi.hoisted(() => ({
  canUseTutor: false,
  busy: false,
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
        busy: tutor.busy,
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
    readonly readNode: ReturnType<typeof vi.fn>;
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
  background = false,
}: {
  readonly workspaceRoot?: string | null;
  readonly projectId?: ProjectId | null;
  readonly zoomLevel?: LearnZoomLevel | undefined;
  readonly onZoomChange?: (zoom: LearnZoomLevel) => void;
  readonly initialNodeSlug?: string;
  /** Moves the URL's node with the selection, as the Learn route does. */
  readonly followSelection?: boolean;
  readonly background?: boolean;
}) {
  const [nodeSlug, setNodeSlug] = useState(initialNodeSlug);
  return (
    <SharedTooltipProvider>
      <LearnWorkspaceView
        environmentId={ENVIRONMENT}
        workspaceRoot={workspaceRoot}
        projectId={projectId}
        projectName="blender"
        background={background}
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

/** The tab bar's New thread button. */
function tabBarNewThread() {
  return document.querySelector<HTMLElement>(
    "[data-testid='learn-threads-sidebar'] [data-right-panel-tabbar] button[aria-label='New thread']",
  );
}

function threadsCrumb() {
  return page
    .getByRole("navigation", { name: "Thread breadcrumb" })
    .getByRole("button", { name: "Threads" });
}

async function widenViewport(width = 1400, height = 900) {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

const INITIAL_DRAFT_STATE = useComposerDraftStore.getState();

async function reset(tree = makeTree(), node: LearnNodeDocument = NODE) {
  useLearnStudioStore.getState().reset();
  useComposerDraftStore.setState(INITIAL_DRAFT_STATE, true);
  tutor.canUseTutor = false;
  tutor.busy = false;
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
    useLearnStudioStore.getState().setLessonOpen(true);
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
    await expect
      .element(
        page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Hard Surface Modeling"),
      )
      .toBeVisible();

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
    await expect
      .element(
        page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Hard Surface Modeling"),
      )
      .toBeVisible();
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

  it("ignores Learn shortcuts and keeps the Hands-On preview open while backgrounded", async () => {
    await reset();
    useLearnStudioStore.getState().setHandsOnPreviewOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace background />);
    const preview = page.getByTestId("learn-hands-on-preview");
    await expect.element(preview).toBeInTheDocument();
    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
    using endHandsOn = vi.spyOn(desktopLearnOverlay, "endHandsOn");

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));

    expect(startHandsOn).not.toHaveBeenCalled();
    expect(endHandsOn).not.toHaveBeenCalled();
    expect(useLearnStudioStore.getState().handsOnPreviewOpen).toBe(true);
    await expect.element(preview).toBeInTheDocument();
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
  });

  it("re-reads the course when a Hands-On session ends", async () => {
    const client = await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect
      .element(
        page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Hard Surface Modeling"),
      )
      .toBeVisible();
    await desktopLearnOverlay.startHandsOn({ workspaceRoot: "/workspace/blender" });
    await expect.element(page.getByRole("button", { name: /Stop Hands-On/ }).first()).toBeVisible();
    const loadsBefore = client.getTree.mock.calls.length;

    await desktopLearnOverlay.endHandsOn();
    await expect.poll(() => client.getTree.mock.calls.length).toBe(loadsBefore + 1);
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
    const summary = page.getByTestId("learn-check-list-summary");
    const twin = page.getByTestId("learn-check-status-twin-rep");
    {
      await reset(makeTree(), { ...NODE, lastCheck: passed, twinRep });
      useLearnStudioStore.getState().setLessonOpen(true);
      await using _screen = await render(<Workspace />);
      await expect.element(summary).toHaveTextContent("Rep 2 pending");
      await userEvent.click(page.getByTestId("learn-check-list-toggle"));
      await expect.element(twin).toHaveAttribute("data-state", "pending");
      await expect.element(twin).toMatchTextContent(/Rep 2 · Unassisted Twin-Rep/);
    }
    await reset(makeTree(), {
      ...NODE,
      lastCheck: passed,
      twinRep: {
        ...twinRep,
        lastCheck: { ...passed, passed: false, exitCode: 1, output: "FAIL second edge\n" },
      },
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _screen = await render(<Workspace />);
    await expect.element(summary).toHaveTextContent("1/1 failed");
    await userEvent.click(page.getByTestId("learn-check-list-toggle"));
    await expect.element(twin).toHaveAttribute("data-state", "failed");
    await expect.element(status).toMatchTextContent(/second edge/);
  });

  it("separates project selector, collapsible project, and module sections in tree view and focuses on module check in lesson view", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const details = page.getByTestId("learn-course-details");
    const pickerSection = details.getByRole("region", { name: "Select project" });
    const project = details.getByRole("region", { name: "Project" });
    const module = details.getByRole("region", { name: "Module" });
    const projectToggle = project.getByTestId("learn-details-project-toggle");
    const moduleToggle = module.getByTestId("learn-details-module-toggle");
    const sections = [pickerSection, project, module].map((section) => section.element());
    expect(sections.map((section) => section.parentElement)).toEqual(
      sections.map(() => sections[0]!.parentElement),
    );
    expect(sections.map((section) => getComputedStyle(section).borderTopWidth)).toEqual([
      "0px",
      "1px",
      "1px",
    ]);

    await expect.element(pickerSection.getByTestId("learn-project-row")).toBeVisible();
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(project.getByRole("heading", { name: "Hard Surface Modeling" }))
      .toBeVisible();
    await expect.element(project.getByRole("button", { name: "Course options" })).toBeVisible();

    const mastery = project.getByTestId("learn-details-mastery");
    await expect.element(mastery).toBeVisible();
    await expect
      .element(mastery.getByRole("progressbar", { name: "Course mastery" }))
      .toBeInTheDocument();
    expect(project.element().querySelector("section")).toBeNull();
    expect(getComputedStyle(mastery.element()).borderTopWidth).toBe("0px");

    await expect.element(module.getByRole("button", { name: "Open lesson" })).toBeVisible();
    await expect
      .element(module.getByRole("button", { name: /Start Hands-On/ }))
      .not.toBeInTheDocument();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-check-list-section")).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-check-list-toggle")).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-details-mastery")).not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-open-in")).not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-open-native-app")).not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: "Change target app" }))
      .not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: /^Reveal in / }))
      .not.toBeInTheDocument();

    // Project and Module collapse and expand independently (no accordion mutual exclusion).
    await userEvent.click(projectToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(module.getByRole("button", { name: "Open lesson" })).toBeVisible();

    await userEvent.click(moduleToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(projectToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(moduleToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "true");

    // Opening a module hides Project + Mastery + the Module toggle and shows Ask Tutor + Check list.
    await userEvent.click(module.getByRole("button", { name: "Open lesson" }));
    await expect.element(pickerSection.getByTestId("learn-project-row")).toBeVisible();
    await expect.element(details.getByRole("region", { name: "Project" })).not.toBeInTheDocument();
    await expect
      .element(details.getByTestId("learn-details-project-toggle"))
      .not.toBeInTheDocument();
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-details-mastery")).not.toBeInTheDocument();
    await expect.element(module.getByRole("button", { name: "Back to Skill Tree" })).toBeVisible();
    await expect.element(module.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
    await expect.element(module.getByRole("group", { name: "Zoom level" })).toBeVisible();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    const checkSection = module.getByTestId("learn-check-list-section");
    await expect.element(checkSection.getByTestId("learn-check-list-toggle")).toBeVisible();
    expect(getComputedStyle(checkSection.element()).borderTopWidth).toBe("0px");

    await userEvent.click(module.getByRole("button", { name: "Back to Skill Tree" }));
    await expect
      .element(details.getByTestId("learn-details-project-toggle"))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .toHaveAttribute("aria-expanded", "true");
    await expect.element(details.getByTestId("learn-details-mastery")).toBeVisible();
    await expect
      .element(module.getByRole("button", { name: /Start Hands-On/ }))
      .not.toBeInTheDocument();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-check-list-toggle")).not.toBeInTheDocument();
  });

  it("collapses the check list to its summary and pages long lists in", async () => {
    const steps = Array.from({ length: 8 }, (_, index) => ({
      id: `step-${index + 1}`,
      title: `Step ${index + 1}`,
      done: false,
    }));
    await reset(makeTree(), { ...NODE, steps });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const toggle = page.getByTestId("learn-check-list-toggle");
    const list = page.getByTestId("learn-check-status");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(page.getByTestId("learn-check-list-summary"))
      .toHaveTextContent("Not checked");
    await expect.element(list).not.toBeInTheDocument();

    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(6);
    await userEvent.click(page.getByRole("button", { name: "Show 2 more" }));
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(8);
    await expect
      .element(page.getByRole("button", { name: /^Show \d+ more$/ }))
      .not.toBeInTheDocument();
    await expect.element(list).toHaveFocus();

    await userEvent.click(toggle);
    await expect.element(list).not.toBeInTheDocument();
  });

  it("offers the project picker, course options, and Up next in the project section", async () => {
    await reset(makeRouteTree(), { ...NODE, slug: "basics", title: "Viewport Basics" });
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace projectId={PROJECT} initialNodeSlug="basics" followSelection />,
    );
    const details = page.getByTestId("learn-course-details");
    const picker = details
      .getByRole("region", { name: "Select project" })
      .getByTestId("learn-project-row");
    await expect.element(picker).toHaveAccessibleName("Select project");
    await userEvent.click(picker);
    await expect.element(picker).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");

    const project = details.getByRole("region", { name: "Project" });

    await userEvent.click(project.getByRole("button", { name: "Course options" }));
    await expect.element(page.getByRole("menuitem", { name: "Generate Course" })).toBeVisible();
    await expect
      .element(page.getByRole("menuitemradio", { name: "Standard" }))
      .toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Escape}");

    const upNext = project.getByTestId("learn-details-up-next");
    await expect.element(upNext).toHaveTextContent("Up nextBevel & Weighted Normals");
    await userEvent.click(upNext);
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(project.getByRole("button", { name: /Recommended path/ }));
    await expect
      .element(project.getByTestId("learn-route-hud"))
      .toHaveAttribute("data-route-goal", "boolean");
    await expect.element(project.getByText("Route to Clean Boolean Cutouts")).toBeVisible();
    await expect.element(project.getByText("1 of 3 owned")).toBeVisible();
    await expect.element(page.getByTestId("learn-route-fallback")).not.toBeInTheDocument();
    await userEvent.click(project.getByRole("button", { name: "Exit route" }));
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
  });

  it("moves a pinned lesson zoom to the new depth's default and restores it when the change fails", async () => {
    const client = await reset();
    const onZoomChange = vi.fn();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace projectId={PROJECT} zoomLevel="cue" onZoomChange={onZoomChange} />,
    );
    const options = page.getByRole("button", { name: "Course options" });
    const depth = (name: string) =>
      page.getByRole("group", { name: "Course depth" }).getByRole("menuitemradio", { name });
    await userEvent.click(options);
    await expect.element(depth("Standard")).toHaveAttribute("aria-checked", "true");

    await userEvent.click(depth("Guided"));
    await expect.poll(() => client.setDepth.mock.calls.length).toBe(1);
    expect(onZoomChange.mock.calls).toEqual([["material"]]);
    await userEvent.click(options);
    await expect.element(depth("Guided")).toHaveAttribute("aria-checked", "true");

    onZoomChange.mockClear();
    client.setDepth.mockResolvedValueOnce({ ok: false, message: "Depth is locked" });
    await userEvent.click(depth("Fast-Track"));
    await expect.poll(() => onZoomChange.mock.calls).toEqual([["cue"], ["cue"]]);
    await userEvent.click(options);
    await expect.element(depth("Guided")).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Escape}");
  });

  it("opens a lesson on the center stage with zoom, steps, and Ask Tutor in course details", async () => {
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
    const openLesson = details.getByRole("button", { name: "Open lesson" });
    await expect.element(openLesson).toBeVisible();
    await expect
      .element(details.getByRole("button", { name: "Ask Tutor" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("group", { name: "Zoom level" })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Open Bevel & Weighted Normals" }));
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader).toBeVisible();
    await expect
      .element(breadcrumb)
      .toHaveTextContent("blender/Hard Surface Modeling/Bevel & Weighted Normals");
    await expect.element(reader.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();
    await expect.element(openLesson).not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Ask Tutor" })).toBeVisible();

    expect(reader.getByTestId("learn-lesson-toolbar").elements()).toHaveLength(0);
    expect(reader.getByRole("group", { name: "Zoom level" }).elements()).toHaveLength(0);
    // The scroller spans the stage so its scrollbar sits on the right edge, under the card;
    // only the prose inside it keeps clear of the card.
    const readerBox = (reader.element() as HTMLElement).getBoundingClientRect();
    const detailsBox = (details.element() as HTMLElement).getBoundingClientRect();
    expect(readerBox.right).toBeGreaterThan(detailsBox.right);
    expect(
      (reader.element() as HTMLElement).style.getPropertyValue("--learn-lesson-inset-right"),
    ).toBe("");
    const content = reader.getByTestId("learn-lesson-content").element() as HTMLElement;
    expect(content.className).toContain("md:pe-(--learn-lesson-inset-right)");
    expect(content.style.getPropertyValue("--learn-lesson-inset-right")).not.toBe("");
    expect(Number.parseFloat(getComputedStyle(content).paddingRight)).toBeGreaterThanOrEqual(
      readerBox.right - detailsBox.left,
    );

    const zoom = details.getByRole("group", { name: "Zoom level" });
    // Guided opens lessons at full material.
    await expect
      .element(zoom.getByRole("button", { name: "Material", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(zoom.getByRole("button", { name: "Sheet", exact: true }));
    expect(onZoomChange).toHaveBeenCalledWith("sheet");
    await expect.element(details.getByTestId("learn-lesson-step")).toBeVisible();
    const back = details.getByRole("button", { name: "Back to Skill Tree" });
    await expect.element(back).toBeVisible();
    const title = details.getByRole("heading", { name: "Bevel & Weighted Normals" });
    const handsOn = details.getByRole("button", { name: /Start Hands-On/ });
    await expect.element(handsOn).toBeVisible();
    expect(back.element().getBoundingClientRect().bottom).toBeLessThan(
      title.element().getBoundingClientRect().top,
    );
    expect(title.element().getBoundingClientRect().bottom).toBeLessThan(
      handsOn.element().getBoundingClientRect().top,
    );
    expect(handsOn.element().getBoundingClientRect().bottom).toBeLessThan(
      zoom.element().getBoundingClientRect().top,
    );

    await userEvent.click(page.getByRole("button", { name: "Hard Surface Modeling" }));
    await expect.element(page.getByTestId("learn-skill-tree")).toBeVisible();
    await expect.element(reader).not.toBeInTheDocument();
    await expect.element(openLesson).toBeVisible();

    await userEvent.click(openLesson);
    await expect.element(reader).toBeVisible();
    await expect.element(openLesson).not.toBeInTheDocument();
    await userEvent.click(details.getByRole("button", { name: "Back to Skill Tree" }));
    await expect.element(page.getByTestId("learn-skill-tree")).toBeVisible();
    await expect
      .element(details.getByRole("group", { name: "Zoom level" }))
      .not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: "Ask Tutor" }))
      .not.toBeInTheDocument();

    // The Learn mark in the header also leaves the lesson for the tree.
    await userEvent.click(openLesson);
    await expect.element(reader).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Open T3 Learn" }));
    await expect.element(reader).not.toBeInTheDocument();
    await expect.element(page.getByTestId("learn-skill-tree")).toBeVisible();
  });

  it("steps through the course, or the active route, from the details card", async () => {
    await reset(makeRouteTree());
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="basics" followSelection />);
    const steps = page
      .getByTestId("learn-course-details")
      .getByRole("navigation", { name: "Lesson steps" });
    const step = steps.getByTestId("learn-lesson-step");
    const previous = steps.getByRole("button", { name: "Previous module" });
    const next = steps.getByRole("button", { name: "Next module" });
    await expect.element(step).toHaveTextContent("1 of 4");
    await expect.element(previous).toBeDisabled();
    await userEvent.click(next);
    await expect.element(step).toHaveTextContent("2 of 4");
    await expect.element(previous).toBeEnabled();
    await userEvent.click(previous);
    await expect.element(step).toHaveTextContent("1 of 4");

    await act(() => useLearnStudioStore.getState().setActiveRouteGoalSlug("boolean"));
    await expect.element(step).toHaveTextContent("1 of 3");
    await userEvent.click(next);
    await userEvent.click(next);
    await expect.element(step).toHaveTextContent("3 of 3");
    await expect.element(next).toBeDisabled();
  });

  it("shows session setup once, in the details card, and hides an empty practice queue", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const details = page.getByTestId("learn-course-details");
    await expect.element(details).toBeVisible();
    expect(page.getByRole("button", { name: "Course options" }).elements()).toHaveLength(1);
    expect(page.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    await expect.element(page.getByText("Regenerate")).not.toBeInTheDocument();
    await expect.element(page.getByText(/Practice Queue/)).not.toBeInTheDocument();
    await expect.element(page.getByText(/FSRS|Retrievability/)).not.toBeInTheDocument();

    // Only the header toggle hides the card, as with the thread details panel.
    expect(details.getByRole("button", { name: "Hide course details" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Hide course details" }));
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
    const queue = page
      .getByRole("region", { name: "Practice Queue" })
      .getByRole("button", { name: /^Practice Queue/ });
    await expect.element(queue).toHaveTextContent("Practice Queue1");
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
    await expect
      .element(list)
      .toHaveAttribute("data-project", scopedProjectKey(scopeProjectRef(ENVIRONMENT, PROJECT)));
    expect(list.element().closest("[data-app-sidebar]")).not.toBeNull();
    expect(tabBarNewThread()).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("picked");
    await expect.element(list).not.toBeInTheDocument();
    await expect.poll(tabBarNewThread).not.toBeNull();

    await userEvent.click(threadsCrumb());
    await expect.element(list).toHaveAttribute("data-active", "picked");
    expect(tabBarNewThread()).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Embedded new thread" }));
    await expect
      .poll(() => page.getByTestId("learn-chat-room").query()?.getAttribute("data-draft"))
      .toMatch(/.+/);
    expect(startNewTutorThread).not.toHaveBeenCalled();
  });

  it("starts a new thread from the tab bar on the thread list and while a chat is open", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const room = page.getByTestId("learn-chat-room");
    const draftId = () => room.query()?.getAttribute("data-draft") ?? "";
    const fromList = tabBarNewThread()!;
    expect(fromList).not.toBeNull();
    expect(fromList.querySelector("svg.lucide-plus")).not.toBeNull();
    expect(fromList.querySelector("svg.lucide-square-pen")).toBeNull();
    expect(fromList.hasAttribute("disabled")).toBe(false);

    await userEvent.click(fromList);
    await expect.poll(draftId).not.toBe("");
    const firstDraftId = draftId() as DraftId;
    await expect.element(page.getByTestId("embedded-thread-list")).not.toBeInTheDocument();
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(true);

    // Typing turns the untouched new-thread page into a draft, re-enabling the button.
    await act(() => useComposerDraftStore.getState().setPrompt(firstDraftId, "Explain ownership"));
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(false);

    await userEvent.click(tabBarNewThread()!);
    await expect.poll(() => draftId() !== "" && draftId() !== firstDraftId).toBe(true);
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(true);

    await userEvent.click(threadsCrumb());
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(false);
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("picked");
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(false);

    await userEvent.click(tabBarNewThread()!);
    await expect.poll(draftId).not.toBe("");
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(true);
    await expect.element(page.getByTestId("embedded-thread-list")).not.toBeInTheDocument();
  });

  it("disables the tab bar's New thread while the tutor is busy", async () => {
    await reset();
    tutor.canUseTutor = true;
    tutor.busy = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("picked");
    await expect.poll(tabBarNewThread).not.toBeNull();
    expect(tabBarNewThread()!.hasAttribute("disabled")).toBe(true);
  });

  it("clears the window controls, not a sidebar toggle, while the threads panel is maximized", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using screen = await render(
      <div data-sidebar-state="collapsed">
        <Workspace projectId={PROJECT} />
      </div>,
    );
    await userEvent.click(page.getByRole("button", { name: "Maximize panel" }));
    await expect
      .element(page.getByRole("button", { name: "Restore panel size" }))
      .toHaveAttribute("aria-pressed", "true");
    const tabBar = document.querySelector<HTMLElement>(
      "[data-testid='learn-threads-sidebar'] [data-right-panel-tabbar]",
    )!;
    expect(tabBar.className).toContain("pl-(--workspace-controls-left)");
    const controlsLeft = () => {
      const probe = document.createElement("div");
      probe.style.paddingLeft = "var(--workspace-controls-left)";
      tabBar.append(probe);
      const value = getComputedStyle(probe).paddingLeft;
      probe.remove();
      return value;
    };
    const wrapper = screen.container.querySelector<HTMLElement>("[data-sidebar-state]")!;
    for (const state of ["collapsed", "expanded"]) {
      wrapper.dataset.sidebarState = state;
      expect(getComputedStyle(tabBar).paddingLeft).toBe(controlsLeft());
    }
  });

  it("starts each module's check list collapsed at its first page", async () => {
    const steps = Array.from({ length: 8 }, (_, index) => ({
      id: `step-${index + 1}`,
      title: `Step ${index + 1}`,
      done: false,
    }));
    const client = await reset(makeRouteTree());
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true,
      data: { ...NODE, slug: nodeSlug, title: nodeSlug, steps },
    }));
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="basics" followSelection />);
    const toggle = page.getByTestId("learn-check-list-toggle");
    const list = page.getByTestId("learn-check-status");
    await userEvent.click(toggle);
    await userEvent.click(page.getByRole("button", { name: "Show 2 more" }));
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(8);

    await userEvent.click(page.getByRole("button", { name: "Next module" }));
    await expect.element(page.getByTestId("learn-lesson-step")).toHaveTextContent("2 of 4");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(list).not.toBeInTheDocument();
    await userEvent.click(toggle);
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(6);
  });

  it("keeps the module and check list steady while a node loads, and shows a visited node from cache", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: routeTree.nodes.map((node) =>
        node.slug === "tips" ? { ...node, cue: "Small habits, big wins." } : node,
      ),
    };
    const client = await reset(tree);
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setLessonOpen(true);
    const tipsRead = Promise.withResolvers<{ ok: true; data: LearnNodeDocument }>();
    let pendingRead: Promise<unknown> = tipsRead.promise;
    let bevelServed = false;
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => {
      if (nodeSlug !== "bevel" || bevelServed) return pendingRead;
      bevelServed = true;
      return { ok: true, data: NODE };
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} followSelection />);
    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Module" });
    const check = module.getByTestId("learn-check-list-section");
    await expect.element(module.getByText("Even chamfers.")).toBeVisible();

    await userEvent.click(details.getByRole("button", { name: "Previous module" }));
    await expect.element(module.getByRole("heading", { name: "Quick Tips" })).toBeVisible();
    await expect.element(module.getByText("Small habits, big wins.")).toBeVisible();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    await expect.element(check.getByTestId("learn-check-list-toggle")).toBeVisible();
    expect(check.getByTestId("learn-check-list-summary").element().textContent).toBe("");
    const loadingCheck = check.element();
    await userEvent.click(check.getByTestId("learn-check-list-toggle"));
    await expect.element(check.getByRole("status", { name: "Loading" })).toBeVisible();
    expect(check.getByText("Not checked yet").elements()).toHaveLength(0);

    await act(async () => {
      tipsRead.resolve({
        ok: true,
        data: {
          ...NODE,
          slug: "tips",
          title: "Quick Tips",
          zoomContent: { ...NODE.zoomContent, cue: "Small habits, big wins." },
          steps: [{ id: "snap", title: "Toggle snapping", done: false }],
        },
      });
    });
    await expect.element(check.getByText("Toggle snapping")).toBeVisible();
    expect(check.element()).toBe(loadingCheck);

    pendingRead = new Promise(() => {});
    await userEvent.click(details.getByRole("button", { name: "Next module" }));
    await expect
      .element(module.getByRole("heading", { name: "Bevel & Weighted Normals" }))
      .toBeVisible();
    await expect.element(module.getByText("Even chamfers.")).toBeVisible();
    await expect
      .element(check.getByTestId("learn-check-list-summary"))
      .toHaveTextContent("Not checked");
    await userEvent.click(check.getByTestId("learn-check-list-toggle"));
    await expect.element(check.getByText("Add a 3-segment Bevel")).toBeVisible();
    expect(client.readNode).toHaveBeenLastCalledWith(
      expect.objectContaining({ nodeSlug: "bevel" }),
    );
  });

  it("drops a module's re-anchoring when the lesson steps to another module", async () => {
    const orphaned: LearnPatchRecord = {
      id: "orphan-1",
      courseId: "hard-surface",
      nodeSlug: "basics",
      op: { op: "answer", explanation: "Frame the selection first." },
      status: "orphaned",
      summary: "Frame selection tip",
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    };
    const client = await reset(makeRouteTree());
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true,
      data: {
        ...NODE,
        slug: nodeSlug,
        title: nodeSlug,
        orphanedPatches: nodeSlug === "basics" ? [orphaned] : [],
      },
    }));
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="basics" followSelection />);
    await userEvent.click(page.getByRole("button", { name: /Orphaned overlay patches/ }));
    const reanchor = page.getByRole("button", { name: "Re-anchor" });
    await expect.element(reanchor).toBeVisible();
    // The orphaned list animates open, so a pointer click can land on the alert mid-transition.
    await act(() => (reanchor.element() as HTMLElement).click());
    const reanchoring = page.getByText(/Re-anchoring:/);
    await expect.element(reanchoring).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Next module" }));
    await expect.element(page.getByTestId("learn-lesson-step")).toHaveTextContent("2 of 4");
    await expect.element(page.getByTestId("learn-lesson-reader")).toHaveAccessibleName("tips");
    expect(reanchoring.elements()).toHaveLength(0);
  });

  it("puts the Learn mark first in the header, Settings, Usage, and details toggle at the right, and Hands-On in course details", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} />);
    const navigate = vi.spyOn(screen.router!, "navigate");
    const header = page.elementLocator(document.querySelector("header")!);
    const details = page.getByTestId("learn-course-details");
    expect(header.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    expect(details.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    await userEvent.click(details.getByRole("button", { name: "Open lesson" }));
    await expect.element(details.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
    expect(header.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);

    const brand = header.element().querySelector("[data-learn-header-brand]")!;
    expect(brand).not.toBeNull();
    expect(brand.querySelector("button[aria-label='Open T3 Learn']")).not.toBeNull();
    const breadcrumb = header.getByRole("navigation", { name: "Breadcrumb" }).element();
    const follows = (first: Element, second: Element) =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(brand, breadcrumb)).toBe(true);
    const settings = header.getByRole("button", { name: "Settings" }).element();
    const usage = header.getByRole("button", { name: "Usage" }).element();
    const detailsToggle = header.getByRole("button", { name: "Hide course details" }).element();
    expect(follows(breadcrumb, settings)).toBe(true);
    expect(follows(settings, usage)).toBe(true);
    expect(follows(usage, detailsToggle)).toBe(true);
    expect(header.getByRole("button", { name: "Pull requests" }).elements()).toHaveLength(0);
    expect(header.getByRole("button", { name: /^Issues/ }).elements()).toHaveLength(0);
    // The project picker lives in the details card now.
    expect(header.element().querySelector("[data-testid='learn-project-row']")).toBeNull();
    expect(header.getByLabelText(/^(Select project|Project: )/).elements()).toHaveLength(0);

    await userEvent.click(settings);
    expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ to: "/settings" }));
    await userEvent.click(usage);
    expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ to: "/usage" }));
  });

  it("keeps Hands-On in course details, the details toggle in the header, and the panel controls at the top right", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const header = page.elementLocator(document.querySelector("header")!);
    const detailsCard = page.getByTestId("learn-course-details");
    expect(detailsCard.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    expect(header.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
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
    expect(tabBarNewThread()).not.toBeNull();

    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("picked");
    await expect.poll(() => tab("picked")?.dataset.activeTab).toBe("true");
    await expect.poll(tabBarNewThread).not.toBeNull();

    const breadcrumb = page.getByRole("navigation", { name: "Thread breadcrumb" });
    await expect.element(breadcrumb).toHaveTextContent("ThreadsNew thread");
    expect(breadcrumb.element().querySelector("[aria-current='page']")?.textContent).toBe(
      "New thread",
    );
    await userEvent.click(breadcrumb.getByRole("button", { name: "Threads" }));
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    await expect.element(breadcrumb).not.toBeInTheDocument();
    expect(tabBarNewThread()).not.toBeNull();
    expect(tab("picked")?.dataset.activeTab).toBe("false");

    sidebarPicks.threadId = "second";
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("second");
    await expect.poll(() => tab("second")?.dataset.activeTab).toBe("true");

    await userEvent.click(threadsCrumb());
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    expect(tabBarNewThread()).not.toBeNull();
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
    await userEvent.click(threadsCrumb());
    await expect.element(list).toBeVisible();
    expect(draftTab(firstDraftId)).toBeNull();
    await userEvent.click(newThread);
    await expect.poll(shownDraft).toBe(firstDraftId);

    // A typed draft keeps its tab, titled by its prompt, and opens again from the list or its tab.
    await act(() => useComposerDraftStore.getState().setPrompt(firstDraftId, "Explain bevels"));
    await expect.poll(() => draftTab(firstDraftId)?.textContent).toBe("Explain bevels");
    await userEvent.click(threadsCrumb());
    await expect.element(list).toHaveAttribute("data-active-draft", firstDraftId);
    await expect.poll(() => draftTab(firstDraftId)?.dataset.activeTab).toBe("false");
    sidebarPicks.draftId = firstDraftId;
    await userEvent.click(page.getByRole("button", { name: "Pick draft" }));
    await expect.poll(shownDraft).toBe(firstDraftId);
    await userEvent.click(threadsCrumb());
    await userEvent.click(
      draftTab(firstDraftId)!.querySelector<HTMLElement>("button[aria-pressed]")!,
    );
    await expect.poll(shownDraft).toBe(firstDraftId);

    await userEvent.click(threadsCrumb());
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

  it("offers to pick or add a project when there is no workspace", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace workspaceRoot={null} />);
    await expect.element(page.getByText("Pick a project to open its course.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Add project" })).toBeVisible();
    const picker = page.getByLabelText("Select project");
    await expect.element(picker).toBeVisible();
    await userEvent.click(picker);
    await expect.element(picker).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(page.getByTestId("learn-course-details").elements()).toHaveLength(0);
  });

  it("offers the project picker, Generate Course, and the starter course when the course is missing", async () => {
    const client = await reset();
    client.getTree.mockResolvedValue({ ok: false, code: "not_found", message: "No course" });
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await expect
      .element(
        page.getByText("Generate a course with the AI Tutor, or start from the starter course."),
      )
      .toBeVisible();
    const picker = page.getByLabelText("Select project");
    const generate = page.getByRole("button", { name: "Generate Course" });
    await expect.element(picker).toBeVisible();
    await expect.element(generate).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Create Starter Course" })).toBeVisible();
    // The picker sits among the other calls to action at their size.
    expect(picker.element().getBoundingClientRect().height).toBe(
      generate.element().getBoundingClientRect().height,
    );
  });

  it("builds a route from the details card, steps along it, and leaves it with Escape", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Module" });
    const prerequisitesSection = module.getByTestId("learn-details-prerequisites");
    await expect.element(prerequisitesSection).toBeVisible();
    expect(getComputedStyle(prerequisitesSection.element()).borderTopWidth).toBe("0px");
    const needsFirst = prerequisitesSection.getByTestId("learn-details-blocked");
    await expect
      .element(prerequisitesSection.getByRole("button", { name: "Build route here" }))
      .toBeVisible();
    // Needs first starts collapsed with its count, like Previous agents in thread details.
    await expect.element(needsFirst).toHaveAttribute("aria-expanded", "false");
    await expect.element(needsFirst).toMatchTextContent(/^Needs first\s*1$/);
    expect(details.getByRole("list", { name: "Prerequisites" }).elements()).toHaveLength(0);
    await userEvent.click(needsFirst);
    await expect.element(needsFirst).toHaveAttribute("aria-expanded", "true");
    await expect.element(needsFirst).toHaveTextContent("Needs first");
    const prerequisites = details.getByRole("list", { name: "Prerequisites" });
    await expect.element(prerequisites).toBeVisible();
    await userEvent.click(prerequisites.getByRole("button", { name: "Bevel & Weighted Normals" }));
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }));
    // Switching modules resets the list to collapsed.
    await expect.element(needsFirst).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(details.getByRole("button", { name: "Build route here" }));
    await expect
      .element(details.getByTestId("learn-details-project-toggle"))
      .toHaveAttribute("aria-expanded", "true");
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
    await expect.poll(() => useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    expect(hud.query()?.getAttribute("data-route-goal") ?? null).toBeNull();
    await expect.element(page.getByRole("button", { name: /^Quick Tips, / })).toBeVisible();
  });

  it("opens an unlocked reading-only stub module instead of treating it as locked", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: [
        ...routeTree.nodes,
        {
          ...routeTree.nodes[1]!,
          slug: "notes",
          title: "Reading Notes",
          status: "stub",
          hasCheck: false,
        },
      ],
    };
    await reset(tree, {
      ...NODE,
      slug: "notes",
      title: "Reading Notes",
      status: "stub",
      hasCheck: false,
      prerequisites: ["basics"],
      steps: [],
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="notes" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Module" });
    await expect.element(module.getByRole("heading", { name: "Reading Notes" })).toBeVisible();
    await expect.element(module.getByRole("button", { name: "Open lesson" })).toBeVisible();
    await expect.element(page.getByTestId("learn-check-list-summary")).not.toBeInTheDocument();
    expect(details.getByRole("button", { name: "Build route here" }).elements()).toHaveLength(0);
    expect(details.getByRole("button", { name: /Read lesson/ }).elements()).toHaveLength(0);
    expect(details.getByText("Locked", { exact: true }).elements()).toHaveLength(0);

    await userEvent.click(module.getByRole("button", { name: "Open lesson" }));
    await expect
      .element(page.getByTestId("learn-check-list-summary"))
      .toHaveTextContent("No check");
  });

  it("makes the active route stand out in the course section", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const hud = page.getByTestId("learn-route-hud");
    await userEvent.click(
      page.getByTestId("learn-course-details").getByRole("button", { name: "Build route here" }),
    );
    await expect.element(hud).toHaveAttribute("data-route-goal", "boolean");
    await expect.element(hud).toHaveClass(/ring-primary\/40/);
    await expect.element(hud).toHaveClass(/bg-primary\/15/);
    await expect
      .element(hud.getByRole("button", { name: /Route to Clean Boolean Cutouts/ }))
      .toBeVisible();
    await expect.element(hud.getByRole("button", { name: "Exit route" })).toBeVisible();
  });

  it("turns the route split control into a menu when the active route is not the recommended path", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: [
        ...routeTree.nodes,
        {
          ...routeTree.nodes[2]!,
          slug: "shading",
          title: "Shading Cleanup",
          prerequisites: ["boolean"],
        },
      ],
    };
    await reset(tree, LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const hud = page.getByTestId("learn-route-hud");
    await userEvent.click(details.getByRole("button", { name: "Build route here" }));
    await expect.element(hud).toHaveAttribute("data-route-goal", "boolean");
    expect(hud.getByRole("button", { name: "Exit route" }).elements()).toHaveLength(0);

    const routeOptions = hud.getByRole("button", { name: "Route options" });
    await expect.element(routeOptions).toBeVisible();
    await userEvent.click(routeOptions);

    const recommendedItem = page.getByRole("menuitem", { name: "Recommended path" });
    const clearItem = page.getByRole("menuitem", { name: "Clear path" });
    await expect.element(recommendedItem).toBeVisible();
    await expect.element(clearItem).toBeVisible();

    await userEvent.click(recommendedItem);
    await expect.element(hud).toHaveAttribute("data-route-goal", "shading");
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("shading");
    expect(hud.getByRole("button", { name: "Route options" }).elements()).toHaveLength(0);
    await expect.element(hud.getByRole("button", { name: "Exit route" })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }));
    await userEvent.click(details.getByRole("button", { name: "Build route here" }));
    await expect.element(hud).toHaveAttribute("data-route-goal", "boolean");
    await userEvent.click(hud.getByRole("button", { name: "Route options" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Clear path" }));
    await expect.poll(() => useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    expect(hud.query()?.getAttribute("data-route-goal") ?? null).toBeNull();
    await expect.element(details.getByRole("button", { name: /Recommended path/ })).toBeVisible();
  });

  it("lists every unmet prerequisite up the tree under Needs first, in learning order", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: [
        ...routeTree.nodes,
        {
          ...routeTree.nodes[2]!,
          slug: "shading",
          title: "Shading Cleanup",
          prerequisites: ["boolean"],
        },
      ],
    };
    await reset(tree, { ...LOCKED_NODE, slug: "shading", title: "Shading Cleanup" });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="shading" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const needsFirst = details.getByTestId("learn-details-blocked");
    await expect.element(needsFirst).toMatchTextContent(/^Needs first\s*2$/);
    await userEvent.click(needsFirst);
    const prerequisites = details.getByRole("list", { name: "Prerequisites" });
    await expect.element(prerequisites).toBeVisible();
    expect(
      prerequisites
        .getByRole("button")
        .elements()
        .map((row) => row.textContent),
    ).toEqual(["Bevel & Weighted Normals", "Clean Boolean Cutouts"]);

    await userEvent.click(prerequisites.getByRole("button", { name: "Clean Boolean Cutouts" }));
    await expect
      .element(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("pages long Needs first lists from 2 items into a bounded scrollable list", async () => {
    const baseTree = makeRouteTree();
    const template = baseTree.nodes[2]!;
    const nodes: LearnTreeSnapshot["nodes"] = Array.from({ length: 11 }, (_, index) => {
      const stepNumber = index + 1;
      return {
        ...template,
        slug: `step-${stepNumber}`,
        title: `Step ${stepNumber}`,
        status: stepNumber === 1 ? "active" : "locked",
        prerequisites: stepNumber === 1 ? [] : [`step-${stepNumber - 1}`],
      };
    });
    const tree = makeTree("standard", { nodes });
    await reset(tree, {
      ...LOCKED_NODE,
      slug: "step-11",
      title: "Step 11",
      prerequisites: ["step-10"],
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="step-11" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const needsFirst = details.getByTestId("learn-details-blocked");
    await expect.element(needsFirst).toMatchTextContent(/^Needs first\s*10$/);
    await userEvent.click(needsFirst);

    const prerequisites = details.getByRole("list", { name: "Prerequisites" });
    await expect.element(prerequisites).toBeVisible();
    await expect.poll(() => prerequisites.element().querySelectorAll("li").length).toBe(2);
    expect(prerequisites.element().scrollHeight).toBeLessThanOrEqual(
      prerequisites.element().clientHeight,
    );

    await userEvent.click(details.getByRole("button", { name: "Show 6 more" }));
    await expect.poll(() => prerequisites.element().querySelectorAll("li").length).toBe(8);
    expect(prerequisites.element().scrollHeight).toBeGreaterThan(
      prerequisites.element().clientHeight,
    );

    await userEvent.click(details.getByRole("button", { name: "Show 2 more" }));
    await expect.poll(() => prerequisites.element().querySelectorAll("li").length).toBe(10);
    await expect
      .element(details.getByRole("button", { name: /^Show \d+ more$/ }))
      .not.toBeInTheDocument();
    await expect.element(prerequisites).toHaveFocus();
  });

  it("scrolls an overflowing course details card with a hover-only scrollbar", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    await using _viewport = await widenViewport(1400, 420);
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    await userEvent.hover(page.getByRole("navigation", { name: "Breadcrumb" }));
    const details = page.getByTestId("learn-course-details");
    await expect.element(details).toBeVisible();

    const viewport = () =>
      details.element().querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    const scrollbar = () =>
      details
        .element()
        .querySelector<HTMLElement>(
          '[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]',
        )!;

    await expect.poll(() => viewport().scrollHeight > viewport().clientHeight).toBe(true);
    expect(viewport().scrollWidth).toBeLessThanOrEqual(viewport().clientWidth);
    expect(scrollbar()).not.toBeNull();
    expect(scrollbar().hasAttribute("data-hovering")).toBe(false);
    await expect.poll(() => getComputedStyle(scrollbar()).opacity).toBe("0");

    await userEvent.hover(details);
    await expect.poll(() => scrollbar().hasAttribute("data-hovering")).toBe(true);
    await expect.poll(() => getComputedStyle(scrollbar()).opacity).toBe("1");
  });

  it("lets a locked lesson be read and builds its route from the banner", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const banner = page.getByTestId("learn-locked-lesson-banner");
    await expect.element(banner).toBeVisible();
    // While reading, the card keeps Build route beside the reader controls and drops Read lesson.
    const details = page.getByTestId("learn-course-details");
    await expect.element(details.getByRole("button", { name: "Build route here" })).toBeVisible();
    await expect.element(details.getByRole("group", { name: "Zoom level" })).toBeVisible();
    await expect.element(details.getByRole("button", { name: "Back to Skill Tree" })).toBeVisible();
    expect(details.getByRole("button", { name: /Read lesson/ }).elements()).toHaveLength(0);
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
    const client = await reset(makeRouteTree());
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
