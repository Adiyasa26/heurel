import type { EnvironmentProject } from "@heurel/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ScopedProjectRef } from "@heurel/contracts/environment";

import { useLearnStudioStore } from "../../learnStudioStore";
import { readProject, waitForProject } from "../../state/entities";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { learnTutorWorkspaceKey, writeLearnTutorThreadId } from "./learnTutor.logic";

export interface LearnWorkspaceTarget {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
}

/**
 * Resets Learn studio state when switching to a different workspace. A target without an
 * environment, such as a Hands-On session started without one, is compared by root alone.
 */
export function prepareLearnWorkspaceSwitch(target: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string;
}): void {
  const studio = useLearnStudioStore.getState();
  if (
    (target.environmentId !== null && studio.environmentId !== target.environmentId) ||
    !isSameLearnWorkspaceRoot(studio.workspaceRoot, target.workspaceRoot)
  ) {
    studio.reset();
  }
}

/** Opens a workspace thread inside Heurel's docked threads sidebar. */
export function openThreadInLearnStudio(target: LearnWorkspaceTarget, threadId: ThreadId): void {
  prepareLearnWorkspaceSwitch(target);
  writeLearnTutorThreadId(
    learnTutorWorkspaceKey(target.environmentId, target.workspaceRoot),
    threadId,
  );
  const studio = useLearnStudioStore.getState();
  studio.setActiveDraftId(null);
  studio.showFile(null);
  studio.setThreadsView("chat");
  studio.setTutorOpen(true);
}

/** Resolves a project record from cache or waits briefly for it to sync. */
export async function resolveLearnProject(
  projectRef: ScopedProjectRef,
  knownProject: EnvironmentProject | null = null,
  timeoutMs = 3_000,
): Promise<EnvironmentProject | null> {
  return (
    knownProject ??
    readProject(projectRef) ??
    (await waitForProject(projectRef, timeoutMs).catch(() => null))
  );
}
