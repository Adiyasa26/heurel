// oxlint-disable effecttsgo/node-builtin-import -- Unit tests create temporary .app bundles to verify macOS Info.plist scanning.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it, vi } from "@effect/vitest";
import type { DesktopLearnTargetWindow } from "@heurel/contracts/ipc";

import {
  createLearnAppDiscoverySessionCache,
  HKEY_CURRENT_USER,
  HKEY_LOCAL_MACHINE,
  parseMacInfoPlistXml,
  readWindowsUninstallAppsWithApi,
  scanMacApplications,
  type WindowsUninstallRegistryApi,
} from "./learnAppDiscovery.ts";

function makeWindow(
  overrides: Partial<DesktopLearnTargetWindow> &
    Pick<DesktopLearnTargetWindow, "appName" | "title">,
): DesktopLearnTargetWindow {
  return {
    id: overrides.id ?? "hwnd:100",
    appName: overrides.appName,
    title: overrides.title,
    platform: overrides.platform ?? "windows",
    ...(overrides.processId === undefined ? {} : { processId: overrides.processId }),
    ...(overrides.iconDataUrl === undefined ? {} : { iconDataUrl: overrides.iconDataUrl }),
  };
}

describe("readWindowsUninstallAppsWithApi", () => {
  it("reads HKLM, WOW6432Node, and HKCU Uninstall hives and closes every opened HKEY", () => {
    let nextHandle = 100n;
    const openHandles = new Set<bigint>();
    const closedHandles: bigint[] = [];
    const handleMeta = new Map<bigint, string>();

    const tree: Readonly<
      Record<string, Readonly<Record<string, Readonly<Record<string, string | "THROW_ON_QUERY">>>>>
    > = {
      [`${HKEY_LOCAL_MACHINE}:SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall`]: {
        "Blender-4.2": { DisplayName: "Blender 4.2.1", DisplayVersion: "4.2.1" },
        NoDisplayName: { DisplayVersion: "1.0" },
        SecretPayroll: { DisplayName: "SecretPayrollAgent 4.1", DisplayVersion: "4.1.0" },
      },
      [`${HKEY_LOCAL_MACHINE}:SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall`]:
        {
          Excel16: { DisplayName: "Microsoft Excel", DisplayVersion: "16.0.18025" },
          ThrowsSubkey: { DisplayName: "THROW_ON_QUERY" },
        },
      [`${HKEY_CURRENT_USER}:SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall`]: {
        VSCodeUser: {
          DisplayName: "Microsoft Visual Studio Code (User)",
          DisplayVersion: "1.96.2",
        },
        ExcelDuplicate: { DisplayName: "Microsoft Excel" },
        AccessDenied: { DisplayName: "DENIED" },
      },
    };

    const api: WindowsUninstallRegistryApi = {
      openKey: (rootKey, subkey) => {
        if (subkey === "AccessDenied") return null;
        const parentPath = handleMeta.get(rootKey);
        const path = parentPath === undefined ? `${rootKey}:${subkey}` : `${parentPath}\\${subkey}`;
        const handle = (nextHandle += 1n);
        openHandles.add(handle);
        handleMeta.set(handle, path);
        return handle;
      },
      enumSubkeys: (key) => {
        const hivePath = handleMeta.get(key);
        const hive = hivePath === undefined ? undefined : tree[hivePath];
        return hive === undefined ? [] : Object.keys(hive);
      },
      queryStringValue: (key, valueName) => {
        const fullPath = handleMeta.get(key);
        if (fullPath === undefined) return undefined;
        const splitIdx = fullPath.lastIndexOf("\\");
        const hivePath = fullPath.slice(0, splitIdx);
        const subkeyName = fullPath.slice(splitIdx + 1);
        const value = tree[hivePath]?.[subkeyName]?.[valueName];
        if (value === "THROW_ON_QUERY") throw new Error("registry read failed");
        return value;
      },
      closeKey: (key) => {
        openHandles.delete(key);
        closedHandles.push(key);
      },
    };

    const records = readWindowsUninstallAppsWithApi(api);

    expect(records).toEqual([
      { displayName: "Blender 4.2.1", os: "windows", version: "4.2.1" },
      { displayName: "SecretPayrollAgent 4.1", os: "windows", version: "4.1.0" },
      { displayName: "Microsoft Excel", os: "windows", version: "16.0.18025" },
      { displayName: "Microsoft Visual Studio Code (User)", os: "windows", version: "1.96.2" },
      { displayName: "Microsoft Excel", os: "windows" },
    ]);
    // Every opened hive and subkey handle (3 hives + 7 opened subkeys, including throwing one) is closed.
    expect(openHandles.size).toBe(0);
    expect(closedHandles.length).toBe(10);
  });
});

describe("macOS Info.plist discovery", () => {
  it("parses UTF-8 XML Info.plist values and decodes XML entities", () => {
    const parsed = parseMacInfoPlistXml(`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>org.blenderfoundation.blender</string>
  <key>CFBundleDisplayName</key>
  <string>Blender &amp; Tools</string>
  <key>CFBundleName</key>
  <string>Blender</string>
  <key>CFBundleShortVersionString</key>
  <string>4.2.1</string>
</dict>
</plist>`);

    expect(parsed).toEqual({
      bundleId: "org.blenderfoundation.blender",
      displayName: "Blender & Tools",
      appName: "Blender",
      version: "4.2.1",
    });
  });

  it("keeps out-of-range numeric entities verbatim instead of throwing", () => {
    const parsed = parseMacInfoPlistXml(`<plist><dict>
  <key>CFBundleName</key><string>Bad &#x110000; &#99999999999; &#65; Name</string>
</dict></plist>`);
    expect(parsed.appName).toBe("Bad &#x110000; &#99999999999; A Name");
  });

  it("skips one unreadable bundle without aborting discovery of the others", async () => {
    const tempRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "heurel-learn-mac-bad-"));
    try {
      const brokenDir = NodePath.join(tempRoot, "Broken.app", "Contents");
      const blenderDir = NodePath.join(tempRoot, "Blender.app", "Contents");
      await NodeFSP.mkdir(brokenDir, { recursive: true });
      await NodeFSP.mkdir(blenderDir, { recursive: true });
      await NodeFSP.writeFile(NodePath.join(brokenDir, "Info.plist"), Buffer.from("bplist00x"));
      await NodeFSP.writeFile(
        NodePath.join(blenderDir, "Info.plist"),
        `<plist><dict>
  <key>CFBundleIdentifier</key><string>org.blenderfoundation.blender</string>
  <key>CFBundleName</key><string>Blender &#x110000;</string>
</dict></plist>`,
        "utf8",
      );

      const scanned = await scanMacApplications({
        appDirs: [tempRoot],
        convertBinaryPlistToJson: async () => {
          throw new Error("plutil crashed");
        },
      });

      expect(scanned).toEqual([
        {
          bundleId: "org.blenderfoundation.blender",
          displayName: "Blender &#x110000;",
          appName: "Blender &#x110000;",
          os: "macos",
        },
      ]);
    } finally {
      await NodeFSP.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("scans XML plists directly and falls back to plutil mock for binary plists", async () => {
    const tempRoot = await NodeFSP.mkdtemp(
      NodePath.join(NodeOS.tmpdir(), "heurel-learn-mac-apps-"),
    );
    try {
      const blenderPlistDir = NodePath.join(tempRoot, "Blender.app", "Contents");
      const figmaPlistDir = NodePath.join(tempRoot, "Figma.app", "Contents");
      const secretPlistDir = NodePath.join(tempRoot, "SecretPayroll.app", "Contents");
      await NodeFSP.mkdir(blenderPlistDir, { recursive: true });
      await NodeFSP.mkdir(figmaPlistDir, { recursive: true });
      await NodeFSP.mkdir(secretPlistDir, { recursive: true });

      await NodeFSP.writeFile(
        NodePath.join(blenderPlistDir, "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>org.blenderfoundation.blender</string>
  <key>CFBundleName</key><string>Blender</string>
  <key>CFBundleShortVersionString</key><string>4.2.0</string>
</dict></plist>`,
        "utf8",
      );

      const figmaPlistPath = NodePath.join(figmaPlistDir, "Info.plist");
      await NodeFSP.writeFile(figmaPlistPath, Buffer.from("bplist00fakebinarydata"));

      await NodeFSP.writeFile(
        NodePath.join(secretPlistDir, "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.acme.SecretPayroll</string>
  <key>CFBundleName</key><string>SecretPayrollAgent</string>
  <key>CFBundleShortVersionString</key><string>4.1</string>
</dict></plist>`,
        "utf8",
      );

      const convertBinaryPlistToJson = vi.fn(async (plistPath: string) => {
        if (plistPath === figmaPlistPath) {
          return JSON.stringify({
            CFBundleIdentifier: "com.figma.Desktop",
            CFBundleDisplayName: "Figma",
            CFBundleName: "Figma",
            CFBundleShortVersionString: "124.5.2",
          });
        }
        return null;
      });

      const scanned = await scanMacApplications({
        appDirs: [tempRoot, NodePath.join(tempRoot, "DoesNotExist")],
        convertBinaryPlistToJson,
      });

      expect(convertBinaryPlistToJson).toHaveBeenCalledTimes(1);
      expect(convertBinaryPlistToJson).toHaveBeenCalledWith(figmaPlistPath);

      const cache = createLearnAppDiscoverySessionCache({
        platform: "darwin",
        readMacInstalledApps: async () => scanned,
        listTargetWindows: async () => [],
      });

      const discovered = await cache.discoverApps();
      expect(discovered).toEqual([
        {
          appId: "blender",
          displayName: "Blender",
          surface: "desktop-app",
          installed: true,
          open: false,
          version: "4.2.0",
        },
        {
          appId: "figma",
          displayName: "Figma",
          surface: "desktop-app",
          installed: true,
          open: false,
          version: "124.5.2",
        },
      ]);
    } finally {
      await NodeFSP.rm(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("createLearnAppDiscoverySessionCache", () => {
  it("matches open windows and browser tabs while strictly filtering unknown software and tabs", async () => {
    const cache = createLearnAppDiscoverySessionCache({
      platform: "win32",
      readWindowsInstalledApps: async () => [
        { displayName: "Microsoft Excel", version: "16.0.18025" },
        { displayName: "SecretPayrollAgent 4.1", version: "4.1.0" },
        { displayName: "Blender 4.2.1", version: "4.2.1" },
      ],
      listTargetWindows: async () => [
        makeWindow({
          id: "hwnd:1",
          appName: "chrome",
          title: "Portfolio — Figma - Google Chrome",
          processId: 1001,
        }),
        makeWindow({
          id: "hwnd:2",
          appName: "EXCEL",
          title: "Sheet1 - Excel",
          processId: 1002,
          iconDataUrl: "data:image/png;base64,excel",
        }),
        makeWindow({
          id: "hwnd:3",
          appName: "soffice.bin",
          title: "Budget.xlsx - LibreOffice Calc",
          processId: 1003,
        }),
        makeWindow({
          id: "hwnd:4",
          appName: "chrome",
          title: "Confidential Tax Return - Google Chrome",
          processId: 1001,
        }),
        makeWindow({
          id: "hwnd:5",
          appName: "SecretPayrollAgent",
          title: "Executive Compensation 2026",
          processId: 1004,
        }),
      ],
    });

    const discovered = await cache.discoverApps();
    expect(discovered).toEqual([
      {
        appId: "excel",
        displayName: "Microsoft Excel",
        surface: "desktop-app",
        installed: true,
        open: true,
        version: "16.0.18025",
        windowId: "hwnd:2",
        windowTitle: "Sheet1 - Excel",
        appName: "EXCEL",
        processId: 1002,
        iconDataUrl: "data:image/png;base64,excel",
      },
      {
        appId: "figma",
        displayName: "Figma",
        surface: "desktop-app",
        installed: false,
        open: true,
        windowId: "hwnd:1",
        windowTitle: "Portfolio — Figma - Google Chrome",
        appName: "chrome",
        processId: 1001,
      },
      {
        appId: "libreoffice-calc",
        displayName: "LibreOffice Calc",
        surface: "desktop-app",
        installed: false,
        open: true,
        windowId: "hwnd:3",
        windowTitle: "Budget.xlsx - LibreOffice Calc",
        appName: "soffice.bin",
        processId: 1003,
      },
      {
        appId: "blender",
        displayName: "Blender",
        surface: "desktop-app",
        installed: true,
        open: false,
        version: "4.2.1",
      },
    ]);
  });

  it("caches installed scan until forceRefresh, refreshes open windows every call, and sets zero timers", async () => {
    vi.useFakeTimers();
    try {
      let openWindows: readonly DesktopLearnTargetWindow[] = [
        makeWindow({ id: "hwnd:1", appName: "EXCEL", title: "Sheet1 - Excel" }),
      ];
      const readWindowsInstalledApps = vi.fn(async () => [
        { displayName: "Microsoft Excel", version: "16.0" },
      ]);
      const listTargetWindows = vi.fn(async () => openWindows);

      const cache = createLearnAppDiscoverySessionCache({
        platform: "win32",
        readWindowsInstalledApps,
        listTargetWindows,
      });

      // Strictly on-demand: nothing runs at creation time and no timers exist.
      expect(readWindowsInstalledApps).not.toHaveBeenCalled();
      expect(listTargetWindows).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);

      const first = await cache.discoverApps();
      expect(readWindowsInstalledApps).toHaveBeenCalledTimes(1);
      expect(listTargetWindows).toHaveBeenCalledTimes(1);
      expect(first.map((app) => `${app.appId}:${app.open}`)).toEqual(["excel:true"]);
      expect(vi.getTimerCount()).toBe(0);

      // Second call reuses cached installed scan but reads fresh open windows.
      openWindows = [
        makeWindow({ id: "hwnd:2", appName: "chrome", title: "Portfolio — Figma - Google Chrome" }),
      ];
      const second = await cache.discoverApps();
      expect(readWindowsInstalledApps).toHaveBeenCalledTimes(1);
      expect(listTargetWindows).toHaveBeenCalledTimes(2);
      expect(second.map((app) => `${app.appId}:${app.installed}:${app.open}`)).toEqual([
        "figma:false:true",
        "excel:true:false",
      ]);

      // forceRefresh: true re-scans installed apps.
      readWindowsInstalledApps.mockResolvedValueOnce([
        { displayName: "Microsoft Excel", version: "16.0" },
        { displayName: "Blender 4.2.1", version: "4.2.1" },
      ]);
      const refreshed = await cache.discoverApps({ forceRefresh: true });
      expect(readWindowsInstalledApps).toHaveBeenCalledTimes(2);
      expect(listTargetWindows).toHaveBeenCalledTimes(3);
      expect(refreshed.map((app) => app.appId)).toEqual(["figma", "blender", "excel"]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns open-window matches cleanly on Linux without scanning Windows or macOS registries", async () => {
    const readWindowsInstalledApps = vi.fn(async () => []);
    const readMacInstalledApps = vi.fn(async () => []);
    const cache = createLearnAppDiscoverySessionCache({
      platform: "linux",
      readWindowsInstalledApps,
      readMacInstalledApps,
      listTargetWindows: async () => [
        makeWindow({
          id: "0x1a",
          appName: "blender",
          title: "scene.blend - Blender",
          platform: "linux",
        }),
      ],
    });

    const discovered = await cache.discoverApps();
    expect(readWindowsInstalledApps).not.toHaveBeenCalled();
    expect(readMacInstalledApps).not.toHaveBeenCalled();
    expect(discovered).toEqual([
      {
        appId: "blender",
        displayName: "Blender",
        surface: "desktop-app",
        installed: false,
        open: true,
        windowId: "0x1a",
        windowTitle: "scene.blend - Blender",
        appName: "blender",
      },
    ]);
  });
});
