import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_MATERIAL_MAX_COURSES,
  type LearnConnectedCourse,
  type LearnLibraryCourse,
  type LearnMaterial,
} from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import {
  ExternalLinkIcon,
  LayersIcon,
  MapPinIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { LearnPastCoursesDialog } from "./LearnCourseMaterials";
import { summarizeLearnConnectedCourse } from "./learnConnectedCourses.logic";

function formatConnectedListDate(iso: string, locale: string | undefined): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime())
    ? iso
    : new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(parsed);
}

/**
 * Floating map control shown in both Path and Graph modes when `learnConnectedCourses` is on.
 * Lists connected courses with full titles, Section 5 state notes, navigation, and write actions
 * (Connect, Update, Remove) gated on operate permissions.
 */
export function LearnConnectedCoursesControl({
  environmentId,
  courseUid,
  courses,
  materials,
  computerLabel,
  linkedSourceIds,
  updatingSourceIds,
  connecting,
  canConnect,
  canUpdate,
  canRemove,
  onOpenConnect,
  onConnectCourse,
  onShowOnMap,
  onGoToCourse,
  onUpdateCourse,
  onRemoveCourse,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly courseUid: string;
  readonly courses: ReadonlyArray<LearnConnectedCourse>;
  readonly materials: ReadonlyArray<LearnMaterial>;
  readonly computerLabel: string | null;
  readonly linkedSourceIds: ReadonlySet<string>;
  readonly updatingSourceIds: ReadonlySet<string>;
  readonly connecting: boolean;
  readonly canConnect: boolean;
  readonly canUpdate: boolean;
  readonly canRemove: boolean;
  readonly onOpenConnect?: (() => void) | undefined;
  readonly onConnectCourse?: ((course: LearnLibraryCourse) => void) | undefined;
  readonly onShowOnMap: (course: LearnConnectedCourse) => void;
  readonly onGoToCourse: (course: LearnConnectedCourse) => void;
  readonly onUpdateCourse?:
    | ((course: { readonly sourceId: string; readonly title: string }) => void)
    | undefined;
  readonly onRemoveCourse?:
    | ((course: { readonly sourceId: string; readonly title: string }) => void)
    | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const skipFinalFocusRef = useRef(false);

  const count = courses.length;
  const full = count >= LEARN_MATERIAL_MAX_COURSES;
  const triggerLabel = count > 0 ? gt`Connected courses (${{ count }})` : gt`Connected courses`;

  return (
    <div data-skill-tree-control className="pointer-events-auto absolute top-3 left-3 z-10">
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) skipFinalFocusRef.current = false;
          setOpen(nextOpen);
        }}
      >
        <PopoverTrigger
          render={
            <Button
              ref={triggerRef}
              size="xs"
              variant="outline"
              data-testid="learn-connected-courses-trigger"
            />
          }
        >
          <LayersIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{triggerLabel}</span>
        </PopoverTrigger>
        <PopoverPopup
          align="start"
          side="bottom"
          width="md"
          padding="none"
          finalFocus={() => {
            if (skipFinalFocusRef.current) {
              skipFinalFocusRef.current = false;
              return false;
            }
            return true;
          }}
        >
          <div
            data-testid="learn-connected-courses-popover"
            className="flex max-h-96 flex-col divide-y divide-border/65"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
              <PopoverTitle>{triggerLabel}</PopoverTitle>
              {canConnect && onConnectCourse && !full ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={connecting}
                  data-testid="learn-connected-courses-add"
                  onClick={() => {
                    onOpenConnect?.();
                    skipFinalFocusRef.current = true;
                    setOpen(false);
                    setPickerOpen(true);
                  }}
                >
                  <PlusIcon aria-hidden="true" className="size-3.5" />
                  <T>Connect a course</T>
                </Button>
              ) : null}
            </div>
            <ScrollArea scrollFade radius="none" className="min-h-0 flex-1">
              <div className="flex flex-col divide-y divide-border/65">
                {count === 0 ? (
                  <p
                    data-testid="learn-connected-courses-empty"
                    className="px-3 py-4 text-xs text-muted-foreground"
                  >
                    <T>No connected courses yet.</T>
                  </p>
                ) : (
                  courses.map((course) => {
                    const stats = summarizeLearnConnectedCourse(course);
                    const hasPicture = course.picture !== undefined;
                    const canShowOnMap = hasPicture && stats.totalLessons > 0;
                    const canGoTo =
                      course.workspaceRoot !== undefined &&
                      course.source !== "unchecked" &&
                      course.source !== "missing";
                    const updating = updatingSourceIds.has(course.sourceId);
                    const canUpdateThis =
                      canUpdate &&
                      onUpdateCourse !== undefined &&
                      (course.newer || !hasPicture) &&
                      course.source !== "missing" &&
                      course.source !== "unchecked" &&
                      course.source !== "unreadable";

                    const progressLine = !hasPicture
                      ? gt`Map unavailable`
                      : stats.totalLessons === 0
                        ? gt`No lessons yet`
                        : stats.passedAloneCount !== null
                          ? gt`${{ passed: stats.passedAloneCount }} of ${{ total: stats.totalLessons }} passed alone`
                          : course.source !== "unchecked"
                            ? gt`Results unavailable`
                            : null;

                    const resultsDateLine =
                      course.resultsAt && stats.passedAloneCount !== null
                        ? gt`Results from ${{ date: formatConnectedListDate(course.resultsAt, locale) }}`
                        : null;

                    const statusBadge = course.newer
                      ? gt`Update available`
                      : course.source === "missing"
                        ? gt`Course unavailable`
                        : course.source === "unreadable"
                          ? gt`Can't open course`
                          : course.source === "archived"
                            ? gt`Archived`
                            : null;

                    const hasNoLines =
                      hasPicture && stats.totalLessons > 0 && !linkedSourceIds.has(course.sourceId);

                    return (
                      <div
                        key={course.sourceId}
                        data-testid="learn-connected-courses-item"
                        data-source-id={course.sourceId}
                        className="flex flex-col gap-1.5 px-3 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-1.5">
                          <span
                            dir="auto"
                            className="min-w-0 flex-1 font-medium leading-snug wrap-anywhere text-foreground"
                          >
                            {course.title}
                          </span>
                          {statusBadge ? (
                            <Badge variant="outline" size="micro" className="shrink-0">
                              {statusBadge}
                            </Badge>
                          ) : null}
                        </div>

                        {progressLine || resultsDateLine ? (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
                            {progressLine ? <span>{progressLine}</span> : null}
                            {resultsDateLine ? <span>{resultsDateLine}</span> : null}
                          </div>
                        ) : null}

                        {!hasPicture && course.source === "missing" ? (
                          <p className="text-muted-foreground">
                            <T>We couldn't find the course or its saved map.</T>
                          </p>
                        ) : !hasPicture && canUpdateThis ? (
                          <p className="text-muted-foreground">
                            <T>Update to load the course map.</T>
                          </p>
                        ) : null}

                        {hasPicture && course.source === "missing" ? (
                          <p className="text-muted-foreground">
                            {computerLabel
                              ? gt`This course isn't on ${{ computer: computerLabel }} right now. Showing the saved map.`
                              : gt`This course isn't available right now. Showing the saved map.`}
                          </p>
                        ) : hasPicture && course.source === "unreadable" ? (
                          <p className="text-muted-foreground">
                            <T>Showing the saved map.</T>
                          </p>
                        ) : null}

                        {hasPicture &&
                        stats.totalLessons > 0 &&
                        course.source !== "unchecked" &&
                        stats.passedAloneCount === null ? (
                          <p className="text-muted-foreground">
                            <T>We couldn't read the results.</T>
                          </p>
                        ) : null}

                        {course.newer ? (
                          <p className="text-foreground">
                            <T>A newer version is available.</T>
                          </p>
                        ) : null}

                        {canUpdateThis ? (
                          course.isWriting ? (
                            <p className="text-muted-foreground">
                              {gt`The tutor is writing in ${{ course: course.title }}. Try again when it finishes.`}
                            </p>
                          ) : (
                            <p className="text-muted-foreground">
                              <T>
                                Updates the map and your tutor's material. Finished lessons stay the
                                same.
                              </T>
                            </p>
                          )
                        ) : null}

                        {hasNoLines ? (
                          <p className="text-muted-foreground">
                            <T>No lessons link to this course yet.</T>
                          </p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {canShowOnMap ? (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                skipFinalFocusRef.current = true;
                                setOpen(false);
                                onShowOnMap(course);
                              }}
                            >
                              <MapPinIcon aria-hidden="true" className="size-3" />
                              <T>Show on map</T>
                            </Button>
                          ) : null}
                          {canGoTo ? (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                skipFinalFocusRef.current = true;
                                setOpen(false);
                                onGoToCourse(course);
                              }}
                            >
                              <ExternalLinkIcon aria-hidden="true" className="size-3" />
                              <span dir="auto" className="max-w-36 truncate">
                                {gt`Go to ${{ course: course.title }}`}
                              </span>
                            </Button>
                          ) : null}
                          {canUpdateThis ? (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={course.isWriting || updating}
                              onClick={() =>
                                onUpdateCourse({
                                  sourceId: course.sourceId,
                                  title: course.title,
                                })
                              }
                            >
                              <RefreshCwIcon aria-hidden="true" className="size-3" />
                              {updating ? <T>Updating…</T> : <T>Update</T>}
                            </Button>
                          ) : null}
                          {canRemove && onRemoveCourse ? (
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              disabled={updating}
                              onClick={() => {
                                skipFinalFocusRef.current = true;
                                setOpen(false);
                                onRemoveCourse({
                                  sourceId: course.sourceId,
                                  title: course.title,
                                });
                              }}
                            >
                              <Trash2Icon aria-hidden="true" className="size-3" />
                              <T>Remove</T>
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </ScrollArea>
            {full && canConnect ? (
              <p
                data-testid="learn-connected-courses-full"
                className="px-3 py-2 text-xs text-muted-foreground"
              >
                <T>You can connect up to 8 courses.</T>
              </p>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>

      {pickerOpen && environmentId && canConnect && onConnectCourse ? (
        <LearnPastCoursesDialog
          environmentId={environmentId}
          courseUid={courseUid}
          materials={materials}
          title={gt`Connect a course`}
          description={gt`Choose a course`}
          emptyMessage={gt`No other courses to connect.`}
          close={() => {
            setPickerOpen(false);
            queueMicrotask(() => {
              triggerRef.current?.focus({ preventScroll: true });
            });
          }}
          pick={(course) => {
            setPickerOpen(false);
            onConnectCourse(course);
            queueMicrotask(() => {
              triggerRef.current?.focus({ preventScroll: true });
            });
          }}
        />
      ) : null}
    </div>
  );
}
