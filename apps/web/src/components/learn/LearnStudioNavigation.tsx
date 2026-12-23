import { useGT } from "gt-react";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { use, useState } from "react";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { textDirection } from "~/textDirection";
import { SidebarChromeFooter, SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarInput,
  SidebarRail,
  useSidebarMobile,
} from "../ui/sidebar";
import { LearnLibraryCollection } from "./LearnLibraryCollection";
import { LearnLibraryContext } from "./useLearnLibrary";

/**
 * Heurel's left sidebar: the app's own offcanvas sidebar, with the course shelf and drafts
 * between the Heurel header and footer.
 */
export function LearnStudioSidebar({
  activeWorkspaceRoot,
  activeDraftId = null,
}: {
  /** The course on screen, pulled out of the pile. Its folder, so a copy never lights up with it. */
  readonly activeWorkspaceRoot: string | null;
  /** The course draft open in planning, pulled out of the drafts pile. */
  readonly activeDraftId?: string | null;
}) {
  const gt = useGT();
  const label = gt`Learning studio`;
  return (
    <Sidebar
      side="left"
      collapsible="offcanvas"
      data-learn-sidebar=""
      {...workspaceAreaProps("sidebar", 0, label)}
      role="navigation"
      aria-label={label}
    >
      <div className="learn-chest-top surface-grain">
        <SidebarChromeHeader isElectron={isElectron} />
      </div>
      <LearnStudioSidebarBody
        activeWorkspaceRoot={activeWorkspaceRoot}
        activeDraftId={activeDraftId}
      />
      <SidebarChromeFooter isElectron={isElectron} learn />
      <SidebarRail />
    </Sidebar>
  );
}

function LearnStudioSidebarBody({
  activeWorkspaceRoot,
  activeDraftId,
}: {
  readonly activeWorkspaceRoot: string | null;
  readonly activeDraftId: string | null;
}) {
  const gt = useGT();
  const studio = use(LearnLibraryContext);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [query, setQuery] = useState("");
  if (!studio) return <div className="min-h-0 flex-1" />;
  const leave = () => {
    if (isMobile) setOpenMobile(false);
  };
  const searching = query.trim().length > 0;
  const newCourseLabel = gt`New course`;
  return (
    <SidebarContent
      // Every drawer front stays in view: short drawers keep their height, and the long ones share
      // what is left and scroll inside.
      className="grid h-full auto-rows-[minmax(auto,max-content)] grid-cols-1 content-start"
      fixedHeader={
        <div className="learn-chest-top surface-grain relative z-[1]" data-edge="">
          <SidebarGroup>
            <div className="isolate flex items-center gap-1">
              <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
                <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
                <SidebarInput
                  nativeInput
                  type="search"
                  dir={textDirection(query) ?? "auto"}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  placeholder={gt({ context: "search field placeholder" })`Search`}
                  aria-label={gt`Search courses and drafts`}
                  className="min-w-0 flex-1"
                />
                {searching ? (
                  <Button
                    type="button"
                    size="icon-micro"
                    variant="ghost-muted"
                    className="shrink-0"
                    aria-label={gt`Clear search`}
                    onClick={() => setQuery("")}
                  >
                    <XIcon className="size-3" />
                  </Button>
                ) : null}
              </div>
              <SharedTooltipTrigger
                label={newCourseLabel}
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={newCourseLabel}
                    disabled={!studio.permissions.canEnsureDraft}
                    onClick={() => {
                      leave();
                      void studio.plan();
                    }}
                  />
                }
              >
                <PlusIcon />
              </SharedTooltipTrigger>
            </div>
          </SidebarGroup>
        </div>
      }
    >
      <LearnLibraryCollection
        query={query}
        onOpen={leave}
        sidebar={{ activeWorkspaceRoot, activeDraftId }}
      />
    </SidebarContent>
  );
}
