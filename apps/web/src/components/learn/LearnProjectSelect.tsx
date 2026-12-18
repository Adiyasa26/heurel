import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { EnvironmentId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronDownIcon, FolderIcon } from "lucide-react";
import { createContext, use } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_LABEL_CLASS } from "~/components/chat/threadDetailsPanelStyles";
import { Button } from "~/components/ui/button";
import { ComboboxTrigger } from "~/components/ui/combobox";
import { useClientSettings } from "~/hooks/useSettings";
import { useLearnStudioStore } from "~/learnStudioStore";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { getSidebarProjectSettingsKey } from "~/sidebarProjectGrouping";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerConfigAtom } from "~/state/server";

import { ProjectFavicon } from "../ProjectFavicon";
import type { LearnWorkspaceSearch } from "../sidebar/mainAppLocation";
import { ProjectPickerCombobox, useProjectPickerEntries } from "../ProjectPickerCombobox";
import { resolveLearnWorkspaceProject } from "./learnPane.logic";

/** Pins T3 Learn to the workspace it shows while Settings or Usage, with their own URL, open over it. */
export const LearnWorkspaceSearchContext = createContext<LearnWorkspaceSearch | null>(null);

/** The project T3 Learn shows, read from the `/learn` URL. */
export function useLearnWorkspace() {
  // Primitive projections, so other pages' search params (Settings scopes) never re-render this.
  const routeEnv = useSearch({
    strict: false,
    select: (search) => (typeof search.env === "string" ? search.env : undefined),
  });
  const routeWorkspace = useSearch({
    strict: false,
    select: (search) => (typeof search.workspace === "string" ? search.workspace : undefined),
  });
  const contextSearch = use(LearnWorkspaceSearchContext);
  const search = contextSearch ?? { env: routeEnv, workspace: routeWorkspace };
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
  // A matched project's own root wins over the URL's spelling of it (slash style, drive case).
  const workspaceRoot =
    selectedProject?.workspaceRoot ?? search.workspace ?? primaryServerConfig?.cwd ?? null;
  return { projects, selectedProject, environmentId, workspaceRoot };
}

export function openLearnAddProject() {
  openCommandPalette({ open: "add-project" });
}

export function LearnProjectPicker({ variant }: { readonly variant: "header" | "button" }) {
  const header = variant === "header";
  const gt = useGT();
  const navigate = useNavigate();
  const { projects, selectedProject } = useLearnWorkspace();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const picker = useProjectPickerEntries(
    selectedProject ? scopeProjectRef(selectedProject.environmentId, selectedProject.id) : null,
  );
  const activeGroup = picker.activeEntry?.group ?? null;
  const label = selectedProject
    ? gt`Project: ${{ project: selectedProject.title }}`
    : gt`Select project`;
  const icon = activeGroup ? (
    <ProjectFavicon project={activeGroup} className="size-4 shrink-0" />
  ) : (
    <FolderIcon className="size-4 shrink-0" />
  );

  return (
    <ProjectPickerCombobox
      picker={picker}
      align={header ? "start" : "center"}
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
      <ComboboxTrigger
        render={
          header ? (
            <ThreadDetailsControl
              part="select"
              className="w-auto max-w-full"
              aria-label={label}
              title={label}
            />
          ) : (
            <Button
              variant="outline"
              size="default"
              className="min-w-0 max-w-56"
              aria-label={label}
            />
          )
        }
      >
        {icon}
        <span
          className={
            header
              ? cn(
                  "min-w-0 truncate @max-[13rem]/learn-header:hidden",
                  THREAD_DETAILS_PANEL_LABEL_CLASS,
                )
              : "min-w-0 truncate"
          }
        >
          {selectedProject?.title ?? gt`Select project`}
        </span>
        {header ? null : <ChevronDownIcon aria-hidden="true" />}
      </ComboboxTrigger>
    </ProjectPickerCombobox>
  );
}
