import { scopeThreadRef } from "@heurel/client-runtime/environment";
import {
  findLearnCourseWriting,
  isLearnChapterWritingOpen,
  isLearnChapterWritingPaused,
  type LearnWritingState,
} from "@heurel/client-runtime/state/learn";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft, LearnLibraryCourse } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useChildThreadInputs, useQuietThreadShell } from "~/state/entities";
import { LearnBook, type LearnBookCoverAction, type LearnBookStatusTag } from "./LearnBookSpine";
import { LearnDraftFolder } from "./LearnDraftFolder";
import type { ShelfItem } from "./LearnShelfDrag";
import {
  filterLibrary,
  isNewLearnCourse,
  learnDraftDisplayTitle,
  shelfKey,
  sortLearnShelf,
} from "./learnLibrary.logic";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { useLearnAgent } from "./useLearnAgent";
import { learnRequestError, resumeSearch, type useLearnLibrary } from "./useLearnLibrary";
import { useLearnVolumeMenu } from "./useLearnVolumeMenu";

export type LearnVolume = LearnDraft | LearnLibraryCourse;
type Studio = ReturnType<typeof useLearnLibrary>;

const isReadableLearnCourse = (course: LearnLibraryCourse) =>
  course.issue !== "missing_folder" && course.issue !== "unreadable";

const courseWriting = (state: LearnWritingState | null | undefined, course: LearnLibraryCourse) =>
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

function LearnLibraryCourseBook({
  environmentId,
  course,
  writingState,
  seed,
  subtitle,
  disabled,
  active,
  size,
  cover,
  tagged,
  onClick,
}: {
  readonly environmentId: EnvironmentId;
  readonly course: LearnLibraryCourse;
  readonly writingState: LearnWritingState | null | undefined;
  readonly seed: string;
  readonly subtitle: string | undefined;
  readonly disabled: boolean;
  readonly active: boolean;
  readonly size: "case" | "compact";
  readonly cover: LearnBookCoverAction | undefined;
  readonly tagged: boolean;
  readonly onClick: () => void;
}) {
  const gt = useGT();
  const writing = courseWriting(writingState, course);
  const openWriting = isLearnChapterWritingOpen(writing) ? writing : undefined;
  const threadRef = openWriting ? scopeThreadRef(environmentId, openWriting.threadId) : null;
  const shell = useQuietThreadShell(threadRef);
  const childInputs = useChildThreadInputs(threadRef);

  // A missing folder, unreadable course, or results issue always takes precedence over writing tags.
  let statusTag: LearnBookStatusTag | undefined;
  if (isReadableLearnCourse(course) && course.resultsIssue === undefined && writing !== undefined) {
    if (openWriting !== undefined) {
      if (resolvePendingThreadAttention(shell, childInputs) !== null) {
        statusTag = { label: gt`Needs your OK`, tone: "attention" };
      } else if (isLearnChapterWritingPaused(openWriting, shell)) {
        statusTag = { label: gt`Paused`, tone: "paused" };
      }
    } else if (writing.ended !== undefined) {
      statusTag = { label: gt`Not finished`, tone: "unfinished" };
    }
  }

  return (
    <LearnBook
      seed={seed}
      title={course.title}
      subtitle={subtitle}
      mastered={course.progress.mastered}
      total={course.progress.total}
      showProgress={!course.resultsIssue}
      disabled={disabled}
      copy={course.issue === "duplicate"}
      fresh={isNewLearnCourse(course)}
      statusTag={statusTag}
      active={active}
      size={size}
      cover={cover}
      tagged={tagged}
      onClick={onClick}
    />
  );
}

/** What stands on the learner's shelves, and what each book and folder does, wherever it is drawn. */
export function useLearnShelves(
  studio: Studio,
  {
    query,
    size,
    current,
    isActive = () => false,
    onOpen,
  }: {
    readonly query: string;
    readonly size: "case" | "compact";
    readonly current?: CurrentLearnCourse | null;
    readonly isActive?: (item: LearnVolume) => boolean;
    readonly onOpen?: (() => void) | undefined;
  },
) {
  const gt = useGT();
  const agentFor = useLearnAgent(studio.environmentId);
  const { controls, feedback, setError } = useLearnVolumeMenu(studio, (item) => {
    if (isActive(item)) void studio.home();
  });
  const pins = new Set(studio.shelf?.pinned);
  const draftTitle = (draft: LearnDraft) => learnDraftDisplayTitle(draft, gt`Course draft`);
  const courseNote = (course: LearnLibraryCourse) => {
    if (course.issue === "missing_folder")
      return gt`Course folder missing. Reconnect the folder to continue.`;
    if (course.issue === "unreadable") return gt`This course could not be read.`;
    switch (course.resultsIssue) {
      case "other-results":
      case "results-missing":
        return gt`Open to choose your results`;
      case "newer-app":
        return gt`Update Heurel to see your results`;
      case "update-failed":
        return gt`Your results could not be updated`;
    }
    return course.nextNodeTitle ? gt`Next up · ${{ lesson: course.nextNodeTitle }}` : course.goal;
  };

  const isCurrent = (item: LearnVolume) => !!current && item === current.course;
  const isTagged = (item: LearnVolume) =>
    "courseUid" in item && (!!courseWriting(studio.writing, item) || isNewLearnCourse(item));
  const volume = (item: LearnVolume): ShelfItem => {
    const seed = shelfKey(item);
    const title = "id" in item ? draftTitle(item) : item.title;
    const pinned = pins.has(seed);
    return {
      id: "id" in item ? item.id : item.workspaceRoot,
      seed,
      title,
      pinned,
      ...controls(item, title, pinned),
      book:
        "id" in item ? (
          <LearnDraftFolder
            environmentId={studio.environmentId}
            draft={item}
            active={isActive(item)}
            orientation={size === "case" ? "shelf" : "compact"}
            agent={agentFor(item.modelSelection)}
            onClick={() => {
              onOpen?.();
              void studio.plan(item);
            }}
          />
        ) : (
          <LearnLibraryCourseBook
            environmentId={studio.environmentId}
            course={item}
            writingState={studio.writing}
            seed={seed}
            subtitle={courseNote(item)}
            disabled={!isReadableLearnCourse(item)}
            active={isActive(item)}
            size={size}
            cover={isCurrent(item) ? current! : undefined}
            tagged={isTagged(item)}
            onClick={() => {
              onOpen?.();
              if (isCurrent(item)) current!.open();
              else void studio.openCourse(item);
            }}
          />
        ),
    };
  };
  return {
    drafts: filterLibrary(studio.drafts, query, draftTitle),
    courses: filterLibrary(
      sortLearnShelf([...studio.groups.active, ...studio.groups.completed], studio.shelf),
      query,
    ),
    archivedCourses: filterLibrary(studio.groups.archived, query),
    archivedDrafts: filterLibrary(studio.archivedDrafts, query, draftTitle),
    volume,
    isCurrent,
    isTagged,
    feedback,
    dragging: {
      disabled: !!query.trim() || !studio.permissions.canUpdateShelf || !!studio.arranging,
      onArrange: (keys: string[]) => {
        setError(null);
        void studio.arrange(keys).then((code) => {
          if (code) setError(learnRequestError(gt, { code }));
        });
      },
    },
  };
}
