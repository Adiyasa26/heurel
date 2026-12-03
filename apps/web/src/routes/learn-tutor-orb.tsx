import { createFileRoute } from "@tanstack/react-router";

import {
  parseLearnOverlaySearch,
  withLearnOverlaySearch,
} from "../components/learn/notch/learnOverlaySearch";
import { LearnTutorOrbPopup } from "../components/learn/notch/LearnTutorOrbPopup";
import { useLearnHandsOnSession } from "../components/learn/useLearnHandsOnSession";
import { useDesktopLearnOverlayState } from "../lib/desktopLearnOverlay";

export const Route = createFileRoute("/learn-tutor-orb")({
  validateSearch: parseLearnOverlaySearch,
  component: LearnTutorOrbRouteView,
});

/** The desktop host's detached tutor window, sized to the orb or to the popup. */
function LearnTutorOrbRouteView() {
  const overlay = withLearnOverlaySearch(useDesktopLearnOverlayState(), Route.useSearch());
  const session = useLearnHandsOnSession({
    environmentId: overlay.environmentId,
    workspaceRoot: overlay.workspaceRoot,
    courseId: overlay.courseId,
    nodeSlug: overlay.activeNodeSlug,
  });

  return (
    <div className="flex h-dvh w-screen items-start justify-start overflow-hidden">
      {overlay.active ? (
        <LearnTutorOrbPopup overlay={overlay} session={session} positionSpace="screen" />
      ) : null}
    </div>
  );
}
