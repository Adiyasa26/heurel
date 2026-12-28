import { learnDraftStatus } from "@heurel/client-runtime/state/learn";
import type { LearnDraft, LearnLibraryCourse, LearnShelf } from "@heurel/contracts/learn";
import { learnDraftTopicForDisplay } from "@heurel/client-runtime/learn-topic-text";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import { isLearnDraftPaused } from "@heurel/shared/learnPlanning";

/** The name a tutor or learner gave the draft, or null while it only has the learner's prompt. */
export function learnDraftName(draft: LearnDraft | null | undefined) {
  return draft?.brief?.title ?? draft?.proposal?.title ?? draft?.title ?? null;
}

/** What a draft is listed as: its name, or the learner's prompt until the tutor names it. */
export function learnDraftDisplayTitle<Fallback extends string | null>(
  draft: LearnDraft | null | undefined,
  fallback: Fallback,
): string | Fallback {
  return (
    learnDraftName(draft) ??
    (draft &&
      (learnDraftTopicForDisplay(draft) ??
        draft.brief?.goal ??
        learnDraftMaterials(draft)[0]?.name)) ??
    fallback
  );
}

export type LearnPaperStatus =
  | "unsent"
  | "draft"
  | "working"
  | "approval"
  | "question"
  | "paused"
  | "failed";

/** A paused course stays where the learner saw it being made. */
export const isLearnDraftInProgress = (draft: LearnDraft) =>
  draft.phase === "generating" || isLearnDraftPaused(draft);

export function learnPaperStatus(
  draft: LearnDraft,
  pendingRequest?: "approval" | "user_input" | null,
): LearnPaperStatus {
  switch (learnDraftStatus(draft)) {
    case "unsent":
    case "needs-plan":
      return "unsent";
    case "generating":
      return pendingRequest === "approval"
        ? "approval"
        : pendingRequest === "user_input"
          ? "question"
          : "working";
    case "paused":
      return pendingRequest === "approval"
        ? "approval"
        : pendingRequest === "user_input"
          ? "question"
          : "paused";
    case "failed":
    case "interrupted":
      return "failed";
    default:
      return "draft";
  }
}

interface LibraryCourse {
  readonly status: "active" | "completed" | "archived";
}

interface LibrarySearchEntry {
  readonly title?: string | undefined;
  readonly goal?: string | undefined;
  readonly topic?: string | undefined;
}

/**
 * A course the tutor finished that nobody has opened. Courses found in other folders never count:
 * their progress may predate open records.
 */
export function isNewLearnCourse(course: LearnLibraryCourse) {
  return (
    course.status === "active" &&
    !course.issue &&
    course.authoringThreadIds.length > 0 &&
    !course.introSeenAt &&
    !course.lastActiveAt
  );
}

/** FNV-1a, so a course's cover and book look the same on every load. */
export function seedHash(seed: string) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

export function courseCoverIndex(seed: string) {
  return seedHash(seed) % 6;
}

export function groupCourses<Course extends LibraryCourse>(courses: readonly Course[]) {
  const groups: Record<LibraryCourse["status"], Course[]> = {
    active: [],
    completed: [],
    archived: [],
  };
  for (const course of courses) groups[course.status].push(course);
  return groups;
}

export function filterLibrary<Entry extends LibrarySearchEntry>(
  entries: readonly Entry[],
  query: string,
  title = (entry: Entry) => entry.title,
) {
  const needle = query.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      !needle ||
      [title(entry), entry.goal, entry.topic].some((value) =>
        value?.toLowerCase().includes(needle),
      ),
  );
}

type ShelfRecord =
  | Pick<LearnDraft, "id" | "updatedAt">
  | { courseUid: string; lastActiveAt?: string | undefined };
export function shelfKey(item: ShelfRecord) {
  return "id" in item ? item.id : item.courseUid;
}

export function sortLearnShelf<T extends ShelfRecord>(items: readonly T[], shelf?: LearnShelf) {
  const pinned = new Set(shelf?.pinned);
  const order = new Map(shelf?.order.map((key, i) => [key, i]));
  const date = (item: T) => ("id" in item ? item.updatedAt : (item.lastActiveAt ?? ""));
  return items.toSorted((a, b) => {
    const left = shelfKey(a),
      right = shelfKey(b);
    return (
      Number(pinned.has(right)) - Number(pinned.has(left)) ||
      (order.get(left) ?? -1) - (order.get(right) ?? -1) ||
      date(b).localeCompare(date(a))
    );
  });
}
