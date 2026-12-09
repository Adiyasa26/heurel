import {
  DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
  desktopLearnOverlayPreferencesOf,
  sanitizeDesktopLearnOverlayPreferences,
  showsLearnObservationChrome,
  type DesktopLearnOverlayPreferences,
} from "@t3tools/contracts";
import type {
  DesktopLearnFocusTimerActionInput,
  DesktopLearnFocusTimerState,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchPresence,
  DesktopLearnNotchUpdateInput,
  DesktopLearnObservationGrantSummary,
  DesktopLearnOverlayState,
  DesktopLearnPendingObservationRequest,
  DesktopLearnPoint,
  DesktopLearnPresentationMode,
  DesktopLearnQuickHelp,
  DesktopLearnRect,
  DesktopLearnSnapGesture,
  DesktopLearnStartHandsOnInput,
  DesktopLearnTargetLock,
  DesktopLearnTargetLockInput,
  DesktopLearnTutorMode,
  DesktopLearnTutorModeInput,
  DesktopLearnTutorPositionInput,
} from "@t3tools/contracts";

export type LearnRect = DesktopLearnRect;

export const ISLAND_CENTER_SNAP_PX = 16;
const LEARN_NOTCH_TOP_INSET_PX = 0;

/**
 * Fixed notch canvas on displays at least 1440px wide: the widest expanded notch (700px), its
 * spring overshoot (at most 3%), and 20px of shadow on each side never clip.
 */
export const LEARN_NOTCH_CANVAS_WIDE_SIZE = { width: 760, height: 472 } as const;
/** Fixed notch canvas on narrower displays; wider notches shrink to fit it. */
export const LEARN_NOTCH_CANVAS_COMPACT_SIZE = { width: 720, height: 432 } as const;
const LEARN_NOTCH_WIDE_DISPLAY_MIN_WIDTH_PX = 1440;

// Kept in sync with .learn-notch-shell in apps/web/src/index.css.
const LEARN_NOTCH_RESTING_SIZE = { width: 360, height: 38 } as const;
const LEARN_NOTCH_EXPANDED_HEIGHT_PX = 388;
// The resting pill plus the observation consent chip the web view renders right below it.
const LEARN_NOTCH_CONSENT_PROMPT_SIZE = { width: 420, height: 156 } as const;

const LEARN_NOTCH_SHAPE_PAD_X = 24;
const LEARN_NOTCH_SHAPE_PAD_BOTTOM = 24;
const LEARN_NOTCH_SHAPE_PILL_TOP_GAP = 8;
const LEARN_NOTCH_SHAPE_SIDE_ROOM = 20;
const LEARN_NOTCH_SHAPE_MAX_RECTS = 16;

export const LEARN_TUTOR_ORB_SIZE = { width: 64, height: 64 } as const;
export const LEARN_TUTOR_POPUP_SIZE = { width: 400, height: 520 } as const;
export const LEARN_TUTOR_EDGE_INSET_PX = 16;

export const LEARN_RAIL_DEFAULT_WIDTH_PX = 380;
export const LEARN_RAIL_MIN_WIDTH_PX = 360;
export const LEARN_RAIL_MAX_WIDTH_PX = 460;
const LEARN_RAIL_MIN_COMPANION_WIDTH_PX = 320;
const LEARN_RAIL_MAX_WORK_AREA_RATIO = 0.45;

export const FOCUS_TIMER_DURATIONS_SEC = {
  focus: 25 * 60,
  short: 5 * 60,
  long: 15 * 60,
} as const;

const FALLBACK_WORK_AREA: LearnRect = {
  x: 0,
  y: 0,
  width: 1280,
  height: 800,
};

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function pointsEqual(left: DesktopLearnPoint | null, right: DesktopLearnPoint | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.x === right.x && left.y === right.y;
}

function targetLocksEqual(
  left: DesktopLearnTargetLock | null,
  right: DesktopLearnTargetLock | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.appName === right.appName &&
    left.windowTitleContains === right.windowTitleContains &&
    left.windowId === right.windowId &&
    left.processId === right.processId &&
    left.connected === right.connected &&
    left.lastSeenTitle === right.lastSeenTitle &&
    left.iconDataUrl === right.iconDataUrl
  );
}

/** Whether two locks name the same window, ignoring presence fields a probe refreshes. */
function sameTargetIdentity(
  left: DesktopLearnTargetLock | null,
  right: DesktopLearnTargetLock | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.appName === right.appName &&
    left.windowTitleContains === right.windowTitleContains &&
    left.windowId === right.windowId &&
    left.processId === right.processId
  );
}

function focusTimersEqual(
  left: DesktopLearnFocusTimerState,
  right: DesktopLearnFocusTimerState,
): boolean {
  return (
    left.running === right.running &&
    left.mode === right.mode &&
    left.durationSec === right.durationSec &&
    left.remainingSec === right.remainingSec &&
    left.startedAtMs === right.startedAtMs &&
    left.sessionsCompleted === right.sessionsCompleted &&
    left.quietFocus === right.quietFocus
  );
}

function quickHelpsEqual(
  left: DesktopLearnQuickHelp | null,
  right: DesktopLearnQuickHelp | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.courseId === right.courseId &&
      left.nodeSlug === right.nodeSlug)
  );
}

function pendingObservationRequestsEqual(
  left: DesktopLearnPendingObservationRequest | null | undefined,
  right: DesktopLearnPendingObservationRequest | null | undefined,
): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.requestId === b.requestId &&
    a.threadId === b.threadId &&
    a.reason === b.reason &&
    a.askReason === b.askReason &&
    a.liveTitle === b.liveTitle &&
    a.appName === b.appName &&
    a.canGrantSession === b.canGrantSession
  );
}

function observationGrantsEqual(
  left: DesktopLearnObservationGrantSummary | null | undefined,
  right: DesktopLearnObservationGrantSummary | null | undefined,
): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.appName === b.appName && a.title === b.title;
}

function overlayStatesEqual(
  left: DesktopLearnOverlayState,
  right: DesktopLearnOverlayState,
): boolean {
  return (
    left.active === right.active &&
    left.presentationMode === right.presentationMode &&
    left.environmentId === right.environmentId &&
    left.projectId === right.projectId &&
    left.workspaceRoot === right.workspaceRoot &&
    left.courseId === right.courseId &&
    left.activeNodeSlug === right.activeNodeSlug &&
    left.notchExpanded === right.notchExpanded &&
    left.notchPinned === right.notchPinned &&
    left.notchTab === right.notchTab &&
    left.railTab === right.railTab &&
    left.notchTheme === right.notchTheme &&
    left.notchXFraction === right.notchXFraction &&
    left.notchHoverDelayMs === right.notchHoverDelayMs &&
    left.notchCollapseDelayMs === right.notchCollapseDelayMs &&
    left.notchExpandedWidth === right.notchExpandedWidth &&
    left.notchMotionPreset === right.notchMotionPreset &&
    left.notchGlassOpacity === right.notchGlassOpacity &&
    left.autoMinimizeOnHandsOn === right.autoMinimizeOnHandsOn &&
    left.tutorMode === right.tutorMode &&
    pointsEqual(left.tutorOrbPosition, right.tutorOrbPosition) &&
    left.tutorThreadId === right.tutorThreadId &&
    targetLocksEqual(left.targetLock, right.targetLock) &&
    focusTimersEqual(left.focusTimer, right.focusTimer) &&
    left.railDocked === right.railDocked &&
    left.away === right.away &&
    left.snapGesture === right.snapGesture &&
    quickHelpsEqual(left.quickHelp, right.quickHelp) &&
    (left.notchAside ?? false) === (right.notchAside ?? false) &&
    (left.notchPresence ?? "shown") === (right.notchPresence ?? "shown") &&
    pendingObservationRequestsEqual(
      left.pendingObservationRequest,
      right.pendingObservationRequest,
    ) &&
    observationGrantsEqual(left.observationGrant, right.observationGrant) &&
    (left.targetSurface ?? null) === (right.targetSurface ?? null)
  );
}

/**
 * Whether the SnapShot gesture should snap into the tutor: while a session runs with a window
 * attached and the learner is at the machine. A snap opens the tutor itself, so a closed tutor
 * does not hold it back; with no window attached there is nothing to snap.
 */
export function wantsLearnSnapGesture(state: DesktopLearnOverlayState): boolean {
  return state.active && !state.away && showsLearnObservationChrome(state);
}

/** Locking the screen or sleeping sets `away` and revokes any active observation state. */
export function setAwayState(
  state: DesktopLearnOverlayState,
  away: boolean,
): DesktopLearnOverlayState {
  if (away) {
    const { pendingObservationRequest: _req, observationGrant: _grant, ...rest } = state;
    const next: DesktopLearnOverlayState = { ...rest, away: true };
    return overlayStatesEqual(state, next) ? state : next;
  }
  return state.away === false ? state : { ...state, away: false };
}

/** Updates the pending observation consent prompt on overlay state; null clears it. */
export function setPendingObservationRequestState(
  state: DesktopLearnOverlayState,
  request: DesktopLearnPendingObservationRequest | null,
): DesktopLearnOverlayState {
  if (pendingObservationRequestsEqual(state.pendingObservationRequest, request)) return state;
  const { pendingObservationRequest: _previous, ...rest } = state;
  return request === null ? rest : { ...rest, pendingObservationRequest: request };
}

/** Updates the UI summary of the active in-memory observation grant; null clears it. */
export function setObservationGrantState(
  state: DesktopLearnOverlayState,
  grant: DesktopLearnObservationGrantSummary | null,
): DesktopLearnOverlayState {
  if (observationGrantsEqual(state.observationGrant, grant)) return state;
  const { observationGrant: _previous, ...rest } = state;
  return grant === null ? rest : { ...rest, observationGrant: grant };
}

/** Clears both the active observation grant summary and any pending consent prompt. */
export function clearObservationState(state: DesktopLearnOverlayState): DesktopLearnOverlayState {
  if (state.pendingObservationRequest == null && state.observationGrant == null) return state;
  const { pendingObservationRequest: _req, observationGrant: _grant, ...rest } = state;
  return rest;
}

/** Records whether the gesture reaches the tutor; `null` when Learn does not hold it. */
export function setSnapGestureState(
  state: DesktopLearnOverlayState,
  snapGesture: DesktopLearnSnapGesture | null,
): DesktopLearnOverlayState {
  if ((state.snapGesture ?? null) === snapGesture) return state;
  const { snapGesture: _previous, ...rest } = state;
  return snapGesture === null ? rest : { ...rest, snapGesture };
}

export function resolvePresentationMode(platform: NodeJS.Platform): DesktopLearnPresentationMode {
  return platform === "linux" ? "huddle-rail" : "notch";
}

function createInitialFocusTimerState(): DesktopLearnFocusTimerState {
  return {
    running: false,
    mode: "focus",
    durationSec: FOCUS_TIMER_DURATIONS_SEC.focus,
    remainingSec: FOCUS_TIMER_DURATIONS_SEC.focus,
    startedAtMs: null,
    sessionsCompleted: 0,
    quietFocus: false,
  };
}

export function createInitialDesktopLearnOverlayState(
  platform: NodeJS.Platform,
  preferences: DesktopLearnOverlayPreferences = DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
): DesktopLearnOverlayState {
  return {
    ...preferences,
    active: false,
    presentationMode: resolvePresentationMode(platform),
    environmentId: null,
    projectId: null,
    workspaceRoot: null,
    courseId: null,
    activeNodeSlug: null,
    notchExpanded: false,
    notchPinned: false,
    notchTab: "step",
    railTab: "step",
    tutorMode: "closed",
    tutorThreadId: null,
    targetLock: null,
    focusTimer: createInitialFocusTimerState(),
    railDocked: false,
    away: false,
    quickHelp: null,
  };
}

/** Computes live remaining seconds from `startedAtMs` without continuous timers or drift. */
export function resolveLiveFocusTimerState(
  timer: DesktopLearnFocusTimerState,
  nowMs: number,
): DesktopLearnFocusTimerState {
  if (!timer.running || timer.startedAtMs === null || !Number.isFinite(nowMs)) {
    return timer;
  }
  const elapsedSec = Math.max(0, Math.floor((nowMs - timer.startedAtMs) / 1000));
  if (elapsedSec <= 0) {
    return timer;
  }
  const remainingSec = Math.max(0, timer.remainingSec - elapsedSec);
  if (remainingSec === 0) {
    return {
      ...timer,
      running: false,
      remainingSec: 0,
      startedAtMs: null,
      sessionsCompleted:
        timer.mode === "focus" ? timer.sessionsCompleted + 1 : timer.sessionsCompleted,
    };
  }
  return {
    ...timer,
    remainingSec,
    startedAtMs: timer.startedAtMs + elapsedSec * 1000,
  };
}

export function updateFocusTimerState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnFocusTimerActionInput,
  nowMs: number,
): DesktopLearnOverlayState {
  const live = resolveLiveFocusTimerState(state.focusTimer, nowMs);
  let nextTimer: DesktopLearnFocusTimerState;

  switch (input.action) {
    case "start": {
      if (live.running) {
        nextTimer = live;
      } else {
        const remainingSec = live.remainingSec > 0 ? live.remainingSec : live.durationSec;
        nextTimer = {
          ...live,
          running: true,
          remainingSec,
          startedAtMs: nowMs,
        };
      }
      break;
    }
    case "pause": {
      nextTimer = {
        ...live,
        running: false,
        startedAtMs: null,
      };
      break;
    }
    case "reset": {
      nextTimer = {
        ...live,
        running: false,
        remainingSec: live.durationSec,
        startedAtMs: null,
      };
      break;
    }
    case "skip": {
      const nextSessionsCompleted =
        live.mode === "focus" ? live.sessionsCompleted + 1 : live.sessionsCompleted;
      const nextMode: DesktopLearnFocusTimerState["mode"] =
        live.mode === "focus" ? (nextSessionsCompleted % 4 === 0 ? "long" : "short") : "focus";
      const nextDuration = FOCUS_TIMER_DURATIONS_SEC[nextMode];
      nextTimer = {
        ...live,
        running: false,
        mode: nextMode,
        durationSec: nextDuration,
        remainingSec: nextDuration,
        startedAtMs: null,
        sessionsCompleted: nextSessionsCompleted,
      };
      break;
    }
    case "set-mode": {
      const nextMode = input.mode ?? live.mode;
      const nextDuration = FOCUS_TIMER_DURATIONS_SEC[nextMode];
      nextTimer = {
        ...live,
        running: false,
        mode: nextMode,
        durationSec: nextDuration,
        remainingSec: nextDuration,
        startedAtMs: null,
      };
      break;
    }
    case "set-quiet": {
      nextTimer = {
        ...live,
        quietFocus: input.quietFocus ?? !live.quietFocus,
      };
      break;
    }
  }

  if (focusTimersEqual(state.focusTimer, nextTimer)) {
    return state;
  }
  return {
    ...state,
    focusTimer: nextTimer,
  };
}

function toTargetLock(
  input: DesktopLearnTargetLockInput | null,
  options?: { readonly connected?: boolean; readonly lastSeenTitle?: string },
): DesktopLearnTargetLock | null {
  if (input === null) return null;
  // Locks saved before macOS listed real windows name only the app; they re-resolve by app name.
  const windowId = input.windowId?.startsWith("macapp:") ? undefined : input.windowId;
  return {
    appName: input.appName,
    ...(input.windowTitleContains !== undefined
      ? { windowTitleContains: input.windowTitleContains }
      : {}),
    ...(windowId !== undefined ? { windowId } : {}),
    ...(input.processId !== undefined ? { processId: input.processId } : {}),
    connected: options?.connected ?? true,
    ...(options?.lastSeenTitle !== undefined ? { lastSeenTitle: options.lastSeenTitle } : {}),
    ...(input.iconDataUrl !== undefined ? { iconDataUrl: input.iconDataUrl } : {}),
  };
}

function resolveStartTarget(state: DesktopLearnOverlayState, input: DesktopLearnStartHandsOnInput) {
  const targetSurface =
    input.targetSurface !== undefined
      ? input.targetSurface
      : state.active
        ? (state.targetSurface ?? null)
        : null;
  // A concept session never inherits the last session's window; the learner attaches one.
  const inheritedLock = !state.active && targetSurface === "concept" ? null : state.targetLock;
  const targetLock =
    input.targetLock !== undefined ? toTargetLock(input.targetLock) : inheritedLock;
  const courseId = input.courseId !== undefined ? input.courseId : state.courseId;
  return { targetSurface, targetLock, courseId };
}

/**
 * Whether a start keeps the running session's observation grant and pending prompt. A grant covers
 * one window of one course in one workspace and session, so a switch asks again.
 */
export function startHandsOnKeepsObservation(
  state: DesktopLearnOverlayState,
  input: DesktopLearnStartHandsOnInput,
): boolean {
  const { targetSurface, targetLock, courseId } = resolveStartTarget(state, input);
  return (
    state.active &&
    input.workspaceRoot === state.workspaceRoot &&
    courseId === state.courseId &&
    targetSurface === (state.targetSurface ?? null) &&
    sameTargetIdentity(targetLock, state.targetLock)
  );
}

export function startHandsOnState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnStartHandsOnInput,
): DesktopLearnOverlayState {
  const presentationMode = input.presentationMode ?? state.presentationMode;
  const { targetSurface, targetLock, courseId } = resolveStartTarget(state, input);
  const base = startHandsOnKeepsObservation(state, input) ? state : clearObservationState(state);
  const next: DesktopLearnOverlayState = {
    ...base,
    active: true,
    presentationMode,
    environmentId: input.environmentId !== undefined ? input.environmentId : state.environmentId,
    projectId: input.projectId !== undefined ? input.projectId : state.projectId,
    workspaceRoot: input.workspaceRoot,
    courseId,
    activeNodeSlug:
      input.activeNodeSlug !== undefined ? input.activeNodeSlug : state.activeNodeSlug,
    tutorThreadId: input.tutorThreadId !== undefined ? input.tutorThreadId : state.tutorThreadId,
    targetLock,
    targetSurface,
    notchExpanded: false,
    notchPinned: false,
    tutorMode: presentationMode === "huddle-rail" ? "closed" : state.tutorMode,
    // Quick Help is a choice for one step of one session; a new session starts in Mastery.
    quickHelp: null,
  };
  return overlayStatesEqual(state, next) ? state : next;
}

export function endHandsOnState(state: DesktopLearnOverlayState): DesktopLearnOverlayState {
  // Step aside and observation grants belong to one session only.
  const {
    notchAside: _aside,
    notchPresence: _presence,
    pendingObservationRequest: _req,
    observationGrant: _grant,
    ...rest
  } = state;
  const next: DesktopLearnOverlayState = {
    ...rest,
    active: false,
    notchExpanded: false,
    notchPinned: false,
    tutorMode: "closed",
    railDocked: false,
    quickHelp: null,
  };
  return overlayStatesEqual(state, next) ? state : next;
}

/** Quick Help for a step of the running session; null returns to Mastery. */
export function setQuickHelpState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnQuickHelp | null,
): DesktopLearnOverlayState {
  const quickHelp = state.active && input !== null ? input : null;
  return quickHelpsEqual(state.quickHelp, quickHelp) ? state : { ...state, quickHelp };
}

/** Replaces the remembered preferences, clamped, and keeps the session as it is. */
export function applyLearnOverlayPreferences(
  state: DesktopLearnOverlayState,
  preferences: DesktopLearnOverlayPreferences,
): DesktopLearnOverlayState {
  const next: DesktopLearnOverlayState = {
    ...state,
    ...sanitizeDesktopLearnOverlayPreferences(preferences),
  };
  return overlayStatesEqual(state, next) ? state : next;
}

export function updateNotchState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnNotchUpdateInput,
): DesktopLearnOverlayState {
  const preferences = sanitizeDesktopLearnOverlayPreferences({
    ...desktopLearnOverlayPreferencesOf(state),
    ...(input.theme !== undefined ? { notchTheme: input.theme } : {}),
    ...(input.xFraction !== undefined ? { notchXFraction: input.xFraction } : {}),
    ...(input.hoverDelayMs !== undefined ? { notchHoverDelayMs: input.hoverDelayMs } : {}),
    ...(input.collapseDelayMs !== undefined ? { notchCollapseDelayMs: input.collapseDelayMs } : {}),
    ...(input.expandedWidth !== undefined ? { notchExpandedWidth: input.expandedWidth } : {}),
    ...(input.motionPreset !== undefined ? { notchMotionPreset: input.motionPreset } : {}),
    ...(input.glassOpacity !== undefined ? { notchGlassOpacity: input.glassOpacity } : {}),
    ...(input.autoMinimizeOnHandsOn !== undefined
      ? { autoMinimizeOnHandsOn: input.autoMinimizeOnHandsOn }
      : {}),
  });
  const next: DesktopLearnOverlayState = {
    ...state,
    ...preferences,
    // An unreadable orb position is the session's, not a reason to forget it.
    tutorOrbPosition: state.tutorOrbPosition,
    ...(input.expanded !== undefined ? { notchExpanded: input.expanded } : {}),
    ...(input.pinned !== undefined ? { notchPinned: input.pinned } : {}),
    ...(input.tab !== undefined ? { notchTab: input.tab } : {}),
    ...(input.railTab !== undefined ? { railTab: input.railTab } : {}),
    ...(input.activeNodeSlug !== undefined ? { activeNodeSlug: input.activeNodeSlug } : {}),
    ...(input.tutorThreadId !== undefined ? { tutorThreadId: input.tutorThreadId } : {}),
    ...(input.activeNodeSlug !== undefined && input.activeNodeSlug !== state.activeNodeSlug
      ? { quickHelp: null }
      : {}),
    ...(input.aside !== undefined ? { notchAside: input.aside } : {}),
  };
  return overlayStatesEqual(state, next) ? state : next;
}

export function setTargetLockState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnTargetLockInput | null,
  options?: { readonly connected?: boolean; readonly lastSeenTitle?: string },
): DesktopLearnOverlayState {
  const targetLock = toTargetLock(input, options);
  const { pendingObservationRequest: _req, observationGrant: _grant, ...rest } = state;
  const next: DesktopLearnOverlayState = {
    ...rest,
    targetLock,
  };
  return overlayStatesEqual(state, next) ? state : next;
}

export function setRailDockedState(
  state: DesktopLearnOverlayState,
  railDocked: boolean,
): DesktopLearnOverlayState {
  if (state.railDocked === railDocked) {
    return state;
  }
  return {
    ...state,
    railDocked,
  };
}

/**
 * Computes the notch window's left edge for a notch centered at `centerX` on a monitor
 * starting at `monLeft` with width `monWidth`, clamped inside the monitor.
 */
export function notchWindowLeft(
  monLeft: number,
  monWidth: number,
  winWidth: number,
  centerX: number,
): number {
  const left = Math.round(monLeft);
  const width = Math.round(monWidth);
  const winW = Math.round(winWidth);
  if (winW >= width) {
    return left + Math.trunc((width - winW) / 2);
  }
  const desired = Number.isFinite(centerX)
    ? Math.round(centerX - winW / 2)
    : left + Math.trunc((width - winW) / 2);
  return clamp(desired, left, left + width - winW);
}

/**
 * Stores the notch horizontal center as a `[0, 1]` fraction of `workArea.width`,
 * or `null` when snapped to display center within `ISLAND_CENTER_SNAP_PX`.
 */
export function rememberNotchXFraction(
  centerX: number,
  workArea: LearnRect,
  snap = true,
): number | null {
  if (
    !Number.isFinite(workArea.x) ||
    !Number.isFinite(workArea.width) ||
    workArea.width <= 0 ||
    !Number.isFinite(centerX)
  ) {
    return null;
  }
  const displayCenterX = workArea.x + workArea.width / 2;
  if (snap && Math.abs(centerX - displayCenterX) < ISLAND_CENTER_SNAP_PX) {
    return null;
  }
  return clamp((centerX - workArea.x) / workArea.width, 0, 1);
}

export function setNotchPositionState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnNotchPositionInput,
  workArea?: LearnRect,
): DesktopLearnOverlayState {
  let nextFraction: number | null;
  if (input.xFraction === null || !Number.isFinite(input.xFraction)) {
    nextFraction = null;
  } else {
    const clamped = clamp(input.xFraction, 0, 1);
    if (workArea !== undefined && Number.isFinite(workArea.width) && workArea.width > 0) {
      const centerX = workArea.x + clamped * workArea.width;
      nextFraction = rememberNotchXFraction(centerX, workArea, true);
    } else {
      nextFraction = clamped;
    }
  }

  if (state.notchXFraction === nextFraction) {
    return state;
  }
  return {
    ...state,
    notchXFraction: nextFraction,
  };
}

export interface NotchLayout {
  readonly bounds: LearnRect;
  readonly anchorX: number | null;
}

export function computeNotchLayout(
  state: DesktopLearnOverlayState,
  workArea: LearnRect,
): NotchLayout {
  const normalizedWidth = Math.max(1, Math.round(workArea.width));
  const normalizedHeight = Math.max(1, Math.round(workArea.height));
  const originX = Math.round(workArea.x);
  const originY = Math.round(workArea.y);
  const canvas =
    normalizedWidth >= LEARN_NOTCH_WIDE_DISPLAY_MIN_WIDTH_PX
      ? LEARN_NOTCH_CANVAS_WIDE_SIZE
      : LEARN_NOTCH_CANVAS_COMPACT_SIZE;

  const width = Math.min(canvas.width, normalizedWidth);
  const height = Math.min(canvas.height, normalizedHeight);
  const centered = state.notchXFraction === null || !Number.isFinite(state.notchXFraction);
  const centerX = centered
    ? originX + normalizedWidth / 2
    : originX + clamp(state.notchXFraction ?? 0, 0, 1) * normalizedWidth;
  const x = notchWindowLeft(originX, normalizedWidth, width, centerX);

  return {
    bounds: { x, y: originY + LEARN_NOTCH_TOP_INSET_PX, width, height },
    anchorX: centered ? null : Math.round(centerX - x),
  };
}

export function computeNotchBounds(
  state: DesktopLearnOverlayState,
  workArea: LearnRect,
): LearnRect {
  return computeNotchLayout(state, workArea).bounds;
}

function fitNotchCentreInCanvas(
  want: number,
  room: number,
  bodyWidth: number,
  side: number,
): number {
  const lo = bodyWidth / 2 + side;
  const hi = room - bodyWidth / 2 - side;
  if (lo > hi) return room / 2;
  return clamp(want, lo, hi);
}

export function normalizeLearnShapeRects(
  rects: readonly LearnRect[],
  bounds: Pick<LearnRect, "width" | "height">,
): LearnRect[] {
  const maxWidth = Math.max(0, Math.round(bounds.width));
  const maxHeight = Math.max(0, Math.round(bounds.height));
  if (maxWidth <= 0 || maxHeight <= 0) {
    return [];
  }
  const normalized: LearnRect[] = [];
  for (const rect of rects) {
    if (normalized.length >= LEARN_NOTCH_SHAPE_MAX_RECTS) {
      break;
    }
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      continue;
    }
    const left = clamp(Math.floor(rect.x), 0, maxWidth);
    const top = clamp(Math.floor(rect.y), 0, maxHeight);
    const right = clamp(Math.ceil(rect.x + rect.width), 0, maxWidth);
    const bottom = clamp(Math.ceil(rect.y + rect.height), 0, maxHeight);
    if (right > left && bottom > top) {
      normalized.push({ x: left, y: top, width: right - left, height: bottom - top });
    }
  }
  return normalized;
}

export function learnRectsEqual(left: readonly LearnRect[], right: readonly LearnRect[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (
      a === undefined ||
      b === undefined ||
      a.x !== b.x ||
      a.y !== b.y ||
      a.width !== b.width ||
      a.height !== b.height
    ) {
      return false;
    }
  }
  return true;
}

export function computeNotchShapeRects(
  state: DesktopLearnOverlayState,
  bounds: Pick<LearnRect, "width" | "height">,
  anchorX?: number | null,
): LearnRect[] {
  const canvasWidth = Math.max(1, Math.round(bounds.width));
  const canvasHeight = Math.max(1, Math.round(bounds.height));
  const wantCx =
    anchorX !== undefined && anchorX !== null && Number.isFinite(anchorX)
      ? anchorX
      : canvasWidth / 2;

  // A pinned notch stays open even when the pointer leaves, so it keeps the expanded hit area.
  const expanded = state.notchExpanded || state.notchPinned;
  const prompting = !expanded && state.pendingObservationRequest != null;
  const bodyWidth = expanded
    ? Math.min(
        canvasWidth - LEARN_NOTCH_SHAPE_SIDE_ROOM * 2,
        sanitizeDesktopLearnOverlayPreferences(state).notchExpandedWidth,
      )
    : prompting
      ? Math.min(
          canvasWidth - LEARN_NOTCH_SHAPE_SIDE_ROOM * 2,
          LEARN_NOTCH_CONSENT_PROMPT_SIZE.width,
        )
      : Math.min(canvasWidth, LEARN_NOTCH_RESTING_SIZE.width);
  const bodyHeight = expanded
    ? Math.min(canvasHeight, LEARN_NOTCH_EXPANDED_HEIGHT_PX)
    : prompting
      ? Math.min(canvasHeight, LEARN_NOTCH_CONSENT_PROMPT_SIZE.height)
      : Math.min(canvasHeight, LEARN_NOTCH_RESTING_SIZE.height);
  const top = state.notchTheme === "pill" ? LEARN_NOTCH_SHAPE_PILL_TOP_GAP : 0;
  const cx = fitNotchCentreInCanvas(wantCx, canvasWidth, bodyWidth, LEARN_NOTCH_SHAPE_SIDE_ROOM);
  const shaped = normalizeLearnShapeRects(
    [
      {
        x: cx - bodyWidth / 2 - LEARN_NOTCH_SHAPE_PAD_X,
        y: 0,
        width: bodyWidth + LEARN_NOTCH_SHAPE_PAD_X * 2,
        height: top + bodyHeight + LEARN_NOTCH_SHAPE_PAD_BOTTOM,
      },
    ],
    { width: canvasWidth, height: canvasHeight },
  );
  return shaped.length > 0 ? shaped : [{ x: 0, y: 0, width: canvasWidth, height: canvasHeight }];
}

interface TutorGeometry {
  readonly width: number;
  readonly height: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function resolveTutorGeometry(mode: DesktopLearnTutorMode, workArea: LearnRect): TutorGeometry {
  const normalizedWidth = Math.max(1, Math.round(workArea.width));
  const normalizedHeight = Math.max(1, Math.round(workArea.height));
  const originX = Math.round(workArea.x);
  const originY = Math.round(workArea.y);

  const insetX = normalizedWidth > LEARN_TUTOR_EDGE_INSET_PX * 2 ? LEARN_TUTOR_EDGE_INSET_PX : 0;
  const insetY = normalizedHeight > LEARN_TUTOR_EDGE_INSET_PX * 2 ? LEARN_TUTOR_EDGE_INSET_PX : 0;
  const usableWidth = Math.max(1, normalizedWidth - insetX * 2);
  const usableHeight = Math.max(1, normalizedHeight - insetY * 2);

  const target = mode === "popup" ? LEARN_TUTOR_POPUP_SIZE : LEARN_TUTOR_ORB_SIZE;
  const width = Math.min(target.width, usableWidth);
  const height = Math.min(target.height, usableHeight);

  const minX = originX + insetX;
  const maxX = Math.max(minX, originX + normalizedWidth - insetX - width);
  const minY = originY + insetY;
  const maxY = Math.max(minY, originY + normalizedHeight - insetY - height);

  return { width, height, minX, maxX, minY, maxY };
}

/** Snaps a detached 64x64 tutor orb to the nearest corner inside `workArea`. */
export function snapTutorOrbPosition(
  point: DesktopLearnPoint,
  workArea: LearnRect,
): DesktopLearnPoint {
  const geometry = resolveTutorGeometry("orb", workArea);
  const clampedX = clamp(Math.round(point.x), geometry.minX, geometry.maxX);
  const clampedY = clamp(Math.round(point.y), geometry.minY, geometry.maxY);
  const midX = (geometry.minX + geometry.maxX) / 2;
  const midY = (geometry.minY + geometry.maxY) / 2;
  return {
    x: clampedX <= midX ? geometry.minX : geometry.maxX,
    y: clampedY <= midY ? geometry.minY : geometry.maxY,
  };
}

export function computeTutorBounds(
  state: DesktopLearnOverlayState,
  workArea: LearnRect,
): LearnRect {
  const geometry = resolveTutorGeometry(state.tutorMode, workArea);
  const position = state.tutorOrbPosition;
  if (position === null || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return {
      x: geometry.maxX,
      y: geometry.maxY,
      width: geometry.width,
      height: geometry.height,
    };
  }
  return {
    x: clamp(Math.round(position.x), geometry.minX, geometry.maxX),
    y: clamp(Math.round(position.y), geometry.minY, geometry.maxY),
    width: geometry.width,
    height: geometry.height,
  };
}

export function setTutorModeState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnTutorModeInput,
  workArea?: LearnRect,
): DesktopLearnOverlayState {
  const targetMode: DesktopLearnTutorMode =
    state.presentationMode === "huddle-rail" ? "closed" : input.mode;
  const tutorThreadId =
    input.tutorThreadId !== undefined ? input.tutorThreadId : state.tutorThreadId;

  if (state.tutorMode === targetMode && state.tutorThreadId === tutorThreadId) {
    return state;
  }

  if (targetMode === "closed" || state.tutorOrbPosition === null || workArea === undefined) {
    return {
      ...state,
      tutorMode: targetMode,
      tutorThreadId,
    };
  }

  const targetGeometry = resolveTutorGeometry(targetMode, workArea);
  let nextPosition: DesktopLearnPoint;

  if (state.tutorMode === "orb" && targetMode === "popup") {
    const orbBounds = computeTutorBounds(state, workArea);
    const desiredX =
      orbBounds.x <= (workArea.x + workArea.width) / 2
        ? orbBounds.x
        : orbBounds.x + orbBounds.width - targetGeometry.width;
    const bottomAlignedY = orbBounds.y + orbBounds.height - targetGeometry.height;
    const desiredY = bottomAlignedY < targetGeometry.minY ? orbBounds.y : bottomAlignedY;
    nextPosition = {
      x: clamp(Math.round(desiredX), targetGeometry.minX, targetGeometry.maxX),
      y: clamp(Math.round(desiredY), targetGeometry.minY, targetGeometry.maxY),
    };
  } else if (state.tutorMode === "popup" && targetMode === "orb") {
    const popupBounds = computeTutorBounds(state, workArea);
    const desiredX =
      popupBounds.x + popupBounds.width / 2 <= workArea.x + workArea.width / 2
        ? popupBounds.x
        : popupBounds.x + popupBounds.width - targetGeometry.width;
    const nearTopEdge = popupBounds.y <= targetGeometry.minY + targetGeometry.height;
    const desiredY = nearTopEdge
      ? popupBounds.y
      : popupBounds.y + popupBounds.height - targetGeometry.height;
    nextPosition = snapTutorOrbPosition({ x: desiredX, y: desiredY }, workArea);
  } else {
    nextPosition =
      targetMode === "orb"
        ? snapTutorOrbPosition(state.tutorOrbPosition, workArea)
        : {
            x: clamp(
              Math.round(state.tutorOrbPosition.x),
              targetGeometry.minX,
              targetGeometry.maxX,
            ),
            y: clamp(
              Math.round(state.tutorOrbPosition.y),
              targetGeometry.minY,
              targetGeometry.maxY,
            ),
          };
  }

  return {
    ...state,
    tutorMode: targetMode,
    tutorOrbPosition: nextPosition,
    tutorThreadId,
  };
}

export function setTutorPositionState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnTutorPositionInput,
  workArea: LearnRect,
): DesktopLearnOverlayState {
  if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) {
    return state;
  }
  const nextPosition =
    state.tutorMode === "orb"
      ? snapTutorOrbPosition(input, workArea)
      : (() => {
          const geometry = resolveTutorGeometry(state.tutorMode, workArea);
          return {
            x: clamp(Math.round(input.x), geometry.minX, geometry.maxX),
            y: clamp(Math.round(input.y), geometry.minY, geometry.maxY),
          };
        })();
  if (pointsEqual(state.tutorOrbPosition, nextPosition)) {
    return state;
  }
  return {
    ...state,
    tutorOrbPosition: nextPosition,
  };
}

export interface SplitLayoutBounds {
  readonly railBounds: LearnRect;
  readonly companionBounds: LearnRect;
  readonly railWidth: number;
}

export function clampRailWidth(usableWidth: number, requestedWidth?: number): number {
  const safeUsable = Math.max(LEARN_RAIL_MIN_WIDTH_PX, Math.round(usableWidth));
  const target = requestedWidth ?? LEARN_RAIL_DEFAULT_WIDTH_PX;
  const maxAllowed = Math.max(
    LEARN_RAIL_MIN_WIDTH_PX,
    Math.min(LEARN_RAIL_MAX_WIDTH_PX, Math.floor(safeUsable * LEARN_RAIL_MAX_WORK_AREA_RATIO)),
  );
  return clamp(Math.round(target), LEARN_RAIL_MIN_WIDTH_PX, maxAllowed);
}

export function computeSplitLayoutBounds(
  workArea: LearnRect,
  requestedRailWidth?: number,
): SplitLayoutBounds {
  const normalizedWidth = Math.max(1, Math.round(workArea.width));
  const normalizedHeight = Math.max(1, Math.round(workArea.height));
  const originX = Math.round(workArea.x);
  const originY = Math.round(workArea.y);

  const clampedRail = clampRailWidth(normalizedWidth, requestedRailWidth);
  const railWidth = Math.min(clampedRail, normalizedWidth);
  const companionWidth = Math.max(
    Math.min(LEARN_RAIL_MIN_COMPANION_WIDTH_PX, normalizedWidth),
    normalizedWidth - railWidth,
  );
  const actualRailWidth = Math.max(
    Math.min(LEARN_RAIL_MIN_WIDTH_PX, normalizedWidth),
    normalizedWidth - companionWidth,
  );
  const finalCompanionWidth = Math.max(0, normalizedWidth - actualRailWidth);

  return {
    railWidth: actualRailWidth,
    companionBounds: {
      x: originX,
      y: originY,
      width: finalCompanionWidth,
      height: normalizedHeight,
    },
    railBounds: {
      x: originX + finalCompanionWidth,
      y: originY,
      width: actualRailWidth,
      height: normalizedHeight,
    },
  };
}

function overlapArea(left: LearnRect, right: LearnRect): number {
  const width = Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  const height = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y);
  return width > 0 && height > 0 ? width * height : 0;
}

export function selectLearnWorkArea(input: {
  readonly displays: readonly LearnRect[];
  readonly primaryWorkArea: LearnRect | null;
  readonly anchorBounds?: LearnRect | null;
}): LearnRect {
  if (input.anchorBounds != null && input.displays.length > 0) {
    let best: LearnRect | null = null;
    let bestArea = 0;
    for (const display of input.displays) {
      const area = overlapArea(input.anchorBounds, display);
      if (area > bestArea) {
        best = display;
        bestArea = area;
      }
    }
    if (best !== null) {
      return best;
    }
  }
  if (input.primaryWorkArea !== null) {
    return input.primaryWorkArea;
  }
  return input.displays[0] ?? FALLBACK_WORK_AREA;
}

/** Which app, if any, runs full screen: none, the locked target itself, or some other app. */
export type LearnFullscreenOwner = "none" | "target" | "other";

/** What the notch's presence depends on, read fresh on each evaluation. */
export interface LearnNotchPresenceInput {
  readonly away: boolean;
  readonly fullscreenOwner: LearnFullscreenOwner;
  /** The target's top edge sits under the notch, so the notch would cover its menus or tabs. */
  readonly targetHugsTop: boolean;
  /** A Hands-On step is in play, so the pill carries the cue the learner is working from. */
  readonly hasActiveStep: boolean;
  /** Something the learner must see now, such as a notch a shortcut opened or a lost target. */
  readonly hasUrgentNotice: boolean;
  /** The pointer rests on the notch or its aside strip. */
  readonly hovered: boolean;
  /** The learner chose Step aside. */
  readonly userAside: boolean;
}

/**
 * Resolves where the notch belongs. It hides only while the learner is away or another app runs
 * full screen; a full-screen target keeps it reachable as an aside strip. A maximized target steps
 * it aside only while resting, never over an active step's cue. Hovering the strip or an urgent
 * notice shows it again without undoing the learner's Step aside.
 */
export function resolveNotchPresence(input: LearnNotchPresenceInput): DesktopLearnNotchPresence {
  if (input.away || input.fullscreenOwner === "other") return "hidden";
  if (input.hovered || input.hasUrgentNotice) return "shown";
  if (input.userAside || input.fullscreenOwner === "target") return "aside";
  if (input.targetHugsTop && !input.hasActiveStep) return "aside";
  return "shown";
}

/** Records the resolved notch presence; `shown` is stored as absent. */
export function setNotchPresenceState(
  state: DesktopLearnOverlayState,
  presence: DesktopLearnNotchPresence,
): DesktopLearnOverlayState {
  if ((state.notchPresence ?? "shown") === presence) return state;
  const { notchPresence: _previous, ...rest } = state;
  return presence === "shown" ? rest : { ...rest, notchPresence: presence };
}

/** Whether a window's top edge sits within the notch's resting band and under the notch. */
export function learnTargetHugsTop(
  target: LearnRect,
  notch: LearnRect,
  workArea: LearnRect,
): boolean {
  const bandBottom = workArea.y + LEARN_NOTCH_RESTING_SIZE.height;
  const overlapsNotch = target.x < notch.x + notch.width && target.x + target.width > notch.x;
  return overlapsNotch && target.y <= bandBottom && target.y + target.height > bandBottom;
}

/** The images and windows the beacon compares may differ by this share of aspect ratio. */
const LEARN_BEACON_ASPECT_TOLERANCE = 0.01;
/** Room, in DIPs, between the box and the ring drawn around it. */
export const LEARN_BEACON_RING_PADDING_DIP = 4;

/** The one `Electron.Screen` call the beacon needs, so tests can stand in a mixed-DPI screen. */
export interface LearnBeaconScreen {
  readonly screenToDipRect: (window: null, rect: LearnRect) => LearnRect;
}

/** Where a `learn-look` box sits on screen right now, measured against the live target window. */
export interface LearnBeaconRectInput {
  readonly box: readonly [number, number, number, number];
  readonly imageSize: { readonly width: number; readonly height: number };
  /** The target window's visible frame, in physical screen pixels, read at show time. */
  readonly currentWindowRectPhysical: LearnRect;
  readonly screen: LearnBeaconScreen;
  readonly minimized: boolean;
  /** Another surface cannot draw over exclusive full screen without breaking it. */
  readonly exclusiveFullscreen: boolean;
}

/**
 * Maps a normalized box onto the target window where it is now, in DIPs, padded for the ring.
 * Null when the window is minimized or exclusive full screen, or when its aspect ratio drifted
 * more than 1% from the image's, which means the box no longer lines up with the window.
 */
export function resolveBeaconRect(input: LearnBeaconRectInput): LearnRect | null {
  const { box, imageSize, currentWindowRectPhysical: window } = input;
  if (input.minimized || input.exclusiveFullscreen) return null;
  if (
    !(imageSize.width > 0) ||
    !(imageSize.height > 0) ||
    !(window.width > 0) ||
    !(window.height > 0)
  ) {
    return null;
  }
  const imageAspect = imageSize.width / imageSize.height;
  const windowAspect = window.width / window.height;
  if (Math.abs(windowAspect / imageAspect - 1) > LEARN_BEACON_ASPECT_TOLERANCE) return null;

  const x0 = clamp(box[0], 0, 1);
  const y0 = clamp(box[1], 0, 1);
  const x1 = clamp(box[2], 0, 1);
  const y1 = clamp(box[3], 0, 1);
  if (!(x1 > x0) || !(y1 > y0)) return null;
  const left = Math.floor(window.x + x0 * window.width);
  const top = Math.floor(window.y + y0 * window.height);
  const right = Math.ceil(window.x + x1 * window.width);
  const bottom = Math.ceil(window.y + y1 * window.height);
  const dip = input.screen.screenToDipRect(null, {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  });
  return {
    x: Math.round(dip.x) - LEARN_BEACON_RING_PADDING_DIP,
    y: Math.round(dip.y) - LEARN_BEACON_RING_PADDING_DIP,
    width: Math.round(dip.width) + LEARN_BEACON_RING_PADDING_DIP * 2,
    height: Math.round(dip.height) + LEARN_BEACON_RING_PADDING_DIP * 2,
  };
}
