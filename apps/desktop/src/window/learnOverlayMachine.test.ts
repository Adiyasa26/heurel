import { assert, describe, it } from "@effect/vitest";

import {
  FOCUS_TIMER_DURATIONS_SEC,
  ISLAND_CENTER_SNAP_PX,
  LEARN_NOTCH_CANVAS_COMPACT_SIZE,
  LEARN_NOTCH_CANVAS_WIDE_SIZE,
  LEARN_RAIL_DEFAULT_WIDTH_PX,
  LEARN_RAIL_MAX_WIDTH_PX,
  LEARN_RAIL_MIN_WIDTH_PX,
  LEARN_TUTOR_EDGE_INSET_PX,
  LEARN_TUTOR_ORB_SIZE,
  LEARN_TUTOR_POPUP_SIZE,
  applyLearnOverlayPreferences,
  clampRailWidth,
  computeNotchBounds,
  computeNotchLayout,
  computeNotchShapeRects,
  computeSplitLayoutBounds,
  computeTutorBounds,
  createInitialDesktopLearnOverlayState,
  endHandsOnState,
  normalizeLearnShapeRects,
  notchWindowLeft,
  rememberNotchXFraction,
  resolveLiveFocusTimerState,
  resolvePresentationMode,
  selectLearnWorkArea,
  setNotchPositionState,
  setRailDockedState,
  setTargetLockState,
  setTutorModeState,
  setTutorPositionState,
  snapTutorOrbPosition,
  startHandsOnState,
  updateFocusTimerState,
  updateNotchState,
  type LearnRect,
} from "./learnOverlayMachine.ts";

const WIDE_WORK_AREA: LearnRect = { x: 0, y: 0, width: 1920, height: 1040 };
const COMPACT_WORK_AREA: LearnRect = { x: 0, y: 0, width: 1280, height: 760 };

describe("learnOverlayMachine", () => {
  it("selects huddle-rail on linux and notch on win32/darwin", () => {
    assert.equal(resolvePresentationMode("linux"), "huddle-rail");
    assert.equal(resolvePresentationMode("win32"), "notch");
    assert.equal(resolvePresentationMode("darwin"), "notch");

    assert.equal(createInitialDesktopLearnOverlayState("linux").presentationMode, "huddle-rail");
    assert.equal(createInitialDesktopLearnOverlayState("win32").presentationMode, "notch");
  });

  it("transitions hands-on lifecycle and notch/target/rail fields cleanly", () => {
    const initial = createInitialDesktopLearnOverlayState("win32");
    const started = startHandsOnState(initial, {
      environmentId: "env-1",
      projectId: "proj-1",
      workspaceRoot: "D:/repo",
      courseId: "course-1",
      activeNodeSlug: "intro-01",
      tutorThreadId: "thread-1",
      targetLock: { appName: "Code", windowTitleContains: "exercise" },
    });

    assert.isTrue(started.active);
    assert.equal(started.workspaceRoot, "D:/repo");
    assert.equal(started.activeNodeSlug, "intro-01");
    assert.equal(started.targetLock?.appName, "Code");
    assert.equal(started.targetLock?.connected, true);

    const updated = updateNotchState(started, {
      expanded: true,
      pinned: true,
      tab: "hints",
      theme: "glass",
    });
    assert.isTrue(updated.notchExpanded);
    assert.isTrue(updated.notchPinned);
    assert.equal(updated.notchTab, "hints");
    assert.equal(updated.notchTheme, "glass");

    const locked = setTargetLockState(
      updated,
      { appName: "Blender", windowId: "hwnd:42" },
      { connected: false, lastSeenTitle: "Scene.blend" },
    );
    assert.deepEqual(locked.targetLock, {
      appName: "Blender",
      windowId: "hwnd:42",
      connected: false,
      lastSeenTitle: "Scene.blend",
    });

    const docked = setRailDockedState(locked, true);
    assert.isTrue(docked.railDocked);

    const ended = endHandsOnState(docked);
    assert.isFalse(ended.active);
    assert.isFalse(ended.notchExpanded);
    assert.isFalse(ended.notchPinned);
    assert.equal(ended.tutorMode, "closed");
    assert.isFalse(ended.railDocked);
    assert.equal(ended.notchTheme, "glass");
  });

  it("computes notch canvas dimensions and center-snap drag math", () => {
    const state = createInitialDesktopLearnOverlayState("win32");
    const wideBounds = computeNotchBounds(state, WIDE_WORK_AREA);
    assert.equal(wideBounds.width, LEARN_NOTCH_CANVAS_WIDE_SIZE.width);
    assert.equal(wideBounds.height, LEARN_NOTCH_CANVAS_WIDE_SIZE.height);
    assert.equal(wideBounds.x, (1920 - 760) / 2);

    const compactBounds = computeNotchBounds(state, COMPACT_WORK_AREA);
    assert.equal(compactBounds.width, LEARN_NOTCH_CANVAS_COMPACT_SIZE.width);
    assert.equal(compactBounds.height, LEARN_NOTCH_CANVAS_COMPACT_SIZE.height);

    // Within ISLAND_CENTER_SNAP_PX snaps back to centered (null)
    assert.isNull(rememberNotchXFraction(960 + ISLAND_CENTER_SNAP_PX - 1, WIDE_WORK_AREA));
    const draggedFraction = rememberNotchXFraction(960 + 200, WIDE_WORK_AREA);
    assert.isNotNull(draggedFraction);
    assert.closeTo(draggedFraction!, (960 + 200) / 1920, 0.0001);

    const repositioned = setNotchPositionState(state, { xFraction: 0.501 }, WIDE_WORK_AREA);
    assert.isNull(repositioned.notchXFraction);

    const offCenter = setNotchPositionState(state, { xFraction: 0.8 }, WIDE_WORK_AREA);
    assert.equal(offCenter.notchXFraction, 0.8);
    const layout = computeNotchLayout(offCenter, WIDE_WORK_AREA);
    assert.isNotNull(layout.anchorX);
    assert.isAtMost(layout.bounds.x + layout.bounds.width, WIDE_WORK_AREA.width);

    // Clamps inside monitor edges
    assert.equal(notchWindowLeft(0, 1920, 760, 50), 0);
    assert.equal(notchWindowLeft(0, 1920, 760, 1900), 1920 - 760);

    // Moving back to center from the notch's own position update.
    const recentered = updateNotchState(offCenter, { xFraction: null });
    assert.isNull(recentered.notchXFraction);
    assert.equal(computeNotchBounds(recentered, WIDE_WORK_AREA).x, (1920 - 760) / 2);
  });

  it("applies and clamps notch preferences without touching the session", () => {
    const started = startHandsOnState(createInitialDesktopLearnOverlayState("win32"), {
      workspaceRoot: "D:/repo",
    });
    const adjusted = updateNotchState(started, {
      hoverDelayMs: -40,
      collapseDelayMs: 3_500,
      expandedWidth: 571,
      motionPreset: "off",
      glassOpacity: 2,
    });
    assert.equal(adjusted.notchHoverDelayMs, 0);
    assert.equal(adjusted.notchCollapseDelayMs, 3_000);
    assert.equal(adjusted.notchExpandedWidth, 580);
    assert.equal(adjusted.notchMotionPreset, "off");
    assert.equal(adjusted.notchGlassOpacity, 0.96);
    assert.isTrue(adjusted.active);
    assert.strictEqual(updateNotchState(adjusted, { expandedWidth: 580 }), adjusted);
    assert.isTrue(adjusted.autoMinimizeOnHandsOn);
    assert.isFalse(
      updateNotchState(adjusted, { autoMinimizeOnHandsOn: false }).autoMinimizeOnHandsOn,
    );

    const hydrated = applyLearnOverlayPreferences(started, {
      notchTheme: "pill",
      notchXFraction: 0.3,
      tutorOrbPosition: { x: 40, y: 50 },
      notchHoverDelayMs: 450,
      notchCollapseDelayMs: 1_000,
      notchExpandedWidth: 560,
      notchMotionPreset: "subtle",
      notchGlassOpacity: 0.5,
      autoMinimizeOnHandsOn: false,
    });
    assert.equal(hydrated.notchTheme, "pill");
    assert.isFalse(hydrated.autoMinimizeOnHandsOn);
    assert.equal(hydrated.notchXFraction, 0.3);
    assert.deepEqual(hydrated.tutorOrbPosition, { x: 40, y: 50 });
    assert.equal(hydrated.workspaceRoot, "D:/repo");
    assert.strictEqual(applyLearnOverlayPreferences(hydrated, hydrated), hydrated);
  });

  it("normalizes and derives baseline notch shape rects", () => {
    const state = createInitialDesktopLearnOverlayState("win32");
    const restingShape = computeNotchShapeRects(state, LEARN_NOTCH_CANVAS_WIDE_SIZE);
    const expandedShape = computeNotchShapeRects(
      updateNotchState(state, { expanded: true }),
      LEARN_NOTCH_CANVAS_WIDE_SIZE,
    );
    assert.equal(restingShape.length, 1);
    assert.equal(expandedShape.length, 1);
    assert.isAbove(expandedShape[0]!.width, restingShape[0]!.width);
    assert.isAbove(expandedShape[0]!.height, restingShape[0]!.height);
    // The expanded body follows the chosen width, padded by 24px on each side.
    assert.equal(expandedShape[0]!.width, 640 + 48);
    const widestShape = computeNotchShapeRects(
      updateNotchState(state, { expanded: true, expandedWidth: 700 }),
      LEARN_NOTCH_CANVAS_WIDE_SIZE,
    );
    assert.equal(widestShape[0]!.width, 700 + 48);
    // A compact canvas shrinks the notch so its side shadow still fits.
    const compactShape = computeNotchShapeRects(
      updateNotchState(state, { expanded: true, expandedWidth: 700 }),
      LEARN_NOTCH_CANVAS_COMPACT_SIZE,
    );
    assert.equal(compactShape[0]!.width, 720);

    assert.deepEqual(
      normalizeLearnShapeRects(
        [
          { x: -10, y: -5, width: 100, height: 50 },
          { x: 0, y: 0, width: 0, height: 20 },
        ],
        { width: 720, height: 440 },
      ),
      [{ x: 0, y: 0, width: 90, height: 45 }],
    );
  });

  it("enforces tutor orb corner-snapping, popup sizing, and huddle-rail guard", () => {
    const linuxState = createInitialDesktopLearnOverlayState("linux");
    const linuxAttempt = setTutorModeState(linuxState, { mode: "popup" }, WIDE_WORK_AREA);
    assert.equal(linuxAttempt.tutorMode, "closed");

    const winState = createInitialDesktopLearnOverlayState("win32");
    const orbState = setTutorModeState(winState, { mode: "orb" }, WIDE_WORK_AREA);
    const defaultOrbBounds = computeTutorBounds(orbState, WIDE_WORK_AREA);
    assert.equal(defaultOrbBounds.width, LEARN_TUTOR_ORB_SIZE.width);
    assert.equal(defaultOrbBounds.height, LEARN_TUTOR_ORB_SIZE.height);
    assert.equal(
      defaultOrbBounds.x,
      WIDE_WORK_AREA.width - LEARN_TUTOR_EDGE_INSET_PX - LEARN_TUTOR_ORB_SIZE.width,
    );

    // Drag orb near top-left -> snaps to top-left corner
    const snapped = setTutorPositionState(orbState, { x: 120, y: 90 }, WIDE_WORK_AREA);
    assert.deepEqual(snapped.tutorOrbPosition, {
      x: LEARN_TUTOR_EDGE_INSET_PX,
      y: LEARN_TUTOR_EDGE_INSET_PX,
    });

    // Snap helper hits all four corners cleanly
    assert.deepEqual(snapTutorOrbPosition({ x: 1800, y: 20 }, WIDE_WORK_AREA), {
      x: WIDE_WORK_AREA.width - LEARN_TUTOR_EDGE_INSET_PX - LEARN_TUTOR_ORB_SIZE.width,
      y: LEARN_TUTOR_EDGE_INSET_PX,
    });

    // Expanding to popup gives 400x520 clamped inside workArea
    const popupState = setTutorModeState(snapped, { mode: "popup" }, WIDE_WORK_AREA);
    const popupBounds = computeTutorBounds(popupState, WIDE_WORK_AREA);
    assert.equal(popupBounds.width, LEARN_TUTOR_POPUP_SIZE.width);
    assert.equal(popupBounds.height, LEARN_TUTOR_POPUP_SIZE.height);
    assert.isAtLeast(popupBounds.x, LEARN_TUTOR_EDGE_INSET_PX);
    assert.isAtLeast(popupBounds.y, LEARN_TUTOR_EDGE_INSET_PX);
  });

  it("computes live focus timer remainingSec without drift or polling", () => {
    const initial = createInitialDesktopLearnOverlayState("win32");
    const started = updateFocusTimerState(initial, { action: "start" }, 10_000);
    assert.isTrue(started.focusTimer.running);
    assert.equal(started.focusTimer.remainingSec, FOCUS_TIMER_DURATIONS_SEC.focus);

    // 5.5s elapsed -> remainingSec decrements by 5 and anchor advances by 5000ms (idempotent!)
    const live1 = resolveLiveFocusTimerState(started.focusTimer, 15_500);
    assert.equal(live1.remainingSec, FOCUS_TIMER_DURATIONS_SEC.focus - 5);
    const liveRepeat = resolveLiveFocusTimerState(live1, 15_500);
    assert.equal(liveRepeat.remainingSec, live1.remainingSec);

    // Pause freezes live remaining time
    const paused = updateFocusTimerState(started, { action: "pause" }, 20_000);
    assert.isFalse(paused.focusTimer.running);
    assert.isNull(paused.focusTimer.startedAtMs);
    assert.equal(paused.focusTimer.remainingSec, FOCUS_TIMER_DURATIONS_SEC.focus - 10);

    // Completing full focus duration increments sessionsCompleted and stops
    const finished = resolveLiveFocusTimerState(
      started.focusTimer,
      10_000 + FOCUS_TIMER_DURATIONS_SEC.focus * 1000,
    );
    assert.isFalse(finished.running);
    assert.equal(finished.remainingSec, 0);
    assert.equal(finished.sessionsCompleted, 1);

    // Skip moves focus -> short -> focus and quiet toggles cleanly
    const skipped = updateFocusTimerState(paused, { action: "skip" }, 20_000);
    assert.equal(skipped.focusTimer.mode, "short");
    assert.equal(skipped.focusTimer.sessionsCompleted, 1);
    assert.equal(skipped.focusTimer.remainingSec, FOCUS_TIMER_DURATIONS_SEC.short);

    const quiet = updateFocusTimerState(skipped, { action: "set-quiet", quietFocus: true }, 20_000);
    assert.isTrue(quiet.focusTimer.quietFocus);

    const setLong = updateFocusTimerState(quiet, { action: "set-mode", mode: "long" }, 20_000);
    assert.equal(setLong.focusTimer.mode, "long");
    assert.equal(setLong.focusTimer.durationSec, FOCUS_TIMER_DURATIONS_SEC.long);

    const reset = updateFocusTimerState(paused, { action: "reset" }, 25_000);
    assert.equal(reset.focusTimer.remainingSec, FOCUS_TIMER_DURATIONS_SEC.focus);
  });

  it("computes huddle rail split layout bounds and display selection", () => {
    assert.equal(clampRailWidth(1920), LEARN_RAIL_DEFAULT_WIDTH_PX);
    assert.equal(clampRailWidth(1920, 200), LEARN_RAIL_MIN_WIDTH_PX);
    assert.equal(clampRailWidth(1920, 900), LEARN_RAIL_MAX_WIDTH_PX);

    const split = computeSplitLayoutBounds(WIDE_WORK_AREA);
    assert.equal(split.railWidth, LEARN_RAIL_DEFAULT_WIDTH_PX);
    assert.equal(split.companionBounds.x, 0);
    assert.equal(split.companionBounds.width + split.railBounds.width, WIDE_WORK_AREA.width);
    assert.equal(split.railBounds.x, split.companionBounds.width);

    const secondDisplay: LearnRect = { x: 1920, y: 0, width: 1440, height: 900 };
    const picked = selectLearnWorkArea({
      displays: [WIDE_WORK_AREA, secondDisplay],
      primaryWorkArea: WIDE_WORK_AREA,
      anchorBounds: { x: 2000, y: 100, width: 800, height: 600 },
    });
    assert.deepEqual(picked, secondDisplay);
  });
});
