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
import * as LearnGitHistory from "./LearnGitHistory.ts";

/** Commits a Learn course folder's changes once a turn in one of its threads completes. */
export class LearnHistoryReactor extends Context.Service<
  LearnHistoryReactor,
  { readonly start: () => Effect.Effect<void, never, Scope.Scope> }
>()("heurel/learn/LearnHistoryReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const history = yield* LearnGitHistory.LearnGitHistory;

  const commitThreadWorkspace = Effect.fnUntraced(function* (
    threadId: Parameters<typeof projections.getThreadShell>[0],
  ) {
    const shell = yield* projections.getThreadShell(threadId);
    if (shell === null) return;
    const workspaceRoot =
      shell.worktreePath ??
      Option.getOrUndefined(yield* projects.getById(shell.projectId))?.workspaceRoot;
    if (workspaceRoot === undefined) return;
    // Folders outside the Learn courses root return Unmanaged without running Git.
    yield* history.commitInBackground({ workspaceRoot, trigger: "turn" });
  });

  const start: LearnHistoryReactor["Service"]["start"] = () =>
    forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? commitThreadWorkspace(event.threadId).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("learn course history after a turn failed", {
                  threadId: event.threadId,
                  cause,
                }),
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
