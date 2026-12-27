import { scopeProjectRef, scopeThreadRef } from "@heurel/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";
import { useLearnLibraryRpcClient } from "~/rpc/learn";

import { useEnvironmentShellBootstrapped, useProject, useThreadShell } from "../../state/entities";
import { Spinner } from "../ui/spinner";
import { openThreadInLearnStudio } from "./openLearnWorkspace";

interface ThreadLinkParams {
  readonly environmentId: string;
  readonly threadId: string;
}

export function LearnThreadLinkLanding(params: ThreadLinkParams) {
  const navigate = useNavigate();
  const linkEnvironmentId = EnvironmentId.make(params.environmentId);
  const bootstrapped = useEnvironmentShellBootstrapped(linkEnvironmentId);
  const threadId = ThreadId.make(params.threadId);
  const thread = useThreadShell(scopeThreadRef(linkEnvironmentId, threadId));
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const client = useLearnLibraryRpcClient(linkEnvironmentId);
  const workspaceRoot = project?.workspaceRoot;
  const resolve = useEffectEvent(
    async (signal: AbortSignal, env: EnvironmentId, targetThreadId: ThreadId) => {
      const draft = await client.getDraft({ planningThreadId: targetThreadId });
      if (signal.aborted) return;
      if (draft.ok && draft.data) {
        void navigate({ to: "/learn/new", search: { env, draft: draft.data.id }, replace: true });
        return;
      }
      const library = await client.listLibrary();
      if (signal.aborted) return;
      const course =
        library.ok &&
        library.data.courses.find((c) => c.authoringThreadIds.includes(targetThreadId));
      if (course) {
        void navigate({
          to: "/learn",
          search: { env, course: course.courseUid, workspace: course.workspaceRoot },
          replace: true,
        });
        return;
      }
      if (workspaceRoot) {
        openThreadInLearnStudio({ environmentId: env, workspaceRoot }, targetThreadId);
        void navigate({ to: "/learn", search: { env, workspace: workspaceRoot }, replace: true });
      } else {
        void navigate({ to: "/learn", replace: true });
      }
    },
  );
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- resolve the link after shell sync, cancelling navigation if the link changes
  useEffect(() => {
    if (!bootstrapped && !workspaceRoot) return;
    const controller = new AbortController();
    void resolve(controller.signal, linkEnvironmentId, threadId);
    return () => controller.abort();
  }, [bootstrapped, linkEnvironmentId, workspaceRoot, threadId]);
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <Spinner size="lg" tone="muted" />
    </div>
  );
}
