import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  canBindFileHandle,
  canSnapWindow,
  fileHandlePicker,
  isDesktopShell,
} from "./browserCapabilities";

// W1
describe("canBindFileHandle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("needs both a secure context and the File System Access picker", () => {
    const picker = vi.fn(async () => []);
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("showOpenFilePicker", picker);
    expect(canBindFileHandle()).toBe(true);
    expect(fileHandlePicker()).toBeTypeOf("function");

    // LAN HTTP: the API is hidden, and checking for it must not throw.
    vi.stubGlobal("isSecureContext", false);
    expect(canBindFileHandle()).toBe(false);
    expect(fileHandlePicker()).toBeUndefined();

    // Firefox, Safari and mobile browsers have no picker at all.
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("showOpenFilePicker", undefined);
    expect(canBindFileHandle()).toBe(false);
  });

  it("calls the picker on the global object, as the browser requires", async () => {
    const receivers: unknown[] = [];
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("showOpenFilePicker", function (this: unknown) {
      receivers.push(this);
      return Promise.resolve([]);
    });
    await fileHandlePicker()?.({ multiple: false });
    expect(receivers).toEqual([globalThis]);
  });
});

// W6'
describe("canSnapWindow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns true in a secure browser with getDisplayMedia outside the desktop shell", () => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {
      mediaDevices: { getDisplayMedia: vi.fn() },
    });
    vi.stubGlobal("window", {});
    vi.stubGlobal("desktopBridge", undefined);

    expect(isDesktopShell()).toBe(false);
    expect(canSnapWindow()).toBe(true);
  });

  it("returns false without throwing on insecure LAN HTTP where mediaDevices is undefined", () => {
    vi.stubGlobal("isSecureContext", false);
    vi.stubGlobal("navigator", { mediaDevices: undefined });
    vi.stubGlobal("window", {});
    vi.stubGlobal("desktopBridge", undefined);

    expect(() => canSnapWindow()).not.toThrow();
    expect(canSnapWindow()).toBe(false);
  });

  it("returns false inside the Electron desktop shell", () => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {
      mediaDevices: { getDisplayMedia: vi.fn() },
    });
    vi.stubGlobal("window", { desktopBridge: {} });

    expect(isDesktopShell()).toBe(true);
    expect(canSnapWindow()).toBe(false);
  });

  it("returns false when getDisplayMedia is missing", () => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", { mediaDevices: {} });
    vi.stubGlobal("window", {});
    vi.stubGlobal("desktopBridge", undefined);

    expect(canSnapWindow()).toBe(false);
  });
});
