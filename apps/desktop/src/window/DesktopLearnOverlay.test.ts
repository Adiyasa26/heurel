import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import type * as Electron from "electron";
import { beforeEach, vi } from "vite-plus/test";

const {
  shortcutRegisterMock,
  shortcutUnregisterMock,
  getAllDisplaysMock,
  getPrimaryDisplayMock,
  screenOnMock,
  screenRemoveListenerMock,
  desktopCapturerGetSourcesMock,
  loadEnumerationApiMock,
} = vi.hoisted(() => ({
  loadEnumerationApiMock: vi.fn(),
  shortcutRegisterMock: vi.fn(),
  shortcutUnregisterMock: vi.fn(),
  getAllDisplaysMock: vi.fn(),
  getPrimaryDisplayMock: vi.fn(),
  screenOnMock: vi.fn(),
  screenRemoveListenerMock: vi.fn(),
  desktopCapturerGetSourcesMock: vi.fn(),
}));

vi.mock("electron", () => ({
  globalShortcut: {
    register: shortcutRegisterMock,
    unregister: shortcutUnregisterMock,
  },
  screen: {
    getAllDisplays: getAllDisplaysMock,
    getPrimaryDisplay: getPrimaryDisplayMock,
    on: screenOnMock,
    removeListener: screenRemoveListenerMock,
  },
  desktopCapturer: {
    getSources: desktopCapturerGetSourcesMock,
  },
}));

vi.mock("../electron/WindowsForeground.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../electron/WindowsForeground.ts")>()),
  loadWindowsWindowEnumerationApi: loadEnumerationApiMock,
}));

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import {
  LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL,
  LEARN_OVERLAY_STATE_CHANGED_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopLearnOverlay from "./DesktopLearnOverlay.ts";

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
    setBounds: setBoundsMock,
    show: showMock,
    showInactive: showInactiveMock,
    hide: hideMock,
    focus: focusMock,
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    destroy: destroyMock,
    moveTop: vi.fn(),
    setAlwaysOnTop: vi.fn(),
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
    minimizeMock,
    emit: (event) => {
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
) {
  const createdWindows: FakeWindowRecord[] = [];
  const mainRecord = makeFakeWindow({ width: 1200, height: 800 });
  const revealMainMock = vi.fn(() => Effect.void);

  const layer = DesktopLearnOverlay.layer.pipe(
    Layer.provideMerge(DesktopAppSettings.layerTest(settings)),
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
      ),
    ),
  );

  return { layer, createdWindows, mainRecord, revealMainMock };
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
    const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
    getAllDisplaysMock.mockReset().mockReturnValue([{ workArea }]);
    getPrimaryDisplayMock.mockReset().mockReturnValue({ workArea });
    screenOnMock.mockReset();
    screenRemoveListenerMock.mockReset();
    desktopCapturerGetSourcesMock.mockReset().mockResolvedValue([]);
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
    });
  });

  it.effect("ends the session from the global Hands-On toggle, like the Stop button", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      const toggle = registeredCallbacks.get(
        DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS["toggle-hands-on"],
      );
      assert.isDefined(toggle);
      toggle!();
      yield* overlay.updateNotch({});
      const after = yield* overlay.getState;
      assert.isFalse(after.active);
      assert.equal(registeredCallbacks.size, 0);
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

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

  it.effect("minimizes T3 Code once per session when Hands-On starts in the notch", () => {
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

  it.effect("never minimizes T3 Code for the Huddle Rail, which docks beside it", () => {
    const { layer, mainRecord } = makeTestHarness("linux");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "/home/dev/repo" });
      assert.equal(mainRecord.minimizeMock.mock.calls.length, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "spawns transparent Notch and detached Tutor on win32, handles shortcuts, and cleans up",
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
        assert.equal(createdWindows[0]!.options.frame, false);
        assert.equal(createdWindows[0]!.options.transparent, true);
        assert.equal(createdWindows[0]!.options.focusable, false);
        assert.equal(
          createdWindows[0]!.loadUrlMock.mock.calls[0]?.[0],
          "t3code-dev://app/#/learn-notch",
        );
        assert.equal(shortcutRegisterMock.mock.calls.length, 4);

        // Toggle click-through interactivity cleanly
        yield* overlay.setNotchInteractive({ interactive: true, focusInput: true });
        assert.deepEqual(createdWindows[0]!.setIgnoreMouseEventsMock.mock.calls.at(-1), [
          false,
          undefined,
        ]);
        assert.equal(createdWindows[0]!.setFocusableMock.mock.calls.at(-1)?.[0], true);

        // Open detached tutor popup -> 400x520 focusable
        const popupState = yield* overlay.setTutorMode({ mode: "popup" });
        assert.equal(popupState.tutorMode, "popup");
        assert.equal(createdWindows.length, 2);
        assert.equal(
          createdWindows[1]!.loadUrlMock.mock.calls[0]?.[0],
          "t3code-dev://app/#/learn-tutor-orb",
        );
        assert.equal(createdWindows[1]!.options.focusable, true);
        assert.equal(createdWindows[1]!.options.width, 400);
        assert.equal(createdWindows[1]!.options.height, 520);

        // Switch to orb -> 64x64 non-focusable
        const orbState = yield* overlay.setTutorMode({ mode: "orb" });
        assert.equal(orbState.tutorMode, "orb");
        assert.equal(createdWindows[1]!.setFocusableMock.mock.calls.at(-1)?.[0], false);
        assert.equal(createdWindows[1]!.setBoundsMock.mock.calls.at(-1)?.[0].width, 64);

        // Trigger global shortcut for Check -> expands notch to "check" tab & broadcasts action
        const checkShortcut = registeredCallbacks.get(
          DesktopLearnOverlay.LEARN_OVERLAY_SHORTCUTS.check,
        );
        assert.isDefined(checkShortcut);
        checkShortcut!();
        // Let the forked shortcut handler complete via a sequenced state read on the same service
        yield* overlay.updateNotch({});
        const afterCheck = yield* overlay.getState;
        assert.isTrue(afterCheck.notchExpanded);
        assert.equal(afterCheck.notchTab, "check");
        assert.isTrue(
          mainRecord.sendMock.mock.calls.some(
            ([channel, payload]) =>
              channel === LEARN_OVERLAY_SHORTCUT_ACTION_CHANNEL && payload === "check",
          ),
        );
        assert.isTrue(
          mainRecord.sendMock.mock.calls.some(
            ([channel]) => channel === LEARN_OVERLAY_STATE_CHANGED_CHANNEL,
          ),
        );

        // Focus timer advances cleanly with TestClock
        yield* overlay.updateFocusTimer({ action: "start" });
        yield* TestClock.adjust("5 seconds");
        const timerState = yield* overlay.getState;
        assert.equal(timerState.focusTimer.remainingSec, 1495);

        // End hands-on unregisters shortcuts and hides auxiliary windows
        const ended = yield* overlay.endHandsOn;
        assert.isFalse(ended.active);
        assert.equal(shortcutUnregisterMock.mock.calls.length, 4);

        // Shutdown destroys auxiliary windows cleanly
        yield* overlay.shutdown;
        assert.equal(createdWindows[0]!.destroyMock.mock.calls.length, 1);
        assert.equal(createdWindows[1]!.destroyMock.mock.calls.length, 1);
      }),
  );

  it.effect("uses Huddle Rail with zero floating notch or orb on linux", () =>
    Effect.gen(function* () {
      const { layer, createdWindows } = makeTestHarness("linux");
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay.pipe(Effect.provide(layer));

      const started = yield* overlay.startHandsOn({
        workspaceRoot: "/home/dev/repo",
      });
      assert.equal(started.presentationMode, "huddle-rail");
      assert.equal(createdWindows.length, 1);
      assert.equal(createdWindows[0]!.options.title, "t3-learn-pane");
      assert.equal(createdWindows[0]!.options.width, 380);
      assert.equal(createdWindows[0]!.options.minWidth, 360);
      assert.equal(createdWindows[0]!.options.backgroundColor, "#000000");
      assert.equal(
        createdWindows[0]!.loadUrlMock.mock.calls[0]?.[0],
        "t3code-dev://app/#/learn-rail",
      );

      // Attempting to open tutor orb on linux must remain closed and spawn zero extra windows
      const tutorAttempt = yield* overlay.setTutorMode({ mode: "popup" });
      assert.equal(tutorAttempt.tutorMode, "closed");
      assert.equal(createdWindows.length, 1);

      // Dock and restore huddle rail cleanly using workArea fallback
      const docked = yield* overlay.dockHuddleRail();
      assert.isTrue(docked.railDocked);
      assert.equal(createdWindows[0]!.setBoundsMock.mock.calls.at(-1)?.[0].width, 380);

      const restored = yield* overlay.restoreHuddleRail;
      assert.isFalse(restored.railDocked);
    }),
  );

  it.effect("hydrates saved Notch preferences, clamps adjustments, and saves them", () => {
    const harness = makeTestHarness(
      "win32",
      {},
      {
        ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        learnOverlay: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS.learnOverlay,
          notchTheme: "glass",
          notchExpandedWidth: 700,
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
      assert.equal(initial.notchExpandedWidth, 700);
      assert.equal(initial.notchXFraction, 0.25);
      assert.equal(initial.notchMotionPreset, "subtle");

      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      const notch = createdWindows[0]!;
      // A 760px canvas centered a quarter of the way across a 1920px display.
      assert.deepInclude(notch.window.getBounds(), { x: 100, width: 760 });

      const adjusted = yield* overlay.updateNotch({
        expandedWidth: 615,
        hoverDelayMs: 9_999,
        collapseDelayMs: 0,
        glassOpacity: 0.6,
      });
      assert.equal(adjusted.notchExpandedWidth, 620);
      assert.equal(adjusted.notchHoverDelayMs, 2_000);
      assert.equal(adjusted.notchCollapseDelayMs, 0);
      assert.equal(adjusted.notchGlassOpacity, 0.6);
      assert.deepInclude((yield* settings.get).learnOverlay, {
        notchExpandedWidth: 620,
        notchHoverDelayMs: 2_000,
        notchCollapseDelayMs: 0,
        notchGlassOpacity: 0.6,
      });

      const centered = yield* overlay.setNotchPosition({ xFraction: null });
      assert.isNull(centered.notchXFraction);
      assert.deepInclude(notch.window.getBounds(), { x: 580, width: 760 });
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

  it.effect("saves the tutor orb position once dragging rests", () =>
    Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      const settings = yield* DesktopAppSettings.DesktopAppSettings;

      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      yield* overlay.setTutorMode({ mode: "popup" });
      yield* overlay.setTutorPosition({ x: 200, y: 300 });
      yield* TestClock.adjust("200 millis");
      const moved = yield* overlay.setTutorPosition({ x: 220, y: 310 });
      yield* TestClock.adjust("200 millis");
      assert.isNull((yield* settings.get).learnOverlay.tutorOrbPosition);

      yield* TestClock.adjust("100 millis");
      assert.deepEqual((yield* settings.get).learnOverlay.tutorOrbPosition, moved.tutorOrbPosition);
    }).pipe(Effect.provide(makeTestHarness("win32").layer)),
  );

  it.effect("keeps the tutor window on its own route", () => {
    const { layer, createdWindows } = makeTestHarness("win32");
    return Effect.gen(function* () {
      const overlay = yield* DesktopLearnOverlay.DesktopLearnOverlay;
      yield* overlay.startHandsOn({ workspaceRoot: "D:/workspace" });
      yield* overlay.setTutorMode({ mode: "popup" });
      const tutor = createdWindows[1]!;
      const tutorUrl = "t3code-dev://app/#/learn-tutor-orb";
      assert.equal(tutor.loadUrlMock.mock.calls.at(-1)?.[0], tutorUrl);

      const navigate = (url: string) => {
        const event = { preventDefault: vi.fn() };
        tutor.emitWebContents("will-navigate", event, url);
        return event.preventDefault.mock.calls.length > 0;
      };
      assert.isTrue(navigate("t3code-dev://app/#/env/thread-1"));
      assert.isTrue(navigate("t3code-dev://app/#/learn-notch"));
      assert.isFalse(navigate("t3code-dev://app/#/learn-tutor-orb?view=list"));

      // The router moves the hash in place, so the window loads its own route again.
      tutor.loadUrlMock.mockClear();
      tutor.emitWebContents("did-navigate-in-page", {}, "t3code-dev://app/#/env/thread-1");
      assert.deepEqual(tutor.loadUrlMock.mock.calls, [[tutorUrl]]);
      tutor.emitWebContents("did-navigate-in-page", {}, `${tutorUrl}?view=chat`);
      assert.equal(tutor.loadUrlMock.mock.calls.length, 1);

      // A window that drifted before the guard is reset when the tutor shows again.
      tutor.setUrl("t3code-dev://app/#/env/thread-1");
      tutor.loadUrlMock.mockClear();
      yield* overlay.setTutorMode({ mode: "orb" });
      assert.deepEqual(tutor.loadUrlMock.mock.calls, [[tutorUrl]]);
      yield* overlay.setTutorMode({ mode: "popup" });
      assert.equal(tutor.loadUrlMock.mock.calls.length, 1);
      assert.equal(createdWindows.length, 2);
    }).pipe(Effect.provide(layer));
  });
});
