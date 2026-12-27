import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useLearnStudioStore } from "../../learnStudioStore";
import { subscribeDesktopLearnOpenLesson } from "../../lib/desktopLearnOverlay";
import { prepareLearnWorkspaceSwitch } from "./openLearnWorkspace";

/** Opens the module a desktop Hands-On overlay asked for as a lesson in this, the main window. */
export function LearnOpenLessonCoordinator() {
  const navigate = useNavigate();
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- listens for the desktop host's open-lesson requests over IPC
  useEffect(
    () =>
      subscribeDesktopLearnOpenLesson((request) => {
        prepareLearnWorkspaceSwitch({
          environmentId:
            request.environmentId === null ? null : EnvironmentId.make(request.environmentId),
          workspaceRoot: request.workspaceRoot,
        });
        const studio = useLearnStudioStore.getState();
        if (request.nodeSlug !== null) studio.setActiveSlug(request.nodeSlug);
        studio.setLessonOpen(true);
        void navigate({
          to: "/learn",
          search: {
            ...(request.environmentId === null ? {} : { env: request.environmentId }),
            workspace: request.workspaceRoot,
            view: "lesson",
            ...(request.courseId === null ? {} : { course: request.courseId }),
            ...(request.nodeSlug === null ? {} : { node: request.nodeSlug }),
          },
        });
      }),
    [navigate],
  );
  return null;
}
