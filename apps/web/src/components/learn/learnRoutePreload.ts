import { loadOptionalChunk } from "../../lib/chunkReloadGuard";
import { lazyPanel } from "../../lib/lazyPanel";

const load = async () => ({ default: (await import("./LearnRouteView")).LearnRouteView });

export const LearnRouteView = lazyPanel(load);

/**
 * Settles once Learn can render at once. A failed load settles too: the mounted view retries it
 * and reports the error.
 */
export async function preloadLearnRoute() {
  LearnRouteView.preload();
  await loadOptionalChunk(load).catch(() => {});
}

/** Fetches Learn once the opened page is idle, so the first switch to it does not wait for a download. */
export function preloadLearnRouteWhenIdle() {
  // Safari has no requestIdleCallback.
  if (typeof requestIdleCallback === "function") requestIdleCallback(LearnRouteView.preload);
  else setTimeout(LearnRouteView.preload, 2_000);
}
