import { createFileRoute } from "@tanstack/react-router";

import { LearnNotchView } from "../components/learn/notch/LearnNotchView";
import {
  parseLearnOverlaySearch,
  withLearnOverlaySearch,
} from "../components/learn/notch/learnOverlaySearch";
import { useLearnHandsOnShortcuts } from "../components/learn/notch/useLearnHandsOnShortcuts";
import { useLearnHandsOnSession } from "../components/learn/useLearnHandsOnSession";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../lib/desktopLearnOverlay";

export const Route = createFileRoute("/learn-notch")({
  validateSearch: parseLearnOverlaySearch,
  component: LearnNotchRouteView,
});

/** The desktop host's transparent, click-through notch window; only the notch takes the pointer. */
function LearnNotchRouteView() {
  const overlay = withLearnOverlaySearch(useDesktopLearnOverlayState(), Route.useSearch());
  const session = useLearnHandsOnSession({
    environmentId: overlay.environmentId,
    workspaceRoot: overlay.workspaceRoot,
    courseId: overlay.courseId,
    nodeSlug: overlay.activeNodeSlug,
  });
  useLearnHandsOnShortcuts(overlay, session, "notch");

  return (
    <div className="pointer-events-none flex h-dvh w-screen items-start justify-center overflow-hidden">
      {overlay.active ? (
        <LearnNotchView
          overlay={overlay}
          session={session}
          onReturnToApp={() => void desktopLearnOverlay.returnToApp()}
          onOpenFullLesson={() => void desktopLearnOverlay.returnToApp({ openLesson: true })}
          onEndHandsOn={() => void desktopLearnOverlay.endHandsOn()}
        />
      ) : null}
    </div>
  );
}
