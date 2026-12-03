import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { DesktopLearnOverlayState } from "@t3tools/contracts";
import { T } from "gt-react";
import { lazy, Suspense } from "react";

import { Spinner } from "~/components/ui/spinner";

import { useLearnTutor } from "../useLearnTutor";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

// The tutor embeds the full chat; overlay windows load it only once the tutor opens.
const LearnOverlayTutorChats = lazy(() =>
  import("./LearnOverlayTutorChats").then((module) => ({
    default: module.LearnOverlayTutorChats,
  })),
);

/** The workspace's threads and chats, shown in the Orb popup or the rail's Tutor tab. */
export function LearnOverlayTutor({
  overlay,
  session,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: Pick<LearnHandsOnSessionView, "refresh">;
}) {
  const environmentId =
    overlay.environmentId === null ? null : EnvironmentId.make(overlay.environmentId);
  const projectId = overlay.projectId === null ? null : ProjectId.make(overlay.projectId);
  const tutor = useLearnTutor({
    environmentId,
    projectId,
    workspaceRoot: overlay.workspaceRoot,
  });

  if (environmentId === null || projectId === null) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        <T>Open a project in T3 Learn to talk to the tutor.</T>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="sm" />
        </div>
      }
    >
      <LearnOverlayTutorChats
        environmentId={environmentId}
        projectId={projectId}
        tutor={tutor}
        onTutorTurnSettled={() => void session.refresh()}
      />
    </Suspense>
  );
}
