import type { DesktopBridge, DesktopLearnOverlayBridge } from "@heurel/contracts/ipc";

/**
 * Installs a desktop host on `platform` whose overlay state never arrives, so the page's own
 * overlay state stays in charge while desktop-only controls render. Disposing removes it.
 */
export function installLearnOverlayBridge(
  platform: string,
  learnOverlay: Partial<DesktopLearnOverlayBridge> = {},
) {
  window.desktopBridge = {
    getClientPlatform: () => platform,
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentEnabled: () => false,
    learnOverlay: {
      getState: () => new Promise(() => {}),
      onStateChange: () => () => {},
      onEvent: () => () => {},
      onOpenLesson: () => () => {},
      takeSnap: async () => null,
      setNotchInteractive: async () => {},
      setNotchFocusable: async () => {},
      discoverApps: async () => [],
      requestObservationSnapshot: async () => ({ status: "unavailable" }),
      resolveObservationRequest: async () => {},
      revokeObservationGrant: async () => ({}) as never,
      ...learnOverlay,
    },
  } as unknown as DesktopBridge;
  return {
    [Symbol.dispose]: () => {
      delete window.desktopBridge;
    },
  };
}
