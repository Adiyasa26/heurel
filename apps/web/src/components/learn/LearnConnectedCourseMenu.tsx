import type { LearnConnectedCourse } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import {
  EllipsisIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  MapPinIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  learnConnectedCourseAbilities,
  summarizeLearnConnectedCourse,
} from "./learnConnectedCourses.logic";

/** Handlers for one connected course; one that is absent has no menu entry. */
export interface LearnConnectedCourseActions {
  readonly onShowOnMap: (course: LearnConnectedCourse) => void;
  readonly onToggleLessons: (course: LearnConnectedCourse, open: boolean) => void;
  readonly onGoTo?: ((course: LearnConnectedCourse) => void) | undefined;
  readonly onUpdate?: ((course: LearnConnectedCourse) => void) | undefined;
  readonly onCheckForUpdates?: ((course: LearnConnectedCourse) => void) | undefined;
  readonly onRemove?: ((course: LearnConnectedCourse) => void) | undefined;
}

/** The three dots of a connected course: the same on the map, at its edge and in the list. */
export function LearnConnectedCourseMenu({
  course,
  open,
  updating,
  actions,
  place,
}: {
  readonly course: LearnConnectedCourse;
  /** Its lessons are shown on the map. */
  readonly open: boolean;
  readonly updating: boolean;
  readonly actions: LearnConnectedCourseActions;
  readonly place: "name" | "edge" | "list";
}) {
  const gt = useGT();
  const can = learnConnectedCourseAbilities(course);
  const { onShowOnMap, onToggleLessons, onGoTo, onUpdate, onCheckForUpdates, onRemove } = actions;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            data-connected-course-control
            data-testid={`learn-connected-course-menu-${course.sourceId}`}
            data-place={place}
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`${{ course: course.title }} options`}
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => onShowOnMap(course)}>
          <MapPinIcon />
          <T>Show on map</T>
        </MenuItem>
        {can.show ? (
          <MenuItem onClick={() => onToggleLessons(course, !open)}>
            {open ? <EyeOffIcon /> : <EyeIcon />}
            {open ? <T>Hide lessons</T> : <T>Show lessons</T>}
          </MenuItem>
        ) : null}
        {can.goTo && onGoTo ? (
          <MenuItem onClick={() => onGoTo(course)}>
            <ExternalLinkIcon />
            <T>Go to course</T>
          </MenuItem>
        ) : null}
        {can.update && onUpdate ? (
          <MenuItem disabled={course.isWriting || updating} onClick={() => onUpdate(course)}>
            <RefreshCwIcon />
            {updating ? <T>Updating…</T> : <T>Update</T>}
          </MenuItem>
        ) : onCheckForUpdates ? (
          <MenuItem onClick={() => onCheckForUpdates(course)}>
            <RefreshCwIcon />
            <T>Check for updates</T>
          </MenuItem>
        ) : null}
        {onRemove ? (
          <MenuItem variant="destructive" disabled={updating} onClick={() => onRemove(course)}>
            <Trash2Icon />
            <T>Remove</T>
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** Words for a connected course's state, for its row in a list. */
export function useLearnConnectedCourseText() {
  const gt = useGT();
  const locale = useFormattingLocale();
  return (
    course: LearnConnectedCourse,
    context: {
      readonly computerLabel: string | null;
      readonly linked: boolean;
      readonly canUpdate: boolean;
    },
  ) => {
    const stats = summarizeLearnConnectedCourse(course);
    const { source } = course;
    const hasPicture = course.picture !== undefined;
    const canUpdate = context.canUpdate && learnConnectedCourseAbilities(course).update;
    const unreadResults =
      hasPicture &&
      stats.totalLessons > 0 &&
      source !== "unchecked" &&
      stats.passedAloneCount === null;
    const progress = !hasPicture
      ? gt`Map unavailable`
      : stats.totalLessons === 0
        ? gt`No lessons yet`
        : stats.passedAloneCount !== null
          ? gt`${{ passed: stats.passedAloneCount }} of ${{ total: stats.totalLessons }} passed alone`
          : unreadResults
            ? gt`Results unavailable`
            : null;
    const resultsAt = new Date(course.resultsAt ?? Number.NaN);
    const resultsDate =
      course.resultsAt === undefined || stats.passedAloneCount === null
        ? null
        : gt`Results from ${{
            date: Number.isNaN(resultsAt.getTime())
              ? course.resultsAt
              : new Intl.DateTimeFormat(locale, {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                }).format(resultsAt),
          }}`;
    const status = course.newer
      ? gt`Update available`
      : source === "missing"
        ? gt`Course unavailable`
        : source === "unreadable"
          ? gt`Can't open course`
          : source === "archived"
            ? gt`Archived`
            : null;
    /** Something is wrong, or the learner has to act; `hints` only explain. */
    const problems: string[] = [];
    const hints: string[] = [];
    if (!hasPicture && source === "missing")
      problems.push(gt`We couldn't find the course or its saved map.`);
    else if (!hasPicture && canUpdate) hints.push(gt`Update to load the course map.`);
    if (hasPicture && source === "missing")
      problems.push(
        context.computerLabel
          ? gt`This course isn't on ${{ computer: context.computerLabel }} right now. Showing the saved map.`
          : gt`This course isn't available right now. Showing the saved map.`,
      );
    else if (hasPicture && source === "unreadable") problems.push(gt`Showing the saved map.`);
    if (unreadResults) problems.push(gt`We couldn't read the results.`);
    if (course.newer) hints.push(gt`A newer version is available.`);
    if (canUpdate && course.isWriting)
      problems.push(
        gt`The tutor is writing in ${{ course: course.title }}. Try again when it finishes.`,
      );
    else if (canUpdate)
      hints.push(gt`Updates the map and your tutor's material. Finished lessons stay the same.`);
    if (hasPicture && stats.totalLessons > 0 && !context.linked)
      hints.push(gt`No lessons link to this course yet.`);
    return { progress, resultsDate, status, problems, hints };
  };
}
