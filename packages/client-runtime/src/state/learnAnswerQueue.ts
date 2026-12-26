import type { LearnResultsKey, LearnSaveProblem } from "@heurel/contracts/learn";

import type { LearnLessonRef } from "./learn.ts";

type LearnAnswerResult<A> =
  | { readonly ok: true; readonly data: A }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly saveProblem?: LearnSaveProblem | undefined;
    };

/** One thing the learner did that has to end up in the course's results. */
export interface LearnAnswer<A> {
  readonly lesson: LearnLessonRef;
  readonly send: (lesson: LearnLessonRef) => Promise<LearnAnswerResult<A>>;
  /** Runs when the first try saved the answer, before `save` resolves. */
  readonly onSaved: (data: A) => Promise<void> | void;
  /** The answer itself is not possible, so sending it again would not help. */
  readonly onRefused: (message: string) => void;
}

/** What the learner sees of the oldest answer that could not be saved. */
export interface LearnAnswerQueueState {
  readonly problem: LearnSaveProblem | undefined;
  /** It is being sent again. */
  readonly retrying: boolean;
  /** How many answers would be lost if the app closed now. */
  readonly waiting: number;
}

interface QueuedAnswer {
  lesson: LearnLessonRef;
  /** `stopped`: sent without success, and nothing younger is sent before it. */
  status: "queued" | "sending" | "stopped";
  /** Why the last try failed. */
  problem: LearnSaveProblem | undefined;
  /** It was given in other results, so the ones of now may have no place for it. */
  isFromOtherResults: boolean;
  readonly send: (answer: QueuedAnswer) => Promise<void>;
  /** Resolves the `save` that still waits for the first try. */
  settle: ((saved: boolean) => void) | undefined;
}

const EMPTY_STATE: LearnAnswerQueueState = { problem: undefined, retrying: false, waiting: 0 };

/**
 * The answers of one course, oldest first. An older answer never replaces what a newer one saved:
 * answers in the same lesson go one after the other, and while one could not be saved, all newer
 * ones wait behind it. Answers in different lessons do not wait for a check that runs long.
 */
export function createLearnAnswerQueue(options: {
  /** An answer was saved after its `save` had said "not yet", maybe with another page open. */
  readonly onSavedLater: () => void;
  /** The course has no place for an answer that waited. */
  readonly onRefusedLater: () => void;
}) {
  let answers: ReadonlyArray<QueuedAnswer> = [];
  let state = EMPTY_STATE;
  const listeners = new Set<() => void>();

  const publish = () => {
    const shown = answers.find((answer) => answer.problem !== undefined);
    state = {
      problem: shown?.problem,
      retrying: shown !== undefined && shown.status !== "stopped",
      waiting: answers.filter(
        (answer) => answer.problem !== undefined || answer.status === "queued",
      ).length,
    };
    for (const listener of listeners) listener();
  };

  const settle = (answer: QueuedAnswer, saved: boolean) => {
    answer.settle?.(saved);
    answer.settle = undefined;
  };

  const remove = (answer: QueuedAnswer) => {
    answers = answers.filter((other) => other !== answer);
  };

  /** Sends every answer that may go now. */
  const advance = () => {
    for (const [index, answer] of answers.entries()) {
      const older = answers.slice(0, index);
      if (older.some(({ status }) => status === "stopped")) settle(answer, false);
      // An answer that failed once keeps the newer ones back until it is saved.
      const mayGo = older.every(
        ({ lesson, problem }) =>
          problem === undefined && lesson.nodeSlug !== answer.lesson.nodeSlug,
      );
      if (answer.status !== "queued" || !mayGo) continue;
      answer.status = "sending";
      void answer.send(answer);
    }
    publish();
  };

  const save = <A>(answer: LearnAnswer<A>) =>
    new Promise<boolean>((resolve) => {
      const send = async (queued: QueuedAnswer) => {
        const result = await answer.send(queued.lesson);
        // Dropped in the meantime, together with its course.
        if (!answers.includes(queued)) return;
        if (result.ok) {
          remove(queued);
          advance();
          if (queued.settle === undefined) return options.onSavedLater();
          await answer.onSaved(result.data);
          return settle(queued, true);
        }
        const isUnreachable = result.code === "unavailable" || result.code === "unknown";
        const problem = result.saveProblem ?? (isUnreachable ? "failed" : undefined);
        if (problem === undefined) {
          // The learner can still choose the results that this answer belongs to.
          if (queued.isFromOtherResults) {
            queued.problem = "results-changed";
            queued.status = "stopped";
          } else remove(queued);
          if (queued.settle === undefined) options.onRefusedLater();
          else answer.onRefused(result.message);
        } else {
          queued.problem = problem;
          queued.status = "stopped";
          if (problem === "results-changed") queued.isFromOtherResults = true;
        }
        settle(queued, false);
        advance();
      };
      answers = [
        ...answers,
        {
          lesson: answer.lesson,
          status: "queued",
          problem: undefined,
          isFromOtherResults: false,
          send,
          settle: resolve,
        },
      ];
      retry();
    });

  /** After another choice of results, only `saveHere` can help the answers from before it. */
  const retry = () => {
    for (const answer of answers) {
      if (answer.status === "stopped" && answer.problem !== "results-changed") {
        answer.status = "queued";
      }
    }
    advance();
  };

  const oldestStopped = () => {
    const shown = answers.find((answer) => answer.problem !== undefined);
    return shown?.status === "stopped" ? shown : undefined;
  };

  return {
    /** Resolves to false when the answer is not saved, or not saved yet. */
    save,
    /** Sends the waiting answers again. */
    retry,
    /** Saves the oldest waiting answer in the results that the learner sees now. */
    saveHere: (resultsKey: LearnResultsKey | undefined) => {
      const answer = oldestStopped();
      if (answer === undefined) return;
      answer.lesson = { ...answer.lesson, resultsKey };
      answer.status = "queued";
      advance();
    },
    /** Gives up the oldest waiting answer and goes on with the next one. */
    discard: () => {
      const answer = oldestStopped();
      if (answer === undefined) return;
      remove(answer);
      retry();
    },
    /**
     * Before a check that is not in this queue: waits for the older answers that the check would
     * wait for in it, and says what still keeps them back, if anything does. Without a lesson, the
     * check can be about any of them.
     */
    sendWaiting: async (nodeSlug?: string) => {
      retry();
      const older = answers;
      const holdsBack = (answer: QueuedAnswer) =>
        answers.includes(answer) &&
        (answer.problem !== undefined ||
          nodeSlug === undefined ||
          answer.lesson.nodeSlug === nodeSlug);
      while (!answers.some(({ status }) => status === "stopped") && older.some(holdsBack)) {
        await new Promise<void>((resolve) => {
          const stop = subscribe(() => {
            stop();
            resolve();
          });
        });
      }
      return state.problem;
    },
    /** Forgets every answer, because their course is deleted. */
    clear: () => {
      for (const answer of answers) settle(answer, false);
      answers = [];
      publish();
    },
    getState: () => state,
    subscribe,
  };

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }
}

export type LearnAnswerQueue = ReturnType<typeof createLearnAnswerQueue>;
