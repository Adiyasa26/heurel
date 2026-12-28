import { part, plural, T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { cn } from "~/lib/utils";
import {
  CONNECTED_FRAME_HEADER_HEIGHT,
  type LearnConnectedCourseBox,
} from "./learnConnectedCourses.logic";
import type { createMapCamera } from "./LearnMapSurface";
import { learnSkillTreeLod } from "./learnSkillTree.logic";

function formatResultsDate(iso: string, locale: string | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

/**
 * World-space interactive cards and frame headers for Map A (Side by side).
 * Always rendered as real DOM buttons so closed big nodes, frame headings, and menus stay
 * interactive and keyboard-reachable even when the map crosses the 64-lesson canvas threshold.
 */
export function LearnConnectedCourseNodes({
  camera,
  boxes,
  updatingSourceIds,
  onToggleOpen,
  onGoToCourse,
  onUpdateCourse,
  onRemoveCourse,
}: {
  readonly camera: ReturnType<typeof createMapCamera>;
  readonly boxes: ReadonlyArray<LearnConnectedCourseBox>;
  readonly updatingSourceIds?: ReadonlySet<string> | undefined;
  readonly onToggleOpen: (sourceId: string, open: boolean) => void;
  readonly onGoToCourse?: ((box: LearnConnectedCourseBox) => void) | undefined;
  readonly onUpdateCourse?: ((box: LearnConnectedCourseBox) => void) | undefined;
  readonly onRemoveCourse?: ((box: LearnConnectedCourseBox) => void) | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const idPrefix = useId();
  const zoom = useSyncExternalStore(
    camera.subscribe,
    () => Math.round(camera.get().zoom * 100) / 100,
  );
  if (boxes.length === 0) return null;

  const overview = learnSkillTreeLod(zoom) === "overview";
  const safeZoom = Math.max(zoom, 0.12);
  // Keep course titles >= 12px tall, outlines >= 1.75px, and chevrons >= 14px on screen down to 12% zoom.
  const overviewTitleFontSize = overview ? Math.max(18, Math.ceil(13 / safeZoom)) : undefined;
  const overviewTitleMaxWidth = overview ? Math.max(200, Math.round(220 / safeZoom)) : undefined;
  const overviewBorderWidth = overview ? Math.max(2, Math.ceil(1.75 / safeZoom)) : undefined;
  const overviewIconSize = overview ? Math.max(16, Math.ceil(14 / safeZoom)) : undefined;

  return (
    <>
      {boxes.map((box) => {
        const canOpen = box.hasPicture && box.stats.totalLessons > 0;
        const canGoTo =
          onGoToCourse !== undefined &&
          box.workspaceRoot !== undefined &&
          box.source !== "unchecked" &&
          box.source !== "missing";

        const progressLine = !box.hasPicture
          ? gt`Map unavailable`
          : box.stats.totalLessons === 0
            ? gt`No lessons yet`
            : box.stats.passedAloneCount !== null
              ? gt`${{ passed: box.stats.passedAloneCount }} of ${{ total: box.stats.totalLessons }} passed alone`
              : box.source !== "unchecked"
                ? gt`Results unavailable`
                : null;

        const statusBadge = box.newer
          ? gt`Update available`
          : box.source === "missing"
            ? gt`Course unavailable`
            : box.source === "unreadable"
              ? gt`Can't open course`
              : box.source === "archived"
                ? gt`Archived`
                : null;

        const resultsDateLine =
          box.resultsAt && box.stats.passedAloneCount !== null
            ? gt`Results from ${{ date: formatResultsDate(box.resultsAt, locale) }}`
            : null;

        const updating = updatingSourceIds?.has(box.sourceId) ?? false;
        const canShowUpdate =
          onUpdateCourse !== undefined &&
          (box.newer || !box.hasPicture) &&
          box.source !== "missing" &&
          box.source !== "unchecked" &&
          box.source !== "unreadable";
        const canShowRemove = onRemoveCourse !== undefined;
        const hasMenuActions = canOpen || canGoTo || canShowUpdate || canShowRemove;
        const courseMenu = hasMenuActions ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  data-connected-course-control
                  data-testid={`learn-connected-course-menu-${box.sourceId}`}
                  size="icon-xs"
                  variant="ghost"
                  className="pointer-events-auto shrink-0"
                  aria-label={gt`${{ course: box.title }} options`}
                />
              }
            >
              <EllipsisIcon className="size-4" />
            </MenuTrigger>
            <MenuPopup align="end">
              {canOpen ? (
                <MenuItem onClick={() => onToggleOpen(box.sourceId, !box.open)}>
                  {box.open ? <T>Hide lessons</T> : <T>Show lessons</T>}
                </MenuItem>
              ) : null}
              {canGoTo ? (
                <MenuItem onClick={() => onGoToCourse(box)}>
                  <ExternalLinkIcon className="size-3.5" />
                  {gt`Go to ${{ course: box.title }}`}
                </MenuItem>
              ) : null}
              {canShowUpdate ? (
                <MenuItem disabled={box.isWriting || updating} onClick={() => onUpdateCourse(box)}>
                  <RefreshCwIcon className="size-3.5" />
                  {updating ? <T>Updating…</T> : <T>Update</T>}
                </MenuItem>
              ) : null}
              {canShowRemove ? (
                <MenuItem
                  variant="destructive"
                  disabled={updating}
                  onClick={() => onRemoveCourse(box)}
                >
                  <Trash2Icon className="size-3.5" />
                  <T>Remove</T>
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null;

        const summaryId = `${idPrefix}-summary-${box.sourceId}`;
        const hasSummary =
          box.stats.chaptersCount > 0 ||
          progressLine !== null ||
          resultsDateLine !== null ||
          statusBadge !== null;

        if (!box.open) {
          return (
            <div
              key={`course-box:${box.sourceId}`}
              role="region"
              aria-label={gt`${{ course: box.title }}, connected course`}
              data-testid="learn-connected-course-card"
              data-source-id={box.sourceId}
              data-state="closed"
              className="pointer-events-auto absolute left-0 top-0 rounded-3xl border-2 border-muted-foreground/80 bg-card text-foreground shadow-sm"
              style={{
                transform: `translate(${box.x}px,${box.y}px)`,
                width: box.width,
                height: box.height,
                ...(overviewBorderWidth !== undefined ? { borderWidth: overviewBorderWidth } : {}),
              }}
            >
              <button
                type="button"
                data-connected-course-control
                data-connected-course-button={box.sourceId}
                aria-label={
                  canOpen
                    ? gt`Show ${{ course: box.title }} lessons`
                    : gt`${{ course: box.title }}, connected course`
                }
                aria-describedby={!overview && hasSummary ? summaryId : undefined}
                aria-expanded={false}
                disabled={!canOpen}
                onClick={() => {
                  if (canOpen) onToggleOpen(box.sourceId, true);
                }}
                className={cn(
                  "flex size-full flex-col rounded-2xl text-start outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  overview
                    ? "items-center justify-center overflow-visible p-2"
                    : "justify-between p-5 pe-12",
                  canOpen ? "cursor-pointer hover:bg-control-hover/60" : "cursor-default",
                )}
              >
                {overview ? (
                  <span
                    className="inline-flex items-center gap-2 rounded-lg bg-card/95 px-2 py-1 font-semibold whitespace-nowrap text-foreground"
                    style={{ fontSize: overviewTitleFontSize, lineHeight: 1.15 }}
                  >
                    <span
                      dir="auto"
                      className="truncate"
                      style={{ maxWidth: overviewTitleMaxWidth }}
                    >
                      {box.title}
                    </span>
                    {canOpen ? (
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="shrink-0 text-primary"
                        style={{ width: overviewIconSize, height: overviewIconSize }}
                      />
                    ) : null}
                  </span>
                ) : (
                  <>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <span
                        dir="auto"
                        className="line-clamp-2 text-xl font-semibold leading-snug wrap-anywhere text-foreground"
                      >
                        {box.title}
                      </span>
                      {hasSummary ? (
                        <div
                          id={summaryId}
                          className="flex flex-col gap-0.5 text-sm text-muted-foreground"
                        >
                          {box.stats.chaptersCount > 0 ? (
                            <span data-testid="learn-connected-course-chapters">
                              {gt`${plural(
                                { count: box.stats.chaptersCount },
                                {
                                  one: part`${{ count: box.stats.chaptersCount }} chapter`,
                                  other: part`${{ count: box.stats.chaptersCount }} chapters`,
                                },
                              )}`}
                            </span>
                          ) : null}
                          {progressLine ? (
                            <span data-testid="learn-connected-course-progress">
                              {progressLine}
                            </span>
                          ) : null}
                          {resultsDateLine ? (
                            <span className="text-xs">{resultsDateLine}</span>
                          ) : null}
                          {statusBadge ? (
                            <span className="pt-0.5 text-xs font-medium text-foreground">
                              {statusBadge}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    {canOpen ? (
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                        <T>Show lessons</T>
                        <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
                      </span>
                    ) : null}
                  </>
                )}
              </button>
              {!overview && courseMenu ? (
                <div className="absolute top-3.5 right-3.5">{courseMenu}</div>
              ) : null}
            </div>
          );
        }

        return (
          <div
            key={`course-frame:${box.sourceId}`}
            role="region"
            aria-label={gt`${{ course: box.title }}, connected course`}
            data-testid="learn-connected-course-frame-header"
            data-source-id={box.sourceId}
            data-state="open"
            className={cn(
              "pointer-events-none absolute left-0 top-0 flex items-center justify-between gap-3",
              overview ? "overflow-visible px-4" : "px-6",
            )}
            style={{
              transform: `translate(${box.x}px,${box.y}px)`,
              width: box.width,
              height: CONNECTED_FRAME_HEADER_HEIGHT,
            }}
          >
            {overview ? (
              <div className="pointer-events-auto flex items-center gap-2 rounded-lg bg-card/95 px-2 py-1">
                <span
                  dir="auto"
                  className="truncate font-semibold whitespace-nowrap text-foreground"
                  style={{
                    fontSize: overviewTitleFontSize,
                    lineHeight: 1.15,
                    maxWidth: overviewTitleMaxWidth,
                  }}
                >
                  {box.title}
                </span>
                <button
                  type="button"
                  data-connected-course-control
                  data-connected-course-hide={box.sourceId}
                  aria-label={gt`Hide ${{ course: box.title }} lessons`}
                  onClick={() => onToggleOpen(box.sourceId, false)}
                  className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-primary outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  style={{ width: overviewIconSize, height: overviewIconSize }}
                >
                  <ChevronUpIcon
                    aria-hidden="true"
                    style={{ width: overviewIconSize, height: overviewIconSize }}
                  />
                </button>
              </div>
            ) : (
              <>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span dir="auto" className="truncate text-2xl font-semibold text-foreground">
                    {box.title}
                  </span>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm text-muted-foreground">
                    {progressLine ? <span>{progressLine}</span> : null}
                    {resultsDateLine ? <span className="text-xs">{resultsDateLine}</span> : null}
                    {statusBadge ? (
                      <span className="text-xs font-medium text-foreground">{statusBadge}</span>
                    ) : null}
                  </div>
                </div>
                <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
                  <Button
                    data-connected-course-control
                    data-connected-course-hide={box.sourceId}
                    size="sm"
                    variant="outline"
                    aria-label={gt`Hide ${{ course: box.title }} lessons`}
                    onClick={() => onToggleOpen(box.sourceId, false)}
                  >
                    <T>Hide lessons</T>
                  </Button>
                  {courseMenu}
                </div>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
