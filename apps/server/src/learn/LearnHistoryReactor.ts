import type { ThreadId } from "@heurel/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@heurel/contracts/orchestrationV2";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import { isTerminalLearnRunStatus } from "./learnCourseRuns.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import * as LearnMapIds from "./LearnMapIds.ts";
import * as LearnService from "./LearnService.ts";

/**
 * Tells Learn when an agent works in a course folder. After a completed turn it commits the changes
 * and writes the ids of new lessons into the course map.
 */
export class LearnHistoryReactor extends Context.Service<
  LearnHistoryReactor,
  { readonly start: () => Effect.Effect<void, never, Scope.Scope> }
>()("heurel/learn/LearnHistoryReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const history = yield* LearnGitHistory.LearnGitHistory;
  const learn = yield* LearnService.LearnService;
  const mapIds = yield* LearnMapIds.LearnMapIds;
  const reactions = yield* KeyedLock.makeRunner<string>();
  const startedRuns = new Set<string>();

  const onRun = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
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
    // Folders outside the Learn courses root return Unmanaged without running Git.
    yield* history.commitInBackground({
      workspaceRoot,
      trigger: "turn",
      afterwards: mapIds.write(workspaceRoot),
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

  const start: LearnHistoryReactor["Service"]["start"] = () =>
    forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        (event.type === "run.updated" || event.type === "run.created") &&
        isTurningPoint(event.payload)
          ? reactions.run(
              event.threadId,
              onRun(event.threadId, event.payload).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("learn course history after a turn failed", {
                    threadId: event.threadId,
                    cause,
                  }),
                ),
              ),
            )
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn course history event stream failed", { cause }),
        ),
      ),
    );

  return LearnHistoryReactor.of({ start });
});

export const layer = Layer.effect(LearnHistoryReactor, make);
