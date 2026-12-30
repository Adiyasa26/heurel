import type { ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft } from "@heurel/contracts/learn";
import type {
  OrchestrationV2Run,
  OrchestrationV2RunStatus,
} from "@heurel/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { LearnStorageError } from "./LearnErrors.ts";
import type { LearnRegistryEntry } from "./LearnRegistryRepository.ts";

const TERMINAL_RUN_STATUSES: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

export const isTerminalLearnRunStatus = (status: OrchestrationV2RunStatus) =>
  TERMINAL_RUN_STATUSES.has(status);

/**
 * Whether the run works or will start by itself. A message that Stop or a restart holds back does
 * neither, and it would keep a course busy for ever.
 */
export const isLiveLearnRun = (run: Pick<OrchestrationV2Run, "status" | "queueHeld">) =>
  !isTerminalLearnRunStatus(run.status) && !(run.status === "queued" && run.queueHeld === true);

const hasLiveWorkOnThread = Effect.fnUntraced(function* (
  threadId: ThreadId,
  includePendingRequests: boolean,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const hasRun = yield* projections.getThreadRecords(threadId, ["runs"]).pipe(
    Effect.map((records) => records.runs.some(isLiveLearnRun)),
    Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(false) }),
    Effect.orElseSucceed(() => true),
  );
  if (hasRun) return true;
  const shell = yield* projections
    .getThreadShell(threadId)
    .pipe(Effect.orElseSucceed(() => "error" as const));
  if (shell === "error") return true;
  if (includePendingRequests && shell?.pendingRuntimeRequest != null) return true;
  return (shell?.pendingBackgroundTasks?.length ?? 0) > 0;
});

export interface LearnCourseRunCheckOptions {
  readonly includeChildren?: boolean | undefined;
  readonly excludeRootThreadIds?: ReadonlyArray<ThreadId> | undefined;
  /** Also treat a thread with an open question or approval request as busy. */
  readonly includePendingRequests?: boolean | undefined;
}

/**
 * A thread whose runs or background work cannot be read counts as live, so a failed read never
 * permits a conflicting write or delete. Pass `includeChildren: true` when starting a new writer
 * so a lingering helper on another project still blocks a second writer.
 */
export const hasLiveRunOnThreads = Effect.fn("learnCourseRuns.hasLiveRunOnThreads")(function* (
  threadIds: ReadonlyArray<ThreadId>,
  options?: LearnCourseRunCheckOptions,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const excluded = new Set<ThreadId>(options?.excludeRootThreadIds ?? []);
  if (options?.includeChildren === true) {
    for (const threadId of excluded) {
      const children = yield* projections
        .listAppOwnedChildThreadIds(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (children === null) return true;
      for (const child of children) excluded.add(child);
    }
  }
  const family = new Set<ThreadId>();
  for (const threadId of threadIds) {
    if (!excluded.has(threadId)) family.add(threadId);
  }
  for (const threadId of family) {
    if (options?.includeChildren === true) {
      const children = yield* projections
        .listAppOwnedChildThreadIds(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (children === null) return true;
      for (const child of children) {
        if (!excluded.has(child)) family.add(child);
      }
    }
    if (yield* hasLiveWorkOnThread(threadId, options?.includePendingRequests === true)) return true;
  }
  return false;
});

/** Every thread of a course's project, archived ones too. */
export const listProjectThreadIds = Effect.fn("learnCourseRuns.listProjectThreadIds")(function* (
  projectId: ProjectId,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const { archivedThreads, threads } = yield* projections.getShellSnapshot({ projectId });
  return [...threads, ...archivedThreads].map((thread) => thread.id);
});

/** The course's own project, else the one that has its folder. */
export const findLearnCourseProjectId = Effect.fn("learnCourseRuns.findLearnCourseProjectId")(
  function* (entry: Pick<LearnRegistryEntry, "projectId" | "workspaceRoot">) {
    if (entry.projectId !== undefined) return entry.projectId;
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects
      .getByWorkspaceRoot(entry.workspaceRoot)
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "read", path: entry.workspaceRoot, cause }),
        ),
      );
    return Option.getOrUndefined(project)?.id;
  },
);

/** Whether a tutor writes in the course: a live run or background work on its chats. */
export const isLearnCourseWriting = Effect.fn("learnCourseRuns.isLearnCourseWriting")(function* (
  course: Pick<LearnRegistryEntry, "authoringThreadIds" | "tutorThreadId" | "workspaceRoot"> & {
    readonly projectId: ProjectId | undefined;
  },
  options?: LearnCourseRunCheckOptions,
) {
  const threadIds: Array<ThreadId> = [...course.authoringThreadIds];
  if (course.tutorThreadId !== undefined) threadIds.push(course.tutorThreadId);
  if (course.projectId !== undefined) {
    const projectThreadIds = yield* listProjectThreadIds(course.projectId).pipe(
      Effect.mapError(
        (cause) => new LearnStorageError({ operation: "read", path: course.workspaceRoot, cause }),
      ),
    );
    threadIds.push(...projectThreadIds);
  }
  return yield* hasLiveRunOnThreads(threadIds, options);
});

/**
 * Whether the course is being written, or will be. A failed read counts as writing. A paused
 * chapter does too: its writer goes on later.
 */
export const isLearnCourseBusy = Effect.fn("learnCourseRuns.isLearnCourseBusy")(function* (
  entry: LearnRegistryEntry,
  drafts: ReadonlyArray<LearnDraft>,
) {
  if (entry.writing !== undefined) return true;
  const isDraft = drafts.some(
    (draft) => draft.destination?.courseUid === entry.courseUid && draft.phase !== "ready",
  );
  if (isDraft) return true;
  return yield* findLearnCourseProjectId(entry).pipe(
    Effect.flatMap((projectId) => isLearnCourseWriting({ ...entry, projectId })),
    Effect.orElseSucceed(() => true),
  );
});
