import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import type {
  LearnAutoWriteWaiting,
  LearnChapterWriting,
  LearnCourseAutoWriteEntry,
  LearnCourseWritingEntry,
  LearnDraft,
  LearnDraftStreamEvent,
  LearnDraftWriteResult,
  LearnGenerateDraftInput,
  LearnLessonId,
  LearnResultsKey,
  LearnStopGenerationInput,
  LearnWritingStreamEvent,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import {
  isLearnDraftEditable,
  isLearnDraftPaused,
  isLearnProposalDraft as isProposalDraft,
  learnDraftBriefHasGoal,
} from "@heurel/shared/learnPlanning";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import type { EnvironmentThreadShell } from "./models.ts";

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

/**
 * Starts writing the draft's course, with another tutor if one is given. The server answers with
 * the attempt that already runs, so a tutor who still writes is stopped first.
 */
export async function generateLearnDraft<Failure extends { readonly ok: false }>(
  client: {
    readonly generateDraft: (
      input: LearnGenerateDraftInput,
    ) => Promise<{ readonly ok: true; readonly data: LearnDraftWriteResult } | Failure>;
    readonly stopGeneration: (
      input: LearnStopGenerationInput,
    ) => Promise<{ readonly ok: true; readonly data: LearnDraft } | Failure>;
  },
  draft: LearnDraft,
  tutor?: ModelSelection,
) {
  let target = draft;
  if (tutor !== undefined && draft.phase === "generating" && draft.lastAttempt !== undefined) {
    const stopped = await client.stopGeneration({
      draftId: draft.id,
      attemptId: draft.lastAttempt.attemptId,
    });
    if (!stopped.ok) return stopped;
    target = stopped.data;
    // The old tutor finished before the stop, or another window started a new one.
    if (target.phase !== "drafting") {
      return { ok: true, data: { _tag: "Written", draft: target } } as const;
    }
  }
  return client.generateDraft({
    draftId: target.id,
    expectedRevision: target.revision,
    ...(tutor === undefined ? {} : { modelSelection: tutor }),
  });
}

/** Live server-owned chapter writes and automatic waiting states keyed by `(courseUid, workspaceRoot)`. */
export interface LearnWritingState {
  readonly courses: ReadonlyMap<string, LearnCourseWritingEntry>;
  readonly autoWrite: ReadonlyMap<string, LearnCourseAutoWriteEntry>;
}

export const EMPTY_LEARN_WRITING: LearnWritingState = {
  courses: new Map(),
  autoWrite: new Map(),
};

function learnWritingKey(courseUid: string, workspaceRoot: string): string {
  return `${courseUid}\u0000${normalizeProjectPathForComparison(workspaceRoot)}`;
}

/** Applies one `learn.subscribeWriting` event; moved courses stay hidden. */
export function applyLearnWritingStreamEvent(
  state: LearnWritingState,
  event: LearnWritingStreamEvent,
): LearnWritingState {
  switch (event._tag) {
    case "Snapshot": {
      const courses = new Map<string, LearnCourseWritingEntry>();
      for (const course of event.courses) {
        if (course.writing.moved === true) continue;
        courses.set(learnWritingKey(course.courseUid, course.workspaceRoot), course);
      }
      const autoWrite = new Map<string, LearnCourseAutoWriteEntry>();
      for (const course of event.autoWrite ?? []) {
        autoWrite.set(learnWritingKey(course.courseUid, course.workspaceRoot), course);
      }
      return { courses, autoWrite };
    }
    case "Upsert": {
      const key = learnWritingKey(event.course.courseUid, event.course.workspaceRoot);
      if (event.course.writing.moved === true) {
        if (!state.courses.has(key)) return state;
        const courses = new Map(state.courses);
        courses.delete(key);
        return { courses, autoWrite: state.autoWrite };
      }
      const courses = new Map(state.courses);
      courses.set(key, event.course);
      return { courses, autoWrite: state.autoWrite };
    }
    case "Removed": {
      const key = learnWritingKey(event.courseUid, event.workspaceRoot);
      if (!state.courses.has(key)) return state;
      const courses = new Map(state.courses);
      courses.delete(key);
      return { courses, autoWrite: state.autoWrite };
    }
    case "AutoWriteUpsert": {
      const key = learnWritingKey(event.course.courseUid, event.course.workspaceRoot);
      const autoWrite = new Map(state.autoWrite);
      for (const [existingKey, existing] of autoWrite) {
        if (existing.courseUid === event.course.courseUid && existingKey !== key) {
          autoWrite.delete(existingKey);
        }
      }
      autoWrite.set(key, event.course);
      return { courses: state.courses, autoWrite };
    }
    case "AutoWriteRemoved": {
      const key = learnWritingKey(event.courseUid, event.workspaceRoot);
      if (!state.autoWrite.has(key)) return state;
      const autoWrite = new Map(state.autoWrite);
      autoWrite.delete(key);
      return { courses: state.courses, autoWrite };
    }
  }
}

export function findLearnCourseWriting(
  state: LearnWritingState | null | undefined,
  target: { readonly courseUid: string; readonly workspaceRoot: string },
): LearnChapterWriting | undefined {
  if (!state) return undefined;
  const writing = state.courses.get(
    learnWritingKey(target.courseUid, target.workspaceRoot),
  )?.writing;
  return writing?.moved === true ? undefined : writing;
}

export function findLearnCourseAutoWrite(
  state: LearnWritingState | null | undefined,
  target: { readonly courseUid: string; readonly workspaceRoot: string },
): LearnAutoWriteWaiting | undefined {
  if (!state) return undefined;
  return state.autoWrite.get(learnWritingKey(target.courseUid, target.workspaceRoot))?.autoWrite;
}

/** True while a chapter write is open (working or paused) and has not ended, closed, or moved. */
export function isLearnChapterWritingOpen(
  writing: LearnChapterWriting | undefined,
): writing is LearnChapterWriting {
  return (
    writing !== undefined &&
    writing.ended === undefined &&
    writing.closedAt === undefined &&
    writing.moved !== true
  );
}

/** True when an open chapter writer thread is currently stopped at a provider usage limit. */
export function isLearnChapterWritingPaused(
  writing: LearnChapterWriting | undefined,
  shell: Pick<EnvironmentThreadShell, "runtime"> | null | undefined,
): boolean {
  return (
    isLearnChapterWritingOpen(writing) &&
    shell?.runtime?.status === "failed" &&
    shell.runtime.lastErrorClass === "usage_limit"
  );
}
