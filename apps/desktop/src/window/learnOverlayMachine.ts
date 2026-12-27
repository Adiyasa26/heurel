import {
  DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
  DESKTOP_LEARN_NOTCH_SIZES,
  desktopLearnOverlayPreferencesOf,
  resolveLearnNotchMode,
  sanitizeDesktopLearnOverlayPreferences,
  showsLearnObservationChrome,
  type DesktopLearnOverlayPreferences,
} from "@heurel/contracts/ipc";
import type {
  DesktopLearnFocusTimerActionInput,
  DesktopLearnFocusTimerState,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchPresence,
  DesktopLearnNotchUpdateInput,
  DesktopLearnObservationGrantSummary,
  DesktopLearnOverlayState,
  DesktopLearnPendingObservationRequest,
  DesktopLearnPresentationMode,
  DesktopLearnQuickHelp,
  DesktopLearnRect,
  DesktopLearnSize,
  DesktopLearnSnapGesture,
  DesktopLearnStartHandsOnInput,
  DesktopLearnTargetLock,
  DesktopLearnTargetLockInput,
} from "@heurel/contracts/ipc";

export type LearnRect = DesktopLearnRect;

export const ISLAND_CENTER_SNAP_PX = 16;

const LEARN_NOTCH_SHAPE_PAD_X = 24;
const LEARN_NOTCH_SHAPE_PAD_BOTTOM = 24;
const LEARN_NOTCH_SHAPE_PILL_TOP_GAP = 8;
const LEARN_NOTCH_SHAPE_SIDE_ROOM = 20;
const LEARN_NOTCH_SHAPE_MAX_RECTS = 16;

/**
 * The notch window is one transparent canvas the open notch, the pill theme's drop, and their
 * shadows fit in, so opening and closing only reshapes its hit area and never moves the window.
 */
export const LEARN_NOTCH_CANVAS_SIZE = {
  width: DESKTOP_LEARN_NOTCH_SIZES.wide.width + LEARN_NOTCH_SHAPE_PAD_X * 2,
  height:
    LEARN_NOTCH_SHAPE_PILL_TOP_GAP +
    DESKTOP_LEARN_NOTCH_SIZES.wide.height +
    LEARN_NOTCH_SHAPE_PAD_BOTTOM,
} as const;

// The open notch never covers more than this share of a short display's work area.
const LEARN_NOTCH_MAX_AREA_HEIGHT_FRACTION = 0.45;
const LEARN_NOTCH_MIN_OPEN_HEIGHT = 240;

// The resting pill plus the observation consent chip the web view renders right below it.
const LEARN_NOTCH_CONSENT_PROMPT_SIZE = { width: 420, height: 156 } as const;

/** A MacBook camera housing makes its menu bar taller than the 24-25pt of other displays. */
const LEARN_CAMERA_NOTCH_MENU_BAR_MIN_PX = 32;

export const LEARN_COMPANION_DEFAULT_SIZE = { width: 880, height: 620 } as const;
export const LEARN_TUTOR_WINDOW_DEFAULT_SIZE = { width: 440, height: 620 } as const;
export const LEARN_TUTOR_WINDOW_MIN_WIDTH = 360;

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

function sizesEqual(left: DesktopLearnSize | null, right: DesktopLearnSize | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.width === right.width && left.height === right.height;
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
    left.notchTheme === right.notchTheme &&
    left.notchMode === right.notchMode &&
    left.notchXFraction === right.notchXFraction &&
    left.notchHoverDelayMs === right.notchHoverDelayMs &&
    left.notchCollapseDelayMs === right.notchCollapseDelayMs &&
    left.notchMotionPreset === right.notchMotionPreset &&
    left.notchGlassOpacity === right.notchGlassOpacity &&
    left.autoMinimizeOnHandsOn === right.autoMinimizeOnHandsOn &&
    sizesEqual(left.companionSize, right.companionSize) &&
    left.tutorThreadId === right.tutorThreadId &&
    targetLocksEqual(left.targetLock, right.targetLock) &&
    focusTimersEqual(left.focusTimer, right.focusTimer) &&
    left.away === right.away &&
    left.snapGesture === right.snapGesture &&
    quickHelpsEqual(left.quickHelp, right.quickHelp) &&
    (left.notchAside ?? false) === (right.notchAside ?? false) &&
    (left.notchPresence ?? "shown") === (right.notchPresence ?? "shown") &&
    (left.notchTutorOpen ?? false) === (right.notchTutorOpen ?? false) &&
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

/**
 * Windows and macOS float a notch over the target app. Linux compositors differ too much in
 * placement, stacking, and click-through (GNOME Wayland refuses all three), so Linux opens an
 * ordinary companion window the window manager places, tiles, or floats like any other.
 */
export function resolvePresentationMode(platform: NodeJS.Platform): DesktopLearnPresentationMode {
  return platform === "linux" ? "companion" : "notch";
}

/**
 * On Windows the notch never takes focus from the target app, except while the learner types to
 * the tutor in it; elsewhere it is a panel that takes keys without raising Heurel.
 */
export function resolveNotchFocusable(
  platform: NodeJS.Platform,
  composerFocused: boolean,
): boolean {
  return platform !== "win32" || composerFocused;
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
    tutorThreadId: null,
    targetLock: null,
    focusTimer: createInitialFocusTimerState(),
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
  const kept = startHandsOnKeepsObservation(state, input) ? state : clearObservationState(state);
  // A fresh session starts with only the notch; the learner opens the Tutor window again.
  const { notchTutorOpen: _tutorOpen, ...base } = kept;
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
    notchTutorOpen: _tutorOpen,
    pendingObservationRequest: _req,
    observationGrant: _grant,
    ...rest
  } = state;
  const next: DesktopLearnOverlayState = {
    ...rest,
    active: false,
    notchExpanded: false,
    notchPinned: false,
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
    notchMode: resolveLearnNotchMode(state, input),
    ...(input.theme !== undefined ? { notchTheme: input.theme } : {}),
    ...(input.xFraction !== undefined ? { notchXFraction: input.xFraction } : {}),
    ...(input.hoverDelayMs !== undefined ? { notchHoverDelayMs: input.hoverDelayMs } : {}),
    ...(input.collapseDelayMs !== undefined ? { notchCollapseDelayMs: input.collapseDelayMs } : {}),
    ...(input.motionPreset !== undefined ? { notchMotionPreset: input.motionPreset } : {}),
    ...(input.glassOpacity !== undefined ? { notchGlassOpacity: input.glassOpacity } : {}),
    ...(input.autoMinimizeOnHandsOn !== undefined
      ? { autoMinimizeOnHandsOn: input.autoMinimizeOnHandsOn }
      : {}),
  });
  const next: DesktopLearnOverlayState = {
    ...state,
    ...preferences,
    ...(input.expanded !== undefined ? { notchExpanded: input.expanded } : {}),
    ...(input.pinned !== undefined ? { notchPinned: input.pinned } : {}),
    ...(input.tab !== undefined ? { notchTab: input.tab } : {}),
    ...(input.activeNodeSlug !== undefined ? { activeNodeSlug: input.activeNodeSlug } : {}),
    ...(input.tutorThreadId !== undefined ? { tutorThreadId: input.tutorThreadId } : {}),
    ...(input.activeNodeSlug !== undefined && input.activeNodeSlug !== state.activeNodeSlug
      ? { quickHelp: null }
      : {}),
    ...(input.aside !== undefined ? { notchAside: input.aside } : {}),
    ...(input.tutorOpen !== undefined ? { notchTutorOpen: input.tutorOpen } : {}),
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

/** A display as Electron reports it, reduced to what placing Learn windows needs. */
export interface LearnDisplay {
  readonly id: number;
  readonly bounds: LearnRect;
  readonly workArea: LearnRect;
}

/** Where the notch hangs on a display: the band it spans, from its top edge down. */
export interface LearnNotchPlacement {
  readonly area: LearnRect;
  /** A camera housing sits at the area's top center, so the notch stays centered under it. */
  readonly cameraNotch: boolean;
}

export const FALLBACK_LEARN_NOTCH_PLACEMENT: LearnNotchPlacement = {
  area: FALLBACK_WORK_AREA,
  cameraNotch: false,
};

export function learnDisplayHasCameraNotch(
  platform: NodeJS.Platform,
  display: Pick<LearnDisplay, "bounds" | "workArea">,
): boolean {
  return (
    platform === "darwin" &&
    display.workArea.y - display.bounds.y >= LEARN_CAMERA_NOTCH_MENU_BAR_MIN_PX
  );
}

/**
 * On macOS the notch hangs flush from the top of the screen over the menu bar, centered on the
 * display as the camera housing is; elsewhere it hangs from the top of the work area.
 */
export function learnNotchPlacement(
  platform: NodeJS.Platform,
  display: Pick<LearnDisplay, "bounds" | "workArea">,
): LearnNotchPlacement {
  const { bounds, workArea } = display;
  const bottom = workArea.y + workArea.height;
  return {
    area:
      platform === "darwin"
        ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bottom - bounds.y }
        : workArea,
    cameraNotch: learnDisplayHasCameraNotch(platform, display),
  };
}

export function computeNotchLayout(
  state: DesktopLearnOverlayState,
  placement: LearnNotchPlacement,
): NotchLayout {
  const { area } = placement;
  const normalizedWidth = Math.max(1, Math.round(area.width));
  const normalizedHeight = Math.max(1, Math.round(area.height));
  const originX = Math.round(area.x);
  const originY = Math.round(area.y);
  const canvasChrome = LEARN_NOTCH_SHAPE_PILL_TOP_GAP + LEARN_NOTCH_SHAPE_PAD_BOTTOM;
  const maxCanvasHeight = Math.max(
    LEARN_NOTCH_MIN_OPEN_HEIGHT + canvasChrome,
    Math.round(normalizedHeight * LEARN_NOTCH_MAX_AREA_HEIGHT_FRACTION) + canvasChrome,
  );
  const width = Math.min(LEARN_NOTCH_CANVAS_SIZE.width, normalizedWidth);
  const height = Math.min(LEARN_NOTCH_CANVAS_SIZE.height, maxCanvasHeight, normalizedHeight);
  const centered =
    placement.cameraNotch ||
    state.notchXFraction === null ||
    !Number.isFinite(state.notchXFraction);
  const centerX = centered
    ? originX + normalizedWidth / 2
    : originX + clamp(state.notchXFraction ?? 0, 0, 1) * normalizedWidth;
  const x = notchWindowLeft(originX, normalizedWidth, width, centerX);

  return {
    bounds: { x, y: originY, width, height },
    anchorX: centered ? null : Math.round(centerX - x),
  };
}

/** The notch frame's outer size: resting, prompting for consent, or open. */
function learnNotchBodySize(state: DesktopLearnOverlayState): DesktopLearnSize {
  // A pinned notch stays open even when the pointer leaves, so it keeps the open size.
  if (state.notchExpanded || state.notchPinned) return DESKTOP_LEARN_NOTCH_SIZES.wide;
  if (state.pendingObservationRequest != null) return LEARN_NOTCH_CONSENT_PROMPT_SIZE;
  return DESKTOP_LEARN_NOTCH_SIZES.resting;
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
  const body = learnNotchBodySize(state);
  const bodyWidth = Math.min(canvasWidth - LEARN_NOTCH_SHAPE_SIDE_ROOM * 2, body.width);
  const bodyHeight = Math.min(canvasHeight, body.height);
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

/** The companion window's size: the learner's last one, or a default, within the work area. */
export function computeCompanionSize(
  remembered: DesktopLearnSize | null,
  workArea: LearnRect,
  defaultSize: DesktopLearnSize = LEARN_COMPANION_DEFAULT_SIZE,
): DesktopLearnSize {
  const want = remembered ?? defaultSize;
  return {
    width: Math.max(1, Math.min(Math.round(want.width), Math.round(workArea.width))),
    height: Math.max(1, Math.min(Math.round(want.height), Math.round(workArea.height))),
  };
}

function overlapArea(left: LearnRect, right: LearnRect): number {
  const width = Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  const height = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y);
  return width > 0 && height > 0 ? width * height : 0;
}

function containsPoint(rect: LearnRect, point: { readonly x: number; readonly y: number }) {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

/**
 * The display a session's overlay lives on: the one it started on while that display stays
 * connected; otherwise the one under the target window, then under the cursor, then the primary.
 */
export function pickLearnDisplay(input: {
  readonly displays: readonly LearnDisplay[];
  readonly pinnedId: number | null;
  readonly anchor: LearnRect | null;
  readonly cursor: { readonly x: number; readonly y: number } | null;
  readonly primaryId: number | null;
}): LearnDisplay | null {
  const { displays } = input;
  const pinned = displays.find((display) => display.id === input.pinnedId);
  if (pinned !== undefined) return pinned;
  if (input.anchor !== null) {
    let best: LearnDisplay | null = null;
    let bestArea = 0;
    for (const display of displays) {
      const area = overlapArea(input.anchor, display.bounds);
      if (area > bestArea) {
        best = display;
        bestArea = area;
      }
    }
    if (best !== null) return best;
  }
  const cursor = input.cursor;
  const underCursor =
    cursor === null ? undefined : displays.find((display) => containsPoint(display.bounds, cursor));
  return (
    underCursor ?? displays.find((display) => display.id === input.primaryId) ?? displays[0] ?? null
  );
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
export function learnTargetHugsTop(target: LearnRect, notch: LearnRect, area: LearnRect): boolean {
  const bandBottom = area.y + DESKTOP_LEARN_NOTCH_SIZES.resting.height;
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
