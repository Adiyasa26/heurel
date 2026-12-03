// @effect-diagnostics globalTimers:off globalDate:off - Browser stand-in for the desktop overlay host, outside an Effect runtime.
import {
  DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
  DesktopLearnOverlayPreferences,
  desktopLearnOverlayPreferencesEqual,
  desktopLearnOverlayPreferencesOf,
  sanitizeDesktopLearnOverlayPreferences,
  type DesktopLearnCaptureTargetResult,
  type DesktopLearnFocusTimerActionInput,
  type DesktopLearnNotchUpdateInput,
  type DesktopLearnOverlayBridge,
  type DesktopLearnOverlayState,
  type DesktopLearnShortcutAction,
  type DesktopLearnStartHandsOnInput,
  type DesktopLearnTargetLockInput,
  type DesktopLearnTargetWindow,
  type DesktopLearnTutorMode,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { useEffect } from "react";
import { create } from "zustand";

import {
  applyLearnFocusTimerAction,
  createLearnFocusTimer,
  learnFocusRemainingSec,
} from "../components/learn/learnFocusTimer";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { m } from "../i18n/messages";

/** The browser preview keeps the overlay preferences the desktop app saves in its settings file. */
const PREFERENCES_STORAGE_KEY = "t3code.learnOverlayPreferences.v1";
const TUTOR_POSITION_SAVE_DELAY_MS = 300;

function readStoredPreferences(): DesktopLearnOverlayPreferences {
  return sanitizeDesktopLearnOverlayPreferences(
    readLocalStorageValue(PREFERENCES_STORAGE_KEY, null, Schema.Unknown),
  );
}

function createInitialOverlayState(): DesktopLearnOverlayState {
  return {
    ...readStoredPreferences(),
    active: false,
    presentationMode: "notch",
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
    focusTimer: createLearnFocusTimer(),
    railDocked: false,
  };
}

/** Windows the browser offers to lock to; it cannot see the real ones. */
const SIMULATED_TARGET_APPS = ["Blender", "VS Code", "Figma", "Excel", "Terminal"] as const;

const useOverlayStore = create<{ readonly state: DesktopLearnOverlayState }>()(() => ({
  state: createInitialOverlayState(),
}));

const shortcutListeners = new Set<(action: DesktopLearnShortcutAction) => void>();

function readBridge(): DesktopLearnOverlayBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.learnOverlay;
}

/** Whether a desktop host draws the overlay in its own windows, rather than this page previewing it. */
export function hasDesktopLearnOverlay(): boolean {
  return readBridge() !== undefined;
}

function commit(state: DesktopLearnOverlayState) {
  useOverlayStore.setState({ state });
}

function patch(update: (state: DesktopLearnOverlayState) => DesktopLearnOverlayState) {
  commit(update(useOverlayStore.getState().state));
}

let savedPreferences = desktopLearnOverlayPreferencesOf(useOverlayStore.getState().state);
let tutorPositionSaveTimer: ReturnType<typeof setTimeout> | undefined;

function savePreferences() {
  clearTimeout(tutorPositionSaveTimer);
  tutorPositionSaveTimer = undefined;
  const preferences = desktopLearnOverlayPreferencesOf(useOverlayStore.getState().state);
  if (desktopLearnOverlayPreferencesEqual(preferences, savedPreferences)) return;
  savedPreferences = preferences;
  writeLocalStorageValue(
    PREFERENCES_STORAGE_KEY,
    preferences,
    DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
    DesktopLearnOverlayPreferences,
  );
}

function patchPreferences(update: (state: DesktopLearnOverlayState) => DesktopLearnOverlayState) {
  patch(update);
  savePreferences();
}

function withPreferences(
  state: DesktopLearnOverlayState,
  preferences: Partial<DesktopLearnOverlayPreferences>,
): DesktopLearnOverlayState {
  return {
    ...state,
    ...sanitizeDesktopLearnOverlayPreferences({
      ...desktopLearnOverlayPreferencesOf(state),
      ...preferences,
    }),
  };
}

// The browser has no work area to snap to; the page's width stands in for it.
const CENTER_SNAP_PX = 16;
function snapToCenter(xFraction: number | null): number | null {
  if (xFraction === null || !Number.isFinite(xFraction)) return null;
  const width = typeof window === "undefined" ? 0 : window.innerWidth;
  return Math.abs(xFraction - 0.5) * width < CENTER_SNAP_PX ? null : xFraction;
}

let focusCompletionTimer: ReturnType<typeof setTimeout> | undefined;

// The desktop host finishes sessions itself; the stand-in arms one timeout per run.
function scheduleFallbackFocusCompletion() {
  clearTimeout(focusCompletionTimer);
  focusCompletionTimer = undefined;
  const { focusTimer } = useOverlayStore.getState().state;
  if (!focusTimer.running) return;
  const remainingMs = learnFocusRemainingSec(focusTimer, Date.now()) * 1000;
  focusCompletionTimer = setTimeout(() => {
    focusCompletionTimer = undefined;
    patch((state) => ({
      ...state,
      focusTimer: applyLearnFocusTimerAction(state.focusTimer, { action: "skip" }, Date.now()),
    }));
  }, remainingMs);
}

async function viaBridge(
  call: (bridge: DesktopLearnOverlayBridge) => Promise<DesktopLearnOverlayState>,
  fallback: (state: DesktopLearnOverlayState) => DesktopLearnOverlayState,
): Promise<void> {
  const bridge = readBridge();
  if (bridge) {
    commit(await call(bridge));
    return;
  }
  patch(fallback);
}

function lockFromInput(input: DesktopLearnTargetLockInput | null | undefined) {
  if (!input) return null;
  return {
    appName: input.appName,
    ...(input.windowTitleContains === undefined
      ? {}
      : { windowTitleContains: input.windowTitleContains }),
    ...(input.windowId === undefined ? {} : { windowId: input.windowId }),
    ...(input.processId === undefined ? {} : { processId: input.processId }),
    connected: true,
    lastSeenTitle: input.windowTitleContains ?? input.appName,
    ...(input.iconDataUrl === undefined ? {} : { iconDataUrl: input.iconDataUrl }),
  };
}

/** Every overlay action, sent to the desktop host when there is one and applied locally otherwise. */
export const desktopLearnOverlay = {
  startHandsOn: (input: DesktopLearnStartHandsOnInput) =>
    viaBridge(
      (bridge) => bridge.startHandsOn(input),
      (state) => ({
        ...state,
        active: true,
        presentationMode: input.presentationMode ?? state.presentationMode,
        environmentId: input.environmentId ?? null,
        projectId: input.projectId ?? null,
        workspaceRoot: input.workspaceRoot,
        courseId: input.courseId ?? null,
        activeNodeSlug: input.activeNodeSlug ?? null,
        tutorThreadId: input.tutorThreadId ?? state.tutorThreadId,
        targetLock:
          input.targetLock === undefined ? state.targetLock : lockFromInput(input.targetLock),
        notchExpanded: false,
      }),
    ),
  endHandsOn: async () => {
    await viaBridge(
      (bridge) => bridge.endHandsOn(),
      (state) => ({ ...state, active: false, notchExpanded: false, tutorMode: "closed" }),
    );
  },
  returnToApp: async () => {
    const bridge = readBridge();
    if (bridge) {
      await bridge.returnToApp();
      return;
    }
    patch((state) => ({ ...state, notchExpanded: false }));
  },
  updateNotch: async (input: DesktopLearnNotchUpdateInput) => {
    await viaBridge(
      (bridge) => bridge.updateNotch(input),
      (state) => ({
        ...withPreferences(state, {
          ...(input.theme === undefined ? {} : { notchTheme: input.theme }),
          ...(input.xFraction === undefined
            ? {}
            : { notchXFraction: snapToCenter(input.xFraction) }),
          ...(input.hoverDelayMs === undefined ? {} : { notchHoverDelayMs: input.hoverDelayMs }),
          ...(input.collapseDelayMs === undefined
            ? {}
            : { notchCollapseDelayMs: input.collapseDelayMs }),
          ...(input.expandedWidth === undefined ? {} : { notchExpandedWidth: input.expandedWidth }),
          ...(input.motionPreset === undefined ? {} : { notchMotionPreset: input.motionPreset }),
          ...(input.glassOpacity === undefined ? {} : { notchGlassOpacity: input.glassOpacity }),
          ...(input.autoMinimizeOnHandsOn === undefined
            ? {}
            : { autoMinimizeOnHandsOn: input.autoMinimizeOnHandsOn }),
        }),
        notchExpanded: input.expanded ?? state.notchExpanded,
        notchPinned: input.pinned ?? state.notchPinned,
        notchTab: input.tab ?? state.notchTab,
        railTab: input.railTab ?? state.railTab,
        activeNodeSlug:
          input.activeNodeSlug === undefined ? state.activeNodeSlug : input.activeNodeSlug,
        tutorThreadId:
          input.tutorThreadId === undefined ? state.tutorThreadId : input.tutorThreadId,
      }),
    );
    if (!readBridge()) savePreferences();
  },
  /** Moves the notch to a fraction of the display's width; `null` centers it. */
  setNotchPosition: async (xFraction: number | null) => {
    const bridge = readBridge();
    if (bridge) {
      commit(await bridge.setNotchPosition({ xFraction }));
      return;
    }
    patchPreferences((state) =>
      withPreferences(state, { notchXFraction: snapToCenter(xFraction) }),
    );
  },
  /** Lets clicks reach the notch; the rest of its transparent window passes them through. */
  setNotchInteractive: async (interactive: boolean) => {
    await readBridge()?.setNotchInteractive({ interactive });
  },
  setTutorMode: (mode: DesktopLearnTutorMode, tutorThreadId?: string | null) =>
    viaBridge(
      (bridge) =>
        bridge.setTutorMode({
          mode,
          ...(tutorThreadId === undefined ? {} : { tutorThreadId }),
        }),
      (state) => ({
        ...state,
        tutorMode: mode,
        tutorThreadId: tutorThreadId === undefined ? state.tutorThreadId : tutorThreadId,
      }),
    ),
  setTutorPosition: async (x: number, y: number) => {
    await viaBridge(
      (bridge) => bridge.setTutorPosition({ x, y }),
      (state) => ({ ...state, tutorOrbPosition: { x, y } }),
    );
    if (readBridge()) return;
    clearTimeout(tutorPositionSaveTimer);
    tutorPositionSaveTimer = setTimeout(savePreferences, TUTOR_POSITION_SAVE_DELAY_MS);
  },
  updateFocusTimer: async (input: DesktopLearnFocusTimerActionInput) => {
    await viaBridge(
      (bridge) => bridge.updateFocusTimer(input),
      (state) => ({
        ...state,
        focusTimer: applyLearnFocusTimerAction(state.focusTimer, input, Date.now()),
      }),
    );
    if (!readBridge()) scheduleFallbackFocusCompletion();
  },
  listTargetWindows: async (): Promise<readonly DesktopLearnTargetWindow[]> => {
    const bridge = readBridge();
    if (bridge) return bridge.listTargetWindows();
    return SIMULATED_TARGET_APPS.map((appName) => ({
      id: `browser-preview:${appName}`,
      appName,
      title: appName,
      platform: "windows" as const,
    }));
  },
  setTargetLock: (input: DesktopLearnTargetLockInput | null) =>
    viaBridge(
      (bridge) => bridge.setTargetLock(input),
      (state) => ({ ...state, targetLock: lockFromInput(input) }),
    ),
  captureTargetContext: async (): Promise<DesktopLearnCaptureTargetResult> => {
    const bridge = readBridge();
    if (bridge) return bridge.captureTargetContext();
    const lock = useOverlayStore.getState().state.targetLock;
    return {
      captured: false,
      ...(lock ? { appName: lock.appName } : {}),
      error: m(msg("Screen capture needs the T3 Code desktop app.")),
    };
  },
  dockHuddleRail: (target?: DesktopLearnTargetLockInput | null) =>
    viaBridge(
      (bridge) => bridge.dockHuddleRail(target),
      (state) => ({
        ...state,
        presentationMode: "huddle-rail",
        railDocked: true,
        targetLock: target === undefined ? state.targetLock : lockFromInput(target),
      }),
    ),
  restoreHuddleRail: () =>
    viaBridge(
      (bridge) => bridge.restoreHuddleRail(),
      (state) => ({ ...state, railDocked: false }),
    ),
  /** Switches between the notch and the rail; only the browser preview offers it. */
  setPresentationMode: (presentationMode: DesktopLearnOverlayState["presentationMode"]) => {
    patch((state) => ({ ...state, presentationMode }));
  },
  /** The browser preview's keyboard shortcuts arrive through the same listeners as the host's. */
  dispatchShortcut: (action: DesktopLearnShortcutAction) => {
    for (const listener of shortcutListeners) listener(action);
  },
};

export function subscribeDesktopLearnShortcuts(
  listener: (action: DesktopLearnShortcutAction) => void,
): () => void {
  shortcutListeners.add(listener);
  const unsubscribeBridge = readBridge()?.onShortcutAction(listener);
  return () => {
    shortcutListeners.delete(listener);
    unsubscribeBridge?.();
  };
}

let bridgeSubscribers = 0;
let unsubscribeBridgeState: (() => void) | undefined;

function retainBridgeState(): () => void {
  const bridge = readBridge();
  if (!bridge) return () => {};
  bridgeSubscribers += 1;
  if (bridgeSubscribers === 1) {
    unsubscribeBridgeState = bridge.onStateChange(commit);
    void bridge.getState().then(commit);
  }
  return () => {
    bridgeSubscribers -= 1;
    if (bridgeSubscribers === 0) {
      unsubscribeBridgeState?.();
      unsubscribeBridgeState = undefined;
    }
  };
}

/** The overlay as the desktop host reports it, or the browser preview's own copy. */
export function useDesktopLearnOverlayState(): DesktopLearnOverlayState {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the desktop host's overlay state over IPC
  useEffect(() => retainBridgeState(), []);
  return useOverlayStore((store) => store.state);
}
