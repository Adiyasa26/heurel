import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnResultsIssue, LearnResultsKey, LearnSaveProblem } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useLearnStudioStore } from "~/learnStudioStore";
import { useLearnPermissions } from "~/rpc/learn";

import { LearnResultsNotice } from "./LearnResultsNotice";
import { LearnResultsQuestion } from "./LearnResultsQuestion";
import type { LearnUnsavedAnswers } from "./useLearnUnsavedAnswers";

const SAVE_PROBLEMS = {
  "disk-full": msg("Your disk is full."),
  "no-permission": msg("Heurel does not have permission to save here."),
  busy: msg("Another program is using this course."),
  failed: msg("Something went wrong."),
  "other-results": msg("First choose which results to use."),
  "results-missing": msg("First choose which results to use."),
  "newer-app": msg("A newer Heurel saved these results. Please update Heurel."),
  "update-failed": msg("We could not update your results."),
  "other-course": msg("This folder holds another course now. Open the course again."),
  "results-changed": msg("After you gave it, other results were chosen for this course."),
  "course-unreadable": msg("The files of this course cannot be read right now."),
} satisfies Record<LearnSaveProblem, string>;

/** Why an answer was not saved, for a surface with room for one text only. */
export function useLearnUnsavedText() {
  const gt = useGT();
  const m = useMessages();
  return (problem: LearnSaveProblem) => {
    const reason = m(SAVE_PROBLEMS[problem]);
    return gt`Your answer is not saved yet. ${{ reason }}`;
  };
}

/** What stands between the learner's answers and the course: a question, an update or an error. */
export function LearnResultsNotices({
  environmentId,
  issue,
  resultsKey,
  unsaved,
  workspaceRoot,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly issue: LearnResultsIssue | undefined;
  /** The results on the screen. */
  readonly resultsKey: LearnResultsKey | undefined;
  readonly unsaved: LearnUnsavedAnswers;
  readonly workspaceRoot: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const reload = useLearnStudioStore((state) => state.reloadResults);
  const { canChooseResults } = useLearnPermissions(environmentId);
  const question = issue === "other-results" || issue === "results-missing";
  const questionKey = question ? `${workspaceRoot} ${issue}` : null;
  const [notNow, setNotNow] = useState<string | null>(null);
  return (
    <>
      {issue === "newer-app" ? (
        <LearnResultsNotice
          title={gt`A newer Heurel saved these results. Please update Heurel.`}
          action={gt`Check for updates`}
          onAction={() => void navigate({ to: "/settings/about" })}
        />
      ) : issue === "update-failed" ? (
        <LearnResultsNotice
          title={gt`We could not update your results.`}
          detail={gt`Nothing was changed. You can still read.`}
          action={gt`Try again`}
          onAction={reload}
        />
      ) : question ? (
        <LearnResultsNotice
          title={
            issue === "other-results"
              ? gt`We found other results for this course.`
              : gt`We cannot find your latest results.`
          }
          detail={gt`You can still read. Nothing is saved until you choose which results to use.`}
          action={canChooseResults ? gt`Choose results` : undefined}
          onAction={() => setNotNow(null)}
        />
      ) : null}
      {unsaved.problem === undefined ? null : (
        <LearnResultsNotice
          title={gt`Your answer is not saved yet.`}
          detail={m(SAVE_PROBLEMS[unsaved.problem])}
          action={unsaved.problem === "results-changed" ? gt`Save it here` : gt`Try again`}
          pending={unsaved.retrying}
          onAction={() =>
            unsaved.problem === "results-changed" ? unsaved.saveHere(resultsKey) : unsaved.retry()
          }
          secondAction={{ label: gt`Discard`, run: unsaved.discard }}
        />
      )}
      {canChooseResults &&
      questionKey !== null &&
      questionKey !== notNow &&
      environmentId !== null &&
      workspaceRoot !== null ? (
        <LearnResultsQuestion
          key={questionKey}
          environmentId={environmentId}
          workspaceRoot={workspaceRoot}
          onClose={() => setNotNow(questionKey)}
        />
      ) : null}
    </>
  );
}
