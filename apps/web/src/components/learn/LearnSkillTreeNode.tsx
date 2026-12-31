import type { LearnCluster, LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { BookOpenIcon, ChevronsRightIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { LearnNodeStatus } from "./LearnNodeStatus";
import {
  LEARN_LESSON_MIN_RADIUS,
  learnLessonAlerts,
  learnLessonFullRadius,
  learnLessonState,
} from "./learnMapLessonPaint";
import { LEARN_NODE_ICONS, learnNodeKindMeta } from "./learnNodeMeta";
import {
  LEARN_SKILL_LABEL_GAP,
  isLearnStepUnavailable,
  learnMapResultMark,
  learnNodeVisual,
  learnStepNeedsRepair,
  learnRetrievabilityPercent,
  learnSkillTreeLod,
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
  /** Set when this lesson belongs to a connected course rather than the own course. */
  readonly courseSourceId?: string | null | undefined;
  /** Connected course title, used in accessible labels for connected lessons. */
  readonly courseTitle?: string | undefined;
  /** Explicit result mark for connected lessons (including `"unknown"` when results are unavailable). Undefined when unchecked. */
  readonly resultMark?: LearnMapResultMark | undefined;
  /** Optional roving tabIndex for keyboard navigation between courses. */
  readonly tabIndex?: number | undefined;
  readonly graph: boolean;
  readonly neighbor: boolean;
  readonly spotlight: boolean;
  readonly onHover: (id: string | null) => void;
  readonly onFocusNode: (id: string | null) => void;
  readonly nodeScale: number;
  readonly labels: string;
  readonly entry: LearnSkillTreeLayoutNode;
  readonly selected: boolean;
  readonly upNext: boolean;
  /** Up next in a course with nothing done yet. */
  readonly startHere: boolean;
  /** "Up next" under the lesson's name on the graph, in the learner's language. */
  readonly tag?: string | undefined;
  readonly due: boolean;
  /** Left out by an early final project: open, and never to be taken for mastered. */
  readonly skipped: boolean;
  /** The final project that was passed before its prerequisites. */
  readonly passedEarly: boolean;
  readonly cluster: LearnCluster | undefined;
  readonly dimmed: boolean;
  /** Off the active route: hidden, its place kept. */
  readonly offRoute: boolean;
  readonly routeActive: boolean;
  /** The chosen analogy lens's bridge for this step, if it has one. */
  readonly analogy: string | undefined;
  /** Outlines the selected token's actions while another surface owns the primary ones. */
  readonly quietActions: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
  /** A pass just opened it: it eases out of the locked look once. */
  readonly unlocked: boolean;
  readonly onSelect: () => void;
  readonly onOpen: () => void;
}

const tokenForeground =
  "opacity-(--token-opacity) transition-opacity duration-160 motion-reduce:transition-none";

/** From a step's edge to its button: room for a mark and the selection ring. */
const ACTION_CLEARANCE = 16;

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
export function SkillTokenNode({
  data,
  zoom: tooltipScale,
}: {
  data: SkillTokenNodeData;
  zoom: number;
}) {
  const gt = useGT();
  const overview = learnSkillTreeLod(tooltipScale) === "overview";
  const {
    entry,
    selected,
    upNext,
    startHere,
    due,
    skipped,
    passedEarly,
    cluster,
    dimmed,
    offRoute,
    routeActive,
    quietActions,
    unmetTitles,
    unlocked,
    onSelect,
    onOpen,
  } = data;

  const { node, role, size, labelWidth, routeStep, done } = entry;
  const isConnected = Boolean(data.courseSourceId);
  const readiness = learnReadinessLabel(node, gt);
  const unavailable = isLearnStepUnavailable(node);
  const visual = learnNodeVisual(node.status);
  const resultMark = learnMapResultMark(node, done, data.resultMark);
  const kind = resolveLearnNodeKind(node);
  const kindMeta = learnNodeKindMeta(node);
  const landmark = node.landmark === true;
  const capstone = role === "capstone";
  const retrievability = learnRetrievabilityPercent(node);
  const isDimmed = dimmed && !selected;
  const Icon = LEARN_NODE_ICONS[node.icon ?? kindMeta.icon];
  const state = learnLessonState(data);
  // 16px base text scaled by 0.75 / zoom keeps landmark titles >= 12px on screen even at 12% zoom.
  const labelScale = overview && (landmark || capstone) ? Math.max(1, 0.75 / tooltipScale) : 1;
  const keepLabel = landmark || capstone || selected || upNext || (routeActive && entry.inRoute);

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

  const graphStyle = data.graph
    ? ({
        width: `calc((max(${LEARN_LESSON_MIN_RADIUS}px, var(--lesson-scale) * ${learnLessonFullRadius(data)}px) * 2 + 8px) / var(--map-zoom))`,
        aspectRatio: 1,
        translate: "-50% -50%",
      } as const)
    : { width: size, height: size };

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
      tabIndex={offRoute ? -1 : data.tabIndex}
      onPointerEnter={(event) => {
        if (data.graph && event.pointerType !== "touch") data.onHover(data.id);
      }}
      onPointerLeave={() => data.onHover(null)}
      onFocus={(event) => {
        if (data.graph && event.currentTarget.matches(":focus-visible")) data.onFocusNode(data.id);
      }}
      onBlur={() => data.onFocusNode(null)}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        onOpen();
      }}
      className={cn(
        "relative flex size-full cursor-pointer items-center justify-center outline-none",
        // The canvas rings a focused lesson on the graph; steps on the path need their own.
        data.graph
          ? "rounded-full"
          : "rounded-lg focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset",
        unlocked && "learn-token-unlocked",
      )}
    >
      {!data.graph &&
      (state === "alone" || state === "helped" || state === "none" || state === "planned") ? (
        <Icon
          aria-hidden="true"
          className={cn(
            "relative",
            tokenForeground,
            landmark || capstone ? "size-6" : "size-5",
            state === "alone" || (upNext && state === "none")
              ? "text-(--map-on-tone)"
              : "text-foreground",
          )}
        />
      ) : null}
    </button>
  );

  return (
    <div
      className={cn(
        "group/token relative transition-[opacity,visibility] duration-160 motion-reduce:transition-none",
        isDimmed ? "[--token-opacity:0.35]" : "[--token-opacity:1]",
        offRoute ? "pointer-events-none invisible opacity-0" : "pointer-events-auto",
      )}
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
      {data.graph ? (
        button
      ) : (
        <SharedTooltipTrigger
          label={<LearnLessonTooltip data={data} />}
          side="right"
          sideOffset={Math.max(8, Math.ceil(ACTION_CLEARANCE * tooltipScale))}
          render={button}
        />
      )}
      {data.graph ? null : (
        <>
          {routeStep !== undefined && !offRoute ? (
            <span
              data-testid="learn-route-step"
              aria-hidden="true"
              className="pointer-events-none absolute -top-1.5 -left-1.5 rounded-full bg-(--map-land) ring-2 ring-(--map-land) group-data-[lod=overview]/canvas:hidden"
            >
              <span
                className={cn(
                  "flex size-5 items-center justify-center rounded-full text-2xs leading-none font-medium tabular-nums",
                  tokenForeground,
                  done ? "bg-primary/15 text-primary" : "bg-primary text-primary-foreground",
                )}
              >
                {routeStep}
              </span>
            </span>
          ) : null}
          {(unavailable || learnStepNeedsRepair(node)) && !offRoute ? (
            <StepTag>
              <Badge size="micro" variant={unavailable ? "secondary" : "warning"}>
                {readiness}
              </Badge>
            </StepTag>
          ) : (skipped || passedEarly) && !offRoute ? (
            <StepTag>
              {skipped ? (
                <Badge size="micro" variant="outline" data-testid="learn-node-skipped">
                  <ChevronsRightIcon />
                  <T context="status of a module the learner went past">Skipped</T>
                </Badge>
              ) : (
                <Badge size="micro" variant="warning" data-testid="learn-node-passed-early">
                  <T>Passed alone</T>
                </Badge>
              )}
            </StepTag>
          ) : upNext && !offRoute ? (
            <StepTag testId="learn-up-next">
              <Badge size="micro">{startHere ? <T>Start here</T> : <T>Up next</T>}</Badge>
            </StepTag>
          ) : null}
          <span
            data-testid="learn-node-label"
            className={cn(
              "pointer-events-none absolute left-1/2 flex -translate-x-1/2 flex-col items-center text-center leading-4",
              !keepLabel && "group-data-[lod=overview]/canvas:invisible",
            )}
            style={{
              top: size + LEARN_SKILL_LABEL_GAP,
              width: labelScale > 1 ? Math.max(112, labelWidth) : labelWidth,
              transformOrigin: "top center",
              scale: labelScale,
            }}
          >
            <span
              className={cn(
                "line-clamp-2 rounded-sm bg-(--map-land) px-1 text-xs text-foreground",
                landmark || capstone || selected ? "font-semibold" : "font-medium",
                (landmark || capstone) && "group-data-[lod=overview]/canvas:text-base",
              )}
            >
              <span className={tokenForeground}>{node.title}</span>
            </span>
          </span>
        </>
      )}
      {selected && !offRoute && !unavailable && !isConnected && !(data.graph && quietActions) ? (
        <SkillTokenActionsToolbar
          title={node.title}
          graph={data.graph}
          quietActions={quietActions}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  );
}

/** A step's tag above its face, on the land's own color so the path's line stays behind it. */
function StepTag({ testId, children }: { readonly testId?: string; readonly children: ReactNode }) {
  return (
    <span
      data-testid={testId}
      className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 inline-flex -translate-x-1/2 rounded-sm bg-(--map-land) whitespace-nowrap"
    >
      <span className={cn("inline-flex", tokenForeground)}>{children}</span>
    </span>
  );
}

function SkillTokenActionsToolbar({
  title,
  graph,
  quietActions,
  onOpen,
}: {
  readonly title: string;
  readonly graph: boolean;
  readonly quietActions: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  return (
    // Button's will-change gives each one a layer Chrome rasters once, so it stays blurry when the map zooms.
    <div
      className={cn(
        "absolute top-1/2 left-full z-20 flex -translate-y-1/2 items-center [&_button]:will-change-auto!",
        !graph && "group-data-[lod=overview]/canvas:hidden",
      )}
      // The graph's lessons shrink with the zoom; the button beside one keeps its size.
      style={
        graph
          ? {
              scale: "calc(1 / var(--map-zoom))",
              transformOrigin: "left center",
              marginInlineStart: `calc(${ACTION_CLEARANCE}px / var(--map-zoom))`,
            }
          : { marginInlineStart: ACTION_CLEARANCE }
      }
    >
      <span className="inline-flex rounded-sm bg-background">
        <Button
          data-skill-tree-control
          size="micro"
          variant={quietActions ? "outline" : "default"}
          aria-label={gt`Open ${{ title }}`}
          onClick={onOpen}
        >
          <BookOpenIcon />
          {gt({ context: "verb, opens a skill tree module's lesson" })`Open`}
        </Button>
      </span>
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
