import type {
  LearnKnowledgeLesson,
  LearnNodeKind,
  LearnNodeRole,
  LearnNodeStatus,
} from "@heurel/contracts/learn";

import { learnNodeCompletesOnRead } from "./learnTree.ts";

export interface LearnKnowledgeFacts {
  readonly slug: string;
  readonly kind: LearnNodeKind;
  readonly role?: LearnNodeRole | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly companionOf?: string | undefined;
  readonly hasCheck: boolean;
  readonly handsOn: boolean;
  /** Its own result: a lesson passed alone stays so when an earlier chapter is redone and locks it. */
  readonly statusBeforeLocks: LearnNodeStatus;
  readonly testedOut: boolean;
  readonly checkChanged: boolean;
  readonly isRead: boolean;
}

type LearnKnowledgeResult = Pick<LearnKnowledgeLesson, "state" | "shownIn">;

const checkedState = (lesson: LearnKnowledgeFacts): LearnKnowledgeResult["state"] => {
  if (lesson.testedOut) return "tested-out";
  if (lesson.statusBeforeLocks === "owned") return lesson.checkChanged ? "changed" : "alone";
  return lesson.statusBeforeLocks === "assisted" || lesson.statusBeforeLocks === "verified"
    ? "with-help"
    : "none";
};

/**
 * What the learner can do, for the authored lessons of one course in course order. An article has no
 * check, so only practice that names it proves it. A chapter check-in never does: it passes with one
 * wrong answer, and that can be the one about this article.
 */
export function learnKnowledgeResults(
  lessons: ReadonlyArray<LearnKnowledgeFacts>,
  areResultsKnown: boolean,
): ReadonlyArray<LearnKnowledgeResult> {
  if (!areResultsKnown) return lessons.map(() => ({ state: "unknown" }));
  const provingPractice = lessons.filter(
    (lesson) =>
      lesson.kind === "hands-on" &&
      lesson.role !== "capstone" &&
      lesson.hasCheck &&
      checkedState(lesson) === "alone",
  );
  return lessons.map((lesson) => {
    if (lesson.hasCheck) return { state: checkedState(lesson) };
    if (lesson.kind !== "article") return { state: "none" };
    const shownIn =
      provingPractice.find((practice) => practice.companionOf === lesson.slug) ??
      provingPractice.find((practice) => practice.prerequisites?.includes(lesson.slug));
    if (shownIn !== undefined) return { state: "alone", shownIn: shownIn.slug };
    return { state: lesson.isRead && learnNodeCompletesOnRead(lesson) ? "read" : "none" };
  });
}
