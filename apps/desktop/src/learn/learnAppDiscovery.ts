// oxlint-disable effecttsgo/node-builtin-import -- On-demand OS app discovery reads macOS Info.plist files and invokes plutil without a shell.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

import type {
  DesktopLearnDiscoverAppsInput,
  DesktopLearnTargetWindow,
  LearnDiscoveredApp,
} from "@heurel/contracts/ipc";
import {
  matchInstalledAppFingerprints,
  mergeDiscoveredLearnApps,
  type InstalledAppRecord,
} from "@heurel/shared/learnApps";

// (HKEY)(LONG)0x80000001 and 0x80000002, sign-extended to 64 bits for ffi-rs DataType.BigInt.
/** Win32 predefined `HKEY_CURRENT_USER` root handle. */
export const HKEY_CURRENT_USER = -0x7fff_ffffn;
/** Win32 predefined `HKEY_LOCAL_MACHINE` root handle. */
export const HKEY_LOCAL_MACHINE = -0x7fff_fffen;

/** Windows Uninstall registry hives scanned on demand for installed applications. */
const WINDOWS_UNINSTALL_HIVES: readonly {
  readonly rootKey: bigint;
  readonly subkey: string;
}[] = [
  {
    rootKey: HKEY_LOCAL_MACHINE,
    subkey: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
  },
  {
    rootKey: HKEY_LOCAL_MACHINE,
    subkey: "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
  },
  {
    rootKey: HKEY_CURRENT_USER,
    subkey: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
  },
];

const KEY_READ = 0x20019;
const KEY_WOW64_64KEY = 0x100;
const REG_SZ = 1;
const REG_EXPAND_SZ = 2;
const ERROR_SUCCESS = 0;
const ERROR_MORE_DATA = 234;
const ERROR_NO_MORE_ITEMS = 259;
const MAX_SUBKEY_NAME_CHARS = 512;
const MAX_SUBKEY_COUNT = 8_192;
const MAX_VALUE_BYTES = 64 * 1024;
const PLUTIL_TIMEOUT_MS = 1_500;
const PLUTIL_MAX_BUFFER_BYTES = 256 * 1024;

/** Low-level Win32 `advapi32.dll` operations used to inspect Uninstall hives. */
export interface WindowsUninstallRegistryApi {
  readonly openKey: (rootKey: bigint, subkey: string) => bigint | null;
  readonly enumSubkeys: (key: bigint) => readonly string[];
  readonly queryStringValue: (key: bigint, valueName: string) => string | undefined;
  readonly closeKey: (key: bigint) => void;
}

let windowsUninstallRegistryApiPromise: Promise<WindowsUninstallRegistryApi> | undefined;

/** Loads `advapi32.dll` registry functions lazily on first Windows discovery call. */
function loadWindowsUninstallRegistryApi(): Promise<WindowsUninstallRegistryApi> {
  if (NodeProcess.arch !== "x64" && NodeProcess.arch !== "arm64") {
    return Promise.reject(new Error(`Unsupported Windows architecture: ${NodeProcess.arch}`));
  }
  windowsUninstallRegistryApiPromise ??= import("ffi-rs").then(({ DataType, load, open }) => {
    const advapi32 = "heurel-learn-advapi32";
    open({ library: advapi32, path: "advapi32.dll" });
    const { BigInt: Handle, U32, U8Array: Out, WString } = DataType;
    const call = (
      funcName: string,
      paramsType: Array<(typeof DataType)[keyof typeof DataType]>,
      paramsValue: Array<unknown>,
    ): number =>
      load({
        library: advapi32,
        funcName,
        retType: DataType.I32,
        paramsType,
        paramsValue,
      } as Parameters<typeof load>[0]) as number;

    return {
      openKey: (rootKey, subkey) => {
        const outHandle = Buffer.alloc(8);
        const code = call(
          "RegOpenKeyExW",
          [Handle, WString, U32, U32, Out],
          [rootKey, subkey, 0, KEY_READ | KEY_WOW64_64KEY, outHandle],
        );
        if (code !== ERROR_SUCCESS) return null;
        const key = outHandle.readBigInt64LE(0);
        return key === 0n ? null : key;
      },
      enumSubkeys: (key) => {
        const names: string[] = [];
        const nameBuf = Buffer.alloc(MAX_SUBKEY_NAME_CHARS * 2);
        const charsBuf = Buffer.alloc(4);
        for (let index = 0; index < MAX_SUBKEY_COUNT; index += 1) {
          charsBuf.writeUInt32LE(MAX_SUBKEY_NAME_CHARS, 0);
          const code = call(
            "RegEnumKeyExW",
            [Handle, U32, Out, Out, Handle, Handle, Handle, Handle],
            [key, index, nameBuf, charsBuf, 0n, 0n, 0n, 0n],
          );
          if (code === ERROR_NO_MORE_ITEMS) break;
          if (code !== ERROR_SUCCESS) continue;
          const charLen = Math.min(charsBuf.readUInt32LE(0), MAX_SUBKEY_NAME_CHARS);
          if (charLen > 0) {
            names.push(nameBuf.subarray(0, charLen * 2).toString("utf16le"));
          }
        }
        return names;
      },
      queryStringValue: (key, valueName) => {
        const typeBuf = Buffer.alloc(4);
        const bytesBuf = Buffer.alloc(4);
        let dataBuf = Buffer.alloc(1_024);
        bytesBuf.writeUInt32LE(dataBuf.byteLength, 0);
        let code = call(
          "RegQueryValueExW",
          [Handle, WString, Handle, Out, Out, Out],
          [key, valueName, 0n, typeBuf, dataBuf, bytesBuf],
        );
        if (code === ERROR_MORE_DATA) {
          const needed = bytesBuf.readUInt32LE(0);
          if (needed === 0 || needed > MAX_VALUE_BYTES) return undefined;
          dataBuf = Buffer.alloc(needed);
          bytesBuf.writeUInt32LE(needed, 0);
          code = call(
            "RegQueryValueExW",
            [Handle, WString, Handle, Out, Out, Out],
            [key, valueName, 0n, typeBuf, dataBuf, bytesBuf],
          );
        }
        if (code !== ERROR_SUCCESS) return undefined;
        const valueType = typeBuf.readUInt32LE(0);
        if (valueType !== REG_SZ && valueType !== REG_EXPAND_SZ) return undefined;
        const byteLen = Math.min(bytesBuf.readUInt32LE(0), dataBuf.byteLength);
        if (byteLen === 0) return undefined;
        const text = dataBuf.subarray(0, byteLen).toString("utf16le").replace(/\0+$/, "").trim();
        return text.length > 0 ? text : undefined;
      },
      closeKey: (key) => {
        call("RegCloseKey", [Handle], [key]);
      },
    } satisfies WindowsUninstallRegistryApi;
  });
  windowsUninstallRegistryApiPromise.catch(() => {
    windowsUninstallRegistryApiPromise = undefined;
  });
  return windowsUninstallRegistryApiPromise;
}

/**
 * Reads `DisplayName` and `DisplayVersion` from the standard Windows Uninstall hives, closing
 * every opened `HKEY` even when individual keys are inaccessible or fail.
 */
export function readWindowsUninstallAppsWithApi(
  api: WindowsUninstallRegistryApi,
): readonly InstalledAppRecord[] {
  const records: InstalledAppRecord[] = [];
  for (const hive of WINDOWS_UNINSTALL_HIVES) {
    let hiveKey: bigint | null = null;
    try {
      hiveKey = api.openKey(hive.rootKey, hive.subkey);
    } catch {
      hiveKey = null;
    }
    if (hiveKey === null) continue;
    try {
      const subkeys = api.enumSubkeys(hiveKey);
      for (const subkeyName of subkeys) {
        let childKey: bigint | null = null;
        try {
          childKey = api.openKey(hiveKey, subkeyName);
        } catch {
          childKey = null;
        }
        if (childKey === null) continue;
        try {
          const displayName = api.queryStringValue(childKey, "DisplayName")?.trim();
          if (displayName === undefined || displayName.length === 0) continue;
          const version = api.queryStringValue(childKey, "DisplayVersion")?.trim();
          records.push({
            displayName,
            os: "windows",
            ...(version !== undefined && version.length > 0 ? { version } : {}),
          });
        } catch {
          // Skip unreadable subkey values without aborting the hive scan.
        } finally {
          api.closeKey(childKey);
        }
      }
    } catch {
      // Skip unreadable hive without crashing discovery.
    } finally {
      api.closeKey(hiveKey);
    }
  }
  return records;
}

/** Scans Windows Uninstall hives via `advapi32.dll`, returning `[]` on any FFI failure. */
async function scanWindowsUninstallApps(): Promise<readonly InstalledAppRecord[]> {
  try {
    const api = await loadWindowsUninstallRegistryApi();
    return readWindowsUninstallAppsWithApi(api);
  } catch {
    return [];
  }
}

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function isValidCodePoint(code: number): boolean {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff;
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    const named = XML_ENTITY_MAP[lower];
    if (named !== undefined) return named;
    if (lower.startsWith("#")) {
      const code = lower.startsWith("#x")
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10);
      // `String.fromCodePoint` throws a RangeError past U+10FFFF.
      return isValidCodePoint(code) ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

const PLIST_STRING_PAIR_PATTERN = /<key>\s*([^<]+?)\s*<\/key>\s*<string>([\s\S]*?)<\/string>/gi;

/** Extracts bundle identifier, display/app name, and short version from a UTF-8 XML `Info.plist`. */
export function parseMacInfoPlistXml(xml: string): InstalledAppRecord {
  const fields = new Map<string, string>();
  PLIST_STRING_PAIR_PATTERN.lastIndex = 0;
  let match = PLIST_STRING_PAIR_PATTERN.exec(xml);
  while (match !== null) {
    const key = match[1]?.trim();
    const rawValue = match[2];
    if (key !== undefined && rawValue !== undefined && !fields.has(key)) {
      const value = decodeXmlEntities(rawValue).trim();
      if (value.length > 0) fields.set(key, value);
    }
    match = PLIST_STRING_PAIR_PATTERN.exec(xml);
  }

  const bundleId = fields.get("CFBundleIdentifier");
  const displayName = fields.get("CFBundleDisplayName") ?? fields.get("CFBundleName");
  const appName = fields.get("CFBundleName");
  const version = fields.get("CFBundleShortVersionString");
  return {
    ...(bundleId === undefined ? {} : { bundleId }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(appName === undefined ? {} : { appName }),
    ...(version === undefined ? {} : { version }),
  };
}

function parseMacInfoPlistJson(rawJson: string): InstalledAppRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const readString = (key: string): string | undefined => {
    const value = record[key];
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };
  const bundleId = readString("CFBundleIdentifier");
  const bundleDisplayName = readString("CFBundleDisplayName");
  const bundleName = readString("CFBundleName");
  const version = readString("CFBundleShortVersionString");
  const displayName = bundleDisplayName ?? bundleName;
  return {
    ...(bundleId === undefined ? {} : { bundleId }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(bundleName === undefined ? {} : { appName: bundleName }),
    ...(version === undefined ? {} : { version }),
  };
}

function convertBinaryPlistToJsonDefault(plistPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "plutil",
      ["-convert", "json", "-o", "-", plistPath],
      {
        timeout: PLUTIL_TIMEOUT_MS,
        maxBuffer: PLUTIL_MAX_BUFFER_BYTES,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function isBinaryPlist(buffer: Buffer): boolean {
  return buffer.byteLength >= 6 && buffer.subarray(0, 6).toString("ascii") === "bplist";
}

/** Injectable options for {@link scanMacApplications}. */
export interface ScanMacApplicationsOptions {
  /** Directories to inspect for `.app` bundles (defaults to `/Applications` and `~/Applications`). */
  readonly appDirs?: readonly string[] | undefined;
  /** Converts a binary `Info.plist` into JSON text (defaults to `plutil -convert json`). */
  readonly convertBinaryPlistToJson?: ((plistPath: string) => Promise<string | null>) | undefined;
}

async function collectMacAppBundles(dir: string, depth: number): Promise<string[]> {
  let entries;
  try {
    entries = await NodeFSP.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const bundles: string[] = [];
  for (const entry of entries) {
    const fullPath = NodePath.join(dir, entry.name);
    if (entry.name.endsWith(".app")) {
      bundles.push(fullPath);
    } else if (depth < 1 && entry.isDirectory()) {
      bundles.push(...(await collectMacAppBundles(fullPath, depth + 1)));
    }
  }
  return bundles;
}

/**
 * Inspects `/Applications` and `~/Applications` for `*.app/Contents/Info.plist`, handling UTF-8
 * XML plists directly and falling back to `plutil` for binary plists.
 */
export async function scanMacApplications(
  options?: ScanMacApplicationsOptions,
): Promise<readonly InstalledAppRecord[]> {
  const dirs = options?.appDirs ?? [
    "/Applications",
    NodePath.join(NodeOS.homedir(), "Applications"),
  ];
  const convertBinary = options?.convertBinaryPlistToJson ?? convertBinaryPlistToJsonDefault;
  const bundlePaths: string[] = [];
  for (const dir of dirs) {
    bundlePaths.push(...(await collectMacAppBundles(dir, 0)));
  }

  const records: InstalledAppRecord[] = [];
  for (const bundlePath of bundlePaths) {
    const record = await readMacAppBundle(bundlePath, convertBinary);
    if (record !== null) records.push(record);
  }
  return records;
}

/** Reads one `.app` bundle; any failure skips just that bundle so the rest are still discovered. */
async function readMacAppBundle(
  bundlePath: string,
  convertBinary: (plistPath: string) => Promise<string | null>,
): Promise<InstalledAppRecord | null> {
  const fallbackName = NodePath.basename(bundlePath)
    .replace(/\.app$/i, "")
    .trim();
  const plistPath = NodePath.join(bundlePath, "Contents", "Info.plist");
  try {
    const raw = await NodeFSP.readFile(plistPath);
    const parsed = isBinaryPlist(raw)
      ? await convertBinary(plistPath).then((json) =>
          json === null ? null : parseMacInfoPlistJson(json),
        )
      : parseMacInfoPlistXml(raw.toString("utf8"));

    if (parsed === null) {
      return fallbackName.length > 0
        ? { appName: fallbackName, displayName: fallbackName, os: "macos" }
        : null;
    }

    const appName = parsed.appName ?? (fallbackName.length > 0 ? fallbackName : undefined);
    const displayName = parsed.displayName ?? appName;
    return {
      ...(parsed.bundleId === undefined ? {} : { bundleId: parsed.bundleId }),
      ...(displayName === undefined ? {} : { displayName }),
      ...(appName === undefined ? {} : { appName }),
      ...(parsed.version === undefined ? {} : { version: parsed.version }),
      os: "macos",
    };
  } catch {
    return null;
  }
}

/** Dependencies injected into {@link createLearnAppDiscoverySessionCache} for testing and wiring. */
export interface LearnAppDiscoveryDeps {
  readonly platform: NodeJS.Platform;
  readonly listTargetWindows: () => Promise<readonly DesktopLearnTargetWindow[]>;
  readonly readWindowsInstalledApps?: (() => Promise<readonly InstalledAppRecord[]>) | undefined;
  readonly readMacInstalledApps?: (() => Promise<readonly InstalledAppRecord[]>) | undefined;
}

/** On-demand desktop discovery cache: remembers known installed apps per session, reads open windows fresh. */
export interface LearnAppDiscoverySessionCache {
  readonly discoverApps: (
    input?: DesktopLearnDiscoverAppsInput,
  ) => Promise<readonly LearnDiscoveredApp[]>;
  readonly clear: () => void;
}

function retainOnlyKnownInstalledApps(
  records: readonly InstalledAppRecord[],
): readonly InstalledAppRecord[] {
  return records.filter((record) => matchInstalledAppFingerprints(record).length > 0);
}

/**
 * Creates a strictly on-demand app discovery runner. Nothing runs at creation time and no
 * background timer is scheduled; installed apps are cached after the first call until
 * `forceRefresh: true` or `clear()`, while open windows are queried fresh on every call.
 */
export function createLearnAppDiscoverySessionCache(
  deps: LearnAppDiscoveryDeps,
): LearnAppDiscoverySessionCache {
  const readWindows = deps.readWindowsInstalledApps ?? scanWindowsUninstallApps;
  const readMac = deps.readMacInstalledApps ?? (() => scanMacApplications());

  let cachedInstalled: readonly InstalledAppRecord[] | null = null;
  let inFlightInstalled: Promise<readonly InstalledAppRecord[]> | null = null;

  const scanInstalledForPlatform = async (): Promise<readonly InstalledAppRecord[]> => {
    try {
      if (deps.platform === "win32") {
        return retainOnlyKnownInstalledApps(await readWindows());
      }
      if (deps.platform === "darwin") {
        return retainOnlyKnownInstalledApps(await readMac());
      }
      return [];
    } catch {
      return [];
    }
  };

  const getInstalledApps = (forceRefresh: boolean): Promise<readonly InstalledAppRecord[]> => {
    if (!forceRefresh && cachedInstalled !== null) {
      return Promise.resolve(cachedInstalled);
    }
    if (!forceRefresh && inFlightInstalled !== null) {
      return inFlightInstalled;
    }
    const scan = scanInstalledForPlatform().then((known) => {
      cachedInstalled = known;
      if (inFlightInstalled === scan) inFlightInstalled = null;
      return known;
    });
    inFlightInstalled = scan;
    return scan;
  };

  return {
    discoverApps: async (input?: DesktopLearnDiscoverAppsInput) => {
      const forceRefresh = input?.forceRefresh === true;
      const [installed, openWindows] = await Promise.all([
        getInstalledApps(forceRefresh),
        deps.listTargetWindows().catch(() => [] as readonly DesktopLearnTargetWindow[]),
      ]);
      return mergeDiscoveredLearnApps({ installed, openWindows });
    },
    clear: () => {
      cachedInstalled = null;
      inFlightInstalled = null;
    },
  };
}
