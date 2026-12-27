import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnContextRecord } from "@heurel/contracts/composerContext";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type {
  DesktopLearnObservationGrantSummary,
  DesktopLearnPendingObservationRequest,
  DesktopLearnSnapGesture,
} from "@heurel/contracts/ipc";
import { scopeThreadRef } from "@heurel/client-runtime/environment";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@heurel/contracts/learn";
import type { ComponentType } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { installLearnOverlayBridge } from "../../../../test/learnOverlayBridge";
import { render } from "../../../../test/render";
import { DraftId, useComposerDraftStore } from "../../../composerDraftStore";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../../../lib/desktopLearnOverlay";
import { useProjects } from "../../../state/entities";
import type { Project } from "../../../types";
import { useComposerModelPickerPresentation } from "../../chat/composerModelPickerPresentation";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";

import { LEARN_SNAP_PROMPTS } from "../learnTutor.logic";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

const tutor = vi.hoisted(() => ({
  activeTutorThreadId: null as ThreadId | null,
  sendToTutor: async (): Promise<ThreadId | null> => null,
}));
// The tutor drives real threads; these tests cover the companion around it.
vi.mock(import("../useLearnTutor"), async () => {
  const { useReducer } = await import("react");
  return {
    useLearnTutor: () => {
      const [, rerender] = useReducer((count: number) => count + 1, 0);
      return {
        canUseTutor: true,
        activeTutorThreadId: tutor.activeTutorThreadId,
        recentProjectThreads: [],
        busy: false,
        error: null,
        clearError: () => {},
        isLiveThread: () => true,
        selectTutorThread: (threadId: ThreadId | null) => {
          tutor.activeTutorThreadId = threadId;
          rerender();
        },
        startNewTutorThread: async () => null,
        startFreshTutorThread: async () => null,
        sendToTutor: () => tutor.sendToTutor(),
        canStartTutorElsewhere: true,
        startTutorThreadIn: async () => null,
      };
    },
    useLearnTutorRotationReason: () => null,
  };
});
const chatProbe = vi.hoisted(() => ({ Component: null as ComponentType | null }));
// The real chat loads the whole thread view; this room stands in for it.
vi.mock(import("../LearnTutorPane"), async () => ({
  LearnTutorThread: ({
    threadRef,
    readLearnContext,
  }: {
    readonly threadRef: ScopedThreadRef;
    readonly draftId?: DraftId | null;
    readonly readLearnContext?: (() => LearnContextRecord | null) | undefined;
  }) => {
    const Probe = chatProbe.Component;
    return (
      <div data-testid="learn-chat-room" data-learn={readLearnContext?.()?.label ?? ""}>
        <span data-testid="learn-chat-thread">{threadRef.threadId}</span>
        {Probe ? <Probe /> : null}
      </div>
    );
  },
  useLearnTutorTurnSettled: () => {},
}));
vi.mock("../../../state/entities", { spy: true });
vi.mock("../../sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => <div data-testid="app-sidebar-chrome" />,
  SidebarChromeFooter: () => <div data-testid="app-sidebar-chrome" />,
}));

import { LearnCompanionView } from "./LearnCompanionView";

const ENVIRONMENT = "learn-env";
const PROJECT = "learn-project";
const REMEMBERED = ThreadId.make("remembered-thread");

const PROJECT_ROW: Project = {
  id: PROJECT as Project["id"],
  environmentId: ENVIRONMENT as Project["environmentId"],
  title: "Flags",
  workspaceRoot: "/workspace/flags",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
};

const TREE: LearnTreeSnapshot = {
  courseId: "flags",
  title: "CLI Flags",
  workspaceRoot: "/workspace/flags",
  courseDir: "/workspace/flags/course",
  updatedAt: "2026-11-28T00:00:00.000Z",
  nodes: [
    {
      slug: "bevel",
      title: "Bevel",
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
  ],
};

const NODE: LearnNodeDocument = {
  courseId: "flags",
  slug: "bevel",
  title: "Bevel",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "# Bevel", sheet: "- Bevel", cue: "Even chamfers." },
  baseMaterial: "# Bevel",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 2,
  hints: [],
  steps: [
    { id: "scale", title: "Apply scale", done: true },
    { id: "bevel", title: "Add a Bevel", done: false },
  ],
  lastCheck: {
    passed: false,
    exitCode: 1,
    output: "FAIL bevel",
    truncated: false,
    usedDirenv: false,
    feedback: "Missing Bevel",
    ranAt: "2026-11-28T00:00:00.000Z",
  },
};

function session(patch: Partial<LearnHandsOnSessionView> = {}): LearnHandsOnSessionView {
  return {
    environmentId: null,
    tree: TREE,
    node: NODE,
    loading: false,
    error: null,
    checking: false,
    requestingHint: false,
    startingTwinRep: false,
    canStartTwinRep: false,
    startTwinRep: vi.fn(async () => {}),
    canRunCheck: true,
    canRequestHint: true,
    refresh: vi.fn(async () => {}),
    runCheck: vi.fn(async () => {}),
    requestHint: vi.fn(async () => {}),
    ...patch,
  };
}

/** Shows how the composer would draw its model picker inside this card. */
function PickerPresentationProbe() {
  const presentation = useComposerModelPickerPresentation();
  const container = presentation.mode === "sheet" ? presentation.portalContainer : null;
  return (
    <output
      aria-label="Picker presentation"
      data-in-card={container?.getAttribute("data-testid") === "learn-tutor-card"}
    >
      {presentation.mode}
    </output>
  );
}

function Harness({
  view = session(),
  onEndHandsOn = () => {},
  snapGesture,
  pendingObservationRequest,
  observationGrant,
}: {
  readonly view?: LearnHandsOnSessionView;
  readonly onEndHandsOn?: () => void;
  readonly snapGesture?: DesktopLearnSnapGesture;
  readonly pendingObservationRequest?: DesktopLearnPendingObservationRequest;
  readonly observationGrant?: DesktopLearnObservationGrantSummary;
}) {
  const hostOverlay = useDesktopLearnOverlayState();
  const overlay = {
    ...hostOverlay,
    ...(snapGesture ? { snapGesture } : {}),
    ...(pendingObservationRequest === undefined ? {} : { pendingObservationRequest }),
    ...(observationGrant === undefined ? {} : { observationGrant }),
  };
  return (
    <SharedTooltipProvider>
      <div style={{ width: "100vw", height: "100vh" }}>
        <LearnCompanionView
          overlay={overlay}
          session={view}
          onReturnToApp={() => {}}
          onEndHandsOn={onEndHandsOn}
        />
      </div>
    </SharedTooltipProvider>
  );
}

async function viewport(width: number, height: number) {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

async function reset() {
  tutor.activeTutorThreadId = REMEMBERED;
  tutor.sendToTutor = async () => null;
  chatProbe.Component = null;
  vi.mocked(useProjects).mockReturnValue([PROJECT_ROW]);
  await desktopLearnOverlay.startHandsOn({
    workspaceRoot: "/workspace/flags",
    environmentId: ENVIRONMENT,
    projectId: PROJECT,
    presentationMode: "companion",
    targetLock: { appName: "Blender" },
  });
  await desktopLearnOverlay.updateNotch({ tab: "step" });
  const initialDrafts = useComposerDraftStore.getState();
  return {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initialDrafts, true),
  };
}

const SNAP = {
  captured: true as const,
  appName: "Blender",
  dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
  mimeType: "image/jpeg" as const,
  source: {
    kind: "snap-shot" as const,
    capturedAt: "2026-12-06T00:00:00.000Z",
    appName: "Blender",
    windowTitle: "cube.blend",
  },
};

describe("LearnCompanionView", () => {
  it("lays the steps beside the tutor, and stacks them in a narrow window", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    await using _screen = await render(<Harness />);

    const steps = page.getByRole("region", { name: "Steps" });
    const tutorCard = page.getByRole("region", { name: "Tutor" });
    await expect.element(steps).toBeVisible();
    await expect.element(tutorCard).toBeVisible();
    await expect.element(page.getByTestId("learn-chat-thread")).toHaveTextContent(REMEMBERED);
    const besideSteps = steps.element().getBoundingClientRect();
    const besideTutor = tutorCard.element().getBoundingClientRect();
    expect(besideTutor.left).toBeGreaterThanOrEqual(besideSteps.right);
    expect(Math.abs(besideTutor.top - besideSteps.top)).toBeLessThan(1);

    await page.viewport(600, 800);
    await expect
      .poll(() => tutorCard.element().getBoundingClientRect().top)
      .toBeGreaterThanOrEqual(steps.element().getBoundingClientRect().bottom);
  });

  it("shows the course, module and step in play, and checks from the Step tab", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    await expect.element(page.getByText("CLI Flags")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Module: Bevel" })).toBeVisible();
    await expect.element(page.getByText("Step 2/2")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Change target app" }))
      .toHaveTextContent("Blender");

    await userEvent.click(page.getByRole("button", { name: "Check My Work" }));
    expect(view.runCheck).toHaveBeenCalledOnce();
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
    // The tutor is always beside the steps, so the check never offers to open it.
    await expect.element(page.getByText(/Missing Bevel/).first()).toBeVisible();
    expect(page.getByRole("button", { name: /Ask Tutor/ }).elements()).toHaveLength(0);
  });

  it("opens the composer's model picker as a sheet inside the tutor card", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    chatProbe.Component = PickerPresentationProbe;
    await using _screen = await render(<Harness />);

    const presentation = page.getByLabelText("Picker presentation");
    await expect.element(presentation).toHaveTextContent("sheet");
    await expect.element(presentation).toHaveAttribute("data-in-card", "true");
  });

  it("lands a header snap in the open chat's draft without sending it", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    const sendToTutor = vi.fn(async (): Promise<ThreadId | null> => null);
    tutor.sendToTutor = sendToTutor;
    using _capture = vi.spyOn(desktopLearnOverlay, "captureTargetContext").mockResolvedValue(SNAP);
    await using _screen = await render(<Harness snapGesture="unavailable" />);
    await expect
      .element(page.getByTestId("learn-chat-room"))
      .toHaveAttribute("data-learn", "Bevel · rung 2");

    await userEvent.click(
      page.getByRole("banner").getByRole("button", { name: "Snap target window" }),
    );
    const draft = () =>
      useComposerDraftStore
        .getState()
        .getComposerDraft(scopeThreadRef(EnvironmentId.make(ENVIRONMENT), REMEMBERED));
    await vi.waitFor(() => expect(draft()?.images).toHaveLength(1));
    expect(draft()?.images[0]).toMatchObject({ name: "Blender.jpg", mimeType: "image/jpeg" });
    expect(await desktopLearnOverlay.takeSnap()).toBeNull();
    expect(sendToTutor).not.toHaveBeenCalled();

    await desktopLearnOverlay.snapToTutor({ checkStep: true });
    await vi.waitFor(() => expect(draft()?.images).toHaveLength(2));
    expect(draft()?.prompt).toBe(LEARN_SNAP_PROMPTS.check);
    expect(sendToTutor).not.toHaveBeenCalled();
  });

  it("offers Snap region only where the desktop host can capture a region", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    const snapRegion = () => page.getByRole("button", { name: "Snap region" }).query();
    for (const platform of [null, "linux", "darwin"] as const) {
      using _bridge = platform === null ? null : installLearnOverlayBridge(platform);
      await using _screen = await render(<Harness />);
      await expect.element(page.getByRole("tab", { name: "Step" })).toBeVisible();
      if (platform === "darwin") expect(snapRegion()).not.toBeNull();
      else expect(snapRegion()).toBeNull();
    }
  });

  it("asks below the header before the tutor looks and stops sharing from the share dot", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    using revokeSpy = vi
      .spyOn(desktopLearnOverlay, "revokeObservationGrant")
      .mockResolvedValue(undefined);
    await using screen = await render(
      <Harness
        pendingObservationRequest={{
          requestId: "companion-1",
          askReason: "foreground-unknown",
          liveTitle: "scene.blend - Blender",
          appName: "Blender",
          canGrantSession: false,
        }}
      />,
    );

    const chip = page.getByTestId("learn-observation-consent");
    await expect
      .poll(() => chip.element().textContent)
      .toContain("Tutor wants to look at scene.blend - Blender");
    expect(page.getByRole("banner").element().contains(chip.element())).toBe(false);
    await expect.element(page.getByRole("button", { name: "Allow once" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(resolveSpy).toHaveBeenLastCalledWith({
      requestId: "companion-1",
      decision: "allow-once",
    });

    await screen.rerender(
      <Harness observationGrant={{ appName: "Blender", title: "scene.blend - Blender" }} />,
    );
    expect(page.getByTestId("learn-observation-consent").query()).toBeNull();
    await userEvent.click(
      page.getByRole("banner").getByRole("button", { name: "Stop sharing with tutor" }),
    );
    expect(revokeSpy).toHaveBeenCalledOnce();
  });

  it("closes the detached tutor without duplicating steps, consent prompts, or ending Hands-On", async () => {
    using _drafts = await reset();
    await using _viewport = await viewport(440, 700);
    desktopLearnOverlay.setPresentationMode("notch");
    await desktopLearnOverlay.updateNotch({ tutorOpen: true });
    const onEndHandsOn = vi.fn();
    await using _screen = await render(
      <Harness
        onEndHandsOn={onEndHandsOn}
        pendingObservationRequest={{
          requestId: "companion-tutor-only",
          askReason: "no-grant",
          liveTitle: "scene.blend - Blender",
          appName: "Blender",
          canGrantSession: true,
        }}
      />,
    );
    using update = vi.spyOn(desktopLearnOverlay, "updateNotch");

    await expect.element(page.getByRole("region", { name: "Tutor" })).toBeVisible();
    await expect.element(page.getByRole("banner").getByText("Bevel")).toBeVisible();
    await expect.element(page.getByRole("region", { name: "Steps" })).not.toBeInTheDocument();
    expect(page.getByTestId("learn-observation-consent").query()).toBeNull();
    await expect
      .element(page.getByRole("button", { name: "End Hands-On" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Close tutor" }));
    expect(update).toHaveBeenCalledWith({ tutorOpen: false });
    expect(onEndHandsOn).not.toHaveBeenCalled();
  });

  it("ends the session from its header", async () => {
    using _drafts = await reset();
    await using _wide = await viewport(1000, 700);
    const onEndHandsOn = vi.fn();
    await using _screen = await render(<Harness onEndHandsOn={onEndHandsOn} />);

    await userEvent.click(page.getByRole("button", { name: "End Hands-On" }));
    expect(onEndHandsOn).toHaveBeenCalledOnce();
  });
});
