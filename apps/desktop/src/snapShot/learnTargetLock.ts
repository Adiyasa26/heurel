// @effect-diagnostics nodeBuiltinImport:off -- Target-window enumeration invokes OS window-manager tools via Node child_process.
import * as NodeChildProcess from "node:child_process";
import * as NodeProcess from "node:process";

import {
  learnTargetAppNamesMatch,
  normalizeLearnTargetAppName,
  type DesktopLearnCaptureTargetResult,
  type DesktopLearnTargetLock,
  type DesktopLearnTargetLockInput,
  type DesktopLearnTargetWindow,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import {
  loadWindowsWindowEnumerationApi,
  type WindowsWindowEnumerationApi,
} from "../electron/WindowsForeground.ts";
import { activeWindow, type ActiveWindow } from "./ActiveWindow.ts";
import { accessibleWindowText } from "./snapShot.ts";
import type { CapturedWindowAccessibilityContext } from "./SnapShotAccessibility.ts";
import { startSnapShotAccessibilityProcess } from "./SnapShotAccessibilityProcess.ts";

const HYPRLAND_ADDRESS_PATTERN = /^0x[0-9a-f]+$/i;
const DEFAULT_ACCESSIBILITY_SUMMARY_MAX_CHARS = 4_000;
const CAPTURE_THUMBNAIL_SIZE = { width: 1_600, height: 1_000 } as const;

const SELF_WINDOW_TOKENS = ["t3 code", "t3-learn-pane", "t3code"];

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

const MAC_LIST_APPLESCRIPT = [
  'tell application "System Events"',
  "  set outLines to {}",
  "  repeat with p in (every application process whose background only is false and visible is true)",
  "    set appName to name of p",
  '    set winTitle to ""',
  "    set appPid to unix id of p",
  '    set appPath to ""',
  "    try",
  "      set appPath to POSIX path of (application file of p as alias)",
  "    end try",
  "    try",
  "      if (count of windows of p) > 0 then set winTitle to name of front window of p",
  "    end try",
  "    set end of outLines to appName & tab & winTitle & tab & (appPid as text) & tab & appPath",
  "  end repeat",
  "  set AppleScript's text item delimiters to linefeed",
  "  return outLines as text",
  "end tell",
].join("\n");

const WIN_LIST_POWERSHELL = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$selfPid = [int]$env:T3_SELF_PID
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class T3LearnWinEnum {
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
[T3LearnWinEnum]::List($selfPid) | ConvertTo-Json -Compress
`;

/** Each listed window's executable or app bundle, kept beside the window so the IPC shape stays lean. */
const targetWindowIconPaths = new WeakMap<DesktopLearnTargetWindow, string>();
const appIconDataUrls = new Map<string, string | null>();

function withIconPath(
  window: DesktopLearnTargetWindow,
  iconPath: string | undefined,
): DesktopLearnTargetWindow {
  if (iconPath !== undefined && iconPath.length > 0) targetWindowIconPaths.set(window, iconPath);
  return window;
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
    return iconDataUrl === undefined ? window : { ...window, iconDataUrl };
  });
});

function normalizeAppName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.exe$/i, "")
    .trim();
}

function isSelfWindow(appName: string, title: string): boolean {
  const haystack = `${appName} ${title}`.toLowerCase();
  return SELF_WINDOW_TOKENS.some((token) => haystack.includes(token));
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

export function checkTargetLockConnected(
  lock: DesktopLearnTargetLock,
  windows: readonly DesktopLearnTargetWindow[],
): DesktopLearnTargetLock {
  const match = windows.find((candidate) => matchTargetWindow(lock, candidate));
  if (match === undefined) {
    return {
      ...lock,
      connected: false,
    };
  }
  const iconDataUrl = match.iconDataUrl ?? lock.iconDataUrl;
  return {
    ...lock,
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
): DesktopLearnTargetLock | null {
  if (lock !== null) return checkTargetLockConnected(lock, windows);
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

export function parseMacTargetWindows(
  stdout: string,
  selfPid = NodeProcess.pid,
): readonly DesktopLearnTargetWindow[] {
  const results: DesktopLearnTargetWindow[] = [];
  const seen = new Set<string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const parts = line.split("\t");
    const appName = (parts[0] ?? "").trim();
    const title = (parts[1] ?? appName).trim();
    const parsedPid = parts[2] !== undefined ? Number.parseInt(parts[2].trim(), 10) : Number.NaN;
    const processId = Number.isFinite(parsedPid) && parsedPid > 0 ? parsedPid : undefined;
    const appPath = parts[3]?.trim();
    if (
      appName.length === 0 ||
      appName === "Electron" ||
      processId === selfPid ||
      isSelfWindow(appName, title) ||
      seen.has(`${appName}\0${title}`)
    ) {
      continue;
    }
    seen.add(`${appName}\0${title}`);
    results.push(
      withIconPath(
        {
          id: `macapp:${appName}`,
          appName,
          title: title || appName,
          ...(processId !== undefined ? { processId } : {}),
          platform: "macos",
        },
        appPath,
      ),
    );
  }
  return results.toSorted(
    (left, right) =>
      appPriority(left.appName) - appPriority(right.appName) ||
      left.title.localeCompare(right.title),
  );
}

export function summarizeAccessibilityContext(
  context: CapturedWindowAccessibilityContext | undefined,
  maxChars = DEFAULT_ACCESSIBILITY_SUMMARY_MAX_CHARS,
): string | undefined {
  if (context === undefined) return undefined;
  let text = context.accessibleText?.trim();
  if (!text && context.accessibility !== undefined) {
    if (context.accessibility.format === "flat-text") {
      text = context.accessibility.text.trim();
    } else if (context.accessibility.format === "element-tree") {
      text = accessibleWindowText(context.accessibility.root, maxChars).trim();
    }
  }
  if (!text) return undefined;
  return text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars - 1))}…` : text;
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
  const title = active.title.trim() || appName;
  if (isSelfWindow(appName, title)) return null;
  return withIconPath(
    {
      id: active.platform === "windows" ? `hwnd:${active.id}` : `cgwin:${active.id}`,
      appName: appName || "Window",
      title,
      ...(active.owner.processId > 0 ? { processId: active.owner.processId } : {}),
      bounds: active.bounds,
      platform: active.platform,
    },
    active.owner.path,
  );
}

interface ListTargetWindowsInput {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly selfPid?: number;
}

const scanTargetWindows = Effect.fn("learnTargetLock.scanTargetWindows")(function* (
  input: ListTargetWindowsInput,
): Effect.fn.Return<readonly DesktopLearnTargetWindow[]> {
  const selfPid = input.selfPid ?? NodeProcess.pid;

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
    const stdout = yield* execFileText("/usr/bin/osascript", ["-e", MAC_LIST_APPLESCRIPT], {
      timeoutMs: 2_000,
    });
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
        env: { ...input.env, T3_SELF_PID: String(selfPid) },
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

function matchDesktopCapturerSource(
  sources: readonly Electron.DesktopCapturerSource[],
  target: DesktopLearnTargetWindow | undefined,
  lock: DesktopLearnTargetLock | null,
): Electron.DesktopCapturerSource | undefined {
  if (sources.length === 0) return undefined;
  const numericId = target?.id.replace(/^(hwnd:|cgwin:)/, "");
  if (numericId && /^\d+$/.test(numericId)) {
    const byId = sources.find((source) => source.id.startsWith(`window:${numericId}:`));
    if (byId) return byId;
  }
  const titleHint = (target?.title ?? lock?.windowTitleContains ?? "").trim().toLowerCase();
  if (titleHint.length > 0) {
    const byTitle = sources.find((source) => source.name.toLowerCase().includes(titleHint));
    if (byTitle) return byTitle;
  }
  const appHint = normalizeAppName(target?.appName ?? lock?.appName ?? "");
  if (appHint.length > 0) {
    const byApp = sources.find((source) => normalizeAppName(source.name).includes(appHint));
    if (byApp) return byApp;
  }
  return sources.find((source) => !isSelfWindow("", source.name)) ?? sources[0];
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
    readonly accessibilityWorkerPath?: string;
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
          types: ["window", "screen"],
          thumbnailSize: CAPTURE_THUMBNAIL_SIZE,
        }),
      catch: () => [] as Electron.DesktopCapturerSource[],
    }).pipe(Effect.orElseSucceed(() => [] as Electron.DesktopCapturerSource[]));

    const matchedSource = matchDesktopCapturerSource(sources, target, input.lock);
    const dataUrl =
      matchedSource !== undefined && !matchedSource.thumbnail.isEmpty()
        ? matchedSource.thumbnail.toDataURL()
        : undefined;

    let accessibilitySummary: string | undefined;
    if (
      input.accessibilityWorkerPath !== undefined &&
      target?.processId !== undefined &&
      target.bounds !== undefined
    ) {
      const worker = startSnapShotAccessibilityProcess(input.accessibilityWorkerPath);
      const context = yield* Effect.tryPromise({
        try: () =>
          worker.read({
            active: {
              title: target.title,
              bounds: target.bounds!,
              owner: { processId: target.processId! },
            },
            platform: input.platform,
            sourceTitle: matchedSource?.name ?? target.title,
            imageSize: {
              width: Math.max(1, target.bounds!.width),
              height: Math.max(1, target.bounds!.height),
            },
          }).result,
        catch: () => undefined,
      }).pipe(
        Effect.ensuring(Effect.sync(() => worker.close())),
        Effect.orElseSucceed(() => undefined),
      );
      accessibilitySummary = summarizeAccessibilityContext(context);
    }

    if (dataUrl === undefined && accessibilitySummary === undefined) {
      return {
        captured: false,
        ...(appName !== undefined ? { appName } : {}),
        ...(windowTitle !== undefined ? { windowTitle } : {}),
        error:
          input.lock !== null && target === undefined
            ? `Locked target window "${input.lock.appName}" was not found.`
            : "No target window image or accessibility context could be captured.",
      };
    }

    return {
      captured: true,
      ...(appName !== undefined ? { appName } : {}),
      ...(windowTitle !== undefined ? { windowTitle } : {}),
      ...(dataUrl !== undefined ? { dataUrl } : {}),
      ...(accessibilitySummary !== undefined ? { accessibilitySummary } : {}),
    };
  },
);
