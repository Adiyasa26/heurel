import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AnyRouter } from "@tanstack/react-router";

import { useComposerDraftStore } from "../../composerDraftStore";
import { readProject, readThreadShell } from "../../state/entities";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import type { LearnWorkspaceSearch } from "../sidebar/mainAppLocation";

/** The project workspace of the thread or draft on screen, so T3 Learn opens on the same project. */
export function readRouteLearnWorkspace(router: AnyRouter): LearnWorkspaceSearch | undefined {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  if (target === null) return undefined;
  const owner =
    target.kind === "server"
      ? readThreadShell(target.threadRef)
      : useComposerDraftStore.getState().getDraftSession(target.draftId);
  if (!owner) return undefined;
  const project = readProject(scopeProjectRef(owner.environmentId, owner.projectId));
  if (!project) return undefined;
  return { env: project.environmentId, workspace: project.workspaceRoot };
}
