import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { prepareLearnWorkspaceSwitch } from "../components/learn/openLearnWorkspace";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { readProject } from "../state/entities";

export const Route = createFileRoute("/_chat/draft/$draftId")({
  beforeLoad: ({ params }) => {
    const draft = useComposerDraftStore.getState().getDraftSession(params.draftId as DraftId);
    const project = draft
      ? readProject(scopeProjectRef(draft.environmentId, draft.projectId))
      : null;
    if (project) {
      prepareLearnWorkspaceSwitch({
        environmentId: project.environmentId,
        workspaceRoot: project.workspaceRoot,
      });
      throw redirect({
        to: "/learn",
        search: { env: project.environmentId, workspace: project.workspaceRoot },
        replace: true,
      });
    }
    throw redirect({ to: "/learn", replace: true });
  },
  component: () => null,
});
