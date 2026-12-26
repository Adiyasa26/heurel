import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { beforeEach, vi } from "vite-plus/test";

const {
  ownWindowsMock,
  getSourcesMock,
  getFileIconMock,
  activeWindowMock,
  loadEnumerationApiMock,
} = vi.hoisted(() => ({
  ownWindowsMock: vi.fn(() => [] as unknown[]),
  getSourcesMock: vi.fn(),
  getFileIconMock: vi.fn(),
  activeWindowMock: vi.fn(),
  loadEnumerationApiMock: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getFileIcon: getFileIconMock,
  },
  BrowserWindow: { getAllWindows: ownWindowsMock },
  desktopCapturer: {
    getSources: getSourcesMock,
  },
}));

vi.mock("./ActiveWindow.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ActiveWindow.ts")>()),
  activeWindow: activeWindowMock,
}));

vi.mock("../electron/WindowsForeground.ts", () => ({
  loadWindowsWindowEnumerationApi: loadEnumerationApiMock,
}));

import type { SnapShotAccessibility } from "@heurel/contracts/chatAttachment";
import type { DesktopLearnTargetLock, DesktopLearnTargetWindow } from "@heurel/contracts/ipc";
import type * as Electron from "electron";
import type { WindowsWindowEnumerationApi } from "../electron/WindowsForeground.ts";
import type { SnapShotAccessibilityRequest } from "./SnapShotAccessibility.ts";
import {
  CAPTURE_MAX_EDGE,
  captureTargetContext,
  checkTargetLockConnected,
  enumerateWindowsTopLevelWindows,
  isGrantEligibleTargetWindow,
  listTargetWindows,
  matchDesktopCapturerSource,
  matchTargetWindow,
  parseHyprlandTargetWindows,
  parseMacTargetWindows,
  parseWindowsTargetWindows,
  pickPreferredTargetWindow,
  resolveDesktopLearnPlatformCapabilities,
  resolveStartTargetLock,
} from "./learnTargetLock.ts";

function macWindow(overrides: {
  readonly id: number;
  readonly ownerPid: number;
  readonly ownerName: string;
  readonly title: string;
  readonly layer?: number;
  readonly alpha?: number;
  readonly bounds?: { x: number; y: number; width: number; height: number };
}) {
  return {
    layer: 0,
    alpha: 1,
    bounds: { x: 0, y: 25, width: 1_440, height: 875 },
    appPath: `/Applications/${overrides.ownerName}.app`,
    ...overrides,
  };
}

function fakeThumbnail(size: { readonly width: number; readonly height: number }) {
  const resized = {
    getSize: () => ({ width: 1_600, height: 1_000 }),
    toJPEG: vi.fn(() => Buffer.from("fake")),
  };
  return {
    isEmpty: () => false,
    getSize: () => size,
    resize: vi.fn(() => resized),
    toJPEG: vi.fn(() => Buffer.from("fake")),
    resized,
  };
}

function fakeSource(id: string, name: string, size = { width: 1_200, height: 800 }) {
  return { id, name, thumbnail: fakeThumbnail(size) } as unknown as Electron.DesktopCapturerSource;
}

describe("learnTargetLock", () => {
  beforeEach(() => {
    getSourcesMock.mockReset().mockResolvedValue([]);
    getFileIconMock.mockReset().mockResolvedValue({ isEmpty: () => true, toDataURL: () => "" });
    activeWindowMock.mockReset().mockResolvedValue(undefined);
    loadEnumerationApiMock.mockReset().mockRejectedValue(new Error("no ffi"));
  });

  interface FakeWindow {
    readonly title: string;
    readonly processId: number;
    readonly visible?: boolean;
    readonly exStyle?: number;
    readonly owner?: bigint;
    readonly cloaked?: boolean;
    readonly width?: number;
  }

  function makeEnumerationApi(
    windows: ReadonlyArray<FakeWindow>,
    imagePaths: Readonly<Record<number, string>>,
    options: { readonly loopBack?: boolean } = {},
  ) {
    const handles = windows.map((_, index) => BigInt(index + 1));
    const byHandle = new Map(handles.map((handle, index) => [handle, windows[index]!]));
    const window = (handle: bigint) => byHandle.get(handle)!;
    const getProcessImagePath = vi.fn((processId: number) => imagePaths[processId] ?? "");
    const api: WindowsWindowEnumerationApi = {
      getTopWindow: () => handles[0] ?? 0n,
      getNextWindow: (handle) => {
        const next = handles[handles.indexOf(handle) + 1];
        return next ?? (options.loopBack ? (handles[0] ?? 0n) : 0n);
      },
      getOwnerWindow: (handle) => window(handle).owner ?? 0n,
      isWindowVisible: (handle) => window(handle).visible ?? true,
      getExtendedStyle: (handle) => window(handle).exStyle ?? 0,
      isWindowCloaked: (handle) => window(handle).cloaked ?? false,
      getWindowText: (handle) => window(handle).title,
      getWindowThreadAndProcessId: (handle) => ({
        threadId: 1,
        processId: window(handle).processId,
      }),
      getWindowRect: (handle) => ({ x: 0, y: 0, width: window(handle).width ?? 800, height: 600 }),
      getProcessImagePath,
    };
    return { api, getProcessImagePath };
  }

  it("enumerates switchable Windows top-level windows and skips shell noise", () => {
    const { api, getProcessImagePath } = makeEnumerationApi(
      [
        { title: "main.blend - Blender", processId: 10 },
        { title: "Untitled - Notepad", processId: 11, visible: false },
        { title: "Tool palette", processId: 10, exStyle: 0x80 },
        { title: "Save As", processId: 10, owner: 1n },
        { title: "Calculator", processId: 12, cloaked: true },
        { title: "Program Manager", processId: 13 },
        { title: "Microsoft Text Input Application", processId: 14 },
        { title: "Discord Overlay", processId: 15 },
        { title: "Settings", processId: 16 },
        { title: "", processId: 17 },
        { title: "Heurel", processId: 99 },
        { title: "Zero size", processId: 18, width: 0 },
        { title: "render.blend - Blender", processId: 10 },
        { title: "Café ☕ - Visual Studio Code", processId: 19 },
      ],
      {
        10: "C:\\Program Files\\Blender\\blender.exe",
        14: "C:\\Windows\\SystemApps\\TextInputHost.exe",
        16: "C:\\Windows\\System32\\ApplicationFrameHost.exe",
        19: "C:\\Users\\me\\Code.exe",
      },
    );

    const windows = enumerateWindowsTopLevelWindows(api, 99);
    assert.deepEqual(
      windows.map((window) => [window.appName, window.title]),
      [
        ["Code", "Café ☕ - Visual Studio Code"],
        ["blender", "main.blend - Blender"],
        ["blender", "render.blend - Blender"],
      ],
    );
    assert.equal(windows[1]!.id, "hwnd:1");
    assert.equal(windows[1]!.processId, 10);
    // One lookup per process, however many windows it owns.
    assert.equal(getProcessImagePath.mock.calls.filter(([pid]) => pid === 10).length, 1);
  });

  it("stops enumerating when the window chain loops back on itself", () => {
    const { api } = makeEnumerationApi(
      [
        { title: "One", processId: 1 },
        { title: "Two", processId: 2 },
      ],
      { 1: "one.exe", 2: "two.exe" },
      { loopBack: true },
    );
    assert.lengthOf(enumerateWindowsTopLevelWindows(api, 99), 2);
  });

  it.effect("lists Windows target windows in-process when the native API loads", () =>
    Effect.gen(function* () {
      const { api } = makeEnumerationApi([{ title: "scene.blend - Blender", processId: 5 }], {
        5: "C:\\Blender\\blender.exe",
      });
      loadEnumerationApiMock.mockResolvedValue(api);
      const result = yield* listTargetWindows({ platform: "win32", env: {}, selfPid: 99 });
      assert.deepEqual(
        result.map((window) => window.appName),
        ["blender"],
      );
    }),
  );

  it.effect("attaches each app's icon once per executable and omits unreadable icons", () =>
    Effect.gen(function* () {
      const steamPath = "C:\\Steam\\steamwebhelper.exe";
      const { api } = makeEnumerationApi(
        [
          { title: "Steam", processId: 30 },
          { title: "Friends List", processId: 31 },
          { title: "notes.txt - Notepad", processId: 32 },
          { title: "Broken", processId: 33 },
        ],
        {
          30: steamPath,
          31: steamPath,
          32: "C:\\Windows\\notepad.exe",
          33: "C:\\Broken\\broken.exe",
        },
      );
      loadEnumerationApiMock.mockResolvedValue(api);
      getFileIconMock.mockImplementation(async (path: string) => {
        if (path === steamPath) {
          return { isEmpty: () => false, toDataURL: () => "data:image/png;base64,steam" };
        }
        if (path.endsWith("broken.exe")) throw new Error("unreadable");
        return { isEmpty: () => true, toDataURL: () => "" };
      });

      const result = yield* listTargetWindows({ platform: "win32", env: {}, selfPid: 99 });
      assert.deepEqual(
        result.map((window) => [window.title, window.iconDataUrl]),
        [
          ["Broken", undefined],
          ["Friends List", "data:image/png;base64,steam"],
          ["notes.txt - Notepad", undefined],
          ["Steam", "data:image/png;base64,steam"],
        ],
      );
      assert.equal(getFileIconMock.mock.calls.filter(([path]) => path === steamPath).length, 1);

      yield* listTargetWindows({ platform: "win32", env: {}, selfPid: 99 });
      assert.equal(getFileIconMock.mock.calls.length, 3);
    }),
  );

  it("never auto-picks a window for a concept course, but keeps a lock the learner attached", () => {
    const windows: DesktopLearnTargetWindow[] = [
      { id: "hwnd:4", appName: "blender", title: "Blender 4.2", platform: "windows" },
      { id: "hwnd:5", appName: "Code", title: "a.ts - Visual Studio Code", platform: "windows" },
    ];
    assert.isNull(resolveStartTargetLock(null, windows, { targetSurface: "concept" }));
    assert.equal(
      resolveStartTargetLock(null, windows, { targetSurface: "desktop-app" })?.windowId,
      resolveStartTargetLock(null, windows)?.windowId,
    );
    assert.isNotNull(resolveStartTargetLock(null, windows, { targetSurface: null }));
    assert.deepInclude(
      resolveStartTargetLock({ appName: "blender", connected: false }, windows, {
        targetSurface: "concept",
      }),
      { appName: "blender", connected: true },
    );
  });

  it("carries the matched window's icon onto a target lock", () => {
    const windows: DesktopLearnTargetWindow[] = [
      {
        id: "hwnd:9",
        appName: "Code",
        title: "lesson.ts - Visual Studio Code",
        platform: "windows",
        iconDataUrl: "data:image/png;base64,code",
      },
    ];
    assert.equal(resolveStartTargetLock(null, windows)?.iconDataUrl, "data:image/png;base64,code");
    assert.equal(
      checkTargetLockConnected({ appName: "Code", connected: false }, windows).iconDataUrl,
      "data:image/png;base64,code",
    );
    assert.equal(
      checkTargetLockConnected(
        { appName: "Code", connected: true, iconDataUrl: "data:image/png;base64,kept" },
        [],
      ).iconDataUrl,
      "data:image/png;base64,kept",
    );
  });

  it("matches target windows across appName, title substring, windowId, and processId", () => {
    const candidate: DesktopLearnTargetWindow = {
      id: "hwnd:1234",
      appName: "Code.exe",
      title: "main.ts - heurel-learn-exercise - Visual Studio Code",
      processId: 4242,
      platform: "windows",
    };

    assert.isTrue(matchTargetWindow({ appName: "code" }, candidate));
    assert.isTrue(
      matchTargetWindow(
        {
          appName: "Code",
          windowTitleContains: "heurel-learn",
          windowId: "hwnd:1234",
          processId: 4242,
        },
        candidate,
      ),
    );
    assert.isFalse(matchTargetWindow({ appName: "Blender" }, candidate));
    assert.isFalse(matchTargetWindow({ appName: "Code", windowTitleContains: "other" }, candidate));
    assert.isFalse(matchTargetWindow({ appName: "Code", windowId: "hwnd:9999" }, candidate));
    assert.isFalse(matchTargetWindow({ appName: "Code", processId: 1111 }, candidate));
  });

  it("matches VS Code by its Windows process name and course name alike", () => {
    const candidate: DesktopLearnTargetWindow = {
      id: "hwnd:1234",
      appName: "Code",
      title: "main.ts - Visual Studio Code",
      platform: "windows",
    };

    assert.isTrue(matchTargetWindow({ appName: "VS Code" }, candidate));
    assert.isTrue(matchTargetWindow({ appName: "Visual Studio Code" }, candidate));
    assert.isTrue(matchTargetWindow({ appName: "Code.exe" }, { ...candidate, appName: "vs code" }));
    assert.isFalse(matchTargetWindow({ appName: "Code" }, { ...candidate, appName: "Xcode" }));
  });

  it("starts a session on the requested lock's live state or the most preferred open app", () => {
    const windows: DesktopLearnTargetWindow[] = [
      { id: "hwnd:1", appName: "chrome", title: "Docs", platform: "windows" },
      { id: "hwnd:2", appName: "Notepad", title: "notes.txt", platform: "windows" },
      {
        id: "hwnd:3",
        appName: "Code",
        title: "lesson.ts - Visual Studio Code",
        processId: 77,
        platform: "windows",
      },
    ];

    assert.equal(pickPreferredTargetWindow(windows)?.id, "hwnd:3");
    assert.isNull(pickPreferredTargetWindow([windows[1]!]));

    assert.deepEqual(resolveStartTargetLock(null, windows), {
      appName: "Code",
      windowId: "hwnd:3",
      processId: 77,
      connected: true,
      lastSeenTitle: "lesson.ts - Visual Studio Code",
    });
    assert.isNull(resolveStartTargetLock(null, [windows[1]!]));
    assert.deepInclude(resolveStartTargetLock({ appName: "VS Code", connected: true }, windows), {
      connected: true,
      lastSeenTitle: "lesson.ts - Visual Studio Code",
    });
    assert.isFalse(
      resolveStartTargetLock({ appName: "Blender", connected: true }, windows)?.connected,
    );
  });

  it("tracks target lock connectivity and updates lastSeenTitle", () => {
    const lock: DesktopLearnTargetLock = {
      appName: "Code",
      windowTitleContains: "lesson",
      connected: false,
    };
    const windows: DesktopLearnTargetWindow[] = [
      {
        id: "0x10ab",
        appName: "code",
        title: "lesson-02.ts — VS Code",
        processId: 500,
        platform: "linux",
      },
    ];

    const connected = checkTargetLockConnected(lock, windows);
    assert.isTrue(connected.connected);
    assert.equal(connected.lastSeenTitle, "lesson-02.ts — VS Code");

    const disconnected = checkTargetLockConnected(connected, []);
    assert.isFalse(disconnected.connected);
    assert.equal(disconnected.lastSeenTitle, "lesson-02.ts — VS Code");
  });

  it("locks a web-app course onto the browser window showing its tab, preferring the desktop app", () => {
    const inbox: DesktopLearnTargetWindow = {
      id: "hwnd:20",
      appName: "chrome",
      title: "Inbox - Google Chrome",
      processId: 800,
      platform: "windows",
    };
    const figmaTab: DesktopLearnTargetWindow = {
      id: "hwnd:21",
      appName: "chrome",
      title: "Untitled – Figma - Google Chrome",
      processId: 800,
      platform: "windows",
    };
    const figmaApp: DesktopLearnTargetWindow = {
      id: "hwnd:22",
      appName: "Figma",
      title: "Untitled – Figma",
      processId: 900,
      platform: "windows",
    };

    assert.deepInclude(
      checkTargetLockConnected({ appName: "Figma", connected: false }, [inbox, figmaTab]),
      {
        appName: "chrome",
        windowId: "hwnd:21",
        processId: 800,
        connected: true,
        lastSeenTitle: "Untitled – Figma - Google Chrome",
      },
    );
    assert.deepInclude(
      checkTargetLockConnected({ appName: "Figma", connected: false }, [figmaTab, figmaApp]),
      { appName: "Figma", windowId: "hwnd:22", connected: true },
    );
    assert.isFalse(
      checkTargetLockConnected({ appName: "Figma", connected: false }, [inbox]).connected,
    );
  });

  it("pins an app-name-only lock to the matched window so captures never drift to a sibling", () => {
    const budget: DesktopLearnTargetWindow = {
      id: "hwnd:10",
      appName: "EXCEL",
      title: "Budget.xlsx - Excel",
      processId: 700,
      platform: "windows",
    };
    const payroll: DesktopLearnTargetWindow = {
      id: "hwnd:11",
      appName: "EXCEL",
      title: "Payroll_Q3.xlsx - Excel",
      processId: 701,
      platform: "windows",
    };

    const pinned = checkTargetLockConnected({ appName: "Excel", connected: false }, [
      budget,
      payroll,
    ]);
    assert.equal(pinned.windowId, "hwnd:10");
    assert.equal(pinned.processId, 700);
    assert.isTrue(pinned.connected);

    // The pinned lock no longer matches the sibling workbook once the first window closes.
    const afterClose = checkTargetLockConnected(pinned, [payroll]);
    assert.isFalse(afterClose.connected);
    assert.equal(afterClose.windowId, "hwnd:10");

    // An already pinned id and process are kept as they were.
    const kept = checkTargetLockConnected(
      { appName: "Excel", windowId: "hwnd:11", processId: 701, connected: false },
      [budget, payroll],
    );
    assert.equal(kept.windowId, "hwnd:11");
    assert.equal(kept.processId, 701);
  });

  it("parses Hyprland, Windows, and macOS window lists and filters self/hidden entries", () => {
    const hypr = parseHyprlandTargetWindows(
      JSON.stringify([
        {
          address: "0x1a2b",
          pid: 999,
          class: "Heurel",
          title: "heurel-learn-pane",
          mapped: true,
          hidden: false,
          workspace: { id: 1 },
          at: [0, 0],
          size: [380, 1080],
        },
        {
          address: "0x3c4d",
          pid: 2020,
          class: "code-url-handler",
          title: "~/.heurel/learn/spanish - VS Code",
          mapped: true,
          hidden: false,
          workspace: { id: 1 },
          at: [0, 0],
          size: [1540, 1080],
        },
        {
          address: "0x5e6f",
          pid: 2021,
          class: "kitty",
          title: "hidden-term",
          mapped: true,
          hidden: true,
          workspace: { id: 1 },
        },
      ]),
      999,
    );
    assert.equal(hypr.length, 1);
    assert.equal(hypr[0]!.id, "0x3c4d");
    assert.equal(hypr[0]!.platform, "linux");
    assert.deepEqual(hypr[0]!.bounds, { x: 0, y: 0, width: 1540, height: 1080 });

    const win = parseWindowsTargetWindows(
      JSON.stringify([
        {
          hwnd: "501",
          processId: 77,
          processName: "Heurel",
          title: "Heurel (Dev)",
          x: 0,
          y: 0,
          width: 1000,
          height: 800,
        },
        {
          hwnd: "502",
          processId: 88,
          processName: "blender",
          title: "donut.blend - heurel - Blender",
          x: 10,
          y: 20,
          width: 1200,
          height: 900,
        },
      ]),
      99,
    );
    assert.equal(win.length, 1);
    assert.equal(win[0]!.id, "hwnd:502");
    assert.equal(win[0]!.appName, "blender");

    const mac = parseMacTargetWindows(
      JSON.stringify([
        macWindow({ id: 1, ownerPid: 10, ownerName: "Electron", title: "Heurel" }),
        macWindow({ id: 2, ownerPid: 200, ownerName: "Visual Studio Code", title: "index.ts" }),
        macWindow({ id: 3, ownerPid: 300, ownerName: "Safari", title: "Docs" }),
        macWindow({ id: 4, ownerPid: 300, ownerName: "Safari", title: "Menu", layer: 25 }),
        macWindow({ id: 5, ownerPid: 300, ownerName: "Safari", title: "Ghost", alpha: 0 }),
      ]),
      10,
    );
    assert.equal(mac.length, 2);
    assert.equal(mac[0]!.appName, "Visual Studio Code");
    assert.equal(mac[0]!.processId, 200);
  });

  it.effect("returns empty list gracefully on linux without hyprland", () =>
    Effect.gen(function* () {
      const result = yield* listTargetWindows({
        platform: "linux",
        env: {},
      });
      assert.deepEqual(result, []);
    }),
  );

  it.effect("captures target context on demand from desktopCapturer", () =>
    Effect.gen(function* () {
      activeWindowMock.mockResolvedValue({
        platform: "windows",
        id: 777,
        title: "exercise.ts - Visual Studio Code",
        bounds: { x: 0, y: 0, width: 1200, height: 800 },
        owner: { name: "Code.exe", processId: 3001, path: "C:/Code.exe" },
      });
      getSourcesMock.mockResolvedValue([
        {
          id: "window:777:0",
          name: "exercise.ts - Visual Studio Code",
          thumbnail: fakeThumbnail({ width: 1_200, height: 800 }),
        },
      ]);

      const captured = yield* captureTargetContext({
        platform: "linux",
        env: {},
        lock: { appName: "Visual Studio Code", connected: true },
      });
      assert.isTrue(captured.captured);
      assert.equal(captured.dataUrl, "data:image/jpeg;base64,ZmFrZQ==");
      assert.equal(captured.mimeType, "image/jpeg");
      assert.equal(captured.source?.kind, "snap-shot");
    }),
  );

  it("lists every macOS window by CGWindowNumber with its bounds", () => {
    const windows = parseMacTargetWindows(
      JSON.stringify([
        macWindow({ id: 41, ownerPid: 500, ownerName: "Figma", title: "Wireframes" }),
        macWindow({
          id: 42,
          ownerPid: 500,
          ownerName: "Figma",
          title: "Roadmap",
          bounds: { x: 80, y: 60, width: 1_200, height: 800 },
        }),
        macWindow({ id: 42, ownerPid: 500, ownerName: "Figma", title: "Roadmap" }),
        macWindow({
          id: 43,
          ownerPid: 500,
          ownerName: "Figma",
          title: "Window",
          bounds: { x: 0, y: 0, width: 66, height: 20 },
        }),
      ]),
      10,
    );

    assert.deepEqual(
      windows.map(({ id, title, bounds, processId }) => ({ id, title, bounds, processId })),
      [
        {
          id: "cgwin:42",
          title: "Roadmap",
          bounds: { x: 80, y: 60, width: 1_200, height: 800 },
          processId: 500,
        },
        {
          id: "cgwin:41",
          title: "Wireframes",
          bounds: { x: 0, y: 25, width: 1_440, height: 875 },
          processId: 500,
        },
      ],
    );
  });

  it("stands the app name in for a hidden macOS title but never trusts it for a grant", () => {
    const [untitled, titled] = parseMacTargetWindows(
      JSON.stringify([
        macWindow({ id: 7, ownerPid: 500, ownerName: "Figma", title: "" }),
        macWindow({ id: 8, ownerPid: 600, ownerName: "Pages", title: "Essay" }),
      ]),
      10,
    );

    assert.equal(untitled!.title, "Figma");
    assert.isFalse(isGrantEligibleTargetWindow(untitled!));
    assert.equal(titled!.title, "Essay");
    assert.isTrue(isGrantEligibleTargetWindow(titled!));
    assert.isFalse(
      isGrantEligibleTargetWindow({
        id: "0x3c4d",
        appName: "kitty",
        title: "shell",
        platform: "linux",
      }),
    );
  });

  it("captures a numbered window by its id alone and never guesses a source", () => {
    const sources = [
      fakeSource("screen:0:0", "Entire Screen"),
      fakeSource("window:9:0", "Heurel"),
      fakeSource("window:5:0", "Roadmap - Figma"),
    ];
    const target: DesktopLearnTargetWindow = {
      id: "cgwin:42",
      appName: "Figma",
      title: "Roadmap",
      platform: "macos",
    };

    assert.isUndefined(matchDesktopCapturerSource(sources, target, null));
    assert.isUndefined(
      matchDesktopCapturerSource(sources, undefined, {
        appName: "Figma",
        windowId: "hwnd:42",
        connected: true,
      }),
    );
    assert.equal(
      matchDesktopCapturerSource([...sources, fakeSource("window:42:0", "Untitled")], target, null)
        ?.id,
      "window:42:0",
    );
    assert.isUndefined(matchDesktopCapturerSource(sources, undefined, null));
    assert.isUndefined(
      matchDesktopCapturerSource(sources, undefined, { appName: "Excel", connected: true }),
    );
  });

  it.effect("reports a locked window that has no capture source instead of guessing", () =>
    Effect.gen(function* () {
      getSourcesMock.mockResolvedValue([fakeSource("window:5:0", "Roadmap - Figma")]);

      const captured = yield* captureTargetContext({
        platform: "linux",
        env: {},
        lock: { appName: "Figma", windowId: "cgwin:42", connected: true },
      });

      assert.isFalse(captured.captured);
      assert.equal(captured.reason, "target-not-found");
      assert.isUndefined(captured.dataUrl);
      assert.deepEqual(getSourcesMock.mock.calls[0]?.[0]?.types, ["window"]);
    }),
  );

  it.effect("never snaps Heurel's own window, whatever its title says", () =>
    Effect.gen(function* () {
      ownWindowsMock.mockReturnValueOnce([
        { isDestroyed: () => false, getMediaSourceId: () => "window:5:1" },
      ]);
      getSourcesMock.mockResolvedValue([fakeSource("window:5:0", "heurel / Blender basics")]);

      const captured = yield* captureTargetContext({
        platform: "win32",
        env: {},
        lock: { appName: "Blender", connected: true },
      });

      assert.isFalse(captured.captured);
      assert.equal(captured.reason, "target-not-found");
    }),
  );

  it.effect("captures a legacy app-only macOS lock by its title", () =>
    Effect.gen(function* () {
      getSourcesMock.mockResolvedValue([
        fakeSource("window:41:0", "Wireframes - Figma"),
        fakeSource("window:42:0", "Roadmap - Figma"),
      ]);

      const captured = yield* captureTargetContext({
        platform: "linux",
        env: {},
        lock: {
          appName: "Figma",
          windowId: "macapp:Figma",
          windowTitleContains: "Roadmap",
          connected: true,
        },
      });

      assert.isTrue(captured.captured);
      assert.equal(captured.source?.windowTitle, "Roadmap - Figma");
    }),
  );

  it.effect("fails a snap whose window image is missing, even with accessibility text", () =>
    Effect.gen(function* () {
      activeWindowMock.mockResolvedValue({
        platform: "windows",
        id: 1,
        title: "Budget.xlsx - Excel",
        bounds: { x: 0, y: 0, width: 1_500, height: 940 },
        owner: { name: "EXCEL.EXE", processId: 4242, path: "C:/Office/EXCEL.EXE" },
      });
      getSourcesMock.mockResolvedValue([
        {
          id: "window:1:0",
          name: "Budget.xlsx - Excel",
          thumbnail: { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) },
        },
      ]);
      const read = vi.fn((_request: SnapShotAccessibilityRequest) => ({
        started: Promise.resolve(),
        result: Promise.resolve({ accessibleText: "B2 =SUM(A1:A9)" }),
      }));

      const captured = yield* captureTargetContext({
        platform: "win32",
        env: {},
        lock: null,
        accessibility: { read },
      });

      assert.isFalse(captured.captured);
      assert.equal(captured.reason, "capture-failed");
      assert.isUndefined(captured.dataUrl);
      assert.isUndefined(captured.source);
      assert.equal(captured.error, "Could not capture the target window.");
      assert.equal(read.mock.calls.length, 0);
    }),
  );

  it.effect("sizes accessibility boxes to the encoded image, read by pid from the pool", () =>
    Effect.gen(function* () {
      loadEnumerationApiMock.mockResolvedValue({
        getTopWindow: () => 1n,
        getNextWindow: () => 0n,
        getOwnerWindow: () => 0n,
        isWindowVisible: () => true,
        getExtendedStyle: () => 0,
        isWindowCloaked: () => false,
        getWindowText: () => "Budget.xlsx - Excel",
        getWindowThreadAndProcessId: () => ({ threadId: 1, processId: 4242 }),
        getWindowRect: () => ({ x: 0, y: 0, width: 1_500, height: 940 }),
        getProcessImagePath: () => "C:/Office/EXCEL.EXE",
      });
      const resize = vi.fn((size: Electron.ResizeOptions) => ({
        getSize: () => ({ width: size.width ?? 0, height: size.height ?? 0 }),
        toJPEG: () => Buffer.from("fake"),
      }));
      getSourcesMock.mockResolvedValue([
        {
          id: "window:1:0",
          name: "Budget.xlsx - Excel",
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 3_000, height: 1_875 }),
            resize,
          },
        },
      ]);
      const accessibility: SnapShotAccessibility = {
        format: "element-tree",
        coordinateSpace: "captured-image",
        imageSize: { width: 1_600, height: 1_000 },
        truncated: false,
        root: { role: "window", name: "Budget.xlsx - Excel", bounds: null, children: [] },
      };
      const read = vi.fn((_request: SnapShotAccessibilityRequest) => ({
        started: Promise.resolve(),
        result: Promise.resolve({ accessibleText: "B2 =SUM(A1:A9)", accessibility }),
      }));

      const captured = yield* captureTargetContext({
        platform: "win32",
        env: {},
        lock: { appName: "excel", windowId: "hwnd:1", processId: 4242, connected: true },
        accessibility: { read },
      });

      assert.deepEqual(resize.mock.calls[0]?.[0], { width: 1_600, height: 1_000, quality: "best" });
      assert.deepInclude(read.mock.calls[0]?.[0], {
        imageSize: { width: 1_600, height: 1_000 },
        windowLookup: "pid",
      });
      assert.isTrue(captured.captured);
      assert.equal(captured.mimeType, "image/jpeg");
      assert.equal(captured.source?.appName, "EXCEL");
      assert.equal(captured.source?.windowTitle, "Budget.xlsx - Excel");
      assert.deepEqual(captured.source?.accessibility, accessibility);
      assert.equal(captured.source?.accessibleText, "B2 =SUM(A1:A9)");
    }),
  );

  it.effect("caps the long edge on battery and reports the encoded size to the reader", () =>
    Effect.gen(function* () {
      loadEnumerationApiMock.mockResolvedValue({
        getTopWindow: () => 1n,
        getNextWindow: () => 0n,
        getOwnerWindow: () => 0n,
        isWindowVisible: () => true,
        getExtendedStyle: () => 0,
        isWindowCloaked: () => false,
        getWindowText: () => "Budget.xlsx - Excel",
        getWindowThreadAndProcessId: () => ({ threadId: 1, processId: 4242 }),
        getWindowRect: () => ({ x: 0, y: 0, width: 1_500, height: 940 }),
        getProcessImagePath: () => "C:/Office/EXCEL.EXE",
      });
      // The resizer rounds differently than asked, so the reader must get the encoded size.
      const resize = vi.fn((size: Electron.ResizeOptions) => ({
        getSize: () => ({ width: (size.width ?? 0) - 1, height: size.height ?? 0 }),
        toJPEG: () => Buffer.from("fake"),
      }));
      getSourcesMock.mockResolvedValue([
        {
          id: "window:1:0",
          name: "Budget.xlsx - Excel",
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 1_600, height: 1_000 }),
            resize,
          },
        },
      ]);
      const read = vi.fn((_request: SnapShotAccessibilityRequest) => ({
        started: Promise.resolve(),
        result: Promise.resolve({ accessibleText: "B2" }),
      }));

      const captured = yield* captureTargetContext({
        platform: "win32",
        env: {},
        lock: { appName: "excel", windowId: "hwnd:1", processId: 4242, connected: true },
        accessibility: { read },
        onBattery: true,
      });

      assert.equal(CAPTURE_MAX_EDGE.battery, 1_280);
      assert.deepEqual(resize.mock.calls[0]?.[0], { width: 1_280, height: 800, quality: "best" });
      assert.deepInclude(read.mock.calls[0]?.[0], { imageSize: { width: 1_279, height: 800 } });
      assert.isTrue(captured.captured);
    }),
  );

  it.effect("leaves an AC snap within the AC cap untouched", () =>
    Effect.gen(function* () {
      const source = fakeSource("window:7:0", "Roadmap - Figma", { width: 1_600, height: 1_000 });
      getSourcesMock.mockResolvedValue([source]);

      const captured = yield* captureTargetContext({
        platform: "linux",
        env: {},
        lock: {
          appName: "Figma",
          windowId: "macapp:Figma",
          windowTitleContains: "Roadmap",
          connected: true,
        },
        onBattery: false,
      });

      const thumbnail = source.thumbnail as unknown as ReturnType<typeof fakeThumbnail>;
      assert.equal(thumbnail.resize.mock.calls.length, 0);
      assert.equal(captured.captured, true);
    }),
  );

  it("reports OS platform capabilities from platform and compositor env", () => {
    assert.deepEqual(resolveDesktopLearnPlatformCapabilities({ platform: "win32", env: {} }), {
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: true,
      canCaptureWindow: true,
      canShowFloatingNotch: true,
      fallbackMode: "companion",
    });

    assert.deepEqual(
      resolveDesktopLearnPlatformCapabilities({
        platform: "linux",
        env: { HYPRLAND_INSTANCE_SIGNATURE: "sig-1", WAYLAND_DISPLAY: "wayland-1" },
      }),
      {
        canListWindows: true,
        canLockTarget: true,
        canInspectAccessibility: false,
        canCaptureWindow: true,
        canShowFloatingNotch: false,
        fallbackMode: "companion",
      },
    );

    assert.deepEqual(
      resolveDesktopLearnPlatformCapabilities({
        platform: "linux",
        env: { XDG_CURRENT_DESKTOP: "GNOME", WAYLAND_DISPLAY: "wayland-0" },
      }),
      {
        canListWindows: false,
        canLockTarget: false,
        canInspectAccessibility: false,
        canCaptureWindow: false,
        canShowFloatingNotch: false,
        fallbackMode: "in-app-strip",
      },
    );
  });
});
