import { CommandId, type ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft } from "@heurel/contracts/learn";
import type { OrchestrationV2Command, OrchestrationV2Run } from "@heurel/contracts/orchestrationV2";
import { isLearnDraftPaused } from "@heurel/shared/learnPlanning";
import { latestExecutedRun } from "@heurel/shared/orchestrationV2ThreadError";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";

import { usageLimitBlocksNextQueuedRun } from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { isLiveLearnRun } from "./learnCourseRuns.ts";

/** How long a tutor gets to stop by itself, and then to stop after it was forced. */
const STOP_WAIT: Duration.Input = "30 seconds";
const FORCED_STOP_WAIT: Duration.Input = "10 seconds";
const QUIET_CHECK_INTERVAL: Duration.Input = "500 millis";

/** What a chat that writes a course does now. `Waiting`: only a message that has not started yet. */
export type LearnChatState =
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Working" }
  | { readonly _tag: "Waiting" }
  | { readonly _tag: "Ended"; readonly run: OrchestrationV2Run | null };

/**
 * The fields that give up the chat of a draft's attempt, or nothing when no chat is open. Whoever
 * writes them has the chat closed as well, because they alone stop nobody.
 */
export function givenUpAttempt(
  draft: LearnDraft,
  at: string,
  stopped = false,
): Pick<LearnDraft, "phase" | "lastAttempt"> | undefined {
  const attempt = draft.lastAttempt;
  if (attempt === undefined || attempt.closedAt !== undefined || draft.phase === "ready") {
    return undefined;
  }
  return {
    phase: "drafting",
    lastAttempt: {
      ...attempt,
      ...(attempt.outcome === undefined ? { endedAt: at, outcome: "interrupted" as const } : {}),
      closedAt: at,
      ...(stopped ? { stopped: true as const } : {}),
    },
  };
}

/** Whether an attempt goes on or can go on by itself, so that the learner can stop it. */
export const isAttemptOpen = (draft: LearnDraft) =>
  draft.phase === "generating" || isLearnDraftPaused(draft);

/** The chats in which tutors write courses. A course follows its chat until the chat is closed. */
export class LearnChats extends Context.Service<
  LearnChats,
  {
    readonly read: (
      threadId: ThreadId,
    ) => Effect.Effect<LearnChatState, ProjectionStore.ProjectionStoreV2Error>;
    /**
     * Ends everything in the chat and its helper chats. False when something still works after
     * that: then no other tutor may start in its folder. Takes up to 40 seconds, so never call it
     * with a lock. Two callers share one closing.
     */
    readonly close: (threadId: ThreadId) => Effect.Effect<boolean>;
    readonly closeInBackground: (threadId: ThreadId) => Effect.Effect<void>;
    /** Closes a chat that was given up, if a crash or a new run left something to end. */
    readonly finishClosing: (threadId: ThreadId) => Effect.Effect<void>;
    /** A quiet chat is settled after some days, and then a paused course could not go on. */
    readonly setInUse: (threadId: ThreadId, isInUse: boolean) => Effect.Effect<void>;
  }
>()("heurel/learn/LearnChats") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const closings = yield* FiberMap.make<ThreadId, boolean, never>();

  const commandId = (name: string) =>
    random.uuidV4().pipe(
      Effect.orDie,
      Effect.map((id) => CommandId.make(`learn-chat-${name}:${id}`)),
    );

  /** A chat that is archived, gone or already quiet may refuse. What it does then decides. */
  const tryDispatch = (command: OrchestrationV2Command, threadId: ThreadId) =>
    threads.dispatch(command).pipe(
      Effect.asVoid,
      Effect.catch((cause) =>
        Effect.logDebug("learn chat refused a command", { threadId, type: command.type, cause }),
      ),
    );

  const read = Effect.fn("LearnChats.read")(function* (
    threadId: ThreadId,
    closing = false,
  ): Effect.fn.Return<LearnChatState, ProjectionStore.ProjectionStoreV2Error> {
    const thread = yield* projections.findThread(threadId);
    if (thread === null || thread.deletedAt !== null) return { _tag: "Gone" };
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
    if (closing && runs.some((run) => run.status === "queued")) return { _tag: "Waiting" };
    const live = runs.filter(isLiveLearnRun);
    if (live.some((run) => run.status !== "queued")) return { _tag: "Working" };
    const run = latestExecutedRun(runs);
    if (live.length > 0) {
      if (!runs.some((item) => item.status === "failed")) return { _tag: "Waiting" };
      const records = yield* projections.getThreadRecords(
        threadId,
        ["messages", "turnItems", "providerSessions"],
        {
          messageIds: live.map((item) => item.userMessageId),
          turnItemTypes: ["error"],
          turnItemStatuses: ["failed"],
        },
      );
      if (!usageLimitBlocksNextQueuedRun({ ...records, thread, runs }, yield* DateTime.now))
        return { _tag: "Waiting" };
    }
    return { _tag: "Ended", run };
  });

  /** The chat and its helpers, also helpers of helpers. */
  const familyOf = Effect.fnUntraced(function* (threadId: ThreadId) {
    const family = new Set([threadId]);
    // A set also visits what is added to it on the way.
    for (const member of family) {
      for (const child of yield* projections.listAppOwnedChildThreadIds(member)) family.add(child);
    }
    return [...family];
  });

  const isWorking = Effect.fnUntraced(function* (threadId: ThreadId) {
    const state = yield* read(threadId, true);
    if (state._tag === "Gone") return false;
    if (state._tag !== "Ended") return true;
    const shell = yield* projections.getThreadShell(threadId);
    return (shell?.pendingBackgroundTasks?.length ?? 0) > 0;
  });

  const workingIn = (threadId: ThreadId) =>
    familyOf(threadId).pipe(Effect.flatMap((family) => Effect.filter(family, isWorking)));

  /** A waiting automatic resume needs a stop too, or the chat never counts as ended. */
  const needsStop = (
    thread: { readonly limitRecovery?: { readonly autoResume: boolean } | null | undefined },
    member: ThreadId,
  ) => (thread.limitRecovery?.autoResume === true ? Effect.succeed(true) : isWorking(member));

  const stoppableIn = (threadId: ThreadId) =>
    familyOf(threadId).pipe(
      Effect.flatMap((family) =>
        Effect.filter(
          family,
          Effect.fnUntraced(function* (member) {
            const thread = yield* projections.findThread(member);
            if (thread === null || thread.deletedAt !== null) return false;
            return yield* needsStop(thread, member);
          }),
        ),
      ),
    );

  const queuedRuns = (threadId: ThreadId) =>
    projections.getThreadRecords(threadId, ["runs"], { runStatuses: ["queued"] }).pipe(
      Effect.map(({ runs }) => runs.filter((run) => run.status === "queued")),
      Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed([]) }),
    );

  /** Also messages that Stop holds back: they would start with the next Resume. */
  const takeBackMessages = Effect.fnUntraced(function* (threadId: ThreadId) {
    for (const run of yield* queuedRuns(threadId)) {
      yield* tryDispatch(
        {
          type: "queued-run.cancel",
          commandId: yield* commandId("take-back"),
          threadId,
          runId: run.id,
        },
        threadId,
      );
    }
  });

  // A delayed Resume must not restart a writer after the draft is gone. Helpers can also
  // leave messages for their parent as they finish, so revisit the whole family each time.
  const closeQueues = Effect.fnUntraced(function* (threadId: ThreadId) {
    for (const member of yield* familyOf(threadId)) {
      const thread = yield* projections.findThread(member);
      if (thread === null || thread.deletedAt !== null) continue;
      if (thread.courseCreation !== "closed") {
        const isGone = yield* threads
          .dispatch({
            type: "thread.metadata.update",
            commandId: yield* commandId("close"),
            threadId: member,
            closeCourseCreation: true,
          })
          .pipe(
            Effect.as(false),
            // A chat deleted meanwhile needs no closing, and must not keep the others running.
            Effect.catch((cause) =>
              Effect.flatMap(projections.findThread(member), (now) =>
                now === null || now.deletedAt !== null ? Effect.succeed(true) : Effect.fail(cause),
              ),
            ),
          );
        if (isGone) continue;
      }
      yield* takeBackMessages(member);
    }
  });

  const isQuiet = (threadId: ThreadId) =>
    closeQueues(threadId).pipe(
      Effect.andThen(workingIn(threadId)),
      Effect.map((working) => working.length === 0),
    );

  const becomesQuiet = (threadId: ThreadId, limit: Duration.Input) =>
    isQuiet(threadId).pipe(
      Effect.repeat({
        until: (quiet: boolean) => quiet,
        schedule: Schedule.spaced(QUIET_CHECK_INTERVAL),
      }),
      Effect.timeoutOption(limit),
      Effect.map(Option.isSome),
    );

  const setAutoSettle = Effect.fnUntraced(function* (threadId: ThreadId, enabled: boolean) {
    const thread = yield* projections.findThread(threadId);
    if (thread === null || thread.deletedAt !== null) return;
    if ((thread.autoSettleDisabledAt == null) === enabled) return;
    yield* threads.dispatch({
      type: "thread.auto-settle.set",
      commandId: yield* commandId("auto-settle"),
      threadId,
      enabled,
    });
  });

  const setInUse: LearnChats["Service"]["setInUse"] = Effect.fn("LearnChats.setInUse")(
    function* (threadId, isInUse) {
      yield* setAutoSettle(threadId, !isInUse).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("learn could not change when a course's chat is settled", {
            threadId,
            isInUse,
            cause,
          }),
        ),
      );
    },
  );

  const forceStop = Effect.fnUntraced(function* (threadId: ThreadId) {
    for (const working of yield* workingIn(threadId)) {
      yield* threads
        .forceStopThread({ threadId: working })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("learn could not force a course's chat to stop", { working, cause }),
          ),
        );
    }
  });

  const closeNow = Effect.fn("LearnChats.closeNow")(
    function* (threadId: ThreadId) {
      yield* closeQueues(threadId);
      // Stop reaches the helpers and an automatic resume too. A deleted chat passes nothing on.
      const thread = yield* projections.findThread(threadId);
      const isGone = thread === null || thread.deletedAt !== null;
      for (const target of isGone ? yield* stoppableIn(threadId) : [threadId]) {
        yield* tryDispatch(
          {
            type: "thread.stop",
            commandId: yield* commandId("stop"),
            threadId: target,
            reason: "This course creation ended.",
          },
          target,
        );
      }
      let quiet = yield* becomesQuiet(threadId, STOP_WAIT);
      if (!quiet) {
        yield* forceStop(threadId);
        quiet = yield* becomesQuiet(threadId, FORCED_STOP_WAIT);
      }
      if (!quiet) {
        yield* Effect.logWarning("learn could not end everything in a course's chat", { threadId });
        return false;
      }
      if (isGone) return true;
      yield* setInUse(threadId, false);
      yield* tryDispatch(
        { type: "thread.settle", commandId: yield* commandId("settle"), threadId },
        threadId,
      );
      return true;
    },
    (effect, threadId) =>
      effect.pipe(
        // What cannot be read counts as working.
        Effect.catch((cause) =>
          Effect.as(Effect.logWarning("learn could not close a chat", { threadId, cause }), false),
        ),
      ),
  );

  // `onlyIfMissing` would give the second caller an interrupted fiber instead of the running one.
  const runClosing = yield* FiberMap.runtime(closings)<never>();
  const startClosing = (threadId: ThreadId) =>
    Effect.sync(() =>
      Option.getOrElse(FiberMap.getUnsafe(closings, threadId), () =>
        runClosing(threadId, closeNow(threadId)),
      ),
    );

  const hasSomethingToEnd = Effect.fnUntraced(function* (threadId: ThreadId) {
    for (const member of yield* familyOf(threadId)) {
      const thread = yield* projections.findThread(member);
      if (thread === null || thread.deletedAt !== null) continue;
      if (
        thread.courseCreation !== "closed" ||
        (member === threadId && thread.autoSettleDisabledAt != null) ||
        (yield* needsStop(thread, member))
      )
        return true;
    }
    return false;
  });

  return LearnChats.of({
    read,
    close: Effect.fn("LearnChats.close")(function* (threadId) {
      return yield* Fiber.join(yield* startClosing(threadId));
    }),
    closeInBackground: Effect.fn("LearnChats.closeInBackground")(function* (threadId) {
      yield* startClosing(threadId);
    }),
    finishClosing: Effect.fn("LearnChats.finishClosing")(function* (threadId) {
      const isNeeded = yield* hasSomethingToEnd(threadId).pipe(Effect.orElseSucceed(() => true));
      if (isNeeded) yield* startClosing(threadId);
    }),
    setInUse,
  });
});

export const layer = Layer.effect(LearnChats, make);
