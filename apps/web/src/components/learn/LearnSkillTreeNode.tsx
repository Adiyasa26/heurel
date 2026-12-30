import type { LearnCluster, LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { BookOpenIcon, ChevronsRightIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { LearnNodeStatus, LearnNodeStatusIcon } from "./LearnNodeStatus";
import { LEARN_CLUSTER_TONES, LEARN_NODE_ICONS, learnNodeKindMeta } from "./learnNodeMeta";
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
  /** Connected lessons cannot be dragged; defaults to true for own lessons in graph mode. */
  readonly draggable?: boolean | undefined;
  /** Connected lessons appear immediately without spring motion; defaults to true. */
  readonly animatePosition?: boolean | undefined;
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

function tokenStatuses(
  visual: LearnNodeVisual,
  resultMark: LearnMapResultMark,
  due: boolean,
  checkChanged: boolean,
  mistakes: number,
  overview: boolean,
  graph: boolean,
) {
  const primary =
    resultMark === "unknown"
      ? overview
        ? null
        : ("unknown" as const)
      : visual === "owned" ||
          (!overview && visual === "assisted") ||
          ((!overview || graph) && visual === "locked")
        ? visual
        : null;
  const visibleCheckChanged = !overview && checkChanged;
  const visibleMistakes = overview ? 0 : mistakes;
  const count =
    Number(primary !== null) +
    Number(due) +
    Number(visibleCheckChanged) +
    Number(visibleMistakes > 0);
  // The 16px slot ends at the token edge. Assisted extends 20px beyond it. Chips overlap by 4px.
  const extraWidth =
    count > 2 ? 4 : visibleMistakes > 0 ? (String(visibleMistakes).length - 1) * 6 : 0;
  const clearance = (primary === "assisted" ? 28 : 8) + (count > 1 ? 12 : 0) + extraWidth;
  return {
    primary,
    due,
    checkChanged: visibleCheckChanged,
    mistakes: visibleMistakes,
    count,
    clearance,
  };
}

export function SkillTokenNode({
  data,
  dragging,
  zoom: tooltipScale,
}: {
  data: SkillTokenNodeData;
  dragging: boolean;
  zoom: number;
}) {
  const gt = useGT();
  const m = useMessages();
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
    analogy,
    quietActions,
    unmetTitles,
    unlocked,
    onSelect,
    onOpen,
  } = data;

  const { node, role, size, labelWidth, labelHeight, routeStep, done } = entry;
  const isConnected = Boolean(data.courseSourceId);
  const canDrag = data.graph && data.draggable !== false;
  const readiness = learnReadinessLabel(node, gt);
  const unavailable = isLearnStepUnavailable(node);
  const visual = learnNodeVisual(node.status);
  const resultMark = learnMapResultMark(node, done, data.resultMark);
  const kind = resolveLearnNodeKind(node);
  const kindMeta = learnNodeKindMeta(node);
  const landmark = node.landmark === true;
  const capstone = role === "capstone";
  const tone = LEARN_CLUSTER_TONES[passedEarly ? "amber" : (cluster?.color ?? kindMeta.color)];
  const retrievability = learnRetrievabilityPercent(node);
  const mistakes = node.mistakeCount ?? 0;
  const statuses = tokenStatuses(
    visual,
    resultMark,
    due,
    node.checkChangedSincePass === true,
    mistakes,
    overview,
    data.graph,
  );
  const isDimmed = dimmed && !selected;
  const shape =
    kind === "article" ? (
      <rect x="1" y="1" width="46" height="46" rx="7.5" />
    ) : (
      <polygon points="24,1 44,12.5 44,35.5 24,47 4,35.5 4,12.5" />
    );
  const Icon = LEARN_NODE_ICONS[node.icon ?? kindMeta.icon];
  // 16px base text scaled by 0.75 / zoom keeps landmark and focused titles >= 12px on screen even at 12% zoom.
  const labelScale =
    overview && (landmark || capstone || (data.graph && (selected || data.spotlight)))
      ? Math.max(1, 0.75 / tooltipScale)
      : 1;
  const badgeScale =
    data.graph && overview && (selected || data.spotlight) ? Math.max(1, 0.75 / tooltipScale) : 1;
  const keepLabel =
    data.labels === "all" ||
    data.spotlight ||
    data.neighbor ||
    landmark ||
    capstone ||
    selected ||
    upNext ||
    (routeActive && entry.inRoute);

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
  const tooltip = (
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
      style={{ width: size, height: size }}
    >
      <SharedTooltipTrigger
        label={tooltip}
        side="right"
        sideOffset={Math.max(8, Math.ceil(statuses.clearance * tooltipScale))}
        render={
          <button
            type="button"
            data-node-key={data.id}
            data-slug={node.slug}
            data-course={data.courseSourceId ?? undefined}
            data-result-mark={resultMark}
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
              if (data.graph && event.currentTarget.matches(":focus-visible"))
                data.onFocusNode(data.id);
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
              "group/glyph relative flex size-full cursor-pointer items-center justify-center rounded-lg outline-none",
              "transition-colors duration-400 ease-out motion-reduce:transition-none",
              skipped ? "text-muted-foreground/70" : tone.rim,
              !data.graph && visual === "locked" && "text-muted-foreground/60",
              canDrag && "cursor-grab active:cursor-grabbing",
              dragging && "cursor-grabbing",
              unlocked && "learn-token-unlocked",
            )}
            style={data.nodeScale === 1 ? undefined : { scale: data.nodeScale }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 48 48"
              data-shape={kind === "article" ? "document" : "memory"}
              strokeWidth={
                selected || startHere || passedEarly
                  ? 2.5
                  : !data.graph || data.spotlight || dragging || data.neighbor
                    ? 2
                    : 1.5
              }
              strokeDasharray={unavailable && !data.graph ? "4 3" : undefined}
              className={cn(
                "pointer-events-none absolute inset-0 size-full overflow-visible stroke-current group-focus-visible/glyph:stroke-ring group-focus-visible/glyph:drop-shadow-md",
                isConnected ? "fill-card" : "fill-background",
                (data.spotlight || dragging) && "drop-shadow-md drop-shadow-current/50",
                (selected || startHere) && "stroke-primary drop-shadow-lg drop-shadow-primary/60",
              )}
            >
              <g
                className={isConnected ? "stroke-card" : "stroke-background"}
                strokeDasharray="none"
              >
                {shape}
              </g>
              <g fill="none" className={tokenForeground}>
                {shape}
              </g>
            </svg>
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0",
                tokenForeground,
                data.graph
                  ? "bg-linear-to-br from-current/10 to-current/25 group-hover/glyph:to-current/40"
                  : visual === "assisted"
                    ? tone.half
                    : done || visual === "owned"
                      ? tone.strong
                      : "bg-transparent",
                kind === "article"
                  ? "rounded-lg"
                  : "[clip-path:polygon(50%_2%,92%_26%,92%_74%,50%_98%,8%_74%,8%_26%)]",
              )}
            />
            {(!data.graph || kind === "article" || skipped) && (
              <Icon
                aria-hidden="true"
                className={cn(
                  "relative",
                  tokenForeground,
                  landmark || capstone ? "size-5" : "size-4",
                )}
              />
            )}
            {statuses.count > 0 ? (
              <TokenStatusStack
                statuses={statuses}
                graph={data.graph}
                selected={selected}
                onCard={isConnected}
              />
            ) : null}
          </button>
        }
      />
      {routeStep !== undefined && !offRoute ? (
        <span
          data-testid="learn-route-step"
          aria-hidden="true"
          className="pointer-events-none absolute -top-1.5 -left-1.5 rounded-full bg-background ring-2 ring-background group-data-[lod=overview]/canvas:hidden"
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
        <span
          style={{ scale: badgeScale, transformOrigin: "bottom center" }}
          className={cn(
            "pointer-events-none absolute bottom-full left-1/2 mb-1.5 inline-flex -translate-x-1/2 rounded-sm whitespace-nowrap",
            isConnected ? "bg-card" : "bg-background",
          )}
        >
          <span className={cn("inline-flex", tokenForeground)}>
            <Badge size="micro" variant={unavailable ? "secondary" : "warning"}>
              {readiness}
            </Badge>
          </span>
        </span>
      ) : (skipped || passedEarly) && !offRoute ? (
        <span
          style={{ scale: badgeScale, transformOrigin: "bottom center" }}
          className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 inline-flex -translate-x-1/2 rounded-sm bg-background whitespace-nowrap"
        >
          <span className={cn("inline-flex", tokenForeground)}>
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
          </span>
        </span>
      ) : upNext && !offRoute ? (
        <span
          data-testid="learn-up-next"
          className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 inline-flex -translate-x-1/2 rounded-sm bg-background whitespace-nowrap"
        >
          <span className={cn("inline-flex", tokenForeground)}>
            <Badge size="micro">{startHere ? <T>Start here</T> : <T>Up next</T>}</Badge>
          </span>
        </span>
      ) : null}
      <span
        data-testid="learn-node-label"
        className={cn(
          "learn-node-label pointer-events-none absolute left-1/2 flex -translate-x-1/2 flex-col items-center text-center leading-4",
          data.labels === "focus" && !selected && !data.neighbor && !data.spotlight && "invisible",
          !keepLabel && "group-data-[lod=overview]/canvas:invisible",
        )}
        style={{
          top: (size * (1 + data.nodeScale)) / 2 + LEARN_SKILL_LABEL_GAP,
          width: labelScale > 1 ? Math.max(112, labelWidth) : labelWidth,
          transformOrigin: "top center",
          scale: labelScale,
        }}
      >
        <span
          className={cn(
            "line-clamp-2",
            isConnected ? "bg-card" : "bg-background",
            data.graph ? "rounded-sm px-1 text-base leading-4" : "text-xs",
            landmark || capstone || selected ? "font-semibold" : "font-medium",
            !data.graph && visual === "locked" && !selected
              ? "text-muted-foreground"
              : "text-foreground",
            (landmark || capstone) && "group-data-[lod=overview]/canvas:text-base",
          )}
        >
          <span className={tokenForeground}>{node.title}</span>
        </span>
      </span>
      {analogy !== undefined && learnSkillTreeLod(tooltipScale) === "cue" && !offRoute ? (
        <TokenAnalogyCue
          analogy={analogy}
          top={size + LEARN_SKILL_LABEL_GAP + labelHeight}
          width={labelWidth}
        />
      ) : null}
      {selected && !offRoute && !unavailable && !isConnected ? (
        <SkillTokenActionsToolbar
          title={node.title}
          clearance={statuses.clearance}
          quietActions={quietActions}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  );
}

function TokenAnalogyCue({
  analogy,
  top,
  width,
}: {
  readonly analogy: string;
  readonly top: number;
  readonly width: number;
}) {
  return (
    <span
      data-testid="learn-node-cue"
      className="pointer-events-none absolute left-1/2 line-clamp-1 -translate-x-1/2 bg-background text-center text-2xs leading-3.5 text-muted-foreground"
      style={{ top, width }}
    >
      <span data-testid="learn-node-analogy" className={cn("text-foreground", tokenForeground)}>
        {analogy}
      </span>
    </span>
  );
}

function SkillTokenActionsToolbar({
  title,
  clearance,
  quietActions,
  onOpen,
}: {
  readonly title: string;
  readonly clearance: number;
  readonly quietActions: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  return (
    // Button's will-change gives each one a layer Chrome rasters once, so it stays blurry when the map zooms.
    <div
      className="absolute top-1/2 left-full z-20 flex -translate-y-1/2 items-center group-data-[lod=overview]/canvas:hidden [&_button]:will-change-auto!"
      style={{ marginInlineStart: clearance }}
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

function TokenStatusStack({
  graph,
  statuses,
  selected,
  onCard = false,
}: {
  readonly graph: boolean;
  readonly statuses: ReturnType<typeof tokenStatuses>;
  readonly selected: boolean;
  readonly onCard?: boolean | undefined;
}) {
  const { primary, due, checkChanged, mistakes, count } = statuses;
  const ring = onCard
    ? "rounded-full bg-card ring-2 ring-card"
    : "rounded-full bg-background ring-2 ring-background";
  return (
    <span
      data-testid="learn-node-status-stack"
      aria-hidden="true"
      dir="ltr"
      className="pointer-events-none absolute bottom-0 left-[calc(100%-1rem)] isolate flex w-max items-center *:not-first:-ms-1"
    >
      {primary === "owned" ? (
        <span className={ring}>
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full bg-success text-white",
              tokenForeground,
            )}
          >
            <LearnNodeStatusIcon status="owned" className="size-2.5" strokeWidth={3} />
          </span>
        </span>
      ) : null}
      {primary === "assisted" ? (
        <span className={ring}>
          <span
            className={cn(
              "flex h-4 w-9 items-center justify-center gap-0.5 rounded-full border border-border bg-card text-3xs leading-none font-semibold text-foreground tabular-nums",
              tokenForeground,
              count > 1 && "pr-1",
            )}
          >
            <LearnNodeStatusIcon status="assisted" className="size-2.5" strokeWidth={2.5} />
            {"1/2"}
          </span>
        </span>
      ) : null}
      {primary === "unknown" ? (
        <span className={ring}>
          <span
            data-testid="learn-node-result-unknown"
            className={cn(
              "flex size-4 items-center justify-center rounded-full border border-border bg-card text-3xs leading-none font-semibold text-muted-foreground",
              tokenForeground,
            )}
          >
            {"?"}
          </span>
        </span>
      ) : null}
      {primary === "locked" ? (
        <span
          className={cn(
            "rounded-full bg-background ring-2 ring-background transition-opacity duration-160 motion-reduce:transition-none",
            !graph &&
              !selected &&
              count === 1 &&
              "opacity-0 group-focus-within/token:opacity-100 group-hover/token:opacity-100",
          )}
        >
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full border border-border",
              graph ? "text-foreground" : "text-muted-foreground",
              tokenForeground,
            )}
          >
            <LearnNodeStatusIcon
              status="locked"
              className={graph ? "size-3" : "size-2"}
              strokeWidth={2.5}
            />
          </span>
        </span>
      ) : null}
      {checkChanged ? (
        <span
          data-testid="learn-node-check-changed-chip"
          className="z-10 rounded-full bg-background ring-2 ring-background"
        >
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full bg-warning text-white",
              tokenForeground,
            )}
          >
            <RefreshCwIcon className="size-2.5" strokeWidth={2.5} />
          </span>
        </span>
      ) : count > 2 ? (
        <span
          data-testid="learn-node-status-overflow"
          className="z-10 rounded-full bg-background ring-2 ring-background"
        >
          <span
            className={cn(
              "flex h-4 w-5 items-center justify-center rounded-full border border-border bg-card text-3xs leading-none font-semibold text-foreground tabular-nums",
              tokenForeground,
            )}
          >
            {`+${count - 1}`}
          </span>
        </span>
      ) : due ? (
        <span className="z-10 rounded-full bg-background ring-2 ring-background">
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full bg-warning text-white",
              tokenForeground,
            )}
          >
            <LearnNodeStatusIcon status="due" className="size-2.5" strokeWidth={2.5} />
          </span>
        </span>
      ) : null}
      {mistakes > 0 && count <= 2 ? (
        <span
          data-testid="learn-node-mistakes"
          className="z-20 rounded-full bg-background ring-2 ring-background"
        >
          <span
            className={cn(
              "flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-3xs leading-none font-semibold text-white tabular-nums",
              tokenForeground,
            )}
          >
            {mistakes}
          </span>
        </span>
      ) : null}
    </span>
  );
}
