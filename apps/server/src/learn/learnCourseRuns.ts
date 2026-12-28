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

/** A thread whose runs cannot be read counts as live, so a failed read never permits a change. */
export const hasLiveRunOnThreads = Effect.fn("learnCourseRuns.hasLiveRunOnThreads")(function* (
  threadIds: ReadonlyArray<ThreadId>,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  for (const threadId of new Set(threadIds)) {
    const live = yield* projections.getThreadRecords(threadId, ["runs"]).pipe(
      Effect.map((records) => records.runs.some(isLiveLearnRun)),
      Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(false) }),
      Effect.orElseSucceed(() => true),
    );
    if (live) return true;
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

/** Whether a tutor writes in the course: a live run on its authoring, tutor or project chats. */
export const isLearnCourseWriting = Effect.fn("learnCourseRuns.isLearnCourseWriting")(function* (
  course: Pick<LearnRegistryEntry, "authoringThreadIds" | "tutorThreadId" | "workspaceRoot"> & {
    readonly projectId: ProjectId | undefined;
  },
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
  return yield* hasLiveRunOnThreads(threadIds);
});
