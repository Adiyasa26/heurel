import type { LearnSaveProblem } from "@heurel/contracts/learn";
import { useState } from "react";

import type { LearnCallResult } from "~/rpc/learn";

interface UnsavedAnswer {
  readonly problem: LearnSaveProblem;
  /** Sends the same answer again and says what is still wrong. */
  readonly send: () => Promise<LearnSaveProblem | undefined>;
}

/** Saves an answer. Resolves to false when it is not saved, or not saved yet. */
export type LearnSaveAnswer = <A>(
  request: () => Promise<LearnCallResult<A>>,
  onSaved: (data: A) => Promise<void> | void,
) => Promise<boolean>;

/**
 * Holds the answers that could not be saved, oldest first, until trying again works. The learner
 * can go on to other lessons in the meantime.
 */
export function useLearnUnsavedAnswers(onError: (message: string) => void) {
  const [waiting, setWaiting] = useState<ReadonlyArray<UnsavedAnswer>>([]);
  const [retrying, setRetrying] = useState(false);

  const save: LearnSaveAnswer = async (request, onSaved) => {
    const send = async () => {
      const result = await request();
      if (result.ok) {
        await onSaved(result.data);
        return { saved: true };
      }
      const unreachable = result.code === "unavailable" || result.code === "unknown";
      const problem = result.saveProblem ?? (unreachable ? "failed" : undefined);
      // The answer itself is not possible, so sending it again would not help.
      if (problem === undefined) onError(result.message);
      return { saved: false, problem };
    };
    const { problem, saved } = await send();
    if (problem !== undefined) {
      const answer = { problem, send: async () => (await send()).problem };
      setWaiting((answers) => [...answers, answer]);
    }
    return saved;
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    for (const answer of waiting) {
      const problem = await answer.send();
      setWaiting((answers) =>
        answers.flatMap((other) =>
          other !== answer ? [other] : problem === undefined ? [] : [{ ...answer, problem }],
        ),
      );
      if (problem !== undefined) break;
    }
    setRetrying(false);
  };

  return { problem: waiting[0]?.problem, count: waiting.length, retrying, retry, save };
}

export type LearnUnsavedAnswers = ReturnType<typeof useLearnUnsavedAnswers>;
