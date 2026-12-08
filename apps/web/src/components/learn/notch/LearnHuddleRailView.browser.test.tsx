import type {
  DesktopLearnFocusTimerState,
  DesktopLearnObservationGrantSummary,
  DesktopLearnPendingObservationRequest,
  DesktopLearnSnapGesture,
} from "@t3tools/contracts";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { installLearnOverlayBridge } from "../../../../test/learnOverlayBridge";
import { render, watchClockSubscriptions } from "../../../../test/render";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../../../lib/desktopLearnOverlay";
import { applyLearnFocusTimerAction, createLearnFocusTimer } from "../learnFocusTimer";

import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";
import { LearnHuddleRailView } from "./LearnHuddleRailView";

const TREE: LearnTreeSnapshot = {
  courseId: "effect-systems",
  title: "Effect Systems",
  workspaceRoot: "/w",
  courseDir: "/w/course",
  updatedAt: "2026-11-28T00:00:00.000Z",
  nodes: [],
};

const NODE: LearnNodeDocument = {
  courseId: "effect-systems",
  slug: "typed-retry",
  title: "Typed Retry Schedules",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "m", sheet: "s", cue: "Compose Schedule.exponential capped at 3." },
  baseMaterial: "m",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 1,
  hints: [{ level: 1, kind: "nudge", text: "Which schedule doubles?", marksAssisted: false }],
  checkSpec: { command: "vp test run src/retryPolicy.test.ts" },
  steps: [
    { id: "1", title: "Import Schedule", done: true },
    { id: "2", title: "Back off exponentially", done: false },
  ],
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

const MODULE_TREE: LearnTreeSnapshot = {
  ...TREE,
  nodes: [
    {
      slug: "typed-retry",
      title: "Typed Retry Schedules",
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "fibers",
      title: "Fibers",
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "streams",
      title: "Streams",
      childrenSlugs: [],
      status: "locked",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
  ],
};

const FIXED_START_MS = Date.parse("2026-12-06T00:00:00.000Z");

function Harness({
  view,
  onEndHandsOn = () => {},
  snapGesture,
  away,
  focusTimer,
  pendingObservationRequest,
  observationGrant,
}: {
  readonly view: LearnHandsOnSessionView;
  readonly onEndHandsOn?: () => void;
  /** What the desktop host reports; the browser preview never sets it. */
  readonly snapGesture?: DesktopLearnSnapGesture;
  /** The desktop host's lock and sleep state; the browser preview is never away. */
  readonly away?: boolean;
  readonly focusTimer?: DesktopLearnFocusTimerState;
  readonly pendingObservationRequest?: DesktopLearnPendingObservationRequest;
  readonly observationGrant?: DesktopLearnObservationGrantSummary;
}) {
  const hostOverlay = useDesktopLearnOverlayState();
  const overlay = {
    ...hostOverlay,
    ...(snapGesture ? { snapGesture } : {}),
    ...(away === undefined ? {} : { away }),
    ...(focusTimer === undefined ? {} : { focusTimer }),
    ...(pendingObservationRequest === undefined ? {} : { pendingObservationRequest }),
    ...(observationGrant === undefined ? {} : { observationGrant }),
  };
  return (
    <SharedTooltipProvider>
      <output aria-label="Active module">{overlay.activeNodeSlug}</output>
      <output aria-label="Pinned">{String(overlay.notchPinned)}</output>
      <output aria-label="Docked">{String(overlay.railDocked)}</output>
      <div style={{ width: 380, height: 760 }}>
        <LearnHuddleRailView
          overlay={overlay}
          session={view}
          onReturnToApp={() => {}}
          onEndHandsOn={onEndHandsOn}
        />
      </div>
    </SharedTooltipProvider>
  );
}

describe("LearnHuddleRailView", () => {
  const resetOverlay = async () => {
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/w",
      presentationMode: "huddle-rail",
      targetLock: { appName: "VS Code" },
    });
    await desktopLearnOverlay.updateNotch({ railTab: "step" });
    await desktopLearnOverlay.restoreHuddleRail();
  };

  it("arms no clock at rest or while away, and ages a check only while one exists", async () => {
    await resetOverlay();
    using clocks = watchClockSubscriptions();
    const running = applyLearnFocusTimerAction(
      createLearnFocusTimer(),
      { action: "start" },
      FIXED_START_MS,
    );
    await using screen = await render(<Harness view={session()} />);
    expect(page.getByText("Focus", { exact: true }).elements().length).toBeGreaterThan(0);
    expect(clocks.count()).toBe(0);

    // The pinned focus bar ticks each second only while its timer runs and the learner is here.
    await screen.rerender(<Harness view={session()} focusTimer={running} />);
    expect(clocks.count()).toBeGreaterThan(0);
    await screen.rerender(<Harness view={session()} focusTimer={running} away />);
    expect(clocks.count()).toBe(0);

    await desktopLearnOverlay.updateNotch({ railTab: "check" });
    await screen.rerender(<Harness view={session()} />);
    expect(clocks.count()).toBe(0);
    const checked = session({
      node: {
        ...NODE,
        lastCheck: {
          passed: false,
          exitCode: 1,
          output: "FAIL retry",
          truncated: false,
          usedDirenv: false,
          ranAt: "2026-11-28T00:00:00.000Z",
        },
      },
    });
    await screen.rerender(<Harness view={checked} />);
    expect(clocks.count()).toBeGreaterThan(0);
    await screen.rerender(<Harness view={checked} away />);
    expect(clocks.count()).toBe(0);
  });

  it("shows Quick Help in the header with its way back to Mastery", async () => {
    await resetOverlay();
    const stop = vi.fn();
    const quickHelp = {
      active: true,
      blocked: null,
      pending: false,
      start: vi.fn(async () => {}),
      stop,
    };
    await using screen = await render(<Harness view={session({ quickHelp })} />);
    const pill = page.getByTestId("learn-quick-help-pill");
    await expect.element(pill).toBeVisible();
    await userEvent.click(pill.getByRole("button", { name: "Back to Mastery" }));
    expect(stop).toHaveBeenCalledTimes(1);
    await screen.rerender(
      <Harness view={session({ quickHelp: { ...quickHelp, active: false } })} />,
    );
    await expect.element(pill).not.toBeInTheDocument();
  });

  it("docks all five tabs with the course, step, and target in the header", async () => {
    await resetOverlay();
    await using _screen = await render(<Harness view={session()} />);

    for (const name of ["Step", "Check", "Hints", "Tutor", "Focus"]) {
      await expect.element(page.getByRole("tab", { name })).toBeVisible();
    }
    await expect.element(page.getByText("Effect Systems")).toBeVisible();
    await expect.element(page.getByText("Step 2/2")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Change target app" }))
      .toHaveTextContent("VS Code");
  });

  it("re-runs the check from the Check tab and shows the pinned focus bar", async () => {
    await resetOverlay();
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    await userEvent.click(page.getByRole("tab", { name: "Check" }));
    // A snap goes to the tutor, so the check shows no window preview of its own.
    await expect.element(page.getByText("Not recorded")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Snap target window" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Re-Run Check/ }));
    expect(view.runCheck).toHaveBeenCalledOnce();
    await expect.element(page.getByRole("button", { name: "Start focus timer" })).toBeVisible();
  });

  it("offers Snap in the header from the session's start where the gesture is unwatched", async () => {
    await resetOverlay();
    const headerSnaps = () =>
      page
        .getByRole("button", { name: "Snap target window" })
        .elements()
        .filter((button) => button.closest("header") !== null);
    const watched = await render(<Harness view={session()} />);
    await expect.element(page.getByRole("tab", { name: "Step" })).toBeVisible();
    expect(headerSnaps()).toHaveLength(0);
    await watched[Symbol.asyncDispose]();

    await using _unwatched = await render(<Harness view={session()} snapGesture="unavailable" />);
    await vi.waitFor(() => expect(headerSnaps()).toHaveLength(1));
  });

  it("offers Snap region only on a Windows or macOS desktop host", async () => {
    await resetOverlay();
    const snapRegion = () => page.getByRole("button", { name: "Snap region" }).query();
    for (const platform of [null, "linux", "win32", "darwin"] as const) {
      using _bridge = platform === null ? null : installLearnOverlayBridge(platform);
      await using _screen = await render(<Harness view={session()} />);
      await expect.element(page.getByRole("tab", { name: "Step" })).toBeVisible();
      if (platform === "win32" || platform === "darwin") expect(snapRegion()).not.toBeNull();
      else expect(snapRegion()).toBeNull();
    }
  });

  it("keeps both the Quick reference and the full lesson inline in the rail", async () => {
    await resetOverlay();
    await using _screen = await render(<Harness view={session()} />);

    expect(page.getByRole("button", { name: /Open full lesson/ }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect.element(page.getByTestId("learn-step-quick-reference")).toHaveTextContent("s");
    await userEvent.click(page.getByRole("button", { name: /Read lesson/ }));
    await expect.element(page.getByTestId("learn-step-lesson")).toHaveTextContent("m");
  });

  it("keeps the Quick reference open across a tab switch", async () => {
    await resetOverlay();
    await using _screen = await render(<Harness view={session()} />);

    await userEvent.click(page.getByRole("button", { name: /Quick reference/ }));
    await expect.element(page.getByTestId("learn-step-quick-reference")).toBeVisible();
    await userEvent.click(page.getByRole("tab", { name: "Hints" }));
    await expect.element(page.getByTestId("learn-step-quick-reference")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("tab", { name: "Step" }));
    await expect.element(page.getByTestId("learn-step-quick-reference")).toBeVisible();
    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
  });

  it("checks my work from the Step tab and switches the rail to Check", async () => {
    await resetOverlay();
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    await userEvent.click(page.getByRole("button", { name: "Check My Work" }));
    expect(view.runCheck).toHaveBeenCalledOnce();
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("keeps a ticked step through Check My Work and back to the Step tab", async () => {
    await resetOverlay();
    await using _screen = await render(<Harness view={session()} />);

    const mark = page.getByRole("checkbox", { name: "Mark step 2 done for now" });
    await userEvent.click(mark);
    await expect.element(mark).toBeChecked();
    await userEvent.click(page.getByRole("button", { name: "Check My Work" }));
    await expect
      .element(page.getByRole("tab", { name: "Check" }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.click(page.getByRole("tab", { name: "Step" }));
    await expect
      .element(page.getByRole("checkbox", { name: "Mark step 2 done for now" }))
      .toBeChecked();
  });

  it("shows a failed check request in the Check tab", async () => {
    await resetOverlay();
    await desktopLearnOverlay.updateNotch({ railTab: "check" });
    await using _screen = await render(
      <Harness view={session({ error: "The environment disconnected." })} />,
    );

    await expect
      .element(page.getByTestId("learn-session-error"))
      .toHaveTextContent("The environment disconnected.");
  });

  it("drops the docked rail and notch pin when the session ends", async () => {
    await resetOverlay();
    await desktopLearnOverlay.dockHuddleRail();
    await desktopLearnOverlay.updateNotch({ pinned: true });
    await desktopLearnOverlay.endHandsOn();
    await using _screen = await render(<Harness view={session()} />);

    await expect.element(page.getByLabelText("Pinned")).toHaveTextContent("false");
    await expect.element(page.getByLabelText("Docked")).toHaveTextContent("false");
  });

  it("switches to another unlocked module from the header", async () => {
    await resetOverlay();
    await using _screen = await render(<Harness view={session({ tree: MODULE_TREE })} />);

    await userEvent.click(page.getByRole("button", { name: "Module: Typed Retry Schedules" }));
    await expect
      .element(page.getByRole("menuitem", { name: /Streams/ }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.click(page.getByRole("menuitem", { name: /Fibers/ }));
    await expect.element(page.getByLabelText("Active module")).toHaveTextContent("fibers");
  });

  it("ends the session from the rail header", async () => {
    await resetOverlay();
    const onEndHandsOn = vi.fn();
    await using _screen = await render(<Harness view={session()} onEndHandsOn={onEndHandsOn} />);

    await userEvent.click(page.getByRole("button", { name: "End Hands-On" }));
    expect(onEndHandsOn).toHaveBeenCalledOnce();
  });

  it("docks beside the target and restores", async () => {
    await resetOverlay();
    await using _screen = await render(<Harness view={session()} />);

    await userEvent.click(page.getByRole("button", { name: "Dock rail beside target" }));
    await expect.element(page.getByText("· Tiled")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Undock rail" }));
    await expect.element(page.getByText("· Tiled")).not.toBeInTheDocument();
  });

  it("shows the revealed hint and unlocks the next rung", async () => {
    await resetOverlay();
    const view = session();
    await using _screen = await render(<Harness view={view} />);

    await userEvent.click(page.getByRole("tab", { name: "Hints" }));
    await expect.element(page.getByText("Which schedule doubles?")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Unlock Rung 2" }));
    expect(view.requestHint).toHaveBeenCalledOnce();
  });

  // W-U1
  it("asks below the header before the tutor looks and stops sharing from the share dot", async () => {
    await resetOverlay();
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    using revokeSpy = vi
      .spyOn(desktopLearnOverlay, "revokeObservationGrant")
      .mockResolvedValue(undefined);
    await using screen = await render(
      <Harness
        view={session()}
        pendingObservationRequest={{
          requestId: "rail-1",
          askReason: "minimized",
          liveTitle: "retry.ts - proj - Visual Studio Code",
          appName: "Code",
          canGrantSession: true,
          reason: "Check the retry policy",
        }}
      />,
    );

    const chip = page.getByTestId("learn-observation-consent");
    await expect
      .poll(() => chip.element().textContent)
      .toContain("Tutor wants to look at retry.ts - proj - Visual Studio Code");
    await expect.poll(() => chip.element().textContent).toContain("Target window was minimized");
    await expect.poll(() => chip.element().textContent).toContain("Check the retry policy");
    await expect.element(page.getByRole("button", { name: "Allow once" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "rail-1", decision: "allow-once" });
    await userEvent.click(page.getByRole("button", { name: "For this session" }));
    expect(resolveSpy).toHaveBeenLastCalledWith({
      requestId: "rail-1",
      decision: "allow-session",
    });
    await userEvent.click(page.getByRole("button", { name: "Deny" }));
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "rail-1", decision: "deny" });

    await screen.rerender(
      <Harness
        view={session()}
        observationGrant={{ appName: "Code", title: "retry.ts - proj - Visual Studio Code" }}
      />,
    );
    expect(page.getByTestId("learn-observation-consent").query()).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Stop sharing with tutor" }));
    expect(revokeSpy).toHaveBeenCalledOnce();
  });
});
