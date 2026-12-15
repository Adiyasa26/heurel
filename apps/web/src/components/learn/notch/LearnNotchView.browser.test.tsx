import type {
  DesktopLearnFocusTimerState,
  DesktopLearnNotchPresence,
  DesktopLearnObservationGrantSummary,
  DesktopLearnPendingObservationRequest,
  DesktopLearnSnapGesture,
} from "@t3tools/contracts";
import type {
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { installLearnOverlayBridge } from "../../../../test/learnOverlayBridge";
import { fakeTimers, render, watchClockSubscriptions } from "../../../../test/render";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";
import { applyLearnFocusTimerAction, createLearnFocusTimer } from "../learnFocusTimer";
import { learnShortcutLabel } from "../learnShortcuts";
import {
  __resetClientSettingsPersistenceForTests,
  getClientSettings,
  updateClientSettings,
} from "../../../hooks/useSettings";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../../../lib/desktopLearnOverlay";

import { useLearnQuickHelp } from "../learnQuickHelpStore";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";
import { LearnNotchView } from "./LearnNotchView";

const NODE: LearnNodeDocument = {
  courseId: "hard-surface",
  slug: "bevel",
  title: "Bevel & Weighted Normals",
  childrenSlugs: [],
  status: "assisted",
  hasCheck: true,
  zoomContent: {
    material: "Bevel material",
    sheet: "Bevel sheet",
    cue: "Even 3-segment chamfers with no shading pinch.",
  },
  baseMaterial: "Bevel material",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 0,
  hints: [],
  steps: [
    { id: "scale", title: "Apply scale with Ctrl A", done: true },
    { id: "bevel", title: "Add a 3-segment Bevel", done: false },
    { id: "normals", title: "Stack Weighted Normal", done: false },
  ],
  lastCheck: {
    passed: false,
    exitCode: 1,
    output: "3/4 criteria",
    truncated: false,
    usedDirenv: false,
    feedback: "Missing Weighted Normal",
    ranAt: "2026-11-28T00:00:00.000Z",
  },
  lastCheckCriteria: [
    { label: "Object scale normalized", passed: true },
    { label: "Bevel modifier active", passed: true },
    { label: "Bevel segments at least 3", passed: true },
    { label: "Weighted Normal below Bevel", passed: false },
  ],
};

const FIGMA_ICON = "data:image/png;base64,iVBORw0KGgo=";

function summary(
  slug: string,
  title: string,
  status: LearnTreeNodeSummary["status"],
): LearnTreeNodeSummary {
  return {
    slug,
    title,
    childrenSlugs: [],
    status,
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
  };
}

const TREE: LearnTreeSnapshot = {
  courseId: "hard-surface",
  title: "Hard Surface Modeling",
  workspaceRoot: "/w",
  courseDir: "/w/course",
  updatedAt: "2026-11-28T00:00:00.000Z",
  nodes: [
    summary("bevel", "Bevel & Weighted Normals", "assisted"),
    summary("edge-flow", "Edge Flow", "active"),
    summary("booleans", "Clean Booleans", "locked"),
  ],
};

function session(patch: Partial<LearnHandsOnSessionView> = {}): LearnHandsOnSessionView {
  return {
    environmentId: null,
    tree: null,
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

const OBSERVATION_REQUEST: DesktopLearnPendingObservationRequest = {
  requestId: "req-1",
  askReason: "no-grant",
  liveTitle: "scene.blend - Blender",
  appName: "Blender",
  canGrantSession: true,
};

const OBSERVATION_GRANT: DesktopLearnObservationGrantSummary = {
  appName: "Blender",
  title: "scene.blend - Blender",
};

const FIXED_START_MS = Date.parse("2026-12-06T00:00:00.000Z");

function Harness({
  view,
  onEndHandsOn = () => {},
  onReturnToApp = () => {},
  onOpenFullLesson,
  snapGesture,
  away,
  focusTimer,
  notchPresence,
  pendingObservationRequest,
  observationGrant,
  composer = false,
}: {
  readonly view: LearnHandsOnSessionView;
  readonly onEndHandsOn?: () => void;
  readonly onReturnToApp?: () => void;
  readonly onOpenFullLesson?: () => void;
  /** What the desktop host reports; the browser preview never sets it. */
  readonly snapGesture?: DesktopLearnSnapGesture;
  /** The desktop host's lock and sleep state; the browser preview is never away. */
  readonly away?: boolean;
  readonly focusTimer?: DesktopLearnFocusTimerState;
  /** Where the desktop host resolved the notch, such as aside over a full-screen target. */
  readonly notchPresence?: DesktopLearnNotchPresence;
  readonly pendingObservationRequest?: DesktopLearnPendingObservationRequest;
  readonly observationGrant?: DesktopLearnObservationGrantSummary;
  /** A field outside the notch the learner may be typing in. */
  readonly composer?: boolean;
}) {
  const hostOverlay = useDesktopLearnOverlayState();
  const overlay = {
    ...hostOverlay,
    ...(snapGesture ? { snapGesture } : {}),
    ...(away === undefined ? {} : { away }),
    ...(focusTimer === undefined ? {} : { focusTimer }),
    ...(notchPresence === undefined ? {} : { notchPresence }),
    ...(pendingObservationRequest === undefined ? {} : { pendingObservationRequest }),
    ...(observationGrant === undefined ? {} : { observationGrant }),
  };
  return (
    <SharedTooltipProvider>
      {composer ? <textarea aria-label="Composer" /> : null}
      <output aria-label="Tutor open">{String(overlay.notchTutorOpen === true)}</output>
      <output aria-label="Active module">{overlay.activeNodeSlug}</output>
      <output aria-label="Pinned">{String(overlay.notchPinned)}</output>
      <LearnNotchView
        overlay={overlay}
        session={view}
        onReturnToApp={onReturnToApp}
        onOpenFullLesson={onOpenFullLesson}
        onEndHandsOn={onEndHandsOn}
      />
    </SharedTooltipProvider>
  );
}

async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

function pointer(target: Element, type: string, init: PointerEventInit = {}) {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, relatedTarget: document.body, ...init }),
  );
}

describe("LearnNotchView", () => {
  const resetOverlay = async () => {
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/w",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
      targetLock: { appName: "Blender" },
    });
    await desktopLearnOverlay.updateNotch({
      expanded: false,
      pinned: false,
      tab: "step",
      theme: "black",
      hoverDelayMs: 220,
      collapseDelayMs: 400,

      motionPreset: "lively",
      glassOpacity: 0.78,
      autoMinimizeOnHandsOn: true,
      xFraction: null,
      aside: false,
    });
    await desktopLearnOverlay.setNotchInteractive(false);
    await desktopLearnOverlay.updateFocusTimer({ action: "reset" });
  };

  it("rests as a failing pill that names its module and opens the hints without spending one", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    const pill = page.getByTestId("learn-notch-pill");
    await expect.element(pill).toHaveAttribute("data-state", "failing");
    await expect
      .element(page.getByTestId("learn-notch-pill-module"))
      .toHaveTextContent("Bevel & Weighted Normals");
    // The pill is too narrow beside the camera for feedback; it counts the criteria instead.
    await expect.poll(() => pill.element().textContent).toContain("3/4");
    await userEvent.click(page.getByRole("button", { name: "Hint 1" }));
    await expect
      .element(page.getByRole("tab", { name: "Hints" }))
      .toHaveAttribute("aria-selected", "true");
    expect(view.requestHint).not.toHaveBeenCalled();
  });

  it("celebrates a clean pass and moves on to the next open module", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    const passed = { ...NODE.lastCheck!, passed: true, exitCode: 0, feedback: undefined };
    const owned: LearnNodeDocument = {
      ...NODE,
      status: "owned",
      lastCheck: passed,
      lastCheckCriteria: [],
    };
    await using screen = await render(<Harness view={session({ node: owned, tree: TREE })} />);

    const pill = page.getByTestId("learn-notch-pill");
    await expect.element(pill).toHaveAttribute("data-state", "passing");
    await expect.poll(() => pill.element().textContent).toContain("Passed · Mastered");
    await userEvent.click(page.getByRole("button", { name: /Next module/ }));
    await expect.element(page.getByLabelText("Active module")).toHaveTextContent("edge-flow");

    const twinRep: LearnNodeDocument = {
      ...owned,
      status: "assisted",
      twinRep: {
        id: "twin-1",
        nodeSlug: "bevel",
        conceptTag: "bevel",
        prompt: "Bevel a second edge",
        status: "pending",
        createdAt: passed.ranAt,
      },
    };
    await screen.rerender(<Harness view={session({ node: twinRep, tree: TREE })} />);
    await expect.poll(() => pill.element().textContent).toContain("Passed · Assisted");
    await expect.element(page.getByRole("button", { name: /Solo lap/ })).toBeVisible();
  });

  it("switches modules from the main section and stays open while the menu is open", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, collapseDelayMs: 0 });
    await using _screen = await render(<Harness view={session({ tree: TREE })} />);

    const header = page.getByTestId("learn-notch-header").element();
    const expanded = page.getByTestId("learn-notch-expanded").element();
    const moduleSwitcher = page.getByRole("button", { name: "Module: Bevel & Weighted Normals" });
    const targetPicker = page.getByRole("button", { name: "Change target app" });
    for (const control of [moduleSwitcher, targetPicker]) {
      await expect.element(control).toBeVisible();
      expect(header.contains(control.element())).toBe(false);
      expect(expanded.contains(control.element())).toBe(true);
    }

    using setInteractive = vi
      .spyOn(desktopLearnOverlay, "setNotchInteractive")
      .mockResolvedValue(undefined);
    await userEvent.click(moduleSwitcher);
    await expect
      .element(page.getByRole("menuitem", { name: /Clean Booleans/ }))
      .toHaveAttribute("aria-disabled", "true");

    setInteractive.mockClear();
    pointer(page.getByTestId("learn-notch").element(), "pointerout");
    expect(setInteractive).not.toHaveBeenCalledWith(false);
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-expanded", "true");

    await userEvent.click(page.getByRole("menuitem", { name: /Edge Flow/ }));
    await expect.element(page.getByLabelText("Active module")).toHaveTextContent("edge-flow");
  });

  it("shows the sheet as the task for a node without steps and sends full reading to the app", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step" });
    const generated: LearnNodeDocument = {
      ...NODE,
      steps: [],
      zoomContent: { material: "Full bevel lesson", sheet: "Bevel the edges", cue: "Bevel" },
    };
    const onReturnToApp = vi.fn();
    await using _screen = await render(
      <Harness view={session({ node: generated })} onReturnToApp={onReturnToApp} />,
    );

    await expect
      .element(page.getByRole("tabpanel").getByText("Bevel", { exact: true }))
      .toBeVisible();
    await expect.element(page.getByTestId("learn-step-task")).toHaveTextContent("Bevel the edges");
    expect(page.getByText("Full bevel lesson").elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /Read lesson/ }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /Quick reference/ }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: /Open full lesson/ }));
    expect(onReturnToApp).toHaveBeenCalledOnce();
  });

  it("opens the Quick reference pinned open, instead of the whole lesson, and unpins on close", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step" });
    await using _screen = await render(<Harness view={session()} />);

    expect(page.getByRole("button", { name: /Read lesson/ }).elements()).toHaveLength(0);
    await expect.element(page.getByRole("button", { name: /Open full lesson/ })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect
      .element(page.getByTestId("learn-step-quick-reference"))
      .toHaveTextContent("Bevel sheet");
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect.element(page.getByTestId("learn-step-quick-reference")).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
  });

  it("keeps a black or pill notch light-on-dark while the app is in light mode", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    document.documentElement.classList.remove("dark");
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    await using _screen = await render(<Harness view={session()} />);

    const shell = page.getByTestId("learn-notch-shell");
    // A canvas resolves any computed color space, such as oklab, to sRGB bytes.
    const brightness = () => {
      const tab = page.getByRole("tab", { name: "Check" }).element();
      const context = document.createElement("canvas").getContext("2d")!;
      context.fillStyle = getComputedStyle(tab).color;
      context.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
      return (r + g + b) / 3;
    };
    for (const theme of ["black", "pill"] as const) {
      await desktopLearnOverlay.updateNotch({ theme });
      await expect.element(shell).toHaveAttribute("data-notch-dark", "true");
      expect(shell.element().classList.contains("dark")).toBe(true);
      expect(brightness()).toBeGreaterThan(128);
      // Light-mode aliases resolve at :root, so the dark subtree must re-point each of them.
      const tokens = getComputedStyle(shell.element());
      const token = (name: string) => tokens.getPropertyValue(name).trim();
      for (const alias of ["--placeholder", "--secondary-label", "--icon-muted"]) {
        expect(token(alias), alias).toBe(token("--muted-foreground"));
      }
      expect(token("--destructive-foreground")).toBe(token("--error-foreground"));
      expect(token("--popover-foreground")).toBe(token("--foreground"));
      expect(token("--info-foreground")).not.toBe(
        getComputedStyle(document.documentElement).getPropertyValue("--info-foreground").trim(),
      );
      expect(token("--popover")).toBe(token("--card"));
    }

    await desktopLearnOverlay.updateNotch({ theme: "glass" });
    await expect.element(shell).not.toHaveAttribute("data-notch-dark");
    expect(shell.element().classList.contains("dark")).toBe(false);
    // Tab colors transition, so the glass reading settles after the theme switch.
    await expect.poll(brightness).toBeLessThan(128);
  });

  it("focuses a step's detail on click and checks steps off locally per module", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    const node: LearnNodeDocument = {
      ...NODE,
      steps: [
        { id: "scale", title: "Apply scale", detail: "Ctrl A, then Scale", done: true },
        { id: "bevel", title: "Add a Bevel", detail: "Three segments", done: false },
        { id: "normals", title: "Weighted Normal", detail: "Below the bevel", done: false },
      ],
    };
    const tree = { ...TREE, depth: "standard" as const };
    await using screen = await render(<Harness view={session({ node, tree })} />);

    // Standard depth opens the active step's detail until the learner picks another.
    await expect.element(page.getByText("Three segments")).toBeVisible();
    await userEvent.click(page.getByTestId("learn-step-item").nth(2).getByRole("button"));
    await expect.element(page.getByText("Below the bevel")).toBeVisible();
    await expect.element(page.getByText("Three segments")).not.toBeInTheDocument();
    await userEvent.click(page.getByTestId("learn-step-item").nth(2).getByRole("button"));
    await expect.element(page.getByText("Below the bevel")).not.toBeInTheDocument();

    const mark = page.getByRole("checkbox", { name: "Mark step 3 done for now" });
    await userEvent.click(mark);
    await expect.element(mark).toBeChecked();
    await expect
      .element(page.getByRole("checkbox", { name: "Mark step 1 done for now" }))
      .toBeDisabled();

    await screen.rerender(
      <Harness
        view={session({ node: { ...node, slug: "edge-flow", title: "Edge Flow" }, tree })}
      />,
    );
    await expect
      .element(page.getByRole("checkbox", { name: "Mark step 3 done for now" }))
      .not.toBeChecked();
    await expect.element(page.getByText("Three segments")).toBeVisible();
  });

  it("moves the step in play on to the next step once one is ticked", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    const node: LearnNodeDocument = {
      ...NODE,
      steps: [
        { id: "frame", title: "Draw a frame", done: false },
        { id: "fill", title: "Set its fill", done: false },
      ],
    };
    await using _screen = await render(<Harness view={session({ node })} />);

    await expect.element(page.getByText(/Step\s+1\s+of\s+2/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Draw a frame/ }));
    await userEvent.click(page.getByRole("checkbox", { name: "Mark step 1 done for now" }));
    await expect.element(page.getByText(/Step\s+2\s+of\s+2/)).toBeVisible();
  });

  it("keeps ticked steps through Check My Work and a collapse, and unpins the Quick reference on leaving", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step", motionPreset: "off" });
    await using _screen = await render(<Harness view={session()} />);

    const mark = page.getByRole("checkbox", { name: "Mark step 3 done for now" });
    await userEvent.click(mark);
    await expect.element(mark).toBeChecked();
    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    await userEvent.click(page.getByRole("button", { name: "Check My Work" }));
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");

    await desktopLearnOverlay.updateNotch({ expanded: false });
    await expect.element(page.getByTestId("learn-notch-expanded")).not.toBeInTheDocument();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step" });
    await expect
      .element(page.getByRole("checkbox", { name: "Mark step 3 done for now" }))
      .toBeChecked();
    await expect.element(page.getByTestId("learn-step-quick-reference")).not.toBeInTheDocument();
  });

  it("keeps a manual pin taken after unpinning the Quick reference's pin", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step", motionPreset: "off" });
    await using _screen = await render(<Harness view={session()} />);

    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");
    await desktopLearnOverlay.updateNotch({ pinned: false });
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
    await desktopLearnOverlay.updateNotch({ pinned: true });
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    await userEvent.click(page.getByRole("tab", { name: "Check" }));
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");
  });

  it("closes the Quick reference and its pin on a module without one", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step", motionPreset: "off" });
    await using screen = await render(<Harness view={session()} />);

    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect.element(page.getByTestId("learn-step-quick-reference")).toBeVisible();
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    const plain = { ...NODE, slug: "edge-flow", zoomContent: { ...NODE.zoomContent, sheet: "" } };
    await screen.rerender(<Harness view={session({ node: plain })} />);
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
    await screen.rerender(<Harness view={session()} />);
    await expect.element(page.getByRole("button", { name: /Quick reference/ })).toBeVisible();
    await expect.element(page.getByTestId("learn-step-quick-reference")).not.toBeInTheDocument();
  });

  it("starts each session with the notch unpinned", async () => {
    await resetOverlay();
    await desktopLearnOverlay.updateNotch({ pinned: true });
    await using _screen = await render(<Harness view={session()} />);
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    await desktopLearnOverlay.startHandsOn({ workspaceRoot: "/w", courseId: "hard-surface" });
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
  });

  it("shows a failed check request in the Check, Step, and Hints tabs", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "check" });
    await using _screen = await render(
      <Harness view={session({ error: "The environment disconnected." })} />,
    );

    for (const tab of ["Check", "Step", "Hints"]) {
      await userEvent.click(page.getByRole("tab", { name: tab }));
      await expect
        .element(page.getByTestId("learn-session-error"))
        .toHaveTextContent("The environment disconnected.");
    }
  });

  it("opens the full lesson through its own callback, not Return to T3 Learn", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    const onReturnToApp = vi.fn();
    const onOpenFullLesson = vi.fn();
    await using _screen = await render(
      <Harness
        view={session()}
        onReturnToApp={onReturnToApp}
        onOpenFullLesson={onOpenFullLesson}
      />,
    );

    await userEvent.click(page.getByRole("button", { name: /Open full lesson/ }));
    expect(onOpenFullLesson).toHaveBeenCalledOnce();
    expect(onReturnToApp).not.toHaveBeenCalled();
  });

  it("shows the latest check on the Step tab and opens the Check tab from it", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    await using _screen = await render(<Harness view={session()} />);

    const status = page.getByTestId("learn-step-check-status");
    await expect.element(status).toHaveAttribute("data-state", "failed");
    expect(status.element().textContent).toContain("3/4");
    await userEvent.click(status);
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("runs the check from Check My Work and switches to the Check tab", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    await userEvent.click(page.getByRole("button", { name: "Check My Work" }));
    expect(view.runCheck).toHaveBeenCalledOnce();
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("checks from the resting pill in one click without opening the notch", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.setTargetLock(null);
    const view = session({ node: { ...NODE, lastCheck: undefined, lastCheckCriteria: undefined } });
    await using screen = await render(<Harness view={view} />);

    await expect
      .element(page.getByTestId("learn-notch-pill"))
      .toHaveAttribute("data-state", "idle");
    await userEvent.click(page.getByTestId("learn-notch-pill-check"));
    expect(view.runCheck).toHaveBeenCalledOnce();
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-expanded", "false");

    await screen.rerender(<Harness view={{ ...view, canRunCheck: false }} />);
    await expect.element(page.getByTestId("learn-notch-pill-check")).not.toBeInTheDocument();
  });

  it("keeps one fixed size across its tabs, tucks Focus away while idle, and has no text inputs", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    await using _screen = await render(<Harness view={session()} />);

    const expanded = page.getByTestId("learn-notch-expanded");
    await expect.element(expanded).toBeVisible();
    const sizes: string[] = [];
    // The Focus tab only joins the row while a timer runs; Adjust opens it otherwise.
    await expect.element(page.getByRole("tab", { name: "Focus" })).not.toBeInTheDocument();
    for (const name of ["Step", "Check", "Hints"]) {
      await userEvent.click(page.getByRole("tab", { name }));
      await expect
        .element(page.getByRole("tab", { name }))
        .toHaveAttribute("aria-selected", "true");
      // Layout size, not the painted one: the panel scales in when it first opens.
      const panel = expanded.element() as HTMLElement;
      sizes.push(`${panel.offsetWidth}x${panel.offsetHeight}`);
      expect(
        expanded
          .element()
          .querySelectorAll('input:not([type="checkbox"]), textarea, [contenteditable="true"]'),
      ).toHaveLength(0);
    }
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBe("680x400");
    // Tabs slide in from the side they sit on.
    await expect.element(page.getByRole("tabpanel")).toHaveAttribute("data-direction", "forward");
    await userEvent.click(page.getByRole("tab", { name: "Step" }));
    await expect.element(page.getByRole("tabpanel")).toHaveAttribute("data-direction", "backward");
  });

  it("leaves room for the camera and shadow even on a short notch canvas", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ motionPreset: "off" });
    await using _screen = await render(<Harness view={session()} />);

    const shell = page.getByTestId("learn-notch-shell");
    const size = () => {
      const element = shell.element() as HTMLElement;
      return `${element.offsetWidth}x${element.offsetHeight}`;
    };
    await expect.element(shell).toHaveAttribute("data-expanded", "false");
    expect(size()).toBe("340x36");

    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    await expect.element(shell).toHaveAttribute("data-expanded", "true");
    expect(size()).toBe("680x400");
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-motion", "off");

    const header = page.getByTestId("learn-notch-header");
    await expect.element(header.getByRole("tablist")).toBeVisible();
    await expect
      .element(header.getByRole("button", { name: "Notch layout" }))
      .not.toBeInTheDocument();
    const gap = header.element().querySelector<HTMLElement>(".learn-notch-camera-gap");
    expect(gap?.offsetWidth).toBe(180);
    expect(gap?.childElementCount).toBe(0);
    const context = getComputedStyle(page.getByTestId("learn-notch-context").element());
    expect(parseFloat(context.paddingTop)).toBeGreaterThanOrEqual(6);
    expect(parseFloat(context.paddingBottom)).toBeGreaterThanOrEqual(6);
    await page.viewport(728, 374);
    await expect.poll(size).toBe("680x342");
    expect((page.getByTestId("learn-notch-expanded").element() as HTMLElement).offsetHeight).toBe(
      342,
    );
  });

  it("opens a detached tutor from the header and can hide it without ending Hands-On", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, motionPreset: "off" });
    await using _screen = await render(<Harness view={session()} />);
    const header = page.getByTestId("learn-notch-header");
    const ask = header.getByRole("button", { name: "Ask tutor" });
    await expect.element(ask).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(ask);
    await expect.element(page.getByLabelText("Tutor open")).toHaveTextContent("true");
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    const hide = header.getByRole("button", { name: "Hide tutor" });
    await expect.element(hide).toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByTestId("learn-tutor-card")).not.toBeInTheDocument();
    await userEvent.click(hide);
    await expect.element(page.getByLabelText("Tutor open")).toHaveTextContent("false");
    await expect.element(ask).toBeVisible();

    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: false });
    await userEvent.click(ask);
    await expect.element(page.getByLabelText("Tutor open")).toHaveTextContent("true");
    await expect.element(page.getByTestId("learn-notch-pill")).toBeVisible();
  });

  it("fits the Step footer inside the notch and moves shortcuts to tooltips", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({
      expanded: true,
      pinned: true,
      tab: "step",

      motionPreset: "off",
    });
    const twinRep: LearnNodeDocument = {
      ...NODE,
      status: "assisted",
      twinRep: {
        id: "twin-1",
        nodeSlug: "bevel",
        conceptTag: "bevel",
        prompt: "Bevel a second edge",
        status: "pending",
        createdAt: NODE.lastCheck!.ranAt,
      },
    };
    await using _screen = await render(<Harness view={session({ node: twinRep })} />);

    const shell = page.getByTestId("learn-notch-shell");
    await expect.element(shell).toHaveAttribute("data-expanded", "true");

    // The footer badge names the status; the panel above it spells out the solo lap.
    const prompt = page.getByTestId("learn-twin-rep-prompt");
    for (const text of ["Solo lap for mastery · about 30 seconds", "Bevel a second edge"]) {
      const line = prompt.getByText(text);
      await expect.element(line).toBeVisible();
      expect(line.element().scrollWidth).toBeLessThanOrEqual(line.element().clientWidth);
    }
    expect(page.getByText("Assisted · solo lap to master").elements()).toHaveLength(1);
    const stepTitle = "Add a 3-segment Bevel";
    expect(page.getByRole("tabpanel").getByText(stepTitle).elements()).toHaveLength(1);
    await expect.element(page.getByTestId("learn-step-list").getByText(stepTitle)).toBeVisible();
    const check = page.getByRole("button", { name: "Check My Work" });
    await expect.element(check).toBeVisible();
    const shellRect = shell.element().getBoundingClientRect();
    const checkRect = check.element().getBoundingClientRect();
    expect(checkRect.left).toBeGreaterThanOrEqual(shellRect.left);
    expect(checkRect.right).toBeLessThanOrEqual(shellRect.right);
    expect(check.element().textContent).toBe("Check My Work");
    const hint = page.getByRole("button", { name: "Show a hint" });
    expect(hint.element().textContent).toBe("Show a hint");

    await userEvent.hover(check);
    await expect
      .poll(() => document.querySelector('[data-slot="tooltip-popup"]')?.textContent)
      .toBe(`Check My Work${learnShortcutLabel("check")}`);
  });

  it("spells out a pending Twin-Rep's task on the Step and Check tabs once the check passes", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({
      expanded: true,
      pinned: true,
      tab: "step",
      motionPreset: "off",
    });
    const passing: LearnNodeDocument = {
      ...NODE,
      lastCheck: { ...NODE.lastCheck!, passed: true, exitCode: 0, feedback: "" },
      lastCheckCriteria: NODE.lastCheckCriteria!.map((criterion) => ({
        ...criterion,
        passed: true,
      })),
      twinRep: {
        id: "twin-1",
        nodeSlug: "bevel",
        conceptTag: "bevel",
        prompt: "Implement parseFlag without looking at the hints",
        status: "pending",
        createdAt: NODE.lastCheck!.ranAt,
      },
    };
    await using _screen = await render(<Harness view={session({ node: passing })} />);

    const prompt = page.getByTestId("learn-twin-rep-prompt");
    await expect.element(prompt).toBeVisible();
    await expect.element(prompt.getByText("Solo lap for mastery · about 30 seconds")).toBeVisible();
    await expect
      .element(prompt)
      .toMatchTextContent(/Implement parseFlag without looking at the hints/);

    // The check list counts Rep 2, so a passing Rep 1 never reads as a finished step.
    await desktopLearnOverlay.updateNotch({ tab: "check" });
    await expect.element(page.getByText("4 / 5 criteria passed")).toBeVisible();
    await expect
      .element(page.getByTestId("learn-check-summary"))
      .toHaveAttribute("data-state", "pending");
    const rep2 = page.getByTestId("learn-twin-rep-check");
    await expect.element(rep2).toHaveAttribute("data-state", "pending");
    await expect
      .element(rep2)
      .toMatchTextContent(/Implement parseFlag without looking at the hints/);
    await expect.element(page.getByTestId("learn-twin-rep-prompt")).not.toBeInTheDocument();
  });

  it("lists a failing Rep 2 with its failed lines and output in the check list", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({
      expanded: true,
      pinned: true,
      tab: "check",
      motionPreset: "off",
    });
    const node: LearnNodeDocument = {
      ...NODE,
      checkSpec: { command: "node checks/bevel.mjs" },
      lastCheck: { ...NODE.lastCheck!, passed: true, exitCode: 0, feedback: undefined },
      lastCheckCriteria: NODE.lastCheckCriteria!.map((criterion) => ({
        ...criterion,
        passed: true,
      })),
      twinRep: {
        id: "twin-1",
        nodeSlug: "bevel",
        conceptTag: "bevel",
        prompt: "Bevel a second edge",
        checkSpec: { command: "node checks/bevel.mjs --twin" },
        status: "pending",
        createdAt: NODE.lastCheck!.ranAt,
        lastCheck: {
          ...NODE.lastCheck!,
          output: "PASS second edge beveled\nFAIL second edge segments: expected 3, got 1\n",
          feedback: "Use 3 segments",
        },
      },
    };
    await using _screen = await render(<Harness view={session({ node, tree: TREE })} />);

    await expect.element(page.getByText(/5 \/ 6 criteria passed · Use 3 segments/)).toBeVisible();
    await expect
      .element(page.getByTestId("learn-check-summary"))
      .toHaveAttribute("data-state", "failed");
    const rep2 = page.getByTestId("learn-twin-rep-check");
    await expect.element(rep2).toHaveAttribute("data-state", "failed");
    await expect.element(rep2.getByText("second edge segments: expected 3, got 1")).toBeVisible();
    await expect.element(page.getByText("node checks/bevel.mjs --twin")).toBeVisible();

    await desktopLearnOverlay.updateNotch({ expanded: false, pinned: false });
    const pill = page.getByTestId("learn-notch-pill");
    await expect.element(pill).toHaveAttribute("data-state", "failing");
    await expect.poll(() => pill.element().textContent).toContain("5/6");
  });

  it("opens only once the pointer rests on the pill for the hover delay", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ hoverDelayMs: 450 });
    await using _screen = await render(<Harness view={session()} />);

    const button = page.getByRole("button", { name: "Open T3 Learn notch" }).element();
    using updateNotch = vi.spyOn(desktopLearnOverlay, "updateNotch").mockResolvedValue(undefined);
    using _timers = fakeTimers();
    pointer(button, "pointerover", { clientX: 10, clientY: 10 });
    vi.advanceTimersByTime(400);
    pointer(button, "pointermove", { clientX: 12, clientY: 10 });
    vi.advanceTimersByTime(40);
    expect(updateNotch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(updateNotch).toHaveBeenCalledWith({ expanded: true, tab: "step" });

    updateNotch.mockClear();
    pointer(button, "pointerout", { clientX: 400, clientY: 10 });
    pointer(button, "pointerover", { clientX: 10, clientY: 10 });
    vi.advanceTimersByTime(400);
    // Moving 4px or more restarts the wait.
    pointer(button, "pointermove", { clientX: 16, clientY: 10 });
    vi.advanceTimersByTime(400);
    expect(updateNotch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(updateNotch).toHaveBeenCalledOnce();
  });

  it("steps aside into a strip that peeks open on hover and comes back on click", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness view={session()} />);

    const shell = page.getByTestId("learn-notch-shell");
    const toggle = page.getByRole("button", { name: "Step aside" });
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    // The pointer still rests on the pill, so it stays in view until it leaves.
    await expect.element(shell).not.toHaveAttribute("data-presence");
    const root = page.getByTestId("learn-notch").element();
    pointer(root, "pointerout");
    await expect.element(shell).toHaveAttribute("data-presence", "aside");
    await expect.element(page.getByTestId("learn-notch-pill")).not.toBeInTheDocument();
    const strip = page.getByRole("button", { name: "Bring the T3 Learn notch back" });
    await expect.element(strip).toBeVisible();

    // Hovering the strip peeks at the pill without undoing Step aside.
    pointer(root, "pointerover");
    await expect.element(shell).not.toHaveAttribute("data-presence");
    await expect
      .element(page.getByRole("button", { name: "Keep the notch in view" }))
      .toHaveAttribute("aria-pressed", "true");
    pointer(root, "pointerout");
    await expect.element(shell).toHaveAttribute("data-presence", "aside");

    // Opening the notch shows it whole; collapsing folds it aside again.
    await desktopLearnOverlay.updateNotch({ expanded: true });
    await expect.element(shell).toHaveAttribute("data-expanded", "true");
    await expect.element(shell).not.toHaveAttribute("data-presence");
    await desktopLearnOverlay.updateNotch({ expanded: false });
    await expect.element(shell).toHaveAttribute("data-presence", "aside");

    (strip.element() as HTMLElement).click();
    await expect.element(shell).not.toHaveAttribute("data-presence");
    await expect.element(page.getByTestId("learn-notch-pill")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Step aside" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("shows nothing but the strip while the desktop host resolves the notch aside", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness view={session()} notchPresence="aside" />);

    await expect
      .element(page.getByTestId("learn-notch-shell"))
      .toHaveAttribute("data-presence", "aside");
    await expect
      .element(page.getByRole("button", { name: "Bring the T3 Learn notch back" }))
      .toBeVisible();
  });

  it("collapses after the leave delay and stays open when the pointer comes back", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, collapseDelayMs: 400 });
    await using _screen = await render(<Harness view={session()} />);

    const notch = page.getByTestId("learn-notch");
    await expect.element(notch).toHaveAttribute("data-expanded", "true");
    const root = notch.element();
    using updateNotch = vi.spyOn(desktopLearnOverlay, "updateNotch").mockResolvedValue(undefined);
    using _timers = fakeTimers();
    pointer(root, "pointerover");
    pointer(root, "pointerout");
    vi.advanceTimersByTime(300);
    pointer(root, "pointerover");
    vi.advanceTimersByTime(1_000);
    expect(updateNotch).not.toHaveBeenCalled();

    pointer(root, "pointerout");
    vi.advanceTimersByTime(399);
    expect(updateNotch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(updateNotch).toHaveBeenCalledWith({ expanded: false });
  });

  it("adjusts and saves the notch from its own popover", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    await desktopLearnOverlay.setNotchPosition(0.25);
    await using _screen = await render(<Harness view={session()} />);

    await userEvent.click(page.getByRole("button", { name: "Adjust notch" }));
    await expect.element(page.getByTestId("learn-overlay-settings")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Subtle" }));
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-motion", "subtle");
    await userEvent.click(page.getByRole("button", { name: "450 ms" }));
    await userEvent.click(page.getByRole("button", { name: "Glass" }));
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-theme", "glass");
    const autoMinimize = page.getByRole("switch", { name: "Auto-minimize on Start Hands-On" });
    await expect.element(autoMinimize).toBeChecked();
    await userEvent.click(autoMinimize);
    await expect.element(autoMinimize).not.toBeChecked();

    const stored = JSON.parse(localStorage.getItem("t3code.learnOverlayPreferences.v1") ?? "{}");
    expect(stored).toMatchObject({
      notchMotionPreset: "subtle",
      notchHoverDelayMs: 450,
      notchTheme: "glass",
      notchXFraction: 0.25,
      autoMinimizeOnHandsOn: false,
    });

    const notch = page.getByTestId("learn-notch").element() as HTMLElement;
    expect(notch.style.left).toBe("-25%");
    await userEvent.click(page.getByRole("button", { name: "Move to center" }));
    await expect.element(page.getByRole("button", { name: "Move to center" })).toBeDisabled();
    expect(notch.style.left).toBe("");
  });

  it("shows criteria on the Check tab and runs the check", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "check" });
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    await expect.element(page.getByText(/3 \/ 4 criteria passed/)).toBeVisible();
    await expect.element(page.getByText("Weighted Normal below Bevel")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Re-Check/ }));
    expect(view.runCheck).toHaveBeenCalledOnce();
  });

  it("snaps from the Check tab into the tutor instead of a preview of its own", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: false, tab: "check" });
    await using _screen = await render(<Harness view={session()} />);

    await expect.element(page.getByText(/3 \/ 4 criteria passed/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Snap target window" }));
    await expect.element(page.getByLabelText("Tutor open")).toHaveTextContent("true");
    await expect.element(page.getByTestId("learn-notch-pill")).toBeVisible();
    expect(page.getByText("Not recorded").elements()).toHaveLength(0);
    // The browser has no window to capture; the tutor claims the failed snap once.
    expect(await desktopLearnOverlay.takeSnap()).toMatchObject({ captured: false });
    expect(await desktopLearnOverlay.takeSnap()).toBeNull();
  });

  it("offers Snap once, in the header, whether or not the host watches its shortcut", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "check" });
    {
      await using _watched = await render(<Harness view={session()} />);

      await expect.element(page.getByRole("button", { name: "Snap target window" })).toBeVisible();
      // The Check tab's footer no longer repeats it.
      expect(page.getByRole("button", { name: "Snap target window" }).elements()).toHaveLength(1);
    }

    await using _unwatched = await render(<Harness view={session()} snapGesture="unavailable" />);
    await expect.element(page.getByRole("button", { name: "Snap target window" })).toBeVisible();
  });

  it("folds a pinned notch while keeping its pin when asking the tutor why a check failed", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "check" });
    await using _screen = await render(<Harness view={session()} />);

    expect(page.getByTestId("learn-tutor-card").elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: /Ask Tutor why/ }));
    await expect.element(page.getByLabelText("Tutor open")).toHaveTextContent("true");
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");
    await expect.element(page.getByTestId("learn-notch-expanded")).toBeVisible();
    await desktopLearnOverlay.updateNotch({ pinned: false });
    await expect.element(page.getByTestId("learn-notch-pill")).toBeVisible();
    await expect.element(page.getByTestId("learn-tutor-card")).not.toBeInTheDocument();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });

    await expect
      .element(
        page.getByTestId("learn-notch-header").getByRole("button", { name: "Switch notch theme" }),
      )
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Adjust notch" }));
    await userEvent.click(page.getByRole("button", { name: "Pill" }));
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-theme", "pill");
  });

  it("ends the session from the header's End Hands-On button", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    const onEndHandsOn = vi.fn();
    await using _screen = await render(<Harness view={session()} onEndHandsOn={onEndHandsOn} />);

    await userEvent.click(page.getByRole("button", { name: "End Hands-On" }));
    expect(onEndHandsOn).toHaveBeenCalledOnce();
  });

  it("stays clickable while the target menu is open, then releases once it closes", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, collapseDelayMs: 0 });
    await using _screen = await render(<Harness view={session()} />);

    using setInteractive = vi
      .spyOn(desktopLearnOverlay, "setNotchInteractive")
      .mockResolvedValue(undefined);
    await userEvent.click(page.getByRole("button", { name: "Change target app" }));
    await expect.element(page.getByRole("menuitem", { name: /Blender/ })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Refresh" })).toBeVisible();

    const root = page.getByTestId("learn-notch").element();
    setInteractive.mockClear();
    pointer(root, "pointerout");
    expect(setInteractive).not.toHaveBeenCalledWith(false);
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-expanded", "true");

    await userEvent.keyboard("{Escape}");
    await expect
      .poll(() => setInteractive.mock.calls.some(([value]) => value === false))
      .toBe(true);
  });

  it("shows a picked window's app icon on the target picker", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, collapseDelayMs: 0 });
    using _windows = vi.spyOn(desktopLearnOverlay, "listTargetWindows").mockResolvedValue([
      {
        id: "hwnd:7",
        appName: "Figma",
        title: "Logo.fig",
        platform: "windows",
        iconDataUrl: FIGMA_ICON,
      },
    ]);
    await using _screen = await render(<Harness view={session()} />);

    const trigger = page.getByRole("button", { name: "Change target app" });
    await userEvent.click(trigger);
    const item = page.getByRole("menuitem", { name: /Figma/ });
    await expect.element(item).toBeVisible();
    expect(item.element().querySelector("img")?.getAttribute("src")).toBe(FIGMA_ICON);

    await userEvent.click(item);
    await expect.element(trigger).toHaveTextContent("Figma");
    await expect
      .poll(() => trigger.element().querySelector("img")?.getAttribute("src"))
      .toBe(FIGMA_ICON);
  });

  it("hides observation chrome until a window is attached, and detaches it again", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, collapseDelayMs: 0 });
    await desktopLearnOverlay.setTargetLock(null);
    using _windows = vi
      .spyOn(desktopLearnOverlay, "listTargetWindows")
      .mockResolvedValue([
        { id: "hwnd:9", appName: "GeoGebra", title: "slope.ggb", platform: "windows" },
      ]);
    await using _screen = await render(<Harness view={session()} snapGesture="unavailable" />);
    const snapButtons = () =>
      page.getByRole("button", { name: "Snap target window" }).elements().length;

    const attach = page.getByRole("button", { name: "Attach a window…" });
    await expect.element(attach).toBeVisible();
    expect(page.getByRole("button", { name: "Change target app" }).query()).toBeNull();
    expect(snapButtons()).toBe(0);

    await userEvent.click(attach);
    await userEvent.click(page.getByRole("menuitem", { name: /GeoGebra/ }));
    const picker = page.getByRole("button", { name: "Change target app" });
    await expect.element(picker).toHaveTextContent("GeoGebra");
    await expect.poll(snapButtons).toBeGreaterThan(0);

    await userEvent.click(picker);
    await userEvent.click(page.getByRole("menuitem", { name: "Detach window" }));
    await expect.element(page.getByRole("button", { name: "Attach a window…" })).toBeVisible();
    expect(snapButtons()).toBe(0);
  });

  it("steps back through unlocked hint rungs and jumps to a newly unlocked one", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "hints", collapseDelayMs: 0 });
    const nudge = "Look at the modifier stack order.";
    const concept = "Weighted Normal reads the bevel's face areas.";
    const fragment = "Move Weighted Normal below Bevel.";
    const node: LearnNodeDocument = {
      ...NODE,
      hintLevel: 2,
      hints: [
        { level: 1, kind: "nudge", text: nudge, marksAssisted: false },
        { level: 2, kind: "concept", text: concept, marksAssisted: false },
      ],
    };
    await using screen = await render(<Harness view={session({ node })} />);

    await expect.element(page.getByText(concept)).toBeVisible();
    const previous = page.getByRole("button", { name: "Previous", exact: true });
    const next = page.getByRole("button", { name: "Next", exact: true });
    await expect.element(next).toBeDisabled();

    await userEvent.click(previous);
    await expect.element(page.getByText(nudge)).toBeVisible();
    await expect.element(page.getByText(concept)).not.toBeInTheDocument();
    await expect.element(previous).toBeDisabled();

    await userEvent.click(next);
    await expect.element(page.getByText(concept)).toBeVisible();

    const firstRung = page.getByRole("button", { name: /1 Nudge/ });
    await userEvent.click(firstRung);
    await expect.element(firstRung).toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByText(nudge)).toBeVisible();
    await expect.element(page.getByRole("button", { name: /3 Fragment/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Unlock Rung 3" })).toBeVisible();

    await screen.rerender(
      <Harness
        view={session({
          node: {
            ...node,
            hintLevel: 3,
            hints: [
              ...node.hints,
              { level: 3, kind: "fragment", text: fragment, marksAssisted: true },
            ],
          },
        })}
      />,
    );
    await expect.element(page.getByText(fragment)).toBeVisible();
    await expect.element(page.getByText(nudge)).not.toBeInTheDocument();
  });

  it("follows the course depth in the Step panel", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    const node: LearnNodeDocument = {
      ...NODE,
      steps: [
        { id: "scale", title: "Apply scale", detail: "Ctrl A, then Scale", done: true },
        { id: "bevel", title: "Add a Bevel", detail: "Three segments", done: false },
        { id: "normals", title: "Weighted Normal", detail: "Below the bevel", done: false },
      ],
    };
    const tree = (depth: "guided" | "standard" | "fast-track") => ({ ...TREE, depth });

    await using screen = await render(<Harness view={session({ node, tree: tree("guided") })} />);
    await expect.element(page.getByText("Ctrl A, then Scale")).toBeVisible();
    await expect.element(page.getByText("Below the bevel")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Show a hint/ })).toBeVisible();

    await screen.rerender(<Harness view={session({ node, tree: tree("standard") })} />);
    await expect.element(page.getByText("Three segments")).toBeVisible();
    await expect.element(page.getByText("Below the bevel")).not.toBeInTheDocument();

    await screen.rerender(<Harness view={session({ node, tree: tree("fast-track") })} />);
    await expect.element(page.getByRole("button", { name: /Need a hint\?/ })).toBeVisible();
    await expect.element(page.getByText("Three segments")).not.toBeInTheDocument();
    await expect.element(page.getByText(/Expected:/)).toBeVisible();
  });

  it("arms no clock without a check to age or a running timer, nor while the learner is away", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "check" });
    const { lastCheck: _lastCheck, lastCheckCriteria: _criteria, ...unchecked } = NODE;
    using clocks = watchClockSubscriptions();
    const running = applyLearnFocusTimerAction(
      createLearnFocusTimer(),
      { action: "start" },
      FIXED_START_MS,
    );
    await using screen = await render(<Harness view={session({ node: unchecked })} />);
    expect(page.getByText("No check has run for this step yet.").elements()).toHaveLength(1);
    expect(clocks.count()).toBe(0);

    // A check to age arms the minute clock; a running focus timer, the second clock.
    await screen.rerender(<Harness view={session()} />);
    expect(page.getByText(/3 \/ 4 criteria passed/).elements()).toHaveLength(1);
    expect(clocks.count()).toBeGreaterThan(0);
    await screen.rerender(<Harness view={session()} away />);
    expect(clocks.count()).toBe(0);

    await desktopLearnOverlay.updateNotch({ tab: "focus" });
    await screen.rerender(<Harness view={session({ node: unchecked })} />);
    expect(clocks.count()).toBe(0);
    await screen.rerender(<Harness view={session({ node: unchecked })} focusTimer={running} />);
    expect(clocks.count()).toBeGreaterThan(0);
    await screen.rerender(
      <Harness view={session({ node: unchecked })} focusTimer={running} away />,
    );
    expect(clocks.count()).toBe(0);
  });

  it("starts the focus timer from the Focus tab", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateFocusTimer({ action: "set-mode", mode: "focus" });
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "focus" });
    await using _screen = await render(<Harness view={session()} />);

    await expect.element(page.getByText("25:00")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Start", exact: true }));
    await expect.element(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await desktopLearnOverlay.updateFocusTimer({ action: "reset" });
  });

  it("shows Quick Help as an amber pill from one hint request, until another module or Back to Mastery", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "step" });
    const requestHint = vi.fn(async () => ({
      ok: true as const,
      data: { ...NODE, hintLevel: 3 as const },
    }));
    function QuickHelpHarness() {
      const quickHelp = useLearnQuickHelp({
        learnClient: { requestHint },
        canRequestHint: true,
        workspaceRoot: "/w",
        node: NODE,
        onNode: () => {},
        onError: () => {},
      });
      return (
        <>
          {/* The composer's Direct help lives in the tutor's own window. */}
          <button type="button" onClick={() => void quickHelp.start()}>
            Direct help
          </button>
          <Harness view={session({ quickHelp })} />
        </>
      );
    }
    await using _screen = await render(<QuickHelpHarness />);
    const pill = page.getByTestId("learn-quick-help-pill");
    await expect.element(pill).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Direct help" }));
    await expect.element(pill).toBeVisible();
    expect(requestHint).toHaveBeenCalledTimes(1);
    expect(requestHint).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: "hard-surface", nodeSlug: "bevel", mode: "quick-help" }),
    );

    // a -> b -> a: another module ends it for good.
    await desktopLearnOverlay.updateNotch({ activeNodeSlug: "edge-flow" });
    await expect.element(pill).not.toBeInTheDocument();
    await desktopLearnOverlay.updateNotch({ activeNodeSlug: "bevel" });
    await expect.element(pill).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Direct help" }));
    await expect.element(pill).toBeVisible();
    await userEvent.click(pill.getByRole("button", { name: "Back to Mastery" }));
    await expect.element(pill).not.toBeInTheDocument();
    expect(requestHint).toHaveBeenCalledTimes(2);

    await userEvent.click(page.getByRole("button", { name: "Direct help" }));
    await expect.element(pill).toBeVisible();
    await desktopLearnOverlay.endHandsOn();
    await expect.element(pill).not.toBeInTheDocument();
  });

  it("triggers region snap from the notch header on desktop and toggles Hide from recordings in Adjust notch", async () => {
    await resetOverlay();
    __resetClientSettingsPersistenceForTests();
    await updateClientSettings({ learnHideFromRecordings: false });
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    using snapRegionSpy = vi.spyOn(desktopLearnOverlay, "snapRegion").mockResolvedValue({
      captured: true,
      appName: "Blender",
      dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      mimeType: "image/jpeg",
    });

    try {
      {
        using _bridge = installLearnOverlayBridge("win32");
        await using desktop = await render(<Harness view={session()} />);
        const header = page.getByTestId("learn-notch-header");
        const gap = header.element().querySelector(".learn-notch-camera-gap")!;
        const expectCameraClear = (count: number) => {
          const controls = header.getByRole("button").elements();
          expect(controls).toHaveLength(count);
          const cameraRight = gap.getBoundingClientRect().right;
          for (const control of controls) {
            expect(control.getBoundingClientRect().left).toBeGreaterThan(cameraRight);
          }
        };
        expectCameraClear(7);
        await desktop.rerender(<Harness view={session()} observationGrant={OBSERVATION_GRANT} />);
        expectCameraClear(8);
        await userEvent.click(page.getByRole("button", { name: "Snap region" }));
        expect(snapRegionSpy).toHaveBeenCalledOnce();
      }

      // The browser preview cannot capture a region, so it offers none.
      await using _screen = await render(<Harness view={session()} />);
      await expect.element(page.getByRole("button", { name: "Adjust notch" })).toBeVisible();
      expect(page.getByRole("button", { name: "Snap region" }).query()).toBeNull();

      await userEvent.click(page.getByRole("button", { name: "Adjust notch" }));
      const hideToggle = page.getByRole("switch", { name: "Hide from recordings" });
      await expect.element(hideToggle).toBeVisible();
      await expect.element(hideToggle).not.toBeChecked();
      await userEvent.click(hideToggle);
      await expect.element(hideToggle).toBeChecked();
      expect(getClientSettings().learnHideFromRecordings).toBe(true);
    } finally {
      __resetClientSettingsPersistenceForTests();
    }
  });

  // W-U1
  it("asks below the resting pill before the tutor looks, with Enter allowing once", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    await using screen = await render(
      <Harness view={session()} pendingObservationRequest={OBSERVATION_REQUEST} />,
    );

    const chip = page.getByTestId("learn-observation-consent");
    await expect
      .poll(() => chip.element().textContent)
      .toContain("Tutor wants to look at scene.blend - Blender");
    // The 38px shell clips its overflow, so the chip sits beside it inside the notch root.
    const shell = page.getByTestId("learn-notch-shell").element();
    expect(shell.contains(chip.element())).toBe(false);
    expect(page.getByTestId("learn-notch").element().contains(chip.element())).toBe(true);
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-expanded", "false");

    const allowOnce = page.getByRole("button", { name: "Allow once" });
    await expect.element(allowOnce).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "req-1", decision: "allow-once" });

    await userEvent.click(page.getByRole("button", { name: "For this session" }));
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "req-1", decision: "allow-session" });
    await userEvent.click(page.getByRole("button", { name: "Deny" }));
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "req-1", decision: "deny" });
    await userEvent.click(allowOnce);
    await userEvent.keyboard("{Escape}");
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "req-1", decision: "deny" });

    // A window the host cannot verify gets no session-wide grant, and says why it asks again.
    await screen.rerender(
      <Harness
        view={session()}
        pendingObservationRequest={{
          ...OBSERVATION_REQUEST,
          requestId: "req-2",
          askReason: "document-changed",
          liveTitle: "",
          canGrantSession: false,
        }}
      />,
    );
    await expect.poll(() => chip.element().textContent).toContain("Tutor wants to look at Blender");
    await expect
      .poll(() => chip.element().textContent)
      .toContain("Window changed. Confirm before sharing");
    await expect.element(page.getByRole("button", { name: "Allow once" })).toBeVisible();
    expect(page.getByRole("button", { name: "For this session" }).query()).toBeNull();
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-expanded", "false");
  });

  it("asks inside the expanded notch above the tab panel", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    await using _screen = await render(
      <Harness
        view={session()}
        pendingObservationRequest={{ ...OBSERVATION_REQUEST, askReason: "not-foreground" }}
      />,
    );

    const chip = page.getByTestId("learn-observation-consent");
    await expect
      .poll(() => chip.element().textContent)
      .toContain("Target window was in the background");
    expect(page.getByTestId("learn-notch-expanded").element().contains(chip.element())).toBe(true);
    expect(page.getByTestId("learn-observation-consent").elements()).toHaveLength(1);
    await userEvent.click(page.getByRole("button", { name: "For this session" }));
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "req-1", decision: "allow-session" });
  });

  it("never takes Enter or focus from a field the learner is typing in", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    await using screen = await render(<Harness view={session()} composer />);
    const composer = page.getByRole("textbox", { name: "Composer" });
    await userEvent.click(composer);
    await userEvent.keyboard("draft");

    await screen.rerender(
      <Harness view={session()} composer pendingObservationRequest={OBSERVATION_REQUEST} />,
    );
    await expect.element(page.getByTestId("learn-observation-consent")).toBeVisible();
    await expect.element(composer).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(resolveSpy).not.toHaveBeenCalled();
    await expect.element(composer).toHaveValue("draft\n");
  });

  it("stops sharing from the share dot without opening the notch", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    using revokeSpy = vi
      .spyOn(desktopLearnOverlay, "revokeObservationGrant")
      .mockResolvedValue(undefined);
    using updateSpy = vi.spyOn(desktopLearnOverlay, "updateNotch");
    await using _resting = await render(
      <Harness view={session()} observationGrant={OBSERVATION_GRANT} />,
    );

    const dot = page.getByRole("button", { name: "Stop sharing with tutor" });
    await expect.element(dot).toBeVisible();
    expect(page.getByTestId("learn-notch-pill").element().contains(dot.element())).toBe(true);
    await userEvent.click(dot);
    expect(revokeSpy).toHaveBeenCalledOnce();
    expect(updateSpy).not.toHaveBeenCalled();
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-expanded", "false");
  });

  it("shows the share dot in the expanded header", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    using revokeSpy = vi
      .spyOn(desktopLearnOverlay, "revokeObservationGrant")
      .mockResolvedValue(undefined);
    await using _screen = await render(
      <Harness view={session()} observationGrant={OBSERVATION_GRANT} />,
    );

    const dot = page.getByRole("button", { name: "Stop sharing with tutor" });
    await expect.element(dot).toBeVisible();
    expect(page.getByTestId("learn-notch-header").element().contains(dot.element())).toBe(true);
    await userEvent.click(dot);
    expect(revokeSpy).toHaveBeenCalledOnce();
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");
  });

  it("keeps consent button focus across re-renders for the same requestId", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    const screen = await render(
      <Harness view={session()} pendingObservationRequest={OBSERVATION_REQUEST} />,
    );
    await using _screen = screen;

    const deny = page.getByRole("button", { name: "Deny" });
    deny.element().focus();
    await expect.element(deny).toHaveFocus();

    // A timer-driven re-render for the same prompt must not steal focus back to Allow once.
    await desktopLearnOverlay.updateFocusTimer({ action: "start" });
    await screen.rerender(
      <Harness
        view={session({ requestingHint: true })}
        pendingObservationRequest={OBSERVATION_REQUEST}
      />,
    );
    await expect.element(deny).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "req-1", decision: "deny" });
  });
});
