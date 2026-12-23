import { loadWindowsForegroundApi, type WindowsForegroundApi } from "./WindowsForeground.ts";

/** The `shell32` / `user32` / `dwmapi` reads Learn makes on demand about a window and the shell. */
export interface WindowsLearnWindowStateApi {
  /** `SHQueryUserNotificationState`, or null when the shell does not answer. */
  readonly queryUserNotificationState: () => number | null;
  readonly getForegroundWindow: () => bigint;
  readonly getWindowThreadAndProcessId: WindowsForegroundApi["getWindowThreadAndProcessId"];
  readonly getProcessImagePath: WindowsForegroundApi["getProcessImagePath"];
  readonly isWindow: (windowHandle: bigint) => boolean;
  readonly isWindowMinimized: (windowHandle: bigint) => boolean;
  /** The visible frame without the invisible resize borders, which is what window capture sees. */
  readonly getWindowFrameBounds: (
    windowHandle: bigint,
  ) =>
    | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
    | undefined;
}

// QUERY_USER_NOTIFICATION_STATE: QUNS_BUSY is a full-screen app, QUNS_RUNNING_D3D_FULL_SCREEN an
// exclusive Direct3D one, and QUNS_PRESENTATION_MODE a slideshow.
const QUNS_BUSY = 2;
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;
const QUNS_PRESENTATION_MODE = 4;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;

/** Whether the shell reports some app running full screen. */
export function isFullscreenNotificationState(state: number | null): boolean {
  return (
    state === QUNS_BUSY ||
    state === QUNS_RUNNING_D3D_FULL_SCREEN ||
    state === QUNS_PRESENTATION_MODE
  );
}

/** Whether the shell reports exclusive Direct3D full screen, which no overlay may draw over. */
export function isExclusiveFullscreenNotificationState(state: number | null): boolean {
  return state === QUNS_RUNNING_D3D_FULL_SCREEN;
}

function readRect(rect: Buffer) {
  const left = rect.readInt32LE(0);
  const top = rect.readInt32LE(4);
  return {
    x: left,
    y: top,
    width: Math.max(0, rect.readInt32LE(8) - left),
    height: Math.max(0, rect.readInt32LE(12) - top),
  };
}

let windowsLearnWindowStateApiPromise: Promise<WindowsLearnWindowStateApi> | undefined;

export function loadWindowsLearnWindowStateApi(): Promise<WindowsLearnWindowStateApi> {
  windowsLearnWindowStateApiPromise ??= Promise.all([
    import("ffi-rs"),
    loadWindowsForegroundApi(),
  ]).then(([{ DataType, load, open }, foreground]) => {
    const shell32 = "heurel-learn-shell32";
    const user32 = "heurel-learn-user32";
    const dwmapi = "heurel-learn-dwmapi";
    open({ library: shell32, path: "shell32.dll" });
    open({ library: user32, path: "user32.dll" });
    open({ library: dwmapi, path: "dwmapi.dll" });
    const userBoolean = (funcName: string, windowHandle: bigint) =>
      load({
        library: user32,
        funcName,
        retType: DataType.Boolean,
        paramsType: [DataType.BigInt],
        paramsValue: [windowHandle],
      });

    return {
      queryUserNotificationState: () => {
        const out = Buffer.alloc(4);
        const result = load({
          library: shell32,
          funcName: "SHQueryUserNotificationState",
          retType: DataType.I32,
          paramsType: [DataType.U8Array],
          paramsValue: [out],
        });
        return result === 0 ? out.readInt32LE(0) : null;
      },
      getForegroundWindow: foreground.getForegroundWindow,
      getWindowThreadAndProcessId: foreground.getWindowThreadAndProcessId,
      getProcessImagePath: foreground.getProcessImagePath,
      isWindow: (windowHandle) => userBoolean("IsWindow", windowHandle),
      isWindowMinimized: (windowHandle) => userBoolean("IsIconic", windowHandle),
      getWindowFrameBounds: (windowHandle) => {
        const rect = Buffer.alloc(16);
        const result = load({
          library: dwmapi,
          funcName: "DwmGetWindowAttribute",
          retType: DataType.I32,
          paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32],
          paramsValue: [windowHandle, DWMWA_EXTENDED_FRAME_BOUNDS, rect, rect.byteLength],
        });
        return result === 0 ? readRect(rect) : foreground.getWindowRect(windowHandle);
      },
    } satisfies WindowsLearnWindowStateApi;
  });
  windowsLearnWindowStateApiPromise.catch(() => {
    windowsLearnWindowStateApiPromise = undefined;
  });
  return windowsLearnWindowStateApiPromise;
}
