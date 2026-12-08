/** A local file this page may re-read on every check, from the File System Access API. */
export interface BoundFileHandle {
  readonly name: string;
  readonly getFile: () => Promise<File>;
  /** Missing where the browser grants access for the page's lifetime. */
  readonly queryPermission?: (options: { readonly mode: "read" }) => Promise<PermissionState>;
  readonly requestPermission?: (options: { readonly mode: "read" }) => Promise<PermissionState>;
}

/** The File System Access picker, which TypeScript's DOM library does not declare yet. */
export type ShowOpenFilePicker = (options: {
  readonly multiple?: false;
  readonly excludeAcceptAllOption?: boolean;
  readonly types?: ReadonlyArray<{
    readonly description?: string;
    readonly accept: Readonly<Record<string, ReadonlyArray<string>>>;
  }>;
}) => Promise<ReadonlyArray<BoundFileHandle>>;

function readShowOpenFilePicker(): ShowOpenFilePicker | undefined {
  const picker: unknown = Reflect.get(globalThis, "showOpenFilePicker");
  return typeof picker === "function" ? (picker as ShowOpenFilePicker) : undefined;
}

/** Whether the page runs inside T3 Code's Electron desktop shell, which has native capture. */
export const isDesktopShell = (): boolean =>
  (typeof window !== "undefined" && window.desktopBridge !== undefined) ||
  Reflect.get(globalThis, "desktopBridge") !== undefined;

/**
 * Whether a file can stay bound and be re-read on every check. The API exists only in Chromium
 * and only in a secure context, so Firefox, Safari, mobile and LAN HTTP use a file input.
 */
export const canBindFileHandle = (): boolean =>
  globalThis.isSecureContext === true && readShowOpenFilePicker() !== undefined;

/**
 * Whether this browser can capture a window on demand via `getDisplayMedia`.
 * Requires a secure context and stays off inside the desktop Electron shell, which has native
 * window capture. On insecure LAN HTTP, `navigator.mediaDevices` is undefined.
 */
export const canSnapWindow = (): boolean =>
  globalThis.isSecureContext === true &&
  typeof navigator !== "undefined" &&
  navigator !== null &&
  typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
  !isDesktopShell();

/** The picker when `canBindFileHandle()` holds, bound to `globalThis` as the API requires. */
export const fileHandlePicker = (): ShowOpenFilePicker | undefined => {
  const picker = readShowOpenFilePicker();
  return canBindFileHandle() && picker ? (options) => picker.call(globalThis, options) : undefined;
};
