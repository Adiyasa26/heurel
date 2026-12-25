import { loadOptionalChunk } from "../../lib/chunkReloadGuard";
import { lazyPanel } from "../../lib/lazyPanel";

const importLearn = async () => ({
  default: (await import("./LearnRouteView")).LearnRouteView,
});
let request: ReturnType<typeof importLearn> | undefined;

// One shared request: with one import per caller, the route could settle a moment before the
// panel knew it was loaded, and showed an empty frame.
const load = () =>
  (request ??= importLearn().catch((error: unknown) => {
    request = undefined;
    throw error;
  }));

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
