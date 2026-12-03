import type { LearnNodeDocument, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { render } from "../../../../test/render";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../../../lib/desktopLearnOverlay";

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
      <output aria-label="Active module">{overlay.activeNodeSlug}</output>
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
    // A command decides this check, so no empty window preview stands in for it.
    await expect.element(page.getByText("Not recorded")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Capture target window" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Re-Run Check/ }));
    expect(view.runCheck).toHaveBeenCalledOnce();
    await expect.element(page.getByRole("button", { name: "Start focus timer" })).toBeVisible();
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
});
