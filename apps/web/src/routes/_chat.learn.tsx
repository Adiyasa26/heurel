import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import type { LearnZoomLevel } from "@t3tools/contracts/learn";
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BookOpenIcon } from "lucide-react";

import { LearnPaneView } from "../components/learn/LearnPaneView";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { isElectron } from "../env";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerConfigAtom } from "../state/server";

export interface LearnStudioSearch {
  readonly env?: string;
  readonly workspace?: string;
  readonly course?: string;
  readonly node?: string;
  readonly zoom?: LearnZoomLevel;
}

const VALID_ZOOM_LEVELS = new Set<LearnZoomLevel>(["material", "sheet", "cue"]);

function parseLearnZoom(value: unknown): LearnZoomLevel | undefined {
  return typeof value === "string" && VALID_ZOOM_LEVELS.has(value as LearnZoomLevel)
    ? (value as LearnZoomLevel)
    : undefined;
}

export const Route = createFileRoute("/_chat/learn")({
  validateSearch: (raw: Record<string, unknown>): LearnStudioSearch => {
    const zoom = parseLearnZoom(raw.zoom);
    return {
      ...(typeof raw.env === "string" && raw.env.trim() ? { env: raw.env.trim() } : {}),
      ...(typeof raw.workspace === "string" && raw.workspace.trim()
        ? { workspace: raw.workspace.trim() }
        : {}),
      ...(typeof raw.course === "string" && raw.course.trim() ? { course: raw.course.trim() } : {}),
      ...(typeof raw.node === "string" && raw.node.trim() ? { node: raw.node.trim() } : {}),
      ...(zoom ? { zoom } : {}),
    };
  },
  component: LearnStudioPage,
});

function LearnStudioPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/learn" });
  const navigate = useNavigate();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryServerConfig = useAtomValue(primaryServerConfigAtom);
  const projects = useProjects();

  const selectedProject =
    projects.find(
      (project) =>
        project.workspaceRoot === search.workspace &&
        (search.env === undefined || project.environmentId === search.env),
    ) ??
    projects.find((project) => project.environmentId === primaryEnvironmentId) ??
    projects[0] ??
    null;

  const environmentId =
    selectedProject?.environmentId ??
    (search.env ? EnvironmentId.make(search.env) : primaryEnvironmentId);

  const workspaceRoot =
    search.workspace ?? selectedProject?.workspaceRoot ?? primaryServerConfig?.cwd ?? null;

  const selectedProjectKey = selectedProject
    ? `${selectedProject.environmentId}\u0000${selectedProject.workspaceRoot}`
    : null;

  const projectItems = projects.map((project) => ({
    value: `${project.environmentId}\u0000${project.workspaceRoot}`,
    label: project.title,
  }));

  const updateSearch = (patch: Partial<LearnStudioSearch>) =>
    void navigate({
      to: "/learn",
      search: { ...search, ...patch },
      replace: true,
    });

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/70"
      >
        <div className="flex min-w-0 items-center gap-2">
          <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="truncate text-sm font-semibold text-foreground">
            <T>T3 Learn</T>
          </h1>
        </div>

        {projects.length > 0 ? (
          <div className="w-56 max-w-[50vw] shrink-0 [-webkit-app-region:no-drag]">
            <Select
              value={selectedProjectKey}
              items={projectItems}
              onValueChange={(nextKey) => {
                if (!nextKey) return;
                const match = projects.find(
                  (project) => `${project.environmentId}\u0000${project.workspaceRoot}` === nextKey,
                );
                if (!match) return;
                void navigate({
                  to: "/learn",
                  search: {
                    env: match.environmentId,
                    workspace: match.workspaceRoot,
                    ...(search.zoom ? { zoom: search.zoom } : {}),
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
          </div>
        ) : null}
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-hidden">
        <LearnPaneView
          workspaceRoot={workspaceRoot}
          courseId={search.course}
          initialNodeSlug={search.node}
          initialZoomLevel={search.zoom ?? "material"}
          environmentId={environmentId}
          onNodeChange={(slug) => updateSearch({ node: slug })}
          onZoomChange={(zoom) => updateSearch({ zoom })}
        />
      </div>
    </SidebarInset>
  );
}
