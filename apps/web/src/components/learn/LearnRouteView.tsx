import { useNavigate, useRouter } from "@tanstack/react-router";

import { HiddenThreadContext } from "../chat/backgroundThread";
import { isAppModalPage } from "../sidebar/mainAppLocation";
import { SidebarInset } from "../ui/sidebar";
import { LearnWorkspaceSearchContext, useLearnWorkspace } from "./LearnProjectSelect";
import type { LearnStudioSearch } from "./learnRouteSearch";
import { LearnWorkspaceView } from "./LearnWorkspaceView";

/**
 * Rendered by the `_chat` layout so T3 Learn stays mounted, inert and in place under Settings or
 * Usage (`background`), like `ThreadRouteView` does for threads.
 */
export function LearnRouteView({
  search,
  background = false,
}: {
  readonly search: LearnStudioSearch;
  readonly background?: boolean;
}) {
  return (
    <LearnWorkspaceSearchContext value={search}>
      <LearnRouteViewContent search={search} background={background} />
    </LearnWorkspaceSearchContext>
  );
}

function LearnRouteViewContent({
  search,
  background,
}: {
  readonly search: LearnStudioSearch;
  readonly background: boolean;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const { environmentId, workspaceRoot, selectedProject } = useLearnWorkspace();

  const updateSearch = (patch: Partial<LearnStudioSearch>) => {
    // Async work started before Settings or Usage opened must not navigate back out of them.
    if (background || isAppModalPage(router.state.location.pathname)) return;
    void navigate({
      to: "/learn",
      search: (prev) => ({ ...prev, ...patch }),
      replace: true,
    });
  };

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden" inert={background}>
      <HiddenThreadContext value={background}>
        <LearnWorkspaceView
          key={`${environmentId ?? ""}\u0000${workspaceRoot ?? ""}`}
          environmentId={environmentId}
          workspaceRoot={workspaceRoot}
          projectId={selectedProject?.id ?? null}
          projectName={selectedProject?.title ?? null}
          background={background}
          courseId={search.course}
          nodeSlug={search.node}
          zoomLevel={search.zoom}
          onNodeChange={(slug) => updateSearch({ node: slug })}
          onZoomChange={(zoom) => updateSearch({ zoom })}
        />
      </HiddenThreadContext>
    </SidebarInset>
  );
}
