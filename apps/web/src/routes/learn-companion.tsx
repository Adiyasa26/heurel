import { createFileRoute } from "@tanstack/react-router";

import { LearnCompanionView } from "../components/learn/notch/LearnCompanionView";
import {
  parseLearnOverlaySearch,
  withLearnOverlaySearch,
} from "../components/learn/notch/learnOverlaySearch";
import { useLearnHandsOnShortcuts } from "../components/learn/notch/useLearnHandsOnShortcuts";
import { useLearnHandsOnSession } from "../components/learn/useLearnHandsOnSession";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../lib/desktopLearnOverlay";

export const Route = createFileRoute("/learn-companion")({
  validateSearch: parseLearnOverlaySearch,
  component: LearnCompanionRouteView,
});

/** The desktop host's Linux companion window, an ordinary window beside the target app. */
function LearnCompanionRouteView() {
  const overlay = withLearnOverlaySearch(useDesktopLearnOverlayState(), Route.useSearch());
  const session = useLearnHandsOnSession({
    environmentId: overlay.environmentId,
    workspaceRoot: overlay.workspaceRoot,
    courseId: overlay.courseId,
    nodeSlug: overlay.activeNodeSlug,
  });
  useLearnHandsOnShortcuts(overlay, session, "companion");

  return (
    <div className="h-dvh w-screen overflow-hidden bg-background">
      <LearnCompanionView
        overlay={overlay}
        session={session}
        onReturnToApp={() => void desktopLearnOverlay.returnToApp()}
        onEndHandsOn={() => void desktopLearnOverlay.endHandsOn()}
      />
    </div>
  );
}
