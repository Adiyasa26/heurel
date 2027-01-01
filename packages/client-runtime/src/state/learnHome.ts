import type {
  LearnDraft,
  LearnLand,
  LearnLibraryCourse,
  LearnLibrarySnapshot,
} from "@heurel/contracts/learn";
import {
  learnLessonListKey,
  type LearnLandPlace,
  nextLearnLandPlace,
} from "@heurel/shared/learnIsland";

export type LearnLandCourse = LearnLand["courses"][number];
export type LearnLandDraft = LearnLand["drafts"][number];

interface LearnHomePlace extends LearnLandPlace {
  /** A course's `courseUid` or a draft's id, as on the learner's shelf. */
  readonly key: string;
}
export interface LearnHomeCourse extends LearnHomePlace {
  readonly kind: "course";
  readonly title: string;
  /** Missing for a moment at the start, when only the map has answered. */
  readonly course?: LearnLibraryCourse | undefined;
  /** Missing until the server could read the course for the map. */
  readonly land?: LearnLandCourse | undefined;
  readonly done: number;
  readonly total: number;
  readonly isMissing: boolean;
  readonly isUnreadable: boolean;
}
export interface LearnHomeDraft extends LearnHomePlace {
  readonly kind: "draft";
  readonly draft: LearnDraft;
  readonly land?: LearnLandDraft | undefined;
}
/** Where the next course will stand. */
export interface LearnHomeFreeSpot extends LearnHomePlace {
  readonly kind: "free";
}
export type LearnHomeIsland = LearnHomeCourse | LearnHomeDraft | LearnHomeFreeSpot;

export const LEARN_FREE_SPOT = "free-spot";

/**
 * Finished lessons as the course's own map counts them. The library's list can be older, because
 * it is read from a note in the course's folder.
 */
export function learnCourseCount(
  course: Pick<LearnLibraryCourse, "progress"> | undefined,
  land: LearnLandCourse | undefined,
): { readonly done: number; readonly total: number } {
  return land?.island && land.island.chapterOf.length > 0
    ? { done: land.island.done.length, total: land.island.chapterOf.length }
    : { done: course?.progress.mastered ?? 0, total: course?.progress.total ?? 0 };
}

/**
 * Everything on the map of all courses. Archived courses keep their place on the server and are
 * left out here, and so are copies, which share the original's id. What has no place from the
 * server yet, or comes from a server without the map, gets one that is free for now.
 */
export function learnHomeIslands({
  drafts,
  land,
  library,
}: {
  readonly library: Pick<LearnLibrarySnapshot, "courses"> | null;
  /** Without archived ones. */
  readonly drafts: ReadonlyArray<LearnDraft>;
  readonly land: LearnLand | null;
}): ReadonlyArray<LearnHomeIsland> {
  const landOf = new Map(land?.courses.map((course) => [course.courseUid as string, course]));
  const draftLandOf = new Map(land?.drafts.map((draft) => [draft.draftId as string, draft]));
  const taken: LearnLandPlace[] = [...(land?.courses ?? []), ...(land?.drafts ?? [])];
  const settle = (known: LearnLandPlace | undefined): LearnLandPlace => {
    if (known) return { x: known.x, y: known.y, color: known.color };
    const place = nextLearnLandPlace(taken);
    taken.push(place);
    return place;
  };
  const pending = new Set<string>(
    drafts.flatMap(({ destination }) => destination?.courseUid ?? []),
  );
  const courses: ReadonlyArray<{
    readonly uid: string;
    readonly title: string;
    readonly course?: LearnLibraryCourse;
  }> = library
    ? library.courses
        .filter(({ issue, status }) => issue !== "duplicate" && status !== "archived")
        .map((course) => ({ uid: course.courseUid, title: course.title, course }))
        // The list is ordered by use, which must not move an island that has no place yet.
        .sort((a, b) => (a.uid < b.uid ? -1 : 1))
    : (land?.courses ?? [])
        .filter(({ courseUid, isArchived }) => !isArchived && !pending.has(courseUid))
        .map(({ courseUid, title }) => ({ uid: courseUid, title }));
  const islands: LearnHomeIsland[] = courses.map(({ course, title, uid }) => {
    const known = landOf.get(uid);
    return {
      kind: "course",
      key: uid,
      title,
      course,
      land: known,
      ...settle(known),
      ...learnCourseCount(course, known),
      isMissing: course ? course.issue === "missing_folder" : known?.source === "missing",
      isUnreadable: course ? course.issue === "unreadable" : known?.source === "unreadable",
    };
  });
  for (const draft of [...drafts].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const known = draftLandOf.get(draft.id);
    islands.push({ kind: "draft", key: draft.id, draft, land: known, ...settle(known) });
  }
  const isNextFree = land !== null && taken.length === land.courses.length + land.drafts.length;
  islands.push({
    kind: "free",
    key: LEARN_FREE_SPOT,
    ...(isNextFree ? land.next : nextLearnLandPlace(taken)),
  });
  return islands;
}

export interface LearnHomeQueue {
  readonly courseUid: string;
  /** Numbers in the course's lesson list, the longest waiting first. */
  readonly lessons: ReadonlyArray<number>;
}

const openLand = (island: LearnHomeIsland) =>
  island.kind === "course" && !island.isMissing && !island.isUnreadable
    ? island.land?.island
    : undefined;

/** The reviews that are due and the open mistakes of every course that can be opened. */
export function learnHomeQueues(
  islands: ReadonlyArray<LearnHomeIsland>,
  now: string,
): {
  readonly reviews: ReadonlyArray<LearnHomeQueue>;
  readonly mistakes: ReadonlyArray<LearnHomeQueue>;
} {
  const at = Date.parse(now);
  const queuesOf = (lessonsOf: (land: OpenLand) => ReadonlyArray<number>) =>
    islands.flatMap((island) => {
      const land = openLand(island);
      const lessons = land ? lessonsOf(land) : [];
      return lessons.length > 0 ? [{ courseUid: island.key, lessons }] : [];
    });
  return {
    reviews: queuesOf(({ reviews }) =>
      reviews
        .filter(({ dueAt }) => Date.parse(dueAt) <= at)
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
        .map(({ lesson }) => lesson),
    ),
    mistakes: queuesOf(({ mistakes }) => mistakes),
  };
}

type OpenLand = NonNullable<LearnLandCourse["island"]>;

/**
 * Finds a lesson's number on its island. Undefined when the island was drawn from another list of
 * lessons: a line to a wrong lesson is worse than none.
 */
export function learnLandLesson(
  land: OpenLand,
  lessons: ReadonlyArray<{ readonly slug: string; readonly lessonId?: string | undefined }>,
  wanted: { readonly slug: string; readonly lessonId?: string | undefined },
): number | undefined {
  if (learnLessonListKey(lessons.map(({ slug }) => slug)) !== land.listKey) return undefined;
  const byId = wanted.lessonId
    ? lessons.findIndex(({ lessonId }) => lessonId === wanted.lessonId)
    : -1;
  const index = byId >= 0 ? byId : lessons.findIndex(({ slug }) => slug === wanted.slug);
  return index >= 0 ? index : undefined;
}
