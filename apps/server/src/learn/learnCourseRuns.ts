import type { ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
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

const hasLiveWorkOnThread = Effect.fnUntraced(function* (threadId: ThreadId) {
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
  return (shell?.pendingBackgroundTasks?.length ?? 0) > 0;
});

/**
 * A thread whose runs or background work cannot be read counts as live, so a failed read never
 * permits a conflicting write or delete. Pass `includeChildren: true` when starting a new writer
 * so a lingering helper on another project still blocks a second writer.
 */
export const hasLiveRunOnThreads = Effect.fn("learnCourseRuns.hasLiveRunOnThreads")(function* (
  threadIds: ReadonlyArray<ThreadId>,
  options?: { readonly includeChildren?: boolean | undefined },
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const family = new Set<ThreadId>(threadIds);
  for (const threadId of family) {
    if (options?.includeChildren === true) {
      const children = yield* projections
        .listAppOwnedChildThreadIds(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (children === null) return true;
      for (const child of children) family.add(child);
    }
    if (yield* hasLiveWorkOnThread(threadId)) return true;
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
  options?: { readonly includeChildren?: boolean | undefined },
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
