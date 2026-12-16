import type { LearnCluster } from "@t3tools/contracts/learn";
import { resolveLearnNodeKind } from "@t3tools/shared/learnTree";
import {
  Handle,
  Position,
  useReactFlowStoreApi,
  useViewportStore,
  type Node as FlowNode,
  type NodeProps,
  type ViewportStore,
} from "@xyflow/react";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { BookOpenIcon, RouteIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { LearnNodeStatus, LearnNodeStatusIcon } from "./LearnNodeStatus";
import { LEARN_CLUSTER_TONES, LEARN_NODE_ICONS, learnNodeKindMeta } from "./learnNodeMeta";
import {
  LEARN_SKILL_LABEL_GAP,
  LEARN_SKILL_TREE_CUE_SCALE,
  learnNodeVisual,
  learnRetrievabilityPercent,
  learnSkillTreeLod,
  type LearnNodeVisual,
  type LearnSkillTreeLayoutNode,
} from "./learnSkillTree.logic";

export interface SkillTokenNodeData extends Record<string, unknown> {
  readonly entry: LearnSkillTreeLayoutNode;
  readonly selected: boolean;
  readonly upNext: boolean;
  /** Up next in a course with nothing done yet. */
  readonly startHere: boolean;
  readonly due: boolean;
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
  /** Present only on a selected token its prerequisites still block. */
  readonly onBuildRoute: (() => void) | undefined;
}

export type SkillTokenFlowNode = FlowNode<SkillTokenNodeData, "skillToken">;

const selectIsOverview = (state: ViewportStore) =>
  learnSkillTreeLod(state.transform[2]) === "overview";
const selectIsCue = (state: ViewportStore) => state.transform[2] >= LEARN_SKILL_TREE_CUE_SCALE;
// oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow's marker that stops a press from panning, not a style
const NO_PAN_CLASS = "nopan";

function tokenStatuses(visual: LearnNodeVisual, due: boolean, mistakes: number, overview: boolean) {
  const primary =
    visual === "owned" || (!overview && (visual === "assisted" || visual === "locked"))
      ? visual
      : null;
  const visibleMistakes = overview ? 0 : mistakes;
  const count = Number(primary !== null) + Number(due) + Number(visibleMistakes > 0);
  // The 16px slot ends at the circle edge. Assisted extends 20px beyond it. Chips overlap by 4px.
  const extraWidth =
    count > 2 ? 4 : visibleMistakes > 0 ? (String(visibleMistakes).length - 1) * 6 : 0;
  const clearance = (primary === "assisted" ? 28 : 8) + (count > 1 ? 12 : 0) + extraWidth;
  return { primary, due, mistakes: visibleMistakes, count, clearance };
}

export function SkillTokenNode({ data }: NodeProps<SkillTokenFlowNode>) {
  const gt = useGT();
  const m = useMessages();
  const { viewportStore } = useReactFlowStoreApi();
  const overview = useViewportStore(selectIsOverview);
  const [tooltipScale, setTooltipScale] = useState(1);

  const {
    entry,
    selected,
    upNext,
    startHere,
    due,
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
    onBuildRoute,
  } = data;

  const { node, role, size, labelWidth, labelHeight, routeStep, done } = entry;
  const visual = learnNodeVisual(node.status);
  const kind = resolveLearnNodeKind(node);
  const kindMeta = learnNodeKindMeta(node);
  const landmark = node.landmark === true;
  const capstone = role === "capstone";
  const tone = LEARN_CLUSTER_TONES[cluster?.color ?? kindMeta.color];
  const retrievability = learnRetrievabilityPercent(node);
  const mistakes = node.mistakeCount ?? 0;
  const statuses = tokenStatuses(visual, due, mistakes, overview);
  const Icon = LEARN_NODE_ICONS[node.icon ?? kindMeta.icon];
  const keepLabel = landmark || capstone || selected || upNext || (routeActive && entry.inRoute);

  const syncTooltipScale = () => {
    setTooltipScale(viewportStore.getState().transform[2]);
  };

  let status: string;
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

  const label =
    role === "side"
      ? gt`${{ title: node.title }}, side mission, ${{ status }}`
      : capstone
        ? gt`${{ title: node.title }}, capstone, ${{ status }}`
        : gt`${{ title: node.title }}, ${{ status }}`;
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
      <TokenTooltipStatus
        entry={entry}
        visual={visual}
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
        offRoute ? "pointer-events-none invisible opacity-0" : "pointer-events-auto",
      )}
      data-testid="learn-skill-node"
      data-in-route={entry.inRoute}
      data-role={role}
      data-kind={kind}
      data-cluster={cluster?.id}
      data-landmark={landmark || undefined}
      style={{ width: size, height: size }}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        aria-hidden="true"
        className="pointer-events-none opacity-0"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        aria-hidden="true"
        className="pointer-events-none opacity-0"
      />
      <SharedTooltipTrigger
        label={tooltip}
        side="right"
        sideOffset={Math.max(8, Math.ceil(statuses.clearance * tooltipScale))}
        render={
          <button
            type="button"
            data-slug={node.slug}
            data-status={visual}
            data-done={done || undefined}
            data-role={role}
            data-kind={kind}
            data-cluster={cluster?.id}
            aria-pressed={selected}
            aria-label={label}
            tabIndex={offRoute ? -1 : undefined}
            onPointerEnter={syncTooltipScale}
            onFocus={syncTooltipScale}
            onClick={onSelect}
            onDoubleClick={onOpen}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              onOpen();
            }}
            className={cn(
              "relative flex size-full cursor-pointer items-center justify-center rounded-full border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              "transition-[color,background-color,border-color] duration-400 ease-out motion-reduce:transition-none",
              visual === "locked"
                ? "border-border bg-background text-muted-foreground/50"
                : visual === "assisted"
                  ? tone.half
                  : visual === "owned" || done
                    ? tone.strong
                    : cn("bg-background", tone.rim),
              selected
                ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
                : startHere && "ring-2 ring-primary ring-offset-2 ring-offset-background",
              dimmed && !selected && "opacity-35",
              unlocked && "learn-token-unlocked",
            )}
          >
            <Icon aria-hidden="true" className={landmark || capstone ? "size-5" : "size-4"} />
            {statuses.count > 0 ? (
              <TokenStatusStack statuses={statuses} selected={selected} />
            ) : null}
          </button>
        }
      />
      {routeStep !== undefined && !offRoute ? (
        <span
          data-testid="learn-route-step"
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full text-2xs leading-none font-medium tabular-nums ring-2 ring-background group-data-[lod=overview]/canvas:hidden",
            done ? "bg-primary/15 text-primary" : "bg-primary text-primary-foreground",
          )}
        >
          {routeStep}
        </span>
      ) : null}
      {upNext && !offRoute ? (
        <span
          data-testid="learn-up-next"
          className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 inline-flex -translate-x-1/2 rounded-sm bg-background whitespace-nowrap"
        >
          <Badge size="micro">{startHere ? <T>Start here</T> : <T>Up next</T>}</Badge>
        </span>
      ) : null}
      <span
        data-testid="learn-node-label"
        className={cn(
          "learn-node-label pointer-events-none absolute left-1/2 flex -translate-x-1/2 flex-col items-center text-center leading-4",
          !keepLabel && "group-data-[lod=overview]/canvas:invisible",
          dimmed && !selected && "opacity-35",
        )}
        style={{ top: size + LEARN_SKILL_LABEL_GAP, width: labelWidth }}
      >
        <span
          className={cn(
            "line-clamp-2 text-xs",
            landmark || capstone || selected ? "font-semibold" : "font-medium",
            visual === "locked" && !selected ? "text-muted-foreground" : "text-foreground",
            (landmark || capstone) && "group-data-[lod=overview]/canvas:text-base",
          )}
        >
          {node.title}
        </span>
      </span>
      {analogy !== undefined && !offRoute ? (
        <TokenAnalogyCue
          analogy={analogy}
          top={size + LEARN_SKILL_LABEL_GAP + labelHeight}
          width={labelWidth}
        />
      ) : null}
      {selected && !offRoute ? (
        <SkillTokenActionsToolbar
          title={node.title}
          clearance={statuses.clearance}
          quietActions={quietActions}
          onOpen={onOpen}
          onBuildRoute={onBuildRoute}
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
  const isCue = useViewportStore(selectIsCue);
  if (!isCue) return null;
  return (
    <span
      data-testid="learn-node-cue"
      className="pointer-events-none absolute left-1/2 line-clamp-1 -translate-x-1/2 text-center text-2xs leading-3.5 text-muted-foreground"
      style={{ top, width }}
    >
      <span data-testid="learn-node-analogy" className="text-foreground">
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
  onBuildRoute,
}: {
  readonly title: string;
  readonly clearance: number;
  readonly quietActions: boolean;
  readonly onOpen: () => void;
  readonly onBuildRoute: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    // Button's will-change gives each one a layer Chrome rasters once, so it stays blurry when the map zooms.
    <div
      className={cn(
        NO_PAN_CLASS,
        "absolute top-1/2 left-full z-20 flex -translate-y-1/2 items-center gap-1.5 group-data-[lod=overview]/canvas:hidden [&_button]:will-change-auto!",
      )}
      style={{ marginInlineStart: clearance }}
    >
      {onBuildRoute ? (
        <span className="inline-flex rounded-sm bg-background">
          <Button
            data-skill-tree-control
            size="micro"
            variant={quietActions ? "outline" : "default"}
            aria-label={gt`Build route to ${{ title }}`}
            onClick={onBuildRoute}
          >
            <RouteIcon />
            {gt({ context: "verb, shows the path of prerequisites to a module" })`Route`}
          </Button>
        </span>
      ) : null}
      <span className="inline-flex rounded-sm bg-background">
        <Button
          data-skill-tree-control
          size="micro"
          variant={onBuildRoute || quietActions ? "outline" : "default"}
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
  retrievability,
  mistakes,
  due,
  unmetTitles,
}: {
  readonly entry: LearnSkillTreeLayoutNode;
  readonly visual: LearnNodeVisual;
  readonly retrievability: number | null;
  readonly mistakes: number;
  readonly due: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const { node, done } = entry;
  return (
    <span
      data-testid="learn-node-tooltip-status"
      className="mt-0.5 flex flex-col items-start gap-1"
    >
      <span className="flex flex-wrap items-center gap-1.5">
        {visual !== "reading" ? (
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
      {visual === "active" ? (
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
  statuses,
  selected,
}: {
  readonly statuses: ReturnType<typeof tokenStatuses>;
  readonly selected: boolean;
}) {
  const { primary, due, mistakes, count } = statuses;
  return (
    <span
      data-testid="learn-node-status-stack"
      aria-hidden="true"
      dir="ltr"
      className="pointer-events-none absolute -bottom-0.5 left-[calc(100%-0.875rem)] isolate flex w-max items-center *:not-first:-ms-1"
    >
      {primary === "owned" ? (
        <span className="flex size-4 items-center justify-center rounded-full bg-success text-white ring-2 ring-background">
          <LearnNodeStatusIcon status="owned" className="size-2.5" strokeWidth={3} />
        </span>
      ) : null}
      {primary === "assisted" ? (
        <span className="flex h-4 w-9 items-center justify-center gap-0.5 rounded-full border border-border bg-card text-3xs leading-none font-semibold text-foreground tabular-nums ring-2 ring-background not-only:pr-1">
          <LearnNodeStatusIcon status="assisted" className="size-2.5" strokeWidth={2.5} />
          {"1/2"}
        </span>
      ) : null}
      {primary === "locked" ? (
        <span
          className={cn(
            "flex size-4 items-center justify-center rounded-full border border-border bg-background text-muted-foreground ring-2 ring-background transition-opacity duration-160 motion-reduce:transition-none",
            !selected &&
              count === 1 &&
              "opacity-0 group-focus-within/token:opacity-100 group-hover/token:opacity-100",
          )}
        >
          <LearnNodeStatusIcon status="locked" className="size-2" strokeWidth={2.5} />
        </span>
      ) : null}
      {count > 2 ? (
        <span
          data-testid="learn-node-status-overflow"
          className="z-10 flex h-4 w-5 items-center justify-center rounded-full border border-border bg-card text-3xs leading-none font-semibold text-foreground tabular-nums ring-2 ring-background"
        >
          {`+${count - 1}`}
        </span>
      ) : due ? (
        <span className="z-10 flex size-4 items-center justify-center rounded-full bg-warning text-white ring-2 ring-background">
          <LearnNodeStatusIcon status="due" className="size-2.5" strokeWidth={2.5} />
        </span>
      ) : null}
      {mistakes > 0 && count <= 2 ? (
        <span
          data-testid="learn-node-mistakes"
          className="z-20 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-3xs leading-none font-semibold text-white tabular-nums ring-2 ring-background"
        >
          {mistakes}
        </span>
      ) : null}
    </span>
  );
}
