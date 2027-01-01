import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import {
  findLearnCourseAutoWrite,
  findLearnCourseWriting,
  isLearnChapterWritingOpen,
  isLearnChapterWritingPaused,
} from "@heurel/client-runtime/state/learn";
import { squashAtomCommandFailure } from "@heurel/client-runtime/state/runtime";
import { threadLimitNoticeResetAt } from "@heurel/client-runtime/state/thread-execution";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnChapterWriting,
  LearnCourseUid,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  learnAutoWritePlan,
  learnChapters,
  learnStagedLearnerEvidence,
  learnStagedProgress,
  learnStagedStageKey,
  type LearnStagedProgress,
} from "@heurel/shared/learnAuthoring";
import { learnContinueSlug } from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { CheckCircle2Icon, PauseCircleIcon, PenLineIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { limitRecoveryScheduleState } from "~/components/chat/UsageLimitRecoveryBanner";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useDeadlinePassed, useNowAfter } from "~/hooks/useDeadline";
import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { useClientSettings } from "~/hooks/useSettings";
import { cn, newMessageId } from "~/lib/utils";
import { useLearnChapterWriter } from "~/rpc/learn";
import {
  useChildThreadInputs,
  useProjects,
  useQuietThreadShell,
  useQuietThreadShells,
  useServerConfigs,
} from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { formatUpcomingAt } from "~/timestampFormat";

import type { LearnActivityTarget } from "./LearnCourseGeneration";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { useLearnTutorTurnSettled } from "./LearnTutorPane";
import { buildStagedCourseTurn, isLearnTutorThreadWorking } from "./learnTutor.logic";
import { learnChapterError, useLearnWritingState } from "./useLearnLibrary";
import type { LearnTutorController } from "./useLearnTutor";

const READY_BANNER_MS = 4_000;

type StagedTree = Pick<
  LearnTreeSnapshot,
  | "courseId"
  | "courseUid"
  | "title"
  | "workspaceRoot"
  | "nodes"
  | "clusters"
  | "recommendedGoal"
  | "mistakes"
  | "hasMaterial"
  | "updatedAt"
>;

export type LearnCourseWritingStateKind =
  | "planned"
  | "writing"
  | "approval"
  | "question"
  | "paused"
  | "resume-planned"
  | "paused-manual"
  | "unfinished"
  | "stopped"
  | "failed"
  | "repair"
  | "tutor-busy"
  | "ready";

export interface LearnCourseWritingAction {
  readonly label: string;
  readonly ariaLabel: string;
  readonly disabled?: boolean | undefined;
  readonly spinning?: boolean | undefined;
  /** True when clicking this button changes state in place and focus should follow its replacement. */
  readonly preservesFocus?: boolean | undefined;
  readonly onClick: () => void;
}

/** A course still being written in chapters, and the controls for its current chapter write. */
export interface LearnCourseWriting {
  readonly progress:
    | (LearnStagedProgress & {
        readonly next: NonNullable<LearnStagedProgress["next"]>;
      })
    | null;
  /** Active or recently ended server-owned chapter-writing record, if any. */
  readonly record: LearnChapterWriting | null;
  /** The planned or active chapter title; null for a repair or an unnamed chapter. */
  readonly clusterName: string | null;
  readonly state: LearnCourseWritingStateKind;
  readonly working: boolean;
  /** True while a write, stop, or resume RPC is still in flight. */
  readonly busy: boolean;
  readonly serverBacked: boolean;
  /** Why a write cannot start now; null when it can (or is already running). */
  readonly blocked: "no-tutor" | "tutor-busy" | null;
  /** One-line status text shared by course details and the Learn pane. */
  readonly line: string;
  /** Polite live-region text, updated once per state transition and rendered outside buttons. */
  readonly announcement: string;
  /** Main button, or null on limited connections and during the brief ready notice. */
  readonly primaryAction: LearnCourseWritingAction | null;
  /** Quiet secondary button (`Stop` or `View activity`), or null. */
  readonly quietAction: LearnCourseWritingAction | null;
  /** Inline error from the last write, stop, or resume request. */
  readonly error: string | null;
  /** Indicator for the closed course details toggle button. */
  readonly detailsIndicator: "none" | "planned" | "writing" | "attention";
  /** Appended to "Show course details, <summary>" while writing or needing the learner. */
  readonly detailsButtonSummary: string | null;
  readonly chapterHint?: string | undefined;
  /** The written lesson to open while later chapters are written; null when none is open yet. */
  readonly start: { readonly slug: string; readonly title: string } | null;
}

interface TrackedOpenChapter {
  readonly course: string;
  readonly slugs: ReadonlyArray<string>;
  readonly clusterName: string | null;
  readonly isRepair: boolean;
}

interface PendingReadyChapter extends TrackedOpenChapter {
  readonly removedTreeUpdatedAt: string | undefined;
}

function areAllSlugsReady(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  slugs: ReadonlyArray<string>,
): boolean {
  if (slugs.length === 0) return false;
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  return slugs.every((slug) => {
    const node = bySlug.get(slug);
    return node !== undefined && node.readiness !== "planned" && node.readiness !== "needs-repair";
  });
}

function countReadySlugs(
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  slugs: ReadonlyArray<string>,
): number {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  let ready = 0;
  for (const slug of slugs) {
    const node = bySlug.get(slug);
    if (node !== undefined && node.readiness !== "planned" && node.readiness !== "needs-repair") {
      ready += 1;
    }
  }
  return ready;
}

/**
 * Planned lessons are an outline until their chapter is written. One owner per course view,
 * backed by the server's `LearnChapterWriter` when supported and falling back to the legacy
 * client-sent turn on older servers.
 */
export function useLearnCourseWriting({
  environmentId,
  projectId = null,
  tree,
  tutor,
  onStageSent,
  onCourseChanged,
  onOpenActivity,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId?: ProjectId | null | undefined;
  readonly tree: StagedTree | null;
  readonly tutor: LearnTutorController;
  readonly onStageSent?: (() => void) | undefined;
  readonly onCourseChanged?: (() => void) | undefined;
  readonly onOpenActivity?: ((target: LearnActivityTarget) => void) | undefined;
}): LearnCourseWriting | null {
  const gt = useGT();
  const m = useMessages();
  const writer = useLearnChapterWriter(environmentId);
  const writingMap = useLearnWritingState(environmentId);
  const serverConfigs = useServerConfigs();
  const serverConfig = environmentId !== null ? serverConfigs.get(environmentId) : undefined;
  const autoWriteSupported =
    serverConfig?.environment.capabilities.learnAutoWriteNextChapter === true;
  const autoWriteOn = autoWriteSupported && serverConfig?.settings.autoWriteNextChapter === true;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const [pendingAction, setPendingAction] = useState<{
    readonly course: string;
    readonly kind: "start" | "stop" | "resume";
  } | null>(null);
  const [actionError, setActionError] = useState<{
    readonly course: string;
    readonly message: string;
  } | null>(null);
  // Legacy fallback state for servers without `learnChapterWriter`.
  const [legacySent, setLegacySent] = useState<{
    readonly course: string;
    readonly key: string;
    readonly threadId: ThreadId;
  } | null>(null);
  const [trackedOpen, setTrackedOpen] = useState<TrackedOpenChapter | null>(null);
  const [pendingReady, setPendingReady] = useState<PendingReadyChapter | null>(null);
  const [readyBanner, setReadyBanner] = useState<{
    readonly course: string;
    readonly clusterName: string | null;
    readonly isRepair: boolean;
  } | null>(null);
  const [pendingCourseRefresh, setPendingCourseRefresh] = useState<{
    readonly course: string;
  } | null>(null);
  const [pendingStageSent, setPendingStageSent] = useState<{
    readonly course: string;
  } | null>(null);
  const [announced, setAnnounced] = useState<{
    readonly course: string;
    readonly line: string;
  } | null>(null);
  const [prevLineState, setPrevLineState] = useState<{
    readonly course: string | null;
    readonly line: string;
  }>({ course: null, line: "" });

  const courseUid: LearnCourseUid | undefined = tree?.courseUid;
  const course = tree === null ? null : `${tree.workspaceRoot}\u0000${tree.courseId}`;
  const serverBacked = writer.supported && courseUid !== undefined && environmentId !== null;
  const record =
    serverBacked && tree !== null
      ? (findLearnCourseWriting(writingMap, {
          courseUid,
          workspaceRoot: tree.workspaceRoot,
        }) ?? null)
      : null;
  const serverAutoWrite =
    serverBacked && autoWriteOn && tree !== null
      ? (findLearnCourseAutoWrite(writingMap, {
          courseUid,
          workspaceRoot: tree.workspaceRoot,
        }) ?? null)
      : null;
  const recordOpen = isLearnChapterWritingOpen(record ?? undefined);

  const legacyOwnRun =
    !serverBacked && legacySent !== null && legacySent.course === course ? legacySent : null;
  const activeThreadId = serverBacked
    ? (record?.threadId ?? null)
    : (legacyOwnRun?.threadId ?? null);
  const threadRef =
    environmentId !== null && activeThreadId !== null
      ? scopeThreadRef(environmentId, activeThreadId)
      : null;
  const shell = useQuietThreadShell(threadRef);
  const childInputs = useChildThreadInputs(serverBacked && recordOpen ? threadRef : null);
  const attention =
    serverBacked && recordOpen ? resolvePendingThreadAttention(shell, childInputs) : null;
  const canOperateAttention = useEnvironmentScope(
    attention?.thread.environmentId ?? environmentId,
    AuthOrchestrationOperateScope,
  );
  useOpenThreadFamily(serverBacked && recordOpen ? threadRef : null, shell === null);

  const projects = useProjects();
  const effectiveProjectId =
    projectId ??
    (environmentId !== null && tree !== null
      ? (projects.find(
          (project) =>
            project.environmentId === environmentId &&
            isSameLearnWorkspaceRoot(project.workspaceRoot, tree.workspaceRoot),
        )?.id ?? null)
      : null);

  const allThreads = useQuietThreadShells(
    false,
    serverBacked && environmentId !== null && effectiveProjectId !== null,
  );
  const tutorWorkingInCourse =
    tutor.busy ||
    (serverBacked &&
      environmentId !== null &&
      effectiveProjectId !== null &&
      allThreads.some(
        (candidate) =>
          candidate.environmentId === environmentId &&
          candidate.projectId === effectiveProjectId &&
          candidate.deletedAt === null &&
          candidate.id !== record?.threadId &&
          (isLearnTutorThreadWorking(candidate.source.status) ||
            (candidate.pendingBackgroundTasks?.length ?? 0) > 0),
      ));

  const fireCourseChanged = useEffectEvent(() => {
    onCourseChanged?.();
  });
  const fireStageSent = useEffectEvent(() => {
    onStageSent?.();
  });
  useLearnTutorTurnSettled(serverBacked && recordOpen ? threadRef : null, fireCourseChanged);

  const recordSignature =
    record === null
      ? ""
      : `${record.threadId}\u0000${record.stage}\u0000${record.closedAt ?? ""}\u0000${record.ended?.outcome ?? ""}\u0000${record.ended?.at ?? ""}`;
  const prevRecordRef = useRef<{ readonly course: string | null; readonly sig: string } | null>(
    null,
  );
  const handledRefreshRef = useRef<{ readonly course: string } | null>(null);
  const handledStageSentRef = useRef<{ readonly course: string } | null>(null);

  if (pendingCourseRefresh !== null && pendingCourseRefresh.course !== course) {
    setPendingCourseRefresh(null);
  }
  if (pendingStageSent !== null && pendingStageSent.course !== course) {
    setPendingStageSent(null);
  }

  // Track open chapter -> removed -> all slugs ready in render state so no effect calls setState synchronously.
  if (!serverBacked || course === null) {
    if (trackedOpen !== null) setTrackedOpen(null);
    if (pendingReady !== null) setPendingReady(null);
    if (readyBanner !== null) setReadyBanner(null);
  } else if (
    record !== null &&
    (record.ended === undefined || (record.ended.outcome === "stopped" && record.slugs.length > 0))
  ) {
    const nextTracked: TrackedOpenChapter = {
      course,
      slugs: record.slugs,
      clusterName: record.clusterTitle ?? null,
      isRepair: record.stage.startsWith("repair:"),
    };
    if (
      trackedOpen === null ||
      trackedOpen.course !== nextTracked.course ||
      trackedOpen.clusterName !== nextTracked.clusterName ||
      trackedOpen.isRepair !== nextTracked.isRepair ||
      trackedOpen.slugs.join("\u0000") !== nextTracked.slugs.join("\u0000")
    ) {
      setTrackedOpen(nextTracked);
    }
    if (pendingReady !== null) setPendingReady(null);
    if (record.ended === undefined && readyBanner?.course === course) setReadyBanner(null);
  } else if (record !== null && record.ended !== undefined) {
    if (trackedOpen !== null) setTrackedOpen(null);
    if (pendingReady !== null) setPendingReady(null);
  } else if (trackedOpen !== null && trackedOpen.course === course) {
    if (tree !== null && areAllSlugsReady(tree.nodes, trackedOpen.slugs)) {
      setReadyBanner({
        course,
        clusterName: trackedOpen.clusterName,
        isRepair: trackedOpen.isRepair,
      });
      setPendingReady(null);
    } else {
      setPendingReady({ ...trackedOpen, removedTreeUpdatedAt: tree?.updatedAt });
    }
    setTrackedOpen(null);
  } else if (trackedOpen !== null && trackedOpen.course !== course) {
    setTrackedOpen(null);
  } else if (pendingReady !== null && pendingReady.course === course && tree !== null) {
    if (areAllSlugsReady(tree.nodes, pendingReady.slugs)) {
      setReadyBanner({
        course,
        clusterName: pendingReady.clusterName,
        isRepair: pendingReady.isRepair,
      });
      setPendingReady(null);
    } else if (tree.updatedAt !== pendingReady.removedTreeUpdatedAt) {
      setPendingReady(null);
    }
  } else if (pendingReady !== null && pendingReady.course !== course) {
    setPendingReady(null);
  }

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- reloads the course tree when its server chapter-writing record changes
  useEffect(() => {
    if (!serverBacked || course === null) {
      prevRecordRef.current = null;
      return;
    }
    const prev = prevRecordRef.current;
    prevRecordRef.current = { course, sig: recordSignature };
    if (prev !== null && prev.course === course && prev.sig !== recordSignature) {
      fireCourseChanged();
    }
  }, [serverBacked, course, recordSignature]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- forwards in-flight RPC refresh requests only when the learner is still viewing the same course
  useEffect(() => {
    if (pendingCourseRefresh === null || pendingCourseRefresh.course !== course) return;
    if (handledRefreshRef.current === pendingCourseRefresh) return;
    handledRefreshRef.current = pendingCourseRefresh;
    fireCourseChanged();
  }, [course, pendingCourseRefresh]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- forwards legacy stage-sent notifications only when the learner is still viewing the same course
  useEffect(() => {
    if (pendingStageSent === null || pendingStageSent.course !== course) return;
    if (handledStageSentRef.current === pendingStageSent) return;
    handledStageSentRef.current = pendingStageSent;
    fireStageSent();
  }, [course, pendingStageSent]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- clears the brief "Functions is ready" notice after a moment so the next chapter or nothing appears
  useEffect(() => {
    if (readyBanner === null) return;
    const timer = window.setTimeout(() => {
      setReadyBanner(null);
    }, READY_BANNER_MS);
    return () => window.clearTimeout(timer);
  }, [readyBanner]);

  const snoozedUntil = shell?.snoozedUntil ?? null;
  const autoWriteLimitUntil =
    serverAutoWrite !== null && typeof serverAutoWrite !== "string"
      ? serverAutoWrite.limitUntil
      : null;
  const wakeTimeIso = snoozedUntil ?? autoWriteLimitUntil;
  const now = useNowAfter(wakeTimeIso ? Date.parse(wakeTimeIso) : null);
  const resetAt = shell ? threadLimitNoticeResetAt(shell, now) : null;
  const resetPassed = useDeadlinePassed(resetAt ? Date.parse(resetAt) : null);

  const rawProgress = tree === null ? null : learnStagedProgress(tree.nodes, tree.clusters ?? []);
  const progress =
    rawProgress !== null && rawProgress.next !== null
      ? { ...rawProgress, next: rawProgress.next }
      : null;

  const activeReadyBanner =
    serverBacked && readyBanner !== null && readyBanner.course === course && record === null
      ? readyBanner
      : null;

  const startSlug = tree === null ? null : learnContinueSlug(tree);
  const startNode = tree === null ? undefined : tree.nodes.find((node) => node.slug === startSlug);
  const startTarget = startNode ? { slug: startNode.slug, title: startNode.title } : null;
  const errorMessage = actionError?.course === course ? actionError.message : null;
  const activePending =
    course !== null && pendingAction !== null && pendingAction.course === course
      ? pendingAction.kind
      : null;

  let resolved: Omit<LearnCourseWriting, "announcement"> | null = null;

  if (tree !== null && course !== null) {
    if (!serverBacked) {
      // Legacy client-side path for older servers without `learnChapterWriter`.
      if (progress !== null) {
        const next = progress.next;
        const stageKey = `${course}\u0000${learnStagedStageKey(progress)}`;
        const working =
          activePending === "start" || isLearnTutorThreadWorking(shell?.source.status ?? null);
        const retry = legacyOwnRun?.key === stageKey && !working;
        const clusterName =
          next.kind === "continue" && next.cluster ? (next.cluster.title ?? next.cluster.id) : null;
        const blocked = working
          ? null
          : !tutor.canUseTutor
            ? "no-tutor"
            : tutor.busy
              ? "tutor-busy"
              : null;
        const runLegacy = async () => {
          const turn = buildStagedCourseTurn({
            workspaceRoot: tree.workspaceRoot,
            courseTitle: tree.title,
            nodes: tree.nodes,
            progress,
            learner: learnStagedLearnerEvidence(tree.nodes, tree.mistakes ?? [], next.slugs),
            hasMaterial: tree.hasMaterial,
          });
          if (turn === null) return;
          setPendingAction({ course, kind: "start" });
          const threadId = await tutor.sendToTutor({
            prompt: turn.prompt,
            titleSeed: `Course: ${tree.title}`,
            forceNewThread: true,
            learnContext: turn.brief,
          });
          setPendingAction((current) => (current?.course === course ? null : current));
          if (threadId !== null) {
            setLegacySent({ course, key: stageKey, threadId });
            setPendingStageSent({ course });
          }
        };
        const isRepair = next.kind === "repair";
        const count = next.slugs.length;
        const buttonLabel = isRepair
          ? retry
            ? gt`Try again`
            : gt`Repair`
          : retry
            ? gt`Try again`
            : gt`Write now`;
        const buttonAriaLabel = isRepair
          ? retry
            ? gt`Try repairing lessons again`
            : gt`${plural({ count }, { "=1": "Repair 1 lesson", other: part`Repair ${{ count }} lessons` })}`
          : retry
            ? clusterName
              ? gt`Try writing ${{ chapter: clusterName }} again`
              : gt`Try writing next chapter again`
            : clusterName
              ? gt`Write chapter ${{ chapter: clusterName }}`
              : gt`Write next chapter`;
        const line = working
          ? isRepair
            ? gt`Repairing lessons…`
            : clusterName
              ? gt`Writing ${{ chapter: clusterName }}…`
              : gt`Writing next chapter…`
          : isRepair
            ? gt`${plural({ count }, { "=1": "1 lesson needs repair.", other: part`${{ count }} lessons need repair.` })}`
            : blocked === "tutor-busy"
              ? gt`Your tutor is working in this course.`
              : clusterName
                ? gt`Next chapter · ${{ chapter: clusterName }}`
                : gt`Next chapter`;
        const state: LearnCourseWritingStateKind = working
          ? "writing"
          : isRepair
            ? "repair"
            : blocked === "tutor-busy"
              ? "tutor-busy"
              : "planned";
        resolved = {
          progress,
          record: null,
          clusterName,
          state,
          working,
          busy: activePending !== null,
          serverBacked: false,
          blocked,
          line,
          primaryAction: {
            label: working ? gt`Writing…` : buttonLabel,
            ariaLabel: working ? line : buttonAriaLabel,
            disabled: working || blocked !== null,
            spinning: working,
            preservesFocus: true,
            onClick: () => void runLegacy(),
          },
          quietAction: null,
          error: null,
          detailsIndicator: working ? "writing" : isRepair ? "attention" : "planned",
          detailsButtonSummary: working
            ? isRepair
              ? gt`repairing lessons`
              : clusterName
                ? gt`writing ${{ chapter: clusterName }}`
                : gt`writing next chapter`
            : isRepair
              ? gt`${plural({ count }, { "=1": "1 lesson needs repair", other: part`${{ count }} lessons need repair` })}`
              : null,
          start: startTarget,
        };
      }
    } else if (activeReadyBanner !== null) {
      const line = activeReadyBanner.isRepair
        ? gt`Lessons are repaired.`
        : activeReadyBanner.clusterName
          ? gt`${{ chapter: activeReadyBanner.clusterName }} is ready.`
          : gt`Next chapter is ready.`;
      resolved = {
        progress,
        record: null,
        clusterName: activeReadyBanner.clusterName,
        state: "ready",
        working: false,
        busy: false,
        serverBacked: true,
        blocked: null,
        line,
        primaryAction: null,
        quietAction: null,
        error: null,
        detailsIndicator: "none",
        detailsButtonSummary: null,
        start: startTarget,
      };
    } else if (record !== null || progress !== null) {
      const isRepair = record
        ? record.stage.startsWith("repair:")
        : progress?.next.kind === "repair";
      const clusterName = record
        ? (record.clusterTitle ?? null)
        : progress?.next.kind === "continue" && progress.next.cluster
          ? (progress.next.cluster.title ?? progress.next.cluster.id)
          : null;
      const canOperate = writer.canOperate;
      const busy = activePending !== null;

      const startChapter = async () => {
        if (!progress || !courseUid || busy) return;
        const stage = learnStagedStageKey(progress);
        if (!stage) return;
        setPendingAction({ course, kind: "start" });
        setActionError(null);
        const result = await writer.writeNextChapter({
          workspaceRoot: tree.workspaceRoot,
          courseUid,
          stage,
        });
        setPendingAction((current) => (current?.course === course ? null : current));
        if (!result.ok) {
          setActionError({ course, message: learnChapterError(gt, result) });
          return;
        }
        if (result.data._tag === "Stale") {
          setPendingCourseRefresh({ course });
        }
      };

      const stopChapter = async () => {
        if (!courseUid || busy) return;
        setPendingAction({ course, kind: "stop" });
        setActionError(null);
        const result = await writer.stopChapter({
          workspaceRoot: tree.workspaceRoot,
          courseUid,
        });
        setPendingAction((current) => (current?.course === course ? null : current));
        if (!result.ok) {
          setActionError({ course, message: learnChapterError(gt, result) });
          return;
        }
        if (result.data.writing === undefined) {
          setPendingCourseRefresh({ course });
        }
      };

      const viewActivityAriaLabel = isRepair
        ? gt`View creation activity for repair`
        : clusterName
          ? gt`View creation activity for ${{ chapter: clusterName }}`
          : gt`View creation activity for next chapter`;

      const stopAriaLabel = isRepair
        ? gt`Stop repairing lessons`
        : clusterName
          ? gt`Stop writing ${{ chapter: clusterName }}`
          : gt`Stop writing next chapter`;

      const tryAgainAriaLabel = isRepair
        ? gt`Try repairing lessons again`
        : clusterName
          ? gt`Try writing ${{ chapter: clusterName }} again`
          : gt`Try writing next chapter again`;

      const stopAction: LearnCourseWritingAction | null =
        canOperate && record !== null
          ? {
              label: gt`Stop`,
              ariaLabel: stopAriaLabel,
              disabled: busy || record.closedAt !== undefined,
              preservesFocus: true,
              onClick: () => void stopChapter(),
            }
          : null;

      const openActivityAction = (target: LearnActivityTarget, label: string, ariaLabel: string) =>
        onOpenActivity
          ? {
              label,
              ariaLabel,
              disabled: false,
              preservesFocus: false,
              onClick: () => onOpenActivity(target),
            }
          : null;

      if (record !== null && record.ended !== undefined) {
        const outcome = record.ended.outcome;
        const ready = countReadySlugs(tree.nodes, record.slugs);
        const total = record.slugs.length;
        const line =
          outcome === "unfinished"
            ? isRepair
              ? gt`Repair isn't finished. ${{ ready }} of ${{ total }} lessons are ready.`
              : clusterName
                ? gt`${{ chapter: clusterName }} isn't finished. ${{ ready }} of ${{ total }} lessons are ready.`
                : gt`Next chapter isn't finished. ${{ ready }} of ${{ total }} lessons are ready.`
            : outcome === "stopped"
              ? isRepair
                ? gt`Repair stopped.`
                : clusterName
                  ? gt`Writing ${{ chapter: clusterName }} stopped.`
                  : gt`Writing next chapter stopped.`
              : isRepair
                ? gt`Repair failed.`
                : clusterName
                  ? gt`Writing ${{ chapter: clusterName }} failed.`
                  : gt`Writing next chapter failed.`;
        const detailsButtonSummary =
          outcome === "unfinished"
            ? isRepair
              ? gt`repair isn't finished`
              : clusterName
                ? gt`${{ chapter: clusterName }} isn't finished`
                : gt`next chapter isn't finished`
            : outcome === "stopped"
              ? isRepair
                ? gt`repair stopped`
                : clusterName
                  ? gt`writing ${{ chapter: clusterName }} stopped`
                  : gt`writing next chapter stopped`
              : isRepair
                ? gt`repair failed`
                : clusterName
                  ? gt`writing ${{ chapter: clusterName }} failed`
                  : gt`writing next chapter failed`;
        const state: LearnCourseWritingStateKind =
          outcome === "unfinished" ? "unfinished" : outcome === "stopped" ? "stopped" : "failed";
        resolved = {
          progress,
          record,
          clusterName,
          state,
          working: false,
          busy,
          serverBacked: true,
          blocked: tutorWorkingInCourse ? "tutor-busy" : null,
          line,
          primaryAction:
            canOperate && progress !== null
              ? {
                  label: gt`Try again`,
                  ariaLabel: tryAgainAriaLabel,
                  disabled: busy || tutorWorkingInCourse,
                  spinning: activePending === "start",
                  preservesFocus: true,
                  onClick: () => void startChapter(),
                }
              : null,
          quietAction: canOperate
            ? openActivityAction(
                { threadId: record.threadId },
                gt`View activity`,
                viewActivityAriaLabel,
              )
            : null,
          error: errorMessage,
          detailsIndicator: "attention",
          detailsButtonSummary,
          start: startTarget,
        };
      } else if (record !== null && attention !== null) {
        const isApproval = attention.kind === "approval";
        const line = isApproval
          ? isRepair
            ? gt`Repair needs your OK.`
            : clusterName
              ? gt`${{ chapter: clusterName }} needs your OK.`
              : gt`Next chapter needs your OK.`
          : isRepair
            ? gt`Your tutor has a question about the repair.`
            : clusterName
              ? gt`Your tutor has a question about ${{ chapter: clusterName }}.`
              : gt`Your tutor has a question about the next chapter.`;
        const detailsButtonSummary = isApproval
          ? isRepair
            ? gt`repair needs your OK`
            : clusterName
              ? gt`${{ chapter: clusterName }} needs your OK`
              : gt`next chapter needs your OK`
          : isRepair
            ? gt`your tutor has a question about the repair`
            : clusterName
              ? gt`your tutor has a question about ${{ chapter: clusterName }}`
              : gt`your tutor has a question about the next chapter`;
        const primaryAriaLabel = isApproval
          ? isRepair
            ? gt`Review request for repair`
            : clusterName
              ? gt`Review request for ${{ chapter: clusterName }}`
              : gt`Review request for next chapter`
          : isRepair
            ? gt`Answer question about repair`
            : clusterName
              ? gt`Answer question about ${{ chapter: clusterName }}`
              : gt`Answer question about next chapter`;
        resolved = {
          progress,
          record,
          clusterName,
          state: isApproval ? "approval" : "question",
          working: true,
          busy,
          serverBacked: true,
          blocked: null,
          line,
          primaryAction:
            canOperateAttention && onOpenActivity
              ? {
                  label: isApproval ? gt`Review request` : gt`Answer question`,
                  ariaLabel: primaryAriaLabel,
                  disabled: false,
                  preservesFocus: false,
                  onClick: () =>
                    onOpenActivity({
                      threadId: record.threadId,
                      initialThreadRef: attention.thread,
                      focusRequest: attention.kind,
                    }),
                }
              : null,
          quietAction: stopAction,
          error: errorMessage,
          detailsIndicator: "attention",
          detailsButtonSummary,
          start: startTarget,
        };
      } else if (record !== null && isLearnChapterWritingPaused(record, shell) && shell !== null) {
        const latestRun = shell.latestRun;
        const settled = shell.settledOverride === "settled";
        const requestPending = shell.hasPendingApprovals || shell.hasPendingUserInput;
        const schedule =
          latestRun !== null
            ? limitRecoveryScheduleState({
                runId: latestRun.runId,
                resetAt,
                stoppedAt: latestRun.completedAt ?? latestRun.requestedAt ?? shell.updatedAt,
                settled,
                requestPending,
                recovery: shell.limitRecovery ?? null,
                snoozedUntil,
              })
            : null;
        const scheduled = schedule?.resumes === true;
        const shownAt = scheduled ? schedule.displayAt : resetAt;
        const when = shownAt ? formatUpcomingAt(shownAt, timestampFormat, now, undefined, m) : "";
        const hasFutureReset =
          !scheduled &&
          !resetPassed &&
          Boolean(resetAt) &&
          when.length > 0 &&
          schedule?.canSchedule === true;
        const manual = !scheduled && !hasFutureReset;

        const resumeChapter = async () => {
          if (busy || !latestRun || !environmentId) return;
          setPendingAction({ course, kind: "resume" });
          setActionError(null);
          const result =
            manual || !resetAt
              ? await startTurn({
                  environmentId,
                  input: {
                    threadId: shell.id,
                    manualContinuationOfRunId: latestRun.runId,
                    modelSelection: shell.modelSelection,
                    message: {
                      messageId: newMessageId(),
                      role: "user",
                      text: "",
                      attachments: [],
                    },
                    runtimeMode: shell.runtimeMode,
                    interactionMode: shell.interactionMode,
                    dispatchMode: "start",
                  },
                })
              : await updateMetadata({
                  environmentId,
                  input: {
                    threadId: shell.id,
                    limitRecovery: {
                      runId: latestRun.runId,
                      resetAt,
                      autoResume: !scheduled,
                    },
                  },
                });
          setPendingAction((current) => (current?.course === course ? null : current));
          if (result._tag === "Failure") {
            setActionError({
              course,
              message:
                thrownErrorMessage(squashAtomCommandFailure(result), m) ??
                (manual ? gt`Could not resume writing.` : gt`Could not change auto-resume.`),
            });
          }
        };

        const line =
          scheduled && when.length > 0
            ? isRepair
              ? gt`Repair resumes ${{ when }}.`
              : clusterName
                ? gt`${{ chapter: clusterName }} resumes ${{ when }}.`
                : gt`Next chapter resumes ${{ when }}.`
            : hasFutureReset
              ? isRepair
                ? gt`Repair paused. Limit resets ${{ when }}.`
                : clusterName
                  ? gt`${{ chapter: clusterName }} paused. Limit resets ${{ when }}.`
                  : gt`Next chapter paused. Limit resets ${{ when }}.`
              : isRepair
                ? gt`Repair paused.`
                : clusterName
                  ? gt`${{ chapter: clusterName }} paused.`
                  : gt`Next chapter paused.`;
        const detailsButtonSummary =
          scheduled && when.length > 0
            ? isRepair
              ? gt`repair resumes ${{ when }}`
              : clusterName
                ? gt`${{ chapter: clusterName }} resumes ${{ when }}`
                : gt`next chapter resumes ${{ when }}`
            : isRepair
              ? gt`repair paused`
              : clusterName
                ? gt`${{ chapter: clusterName }} paused`
                : gt`next chapter paused`;
        const state: LearnCourseWritingStateKind = scheduled
          ? "resume-planned"
          : hasFutureReset
            ? "paused"
            : "paused-manual";
        const canResume =
          canOperate &&
          latestRun !== null &&
          !settled &&
          !requestPending &&
          (manual || schedule?.canSchedule === true);
        const primaryLabel = scheduled
          ? gt`Cancel auto-resume`
          : manual
            ? gt`Resume now`
            : gt`Resume at reset`;
        const primaryAriaLabel = scheduled
          ? isRepair
            ? gt`Cancel auto-resume for repair`
            : clusterName
              ? gt`Cancel auto-resume for ${{ chapter: clusterName }}`
              : gt`Cancel auto-resume for next chapter`
          : manual
            ? isRepair
              ? gt`Resume repairing lessons now`
              : clusterName
                ? gt`Resume writing ${{ chapter: clusterName }} now`
                : gt`Resume writing next chapter now`
            : isRepair
              ? gt`Resume repairing lessons at reset`
              : clusterName
                ? gt`Resume writing ${{ chapter: clusterName }} at reset`
                : gt`Resume writing next chapter at reset`;
        resolved = {
          progress,
          record,
          clusterName,
          state,
          working: false,
          busy,
          serverBacked: true,
          blocked: null,
          line,
          primaryAction: canResume
            ? {
                label: primaryLabel,
                ariaLabel: primaryAriaLabel,
                disabled: busy,
                spinning: activePending === "resume",
                preservesFocus: true,
                onClick: () => void resumeChapter(),
              }
            : null,
          quietAction: stopAction,
          error: errorMessage,
          detailsIndicator: scheduled ? "writing" : "attention",
          detailsButtonSummary,
          start: startTarget,
        };
      } else if (record !== null || activePending === "start") {
        const line = isRepair
          ? gt`Repairing lessons…`
          : clusterName
            ? gt`Writing ${{ chapter: clusterName }}…`
            : gt`Writing next chapter…`;
        const detailsButtonSummary = isRepair
          ? gt`repairing lessons`
          : clusterName
            ? gt`writing ${{ chapter: clusterName }}`
            : gt`writing next chapter`;
        resolved = {
          progress,
          record,
          clusterName,
          state: "writing",
          working: true,
          busy,
          serverBacked: true,
          blocked: null,
          line,
          primaryAction:
            canOperate && record !== null
              ? openActivityAction(
                  { threadId: record.threadId },
                  gt`View activity`,
                  viewActivityAriaLabel,
                )
              : canOperate
                ? {
                    label: gt`Writing…`,
                    ariaLabel: line,
                    disabled: true,
                    spinning: true,
                    preservesFocus: true,
                    onClick: () => {},
                  }
                : null,
          quietAction: stopAction,
          error: errorMessage,
          detailsIndicator: "writing",
          detailsButtonSummary,
          start: startTarget,
        };
      } else if (progress !== null) {
        const count = progress.next.slugs.length;
        if (isRepair) {
          const line = gt`${plural({ count }, { "=1": "1 lesson needs repair.", other: part`${{ count }} lessons need repair.` })}`;
          resolved = {
            progress,
            record: null,
            clusterName: null,
            state: "repair",
            working: false,
            busy,
            serverBacked: true,
            blocked: tutorWorkingInCourse ? "tutor-busy" : null,
            line,
            primaryAction: canOperate
              ? {
                  label: gt`Repair`,
                  ariaLabel: gt`${plural({ count }, { "=1": "Repair 1 lesson", other: part`Repair ${{ count }} lessons` })}`,
                  disabled: busy || tutorWorkingInCourse,
                  preservesFocus: true,
                  onClick: () => void startChapter(),
                }
              : null,
            quietAction: null,
            error: errorMessage,
            detailsIndicator: "attention",
            detailsButtonSummary: gt`${plural({ count }, { "=1": "1 lesson needs repair", other: part`${{ count }} lessons need repair` })}`,
            start: startTarget,
          };
        } else if (serverAutoWrite !== null) {
          let line: string;
          if (serverAutoWrite === "tutor-busy") {
            line = clusterName
              ? gt`${{ chapter: clusterName }} will start when your tutor is free.`
              : gt`Next chapter will start when your tutor is free.`;
          } else if (serverAutoWrite === "other-course") {
            line = clusterName
              ? gt`${{ chapter: clusterName }} will start after another course's chapter.`
              : gt`Next chapter will start after another course's chapter.`;
          } else {
            const when = serverAutoWrite.limitUntil
              ? formatUpcomingAt(serverAutoWrite.limitUntil, timestampFormat, now, undefined, m)
              : "";
            line =
              when.length > 0
                ? clusterName
                  ? gt`${{ chapter: clusterName }} waits until your limit resets ${{ when }}.`
                  : gt`Next chapter waits until your limit resets ${{ when }}.`
                : clusterName
                  ? gt`${{ chapter: clusterName }} waits until your limit resets.`
                  : gt`Next chapter waits until your limit resets.`;
          }
          resolved = {
            progress,
            record: null,
            clusterName,
            state:
              serverAutoWrite === "tutor-busy" && tutorWorkingInCourse ? "tutor-busy" : "planned",
            working: false,
            busy,
            serverBacked: true,
            blocked: tutorWorkingInCourse ? "tutor-busy" : null,
            line,
            primaryAction: canOperate
              ? {
                  label: gt`Write now`,
                  ariaLabel: clusterName
                    ? gt`Write chapter ${{ chapter: clusterName }}`
                    : gt`Write next chapter`,
                  disabled: busy || tutorWorkingInCourse,
                  preservesFocus: true,
                  onClick: () => void startChapter(),
                }
              : null,
            quietAction: null,
            error: errorMessage,
            detailsIndicator: "planned",
            detailsButtonSummary: null,
            start: startTarget,
          };
        } else if (tutorWorkingInCourse) {
          resolved = {
            progress,
            record: null,
            clusterName,
            state: "tutor-busy",
            working: false,
            busy,
            serverBacked: true,
            blocked: "tutor-busy",
            line: gt`Your tutor is working in this course.`,
            primaryAction: canOperate
              ? {
                  label: gt`Write now`,
                  ariaLabel: clusterName
                    ? gt`Write chapter ${{ chapter: clusterName }}`
                    : gt`Write next chapter`,
                  disabled: true,
                  preservesFocus: true,
                  onClick: () => void startChapter(),
                }
              : null,
            quietAction: null,
            error: errorMessage,
            detailsIndicator: "planned",
            detailsButtonSummary: null,
            start: startTarget,
          };
        } else {
          const autoPlan = autoWriteOn
            ? learnAutoWritePlan(tree.nodes, tree.clusters ?? [])
            : { kind: "ineligible" as const };
          const latestName =
            autoPlan.kind !== "ineligible"
              ? autoPlan.latestCluster?.title?.trim() || autoPlan.latestCluster?.id.trim() || null
              : null;
          let line: string;
          let chapterHint: string | undefined;
          if (autoPlan.kind === "needs-both") {
            line =
              clusterName && latestName
                ? gt`${{ next: clusterName }} starts when you finish half of ${{ latest: latestName }}, including a quiz or exercise.`
                : clusterName
                  ? gt`${{ next: clusterName }} starts when you finish half of this chapter, including a quiz or exercise.`
                  : latestName
                    ? gt`Next chapter starts when you finish half of ${{ latest: latestName }}, including a quiz or exercise.`
                    : gt`Next chapter starts when you finish half of this chapter, including a quiz or exercise.`;
          } else if (autoPlan.kind === "needs-half") {
            const latest = learnChapters(tree.nodes, tree.clusters ?? []).find(
              (chapter) => chapter.cluster?.id === autoPlan.latestCluster?.id,
            );
            if (latest) {
              const count = Math.ceil(latest.nodes.length / 2) - latest.done;
              chapterHint = gt`${plural({ count }, { "=1": "After 1 more lesson", other: part`After ${{ count }} more lessons` })}`;
            }
            line =
              clusterName && latestName
                ? gt`${{ next: clusterName }} starts when you're halfway through ${{ latest: latestName }}.`
                : clusterName
                  ? gt`${{ next: clusterName }} starts when you're halfway through this chapter.`
                  : latestName
                    ? gt`Next chapter starts when you're halfway through ${{ latest: latestName }}.`
                    : gt`Next chapter starts when you're halfway through this chapter.`;
          } else if (autoPlan.kind === "needs-practice") {
            line = clusterName
              ? gt`Finish a quiz or exercise to start ${{ next: clusterName }} automatically.`
              : gt`Finish a quiz or exercise to start the next chapter automatically.`;
          } else {
            line = clusterName ? gt`Next chapter · ${{ chapter: clusterName }}` : gt`Next chapter`;
          }
          resolved = {
            progress,
            record: null,
            clusterName,
            chapterHint,
            state: "planned",
            working: false,
            busy,
            serverBacked: true,
            blocked: null,
            line,
            primaryAction: canOperate
              ? {
                  label: gt`Write now`,
                  ariaLabel: clusterName
                    ? gt`Write chapter ${{ chapter: clusterName }}`
                    : gt`Write next chapter`,
                  disabled: busy,
                  preservesFocus: true,
                  onClick: () => void startChapter(),
                }
              : null,
            quietAction: null,
            error: errorMessage,
            detailsIndicator: "planned",
            detailsButtonSummary: null,
            start: startTarget,
          };
        }
      }
    }
  }

  const resolvedLine = resolved?.line ?? "";
  if (prevLineState.course !== course || prevLineState.line !== resolvedLine) {
    const sameCourseChange =
      course !== null &&
      prevLineState.course === course &&
      resolved !== null &&
      prevLineState.line !== resolvedLine;
    setPrevLineState({ course, line: resolvedLine });
    if (sameCourseChange) {
      setAnnounced({ course, line: resolvedLine });
    }
  }

  if (resolved === null || course === null) return null;
  return {
    ...resolved,
    announcement: announced?.course === course ? announced.line : "",
  };
}

function useWritingFocusPreservation(writing: LearnCourseWriting) {
  const containerRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const quietRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef<{ readonly fromState: LearnCourseWritingStateKind } | null>(null);

  const primaryDisabled = writing.primaryAction?.disabled === true;
  const quietDisabled = writing.quietAction?.disabled === true;
  const hasPrimary = writing.primaryAction !== null;
  const hasQuiet = writing.quietAction !== null;

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- keeps keyboard focus on the button that replaces an activated write/stop/resume action
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null) return;
    const container = containerRef.current;
    if (container === null) return;
    const active = container.ownerDocument.activeElement;
    const focusLostOrInside = active === container.ownerDocument.body || container.contains(active);
    if (!focusLostOrInside) {
      pendingFocusRef.current = null;
      return;
    }
    // Wait while the triggered RPC is still in flight so focus lands on the final enabled replacement.
    if (writing.busy) return;
    const stateChanged = writing.state !== pending.fromState;
    if (!stateChanged && (primaryDisabled || quietDisabled)) return;

    const target =
      hasPrimary && !primaryDisabled
        ? primaryRef.current
        : hasQuiet && !quietDisabled
          ? quietRef.current
          : null;
    if (target !== null) {
      target.focus({ preventScroll: true });
      pendingFocusRef.current = null;
      return;
    }
    if (!hasPrimary && !hasQuiet) {
      pendingFocusRef.current = null;
    }
  }, [writing.busy, writing.state, primaryDisabled, quietDisabled, hasPrimary, hasQuiet]);

  const wrapClick = (action: LearnCourseWritingAction) => () => {
    if (action.preservesFocus) {
      pendingFocusRef.current = { fromState: writing.state };
    }
    action.onClick();
  };

  return { containerRef, primaryRef, quietRef, wrapClick };
}

function BlockedReason({ writing }: { readonly writing: LearnCourseWriting }) {
  if (writing.blocked === "no-tutor") {
    return <T>Writing needs a tutor, and none can run in this workspace.</T>;
  }
  if (writing.blocked === "tutor-busy") {
    return <T>Your tutor is working in this course.</T>;
  }
  return null;
}

function LegacyWritingAction({ writing }: { readonly writing: LearnCourseWriting }) {
  const action = writing.primaryAction;
  if (action === null) return null;
  return (
    <ThreadDetailsControl
      data-testid="learn-course-writing-action"
      aria-label={action.ariaLabel}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {action.spinning ? (
        <Spinner size="sm" className="shrink-0" />
      ) : (
        <PenLineIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
      )}
      <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
        {action.label}
      </span>
    </ThreadDetailsControl>
  );
}

function WritingLineIcon({ writing }: { readonly writing: LearnCourseWriting }) {
  if (writing.state === "writing") {
    return <Spinner size="sm" className="size-3.5 shrink-0" />;
  }
  if (writing.state === "ready") {
    return <CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-success" />;
  }
  if (
    writing.state === "paused" ||
    writing.state === "paused-manual" ||
    writing.state === "resume-planned"
  ) {
    return (
      <PauseCircleIcon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          writing.state === "resume-planned" ? "text-primary" : "text-warning-foreground",
        )}
      />
    );
  }
  if (writing.detailsIndicator === "attention") {
    return (
      <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-warning-foreground" />
    );
  }
  return <PenLineIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />;
}

/**
 * The unified chapter-writing status line inside course details (in Project on the map, or above
 * the lesson section inside a lesson — never twice). Fits 288px cleanly.
 */
export function LearnCourseWritingStatus({
  writing,
  compact = false,
  announce = true,
}: {
  readonly writing: LearnCourseWriting;
  readonly compact?: boolean;
  /** Set false when the enclosing view owns the single course-level live region. */
  readonly announce?: boolean | undefined;
}) {
  const gt = useGT();
  const { containerRef, primaryRef, quietRef, wrapClick } = useWritingFocusPreservation(writing);
  const progress = writing.progress;
  const primary = writing.primaryAction;
  const quiet = writing.quietAction;
  return (
    <div
      ref={containerRef}
      data-testid="learn-course-writing"
      data-state={writing.state}
      data-working={writing.working || undefined}
      className={cn(
        "flex flex-col gap-1.5",
        compact ? "ps-2 pe-1" : "px-2.5 py-1.5",
        compact && writing.state === "planned" && "ps-8",
      )}
    >
      {announce ? (
        <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {writing.announcement}
        </span>
      ) : null}
      {compact ? (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            {writing.state === "repair"
              ? (writing.detailsButtonSummary ?? writing.line)
              : (writing.chapterHint ?? writing.line)}
          </span>
          {progress && (
            <span className="sr-only">{gt`${{ written: progress.ready }} of ${{ total: progress.total }} lessons`}</span>
          )}
          {primary && (
            <Button
              ref={primaryRef}
              size="compact"
              variant="link"
              data-testid="learn-course-writing-action"
              aria-label={primary.ariaLabel}
              disabled={primary.disabled}
              onClick={wrapClick(primary)}
            >
              <span className="text-xs">{primary.label}</span>
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="flex min-w-0 items-start gap-1.5 text-xs">
            <span className="mt-0.5 flex shrink-0 items-center">
              <WritingLineIcon writing={writing} />
            </span>
            <p className="min-w-0 flex-1 font-medium wrap-anywhere text-foreground">
              {writing.line}
            </p>
          </div>
          {progress !== null || primary !== null || quiet !== null ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              {progress !== null ? (
                <div className="flex min-w-32 flex-1 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="flex h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted-foreground/20"
                  >
                    <span
                      className={cn(
                        "h-full",
                        writing.detailsIndicator === "attention" ? "bg-warning" : "bg-primary",
                      )}
                      style={{
                        width: `${Math.round((progress.ready / Math.max(1, progress.total)) * 100)}%`,
                      }}
                    />
                  </span>
                  <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                    {gt`${{ written: progress.ready }} of ${{ total: progress.total }} lessons`}
                  </span>
                </div>
              ) : null}
              {primary !== null ? (
                <Button
                  ref={primaryRef}
                  size="xs"
                  variant={
                    writing.state === "approval" ||
                    writing.state === "question" ||
                    writing.state === "paused" ||
                    writing.state === "paused-manual" ||
                    writing.state === "repair"
                      ? "default"
                      : "outline"
                  }
                  data-testid="learn-course-writing-action"
                  aria-label={primary.ariaLabel}
                  disabled={primary.disabled}
                  onClick={wrapClick(primary)}
                >
                  {primary.spinning ? <Spinner size="xs" /> : null}
                  <span>{primary.label}</span>
                </Button>
              ) : null}
              {quiet !== null ? (
                <Button
                  ref={quietRef}
                  size="xs"
                  variant="ghost"
                  data-testid="learn-course-writing-quiet"
                  aria-label={quiet.ariaLabel}
                  disabled={quiet.disabled}
                  onClick={wrapClick(quiet)}
                >
                  {quiet.label}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {writing.blocked === "no-tutor" ||
      (writing.blocked === "tutor-busy" && writing.state !== "tutor-busy") ? (
        <p className="text-xs wrap-anywhere text-muted-foreground">
          <BlockedReason writing={writing} />
        </p>
      ) : null}
      {writing.error ? (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {writing.error}
        </p>
      ) : null}
    </div>
  );
}

/** What a selected planned or broken lesson on the map is waiting for. */
export function LearnStepWritingStatus({
  writing,
  node,
}: {
  readonly writing: LearnCourseWriting | null;
  readonly node: LearnTreeNodeSummary;
}) {
  const gt = useGT();
  if (node.readiness !== "planned" && node.readiness !== "needs-repair") return null;
  const inNext =
    writing !== null &&
    writing.progress !== null &&
    writing.progress.next.slugs.includes(node.slug);
  return (
    <div data-testid="learn-step-writing" className="flex flex-col gap-1 pt-1">
      <p className="px-2.5 text-xs wrap-anywhere text-muted-foreground">
        {node.readiness === "needs-repair" ? (
          <T>
            This lesson failed validation. It still opens, but may be broken until it is repaired.
          </T>
        ) : writing === null || writing.progress === null ? (
          <T>This lesson is planned and not written yet.</T>
        ) : inNext ? (
          <T>This lesson will be written in the next chapter.</T>
        ) : writing.clusterName !== null ? (
          gt`Not written yet. Chapters are written in order, starting with ${{ cluster: writing.clusterName }}.`
        ) : (
          <T>Not written yet. Chapters are written in order.</T>
        )}
      </p>
      {writing !== null && writing.blocked !== null ? (
        <p className="px-2.5 text-xs wrap-anywhere text-muted-foreground">
          <BlockedReason writing={writing} />
        </p>
      ) : null}
      {writing !== null && !writing.serverBacked ? <LegacyWritingAction writing={writing} /> : null}
    </div>
  );
}

/**
 * The full-width banner for surfaces without a details card (the Learn pane), showing the exact
 * same chapter-writing status line and buttons as course details.
 */
export function LearnStagedBuildBar({
  environmentId,
  projectId,
  tree,
  tutor,
  onStageSent,
  onCourseChanged,
  onOpenActivity,
  activeSlug,
  onStart,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId?: ProjectId | null | undefined;
  readonly tree: StagedTree;
  readonly tutor: LearnTutorController;
  readonly onStageSent?: (() => void) | undefined;
  readonly onCourseChanged?: (() => void) | undefined;
  readonly onOpenActivity?: ((target: LearnActivityTarget) => void) | undefined;
  /** The lesson already open, so the banner does not offer to open it again. */
  readonly activeSlug?: string | null | undefined;
  /** Opens a written lesson, so the learner plays while later chapters are written. */
  readonly onStart?: ((slug: string) => void) | undefined;
}) {
  const writing = useLearnCourseWriting({
    environmentId,
    projectId,
    tree,
    tutor,
    onStageSent,
    onCourseChanged,
    onOpenActivity,
  });
  if (writing === null) return null;
  return <LearnStagedBuildBarView writing={writing} activeSlug={activeSlug} onStart={onStart} />;
}

function LearnStagedBuildBarView({
  writing,
  activeSlug,
  onStart,
}: {
  readonly writing: LearnCourseWriting;
  readonly activeSlug?: string | null | undefined;
  readonly onStart?: ((slug: string) => void) | undefined;
}) {
  const gt = useGT();
  const { containerRef, primaryRef, quietRef, wrapClick } = useWritingFocusPreservation(writing);
  const start =
    onStart !== undefined && writing.start !== null && writing.start.slug !== activeSlug
      ? writing.start
      : null;
  const primary = writing.primaryAction;
  const quiet = writing.quietAction;
  return (
    <div
      ref={containerRef}
      data-testid="learn-course-writing"
      data-state={writing.state}
      data-working={writing.working || undefined}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b bg-muted/50 px-4 py-2 text-xs"
    >
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {writing.announcement}
      </span>
      <div className="flex min-w-40 flex-1 items-center gap-2">
        <WritingLineIcon writing={writing} />
        <div className="min-w-0 flex-1">
          <p className="font-medium wrap-anywhere text-foreground">{writing.line}</p>
          {writing.blocked === "no-tutor" ||
          (writing.blocked === "tutor-busy" && writing.state !== "tutor-busy") ? (
            <p className="wrap-anywhere text-muted-foreground">
              <BlockedReason writing={writing} />
            </p>
          ) : null}
          {writing.error ? (
            <p role="alert" className="wrap-anywhere text-destructive">
              {writing.error}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {start !== null ? (
          <Button
            size="xs"
            data-testid="learn-course-writing-start"
            onClick={() => onStart?.(start.slug)}
          >
            {gt`Start ${{ lesson: start.title }}`}
          </Button>
        ) : null}
        {primary !== null ? (
          <Button
            ref={primaryRef}
            size="xs"
            variant={
              writing.state === "approval" ||
              writing.state === "question" ||
              writing.state === "paused" ||
              writing.state === "paused-manual" ||
              writing.state === "repair"
                ? "default"
                : "outline"
            }
            data-testid="learn-course-writing-action"
            aria-label={primary.ariaLabel}
            disabled={primary.disabled}
            onClick={wrapClick(primary)}
          >
            {primary.spinning ? <Spinner size="xs" /> : null}
            <span>{primary.label}</span>
          </Button>
        ) : null}
        {quiet !== null ? (
          <Button
            ref={quietRef}
            size="xs"
            variant="ghost"
            data-testid="learn-course-writing-quiet"
            aria-label={quiet.ariaLabel}
            disabled={quiet.disabled}
            onClick={wrapClick(quiet)}
          >
            {quiet.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
