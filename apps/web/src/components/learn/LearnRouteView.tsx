import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { Navigate, useNavigate, useRouter } from "@tanstack/react-router";
import { T } from "gt-react";
import { useProjects } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { HiddenThreadContext } from "../chat/backgroundThread";
import { isAppModalPage } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { LearnPlanningView } from "./LearnPlanningView";
import { LearnCorner } from "./LearnCorner";
import { LearnShellSpot, LearnStudioFrame } from "./LearnStudioFrame";
import { LearnWorkspaceView } from "./LearnWorkspaceView";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { isLearnLibraryHome, type LearnStudioSearch } from "./learnRouteSearch";
import { LearnLibraryContext, useLearnLibrary } from "./useLearnLibrary";

interface RouteProps {
  readonly search: LearnStudioSearch;
  readonly background?: boolean;
}
export function LearnRouteView({ search, background = false }: RouteProps) {
  const primary = usePrimaryEnvironmentId();
  const projects = useProjects();
  const legacy =
    search.workspace && !search.env
      ? projects.find((p) => isSameLearnWorkspaceRoot(p.workspaceRoot, search.workspace))
      : null;
  const environmentId = search.env
    ? EnvironmentId.make(search.env)
    : (legacy?.environmentId ?? primary);
  if (!environmentId) {
    return (
      <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden" inert={background}>
        <p className="m-auto p-6">
          <T>Connect to a learning environment to open your library.</T>
        </p>
      </SidebarInset>
    );
  }
  return (
    <Studio
      key={environmentId}
      search={search}
      background={background}
      environmentId={environmentId}
    />
  );
}

function Studio({
  search,
  background,
  environmentId,
}: RouteProps & { environmentId: EnvironmentId }) {
  const studio = useLearnLibrary(environmentId);
  const projects = useProjects();
  const navigate = useNavigate();
  const router = useRouter();
  const matching =
    studio.library?.courses.filter(
      (c) => c.courseUid === search.course || c.courseId === search.course,
    ) ?? [];
  const byRoot = (search.course ? matching : studio.library?.courses)?.find((c) =>
    isSameLearnWorkspaceRoot(c.workspaceRoot, search.workspace),
  );
  const course = byRoot ?? matching.find((c) => c.issue !== "duplicate") ?? matching[0];
  const pending = studio.drafts.find(
    ({ destination }) =>
      destination &&
      (search.course
        ? destination.courseUid === search.course ||
          (destination.courseId === search.course &&
            isSameLearnWorkspaceRoot(destination.workspaceRoot, search.workspace))
        : isSameLearnWorkspaceRoot(destination.workspaceRoot, search.workspace)),
  );
  const ready =
    search.course && !course && studio.live
      ? Array.from(studio.live.values()).find(
          (draft) => draft.phase === "ready" && draft.destination?.courseUid === search.course,
        )?.destination
      : undefined;
  const workspaceRoot = course?.workspaceRoot ?? search.workspace ?? ready?.workspaceRoot;
  const currentView = search.view ?? (search.node ? "lesson" : "map");
  const project = workspaceRoot
    ? projects.find(
        (p) =>
          p.environmentId === environmentId &&
          isSameLearnWorkspaceRoot(p.workspaceRoot, workspaceRoot),
      )
    : undefined;
  const updateSearch = (patch: Partial<LearnStudioSearch>) => {
    if (background || isAppModalPage(router.state.location.pathname)) return;
    void navigate({ to: "/learn", search: { ...search, ...patch }, replace: true });
  };
  const home = isLearnLibraryHome(search);
  return (
    <LearnLibraryContext value={studio}>
      <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden" inert={background}>
        <HiddenThreadContext value={background ?? false}>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {search.planning ? (
              <LearnPlanningView search={search} environmentId={environmentId} />
            ) : !home && pending ? (
              // The course has no page before it is written.
              background ? null : (
                <Navigate
                  to="/learn/new"
                  search={{ env: environmentId, draft: pending.id }}
                  replace
                />
              )
            ) : (
              <LearnStudioFrame course={home ? null : (workspaceRoot ?? "")}>
                {home ? null : workspaceRoot && (studio.library || studio.failed) ? (
                  <LearnWorkspaceView
                    key={project?.workspaceRoot ?? workspaceRoot}
                    environmentId={environmentId}
                    workspaceRoot={project?.workspaceRoot ?? workspaceRoot}
                    projectId={project?.id ?? course?.projectId ?? ready?.projectId ?? null}
                    background={background ?? false}
                    courseId={course?.courseId ?? ready?.courseId}
                    nodeSlug={search.node}
                    view={currentView}
                    onNodeChange={(node, view) => updateSearch({ node, view: view ?? currentView })}
                    onViewChange={(view) => updateSearch({ view })}
                  />
                ) : (
                  <div className="m-auto grid gap-4">
                    <LearnShellSpot name="corner">
                      <LearnCorner environmentId={environmentId} />
                    </LearnShellSpot>
                    {!studio.library && !studio.failed ? (
                      <Spinner />
                    ) : (
                      <>
                        <T>This course is unavailable in this library.</T>
                        <Button onClick={studio.home}>
                          <T>Back to all courses</T>
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </LearnStudioFrame>
            )}
          </div>
        </HiddenThreadContext>
      </SidebarInset>
    </LearnLibraryContext>
  );
}
