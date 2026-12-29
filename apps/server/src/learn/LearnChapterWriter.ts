import { CommandId, ProjectId, type RunId, ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnAutoWriteWaiting,
  LearnChapterWriting,
  LearnCourseAutoWriteEntry,
  LearnCourseWritingEntry,
  LearnStopChapterInput,
  LearnStopChapterResult,
  LearnSubscribeWritingInput,
  LearnWriteNextChapterInput,
  LearnWriteNextChapterResult,
  LearnWritingStreamEvent,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { OrchestrationV2Run } from "@heurel/contracts/orchestrationV2";
import { DEFAULT_RUNTIME_MODE } from "@heurel/contracts/providerPolicy";
import type { ServerSettings as ServerSettingsValue } from "@heurel/contracts/settings";
import { usageProbeTime, usageReports } from "@heurel/provider-core/server/usageLimits";
import { formatComposerContextReference } from "@heurel/shared/composerContextReferences";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import {
  learnAutoWritePlan,
  learnStagedLearnerEvidence,
  learnStagedProgress,
  learnStagedStageKey,
} from "@heurel/shared/learnAuthoring";
import { buildStagedCourseTurn } from "@heurel/shared/learnPlanning";
import { LEARN_PROFILE_GENERATION_MAX_CHARS } from "@heurel/shared/learnProfile";
import { latestRootProviderFailure } from "@heurel/shared/orchestrationV2ThreadError";
import { resolveProjectSettings } from "@heurel/shared/projectSettings";
import {
  exhaustedUsageWindow,
  usageReportConfirmsModelCapacity,
  usageWindowAppliesToModel,
} from "@heurel/shared/usageLimits";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  isRevokedLearnAutoArm,
  makeLearnAutoArmCommandId,
  MAX_OVERDUE_ARM_MS,
  readLearnAutoArm,
} from "../orchestration-v2/usageLimitRecovery.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as DueHint from "../scheduling/DueHint.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as LearnChats from "./LearnChats.ts";
import {
  findLearnCourseProjectId,
  hasLiveRunOnThreads,
  isLearnCourseWriting,
} from "./learnCourseRuns.ts";
import {
  LearnChapterWriteConflictError,
  type LearnError,
  LearnOtherCourseError,
  LearnResultsIssueError,
  LearnStorageError,
} from "./LearnErrors.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import * as LearnMapIds from "./LearnMapIds.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";
import { defaultLearnAgentSelection, isUsableLearnModelSelection } from "./learnTutorSelection.ts";

type LearnWritingChange = Exclude<LearnWritingStreamEvent, { readonly _tag: "Snapshot" }>;

const MESSAGE_MAX_CHARS = 1_000;
const TITLE_MAX_CHARS = 200;
const AUTO_WRITE_DEBOUNCE_MS = 5_000;

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

const sameAutoWriteStatus = (
  a: LearnAutoWriteWaiting | undefined,
  b: LearnAutoWriteWaiting,
): boolean => {
  if (a === undefined) return false;
  if (typeof a === "string" || typeof b === "string") return a === b;
  return a.limitUntil === b.limitUntil;
};

interface PendingAutoCheck {
  readonly courseUid: string;
  readonly workspaceRoot: string;
  readonly dueAtMs: number;
  readonly epoch: number;
  readonly lifecycleEpoch: number;
  readonly resultRev: number;
}

interface WaitingAutoWriteRecord {
  readonly courseUid: string;
  readonly workspaceRoot: string;
  readonly autoWrite: LearnAutoWriteWaiting;
  readonly retryAtMs: number | null;
  readonly fromChatLimit?: boolean | undefined;
  readonly epoch: number;
  readonly lifecycleEpoch: number;
  readonly resultRev: number;
}

/** True while a chapter write is still open (working or paused) and has not ended or moved. */
export const isLearnChapterWritingOpen = (
  writing: LearnChapterWriting | undefined,
): writing is LearnChapterWriting =>
  writing !== undefined &&
  writing.ended === undefined &&
  writing.closedAt === undefined &&
  writing.moved !== true;

/** Visible to clients: moved courses hide the line while their old chat finishes closing. */
export const visibleLearnChapterWriting = (
  writing: LearnChapterWriting | undefined,
): LearnChapterWriting | undefined => (writing?.moved === true ? undefined : writing);

const toWritingEntry = (
  entry: LearnRegistryRepository.LearnRegistryEntry,
): LearnCourseWritingEntry | undefined => {
  const writing = visibleLearnChapterWriting(entry.writing);
  return writing === undefined
    ? undefined
    : { courseUid: entry.courseUid, workspaceRoot: entry.workspaceRoot, writing };
};

export interface MovedCourseWriter {
  readonly courseUid: string;
  readonly oldWorkspaceRoot: string;
  readonly threadId: ThreadId;
}

/**
 * Server-owned staged chapter writer: tracks who is writing a course's next chapter in the course
 * registry, serializes starts and renames per course, and follows each writer's chat across pauses,
 * stops, moves, and restarts.
 */
export class LearnChapterWriter extends Context.Service<
  LearnChapterWriter,
  {
    readonly stream: (input?: LearnSubscribeWritingInput) => Stream.Stream<LearnWritingStreamEvent>;
    /** Per-course lock shared with `LearnLibraryService.renameCourse` so rename and start serialize. */
    readonly withCourseLock: (
      courseUid: string,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly start: (
      input: LearnWriteNextChapterInput,
      options?: { readonly startedBy?: "learner" | "heurel" | undefined },
    ) => Effect.Effect<LearnWriteNextChapterResult, LearnError>;
    readonly stop: (
      input: LearnStopChapterInput,
    ) => Effect.Effect<LearnStopChapterResult, LearnError>;
    readonly follow: (threadId: ThreadId) => Effect.Effect<void, LearnError>;
    readonly reconcileOnStart: Effect.Effect<void, LearnError>;
    /** Slugs of the chapter `threadId` is writing, for passing to post-turn course saves. */
    readonly chapterForThread: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<string> | undefined>;
    /** Closes a moved course's old chat outside `registry.modify`, then removes its record. */
    readonly finishMovedCourse: (moved: MovedCourseWriter) => Effect.Effect<void>;
    /** Closes any open chapter writer when a course is archived. */
    readonly closeForArchive: (courseUid: string) => Effect.Effect<void, LearnError>;
    /** Closes any open chapter writer while the caller already holds `withCourseLock(courseUid)`. */
    readonly closeForArchiveLocked: (courseUid: string) => Effect.Effect<void, LearnError>;
    /** Runs `effect` under an interrupt-safe deletion guard that drains `withCourseLock` and clears pending automatic work. */
    readonly withDeleteGuard: (
      courseUid: string,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Marks any open chapter writer closed before `deleteCourse` waits for its chat to stop. */
    readonly markClosedForDelete: (courseUid: string) => Effect.Effect<void, LearnError>;
    /** Publishes `Removed` after a course is deleted from the registry. */
    readonly notifyCourseRemoved: (courseUid: string, workspaceRoot: string) => Effect.Effect<void>;
    /** Runs one pass of the debounced / waiting automatic next-chapter scheduler. */
    readonly sweepAutoWrite: Effect.Effect<void>;
    /** Wakes any course waiting on tutor availability or another automatic chapter. */
    readonly notifyAutoWriteChanged: Effect.Effect<void>;
    /** Wakes any course waiting on a provider usage limit after fresh usage numbers arrive. */
    readonly notifyProviderUsageChanged: Effect.Effect<void>;
    /** True while `threadId` is an unlaunched provisional reservation hidden from snapshots and library reads. */
    readonly isProvisionalThread: (threadId: ThreadId) => boolean;
  }
>()("heurel/learn/LearnChapterWriter") {}

const make = Effect.gen(function* () {
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const chats = yield* LearnChats.LearnChats;
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const learnProfile = yield* LearnProfileService.LearnProfileService;
  const history = yield* LearnGitHistory.LearnGitHistory;
  const mapIds = yield* LearnMapIds.LearnMapIds;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = Option.getOrUndefined(
    yield* Effect.serviceOption(Orchestrator.OrchestratorV2),
  );
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const courseLocks = yield* KeyedLock.make<string>();
  const autoWriteGate = yield* Semaphore.make(1);
  const autoWriteSettingsLock = yield* Semaphore.make(1);
  const autoWriteDue = DueHint.make();
  const changes = yield* PubSub.unbounded<LearnWritingChange>();
  const background = yield* FiberSet.make<void, never>();
  const pendingAutoChecks = new Map<string, PendingAutoCheck>();
  const pendingSaveWaiters = new Map<string, { workspaceRoot: string; resultRev: number }>();
  const waitingAutoWrite = new Map<string, WaitingAutoWriteRecord>();
  const courseLifecycleEpoch = new Map<string, number>();
  const courseResultRev = new Map<string, number>();
  const deletingCourseCount = new Map<string, number>();
  /**
   * Automatic authoring thread families (`startedBy === "heurel"`) that may still have active
   * work in their parent or helper chats. Retained across Stop, natural completion, failure,
   * move, archive, and record removal until the specific authoring family is confirmed quiet
   * (Case #30, R7 H3/M2).
   */
  const trackedAutoThreads = new Map<ThreadId, string>();
  let activeSweeps = 0;
  let sweepChangeVersion = 0;
  let checkedChatLimitVersion = 0;
  let providerUsageVersion = 0;
  let checkedProviderUsageVersion = 0;
  const getCourseLifecycleEpoch = (courseUid: string) => courseLifecycleEpoch.get(courseUid) ?? 0;
  const bumpCourseLifecycleEpoch = (courseUid: string) => {
    courseLifecycleEpoch.set(courseUid, getCourseLifecycleEpoch(courseUid) + 1);
  };
  const syncCourseResultRev = (courseUid: string, committedRevision: number) => {
    const next = Math.max(
      courseResultRev.get(courseUid) ?? 0,
      learn.currentResultRevision(courseUid),
      committedRevision,
    );
    courseResultRev.set(courseUid, next);
    return next;
  };
  const currentCourseResultRev = (courseUid: string) =>
    Math.max(courseResultRev.get(courseUid) ?? 0, learn.currentResultRevision(courseUid));
  const isDeletingCourse = (courseUid: string) => (deletingCourseCount.get(courseUid) ?? 0) > 0;
  const hasSupersededResultRev = (courseUid: string, resultRev: number) =>
    currentCourseResultRev(courseUid) > resultRev;
  // Retains recent writer thread -> chapter slugs in memory after `entry.writing` clears so
  // replayed or racing `run.updated(completed)` events still pass `chapterSlugs` to Git saves.
  const recentThreadChapters = new Map<ThreadId, ReadonlyArray<string>>();
  const rememberThreadChapter = (threadId: ThreadId, slugs: ReadonlyArray<string>) => {
    recentThreadChapters.delete(threadId);
    recentThreadChapters.set(threadId, [...slugs]);
    if (recentThreadChapters.size > 500) {
      const oldest = recentThreadChapters.keys().next().value;
      if (oldest !== undefined) recentThreadChapters.delete(oldest);
    }
  };
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const uuid = random.uuidV4().pipe(Effect.orDie);

  const withCourseLock: LearnChapterWriter["Service"]["withCourseLock"] = (courseUid) => (effect) =>
    courseLocks.withLock(courseUid, effect);

  const toVisibleWritingEntry = (
    entry: LearnRegistryRepository.LearnRegistryEntry,
  ): LearnCourseWritingEntry | undefined => {
    if (entry.writing !== undefined && registry.isProvisionalThread(entry.writing.threadId)) {
      return undefined;
    }
    return toWritingEntry(entry);
  };

  const publishUpsert = (entry: LearnRegistryRepository.LearnRegistryEntry) => {
    const visible = toVisibleWritingEntry(entry);
    return visible === undefined
      ? PubSub.publish(changes, {
          _tag: "Removed",
          courseUid: entry.courseUid,
          workspaceRoot: entry.workspaceRoot,
        })
      : PubSub.publish(changes, { _tag: "Upsert", course: visible });
  };

  const publishRemoved = (courseUid: string, workspaceRoot: string) =>
    PubSub.publish(changes, { _tag: "Removed", courseUid, workspaceRoot });

  const clearWaitingAutoWriteIfRev = Effect.fn("LearnChapterWriter.clearWaitingAutoWriteIfRev")(
    function* (courseUid: string, resultRev: number) {
      const previous = waitingAutoWrite.get(courseUid);
      if (previous === undefined || previous.resultRev !== resultRev) return;
      waitingAutoWrite.delete(courseUid);
      yield* PubSub.publish(changes, {
        _tag: "AutoWriteRemoved",
        courseUid: previous.courseUid,
        workspaceRoot: previous.workspaceRoot,
      });
    },
  );

  const setWaitingAutoWrite = Effect.fn("LearnChapterWriter.setWaitingAutoWrite")(function* (
    entry: WaitingAutoWriteRecord,
  ) {
    const state = serverSettings.readAutoWriteState();
    if (
      !state.enabled ||
      entry.epoch !== state.generation ||
      entry.lifecycleEpoch !== getCourseLifecycleEpoch(entry.courseUid) ||
      isDeletingCourse(entry.courseUid) ||
      hasSupersededResultRev(entry.courseUid, entry.resultRev)
    ) {
      yield* clearWaitingAutoWriteIfRev(entry.courseUid, entry.resultRev);
      return;
    }
    const previous = waitingAutoWrite.get(entry.courseUid);
    waitingAutoWrite.set(entry.courseUid, entry);
    const movedWorkspace =
      previous !== undefined &&
      LearnRegistryRepository.learnRegistryPathKey(previous.workspaceRoot) !==
        LearnRegistryRepository.learnRegistryPathKey(entry.workspaceRoot);
    if (
      previous !== undefined &&
      !movedWorkspace &&
      sameAutoWriteStatus(previous.autoWrite, entry.autoWrite)
    ) {
      return;
    }
    if (movedWorkspace && previous !== undefined) {
      yield* PubSub.publish(changes, {
        _tag: "AutoWriteRemoved",
        courseUid: previous.courseUid,
        workspaceRoot: previous.workspaceRoot,
      });
    }
    const wire: LearnCourseAutoWriteEntry = {
      courseUid: entry.courseUid,
      workspaceRoot: entry.workspaceRoot,
      autoWrite: entry.autoWrite,
    };
    yield* PubSub.publish(changes, { _tag: "AutoWriteUpsert", course: wire });
  });

  const clearWaitingAutoWrite = Effect.fn("LearnChapterWriter.clearWaitingAutoWrite")(function* (
    courseUid: string,
  ) {
    const previous = waitingAutoWrite.get(courseUid);
    if (previous === undefined) return;
    waitingAutoWrite.delete(courseUid);
    yield* PubSub.publish(changes, {
      _tag: "AutoWriteRemoved",
      courseUid: previous.courseUid,
      workspaceRoot: previous.workspaceRoot,
    });
  });

  const notifyAutoWriteChanged: LearnChapterWriter["Service"]["notifyAutoWriteChanged"] =
    Effect.gen(function* () {
      sweepChangeVersion += 1;
      if (activeSweeps === 0 && waitingAutoWrite.size === 0 && pendingAutoChecks.size === 0) return;
      yield* autoWriteDue.invalidate;
    });

  const notifyProviderUsageChanged: LearnChapterWriter["Service"]["notifyProviderUsageChanged"] =
    Effect.gen(function* () {
      providerUsageVersion += 1;
      sweepChangeVersion += 1;
      if (activeSweeps === 0 && waitingAutoWrite.size === 0 && pendingAutoChecks.size === 0) return;
      yield* autoWriteDue.invalidate;
    });

  const exists = (target: string) =>
    fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false));

  const clearWritingInRegistry = Effect.fnUntraced(function* (
    courseUid: string,
    predicate: (entry: LearnRegistryRepository.LearnRegistryEntry) => boolean,
    removeThreadId?: ThreadId,
    options?: {
      readonly suppressAutoStage?: string | undefined;
      readonly clearSuppressedAutoStage?: boolean | undefined;
      readonly retainActiveAutoThreadId?: ThreadId | undefined;
    },
  ) {
    const at = yield* nowIso;
    const cleared = yield* registry.modify((entries) => {
      const found = entries.find((item) => item.courseUid === courseUid);
      if (found === undefined || !predicate(found)) {
        return Effect.succeed({ next: entries, result: undefined });
      }
      const {
        writing: removedWriting,
        activeAutoThreadId: _clearedActiveAuto,
        suppressedAutoStage: existingSuppressed,
        ...rest
      } = found;
      if (removedWriting !== undefined) {
        rememberThreadChapter(removedWriting.threadId, removedWriting.slugs);
      }
      const nextSuppressedAutoStage =
        options?.suppressAutoStage !== undefined
          ? options.suppressAutoStage
          : options?.clearSuppressedAutoStage === true
            ? undefined
            : existingSuppressed;
      const updated: LearnRegistryRepository.LearnRegistryEntry = {
        ...rest,
        ...(removeThreadId === undefined
          ? {}
          : {
              authoringThreadIds: found.authoringThreadIds.filter((id) => id !== removeThreadId),
            }),
        ...(options?.retainActiveAutoThreadId === undefined
          ? {}
          : { activeAutoThreadId: options.retainActiveAutoThreadId }),
        ...(nextSuppressedAutoStage === undefined
          ? {}
          : { suppressedAutoStage: nextSuppressedAutoStage }),
        updatedAt: at,
      };
      return Effect.succeed({
        next: entries.map((item) => (item === found ? updated : item)),
        result: { updated, hadAutoWriter: removedWriting?.startedBy === "heurel" },
      });
    });
    if (cleared !== undefined) {
      yield* publishRemoved(cleared.updated.courseUid, cleared.updated.workspaceRoot);
      if (cleared.hadAutoWriter) yield* notifyAutoWriteChanged;
    }
    return cleared?.updated;
  });

  const clearActiveAutoThreadInRegistry = Effect.fnUntraced(function* (
    courseUid: string,
    threadId: ThreadId,
  ) {
    const at = yield* nowIso;
    yield* registry
      .modify((entries) => {
        const found = entries.find((item) => item.courseUid === courseUid);
        if (found === undefined || found.activeAutoThreadId !== threadId) {
          return Effect.succeed({ next: entries, result: undefined });
        }
        const { activeAutoThreadId: _cleared, ...rest } = found;
        const updated: LearnRegistryRepository.LearnRegistryEntry = {
          ...rest,
          updatedAt: at,
        };
        return Effect.succeed({
          next: entries.map((item) => (item === found ? updated : item)),
          result: updated,
        });
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn chapter writer could not clear quiet activeAutoThreadId", {
            courseUid,
            threadId,
            cause,
          }),
        ),
      );
  });

  /**
   * True while the specific automatic authoring thread family (parent or any app-owned helper
   * child) still has live runs, queued messages, or background tasks. Scoped strictly to
   * `[threadId]`'s family so unrelated manual tutors in the same project never block another
   * course (R7 H3/M2).
   */
  const isAutoFamilyBusy = Effect.fnUntraced(function* (threadId: ThreadId) {
    const chat = yield* chats
      .read(threadId)
      .pipe(Effect.orElseSucceed(() => ({ _tag: "Working" as const })));
    if (chat._tag === "Working" || chat._tag === "Waiting") return true;
    return yield* hasLiveRunOnThreads([threadId], { includeChildren: true }).pipe(
      Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
      Effect.orElseSucceed(() => true),
    );
  });

  const closeWriterChatInBackground = Effect.fnUntraced(function* (
    courseUid: string,
    threadId: ThreadId,
    startedBy: LearnChapterWriting["startedBy"] | undefined,
  ) {
    if (startedBy !== "heurel") {
      yield* chats.closeInBackground(threadId);
      return;
    }
    trackedAutoThreads.set(threadId, courseUid);
    yield* FiberSet.run(
      background,
      Effect.gen(function* () {
        const quiet = yield* chats.close(threadId);
        if (quiet && !(yield* isAutoFamilyBusy(threadId))) {
          trackedAutoThreads.delete(threadId);
          yield* notifyAutoWriteChanged;
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn automatic chapter writer close-in-background failed", {
            courseUid,
            threadId,
            cause,
          }),
        ),
      ),
      { startImmediately: true },
    );
  });

  /**
   * True while another course has an open automatic writer OR an automatic authoring thread family
   * (parent or helper) that is still running or closing — even after Stop timeout, natural end,
   * failure, move, or record removal (Case #30, R7 H3/M2).
   */
  const hasOtherAutoWriterRunning = Effect.fnUntraced(function* (excludeCourseUid: string) {
    const entries = yield* registry.list;
    const checkedThreads = new Set<ThreadId>();
    for (const item of entries) {
      if (item.courseUid === excludeCourseUid) continue;
      const otherWriting = item.writing;
      if (
        otherWriting?.startedBy === "heurel" &&
        !registry.isProvisionalThread(otherWriting.threadId)
      ) {
        const otherThreadId = otherWriting.threadId;
        checkedThreads.add(otherThreadId);
        if (isLearnChapterWritingOpen(otherWriting)) {
          trackedAutoThreads.set(otherThreadId, item.courseUid);
          return true;
        }
        if (yield* isAutoFamilyBusy(otherThreadId)) {
          trackedAutoThreads.set(otherThreadId, item.courseUid);
          return true;
        }
        trackedAutoThreads.delete(otherThreadId);
      }
      const persistedAutoThreadId = item.activeAutoThreadId;
      if (persistedAutoThreadId !== undefined && !checkedThreads.has(persistedAutoThreadId)) {
        checkedThreads.add(persistedAutoThreadId);
        if (yield* isAutoFamilyBusy(persistedAutoThreadId)) {
          trackedAutoThreads.set(persistedAutoThreadId, item.courseUid);
          return true;
        }
        trackedAutoThreads.delete(persistedAutoThreadId);
        yield* clearActiveAutoThreadInRegistry(item.courseUid, persistedAutoThreadId);
      }
    }
    for (const [otherThreadId, ownerUid] of trackedAutoThreads.entries()) {
      if (ownerUid === excludeCourseUid || checkedThreads.has(otherThreadId)) continue;
      if (yield* isAutoFamilyBusy(otherThreadId)) return true;
      trackedAutoThreads.delete(otherThreadId);
      yield* clearActiveAutoThreadInRegistry(ownerUid, otherThreadId);
    }
    return false;
  });

  const updateWritingInRegistry = Effect.fnUntraced(function* (
    courseUid: string,
    updater: (
      entry: LearnRegistryRepository.LearnRegistryEntry,
      at: string,
    ) => LearnChapterWriting | undefined,
  ) {
    const at = yield* nowIso;
    const updated = yield* registry.modify((entries) => {
      const found = entries.find((item) => item.courseUid === courseUid);
      if (found === undefined) return Effect.succeed({ next: entries, result: undefined });
      const nextWriting = updater(found, at);
      if (nextWriting === found.writing) {
        return Effect.succeed({ next: entries, result: undefined });
      }
      const { writing: _old, ...rest } = found;
      const nextEntry: LearnRegistryRepository.LearnRegistryEntry = {
        ...rest,
        ...(nextWriting === undefined ? {} : { writing: nextWriting }),
        updatedAt: at,
      };
      return Effect.succeed({
        next: entries.map((item) => (item === found ? nextEntry : item)),
        result: {
          updated: nextEntry,
          // Only wake waiting courses immediately when the writer ended on its own (not while
          // closing asynchronously — `closeWriterChatInBackground` wakes them once quiet).
          autoWriterStopped:
            found.writing?.startedBy === "heurel" &&
            isLearnChapterWritingOpen(found.writing) &&
            nextWriting?.closedAt === undefined &&
            !isLearnChapterWritingOpen(nextEntry.writing),
        },
      });
    });
    if (updated !== undefined) {
      yield* publishUpsert(updated.updated);
      if (updated.autoWriterStopped) yield* notifyAutoWriteChanged;
    }
    return updated?.updated;
  });

  /** True when every slug of the stage exists in the readable course and is written & valid. */
  const areStageSlugsReady = Effect.fnUntraced(function* (
    workspaceRoot: string,
    courseUid: string,
    slugs: ReadonlyArray<string>,
  ) {
    const tree = yield* learn
      .getTree({ workspaceRoot, showsResultsIssue: true })
      .pipe(Effect.option);
    if (Option.isNone(tree)) return false;
    if (tree.value.courseUid !== undefined && tree.value.courseUid !== courseUid) return false;
    const bySlug = new Map(tree.value.nodes.map((node) => [node.slug, node]));
    return slugs.every((slug) => {
      const node = bySlug.get(slug);
      return (
        node !== undefined && node.readiness !== "planned" && node.readiness !== "needs-repair"
      );
    });
  });

  const readRunFailure = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
    const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
      turnItemRunId: run.id,
      turnItemTypes: ["error"],
    });
    return latestRootProviderFailure(run, turnItems);
  });

  const finishMovedCourse: LearnChapterWriter["Service"]["finishMovedCourse"] = Effect.fn(
    "LearnChapterWriter.finishMovedCourse",
  )(function* (moved) {
    yield* publishRemoved(moved.courseUid, moved.oldWorkspaceRoot);
    const currentEntry = (yield* registry.list).find((item) => item.courseUid === moved.courseUid);
    const isAuto = currentEntry?.writing?.startedBy === "heurel";
    if (isAuto) {
      trackedAutoThreads.set(moved.threadId, moved.courseUid);
    }
    yield* FiberSet.run(
      background,
      Effect.gen(function* () {
        const quiet = yield* chats.close(moved.threadId);
        if (!quiet) return;
        if (!(yield* isAutoFamilyBusy(moved.threadId))) {
          trackedAutoThreads.delete(moved.threadId);
        }
        yield* withCourseLock(moved.courseUid)(
          Effect.gen(function* () {
            const latest = (yield* registry.list).find(
              (item) => item.courseUid === moved.courseUid,
            );
            const writing = latest?.writing;
            if (
              latest === undefined ||
              writing === undefined ||
              writing.threadId !== moved.threadId ||
              writing.moved !== true
            ) {
              return;
            }
            // Persist retry suppression atomically when moving an unfinished writer of either origin (§7 precondition 4, R11 M4).
            const ready = yield* areStageSlugsReady(
              latest.workspaceRoot,
              latest.courseUid,
              writing.slugs,
            );
            const retainActiveAutoThreadId =
              writing.startedBy === "heurel" && (yield* isAutoFamilyBusy(moved.threadId))
                ? moved.threadId
                : undefined;
            yield* clearWritingInRegistry(
              moved.courseUid,
              (entry) => entry.writing?.threadId === moved.threadId && entry.writing.moved === true,
              undefined,
              {
                ...(ready
                  ? { clearSuppressedAutoStage: true }
                  : { suppressAutoStage: writing.stage }),
                ...(retainActiveAutoThreadId === undefined ? {} : { retainActiveAutoThreadId }),
              },
            );
          }),
        );
        if (isAuto) yield* notifyAutoWriteChanged;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("learn chapter writer could not finish closing a moved course chat", {
            courseUid: moved.courseUid,
            threadId: moved.threadId,
            cause,
          }),
        ),
      ),
      { startImmediately: true },
    );
  });

  const isAutoSnoozeOnlyRecovery = (
    recovery:
      | {
          readonly runId: string;
          readonly resetAt: string;
          readonly autoResume: boolean;
          readonly snooze?: boolean | undefined;
          readonly requestId?: string | undefined;
        }
      | null
      | undefined,
    runId: string,
    resetAt: string,
  ): boolean =>
    recovery != null &&
    recovery.runId === runId &&
    recovery.resetAt === resetAt &&
    recovery.autoResume === false &&
    recovery.snooze === true &&
    typeof recovery.requestId === "string" &&
    recovery.requestId.startsWith("limit-arm:");

  const maybeAutoArmPausedChapter = Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    resetAt: string | null,
  ) {
    const settings = Option.getOrUndefined(yield* serverSettings.getSettings.pipe(Effect.option));
    if (settings?.autoWriteNextChapter !== true || resetAt === null) return;
    const resetMs = Date.parse(resetAt);
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const runEndedMs = DateTime.toEpochMillis(run.completedAt ?? run.requestedAt);
    if (!Number.isFinite(resetMs) || resetMs <= runEndedMs) return;
    if (nowMs - resetMs > MAX_OVERDUE_ARM_MS) return;
    const thread = yield* projections.findThread(threadId).pipe(Effect.orElseSucceed(() => null));
    if (
      thread === null ||
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled"
    ) {
      return;
    }
    // Never overwrite a learner's explicit choice (such as Cancel auto-resume) for this stopped run.
    // An automatic snooze-only record written by the general recovery worker may still be upgraded.
    if (
      thread.limitRecovery?.runId === run.id &&
      !isAutoSnoozeOnlyRecovery(thread.limitRecovery, run.id, resetAt)
    ) {
      return;
    }
    const shell = yield* projections
      .getThreadShell(threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (shell?.pendingRuntimeRequest != null) return;
    // Re-read settings and synchronous generation inside the course lock right before dispatching.
    const latestSettings = Option.getOrUndefined(
      yield* serverSettings.getSettings.pipe(Effect.option),
    );
    const autoWriteState = serverSettings.readAutoWriteState();
    if (latestSettings?.autoWriteNextChapter !== true || !autoWriteState.enabled) return;
    const commandId = makeLearnAutoArmCommandId({
      generation: autoWriteState.generation,
      threadId,
      runId: run.id,
    });
    const limitRecovery = {
      runId: run.id,
      resetAt,
      autoResume: true,
      snooze: latestSettings.snoozeLimitedThreads && resetMs > nowMs,
      learnAutoArm: { generation: autoWriteState.generation },
    } as const;
    const logArmFailure = (cause: unknown) =>
      Effect.logWarning("learn chapter writer could not arm auto-resume for paused chapter", {
        threadId,
        runId: run.id,
        cause,
      });
    if (orchestrator !== undefined) {
      yield* orchestrator
        .autoArmLimitRecovery({ commandId, threadId, limitRecovery })
        .pipe(Effect.catchCause(logArmFailure));
    } else {
      yield* threads
        .dispatch({
          type: "thread.metadata.update",
          commandId,
          threadId,
          limitRecovery,
        })
        .pipe(Effect.asVoid, Effect.catchCause(logArmFailure));
    }
  });

  /** Decides the chapter record from the chat's current state. Caller holds `withCourseLock`. */
  const followLocked = Effect.fnUntraced(function* (courseUid: string, threadId: ThreadId) {
    const entry = (yield* registry.list).find((item) => item.courseUid === courseUid);
    const writing = entry?.writing;
    if (entry === undefined || writing === undefined || writing.threadId !== threadId) {
      return;
    }
    if (writing.startedBy === "heurel") {
      trackedAutoThreads.set(threadId, entry.courseUid);
    }
    if (writing.moved === true) {
      yield* finishMovedCourse({
        courseUid: entry.courseUid,
        oldWorkspaceRoot: entry.workspaceRoot,
        threadId,
      });
      return;
    }

    if (writing.closedAt !== undefined) {
      yield* chats.finishClosing(threadId);
      const chat = yield* chats
        .read(threadId)
        .pipe(
          Effect.mapError(
            (cause) => new LearnStorageError({ operation: "read", path: threadId, cause }),
          ),
        );
      // A Stop that arrived a second too late must not hide a chapter that finished writing.
      if (yield* areStageSlugsReady(entry.workspaceRoot, entry.courseUid, writing.slugs)) {
        if (chat._tag !== "Gone") yield* chats.setInUse(threadId, false);
        const retainActiveAutoThreadId =
          writing.startedBy === "heurel" && (yield* isAutoFamilyBusy(threadId))
            ? threadId
            : undefined;
        yield* clearWritingInRegistry(
          entry.courseUid,
          (current) => current.writing?.threadId === threadId,
          chat._tag === "Gone" ? threadId : undefined,
          {
            clearSuppressedAutoStage: true,
            ...(retainActiveAutoThreadId === undefined ? {} : { retainActiveAutoThreadId }),
          },
        );
        return;
      }
      if (chat._tag === "Gone") {
        const retainActiveAutoThreadId =
          writing.startedBy === "heurel" && (yield* isAutoFamilyBusy(threadId))
            ? threadId
            : undefined;
        yield* clearWritingInRegistry(
          entry.courseUid,
          (current) => current.writing?.threadId === threadId,
          threadId,
          // Stage is unfinished (checked right above); preserve suppression for writers of either origin (§7 precondition 4, R11 M4).
          {
            suppressAutoStage: writing.stage,
            ...(retainActiveAutoThreadId === undefined ? {} : { retainActiveAutoThreadId }),
          },
        );
        return;
      }
      if (writing.ended === undefined) {
        yield* updateWritingInRegistry(entry.courseUid, (current, at) => {
          if (current.writing?.threadId !== threadId || current.writing.ended !== undefined) {
            return current.writing;
          }
          return { ...current.writing, ended: { at, outcome: "stopped" } };
        });
      }
      return;
    }

    const chat = yield* chats
      .read(threadId)
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "read", path: threadId, cause }),
        ),
      );
    switch (chat._tag) {
      case "Waiting":
        return;
      case "Working": {
        if (writing.ended === undefined) return;
        yield* updateWritingInRegistry(entry.courseUid, (current) => {
          if (current.writing?.threadId !== threadId || current.writing.ended === undefined) {
            return current.writing;
          }
          const { ended: _cleared, ...active } = current.writing;
          return active;
        });
        return;
      }
      case "Gone": {
        const ready = yield* areStageSlugsReady(
          entry.workspaceRoot,
          entry.courseUid,
          writing.slugs,
        );
        const retainActiveAutoThreadId =
          writing.startedBy === "heurel" && (yield* isAutoFamilyBusy(threadId))
            ? threadId
            : undefined;
        yield* clearWritingInRegistry(
          entry.courseUid,
          (current) => current.writing?.threadId === threadId,
          threadId,
          {
            ...(ready ? { clearSuppressedAutoStage: true } : { suppressAutoStage: writing.stage }),
            ...(retainActiveAutoThreadId === undefined ? {} : { retainActiveAutoThreadId }),
          },
        );
        return;
      }
      case "Ended": {
        if (yield* areStageSlugsReady(entry.workspaceRoot, entry.courseUid, writing.slugs)) {
          yield* chats.setInUse(threadId, false);
          const retainActiveAutoThreadId =
            writing.startedBy === "heurel" && (yield* isAutoFamilyBusy(threadId))
              ? threadId
              : undefined;
          yield* clearWritingInRegistry(
            entry.courseUid,
            (current) => current.writing?.threadId === threadId,
            undefined,
            {
              clearSuppressedAutoStage: true,
              ...(retainActiveAutoThreadId === undefined ? {} : { retainActiveAutoThreadId }),
            },
          );
          return;
        }
        if (chat.run === null) {
          if (writing.ended?.outcome === "stopped") return;
          yield* updateWritingInRegistry(entry.courseUid, (current, at) =>
            current.writing?.threadId === threadId
              ? { ...current.writing, ended: { at, outcome: "stopped" } }
              : current.writing,
          );
          return;
        }
        if (chat.run.status === "completed") {
          if (writing.ended?.outcome === "unfinished") return;
          yield* updateWritingInRegistry(entry.courseUid, (current, at) =>
            current.writing?.threadId === threadId
              ? { ...current.writing, ended: { at, outcome: "unfinished" } }
              : current.writing,
          );
          return;
        }
        if (chat.run.status === "interrupted" || chat.run.status === "cancelled") {
          if (writing.ended?.outcome === "stopped") return;
          yield* updateWritingInRegistry(entry.courseUid, (current, at) =>
            current.writing?.threadId === threadId
              ? { ...current.writing, ended: { at, outcome: "stopped" } }
              : current.writing,
          );
          return;
        }
        const failure = yield* readRunFailure(threadId, chat.run).pipe(
          Effect.mapError(
            (cause) => new LearnStorageError({ operation: "read", path: threadId, cause }),
          ),
        );
        // Paused by usage limit is read from the chat, never stored as `ended`.
        if (failure?.class === "usage_limit") {
          if (writing.ended !== undefined) {
            yield* updateWritingInRegistry(entry.courseUid, (current) => {
              if (current.writing?.threadId !== threadId || current.writing.ended === undefined) {
                return current.writing;
              }
              const { ended: _cleared, ...paused } = current.writing;
              return paused;
            });
          }
          if (writing.startedBy === "heurel") {
            yield* maybeAutoArmPausedChapter(threadId, chat.run, failure.resetAt ?? null);
          }
          return;
        }
        const message =
          failure?.message === undefined ? undefined : clip(failure.message, MESSAGE_MAX_CHARS);
        if (writing.ended?.outcome === "failed" && writing.ended.message === message) return;
        yield* updateWritingInRegistry(entry.courseUid, (current, at) =>
          current.writing?.threadId === threadId
            ? {
                ...current.writing,
                ended: {
                  at,
                  outcome: "failed",
                  ...(message === undefined ? {} : { message }),
                },
              }
            : current.writing,
        );
      }
    }
  });

  const follow: LearnChapterWriter["Service"]["follow"] = Effect.fn("LearnChapterWriter.follow")(
    function* (threadId) {
      const entries = yield* registry.list;
      const owner = entries.find((entry) => entry.writing?.threadId === threadId);
      if (owner !== undefined) {
        yield* withCourseLock(owner.courseUid)(followLocked(owner.courseUid, threadId));
        if (trackedAutoThreads.has(threadId)) {
          const after = (yield* registry.list).find((entry) => entry.courseUid === owner.courseUid);
          const stillOpen =
            after?.writing?.threadId === threadId && isLearnChapterWritingOpen(after.writing);
          if (!stillOpen && !(yield* isAutoFamilyBusy(threadId))) {
            trackedAutoThreads.delete(threadId);
            yield* clearActiveAutoThreadInRegistry(owner.courseUid, threadId);
            yield* notifyAutoWriteChanged;
          }
        }
        return;
      }
      // An older closed chapter writer chat that woke up must be closed again.
      const historical = entries.find((entry) => entry.authoringThreadIds.includes(threadId));
      if (historical !== undefined) {
        const thread = yield* projections
          .findThread(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (thread?.courseCreation === "closed") {
          yield* chats.finishClosing(threadId);
        }
      }
      const trackedOwnerUid =
        trackedAutoThreads.get(threadId) ??
        entries.find((entry) => entry.activeAutoThreadId === threadId)?.courseUid;
      if (trackedOwnerUid !== undefined && !(yield* isAutoFamilyBusy(threadId))) {
        trackedAutoThreads.delete(threadId);
        yield* clearActiveAutoThreadInRegistry(trackedOwnerUid, threadId);
        yield* notifyAutoWriteChanged;
      }
    },
  );

  /**
   * Picks the tutor for the next chapter: the one that wrote the previous chapter if it is still
   * connected, allowed in this project, and still has that model; else the project's normal choice.
   */
  const pickChapterTutor = Effect.fnUntraced(function* (
    entry: LearnRegistryRepository.LearnRegistryEntry,
    projectId: ProjectId | null,
  ) {
    const settings = Option.getOrUndefined(yield* serverSettings.getSettings.pipe(Effect.option));
    const project =
      projectId === null
        ? undefined
        : Option.getOrUndefined(
            yield* projects.getById(projectId).pipe(Effect.orElseSucceed(() => Option.none())),
          );
    const effectiveSettings =
      settings === undefined
        ? undefined
        : resolveProjectSettings(settings, projectId, project).settings;
    const defaultRuntimeMode = effectiveSettings?.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE;
    for (const threadId of [...entry.authoringThreadIds].reverse()) {
      const previous = yield* projections
        .findThread(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (previous === null) continue;
      const ok = yield* isUsableLearnModelSelection(
        settings,
        previous.modelSelection,
        projectId,
      ).pipe(Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, providers));
      if (ok) {
        return {
          modelSelection: previous.modelSelection,
          runtimeMode: previous.runtimeMode ?? defaultRuntimeMode,
        };
      }
      break;
    }
    const fallback = yield* defaultLearnAgentSelection(settings, projectId, project).pipe(
      Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, providers),
    );
    return fallback === undefined
      ? undefined
      : {
          modelSelection: fallback,
          runtimeMode: defaultRuntimeMode,
        };
  });

  /**
   * Registers a course opened directly before the library scanned it, or rejects a duplicate copy.
   * Caller holds `withCourseLock(courseUid)` and must not hold `registry.modify`.
   */
  const ensureCourseRegistered = Effect.fnUntraced(function* (input: {
    readonly courseUid: string;
    readonly workspaceRoot: string;
    readonly courseId: string;
    readonly title: string;
    readonly archivedAt: string | undefined;
  }) {
    const key = LearnRegistryRepository.learnRegistryPathKey(input.workspaceRoot);
    const existingEntries = yield* registry.list;
    const byUid = existingEntries.find((entry) => entry.courseUid === input.courseUid);
    if (byUid !== undefined) {
      if (LearnRegistryRepository.learnRegistryPathKey(byUid.workspaceRoot) === key) return byUid;
      if (yield* exists(byUid.workspaceRoot)) {
        return yield* new LearnChapterWriteConflictError({
          courseUid: input.courseUid,
          reason: "duplicate",
        });
      }
    }
    for (const other of existingEntries) {
      if (other.courseUid === input.courseUid) continue;
      if (LearnRegistryRepository.learnRegistryPathKey(other.workspaceRoot) === key) {
        return yield* new LearnOtherCourseError({ workspaceRoot: input.workspaceRoot });
      }
      if (other.courseId === input.courseId && (yield* exists(other.workspaceRoot))) {
        return yield* new LearnChapterWriteConflictError({
          courseUid: input.courseUid,
          reason: "duplicate",
        });
      }
    }
    const existingProject = yield* projects
      .getByWorkspaceRoot(input.workspaceRoot)
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "read", path: input.workspaceRoot, cause }),
        ),
      );
    const projectId = Option.getOrUndefined(existingProject)?.id;
    const at = yield* nowIso;
    const result = yield* registry.modify((entries) => {
      const currentByUid = entries.find((item) => item.courseUid === input.courseUid);
      if (currentByUid !== undefined) {
        if (LearnRegistryRepository.learnRegistryPathKey(currentByUid.workspaceRoot) === key) {
          return Effect.succeed({
            next: entries,
            result: { entry: currentByUid, moved: undefined },
          });
        }
        // Rebind a course whose old folder disappeared, dropping any stale projectId from the old path.
        const movedWriting =
          currentByUid.writing === undefined
            ? undefined
            : {
                ...currentByUid.writing,
                closedAt: currentByUid.writing.closedAt ?? at,
                moved: true as const,
              };
        const { projectId: _oldProjectId, ...keptCurrent } = currentByUid;
        const rebound: LearnRegistryRepository.LearnRegistryEntry = {
          ...keptCurrent,
          workspaceRoot: input.workspaceRoot,
          ...(projectId === undefined ? {} : { projectId }),
          ...(movedWriting === undefined ? {} : { writing: movedWriting }),
          updatedAt: at,
        };
        return Effect.succeed({
          next: entries.map((item) => (item === currentByUid ? rebound : item)),
          result: {
            entry: rebound,
            moved:
              movedWriting === undefined
                ? undefined
                : {
                    courseUid: currentByUid.courseUid,
                    oldWorkspaceRoot: currentByUid.workspaceRoot,
                    threadId: movedWriting.threadId,
                  },
          },
        });
      }
      const atPath = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
        entries,
        input.workspaceRoot,
      );
      if (atPath !== undefined) {
        return Effect.fail(new LearnOtherCourseError({ workspaceRoot: input.workspaceRoot }));
      }
      const created = LearnRegistryRepository.createLearnRegistryEntry({
        courseUid: input.courseUid,
        courseId: input.courseId,
        workspaceRoot: input.workspaceRoot,
        projectId,
        title: input.title,
        archivedAt: input.archivedAt,
        at,
      });
      return Effect.succeed({
        next: [...entries, created],
        result: { entry: created, moved: undefined },
      });
    });
    if (result.moved !== undefined) yield* finishMovedCourse(result.moved);
    return result.entry;
  });

  /** Checks whether another live course folder shares this entry's uid or courseId. */
  const isDuplicateCourse = Effect.fnUntraced(function* (
    entry: LearnRegistryRepository.LearnRegistryEntry,
    workspaceRoot: string,
  ) {
    const key = LearnRegistryRepository.learnRegistryPathKey(workspaceRoot);
    if (LearnRegistryRepository.learnRegistryPathKey(entry.workspaceRoot) !== key) return true;
    const entries = yield* registry.list;
    for (const other of entries) {
      if (other.courseUid === entry.courseUid) continue;
      if (other.courseId !== entry.courseId) continue;
      if (
        LearnRegistryRepository.compareLearnCourseOriginal(other, entry) < 0 &&
        (yield* exists(other.workspaceRoot))
      ) {
        return true;
      }
    }
    return false;
  });

  const ensureCourseProjectId = Effect.fnUntraced(function* (
    entry: LearnRegistryRepository.LearnRegistryEntry,
    workspaceRoot: string,
    title: string,
  ) {
    const targetKey = LearnRegistryRepository.learnRegistryPathKey(workspaceRoot);
    const existing = yield* findLearnCourseProjectId({
      projectId: entry.projectId,
      workspaceRoot,
    }).pipe(Effect.provideService(ProjectService.ProjectService, projects));
    if (existing !== undefined) {
      const found = yield* projects
        .getById(existing)
        .pipe(
          Effect.mapError(
            (cause) => new LearnStorageError({ operation: "read", path: workspaceRoot, cause }),
          ),
        );
      if (
        Option.isSome(found) &&
        LearnRegistryRepository.learnRegistryPathKey(found.value.workspaceRoot) === targetKey
      ) {
        return existing;
      }
    }
    const byRoot = yield* projects
      .getByWorkspaceRoot(workspaceRoot)
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "read", path: workspaceRoot, cause }),
        ),
      );
    if (Option.isSome(byRoot)) return byRoot.value.id;
    const projectId = ProjectId.make(yield* uuid);
    yield* projects
      .create({
        commandId: CommandId.make(`learn-chapter-project:${yield* uuid}`),
        projectId,
        title,
        workspaceRoot,
      })
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "write", path: workspaceRoot, cause }),
        ),
      );
    return projectId;
  });

  const startInternal = Effect.fn("LearnChapterWriter.start")(function* (
    input: LearnWriteNextChapterInput,
    options?: {
      readonly startedBy?: "learner" | "heurel" | undefined;
      readonly autoWriteEpoch?: number | undefined;
      readonly lifecycleEpoch?: number | undefined;
      readonly resultRev?: number | undefined;
      readonly deferOnPendingSave?: boolean | undefined;
    },
  ) {
    if (isDeletingCourse(input.courseUid)) {
      return options?.startedBy === "heurel"
        ? ({ _tag: "Stale" } as const)
        : yield* new LearnChapterWriteConflictError({
            courseUid: input.courseUid,
            reason: "tutor-stopping",
          });
    }
    const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot).pipe(
      Effect.catchTags({
        LearnWorkspaceInvalidError: (error) =>
          error.reason === "not-found"
            ? Effect.fail(
                new LearnChapterWriteConflictError({
                  courseUid: input.courseUid,
                  reason: "missing-folder",
                }),
              )
            : Effect.fail(error),
      }),
    );
    const closedInThisCall = new Set<ThreadId>();

    // Loop handles retries after waiting for a save or closing an old chat outside the lock.
    while (true) {
      if (options?.deferOnPendingSave) {
        if (yield* history.hasPendingSave(workspace.root)) {
          return { _tag: "DeferredSave" } as const;
        }
      } else {
        yield* history.whenSaved(workspace.root);
      }

      type LockStep =
        | { readonly _tag: "Done"; readonly result: LearnWriteNextChapterResult }
        | { readonly _tag: "WaitSave" }
        | { readonly _tag: "DeferredSave" }
        | {
            readonly _tag: "CloseChat";
            readonly threadId: ThreadId;
            readonly clearMoved: boolean;
          };

      const step: LockStep = yield* withCourseLock(input.courseUid)(
        Effect.gen(function* () {
          if (isDeletingCourse(input.courseUid)) {
            if (options?.startedBy === "heurel") {
              yield* clearWaitingAutoWrite(input.courseUid);
              return { _tag: "Done", result: { _tag: "Stale" } } as const;
            }
            return yield* new LearnChapterWriteConflictError({
              courseUid: input.courseUid,
              reason: "tutor-stopping",
            });
          }
          if (yield* history.hasPendingSave(workspace.root)) {
            return options?.deferOnPendingSave
              ? ({ _tag: "DeferredSave" } as const)
              : ({ _tag: "WaitSave" } as const);
          }

          // Step 1: follow existing record once; return it if still active/paused.
          const listed = (yield* registry.list).find((item) => item.courseUid === input.courseUid);
          if (listed?.writing !== undefined && listed.writing.moved !== true) {
            yield* followLocked(listed.courseUid, listed.writing.threadId);
          }
          const afterFollow = (yield* registry.list).find(
            (item) => item.courseUid === input.courseUid,
          );
          if (
            afterFollow !== undefined &&
            LearnRegistryRepository.learnRegistryPathKey(afterFollow.workspaceRoot) ===
              LearnRegistryRepository.learnRegistryPathKey(workspace.root) &&
            isLearnChapterWritingOpen(afterFollow.writing)
          ) {
            return {
              _tag: "Done",
              result: { _tag: "Started", writing: afterFollow.writing },
            } as const;
          }

          // Step 2 & 3: read course, verify folder/identity/results, register if opened directly.
          const identityRead = yield* overlay.readIdentity(workspace);
          const foundUid = yield* learn.findCourseUid({ workspaceRoot: workspace.root });
          if (foundUid.isUnreadable) {
            return yield* new LearnResultsIssueError({ issue: "results-missing" });
          }
          if (foundUid.courseUid !== undefined && foundUid.courseUid !== input.courseUid) {
            return yield* new LearnOtherCourseError({ workspaceRoot: workspace.root });
          }
          const tree = yield* learn.getTree({
            workspaceRoot: workspace.root,
            showsResultsIssue: true,
          });
          if (tree.resultsIssue !== undefined) {
            return yield* new LearnResultsIssueError({ issue: tree.resultsIssue });
          }
          if (tree.courseUid !== undefined && tree.courseUid !== input.courseUid) {
            return yield* new LearnOtherCourseError({ workspaceRoot: workspace.root });
          }

          const entry = yield* ensureCourseRegistered({
            courseUid: input.courseUid,
            workspaceRoot: workspace.root,
            courseId: tree.courseId,
            title: tree.title,
            archivedAt: LearnOverlayService.learnIdentityArchivedAt(
              LearnOverlayService.learnIdentityOf(identityRead),
            ),
          });

          if (entry.archivedAt !== undefined) {
            return yield* new LearnChapterWriteConflictError({
              courseUid: input.courseUid,
              reason: "archived",
            });
          }
          if (yield* isDuplicateCourse(entry, workspace.root)) {
            return yield* new LearnChapterWriteConflictError({
              courseUid: input.courseUid,
              reason: "duplicate",
            });
          }

          // Step 4: a save may have begun while reading the course; leave lock, wait/defer, retry.
          if (yield* history.hasPendingSave(workspace.root)) {
            return options?.deferOnPendingSave
              ? ({ _tag: "DeferredSave" } as const)
              : ({ _tag: "WaitSave" } as const);
          }

          // For automatic launches, re-verify the setting, generation, lifecycle, and debounce revision.
          if (options?.startedBy === "heurel") {
            const latestSettings = Option.getOrUndefined(
              yield* serverSettings.getSettings.pipe(Effect.option),
            );
            const autoWriteState = serverSettings.readAutoWriteState();
            if (
              latestSettings?.autoWriteNextChapter !== true ||
              !autoWriteState.enabled ||
              isDeletingCourse(entry.courseUid) ||
              (options.autoWriteEpoch !== undefined &&
                options.autoWriteEpoch !== autoWriteState.generation) ||
              (options.lifecycleEpoch !== undefined &&
                options.lifecycleEpoch !== getCourseLifecycleEpoch(entry.courseUid))
            ) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale" } } as const;
            }
            if (
              options.resultRev !== undefined &&
              hasSupersededResultRev(entry.courseUid, options.resultRev)
            ) {
              yield* clearWaitingAutoWriteIfRev(entry.courseUid, options.resultRev);
              return { _tag: "Done", result: { _tag: "Stale" } } as const;
            }
          }

          // Step 5: refuse if any tutor or background task works anywhere in this course's project.
          // Exclude a previous ended/moved writer and its helpers that Step 7 is about to close
          // (so Retry / Try again shares `chats.close` instead of refusing as `tutor-busy`).
          const resolvedProjectId = yield* findLearnCourseProjectId({
            projectId: entry.projectId,
            workspaceRoot: workspace.root,
          }).pipe(Effect.provideService(ProjectService.ProjectService, projects));
          const excludePreviousWriter =
            entry.writing !== undefined && !closedInThisCall.has(entry.writing.threadId)
              ? [entry.writing.threadId]
              : undefined;
          if (
            yield* isLearnCourseWriting(
              {
                ...entry,
                workspaceRoot: workspace.root,
                projectId: resolvedProjectId,
              },
              {
                includeChildren: true,
                excludeRootThreadIds: excludePreviousWriter,
                includePendingRequests: options?.startedBy === "heurel",
              },
            ).pipe(Effect.provideService(ProjectionStore.ProjectionStoreV2, projections))
          ) {
            return yield* new LearnChapterWriteConflictError({
              courseUid: input.courseUid,
              reason: "tutor-busy",
            });
          }

          // Step 6: confirm the requested stage is still what the course needs next.
          const progress = learnStagedProgress(tree.nodes, tree.clusters ?? []);
          const nextStage = progress === null ? null : learnStagedStageKey(progress);
          if (progress === null || progress.next === null || nextStage !== input.stage) {
            if (options?.startedBy === "heurel") {
              yield* clearWaitingAutoWrite(entry.courseUid);
            }
            return {
              _tag: "Done",
              result: {
                _tag: "Stale",
                ...(nextStage === null ? {} : { nextStage }),
                ...(visibleLearnChapterWriting(entry.writing) === undefined
                  ? {}
                  : { writing: visibleLearnChapterWriting(entry.writing)! }),
              },
            } as const;
          }

          if (options?.startedBy === "heurel") {
            if (entry.suppressedAutoStage === nextStage) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            const plan = learnAutoWritePlan(tree.nodes, tree.clusters ?? []);
            if (plan.kind !== "ready" || plan.stage !== nextStage) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
          }

          // Step 7: close the chat of an ended or moved record outside the lock before starting.
          // Automatic starts never retry an ended/stopped record without a learner click.
          const previousWriting = entry.writing;
          if (previousWriting !== undefined && options?.startedBy === "heurel") {
            yield* clearWaitingAutoWrite(entry.courseUid);
            return {
              _tag: "Done",
              result: {
                _tag: "Stale",
                nextStage,
                ...(visibleLearnChapterWriting(previousWriting) === undefined
                  ? {}
                  : { writing: visibleLearnChapterWriting(previousWriting)! }),
              },
            } as const;
          }
          if (previousWriting !== undefined && !closedInThisCall.has(previousWriting.threadId)) {
            if (previousWriting.closedAt === undefined) {
              yield* updateWritingInRegistry(entry.courseUid, (current, at) =>
                current.writing?.threadId === previousWriting.threadId
                  ? { ...current.writing, closedAt: at }
                  : current.writing,
              );
            }
            return {
              _tag: "CloseChat",
              threadId: previousWriting.threadId,
              clearMoved: previousWriting.moved === true,
            } as const;
          }

          // Step 8 & 9: pick tutor, save record + authoringThreadIds in one write, launch thread.
          const runtime = yield* pickChapterTutor(entry, resolvedProjectId ?? null);
          if (runtime === undefined) {
            if (options?.startedBy === "heurel") {
              yield* clearWaitingAutoWrite(entry.courseUid);
            }
            return yield* new LearnChapterWriteConflictError({
              courseUid: input.courseUid,
              reason: "no-tutor",
            });
          }
          const effectiveEpoch =
            options?.autoWriteEpoch ?? serverSettings.readAutoWriteState().generation;
          const effectiveLifecycleEpoch =
            options?.lifecycleEpoch ?? getCourseLifecycleEpoch(entry.courseUid);
          const effectiveResultRev = options?.resultRev ?? currentCourseResultRev(entry.courseUid);

          if (options?.startedBy === "heurel") {
            const knownLimit = yield* findKnownTutorLimit(
              runtime.modelSelection,
              yield* DateTime.now,
            );
            if (knownLimit !== null) {
              yield* setWaitingAutoWrite({
                courseUid: entry.courseUid,
                workspaceRoot: workspace.root,
                autoWrite: { limitUntil: knownLimit.limitUntil },
                retryAtMs: knownLimit.retryAtMs,
                fromChatLimit: knownLimit.fromChatLimit,
                epoch: effectiveEpoch,
                lifecycleEpoch: effectiveLifecycleEpoch,
                resultRev: effectiveResultRev,
              });
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
          }
          const projectId = yield* ensureCourseProjectId(entry, workspace.root, tree.title);
          const next = progress.next;
          const rawClusterTitle =
            next.kind === "continue" && next.cluster
              ? next.cluster.title?.trim() || next.cluster.id.trim()
              : "";
          const clippedClusterTitle = clip(rawClusterTitle, TITLE_MAX_CHARS).trim();
          const clusterTitle = clippedClusterTitle.length > 0 ? clippedClusterTitle : undefined;
          const learnerProfile = yield* learnProfile.formatForPrompt(
            LEARN_PROFILE_GENERATION_MAX_CHARS,
          );
          const turn = buildStagedCourseTurn({
            workspaceRoot: workspace.root,
            courseTitle: tree.title,
            nodes: tree.nodes,
            progress,
            learner: learnStagedLearnerEvidence(tree.nodes, tree.mistakes ?? [], next.slugs),
            hasMaterial: tree.hasMaterial,
            ...(learnerProfile === undefined ? {} : { learnerProfile }),
            briefId: yield* uuid,
          });
          if (turn === null) {
            if (options?.startedBy === "heurel") {
              yield* clearWaitingAutoWrite(entry.courseUid);
            }
            return { _tag: "Done", result: { _tag: "Stale" } } as const;
          }

          const threadId = ThreadId.make(yield* uuid);
          const commandId = CommandId.make(`learn-chapter:${yield* uuid}`);
          const startedAt = yield* nowIso;
          const writing: LearnChapterWriting = {
            stage: nextStage,
            slugs: [...next.slugs],
            ...(clusterTitle === undefined ? {} : { clusterTitle }),
            threadId,
            startedBy: options?.startedBy ?? "learner",
            startedAt,
          };

          const targetPathKey = LearnRegistryRepository.learnRegistryPathKey(workspace.root);
          const verifyDiskCourseIdentity = Effect.fnUntraced(function* () {
            const latestWorkspace = yield* overlay
              .resolveWorkspace(input.workspaceRoot)
              .pipe(Effect.option);
            if (
              Option.isNone(latestWorkspace) ||
              LearnRegistryRepository.learnRegistryPathKey(latestWorkspace.value.root) !==
                targetPathKey
            ) {
              return false;
            }
            const latestUid = yield* learn
              .findCourseUid({ workspaceRoot: latestWorkspace.value.root })
              .pipe(Effect.orElseSucceed(() => ({ isUnreadable: true, courseUid: undefined })));
            return !latestUid.isUnreadable && latestUid.courseUid === entry.courseUid;
          });

          // Step A: validate disk/tree/duplicate/blockers WITHOUT holding
          // `serverSettings.withSettingsSnapshot` across slow I/O, SQL, or registry persistence (R6 M1).
          let preFinalChangeVersion = sweepChangeVersion;
          if (options?.startedBy === "heurel") {
            const preState = serverSettings.readAutoWriteState();
            if (
              !preState.enabled ||
              isDeletingCourse(entry.courseUid) ||
              effectiveEpoch !== preState.generation ||
              effectiveLifecycleEpoch !== getCourseLifecycleEpoch(entry.courseUid)
            ) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (hasSupersededResultRev(entry.courseUid, effectiveResultRev)) {
              yield* clearWaitingAutoWriteIfRev(entry.courseUid, effectiveResultRev);
              yield* autoWriteDue.invalidate;
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (!(yield* verifyDiskCourseIdentity())) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            const freshTree = yield* learn
              .getTree({ workspaceRoot: workspace.root, showsResultsIssue: true })
              .pipe(Effect.option);
            if (Option.isNone(freshTree)) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            const fresh = freshTree.value;
            const freshProgress = learnStagedProgress(fresh.nodes, fresh.clusters ?? []);
            const freshStage = freshProgress === null ? null : learnStagedStageKey(freshProgress);
            const freshPlan = learnAutoWritePlan(fresh.nodes, fresh.clusters ?? []);
            if (
              fresh.resultsIssue !== undefined ||
              (fresh.courseUid !== undefined && fresh.courseUid !== entry.courseUid) ||
              freshStage !== nextStage ||
              freshPlan.kind !== "ready" ||
              freshPlan.stage !== nextStage
            ) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (yield* isDuplicateCourse(entry, workspace.root)) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (yield* hasOtherAutoWriterRunning(entry.courseUid)) {
              yield* setWaitingAutoWrite({
                courseUid: entry.courseUid,
                workspaceRoot: workspace.root,
                autoWrite: "other-course",
                retryAtMs: null,
                epoch: effectiveEpoch,
                lifecycleEpoch: effectiveLifecycleEpoch,
                resultRev: effectiveResultRev,
              });
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }

            // Step B slow checks BEFORE reserving in registry: re-check limit, live course tutors,
            // other-course occupancy, Git saves, and THEN run the final disk identity check right
            // before reservation + O(1) authorization (R7 H2, M3).
            preFinalChangeVersion = sweepChangeVersion;
            const finalNow = yield* DateTime.now;
            const latestLimit = yield* findKnownTutorLimit(runtime.modelSelection, finalNow);
            if (latestLimit !== null) {
              yield* setWaitingAutoWrite({
                courseUid: entry.courseUid,
                workspaceRoot: workspace.root,
                autoWrite: { limitUntil: latestLimit.limitUntil },
                retryAtMs: latestLimit.retryAtMs,
                fromChatLimit: latestLimit.fromChatLimit,
                epoch: effectiveEpoch,
                lifecycleEpoch: effectiveLifecycleEpoch,
                resultRev: effectiveResultRev,
              });
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            const busyNow = yield* isLearnCourseWriting(
              {
                ...entry,
                workspaceRoot: workspace.root,
                projectId,
              },
              {
                includeChildren: true,
                includePendingRequests: true,
                excludeRootThreadIds: [threadId],
              },
            ).pipe(
              Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
              Effect.orElseSucceed(() => true),
            );
            if (busyNow) {
              yield* setWaitingAutoWrite({
                courseUid: entry.courseUid,
                workspaceRoot: workspace.root,
                autoWrite: "tutor-busy",
                retryAtMs: null,
                epoch: effectiveEpoch,
                lifecycleEpoch: effectiveLifecycleEpoch,
                resultRev: effectiveResultRev,
              });
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (yield* hasOtherAutoWriterRunning(entry.courseUid)) {
              yield* setWaitingAutoWrite({
                courseUid: entry.courseUid,
                workspaceRoot: workspace.root,
                autoWrite: "other-course",
                retryAtMs: null,
                epoch: effectiveEpoch,
                lifecycleEpoch: effectiveLifecycleEpoch,
                resultRev: effectiveResultRev,
              });
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (yield* history.hasPendingSave(workspace.root)) {
              return { _tag: "DeferredSave" } as const;
            }
            // Final canonical path & UID verification after all slow Step B reads (R7 H2).
            if (!(yield* verifyDiskCourseIdentity())) {
              yield* clearWaitingAutoWrite(entry.courseUid);
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (yield* history.hasPendingSave(workspace.root)) {
              return { _tag: "DeferredSave" } as const;
            }
          }

          if (options?.startedBy === "heurel") {
            registry.markProvisionalThread(threadId);
          }

          const tryRollbackReservationOnce = Effect.gen(function* () {
            const at = yield* nowIso;
            return yield* registry.modify((entries) => {
              const found = entries.find((item) => item.courseUid === entry.courseUid);
              if (found === undefined || found.writing?.threadId !== threadId) {
                return Effect.succeed({ next: entries, result: null });
              }
              const { writing: _removedWriting, ...rest } = found;
              const updated: LearnRegistryRepository.LearnRegistryEntry = {
                ...rest,
                authoringThreadIds: found.authoringThreadIds.filter((id) => id !== threadId),
                updatedAt: at,
              };
              return Effect.succeed({
                next: entries.map((item) => (item === found ? updated : item)),
                result: updated,
              });
            });
          });

          const rollbackUnusedReservation = Effect.uninterruptible(
            Effect.gen(function* () {
              recentThreadChapters.delete(threadId);
              const rollbackExit = yield* Effect.exit(tryRollbackReservationOnce);
              if (Exit.isSuccess(rollbackExit)) {
                registry.clearProvisionalThread(threadId);
                if (rollbackExit.value !== null) {
                  yield* publishRemoved(
                    rollbackExit.value.courseUid,
                    rollbackExit.value.workspaceRoot,
                  );
                }
                return;
              }
              // Keep `threadId` marked provisional on rollback persistence failure so
              // stream snapshots, library reads, and tree snapshots hide the ghost record while
              // bounded background cleanup retries removing it (R8 M3, R9 M1).
              yield* Effect.logWarning(
                "learn chapter writer could not roll back provisional automatic reservation; retaining hidden marker for retry",
                {
                  courseUid: entry.courseUid,
                  threadId,
                  cause: rollbackExit.cause,
                },
              );
              yield* FiberSet.run(
                background,
                withCourseLock(entry.courseUid)(tryRollbackReservationOnce).pipe(
                  Effect.retry({ schedule: Schedule.spaced("1 second"), times: 30 }),
                  Effect.tap((updated) => {
                    registry.clearProvisionalThread(threadId);
                    return updated === null
                      ? Effect.void
                      : publishRemoved(updated.courseUid, updated.workspaceRoot).pipe(
                          Effect.andThen(notifyAutoWriteChanged),
                        );
                  }),
                  Effect.catchCause((cause) =>
                    Effect.logWarning(
                      "learn chapter writer abandoned provisional reservation cleanup failed",
                      { courseUid: entry.courseUid, threadId, cause },
                    ),
                  ),
                ),
              );
            }),
          );

          const savedEntry = yield* registry
            .modify<LearnRegistryRepository.LearnRegistryEntry | undefined, LearnError, never>(
              (entries) => {
                const found = entries.find((item) => item.courseUid === entry.courseUid);
                if (
                  found === undefined ||
                  LearnRegistryRepository.learnRegistryPathKey(found.workspaceRoot) !==
                    targetPathKey
                ) {
                  return Effect.fail(new LearnOtherCourseError({ workspaceRoot: workspace.root }));
                }
                if (found.archivedAt !== undefined) {
                  return Effect.fail(
                    new LearnChapterWriteConflictError({
                      courseUid: entry.courseUid,
                      reason: "archived",
                    }),
                  );
                }
                if (
                  options?.startedBy === "heurel" &&
                  (found.writing !== undefined || found.suppressedAutoStage === nextStage)
                ) {
                  return Effect.succeed({ next: entries, result: undefined });
                }
                const {
                  suppressedAutoStage: _clearedSuppression,
                  activeAutoThreadId: _clearedActiveAuto,
                  ...withoutSuppression
                } = found;
                const nextEntry: LearnRegistryRepository.LearnRegistryEntry = {
                  ...withoutSuppression,
                  projectId,
                  writing,
                  authoringThreadIds: [
                    ...found.authoringThreadIds.filter((id) => id !== threadId),
                    threadId,
                  ],
                  updatedAt: startedAt,
                };
                return Effect.succeed({
                  next: entries.map((item) => (item === found ? nextEntry : item)),
                  result: nextEntry,
                });
              },
            )
            .pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  registry.clearProvisionalThread(threadId);
                }),
              ),
            );
          if (savedEntry === undefined) {
            registry.clearProvisionalThread(threadId);
            yield* clearWaitingAutoWrite(entry.courseUid);
            return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
          }

          type LaunchBoundaryDecision =
            | "ok"
            | "disk-mismatch"
            | "stale-plan"
            | "tutor-busy"
            | "deferred-save"
            | "revoked"
            | "superseded"
            | "changed";

          const checkLaunchBoundary = Effect.fnUntraced(
            function* (): Effect.fn.Return<LaunchBoundaryDecision> {
              // Recheck course occupancy (excluding this provisional writer) so workspace preparation
              // retries or released queued runs never race an automatic launch (R11 H2).
              const busyAtBoundary = yield* isLearnCourseWriting(
                {
                  ...entry,
                  workspaceRoot: workspace.root,
                  projectId,
                },
                {
                  includeChildren: true,
                  includePendingRequests: true,
                  excludeRootThreadIds: [threadId],
                },
              ).pipe(
                Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
                Effect.orElseSucceed(() => true),
              );
              if (busyAtBoundary) return "tutor-busy";
              if (!(yield* verifyDiskCourseIdentity())) return "disk-mismatch";
              // Revalidate staged plan right before launch so a partially written chapter never starts (Case #32, R11 H1).
              const boundaryTree = yield* learn
                .getTree({ workspaceRoot: workspace.root, showsResultsIssue: true })
                .pipe(Effect.option);
              if (Option.isNone(boundaryTree)) return "stale-plan";
              const boundaryFresh = boundaryTree.value;
              const boundaryProgress = learnStagedProgress(
                boundaryFresh.nodes,
                boundaryFresh.clusters ?? [],
              );
              const boundaryStage =
                boundaryProgress === null ? null : learnStagedStageKey(boundaryProgress);
              const boundaryPlan = learnAutoWritePlan(
                boundaryFresh.nodes,
                boundaryFresh.clusters ?? [],
              );
              if (
                boundaryFresh.resultsIssue !== undefined ||
                (boundaryFresh.courseUid !== undefined &&
                  boundaryFresh.courseUid !== entry.courseUid) ||
                boundaryStage !== nextStage ||
                boundaryPlan.kind !== "ready" ||
                boundaryPlan.stage !== nextStage
              ) {
                return "stale-plan";
              }
              // Zero-await synchronous checks immediately after the final disk read (R9 H1, R10 H2, M2).
              if (history.hasPendingSaveSync(workspace.root)) return "deferred-save";
              const launchState = serverSettings.readAutoWriteState();
              if (
                !launchState.enabled ||
                launchState.generation !== effectiveEpoch ||
                isDeletingCourse(entry.courseUid) ||
                effectiveLifecycleEpoch !== getCourseLifecycleEpoch(entry.courseUid)
              ) {
                return "revoked";
              }
              if (hasSupersededResultRev(entry.courseUid, effectiveResultRev)) return "superseded";
              if (sweepChangeVersion !== preFinalChangeVersion) return "changed";
              return "ok";
            },
          );

          const handleLaunchBoundaryRejection = Effect.fnUntraced(function* (
            decision: Exclude<LaunchBoundaryDecision, "ok">,
          ) {
            if (decision === "changed") {
              if (!pendingAutoChecks.has(entry.courseUid)) {
                pendingAutoChecks.set(entry.courseUid, {
                  courseUid: entry.courseUid,
                  workspaceRoot: workspace.root,
                  dueAtMs: 0,
                  epoch: effectiveEpoch,
                  lifecycleEpoch: effectiveLifecycleEpoch,
                  resultRev: effectiveResultRev,
                });
              }
              yield* rollbackUnusedReservation;
              yield* autoWriteDue.invalidate;
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            yield* rollbackUnusedReservation;
            if (decision === "deferred-save") {
              return { _tag: "DeferredSave" } as const;
            }
            if (decision === "tutor-busy") {
              yield* setWaitingAutoWrite({
                courseUid: entry.courseUid,
                workspaceRoot: workspace.root,
                autoWrite: "tutor-busy",
                retryAtMs: null,
                epoch: effectiveEpoch,
                lifecycleEpoch: effectiveLifecycleEpoch,
                resultRev: effectiveResultRev,
              });
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }
            if (decision === "superseded") {
              yield* clearWaitingAutoWriteIfRev(entry.courseUid, effectiveResultRev);
              yield* autoWriteDue.invalidate;
            } else {
              yield* clearWaitingAutoWrite(entry.courseUid);
            }
            return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
          });

          if (options?.startedBy === "heurel") {
            const postReservePendingSave = yield* history
              .hasPendingSave(workspace.root)
              .pipe(Effect.onError(() => rollbackUnusedReservation));
            if (postReservePendingSave) {
              yield* rollbackUnusedReservation;
              return { _tag: "DeferredSave" } as const;
            }

            // Pure in-memory O(1) critical check serialized against settings writes (zero I/O inside semaphore).
            const finalDecision = yield* serverSettings
              .withSettingsSnapshot((finalSettings) =>
                autoWriteSettingsLock.withPermits(1)(
                  Effect.gen(function* () {
                    const postState = serverSettings.readAutoWriteState();
                    if (
                      !finalSettings.autoWriteNextChapter ||
                      !postState.enabled ||
                      postState.generation !== effectiveEpoch ||
                      isDeletingCourse(entry.courseUid) ||
                      effectiveLifecycleEpoch !== getCourseLifecycleEpoch(entry.courseUid)
                    ) {
                      return { _tag: "Revoked" as const };
                    }
                    // Reject ANY superseded result revision (including committed redoCluster before snapshot finishes, R9 H2).
                    if (hasSupersededResultRev(entry.courseUid, effectiveResultRev)) {
                      yield* autoWriteDue.invalidate;
                      return { _tag: "Superseded" as const };
                    }
                    if (sweepChangeVersion !== preFinalChangeVersion) {
                      // Requeue the consumed revision if no newer entry exists so unrelated events
                      // never permanently discard a qualifying result (R7 M1).
                      if (!pendingAutoChecks.has(entry.courseUid)) {
                        pendingAutoChecks.set(entry.courseUid, {
                          courseUid: entry.courseUid,
                          workspaceRoot: workspace.root,
                          dueAtMs: 0,
                          epoch: effectiveEpoch,
                          lifecycleEpoch: effectiveLifecycleEpoch,
                          resultRev: effectiveResultRev,
                        });
                      }
                      yield* autoWriteDue.invalidate;
                      return { _tag: "Changed" as const };
                    }
                    return { _tag: "Authorized" as const };
                  }),
                ),
              )
              .pipe(
                Effect.catchTags({
                  ServerSettingsError: () => Effect.succeed({ _tag: "Revoked" as const }),
                }),
                Effect.onError(() => rollbackUnusedReservation),
              );

            if (finalDecision._tag !== "Authorized") {
              yield* rollbackUnusedReservation;
              if (finalDecision._tag === "Revoked") {
                yield* clearWaitingAutoWrite(entry.courseUid);
              } else if (finalDecision._tag === "Superseded") {
                yield* clearWaitingAutoWriteIfRev(entry.courseUid, effectiveResultRev);
              }
              return { _tag: "Done", result: { _tag: "Stale", nextStage } } as const;
            }

            // Launch-boundary verification AFTER settings-semaphore contention clears (R9 H1, R10 M2).
            // Keep `threadId` marked provisional through `threadLaunch.launch` async prep until
            // `beforeClaim` succeeds right before `thread.create` (R10 H2).
            const preLaunchDecision = yield* checkLaunchBoundary().pipe(
              Effect.onError(() => rollbackUnusedReservation),
            );
            if (preLaunchDecision !== "ok") {
              return yield* handleLaunchBoundaryRejection(preLaunchDecision);
            }
          } else {
            rememberThreadChapter(threadId, writing.slugs);
            pendingAutoChecks.delete(entry.courseUid);
            yield* clearWaitingAutoWrite(entry.courseUid);
            yield* publishUpsert(savedEntry);
          }

          const threadTitle =
            next.kind === "repair"
              ? clip(`Repair course: ${tree.title}`, TITLE_MAX_CHARS)
              : clip(
                  clusterTitle === undefined
                    ? `Continue course: ${tree.title}`
                    : `Write chapter: ${clusterTitle}`,
                  TITLE_MAX_CHARS,
                );

          let beforeClaimRejection: Exclude<LaunchBoundaryDecision, "ok"> | undefined;
          const beforeClaim =
            options?.startedBy === "heurel"
              ? () =>
                  checkLaunchBoundary().pipe(
                    Effect.map((decision) => {
                      if (decision === "ok") {
                        // Keep `threadId` provisional until launch succeeds or thread existence is confirmed (R11 M1).
                        return true;
                      }
                      beforeClaimRejection = decision;
                      return false;
                    }),
                  )
              : undefined;

          const finalizeStartedAutoWriter =
            options?.startedBy === "heurel"
              ? Effect.gen(function* () {
                  const currentPending = pendingAutoChecks.get(entry.courseUid);
                  if (
                    currentPending !== undefined &&
                    currentPending.resultRev <= effectiveResultRev
                  ) {
                    pendingAutoChecks.delete(entry.courseUid);
                  }
                  registry.clearProvisionalThread(threadId);
                  trackedAutoThreads.set(threadId, entry.courseUid);
                  rememberThreadChapter(threadId, writing.slugs);
                  yield* clearWaitingAutoWrite(entry.courseUid);
                  yield* publishUpsert(savedEntry);
                })
              : Effect.void;

          // Only roll back the record if the thread does not exist afterwards.
          const launchStep = yield* Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const exit = yield* Effect.exit(
                restore(
                  threadLaunch.launch({
                    commandId,
                    threadId,
                    projectId,
                    title: threadTitle,
                    titleRenamed: true,
                    courseCreation: true,
                    modelSelection: runtime.modelSelection,
                    runtimeMode: runtime.runtimeMode,
                    interactionMode: "default",
                    workspaceStrategy: { type: "root" },
                    initialMessage: {
                      text: `${turn.prompt}\n\n${formatComposerContextReference(turn.brief)}`,
                      attachments: [],
                      context: { version: 1, records: [turn.brief] },
                    },
                    createdBy: "user",
                    creationSource: "server",
                    ...(beforeClaim === undefined ? {} : { beforeClaim }),
                  }),
                ),
              );
              if (Exit.isSuccess(exit)) {
                yield* finalizeStartedAutoWriter;
                yield* chats.setInUse(threadId, true);
                return { _tag: "Done", result: { _tag: "Started", writing } } as const;
              }
              const existingThread = yield* projections
                .findThread(threadId)
                .pipe(Effect.orElseSucceed(() => null));
              if (existingThread !== null) {
                // Thread exists: keep and follow it, whatever failed after creation.
                yield* finalizeStartedAutoWriter;
                yield* chats.setInUse(threadId, true);
                return { _tag: "Done", result: { _tag: "Started", writing } } as const;
              }
              if (beforeClaimRejection !== undefined) {
                return yield* handleLaunchBoundaryRejection(beforeClaimRejection);
              }
              recentThreadChapters.delete(threadId);
              trackedAutoThreads.delete(threadId);
              const rollbackAt = yield* nowIso;
              yield* registry
                .modify((entries) => {
                  const found = entries.find((item) => item.courseUid === entry.courseUid);
                  if (found === undefined || found.writing?.threadId !== threadId) {
                    return Effect.succeed({ next: entries, result: undefined });
                  }
                  const { writing: _removedWriting, ...rest } = found;
                  const updated: LearnRegistryRepository.LearnRegistryEntry = {
                    ...rest,
                    authoringThreadIds: found.authoringThreadIds.filter((id) => id !== threadId),
                    // Keep orphan rollback while durably suppressing automatic retries until a learner click (§7 precondition 4, R11 M4).
                    suppressedAutoStage: nextStage,
                    updatedAt: rollbackAt,
                  };
                  return Effect.succeed({
                    next: entries.map((item) => (item === found ? updated : item)),
                    result: updated,
                  });
                })
                .pipe(
                  Effect.tap((updated) => {
                    registry.clearProvisionalThread(threadId);
                    return updated === undefined
                      ? Effect.void
                      : publishRemoved(updated.courseUid, updated.workspaceRoot).pipe(
                          Effect.andThen(
                            options?.startedBy === "heurel" ? notifyAutoWriteChanged : Effect.void,
                          ),
                        );
                  }),
                  Effect.tap(() => Effect.sync(() => recentThreadChapters.delete(threadId))),
                  Effect.catch((cause) =>
                    Effect.logWarning(
                      "learn chapter writer could not roll back unlaunched record",
                      {
                        courseUid: entry.courseUid,
                        threadId,
                        cause,
                      },
                    ),
                  ),
                );
              if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt;
              const error = Cause.findErrorOption(exit.cause);
              const errVal = Option.getOrUndefined(error);
              if (
                typeof errVal === "object" &&
                errVal !== null &&
                "_tag" in errVal &&
                errVal._tag === "ThreadManagementProviderInstanceDisabledError"
              ) {
                return yield* new LearnChapterWriteConflictError({
                  courseUid: input.courseUid,
                  reason: "no-tutor",
                });
              }
              return yield* new LearnStorageError({
                operation: "write",
                path: workspace.root,
                cause: Cause.squash(exit.cause),
              });
            }),
          );
          return launchStep;
        }),
      );

      if (step._tag === "Done") return step.result;
      if (step._tag === "DeferredSave") return { _tag: "DeferredSave" } as const;
      if (step._tag === "WaitSave") continue;
      // Close old chat outside the lock (may take up to 40s).
      const quiet = yield* chats.close(step.threadId);
      if (!quiet) {
        return yield* new LearnChapterWriteConflictError({
          courseUid: input.courseUid,
          reason: "tutor-stopping",
        });
      }
      closedInThisCall.add(step.threadId);
      if (step.clearMoved) {
        yield* withCourseLock(input.courseUid)(
          clearWritingInRegistry(
            input.courseUid,
            (current) =>
              current.writing?.threadId === step.threadId && current.writing.moved === true,
          ),
        );
      }
    }
  });

  const start: LearnChapterWriter["Service"]["start"] = Effect.fn("LearnChapterWriter.start")(
    function* (input, options) {
      const outcome = yield* startInternal(input, options);
      if (outcome._tag === "DeferredSave") {
        return { _tag: "Stale" } as const;
      }
      return outcome;
    },
  );

  const stop: LearnChapterWriter["Service"]["stop"] = Effect.fn("LearnChapterWriter.stop")(
    function* (input) {
      const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
      const key = LearnRegistryRepository.learnRegistryPathKey(workspace.root);
      return yield* withCourseLock(input.courseUid)(
        Effect.gen(function* () {
          const before = (yield* registry.list).find(
            (item) =>
              item.courseUid === input.courseUid &&
              LearnRegistryRepository.learnRegistryPathKey(item.workspaceRoot) === key,
          );
          if (before?.writing !== undefined && isLearnChapterWritingOpen(before.writing)) {
            // The tutor may have finished a moment ago; follow first so a ready chapter is never "stopped".
            yield* followLocked(before.courseUid, before.writing.threadId);
          }
          const entry = (yield* registry.list).find(
            (item) =>
              item.courseUid === input.courseUid &&
              LearnRegistryRepository.learnRegistryPathKey(item.workspaceRoot) === key,
          );
          if (entry === undefined || !isLearnChapterWritingOpen(entry.writing)) {
            const visible = visibleLearnChapterWriting(entry?.writing);
            return visible === undefined ? {} : { writing: visible };
          }
          const threadId = entry.writing.threadId;
          const updated = yield* updateWritingInRegistry(entry.courseUid, (current, at) =>
            current.writing?.threadId === threadId && isLearnChapterWritingOpen(current.writing)
              ? {
                  ...current.writing,
                  closedAt: at,
                  ended: { at, outcome: "stopped" },
                }
              : current.writing,
          );
          if (updated?.writing?.closedAt !== undefined) {
            yield* closeWriterChatInBackground(
              entry.courseUid,
              threadId,
              updated.writing.startedBy,
            );
          }
          const visible = visibleLearnChapterWriting(updated?.writing ?? entry.writing);
          return visible === undefined ? {} : { writing: visible };
        }),
      );
    },
  );

  const chapterForThread: LearnChapterWriter["Service"]["chapterForThread"] = Effect.fn(
    "LearnChapterWriter.chapterForThread",
  )(function* (threadId) {
    const entry = (yield* registry.list).find((item) => item.writing?.threadId === threadId);
    if (entry?.writing !== undefined) {
      rememberThreadChapter(threadId, entry.writing.slugs);
      return entry.writing.slugs;
    }
    return recentThreadChapters.get(threadId);
  });

  const closeForArchiveLocked: LearnChapterWriter["Service"]["closeForArchiveLocked"] = Effect.fn(
    "LearnChapterWriter.closeForArchiveLocked",
  )(function* (courseUid) {
    bumpCourseLifecycleEpoch(courseUid);
    pendingAutoChecks.delete(courseUid);
    yield* clearWaitingAutoWrite(courseUid);
    const entry = (yield* registry.list).find((item) => item.courseUid === courseUid);
    const writing = entry?.writing;
    if (entry === undefined || writing === undefined || writing.moved === true) return;
    const threadId = writing.threadId;
    if (writing.closedAt === undefined) {
      yield* updateWritingInRegistry(courseUid, (current, at) => {
        if (current.writing?.threadId !== threadId || current.writing.closedAt !== undefined) {
          return current.writing;
        }
        return {
          ...current.writing,
          closedAt: at,
          ...(current.writing.ended === undefined ? { ended: { at, outcome: "stopped" } } : {}),
        };
      });
    }
    yield* closeWriterChatInBackground(courseUid, threadId, writing.startedBy);
  });

  const closeForArchive: LearnChapterWriter["Service"]["closeForArchive"] = Effect.fn(
    "LearnChapterWriter.closeForArchive",
  )(function* (courseUid) {
    yield* withCourseLock(courseUid)(closeForArchiveLocked(courseUid));
  });

  const withDeleteGuard: LearnChapterWriter["Service"]["withDeleteGuard"] =
    (courseUid) => (effect) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          // Uninterruptible acquire: signal deletion immediately so any in-flight `startInternal`
          // holding `withCourseLock` aborts before launch, and guarantee release on any exit.
          deletingCourseCount.set(courseUid, (deletingCourseCount.get(courseUid) ?? 0) + 1);
          bumpCourseLifecycleEpoch(courseUid);
          pendingAutoChecks.delete(courseUid);
        }),
        () =>
          clearWaitingAutoWrite(courseUid).pipe(
            Effect.andThen(
              withCourseLock(courseUid)(
                Effect.gen(function* () {
                  pendingAutoChecks.delete(courseUid);
                  yield* clearWaitingAutoWrite(courseUid);
                }),
              ),
            ),
            Effect.andThen(effect),
          ),
        () =>
          Effect.sync(() => {
            const next = (deletingCourseCount.get(courseUid) ?? 0) - 1;
            if (next <= 0) deletingCourseCount.delete(courseUid);
            else deletingCourseCount.set(courseUid, next);
          }),
      );

  const markClosedForDelete: LearnChapterWriter["Service"]["markClosedForDelete"] = Effect.fn(
    "LearnChapterWriter.markClosedForDelete",
  )(function* (courseUid) {
    bumpCourseLifecycleEpoch(courseUid);
    pendingAutoChecks.delete(courseUid);
    yield* clearWaitingAutoWrite(courseUid);
    yield* withCourseLock(courseUid)(
      updateWritingInRegistry(courseUid, (current, at) => {
        if (current.writing === undefined || current.writing.closedAt !== undefined) {
          return current.writing;
        }
        return {
          ...current.writing,
          closedAt: at,
          ...(current.writing.ended === undefined ? { ended: { at, outcome: "stopped" } } : {}),
        };
      }),
    );
  });

  const disarmLearnAutoRecovery = (
    input: {
      readonly commandId: CommandId;
      readonly threadId: ThreadId;
      readonly expectedRunId: RunId;
      readonly expectedResetAt: string;
      readonly expectedRequestId: string | null;
      readonly revokedGeneration?: number | undefined;
    },
    logMessage: string,
    courseUid: string,
  ): Effect.Effect<void> =>
    orchestrator !== undefined
      ? orchestrator
          .disarmLearnAutoLimitRecovery(input)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(logMessage, { courseUid, threadId: input.threadId, cause }),
            ),
          )
      : threads
          .dispatch({
            type: "thread.metadata.update",
            commandId: input.commandId,
            threadId: input.threadId,
            limitRecovery: {
              runId: input.expectedRunId,
              resetAt: input.expectedResetAt,
              autoResume: false,
            },
          })
          .pipe(
            Effect.asVoid,
            Effect.catchCause((cause) =>
              Effect.logWarning(logMessage, { courseUid, threadId: input.threadId, cause }),
            ),
          );

  const reconcileEntry = Effect.fnUntraced(
    function* (entry: LearnRegistryRepository.LearnRegistryEntry) {
      if (entry.activeAutoThreadId !== undefined) {
        if (yield* isAutoFamilyBusy(entry.activeAutoThreadId)) {
          trackedAutoThreads.set(entry.activeAutoThreadId, entry.courseUid);
        } else {
          trackedAutoThreads.delete(entry.activeAutoThreadId);
          yield* clearActiveAutoThreadInRegistry(entry.courseUid, entry.activeAutoThreadId);
        }
      }
      const writing = entry.writing;
      if (writing === undefined) return;
      const threadId = writing.threadId;
      rememberThreadChapter(threadId, writing.slugs);
      if (writing.startedBy === "heurel") {
        trackedAutoThreads.set(threadId, entry.courseUid);
      }
      if (writing.moved === true) {
        yield* finishMovedCourse({
          courseUid: entry.courseUid,
          oldWorkspaceRoot: entry.workspaceRoot,
          threadId,
        });
        return;
      }
      const chat = yield* chats
        .read(threadId)
        .pipe(
          Effect.mapError(
            (cause) => new LearnStorageError({ operation: "read", path: threadId, cause }),
          ),
        );
      if (chat._tag === "Gone") {
        if (writing.closedAt !== undefined) {
          yield* chats.finishClosing(threadId);
        }
        const ready = yield* areStageSlugsReady(
          entry.workspaceRoot,
          entry.courseUid,
          writing.slugs,
        );
        const retainActiveAutoThreadId =
          writing.startedBy === "heurel" && (yield* isAutoFamilyBusy(threadId))
            ? threadId
            : undefined;
        yield* withCourseLock(entry.courseUid)(
          clearWritingInRegistry(
            entry.courseUid,
            (current) => current.writing?.threadId === threadId,
            threadId,
            {
              ...(ready
                ? { clearSuppressedAutoStage: true }
                : { suppressAutoStage: writing.stage }),
              ...(retainActiveAutoThreadId === undefined ? {} : { retainActiveAutoThreadId }),
            },
          ),
        );
        return;
      }
      // Hand over the save with its chapter before clearing the record, so PR 5 knows its slugs.
      // Runs even if `closedAt` was written right as the final lesson completed.
      if (chat._tag === "Ended" && chat.run?.status === "completed") {
        yield* history.commitInBackground({
          workspaceRoot: entry.workspaceRoot,
          trigger: "turn",
          writeLessonIds: mapIds.write(entry.workspaceRoot),
          chapterSlugs: writing.slugs,
        });
      }
      if (writing.closedAt !== undefined) {
        if (writing.startedBy === "heurel") {
          yield* closeWriterChatInBackground(entry.courseUid, threadId, writing.startedBy);
        } else {
          yield* chats.finishClosing(threadId);
        }
      }
      yield* withCourseLock(entry.courseUid)(
        Effect.gen(function* () {
          yield* followLocked(entry.courseUid, threadId);
          // On startup, disarm any persisted automatic Learn recovery arm whose switch is now OFF.
          const latestInside = (yield* registry.list).find(
            (item) => item.courseUid === entry.courseUid,
          );
          if (
            latestInside?.writing?.threadId !== threadId ||
            latestInside.writing.startedBy !== "heurel" ||
            !isLearnChapterWritingOpen(latestInside.writing)
          ) {
            return;
          }
          const settings = Option.getOrUndefined(
            yield* serverSettings.getSettings.pipe(Effect.option),
          );
          if (settings === undefined) return;
          const thread = yield* projections
            .findThread(threadId)
            .pipe(Effect.orElseSucceed(() => null));
          if (
            thread?.limitRecovery?.autoResume === true &&
            isRevokedLearnAutoArm(
              thread.limitRecovery,
              settings,
              serverSettings.readAutoWriteState(),
            )
          ) {
            const commandId = CommandId.make(
              `learn-auto-disarm:${threadId}:${thread.limitRecovery.runId}:${yield* uuid}`,
            );
            yield* disarmLearnAutoRecovery(
              {
                commandId,
                threadId,
                expectedRunId: thread.limitRecovery.runId,
                expectedResetAt: thread.limitRecovery.resetAt,
                expectedRequestId: thread.limitRecovery.requestId ?? null,
              },
              "learn could not disarm revoked auto-resume on startup",
              entry.courseUid,
            );
          }
        }),
      );
      const latest = (yield* registry.list).find((item) => item.courseUid === entry.courseUid);
      if (latest?.writing?.threadId === threadId && isLearnChapterWritingOpen(latest.writing)) {
        yield* chats.setInUse(threadId, true);
      }
    },
    (effect, entry) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("learn chapter writer could not reconcile a course on start", {
            courseUid: entry.courseUid,
            cause,
          }),
        ),
      ),
  );

  const reconcileOnStart: LearnChapterWriter["Service"]["reconcileOnStart"] = Effect.gen(
    function* () {
      const entries = yield* registry.list;
      yield* Effect.forEach(
        entries.filter(
          (entry) => entry.writing !== undefined || entry.activeAutoThreadId !== undefined,
        ),
        reconcileEntry,
        { discard: true },
      );
    },
  ).pipe(Effect.withSpan("LearnChapterWriter.reconcileOnStart"));

  /**
   * Checks whether `selection`'s usage limit is currently known to be reached, either in its
   * provider usage window or by another chat on the same provider instance that stopped at a limit.
   * Never switches to a fallback tutor.
   */
  const findKnownTutorLimit = Effect.fnUntraced(function* (
    selection: ModelSelection,
    now: DateTime.Utc,
  ) {
    const nowMs = DateTime.toEpochMillis(now);
    let limited = false;
    let fromChatLimit = false;
    let latestResetAt: string | null = null;
    let latestResetMs = -Infinity;
    const recordReset = (resetAt: string | null | undefined) => {
      limited = true;
      if (typeof resetAt !== "string") return;
      const ms = Date.parse(resetAt);
      if (Number.isFinite(ms) && ms > nowMs && ms > latestResetMs) {
        latestResetMs = ms;
        latestResetAt = resetAt;
      }
    };

    const instance = yield* providers.getInstance(selection.instanceId);
    const snapshot =
      instance === undefined
        ? undefined
        : yield* instance.snapshot.getSnapshot.pipe(Effect.orElseSucceed(() => undefined));
    const reports = snapshot === undefined ? [] : usageReports(snapshot);
    const exhausted = exhaustedUsageWindow(snapshot, nowMs, selection.model);
    if (exhausted !== undefined) {
      recordReset(exhausted.resetsAt ?? null);
    }

    // Only a full non-partial probe checked after a chat failure that positively confirms
    // non-exhausted capacity for `selection.model`'s driver-specific usage pool can clear a live
    // chat-derived hold (an `unavailable: unsupported` API-key probe provides no capacity proof, R8 M4).
    const reportAffirmativelyCoversModel = (
      report: (typeof reports)[number],
      model: string,
    ): boolean => {
      const reportLimits = report.usageLimits;
      if (reportLimits === undefined || reportLimits.unavailable !== undefined) return false;
      return usageReportConfirmsModelCapacity(report, nowMs, model);
    };

    let confirmedProbeAtMs = Number.NEGATIVE_INFINITY;
    let confirmedProbeReport: (typeof reports)[number] | undefined;
    for (const report of reports) {
      if (report.partial) continue;
      const reportLimits = report.usageLimits;
      if (reportLimits === undefined) continue;
      const probeAtMs = Date.parse(usageProbeTime(report) ?? reportLimits.checkedAt);
      if (!Number.isFinite(probeAtMs)) continue;
      if (exhaustedUsageWindow(report, nowMs, selection.model) !== undefined) continue;
      if (reportAffirmativelyCoversModel(report, selection.model)) {
        if (probeAtMs > confirmedProbeAtMs) {
          confirmedProbeAtMs = probeAtMs;
          confirmedProbeReport = report;
        }
      }
    }

    if (typeof projections.getLimitRecoveryCandidates === "function") {
      const candidates = yield* projections
        .getLimitRecoveryCandidates({
          now,
          autoResume: false,
          snooze: false,
          activeLimitsOnly: true,
        })
        .pipe(Effect.orElseSucceed(() => []));
      for (const candidate of candidates) {
        if (candidate.providerInstanceId !== selection.instanceId) continue;
        if (typeof candidate.usageLimitResetAt === "string") {
          const resetMs = Date.parse(candidate.usageLimitResetAt);
          if (Number.isFinite(resetMs) && resetMs <= nowMs) continue;
        }
        const failureAt =
          candidate.latestRunCompletedAt ?? candidate.latestRunRequestedAt ?? candidate.updatedAt;
        const failureAtMs =
          failureAt !== undefined ? DateTime.toEpochMillis(failureAt) : Number.NEGATIVE_INFINITY;
        if (confirmedProbeReport !== undefined && confirmedProbeAtMs > failureAtMs) continue;
        // If a different model failed on a model-scoped window that does not cover `selection.model`
        // and a full probe confirms `selection.model` has capacity, do not block `selection.model`.
        if (
          confirmedProbeReport !== undefined &&
          confirmedProbeReport.usageLimits?.unavailable === undefined &&
          (confirmedProbeReport.usageLimits?.windows.length ?? 0) > 0 &&
          exhausted === undefined &&
          candidate.latestRunModel !== selection.model
        ) {
          const candidateExhausted = exhaustedUsageWindow(
            confirmedProbeReport,
            nowMs,
            candidate.latestRunModel,
          );
          if (
            candidateExhausted !== undefined &&
            !usageWindowAppliesToModel(confirmedProbeReport, candidateExhausted, selection.model)
          ) {
            continue;
          }
        }
        fromChatLimit = true;
        recordReset(candidate.usageLimitResetAt);
      }
    }

    return limited
      ? ({
          limitUntil: latestResetAt,
          retryAtMs: Number.isFinite(latestResetMs) ? latestResetMs : null,
          fromChatLimit,
        } as const)
      : null;
  });

  /**
   * Defers a course whose Git save is in flight without holding `autoWriteGate` so unrelated
   * courses can evaluate and launch immediately. Keyed by `(epoch, lifecycleEpoch, courseUid)` so
   * an expired waiter from an earlier enabled period or before archive/delete never suppresses or
   * revives work, and preserves any newer result's revision and 5-second debounce deadline.
   */
  const deferPendingSave = Effect.fnUntraced(function* (
    courseUid: string,
    workspaceRoot: string,
    epoch: number,
    lifecycleEpoch: number,
    resultRev: number,
  ) {
    const initialState = serverSettings.readAutoWriteState();
    if (
      !initialState.enabled ||
      epoch !== initialState.generation ||
      lifecycleEpoch !== getCourseLifecycleEpoch(courseUid) ||
      isDeletingCourse(courseUid)
    ) {
      return;
    }
    const waiterKey = `${epoch}\u0000${lifecycleEpoch}\u0000${courseUid}`;
    const current = pendingSaveWaiters.get(waiterKey);
    if (current !== undefined) {
      if (resultRev >= current.resultRev) {
        current.workspaceRoot = workspaceRoot;
        current.resultRev = resultRev;
      }
      return;
    }
    const record = { workspaceRoot, resultRev };
    pendingSaveWaiters.set(waiterKey, record);
    yield* FiberSet.run(background)(
      history.whenSaved(workspaceRoot).pipe(
        Effect.andThen(
          serverSettings
            .withSettingsSnapshot((settings) =>
              autoWriteSettingsLock.withPermits(1)(
                Effect.gen(function* () {
                  const latest = pendingSaveWaiters.get(waiterKey);
                  if (latest !== record) return;
                  pendingSaveWaiters.delete(waiterKey);
                  const latestState = serverSettings.readAutoWriteState();
                  if (
                    !settings.autoWriteNextChapter ||
                    !latestState.enabled ||
                    epoch !== latestState.generation ||
                    lifecycleEpoch !== getCourseLifecycleEpoch(courseUid) ||
                    isDeletingCourse(courseUid)
                  ) {
                    return;
                  }
                  const existing = pendingAutoChecks.get(courseUid);
                  if (
                    existing !== undefined &&
                    existing.epoch === epoch &&
                    existing.lifecycleEpoch === lifecycleEpoch &&
                    existing.resultRev > record.resultRev
                  ) {
                    yield* autoWriteDue.invalidate;
                    return;
                  }
                  const dueAtMs =
                    existing !== undefined &&
                    existing.epoch === epoch &&
                    existing.lifecycleEpoch === lifecycleEpoch
                      ? existing.dueAtMs
                      : 0;
                  pendingAutoChecks.set(courseUid, {
                    courseUid,
                    workspaceRoot: record.workspaceRoot,
                    dueAtMs,
                    epoch,
                    lifecycleEpoch,
                    resultRev: record.resultRev,
                  });
                  yield* autoWriteDue.invalidate;
                }),
              ),
            )
            .pipe(Effect.ignore),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("learn automatic chapter writer pending-save waiter failed", {
            courseUid,
            workspaceRoot,
            cause,
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (pendingSaveWaiters.get(waiterKey) === record) {
              pendingSaveWaiters.delete(waiterKey);
            }
          }),
        ),
      ),
    );
  });

  /**
   * Evaluates one course for automatic next-chapter writing under `autoWriteGate` and its
   * per-course lock. Starts the next chapter when all 7 preconditions hold, defers independently
   * when a Git save is pending, waits in memory when only preconditions 5, 6, or 7 block it, and
   * clears any waiting record otherwise.
   */
  const evaluateAutoWriteForWorkspace = Effect.fnUntraced(function* (
    workspaceRoot: string,
    expectedCourseUid: string,
    epoch: number,
    lifecycleEpoch: number,
    resultRev: number,
  ) {
    const entryState = serverSettings.readAutoWriteState();
    if (
      !entryState.enabled ||
      epoch !== entryState.generation ||
      lifecycleEpoch !== getCourseLifecycleEpoch(expectedCourseUid) ||
      isDeletingCourse(expectedCourseUid)
    ) {
      yield* clearWaitingAutoWrite(expectedCourseUid);
      return;
    }
    if (hasSupersededResultRev(expectedCourseUid, resultRev)) {
      yield* clearWaitingAutoWriteIfRev(expectedCourseUid, resultRev);
      return;
    }
    const resolved = yield* overlay.resolveWorkspace(workspaceRoot).pipe(Effect.option);
    if (Option.isNone(resolved)) {
      yield* clearWaitingAutoWrite(expectedCourseUid);
      return;
    }
    const root = resolved.value.root;
    const foundUid = yield* learn
      .findCourseUid({ workspaceRoot: root })
      .pipe(Effect.orElseSucceed(() => ({ isUnreadable: true, courseUid: undefined })));
    const courseUid = foundUid.isUnreadable ? undefined : foundUid.courseUid;
    // Never transfer eligibility to a different course that replaced this folder.
    if (courseUid === undefined || courseUid !== expectedCourseUid) {
      yield* clearWaitingAutoWrite(expectedCourseUid);
      return;
    }

    const initialSettings = Option.getOrUndefined(
      yield* serverSettings.getSettings.pipe(Effect.option),
    );
    const preGateState = serverSettings.readAutoWriteState();
    if (
      initialSettings?.autoWriteNextChapter !== true ||
      !preGateState.enabled ||
      epoch !== preGateState.generation ||
      lifecycleEpoch !== getCourseLifecycleEpoch(courseUid) ||
      isDeletingCourse(courseUid)
    ) {
      yield* clearWaitingAutoWrite(courseUid);
      return;
    }

    // Never block `autoWriteGate` on one course's pending Git save.
    if (yield* history.hasPendingSave(root)) {
      yield* deferPendingSave(courseUid, root, epoch, lifecycleEpoch, resultRev);
      return;
    }

    let shouldDeferSave = false;
    yield* autoWriteGate.withPermits(1)(
      Effect.gen(function* () {
        const settings = Option.getOrUndefined(
          yield* serverSettings.getSettings.pipe(Effect.option),
        );
        const gateState = serverSettings.readAutoWriteState();
        if (
          settings?.autoWriteNextChapter !== true ||
          !gateState.enabled ||
          epoch !== gateState.generation ||
          lifecycleEpoch !== getCourseLifecycleEpoch(courseUid) ||
          isDeletingCourse(courseUid)
        ) {
          yield* clearWaitingAutoWrite(courseUid);
          return;
        }
        const decision = yield* withCourseLock(courseUid)(
          Effect.gen(function* () {
            const lockState = serverSettings.readAutoWriteState();
            const lockNow = yield* DateTime.now;
            if (
              !lockState.enabled ||
              epoch !== lockState.generation ||
              lifecycleEpoch !== getCourseLifecycleEpoch(courseUid) ||
              isDeletingCourse(courseUid)
            ) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }
            if (hasSupersededResultRev(courseUid, resultRev)) {
              yield* clearWaitingAutoWriteIfRev(courseUid, resultRev);
              return null;
            }
            if (yield* history.hasPendingSave(root)) {
              return { _tag: "WaitSave" } as const;
            }
            const treeOption = yield* learn
              .getTree({ workspaceRoot: root, showsResultsIssue: true })
              .pipe(Effect.option);
            if (Option.isNone(treeOption)) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }
            const tree = treeOption.value;
            if (
              tree.resultsIssue !== undefined ||
              (tree.courseUid !== undefined && tree.courseUid !== courseUid)
            ) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }

            // Preconditions 2 & 3: next stage is an unbegun chapter, newest written chapter >= half + practice.
            const plan = learnAutoWritePlan(tree.nodes, tree.clusters ?? []);
            if (plan.kind !== "ready") {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }

            // Precondition 1: registered (not archived, not duplicate copy).
            const identityRead = yield* overlay
              .readIdentity(resolved.value)
              .pipe(Effect.orElseSucceed(() => ({ status: "missing" as const })));
            const entryOption = yield* ensureCourseRegistered({
              courseUid,
              workspaceRoot: root,
              courseId: tree.courseId,
              title: tree.title,
              archivedAt: LearnOverlayService.learnIdentityArchivedAt(
                LearnOverlayService.learnIdentityOf(identityRead),
              ),
            }).pipe(Effect.option);
            if (Option.isNone(entryOption)) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }
            const entry = entryOption.value;
            if (
              entry.archivedAt !== undefined ||
              entry.suppressedAutoStage === plan.stage ||
              (yield* isDuplicateCourse(entry, root))
            ) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }

            // Precondition 4: no writing record (after failure or Stop, wait for a click).
            if (entry.writing !== undefined) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }

            // Precondition 5: no tutor works in this course, and none has an open question there.
            const resolvedProjectId = yield* findLearnCourseProjectId({
              projectId: entry.projectId,
              workspaceRoot: root,
            }).pipe(
              Effect.provideService(ProjectService.ProjectService, projects),
              Effect.orElseSucceed(() => undefined),
            );
            const tutorBusy = yield* isLearnCourseWriting(
              { ...entry, workspaceRoot: root, projectId: resolvedProjectId },
              { includeChildren: true, includePendingRequests: true },
            ).pipe(
              Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
              Effect.orElseSucceed(() => true),
            );
            if (tutorBusy) {
              yield* setWaitingAutoWrite({
                courseUid,
                workspaceRoot: root,
                autoWrite: "tutor-busy",
                retryAtMs: null,
                epoch,
                lifecycleEpoch,
                resultRev,
              });
              return null;
            }

            // Precondition 6: no other automatic chapter is currently open or still stopping on this computer.
            if (yield* hasOtherAutoWriterRunning(courseUid)) {
              yield* setWaitingAutoWrite({
                courseUid,
                workspaceRoot: root,
                autoWrite: "other-course",
                retryAtMs: null,
                epoch,
                lifecycleEpoch,
                resultRev,
              });
              return null;
            }

            // Precondition 7: chosen tutor's limit is not known to be reached; never switch tutors.
            const runtime = yield* pickChapterTutor(entry, resolvedProjectId ?? null);
            if (runtime === undefined) {
              yield* clearWaitingAutoWrite(courseUid);
              return null;
            }
            const knownLimit = yield* findKnownTutorLimit(runtime.modelSelection, lockNow);
            if (knownLimit !== null) {
              yield* setWaitingAutoWrite({
                courseUid,
                workspaceRoot: root,
                autoWrite: { limitUntil: knownLimit.limitUntil },
                retryAtMs: knownLimit.retryAtMs,
                fromChatLimit: knownLimit.fromChatLimit,
                epoch,
                lifecycleEpoch,
                resultRev,
              });
              return null;
            }

            return { _tag: "Ready", stage: plan.stage } as const;
          }),
        );

        if (decision === null) return;
        if (decision._tag === "WaitSave") {
          shouldDeferSave = true;
          return;
        }

        // Launch while holding `autoWriteGate` with `deferOnPendingSave: true` so a racing save
        // yields the gate immediately instead of blocking unrelated courses.
        const outcome = yield* startInternal(
          { workspaceRoot: root, courseUid, stage: decision.stage },
          {
            startedBy: "heurel",
            autoWriteEpoch: epoch,
            lifecycleEpoch,
            resultRev,
            deferOnPendingSave: true,
          },
        ).pipe(
          Effect.catchTags({
            LearnChapterWriteConflictError: (error) =>
              error.reason === "tutor-busy" || error.reason === "tutor-stopping"
                ? setWaitingAutoWrite({
                    courseUid,
                    workspaceRoot: root,
                    autoWrite: "tutor-busy",
                    retryAtMs: null,
                    epoch,
                    lifecycleEpoch,
                    resultRev,
                  }).pipe(Effect.as(undefined))
                : clearWaitingAutoWrite(courseUid).pipe(Effect.as(undefined)),
          }),
          Effect.catchCause((cause) =>
            Effect.logWarning("learn automatic next chapter could not start", {
              courseUid,
              workspaceRoot: root,
              cause,
            }).pipe(Effect.andThen(clearWaitingAutoWrite(courseUid)), Effect.as(undefined)),
          ),
        );
        if (outcome?._tag === "DeferredSave") {
          shouldDeferSave = true;
        }
      }),
    );

    if (shouldDeferSave) {
      yield* deferPendingSave(courseUid, root, epoch, lifecycleEpoch, resultRev);
    }
  });

  const recordResultSaved = Effect.fnUntraced(function* (
    event: LearnService.LearnResultSavedEvent,
  ) {
    yield* autoWriteSettingsLock.withPermits(1)(
      Effect.gen(function* () {
        const resultRev = syncCourseResultRev(event.courseUid, event.revision);
        if (event.invalidateOnly === true) {
          // Progress was removed (e.g. redoCluster): invalidate any in-flight eligibility and
          // clear pending/waiting work without becoming a new automatic launch trigger (R8 H2).
          pendingAutoChecks.delete(event.courseUid);
          yield* clearWaitingAutoWrite(event.courseUid);
          return;
        }
        const state = serverSettings.readAutoWriteState();
        if (
          !event.autoWriteEligible ||
          !state.enabled ||
          event.autoWriteGeneration !== state.generation ||
          isDeletingCourse(event.courseUid)
        ) {
          return;
        }
        const lifecycleEpoch = getCourseLifecycleEpoch(event.courseUid);
        pendingAutoChecks.set(event.courseUid, {
          courseUid: event.courseUid,
          workspaceRoot: event.workspaceRoot,
          dueAtMs: event.savedAtMs + AUTO_WRITE_DEBOUNCE_MS,
          epoch: event.autoWriteGeneration,
          lifecycleEpoch,
          resultRev,
        });
        yield* autoWriteDue.invalidate;
      }),
    );
  });

  const disarmPausedAutoChapters = Effect.fnUntraced(function* (revokedGeneration: number) {
    const entries = yield* registry.list;
    for (const candidate of entries) {
      if (
        candidate.writing === undefined ||
        candidate.writing.startedBy !== "heurel" ||
        !isLearnChapterWritingOpen(candidate.writing)
      ) {
        continue;
      }
      // Serialize with `followLocked` / `maybeAutoArmPausedChapter` through the course lock.
      yield* withCourseLock(candidate.courseUid)(
        Effect.gen(function* () {
          const latestSettings = Option.getOrUndefined(
            yield* serverSettings.getSettings.pipe(Effect.option),
          );
          if (latestSettings?.autoResumeLimitedThreads === true) {
            return;
          }
          const current = (yield* registry.list).find(
            (item) => item.courseUid === candidate.courseUid,
          );
          const writing = current?.writing;
          if (
            writing === undefined ||
            writing.startedBy !== "heurel" ||
            !isLearnChapterWritingOpen(writing)
          ) {
            return;
          }
          const thread = yield* projections
            .findThread(writing.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          if (thread === null || thread.limitRecovery?.autoResume !== true) return;
          const autoArm = readLearnAutoArm(thread.limitRecovery);
          // Preserve an explicit learner re-enablement (no `learnAutoArm` ownership).
          if (autoArm === null) return;
          const armedBeforeRevocation =
            autoArm.generation === undefined || autoArm.generation < revokedGeneration;
          if (latestSettings?.autoWriteNextChapter === true && !armedBeforeRevocation) {
            return;
          }
          const commandId = CommandId.make(
            `learn-auto-disarm:${writing.threadId}:${thread.limitRecovery.runId}:${yield* uuid}`,
          );
          yield* disarmLearnAutoRecovery(
            {
              commandId,
              threadId: writing.threadId,
              expectedRunId: thread.limitRecovery.runId,
              expectedResetAt: thread.limitRecovery.resetAt,
              expectedRequestId: thread.limitRecovery.requestId ?? null,
              revokedGeneration,
            },
            "learn could not turn off auto-resume for a paused chapter",
            candidate.courseUid,
          );
        }),
      );
    }
  });

  let lastDisarmedGeneration = serverSettings.readAutoWriteState().generation;

  const pruneStaleAutoWrite = Effect.fnUntraced(function* (
    state: ServerSettings.AutoWriteSettingsState,
  ) {
    for (const [courseUid, item] of pendingAutoChecks) {
      if (!state.enabled || item.epoch < state.generation) {
        pendingAutoChecks.delete(courseUid);
      }
    }
    const staleWaiting: Array<WaitingAutoWriteRecord> = [];
    for (const [courseUid, item] of waitingAutoWrite) {
      if (!state.enabled || item.epoch < state.generation) {
        waitingAutoWrite.delete(courseUid);
        staleWaiting.push(item);
      }
    }
    for (const item of staleWaiting) {
      yield* PubSub.publish(changes, {
        _tag: "AutoWriteRemoved",
        courseUid: item.courseUid,
        workspaceRoot: item.workspaceRoot,
      });
    }
  });

  const handleSettingsChange = Effect.fnUntraced(function* (settings: ServerSettingsValue) {
    const disarmGeneration = yield* autoWriteSettingsLock.withPermits(1)(
      Effect.gen(function* () {
        const state = serverSettings.readAutoWriteState();
        yield* pruneStaleAutoWrite(state);
        if (state.generation > lastDisarmedGeneration) {
          lastDisarmedGeneration = state.generation;
          return settings.autoResumeLimitedThreads ? null : state.generation;
        }
        if (!settings.autoWriteNextChapter && !settings.autoResumeLimitedThreads) {
          return state.generation;
        }
        return null;
      }),
    );
    if (disarmGeneration !== null) {
      yield* disarmPausedAutoChapters(disarmGeneration);
    }
  });

  const sweepAutoWrite: LearnChapterWriter["Service"]["sweepAutoWrite"] = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* autoWriteDue.isIdle(nowMs)) return;
    const readVersion = yield* autoWriteDue.version;
    const settings = Option.getOrUndefined(yield* serverSettings.getSettings.pipe(Effect.option));
    const currentState = serverSettings.readAutoWriteState();
    if (settings?.autoWriteNextChapter !== true || !currentState.enabled) {
      yield* autoWriteSettingsLock.withPermits(1)(pruneStaleAutoWrite(currentState));
      yield* autoWriteDue.record(readVersion, Infinity, nowMs);
      return;
    }

    activeSweeps += 1;
    yield* Effect.gen(function* () {
      const startChangeVersion = sweepChangeVersion;
      const chatLimitChanged = sweepChangeVersion !== checkedChatLimitVersion;
      checkedChatLimitVersion = sweepChangeVersion;
      const usageChanged = providerUsageVersion !== checkedProviderUsageVersion;
      checkedProviderUsageVersion = providerUsageVersion;

      const toCheck: Array<{
        readonly workspaceRoot: string;
        readonly courseUid: string;
        readonly epoch: number;
        readonly lifecycleEpoch: number;
        readonly resultRev: number;
      }> = [];
      const seenUids = new Set<string>();

      for (const [courseUid, item] of pendingAutoChecks) {
        if (
          item.epoch !== currentState.generation ||
          item.lifecycleEpoch !== getCourseLifecycleEpoch(courseUid) ||
          isDeletingCourse(courseUid)
        ) {
          pendingAutoChecks.delete(courseUid);
          continue;
        }
        if (item.dueAtMs <= nowMs) {
          pendingAutoChecks.delete(courseUid);
          if (!seenUids.has(courseUid)) {
            seenUids.add(courseUid);
            toCheck.push({
              workspaceRoot: item.workspaceRoot,
              courseUid: item.courseUid,
              epoch: item.epoch,
              lifecycleEpoch: item.lifecycleEpoch,
              resultRev: item.resultRev,
            });
          }
        }
      }

      for (const waiting of waitingAutoWrite.values()) {
        if (
          waiting.epoch !== currentState.generation ||
          waiting.lifecycleEpoch !== getCourseLifecycleEpoch(waiting.courseUid) ||
          isDeletingCourse(waiting.courseUid)
        ) {
          continue;
        }
        if (seenUids.has(waiting.courseUid)) continue;
        // Respect a newer qualifying result's unexpired 5-second debounce window (R4 M4).
        if (pendingAutoChecks.has(waiting.courseUid)) continue;
        const isLimitWait = typeof waiting.autoWrite !== "string";
        if (
          isLimitWait &&
          !usageChanged &&
          !(waiting.fromChatLimit === true && chatLimitChanged) &&
          waiting.retryAtMs !== null &&
          waiting.retryAtMs > nowMs
        ) {
          continue;
        }
        seenUids.add(waiting.courseUid);
        toCheck.push({
          workspaceRoot: waiting.workspaceRoot,
          courseUid: waiting.courseUid,
          epoch: waiting.epoch,
          lifecycleEpoch: waiting.lifecycleEpoch,
          resultRev: waiting.resultRev,
        });
      }

      for (const item of toCheck) {
        yield* evaluateAutoWriteForWorkspace(
          item.workspaceRoot,
          item.courseUid,
          item.epoch,
          item.lifecycleEpoch,
          item.resultRev,
        );
      }

      if (sweepChangeVersion !== startChangeVersion) {
        yield* autoWriteDue.invalidate;
        return;
      }

      let nextDueAtMs = Infinity;
      for (const item of pendingAutoChecks.values()) {
        if (item.dueAtMs < nextDueAtMs) nextDueAtMs = item.dueAtMs;
      }
      for (const waiting of waitingAutoWrite.values()) {
        if (waiting.retryAtMs !== null && waiting.retryAtMs < nextDueAtMs) {
          nextDueAtMs = waiting.retryAtMs;
        }
      }
      yield* autoWriteDue.record(readVersion, nextDueAtMs, nowMs);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          activeSweeps -= 1;
        }),
      ),
    );
  }).pipe(Effect.withSpan("LearnChapterWriter.sweepAutoWrite"));

  yield* learn.onResultSaved((event) => recordResultSaved(event));
  const settingsChangesStream = yield* serverSettings.subscribeChanges;

  yield* forkParked(
    Stream.runForEach(settingsChangesStream, (settings) => handleSettingsChange(settings)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("learn automatic chapter writer settings stream failed", { cause }),
      ),
    ),
  );

  const stream: LearnChapterWriter["Service"]["stream"] = (input) => {
    const includeAutoWrite = input?.includeAutoWrite === true;
    return Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so no transition is missed.
        const subscription = yield* PubSub.subscribe(changes);
        const courses = (yield* registry.list).flatMap((entry) => {
          const visible = toVisibleWritingEntry(entry);
          return visible === undefined ? [] : [visible];
        });
        const autoWrite: Array<LearnCourseAutoWriteEntry> = includeAutoWrite
          ? [...waitingAutoWrite.values()].map((item) => ({
              courseUid: item.courseUid,
              workspaceRoot: item.workspaceRoot,
              autoWrite: item.autoWrite,
            }))
          : [];
        const snapshot: LearnWritingStreamEvent = {
          _tag: "Snapshot",
          courses,
          ...(autoWrite.length === 0 ? {} : { autoWrite }),
        };
        const live = includeAutoWrite
          ? Stream.fromSubscription(subscription)
          : Stream.fromSubscription(subscription).pipe(
              Stream.filter(
                (event) => event._tag !== "AutoWriteUpsert" && event._tag !== "AutoWriteRemoved",
              ),
            );
        return Stream.concat(Stream.make(snapshot), live);
      }),
    ).pipe(Stream.scoped);
  };

  const notifyCourseRemoved: LearnChapterWriter["Service"]["notifyCourseRemoved"] = Effect.fn(
    "LearnChapterWriter.notifyCourseRemoved",
  )(function* (courseUid, workspaceRoot) {
    bumpCourseLifecycleEpoch(courseUid);
    for (const [threadId, ownerUid] of trackedAutoThreads.entries()) {
      if (ownerUid === courseUid && !(yield* isAutoFamilyBusy(threadId))) {
        trackedAutoThreads.delete(threadId);
      }
    }
    pendingAutoChecks.delete(courseUid);
    yield* clearWaitingAutoWrite(courseUid);
    yield* publishRemoved(courseUid, workspaceRoot);
    yield* notifyAutoWriteChanged;
  });

  return LearnChapterWriter.of({
    stream,
    withCourseLock,
    start,
    stop,
    follow,
    reconcileOnStart,
    chapterForThread,
    finishMovedCourse,
    closeForArchive,
    closeForArchiveLocked,
    withDeleteGuard,
    markClosedForDelete,
    notifyCourseRemoved,
    sweepAutoWrite,
    notifyAutoWriteChanged,
    notifyProviderUsageChanged,
    isProvisionalThread: registry.isProvisionalThread,
  });
});

export const layer = Layer.effect(LearnChapterWriter, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnChats.layer,
      LearnRegistryRepository.layer,
      LearnOverlayService.layer,
      LearnMapIds.layer,
    ),
  ),
);
