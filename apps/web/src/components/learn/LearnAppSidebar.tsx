import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon, MessageSquareIcon, SquarePenIcon } from "lucide-react";

import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useLearnStudioStore } from "~/learnStudioStore";
import { useQuietThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { SidebarChromeFooter, SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { LearnProjectSelect, useLearnWorkspace } from "./LearnProjectSelect";
import { LearnTreeNodeList } from "./LearnTreeSidebar";
import { selectRecentLearnWorkspaceThreads, summarizeLearnTreeProgress } from "./learnPane.logic";

const WORKSPACE_THREAD_LIMIT = 3;

/** The app sidebar in T3 Learn: workspace, course tree, and a way back to the project's threads. */
export function LearnAppSidebar() {
  const gt = useGT();
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const { isMobile, setOpenMobile } = useSidebar();
  const { selectedProject } = useLearnWorkspace();
  const tree = useLearnStudioStore((state) => state.tree);
  const activeSlug = useLearnStudioStore((state) => state.activeSlug);
  const hoistSlug = useLearnStudioStore((state) => state.hoistSlug);
  const loadingTree = useLearnStudioStore((state) => state.loadingTree);
  const courseMissing = useLearnStudioStore((state) => state.courseMissing);
  const threads = useQuietThreadShells();
  const workspaceThreads = selectedProject
    ? selectRecentLearnWorkspaceThreads(threads, selectedProject, WORKSPACE_THREAD_LIMIT)
    : [];
  const progress = tree ? summarizeLearnTreeProgress(tree.nodes) : null;

  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  const showNode = (slug: string) => {
    useLearnStudioStore.getState().setActiveSlug(slug);
    void navigate({ to: "/learn", search: (prev) => ({ ...prev, node: slug }), replace: true });
  };

  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        fixedHeader={
          <SidebarGroup>
            <div className="flex flex-col gap-2">
              <LearnProjectSelect />
              {tree && progress ? (
                <div className="flex flex-col gap-1.5 px-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-sidebar-foreground">
                      {tree.title}
                    </div>
                    <div className="truncate font-mono text-2xs text-muted-foreground">
                      {tree.courseId}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div
                      role="progressbar"
                      aria-label={gt("Course mastery")}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress.progressPercent}
                      className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-success"
                        style={{ width: `${progress.progressPercent}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                      {gt("{owned} / {total} owned", {
                        owned: progress.ownedCount,
                        total: progress.totalCheckableCount,
                      })}
                    </span>
                  </div>
                </div>
              ) : null}
              {selectedProject ? (
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      size="sm"
                      onClick={() => {
                        closeMobileSidebar();
                        useLearnStudioStore.getState().setGenerateCourseDialogOpen(true);
                      }}
                    >
                      <BotIcon />
                      <span>
                        <T>Generate course</T>
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              ) : null}
            </div>
          </SidebarGroup>
        }
      >
        {tree ? (
          <LearnTreeNodeList
            tree={tree}
            activeSlug={activeSlug}
            hoistSlug={hoistSlug}
            onSelectNode={(slug) => {
              showNode(slug);
              closeMobileSidebar();
            }}
            onHoist={(slug) => {
              useLearnStudioStore.getState().setHoistSlug(slug);
              showNode(slug);
            }}
            onExitHoist={() => useLearnStudioStore.getState().setHoistSlug(null)}
          />
        ) : (
          <div className="flex items-center gap-2 px-4 py-2 text-xs text-muted-foreground">
            {loadingTree ? (
              <>
                <Spinner size="xs" />
                <T>Loading course…</T>
              </>
            ) : courseMissing ? (
              <T>No course in this workspace yet</T>
            ) : selectedProject === null ? (
              <T>Select a workspace</T>
            ) : null}
          </div>
        )}
      </SidebarContent>
      {selectedProject ? (
        <div className="shrink-0 border-t border-sidebar-border">
          <SidebarGroup>
            <div className="px-2 pb-1 text-2xs font-medium text-muted-foreground">
              <T>Workspace threads</T>
            </div>
            <SidebarMenu>
              {workspaceThreads.map((thread) => (
                <SidebarMenuItem key={thread.id}>
                  <SidebarMenuButton
                    size="sm"
                    onClick={() => {
                      closeMobileSidebar();
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(
                          scopeThreadRef(thread.environmentId, thread.id),
                        ),
                      });
                    }}
                  >
                    <MessageSquareIcon />
                    <span>{thread.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="sm"
                  onClick={() => {
                    closeMobileSidebar();
                    void handleNewThread(
                      scopeProjectRef(selectedProject.environmentId, selectedProject.id),
                    );
                  }}
                >
                  <SquarePenIcon />
                  <span>
                    <T>New chat thread</T>
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        </div>
      ) : null}
      <SidebarChromeFooter />
    </>
  );
}
