import { findLearnCourseWriting, type LearnWritingState } from "@heurel/client-runtime/state/learn";
import type { LearnLibraryCourse } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { resumeSearch, type useLearnLibrary } from "./useLearnLibrary";

type Studio = ReturnType<typeof useLearnLibrary>;

export const isReadableLearnCourse = (course: LearnLibraryCourse) =>
  course.issue !== "missing_folder" && course.issue !== "unreadable";

export const courseWriting = (
  state: LearnWritingState | null | undefined,
  course: LearnLibraryCourse,
) =>
  state != null
    ? findLearnCourseWriting(state, course)
    : course.writing?.moved === true
      ? undefined
      : course.writing;

/** The course to go on with, or the only course of a new library, and how to open it. */
export function useCurrentLearnCourse(studio: Studio) {
  const navigate = useNavigate();
  const { library, groups, environmentId } = studio;
  const readable = [...groups.active, ...groups.completed].filter(isReadableLearnCourse);
  const resume = library?.resume;
  const last =
    resume &&
    readable.find(
      (course) =>
        course.courseUid === resume.courseUid &&
        isSameLearnWorkspaceRoot(course.workspaceRoot, resume.workspaceRoot),
    );
  if (last)
    return {
      course: last,
      action: "resume",
      lesson: resume.nodeTitle ?? resume.nodeSlug,
      open: () => void navigate({ to: "/learn", search: resumeSearch(environmentId, resume) }),
    } as const;
  const only = readable.length === 1 ? readable[0] : undefined;
  const isUntouched = only?.status === "active" && !only.lastActiveAt && !only.resultsIssue;
  return !resume && isUntouched
    ? ({
        course: only,
        action: "start",
        lesson: only.nextNodeTitle,
        open: () => void studio.openCourse(only),
      } as const)
    : null;
}

export type CurrentLearnCourse = NonNullable<ReturnType<typeof useCurrentLearnCourse>>;
