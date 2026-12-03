import type { LearnZoomLevel } from "@t3tools/contracts/learn";
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";

import { LearnProjectPicker, useLearnWorkspace } from "../components/learn/LearnProjectSelect";
import { LearnWorkspaceView } from "../components/learn/LearnWorkspaceView";
import { SidebarInset, useSidebarVisibility } from "../components/ui/sidebar";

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

  const updateSearch = (patch: Partial<LearnStudioSearch>) =>
    void navigate({
      to: "/learn",
      search: (prev) => ({ ...prev, ...patch }),
      replace: true,
    });

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <LearnWorkspaceView
        key={`${environmentId ?? ""}\u0000${workspaceRoot ?? ""}`}
        environmentId={environmentId}
        workspaceRoot={workspaceRoot}
        projectId={selectedProject?.id ?? null}
        projectName={selectedProject?.title ?? null}
        courseId={search.course}
        nodeSlug={search.node}
        zoomLevel={search.zoom}
        onNodeChange={(slug) => updateSearch({ node: slug })}
        onZoomChange={(zoom) => updateSearch({ zoom })}
        headerAccessory={sidebarVisible ? null : <LearnProjectPicker variant="button" />}
      />
    </SidebarInset>
  );
}
