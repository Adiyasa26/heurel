import type {
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { fakeTimers, render } from "../../../../test/render";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";
import { learnShortcutLabel } from "../learnShortcuts";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../../../lib/desktopLearnOverlay";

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
    canRunCheck: true,
    canRequestHint: true,
    refresh: vi.fn(async () => {}),
    runCheck: vi.fn(async () => {}),
    requestHint: vi.fn(async () => {}),
    ...patch,
  };
}

function Harness({
  view,
  onEndHandsOn = () => {},
}: {
  readonly view: LearnHandsOnSessionView;
  readonly onEndHandsOn?: () => void;
}) {
  const overlay = useDesktopLearnOverlayState();
  return (
    <SharedTooltipProvider>
      <output aria-label="Tutor mode">{overlay.tutorMode}</output>
      <output aria-label="Active module">{overlay.activeNodeSlug}</output>
      <output aria-label="Pinned">{String(overlay.notchPinned)}</output>
      <LearnNotchView
        overlay={overlay}
        session={view}
        onReturnToApp={() => {}}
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
      expandedWidth: 640,
      motionPreset: "lively",
      glassOpacity: 0.78,
      autoMinimizeOnHandsOn: true,
      xFraction: null,
    });
    await desktopLearnOverlay.setTutorMode("closed");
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
    await expect.element(page.getByText("Missing Weighted Normal")).toBeVisible();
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
    await expect.poll(() => pill.element().textContent).toContain("Passed · Owned");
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
    await expect.poll(() => pill.element().textContent).toContain("Passed · Rep 1/2");
    await expect.element(page.getByRole("button", { name: /Twin-Rep/ })).toBeVisible();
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

  it("shows the task for a node without steps and reads the lesson inline, pinned open", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, tab: "step" });
    const generated: LearnNodeDocument = {
      ...NODE,
      steps: [],
      zoomContent: { material: "Full bevel lesson", sheet: "Bevel the edges", cue: "Bevel" },
    };
    await using _screen = await render(<Harness view={session({ node: generated })} />);

    await expect.element(page.getByTestId("learn-step-task")).toHaveTextContent("Bevel the edges");
    await userEvent.click(page.getByRole("button", { name: /Read lesson/ }));
    await expect
      .element(page.getByTestId("learn-step-lesson"))
      .toHaveTextContent("Full bevel lesson");
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("true");

    await userEvent.click(page.getByRole("button", { name: /Read lesson/ }));
    await expect.element(page.getByTestId("learn-step-lesson")).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
  });

  it("keeps one fixed size across all four tabs and has no text inputs", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    await using _screen = await render(<Harness view={session()} />);

    const expanded = page.getByTestId("learn-notch-expanded");
    await expect.element(expanded).toBeVisible();
    const sizes: string[] = [];
    for (const name of ["Step", "Check", "Hints", "Focus"]) {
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
    expect(sizes[0]).toBe("640x344");
    // Tabs slide in from the side they sit on.
    await expect.element(page.getByRole("tabpanel")).toHaveAttribute("data-direction", "forward");
    await userEvent.click(page.getByRole("tab", { name: "Step" }));
    await expect.element(page.getByRole("tabpanel")).toHaveAttribute("data-direction", "backward");
  });

  it("morphs one outline to the chosen expanded width", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expandedWidth: 700, motionPreset: "off" });
    await using _screen = await render(<Harness view={session()} />);

    const shell = page.getByTestId("learn-notch-shell");
    await expect.element(shell).toHaveAttribute("data-expanded", "false");
    expect((shell.element() as HTMLElement).offsetWidth).toBe(320);
    expect((shell.element() as HTMLElement).offsetHeight).toBe(38);

    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    await expect.element(shell).toHaveAttribute("data-expanded", "true");
    expect((shell.element() as HTMLElement).offsetWidth).toBe(700);
    expect((shell.element() as HTMLElement).offsetHeight).toBe(344);
    expect((page.getByTestId("learn-notch-expanded").element() as HTMLElement).offsetWidth).toBe(
      700,
    );
    await expect.element(page.getByTestId("learn-notch")).toHaveAttribute("data-motion", "off");
  });

  it("fits the Step footer inside the narrowest expanded notch and moves shortcuts to tooltips", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({
      expanded: true,
      pinned: true,
      tab: "step",
      expandedWidth: 560,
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
    expect((shell.element() as HTMLElement).offsetWidth).toBe(560);
    // The footer badge names the rep; the panel above it spells out its task.
    await expect.element(page.getByTestId("learn-twin-rep-prompt")).toBeInTheDocument();
    expect(page.getByText("Rep 2 · Unassisted Twin-Rep").elements()).toHaveLength(2);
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
    await expect.element(prompt.getByText("Rep 2 · Unassisted Twin-Rep")).toBeVisible();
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
    await expect.poll(() => pill.element().textContent).toContain("Use 3 segments");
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

    await userEvent.click(page.getByRole("button", { name: "Wider notch" }));
    await expect.element(page.getByLabelText("Expanded width")).toHaveTextContent("660 px");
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
      notchExpandedWidth: 660,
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
    await expect.element(page.getByText("Not recorded")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Re-Check/ }));
    expect(view.runCheck).toHaveBeenCalledOnce();
  });

  it("hides the window preview for a shell check until the learner snaps one", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true, tab: "check" });
    const shellNode: LearnNodeDocument = { ...NODE, verifierKind: "shell" };
    await using _screen = await render(<Harness view={session({ node: shellNode })} />);

    await expect.element(page.getByText(/3 \/ 4 criteria passed/)).toBeVisible();
    await expect.element(page.getByText("Not recorded")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Capture target window" }));
    await expect.element(page.getByText("Not recorded")).toBeVisible();
  });

  it("toggles the detached tutor from the header and switches themes from Adjust notch", async () => {
    await resetOverlay();
    await using _viewport = await widenViewport();
    await desktopLearnOverlay.updateNotch({ expanded: true, pinned: true });
    await using _screen = await render(<Harness view={session()} />);

    const tutor = page.getByRole("button", { name: "Tutor", exact: true });
    await expect.element(tutor).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(tutor);
    await expect.element(page.getByLabelText("Tutor mode")).toHaveTextContent("popup");
    await expect.element(tutor).toHaveAttribute("aria-pressed", "true");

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
});
