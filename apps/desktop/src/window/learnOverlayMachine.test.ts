import { assert, describe, it } from "@effect/vitest";
import { showsLearnObservationChrome } from "@t3tools/contracts";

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
  LEARN_BEACON_RING_PADDING_DIP,
  applyLearnOverlayPreferences,
  clampRailWidth,
  clearObservationState,
  computeNotchBounds,
  computeNotchLayout,
  computeNotchShapeRects,
  computeSplitLayoutBounds,
  computeTutorBounds,
  createInitialDesktopLearnOverlayState,
  endHandsOnState,
  learnTargetHugsTop,
  normalizeLearnShapeRects,
  notchWindowLeft,
  rememberNotchXFraction,
  resolveBeaconRect,
  resolveLiveFocusTimerState,
  resolveNotchPresence,
  resolvePresentationMode,
  selectLearnWorkArea,
  setAwayState,
  setNotchPositionState,
  setNotchPresenceState,
  setObservationGrantState,
  setPendingObservationRequestState,
  setQuickHelpState,
  setRailDockedState,
  setSnapGestureState,
  setTargetLockState,
  setTutorModeState,
  setTutorPositionState,
  snapTutorOrbPosition,
  startHandsOnKeepsObservation,
  startHandsOnState,
  updateFocusTimerState,
  updateNotchState,
  wantsLearnSnapGesture,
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

  it("wants the Snap gesture for the whole session, with the tutor closed or open", () => {
    const idle = createInitialDesktopLearnOverlayState("win32");
    const started = startHandsOnState(idle, {
      workspaceRoot: "/w",
      targetLock: { appName: "Blender", windowId: "hwnd:1" },
    });
    assert.isFalse(wantsLearnSnapGesture(idle));
    assert.equal(started.tutorMode, "closed");
    assert.isTrue(wantsLearnSnapGesture(started));
    const orb = setTutorModeState(started, { mode: "orb" }, WIDE_WORK_AREA);
    assert.isTrue(wantsLearnSnapGesture(orb));
    assert.isFalse(wantsLearnSnapGesture(endHandsOnState(orb)));
    const rail = startHandsOnState(createInitialDesktopLearnOverlayState("linux"), {
      workspaceRoot: "/w",
      targetLock: { appName: "Blender" },
    });
    assert.isTrue(wantsLearnSnapGesture(rail));

    const held = setSnapGestureState(orb, "unavailable");
    assert.equal(held.snapGesture, "unavailable");
    assert.strictEqual(setSnapGestureState(held, "unavailable"), held);
    assert.notProperty(setSnapGestureState(held, null), "snapGesture");
    assert.strictEqual(setSnapGestureState(orb, null), orb);
  });

  it("offers no Snap gesture while no window is attached", () => {
    const concept = startHandsOnState(createInitialDesktopLearnOverlayState("win32"), {
      workspaceRoot: "/w",
      targetSurface: "concept",
    });
    assert.isNull(concept.targetLock);
    assert.isFalse(wantsLearnSnapGesture(concept));
    const attached = setTargetLockState(concept, { appName: "GeoGebra", windowId: "hwnd:3" });
    assert.isTrue(wantsLearnSnapGesture(attached));
    assert.isFalse(wantsLearnSnapGesture(setTargetLockState(attached, null)));
  });

  it("drops the Snap gesture while the learner is away and keeps the session as it was", () => {
    const idle = createInitialDesktopLearnOverlayState("win32");
    assert.isFalse(idle.away);
    const orb = setTutorModeState(
      startHandsOnState(idle, { workspaceRoot: "/w", targetLock: { appName: "Blender" } }),
      { mode: "orb" },
      WIDE_WORK_AREA,
    );
    const away = setAwayState(orb, true);
    assert.isTrue(away.away);
    assert.isFalse(wantsLearnSnapGesture(away));
    assert.isTrue(away.active);
    assert.equal(away.tutorMode, "orb");
    assert.strictEqual(setAwayState(away, true), away);
    const back = setAwayState(away, false);
    assert.isFalse(back.away);
    assert.isTrue(wantsLearnSnapGesture(back));
    assert.strictEqual(setAwayState(back, false), back);
  });

  it("keeps Quick Help to one step of one session", () => {
    const idle = createInitialDesktopLearnOverlayState("win32");
    assert.isNull(idle.quickHelp);
    const onA = { courseId: "excel", nodeSlug: "a" };
    // Nothing to help with before a session starts.
    assert.strictEqual(setQuickHelpState(idle, onA), idle);

    const started = startHandsOnState(idle, {
      workspaceRoot: "/w",
      courseId: "excel",
      activeNodeSlug: "a",
    });
    const helped = setQuickHelpState(started, onA);
    assert.deepEqual(helped.quickHelp, onA);
    assert.strictEqual(setQuickHelpState(helped, { ...onA }), helped);
    assert.isNull(setQuickHelpState(helped, null).quickHelp);

    // Re-sending the same step, or a notch change that leaves the step alone, keeps it.
    assert.deepEqual(updateNotchState(helped, { activeNodeSlug: "a" }).quickHelp, onA);
    assert.deepEqual(updateNotchState(helped, { expanded: true }).quickHelp, onA);
    // a -> b -> a is back in Mastery.
    const onB = updateNotchState(helped, { activeNodeSlug: "b" });
    assert.isNull(onB.quickHelp);
    assert.isNull(updateNotchState(onB, { activeNodeSlug: "a" }).quickHelp);

    assert.isNull(endHandsOnState(helped).quickHelp);
    assert.isNull(
      startHandsOnState(helped, { workspaceRoot: "/w", activeNodeSlug: "a" }).quickHelp,
    );
  });

  it("shows observation chrome only while a window is attached, with Attach and Detach both ways", () => {
    const initial = createInitialDesktopLearnOverlayState("win32");
    const concept = startHandsOnState(initial, { workspaceRoot: "/w", targetSurface: "concept" });
    assert.equal(concept.targetSurface, "concept");
    assert.isNull(concept.targetLock);
    assert.isFalse(showsLearnObservationChrome(concept));

    const attached = setTargetLockState(concept, { appName: "GeoGebra", windowId: "hwnd:7" });
    assert.isTrue(showsLearnObservationChrome(attached));
    assert.equal(attached.targetSurface, "concept");
    const granted = setObservationGrantState(attached, { appName: "GeoGebra", title: "Slope" });
    assert.isNotNull(granted.observationGrant);

    const detached = setTargetLockState(granted, null);
    assert.isNull(detached.targetLock);
    assert.isUndefined(detached.observationGrant);
    assert.isUndefined(detached.pendingObservationRequest);
    assert.isFalse(showsLearnObservationChrome(detached));

    // A concept session starts unattached even after a session that followed a window.
    const previous = endHandsOnState(
      startHandsOnState(initial, { workspaceRoot: "/w", targetLock: { appName: "Blender" } }),
    );
    assert.isNotNull(previous.targetLock);
    const fresh = startHandsOnState(previous, { workspaceRoot: "/w", targetSurface: "concept" });
    assert.isNull(fresh.targetLock);
    // Moving to another node keeps the window the learner attached during the session.
    const moved = startHandsOnState(attached, { workspaceRoot: "/w", activeNodeSlug: "next" });
    assert.equal(moved.targetLock?.appName, "GeoGebra");
    assert.equal(moved.targetSurface, "concept");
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

    // A lock saved when macOS listed one front window per app re-resolves by app name.
    const legacyMac = setTargetLockState(updated, {
      appName: "Figma",
      windowId: "macapp:Figma",
      processId: 300,
    });
    assert.deepEqual(legacyMac.targetLock, { appName: "Figma", processId: 300, connected: true });
    const legacyStart = startHandsOnState(initial, {
      workspaceRoot: "D:/repo",
      targetLock: { appName: "Figma", windowId: "macapp:Figma" },
    });
    assert.isUndefined(legacyStart.targetLock?.windowId);
    assert.equal(
      setTargetLockState(updated, { appName: "kitty", windowId: "0x3c4d" }).targetLock?.windowId,
      "0x3c4d",
    );

    const docked = setRailDockedState(locked, true);
    assert.isTrue(docked.railDocked);

    const ended = endHandsOnState(docked);
    assert.isFalse(ended.active);
    assert.isFalse(ended.notchExpanded);
    assert.isFalse(ended.notchPinned);
    assert.equal(ended.tutorMode, "closed");
    assert.isFalse(ended.railDocked);
    assert.equal(ended.notchTheme, "glass");

    // A pin left over from an earlier session never holds a new one's notch open.
    const restarted = startHandsOnState(updated, { workspaceRoot: "D:/repo" });
    assert.isFalse(restarted.notchPinned);
    assert.isFalse(restarted.notchExpanded);
  });

  it("computes notch canvas dimensions and center-snap drag math", () => {
    const state = createInitialDesktopLearnOverlayState("win32");
    assert.deepEqual(LEARN_NOTCH_CANVAS_WIDE_SIZE, { width: 760, height: 472 });
    assert.deepEqual(LEARN_NOTCH_CANVAS_COMPACT_SIZE, { width: 720, height: 432 });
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
    // The 360x38 pill and the 388px-tall expanded notch match .learn-notch-shell in the web CSS,
    // padded by 24px at the sides and bottom.
    assert.equal(restingShape[0]!.width, 360 + 48);
    assert.equal(restingShape[0]!.height, 38 + 24);
    assert.equal(expandedShape[0]!.height, 388 + 24);
    // The expanded body follows the chosen width, padded by 24px on each side.
    assert.equal(expandedShape[0]!.width, 640 + 48);
    // The pill theme's top gap still fits the expanded notch inside the compact canvas.
    const pillShape = computeNotchShapeRects(
      updateNotchState(state, { expanded: true, theme: "pill" }),
      LEARN_NOTCH_CANVAS_COMPACT_SIZE,
    );
    assert.equal(pillShape[0]!.height, 8 + 388 + 24);
    // A pinned notch is drawn expanded, so its hit area must be too, even once hover lapses.
    const pinnedShape = computeNotchShapeRects(
      updateNotchState(state, { expanded: false, pinned: true }),
      LEARN_NOTCH_CANVAS_WIDE_SIZE,
    );
    assert.deepEqual(pinnedShape, expandedShape);
    const restingPillShape = computeNotchShapeRects(
      updateNotchState(state, { theme: "pill" }),
      LEARN_NOTCH_CANVAS_WIDE_SIZE,
    );
    assert.equal(restingPillShape[0]!.height, 8 + 38 + 24);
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

  it("widens the resting notch hit area to cover a pending consent prompt", () => {
    const state = createInitialDesktopLearnOverlayState("win32");
    const prompting = setPendingObservationRequestState(state, {
      requestId: "req-1",
      askReason: "no-grant",
      liveTitle: "retry.ts - proj - Visual Studio Code",
      appName: "Code",
      canGrantSession: true,
    });
    const restingShape = computeNotchShapeRects(state, LEARN_NOTCH_CANVAS_WIDE_SIZE);
    const promptShape = computeNotchShapeRects(prompting, LEARN_NOTCH_CANVAS_WIDE_SIZE);
    assert.equal(promptShape.length, 1);
    // The 38px pill plus the consent chip below it, at least 420px wide, padded like the pill.
    assert.equal(promptShape[0]!.width, 420 + 48);
    assert.equal(promptShape[0]!.height, 156 + 24);
    assert.isAbove(promptShape[0]!.height, restingShape[0]!.height);
    // An expanded notch already holds the chip inside its own frame.
    assert.deepEqual(
      computeNotchShapeRects(
        updateNotchState(prompting, { expanded: true }),
        LEARN_NOTCH_CANVAS_WIDE_SIZE,
      ),
      computeNotchShapeRects(
        updateNotchState(state, { expanded: true }),
        LEARN_NOTCH_CANVAS_WIDE_SIZE,
      ),
    );
    // Clearing the prompt shrinks the hit area back to the pill.
    assert.deepEqual(
      computeNotchShapeRects(
        setPendingObservationRequestState(prompting, null),
        LEARN_NOTCH_CANVAS_WIDE_SIZE,
      ),
      restingShape,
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

  describe("resolveBeaconRect", () => {
    const identityScreen = { screenToDipRect: (_window: null, rect: LearnRect) => rect };
    const pad = LEARN_BEACON_RING_PADDING_DIP;
    const base = {
      box: [0.25, 0.5, 0.5, 0.75] as const,
      imageSize: { width: 1600, height: 1000 },
      currentWindowRectPhysical: { x: 100, y: 200, width: 1600, height: 1000 },
      screen: identityScreen,
      minimized: false,
      exclusiveFullscreen: false,
    };

    it("maps the box onto the window where it is now", () => {
      assert.deepEqual(resolveBeaconRect(base), {
        x: 500 - pad,
        y: 700 - pad,
        width: 400 + pad * 2,
        height: 250 + pad * 2,
      });
      // A window moved since the snap still beacons on its new position.
      const moved = resolveBeaconRect({
        ...base,
        currentWindowRectPhysical: { x: 900, y: 40, width: 1600, height: 1000 },
      });
      assert.deepEqual(moved, {
        x: 1300 - pad,
        y: 540 - pad,
        width: 400 + pad * 2,
        height: 250 + pad * 2,
      });
    });

    it("measures against a resized image by aspect, not by pixels", () => {
      const rect = resolveBeaconRect({ ...base, imageSize: { width: 1280, height: 800 } });
      assert.deepEqual(rect, resolveBeaconRect(base));
    });

    it("refuses once the window's aspect drifts more than 1% from the image", () => {
      const within = { x: 100, y: 200, width: 1600, height: 995 }; // 0.5%
      const beyond = { x: 100, y: 200, width: 1600, height: 980 }; // 2%
      assert.isNotNull(resolveBeaconRect({ ...base, currentWindowRectPhysical: within }));
      assert.isNull(resolveBeaconRect({ ...base, currentWindowRectPhysical: beyond }));
    });

    it("refuses a minimized or exclusive full-screen window, and an empty box", () => {
      assert.isNull(resolveBeaconRect({ ...base, minimized: true }));
      assert.isNull(resolveBeaconRect({ ...base, exclusiveFullscreen: true }));
      assert.isNull(resolveBeaconRect({ ...base, box: [0.5, 0.5, 0.5, 0.6] }));
      assert.isNull(resolveBeaconRect({ ...base, imageSize: { width: 0, height: 0 } }));
    });

    it("converts physical pixels to DIPs through the screen on mixed-DPI monitors", () => {
      // A 100% primary at x < 1920 and a 150% monitor to its right, as Windows reports them.
      const calls: LearnRect[] = [];
      const mixedDpiScreen = {
        screenToDipRect: (_window: null, rect: LearnRect): LearnRect => {
          calls.push(rect);
          if (rect.x < 1920) return rect;
          const scale = 1.5;
          return {
            x: 1920 + (rect.x - 1920) / scale,
            y: rect.y / scale,
            width: rect.width / scale,
            height: rect.height / scale,
          };
        },
      };
      const rect = resolveBeaconRect({
        ...base,
        screen: mixedDpiScreen,
        currentWindowRectPhysical: { x: 1920, y: 0, width: 2400, height: 1500 },
      });
      assert.deepEqual(calls, [{ x: 2520, y: 750, width: 600, height: 375 }]);
      assert.deepEqual(rect, {
        x: 2320 - pad,
        y: 500 - pad,
        width: 400 + pad * 2,
        height: 250 + pad * 2,
      });
    });
  });

  describe("resolveNotchPresence", () => {
    const owners = ["none", "target", "other"] as const;
    const flags = [false, true] as const;

    it("follows the full truth table", () => {
      for (const away of flags) {
        for (const fullscreenOwner of owners) {
          for (const targetHugsTop of flags) {
            for (const hasActiveStep of flags) {
              for (const hasUrgentNotice of flags) {
                for (const hovered of flags) {
                  for (const userAside of flags) {
                    const expected =
                      away || fullscreenOwner === "other"
                        ? "hidden"
                        : hovered || hasUrgentNotice
                          ? "shown"
                          : userAside ||
                              fullscreenOwner === "target" ||
                              (targetHugsTop && !hasActiveStep)
                            ? "aside"
                            : "shown";
                    const input = {
                      away,
                      fullscreenOwner,
                      targetHugsTop,
                      hasActiveStep,
                      hasUrgentNotice,
                      hovered,
                      userAside,
                    };
                    assert.equal(resolveNotchPresence(input), expected, JSON.stringify(input));
                  }
                }
              }
            }
          }
        }
      }
    });

    it("hides only for another app's full screen, never the target's", () => {
      const calm = {
        away: false,
        targetHugsTop: false,
        hasActiveStep: false,
        hasUrgentNotice: false,
        hovered: false,
        userAside: false,
      };
      assert.equal(resolveNotchPresence({ ...calm, fullscreenOwner: "other" }), "hidden");
      assert.equal(resolveNotchPresence({ ...calm, fullscreenOwner: "target" }), "aside");
      assert.equal(resolveNotchPresence({ ...calm, fullscreenOwner: "none" }), "shown");
      // Every way out of Step aside: hovering the strip, or an urgent notice.
      const aside = { ...calm, fullscreenOwner: "none" as const, userAside: true };
      assert.equal(resolveNotchPresence(aside), "aside");
      assert.equal(resolveNotchPresence({ ...aside, hovered: true }), "shown");
      assert.equal(resolveNotchPresence({ ...aside, hasUrgentNotice: true }), "shown");
    });

    it("keeps an active step's cue in view over a maximized target, and rests aside otherwise", () => {
      const maximized = {
        away: false,
        fullscreenOwner: "none" as const,
        targetHugsTop: true,
        hasUrgentNotice: false,
        hovered: false,
        userAside: false,
      };
      assert.equal(resolveNotchPresence({ ...maximized, hasActiveStep: true }), "shown");
      assert.equal(resolveNotchPresence({ ...maximized, hasActiveStep: false }), "aside");
      // Exclusive-style full screen and the learner's own Step aside still win.
      assert.equal(
        resolveNotchPresence({ ...maximized, hasActiveStep: true, fullscreenOwner: "target" }),
        "aside",
      );
      assert.equal(
        resolveNotchPresence({ ...maximized, hasActiveStep: true, userAside: true }),
        "aside",
      );
    });

    it("records Step aside on the session and drops it when the session ends", () => {
      const started = startHandsOnState(createInitialDesktopLearnOverlayState("win32"), {
        workspaceRoot: "/repo",
      });
      const aside = updateNotchState(started, { aside: true });
      assert.isTrue(aside.notchAside);
      assert.strictEqual(updateNotchState(aside, { aside: true }), aside);
      const resolved = setNotchPresenceState(aside, "aside");
      assert.equal(resolved.notchPresence, "aside");
      // `shown` is the default, stored as absent.
      assert.notProperty(setNotchPresenceState(resolved, "shown"), "notchPresence");
      const ended = endHandsOnState(resolved);
      assert.notProperty(ended, "notchAside");
      assert.notProperty(ended, "notchPresence");
    });

    it("says a maximized target hugs the top under the notch, and a lower one does not", () => {
      const workArea: LearnRect = { x: 0, y: 0, width: 1920, height: 1040 };
      const notch: LearnRect = { x: 580, y: 0, width: 760, height: 472 };
      assert.isTrue(learnTargetHugsTop(workArea, notch, workArea));
      assert.isFalse(
        learnTargetHugsTop({ x: 200, y: 120, width: 1200, height: 800 }, notch, workArea),
      );
      // Beside the notch, nothing is covered.
      assert.isFalse(learnTargetHugsTop({ x: 0, y: 0, width: 500, height: 900 }, notch, workArea));
    });
  });

  // D3'
  describe("observation consent and grant state", () => {
    it("clears the grant and pending prompt when a start changes session, course, surface, or window", () => {
      const pending = {
        requestId: "req-9",
        askReason: "no-grant" as const,
        liveTitle: "Budget.xlsx - Excel",
        appName: "Excel",
        canGrantSession: true,
      };
      const running = setPendingObservationRequestState(
        setObservationGrantState(
          startHandsOnState(createInitialDesktopLearnOverlayState("win32"), {
            workspaceRoot: "/repo",
            courseId: "excel-basics",
            targetSurface: "desktop-app",
            targetLock: { appName: "Excel", windowId: "hwnd:10", processId: 7 },
          }),
          { appName: "Excel", title: "Budget.xlsx - Excel" },
        ),
        pending,
      );

      // Re-starting the same course on the same window keeps the grant.
      const same = { workspaceRoot: "/repo", courseId: "excel-basics" };
      assert.isTrue(startHandsOnKeepsObservation(running, same));
      assert.isDefined(startHandsOnState(running, same).observationGrant);

      const changes = [
        { workspaceRoot: "/other-repo", courseId: "excel-basics" },
        { workspaceRoot: "/repo", courseId: "excel-charts" },
        { workspaceRoot: "/repo", targetSurface: "concept" as const, targetLock: null },
        { workspaceRoot: "/repo", targetLock: { appName: "Excel", windowId: "hwnd:11" } },
      ];
      for (const input of changes) {
        assert.isFalse(startHandsOnKeepsObservation(running, input));
        const next = startHandsOnState(running, input);
        assert.isUndefined(next.observationGrant);
        assert.isUndefined(next.pendingObservationRequest);
      }

      // A brand-new session never inherits a grant left on an inactive state.
      const ended = { ...running, active: false };
      assert.isFalse(startHandsOnKeepsObservation(ended, same));
      assert.isUndefined(startHandsOnState(ended, same).observationGrant);
    });

    it("clears pending requests and active grants on endHandsOn, away, re-lock, detach, and revoke", () => {
      const started = startHandsOnState(createInitialDesktopLearnOverlayState("win32"), {
        workspaceRoot: "/repo",
        targetLock: { appName: "Excel", windowId: "hwnd:10" },
      });
      const withGrant = setObservationGrantState(started, {
        appName: "Excel",
        title: "Practice.xlsx - Excel",
      });
      assert.deepEqual(withGrant.observationGrant, {
        appName: "Excel",
        title: "Practice.xlsx - Excel",
      });
      assert.strictEqual(
        setObservationGrantState(withGrant, { appName: "Excel", title: "Practice.xlsx - Excel" }),
        withGrant,
      );

      const withPending = setPendingObservationRequestState(withGrant, {
        requestId: "req-1",
        askReason: "document-changed",
        liveTitle: "Payroll.xlsx - Excel",
        appName: "Excel",
        canGrantSession: true,
      });
      assert.equal(withPending.pendingObservationRequest?.requestId, "req-1");
      assert.strictEqual(
        setPendingObservationRequestState(withPending, {
          ...withPending.pendingObservationRequest!,
        }),
        withPending,
      );

      const ended = endHandsOnState(withPending);
      assert.isUndefined(ended.observationGrant);
      assert.isUndefined(ended.pendingObservationRequest);

      const away = setAwayState(withPending, true);
      assert.isTrue(away.away);
      assert.isUndefined(away.observationGrant);
      assert.isUndefined(away.pendingObservationRequest);

      const relocked = setTargetLockState(withPending, { appName: "Blender", windowId: "hwnd:20" });
      assert.isUndefined(relocked.observationGrant);
      assert.isUndefined(relocked.pendingObservationRequest);

      const detached = setTargetLockState(withPending, null);
      assert.isNull(detached.targetLock);
      assert.isUndefined(detached.observationGrant);
      assert.isUndefined(detached.pendingObservationRequest);

      const revoked = clearObservationState(withPending);
      assert.isUndefined(revoked.observationGrant);
      assert.isUndefined(revoked.pendingObservationRequest);
      assert.strictEqual(clearObservationState(revoked), revoked);
    });
  });
});
