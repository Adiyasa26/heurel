import type { LearnCheckReasonCode } from "@heurel/contracts/learn";

import type { LearnCheckHistoryEntry } from "./LearnOverlayService.ts";

/** Runs that never judged the learner's work. */
const UNGRADED_REASONS: ReadonlySet<LearnCheckReasonCode> = new Set([
  "timeout",
  "spawn_error",
  "no_check",
  "file_missing",
  "file_too_large",
  "file_unreadable",
]);

const DOUBLE_CLICK_MS = 5_000;

const isUngraded = (entry: LearnCheckHistoryEntry) =>
  entry.outcomeStatus === "environment_blocked" ||
  entry.outcomeStatus === "inconclusive" ||
  (entry.reasonCode !== undefined && UNGRADED_REASONS.has(entry.reasonCode));

const repeats = (entry: LearnCheckHistoryEntry, counted: LearnCheckHistoryEntry) => {
  const elapsed = Date.parse(entry.ranAt) - Date.parse(counted.ranAt);
  return (
    elapsed >= 0 &&
    elapsed < DOUBLE_CLICK_MS &&
    entry.reasonCode === counted.reasonCode &&
    entry.assessmentRevision === counted.assessmentRevision
  );
};

/** Real failures since the latest pass, from a history that is oldest first. */
export const countLearnFailureStreak = (history: ReadonlyArray<LearnCheckHistoryEntry>): number => {
  let streak = 0;
  let counted: LearnCheckHistoryEntry | undefined;
  for (const entry of history.slice(history.findLastIndex((past) => past.passed) + 1)) {
    if (isUngraded(entry) || (counted !== undefined && repeats(entry, counted))) continue;
    streak += 1;
    counted = entry;
  }
  return streak;
};
