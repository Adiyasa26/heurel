import type { ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
} from "@heurel/contracts/orchestrationV2";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import { isTerminalLearnRunStatus } from "./learnCourseRuns.ts";
import * as LearnChapterWriter from "./LearnChapterWriter.ts";
import * as LearnDraftService from "./LearnDraftService.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import * as LearnMapIds from "./LearnMapIds.ts";
import * as LearnService from "./LearnService.ts";

/**
 * Tells Learn when an agent starts and stops working. In a course folder it commits the changes of
 * a completed turn and writes the ids of new lessons into the course map. A course that is being
 * made follows its chat. One reactor does both, so the save of a turn always goes first.
 */
const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const history = yield* LearnGitHistory.LearnGitHistory;
  const learn = yield* LearnService.LearnService;
  const mapIds = yield* LearnMapIds.LearnMapIds;
  const drafts = yield* LearnDraftService.LearnDraftService;
  const chapterWriter = yield* LearnChapterWriter.LearnChapterWriter;
  const providerRegistry = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
  );
  const scheduler = yield* Scheduler.Scheduler;
  const reactions = yield* KeyedLock.makeRunner<ThreadId>();
  const startedRuns = new Set<string>();

  const onCourseRun = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
    const isOver = isTerminalLearnRunStatus(run.status);
    const shell = yield* projections.getThreadShell(threadId);
    if (shell === null) return;
    const workspaceRoot =
      shell.worktreePath ??
      Option.getOrUndefined(yield* projects.getById(shell.projectId))?.workspaceRoot;
    if (workspaceRoot === undefined) return;
    const course = { workspaceRoot, runId: run.id };
    yield* (isOver ? learn.endRun(course) : learn.startRun(course)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("learn could not follow a run in a course", { threadId, cause }),
      ),
    );
    if (run.status !== "completed") return;
    const chapterSlugs = yield* chapterWriter.chapterForThread(threadId);
    // Folders outside the Learn courses root return Unmanaged without running Git.
    yield* history.commitInBackground({
      workspaceRoot,
      trigger: "turn",
      writeLessonIds: mapIds.write(workspaceRoot),
      ...(chapterSlugs === undefined ? {} : { chapterSlugs }),
    });
  });

  /** Whether the status means that the run started just now, or that it is over. */
  const isTurningPoint = ({ id, status }: OrchestrationV2Run) => {
    if (isTerminalLearnRunStatus(status)) {
      startedRuns.delete(id);
      return true;
    }
    if (status === "preparing" || status === "queued" || startedRuns.has(id)) return false;
    startedRuns.add(id);
    return true;
  };

  const logged = (message: string, threadId: ThreadId) =>
    Effect.catchCause((cause) => Effect.logWarning(message, { threadId, cause }));

  const follow = (threadId: ThreadId) =>
    drafts
      .follow(threadId)
      .pipe(
        logged("learn could not follow the chat of a course that is being made", threadId),
        Effect.andThen(
          chapterWriter
            .follow(threadId)
            .pipe(logged("learn could not follow the chat of a chapter writer", threadId)),
        ),
      );

  // A slow reaction waits behind its own thread only, never behind the events of other threads.
  const onEvent = (event: OrchestrationV2DomainEvent) => {
    switch (event.type) {
      case "run.created":
      case "run.updated":
        if (event.payload.status === "queued" && event.payload.queueHeld) {
          return reactions.run(
            event.threadId,
            follow(event.threadId).pipe(Effect.andThen(chapterWriter.notifyAutoWriteChanged)),
          );
        }
        if (
          event.payload.status === "preparing" ||
          (event.payload.status === "queued" && event.payload.queueHeld !== true)
        ) {
          return chapterWriter.notifyAutoWriteChanged;
        }
        return isTurningPoint(event.payload)
          ? (isTerminalLearnRunStatus(event.payload.status)
              ? Effect.void
              : chapterWriter.notifyAutoWriteChanged
            ).pipe(
              Effect.andThen(
                reactions.run(
                  event.threadId,
                  onCourseRun(event.threadId, event.payload).pipe(
                    logged("learn course history after a turn failed", event.threadId),
                    Effect.andThen(follow(event.threadId)),
                    Effect.andThen(
                      isTerminalLearnRunStatus(event.payload.status)
                        ? chapterWriter.notifyAutoWriteChanged
                        : Effect.void,
                    ),
                  ),
                ),
              ),
            )
          : Effect.void;
      case "provider-thread.updated":
        return chapterWriter.notifyAutoWriteChanged;
      case "runtime-request.updated":
        return event.payload.status === "pending"
          ? chapterWriter.notifyAutoWriteChanged
          : reactions.run(
              event.threadId,
              follow(event.threadId).pipe(Effect.andThen(chapterWriter.notifyAutoWriteChanged)),
            );
      case "thread.deleted":
        return reactions.run(
          event.threadId,
          follow(event.threadId).pipe(Effect.andThen(chapterWriter.notifyAutoWriteChanged)),
        );
      default:
        return Effect.void;
    }
  };

  yield* scheduler.register("learn-auto-write", chapterWriter.sweepAutoWrite);
  if (providerRegistry !== undefined) {
    yield* forkParked(
      Stream.runForEach(
        providerRegistry.streamChanges,
        () => chapterWriter.notifyProviderUsageChanged,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn automatic chapter writer provider stream failed", { cause }),
        ),
      ),
    );
  }

  yield* forkParked(
    Effect.gen(function* () {
      // Read before the drafts catch up, so a run that ends meanwhile is replayed after it.
      const afterSequence = yield* eventSink.latestSequence().pipe(Effect.option);
      yield* drafts.reconcileOnStart.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn drafts could not catch up with their chats", { cause }),
        ),
      );
      yield* chapterWriter.reconcileOnStart.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn chapter writers could not catch up with their chats", { cause }),
        ),
      );
      yield* Stream.runForEach(
        engine.streamReactorEvents("lifecycle", Option.getOrUndefined(afterSequence)),
        onEvent,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn thread event stream failed", { cause }),
        ),
      );
    }),
  );
});

export const layer = Layer.effectDiscard(make);
