import type { LearnConnectedCourse } from "@heurel/contracts/learn";
import { part, plural, T, useGT } from "gt-react";
import { ArrowRightIcon, ChevronDownIcon, EyeOffIcon, FolderIcon, LayersIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  LearnConnectedCourseMenu,
  type LearnConnectedCourseActions,
  useLearnConnectedCourseText,
} from "./LearnConnectedCourseMenu";
import { learnConnectedCourseAbilities } from "./learnConnectedCourses.logic";
import { useLearnIslandInks } from "./learnIslandInks";
import type { LearnMapIslandTitle } from "./LearnMapSurface";
import { learnIslandMark } from "./learnMapTerrain";

interface CourseListProps {
  readonly courses: ReadonlyArray<LearnConnectedCourse>;
  readonly openSourceIds: ReadonlySet<string>;
  readonly updatingSourceIds: ReadonlySet<string>;
  readonly actions: LearnConnectedCourseActions;
}

/** "x of y lessons" under a course's name. */
export function useLearnIslandDetail() {
  const gt = useGT();
  return (done: number, total: number) =>
    gt`${plural(
      { total },
      {
        one: part`${{ done }} of ${{ total }} lesson`,
        other: part`${{ done }} of ${{ total }} lessons`,
      },
    )}`;
}

/**
 * Every course's name over its island, and the pill at the edge of the map that stands in for it
 * while the island is out of sight. `createLearnMapOverlay` moves and shows them.
 */
export function LearnMapIslandOverlay({
  islands,
  courses,
  openSourceIds,
  updatingSourceIds,
  actions,
  onShowIsland,
}: CourseListProps & {
  readonly islands: ReadonlyArray<LearnMapIslandTitle>;
  readonly onShowIsland: (id: string) => void;
}) {
  const gt = useGT();
  const { dark } = useLearnIslandInks();
  const bySourceId = new Map(courses.map((course) => [course.sourceId, course]));
  return islands.map(({ id, title, detail, own, tint }) => {
    const course = own ? undefined : bySourceId.get(id);
    const open = own || openSourceIds.has(id);
    const menu = (place: "name" | "edge") =>
      course ? (
        <LearnConnectedCourseMenu
          course={course}
          open={open}
          updating={updatingSourceIds.has(id)}
          actions={actions}
          place={place}
        />
      ) : null;
    const canShow = course !== undefined && !open && learnConnectedCourseAbilities(course).show;
    return (
      <div key={id} data-source-id={own ? undefined : id} data-state={open ? "open" : "closed"}>
        {!own && (
          <div
            data-island-title={id}
            data-testid="learn-island-name"
            className="invisible absolute top-0 left-0 flex items-start gap-1 whitespace-nowrap ps-6.25"
          >
            {tint === undefined ? null : (
              <span
                aria-hidden="true"
                className="absolute start-2.5 top-1.5 size-2 rounded-full"
                style={{ backgroundColor: learnIslandMark(tint, dark) }}
              />
            )}
            <button
              type="button"
              data-connected-course-control
              onClick={() => onShowIsland(id)}
              className="pointer-events-auto max-w-75 rounded-sm text-center leading-snug text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span dir="auto" className="block truncate text-sm font-medium">
                {title}
              </span>
              {detail ? (
                <span className="block text-xs font-normal text-muted-foreground tabular-nums">
                  {detail}
                </span>
              ) : null}
            </button>
            {course ? <span className="pointer-events-auto -mt-0.5">{menu("name")}</span> : null}
          </div>
        )}
        <div
          data-island-edge={id}
          data-testid="learn-island-edge"
          className="pointer-events-auto invisible absolute top-0 left-0 z-1 flex h-7.5 items-center rounded-full border border-border bg-card pe-0.5 shadow-md"
        >
          <button
            type="button"
            data-connected-course-control
            aria-label={gt`Show ${{ course: title }} on the map`}
            onClick={() => onShowIsland(id)}
            className={cn(
              "flex h-full items-center gap-1.5 rounded-full ps-2.5 text-xs font-medium whitespace-nowrap text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              own ? "pe-2.5" : "pe-1",
            )}
          >
            <ArrowRightIcon
              aria-hidden="true"
              className="size-3.5 shrink-0"
              style={{ rotate: "var(--course-direction, 0rad)" }}
            />
            <span dir="auto" className="max-w-50 truncate">
              {title}
            </span>
          </button>
          {menu("edge")}
        </div>
        {canShow ? (
          <div
            data-island-show={id}
            className="pointer-events-auto invisible absolute top-0 left-0"
          >
            <Button
              data-connected-course-control
              data-connected-course-button={id}
              size="xs"
              variant="outline"
              aria-label={gt`Show ${{ course: title }} lessons`}
              onClick={() => actions.onToggleLessons(course, true)}
            >
              <T>Show lessons</T>
            </Button>
          </div>
        ) : null}
      </div>
    );
  });
}

export const LEARN_MAP_SUMMARY_CLASS = "flex list-none [&::-webkit-details-marker]:hidden";

/** The Graph's list of connected courses in the details card: every course keeps its menu here. */
export function LearnConnectedCoursesSection({
  courses,
  openSourceIds,
  updatingSourceIds,
  actions,
  linkedSourceIds,
  computerLabel,
  connect,
}: CourseListProps & {
  readonly linkedSourceIds: ReadonlySet<string>;
  readonly computerLabel: string | null;
  /** "Connect a course", when the learner may. */
  readonly connect?: ReactNode | undefined;
}) {
  const describe = useLearnConnectedCourseText();
  return (
    <details open className="group/courses px-2 pt-2 pb-2.5" data-testid="learn-connected-courses">
      <ThreadDetailsControl render={<summary />} className={LEARN_MAP_SUMMARY_CLASS}>
        <LayersIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
          <T>Connected courses</T>
        </span>
        <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
          {courses.length}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            THREAD_DETAILS_PANEL_CHEVRON_CLASS,
            "transition-transform -rotate-90 group-open/courses:rotate-0",
          )}
        />
      </ThreadDetailsControl>
      {courses.length === 0 ? (
        <p
          data-testid="learn-connected-courses-empty"
          className="px-2.5 py-1.5 text-xs text-muted-foreground"
        >
          <T>No connected courses yet.</T>
        </p>
      ) : (
        <ul className="flex flex-col">
          {courses.map((course) => {
            const { sourceId, title } = course;
            const open = openSourceIds.has(sourceId);
            const { status, problems } = describe(course, {
              computerLabel,
              linked: linkedSourceIds.has(sourceId),
              canUpdate: actions.onUpdate !== undefined,
            });
            const Icon = open ? FolderIcon : EyeOffIcon;
            return (
              <li
                key={sourceId}
                data-testid="learn-connected-courses-item"
                data-source-id={sourceId}
                className="flex items-start rounded-md pe-1 hover:bg-control-hover"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 gap-2 rounded-md px-2.5 py-1.5 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => actions.onShowOnMap(course)}
                >
                  <Icon
                    aria-hidden="true"
                    className="mt-px size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span dir="auto" className="line-clamp-2 wrap-anywhere text-foreground">
                      {title}
                    </span>
                    {status ? (
                      <span className="flex">
                        <Badge variant="outline" size="micro">
                          {status}
                        </Badge>
                      </span>
                    ) : null}
                    {problems.map((note) => (
                      <span key={note} className="text-2xs text-muted-foreground">
                        {note}
                      </span>
                    ))}
                  </span>
                </button>
                <span className="py-0.5">
                  <LearnConnectedCourseMenu
                    course={course}
                    open={open}
                    updating={updatingSourceIds.has(sourceId)}
                    actions={actions}
                    place="list"
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {connect ? <div className="px-2.5 pt-1.5">{connect}</div> : null}
    </details>
  );
}
