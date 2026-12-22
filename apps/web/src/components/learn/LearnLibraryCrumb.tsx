import { T, useGT } from "gt-react";
import { LibraryIcon, PlusIcon } from "lucide-react";
import { use } from "react";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS } from "../chat/threadDetailsPanelStyles";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { LearnLibraryContext } from "./useLearnLibrary";

/** The first step of every Learn breadcrumb: back to the library, or on to a new course. */
export function LearnLibraryCrumb({
  current = false,
}: {
  /** On the library page itself, where the step has nowhere to go. */
  readonly current?: boolean;
}) {
  const studio = use(LearnLibraryContext);
  const gt = useGT();
  if (!studio) return null;
  const newCourse = gt`New course`;
  return (
    <WorkspaceBreadcrumbItem current={current} className="shrink-0 [-webkit-app-region:no-drag]">
      <div
        role="group"
        aria-label={gt`Library`}
        className="group/details-split inline-flex items-center rounded-lg hover:bg-control-hover"
      >
        <ThreadDetailsControl
          part="primary"
          className="flex-none"
          onClick={() => {
            if (!current) void studio.home();
          }}
        >
          <LibraryIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <T>Library</T>
        </ThreadDetailsControl>
        <span aria-hidden="true" className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS} />
        <SharedTooltipTrigger
          side="bottom"
          label={newCourse}
          render={
            <ThreadDetailsControl
              part="secondary"
              aria-label={newCourse}
              disabled={!studio.permissions.canEnsureDraft}
              onClick={() => void studio.plan()}
            />
          }
        >
          <PlusIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </SharedTooltipTrigger>
      </div>
    </WorkspaceBreadcrumbItem>
  );
}
