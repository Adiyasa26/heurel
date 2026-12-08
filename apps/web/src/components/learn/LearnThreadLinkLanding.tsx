import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { redirect, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import {
  readProject,
  readThreadShell,
  useEnvironmentShellBootstrapped,
  useProject,
  useThreadShell,
} from "../../state/entities";
import { Spinner } from "../ui/spinner";
import { openThreadInLearnStudio } from "./openLearnWorkspace";

interface ThreadLinkParams {
  readonly environmentId: string;
  readonly threadId: string;
}

/**
 * A thread link's `beforeLoad`: a synced thread opens in T3 Learn's docked threads sidebar right
 * away; one not synced yet waits in `LearnThreadLinkLanding` instead of losing the thread.
 */
export function redirectSyncedThreadLink(params: ThreadLinkParams): void {
  const threadId = ThreadId.make(params.threadId);
  const thread = readThreadShell(
    scopeThreadRef(EnvironmentId.make(params.environmentId), threadId),
  );
  const project = thread
    ? readProject(scopeProjectRef(thread.environmentId, thread.projectId))
    : null;
  if (project === null) return;
  openThreadInLearnStudio(
    { environmentId: project.environmentId, workspaceRoot: project.workspaceRoot },
    threadId,
  );
  throw redirect({
    to: "/learn",
    search: { env: project.environmentId, workspace: project.workspaceRoot },
    replace: true,
  });
}

/** Holds a cold-loaded thread link until its environment's shell syncs, then opens it in T3 Learn. */
export function LearnThreadLinkLanding(params: ThreadLinkParams) {
  const navigate = useNavigate();
  const linkEnvironmentId = EnvironmentId.make(params.environmentId);
  const bootstrapped = useEnvironmentShellBootstrapped(linkEnvironmentId);
  const threadId = ThreadId.make(params.threadId);
  const thread = useThreadShell(scopeThreadRef(linkEnvironmentId, threadId));
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const environmentId = project?.environmentId ?? null;
  const workspaceRoot = project?.workspaceRoot ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaves the link for T3 Learn once the synced shells settle whether the thread exists
  useEffect(() => {
    if (environmentId !== null && workspaceRoot !== null) {
      openThreadInLearnStudio({ environmentId, workspaceRoot }, threadId);
      void navigate({
        to: "/learn",
        search: { env: environmentId, workspace: workspaceRoot },
        replace: true,
      });
      return;
    }
    if (bootstrapped) void navigate({ to: "/learn", replace: true });
  }, [bootstrapped, environmentId, workspaceRoot, threadId, navigate]);
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <Spinner size="lg" tone="muted" />
    </div>
  );
}
