import { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import type { DesktopLearnOverlayState } from "@heurel/contracts/ipc";
import { T } from "gt-react";
import { buildLearnContextRecord } from "@heurel/shared/learnContext";
import { lazy, Suspense } from "react";

import { Spinner } from "~/components/ui/spinner";

import { LearnLookBeaconActions } from "../LearnLookBeaconActions";
import { LearnQuickHelpContext } from "../learnQuickHelpStore";
import { useLearnProfilePrompt } from "../useLearnProfilePrompt";
import { useLearnTutor } from "../useLearnTutor";
import { useLearnVersionDriftDeltaPack } from "../useLearnVersionDriftDeltaPack";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

// The tutor embeds the full chat; overlay windows load it only once the tutor opens.
const LearnOverlayTutorChats = lazy(() =>
  import("./LearnOverlayTutorChats").then((module) => ({
    default: module.LearnOverlayTutorChats,
  })),
);

export function LearnOverlayTutor({
  overlay,
  session,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: Pick<LearnHandsOnSessionView, "refresh" | "node" | "quickHelp" | "tree">;
}) {
  const environmentId =
    overlay.environmentId === null ? null : EnvironmentId.make(overlay.environmentId);
  const projectId = overlay.projectId === null ? null : ProjectId.make(overlay.projectId);
  const { node, quickHelp, tree } = session;
  const tutor = useLearnTutor({
    environmentId,
    projectId,
    workspaceRoot: overlay.workspaceRoot,
    tree,
    courseId: tree?.courseId,
  });
  const deltaPack = useLearnVersionDriftDeltaPack({
    target: node?.target ?? tree?.target,
    steps: node?.steps,
  });
  const learnerProfile = useLearnProfilePrompt(environmentId);

  if (environmentId === null || projectId === null) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        <T>Open a project in Heurel to talk to the tutor.</T>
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
      <LearnQuickHelpContext value={quickHelp ?? null}>
        <LearnLookBeaconActions autoFire>
          <LearnOverlayTutorChats
            environmentId={environmentId}
            projectId={projectId}
            tutor={tutor}
            onTutorTurnSettled={() => void session.refresh()}
            readLearnContext={
              node
                ? () =>
                    buildLearnContextRecord(node, {
                      quickHelp: quickHelp?.active === true,
                      deltaPack,
                      learnerProfile,
                    })
                : undefined
            }
            readSessionHandoff={() => tree?.lastSessionHandoff ?? null}
          />
        </LearnLookBeaconActions>
      </LearnQuickHelpContext>
    </Suspense>
  );
}
