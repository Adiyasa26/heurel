// oxlint-disable effecttsgo/global-timers -- One hide and one idle timeout, owned and cleared here, outside an Effect runtime.
import type * as Electron from "electron";

import type { LearnRect } from "./learnOverlayMachine.ts";

/** How long a ring stays on screen. */
export const LEARN_BEACON_VISIBLE_MS = 2_000;
/** How long a hidden beacon window waits for another ring before it is destroyed. */
export const LEARN_BEACON_IDLE_DESTROY_MS = 60_000;
const RING_FADE_MS = 600;

/** The display a ring lands on: its id and its bounds in DIPs. */
export interface LearnBeaconDisplay {
  readonly id: number;
  readonly bounds: LearnRect;
}

export interface LearnBeacon {
  /** Flashes a ring at `rect` (DIP screen coordinates) on `display`, replacing any ring showing. */
  readonly show: (rect: LearnRect, display: LearnBeaconDisplay) => boolean;
  /** Destroys every beacon window and clears every timer. */
  readonly dispose: () => void;
}

/** A click-through, focus-less, capture-hidden overlay that never reaches the taskbar. */
function learnBeaconWindowOptions(bounds: LearnRect): Electron.BrowserWindowConstructorOptions {
  return {
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    title: "T3 Learn beacon",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The ring is static markup; the page never needs to run a script.
      javascript: false,
    },
  };
}

/** A static ring with one fade at the end, or none at all under reduced motion. */
export function learnBeaconHtml(ring: LearnRect): string {
  return `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
#ring{position:absolute;left:${ring.x}px;top:${ring.y}px;width:${ring.width}px;height:${ring.height}px;box-sizing:border-box;border:3px solid #2563eb;border-radius:8px;box-shadow:0 0 0 2px #fff,0 0 0 4px rgba(0,0,0,.45);animation:fade ${RING_FADE_MS}ms ease-in ${LEARN_BEACON_VISIBLE_MS - RING_FADE_MS}ms forwards}
@keyframes fade{to{opacity:0}}
@media (prefers-reduced-motion:reduce){#ring{animation:none}}
</style><div id="ring"></div>`;
}

function sameRect(left: LearnRect, right: LearnRect): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

/**
 * The Hands-On pulse beacon: one lazily created overlay window per display. A ring hides after
 * `LEARN_BEACON_VISIBLE_MS` and the windows go away after `LEARN_BEACON_IDLE_DESTROY_MS` idle, so
 * at most one timer is ever pending and none once the windows are gone.
 */
export function makeLearnBeacon(options: {
  readonly createWindow: (
    options: Electron.BrowserWindowConstructorOptions,
  ) => Electron.BrowserWindow | null;
  readonly onError?: (message: string) => void;
}): LearnBeacon {
  const windows = new Map<number, Electron.BrowserWindow>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let showToken = 0;

  const clearTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  const destroyAll = () => {
    clearTimer();
    showToken += 1;
    for (const window of windows.values()) {
      if (!window.isDestroyed()) window.destroy();
    }
    windows.clear();
  };

  const hideAll = () => {
    clearTimer();
    showToken += 1;
    for (const window of windows.values()) {
      if (!window.isDestroyed() && window.isVisible()) window.hide();
    }
    timer = setTimeout(destroyAll, LEARN_BEACON_IDLE_DESTROY_MS);
  };

  const windowFor = (display: LearnBeaconDisplay): Electron.BrowserWindow | null => {
    const existing = windows.get(display.id);
    if (existing !== undefined && !existing.isDestroyed()) {
      if (!sameRect(existing.getBounds(), display.bounds)) existing.setBounds(display.bounds);
      return existing;
    }
    const window = options.createWindow(learnBeaconWindowOptions(display.bounds));
    if (window === null) return null;
    // No `forward`: the ring never needs the pointer, so no mouse-move ever reaches it.
    window.setIgnoreMouseEvents(true);
    window.setContentProtection(true);
    window.setAlwaysOnTop(true, "screen-saver");
    window.on("closed", () => {
      if (windows.get(display.id) === window) windows.delete(display.id);
    });
    windows.set(display.id, window);
    return window;
  };

  const show: LearnBeacon["show"] = (rect, display) => {
    clearTimer();
    showToken += 1;
    const token = showToken;
    for (const [id, window] of windows) {
      if (id !== display.id && !window.isDestroyed() && window.isVisible()) window.hide();
    }
    const window = windowFor(display);
    if (window === null) {
      if (windows.size > 0) hideAll();
      return false;
    }
    if (window.isVisible()) window.hide();
    const ring = {
      x: rect.x - display.bounds.x,
      y: rect.y - display.bounds.y,
      width: rect.width,
      height: rect.height,
    };
    window
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(learnBeaconHtml(ring))}`)
      .then(
        () => {
          if (token === showToken && !window.isDestroyed()) window.showInactive();
        },
        (error: unknown) => {
          options.onError?.(error instanceof Error ? error.message : String(error));
        },
      );
    timer = setTimeout(hideAll, LEARN_BEACON_VISIBLE_MS);
    return true;
  };

  return { show, dispose: destroyAll };
}
