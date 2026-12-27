import { describe, expect, it } from "@effect/vitest";
import { DesktopLearnPlatformCapabilities } from "@heurel/contracts/ipc";
import * as Schema from "effect/Schema";

import {
  LEARN_PLATFORM_CAPABILITIES_NONE,
  resolveLearnPlatformCapabilities,
} from "./learnPlatformCapabilities.ts";

const decode = Schema.decodeUnknownSync(DesktopLearnPlatformCapabilities);

describe("resolveLearnPlatformCapabilities", () => {
  it("enables full native window, accessibility, capture, and notch capabilities on win32", () => {
    const caps = resolveLearnPlatformCapabilities({ platform: "win32" });
    expect(decode(caps)).toEqual(caps);
    expect(caps).toEqual({
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: true,
      canCaptureWindow: true,
      canShowFloatingNotch: true,
      fallbackMode: "companion",
    });
  });

  it("supports darwin natively while respecting macOS permission grants", () => {
    const granted = resolveLearnPlatformCapabilities({
      platform: "darwin",
      hasAccessibility: true,
      hasScreenCapture: true,
    });
    expect(granted).toEqual({
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: true,
      canCaptureWindow: true,
      canShowFloatingNotch: true,
      fallbackMode: "companion",
    });

    const restricted = resolveLearnPlatformCapabilities({
      platform: "darwin",
      hasAccessibility: false,
      hasScreenCapture: false,
    });
    expect(restricted).toEqual({
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: false,
      canCaptureWindow: false,
      canShowFloatingNotch: true,
      fallbackMode: "companion",
    });
  });

  it("enables window listing and companion fallback on Hyprland Linux while disabling floating notch", () => {
    const bySignature = resolveLearnPlatformCapabilities({
      platform: "linux",
      waylandDisplay: "wayland-1",
      hyprlandInstanceSignature: "abc123_1700000000",
    });
    expect(decode(bySignature)).toEqual(bySignature);
    expect(bySignature).toEqual({
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: false,
      canCaptureWindow: true,
      canShowFloatingNotch: false,
      fallbackMode: "companion",
    });

    const bySession = resolveLearnPlatformCapabilities({
      platform: "linux",
      desktopSession: "Hyprland",
    });
    expect(bySession.canListWindows).toBe(true);
    expect(bySession.canShowFloatingNotch).toBe(false);
    expect(bySession.fallbackMode).toBe("companion");
  });

  it("falls back to in-app-strip on non-Hyprland Linux (GNOME/KDE Wayland or X11)", () => {
    const gnomeWayland = resolveLearnPlatformCapabilities({
      platform: "linux",
      desktopSession: "gnome",
      waylandDisplay: "wayland-0",
    });
    expect(decode(gnomeWayland)).toEqual(gnomeWayland);
    expect(gnomeWayland).toEqual({
      canListWindows: false,
      canLockTarget: false,
      canInspectAccessibility: false,
      canCaptureWindow: false,
      canShowFloatingNotch: false,
      fallbackMode: "in-app-strip",
    });

    const plainX11 = resolveLearnPlatformCapabilities({ platform: "linux" });
    expect(plainX11.canListWindows).toBe(false);
    expect(plainX11.canLockTarget).toBe(false);
    expect(plainX11.canShowFloatingNotch).toBe(false);
    expect(plainX11.fallbackMode).toBe("in-app-strip");
  });

  it("returns LEARN_PLATFORM_CAPABILITIES_NONE for web or unknown platforms", () => {
    expect(resolveLearnPlatformCapabilities({ platform: "web" })).toEqual(
      LEARN_PLATFORM_CAPABILITIES_NONE,
    );
    expect(resolveLearnPlatformCapabilities({ platform: "freebsd" })).toEqual(
      LEARN_PLATFORM_CAPABILITIES_NONE,
    );
  });
});
