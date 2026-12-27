import type { ThreadId } from "@heurel/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@heurel/contracts/orchestrationV2";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import { isTerminalLearnRunStatus } from "./learnCourseRuns.ts";
import * as LearnDraftService from "./LearnDraftService.ts";

/**
 * Settles generation attempts: an authoring run's end, or its thread's deletion, decides whether
 * the draft is ready, failed, or interrupted. Drafts a stopped server left generating settle first.
 */
const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const drafts = yield* LearnDraftService.LearnDraftService;
  const threadReactions = yield* KeyedLock.makeRunner<ThreadId>();

  /** The work an event asks for, decided without waiting, or undefined for most events. */
  const reactionTo = (event: OrchestrationV2DomainEvent) => {
    switch (event.type) {
      case "run.updated":
        return isTerminalLearnRunStatus(event.payload.status)
          ? drafts.settleAttempt({ threadId: event.threadId, status: event.payload.status })
          : undefined;
      case "thread.deleted":
        return drafts.settleAttempt({ threadId: event.threadId, status: "interrupted" });
      default:
        return undefined;
    }
  };

  // A slow settle waits behind its own thread only, never behind other drafts' events.
  const onEvent = (event: OrchestrationV2DomainEvent) => {
    const reaction = reactionTo(event);
    if (reaction === undefined) return Effect.void;
    return threadReactions.run(
      event.threadId,
      reaction.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn draft update after a thread event failed", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
    );
  };

  yield* forkParked(
    Effect.gen(function* () {
      // Read before settling, so a run that ends while start-up settles is replayed after it.
      const afterSequence = yield* eventSink.latestSequence().pipe(Effect.option);
      yield* drafts.reconcileOnStart.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn drafts left generating could not be settled", { cause }),
        ),
      );
      const events = Option.match(afterSequence, {
        onNone: () => engine.streamDomainEvents,
        onSome: engine.streamDomainEventsFrom,
      });
      yield* Stream.runForEach(events, onEvent).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn draft event stream failed", { cause }),
        ),
      );
    }),
  );
});

export const layer = Layer.effectDiscard(make);
