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
import { type RefObject, useRef, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { LearnPastCoursesDialog } from "./LearnCourseMaterials";
import { useLearnConnectedCourseText } from "./LearnConnectedCourseMenu";
import { learnConnectedCourseAbilities } from "./learnConnectedCourses.logic";

/**
 * Floating control over the Path when `learnConnectedCourses` is on; the Graph lists the courses
 * in its details card. Lists connected courses with full titles, Section 5 state notes, navigation, and write actions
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
  const describe = useLearnConnectedCourseText();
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
                    const can = learnConnectedCourseAbilities(course);
                    const updating = updatingSourceIds.has(course.sourceId);
                    const canUpdateThis = canUpdate && onUpdateCourse !== undefined && can.update;
                    const { progress, resultsDate, status, problems, hints } = describe(course, {
                      computerLabel,
                      linked: linkedSourceIds.has(course.sourceId),
                      canUpdate: canUpdateThis,
                    });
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
                          {status ? (
                            <Badge variant="outline" size="micro" className="shrink-0">
                              {status}
                            </Badge>
                          ) : null}
                        </div>

                        {progress || resultsDate ? (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
                            {progress ? <span>{progress}</span> : null}
                            {resultsDate ? <span>{resultsDate}</span> : null}
                          </div>
                        ) : null}
                        {[...problems, ...hints].map((note) => (
                          <p key={note} className="text-muted-foreground">
                            {note}
                          </p>
                        ))}

                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {can.show ? (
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
                          {can.goTo ? (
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
        <ConnectCourseDialog
          environmentId={environmentId}
          courseUid={courseUid}
          materials={materials}
          triggerRef={triggerRef}
          close={() => setPickerOpen(false)}
          onConnectCourse={onConnectCourse}
        />
      ) : null}
    </div>
  );
}

function ConnectCourseDialog({
  environmentId,
  courseUid,
  materials,
  triggerRef,
  close,
  onConnectCourse,
}: {
  readonly environmentId: EnvironmentId;
  readonly courseUid: string;
  readonly materials: ReadonlyArray<LearnMaterial>;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly close: () => void;
  readonly onConnectCourse: (course: LearnLibraryCourse) => void;
}) {
  const gt = useGT();
  const finish = () => {
    close();
    queueMicrotask(() => {
      triggerRef.current?.focus({ preventScroll: true });
    });
  };
  return (
    <LearnPastCoursesDialog
      environmentId={environmentId}
      courseUid={courseUid}
      materials={materials}
      title={gt`Connect a course`}
      description={gt`Choose a course`}
      emptyMessage={gt`No other courses to connect.`}
      close={finish}
      pick={(course) => {
        onConnectCourse(course);
        finish();
      }}
    />
  );
}

/** "Connect a course" under the Graph's own list of connected courses. */
export function LearnConnectCourseButton({
  environmentId,
  courseUid,
  materials,
  connecting,
  onOpenConnect,
  onConnectCourse,
}: {
  readonly environmentId: EnvironmentId;
  readonly courseUid: string;
  readonly materials: ReadonlyArray<LearnMaterial>;
  readonly connecting: boolean;
  readonly onOpenConnect?: (() => void) | undefined;
  readonly onConnectCourse: (course: LearnLibraryCourse) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={triggerRef}
        size="xs"
        variant="outline"
        disabled={connecting}
        data-testid="learn-connected-courses-add"
        onClick={() => {
          onOpenConnect?.();
          setOpen(true);
        }}
      >
        <PlusIcon aria-hidden="true" className="size-3.5" />
        <T>Connect a course</T>
      </Button>
      {open ? (
        <ConnectCourseDialog
          environmentId={environmentId}
          courseUid={courseUid}
          materials={materials}
          triggerRef={triggerRef}
          close={() => setOpen(false)}
          onConnectCourse={onConnectCourse}
        />
      ) : null}
    </>
  );
}
