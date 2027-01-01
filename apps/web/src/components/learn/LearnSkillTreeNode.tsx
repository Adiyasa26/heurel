import type { LearnCluster, LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { EllipsisIcon, BookOpenIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";

import { cn } from "~/lib/utils";

import {
  LEARN_LESSON_MIN_RADIUS,
  learnLessonAlerts,
  learnLessonFullRadius,
  learnLessonState,
} from "./learnMapLessonPaint";
import { LEARN_NODE_ICONS, learnNodeKindMeta } from "./learnNodeMeta";
import { LearnNodeStatus } from "./LearnNodeStatus";
import {
  learnMapResultMark,
  learnNodeVisual,
  learnRetrievabilityPercent,
  type LearnMapResultMark,
  type LearnNodeVisual,
  type LearnSkillTreeLayoutNode,
} from "./learnSkillTree.logic";

export function learnReadinessLabel(node: LearnTreeNodeSummary, gt: ReturnType<typeof useGT>) {
  switch (node.readiness) {
    case "planned":
      return gt`Planned`;
    case "needs-repair":
      return gt`Needs repair`;
    case "ready":
      return gt`Ready`;
    default:
      return null;
  }
}

export interface SkillTokenNodeData extends Record<string, unknown> {
  /** Unique map node key (own slug, or `connected:<sourceId>:<slug>`). */
  readonly id: string;
  readonly courseColor?: number;
  /** Set when this lesson belongs to a connected course rather than the own course. */
  readonly courseSourceId?: string | null | undefined;
  /** Connected course title, used in accessible labels for connected lessons. */
  readonly courseTitle?: string | undefined;
  /** Explicit result mark for connected lessons (including `"unknown"` when results are unavailable). Undefined when unchecked. */
  readonly resultMark?: LearnMapResultMark | undefined;
  /** Optional roving tabIndex for keyboard navigation between courses. */
  readonly tabIndex?: number | undefined;

  readonly neighbor: boolean;
  readonly spotlight: boolean;
  readonly onHover: (id: string | null) => void;
  readonly onFocusNode: (id: string | null) => void;
  readonly nodeScale: number;
  readonly labels: string;
  readonly entry: LearnSkillTreeLayoutNode;
  readonly selected: boolean;
  readonly upNext: boolean;
  /** "Up next" under the lesson's name on the graph, in the learner's language. */
  readonly tag?: string | undefined;
  readonly due: boolean;
  /** Left out by an early final project: open, and never to be taken for mastered. */
  readonly skipped: boolean;
  readonly cluster: LearnCluster | undefined;
  readonly dimmed: boolean;
  /** The chosen analogy lens's bridge for this step, if it has one. */
  readonly analogy: string | undefined;
  readonly unmetTitles: ReadonlyArray<string>;
  readonly unlocked?: boolean;
  readonly onExtras?: (() => void) | undefined;
  readonly onOpen: () => void;
}

/** What pointing at a lesson tells: its name, kind and every mark in words. */
export function LearnLessonTooltip({ data }: { readonly data: SkillTokenNodeData }) {
  const gt = useGT();
  const m = useMessages();
  const { entry, due, skipped, cluster, unmetTitles } = data;
  const { node } = entry;
  const isConnected = Boolean(data.courseSourceId);
  const readiness = learnReadinessLabel(node, gt);
  const visual = learnNodeVisual(node.status);
  const kindMeta = learnNodeKindMeta(node);
  const retrievability = learnRetrievabilityPercent(node);
  const mistakes = node.mistakeCount ?? 0;
  const Icon = LEARN_NODE_ICONS[node.icon ?? kindMeta.icon];
  return (
    <span className="flex max-w-64 flex-col gap-1 text-start wrap-anywhere">
      <span className="font-medium text-foreground">{node.title}</span>
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        {cluster
          ? gt`${{ kind: m(kindMeta.label) }} · ${{ cluster: cluster.title }}`
          : m(kindMeta.label)}
      </span>
      {node.summary ? (
        <span className="line-clamp-1 text-muted-foreground">{node.summary}</span>
      ) : null}
      {readiness ? <span>{readiness}</span> : null}
      <TokenTooltipStatus
        entry={entry}
        visual={visual}
        skipped={skipped}
        isConnected={isConnected}
        resultMark={isConnected ? data.resultMark : undefined}
        retrievability={retrievability}
        mistakes={mistakes}
        due={due}
        unmetTitles={unmetTitles}
      />
    </span>
  );
}

/**
 * The button and words of a lesson. The map's canvas paints its face, ring and marks right below,
 * at the same place.
 */
export function SkillTokenNode({ data }: { data: SkillTokenNodeData }) {
  const gt = useGT();
  const { entry, selected, due, skipped, cluster, dimmed, unmetTitles, onOpen } = data;
  const { node, role, done } = entry;
  const isConnected = Boolean(data.courseSourceId);
  const readiness = learnReadinessLabel(node, gt);

  const visual = learnNodeVisual(node.status);
  const resultMark = learnMapResultMark(node, done, data.resultMark);
  const kind = resolveLearnNodeKind(node);

  const landmark = node.landmark === true;
  const capstone = role === "capstone";
  const retrievability = learnRetrievabilityPercent(node);
  const isDimmed = dimmed && !selected;

  const state = learnLessonState(data);
  let status: string | null = null;
  if (isConnected) {
    switch (data.resultMark) {
      case "alone":
        status = gt`passed alone`;
        break;
      case "helped":
        status = gt`passed with help`;
        break;
      case "unknown":
        status = gt`results unavailable`;
        break;
      case "none":
        status = gt`no result yet`;
        break;
      case undefined:
        status = null;
        break;
    }
  } else if (skipped) {
    status = gt({ context: "status of a module the learner went past" })`Skipped`;
  } else {
    switch (visual) {
      case "owned":
        status =
          due && retrievability !== null
            ? gt`R ${{ percent: retrievability }}% · due for review`
            : retrievability !== null
              ? gt`Mastered · R ${{ percent: retrievability }}%`
              : gt({ context: "status of a module passed solo" })`Mastered`;
        break;
      case "assisted":
        status = node.hasStartedTwinRep
          ? gt`Solo lap running`
          : node.hasPendingTwinRep
            ? gt`Assisted · solo lap to master`
            : gt({ context: "status of a module passed with help" })`Assisted`;
        break;
      case "active":
        status =
          node.stepCount && node.stepCount > 0
            ? gt`Active · step ${{ done: node.completedStepCount ?? 0 }}/${{ total: node.stepCount }}`
            : gt`Active · not started`;
        break;
      case "locked":
        status =
          unmetTitles.length > 0 ? gt`Locked · needs ${{ count: unmetTitles.length }}` : gt`Locked`;
        break;
      case "reading":
        status = done
          ? gt({ context: "status of an article the learner has read" })`Read`
          : gt({ context: "status of an open module with no check to master" })`Reading`;
        break;
    }
  }

  if (node.checkChangedSincePass) {
    status = status ? gt`${{ status }}, Changed since you passed` : gt`Changed since you passed`;
  }
  if (readiness) status = status ? gt`${{ status }}, ${{ readiness }}` : readiness;
  const label = isConnected
    ? data.courseTitle
      ? status
        ? gt`${{ course: data.courseTitle }}, ${{ title: node.title }}, ${{ status }}`
        : gt`${{ course: data.courseTitle }}, ${{ title: node.title }}`
      : status
        ? gt`${{ title: node.title }}, ${{ status }}`
        : node.title
    : role === "side"
      ? gt`${{ title: node.title }}, side mission, ${{ status: status ?? "" }}`
      : capstone
        ? gt`${{ title: node.title }}, capstone, ${{ status: status ?? "" }}`
        : gt`${{ title: node.title }}, ${{ status: status ?? "" }}`;

  const graphStyle = {
    width: `calc((max(${LEARN_LESSON_MIN_RADIUS}px, var(--lesson-scale) * ${learnLessonFullRadius(data)}px) * 2 + 8px) / var(--map-zoom))`,
    aspectRatio: 1,
    translate: "-50% -50%",
  } as const;
  const button = (
    <button
      type="button"
      data-node-key={data.id}
      data-slug={node.slug}
      data-course={data.courseSourceId ?? undefined}
      data-result-mark={resultMark}
      data-state={state}
      data-alert={learnLessonAlerts(data)[0]}
      data-dimmed={isDimmed || undefined}
      data-status={visual}
      data-readiness={node.readiness}
      data-done={done || undefined}
      data-skipped={skipped || undefined}
      data-role={role}
      data-kind={kind}
      data-cluster={cluster?.id}
      aria-pressed={selected}
      aria-label={label}
      tabIndex={data.tabIndex}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") data.onHover(data.id);
      }}
      onPointerLeave={() => data.onHover(null)}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) data.onFocusNode(data.id);
      }}
      onBlur={() => data.onFocusNode(null)}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        onOpen();
      }}
      className={cn(
        "relative flex size-full cursor-pointer items-center justify-center rounded-full outline-none",
        data.unlocked && "learn-token-unlocked",
      )}
    ></button>
  );

  return (
    <div
      className="group/token pointer-events-auto relative"
      data-testid="learn-skill-node"
      data-in-route={entry.inRoute}
      data-neighbor={data.neighbor || undefined}
      data-spotlight={data.spotlight || undefined}
      data-role={role}
      data-kind={kind}
      data-cluster={cluster?.id}
      data-landmark={landmark || undefined}
      style={graphStyle}
    >
      {button}
      {data.onExtras && (
        <button
          type="button"
          aria-label={gt`Lesson actions for ${{ title: node.title }}`}
          tabIndex={-1}
          className={cn(
            "absolute top-0 left-full z-10 hidden size-6 cursor-pointer items-center justify-center rounded-full bg-popover text-foreground shadow group-hover/token:flex group-focus-within/token:flex focus-visible:outline-2 focus-visible:outline-ring",

            "origin-left -translate-x-1/2 -translate-y-full scale-[calc(1/var(--map-zoom))]",
          )}
          onClick={data.onExtras}
        >
          <EllipsisIcon className="size-4" />
        </button>
      )}
    </div>
  );
}

function TokenTooltipStatus({
  entry,
  visual,
  skipped,
  isConnected,
  resultMark,
  retrievability,
  mistakes,
  due,
  unmetTitles,
}: {
  readonly entry: LearnSkillTreeLayoutNode;
  readonly visual: LearnNodeVisual;
  readonly skipped: boolean;
  readonly isConnected: boolean;
  readonly resultMark?: LearnMapResultMark | undefined;
  readonly retrievability: number | null;
  readonly mistakes: number;
  readonly due: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const { node, done } = entry;
  if (isConnected) {
    if (resultMark === undefined) return null;
    const label =
      resultMark === "alone"
        ? gt`Passed alone`
        : resultMark === "helped"
          ? gt`Passed with help`
          : resultMark === "unknown"
            ? gt`Results unavailable`
            : gt`No result yet`;
    return (
      <span
        data-testid="learn-node-tooltip-status"
        className="mt-0.5 flex flex-col items-start gap-1"
      >
        <Badge size="control" variant="outline">
          {label}
        </Badge>
      </span>
    );
  }
  return (
    <span
      data-testid="learn-node-tooltip-status"
      className="mt-0.5 flex flex-col items-start gap-1"
    >
      <span className="flex flex-wrap items-center gap-1.5">
        {skipped ? (
          <LearnNodeStatus status="skipped" />
        ) : visual !== "reading" ? (
          <LearnNodeStatus status={visual} />
        ) : (
          <Badge size="control" variant="secondary">
            <BookOpenIcon />
            {done ? (
              <T context="status of an article the learner has read">Read</T>
            ) : (
              <T context="status of an open module with no check to master">Reading</T>
            )}
          </Badge>
        )}
        {due ? <LearnNodeStatus status="due" /> : null}
        {node.checkChangedSincePass ? (
          <Badge size="control" variant="warning" data-testid="learn-node-check-changed">
            <T>Changed since you passed</T>
          </Badge>
        ) : null}
        {mistakes > 0 ? (
          <Badge size="control" variant="error">
            <TriangleAlertIcon />
            {gt`${plural({ count: mistakes }, { "=1": "1 mistake", other: part`${{ count: mistakes }} mistakes` })}`}
          </Badge>
        ) : null}
      </span>
      {retrievability !== null ? (
        <span className="text-muted-foreground tabular-nums">{gt`R ${{ percent: retrievability }}%`}</span>
      ) : null}
      {visual === "assisted" && (node.hasStartedTwinRep || node.hasPendingTwinRep) ? (
        <span className="text-muted-foreground">
          {node.hasStartedTwinRep ? <T>Solo lap running</T> : <T>Solo lap to master</T>}
        </span>
      ) : null}
      {visual === "active" && !skipped ? (
        <span className="text-muted-foreground">
          {node.stepCount && node.stepCount > 0
            ? gt`Step ${{ done: node.completedStepCount ?? 0 }}/${{ total: node.stepCount }}`
            : gt`Not started`}
        </span>
      ) : null}
      {visual === "locked" && unmetTitles.length > 0 ? (
        <span className="text-muted-foreground">{gt`Opens after ${{ titles: unmetTitles.join(", ") }}`}</span>
      ) : null}
    </span>
  );
}
