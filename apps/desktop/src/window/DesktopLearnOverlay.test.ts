import { assert, describe, it } from "@effect/vitest";
import type { DesktopLearnOverlayState, DesktopLearnTargetLock } from "@heurel/contracts/ipc";
import type { ClientSettings } from "@heurel/contracts/settings";
import * as HostProcess from "@heurel/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import type * as Electron from "electron";
import { beforeEach, vi } from "vite-plus/test";

const {
  shortcutRegisterMock,
  shortcutUnregisterMock,
  getAllDisplaysMock,
  getPrimaryDisplayMock,
  getCursorScreenPointMock,
  screenOnMock,
  screenRemoveListenerMock,
  desktopCapturerGetSourcesMock,
  loadEnumerationApiMock,
  loadForegroundApiMock,
  loadLearnWindowStateApiMock,
  activeWindowMock,
  appListeners,
  screenToDipRectMock,
  dipToScreenRectMock,
  getDisplayMatchingMock,
  nativeImageCreateFromBufferMock,
  accessibilityPool,
  regionSnapShotPool,
} = vi.hoisted(() => ({
  loadLearnWindowStateApiMock: vi.fn(),
  loadForegroundApiMock: vi.fn(),
  activeWindowMock: vi.fn(),
  appListeners: new Map<string, () => void>(),
  screenToDipRectMock: vi.fn(),
  dipToScreenRectMock: vi.fn(),
  getDisplayMatchingMock: vi.fn(),
  nativeImageCreateFromBufferMock: vi.fn(),
  accessibilityPool: {
    warm: vi.fn(),
    cool: vi.fn(),
    read: vi.fn(),
    close: vi.fn(),
  },
  regionSnapShotPool: {
    warm: vi.fn(),
    cool: vi.fn(),
    capture: vi.fn(),
    flushDwm: vi.fn(),
    close: vi.fn(),
  },
  loadEnumerationApiMock: vi.fn(),
  shortcutRegisterMock: vi.fn(),
  shortcutUnregisterMock: vi.fn(),
  getAllDisplaysMock: vi.fn(),
  getPrimaryDisplayMock: vi.fn(),
  getCursorScreenPointMock: vi.fn(),
  screenOnMock: vi.fn(),
  screenRemoveListenerMock: vi.fn(),
  desktopCapturerGetSourcesMock: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    on: (event: string, listener: () => void) => void appListeners.set(event, listener),
    removeListener: (event: string) => void appListeners.delete(event),
  },
  globalShortcut: {
    register: shortcutRegisterMock,
    unregister: shortcutUnregisterMock,
  },
  screen: {
    getAllDisplays: getAllDisplaysMock,
    getPrimaryDisplay: getPrimaryDisplayMock,
    getCursorScreenPoint: getCursorScreenPointMock,
    on: screenOnMock,
    removeListener: screenRemoveListenerMock,
    screenToDipRect: screenToDipRectMock,
    dipToScreenRect: dipToScreenRectMock,
    getDisplayMatching: getDisplayMatchingMock,
  },
  BrowserWindow: { getAllWindows: () => [] },
  desktopCapturer: {
    getSources: desktopCapturerGetSourcesMock,
  },
  nativeImage: {
    createFromBuffer: nativeImageCreateFromBufferMock,
  },
}));

vi.mock("../snapShot/SnapShotAccessibilityProcess.ts", () => ({
  makeSnapShotAccessibilityProcessPool: () => accessibilityPool,
}));

vi.mock("../snapShot/RegionSnapShot.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../snapShot/RegionSnapShot.ts")>()),
  makeRegionSnapShotPool: () => regionSnapShotPool,
}));

vi.mock("../electron/WindowsLearnWindowState.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../electron/WindowsLearnWindowState.ts")>()),
  loadWindowsLearnWindowStateApi: loadLearnWindowStateApiMock,
}));

vi.mock("../snapShot/ActiveWindow.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../snapShot/ActiveWindow.ts")>()),
  activeWindow: activeWindowMock,
}));

vi.mock("../electron/WindowsForeground.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../electron/WindowsForeground.ts")>()),
  loadWindowsForegroundApi: loadForegroundApiMock,
  loadWindowsWindowEnumerationApi: loadEnumerationApiMock,
}));

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import {
  LEARN_OVERLAY_EVENT_CHANNEL,
  LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL,
  LEARN_OVERLAY_STATE_CHANGED_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import * as DesktopLearnOverlay from "./DesktopLearnOverlay.ts";

/**
 * Stands in for SnapShot's gesture hand-off: `watching` is whether SnapShot's own shortcut runs,
 * `canWatch` whether a handed-off gesture could start one (false on a Wayland portal session).
 */
function makeFakeSnapShot(options: { readonly snapShotEnabled?: boolean; canWatch?: boolean }) {
  const fake = {
    handler: null as (() => void) | null,
    watching: options.snapShotEnabled === true,
    handOffs: [] as Array<"set" | "clear">,
  };
  const service = {
    setGestureHandler: (handler: (() => void) | null) =>
      Effect.sync(() => {
        fake.handOffs.push(handler === null ? "clear" : "set");
        fake.handler = handler;
        if (options.snapShotEnabled !== true)
          fake.watching = handler !== null && options.canWatch !== false;
        return fake.watching ? ("active" as const) : ("unavailable" as const);
      }),
  } as unknown as DesktopSnapShot.DesktopSnapShot["Service"];
  return { fake, service };
}

interface FakeWindowRecord {
  readonly options: Electron.BrowserWindowConstructorOptions;
  readonly behavior: unknown;
  readonly window: Electron.BrowserWindow;
  readonly sendMock: ReturnType<typeof vi.fn>;
  readonly loadUrlMock: ReturnType<typeof vi.fn>;
  readonly showMock: ReturnType<typeof vi.fn>;
  readonly showInactiveMock: ReturnType<typeof vi.fn>;
  readonly hideMock: ReturnType<typeof vi.fn>;
  readonly focusMock: ReturnType<typeof vi.fn>;
  readonly destroyMock: ReturnType<typeof vi.fn>;
  readonly setBoundsMock: ReturnType<typeof vi.fn>;
  readonly setIgnoreMouseEventsMock: ReturnType<typeof vi.fn>;
  readonly setFocusableMock: ReturnType<typeof vi.fn>;
  readonly setShapeMock: ReturnType<typeof vi.fn>;
  readonly setContentProtectionMock: ReturnType<typeof vi.fn>;
  readonly setAlwaysOnTopMock: ReturnType<typeof vi.fn>;
  readonly minimizeMock: ReturnType<typeof vi.fn>;
  readonly emit: (event: string) => void;
  readonly emitWebContents: (event: string, ...args: ReadonlyArray<unknown>) => void;
  /** Stands in for the renderer moving its own page, which never goes through loadURL. */
  readonly setUrl: (url: string) => void;
}

let nextFakeWindowId = 100;

function makeFakeWindow(
  options: Electron.BrowserWindowConstructorOptions,
  behavior?: unknown,
): FakeWindowRecord {
  const listeners = new Map<string, Array<(...args: ReadonlyArray<unknown>) => void>>();
  const webListeners = new Map<string, Array<(...args: ReadonlyArray<unknown>) => void>>();
  const id = (nextFakeWindowId += 1);
  let destroyed = false;
  let currentUrl = "";
  let visible = false;
  let bounds = {
    x: options.x ?? 0,
    y: options.y ?? 0,
    width: options.width ?? 720,
    height: options.height ?? 440,
  };
  let resizable = options.resizable ?? true;
  let minimized = false;

  const sendMock = vi.fn();
  const loadUrlMock = vi.fn((url: string) => {
    currentUrl = url;
    return Promise.resolve();
  });
  const showMock = vi.fn(() => {
    visible = true;
  });
  const showInactiveMock = vi.fn(() => {
    visible = true;
  });
  const hideMock = vi.fn(() => {
    visible = false;
  });
  const focusMock = vi.fn();
  const setBoundsMock = vi.fn((next: Electron.Rectangle) => {
    bounds = { ...next };
  });
  const setIgnoreMouseEventsMock = vi.fn();
  const setFocusableMock = vi.fn();
  const setShapeMock = vi.fn();
  const setContentProtectionMock = vi.fn();
  const setAlwaysOnTopMock = vi.fn();
  const minimizeMock = vi.fn(() => {
    minimized = true;
  });
  const destroyMock = vi.fn(() => {
    destroyed = true;
    visible = false;
  });

  type Listener = (...args: ReadonlyArray<unknown>) => void;
  const addListener = (map: Map<string, Array<Listener>>, event: string, cb: Listener) => {
    const list = map.get(event) ?? [];
    list.push(cb);
    map.set(event, list);
  };

  const window = {
    id,
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isMinimized: () => minimized,
    minimize: minimizeMock,
    restore: () => {
      minimized = false;
    },
    isMaximized: () => false,
    isFullScreen: () => false,
    isResizable: () => resizable,
    setResizable: (value: boolean) => {
      resizable = value;
    },
    getBounds: () => ({ ...bounds }),
    getNormalBounds: () => ({ ...bounds }),
    getSize: () => [bounds.width, bounds.height],
    getNativeWindowHandle: () => {
      const buf = Buffer.alloc(8);
      buf.writeBigUInt64LE(BigInt(id));
      return buf;
    },
    getMediaSourceId: () => `window:${id}:0`,
    setBounds: setBoundsMock,
    show: showMock,
    showInactive: showInactiveMock,
    hide: hideMock,
    focus: focusMock,
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    destroy: destroyMock,
    moveTop: vi.fn(),
    setAlwaysOnTop: setAlwaysOnTopMock,
    setContentProtection: setContentProtectionMock,
    setVisibleOnAllWorkspaces: vi.fn(),
    setIgnoreMouseEvents: setIgnoreMouseEventsMock,
    setFocusable: setFocusableMock,
    setShape: setShapeMock,
    loadURL: loadUrlMock,
    on: (event: string, cb: Listener) => addListener(listeners, event, cb),
    once: (event: string, cb: Listener) => addListener(listeners, event, cb),
    webContents: {
      send: sendMock,
      on: (event: string, cb: Listener) => addListener(webListeners, event, cb),
      getURL: () => currentUrl,
      once: (event: string, cb: Listener) => addListener(webListeners, event, cb),
      setWindowOpenHandler: vi.fn(),
    },
  } as unknown as Electron.BrowserWindow;

  return {
    options,
    behavior,
    window,
    sendMock,
    loadUrlMock,
    showMock,
    showInactiveMock,
    hideMock,
    focusMock,
    destroyMock,
    setBoundsMock,
    setIgnoreMouseEventsMock,
    setFocusableMock,
    setShapeMock,
    setContentProtectionMock,
    setAlwaysOnTopMock,
    minimizeMock,
    emit: (event) => {
      // Electron emits "closed" once the window is gone.
      if (event === "closed") destroyed = true;
      for (const cb of listeners.get(event) ?? []) cb();
    },
    emitWebContents: (event, ...args) => {
      for (const cb of webListeners.get(event) ?? []) cb(...args);
    },
    setUrl: (url) => {
      currentUrl = url;
    },
  };
}

function makeTestHarness(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = {},
  settings: DesktopAppSettings.DesktopSettings = DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
  snapShotOptions: Parameters<typeof makeFakeSnapShot>[0] = {},
  initialClientSettings: Option.Option<ClientSettings> = Option.none(),
  overlayOptions?: DesktopLearnOverlay.DesktopLearnOverlayOptions,
) {
  const createdWindows: FakeWindowRecord[] = [];
  const mainRecord = makeFakeWindow({ width: 1200, height: 800 });
  const revealMainMock = vi.fn(() => Effect.void);
  const snapShot = makeFakeSnapShot(snapShotOptions);
  // Fires the power monitor's lock, unlock, sleep, and wake events as a test asks.
  const powerListeners = new Map<string, () => void>();
  const emitPowerEvent = (eventName: "lock-screen" | "unlock-screen" | "suspend" | "resume") =>
    powerListeners.get(eventName)?.();
  const power = { onBattery: false };

  const overlayLayer =
    overlayOptions === undefined
      ? DesktopLearnOverlay.layer
      : DesktopLearnOverlay.layerWithOptions(overlayOptions);

  const layer = overlayLayer.pipe(
    Layer.provideMerge(DesktopAppSettings.layerTest(settings)),
    Layer.provideMerge(DesktopClientSettings.layerTest(initialClientSettings)),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
          platform,
          isDevelopment: true,
          dirname: "/app/dist-electron",
          preloadPath: "/app/dist-electron/preload.cjs",
        } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
        Layer.effect(
          DesktopState.DesktopState,
          Effect.map(
            Ref.make(false),
            (quitting) =>
              ({
                quitting,
              }) as unknown as DesktopState.DesktopState["Service"],
          ),
        ),
        Layer.succeed(ElectronShell.ElectronShell, {
          openExternal: () => Effect.succeed(true),
        } as unknown as ElectronShell.ElectronShell["Service"]),
        Layer.succeed(ElectronWindow.ElectronWindow, {
          create: (options: Electron.BrowserWindowConstructorOptions, behavior?: unknown) =>
            Effect.sync(() => {
              const record = makeFakeWindow(options, behavior);
              createdWindows.push(record);
              return record.window;
            }),
          main: Effect.succeedSome(mainRecord.window),
          reveal: revealMainMock,
        } as unknown as ElectronWindow.ElectronWindow["Service"]),
        Layer.succeed(HostProcess.Environment, env),
        Layer.succeed(DesktopSnapShot.DesktopSnapShot, snapShot.service),
        Layer.succeed(ElectronPowerMonitor.ElectronPowerMonitor, {
          isOnBatteryPower: Effect.sync(() => power.onBattery),
          onSimpleEvent: (eventName: string, listener: () => void) =>
            Effect.acquireRelease(
              Effect.sync(() => void powerListeners.set(eventName, listener)),
              () => Effect.sync(() => void powerListeners.delete(eventName)),
            ),
        } as unknown as ElectronPowerMonitor.ElectronPowerMonitor["Service"]),
      ),
    ),
  );

  return {
    layer,
    createdWindows,
    mainRecord,
    revealMainMock,
    snapShot: snapShot.fake,
    emitPowerEvent,
    power,
  };
}

/** The shell and target window the stubbed `WindowsLearnWindowState` reports. */
const windowState = {
  notificationState: 5 as number | null,
  foreground: 1n,
  foregroundProcessId: 4242,
  minimized: false,
  frame: { x: 0, y: 100, width: 800, height: 600 },
  queries: 0,
};

/** Resolves with the next state the overlay broadcasts that matches `accept`. */
function nextBroadcast(
  record: FakeWindowRecord,
  accept: (state: DesktopLearnOverlayState) => boolean,
): Promise<DesktopLearnOverlayState> {
  return new Promise((resolve) => {
    record.sendMock.mockImplementation((channel: string, payload: unknown) => {
      if (
        channel === LEARN_OVERLAY_STATE_CHANGED_CHANNEL &&
        accept(payload as DesktopLearnOverlayState)
      ) {
        resolve(payload as DesktopLearnOverlayState);
      }
    });
  });
}

describe("DesktopLearnOverlay", () => {
  const registeredCallbacks = new Map<string, () => void>();

  beforeEach(() => {
    registeredCallbacks.clear();
    shortcutRegisterMock.mockReset().mockImplementation((accel: string, cb: () => void) => {
      registeredCallbacks.set(accel, cb);
      return true;
    });
    shortcutUnregisterMock.mockReset().mockImplementation((accel: string) => {
      registeredCallbacks.delete(accel);
    });
    const display = {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    };
    getAllDisplaysMock.mockReset().mockReturnValue([display]);
    getPrimaryDisplayMock.mockReset().mockReturnValue(display);
    getCursorScreenPointMock.mockReset().mockReturnValue({ x: 960, y: 540 });
    screenOnMock.mockReset();
    screenRemoveListenerMock.mockReset();
    desktopCapturerGetSourcesMock.mockReset().mockResolvedValue([]);
    screenToDipRectMock.mockReset().mockImplementation((_window: null, rect: unknown) => rect);
    getDisplayMatchingMock
      .mockReset()
      .mockReturnValue({ id: 7, bounds: { x: 0, y: 0, width: 1920, height: 1080 } });
    windowState.notificationState = 5;
    windowState.foreground = 1n;
    windowState.foregroundProcessId = 4242;
    windowState.minimized = false;
    windowState.frame = { x: 0, y: 100, width: 800, height: 600 };
    windowState.queries = 0;
    loadLearnWindowStateApiMock.mockReset().mockResolvedValue({
      queryUserNotificationState: () => {
        windowState.queries += 1;
        return windowState.notificationState;
      },
      getForegroundWindow: () => windowState.foreground,
      getWindowThreadAndProcessId: () => ({
        threadId: 1,
        processId: windowState.foregroundProcessId,
      }),
      getProcessImagePath: () => "C:/Games/game.exe",
      isWindow: (handle: bigint) => handle === 1n,
      isWindowMinimized: () => windowState.minimized,
      getWindowFrameBounds: () => windowState.frame,
    });
    accessibilityPool.warm.mockReset();
    accessibilityPool.cool.mockReset();
    accessibilityPool.close.mockReset();
    accessibilityPool.read.mockReset().mockReturnValue({
      started: Promise.resolve(),
      result: Promise.resolve({ accessibleText: "Render button" }),
    });
    activeWindowMock.mockReset().mockResolvedValue(undefined);
    loadForegroundApiMock.mockReset().mockResolvedValue({
      getForegroundWindow: () => 0n,
      getWindowThreadAndProcessId: () => ({ threadId: 0, processId: 0 }),
      getWindowRect: () => undefined,
      getWindowText: () => "",
      getProcessImagePath: () => "",
    });
    loadEnumerationApiMock.mockReset().mockResolvedValue({
      getTopWindow: () => 1n,
      getNextWindow: () => 0n,
      getOwnerWindow: () => 0n,
      isWindowVisible: () => true,
      getExtendedStyle: () => 0,
      isWindowCloaked: () => false,
      getWindowText: () => "scene.blend - Blender",
      getWindowThreadAndProcessId: () => ({ threadId: 1, processId: 4242 }),
      getWindowRect: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      getProcessImagePath: () => "C:/Blender/blender.exe",
    });
  });

  it("maps the shared Learn chords to Electron accelerators", () => {
    assert.equal(
      DesktopLearnOverlay.toElectronAccelerator("mod+shift+l"),
      "CommandOrControl+Shift+L",
    );
    assert.deepEqual(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS, {
      "toggle-hands-on": "CommandOrControl+Shift+L",
      check: "CommandOrControl+Shift+C",
      hint: "CommandOrControl+Shift+H",
      "toggle-tutor": "CommandOrControl+Shift+T",
      snap: null,
    });
    assert.deepEqual(
      DesktopLearnOverlay.resolveLearnOverlayAccelerators({
        hint: null,
        snap: "mod+alt+s",
      }),
      {
        "toggle-hands-on": "CommandOrControl+Shift+L",
        check: "CommandOrControl+Shift+C",
        hint: null,
        "toggle-tutor": "CommandOrControl+Shift+T",
        snap: "CommandOrControl+Alt+S",
      },
    );
  });

  it.effect("ends the session from the global Hands-On toggle, like the Stop button", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      const toggle = registeredCallbacks.get(
        DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS["toggle-hands-on"]!,
      );
      assert.isDefined(toggle);
      toggle!();
      yield* overlay.updateNotch({});
      const after = yield* overlay.getState;
      assert.isFalse(after.active);
      assert.equal(registeredCallbacks.size, 0);
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("encodes a snap at the battery long edge while on battery power", () => {
    const harness = makeTestHarness("win32");
    harness.power.onBattery = true;
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const resize = vi.fn((size: Electron.ResizeOptions) => ({
        getSize: () => ({ width: size.width ?? 0, height: size.height ?? 0 }),
        toJPEG: () => Buffer.from("jpeg"),
      }));
      desktopCapturerGetSourcesMock.mockResolvedValue([
        {
          id: "window:1:0",
          name: "scene.blend - Blender",
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 1_600, height: 1_000 }),
            resize,
          },
        },
      ]);

      const captured = yield* overlay.captureTargetContext;
      assert.isTrue(captured.captured);
      assert.deepEqual(resize.mock.calls[0]?.[0], { width: 1_280, height: 800, quality: "best" });
      assert.deepInclude(accessibilityPool.read.mock.calls.at(-1)?.[0], {
        imageSize: { width: 1_280, height: 800 },
      });
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("keeps the accessibility reader warm only while Hands-On runs", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      assert.equal(accessibilityPool.warm.mock.calls.length, 1);
      desktopCapturerGetSourcesMock.mockResolvedValue([
        {
          id: "window:1:0",
          name: "scene.blend - Blender",
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 800, height: 600 }),
            resize: () => {
              throw new Error("already small enough");
            },
            toJPEG: () => Buffer.from("jpeg"),
          },
        },
      ]);

      const captured = yield* overlay.captureTargetContext;
      assert.isTrue(captured.captured);
      assert.equal(captured.source?.accessibleText, "Render button");
      assert.deepInclude(accessibilityPool.read.mock.calls[0]?.[0], {
        windowLookup: "pid",
        imageSize: { width: 800, height: 600 },
      });
      assert.equal(accessibilityPool.cool.mock.calls.length, 0);

      yield* overlay.endHandsOn;
      assert.equal(accessibilityPool.cool.mock.calls.length, 1);
      // A capture outside a session leaves no reader idling behind it.
      yield* overlay.captureTargetContext;
      assert.equal(accessibilityPool.cool.mock.calls.length, 2);
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("holds the SnapShot gesture for the whole session, even with SnapShot off", () => {
    const harness = makeTestHarness("win32");
    const { snapShot, mainRecord } = harness;
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const started = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: null,
      });
      // The notch rests closed, and the gesture already snaps into its tutor.
      assert.isFalse(started.notchExpanded);
      assert.equal(started.notchMode, "wide");
      assert.equal(started.snapGesture, "active");
      assert.isTrue(snapShot.watching);

      const opened = nextBroadcast(mainRecord, (state) => state.notchTutorOpen === true);
      snapShot.handler!();
      const openedState = yield* Effect.promise(() => opened);
      assert.isFalse(openedState.notchExpanded);
      assert.isNotNull(yield* overlay.takeSnap);

      yield* overlay.updateNotch({ expanded: false });
      assert.equal((yield* overlay.getState).snapGesture, "active");
      assert.isTrue(snapShot.watching);

      desktopCapturerGetSourcesMock.mockResolvedValue([
        {
          id: "window:1:0",
          name: "scene.blend - Blender",
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 800, height: 600 }),
            resize: () => {
              throw new Error("already small enough");
            },
            toJPEG: () => Buffer.from("jpeg"),
          },
        },
      ]);
      const notch = harness.createdWindows[0]!;
      notch.emit("ready-to-show");
      // The snap opened the Tutor window beside the notch, and that window takes the capture.
      const tutor = harness.createdWindows[1]!;
      tutor.emit("ready-to-show");
      const delivered = new Promise<unknown>((resolve) => {
        tutor.sendMock.mockImplementation((channel: string, payload: unknown) => {
          if (channel === LEARN_OVERLAY_EVENT_CHANNEL) resolve(payload);
        });
      });
      snapShot.handler!();
      const event = yield* Effect.promise(() => delivered);
      assert.deepInclude(event, { type: "learn-snap" });
      assert.deepInclude(yield* overlay.getState, { notchExpanded: false, notchTutorOpen: true });
      assert.equal(harness.createdWindows.length, 2);
      // The tutor takes the capture once, whether or not it heard the event.
      const taken = yield* overlay.takeSnap;
      assert.isTrue(taken?.captured);
      assert.equal(taken?.source?.kind, "snap-shot");
      assert.isNull(yield* overlay.takeSnap);

      yield* overlay.updateNotch({ tutorOpen: false });
      assert.isFalse(tutor.window.isVisible());
      assert.isNotNull(snapShot.handler);
      assert.isTrue(snapShot.watching);
      yield* overlay.endHandsOn;
      assert.isNull(snapShot.handler);
      assert.isFalse(snapShot.watching);
      assert.isUndefined((yield* overlay.getState).snapGesture);
      assert.deepEqual(snapShot.handOffs, ["set", "clear"]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("reports a gesture it cannot watch so the surfaces show the Snap button", () => {
    const harness = makeTestHarness("win32", {}, DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS, {
      canWatch: false,
    });
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const state = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: null,
      });
      assert.equal(state.snapGesture, "unavailable");
      // A Snap button still captures and opens the tutor without the gesture.
      const capture = yield* overlay.snapToTutor();
      assert.deepEqual(yield* overlay.takeSnap, capture);
      assert.isUndefined(capture.checkStep);
      // A Check on a step no command can check marks its snap for the tutor to grade.
      const checkSnap = yield* overlay.snapToTutor({ checkStep: true });
      assert.isTrue(checkSnap.checkStep);
      assert.isTrue((yield* overlay.takeSnap)?.checkStep);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("drops a snap whose capture outlives its session", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      // Holds the capture at desktopCapturer until the test has ended the session.
      const slowCapture = () => {
        let release: (sources: unknown[]) => void = () => {};
        const reached = new Promise<void>((resolveReached) => {
          desktopCapturerGetSourcesMock.mockImplementationOnce(() => {
            resolveReached();
            return new Promise((resolve) => {
              release = resolve;
            });
          });
        });
        return { reached, release: () => release([]) };
      };

      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      const beforeEnd = slowCapture();
      const lateSnap = yield* Effect.forkChild(overlay.snapToTutor());
      yield* Effect.promise(() => beforeEnd.reached);
      yield* overlay.endHandsOn;
      beforeEnd.release();
      yield* Fiber.join(lateSnap);
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      assert.isNull(yield* overlay.takeSnap);

      // Even when the next session has already started by the time the capture lands.
      const acrossSessions = slowCapture();
      const staleSnap = yield* Effect.forkChild(overlay.snapToTutor());
      yield* Effect.promise(() => acrossSessions.reached);
      yield* overlay.endHandsOn;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      acrossSessions.release();
      yield* Fiber.join(staleSnap);
      assert.isNull(yield* overlay.takeSnap);
      assert.isFalse((yield* overlay.getState).notchExpanded);
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("goes away on lock or sleep, dropping the gesture until the learner returns", () => {
    const harness = makeTestHarness("win32");
    const { snapShot, emitPowerEvent, mainRecord } = harness;
    // The power event forks its update, so the test awaits the state it broadcasts.
    const emitAndSettle = (
      eventName: Parameters<typeof emitPowerEvent>[0],
    ): Effect.Effect<DesktopLearnOverlayState> =>
      Effect.promise(() => {
        const broadcast = new Promise<DesktopLearnOverlayState>((resolve) => {
          mainRecord.sendMock.mockImplementation((channel: string, payload: unknown) => {
            if (channel === LEARN_OVERLAY_STATE_CHANGED_CHANNEL) {
              resolve(payload as DesktopLearnOverlayState);
            }
          });
        });
        emitPowerEvent(eventName);
        return broadcast;
      });
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      assert.isFalse((yield* overlay.getState).away);
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      assert.isTrue(snapShot.watching);

      for (const [leave, back] of [
        ["lock-screen", "unlock-screen"],
        ["suspend", "resume"],
      ] as const) {
        const away = yield* emitAndSettle(leave);
        assert.isTrue(away.away);
        assert.isUndefined(away.snapGesture);
        assert.isNull(snapShot.handler);
        assert.isFalse(snapShot.watching);

        const returned = yield* emitAndSettle(back);
        assert.isFalse(returned.away);
        assert.equal(returned.snapGesture, "active");
        assert.isTrue(snapShot.watching);
      }
      assert.deepEqual(snapShot.handOffs, ["set", "clear", "set", "clear", "set"]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("locks a picked window without rescanning, and verifies a lock by app name", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      const scansAtStart = loadEnumerationApiMock.mock.calls.length;

      const picked = yield* overlay.setTargetLock({
        appName: "blender",
        windowId: "hwnd:1",
        processId: 4242,
        windowTitleContains: "scene.blend - Blender",
      });
      assert.equal(loadEnumerationApiMock.mock.calls.length, scansAtStart);
      assert.isTrue(picked.targetLock?.connected);

      const byName = yield* overlay.setTargetLock({ appName: "Figma" });
      assert.equal(loadEnumerationApiMock.mock.calls.length, scansAtStart + 1);
      assert.isFalse(byName.targetLock?.connected);

      const unlocked = yield* overlay.setTargetLock(null);
      assert.isNull(unlocked.targetLock);
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("locks the open work app when a session starts without a target", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const started = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: null,
      });
      assert.deepEqual(started.targetLock, {
        appName: "blender",
        windowId: "hwnd:1",
        processId: 4242,
        connected: true,
        lastSeenTitle: "scene.blend - Blender",
      });
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("checks a requested target against the open windows instead of assuming it", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const missing = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: { appName: "Figma" },
      });
      assert.deepEqual(missing.targetLock, { appName: "Figma", connected: false });
      yield* overlay.endHandsOn;

      const open = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: { appName: "Blender" },
      });
      assert.isTrue(open.targetLock?.connected);
      assert.equal(open.targetLock?.lastSeenTitle, "scene.blend - Blender");
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("minimizes Heurel once per session when Hands-On starts in the notch", () => {
    const { layer, mainRecord } = makeTestHarness("win32");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      assert.equal(mainRecord.minimizeMock.mock.calls.length, 1);

      // Restored from the taskbar, then the same session switches module: it stays open.
      (mainRecord.window as unknown as { restore: () => void }).restore();
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", activeNodeSlug: "next" });
      assert.equal(mainRecord.minimizeMock.mock.calls.length, 1);

      yield* overlay.endHandsOn;
      yield* overlay.updateNotch({ autoMinimizeOnHandsOn: false });
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      assert.equal(mainRecord.minimizeMock.mock.calls.length, 1);
      assert.isFalse(
        (yield* DesktopAppSettings.DesktopAppSettings.pipe(
          Effect.flatMap((settings) => settings.get),
        )).learnOverlay.autoMinimizeOnHandsOn,
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect("never minimizes Heurel for the Linux companion, an ordinary window beside it", () => {
    const { layer, mainRecord } = makeTestHarness("linux");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      assert.equal(mainRecord.minimizeMock.mock.calls.length, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "floats one transparent notch on win32, focusable only while its composer has focus",
    () =>
      Effect.gen(function* () {
        const { layer, createdWindows, mainRecord } = makeTestHarness("win32");
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay.pipe(Effect.provide(layer));

        const initial = yield* overlay.getState;
        assert.equal(initial.presentationMode, "notch");
        assert.isFalse(initial.active);

        const started = yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          courseId: "rust-basics",
          activeNodeSlug: "ownership",
        });
        assert.isTrue(started.active);
        assert.equal(createdWindows.length, 1);
        const notch = createdWindows[0]!;
        assert.equal(notch.options.frame, false);
        assert.equal(notch.options.transparent, true);
        assert.equal(notch.options.focusable, false);
        assert.equal(notch.loadUrlMock.mock.calls[0]?.[0], "heurel-dev://app/#/learn-notch");
        assert.equal(shortcutRegisterMock.mock.calls.length, 4);

        // Hovering takes the pointer but never focus from the target app.
        yield* overlay.setNotchInteractive({ interactive: true });
        assert.deepEqual(notch.setIgnoreMouseEventsMock.mock.calls.at(-1), [false, undefined]);
        assert.equal(notch.setFocusableMock.mock.calls.length, 0);

        // Only a focused tutor composer makes the notch take keys, and blurring it gives them back.
        yield* overlay.setNotchFocusable({ focusable: true });
        assert.equal(notch.setFocusableMock.mock.calls.at(-1)?.[0], true);
        assert.equal(notch.focusMock.mock.calls.length, 1);
        yield* overlay.setNotchFocusable({ focusable: true });
        assert.equal(notch.setFocusableMock.mock.calls.length, 1);
        yield* overlay.setNotchFocusable({ focusable: false });
        assert.equal(notch.setFocusableMock.mock.calls.at(-1)?.[0], false);

        // The renderer has shaped the resting notch, so opening it must resize that shape.
        yield* overlay.setNotchShape({ rects: [] });
        const shapesBeforeCheck = notch.setShapeMock.mock.calls.length;
        const focusesBeforeCheck = notch.focusMock.mock.calls.length;

        // Check only tells the renderer: a snap must find the target app still in front.
        const checkShortcut = registeredCallbacks.get(
          DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS.check!,
        );
        assert.isDefined(checkShortcut);
        checkShortcut!();
        // Let the forked shortcut handler complete via a sequenced state read on the same service
        yield* overlay.updateNotch({});
        const afterCheck = yield* overlay.getState;
        assert.isFalse(afterCheck.notchExpanded);
        assert.equal(afterCheck.notchTab, "step");
        assert.equal(notch.setShapeMock.mock.calls.length, shapesBeforeCheck);
        assert.equal(notch.focusMock.mock.calls.length, focusesBeforeCheck);
        assert.isTrue(
          mainRecord.sendMock.mock.calls.some(
            ([channel, payload]) =>
              channel === LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL && payload === "check",
          ),
        );

        // Hint opens its own tab, expanding the notch it has shaped.
        registeredCallbacks.get(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS.hint!)!();
        yield* overlay.updateNotch({});
        const afterHint = yield* overlay.getState;
        assert.isTrue(afterHint.notchExpanded);
        assert.equal(afterHint.notchTab, "hints");
        assert.isAbove(notch.setShapeMock.mock.calls.length, shapesBeforeCheck);

        // The tutor shortcut opens the Tutor window beside the notch, folding the open notch away.
        notch.emit("ready-to-show");
        yield* overlay.updateNotch({});
        const shapesBeforeTutor = notch.setShapeMock.mock.calls.length;
        registeredCallbacks.get(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS["toggle-tutor"]!)!();
        yield* overlay.updateNotch({});
        assert.deepInclude(yield* overlay.getState, {
          active: true,
          notchExpanded: false,
          notchTutorOpen: true,
        });
        assert.isAbove(notch.setShapeMock.mock.calls.length, shapesBeforeTutor);
        assert.equal(createdWindows.length, 2);
        const tutor = createdWindows[1]!;
        assert.equal(tutor.loadUrlMock.mock.calls[0]?.[0], "heurel-dev://app/#/learn-companion");
        tutor.emit("ready-to-show");
        yield* overlay.updateNotch({});
        assert.isTrue(tutor.window.isVisible());
        assert.isTrue(notch.window.isVisible());
        // Again closes only the Tutor window; the session and its notch carry on.
        registeredCallbacks.get(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS["toggle-tutor"]!)!();
        yield* overlay.updateNotch({});
        assert.deepInclude(yield* overlay.getState, { active: true, notchTutorOpen: false });
        assert.isFalse(tutor.window.isVisible());
        assert.isTrue(notch.window.isVisible());
        // A third press brings the same window back, focused.
        registeredCallbacks.get(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS["toggle-tutor"]!)!();
        yield* overlay.updateNotch({});
        assert.isTrue(tutor.window.isVisible());
        assert.equal(tutor.focusMock.mock.calls.length, 1);
        assert.equal(createdWindows.length, 2);

        // Focus timer advances cleanly with TestClock
        yield* overlay.updateFocusTimer({ action: "start" });
        yield* TestClock.adjust("5 seconds");
        const timerState = yield* overlay.getState;
        assert.equal(timerState.focusTimer.remainingSec, 1495);

        // End hands-on unregisters shortcuts and hides auxiliary windows
        const ended = yield* overlay.endHandsOn;
        assert.isFalse(ended.active);
        assert.notProperty(ended, "notchTutorOpen");
        assert.isFalse(tutor.window.isVisible());
        assert.equal(shortcutUnregisterMock.mock.calls.length, 4);

        // Shutdown destroys auxiliary windows cleanly
        yield* overlay.shutdown;
        assert.equal(notch.destroyMock.mock.calls.length, 1);
      }),
  );

  it.effect("opens an ordinary companion window on linux and never a floating notch", () => {
    const { layer, createdWindows } = makeTestHarness("linux");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;

      const started = yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      assert.equal(started.presentationMode, "companion");
      assert.equal(createdWindows.length, 1);
      const companion = createdWindows[0]!;
      assert.equal(companion.options.title, "Heurel");
      assert.deepInclude(companion.options, {
        width: 880,
        height: 620,
        minWidth: 520,
        minHeight: 360,
        backgroundColor: "#000000",
      });
      // A framed, focusable, resizable window at the normal z-order, placed by the window manager.
      for (const key of ["frame", "transparent", "alwaysOnTop", "focusable", "x", "y"] as const) {
        assert.isUndefined(companion.options[key]);
      }
      assert.equal(companion.loadUrlMock.mock.calls[0]?.[0], "heurel-dev://app/#/learn-companion");

      companion.emit("ready-to-show");
      yield* overlay.updateNotch({});
      assert.equal(companion.showMock.mock.calls.length, 1);

      // The tutor is always on screen there, so its shortcut only brings the window forward.
      registeredCallbacks.get(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS["toggle-tutor"]!)!();
      yield* overlay.updateNotch({});
      assert.equal(companion.focusMock.mock.calls.length, 1);
      assert.isFalse((yield* overlay.getState).notchExpanded);

      // A snap, even one that failed, lands in the companion's tutor.
      const snapped = yield* overlay.snapRegion({
        region: { x: 0, y: 0, width: 100, height: 100 },
      });
      assert.isFalse(snapped.captured);
      assert.isTrue(
        companion.sendMock.mock.calls.some(
          ([channel, payload]) =>
            channel === LEARN_OVERLAY_EVENT_CHANNEL &&
            (payload as { type: string }).type === "learn-snap",
        ),
      );
      assert.deepEqual(yield* overlay.takeSnap, snapped);
      assert.equal(createdWindows.length, 1);

      const ended = yield* overlay.endHandsOn;
      assert.isFalse(ended.active);
      assert.equal(companion.hideMock.mock.calls.length, 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("remembers the companion's size once resizing rests, and reopens at it", () => {
    const { layer, createdWindows } = makeTestHarness("linux");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const settings = yield* DesktopAppSettings.DesktopAppSettings;

      yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      const companion = createdWindows[0]!;
      companion.window.setBounds({ x: 0, y: 0, width: 1000, height: 700 });
      companion.emit("resize");
      yield* overlay.updateNotch({});
      yield* TestClock.adjust("200 millis");
      companion.window.setBounds({ x: 0, y: 0, width: 1040, height: 720 });
      companion.emit("resize");
      yield* overlay.updateNotch({});
      yield* TestClock.adjust("200 millis");
      assert.isNull((yield* settings.get).learnOverlay.companionSize);

      yield* TestClock.adjust("100 millis");
      assert.deepEqual((yield* settings.get).learnOverlay.companionSize, {
        width: 1040,
        height: 720,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("reopens the companion at its remembered size, within the display", () => {
    const { layer, createdWindows } = makeTestHarness(
      "linux",
      {},
      {
        ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        learnOverlay: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS.learnOverlay,
          companionSize: { width: 1040, height: 2000 },
        },
      },
    );
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      assert.deepInclude(createdWindows[0]!.options, { width: 1040, height: 1040 });
    }).pipe(Effect.provide(layer));
  });

  it.effect("ends Hands-On when the learner closes the companion window", () => {
    const { layer, createdWindows, mainRecord } = makeTestHarness("linux");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      const ended = nextBroadcast(mainRecord, (state) => !state.active);
      createdWindows[0]!.emit("close");
      yield* Effect.promise(() => ended);
      assert.isFalse((yield* overlay.getState).active);
    }).pipe(Effect.provide(layer));
  });

  it.effect("closes only the Tutor window when the learner closes it beside the notch", () => {
    const { layer, createdWindows, mainRecord } = makeTestHarness("win32");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const settings = yield* DesktopAppSettings.DesktopAppSettings;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      createdWindows[0]!.emit("ready-to-show");
      const opened = yield* overlay.updateNotch({ tutorOpen: true });
      assert.isTrue(opened.notchTutorOpen);
      assert.equal(createdWindows.length, 2);
      const tutor = createdWindows[1]!;
      assert.deepInclude(tutor.options, {
        title: "Heurel Tutor",
        width: 440,
        height: 620,
        minWidth: 360,
      });

      // Resizing the detached Tutor window must not overwrite the Linux companion size.
      tutor.window.setBounds({ x: 0, y: 0, width: 480, height: 680 });
      tutor.emit("resize");
      yield* TestClock.adjust("350 millis");
      assert.isNull((yield* settings.get).learnOverlay.companionSize);

      const closed = nextBroadcast(mainRecord, (state) => state.notchTutorOpen === false);
      tutor.emit("close");
      tutor.emit("closed");
      const afterClose = yield* Effect.promise(() => closed);
      assert.isTrue(afterClose.active);
      assert.equal(afterClose.presentationMode, "notch");
      assert.isTrue(createdWindows[0]!.window.isVisible());

      // Opening it again makes a new window in place of the closed one.
      yield* overlay.updateNotch({ tutorOpen: true });
      assert.equal(createdWindows.length, 3);
    }).pipe(Effect.provide(layer));
  });

  it.effect("hydrates saved Notch preferences, clamps adjustments, and saves them", () => {
    const harness = makeTestHarness(
      "win32",
      {},
      {
        ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        learnOverlay: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS.learnOverlay,
          notchTheme: "glass",
          notchXFraction: 0.25,
          notchMotionPreset: "subtle",
        },
      },
    );
    const { createdWindows } = harness;
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const settings = yield* DesktopAppSettings.DesktopAppSettings;

      const initial = yield* overlay.getState;
      assert.equal(initial.notchTheme, "glass");
      assert.equal(initial.notchMode, "wide");
      assert.equal(initial.notchXFraction, 0.25);
      assert.equal(initial.notchMotionPreset, "subtle");

      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      const notch = createdWindows[0]!;
      // A 728px canvas centered a quarter of the way across a 1920px display.
      assert.deepInclude(notch.window.getBounds(), { x: 116, y: 0, width: 728 });

      const adjusted = yield* overlay.updateNotch({
        hoverDelayMs: 9_999,
        collapseDelayMs: 0,
        glassOpacity: 0.6,
      });
      assert.equal(adjusted.notchHoverDelayMs, 2_000);
      assert.equal(adjusted.notchCollapseDelayMs, 0);
      assert.equal(adjusted.notchGlassOpacity, 0.6);
      assert.deepInclude((yield* settings.get).learnOverlay, {
        notchMode: "wide",
        notchHoverDelayMs: 2_000,
        notchCollapseDelayMs: 0,
        notchGlassOpacity: 0.6,
      });

      const centered = yield* overlay.setNotchPosition({ xFraction: null });
      assert.isNull(centered.notchXFraction);
      assert.deepInclude(notch.window.getBounds(), { x: 596, width: 728 });
      assert.isNull((yield* settings.get).learnOverlay.notchXFraction);

      // Within 16px of the display center snaps back to centered.
      const nearCenter = yield* overlay.updateNotch({ xFraction: 0.505 });
      assert.isNull(nearCenter.notchXFraction);

      yield* settings.setLearnOverlayPreferences({
        ...(yield* settings.get).learnOverlay,
        notchTheme: "pill",
      });
      const hydrated = yield* overlay.hydratePreferences;
      assert.equal(hydrated.notchTheme, "pill");
      assert.isTrue(hydrated.active);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect(
    "hangs the notch under a Mac's camera housing, flush with the top of the screen",
    () => {
      const macDisplay = {
        id: 1,
        bounds: { x: 0, y: 0, width: 1512, height: 982 },
        workArea: { x: 0, y: 38, width: 1512, height: 944 },
      };
      getAllDisplaysMock.mockReturnValue([macDisplay]);
      getPrimaryDisplayMock.mockReturnValue(macDisplay);
      const harness = makeTestHarness(
        "darwin",
        {},
        {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          learnOverlay: {
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS.learnOverlay,
            notchXFraction: 0.25,
          },
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({ workspaceRoot: "/Users/dev/repo", targetLock: null });
        const notch = harness.createdWindows[0]!;
        assert.equal(notch.options.type, "panel");
        assert.notEqual(notch.options.focusable, false);
        // Centered whatever the remembered offset, from y 0 over the menu bar.
        assert.deepInclude(notch.window.getBounds(), { x: (1512 - 728) / 2, y: 0 });
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect("keeps a session's notch on the display it started on", () => {
    const left = {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    };
    const right = {
      id: 2,
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
    };
    getAllDisplaysMock.mockReturnValue([left, right]);
    getPrimaryDisplayMock.mockReturnValue(left);
    const harness = makeTestHarness("win32");
    return Effect.gen(function* () {
      // The work app sits on the right display, and the pointer on the left.
      const enumeration = yield* Effect.promise(() => loadEnumerationApiMock());
      loadEnumerationApiMock.mockResolvedValue({
        ...(enumeration as object),
        getWindowRect: () => ({ x: 2100, y: 100, width: 800, height: 600 }),
      });
      getCursorScreenPointMock.mockReturnValue({ x: 100, y: 100 });
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      const notch = harness.createdWindows[0]!;
      assert.deepInclude(notch.window.getBounds(), { x: 1920 + 596, y: 0 });

      // Display changes and later updates keep it there while that display stays connected.
      const displayChanged = screenOnMock.mock.calls.find(
        ([event]) => event === "display-metrics-changed",
      )?.[1] as () => void;
      displayChanged();
      yield* overlay.updateNotch({ expanded: true });
      assert.deepInclude(notch.window.getBounds(), { x: 1920 + 596 });

      // Unplugged, it falls back to the display under the pointer.
      getAllDisplaysMock.mockReturnValue([left]);
      yield* overlay.updateNotch({ expanded: false });
      assert.deepInclude(notch.window.getBounds(), { x: 596 });

      // The next session chooses again.
      getAllDisplaysMock.mockReturnValue([left, right]);
      yield* overlay.endHandsOn;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      assert.deepInclude(notch.window.getBounds(), { x: 1920 + 596 });
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("keeps the companion window on its own route", () => {
    const { layer, createdWindows } = makeTestHarness("linux");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      const companion = createdWindows[0]!;
      const companionUrl = "heurel-dev://app/#/learn-companion";
      assert.equal(companion.loadUrlMock.mock.calls.at(-1)?.[0], companionUrl);

      const navigate = (url: string) => {
        const event = { preventDefault: vi.fn() };
        companion.emitWebContents("will-navigate", event, url);
        return event.preventDefault.mock.calls.length > 0;
      };
      assert.isTrue(navigate("heurel-dev://app/#/env/thread-1"));
      assert.isTrue(navigate("heurel-dev://app/#/learn-notch"));
      assert.isFalse(navigate("heurel-dev://app/#/learn-companion?view=list"));

      // The router moves the hash in place, so the window loads its own route again.
      companion.loadUrlMock.mockClear();
      companion.emitWebContents("did-navigate-in-page", {}, "heurel-dev://app/#/env/thread-1");
      assert.deepEqual(companion.loadUrlMock.mock.calls, [[companionUrl]]);
      companion.emitWebContents("did-navigate-in-page", {}, `${companionUrl}?view=chat`);
      assert.equal(companion.loadUrlMock.mock.calls.length, 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("flashes a beacon on the locked window where it is right now", () => {
    const harness = makeTestHarness("win32");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      // The session locks the open Blender window, `hwnd:1`.
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      const before = harness.createdWindows.length;
      const request = { box: [0.5, 0.5, 0.75, 0.75] as const, imageWidth: 1600, imageHeight: 1000 };

      // The window moved since the snap; the ring follows it there.
      windowState.frame = { x: 400, y: 100, width: 800, height: 500 };
      assert.deepEqual(yield* overlay.showBeacon(request), { shown: true });
      const beacon = harness.createdWindows[before]!;
      assert.deepInclude(beacon.options, {
        focusable: false,
        skipTaskbar: true,
        transparent: true,
      });
      assert.deepEqual(beacon.setIgnoreMouseEventsMock.mock.calls, [[true]]);
      assert.deepEqual(beacon.setContentProtectionMock.mock.calls, [[true]]);
      assert.deepEqual(beacon.setAlwaysOnTopMock.mock.calls, [[true, "screen-saver"]]);
      assert.include(
        decodeURIComponent(String(beacon.loadUrlMock.mock.calls[0]?.[0])),
        "left:796px;top:346px;width:208px;height:133px",
      );

      windowState.minimized = true;
      assert.deepEqual(yield* overlay.showBeacon(request), { shown: false, reason: "minimized" });
      windowState.minimized = false;
      windowState.notificationState = 3;
      assert.deepEqual(yield* overlay.showBeacon(request), { shown: false, reason: "fullscreen" });
      windowState.notificationState = 5;
      windowState.frame = { x: 400, y: 100, width: 800, height: 600 };
      assert.deepEqual(yield* overlay.showBeacon(request), {
        shown: false,
        reason: "aspect-mismatch",
      });
      yield* overlay.setTargetLock(null);
      assert.deepEqual(yield* overlay.showBeacon(request), { shown: false, reason: "no-target" });
      // One beacon window served every ring.
      assert.equal(harness.createdWindows.length, before + 1);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("says a beacon is unsupported where it cannot measure the window", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.setTargetLock({ appName: "Figma", windowId: "cgwin:41" });
      const result = yield* overlay.showBeacon({
        box: [0.1, 0.1, 0.2, 0.2],
        imageWidth: 100,
        imageHeight: 100,
      });
      assert.deepEqual(result, { shown: false, reason: "unsupported" });
      assert.equal(loadLearnWindowStateApiMock.mock.calls.length, 0);
    }).pipe(Effect.provide(makeTestHarness("darwin").layer)),
  );

  it.effect("hides the notch only while another app runs full screen, rechecking on focus", () => {
    const harness = makeTestHarness("win32");
    const { mainRecord } = harness;
    const emitAndSettle = (event: "browser-window-focus" | "browser-window-blur") =>
      Effect.promise(() => {
        const broadcast = nextBroadcast(mainRecord, () => true);
        appListeners.get(event)?.();
        return broadcast;
      });
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      windowState.notificationState = 2;
      windowState.foreground = 9n;
      windowState.foregroundProcessId = 777;
      const started = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: null,
      });
      assert.equal(started.notchPresence, "hidden");
      assert.equal(harness.createdWindows.length, 0);

      // Nothing polls: the shell is asked again only when an event arrives.
      const queries = windowState.queries;
      yield* overlay.getState;
      assert.equal(windowState.queries, queries);

      windowState.notificationState = 5;
      const back = yield* emitAndSettle("browser-window-focus");
      assert.isUndefined(back.notchPresence);
      assert.equal(windowState.queries, queries + 1);
      const notch = harness.createdWindows.find((record) =>
        record.loadUrlMock.mock.calls.some(([url]) => String(url).includes("learn-notch")),
      );
      assert.isDefined(notch);

      // The target itself going full screen keeps the notch reachable, aside.
      windowState.notificationState = 2;
      windowState.foreground = 1n;
      const targetFullscreen = yield* emitAndSettle("browser-window-blur");
      assert.equal(targetFullscreen.notchPresence, "aside");

      // A maximized target under the notch also steps it aside.
      windowState.notificationState = 5;
      windowState.frame = { x: 0, y: 0, width: 1920, height: 1040 };
      yield* overlay.endHandsOn;
      const maximized = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetLock: null,
      });
      assert.equal(maximized.notchPresence, "aside");

      yield* overlay.endHandsOn;
      assert.isUndefined((yield* overlay.getState).notchPresence);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect(
    "steps aside on request and comes back on hover, an urgent notice, or a shortcut",
    () => {
      const harness = makeTestHarness("win32");
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });

        const aside = yield* overlay.updateNotch({ aside: true });
        assert.isTrue(aside.notchAside);
        assert.equal(aside.notchPresence, "aside");

        yield* overlay.setNotchInteractive({ interactive: true });
        assert.isUndefined((yield* overlay.getState).notchPresence);
        yield* overlay.setNotchInteractive({ interactive: false });
        assert.equal((yield* overlay.getState).notchPresence, "aside");

        const opened = yield* overlay.updateNotch({ expanded: true });
        assert.isUndefined(opened.notchPresence);
        assert.isTrue(opened.notchAside);
        assert.equal((yield* overlay.updateNotch({ expanded: false })).notchPresence, "aside");

        const shortcutState = nextBroadcast(
          harness.mainRecord,
          (state) => state.notchAside === false,
        );
        registeredCallbacks.get(DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS.hint!)!();
        const afterShortcut = yield* Effect.promise(() => shortcutState);
        assert.isUndefined(afterShortcut.notchPresence);
        assert.isTrue(afterShortcut.notchExpanded);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "registers Learn shortcuts only while Hands-On is active and not away, reconciling mid-session rebinds and Wayland snap chords",
    () => {
      const harness = makeTestHarness("win32");
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;

        // Nothing is registered before Hands-On starts, even when custom overrides are configured.
        assert.equal(registeredCallbacks.size, 0);
        yield* overlay.configureShortcuts({ hint: null, snap: "mod+alt+s" });
        assert.equal(registeredCallbacks.size, 0);

        yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
        assert.deepEqual([...registeredCallbacks.keys()].toSorted(), [
          "CommandOrControl+Alt+S",
          "CommandOrControl+Shift+C",
          "CommandOrControl+Shift+L",
          "CommandOrControl+Shift+T",
        ]);

        // Locking the machine immediately unregisters every Learn global accelerator.
        harness.emitPowerEvent("lock-screen");
        yield* overlay.updateNotch({});
        assert.equal(registeredCallbacks.size, 0);

        // Unlocking restores the bound accelerators while Hands-On is still active.
        harness.emitPowerEvent("unlock-screen");
        yield* overlay.updateNotch({});
        assert.isTrue(registeredCallbacks.has("CommandOrControl+Alt+S"));
        assert.isFalse(registeredCallbacks.has("CommandOrControl+Shift+H"));

        // Mid-session rebind replaces only the changed accelerators cleanly.
        yield* overlay.configureShortcuts({
          check: "mod+alt+k",
          hint: "mod+shift+h",
          snap: "mod+shift+s",
        });
        assert.isFalse(registeredCallbacks.has("CommandOrControl+Alt+S"));
        assert.isFalse(registeredCallbacks.has("CommandOrControl+Shift+C"));
        assert.isTrue(registeredCallbacks.has("CommandOrControl+Alt+K"));
        assert.isTrue(registeredCallbacks.has("CommandOrControl+Shift+H"));
        assert.isTrue(registeredCallbacks.has("CommandOrControl+Shift+S"));

        // Firing the Wayland snap chord captures the target window and queues the snap for Tutor.
        desktopCapturerGetSourcesMock.mockResolvedValue([
          {
            id: "window:1:0",
            name: "scene.blend - Blender",
            thumbnail: {
              isEmpty: () => false,
              getSize: () => ({ width: 800, height: 600 }),
              resize: () => ({
                getSize: () => ({ width: 800, height: 600 }),
                toJPEG: () => Buffer.from("jpeg"),
              }),
              toJPEG: () => Buffer.from("jpeg"),
            },
          },
        ]);
        const tutorOpened = nextBroadcast(
          harness.mainRecord,
          (state) => state.notchTutorOpen === true,
        );
        registeredCallbacks.get("CommandOrControl+Shift+S")!();
        const afterSnap = yield* Effect.promise(() => tutorOpened);
        assert.isFalse(afterSnap.notchExpanded);
        const pendingSnap = yield* overlay.takeSnap;
        assert.isNotNull(pendingSnap);
        assert.isTrue(pendingSnap!.captured);

        yield* overlay.endHandsOn;
        assert.equal(registeredCallbacks.size, 0);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "snapRegion converts DIP rects via dipToScreenRect, shields overlays with DwmFlush before capture, honors AC/battery edge caps, and emits learn-snap",
    () => {
      const harness = makeTestHarness("win32");
      return Effect.gen(function* () {
        const events: string[] = [];
        dipToScreenRectMock.mockImplementation((_win, rect: Electron.Rectangle) => ({
          x: rect.x * 2,
          y: rect.y * 2,
          width: rect.width * 2,
          height: rect.height * 2,
        }));
        regionSnapShotPool.flushDwm.mockImplementation(async () => {
          events.push("flushDwm");
        });
        regionSnapShotPool.capture.mockImplementation(async (rect: Electron.Rectangle) => {
          events.push(`capture:${rect.x},${rect.y},${rect.width}x${rect.height}`);
          return { width: 2_400, height: 1_200, png: Buffer.from("fake-png") };
        });
        nativeImageCreateFromBufferMock.mockImplementation(() => ({
          isEmpty: () => false,
          getSize: () => ({ width: 2_400, height: 1_200 }),
          resize: ({ width, height }: { width: number; height: number }) => ({
            getSize: () => ({ width, height }),
            toJPEG: () => Buffer.from("jpeg-bytes"),
          }),
          toJPEG: () => Buffer.from("jpeg-bytes"),
        }));

        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Blender" },
        });
        const notch = harness.createdWindows[0]!;
        notch.setContentProtectionMock.mockImplementation((enabled: boolean) => {
          events.push(`notch:cp:${String(enabled)}`);
        });

        // AC power: 2400x1200 resizes to 1600x800 with honest post-resize imageSize.
        const result = yield* overlay.snapRegion({
          region: { x: 100, y: 50, width: 400, height: 200 },
          checkStep: true,
        });
        assert.isTrue(result.captured);
        assert.equal(result.mimeType, "image/jpeg");
        assert.deepEqual(result.imageSize, { width: 1_600, height: 800 });
        assert.equal(result.source?.kind, "snap-shot");
        assert.equal(result.source?.appName, "Blender");
        assert.isTrue(result.checkStep);
        assert.deepEqual(events, [
          "notch:cp:true",
          "flushDwm",
          "capture:200,100,800x400",
          "notch:cp:false",
        ]);
        const pending = yield* overlay.takeSnap;
        assert.deepEqual(pending?.imageSize, { width: 1_600, height: 800 });

        // Battery power: caps long edge at 1280x640 and emits learn-snap once the Tutor window
        // the first snap opened beside the notch is ready.
        const tutor = harness.createdWindows[1]!;
        tutor.emit("ready-to-show");
        harness.power.onBattery = true;
        const batteryResult = yield* overlay.snapRegion({
          region: { x: 10, y: 20, width: 300, height: 150 },
        });
        assert.isTrue(batteryResult.captured);
        assert.deepEqual(batteryResult.imageSize, { width: 1_280, height: 640 });
        const snapEvent = tutor.sendMock.mock.calls.find(
          ([channel]) => channel === LEARN_OVERLAY_EVENT_CHANNEL,
        );
        assert.isDefined(snapEvent);
        assert.equal((snapEvent![1] as { type: string }).type, "learn-snap");
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "snapRegion releases the region-capture shield on capture failure and preserves user-hide-from-recordings",
    () => {
      const harness = makeTestHarness("win32");
      return Effect.gen(function* () {
        dipToScreenRectMock.mockImplementation((_win, rect: Electron.Rectangle) => rect);
        regionSnapShotPool.flushDwm.mockResolvedValue(undefined);
        regionSnapShotPool.capture.mockRejectedValue(new Error("worker crashed"));

        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
        const notch = harness.createdWindows[0]!;

        // Failure still releases the shield back to unprotected.
        const failed = yield* overlay.snapRegion({
          region: { x: 0, y: 0, width: 100, height: 100 },
        });
        assert.isFalse(failed.captured);
        assert.equal(failed.reason, "capture-failed");
        assert.deepEqual(notch.setContentProtectionMock.mock.calls, [[true], [false]]);

        // Turning Hide from recordings ON keeps protection active across a failed region snap.
        notch.setContentProtectionMock.mockClear();
        yield* overlay.configureHideFromRecordings(true);
        assert.deepEqual(notch.setContentProtectionMock.mock.calls, [[true]]);

        yield* overlay.snapRegion({ region: { x: 0, y: 0, width: 100, height: 100 } });
        assert.deepEqual(notch.setContentProtectionMock.mock.calls, [[true]]);

        // Turning Hide from recordings OFF drops ref count to 0 and restores false.
        yield* overlay.configureHideFromRecordings(false);
        assert.deepEqual(notch.setContentProtectionMock.mock.calls, [[true], [false]]);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "cancelling the interactive region picker returns cancelled without shielding or opening the tutor",
    () => {
      const harness = makeTestHarness("win32");
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
        const notch = harness.createdWindows[0]!;

        const snapFiber = yield* Effect.forkChild(overlay.snapRegion());
        yield* Effect.yieldNow;
        const picker = harness.createdWindows.find(
          (win) => win.options.title === "Heurel region picker",
        );
        assert.isDefined(picker);
        picker!.emit("closed");
        const result = yield* Fiber.join(snapFiber);
        assert.isFalse(result.captured);
        assert.equal(result.reason, "cancelled");
        assert.equal(notch.setContentProtectionMock.mock.calls.length, 0);
        assert.isNull(yield* overlay.takeSnap);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect("opens one region picker at a time and closes it when Hands-On ends", () => {
    const harness = makeTestHarness("win32");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", targetLock: null });
      const pickers = () =>
        harness.createdWindows.filter((win) => win.options.title === "Heurel region picker");

      const first = yield* Effect.forkChild(overlay.snapRegion());
      yield* Effect.yieldNow;
      assert.equal(pickers().length, 1);

      const second = yield* overlay.snapRegion();
      assert.isFalse(second.captured);
      assert.equal(second.reason, "cancelled");
      assert.equal(pickers().length, 1);

      yield* overlay.endHandsOn;
      const result = yield* Fiber.join(first);
      assert.equal(result.reason, "cancelled");
      assert.equal(pickers()[0]!.destroyMock.mock.calls.length, 1);

      // The closed picker no longer blocks the next one.
      const next = yield* Effect.forkChild(overlay.snapRegion());
      yield* Effect.yieldNow;
      assert.equal(pickers().length, 2);
      pickers()[1]!.emit("closed");
      assert.equal((yield* Fiber.join(next)).reason, "cancelled");
    }).pipe(Effect.provide(harness.layer));
  });

  // D1
  it.effect(
    "prompts on first observation, binds session grant across AutoSave variants, and re-prompts on document change",
    () => {
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Excel",
          title: "Practice.xlsx - Saved to OneDrive - Excel",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1" as string | null,
        minimized: false,
        foregroundKnown: true,
      };
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () => Effect.sync(() => ({ ...probeState })),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        desktopCapturerGetSourcesMock.mockResolvedValue([
          {
            id: "window:1:0",
            name: "Practice.xlsx - Saved to OneDrive - Excel",
            thumbnail: {
              isEmpty: () => false,
              getSize: () => ({ width: 800, height: 600 }),
              resize: () => {
                throw new Error("no resize needed");
              },
              toJPEG: () => Buffer.from("jpeg"),
            },
          },
        ]);

        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Excel", windowId: "hwnd:1", processId: 4242 },
        });
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 0);

        const firstFiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "req-1", reason: "Check formula" }),
        );
        yield* Effect.yieldNow;
        const pending1 = (yield* overlay.getState).pendingObservationRequest;
        assert.isDefined(pending1);
        assert.equal(pending1?.askReason, "no-grant");
        assert.equal(pending1?.liveTitle, "Practice.xlsx - Saved to OneDrive - Excel");
        assert.isTrue(pending1?.canGrantSession);
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 0);

        yield* overlay.resolveObservationRequest({ requestId: "req-1", decision: "allow-session" });
        const firstResult = yield* Fiber.join(firstFiber);
        assert.equal(firstResult.status, "captured");
        assert.isTrue(firstResult.capture?.captured);
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 1);
        assert.deepEqual((yield* overlay.getState).observationGrant, {
          appName: "Excel",
          title: "Practice.xlsx - Saved to OneDrive - Excel",
        });

        // AutoSave title variant captures immediately without prompting.
        probeState.liveTarget = {
          ...probeState.liveTarget,
          title: "Practice.xlsx - Saving... - Excel",
        };
        const secondResult = yield* overlay.requestObservationSnapshot({ requestId: "req-2" });
        assert.equal(secondResult.status, "captured");
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 2);
        assert.isUndefined((yield* overlay.getState).pendingObservationRequest);

        // Switching to a different document re-asks with the new liveTitle and does not capture first.
        probeState.liveTarget = {
          ...probeState.liveTarget,
          title: ".env.local - Excel",
        };
        const thirdFiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "req-3" }),
        );
        yield* Effect.yieldNow;
        const pending3 = (yield* overlay.getState).pendingObservationRequest;
        assert.equal(pending3?.askReason, "document-changed");
        assert.equal(pending3?.liveTitle, ".env.local - Excel");
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 2);

        yield* overlay.resolveObservationRequest({ requestId: "req-3", decision: "deny" });
        const thirdResult = yield* Fiber.join(thirdFiber);
        assert.equal(thirdResult.status, "denied");
        assert.equal(thirdResult.askReason, "document-changed");
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 2);
        // Pause invariant: denied document-change leaves the prior grant intact for when user returns.
        assert.isDefined((yield* overlay.getState).observationGrant);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "refuses a capture when the target window changes between the consent prompt and the approval",
    () => {
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Excel",
          title: "Practice.xlsx - Excel",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1" as string | null,
        minimized: false,
        foregroundKnown: true,
      };
      const probedLocks: DesktopLearnTargetLock[] = [];
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: (lock) =>
            Effect.sync(() => {
              probedLocks.push(lock);
              return { ...probeState };
            }),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Excel", windowId: "hwnd:1", processId: 4242 },
        });

        const fiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "req-toctou" }),
        );
        yield* Effect.yieldNow;
        assert.equal(
          (yield* overlay.getState).pendingObservationRequest?.liveTitle,
          "Practice.xlsx - Excel",
        );

        // The learner switches documents while the prompt still shows the old one, then approves.
        probeState.liveTarget = { ...probeState.liveTarget, title: ".env.local - Excel" };
        yield* overlay.resolveObservationRequest({
          requestId: "req-toctou",
          decision: "allow-session",
        });
        const result = yield* Fiber.join(fiber);
        assert.deepEqual(result, {
          status: "denied",
          askReason: "document-changed",
          error: "Target window changed before capture was approved.",
        });
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 0);
        const after = yield* overlay.getState;
        assert.isUndefined(after.observationGrant);
        assert.isUndefined(after.pendingObservationRequest);
        // The re-probe asks about the exact window the prompt showed, not a fresh app-name match.
        assert.deepInclude(probedLocks.at(-1), {
          appName: "Excel",
          windowId: "hwnd:1",
          processId: 4242,
        });
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "revokes an in-memory session grant when a start switches course or the rail docks a new target",
    () => {
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Excel",
          title: "Practice.xlsx - Excel",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1" as string | null,
        minimized: false,
        foregroundKnown: true,
      };
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () => Effect.sync(() => ({ ...probeState })),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        desktopCapturerGetSourcesMock.mockResolvedValue([
          {
            id: "window:1:0",
            name: "Practice.xlsx - Excel",
            thumbnail: {
              isEmpty: () => false,
              getSize: () => ({ width: 800, height: 600 }),
              resize: () => {
                throw new Error("no resize needed");
              },
              toJPEG: () => Buffer.from("jpeg"),
            },
          },
        ]);
        const lock = { appName: "Excel", windowId: "hwnd:1", processId: 4242 };
        const grantSession = Effect.fnUntraced(function* (requestId: string) {
          const fiber = yield* Effect.forkChild(overlay.requestObservationSnapshot({ requestId }));
          yield* Effect.yieldNow;
          yield* overlay.resolveObservationRequest({ requestId, decision: "allow-session" });
          assert.equal((yield* Fiber.join(fiber)).status, "captured");
          assert.isDefined((yield* overlay.getState).observationGrant);
        });
        const expectPrompt = Effect.fnUntraced(function* (requestId: string) {
          const fiber = yield* Effect.forkChild(overlay.requestObservationSnapshot({ requestId }));
          yield* Effect.yieldNow;
          assert.equal((yield* overlay.getState).pendingObservationRequest?.requestId, requestId);
          yield* overlay.resolveObservationRequest({ requestId, decision: "deny" });
          assert.equal((yield* Fiber.join(fiber)).status, "denied");
        });

        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          courseId: "excel-basics",
          targetLock: lock,
        });
        yield* grantSession("req-a");
        // The grant holds within the same course and window.
        assert.equal(
          (yield* overlay.requestObservationSnapshot({ requestId: "req-b" })).status,
          "captured",
        );

        yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace", courseId: "excel-charts" });
        assert.isUndefined((yield* overlay.getState).observationGrant);
        yield* expectPrompt("req-c");

        yield* grantSession("req-d");
        yield* overlay.setTargetLock(lock);
        assert.isUndefined((yield* overlay.getState).observationGrant);
        yield* expectPrompt("req-e");
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect("refuses Snap and leaves the Snap chord unregistered while no window is attached", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.configureShortcuts({ snap: "mod+alt+s" });
      const concept = yield* overlay.startHandsOn({
        workspaceRoot: "D:/workspace",
        targetSurface: "concept",
      });
      assert.isNull(concept.targetLock);
      assert.isUndefined(concept.snapGesture);
      assert.isFalse(registeredCallbacks.has("CommandOrControl+Alt+S"));
      assert.isTrue(registeredCallbacks.has("CommandOrControl+Shift+L"));

      const refused = yield* overlay.snapToTutor();
      assert.deepEqual(refused, {
        captured: false,
        reason: "no-target",
        error: "Attach a target window before snapping.",
      });
      assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 0);
      assert.isNull(yield* overlay.takeSnap);

      // Attaching a window offers the chord; detaching takes it back.
      yield* overlay.setTargetLock({ appName: "Blender", windowId: "hwnd:1" });
      assert.isTrue(registeredCallbacks.has("CommandOrControl+Alt+S"));
      yield* overlay.setTargetLock(null);
      assert.isFalse(registeredCallbacks.has("CommandOrControl+Alt+S"));
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect(
    "offers a session grant on the desktop shell for code and web-app courses, and finds no target for an unattached concept course",
    () => {
      const cases = [
        {
          targetSurface: "code" as const,
          appName: "Code",
          title: "retry.ts - proj - Visual Studio Code",
        },
        {
          targetSurface: "web-app" as const,
          appName: "Google Chrome",
          title: "Onboarding flow – Figma - Google Chrome",
        },
      ];
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: cases[0]!.appName,
          title: cases[0]!.title,
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1" as string | null,
        minimized: false,
        foregroundKnown: true,
      };
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () => Effect.sync(() => ({ ...probeState })),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        for (const course of cases) {
          probeState.liveTarget = {
            ...probeState.liveTarget,
            appName: course.appName,
            title: course.title,
          };
          yield* overlay.startHandsOn({
            workspaceRoot: "D:/workspace",
            targetSurface: course.targetSurface,
            targetLock: { appName: course.appName, windowId: "hwnd:1", processId: 4242 },
          });
          const fiber = yield* Effect.forkChild(
            overlay.requestObservationSnapshot({ requestId: `req-${course.targetSurface}` }),
          );
          yield* Effect.yieldNow;
          const pending = (yield* overlay.getState).pendingObservationRequest;
          assert.equal(pending?.askReason, "no-grant", course.targetSurface);
          assert.isTrue(pending?.canGrantSession, course.targetSurface);
          yield* overlay.resolveObservationRequest({
            requestId: `req-${course.targetSurface}`,
            decision: "deny",
          });
          assert.equal((yield* Fiber.join(fiber)).status, "denied");
          yield* overlay.endHandsOn;
        }

        const concept = yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetSurface: "concept",
        });
        assert.isNull(concept.targetLock);
        const conceptResult = yield* overlay.requestObservationSnapshot({
          requestId: "req-concept",
        });
        assert.equal(conceptResult.status, "no-target");
        assert.isUndefined((yield* overlay.getState).pendingObservationRequest);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "grows the resting notch's click-through shape for a consent prompt and shrinks it after",
    () => {
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Blender",
          title: "scene.blend - Blender",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1" as string | null,
        minimized: false,
        foregroundKnown: true,
      };
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () => Effect.sync(() => ({ ...probeState })),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Blender", windowId: "hwnd:1", processId: 4242 },
        });
        const notch = harness.createdWindows[0]!;
        // The renderer shapes the resting pill first.
        yield* overlay.setNotchShape({ rects: [] });
        const lastShapeHeight = () => {
          const rects = notch.setShapeMock.mock.calls.at(-1)?.[0] as
            | ReadonlyArray<{ readonly height: number }>
            | undefined;
          return rects?.[0]?.height;
        };
        assert.equal(lastShapeHeight(), 36 + 24);

        const fiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "shape-1" }),
        );
        yield* Effect.yieldNow;
        assert.isDefined((yield* overlay.getState).pendingObservationRequest);
        assert.equal(lastShapeHeight(), 156 + 24);

        yield* overlay.resolveObservationRequest({ requestId: "shape-1", decision: "deny" });
        assert.equal((yield* Fiber.join(fiber)).status, "denied");
        assert.equal(lastShapeHeight(), 36 + 24);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  // D2
  it.effect(
    "revokes observation grants and settles pending prompts on lock-screen, endHandsOn, re-lock, detach, and explicit revoke; pauses when main Heurel window is foreground",
    () => {
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Blender",
          title: "scene.blend - Blender",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1" as string | null,
        minimized: false,
        foregroundKnown: true,
      };
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () => Effect.sync(() => ({ ...probeState })),
        },
      );
      const grantSession = (
        overlay: DesktopLearnOverlay.DesktopLearnOverlay["Service"],
        requestId: string,
      ) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(overlay.requestObservationSnapshot({ requestId }));
          yield* Effect.yieldNow;
          yield* overlay.resolveObservationRequest({ requestId, decision: "allow-session" });
          const res = yield* Fiber.join(fiber);
          assert.equal(res.status, "captured");
          assert.isDefined((yield* overlay.getState).observationGrant);
        });

      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        desktopCapturerGetSourcesMock.mockResolvedValue([
          {
            id: "window:1:0",
            name: "scene.blend - Blender",
            thumbnail: {
              isEmpty: () => false,
              getSize: () => ({ width: 800, height: 600 }),
              resize: () => {
                throw new Error("no resize needed");
              },
              toJPEG: () => Buffer.from("jpeg"),
            },
          },
        ]);

        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Blender", windowId: "hwnd:1", processId: 4242 },
        });
        yield* grantSession(overlay, "grant-1");

        // Main Heurel window in foreground causes not-foreground ask without deleting the grant.
        const mainHandleId = DesktopLearnOverlay.nativeLearnOverlayWindowId(
          harness.mainRecord.window,
          "win32",
        );
        assert.isNotNull(mainHandleId);
        probeState.foregroundWindowId = mainHandleId;
        const mainFgFiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "fg-main" }),
        );
        yield* Effect.yieldNow;
        assert.equal(
          (yield* overlay.getState).pendingObservationRequest?.askReason,
          "not-foreground",
        );
        assert.isDefined((yield* overlay.getState).observationGrant);
        yield* overlay.resolveObservationRequest({ requestId: "fg-main", decision: "deny" });
        assert.equal((yield* Fiber.join(mainFgFiber)).status, "denied");
        assert.isDefined((yield* overlay.getState).observationGrant);

        // Restore target foreground, verify revokeObservationGrant clears grant + settles pending.
        probeState.foregroundWindowId = mainHandleId;
        const pendingRevoke = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "pending-revoke" }),
        );
        yield* Effect.yieldNow;
        const afterRevoke = yield* overlay.revokeObservationGrant;
        assert.isUndefined(afterRevoke.observationGrant);
        assert.isUndefined(afterRevoke.pendingObservationRequest);
        assert.equal((yield* Fiber.join(pendingRevoke)).status, "unavailable");

        // Re-grant then lock-screen clears grant + settles pending.
        probeState.foregroundWindowId = "hwnd:1";
        yield* grantSession(overlay, "grant-2");
        probeState.foregroundWindowId = mainHandleId;
        const pendingAway = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "pending-away" }),
        );
        yield* Effect.yieldNow;
        const awayDone = nextBroadcast(harness.mainRecord, (state) => state.away === true);
        harness.emitPowerEvent("lock-screen");
        const awayState = yield* Effect.promise(() => awayDone);
        assert.isUndefined(awayState.observationGrant);
        assert.isUndefined(awayState.pendingObservationRequest);
        assert.equal((yield* Fiber.join(pendingAway)).status, "unavailable");

        const backDone = nextBroadcast(harness.mainRecord, (state) => state.away === false);
        harness.emitPowerEvent("unlock-screen");
        yield* Effect.promise(() => backDone);

        // Re-grant then Detach (setTargetLock(null)) revokes.
        probeState.foregroundWindowId = "hwnd:1";
        yield* grantSession(overlay, "grant-3");
        const detached = yield* overlay.setTargetLock(null);
        assert.isUndefined(detached.observationGrant);
        assert.equal(
          (yield* overlay.requestObservationSnapshot({ requestId: "no-target" })).status,
          "no-target",
        );

        // Re-lock -> grant -> re-lock to another window revokes.
        yield* overlay.setTargetLock({ appName: "Blender", windowId: "hwnd:1", processId: 4242 });
        yield* grantSession(overlay, "grant-4");
        const relocked = yield* overlay.setTargetLock({
          appName: "Blender",
          windowId: "hwnd:2",
          processId: 4242,
        });
        assert.isUndefined(relocked.observationGrant);

        // Re-lock -> grant -> endHandsOn settles pending and revokes.
        yield* overlay.setTargetLock({ appName: "Blender", windowId: "hwnd:1", processId: 4242 });
        yield* grantSession(overlay, "grant-5");
        probeState.foregroundWindowId = mainHandleId;
        const pendingEnd = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "pending-end" }),
        );
        yield* Effect.yieldNow;
        const ended = yield* overlay.endHandsOn;
        assert.isUndefined(ended.observationGrant);
        assert.isUndefined(ended.pendingObservationRequest);
        assert.equal((yield* Fiber.join(pendingEnd)).status, "unavailable");
      }).pipe(Effect.provide(harness.layer));
    },
  );

  // D5
  it.effect(
    "makes zero desktopCapturer calls and runs zero idle timers at rest during Hands-On with an active grant",
    () => {
      const probeState = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Blender",
          title: "scene.blend - Blender",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1",
        minimized: false,
        foregroundKnown: true,
      };
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () => Effect.sync(() => ({ ...probeState })),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        desktopCapturerGetSourcesMock.mockResolvedValue([
          {
            id: "window:1:0",
            name: "scene.blend - Blender",
            thumbnail: {
              isEmpty: () => false,
              getSize: () => ({ width: 800, height: 600 }),
              resize: () => {
                throw new Error("no resize needed");
              },
              toJPEG: () => Buffer.from("jpeg"),
            },
          },
        ]);

        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Blender", windowId: "hwnd:1", processId: 4242 },
        });
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 0);

        const reqFiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "d5-grant" }),
        );
        yield* Effect.yieldNow;
        yield* overlay.resolveObservationRequest({
          requestId: "d5-grant",
          decision: "allow-session",
        });
        assert.equal((yield* Fiber.join(reqFiber)).status, "captured");
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 1);

        // Advance TestClock by 5 minutes at rest: zero background captures or timers fire.
        yield* TestClock.adjust("5 minutes");
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 1);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "refuses late observation commit and capture when the session ends during the post-approval reprobe",
    () => {
      const probeResult = {
        liveTarget: {
          windowId: "hwnd:1",
          processId: 4242,
          appName: "Blender",
          title: "scene.blend - Blender",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:1",
        minimized: false,
        foregroundKnown: true,
      };
      let probeCalls = 0;
      const reprobeStarted = Deferred.makeUnsafe<void>();
      const releaseReprobe = Deferred.makeUnsafe<void>();
      const harness = makeTestHarness(
        "win32",
        {},
        DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        {},
        Option.none(),
        {
          probeObservation: () =>
            Effect.gen(function* () {
              probeCalls += 1;
              if (probeCalls === 2) {
                yield* Deferred.succeed(reprobeStarted, undefined);
                yield* Deferred.await(releaseReprobe);
              }
              return probeResult;
            }),
        },
      );
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        yield* overlay.startHandsOn({
          workspaceRoot: "D:/workspace",
          targetLock: { appName: "Blender", windowId: "hwnd:1", processId: 4242 },
        });

        const fiber = yield* Effect.forkChild(
          overlay.requestObservationSnapshot({ requestId: "req-reprobe-race" }),
        );
        yield* Effect.yieldNow;
        assert.equal(
          (yield* overlay.getState).pendingObservationRequest?.requestId,
          "req-reprobe-race",
        );

        yield* overlay.resolveObservationRequest({
          requestId: "req-reprobe-race",
          decision: "allow-session",
        });
        yield* Deferred.await(reprobeStarted);
        yield* overlay.endHandsOn;
        yield* Deferred.succeed(releaseReprobe, undefined);

        const result = yield* Fiber.join(fiber);
        assert.deepEqual(result, { status: "unavailable", askReason: "no-grant" });
        assert.equal(desktopCapturerGetSourcesMock.mock.calls.length, 0);
        assert.isUndefined((yield* overlay.getState).observationGrant);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "reports platformCapabilities and suppresses a blank floating notch on non-Hyprland Linux",
    () => {
      const harness = makeTestHarness("linux", {
        XDG_CURRENT_DESKTOP: "GNOME",
        WAYLAND_DISPLAY: "wayland-0",
      });
      return Effect.gen(function* () {
        const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
        const initial = yield* overlay.getState;
        assert.deepEqual(initial.platformCapabilities, {
          canListWindows: false,
          canLockTarget: false,
          canInspectAccessibility: false,
          canCaptureWindow: false,
          canShowFloatingNotch: false,
          fallbackMode: "in-app-strip",
        });

        const started = yield* overlay.startHandsOn({
          workspaceRoot: "/home/dev/repo",
          presentationMode: "notch",
        });
        assert.isTrue(started.active);
        assert.equal(started.notchPresence, "hidden");
        assert.equal(harness.createdWindows.length, 0);
        assert.equal(harness.mainRecord.minimizeMock.mock.calls.length, 0);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect("falls back to companion instead of a blank floating notch on Hyprland Linux", () => {
    const harness = makeTestHarness("linux", {
      HYPRLAND_INSTANCE_SIGNATURE: "omarchy-1",
      WAYLAND_DISPLAY: "wayland-1",
    });
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const started = yield* overlay.startHandsOn({
        workspaceRoot: "/home/dev/repo",
        presentationMode: "notch",
      });
      assert.deepEqual(started.platformCapabilities, {
        canListWindows: true,
        canLockTarget: true,
        canInspectAccessibility: false,
        canCaptureWindow: true,
        canShowFloatingNotch: false,
        fallbackMode: "companion",
      });
      assert.equal(started.presentationMode, "companion");
      assert.equal(harness.createdWindows.length, 1);
      assert.equal(
        harness.createdWindows[0]!.loadUrlMock.mock.calls[0]?.[0],
        "heurel-dev://app/#/learn-companion",
      );
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("populates full native platformCapabilities on win32", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const state = yield* overlay.getState;
      assert.deepEqual(state.platformCapabilities, {
        canListWindows: true,
        canLockTarget: true,
        canInspectAccessibility: true,
        canCaptureWindow: true,
        canShowFloatingNotch: true,
        fallbackMode: "companion",
      });
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );
});
