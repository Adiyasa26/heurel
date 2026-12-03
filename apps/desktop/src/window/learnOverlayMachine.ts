import {
  DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
  desktopLearnOverlayPreferencesOf,
  sanitizeDesktopLearnOverlayPreferences,
  type DesktopLearnOverlayPreferences,
} from "@t3tools/contracts";
import type {
  DesktopLearnFocusTimerActionInput,
  DesktopLearnFocusTimerState,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchUpdateInput,
  DesktopLearnOverlayState,
  DesktopLearnPoint,
  DesktopLearnPresentationMode,
  DesktopLearnRect,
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
export const LEARN_NOTCH_CANVAS_WIDE_SIZE = { width: 760, height: 440 } as const;
/** Fixed notch canvas on narrower displays; wider notches shrink to fit it. */
export const LEARN_NOTCH_CANVAS_COMPACT_SIZE = { width: 720, height: 400 } as const;
const LEARN_NOTCH_WIDE_DISPLAY_MIN_WIDTH_PX = 1440;

const LEARN_NOTCH_RESTING_SIZE = { width: 320, height: 38 } as const;
const LEARN_NOTCH_EXPANDED_HEIGHT_PX = 344;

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
    left.railDocked === right.railDocked
  );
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
  return {
    appName: input.appName,
    ...(input.windowTitleContains !== undefined
      ? { windowTitleContains: input.windowTitleContains }
      : {}),
    ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
    ...(input.processId !== undefined ? { processId: input.processId } : {}),
    connected: options?.connected ?? true,
    ...(options?.lastSeenTitle !== undefined ? { lastSeenTitle: options.lastSeenTitle } : {}),
    ...(input.iconDataUrl !== undefined ? { iconDataUrl: input.iconDataUrl } : {}),
  };
}

export function startHandsOnState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnStartHandsOnInput,
): DesktopLearnOverlayState {
  const presentationMode = input.presentationMode ?? state.presentationMode;
  const next: DesktopLearnOverlayState = {
    ...state,
    active: true,
    presentationMode,
    environmentId: input.environmentId !== undefined ? input.environmentId : state.environmentId,
    projectId: input.projectId !== undefined ? input.projectId : state.projectId,
    workspaceRoot: input.workspaceRoot,
    courseId: input.courseId !== undefined ? input.courseId : state.courseId,
    activeNodeSlug:
      input.activeNodeSlug !== undefined ? input.activeNodeSlug : state.activeNodeSlug,
    tutorThreadId: input.tutorThreadId !== undefined ? input.tutorThreadId : state.tutorThreadId,
    targetLock: input.targetLock !== undefined ? toTargetLock(input.targetLock) : state.targetLock,
    notchExpanded: false,
    tutorMode: presentationMode === "huddle-rail" ? "closed" : state.tutorMode,
  };
  return overlayStatesEqual(state, next) ? state : next;
}

export function endHandsOnState(state: DesktopLearnOverlayState): DesktopLearnOverlayState {
  const next: DesktopLearnOverlayState = {
    ...state,
    active: false,
    notchExpanded: false,
    notchPinned: false,
    tutorMode: "closed",
    railDocked: false,
  };
  return overlayStatesEqual(state, next) ? state : next;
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
  };
  return overlayStatesEqual(state, next) ? state : next;
}

export function setTargetLockState(
  state: DesktopLearnOverlayState,
  input: DesktopLearnTargetLockInput | null,
  options?: { readonly connected?: boolean; readonly lastSeenTitle?: string },
): DesktopLearnOverlayState {
  const targetLock = toTargetLock(input, options);
  if (targetLocksEqual(state.targetLock, targetLock)) {
    return state;
  }
  return {
    ...state,
    targetLock,
  };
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

  const bodyWidth = state.notchExpanded
    ? Math.min(
        canvasWidth - LEARN_NOTCH_SHAPE_SIDE_ROOM * 2,
        sanitizeDesktopLearnOverlayPreferences(state).notchExpandedWidth,
      )
    : Math.min(canvasWidth, LEARN_NOTCH_RESTING_SIZE.width);
  const bodyHeight = state.notchExpanded
    ? Math.min(canvasHeight, LEARN_NOTCH_EXPANDED_HEIGHT_PX)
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
