// oxlint-disable effecttsgo/node-builtin-import -- Target-window enumeration invokes OS window-manager tools via Node child_process.
import * as NodeChildProcess from "node:child_process";
import * as NodeProcess from "node:process";

import type { SnapShotSource } from "@heurel/contracts/chatAttachment";
import {
  isNumericLearnTargetWindowId,
  learnTargetAppNamesMatch,
  normalizeLearnTargetAppName,
  type DesktopLearnCaptureTargetResult,
  type DesktopLearnPlatformCapabilities,
  type DesktopLearnTargetLock,
  type DesktopLearnTargetLockInput,
  type DesktopLearnTargetWindow,
} from "@heurel/contracts/ipc";
import type { LearnTargetSurface } from "@heurel/contracts/learn";
import { isLearnAppBrowserTab } from "@heurel/shared/learnApps";
import { resolveLearnPlatformCapabilities } from "@heurel/shared/learnPlatformCapabilities";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import {
  loadWindowsWindowEnumerationApi,
  type WindowsWindowEnumerationApi,
} from "../electron/WindowsForeground.ts";
import { activeWindow, isMacSharingIndicatorWindow, type ActiveWindow } from "./ActiveWindow.ts";
import { boundedSnapShotString } from "./snapShot.ts";
import type { CapturedWindowAccessibilityContext } from "./SnapShotAccessibility.ts";
import type { AccessibilityProcessPool } from "./SnapShotAccessibilityProcess.ts";

const HYPRLAND_ADDRESS_PATTERN = /^0x[0-9a-f]+$/i;
const CAPTURE_THUMBNAIL_SIZE = { width: 1_600, height: 1_000 } as const;
/** Long-edge caps for a snap: on battery a smaller image costs less to encode and to send. */
export const CAPTURE_MAX_EDGE = { ac: 1_600, battery: 1_280 } as const;
const CAPTURE_JPEG_QUALITY = 80;
const SNAP_SHOT_ICON_DATA_URL_MAX_CHARS = 100_000;

/** Titles Heurel gives its own windows, which a second running copy also shows. */
const SELF_WINDOW_TITLE =
  /^heurel(?: \([^)]*\)| tutor| beacon| region picker| snapshot animation|-learn-pane)?$/i;

/** Shell and overlay windows Windows reports as visible top-level windows that nobody works in. */
const WINDOWS_NOISE_TITLES = new Set(["program manager", "discord overlay"]);
const WINDOWS_NOISE_PROCESSES = new Set(["textinputhost", "applicationframehost"]);
const WS_EX_TOOLWINDOW = 0x80;
const WINDOWS_ENUMERATION_LIMIT = 4_096;
const APP_ICON_CACHE_LIMIT = 200;
const APP_ICON_READ_TIMEOUT = Duration.millis(1_500);

const PREFERRED_APP_TOKENS = [
  "vscode",
  "code",
  "cursor",
  "zed",
  "neovide",
  "nvim",
  "antigravity",
  "blender",
  "godot",
  "figma",
  "excel",
  "idea",
  "pycharm",
  "rider",
  "webstorm",
  "ghostty",
  "kitty",
  "alacritty",
  "wezterm",
  "foot",
  "chrome",
  "firefox",
  "safari",
];

// Lists on-screen app windows by CGWindowNumber, the id desktopCapturer uses for `window:<n>:0`.
const MAC_LIST_JXA = `
ObjC.import("CoreGraphics");
ObjC.import("AppKit");
function run() {
  const list = $.CGWindowListCopyWindowInfo(
    $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
    $.kCGNullWindowID,
  );
  $.CFMakeCollectable(list);
  const count = $.CFArrayGetCount(list);
  const appPaths = {};
  const windows = [];
  for (let i = 0; i < count; i++) {
    const w = ObjC.castRefToObject($.CFArrayGetValueAtIndex(list, i));
    const layer = w.objectForKey("kCGWindowLayer").js;
    if (layer !== 0) continue;
    const pid = w.objectForKey("kCGWindowOwnerPID").js;
    if (!(pid in appPaths)) {
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      appPaths[pid] = app.isNil() || app.bundleURL.isNil() ? "" : String(app.bundleURL.path.js || "");
    }
    const b = ObjC.deepUnwrap(w.objectForKey("kCGWindowBounds"));
    windows.push({
      id: w.objectForKey("kCGWindowNumber").js,
      ownerPid: pid,
      ownerName: String(ObjC.unwrap(w.objectForKey("kCGWindowOwnerName")) || ""),
      title: String(ObjC.unwrap(w.objectForKey("kCGWindowName")) || ""),
      layer,
      alpha: w.objectForKey("kCGWindowAlpha").js,
      bounds: { x: b.X, y: b.Y, width: b.Width, height: b.Height },
      appPath: appPaths[pid],
    });
  }
  return JSON.stringify(windows);
}`;

const WIN_LIST_POWERSHELL = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$selfPid = [int]$env:HEUREL_SELF_PID
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class HeurelLearnWinEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  public static List<object> List(int skipPid) {
    var list = new List<object>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      var sb = new StringBuilder(256);
      if (GetWindowText(hWnd, sb, sb.Capacity) <= 0) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if ((int)pid == skipPid) return true;
      RECT rect;
      GetWindowRect(hWnd, out rect);
      int w = Math.Max(0, rect.Right - rect.Left);
      int h = Math.Max(0, rect.Bottom - rect.Top);
      if (w == 0 || h == 0) return true;
      string procName = "";
      string imagePath = "";
      try {
        var proc = System.Diagnostics.Process.GetProcessById((int)pid);
        procName = proc.ProcessName;
        try { imagePath = proc.MainModule.FileName; } catch {}
      } catch {}
      list.Add(new { hwnd = hWnd.ToInt64().ToString(), processId = (int)pid, processName = procName, imagePath = imagePath, title = sb.ToString(), x = rect.Left, y = rect.Top, width = w, height = h });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
[HeurelLearnWinEnum]::List($selfPid) | ConvertTo-Json -Compress
`;

/** Each listed window's executable or app bundle, kept beside the window so the IPC shape stays lean. */
const targetWindowIconPaths = new WeakMap<DesktopLearnTargetWindow, string>();
/**
 * Windows whose title is the app name standing in for an unreadable one. macOS hides window
 * titles until Heurel holds Screen Recording, and such a title cannot identify a document.
 */
const fallbackTitleWindows = new WeakSet<DesktopLearnTargetWindow>();
const appIconDataUrls = new Map<string, string | null>();

function withIconPath(
  window: DesktopLearnTargetWindow,
  iconPath: string | undefined,
): DesktopLearnTargetWindow {
  if (iconPath !== undefined && iconPath.length > 0) targetWindowIconPaths.set(window, iconPath);
  return window;
}

function withFallbackTitle(
  window: DesktopLearnTargetWindow,
  fallback: boolean,
): DesktopLearnTargetWindow {
  if (fallback) fallbackTitleWindows.add(window);
  return window;
}

/** Whether a session may later trust this window's identity without asking the learner again. */
export function isGrantEligibleTargetWindow(window: DesktopLearnTargetWindow): boolean {
  return isNumericLearnTargetWindowId(window.id) && !fallbackTitleWindows.has(window);
}

function rememberAppIcon(iconPath: string, dataUrl: string | null) {
  if (appIconDataUrls.size >= APP_ICON_CACHE_LIMIT) {
    const oldest = appIconDataUrls.keys().next();
    if (!oldest.done) appIconDataUrls.delete(oldest.value);
  }
  appIconDataUrls.set(iconPath, dataUrl);
}

async function loadAppIconDataUrl(iconPath: string): Promise<string | null> {
  // Electron's app is not booted in unit tests, so a missing getFileIcon means no icon.
  if (typeof Electron.app?.getFileIcon !== "function") return null;
  const image = await Electron.app.getFileIcon(iconPath, { size: "normal" });
  return image.isEmpty() ? null : image.toDataURL();
}

function readAppIconDataUrl(iconPath: string): Effect.Effect<string | undefined> {
  if (appIconDataUrls.has(iconPath)) {
    return Effect.succeed(appIconDataUrls.get(iconPath) ?? undefined);
  }
  return Effect.promise(() =>
    loadAppIconDataUrl(iconPath)
      .catch(() => null)
      .then((dataUrl) => {
        rememberAppIcon(iconPath, dataUrl);
        return dataUrl ?? undefined;
      }),
  ).pipe(Effect.timeoutOption(APP_ICON_READ_TIMEOUT), Effect.map(Option.getOrUndefined));
}

/** Attaches each window's app icon, reading every executable once however many windows it owns. */
const withTargetWindowIcons = Effect.fn("learnTargetLock.withTargetWindowIcons")(function* (
  windows: readonly DesktopLearnTargetWindow[],
): Effect.fn.Return<readonly DesktopLearnTargetWindow[]> {
  const iconPaths = new Set<string>();
  for (const window of windows) {
    const iconPath = targetWindowIconPaths.get(window);
    if (iconPath !== undefined) iconPaths.add(iconPath);
  }
  if (iconPaths.size === 0) return windows;
  const icons = new Map(
    yield* Effect.forEach(
      iconPaths,
      (iconPath) =>
        readAppIconDataUrl(iconPath).pipe(Effect.map((icon) => [iconPath, icon] as const)),
      { concurrency: 4 },
    ),
  );
  return windows.map((window) => {
    const iconPath = targetWindowIconPaths.get(window);
    const iconDataUrl = iconPath === undefined ? undefined : icons.get(iconPath);
    if (iconDataUrl === undefined) return window;
    return withFallbackTitle({ ...window, iconDataUrl }, fallbackTitleWindows.has(window));
  });
});

function normalizeAppName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.exe$/i, "")
    .trim();
}

function isSelfWindow(appName: string, title: string): boolean {
  return appName.toLowerCase().includes("heurel") || SELF_WINDOW_TITLE.test(title.trim());
}

function isWindowsNoiseWindow(processName: string, title: string): boolean {
  return (
    WINDOWS_NOISE_TITLES.has(title.trim().toLowerCase()) ||
    WINDOWS_NOISE_PROCESSES.has(normalizeAppName(processName))
  );
}

const UNPREFERRED_APP_PRIORITY = 999;

function appPriority(appName: string): number {
  const lowered = normalizeLearnTargetAppName(appName);
  const index = PREFERRED_APP_TOKENS.findIndex((token) => lowered.includes(token));
  return index === -1 ? UNPREFERRED_APP_PRIORITY : index;
}

/** Matches a candidate window against every field set on a target lock. */
export function matchTargetWindow(
  lock: Pick<
    DesktopLearnTargetLockInput,
    "appName" | "windowTitleContains" | "windowId" | "processId"
  >,
  candidate: DesktopLearnTargetWindow,
): boolean {
  if (lock.windowId !== undefined && candidate.id !== lock.windowId) {
    return false;
  }
  if (lock.processId !== undefined && candidate.processId !== lock.processId) {
    return false;
  }
  if (
    lock.appName.trim().length > 0 &&
    !learnTargetAppNamesMatch(lock.appName, candidate.appName)
  ) {
    return false;
  }
  if (lock.windowTitleContains !== undefined && lock.windowTitleContains.trim().length > 0) {
    if (!candidate.title.toLowerCase().includes(lock.windowTitleContains.toLowerCase())) {
      return false;
    }
  }
  return true;
}

/**
 * Re-checks a lock against the open windows. Once connected, the lock pins that exact window's id
 * and process, so an app-name-only lock (`{ appName: "Excel" }`) never drifts onto a sibling
 * workbook on a later capture.
 */
export function checkTargetLockConnected(
  lock: DesktopLearnTargetLock,
  windows: readonly DesktopLearnTargetWindow[],
): DesktopLearnTargetLock {
  const match = windows.find((candidate) => matchTargetWindow(lock, candidate));
  if (match === undefined) {
    // A web-app course names the app ("Figma"), but its window is the browser showing that tab.
    const tab =
      lock.windowId === undefined && lock.processId === undefined
        ? windows.find(
            (candidate) =>
              isLearnAppBrowserTab(lock.appName, candidate) &&
              matchTargetWindow({ ...lock, appName: candidate.appName }, candidate),
          )
        : undefined;
    if (tab !== undefined) {
      return checkTargetLockConnected({ ...lock, appName: tab.appName, windowId: tab.id }, windows);
    }
    return {
      ...lock,
      connected: false,
    };
  }
  const iconDataUrl = match.iconDataUrl ?? lock.iconDataUrl;
  const processId = lock.processId ?? match.processId;
  return {
    ...lock,
    windowId: lock.windowId ?? match.id,
    ...(processId === undefined ? {} : { processId }),
    connected: true,
    lastSeenTitle: match.title,
    ...(iconDataUrl !== undefined ? { iconDataUrl } : {}),
  };
}

/** The open window of the most preferred work app, such as an editor or Blender, if any is open. */
export function pickPreferredTargetWindow(
  windows: readonly DesktopLearnTargetWindow[],
): DesktopLearnTargetWindow | null {
  let best: DesktopLearnTargetWindow | null = null;
  let bestPriority = UNPREFERRED_APP_PRIORITY;
  for (const window of windows) {
    const priority = appPriority(window.appName);
    if (priority < bestPriority) {
      best = window;
      bestPriority = priority;
    }
  }
  return best;
}

/**
 * The lock a Hands-On session starts with: a requested lock checked against the open windows,
 * or, when none was requested, the most preferred open work app.
 */
export function resolveStartTargetLock(
  lock: DesktopLearnTargetLock | null,
  windows: readonly DesktopLearnTargetWindow[],
  options?: { readonly targetSurface?: LearnTargetSurface | null | undefined },
): DesktopLearnTargetLock | null {
  if (lock !== null) return checkTargetLockConnected(lock, windows);
  // A concept course has no app to practice in, so any open window would be a guess.
  if (options?.targetSurface === "concept") return null;
  const preferred = pickPreferredTargetWindow(windows);
  if (preferred === null) return null;
  return {
    appName: preferred.appName,
    windowId: preferred.id,
    ...(preferred.processId === undefined ? {} : { processId: preferred.processId }),
    connected: true,
    lastSeenTitle: preferred.title,
    ...(preferred.iconDataUrl !== undefined ? { iconDataUrl: preferred.iconDataUrl } : {}),
  };
}

export function parseHyprlandTargetWindows(
  rawJson: string,
  selfPid = NodeProcess.pid,
): readonly DesktopLearnTargetWindow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const results: DesktopLearnTargetWindow[] = [];
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const address = typeof record.address === "string" ? record.address.trim() : "";
    const pid = typeof record.pid === "number" ? record.pid : -1;
    const className = typeof record.class === "string" ? record.class.trim() : "";
    const title = typeof record.title === "string" ? record.title.trim() : "";
    const mapped = record.mapped !== false;
    const hidden = record.hidden === true;
    const workspace =
      typeof record.workspace === "object" && record.workspace !== null
        ? (record.workspace as Record<string, unknown>)
        : null;
    const workspaceId = typeof workspace?.id === "number" ? workspace.id : 0;
    if (
      !HYPRLAND_ADDRESS_PATTERN.test(address) ||
      !mapped ||
      hidden ||
      workspaceId < 0 ||
      pid === selfPid ||
      (className.length === 0 && title.length === 0) ||
      isSelfWindow(className, title)
    ) {
      continue;
    }
    const at = Array.isArray(record.at) ? record.at : null;
    const size = Array.isArray(record.size) ? record.size : null;
    const bounds =
      at !== null &&
      size !== null &&
      typeof at[0] === "number" &&
      typeof at[1] === "number" &&
      typeof size[0] === "number" &&
      typeof size[1] === "number" &&
      size[0] > 0 &&
      size[1] > 0
        ? { x: at[0], y: at[1], width: size[0], height: size[1] }
        : undefined;
    results.push({
      id: address,
      appName: className || "Window",
      title: title || className,
      ...(pid > 0 ? { processId: pid } : {}),
      ...(bounds !== undefined ? { bounds } : {}),
      platform: "linux",
    });
  }
  return results.toSorted(
    (left, right) =>
      appPriority(left.appName) - appPriority(right.appName) ||
      left.title.localeCompare(right.title),
  );
}

export function parseWindowsTargetWindows(
  rawJson: string,
  selfPid = NodeProcess.pid,
): readonly DesktopLearnTargetWindow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed !== null && typeof parsed === "object"
      ? [parsed]
      : [];
  return windowsRecordsToTargetWindows(items, selfPid);
}

function windowsRecordsToTargetWindows(
  items: readonly unknown[],
  selfPid: number,
): readonly DesktopLearnTargetWindow[] {
  const results: DesktopLearnTargetWindow[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const hwnd =
      typeof record.hwnd === "number" || typeof record.hwnd === "string"
        ? String(record.hwnd).trim()
        : "";
    const processId = typeof record.processId === "number" ? record.processId : undefined;
    const processName = typeof record.processName === "string" ? record.processName.trim() : "";
    const title = typeof record.title === "string" ? record.title.trim() : "";
    const imagePath = typeof record.imagePath === "string" ? record.imagePath.trim() : undefined;
    if (
      !/^\d+$/.test(hwnd) ||
      title.length === 0 ||
      processId === selfPid ||
      isSelfWindow(processName, title) ||
      isWindowsNoiseWindow(processName, title)
    ) {
      continue;
    }
    const bounds =
      typeof record.x === "number" &&
      typeof record.y === "number" &&
      typeof record.width === "number" &&
      typeof record.height === "number" &&
      record.width > 0 &&
      record.height > 0
        ? { x: record.x, y: record.y, width: record.width, height: record.height }
        : undefined;
    results.push(
      withIconPath(
        {
          id: `hwnd:${hwnd}`,
          appName: processName || "Window",
          title,
          ...(processId !== undefined && processId > 0 ? { processId } : {}),
          ...(bounds !== undefined ? { bounds } : {}),
          platform: "windows",
        },
        imagePath,
      ),
    );
  }
  return results.toSorted(
    (left, right) =>
      appPriority(left.appName) - appPriority(right.appName) ||
      left.title.localeCompare(right.title),
  );
}

function processNameFromImagePath(imagePath: string): string {
  const base = imagePath.split(/[\\/]/).pop() ?? "";
  return base.replace(/\.exe$/i, "");
}

/**
 * Walks the desktop's top-level windows in z-order, keeping the ones a user could switch to:
 * visible, unowned, not tool windows, and not cloaked (suspended UWP apps, other desktops).
 */
export function enumerateWindowsTopLevelWindows(
  api: WindowsWindowEnumerationApi,
  selfPid = NodeProcess.pid,
): readonly DesktopLearnTargetWindow[] {
  const records: Array<Record<string, unknown>> = [];
  const visited = new Set<bigint>();
  const imagePaths = new Map<number, string>();
  let handle = api.getTopWindow();
  for (let index = 0; handle !== 0n && index < WINDOWS_ENUMERATION_LIMIT; index += 1) {
    if (visited.has(handle)) break;
    visited.add(handle);
    const current = handle;
    handle = api.getNextWindow(current);
    if (
      !api.isWindowVisible(current) ||
      (api.getExtendedStyle(current) & WS_EX_TOOLWINDOW) !== 0 ||
      api.getOwnerWindow(current) !== 0n ||
      api.isWindowCloaked(current)
    ) {
      continue;
    }
    const title = api.getWindowText(current).trim();
    if (title.length === 0) continue;
    const { processId } = api.getWindowThreadAndProcessId(current);
    if (processId === selfPid) continue;
    let imagePath = imagePaths.get(processId);
    if (imagePath === undefined) {
      imagePath = api.getProcessImagePath(processId);
      imagePaths.set(processId, imagePath);
    }
    const rect = api.getWindowRect(current);
    if (rect === undefined || rect.width === 0 || rect.height === 0) continue;
    records.push({
      hwnd: current.toString(),
      processId,
      processName: processNameFromImagePath(imagePath),
      imagePath,
      title,
      ...rect,
    });
  }
  return windowsRecordsToTargetWindows(records, selfPid);
}

const listWindowsTargetWindowsNative = (selfPid: number) =>
  Effect.tryPromise({
    try: async () =>
      enumerateWindowsTopLevelWindows(await loadWindowsWindowEnumerationApi(), selfPid),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));

/** Parses `MAC_LIST_JXA` output: one target per visible app window, keyed by CGWindowNumber. */
export function parseMacTargetWindows(
  stdout: string,
  selfPid = NodeProcess.pid,
): readonly DesktopLearnTargetWindow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const results: DesktopLearnTargetWindow[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const windowNumber = record.id;
    const processId = record.ownerPid;
    const appName = typeof record.ownerName === "string" ? record.ownerName.trim() : "";
    const realTitle = typeof record.title === "string" ? record.title.trim() : "";
    const appPath = typeof record.appPath === "string" ? record.appPath.trim() : undefined;
    const rawBounds =
      typeof record.bounds === "object" && record.bounds !== null
        ? (record.bounds as Record<string, unknown>)
        : null;
    const bounds =
      rawBounds !== null &&
      typeof rawBounds.x === "number" &&
      typeof rawBounds.y === "number" &&
      typeof rawBounds.width === "number" &&
      typeof rawBounds.height === "number" &&
      rawBounds.width > 0 &&
      rawBounds.height > 0
        ? { x: rawBounds.x, y: rawBounds.y, width: rawBounds.width, height: rawBounds.height }
        : undefined;
    if (
      typeof windowNumber !== "number" ||
      !Number.isInteger(windowNumber) ||
      windowNumber <= 0 ||
      typeof processId !== "number" ||
      processId <= 0 ||
      record.layer !== 0 ||
      typeof record.alpha !== "number" ||
      record.alpha <= 0 ||
      bounds === undefined ||
      isMacSharingIndicatorWindow({ title: realTitle, bounds }) ||
      appName.length === 0 ||
      appName === "Electron" ||
      processId === selfPid ||
      isSelfWindow(appName, realTitle)
    ) {
      continue;
    }
    const id = `cgwin:${windowNumber}`;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push(
      withFallbackTitle(
        withIconPath(
          {
            id,
            appName,
            title: realTitle || appName,
            processId,
            bounds,
            platform: "macos",
          },
          appPath,
        ),
        realTitle.length === 0,
      ),
    );
  }
  return results.toSorted(
    (left, right) =>
      appPriority(left.appName) - appPriority(right.appName) ||
      left.title.localeCompare(right.title),
  );
}

function execFileText(
  command: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number; readonly env?: NodeJS.ProcessEnv },
): Effect.Effect<string | null> {
  return Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        NodeChildProcess.execFile(
          command,
          [...args],
          {
            timeout: options?.timeoutMs ?? 2_500,
            maxBuffer: 1024 * 1024,
            windowsHide: true,
            ...(options?.env ? { env: options.env } : {}),
          },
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

function activeWindowToTarget(active: ActiveWindow): DesktopLearnTargetWindow | null {
  const appName = active.owner.name.replace(/\.exe$/i, "").trim() || active.owner.name;
  const realTitle = active.title.trim();
  const title = realTitle || appName;
  if (active.owner.processId === NodeProcess.pid || isSelfWindow(appName, title)) return null;
  return withFallbackTitle(
    withIconPath(
      {
        id: active.platform === "windows" ? `hwnd:${active.id}` : `cgwin:${active.id}`,
        appName: appName || "Window",
        title,
        ...(active.owner.processId > 0 ? { processId: active.owner.processId } : {}),
        bounds: active.bounds,
        platform: active.platform,
      },
      active.owner.path,
    ),
    realTitle.length === 0,
  );
}

interface ListTargetWindowsInput {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly selfPid?: number;
}

/** Resolves Learn overlay platform capabilities from Electron's OS platform and process env. */
export function resolveDesktopLearnPlatformCapabilities(input: {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly hasAccessibility?: boolean | undefined;
  readonly hasScreenCapture?: boolean | undefined;
}): DesktopLearnPlatformCapabilities {
  return resolveLearnPlatformCapabilities({
    platform: input.platform,
    desktopSession: input.env.XDG_CURRENT_DESKTOP ?? input.env.DESKTOP_SESSION,
    waylandDisplay: input.env.WAYLAND_DISPLAY,
    hyprlandInstanceSignature: input.env.HYPRLAND_INSTANCE_SIGNATURE,
    ...(input.hasAccessibility === undefined ? {} : { hasAccessibility: input.hasAccessibility }),
    ...(input.hasScreenCapture === undefined ? {} : { hasScreenCapture: input.hasScreenCapture }),
  });
}

const scanTargetWindows = Effect.fn("learnTargetLock.scanTargetWindows")(function* (
  input: ListTargetWindowsInput,
): Effect.fn.Return<readonly DesktopLearnTargetWindow[]> {
  const selfPid = input.selfPid ?? NodeProcess.pid;
  if (!resolveDesktopLearnPlatformCapabilities(input).canListWindows) {
    return [];
  }

  if (input.platform === "linux") {
    if (!input.env.HYPRLAND_INSTANCE_SIGNATURE?.trim()) {
      return [];
    }
    const stdout = yield* execFileText("hyprctl", ["clients", "-j"], {
      timeoutMs: 2_000,
      env: input.env,
    });
    return stdout ? parseHyprlandTargetWindows(stdout, selfPid) : [];
  }

  if (input.platform === "darwin") {
    const stdout = yield* execFileText(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", MAC_LIST_JXA],
      { timeoutMs: 2_000 },
    );
    if (stdout) {
      const parsed = parseMacTargetWindows(stdout, selfPid);
      if (parsed.length > 0) return parsed;
    }
    const front = yield* Effect.tryPromise({
      try: () => activeWindow("darwin"),
      catch: () => undefined,
    }).pipe(Effect.orElseSucceed(() => undefined));
    const mapped = front ? activeWindowToTarget(front) : null;
    return mapped ? [mapped] : [];
  }

  if (input.platform === "win32") {
    const native = yield* listWindowsTargetWindowsNative(selfPid);
    if (native !== null) return native;
    const stdout = yield* execFileText(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", WIN_LIST_POWERSHELL],
      {
        timeoutMs: 5_000,
        env: { ...input.env, HEUREL_SELF_PID: String(selfPid) },
      },
    );
    if (stdout) {
      const parsed = parseWindowsTargetWindows(stdout, selfPid);
      if (parsed.length > 0) return parsed;
    }
    const front = yield* Effect.tryPromise({
      try: () => activeWindow("win32"),
      catch: () => undefined,
    }).pipe(Effect.orElseSucceed(() => undefined));
    const mapped = front ? activeWindowToTarget(front) : null;
    return mapped ? [mapped] : [];
  }

  return [];
});

export const listTargetWindows = Effect.fn("learnTargetLock.listTargetWindows")(function* (
  input: ListTargetWindowsInput,
): Effect.fn.Return<readonly DesktopLearnTargetWindow[]> {
  return yield* withTargetWindowIcons(yield* scanTargetWindows(input));
});

function numericWindowNumber(id: string | undefined): string | undefined {
  return id !== undefined && isNumericLearnTargetWindowId(id)
    ? id.slice(id.indexOf(":") + 1)
    : undefined;
}

/**
 * The capture source for the locked window, or none. A window the OS addresses by number is
 * matched by that number alone; anything else by title, then app name, and never by guess.
 */
export function matchDesktopCapturerSource(
  sources: readonly Electron.DesktopCapturerSource[],
  target: DesktopLearnTargetWindow | undefined,
  lock: DesktopLearnTargetLock | null,
): Electron.DesktopCapturerSource | undefined {
  const windowNumber = numericWindowNumber(lock?.windowId) ?? numericWindowNumber(target?.id);
  if (windowNumber !== undefined) {
    return sources.find((source) => source.id.startsWith(`window:${windowNumber}:`));
  }
  const candidates = sources.filter(
    (source) => source.id.startsWith("window:") && !isSelfWindow("", source.name),
  );
  const titleHint = (target?.title ?? lock?.windowTitleContains ?? "").trim().toLowerCase();
  if (titleHint.length > 0) {
    const byTitle = candidates.find((source) => source.name.toLowerCase().includes(titleHint));
    if (byTitle) return byTitle;
  }
  const appHint = normalizeAppName(target?.appName ?? lock?.appName ?? "");
  if (appHint.length === 0) return undefined;
  return candidates.find((source) => normalizeAppName(source.name).includes(appHint));
}

/** A thread or course can give Heurel's window any title, so its own windows go by their id. */
function withoutOwnWindows(
  sources: readonly Electron.DesktopCapturerSource[],
): readonly Electron.DesktopCapturerSource[] {
  const own = new Set(
    Electron.BrowserWindow.getAllWindows()
      .filter((window) => !window.isDestroyed())
      .map((window) => window.getMediaSourceId().split(":")[1]),
  );
  return sources.filter((source) => !own.has(source.id.split(":")[1]));
}

export type EncodedLearnCapture = { readonly dataUrl: string; readonly size: Electron.Size };

/** Resizes a captured image to `maxEdge` (long edge) and encodes JPEG q80 with honest post-resize size. */
export function encodeLearnCaptureImage(
  thumbnail: Electron.NativeImage,
  maxEdge: number,
): EncodedLearnCapture | undefined {
  if (thumbnail.isEmpty()) return undefined;
  const { width, height } = thumbnail.getSize();
  const scale = Math.min(1, maxEdge / Math.max(1, width, height));
  const resized =
    scale < 1
      ? thumbnail.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
          quality: "best",
        })
      : thumbnail;
  const jpeg = resized.toJPEG(CAPTURE_JPEG_QUALITY);
  if (jpeg.length === 0) return undefined;
  // Accessibility boxes and region snaps depend on the encoded image's exact dimensions.
  return { dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`, size: resized.getSize() };
}

function pngIconDataUrl(value: string | undefined): string | undefined {
  return value !== undefined &&
    value.length <= SNAP_SHOT_ICON_DATA_URL_MAX_CHARS &&
    /^data:image\/png;base64,/i.test(value)
    ? value
    : undefined;
}

/**
 * Strictly on-demand capture invoked only on explicit Check / Snap actions.
 * Never runs background polling or continuous screen recording.
 */
export const captureTargetContext = Effect.fn("learnTargetLock.captureTargetContext")(
  function* (input: {
    readonly platform: NodeJS.Platform;
    readonly env: NodeJS.ProcessEnv;
    readonly lock: DesktopLearnTargetLock | null;
    readonly accessibility?: Pick<AccessibilityProcessPool, "read">;
    /** Caps the snap at the battery long edge instead of the AC one. */
    readonly onBattery?: boolean;
  }): Effect.fn.Return<DesktopLearnCaptureTargetResult> {
    const candidates = yield* scanTargetWindows({
      platform: input.platform,
      env: input.env,
    });

    let target: DesktopLearnTargetWindow | undefined =
      input.lock !== null
        ? candidates.find((candidate) => matchTargetWindow(input.lock!, candidate))
        : undefined;

    if (target === undefined && (input.platform === "win32" || input.platform === "darwin")) {
      const front = yield* Effect.tryPromise({
        try: () => activeWindow(input.platform),
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));
      const mapped = front ? activeWindowToTarget(front) : null;
      if (mapped && (input.lock === null || matchTargetWindow(input.lock, mapped))) {
        target = mapped;
      }
    }

    if (target === undefined && input.lock === null) {
      target = candidates[0];
    }

    const appName = target?.appName ?? input.lock?.appName;
    const windowTitle = target?.title ?? input.lock?.lastSeenTitle;

    const sources = yield* Effect.tryPromise({
      try: () =>
        Electron.desktopCapturer.getSources({
          types: ["window"],
          thumbnailSize: CAPTURE_THUMBNAIL_SIZE,
        }),
      catch: () => [] as Electron.DesktopCapturerSource[],
    }).pipe(Effect.orElseSucceed(() => [] as Electron.DesktopCapturerSource[]));

    const matchedSource = matchDesktopCapturerSource(
      withoutOwnWindows(sources),
      target,
      input.lock,
    );
    const encoded =
      matchedSource === undefined
        ? undefined
        : encodeLearnCaptureImage(
            matchedSource.thumbnail,
            input.onBattery === true ? CAPTURE_MAX_EDGE.battery : CAPTURE_MAX_EDGE.ac,
          );

    // The tutor reads a snap as an image; accessibility text alone is not a snap.
    if (encoded === undefined) {
      const reason =
        matchedSource !== undefined
          ? ("capture-failed" as const)
          : input.lock !== null
            ? ("target-not-found" as const)
            : target === undefined
              ? ("no-target" as const)
              : ("capture-failed" as const);
      return {
        captured: false,
        ...(appName !== undefined ? { appName } : {}),
        ...(windowTitle !== undefined ? { windowTitle } : {}),
        reason,
        error:
          reason === "target-not-found"
            ? `Locked target window "${input.lock!.appName}" was not found.`
            : input.platform === "darwin"
              ? "Could not capture the target window. Check that Heurel has Screen Recording permission in System Settings > Privacy & Security."
              : "Could not capture the target window.",
      };
    }

    let context: CapturedWindowAccessibilityContext | undefined;
    if (input.accessibility !== undefined && target?.processId !== undefined && target.bounds) {
      const request = {
        active: {
          title: target.title,
          bounds: target.bounds,
          owner: { processId: target.processId },
        },
        platform: input.platform,
        sourceTitle: matchedSource?.name ?? target.title,
        imageSize: encoded.size,
        windowLookup: "pid" as const,
      };
      const reader = input.accessibility;
      context = yield* Effect.tryPromise({
        try: () => reader.read(request).result,
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));
    }
    const capturedAt = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
    const appIconDataUrl = pngIconDataUrl(target?.iconDataUrl ?? input.lock?.iconDataUrl);
    const source: SnapShotSource = {
      kind: "snap-shot",
      capturedAt,
      appName: boundedSnapShotString(appName, 255) ?? "Window",
      windowTitle: boundedSnapShotString(windowTitle ?? matchedSource?.name, 1_000) ?? "",
      ...(context?.accessibleText ? { accessibleText: context.accessibleText } : {}),
      ...(context?.accessibility ? { accessibility: context.accessibility } : {}),
      ...(appIconDataUrl !== undefined ? { appIconDataUrl } : {}),
    };

    return {
      captured: true,
      ...(appName !== undefined ? { appName } : {}),
      ...(windowTitle !== undefined ? { windowTitle } : {}),
      dataUrl: encoded.dataUrl,
      mimeType: "image/jpeg" as const,
      imageSize: encoded.size,
      source,
    };
  },
);
