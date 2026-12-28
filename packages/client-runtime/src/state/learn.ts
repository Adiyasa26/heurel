import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import type {
  LearnDraft,
  LearnDraftStreamEvent,
  LearnLessonId,
  LearnResultsKey,
} from "@heurel/contracts/learn";
import {
  isLearnDraftEditable,
  isLearnDraftPaused,
  isLearnProposalDraft as isProposalDraft,
  learnDraftBriefHasGoal,
} from "@heurel/shared/learnPlanning";

/**
 * Names the lesson of a save and the results it belongs to, so a rename or a choice of other results
 * in the meantime does no harm.
 */
export function learnLessonRef(lesson: {
  readonly courseId: string;
  readonly slug: string;
  readonly lessonId?: LearnLessonId | undefined;
  readonly resultsKey?: LearnResultsKey | undefined;
}) {
  const { courseId, lessonId, resultsKey, slug } = lesson;
  return { courseId, nodeSlug: slug, lessonId, resultsKey };
}

export type LearnLessonRef = ReturnType<typeof learnLessonRef>;

/** Drafts by id, as `learn.subscribeDrafts` last described them. */
export type LearnDraftsState = ReadonlyMap<string, LearnDraft>;

export const EMPTY_LEARN_DRAFTS: LearnDraftsState = new Map();

/** Applies one stream event; an older revision never replaces a newer one. */
export function applyLearnDraftStreamEvent(
  state: LearnDraftsState,
  event: LearnDraftStreamEvent,
): LearnDraftsState {
  switch (event._tag) {
    case "Snapshot":
      return new Map(event.drafts.map((draft) => [draft.id, draft]));
    case "Upsert": {
      const current = state.get(event.draft.id);
      if (current !== undefined && current.revision > event.draft.revision) return state;
      const next = new Map(state);
      next.set(event.draft.id, event.draft);
      return next;
    }
    case "Removed": {
      if (!state.has(event.draftId)) return state;
      const next = new Map(state);
      next.delete(event.draftId);
      return next;
    }
  }
}

/** Newest first; archived drafts are left out unless asked for. */
export function listLearnDrafts(
  state: LearnDraftsState,
  options: { readonly includeArchived?: boolean } = {},
): ReadonlyArray<LearnDraft> {
  return [...state.values()]
    .filter((draft) => options.includeArchived === true || draft.archivedAt === undefined)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

/**
 * What a draft card shows. `unsent` waits on the learner to send the topic; `needs-plan` names nothing to learn yet; `ready-to-generate` has a
 * topic or goal, wherever the learner is in the wizard; `review-proposal` waits on the learner to
 * take or leave a tutor's newer plan on a legacy chat-planned draft; `paused` waits for a usage
 * limit and goes on in the same chat; `failed`, `interrupted` and `stopped` can be retried.
 */
export type LearnDraftStatus =
  | "unsent"
  | "needs-plan"
  | "review-proposal"
  | "ready-to-generate"
  | "generating"
  | "paused"
  | "failed"
  | "interrupted"
  | "stopped"
  | "ready";

const namesSomethingToLearn = (draft: LearnDraft) =>
  learnDraftBriefHasGoal(draft.brief) ||
  Boolean(draft.topic?.trim()) ||
  draft.proposal !== undefined;

const waitsOnTutorPlan = (draft: LearnDraft) =>
  isProposalDraft(draft) && draft.pendingAssistantProposal !== undefined;

export function learnDraftStatus(draft: LearnDraft): LearnDraftStatus {
  if (draft.phase === "generating") return "generating";
  if (draft.phase === "ready") return "ready";
  if (isLearnDraftPaused(draft)) return "paused";
  if (draft.unsentTopic !== undefined) return "unsent";
  if (waitsOnTutorPlan(draft)) return "review-proposal";
  if (!namesSomethingToLearn(draft))
    return learnDraftMaterials(draft).length ? "unsent" : "needs-plan";
  const outcome = draft.lastAttempt?.outcome;
  if (outcome === "failed" || outcome === "launch-failed") return "failed";
  if (outcome === "interrupted") return draft.lastAttempt?.stopped ? "stopped" : "interrupted";
  return "ready-to-generate";
}

/**
 * Whether `learn.generateDraft` would start an attempt for this draft now: any drafting draft that
 * names something to learn, at any point in the wizard, unless a legacy tutor plan waits on review.
 */
export function canGenerateLearnDraft(draft: LearnDraft): boolean {
  return (
    isLearnDraftEditable(draft) &&
    draft.archivedAt === undefined &&
    draft.unsentTopic === undefined &&
    namesSomethingToLearn(draft) &&
    !waitsOnTutorPlan(draft)
  );
}
