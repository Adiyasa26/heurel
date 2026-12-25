import { lazyPanel } from "../../lib/lazyPanel";

export const LearnRouteView = lazyPanel(async () => ({
  default: (await import("./LearnRouteView")).LearnRouteView,
}));

/** Loads Learn beside the chat layout, so a page that opens on Learn does not wait for it twice. */
export function preloadLearnRoute(pathname: string) {
  if (pathname === "/" || pathname === "/learn" || pathname.startsWith("/learn/")) {
    LearnRouteView.preload();
  }
}
