import { scopeThreadRef } from "@heurel/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@heurel/contracts/learn";
import {
  learnStagedLearnerEvidence,
  learnStagedProgress,
  learnStagedStageKey,
  type LearnStagedProgress,
} from "@heurel/shared/learnAuthoring";
import { learnContinueSlug } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { PenLineIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";

import { buildStagedCourseTurn, isLearnTutorThreadWorking } from "./learnTutor.logic";
import type { LearnTutorController } from "./useLearnTutor";

type StagedTree = Pick<
  LearnTreeSnapshot,
  | "courseId"
  | "title"
  | "workspaceRoot"
  | "nodes"
  | "clusters"
  | "recommendedGoal"
  | "mistakes"
  | "hasMaterial"
>;

/** A course still being written in stages, and the one action that writes its next part. */
export interface LearnCourseWriting {
  readonly progress: LearnStagedProgress & {
    readonly next: NonNullable<LearnStagedProgress["next"]>;
  };
  /** The planned cluster the next part writes, by title; null for a repair or an unnamed part. */
  readonly clusterName: string | null;
  readonly working: boolean;
  readonly retry: boolean;
  /** Why the action cannot run now; null when it can (or is already running). */
  readonly blocked: "no-tutor" | "tutor-busy" | null;
  readonly label: string;
  readonly run: () => void;
  /** The written step to play while the rest is written; null when none is open yet. */
  readonly start: { readonly slug: string; readonly title: string } | null;
}

/**
 * Planned steps are a saved plan, not lessons, so the course stays unpublishable until every step
 * is written and valid. One owner per course view, so every surface shows the same run.
 */
export function useLearnCourseWriting({
  environmentId,
  tree,
  tutor,
  onStageSent,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly tree: StagedTree | null;
  readonly tutor: LearnTutorController;
  readonly onStageSent?: (() => void) | undefined;
}): LearnCourseWriting | null {
  const gt = useGT();
  const [sending, setSending] = useState(false);
  // Only the thread this action started counts: the tutor chat may be busy with something else.
  const [sent, setSent] = useState<{
    readonly course: string;
    readonly key: string;
    readonly threadId: ThreadId;
  } | null>(null);
  const course = tree === null ? null : `${tree.workspaceRoot}\u0000${tree.courseId}`;
  const ownRun = sent !== null && sent.course === course ? sent : null;
  const threadRef =
    environmentId === null || ownRun === null
      ? null
      : scopeThreadRef(environmentId, ownRun.threadId);
  const shell = useQuietThreadShell(threadRef);
  if (tree === null || course === null) return null;
  const progress = learnStagedProgress(tree.nodes, tree.clusters ?? []);
  if (progress === null || progress.next === null) return null;
  const next = progress.next;
  const stageKey = `${course}\u0000${learnStagedStageKey(progress)}`;
  const working = sending || isLearnTutorThreadWorking(shell?.source.status ?? null);
  // The same stage still being next once a run settled means that run did not finish it.
  const retry = ownRun?.key === stageKey && !working;
  const clusterName =
    next.kind === "continue" && next.cluster ? (next.cluster.title ?? next.cluster.id) : null;
  const startSlug = learnContinueSlug(tree);
  const startNode = tree.nodes.find((node) => node.slug === startSlug);

  const run = async () => {
    const turn = buildStagedCourseTurn({
      workspaceRoot: tree.workspaceRoot,
      courseTitle: tree.title,
      nodes: tree.nodes,
      progress,
      learner: learnStagedLearnerEvidence(tree.nodes, tree.mistakes ?? [], next.slugs),
      hasMaterial: tree.hasMaterial,
    });
    if (turn === null) return;
    setSending(true);
    const threadId = await tutor.sendToTutor({
      prompt: turn.prompt,
      titleSeed: `Course: ${tree.title}`,
      forceNewThread: true,
      learnContext: turn.brief,
    });
    setSending(false);
    if (threadId !== null) {
      setSent({ course, key: stageKey, threadId });
      onStageSent?.();
    }
  };

  const label =
    next.kind === "repair"
      ? retry
        ? gt`Retry repair`
        : gt`Repair ${{ count: next.slugs.length }} steps`
      : retry
        ? clusterName
          ? gt`Retry ${{ cluster: clusterName }}`
          : gt`Retry next part`
        : clusterName
          ? gt`Write ${{ cluster: clusterName }}`
          : gt`Write next part`;

  return {
    progress: { ...progress, next },
    clusterName,
    working,
    retry,
    blocked: working ? null : !tutor.canUseTutor ? "no-tutor" : tutor.busy ? "tutor-busy" : null,
    label,
    run: () => void run(),
    start: startNode ? { slug: startNode.slug, title: startNode.title } : null,
  };
}

function BlockedReason({ writing }: { readonly writing: LearnCourseWriting }) {
  if (writing.blocked === "no-tutor") {
    return <T>Writing needs a tutor, and none can run in this workspace.</T>;
  }
  if (writing.blocked === "tutor-busy") {
    return <T>The tutor is busy. Write the next part once it's free.</T>;
  }
  return null;
}

function WritingAction({ writing }: { readonly writing: LearnCourseWriting }) {
  return (
    <ThreadDetailsControl
      data-testid="learn-course-writing-action"
      disabled={writing.working || writing.blocked !== null}
      onClick={writing.run}
    >
      {writing.working ? (
        <Spinner size="sm" className="shrink-0" />
      ) : (
        <PenLineIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
      )}
      <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
        {writing.working ? <T>Writing…</T> : writing.label}
      </span>
    </ThreadDetailsControl>
  );
}

/** The course-writing status inside the Project section, with its one action. */
export function LearnCourseWritingStatus({ writing }: { readonly writing: LearnCourseWriting }) {
  const gt = useGT();
  const { ready: written, total, next } = writing.progress;
  const blocked = writing.blocked !== null;
  return (
    <div
      role="status"
      data-testid="learn-course-writing"
      data-working={writing.working || undefined}
      className="flex flex-col gap-1 pt-1"
    >
      <div className="flex flex-col gap-1 px-2.5">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="font-medium text-foreground">
            {next.kind === "repair" ? (
              <T>Course needs repair</T>
            ) : (
              <T>Course still being written</T>
            )}
          </span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {gt`${{ written }} of ${{ total }} steps`}
          </span>
        </div>
        <span
          aria-hidden="true"
          className="flex h-1 overflow-hidden rounded-full bg-muted-foreground/20"
        >
          <span
            className={cn("h-full", next.kind === "repair" ? "bg-warning" : "bg-primary")}
            style={{ width: `${Math.round((written / Math.max(1, total)) * 100)}%` }}
          />
        </span>
        <p className="text-xs text-muted-foreground">
          {blocked ? (
            <BlockedReason writing={writing} />
          ) : next.kind === "repair" ? (
            <T>Some written steps failed validation. Repair them before writing the next part.</T>
          ) : next.last ? (
            <T>One part left. Writing it also runs the final course check.</T>
          ) : (
            <T>Planned steps are an outline until their part is written.</T>
          )}
        </p>
      </div>
      <WritingAction writing={writing} />
    </div>
  );
}

/** A collapsed section's hint that the course is still being written. */
export function LearnCourseWritingIndicator({ writing }: { readonly writing: LearnCourseWriting }) {
  const gt = useGT();
  const { ready: written, total, next } = writing.progress;
  return (
    <span
      data-testid="learn-course-writing-indicator"
      className={cn(
        "flex shrink-0 items-center gap-1 text-xs font-normal tabular-nums",
        next.kind === "repair" ? "text-warning-foreground" : "text-muted-foreground",
      )}
    >
      {writing.working ? (
        <Spinner size="sm" className="size-3" />
      ) : next.kind === "repair" ? (
        <TriangleAlertIcon aria-hidden="true" className="size-3" />
      ) : (
        <PenLineIcon aria-hidden="true" className="size-3" />
      )}
      <span aria-hidden="true">{`${written}/${total}`}</span>
      <span className="sr-only">{gt`${{ written }} of ${{ total }} steps written`}</span>
    </span>
  );
}

/** What a selected planned or broken step is waiting for, and the part that writes it. */
export function LearnStepWritingStatus({
  writing,
  node,
}: {
  readonly writing: LearnCourseWriting | null;
  readonly node: LearnTreeNodeSummary;
}) {
  const gt = useGT();
  if (node.readiness !== "planned" && node.readiness !== "needs-repair") return null;
  const inNext = writing !== null && writing.progress.next.slugs.includes(node.slug);
  return (
    <div data-testid="learn-step-writing" className="flex flex-col gap-1 pt-1">
      <p className="px-2.5 text-xs text-muted-foreground">
        {node.readiness === "needs-repair" ? (
          <T>
            This step failed validation. It still opens, but may be broken until it is repaired.
          </T>
        ) : writing === null ? (
          <T>This step is planned and has no lesson yet.</T>
        ) : inNext ? (
          <T>This lesson will be written in the next section.</T>
        ) : writing.clusterName !== null ? (
          gt`Not written yet. Parts are written in order, starting with ${{ cluster: writing.clusterName }}.`
        ) : (
          <T>Not written yet. Parts are written in order.</T>
        )}
      </p>
      {writing !== null && writing.blocked !== null ? (
        <p className="px-2.5 text-xs text-muted-foreground">
          <BlockedReason writing={writing} />
        </p>
      ) : null}
      {writing !== null ? <WritingAction writing={writing} /> : null}
    </div>
  );
}

/**
 * The full-width banner for surfaces without a details card (the Learn pane). The workspace shows
 * the same status inside its course details instead.
 */
export function LearnStagedBuildBar({
  environmentId,
  tree,
  tutor,
  onStageSent,
  activeSlug,
  onStart,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly tree: StagedTree;
  readonly tutor: LearnTutorController;
  readonly onStageSent?: (() => void) | undefined;
  /** The step already open, so the banner does not offer to open it again. */
  readonly activeSlug?: string | null | undefined;
  /** Opens a written step, so the learner plays while later parts are written. */
  readonly onStart?: ((slug: string) => void) | undefined;
}) {
  const gt = useGT();
  const writing = useLearnCourseWriting({ environmentId, tree, tutor, onStageSent });
  if (writing === null) return null;
  const { ready: written, total, next } = writing.progress;
  const start =
    onStart !== undefined && writing.start !== null && writing.start.slug !== activeSlug
      ? writing.start
      : null;
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-muted/50 px-4 py-2 text-xs"
    >
      <div className="min-w-48 flex-1">
        <p className="font-medium">
          {gt`Course in progress: ${{ written }} of ${{ total }} steps written`}
        </p>
        <p className="text-muted-foreground">
          {next.kind === "repair" ? (
            <T>Some written steps failed validation. Repair them before writing the next part.</T>
          ) : next.last ? (
            <T>One part left. Writing it also runs the final course check.</T>
          ) : (
            <T>Planned steps are an outline, not lessons yet. Write the next part when ready.</T>
          )}
        </p>
      </div>
      {start !== null ? (
        <Button
          size="xs"
          data-testid="learn-course-writing-start"
          onClick={() => onStart?.(start.slug)}
        >
          {gt`Start ${{ step: start.title }}`}
        </Button>
      ) : null}
      <Button
        size="xs"
        variant="outline"
        disabled={writing.working || writing.blocked !== null}
        onClick={writing.run}
      >
        {writing.working ? <T>Writing…</T> : writing.label}
      </Button>
    </div>
  );
}
