import { CommandId, MessageId } from "@heurel/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@heurel/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type * as ProjectionStore from "./ProjectionStore.ts";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;
export const LEARN_AUTO_ARM_PREFIX = "learn-auto-arm:";

export interface LearnAutoArmIdentity {
  readonly bootId?: string | undefined;
  readonly generation?: number | undefined;
}

export function makeLearnAutoArmCommandId(input: {
  readonly bootId: string;
  readonly generation: number;
  readonly threadId: string;
  readonly runId: string;
}): CommandId {
  return CommandId.make(
    `${LEARN_AUTO_ARM_PREFIX}v2:${input.bootId}:${input.generation}:${input.threadId}:${input.runId}`,
  );
}

export function parseLearnAutoArmRequestId(
  requestId: string | undefined,
): LearnAutoArmIdentity | null {
  if (typeof requestId !== "string" || !requestId.startsWith(LEARN_AUTO_ARM_PREFIX)) {
    return null;
  }
  const rest = requestId.slice(LEARN_AUTO_ARM_PREFIX.length);
  if (rest.startsWith("v2:")) {
    const parts = rest.split(":");
    const bootId = parts[1];
    const generation = Number(parts[2]);
    if (bootId && Number.isInteger(generation) && generation >= 0) {
      return { bootId, generation };
    }
  }
  // Older/unversioned `learn-auto-arm:...` record from before v2 tagging.
  return {};
}

/**
 * True when an automatic Learn chapter recovery arm was revoked by turning off automatic next
 * chapters (and general auto-resume is not on to keep it alive). Explicit learner arms do not
 * carry `LEARN_AUTO_ARM_PREFIX` and are never revoked here.
 */
export function isRevokedLearnAutoArm(
  requestId: string | undefined,
  settings: {
    readonly autoWriteNextChapter: boolean;
    readonly autoResumeLimitedThreads: boolean;
  },
  autoWriteState: {
    readonly enabled: boolean;
    readonly generation: number;
    readonly bootId: string;
  },
): boolean {
  const parsed = parseLearnAutoArmRequestId(requestId);
  if (parsed === null) return false;
  if (settings.autoResumeLimitedThreads) return false;
  if (!settings.autoWriteNextChapter || !autoWriteState.enabled) return true;
  if (
    parsed.bootId !== undefined &&
    parsed.bootId === autoWriteState.bootId &&
    parsed.generation !== undefined &&
    parsed.generation < autoWriteState.generation
  ) {
    return true;
  }
  return false;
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
