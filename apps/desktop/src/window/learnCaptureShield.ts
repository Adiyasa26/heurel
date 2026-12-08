// @effect-diagnostics globalTimers:off -- Bounded compositor-settle guards run outside Effect fibers and clear in finally.
import {
  DEFAULT_DWM_FLUSH_COUNT,
  DWM_FLUSH_MAX_WAIT_MS,
  type RegionSnapShotFlushOptions,
} from "../snapShot/RegionSnapShot.ts";

/** Who currently requires Learn overlay windows to be excluded from screen capture. */
export type LearnCaptureShieldOwner = "region-capture" | "user-hide-from-recordings";

export const LEARN_CAPTURE_SHIELD_DWM_FLUSH_COUNT = DEFAULT_DWM_FLUSH_COUNT;
export const LEARN_CAPTURE_SHIELD_DWM_FLUSH_MAX_WAIT_MS = DWM_FLUSH_MAX_WAIT_MS;
const MAC_RAF_FALLBACK_MS = 34;
const MAC_RAF_MAX_WAIT_MS = 100;

/** The minimal BrowserWindow surface the capture shield toggles and restores. */
export interface LearnShieldWindow {
  readonly isDestroyed: () => boolean;
  readonly isVisible?: () => boolean;
  readonly setContentProtection?: (enable: boolean) => void;
  readonly getOpacity?: () => number;
  readonly setOpacity?: (opacity: number) => void;
  readonly webContents?: {
    readonly isDestroyed?: () => boolean;
    readonly executeJavaScript?: (code: string) => Promise<unknown>;
  };
}

export interface LearnCaptureShield {
  /** Acquires `owner` (idempotent) and waits for the compositor to hide chrome when capturing. */
  readonly acquire: (owner: LearnCaptureShieldOwner) => Promise<void>;
  /** Releases `owner` (idempotent), restoring window protection/opacity once no owners remain. */
  readonly release: (owner: LearnCaptureShieldOwner) => void;
  /** Acquires `owner`, runs `fn`, and releases `owner` in `finally` unless already held. */
  readonly withOwner: <T>(owner: LearnCaptureShieldOwner, fn: () => Promise<T>) => Promise<T>;
  /** Applies the current shield state to a newly created Learn overlay window. */
  readonly syncWindow: (window: LearnShieldWindow) => void;
  /** Whether `owner` currently holds the shield. */
  readonly hasOwner: (owner: LearnCaptureShieldOwner) => boolean;
  /** Number of distinct active shield owners (0 means unshielded). */
  readonly activeOwnerCount: () => number;
  /** Releases every owner and restores all tracked windows cleanly. */
  readonly dispose: () => void;
}

export interface LearnCaptureShieldOptions {
  readonly platform: NodeJS.Platform;
  /** Live Learn overlay windows to shield (notch, tutor popup, huddle rail). */
  readonly getWindows: () => ReadonlyArray<LearnShieldWindow>;
  /** Runs DwmFlush in the capture worker child process on Windows. */
  readonly flushDwm?: (options?: RegionSnapShotFlushOptions) => Promise<void>;
  /** Upper bound for the Windows DwmFlush wait, clamped to `<= 50 ms`. */
  readonly dwmFlushMaxWaitMs?: number;
  /** Waits two animation frames on macOS so `setOpacity(0)` commits before capture reads pixels. */
  readonly waitMacAnimationFrames?: (windows: ReadonlyArray<LearnShieldWindow>) => Promise<void>;
}

async function runBounded(work: Promise<unknown>, maxWaitMs: number): Promise<void> {
  const timeout = Promise.withResolvers<void>();
  const timer = setTimeout(() => timeout.resolve(), maxWaitMs);
  timer.unref();
  try {
    await Promise.race([work.catch(() => undefined), timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}

async function defaultWaitMacAnimationFrames(
  windows: ReadonlyArray<LearnShieldWindow>,
): Promise<void> {
  const candidates = windows.filter(
    (win) =>
      !win.isDestroyed() &&
      win.webContents !== undefined &&
      win.webContents.isDestroyed?.() !== true &&
      typeof win.webContents.executeJavaScript === "function",
  );
  // A hidden window's compositor may never produce a frame, so its rAF would stall to the cap.
  const host = candidates.find((win) => win.isVisible?.() !== false) ?? candidates[0];
  if (host?.webContents?.executeJavaScript !== undefined) {
    await runBounded(
      host.webContents.executeJavaScript(
        "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined))))",
      ),
      MAC_RAF_MAX_WAIT_MS,
    );
    return;
  }
  await runBounded(new Promise<void>(() => undefined), MAC_RAF_FALLBACK_MS);
}

/**
 * Ref-counted capture shield across Learn overlay windows: Windows uses `setContentProtection(true)`
 * plus worker `DwmFlush` x2 (`<= 50 ms`); macOS adds `setOpacity(0)` + 2 rAFs during region capture.
 */
export function makeLearnCaptureShield(options: LearnCaptureShieldOptions): LearnCaptureShield {
  const owners = new Set<LearnCaptureShieldOwner>();
  const protectedWindows = new Set<LearnShieldWindow>();
  const hiddenOpacityOriginals = new Map<LearnShieldWindow, number>();
  const dwmFlushBoundMs = Math.max(
    1,
    Math.min(
      options.dwmFlushMaxWaitMs ?? LEARN_CAPTURE_SHIELD_DWM_FLUSH_MAX_WAIT_MS,
      LEARN_CAPTURE_SHIELD_DWM_FLUSH_MAX_WAIT_MS,
    ),
  );
  const waitMacFrames = options.waitMacAnimationFrames ?? defaultWaitMacAnimationFrames;

  const pruneDestroyed = () => {
    for (const win of protectedWindows) {
      if (win.isDestroyed()) protectedWindows.delete(win);
    }
    for (const win of hiddenOpacityOriginals.keys()) {
      if (win.isDestroyed()) hiddenOpacityOriginals.delete(win);
    }
  };

  const applyToWindow = (win: LearnShieldWindow) => {
    if (win.isDestroyed() || owners.size === 0) return;
    if (!protectedWindows.has(win)) {
      win.setContentProtection?.(true);
      protectedWindows.add(win);
    }
    if (options.platform === "darwin" && owners.has("region-capture")) {
      if (!hiddenOpacityOriginals.has(win)) {
        const previous = typeof win.getOpacity === "function" ? win.getOpacity() : 1;
        hiddenOpacityOriginals.set(win, Number.isFinite(previous) ? previous : 1);
        win.setOpacity?.(0);
      }
    }
  };

  const restoreOpacity = () => {
    for (const [win, previousOpacity] of hiddenOpacityOriginals) {
      if (!win.isDestroyed()) {
        win.setOpacity?.(previousOpacity);
      }
    }
    hiddenOpacityOriginals.clear();
  };

  const restoreContentProtection = () => {
    for (const win of protectedWindows) {
      if (!win.isDestroyed()) {
        win.setContentProtection?.(false);
      }
    }
    protectedWindows.clear();
  };

  const acquire: LearnCaptureShield["acquire"] = async (owner) => {
    pruneDestroyed();
    owners.add(owner);
    const liveWindows = options.getWindows().filter((win) => !win.isDestroyed());
    for (const win of liveWindows) {
      applyToWindow(win);
    }
    if (owner !== "region-capture") return;
    if (options.platform === "win32") {
      if (options.flushDwm !== undefined) {
        await runBounded(
          options.flushDwm({
            count: LEARN_CAPTURE_SHIELD_DWM_FLUSH_COUNT,
            maxWaitMs: dwmFlushBoundMs,
          }),
          dwmFlushBoundMs,
        );
      }
    } else if (options.platform === "darwin") {
      await waitMacFrames(liveWindows).catch(() => undefined);
    }
  };

  const release: LearnCaptureShield["release"] = (owner) => {
    if (!owners.has(owner)) return;
    owners.delete(owner);
    pruneDestroyed();
    if (options.platform === "darwin" && !owners.has("region-capture")) {
      restoreOpacity();
    }
    if (owners.size === 0) {
      restoreOpacity();
      restoreContentProtection();
    }
  };

  const withOwner: LearnCaptureShield["withOwner"] = async (owner, fn) => {
    const alreadyHeld = owners.has(owner);
    try {
      await acquire(owner);
      return await fn();
    } finally {
      if (!alreadyHeld) {
        release(owner);
      }
    }
  };

  const syncWindow: LearnCaptureShield["syncWindow"] = (win) => {
    pruneDestroyed();
    applyToWindow(win);
  };

  const dispose: LearnCaptureShield["dispose"] = () => {
    owners.clear();
    restoreOpacity();
    restoreContentProtection();
  };

  return {
    acquire,
    release,
    withOwner,
    syncWindow,
    hasOwner: (owner) => owners.has(owner),
    activeOwnerCount: () => owners.size,
    dispose,
  };
}
