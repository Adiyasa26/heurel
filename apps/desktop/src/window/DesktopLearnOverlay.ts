// @effect-diagnostics nodeBuiltinImport:off -- Hyprland split docking invokes hyprctl through Node child_process.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

import {
  DESKTOP_LEARN_SHORTCUTS,
  desktopLearnOverlayPreferencesEqual,
  desktopLearnOverlayPreferencesOf,
} from "@t3tools/contracts";
import type {
  DesktopLearnCaptureTargetResult,
  DesktopLearnFocusTimerActionInput,
  DesktopLearnNotchInteractiveInput,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchShapeInput,
  DesktopLearnNotchUpdateInput,
  DesktopLearnOverlayState,
  DesktopLearnShortcutAction,
  DesktopLearnStartHandsOnInput,
  DesktopLearnTargetLockInput,
  DesktopLearnTargetWindow,
  DesktopLearnTutorModeInput,
  DesktopLearnTutorPositionInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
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
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL,
  LEARN_OVERLAY_STATE_CHANGED_CHANNEL,
} from "../ipc/channels.ts";
import {
  captureTargetContext as runCaptureTargetContext,
  checkTargetLockConnected,
  listTargetWindows as runListTargetWindows,
  matchTargetWindow,
  resolveStartTargetLock,
} from "../snapShot/learnTargetLock.ts";
import {
  applyLearnOverlayPreferences,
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
  normalizeLearnShapeRects,
  resolveLiveFocusTimerState,
  selectLearnWorkArea,
  setNotchPositionState,
  setRailDockedState,
  setTargetLockState,
  setTutorModeState,
  setTutorPositionState,
  startHandsOnState,
  updateFocusTimerState,
  updateNotchState,
  type LearnRect,
} from "./learnOverlayMachine.ts";

/** Turns a keybinding chord such as `mod+shift+l` into an Electron accelerator. */
export function toElectronAccelerator(chord: string): string {
  return chord
    .split("+")
    .map((token) => {
      const part = token.trim().toLowerCase();
      if (part === "mod") return "CommandOrControl";
      if (part === "cmd" || part === "meta") return "Command";
      if (part === "ctrl") return "Control";
      if (part.length === 1) return part.toUpperCase();
      return part.slice(0, 1).toUpperCase() + part.slice(1);
    })
    .join("+");
}

export const LEARN_OVERLAY_SHORTCUTS = Object.fromEntries(
  Object.entries(DESKTOP_LEARN_SHORTCUTS).map(([action, chord]) => [
    action,
    toElectronAccelerator(chord),
  ]),
) as Record<DesktopLearnShortcutAction, string>;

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
    readonly startHandsOn: (
      input: DesktopLearnStartHandsOnInput,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly endHandsOn: Effect.Effect<DesktopLearnOverlayState>;
    readonly returnToApp: Effect.Effect<void>;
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
    readonly setTargetLock: (
      input: DesktopLearnTargetLockInput | null,
    ) => Effect.Effect<DesktopLearnOverlayState>;
    readonly captureTargetContext: Effect.Effect<DesktopLearnCaptureTargetResult>;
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

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopState = yield* DesktopState.DesktopState;
  const electronShell = yield* ElectronShell.ElectronShell;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const hostEnv = yield* HostProcess.Environment;
  const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const layerScope = yield* Effect.scope;
  const context = yield* Effect.context<DesktopLearnOverlayRuntimeServices>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);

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
  const mutex = yield* Semaphore.make(1);

  const readyWindows = new WeakSet<Electron.BrowserWindow>();
  const registeredAccelerators = new Set<string>();
  let notchInteractive = false;
  let lastAppliedNotchShape: readonly LearnRect[] | null = null;
  let preferencesSaveVersion = 0;
  let preferencesSavePending = false;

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
          if (!current.active || current.presentationMode !== "notch" || window.isDestroyed()) {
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
    for (const accelerator of registeredAccelerators) {
      try {
        Electron.globalShortcut?.unregister(accelerator);
      } catch {}
    }
    registeredAccelerators.clear();
  });

  const handleShortcut = Effect.fn("DesktopLearnOverlay.handleShortcut")(function* (
    action: DesktopLearnShortcutAction,
  ) {
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    if (!current.active) return;

    const workArea = yield* resolveWorkArea;
    let next = current;

    switch (action) {
      case "toggle-hands-on":
        return;
      case "check": {
        if (current.presentationMode === "notch") {
          next = updateNotchState(current, { expanded: true, tab: "check" });
          yield* Ref.set(stateRef, next);
          yield* syncNotchWindow(next, workArea);
        } else {
          next = updateNotchState(current, { railTab: "check" });
          yield* Ref.set(stateRef, next);
          yield* syncRailWindow(next, workArea, { focus: true });
        }
        break;
      }
      case "hint": {
        if (current.presentationMode === "notch") {
          next = updateNotchState(current, { expanded: true, tab: "hints" });
          yield* Ref.set(stateRef, next);
          yield* syncNotchWindow(next, workArea);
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
          next = setTutorModeState(current, { mode: nextMode }, workArea);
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

    if (next !== current) {
      yield* broadcastState(next);
    }
    yield* broadcastShortcutAction(action);
  }, mutex.withPermits(1));

  const registerShortcuts = Effect.sync(() => {
    const entries = Object.entries(LEARN_OVERLAY_SHORTCUTS) as ReadonlyArray<
      readonly [DesktopLearnShortcutAction, string]
    >;
    for (const [action, accelerator] of entries) {
      if (registeredAccelerators.has(accelerator)) continue;
      try {
        const registered = Electron.globalShortcut?.register(accelerator, () => {
          // The shortcut only exists while a session runs, so toggling ends it, like the Stop button.
          runFork(action === "toggle-hands-on" ? endHandsOn : handleShortcut(action));
        });
        if (registered) {
          registeredAccelerators.add(accelerator);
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

  const getState = Effect.gen(function* () {
    const current = yield* Ref.get(stateRef);
    return yield* withLiveTimer(current);
  }).pipe(Effect.withSpan("DesktopLearnOverlay.getState"));

  const hydratePreferences = Effect.gen(function* () {
    const { learnOverlay } = yield* appSettings.get;
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = applyLearnOverlayPreferences(current, learnOverlay);
    yield* Ref.set(stateRef, next);
    if (next !== current) {
      if (next.active) yield* syncAllWindows(next);
      yield* broadcastState(next);
    }
    return next;
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.hydratePreferences"));

  const applyStartHandsOn = Effect.fn("DesktopLearnOverlay.applyStartHandsOn")(function* (
    input: DesktopLearnStartHandsOnInput,
    windows: readonly DesktopLearnTargetWindow[] | null,
  ) {
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const started = startHandsOnState(current, input);
    const next =
      windows === null
        ? started
        : { ...started, targetLock: resolveStartTargetLock(started.targetLock, windows) };
    yield* Ref.set(stateRef, next);
    yield* registerShortcuts;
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

  const endHandsOn = Effect.gen(function* () {
    yield* unregisterShortcuts;
    yield* restoreRailInternal();
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const next = endHandsOnState(current);
    yield* Ref.set(stateRef, next);
    yield* syncAllWindows(next);
    if (next !== current) {
      yield* broadcastState(next);
    }
    return next;
  }).pipe(mutex.withPermits(1), Effect.withSpan("DesktopLearnOverlay.endHandsOn"));

  const returnToApp = Effect.gen(function* () {
    const main = yield* electronWindow.main;
    if (Option.isSome(main) && !main.value.isDestroyed()) {
      yield* electronWindow.reveal(main.value);
    }
  }).pipe(Effect.withSpan("DesktopLearnOverlay.returnToApp"));

  const updateNotch = Effect.fn("DesktopLearnOverlay.updateNotch")(function* (
    input: DesktopLearnNotchUpdateInput,
  ) {
    const workArea = yield* resolveWorkArea;
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const updated = updateNotchState(current, input);
    const next =
      input.xFraction === undefined
        ? updated
        : setNotchPositionState(updated, { xFraction: input.xFraction }, workArea);
    yield* Ref.set(stateRef, next);
    if (next.active) {
      yield* syncAllWindows(next, workArea);
      const notch = yield* liveWindow("notch");
      if (
        Option.isSome(notch) &&
        (next.notchExpandedWidth !== current.notchExpandedWidth ||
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
    const next = setTutorModeState(current, input, workArea);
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

  const applyTargetLock = Effect.fn("DesktopLearnOverlay.applyTargetLock")(function* (
    input: DesktopLearnTargetLockInput | null,
    windows: readonly DesktopLearnTargetWindow[] | null,
  ) {
    const current = yield* withLiveTimer(yield* Ref.get(stateRef));
    const initial = setTargetLockState(current, input);
    const next =
      windows !== null && initial.targetLock !== null
        ? { ...initial, targetLock: checkTargetLockConnected(initial.targetLock, windows) }
        : initial;
    yield* Ref.set(stateRef, next);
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

  const captureTargetContext = Effect.gen(function* () {
    const current = yield* Ref.get(stateRef);
    return yield* runCaptureTargetContext({
      platform: environment.platform,
      env: hostEnv,
      lock: current.targetLock,
      accessibilityWorkerPath,
    });
  }).pipe(Effect.withSpan("DesktopLearnOverlay.captureTargetContext"));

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

    const next = setRailDockedState(current, true);
    yield* Ref.set(stateRef, next);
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
    yield* unregisterShortcuts;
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
    const next = endHandsOnState(current);
    yield* Ref.set(stateRef, next);
    for (const surface of ["notch", "tutor", "rail"] as const) {
      const win = yield* Ref.getAndSet(getSurfaceRef(surface), Option.none());
      if (Option.isSome(win) && !win.value.isDestroyed()) {
        win.value.destroy();
      }
    }
    notchInteractive = false;
    lastAppliedNotchShape = null;
  }).pipe(Effect.withSpan("DesktopLearnOverlay.shutdown"));

  yield* Effect.addFinalizer(() => shutdown);

  return DesktopLearnOverlay.of({
    getState,
    hydratePreferences,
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
    setTargetLock,
    captureTargetContext,
    dockHuddleRail,
    restoreHuddleRail,
    shutdown,
  });
});

export const layer = Layer.effect(DesktopLearnOverlay, make);
