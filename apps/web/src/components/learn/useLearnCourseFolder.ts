import { scopeProjectRef } from "@heurel/client-runtime/environment";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@heurel/client-runtime/state/runtime";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { msg, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { learnCreateCourseFolder } from "~/rpc/learn";
import { useAtomCommand } from "~/state/use-atom-command";

import { resolveLearnProject } from "./openLearnWorkspace";
import type { LearnTutorProjectTarget } from "./useLearnTutor";

/**
 * A new server-managed Learn folder for one course, named from its title, with its own Git
 * history. Two courses never share a folder, so there is no shared fallback.
 */
export function useLearnCourseFolder() {
  const m = useMessages();
  const createFolder = useAtomCommand(learnCreateCourseFolder, { reportFailure: false });

  return async (
    environmentId: EnvironmentId,
    title: string,
  ): Promise<LearnTutorProjectTarget | null> => {
    const created = await createFolder({ environmentId, input: { title } });
    if (created._tag === "Failure") {
      if (!isAtomCommandInterrupted(created)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not create a folder for the course")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(created), m) ??
              m(msg("An error occurred.")),
          }),
        );
      }
      return null;
    }
    const { projectId, workspaceRoot, historyError } = created.value;
    if (historyError !== undefined) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Course history is off")),
          description: historyError,
        }),
      );
    }
    // The Learn page finds its workspace among synced projects, so wait for this one to arrive.
    await resolveLearnProject(scopeProjectRef(environmentId, projectId));
    return { projectId, workspaceRoot };
  };
}
