import type { DesktopLearnPlatformCapabilities } from "@heurel/contracts/ipc";

/**
 * Assumed when a host reports no capabilities: nothing outside the app can be reached, so every
 * surface shows the in-app strip.
 */
export const LEARN_PLATFORM_CAPABILITIES_NONE: DesktopLearnPlatformCapabilities = {
  canListWindows: false,
  canLockTarget: false,
  canInspectAccessibility: false,
  canCaptureWindow: false,
  canShowFloatingNotch: false,
  fallbackMode: "in-app-strip",
};

/** Runtime OS and compositor signals used to determine Learn overlay capabilities. */
export interface LearnPlatformCapabilityEnv {
  readonly platform: string;
  readonly desktopSession?: string | undefined;
  readonly waylandDisplay?: string | undefined;
  readonly hyprlandInstanceSignature?: string | undefined;
  readonly hasAccessibility?: boolean | undefined;
  readonly hasScreenCapture?: boolean | undefined;
}

const isHyprlandSession = (env: LearnPlatformCapabilityEnv): boolean => {
  if ((env.hyprlandInstanceSignature?.trim().length ?? 0) > 0) return true;
  const session = env.desktopSession?.trim().toLowerCase() ?? "";
  return session.includes("hyprland");
};

/**
 * Resolves the desktop Learn capability matrix for the current OS and compositor so clients and
 * hosts never render a blank floating notch or empty target picker where the platform cannot back it.
 */
export function resolveLearnPlatformCapabilities(
  env: LearnPlatformCapabilityEnv,
): DesktopLearnPlatformCapabilities {
  const platform = env.platform.trim().toLowerCase();

  if (platform === "win32") {
    return {
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: env.hasAccessibility ?? true,
      canCaptureWindow: env.hasScreenCapture ?? true,
      canShowFloatingNotch: true,
      fallbackMode: "companion",
    };
  }

  if (platform === "darwin") {
    return {
      canListWindows: true,
      canLockTarget: true,
      canInspectAccessibility: env.hasAccessibility ?? true,
      canCaptureWindow: env.hasScreenCapture ?? true,
      canShowFloatingNotch: true,
      fallbackMode: "companion",
    };
  }

  if (platform === "linux") {
    if (isHyprlandSession(env)) {
      return {
        canListWindows: true,
        canLockTarget: true,
        canInspectAccessibility: env.hasAccessibility ?? false,
        canCaptureWindow: env.hasScreenCapture ?? true,
        // Linux compositors use the ordinary companion window rather than a floating notch.
        canShowFloatingNotch: false,
        fallbackMode: "companion",
      };
    }

    return {
      canListWindows: false,
      canLockTarget: false,
      canInspectAccessibility: false,
      canCaptureWindow: env.hasScreenCapture ?? false,
      canShowFloatingNotch: false,
      fallbackMode: "in-app-strip",
    };
  }

  return LEARN_PLATFORM_CAPABILITIES_NONE;
}
