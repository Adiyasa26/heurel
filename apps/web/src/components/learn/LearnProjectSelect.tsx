import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { EnvironmentId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronDownIcon, FolderIcon } from "lucide-react";

import { openCommandPalette } from "~/commandPaletteBus";
import { Button } from "~/components/ui/button";
import { ComboboxTrigger } from "~/components/ui/combobox";
import { useClientSettings } from "~/hooks/useSettings";
import { useLearnStudioStore } from "~/learnStudioStore";
import { useProjects } from "~/state/entities";
import { getSidebarProjectSettingsKey } from "~/sidebarProjectGrouping";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerConfigAtom } from "~/state/server";

import { ProjectFavicon } from "../ProjectFavicon";
import { ProjectPickerCombobox, useProjectPickerEntries } from "../ProjectPickerCombobox";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { resolveLearnWorkspaceProject } from "./learnPane.logic";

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

export function openLearnAddProject() {
  openCommandPalette({ open: "add-project" });
}

/**
 * Picks the workspace T3 Learn shows: an icon button in the app sidebar, or a
 * labelled button in the page header while the sidebar is hidden.
 */
export function LearnProjectPicker({ variant }: { readonly variant: "icon" | "button" }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { projects, selectedProject } = useLearnWorkspace();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const picker = useProjectPickerEntries(
    selectedProject ? scopeProjectRef(selectedProject.environmentId, selectedProject.id) : null,
  );
  const activeGroup = picker.activeEntry?.group ?? null;
  const label = selectedProject
    ? gt("Project: {project}", { project: selectedProject.title })
    : gt("Select project");
  const icon = activeGroup ? (
    <ProjectFavicon project={activeGroup} className="size-4 shrink-0" />
  ) : (
    <FolderIcon className="size-4 shrink-0" />
  );

  return (
    <ProjectPickerCombobox
      picker={picker}
      align={variant === "icon" ? "start" : "end"}
      onAddProject={openLearnAddProject}
      onOpenProjectSettings={(group, projectRef) => {
        void navigate({
          to: "/projects/$projectKey",
          params: {
            projectKey: getSidebarProjectSettingsKey(
              group,
              projectGroupingSettings,
              projects,
              projectRef,
            ),
          },
        });
      }}
      onSelectProject={(project) => {
        useLearnStudioStore.getState().reset();
        void navigate({
          to: "/learn",
          search: { env: project.environmentId, workspace: project.workspaceRoot },
          replace: true,
        });
      }}
    >
      {variant === "icon" ? (
        <ComboboxTrigger render={<SidebarHeaderIconButton label={label} />}>{icon}</ComboboxTrigger>
      ) : (
        <ComboboxTrigger
          render={
            <Button
              size="xs"
              variant="outline"
              className="min-w-0 max-w-48 [-webkit-app-region:no-drag]"
              aria-label={label}
            />
          }
        >
          {icon}
          <span className="min-w-0 truncate">{selectedProject?.title ?? gt("Select project")}</span>
          <ChevronDownIcon />
        </ComboboxTrigger>
      )}
    </ProjectPickerCombobox>
  );
}
