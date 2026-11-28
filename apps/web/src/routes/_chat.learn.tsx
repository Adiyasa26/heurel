import type { LearnZoomLevel } from "@t3tools/contracts/learn";
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { T } from "gt-react";
import { BookOpenIcon } from "lucide-react";

import { LearnPaneView } from "../components/learn/LearnPaneView";
import { LearnProjectSelect, useLearnWorkspace } from "../components/learn/LearnProjectSelect";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { SidebarInset, useSidebarVisibility } from "../components/ui/sidebar";
import { isElectron } from "../env";
import { useLearnStudioStore } from "../learnStudioStore";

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
  const search = useSearch({ from: "/_chat/learn" });
  const navigate = useNavigate();
  const { environmentId, workspaceRoot, selectedProject } = useLearnWorkspace();
  // The app sidebar holds the project picker and the tree; the header offers the picker while it is hidden.
  const sidebarVisible = useSidebarVisibility();
  const hoistSlug = useLearnStudioStore((state) => state.hoistSlug);
  const generateCourseDialogOpen = useLearnStudioStore((state) => state.generateCourseDialogOpen);
  const tutorOpen = useLearnStudioStore((state) => state.tutorOpen);

  const updateSearch = (patch: Partial<LearnStudioSearch>) =>
    void navigate({
      to: "/learn",
      search: (prev) => ({ ...prev, ...patch }),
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

        {sidebarVisible ? null : (
          <div className="w-56 max-w-[50vw] shrink-0 [-webkit-app-region:no-drag]">
            <LearnProjectSelect />
          </div>
        )}
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-hidden">
        <LearnPaneView
          key={`${environmentId ?? ""}\u0000${workspaceRoot ?? ""}`}
          workspaceRoot={workspaceRoot}
          courseId={search.course}
          initialNodeSlug={search.node}
          initialZoomLevel={search.zoom ?? "material"}
          environmentId={environmentId}
          hideTreeSidebar
          enableExerciseEditor
          enableTutor
          projectId={selectedProject?.id ?? null}
          generateCourseDialogOpen={generateCourseDialogOpen}
          onGenerateCourseDialogOpenChange={(open) =>
            useLearnStudioStore.getState().setGenerateCourseDialogOpen(open)
          }
          tutorOpen={tutorOpen}
          onTutorOpenChange={(open) => useLearnStudioStore.getState().setTutorOpen(open)}
          externalActiveSlug={search.node ?? null}
          hoistSlug={hoistSlug}
          onHoistChange={(slug) => useLearnStudioStore.getState().setHoistSlug(slug)}
          onTreeSnapshotChange={(state) =>
            useLearnStudioStore.getState().syncCourseSnapshot({
              environmentId,
              workspaceRoot,
              courseId: search.course,
              ...state,
            })
          }
          onNodeChange={(slug) => {
            useLearnStudioStore.getState().setActiveSlug(slug);
            updateSearch({ node: slug });
          }}
          onZoomChange={(zoom) => updateSearch({ zoom })}
        />
      </div>
    </SidebarInset>
  );
}
