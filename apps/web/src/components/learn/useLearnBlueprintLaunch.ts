import type { EnvironmentId, LearnTreeSnapshot, ProjectId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLearnStudioStore } from "~/learnStudioStore";
import type { LearnRpcClient } from "~/rpc/learn";
import { pickInitialLearnNodeSlug } from "./learnPane.logic";
import type { LearnGenerateCourseDialogProps } from "./LearnGenerateCourseDialog";
import type { useLearnCourseFolder } from "./useLearnCourseFolder";

export function useLearnBlueprintLaunch({
  environmentId,
  workspaceRoot,
  projectId,
  hasCourse,
  client,
  createFolder,
  onOpen,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly projectId: ProjectId | null;
  readonly hasCourse: boolean;
  readonly client: LearnRpcClient;
  readonly createFolder: ReturnType<typeof useLearnCourseFolder>;
  readonly onOpen: (tree: LearnTreeSnapshot, first: string | null) => void;
}) {
  const navigate = useNavigate();
  const [launchError, setLaunchError] = useState<string | null>(null);
  const launch: NonNullable<LearnGenerateCourseDialogProps["onLaunchBlueprint"]> = async (
    blueprint,
    intake,
  ) => {
    setLaunchError(null);
    const useFolder = hasCourse || !workspaceRoot || (!projectId && environmentId !== null);
    const folder = useFolder
      ? environmentId
        ? await createFolder(environmentId, blueprint.id)
        : null
      : { workspaceRoot, projectId };
    if (!folder?.workspaceRoot) return false;
    const result = await client.initStarterCourse({
      workspaceRoot: folder.workspaceRoot,
      blueprintId: blueprint.id,
      intake,
    });
    if (!result.ok) {
      setLaunchError(result.message);
      return false;
    }
    const tree = result.data;
    const first =
      tree.nodes.find((node) => node.hasWager && node.status !== "locked")?.slug ??
      pickInitialLearnNodeSlug(tree);
    if (!useFolder || !environmentId) {
      onOpen(tree, first);
      return true;
    }
    const studio = useLearnStudioStore.getState();
    studio.syncCourseSnapshot({
      environmentId,
      workspaceRoot: folder.workspaceRoot,
      projectId: folder.projectId,
      tree,
      activeSlug: first,
      loadingTree: false,
      courseMissing: false,
    });
    studio.setLessonOpen(first !== null);
    void navigate({
      to: "/learn",
      search: {
        env: environmentId,
        workspace: folder.workspaceRoot,
        ...(first ? { node: first } : {}),
      },
    });
    return true;
  };
  return { launch, launchError };
}
