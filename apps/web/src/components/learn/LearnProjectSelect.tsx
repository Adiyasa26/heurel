import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { useLearnStudioStore } from "~/learnStudioStore";
import { useProjects } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerConfigAtom } from "~/state/server";

import { learnWorkspaceProjectKey, resolveLearnWorkspaceProject } from "./learnPane.logic";

/** The project T3 Learn shows, read from the `/learn` URL by the page and the app sidebar alike. */
export function useLearnWorkspace() {
  const search = useSearch({ strict: false });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryServerConfig = useAtomValue(primaryServerConfigAtom);
  const projects = useProjects();
  const selectedProject = resolveLearnWorkspaceProject(
    projects,
    { env: search.env, workspace: search.workspace },
    primaryEnvironmentId,
  );
  const environmentId =
    selectedProject?.environmentId ??
    (search.env ? EnvironmentId.make(search.env) : primaryEnvironmentId);
  const workspaceRoot =
    search.workspace ?? selectedProject?.workspaceRoot ?? primaryServerConfig?.cwd ?? null;
  return { projects, selectedProject, environmentId, workspaceRoot };
}

export function LearnProjectSelect() {
  const gt = useGT();
  const navigate = useNavigate();
  const zoom = useSearch({ strict: false, select: (search) => search.zoom });
  const { projects, selectedProject } = useLearnWorkspace();

  if (projects.length === 0) return null;

  const projectItems = projects.map((project) => ({
    value: learnWorkspaceProjectKey(project),
    label: project.title,
  }));

  return (
    <Select
      value={selectedProject ? learnWorkspaceProjectKey(selectedProject) : null}
      items={projectItems}
      onValueChange={(nextKey) => {
        if (!nextKey) return;
        const match = projects.find((project) => learnWorkspaceProjectKey(project) === nextKey);
        if (!match) return;
        useLearnStudioStore.getState().reset();
        void navigate({
          to: "/learn",
          search: {
            env: match.environmentId,
            workspace: match.workspaceRoot,
            ...(zoom ? { zoom } : {}),
          },
          replace: true,
        });
      }}
    >
      <SelectTrigger size="compact" aria-label={gt("Select project workspace")}>
        <SelectValue placeholder={gt("Select project")} />
      </SelectTrigger>
      <SelectPopup>
        {projectItems.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
