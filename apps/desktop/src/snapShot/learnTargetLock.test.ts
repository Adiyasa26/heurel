import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { beforeEach, vi } from "vite-plus/test";

const { getSourcesMock, getFileIconMock, activeWindowMock, loadEnumerationApiMock } = vi.hoisted(
  () => ({
    getSourcesMock: vi.fn(),
    getFileIconMock: vi.fn(),
    activeWindowMock: vi.fn(),
    loadEnumerationApiMock: vi.fn(),
  }),
);

vi.mock("electron", () => ({
  app: {
    getFileIcon: getFileIconMock,
  },
  desktopCapturer: {
    getSources: getSourcesMock,
  },
}));

vi.mock("./ActiveWindow.ts", () => ({
  activeWindow: activeWindowMock,
}));

vi.mock("../electron/WindowsForeground.ts", () => ({
  loadWindowsWindowEnumerationApi: loadEnumerationApiMock,
}));

import type { DesktopLearnTargetLock, DesktopLearnTargetWindow } from "@t3tools/contracts";
import type { WindowsWindowEnumerationApi } from "../electron/WindowsForeground.ts";
import {
  captureTargetContext,
  checkTargetLockConnected,
  enumerateWindowsTopLevelWindows,
  listTargetWindows,
  matchTargetWindow,
  parseHyprlandTargetWindows,
  parseMacTargetWindows,
  parseWindowsTargetWindows,
  pickPreferredTargetWindow,
  resolveStartTargetLock,
  summarizeAccessibilityContext,
} from "./learnTargetLock.ts";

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
        { title: "T3 Code", processId: 99 },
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
      title: "main.ts - t3-learn-exercise - Visual Studio Code",
      processId: 4242,
      platform: "windows",
    };

    assert.isTrue(matchTargetWindow({ appName: "code" }, candidate));
    assert.isTrue(
      matchTargetWindow(
        {
          appName: "Code",
          windowTitleContains: "t3-learn",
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

  it("parses Hyprland, Windows, and macOS window lists and filters self/hidden entries", () => {
    const hypr = parseHyprlandTargetWindows(
      JSON.stringify([
        {
          address: "0x1a2b",
          pid: 999,
          class: "T3Code",
          title: "t3-learn-pane",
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
          title: "app.ts - VS Code",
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
          processName: "T3 Code",
          title: "T3 Code (Dev)",
          x: 0,
          y: 0,
          width: 1000,
          height: 800,
        },
        {
          hwnd: "502",
          processId: 88,
          processName: "blender",
          title: "donut.blend - Blender",
          x: 10,
          y: 20,
          width: 1200,
          height: 900,
        },
      ]),
      77,
    );
    assert.equal(win.length, 1);
    assert.equal(win[0]!.id, "hwnd:502");
    assert.equal(win[0]!.appName, "blender");

    const mac = parseMacTargetWindows(
      "Electron\tT3 Code\t10\nVisual Studio Code\tindex.ts\t200\t/Applications/Visual Studio Code.app/\nSafari\tDocs\t300\n",
      10,
    );
    assert.equal(mac.length, 2);
    assert.equal(mac[0]!.appName, "Visual Studio Code");
    assert.equal(mac[0]!.processId, 200);
  });

  it("summarizes accessibility context cleanly with length bounds", () => {
    assert.isUndefined(summarizeAccessibilityContext(undefined));
    assert.equal(
      summarizeAccessibilityContext({ accessibleText: "  Run Tests button  " }),
      "Run Tests button",
    );
    assert.equal(
      summarizeAccessibilityContext(
        {
          accessibility: {
            format: "flat-text",
            text: "abcdefghij",
            truncated: false,
          },
        },
        6,
      ),
      "abcde…",
    );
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
          thumbnail: {
            isEmpty: () => false,
            toDataURL: () => "data:image/png;base64,ZmFrZQ==",
          },
        },
      ]);

      const captured = yield* captureTargetContext({
        platform: "linux",
        env: {},
        lock: { appName: "Visual Studio Code", connected: true },
      });
      assert.isTrue(captured.captured);
      assert.equal(captured.dataUrl, "data:image/png;base64,ZmFrZQ==");
    }),
  );
});
