import { CommandId, MessageId } from "@heurel/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@heurel/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type * as ProjectionStore from "./ProjectionStore.ts";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;
export const LEARN_AUTO_ARM_PREFIX = "learn-auto-arm:";

export interface LearnAutoArmRef {
  readonly requestId?: string | undefined;
  readonly learnAutoArm?: { readonly generation: number } | undefined;
}

export function makeLearnAutoArmCommandId(input: {
  readonly generation: number;
  readonly threadId: string;
  readonly runId: string;
}): CommandId {
  return CommandId.make(
    `${LEARN_AUTO_ARM_PREFIX}${input.generation}:${input.threadId}:${input.runId}`,
  );
}

/**
 * Extracts persisted automatic Learn recovery ownership. Prefers the structured `learnAutoArm`
 * field (which survives snooze-only updates and delivery requestId rotations), with a fallback
 * for legacy unversioned `learn-auto-arm:` commandIds. Returns `null` for explicit learner arms.
 */
export function readLearnAutoArm(
  recovery: LearnAutoArmRef | null | undefined,
): { readonly generation?: number | undefined } | null {
  if (recovery == null) return null;
  if (recovery.learnAutoArm !== undefined) {
    return { generation: recovery.learnAutoArm.generation };
  }
  if (
    typeof recovery.requestId === "string" &&
    recovery.requestId.startsWith(LEARN_AUTO_ARM_PREFIX)
  ) {
    return {};
  }
  return null;
}

/**
 * True when an automatic Learn chapter recovery arm was revoked by turning off automatic next
 * chapters (including across restarts via persisted `autoWriteNextChapterGeneration`), unless the
 * general auto-resume switch is on to keep it alive. Explicit learner arms have no `learnAutoArm`
 * ownership and are never revoked here.
 */
export function isRevokedLearnAutoArm(
  recovery: LearnAutoArmRef | null | undefined,
  settings: {
    readonly autoWriteNextChapter: boolean;
    readonly autoResumeLimitedThreads: boolean;
  },
  autoWriteState: {
    readonly enabled: boolean;
    readonly generation: number;
  },
): boolean {
  const arm = readLearnAutoArm(recovery);
  if (arm === null) return false;
  if (settings.autoResumeLimitedThreads) return false;
  if (!settings.autoWriteNextChapter || !autoWriteState.enabled) return true;
  if (arm.generation !== undefined) {
    return arm.generation < autoWriteState.generation;
  }
  return autoWriteState.generation > 0;
}

export function limitRecoveryCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  autoResume: boolean,
  nowMs: number,
  snooze = false,
): OrchestrationV2Command | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    !thread.usageLimitResetAt ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null
  )
    return null;
  const resetMs = Date.parse(thread.usageLimitResetAt);
  // An already-expired window reported with a fresh failure cannot start a retry loop.
  if (
    !Number.isFinite(resetMs) ||
    resetMs <=
      DateTime.toEpochMillis(
        thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt,
      )
  )
    return null;
  const identity = `${thread.id}:${thread.latestRunId}:${resetMs}`;
  const recovery = thread.limitRecovery;
  if (recovery?.runId !== thread.latestRunId || recovery.resetAt !== thread.usageLimitResetAt) {
    if (nowMs - resetMs > MAX_OVERDUE_ARM_MS) return null;
    // A per-thread resume of the run a refused continuation retries still applies.
    const refused =
      recovery?.autoResume === true && recovery.runId === thread.refusedContinuationOfRunId;
    const resumes = !thread.requiresExplicitResume && (refused || autoResume);
    if (!resumes && (!snooze || resetMs <= nowMs)) return null;
    return {
      type: "thread.metadata.update",
      commandId: CommandId.make(`limit-arm:${identity}`),
      threadId: thread.id,
      limitRecovery: {
        runId: thread.latestRunId,
        resetAt: thread.usageLimitResetAt,
        autoResume: resumes,
        snooze: snooze && resetMs > nowMs,
      },
    };
  }
  if (
    !recovery.autoResume ||
    resetMs > nowMs ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return null;
  const deliveryIdentity = `${identity}:${recovery.requestId ?? "legacy"}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-resume:${deliveryIdentity}`),
    messageId: MessageId.make(`limit-resume:${deliveryIdentity}`),
    threadId: thread.id,
    usageLimitContinuationOfRunId: thread.latestRunId,
    ...(recovery.requestId === undefined
      ? {}
      : { usageLimitRecoveryRequestId: recovery.requestId }),
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}
