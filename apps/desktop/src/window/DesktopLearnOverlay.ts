// @effect-diagnostics nodeBuiltinImport:off -- Hyprland split docking invokes hyprctl through Node child_process.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

import {
  desktopLearnOverlayPreferencesEqual,
  desktopLearnOverlayPreferencesOf,
  isNumericLearnTargetWindowId,
  learnTargetAppNamesMatch,
  resolveDesktopLearnShortcuts,
  showsLearnObservationChrome,
} from "@t3tools/contracts";
import type {
  DesktopLearnCaptureTargetResult,
  DesktopLearnDiscoverAppsInput,
  DesktopLearnFocusTimerActionInput,
  DesktopLearnNotchInteractiveInput,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchShapeInput,
  DesktopLearnNotchUpdateInput,
  DesktopLearnObservationAskReason,
  DesktopLearnObservationDecision,
  DesktopLearnOpenLessonRequest,
  DesktopLearnOverlayEvent,
  DesktopLearnOverlayState,
  DesktopLearnQuickHelp,
  DesktopLearnRequestObservationSnapshotInput,
  DesktopLearnRequestObservationSnapshotResult,
  DesktopLearnResolveObservationRequestInput,
  DesktopLearnReturnToAppInput,
  DesktopLearnShortcutAction,
  DesktopLearnShortcutOverrides,
  DesktopLearnShowBeaconInput,
  DesktopLearnShowBeaconResult,
  DesktopLearnSnapRegionInput,
  DesktopLearnSnapToTutorInput,
  DesktopLearnStartHandsOnInput,
  DesktopLearnTargetLock,
  DesktopLearnTargetLockInput,
  DesktopLearnTargetWindow,
  DesktopLearnTutorModeInput,
  DesktopLearnTutorPositionInput,
  LearnDiscoveredApp,
  SnapShotSource,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import { getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { loadWindowsForegroundApi } from "../electron/WindowsForeground.ts";
import {
  isExclusiveFullscreenNotificationState,
  isFullscreenNotificationState,
  loadWindowsLearnWindowStateApi,
  type WindowsLearnWindowStateApi,
} from "../electron/WindowsLearnWindowState.ts";
import {
  LEARN_OVERLAY_EVENT_CHANNEL,
  LEARN_OVERLAY_OPEN_LESSON_CHANNEL,
  LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL,
  LEARN_OVERLAY_STATE_CHANGED_CHANNEL,
} from "../ipc/channels.ts";
import { createLearnAppDiscoverySessionCache } from "../learn/learnAppDiscovery.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import { activeWindow } from "../snapShot/ActiveWindow.ts";
import {
  CAPTURE_MAX_EDGE,
  captureTargetContext as runCaptureTargetContext,
  checkTargetLockConnected,
  encodeLearnCaptureImage,
  isGrantEligibleTargetWindow,
  listTargetWindows as runListTargetWindows,
  matchTargetWindow,
  resolveStartTargetLock,
} from "../snapShot/learnTargetLock.ts";
import { captureMacRegionSnapshot } from "../snapShot/MacSnapShot.ts";
import { makeRegionSnapShotPool } from "../snapShot/RegionSnapShot.ts";
import { boundedSnapShotString } from "../snapShot/snapShot.ts";
import { makeSnapShotAccessibilityProcessPool } from "../snapShot/SnapShotAccessibilityProcess.ts";
import { makeLearnBeacon } from "./learnBeacon.ts";
import { makeLearnCaptureShield } from "./learnCaptureShield.ts";
import { pickLearnDesktopRegion } from "./learnRegionPicker.ts";
import {
  evaluateObservationGrant,
  normalizeTitleKey,
  type LearnObservationGrant,
  type LearnObservationSurface,
  type LiveObservationTarget,
} from "./learnObservationGrant.ts";
import {
  applyLearnOverlayPreferences,
  clearObservationState,
  LEARN_RAIL_DEFAULT_WIDTH_PX,
  LEARN_RAIL_MIN_WIDTH_PX,
  clampRailWidth,
  computeNotchLayout,
  computeNotchShapeRects,
  computeSplitLayoutBounds,
  computeTutorBounds,
  createInitialDesktopLearnOverlayState,
  endHandsOnState,
  learnRectsEqual,
  learnTargetHugsTop,
  resolveBeaconRect,
  resolveNotchPresence,
  setNotchPresenceState,
  setObservationGrantState,
  setPendingObservationRequestState,
  type LearnFullscreenOwner,
  normalizeLearnShapeRects,
  resolveLiveFocusTimerState,
  selectLearnWorkArea,
  setNotchPositionState,
  setAwayState,
  setQuickHelpState,
  setRailDockedState,
  setSnapGestureState,
  setTargetLockState,
  setTutorModeState,
  setTutorPositionState,
  startHandsOnKeepsObservation,
  startHandsOnState,
  updateFocusTimerState,
  updateNotchState,
  wantsLearnSnapGesture,
  type LearnRect,
} from "./learnOverlayMachine.ts";

const ACCELERATOR_KEY_TOKENS: Readonly<Record<string, string>> = {
  mod: "CommandOrControl",
  cmd: "Command",
  meta: "Command",
  ctrl: "Control",
  control: "Control",
  alt: "Alt",
  option: "Alt",
  shift: "Shift",
  space: "Space",
  esc: "Escape",
  escape: "Escape",
  enter: "Return",
  return: "Return",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "Up",
  up: "Up",
  arrowdown: "Down",
  down: "Down",
  arrowleft: "Left",
  left: "Left",
  arrowright: "Right",
  right: "Right",
};

/** Turns a keybinding chord such as `mod+shift+l` into an Electron accelerator. */
export function toElectronAccelerator(chord: string): string {
  return chord
    .split("+")
    .map((token) => {
      const part = token.trim().toLowerCase();
      const mapped = ACCELERATOR_KEY_TOKENS[part];
      if (mapped !== undefined) return mapped;
      if (/^f\d{1,2}$/.test(part) || part.length === 1) return part.toUpperCase();
      return part.slice(0, 1).toUpperCase() + part.slice(1);
    })
    .join("+");
}

/** Resolves each Learn shortcut action to its Electron accelerator, or `null` when unbound. */
export function resolveLearnOverlayAccelerators(
  overrides?: DesktopLearnShortcutOverrides | null,
): Record<DesktopLearnShortcutAction, string | null> {
  const chords = resolveDesktopLearnShortcuts(overrides);
  return {
    "toggle-hands-on":
      chords["toggle-hands-on"] === null ? null : toElectronAccelerator(chords["toggle-hands-on"]),
    check: chords.check === null ? null : toElectronAccelerator(chords.check),
    hint: chords.hint === null ? null : toElectronAccelerator(chords.hint),
    "toggle-tutor":
      chords["toggle-tutor"] === null ? null : toElectronAccelerator(chords["toggle-tutor"]),
    snap: chords.snap === null ? null : toElectronAccelerator(chords.snap),
  };
}

export const LEARN_OVERLAY_SHORTCUTS = resolveLearnOverlayAccelerators(undefined);

const LEARN_RAIL_WINDOW_TITLE = "t3-learn-pane";
// Dragging the orb reports a position every frame; the settings file is written once it rests.
const TUTOR_POSITION_SAVE_DEBOUNCE = Duration.millis(300);
const HYPRLAND_ADDRESS_PATTERN = /^0x[0-9a-f]+$/i;

type LearnSurface = "notch" | "tutor" | "rail";

const LEARN_SURFACE_ROUTES: Record<LearnSurface, string> = {
  notch: "/learn-notch",
  tutor: "/learn-tutor-orb",
  rail: "/learn-rail",
};

type RailRestoreSnapshot =
  | {
      readonly mode: "hyprland";
      readonly railAddress: string;
      readonly previousRailWidth: number;
      readonly companionAddress: string | null;
      readonly companionOriginalWorkspaceId: number | null;
      readonly wasCompanionMoved: boolean;
    }
  | {
      readonly mode: "bounds";
      readonly bounds: LearnRect;
      readonly wasMaximized: boolean;
    };

interface HyprlandClientEntry {
  readonly address: string;
  readonly pid: number;
  readonly title: string;
  readonly className: string;
  readonly workspaceId: number;
  readonly x: number;
  readonly width: number;
  readonly floating: boolean;
  readonly mapped: boolean;
  readonly hidden: boolean;
}

type DesktopLearnOverlayRuntimeServices =
  | DesktopEnvironment.DesktopEnvironment
  | DesktopState.DesktopState
  | ElectronShell.ElectronShell
  | ElectronWindow.ElectronWindow;

export class DesktopLearnOverlay extends Context.Service<
  DesktopLearnOverlay,
  {
    readonly getState: Effect.Effect<DesktopLearnOverlayState>;
    /** Applies the preferences saved in the desktop settings file once it has been read. */
    readonly hydratePreferences: Effect.Effect<DesktopLearnOverlayState>;
    /** Applies updated Learn shortcut bindings, reconciling live registrations if a session runs. */
    readonly configureShortcuts: (overrides: DesktopLearnShortcutOverrides) => Effect.Effect<void>;
    /** Syncs the persisted "Hide from recordings" toggle onto the ref-counted capture shield. */
    readonly configureHideFromRecordings: (hide: boolean) => Effect.Effect<void>;
    readonly startHandsOn: (
      input: DesktopLearnStartHandsOnInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly endHandsOn: Effect.Effect<DesktopLearnOverlayState>;
    readonly returnToApp: (input?: DesktopLearnReturnToAppInput) => Effect.Effect<void>;
    readonly updateNotch: (
      input: DesktopLearnNotchUpdateInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly setNotchPosition: (
      input: DesktopLearnNotchPositionInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly setNotchInteractive: (input: DesktopLearnNotchInteractiveInput) => Effect.Effect<void>;
    readonly setNotchShape: (input: DesktopLearnNotchShapeInput) => Effect.Effect<void>;
    readonly setTutorMode: (
      input: DesktopLearnTutorModeInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly setTutorPosition: (
      input: DesktopLearnTutorPositionInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly updateFocusTimer: (
      input: DesktopLearnFocusTimerActionInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly listTargetWindows: Effect.Effect<readonly DesktopLearnTargetWindow[]>;
    /** Discovers known learnable apps installed or currently open on this machine, on demand only. */
    readonly discoverApps: (
      input?: DesktopLearnDiscoverAppsInput,
    ) => Effect.Effect<readonly LearnDiscoveredApp[]>;
    readonly setTargetLock: (
      input: DesktopLearnTargetLockInput | null,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    /** Quick Help for a step of the running session; null returns to Mastery. */
    readonly setQuickHelp: (
      input: DesktopLearnQuickHelp | null,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly captureTargetContext: Effect.Effect<DesktopLearnCaptureTargetResult>;
    /** Evaluates the in-memory observation grant (prompting if needed) and captures once. */
    readonly requestObservationSnapshot: (
      input: DesktopLearnRequestObservationSnapshotInput,
    ) => Effect.Effect<DesktopLearnRequestObservationSnapshotResult>;
    /** Settles a pending observation consent prompt with the learner's decision. */
    readonly resolveObservationRequest: (
      input: DesktopLearnResolveObservationRequestInput,
    ) => Effect.Effect<void>;
    /** Immediately revokes any active in-memory session observation grant and pending prompt. */
    readonly revokeObservationGrant: Effect.Effect<DesktopLearnOverlayState>;
    /**
     * Captures the target while it is still in front, then opens the tutor and sends it a
     * `learn-snap`. The capture waits for `takeSnap` in case the tutor mounts after the event.
     */
    readonly snapToTutor: (
      input?: DesktopLearnSnapToTutorInput,
    ) => Effect.Effect<DesktopLearnCaptureTargetResult>;
    /**
     * Captures a selected desktop region while shielding Learn overlay windows, encodes it with
     * the battery/AC edge cap, and routes it into the tutor draft as a `learn-snap`.
     */
    readonly snapRegion: (
      input?: DesktopLearnSnapRegionInput,
    ) => Effect.Effect<DesktopLearnCaptureTargetResult>;
    /** The Snap the tutor has not taken yet, handed out once. */
    readonly takeSnap: Effect.Effect<DesktopLearnCaptureTargetResult | null>;
    /** Flashes a ring around a `learn-look` box on the target window where it is right now. */
    readonly showBeacon: (
      input: DesktopLearnShowBeaconInput,
    ) => Effect.Effect<DesktopLearnShowBeaconResult>;
    readonly dockHuddleRail: (
      target?: DesktopLearnTargetLockInput | null,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly restoreHuddleRail: Effect.Effect<DesktopLearnOverlayState>;
    readonly shutdown: Effect.Effect<void>;
  }
>()("@t3tools/desktop/window/DesktopLearnOverlay") {}

const { logWarning: logLearnWarning } = makeComponentLogger("desktop-learn-overlay");

function isSameOriginUrl(applicationUrl: string, navigationUrl: string): boolean {
  try {
    const app = new URL(applicationUrl);
    const nav = new URL(navigationUrl);
    return app.host !== "" && nav.protocol === app.protocol && nav.host === app.host;
  } catch {
    return false;
  }
}

/** The hash route a URL renders, without its query; null when the URL does not parse. */
function hashRouteOf(url: string): string | null {
  try {
    return new URL(url).hash.replace(/^#/, "").split("?")[0] ?? "";
  } catch {
    return null;
  }
}

function setWindowBoundsSafe(window: Electron.BrowserWindow, bounds: LearnRect): void {
  if (window.isDestroyed()) return;
  const current = window.getBounds();
  if (
    current.x === bounds.x &&
    current.y === bounds.y &&
    current.width === bounds.width &&
    current.height === bounds.height
  ) {
    return;
  }
  const sizeChanged = current.width !== bounds.width || current.height !== bounds.height;
  const wasResizable =
    sizeChanged && typeof window.isResizable === "function" ? window.isResizable() : true;
  if (sizeChanged && !wasResizable && typeof window.setResizable === "function") {
    window.setResizable(true);
  }
  window.setBounds(bounds, false);
  if (sizeChanged && !wasResizable && typeof window.setResizable === "function") {
    window.setResizable(false);
  }
}

function parseHyprlandClientsRaw(rawJson: string): readonly HyprlandClientEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const entries: HyprlandClientEntry[] = [];
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const address = typeof record.address === "string" ? record.address.trim() : "";
    if (!HYPRLAND_ADDRESS_PATTERN.test(address)) continue;
    const workspace =
      typeof record.workspace === "object" && record.workspace !== null
        ? (record.workspace as Record<string, unknown>)
        : null;
    const at = Array.isArray(record.at) ? record.at : [0, 0];
    const size = Array.isArray(record.size) ? record.size : [0, 0];
    entries.push({
      address,
      pid: typeof record.pid === "number" ? record.pid : -1,
      title: typeof record.title === "string" ? record.title : "",
      className: typeof record.class === "string" ? record.class : "",
      workspaceId: typeof workspace?.id === "number" ? workspace.id : -1,
      x: typeof at[0] === "number" ? at[0] : 0,
      width: typeof size[0] === "number" ? size[0] : 0,
      floating: record.floating === true,
      mapped: record.mapped !== false,
      hidden: record.hidden === true,
    });
  }
  return entries;
}

/** What the shell and the locked window look like right now, read once per evaluation. */
export interface LearnTargetProbe {
  readonly notificationState: number | null;
  readonly fullscreenOwner: LearnFullscreenOwner;
  /** The locked window's visible frame in physical pixels; null when it is not open. */
  readonly target: {
    readonly handle: bigint;
    readonly rect: LearnRect;
    readonly minimized: boolean;
  } | null;
}

function windowHandleOf(windowId: string | undefined): bigint | null {
  return windowId !== undefined &&
    windowId.startsWith("hwnd:") &&
    isNumericLearnTargetWindowId(windowId)
    ? BigInt(windowId.slice("hwnd:".length))
    : null;
}

function fullscreenOwnerOf(
  api: WindowsLearnWindowStateApi,
  lock: DesktopLearnTargetLock | null,
  targetHandle: bigint | null,
  notificationState: number | null,
  selfProcessId: number,
): LearnFullscreenOwner {
  if (!isFullscreenNotificationState(notificationState)) return "none";
  const foreground = api.getForegroundWindow();
  if (foreground === 0n) return "other";
  if (targetHandle !== null && foreground === targetHandle) return "target";
  const { processId } = api.getWindowThreadAndProcessId(foreground);
  // T3 Code's own full-screen window is where the learner reads the lesson, not a reason to hide.
  if (processId === selfProcessId) return "none";
  if (lock === null) return "other";
  if (lock.processId !== undefined) return lock.processId === processId ? "target" : "other";
  if (lock.windowId !== undefined) return "other";
  const image = NodePath.win32.basename(api.getProcessImagePath(processId));
  return image !== "" && learnTargetAppNamesMatch(lock.appName, image) ? "target" : "other";
}

/** Reads the shell's full-screen state and the locked window's frame, on demand only. */
function probeLearnTarget(
  api: WindowsLearnWindowStateApi,
  lock: DesktopLearnTargetLock | null,
  handle: bigint | null,
  selfProcessId: number,
): LearnTargetProbe {
  const notificationState = api.queryUserNotificationState();
  const live = handle !== null && api.isWindow(handle) ? handle : null;
  const rect = live === null ? undefined : api.getWindowFrameBounds(live);
  return {
    notificationState,
    fullscreenOwner: fullscreenOwnerOf(api, lock, live, notificationState, selfProcessId),
    target:
      live === null || rect === undefined
        ? null
        : { handle: live, rect, minimized: api.isWindowMinimized(live) },
  };
}

function execHyprctl(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Effect.Effect<string | null> {
  return Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        NodeChildProcess.execFile(
          "hyprctl",
          [...args],
          { timeout: 2_500, maxBuffer: 1024 * 1024, env },
          (error, stdout) => {
            if (error) {
              reject(error);
              return;
            }
            resolve(stdout);
          },
        );
      }),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));
}

/** On-demand OS observation probe result used by the identity-bound grant evaluator. */
export interface DesktopLearnObservationProbeResult {
  readonly liveTarget: LiveObservationTarget | null;
  readonly foregroundWindowId: string | null;
  readonly minimized: boolean;
  readonly foregroundKnown: boolean;
  readonly surface?: LearnObservationSurface;
}

/** Optional hooks for testing `DesktopLearnOverlay` without live OS window handles. */
export interface DesktopLearnOverlayOptions {
  readonly probeObservation?: (
    lock: DesktopLearnTargetLock,
  ) => Effect.Effect<DesktopLearnObservationProbeResult>;
}

const OBSERVATION_CONSENT_TIMEOUT = Duration.seconds(60);

/** A lock naming exactly the probed window, so a capture cannot re-match a sibling by app name. */
function pinnedLockOf(target: LiveObservationTarget): DesktopLearnTargetLock {
  return {
    appName: target.appName,
    windowId: target.windowId,
    ...(target.processId === undefined ? {} : { processId: target.processId }),
    connected: true,
    lastSeenTitle: target.title,
  };
}

/** Whether a re-probe still shows the very window and document the learner approved. */
function isSameLiveTarget(
  approved: LiveObservationTarget,
  current: LiveObservationTarget | null,
): current is LiveObservationTarget {
  return (
    current !== null &&
    current.windowId === approved.windowId &&
    (current.processId ?? undefined) === (approved.processId ?? undefined) &&
    learnTargetAppNamesMatch(approved.appName, current.appName) &&
    normalizeTitleKey(current.title) === normalizeTitleKey(approved.title)
  );
}

/** Extracts the OS window identifier (`hwnd:<n>` or `cgwin:<n>`) of an overlay BrowserWindow. */
export function nativeLearnOverlayWindowId(
  window: Electron.BrowserWindow,
  platform: NodeJS.Platform,
): string | null {
  if (window.isDestroyed()) return null;
  if (platform === "win32") {
    if (typeof window.getNativeWindowHandle !== "function") return null;
    try {
      const handleBuffer = window.getNativeWindowHandle();
      if (handleBuffer.length === 8) return `hwnd:${handleBuffer.readBigUInt64LE().toString()}`;
      if (handleBuffer.length === 4)
        return `hwnd:${BigInt(handleBuffer.readUInt32LE()).toString()}`;
    } catch {
      return null;
    }
    return null;
  }
  if (platform === "darwin") {
    if (typeof window.getMediaSourceId !== "function") return null;
    try {
      const match = /^window:(\d+):/.exec(window.getMediaSourceId());
      return match ? `cgwin:${match[1]}` : null;
    } catch {
      return null;
    }
  }
  return null;
}

const makeWithOptions = Effect.fn("DesktopLearnOverlay.make")(function* (
  options?: DesktopLearnOverlayOptions,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopState = yield* DesktopState.DesktopState;
  const electronShell = yield* ElectronShell.ElectronShell;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const hostEnv = yield* HostProcess.Environment;
  const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const layerScope = yield* Effect.scope;
  const context = yield* Effect.context<DesktopLearnOverlayRuntimeServices>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);
  const runSync = Effect.runSyncWith(context);

  const stateRef = yield* Ref.make<DesktopLearnOverlayState>(
    createInitialDesktopLearnOverlayState(
      environment.platform,
      (yield* appSettings.get).learnOverlay,
    ),
  );
  const notchWindowRef = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
  const tutorWindowRef = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
  const railWindowRef = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
  const railRestoreRef = yield* Ref.make<RailRestoreSnapshot | null>(null);
  const pendingSnapRef = yield* Ref.make<DesktopLearnCaptureTargetResult | null>(null);
  const mutex = yield* Semaphore.make(1);

  const readyWindows = new WeakSet<Electron.BrowserWindow>();
  const liveSurfaceWindows = new Map<LearnSurface, Electron.BrowserWindow>();
  const registeredAccelerators = new Map<string, DesktopLearnShortcutAction>();
  const initialClientSettings = Option.getOrUndefined(
    Option.flatten(yield* clientSettings.get.pipe(Effect.option)),
  );
  let shortcutOverrides: DesktopLearnShortcutOverrides =
    initialClientSettings?.learnShortcuts ?? {};
  let shortcutsConfiguredExplicitly = false;
  let hideFromRecordingsConfiguredExplicitly = false;
  let holdsSnapGesture = false;
  // Bumped on each session start, so a snap captured in an earlier session never lands in it.
  let handsOnSession = 0;
  let regionSnapSequence = 0;
  // One picker at a time; ending the session or the app closes it.
  let regionPick: AbortController | null = null;
  let notchInteractive = false;
  let lastAppliedNotchShape: readonly LearnRect[] | null = null;
  let preferencesSaveVersion = 0;
  let preferencesSavePending = false;
  // Identity-bound observation grant lives strictly in main-process memory; never persisted or logged.
  let observationGrant: LearnObservationGrant | null = null;
  let pendingObservation: {
    readonly requestId: string;
    readonly deferred: Deferred.Deferred<DesktopLearnObservationDecision | "unavailable">;
  } | null = null;

  const revokeObservationInMemory = Effect.fnUntraced(function* () {
    observationGrant = null;
    const waiter = pendingObservation;
    pendingObservation = null;
    if (waiter !== null) {
      yield* Deferred.succeed(waiter.deferred, "unavailable");
    }
  });

  // Linux without Hyprland cannot list windows, so a scan there would disconnect every lock.
  const canScanTargetWindows =
    environment.platform === "win32" || environment.platform === "darwin";
  const isHyprland =
    environment.platform === "linux" && Boolean(hostEnv.HYPRLAND_INSTANCE_SIGNATURE?.trim());
  const alwaysOnTopLevel: "screen-saver" | "floating" =
    environment.platform === "win32" ? "screen-saver" : "floating";
  const accessibilityWorkerPath = NodePath.join(
    environment.dirname,
    "snapShot",
    "SnapShotAccessibilityWorker.cjs",
  );
  const regionWorkerPath = NodePath.join(
    environment.dirname,
    "snapShot",
    "RegionSnapShotWorker.cjs",
  );
  // Warm only during Hands-On so Check reads accessibility without a cold start, and nothing idles.
  const accessibilityPool = makeSnapShotAccessibilityProcessPool(accessibilityWorkerPath);
  const regionSnapShotPool = makeRegionSnapShotPool(regionWorkerPath);
  const appDiscoveryCache = createLearnAppDiscoverySessionCache({
    platform: environment.platform,
    listTargetWindows: () =>
      runPromise(runListTargetWindows({ platform: environment.platform, env: hostEnv })),
  });
  const captureShield = makeLearnCaptureShield({
    platform: environment.platform,
    getWindows: () => [...liveSurfaceWindows.values()].filter((win) => !win.isDestroyed()),
    ...(environment.platform === "win32"
      ? { flushDwm: (options) => regionSnapShotPool.flushDwm(options) }
      : {}),
  });
  if (initialClientSettings?.learnHideFromRecordings === true) {
    yield* Effect.promise(() => captureShield.acquire("user-hide-from-recordings"));
  }
  const beacon = makeLearnBeacon({
    createWindow: (options) =>
      Option.getOrNull(
        runSync(
          Effect.option(electronWindow.create(options, { auxiliary: true, transparent: true })),
        ),
      ),
    onError: (message) => runFork(logLearnWarning("failed to load learn beacon", { message })),
  });
  // What the last probe saw; hovering re-resolves presence from it without asking the shell again.
  let presenceEnvironment: {
    readonly fullscreenOwner: LearnFullscreenOwner;
    readonly targetHugsTop: boolean;
  } = { fullscreenOwner: "none", targetHugsTop: false };

  const getSurfaceRef = (surface: LearnSurface) => {
    switch (surface) {
      case "notch":
        return notchWindowRef;
      case "tutor":
        return tutorWindowRef;
      case "rail":
        return railWindowRef;
    }
  };

  const liveWindow = (surface: LearnSurface) =>
    Ref.get(getSurfaceRef(surface)).pipe(
      Effect.map((win) =>
        Option.isSome(win) && !win.value.isDestroyed()
          ? win
          : Option.none<Electron.BrowserWindow>(),
      ),
    );

  const withLiveTimer = Effect.fnUntraced(function* (state: DesktopLearnOverlayState) {
    const nowMs = yield* Clock.currentTimeMillis;
    const focusTimer = resolveLiveFocusTimerState(state.focusTimer, nowMs);
    if (focusTimer === state.focusTimer) return state;
    const next: DesktopLearnOverlayState = { ...state, focusTimer };
    yield* Ref.set(stateRef, next);
    return next;
  });

  const resolveWorkArea = Effect.gen(function* () {
    const main = yield* electronWindow.main;
    const anchorBounds =
      Option.isSome(main) && !main.value.isDestroyed()
        ? typeof main.value.isMinimized === "function" &&
          main.value.isMinimized() &&
          typeof main.value.getNormalBounds === "function"
          ? main.value.getNormalBounds()
          : main.value.getBounds()
        : null;
    return yield* Effect.sync(() => {
      try {
        const displays = Electron.screen.getAllDisplays().map((display) => display.workArea);
        const primaryWorkArea = Electron.screen.getPrimaryDisplay().workArea;
        return selectLearnWorkArea({ displays, primaryWorkArea, anchorBounds });
      } catch {
        return selectLearnWorkArea({ displays: [], primaryWorkArea: null, anchorBounds });
      }
    });
  });

  // Untraced helper shared across state mutations to avoid per-broadcast spans.
  const broadcastToWindows = Effect.fnUntraced(function* (channel: string, payload: unknown) {
    const targets = [
      yield* electronWindow.main,
      yield* liveWindow("notch"),
      yield* liveWindow("tutor"),
      yield* liveWindow("rail"),
    ];
    for (const target of targets) {
      if (Option.isNone(target) || target.value.isDestroyed()) continue;
      target.value.webContents.send(channel, payload);
    }
  });

  const broadcastState = (state: DesktopLearnOverlayState) =>
    broadcastToWindows(LEARN_OVERLAY_STATE_CHANGED_CHANNEL, state);

  const broadcastShortcutAction = (action: DesktopLearnShortcutAction) =>
    broadcastToWindows(LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL, action);

  const probeTarget = Effect.fnUntraced(function* (
    lock: DesktopLearnTargetLock | null,
    options: { readonly scan: boolean },
  ) {
    if (environment.platform !== "win32") return null;
    const api = yield* Effect.tryPromise({
      try: () => loadWindowsLearnWindowStateApi(),
      catch: () => null,
    }).pipe(Effect.option);
    if (Option.isNone(api)) return null;
    let handle = windowHandleOf(lock?.windowId);
    // Only a beacon may scan for a lock by app name; presence never enumerates windows.
    if (handle === null && options.scan && lock !== null) {
      const windows = yield* runListTargetWindows({ platform: environment.platform, env: hostEnv });
      handle = windowHandleOf(windows.find((window) => matchTargetWindow(lock, window))?.id);
    }
    return yield* Effect.sync(() => {
      try {
        return probeLearnTarget(api.value, lock, handle, NodeProcess.pid);
      } catch {
        return null;
      }
    });
  });

  const resolvePresence = (state: DesktopLearnOverlayState): DesktopLearnOverlayState =>
    setNotchPresenceState(
      state,
      !state.active || state.presentationMode !== "notch"
        ? "shown"
        : resolveNotchPresence({
            away: state.away,
            ...presenceEnvironment,
            hasActiveStep: state.activeNodeSlug !== null,
            // An open notch, a lost target, or a consent prompt must be seen even when aside.
            hasUrgentNotice:
              state.notchExpanded ||
              state.notchPinned ||
              state.targetLock?.connected === false ||
              state.pendingObservationRequest != null,
            hovered: notchInteractive,
            userAside: state.notchAside === true,
          }),
    );

  /** Re-resolves the notch's presence; `probe` first re-reads the shell and the target window. */
  const refreshPresence = Effect.fnUntraced(function* (
    state: DesktopLearnOverlayState,
    options: { readonly probe: boolean },
  ) {
    if (options.probe && state.active && state.presentationMode === "notch") {
      const probe = yield* probeTarget(state.targetLock, { scan: false });
      let targetHugsTop = false;
      if (probe?.target != null && !probe.target.minimized) {
        const physical = probe.target.rect;
        const workArea = yield* resolveWorkArea;
        targetHugsTop = yield* Effect.sync(() => {
          try {
            return learnTargetHugsTop(
              Electron.screen.screenToDipRect(null, physical),
              computeNotchLayout(state, workArea).bounds,
              workArea,
            );
          } catch {
            return false;
          }
        });
      }
      presenceEnvironment = {
        fullscreenOwner: probe?.fullscreenOwner ?? "none",
        targetHugsTop,
      };
    }
    return resolvePresence(state);
  });

  // Learn holds the SnapShot gesture only while its tutor is on screen, so nothing listens at rest.
  const syncSnapGesture = Effect.fnUntraced(function* (state: DesktopLearnOverlayState) {
    if (!wantsLearnSnapGesture(state)) {
      if (holdsSnapGesture) {
        holdsSnapGesture = false;
        yield* snapShot.setGestureHandler(null);
      }
      return setSnapGestureState(state, null);
    }
    if (holdsSnapGesture && state.snapGesture !== undefined) return state;
    holdsSnapGesture = true;
    const status = yield* snapShot.setGestureHandler(() => runFork(snapToTutor()));
    return setSnapGestureState(state, status);
  });

  const assertAlwaysOnTop = (window: Electron.BrowserWindow) => {
    if (window.isDestroyed()) return;
    if (typeof window.setAlwaysOnTop === "function") {
      window.setAlwaysOnTop(true, alwaysOnTopLevel);
    }
    if (typeof window.moveTop === "function") {
      window.moveTop();
    }
  };

  const applyNotchShape = (window: Electron.BrowserWindow, rects: readonly LearnRect[]) => {
    if (window.isDestroyed() || typeof window.setShape !== "function" || rects.length === 0) {
      return;
    }
    if (lastAppliedNotchShape !== null && learnRectsEqual(lastAppliedNotchShape, rects)) {
      return;
    }
    lastAppliedNotchShape = rects;
    try {
      window.setShape(rects.map((rect) => ({ ...rect })));
    } catch (error) {
      runFork(
        logLearnWarning("failed to apply learn notch window shape", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  const savePreferences = Effect.suspend(() => {
    preferencesSaveVersion += 1;
    preferencesSavePending = false;
    return Ref.get(stateRef).pipe(
      Effect.flatMap((state) =>
        appSettings.setLearnOverlayPreferences(desktopLearnOverlayPreferencesOf(state)),
      ),
      Effect.catch((error) =>
        logLearnWarning("failed to save learn overlay preferences", { message: error.message }),
      ),
      Effect.asVoid,
    );
  });

  const savePreferencesIfChanged = (
    current: DesktopLearnOverlayState,
    next: DesktopLearnOverlayState,
  ) =>
    desktopLearnOverlayPreferencesEqual(
      desktopLearnOverlayPreferencesOf(current),
      desktopLearnOverlayPreferencesOf(next),
    )
      ? Effect.void
      : savePreferences;

  const savePreferencesSoon = Effect.suspend(() => {
    preferencesSaveVersion += 1;
    preferencesSavePending = true;
    const version = preferencesSaveVersion;
    return Effect.forkIn(
      Effect.sleep(TUTOR_POSITION_SAVE_DEBOUNCE).pipe(
        Effect.andThen(
          Effect.suspend(() =>
            version === preferencesSaveVersion ? savePreferences : Effect.void,
          ),
        ),
      ),
      layerScope,
    ).pipe(Effect.asVoid);
  });

  const reshapeNotch = (
    window: Electron.BrowserWindow,
    state: DesktopLearnOverlayState,
    workArea: LearnRect,
  ) => {
    // Only a window the renderer already shaped needs its shape to follow the new width.
    if (lastAppliedNotchShape === null) return;
    const layout = computeNotchLayout(state, workArea);
    applyNotchShape(window, computeNotchShapeRects(state, layout.bounds, layout.anchorX));
  };

  const hideSurface = Effect.fnUntraced(function* (surface: LearnSurface) {
    if (surface === "notch") {
      notchInteractive = false;
      lastAppliedNotchShape = null;
    }
    const win = yield* liveWindow(surface);
    if (Option.isNone(win) || win.value.isDestroyed()) return;
    if (surface === "notch") {
      win.value.setIgnoreMouseEvents?.(true, { forward: true });
    }
    if (win.value.isVisible()) {
      win.value.hide();
    }
  });

  const wireCommonWindowGuards = (
    window: Electron.BrowserWindow,
    surface: LearnSurface,
    applicationUrl: string,
  ) => {
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (Option.isSome(ElectronShell.parseSafeExternalUrl(url))) {
        void runPromise(electronShell.openExternal(url));
      }
      return { action: "deny" };
    });
    // An overlay window only ever shows its own surface; the app's other routes need the main window.
    const surfaceRoute = LEARN_SURFACE_ROUTES[surface];
    window.webContents.on("will-navigate", (event, url) => {
      if (isSameOriginUrl(applicationUrl, url)) {
        if (hashRouteOf(url) !== surfaceRoute) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (Option.isSome(ElectronShell.parseSafeExternalUrl(url))) {
        void runPromise(electronShell.openExternal(url));
      }
    });
    // Router navigations change the hash in place, which never emits will-navigate.
    window.webContents.on("did-navigate-in-page", (_event, url) => {
      if (window.isDestroyed() || hashRouteOf(url) === surfaceRoute) return;
      void window.loadURL(`${applicationUrl}#${surfaceRoute}`).catch(() => undefined);
    });
    window.webContents.on("render-process-gone", (_event, details) => {
      runFork(
        logLearnWarning("learn overlay renderer exited unexpectedly", {
          surface,
          reason: details?.reason,
        }),
      );
      if (!window.isDestroyed()) {
        window.destroy();
      }
    });
    window.on("closed", () => {
      if (liveSurfaceWindows.get(surface) === window) {
        liveSurfaceWindows.delete(surface);
      }
      if (surface === "notch") {
        notchInteractive = false;
        lastAppliedNotchShape = null;
      }
      void runPromise(
        Ref.update(getSurfaceRef(surface), (current) =>
          Option.isSome(current) && current.value === window ? Option.none() : current,
        ),
      );
    });
  };

  const ensureNotchWindow = Effect.fn("DesktopLearnOverlay.ensureNotchWindow")(function* (
    state: DesktopLearnOverlayState,
    workArea: LearnRect,
  ): Effect.fn.Return<Option.Option<Electron.BrowserWindow>> {
    if (yield* Ref.get(desktopState.quitting)) return Option.none();
    const existing = yield* liveWindow("notch");
    if (Option.isSome(existing)) return existing;

    const layout = computeNotchLayout(state, workArea);
    const applicationUrl = getDesktopUrl(environment.isDevelopment);
    const url = `${applicationUrl}#/learn-notch`;

    const created = yield* electronWindow
      .create(
        {
          ...layout.bounds,
          show: false,
          frame: false,
          transparent: true,
          backgroundColor: "#00000000",
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          hasShadow: false,
          ...(environment.platform === "win32" ? { focusable: false } : {}),
          ...(environment.platform === "darwin" ? { type: "panel" as const } : {}),
          webPreferences: {
            preload: environment.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
        { auxiliary: true, trustedApp: true, transparent: true },
      )
      .pipe(
        Effect.asSome,
        Effect.catch((error) =>
          logLearnWarning("failed to create learn notch window", {
            message: error.message,
          }).pipe(Effect.as(Option.none<Electron.BrowserWindow>())),
        ),
      );

    if (Option.isNone(created)) return Option.none();
    const window = created.value;
    if (yield* Ref.get(desktopState.quitting)) {
      if (!window.isDestroyed()) window.destroy();
      return Option.none();
    }

    notchInteractive = false;
    lastAppliedNotchShape = null;
    window.setIgnoreMouseEvents?.(true, { forward: true });
    if (typeof window.setAlwaysOnTop === "function") {
      window.setAlwaysOnTop(true, alwaysOnTopLevel);
    }
    if (
      environment.platform === "darwin" &&
      typeof window.setVisibleOnAllWorkspaces === "function"
    ) {
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    wireCommonWindowGuards(window, "notch", applicationUrl);

    const revealIfActive = () => {
      if (readyWindows.has(window) || window.isDestroyed()) return;
      readyWindows.add(window);
      runFork(
        Effect.gen(function* () {
          if (yield* Ref.get(desktopState.quitting)) return;
          const current = yield* Ref.get(stateRef);
          if (
            !current.active ||
            current.presentationMode !== "notch" ||
            current.notchPresence === "hidden" ||
            window.isDestroyed()
          ) {
            return;
          }
          const currentWorkArea = yield* resolveWorkArea;
          setWindowBoundsSafe(window, computeNotchLayout(current, currentWorkArea).bounds);
          window.showInactive();
          assertAlwaysOnTop(window);
        }).pipe(mutex.withPermits(1)),
      );
    };

    window.once("ready-to-show", revealIfActive);
    window.webContents.once("did-finish-load", () => {
      runFork(
        Effect.gen(function* () {
          const current = yield* withLiveTimer(yield* Ref.get(stateRef));
          if (!window.isDestroyed()) {
            window.webContents.send(LEARN_OVERLAY_STATE_CHANGED_CHANNEL, current);
          }
        }),
      );
      revealIfActive();
    });

    liveSurfaceWindows.set("notch", window);
    captureShield.syncWindow(window);
    yield* Ref.set(notchWindowRef, Option.some(window));
    void window.loadURL(url).catch((error: unknown) => {
      if (readyWindows.has(window) || window.isDestroyed()) return;
      runFork(
        logLearnWarning("failed to load learn notch window", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      window.destroy();
    });
    return Option.some(window);
  });

  const ensureTutorWindow = Effect.fn("DesktopLearnOverlay.ensureTutorWindow")(function* (
    state: DesktopLearnOverlayState,
    workArea: LearnRect,
  ): Effect.fn.Return<Option.Option<Electron.BrowserWindow>> {
    if (yield* Ref.get(desktopState.quitting)) return Option.none();
    const existing = yield* liveWindow("tutor");
    if (Option.isSome(existing)) return existing;

    const bounds = computeTutorBounds(state, workArea);
    const applicationUrl = getDesktopUrl(environment.isDevelopment);
    const url = `${applicationUrl}#/learn-tutor-orb`;
    const isPopup = state.tutorMode === "popup";

    const created = yield* electronWindow
      .create(
        {
          ...bounds,
          show: false,
          frame: false,
          transparent: true,
          backgroundColor: "#00000000",
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          hasShadow: false,
          focusable: isPopup,
          ...(environment.platform === "darwin" ? { type: "panel" as const } : {}),
          webPreferences: {
            preload: environment.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
        { auxiliary: true, trustedApp: true, transparent: true },
      )
      .pipe(
        Effect.asSome,
        Effect.catch((error) =>
          logLearnWarning("failed to create learn tutor window", {
            message: error.message,
          }).pipe(Effect.as(Option.none<Electron.BrowserWindow>())),
        ),
      );

    if (Option.isNone(created)) return Option.none();
    const window = created.value;
    if (yield* Ref.get(desktopState.quitting)) {
      if (!window.isDestroyed()) window.destroy();
      return Option.none();
    }

    if (typeof window.setAlwaysOnTop === "function") {
      window.setAlwaysOnTop(true, alwaysOnTopLevel);
    }
    if (
      environment.platform === "darwin" &&
      typeof window.setVisibleOnAllWorkspaces === "function"
    ) {
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    wireCommonWindowGuards(window, "tutor", applicationUrl);

    const revealIfActive = () => {
      if (readyWindows.has(window) || window.isDestroyed()) return;
      readyWindows.add(window);
      runFork(
        Effect.gen(function* () {
          if (yield* Ref.get(desktopState.quitting)) return;
          const current = yield* Ref.get(stateRef);
          if (
            !current.active ||
            current.presentationMode !== "notch" ||
            current.tutorMode === "closed" ||
            window.isDestroyed()
          ) {
            return;
          }
          const currentWorkArea = yield* resolveWorkArea;
          setWindowBoundsSafe(window, computeTutorBounds(current, currentWorkArea));
          if (current.tutorMode === "popup") {
            window.setFocusable?.(true);
            window.show();
            window.focus();
          } else {
            window.setFocusable?.(false);
            window.showInactive();
          }
          assertAlwaysOnTop(window);
        }).pipe(mutex.withPermits(1)),
      );
    };

    window.once("ready-to-show", revealIfActive);
    window.webContents.once("did-finish-load", () => {
      runFork(
        Effect.gen(function* () {
          const current = yield* withLiveTimer(yield* Ref.get(stateRef));
          if (!window.isDestroyed()) {
            window.webContents.send(LEARN_OVERLAY_STATE_CHANGED_CHANNEL, current);
          }
        }),
      );
      revealIfActive();
    });

    liveSurfaceWindows.set("tutor", window);
    captureShield.syncWindow(window);
    yield* Ref.set(tutorWindowRef, Option.some(window));
    void window.loadURL(url).catch((error: unknown) => {
      if (readyWindows.has(window) || window.isDestroyed()) return;
      runFork(
        logLearnWarning("failed to load learn tutor window", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      window.destroy();
    });
    return Option.some(window);
  });

  const ensureRailWindow = Effect.fn("DesktopLearnOverlay.ensureRailWindow")(function* (
    workArea: LearnRect,
  ): Effect.fn.Return<Option.Option<Electron.BrowserWindow>> {
    if (yield* Ref.get(desktopState.quitting)) return Option.none();
    const existing = yield* liveWindow("rail");
    if (Option.isSome(existing)) return existing;

    const applicationUrl = getDesktopUrl(environment.isDevelopment);
    const url = `${applicationUrl}#/learn-rail`;

    const created = yield* electronWindow
      .create(
        {
          title: LEARN_RAIL_WINDOW_TITLE,
          width: LEARN_RAIL_DEFAULT_WIDTH_PX,
          minWidth: LEARN_RAIL_MIN_WIDTH_PX,
          height: Math.max(600, Math.round(workArea.height)),
          backgroundColor: "#000000",
          show: false,
          autoHideMenuBar: true,
          webPreferences: {
            preload: environment.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
        { auxiliary: true, trustedApp: true },
      )
      .pipe(
        Effect.asSome,
        Effect.catch((error) =>
          logLearnWarning("failed to create learn huddle rail window", {
            message: error.message,
          }).pipe(Effect.as(Option.none<Electron.BrowserWindow>())),
        ),
      );

    if (Option.isNone(created)) return Option.none();
    const window = created.value;
    if (yield* Ref.get(desktopState.quitting)) {
      if (!window.isDestroyed()) window.destroy();
      return Option.none();
    }

    wireCommonWindowGuards(window, "rail", applicationUrl);

    const revealIfActive = () => {
      if (readyWindows.has(window) || window.isDestroyed()) return;
      readyWindows.add(window);
      runFork(
        Effect.gen(function* () {
          if (yield* Ref.get(desktopState.quitting)) return;
          const current = yield* Ref.get(stateRef);
          if (
            !current.active ||
            current.presentationMode !== "huddle-rail" ||
            window.isDestroyed()
          ) {
            return;
          }
          window.show();
        }).pipe(mutex.withPermits(1)),
      );
    };

    window.once("ready-to-show", revealIfActive);
    window.webContents.once("did-finish-load", () => {
      runFork(
        Effect.gen(function* () {
          const current = yield* withLiveTimer(yield* Ref.get(stateRef));
          if (!window.isDestroyed()) {
            window.webContents.send(LEARN_OVERLAY_STATE_CHANGED_CHANNEL, current);
          }
        }),
      );
      revealIfActive();
    });

    liveSurfaceWindows.set("rail", window);
    captureShield.syncWindow(window);
    yield* Ref.set(railWindowRef, Option.some(window));
    void window.loadURL(url).catch((error: unknown) => {
      if (readyWindows.has(window) || window.isDestroyed()) return;
      runFork(
        logLearnWarning("failed to load learn huddle rail window", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      window.destroy();
    });
    return Option.some(window);
  });

  const syncNotchWindow = Effect.fn("DesktopLearnOverlay.syncNotchWindow")(function* (
    state: DesktopLearnOverlayState,
    workArea?: LearnRect,
  ) {
    if (
      !state.active ||
      state.presentationMode !== "notch" ||
      state.notchPresence === "hidden" ||
      (yield* Ref.get(desktopState.quitting))
    ) {
      yield* hideSurface("notch");
      return;
    }
    const resolvedWorkArea = workArea ?? (yield* resolveWorkArea);
    const notch = yield* ensureNotchWindow(state, resolvedWorkArea);
    if (Option.isNone(notch) || notch.value.isDestroyed()) return;

    const layout = computeNotchLayout(state, resolvedWorkArea);
    setWindowBoundsSafe(notch.value, layout.bounds);
    if (readyWindows.has(notch.value)) {
      if (!notch.value.isVisible()) {
        notch.value.showInactive();
      }
      assertAlwaysOnTop(notch.value);
    }
  });

  /** A shortcut that opens the notch must widen its click-through shape with it. */
  const syncExpandedNotchWindow = Effect.fnUntraced(function* (
    previous: DesktopLearnOverlayState,
    next: DesktopLearnOverlayState,
    workArea: LearnRect,
  ) {
    yield* syncNotchWindow(next, workArea);
    if (next.notchExpanded === previous.notchExpanded) return;
    const notch = yield* liveWindow("notch");
    if (Option.isSome(notch) && !notch.value.isDestroyed()) {
      reshapeNotch(notch.value, next, workArea);
    }
  });

  /** The resting notch's hit area grows to cover a consent prompt below it, and shrinks after. */
  const reshapeNotchForPrompt = Effect.fnUntraced(function* (
    previous: DesktopLearnOverlayState,
    next: DesktopLearnOverlayState,
  ) {
    if (
      (previous.pendingObservationRequest != null) === (next.pendingObservationRequest != null) ||
      !next.active ||
      next.presentationMode !== "notch"
    ) {
      return;
    }
    const notch = yield* liveWindow("notch");
    if (Option.isNone(notch) || notch.value.isDestroyed()) return;
    reshapeNotch(notch.value, next, yield* resolveWorkArea);
  });

  const syncTutorWindow = Effect.fn("DesktopLearnOverlay.syncTutorWindow")(function* (
    state: DesktopLearnOverlayState,
    workArea?: LearnRect,
    options?: { readonly focusPopup?: boolean },
  ) {
    if (
      !state.active ||
      state.presentationMode !== "notch" ||
      state.tutorMode === "closed" ||
      (yield* Ref.get(desktopState.quitting))
    ) {
      yield* hideSurface("tutor");
      return;
    }
    const resolvedWorkArea = workArea ?? (yield* resolveWorkArea);
    const tutor = yield* ensureTutorWindow(state, resolvedWorkArea);
    if (Option.isNone(tutor) || tutor.value.isDestroyed()) return;
    const tutorUrl = tutor.value.webContents.getURL();
    if (tutorUrl !== "" && hashRouteOf(tutorUrl) !== LEARN_SURFACE_ROUTES.tutor) {
      const applicationUrl = getDesktopUrl(environment.isDevelopment);
      void tutor.value
        .loadURL(`${applicationUrl}#${LEARN_SURFACE_ROUTES.tutor}`)
        .catch(() => undefined);
    }

    setWindowBoundsSafe(tutor.value, computeTutorBounds(state, resolvedWorkArea));
    const isPopup = state.tutorMode === "popup";
    tutor.value.setFocusable?.(isPopup);
    if (readyWindows.has(tutor.value)) {
      if (isPopup && options?.focusPopup !== false) {
        tutor.value.show();
        tutor.value.focus();
      } else if (!tutor.value.isVisible()) {
        tutor.value.showInactive();
      }
      assertAlwaysOnTop(tutor.value);
    }
  });

  const syncRailWindow = Effect.fn("DesktopLearnOverlay.syncRailWindow")(function* (
    state: DesktopLearnOverlayState,
    workArea?: LearnRect,
    options?: { readonly focus?: boolean },
  ) {
    if (
      !state.active ||
      state.presentationMode !== "huddle-rail" ||
      (yield* Ref.get(desktopState.quitting))
    ) {
      yield* hideSurface("rail");
      return;
    }
    const resolvedWorkArea = workArea ?? (yield* resolveWorkArea);
    const rail = yield* ensureRailWindow(resolvedWorkArea);
    if (Option.isNone(rail) || rail.value.isDestroyed()) return;

    if (readyWindows.has(rail.value)) {
      if (!rail.value.isVisible()) {
        rail.value.show();
      }
      if (options?.focus === true) {
        rail.value.focus();
      }
    }
  });

  const syncAllWindows = Effect.fn("DesktopLearnOverlay.syncAllWindows")(function* (
    state: DesktopLearnOverlayState,
    workArea?: LearnRect,
  ) {
    const resolvedWorkArea = state.active ? (workArea ?? (yield* resolveWorkArea)) : undefined;
    if (state.presentationMode === "huddle-rail") {
      // Never spawn floating notch or orb on Linux/Wayland.
      yield* hideSurface("notch");
      yield* hideSurface("tutor");
      yield* syncRailWindow(state, resolvedWorkArea);
      return;
    }
    yield* hideSurface("rail");
    yield* syncNotchWindow(state, resolvedWorkArea);
    yield* syncTutorWindow(state, resolvedWorkArea, { focusPopup: false });
  });

  const unregisterShortcuts = Effect.sync(() => {
    for (const accelerator of registeredAccelerators.keys()) {
      try {
        Electron.globalShortcut?.unregister(accelerator);
      } catch {}
    }
    registeredAccelerators.clear();
  });

  const handleShortcut = Effect.fn("DesktopLearnOverlay.handleShortcut")(function* (
    action: DesktopLearnShortcutAction,
  ) {
    const previous = yield* withLiveTimer(yield* Ref.get(stateRef));
    if (!previous.active) return;

    const workArea = yield* resolveWorkArea;
    // Any Learn shortcut brings a stepped-aside notch back.
    const current = yield* refreshPresence(updateNotchState(previous, { aside: false }), {
      probe: true,
    });
    if (current !== previous) {
      yield* Ref.set(stateRef, current);
      yield* syncNotchWindow(current, workArea);
    }
    let next = current;

    switch (action) {
      case "toggle-hands-on":
      case "snap":
        return;
      // Only the renderer knows whether a command or a snap checks this step, and a snap must
      // find the target app still in front, so the renderer opens the Check tab itself.
      case "check":
        break;
      case "hint": {
        if (current.presentationMode === "notch") {
          next = updateNotchState(current, { expanded: true, tab: "hints" });
          yield* Ref.set(stateRef, next);
          yield* syncExpandedNotchWindow(current, next, workArea);
        } else {
          next = updateNotchState(current, { railTab: "hints" });
          yield* Ref.set(stateRef, next);
          yield* syncRailWindow(next, workArea, { focus: true });
        }
        break;
      }
      case "toggle-tutor": {
        if (current.presentationMode === "notch") {
          const nextMode = current.tutorMode === "popup" ? "orb" : "popup";
          next = yield* syncSnapGesture(setTutorModeState(current, { mode: nextMode }, workArea));
          yield* Ref.set(stateRef, next);
          yield* syncTutorWindow(next, workArea, { focusPopup: nextMode === "popup" });
        } else {
          next = updateNotchState(current, { railTab: "tutor" });
          yield* Ref.set(stateRef, next);
          yield* syncRailWindow(next, workArea, { focus: true });
        }
        break;
      }
    }

    const resolved = resolvePresence(next);
    if (resolved !== next) {
      yield* Ref.set(stateRef, resolved);
      yield* syncNotchWindow(resolved, workArea);
    }
    if (resolved !== previous) {
      yield* broadcastState(resolved);
    }
    yield* broadcastShortcutAction(action);
  }, mutex.withPermits(1));

  // Global chords are registered only while a Hands-On session runs and the learner is present.
  const syncShortcuts = (state: DesktopLearnOverlayState) =>
    Effect.sync(() => {
      const desired = new Map<string, DesktopLearnShortcutAction>();
      if (state.active && !state.away) {
        const entries = Object.entries(
          resolveLearnOverlayAccelerators(shortcutOverrides),
        ) as ReadonlyArray<readonly [DesktopLearnShortcutAction, string | null]>;
        for (const [action, accelerator] of entries) {
          if (accelerator === null || accelerator.length === 0 || desired.has(accelerator))
            continue;
          // Nothing to snap until a window is attached, so the chord stays free for other apps.
          if (action === "snap" && !showsLearnObservationChrome(state)) continue;
          desired.set(accelerator, action);
        }
      }
      for (const [accelerator, currentAction] of registeredAccelerators) {
        if (desired.get(accelerator) === currentAction) continue;
        try {
          Electron.globalShortcut?.unregister(accelerator);
        } catch {}
        registeredAccelerators.delete(accelerator);
      }
      for (const [accelerator, action] of desired) {
        if (registeredAccelerators.has(accelerator)) continue;
        try {
          const registered = Electron.globalShortcut?.register(accelerator, () => {
            if (action === "toggle-hands-on") {
              // The shortcut only exists while a session runs, so toggling ends it, like Stop.
              runFork(endHandsOn);
            } else if (action === "snap") {
              // Capture immediately while the locked target window is still in front.
              runFork(snapToTutor().pipe(Effect.asVoid));
            } else {
              runFork(handleShortcut(action));
            }
          });
          if (registered) {
            registeredAccelerators.set(accelerator, action);
          } else {
            runFork(
              logLearnWarning("could not register learn overlay global shortcut", {
                action,
                accelerator,
              }),
            );
          }
        } catch (cause) {
          runFork(
            logLearnWarning("failed to register learn overlay global shortcut", {
              action,
              accelerator,
              cause,
            }),
          );
        }
      }
    });

  const repositionOverlays = Effect.gen(function* () {
    const state = yield* Ref.get(stateRef);
    if (!state.active || state.presentationMode !== "notch") return;
    const workArea = yield* resolveWorkArea;
    const notch = yield* liveWindow("notch");
    if (Option.isSome(notch) && !notch.value.isDestroyed()) {
      setWindowBoundsSafe(notch.value, computeNotchLayout(state, workArea).bounds);
    }
    const tutor = yield* liveWindow("tutor");
    if (Option.isSome(tutor) && !tutor.value.isDestroyed() && state.tutorMode !== "closed") {
      setWindowBoundsSafe(tutor.value, computeTutorBounds(state, workArea));
    }
  }).pipe(mutex.withPermits(1));

  const onDisplayChanged = () => {
    runFork(repositionOverlays);
  };
  let displayListenersAttached = yield* Effect.sync(() => {
    try {
      Electron.screen?.on?.("display-added", onDisplayChanged);
      Electron.screen?.on?.("display-removed", onDisplayChanged);
      Electron.screen?.on?.("display-metrics-changed", onDisplayChanged);
      return true;
    } catch {
      return false;
    }
  });

  // Focus moving between windows is when a full-screen app may have come or gone; nothing polls.
  const reevaluatePresence = Effect.gen(function* () {
    const current = yield* Ref.get(stateRef);
    if (!current.active || current.presentationMode !== "notch") return;
    const next = yield* refreshPresence(current, { probe: true });
    if (next === current) return;
    yield* Ref.set(stateRef, next);
    yield* syncNotchWindow(next);
    yield* broadcastState(next);
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.reevaluatePresence"));
  const onWindowFocusChanged = () => {
    runFork(reevaluatePresence);
  };
  let focusListenersAttached = yield* Effect.sync(() => {
    try {
      Electron.app?.on?.("browser-window-focus", onWindowFocusChanged);
      Electron.app?.on?.("browser-window-blur", onWindowFocusChanged);
      return true;
    } catch {
      return false;
    }
  });

  const getState = Effect.gen(function* () {
    const current = yield* Ref.get(stateRef);
    return yield* withLiveTimer(current);
  }).pipe(Effect.withSpan("DesktopLearnOverlay.getState"));

  const hydratePreferences = Effect.gen(function* () {
    const { learnOverlay } = yield* appSettings.get;
    const stored =
      !shortcutsConfiguredExplicitly || !hideFromRecordingsConfiguredExplicitly
        ? Option.getOrUndefined(Option.flatten(yield* clientSettings.get.pipe(Effect.option)))
        : undefined;
    if (!shortcutsConfiguredExplicitly && stored !== undefined) {
      shortcutOverrides = stored.learnShortcuts;
    }
    if (!hideFromRecordingsConfiguredExplicitly && stored !== undefined) {
      if (stored.learnHideFromRecordings) {
        yield* Effect.promise(() => captureShield.acquire("user-hide-from-recordings"));
      } else {
        captureShield.release("user-hide-from-recordings");
      }
    }
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = applyLearnOverlayPreferences(current, learnOverlay);
    yield* Ref.set(stateRef, next);
    yield* syncShortcuts(next);
    if (next !== current) {
      if (next.active) yield* syncAllWindows(next);
      yield* broadcastState(next);
    }
    return next;
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.hydratePreferences"));

  const configureShortcuts = Effect.fn("DesktopLearnOverlay.configureShortcuts")(function* (
    overrides: DesktopLearnShortcutOverrides,
  ) {
    shortcutsConfiguredExplicitly = true;
    shortcutOverrides = overrides;
    const current = yield* Ref.get(stateRef);
    yield* syncShortcuts(current);
  }, mutex.withPermits(1));

  const configureHideFromRecordings = Effect.fn("DesktopLearnOverlay.configureHideFromRecordings")(
    function* (hide: boolean) {
      hideFromRecordingsConfiguredExplicitly = true;
      if (hide) {
        yield* Effect.promise(() => captureShield.acquire("user-hide-from-recordings"));
      } else {
        captureShield.release("user-hide-from-recordings");
      }
    },
    mutex.withPermits(1),
  );

  const applyStartHandsOn = Effect.fn("DesktopLearnOverlay.applyStartHandsOn")(function* (
    input: DesktopLearnStartHandsOnInput,
    windows: readonly DesktopLearnTargetWindow[] | null,
  ) {
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    if (!current.active) {
      handsOnSession += 1;
      yield* Ref.set(pendingSnapRef, null);
    }
    if (!startHandsOnKeepsObservation(current, input)) {
      yield* revokeObservationInMemory();
    }
    const started = startHandsOnState(current, input);
    const gestured = yield* syncSnapGesture(
      windows === null
        ? started
        : {
            ...started,
            targetLock: resolveStartTargetLock(started.targetLock, windows, {
              targetSurface: started.targetSurface,
            }),
          },
    );
    const next = yield* refreshPresence(gestured, { probe: true });
    yield* Ref.set(stateRef, next);
    yield* syncShortcuts(next);
    yield* Effect.sync(() => accessibilityPool.warm());
    yield* syncAllWindows(next);
    if (next !== current) {
      yield* broadcastState(next);
    }
    // Only the session's first start steps aside; once restored, T3 Code stays put.
    if (!current.active && next.presentationMode === "notch" && next.autoMinimizeOnHandsOn) {
      const main = yield* electronWindow.main;
      if (Option.isSome(main) && !main.value.isDestroyed() && !main.value.isMinimized()) {
        main.value.minimize();
      }
    }
    return next;
  }, mutex.withPermits(1));

  const startHandsOn = Effect.fn("DesktopLearnOverlay.startHandsOn")(function* (
    input: DesktopLearnStartHandsOnInput,
  ) {
    // Scans before taking the lock so slow enumeration never stalls other overlay calls.
    const current = yield* Ref.get(stateRef);
    const scan =
      canScanTargetWindows && !(current.active && input.targetLock === undefined)
        ? yield* runListTargetWindows({ platform: environment.platform, env: hostEnv })
        : null;
    return yield* applyStartHandsOn(input, scan);
  });

  const restoreRailInternal = Effect.fnUntraced(function* () {
    const saved = yield* Ref.getAndSet(railRestoreRef, null);
    if (saved === null) return;
    if (saved.mode === "hyprland") {
      if (
        saved.wasCompanionMoved &&
        saved.companionAddress !== null &&
        saved.companionOriginalWorkspaceId !== null
      ) {
        yield* execHyprctl(
          [
            "dispatch",
            "movetoworkspacesilent",
            `${saved.companionOriginalWorkspaceId},address:${saved.companionAddress}`,
          ],
          hostEnv,
        );
      } else {
        const raw = yield* execHyprctl(["clients", "-j"], hostEnv);
        const clients = raw ? parseHyprlandClientsRaw(raw) : [];
        const railNow = clients.find((client) => client.address === saved.railAddress);
        if (railNow && !railNow.floating) {
          const dx = saved.previousRailWidth - railNow.width;
          if (Math.abs(dx) > 24) {
            yield* execHyprctl(
              ["dispatch", "resizewindowpixel", `${dx} 0,address:${railNow.address}`],
              hostEnv,
            );
          }
        }
      }
      return;
    }

    const rail = yield* liveWindow("rail");
    if (Option.isSome(rail) && !rail.value.isDestroyed() && !rail.value.isFullScreen()) {
      rail.value.setBounds(saved.bounds, environment.platform === "darwin");
      if (saved.wasMaximized) rail.value.maximize();
    }
  });

  const closeRegionPicker = Effect.sync(() => regionPick?.abort());

  const endHandsOn = Effect.gen(function* () {
    yield* revokeObservationInMemory();
    yield* unregisterShortcuts;
    yield* closeRegionPicker;
    yield* Effect.sync(() => {
      accessibilityPool.cool();
      regionSnapShotPool.cool();
    });
    yield* restoreRailInternal();
    yield* Ref.set(pendingSnapRef, null);
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = yield* syncSnapGesture(endHandsOnState(current));
    yield* Ref.set(stateRef, next);
    yield* syncAllWindows(next);
    if (next !== current) {
      yield* broadcastState(next);
    }
    return next;
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.endHandsOn"));

  const returnToApp = Effect.fn("DesktopLearnOverlay.returnToApp")(function* (
    input?: DesktopLearnReturnToAppInput,
  ) {
    const main = yield* electronWindow.main;
    if (Option.isNone(main) || main.value.isDestroyed()) return;
    yield* electronWindow.reveal(main.value);
    const state = yield* Ref.get(stateRef);
    if (input?.openLesson !== true || state.workspaceRoot === null) return;
    // Read here rather than from the caller, so a module switched inside the notch is the one opened.
    const request: DesktopLearnOpenLessonRequest = {
      environmentId: state.environmentId,
      workspaceRoot: state.workspaceRoot,
      courseId: state.courseId,
      nodeSlug: state.activeNodeSlug,
    };
    main.value.webContents.send(LEARN_OVERLAY_OPEN_LESSON_CHANNEL, request);
  });

  const updateNotch = Effect.fn("DesktopLearnOverlay.updateNotch")(function* (
    input: DesktopLearnNotchUpdateInput,
  ) {
    const workArea = yield* resolveWorkArea;
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const updated = updateNotchState(current, input);
    const next = resolvePresence(
      input.xFraction === undefined
        ? updated
        : setNotchPositionState(updated, { xFraction: input.xFraction }, workArea),
    );
    yield* Ref.set(stateRef, next);
    if (next.active) {
      yield* syncAllWindows(next, workArea);
      const notch = yield* liveWindow("notch");
      if (
        Option.isSome(notch) &&
        (next.notchExpanded !== current.notchExpanded ||
          next.notchPinned !== current.notchPinned ||
          next.notchTheme !== current.notchTheme ||
          next.notchExpandedWidth !== current.notchExpandedWidth ||
          next.notchXFraction !== current.notchXFraction)
      ) {
        reshapeNotch(notch.value, next, workArea);
      }
    }
    if (next !== current) {
      yield* broadcastState(next);
      yield* savePreferencesIfChanged(current, next);
    }
    return next;
  }, mutex.withPermits(1));

  const setNotchPosition = Effect.fn("DesktopLearnOverlay.setNotchPosition")(function* (
    input: DesktopLearnNotchPositionInput,
  ) {
    const workArea = yield* resolveWorkArea;
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = setNotchPositionState(current, input, workArea);
    yield* Ref.set(stateRef, next);
    const notch = yield* liveWindow("notch");
    if (Option.isSome(notch) && !notch.value.isDestroyed() && next.presentationMode === "notch") {
      setWindowBoundsSafe(notch.value, computeNotchLayout(next, workArea).bounds);
      if (next.notchXFraction !== current.notchXFraction) {
        reshapeNotch(notch.value, next, workArea);
      }
    }
    if (next !== current) {
      yield* broadcastState(next);
      yield* savePreferencesIfChanged(current, next);
    }
    return next;
  }, mutex.withPermits(1));

  const setNotchInteractive = Effect.fn("DesktopLearnOverlay.setNotchInteractive")(function* (
    input: DesktopLearnNotchInteractiveInput,
  ) {
    const current = yield* Ref.get(stateRef);
    const notch = yield* liveWindow("notch");
    if (Option.isNone(notch) || !current.active || current.presentationMode !== "notch") {
      notchInteractive = false;
      return;
    }
    if (input.interactive !== notchInteractive) {
      notchInteractive = input.interactive;
      notch.value.setIgnoreMouseEvents?.(
        !input.interactive,
        input.interactive ? undefined : { forward: true },
      );
      // Hovering the aside strip peeks at the notch; leaving folds it back.
      const next = resolvePresence(current);
      if (next !== current) {
        yield* Ref.set(stateRef, next);
        yield* broadcastState(next);
      }
    }
    if (environment.platform === "win32") {
      if (input.interactive && input.focusInput === true) {
        notch.value.setFocusable?.(true);
        notch.value.focus();
      } else if (!input.interactive) {
        notch.value.setFocusable?.(false);
      }
    } else if (input.interactive && input.focusInput === true) {
      notch.value.focus();
    }
  }, mutex.withPermits(1));

  const setNotchShape = Effect.fn("DesktopLearnOverlay.setNotchShape")(function* (
    input: DesktopLearnNotchShapeInput,
  ) {
    const current = yield* Ref.get(stateRef);
    const notch = yield* liveWindow("notch");
    if (Option.isNone(notch) || !current.active || current.presentationMode !== "notch") {
      return;
    }
    const bounds = notch.value.getBounds();
    const normalized = normalizeLearnShapeRects(input.rects, bounds);
    applyNotchShape(
      notch.value,
      normalized.length > 0 ? normalized : computeNotchShapeRects(current, bounds),
    );
  }, mutex.withPermits(1));

  const setTutorMode = Effect.fn("DesktopLearnOverlay.setTutorMode")(function* (
    input: DesktopLearnTutorModeInput,
  ) {
    const workArea = yield* resolveWorkArea;
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = yield* syncSnapGesture(setTutorModeState(current, input, workArea));
    yield* Ref.set(stateRef, next);
    if (next.active && next.presentationMode === "notch") {
      yield* syncTutorWindow(next, workArea, {
        focusPopup: next.tutorMode === "popup",
      });
    }
    if (next !== current) {
      yield* broadcastState(next);
      yield* savePreferencesIfChanged(current, next);
    }
    return next;
  }, mutex.withPermits(1));

  const setTutorPosition = Effect.fn("DesktopLearnOverlay.setTutorPosition")(function* (
    input: DesktopLearnTutorPositionInput,
  ) {
    const workArea = yield* resolveWorkArea;
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = setTutorPositionState(current, input, workArea);
    yield* Ref.set(stateRef, next);
    const tutor = yield* liveWindow("tutor");
    if (
      Option.isSome(tutor) &&
      !tutor.value.isDestroyed() &&
      next.presentationMode === "notch" &&
      next.tutorMode !== "closed"
    ) {
      setWindowBoundsSafe(tutor.value, computeTutorBounds(next, workArea));
    }
    if (next !== current) {
      yield* broadcastState(next);
      yield* savePreferencesSoon;
    }
    return next;
  }, mutex.withPermits(1));

  const updateFocusTimer = Effect.fn("DesktopLearnOverlay.updateFocusTimer")(function* (
    input: DesktopLearnFocusTimerActionInput,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const current = yield* Ref.get(stateRef);
    const next = updateFocusTimerState(current, input, nowMs);
    yield* Ref.set(stateRef, next);
    if (next !== current) {
      yield* broadcastState(next);
    }
    return next;
  }, mutex.withPermits(1));

  const listTargetWindows = runListTargetWindows({
    platform: environment.platform,
    env: hostEnv,
  }).pipe(Effect.withSpan("DesktopLearnOverlay.listTargetWindows"));

  const discoverApps = Effect.fn("DesktopLearnOverlay.discoverApps")(function* (
    input?: DesktopLearnDiscoverAppsInput,
  ): Effect.fn.Return<readonly LearnDiscoveredApp[]> {
    return yield* Effect.tryPromise({
      try: () => appDiscoveryCache.discoverApps(input),
      catch: () => [] as readonly LearnDiscoveredApp[],
    }).pipe(Effect.orElseSucceed(() => [] as readonly LearnDiscoveredApp[]));
  });

  const applyTargetLock = Effect.fn("DesktopLearnOverlay.applyTargetLock")(function* (
    input: DesktopLearnTargetLockInput | null,
    windows: readonly DesktopLearnTargetWindow[] | null,
  ) {
    yield* revokeObservationInMemory();
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const initial = clearObservationState(setTargetLockState(current, input));
    const next = yield* refreshPresence(
      // Attaching or detaching a window decides whether Snap is offered at all.
      yield* syncSnapGesture(
        windows !== null && initial.targetLock !== null
          ? { ...initial, targetLock: checkTargetLockConnected(initial.targetLock, windows) }
          : initial,
      ),
      { probe: true },
    );
    yield* Ref.set(stateRef, next);
    yield* syncShortcuts(next);
    if (next.notchPresence !== current.notchPresence) yield* syncNotchWindow(next);
    yield* reshapeNotchForPrompt(current, next);
    if (next !== current) {
      yield* broadcastState(next);
    }
    return next;
  }, mutex.withPermits(1));

  const setTargetLock = Effect.fn("DesktopLearnOverlay.setTargetLock")(function* (
    input: DesktopLearnTargetLockInput | null,
  ) {
    // A picked window is already identified; only a lock by app name needs a fresh scan,
    // which runs before taking the lock so slow enumeration never stalls other overlay calls.
    const needsScan =
      input !== null && input.windowId === undefined && input.processId === undefined;
    const windows = needsScan
      ? yield* runListTargetWindows({ platform: environment.platform, env: hostEnv })
      : null;
    return yield* applyTargetLock(input, windows);
  });

  const setQuickHelp = Effect.fn("DesktopLearnOverlay.setQuickHelp")(function* (
    input: DesktopLearnQuickHelp | null,
  ) {
    const current = yield* Ref.get(stateRef);
    const next = setQuickHelpState(current, input);
    if (next !== current) {
      yield* Ref.set(stateRef, next);
      yield* broadcastState(next);
    }
    return next;
  }, mutex.withPermits(1));

  const captureLockedTarget = Effect.fnUntraced(function* (lock: DesktopLearnTargetLock | null) {
    const onBattery = yield* powerMonitor.isOnBatteryPower;
    return yield* runCaptureTargetContext({
      platform: environment.platform,
      env: hostEnv,
      lock,
      accessibility: accessibilityPool,
      onBattery,
    }).pipe(
      // A read re-warms the pool; outside a session nothing should stay running.
      Effect.ensuring(
        Effect.gen(function* () {
          if (!(yield* Ref.get(stateRef)).active) accessibilityPool.cool();
        }),
      ),
    );
  });

  const captureTargetContext = Effect.gen(function* () {
    const current = yield* Ref.get(stateRef);
    return yield* captureLockedTarget(current.targetLock);
  }).pipe(Effect.withSpan("DesktopLearnOverlay.captureTargetContext"));

  const collectLearnOverlayWindowIds = Effect.fnUntraced(function* (): Effect.fn.Return<
    readonly string[]
  > {
    const ids: string[] = [];
    for (const surface of ["notch", "tutor"] as const) {
      const win = yield* liveWindow(surface);
      if (Option.isNone(win)) continue;
      const nativeId = nativeLearnOverlayWindowId(win.value, environment.platform);
      if (nativeId !== null) ids.push(nativeId);
    }
    return ids;
  });

  const defaultProbeObservation = Effect.fn("DesktopLearnOverlay.probeObservation")(function* (
    lock: DesktopLearnTargetLock,
  ): Effect.fn.Return<DesktopLearnObservationProbeResult> {
    if (environment.platform === "win32") {
      const stateApi = Option.getOrNull(
        yield* Effect.tryPromise({
          try: () => loadWindowsLearnWindowStateApi(),
          catch: () => null,
        }).pipe(Effect.option),
      );
      const foregroundApi = Option.getOrNull(
        yield* Effect.tryPromise({
          try: () => loadWindowsForegroundApi(),
          catch: () => null,
        }).pipe(Effect.option),
      );
      const foregroundHandle = stateApi ? stateApi.getForegroundWindow() : 0n;
      const foregroundWindowId =
        foregroundHandle !== 0n ? `hwnd:${foregroundHandle.toString()}` : null;
      const handle = windowHandleOf(lock.windowId);
      if (handle !== null && stateApi !== null) {
        if (!stateApi.isWindow(handle)) {
          return {
            liveTarget: null,
            foregroundWindowId,
            minimized: false,
            foregroundKnown: true,
          };
        }
        const minimized = stateApi.isWindowMinimized(handle);
        const directTitle = foregroundApi ? foregroundApi.getWindowText(handle).trim() : "";
        if (directTitle.length > 0) {
          const { processId } = stateApi.getWindowThreadAndProcessId(handle);
          const imagePath = processId > 0 ? stateApi.getProcessImagePath(processId) : "";
          const appName = NodePath.win32.basename(imagePath).replace(/\.exe$/i, "") || lock.appName;
          return {
            liveTarget: {
              windowId: lock.windowId!,
              ...(processId > 0 ? { processId } : {}),
              appName,
              title: directTitle,
              hasRealTitle: true,
            },
            foregroundWindowId,
            minimized,
            foregroundKnown: true,
          };
        }
        const windows = yield* runListTargetWindows({ platform: "win32", env: hostEnv });
        const byId = windows.find((candidate) => candidate.id === lock.windowId);
        if (byId !== undefined) {
          return {
            liveTarget: {
              windowId: byId.id,
              processId: byId.processId,
              appName: byId.appName,
              title: byId.title,
              hasRealTitle: isGrantEligibleTargetWindow(byId),
            },
            foregroundWindowId,
            minimized,
            foregroundKnown: true,
          };
        }
        return {
          liveTarget: null,
          foregroundWindowId,
          minimized,
          foregroundKnown: true,
        };
      }
      const windows = yield* runListTargetWindows({ platform: "win32", env: hostEnv });
      const matched =
        (lock.windowId !== undefined
          ? windows.find((candidate) => candidate.id === lock.windowId)
          : undefined) ?? windows.find((candidate) => matchTargetWindow(lock, candidate));
      if (matched === undefined) {
        return {
          liveTarget: null,
          foregroundWindowId,
          minimized: false,
          foregroundKnown: true,
        };
      }
      const matchedHandle = windowHandleOf(matched.id);
      return {
        liveTarget: {
          windowId: matched.id,
          processId: matched.processId,
          appName: matched.appName,
          title: matched.title,
          hasRealTitle: isGrantEligibleTargetWindow(matched),
        },
        foregroundWindowId,
        minimized:
          matchedHandle !== null && stateApi !== null
            ? stateApi.isWindowMinimized(matchedHandle)
            : false,
        foregroundKnown: true,
      };
    }

    if (environment.platform === "darwin") {
      const front = yield* Effect.tryPromise({
        try: () => activeWindow("darwin"),
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));
      const foregroundWindowId = front !== undefined ? `cgwin:${front.id}` : null;
      const windows = yield* runListTargetWindows({ platform: "darwin", env: hostEnv });
      const matched =
        (lock.windowId !== undefined
          ? windows.find((candidate) => candidate.id === lock.windowId)
          : undefined) ?? windows.find((candidate) => matchTargetWindow(lock, candidate));
      if (matched === undefined) {
        return {
          liveTarget: null,
          foregroundWindowId,
          minimized: false,
          foregroundKnown: true,
        };
      }
      return {
        liveTarget: {
          windowId: matched.id,
          processId: matched.processId,
          appName: matched.appName,
          title: matched.title,
          hasRealTitle: isGrantEligibleTargetWindow(matched),
        },
        foregroundWindowId,
        minimized: false,
        foregroundKnown: true,
      };
    }

    const windows = yield* runListTargetWindows({ platform: environment.platform, env: hostEnv });
    const matched =
      (lock.windowId !== undefined
        ? windows.find((candidate) => candidate.id === lock.windowId)
        : undefined) ?? windows.find((candidate) => matchTargetWindow(lock, candidate));
    return {
      liveTarget:
        matched === undefined
          ? null
          : {
              windowId: matched.id,
              processId: matched.processId,
              appName: matched.appName,
              title: matched.title,
              hasRealTitle: matched.title.trim().length > 0 && matched.title !== matched.appName,
            },
      foregroundWindowId: null,
      minimized: false,
      foregroundKnown: false,
    };
  });

  const probeObservation = options?.probeObservation ?? defaultProbeObservation;

  const clearPendingObservationIfMatching = Effect.fnUntraced(function* (requestId: string) {
    if (pendingObservation?.requestId === requestId) {
      pendingObservation = null;
    }
    const current = yield* Ref.get(stateRef);
    if (current.pendingObservationRequest?.requestId !== requestId) return;
    const next = resolvePresence(setPendingObservationRequestState(current, null));
    yield* Ref.set(stateRef, next);
    if (next.notchPresence !== current.notchPresence) yield* syncNotchWindow(next);
    yield* reshapeNotchForPrompt(current, next);
    if (next !== current) yield* broadcastState(next);
  }, mutex.withPermits(1));

  const requestObservationSnapshot = Effect.fn("DesktopLearnOverlay.requestObservationSnapshot")(
    function* (
      input: DesktopLearnRequestObservationSnapshotInput,
    ): Effect.fn.Return<DesktopLearnRequestObservationSnapshotResult> {
      const initialState = yield* Ref.get(stateRef);
      if (!initialState.active || initialState.targetLock === null) {
        return { status: "no-target" };
      }
      if (initialState.away) {
        return { status: "unavailable", error: "Session is away." };
      }

      const probed = yield* probeObservation(initialState.targetLock);
      const learnOverlayWindowIds = yield* collectLearnOverlayWindowIds();
      const evaluation = evaluateObservationGrant({
        grant: observationGrant,
        liveTarget: probed.liveTarget,
        foregroundWindowId: probed.foregroundWindowId,
        learnOverlayWindowIds,
        minimized: probed.minimized,
        foregroundKnown: probed.foregroundKnown,
        surface: probed.surface ?? "desktop",
      });

      if (evaluation.decision === "capture") {
        // The probed window, never a fresh app-name match that could land on a sibling window.
        const capture = yield* captureLockedTarget(pinnedLockOf(probed.liveTarget!));
        return capture.captured
          ? { status: "captured", capture }
          : {
              status: "unavailable",
              ...(capture.error === undefined ? {} : { error: capture.error }),
            };
      }

      if (evaluation.reason === "window-gone") {
        return {
          status: "no-target",
          askReason: "window-gone",
          error: "Locked target window is not open.",
        };
      }

      const askReason: DesktopLearnObservationAskReason = evaluation.reason;
      const liveTarget = probed.liveTarget!;
      const deferred = yield* Deferred.make<DesktopLearnObservationDecision | "unavailable">();

      const armed = yield* Effect.gen(function* () {
        const current = yield* Ref.get(stateRef);
        if (!current.active || current.targetLock === null) {
          return { ok: false as const, status: "no-target" as const };
        }
        if (current.away) {
          return { ok: false as const, status: "unavailable" as const };
        }
        if (pendingObservation !== null) {
          const previous = pendingObservation;
          pendingObservation = null;
          yield* Deferred.succeed(previous.deferred, "unavailable");
        }
        pendingObservation = { requestId: input.requestId, deferred };
        const pendingRequest = {
          requestId: input.requestId,
          ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
          ...(input.reason === undefined ? {} : { reason: input.reason }),
          askReason,
          liveTitle: evaluation.liveTitle,
          appName: evaluation.appName,
          canGrantSession: evaluation.canGrantSession,
        };
        const next = resolvePresence(setPendingObservationRequestState(current, pendingRequest));
        yield* Ref.set(stateRef, next);
        if (next.notchPresence !== current.notchPresence) {
          yield* syncNotchWindow(next);
        } else if (next.presentationMode === "huddle-rail") {
          yield* syncRailWindow(next);
        }
        yield* reshapeNotchForPrompt(current, next);
        if (next !== current) {
          yield* broadcastState(next);
        }
        return { ok: true as const, session: handsOnSession };
      }).pipe(mutex.withPermits(1));

      if (!armed.ok) {
        return { status: armed.status, askReason };
      }

      const decision = yield* Deferred.await(deferred).pipe(
        Effect.timeoutOption(OBSERVATION_CONSENT_TIMEOUT),
        Effect.onInterrupt(() => clearPendingObservationIfMatching(input.requestId)),
      );

      if (Option.isNone(decision)) {
        yield* clearPendingObservationIfMatching(input.requestId);
        return { status: "expired", askReason };
      }

      const settled = decision.value;
      if (settled === "unavailable") {
        yield* clearPendingObservationIfMatching(input.requestId);
        return { status: "unavailable", askReason };
      }

      if (settled === "deny") {
        yield* clearPendingObservationIfMatching(input.requestId);
        return { status: "denied", askReason };
      }

      // The learner approved what the prompt showed; refuse if the window changed since (TOCTOU).
      const reprobed = yield* probeObservation(pinnedLockOf(liveTarget));
      if (!isSameLiveTarget(liveTarget, reprobed.liveTarget)) {
        yield* clearPendingObservationIfMatching(input.requestId);
        return {
          status: "denied",
          askReason: "document-changed",
          error: "Target window changed before capture was approved.",
        };
      }
      const approvedTarget = reprobed.liveTarget;

      const commitAllowed = yield* Effect.gen(function* () {
        const stillPending = pendingObservation?.requestId === input.requestId;
        if (stillPending) {
          pendingObservation = null;
        }
        const previous = yield* Ref.get(stateRef);
        // Reject late commits if the session ended, went away, detached, or switched underneath.
        const allowed =
          stillPending &&
          handsOnSession === armed.session &&
          previous.active &&
          !previous.away &&
          previous.targetLock !== null;
        let next =
          previous.pendingObservationRequest?.requestId === input.requestId
            ? setPendingObservationRequestState(previous, null)
            : previous;
        if (allowed && settled === "allow-session" && evaluation.canGrantSession) {
          const grantedAt = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
          observationGrant = {
            windowId: approvedTarget.windowId,
            processId: approvedTarget.processId,
            appName: evaluation.appName,
            normalizedTitleKey: normalizeTitleKey(evaluation.liveTitle),
            grantedAt,
          };
          next = setObservationGrantState(next, {
            appName: evaluation.appName,
            title: evaluation.liveTitle,
          });
        }
        if (next !== previous) {
          const resolved = resolvePresence(next);
          yield* Ref.set(stateRef, resolved);
          yield* syncNotchWindow(resolved);
          yield* reshapeNotchForPrompt(previous, resolved);
          yield* broadcastState(resolved);
        }
        return allowed;
      }).pipe(mutex.withPermits(1));

      if (!commitAllowed) {
        return { status: "unavailable", askReason };
      }

      const capture = yield* captureLockedTarget(pinnedLockOf(approvedTarget));
      return capture.captured
        ? { status: "captured", capture }
        : {
            status: "unavailable",
            askReason,
            ...(capture.error === undefined ? {} : { error: capture.error }),
          };
    },
  );

  const resolveObservationRequest = Effect.fn("DesktopLearnOverlay.resolveObservationRequest")(
    function* (input: DesktopLearnResolveObservationRequestInput) {
      const waiter = pendingObservation;
      if (waiter === null || waiter.requestId !== input.requestId) return;
      yield* Deferred.succeed(waiter.deferred, input.decision);
    },
    mutex.withPermits(1),
  );

  const revokeObservationGrant = Effect.gen(function* () {
    yield* revokeObservationInMemory();
    const current = yield* Ref.get(stateRef);
    const next = resolvePresence(clearObservationState(current));
    yield* Ref.set(stateRef, next);
    if (next.notchPresence !== current.notchPresence) yield* syncNotchWindow(next);
    yield* reshapeNotchForPrompt(current, next);
    if (next !== current) yield* broadcastState(next);
    return next;
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.revokeObservationGrant"));

  const revealTutorForSnap = Effect.fn("DesktopLearnOverlay.revealTutorForSnap")(function* (
    capture: DesktopLearnCaptureTargetResult,
    session: number,
  ) {
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    // A capture that outlived its session must not reach the next one.
    if (!current.active || session !== handsOnSession) return;
    yield* Ref.set(pendingSnapRef, capture);
    const workArea = yield* resolveWorkArea;
    const host: LearnSurface = current.presentationMode === "notch" ? "tutor" : "rail";
    const next = yield* syncSnapGesture(
      host === "tutor"
        ? setTutorModeState(current, { mode: "popup" }, workArea)
        : updateNotchState(current, { railTab: "tutor" }),
    );
    yield* Ref.set(stateRef, next);
    if (host === "tutor") {
      yield* syncTutorWindow(next, workArea, { focusPopup: true });
    } else {
      yield* syncRailWindow(next, workArea, { focus: true });
    }
    if (next !== current) {
      yield* broadcastState(next);
      yield* savePreferencesIfChanged(current, next);
    }
    // A window still loading takes the capture with takeSnap once its tutor mounts.
    const window = yield* liveWindow(host);
    if (Option.isSome(window) && readyWindows.has(window.value)) {
      const event: DesktopLearnOverlayEvent = { type: "learn-snap", capture };
      window.value.webContents.send(LEARN_OVERLAY_EVENT_CHANNEL, event);
    }
  }, mutex.withPermits(1));

  const snapToTutor = Effect.fn("DesktopLearnOverlay.snapToTutor")(function* (
    input?: DesktopLearnSnapToTutorInput,
  ) {
    const session = handsOnSession;
    if ((yield* Ref.get(stateRef)).targetLock === null) {
      const refused: DesktopLearnCaptureTargetResult = {
        captured: false,
        reason: "no-target",
        error: "Attach a target window before snapping.",
      };
      return refused;
    }
    // Capture first: the target is still in front, and the tutor opening would cover it.
    const captured = yield* captureTargetContext;
    const capture: DesktopLearnCaptureTargetResult =
      input?.checkStep === true ? { ...captured, checkStep: true } : captured;
    yield* revealTutorForSnap(capture, session);
    return capture;
  });

  // A second request while the picker is open resolves as cancelled instead of stacking pickers.
  const pickRegion = Effect.suspend(() => {
    if (regionPick !== null) return Effect.succeed(null);
    const pick = new AbortController();
    regionPick = pick;
    return Effect.tryPromise({
      try: () =>
        pickLearnDesktopRegion({
          signal: pick.signal,
          displays: Electron.screen.getAllDisplays().map((display) => ({
            bounds: display.bounds,
          })),
          createWindow: (windowOptions) =>
            Option.getOrNull(
              runSync(
                Effect.option(
                  electronWindow.create(windowOptions, {
                    auxiliary: true,
                    transparent: true,
                  }),
                ),
              ),
            ),
        }),
      catch: () => null,
    }).pipe(
      Effect.orElseSucceed(() => null),
      Effect.ensuring(
        Effect.sync(() => {
          if (regionPick === pick) regionPick = null;
        }),
      ),
    );
  });

  const snapRegion = Effect.fn("DesktopLearnOverlay.snapRegion")(function* (
    input?: DesktopLearnSnapRegionInput,
  ): Effect.fn.Return<DesktopLearnCaptureTargetResult> {
    if (yield* Ref.get(desktopState.quitting)) {
      return { captured: false, reason: "cancelled" };
    }
    const session = handsOnSession;
    const dipRect = input?.region !== undefined ? input.region : yield* pickRegion;

    if (dipRect === null) {
      return { captured: false, reason: "cancelled" };
    }
    if (
      !Number.isFinite(dipRect.x) ||
      !Number.isFinite(dipRect.y) ||
      !Number.isFinite(dipRect.width) ||
      !Number.isFinite(dipRect.height) ||
      dipRect.width <= 0 ||
      dipRect.height <= 0
    ) {
      return {
        captured: false,
        reason: "capture-failed",
        error: "Selected region is empty.",
      };
    }

    const physicalRect = yield* Effect.sync(() => {
      if (
        environment.platform === "win32" &&
        typeof Electron.screen?.dipToScreenRect === "function"
      ) {
        return Electron.screen.dipToScreenRect(null, dipRect);
      }
      return dipRect;
    });

    const current = yield* Ref.get(stateRef);
    const onBattery = yield* powerMonitor.isOnBatteryPower;
    const appName = current.targetLock?.appName ?? "Region";
    const windowTitle = current.targetLock?.lastSeenTitle ?? "Selected region";

    const captureOutcome = yield* Effect.acquireUseRelease(
      Effect.promise(() => captureShield.acquire("region-capture")),
      () =>
        Effect.tryPromise({
          try: async () => {
            if (environment.platform === "win32") {
              return await regionSnapShotPool.capture(physicalRect);
            }
            if (environment.platform === "darwin") {
              regionSnapSequence += 1;
              const tempPath = NodePath.join(
                NodeOS.tmpdir(),
                `t3-learn-region-${NodeProcess.pid}-${regionSnapSequence}.png`,
              );
              return await captureMacRegionSnapshot(physicalRect, tempPath);
            }
            throw new Error("Region snap is not supported on this platform.");
          },
          catch: (cause) =>
            cause instanceof Error ? cause.message : "Could not capture the selected region.",
        }).pipe(Effect.result),
      () =>
        Effect.gen(function* () {
          captureShield.release("region-capture");
          if (!(yield* Ref.get(stateRef)).active) {
            regionSnapShotPool.cool();
          }
        }),
    );

    if (captureOutcome._tag === "Failure") {
      const failed: DesktopLearnCaptureTargetResult = {
        captured: false,
        appName,
        windowTitle,
        reason: "capture-failed",
        error: captureOutcome.failure,
        ...(input?.checkStep === true ? { checkStep: true } : {}),
      };
      yield* revealTutorForSnap(failed, session);
      return failed;
    }

    const maxEdge = onBattery ? CAPTURE_MAX_EDGE.battery : CAPTURE_MAX_EDGE.ac;
    const encoded = yield* Effect.sync(() => {
      const image = Electron.nativeImage.createFromBuffer(captureOutcome.success.png);
      return encodeLearnCaptureImage(image, maxEdge);
    });
    if (encoded === undefined) {
      const failed: DesktopLearnCaptureTargetResult = {
        captured: false,
        appName,
        windowTitle,
        reason: "capture-failed",
        error: "Could not encode the captured region.",
        ...(input?.checkStep === true ? { checkStep: true } : {}),
      };
      yield* revealTutorForSnap(failed, session);
      return failed;
    }

    const capturedAt = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
    const source: SnapShotSource = {
      kind: "snap-shot",
      capturedAt,
      appName: boundedSnapShotString(appName, 255) ?? "Region",
      windowTitle: boundedSnapShotString(windowTitle, 1_000) ?? "Selected region",
    };
    const capture: DesktopLearnCaptureTargetResult = {
      captured: true,
      appName,
      windowTitle,
      dataUrl: encoded.dataUrl,
      mimeType: "image/jpeg",
      imageSize: encoded.size,
      source,
      ...(input?.checkStep === true ? { checkStep: true } : {}),
    };
    yield* revealTutorForSnap(capture, session);
    return capture;
  });

  const takeSnap = Ref.getAndSet(pendingSnapRef, null).pipe(
    Effect.withSpan("DesktopLearnOverlay.takeSnap"),
  );

  const showBeacon = Effect.fn("DesktopLearnOverlay.showBeacon")(function* (
    input: DesktopLearnShowBeaconInput,
  ): Effect.fn.Return<DesktopLearnShowBeaconResult> {
    if (yield* Ref.get(desktopState.quitting)) return { shown: false, reason: "unsupported" };
    const { targetLock } = yield* Ref.get(stateRef);
    if (targetLock === null) return { shown: false, reason: "no-target" };
    // Bounds, minimized and full-screen state are read now, so a moved window still lines up.
    const probe = yield* probeTarget(targetLock, { scan: true });
    if (probe === null) return { shown: false, reason: "unsupported" };
    if (probe.target === null) return { shown: false, reason: "no-target" };
    if (probe.target.minimized) return { shown: false, reason: "minimized" };
    const exclusiveFullscreen = isExclusiveFullscreenNotificationState(probe.notificationState);
    if (exclusiveFullscreen) return { shown: false, reason: "fullscreen" };
    const target = probe.target;
    return yield* Effect.sync((): DesktopLearnShowBeaconResult => {
      try {
        const rect = resolveBeaconRect({
          box: input.box,
          imageSize: { width: input.imageWidth, height: input.imageHeight },
          currentWindowRectPhysical: target.rect,
          screen: Electron.screen,
          minimized: target.minimized,
          exclusiveFullscreen,
        });
        if (rect === null) return { shown: false, reason: "aspect-mismatch" };
        const display = Electron.screen.getDisplayMatching(rect);
        return beacon.show(rect, { id: display.id, bounds: display.bounds })
          ? { shown: true }
          : { shown: false, reason: "unsupported" };
      } catch {
        return { shown: false, reason: "unsupported" };
      }
    });
  });

  const readHyprlandUsableWidth = () =>
    execHyprctl(["monitors", "-j"], hostEnv).pipe(
      Effect.map((stdout) => {
        if (!stdout) return 1920;
        try {
          const parsed = JSON.parse(stdout) as unknown;
          if (!Array.isArray(parsed)) return 1920;
          const focused =
            parsed.find(
              (m): m is Record<string, unknown> =>
                typeof m === "object" &&
                m !== null &&
                (m as Record<string, unknown>).focused === true,
            ) ?? (parsed[0] as Record<string, unknown> | undefined);
          if (!focused) return 1920;
          const width = typeof focused.width === "number" ? focused.width : 1920;
          const scale = typeof focused.scale === "number" && focused.scale > 0 ? focused.scale : 1;
          const reserved = Array.isArray(focused.reserved) ? focused.reserved : [0, 0, 0, 0];
          const reservedX =
            (typeof reserved[0] === "number" ? reserved[0] : 0) +
            (typeof reserved[2] === "number" ? reserved[2] : 0);
          return Math.max(960, Math.round(width / scale) - reservedX);
        } catch {
          return 1920;
        }
      }),
    );

  const dockHuddleRail = Effect.fn("DesktopLearnOverlay.dockHuddleRail")(function* (
    target?: DesktopLearnTargetLockInput | null,
  ) {
    const workArea = yield* resolveWorkArea;
    if (target !== undefined) {
      // Docking onto a new target re-asks, exactly as applyTargetLock does.
      yield* revokeObservationInMemory();
    }
    let current = yield* withLiveTimer(yield* Ref.get(stateRef));
    if (target !== undefined) {
      current = setTargetLockState(current, target);
    }
    const rail = yield* ensureRailWindow(workArea);
    if (Option.isSome(rail) && !rail.value.isDestroyed() && readyWindows.has(rail.value)) {
      if (!rail.value.isVisible()) rail.value.show();
    }

    if (isHyprland) {
      const rawClients = yield* execHyprctl(["clients", "-j"], hostEnv);
      const clients = rawClients ? parseHyprlandClientsRaw(rawClients) : [];
      const selfPid = NodeProcess.pid;
      const railClient =
        clients.find((client) => client.title === LEARN_RAIL_WINDOW_TITLE) ??
        clients.find((client) => client.pid === selfPid) ??
        null;

      if (railClient !== null) {
        const effectiveLock = current.targetLock;
        const companionClient =
          effectiveLock !== null
            ? (clients.find(
                (client) =>
                  client.mapped &&
                  !client.hidden &&
                  client.address !== railClient.address &&
                  matchTargetWindow(effectiveLock, {
                    id: client.address,
                    appName: client.className || "Window",
                    title: client.title || client.className,
                    processId: client.pid > 0 ? client.pid : undefined,
                    platform: "linux",
                  }),
              ) ?? null)
            : null;

        let wasCompanionMoved = false;
        let companionOriginalWorkspaceId: number | null = null;
        if (companionClient !== null && companionClient.workspaceId !== railClient.workspaceId) {
          companionOriginalWorkspaceId = companionClient.workspaceId;
          yield* execHyprctl(
            [
              "dispatch",
              "movetoworkspacesilent",
              `${railClient.workspaceId},address:${companionClient.address}`,
            ],
            hostEnv,
          );
          wasCompanionMoved = true;
        }

        if ((yield* Ref.get(railRestoreRef)) === null) {
          yield* Ref.set(railRestoreRef, {
            mode: "hyprland",
            railAddress: railClient.address,
            previousRailWidth: railClient.width,
            companionAddress: companionClient?.address ?? null,
            companionOriginalWorkspaceId,
            wasCompanionMoved,
          });
        }

        if (!railClient.floating) {
          if (
            companionClient !== null &&
            !companionClient.floating &&
            railClient.x < companionClient.x
          ) {
            yield* execHyprctl(
              [
                "--batch",
                `dispatch focuswindow address:${railClient.address}; dispatch swapwindow r`,
              ],
              hostEnv,
            );
          }
          const usableWidth = yield* readHyprlandUsableWidth();
          const targetWidth = clampRailWidth(usableWidth, LEARN_RAIL_DEFAULT_WIDTH_PX);
          const dx = targetWidth - railClient.width;
          if (Math.abs(dx) > 16) {
            yield* execHyprctl(
              ["dispatch", "resizewindowpixel", `${dx} 0,address:${railClient.address}`],
              hostEnv,
            );
          }
        }

        if (companionClient !== null) {
          yield* execHyprctl(
            ["dispatch", "focuswindow", `address:${companionClient.address}`],
            hostEnv,
          );
        }
      }
    } else if (Option.isSome(rail) && !rail.value.isDestroyed()) {
      const currentBounds = rail.value.getBounds();
      if ((yield* Ref.get(railRestoreRef)) === null) {
        yield* Ref.set(railRestoreRef, {
          mode: "bounds",
          bounds: currentBounds,
          wasMaximized: rail.value.isMaximized(),
        });
      }
      const { railBounds } = computeSplitLayoutBounds(workArea, LEARN_RAIL_DEFAULT_WIDTH_PX);
      if (!rail.value.isFullScreen()) {
        if (rail.value.isMaximized()) rail.value.unmaximize();
        rail.value.setBounds(railBounds, environment.platform === "darwin");
      }
    }

    const docked = setRailDockedState(current, true);
    const next = target === undefined ? docked : yield* syncSnapGesture(docked);
    yield* Ref.set(stateRef, next);
    if (target !== undefined) yield* syncShortcuts(next);
    yield* broadcastState(next);
    return next;
  }, mutex.withPermits(1));

  const restoreHuddleRail = Effect.gen(function* () {
    yield* restoreRailInternal();
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = setRailDockedState(current, false);
    yield* Ref.set(stateRef, next);
    if (next !== current) {
      yield* broadcastState(next);
    }
    return next;
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.restoreHuddleRail"));

  const shutdown = Effect.gen(function* () {
    yield* revokeObservationInMemory();
    yield* unregisterShortcuts;
    yield* closeRegionPicker;
    yield* Effect.sync(() => {
      beacon.dispose();
      captureShield.dispose();
    });
    yield* Effect.sync(() => {
      if (!focusListenersAttached) return;
      focusListenersAttached = false;
      try {
        Electron.app?.removeListener?.("browser-window-focus", onWindowFocusChanged);
        Electron.app?.removeListener?.("browser-window-blur", onWindowFocusChanged);
      } catch {}
    });
    yield* Effect.sync(() => {
      accessibilityPool.close();
      regionSnapShotPool.close();
      appDiscoveryCache.clear();
    });
    yield* Effect.sync(() => {
      if (!displayListenersAttached) return;
      displayListenersAttached = false;
      try {
        Electron.screen?.removeListener?.("display-added", onDisplayChanged);
        Electron.screen?.removeListener?.("display-removed", onDisplayChanged);
        Electron.screen?.removeListener?.("display-metrics-changed", onDisplayChanged);
      } catch {}
    });
    yield* Ref.set(railRestoreRef, null);
    if (preferencesSavePending) {
      yield* savePreferences;
    }
    const current = yield* Ref.get(stateRef);
    const next = yield* syncSnapGesture(endHandsOnState(current));
    yield* Ref.set(stateRef, next);
    yield* Ref.set(pendingSnapRef, null);
    for (const surface of ["notch", "tutor", "rail"] as const) {
      liveSurfaceWindows.delete(surface);
      const win = yield* Ref.getAndSet(getSurfaceRef(surface), Option.none());
      if (Option.isSome(win) && !win.value.isDestroyed()) {
        win.value.destroy();
      }
    }
    notchInteractive = false;
    lastAppliedNotchShape = null;
  }).pipe(Effect.withSpan("DesktopLearnOverlay.shutdown"));

  // Locked or asleep, nobody is snapping: global shortcuts, gesture, and observation grants stop.
  const setAway = Effect.fn("DesktopLearnOverlay.setAway")(function* (away: boolean) {
    if (away) {
      yield* revokeObservationInMemory();
    }
    const current = yield* Ref.get(stateRef);
    const next = yield* refreshPresence(yield* syncSnapGesture(setAwayState(current, away)), {
      probe: !away,
    });
    yield* Ref.set(stateRef, next);
    yield* syncShortcuts(next);
    if (next.notchPresence !== current.notchPresence) yield* syncNotchWindow(next);
    yield* reshapeNotchForPrompt(current, next);
    if (next !== current) yield* broadcastState(next);
  }, mutex.withPermits(1));
  for (const [eventName, away] of [
    ["lock-screen", true],
    ["suspend", true],
    ["unlock-screen", false],
    ["resume", false],
  ] as const) {
    yield* powerMonitor.onSimpleEvent(eventName, () => runFork(setAway(away)));
  }

  yield* Effect.addFinalizer(() => shutdown);

  return DesktopLearnOverlay.of({
    getState,
    hydratePreferences,
    configureShortcuts,
    configureHideFromRecordings,
    startHandsOn,
    endHandsOn,
    returnToApp,
    updateNotch,
    setNotchPosition,
    setNotchInteractive,
    setNotchShape,
    setTutorMode,
    setTutorPosition,
    updateFocusTimer,
    listTargetWindows,
    discoverApps,
    setTargetLock,
    setQuickHelp,
    captureTargetContext,
    requestObservationSnapshot,
    resolveObservationRequest,
    revokeObservationGrant,
    snapToTutor,
    snapRegion,
    takeSnap,
    showBeacon,
    dockHuddleRail,
    restoreHuddleRail,
    shutdown,
  });
});

const make = makeWithOptions();

export const layer = Layer.effect(DesktopLearnOverlay, make);

/** Builds `DesktopLearnOverlay` with optional test hooks (e.g. deterministic observation probes). */
export const layerWithOptions = (options: DesktopLearnOverlayOptions) =>
  Layer.effect(DesktopLearnOverlay, makeWithOptions(options));
