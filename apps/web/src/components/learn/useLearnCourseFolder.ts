import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useScratchProject } from "~/hooks/useScratchProject";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useLearnCourseProbe } from "~/rpc/learn";
import { projectEnvironment } from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { resolveLearnProject } from "./openLearnWorkspace";
import type { LearnTutorProjectTarget } from "./useLearnTutor";

/**
 * A server-managed folder for a course started without a workspace: a new named project, so two
 * courses never overwrite each other, or the Scratch project on servers without named projects
 * while it holds no course yet.
 */
export function useLearnCourseFolder() {
  const m = useMessages();
  const createNew = useAtomCommand(projectEnvironment.createNew, { reportFailure: false });
  const probeCourse = useLearnCourseProbe();
  const { openScratchProject } = useScratchProject();

  return async (
    environmentId: EnvironmentId,
    name: string,
  ): Promise<LearnTutorProjectTarget | null> => {
    const failureTitle = m(msg("Could not create a folder for the course"));
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    if (config?.newProjectsRoot === undefined) {
      const scratch = await openScratchProject(environmentId, failureTitle);
      if (scratch === null) return null;
      // Scratch is one shared folder: only reuse it when the server confirms no course is there.
      const probe = await probeCourse(environmentId, scratch.workspaceRoot);
      if (probe.status !== "empty") {
        if (probe.status !== "interrupted") {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: failureTitle,
              description:
                probe.status === "present"
                  ? m(
                      msg(
                        "Scratch already holds a course. Add a project folder to start another one without replacing it.",
                      ),
                    )
                  : probe.message,
            }),
          );
        }
        return null;
      }
      return { projectId: scratch.id, workspaceRoot: scratch.workspaceRoot };
    }
    const created = await createNew({ environmentId, input: { name } });
    if (created._tag === "Failure") {
      if (!isAtomCommandInterrupted(created)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: failureTitle,
            description:
              thrownErrorMessage(squashAtomCommandFailure(created), m) ??
              m(msg("An error occurred.")),
          }),
        );
      }
      return null;
    }
    // The Learn page finds its workspace among synced projects, so wait for this one to arrive.
    await resolveLearnProject(scopeProjectRef(environmentId, created.value.projectId));
    return { projectId: created.value.projectId, workspaceRoot: created.value.workspaceRoot };
  };
}
