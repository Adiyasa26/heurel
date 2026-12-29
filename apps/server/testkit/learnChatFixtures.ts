import type { ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type {
  OrchestrationV2Command,
  OrchestrationV2ProviderFailure,
  OrchestrationV2RunStatus,
} from "@heurel/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../src/orchestration-v2/ThreadManagementService.ts";

interface FakeRun {
  readonly id: string;
  readonly ordinal: number;
  status: OrchestrationV2RunStatus;
  providerInstanceId: string;
  queueHeld?: boolean;
  completedAt?: DateTime.Utc | undefined;
  failure?: Pick<OrchestrationV2ProviderFailure, "class" | "message" | "resetAt">;
}

interface FakeChat {
  readonly runs: Array<FakeRun>;
  readonly helpers: Array<string>;
  projectId: ProjectId | undefined;
  modelSelection: ModelSelection | undefined;
  pendingBackgroundTasks: Array<{ readonly id: string }>;
  pendingRuntimeRequest: { readonly id: string; readonly kind: string } | null;
  limitRecovery: {
    readonly runId: string;
    readonly resetAt: string;
    readonly autoResume: boolean;
    readonly snooze?: boolean | undefined;
    readonly learnAutoArm?: { readonly generation: number } | undefined;
    readonly requestId?: string | undefined;
  } | null;
  isDeleted: boolean;
  isClosed: boolean;
  isSettled: boolean;
  isAutoSettleOff: boolean;
  /** What it takes to end the running run; `never` stands for a process that cannot be killed. */
  stopsWith: "stop" | "force" | "never";
  /** Completed with the first stop, from which on closing waits by the clock alone. */
  stopAsked: Deferred.Deferred<void>;
}

/** Chats in memory, with only the calls that Learn makes to read and to end them. */
export const makeLearnChatFixtures = () => {
  const chats = new Map<string, FakeChat>();
  const commands: Array<OrchestrationV2Command["type"] | "force-stop"> = [];
  const at = DateTime.makeUnsafe("2026-12-27T00:00:00.000Z");

  const chat = (threadId: string) => {
    const found = chats.get(threadId);
    if (found === undefined) throw new Error(`No chat ${threadId}`);
    return found;
  };
  const startRun = (threadId: string, status: OrchestrationV2RunStatus = "running") => {
    const target = chat(threadId);
    const { runs } = target;
    runs.push({
      id: `${threadId}-run-${runs.length + 1}`,
      ordinal: runs.length + 1,
      providerInstanceId: target.modelSelection?.instanceId ?? "first",
      status,
    });
  };
  const add = (
    threadId: string,
    options: {
      readonly helperOf?: string;
      readonly projectId?: ProjectId;
      readonly modelSelection?: ModelSelection;
      readonly initialStatus?: OrchestrationV2RunStatus | null;
      readonly pendingBackgroundTasks?: ReadonlyArray<{ readonly id: string }>;
      readonly pendingRuntimeRequest?: { readonly id: string; readonly kind: string } | null;
    } = {},
  ) => {
    chats.set(threadId, {
      runs: [],
      helpers: [],
      projectId: options.projectId,
      modelSelection: options.modelSelection,
      pendingBackgroundTasks: [...(options.pendingBackgroundTasks ?? [])],
      pendingRuntimeRequest: options.pendingRuntimeRequest ?? null,
      limitRecovery: null,
      isDeleted: false,
      isClosed: false,
      isSettled: false,
      isAutoSettleOff: false,
      stopsWith: "stop",
      stopAsked: Deferred.makeUnsafe(),
    });
    if (options.helperOf !== undefined) chat(options.helperOf).helpers.push(threadId);
    if (options.initialStatus !== null) startRun(threadId, options.initialStatus ?? "running");
  };
  const endRun = (
    threadId: string,
    status: OrchestrationV2RunStatus,
    failure?: FakeRun["failure"],
  ) => {
    const run = chat(threadId).runs.findLast((item) => item.status !== "queued");
    if (run === undefined) throw new Error(`Nothing ran in ${threadId}`);
    run.status = status;
    if (failure !== undefined) run.failure = failure;
  };
  const isRunning = (run: FakeRun) => run.status === "running";
  const interrupt = (threadId: string) => {
    for (const run of chat(threadId).runs) if (isRunning(run)) run.status = "interrupted";
  };

  const dispatch = (command: OrchestrationV2Command) =>
    Effect.sync(() => {
      commands.push(command.type);
      if (!("threadId" in command)) return;
      const target = chat(command.threadId);
      switch (command.type) {
        case "queued-run.cancel": {
          const run = target.runs.find((item) => item.id === command.runId);
          if (run !== undefined) run.status = "cancelled";
          return;
        }
        case "thread.metadata.update":
          if (command.closeCourseCreation) target.isClosed = true;
          if (command.limitRecovery !== undefined) {
            if (command.limitRecovery === null) {
              target.limitRecovery = null;
            } else {
              const previousRecovery =
                target.limitRecovery?.runId === command.limitRecovery.runId &&
                target.limitRecovery?.resetAt === command.limitRecovery.resetAt
                  ? target.limitRecovery
                  : null;
              const learnAutoArm =
                command.limitRecovery.autoResume === undefined
                  ? previousRecovery?.learnAutoArm
                  : command.limitRecovery.learnAutoArm;
              const snooze = command.limitRecovery.snooze ?? previousRecovery?.snooze;
              target.limitRecovery = {
                runId: command.limitRecovery.runId,
                resetAt: command.limitRecovery.resetAt,
                autoResume:
                  command.limitRecovery.autoResume ?? previousRecovery?.autoResume ?? false,
                ...(snooze === undefined ? {} : { snooze }),
                ...(learnAutoArm === undefined ? {} : { learnAutoArm }),
                requestId: command.commandId,
              };
            }
          }
          return;
        case "thread.stop":
          for (const id of [command.threadId, ...target.helpers]) {
            if (chat(id).stopsWith === "stop") interrupt(id);
          }
          Deferred.doneUnsafe(target.stopAsked, Effect.void);
          return;
        case "thread.auto-settle.set":
          target.isAutoSettleOff = !command.enabled;
          return;
        case "thread.settle":
          target.isSettled = true;
          return;
        default:
          throw new Error(`Learn sent ${command.type}`);
      }
    });

  const threads = Layer.succeed(ThreadManagementService.ThreadManagementService, {
    dispatch,
    forceStopThread: ({ threadId }: { readonly threadId: ThreadId }) =>
      Effect.sync(() => {
        commands.push("force-stop");
        if (chat(threadId).stopsWith !== "never") interrupt(threadId);
      }),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"]);

  const projections = Layer.succeed(ProjectionStore.ProjectionStoreV2, {
    findThread: (threadId: ThreadId) =>
      Effect.sync(() => {
        const found = chats.get(threadId);
        if (found === undefined) return null;
        return {
          id: threadId,
          projectId: found.projectId,
          modelSelection: found.modelSelection,
          archivedAt: null,
          settledOverride: null,
          deletedAt: found.isDeleted ? at : null,
          courseCreation: found.isClosed ? "closed" : "open",
          autoSettleDisabledAt: found.isAutoSettleOff ? at : null,
          limitRecovery: found.limitRecovery,
        };
      }),
    getThreadShell: (threadId: ThreadId) =>
      Effect.sync(() => {
        const found = chats.get(threadId);
        return found === undefined
          ? null
          : {
              id: threadId,
              projectId: found.projectId,
              worktreePath: null,
              pendingBackgroundTasks: found.pendingBackgroundTasks,
              pendingRuntimeRequest: found.pendingRuntimeRequest,
            };
      }),
    getLimitRecoveryCandidates: (options: {
      readonly now: DateTime.Utc;
      readonly activeLimitsOnly?: boolean;
    }) =>
      Effect.sync(() => {
        const nowMs = DateTime.toEpochMillis(options.now);
        const rows: Array<{
          readonly id: string;
          readonly providerInstanceId: string;
          readonly status: "failed";
          readonly lastErrorClass: "usage_limit";
          readonly usageLimitResetAt: string | null;
          readonly latestRunModel: string;
          readonly latestRunCompletedAt: DateTime.Utc | null;
          readonly latestRunRequestedAt: DateTime.Utc;
          readonly updatedAt: DateTime.Utc;
        }> = [];
        for (const [id, found] of chats.entries()) {
          if (found.isDeleted) continue;
          const last = found.runs.findLast((item) => item.status !== "queued");
          if (
            last === undefined ||
            last.status !== "failed" ||
            last.failure?.class !== "usage_limit"
          ) {
            continue;
          }
          const resetAt = last.failure.resetAt ?? null;
          if (
            options.activeLimitsOnly &&
            resetAt !== null &&
            Number.isFinite(Date.parse(resetAt)) &&
            Date.parse(resetAt) <= nowMs
          ) {
            continue;
          }
          const completedAt = last.completedAt ?? at;
          rows.push({
            id,
            providerInstanceId: found.modelSelection?.instanceId ?? last.providerInstanceId,
            status: "failed",
            lastErrorClass: "usage_limit",
            usageLimitResetAt: resetAt,
            latestRunModel: found.modelSelection?.model ?? "test",
            latestRunCompletedAt: completedAt,
            latestRunRequestedAt: completedAt,
            updatedAt: completedAt,
          });
        }
        return rows;
      }),
    listAppOwnedChildThreadIds: (threadId: ThreadId) =>
      Effect.sync(() => chats.get(threadId)?.helpers ?? []),
    getThreadRecords: (threadId: ThreadId, fields: readonly string[]) =>
      !chats.has(threadId) && fields.includes("runs")
        ? Effect.fail(new ProjectionStore.ProjectionStoreThreadNotFoundError({ threadId }))
        : Effect.sync(() => {
            const runs = (chats.get(threadId)?.runs ?? []).map((run) => ({
              ...run,
              modelSelection: { instanceId: run.providerInstanceId, model: "test" },
              rootNodeId: `${run.id}-root`,
              requestedAt: at,
              startedAt: run.status === "queued" ? null : at,
              completedAt: isRunning(run) || run.status === "queued" ? null : at,
            }));
            const turnItems = runs.flatMap((run) =>
              run.failure === undefined
                ? []
                : [
                    {
                      type: "error",
                      status: "failed",
                      id: `${run.id}-error`,
                      runId: run.id,
                      nodeId: run.rootNodeId,
                      ordinal: 1,
                      updatedAt: at,
                      failure: run.failure,
                    },
                  ],
            );
            return { messages: [], runs, turnItems, providerSessions: [] };
          }),
    getShellSnapshot: (input?: { readonly projectId?: ProjectId }) =>
      Effect.sync(() => {
        const threads = [...chats.entries()]
          .filter(
            ([, value]) =>
              !value.isDeleted &&
              (input?.projectId === undefined || value.projectId === input.projectId),
          )
          .map(([id]) => ({ id }));
        return { threads, archivedThreads: [] };
      }),
  } as unknown as ProjectionStore.ProjectionStoreV2["Service"]);

  return { add, chat, commands, endRun, startRun, layer: Layer.merge(threads, projections) };
};
