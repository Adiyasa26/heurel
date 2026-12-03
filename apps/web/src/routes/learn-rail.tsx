import { createFileRoute } from "@tanstack/react-router";

import { LearnHuddleRailView } from "../components/learn/notch/LearnHuddleRailView";
import {
  parseLearnOverlaySearch,
  withLearnOverlaySearch,
} from "../components/learn/notch/learnOverlaySearch";
import { useLearnHandsOnShortcuts } from "../components/learn/notch/useLearnHandsOnShortcuts";
import { useLearnHandsOnSession } from "../components/learn/useLearnHandsOnSession";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../lib/desktopLearnOverlay";

export const Route = createFileRoute("/learn-rail")({
  validateSearch: parseLearnOverlaySearch,
  component: LearnRailRouteView,
});

/** The desktop host's Huddle Rail window, tiled beside the target app on Linux. */
function LearnRailRouteView() {
  const overlay = withLearnOverlaySearch(useDesktopLearnOverlayState(), Route.useSearch());
  const session = useLearnHandsOnSession({
    environmentId: overlay.environmentId,
    workspaceRoot: overlay.workspaceRoot,
    courseId: overlay.courseId,
    nodeSlug: overlay.activeNodeSlug,
  });
  useLearnHandsOnShortcuts(overlay, session, "huddle-rail");

  return (
    <div className="h-dvh w-screen overflow-hidden bg-background">
      <LearnHuddleRailView
        overlay={overlay}
        session={session}
        onReturnToApp={() => void desktopLearnOverlay.returnToApp()}
        onEndHandsOn={() => void desktopLearnOverlay.endHandsOn()}
      />
    </div>
  );
}
