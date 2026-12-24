import { learnLessonRef } from "@heurel/client-runtime/state/learn";
import {
  createLearnAnswerQueue,
  type LearnAnswer,
  type LearnAnswerQueue,
} from "@heurel/client-runtime/state/learn-answer-queue";
import type { LearnLibraryCourse, LearnNodeDocument } from "@heurel/contracts/learn";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import { getMessages, msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { useLearnStudioStore } from "~/learnStudioStore";
import type { LearnCallResult } from "~/rpc/learn";

import { toastManager } from "../ui/toast";
import { useLearnUnsavedText } from "./LearnResultsNotices";

/** Saves an answer. Resolves to false when it is not saved, or not saved yet. */
export type LearnSaveAnswer = <A>(
  lesson: Pick<LearnNodeDocument, "courseId" | "slug" | "lessonId" | "resultsKey">,
  send: LearnAnswer<A>["send"],
  onSaved: LearnAnswer<A>["onSaved"],
) => Promise<boolean>;

/** One queue for each course, outside of any page, so an answer waits wherever the learner goes. */
const queues = new Map<string, LearnAnswerQueue>();

const askBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

const updateUnloadQuestion = () => {
  window.removeEventListener("beforeunload", askBeforeUnload);
  if ([...queues.values()].some((queue) => queue.getState().waiting > 0)) {
    window.addEventListener("beforeunload", askBeforeUnload);
  }
};

const queueKey = (environmentId: string | null, workspaceRoot: string | null) =>
  JSON.stringify([
    environmentId,
    workspaceRoot === null ? null : normalizeProjectPathForComparison(workspaceRoot),
  ]);

const queueOf = (environmentId: string | null, workspaceRoot: string | null) => {
  const key = queueKey(environmentId, workspaceRoot);
  const known = queues.get(key);
  if (known !== undefined) return known;
  const queue = createLearnAnswerQueue({
    onSavedLater: () => useLearnStudioStore.getState().reloadResults(),
    onRefusedLater: () =>
      void getMessages().then((m) =>
        toastManager.add({
          type: "error",
          title: m(msg("Your answer cannot be saved here.")),
          description: m(msg("Its lesson is locked or no longer in the course.")),
        }),
      ),
  });
  queue.subscribe(updateUnloadQuestion);
  queues.set(key, queue);
  return queue;
};

type CourseFolder = Pick<LearnLibraryCourse, "courseUid" | "workspaceRoot">;

/** Nothing can be saved in a deleted course any more, unless another course took its folder. */
export const forgetLearnUnsavedAnswers = (
  environmentId: string | null,
  deleted: CourseFolder,
  courses: ReadonlyArray<CourseFolder>,
) => {
  const key = queueKey(environmentId, deleted.workspaceRoot);
  const isTaken = courses.some(
    ({ courseUid, workspaceRoot }) =>
      courseUid !== deleted.courseUid && queueKey(environmentId, workspaceRoot) === key,
  );
  if (!isTaken) queues.get(key)?.clear();
};

/** The answers of a course that could not be saved yet, and the way to save new ones. */
export function useLearnUnsavedAnswers(
  environmentId: string | null,
  workspaceRoot: string | null,
  onError: (message: string) => void,
) {
  const queue = queueOf(environmentId, workspaceRoot);
  const { problem, retrying } = useSyncExternalStore(queue.subscribe, queue.getState);
  const unsavedText = useLearnUnsavedText();

  const save: LearnSaveAnswer = (lesson, send, onSaved) =>
    queue.save({ lesson: learnLessonRef(lesson), send, onSaved, onRefused: onError });

  /** Runs a check that cannot wait itself, unless older answers still wait. */
  const checkInOrder = async <A>(
    /** Undefined when only the server knows which lesson it checks. */
    nodeSlug: string | undefined,
    check: () => Promise<LearnCallResult<A>>,
  ): Promise<LearnCallResult<A>> => {
    const saveProblem = await queue.sendWaiting(nodeSlug);
    return saveProblem === undefined
      ? check()
      : { ok: false, code: "unavailable", message: unsavedText(saveProblem), saveProblem };
  };

  return {
    problem,
    retrying,
    retry: queue.retry,
    saveHere: queue.saveHere,
    discard: queue.discard,
    save,
    checkInOrder,
  };
}

export type LearnUnsavedAnswers = ReturnType<typeof useLearnUnsavedAnswers>;
