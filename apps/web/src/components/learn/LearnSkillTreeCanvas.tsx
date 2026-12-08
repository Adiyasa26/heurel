import type { LearnCluster, LearnNodeIcon, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { resolveLearnNodeKind, unmetLearnPrerequisites } from "@t3tools/shared/learnTree";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  LockIcon,
  MinusIcon,
  PlusIcon,
  RouteIcon,
  ScanIcon,
  XIcon,
} from "lucide-react";
import {
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import type { LearnSkillTreeFilter } from "~/learnStudioStore";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import {
  fitLearnSkillTree,
  isLearnNodeDue,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
  layoutLearnSkillTree,
  learnDueSlugSet,
  learnNodeVisual,
  learnRetrievabilityPercent,
  type LearnSkillTreeLayoutEdge,
  type LearnSkillTreeLayoutNode,
  type LearnSkillTreeView,
  matchesLearnSkillTreeFilter,
  summarizeLearnClusters,
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";
import {
  findLearnCluster,
  LEARN_CLUSTER_TONES,
  LEARN_NODE_ICONS,
  LEARN_NODE_KIND_META,
  type LearnClusterTone,
} from "./learnNodeMeta";

const DRAG_THRESHOLD_PX = 3;
const ZOOM_STEP = 0.1;
// The rail's distance from the canvas edge, and the room Fit leaves beside it.
const RAIL_EDGE_OFFSET = 12;
const RAIL_CLEARANCE = 12;
const RAIL_FALLBACK_WIDTH = 120;

export interface LearnSkillTreeCanvasProps {
  readonly tree: LearnTreeSnapshot;
  readonly selectedSlug: string | null;
  readonly filter: LearnSkillTreeFilter;
  /** Room the floating details card covers on the right, so Fit centers in what stays visible. */
  readonly insetRight: number;
  /** The details card is open: it owns the route and the strong actions, so the canvas quiets. */
  readonly detailsShown: boolean;
  readonly onFilterChange: (filter: LearnSkillTreeFilter) => void;
  readonly onSelectNode: (slug: string) => void;
  readonly onOpenNode: (slug: string) => void;
  /** The goal Route Mode narrows the canvas to; null shows the whole tree. */
  readonly routeGoalSlug?: string | null;
  /** Without it the canvas offers no way into or out of Route Mode. */
  readonly onRouteGoalChange?: ((slug: string | null) => void) | undefined;
}

/** The course as a pannable, zoomable prerequisite graph, one tier per row. */
export function LearnSkillTreeCanvas({
  tree,
  selectedSlug,
  filter,
  insetRight,
  detailsShown,
  onFilterChange,
  onSelectNode,
  onOpenNode,
  routeGoalSlug = null,
  onRouteGoalChange,
}: LearnSkillTreeCanvasProps) {
  const gt = useGT();
  const markerId = `learn-arrow-${useId().replace(/[^w-]/g, "")}`;
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    readonly startX: number;
    readonly startY: number;
    readonly view: LearnSkillTreeView;
    moved: boolean;
  } | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [railWidth, setRailWidth] = useState(0);
  const [userView, setUserView] = useState<LearnSkillTreeView | null>(null);
  const [clusterFilter, setClusterFilter] = useState<string | null>(null);
  // A different course, or entering or leaving a route, starts from its own fitted view.
  const [viewKey, setViewKey] = useState({ courseId: tree.courseId, routeGoalSlug });
  if (viewKey.courseId !== tree.courseId || viewKey.routeGoalSlug !== routeGoalSlug) {
    setViewKey({ courseId: tree.courseId, routeGoalSlug });
    setUserView(null);
  }

  const layout = layoutLearnSkillTree(tree.nodes, selectedSlug, {
    routeGoalSlug,
    recommendedGoal: tree.recommendedGoal,
  });
  const routeActive = layout.routeSlugs.length > 0;
  const summary = summarizeLearnSkillTree(tree);
  const hasSideMissions = summary.sideTotal > 0;
  const filters: ReadonlyArray<LearnSkillTreeFilter> = hasSideMissions
    ? ["all", "core", "due", "mistakes"]
    : ["all", "due", "mistakes"];
  const dueSlugs = learnDueSlugSet(tree);
  const clusters = summarizeLearnClusters(tree);
  const activeCluster = clusters.some((entry) => entry.cluster.id === clusterFilter)
    ? clusterFilter
    : null;
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const titleOf = (slug: string) => bySlug.get(slug)?.title ?? slug;
  const insetLeft = RAIL_EDGE_OFFSET + (railWidth || RAIL_FALLBACK_WIDTH) + RAIL_CLEARANCE;
  const view =
    userView ?? fitLearnSkillTree(layout, viewport, { left: insetLeft, right: insetRight });
  const gatedSources = new Set<string>();
  const gateEdges = layout.edges.filter((edge) => {
    if (!edge.gated || gatedSources.has(edge.from)) return false;
    gatedSources.add(edge.from);
    return true;
  });
  const dimUnrelatedEdges = selectedSlug !== null && !routeActive;
  const routeOwned = layout.nodes.filter(
    (entry) => learnNodeVisual(entry.node.status) === "owned",
  ).length;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the canvas viewport so Fit and the initial view center the graph
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    return observeResize(element, (entries) => {
      const rect = entries.at(-1)?.contentRect;
      if (rect) setViewport({ width: rect.width, height: rect.height });
    });
  }, []);

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const element = viewportRef.current;
    if (!element) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const rect = element.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.002);
      setUserView(
        zoomLearnSkillTreeView(view, view.scale * factor, {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        }),
      );
      return;
    }
    setUserView({ ...view, x: view.x - event.deltaX, y: view.y - event.deltaY });
  });

  const measureRail = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeResize(element, (entries) => {
      const entry = entries.at(-1);
      if (entry) setRailWidth(entry.borderBoxSize[0]?.inlineSize ?? element.offsetWidth);
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a non-passive wheel listener, so ctrl+wheel zooms the graph instead of the page
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, []);

  const zoomBy = (delta: number) =>
    setUserView(
      zoomLearnSkillTreeView(view, view.scale + delta, {
        x: insetLeft + Math.max(0, viewport.width - insetLeft - insetRight) / 2,
        y: viewport.height / 2,
      }),
    );

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("[data-skill-tree-control]")) {
      return;
    }
    drag.current = { startX: event.clientX, startY: event.clientY, view, moved: false };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!current.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      current.moved = true;
      // Captured only once it is a drag, so a plain click still lands on the node under it.
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setUserView({ ...current.view, x: current.view.x + dx, y: current.view.y + dy });
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.moved && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    drag.current = null;
  };

  const filterLabel = (value: LearnSkillTreeFilter) => {
    switch (value) {
      case "all":
        return gt("All", { $context: "skill tree filter showing every node" });
      case "core":
        return gt("Core", { $context: "skill tree filter hiding optional side missions" });
      case "due":
        return gt("Due {count}", { count: summary.due });
      case "mistakes":
        return gt("Mistakes {count}", { count: summary.mistakes });
    }
  };
  const filterEmpty = (value: LearnSkillTreeFilter) =>
    (value === "due" && summary.due === 0) || (value === "mistakes" && summary.mistakes === 0);

  return (
    <section
      aria-label={gt("Skill tree")}
      data-testid="learn-skill-tree"
      className="relative flex min-h-0 flex-1 flex-col bg-background"
    >
      <div
        ref={viewportRef}
        data-testid="learn-skill-tree-viewport"
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          data-testid="learn-skill-tree-canvas"
          data-lod={view.scale < LEARN_SKILL_TREE_OVERVIEW_SCALE ? "overview" : "detail"}
          data-route-mode={routeActive ? "route" : "full"}
          className="group/canvas absolute top-0 left-0 origin-top-left"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
        >
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-visible"
            width={layout.width}
            height={layout.height}
          >
            <defs>
              <ArrowMarker id={`${markerId}-prereq`} className="fill-primary" />
              <ArrowMarker id={`${markerId}-unlocks`} className="fill-foreground/45" />
            </defs>
            {layout.edges.map((edge) => (
              <SkillEdge
                key={edge.id}
                edge={edge}
                markerId={markerId}
                dimmed={dimUnrelatedEdges && edge.highlightKind === "none" && !edge.gated}
              />
            ))}
          </svg>
          {layout.nodes.map((entry) => {
            const { node } = entry;
            const unmet = unmetLearnPrerequisites(node, bySlug);
            const selected = node.slug === selectedSlug;
            return (
              <SkillNodeCard
                key={node.slug}
                entry={entry}
                selected={selected}
                upNext={node.slug === layout.upNextSlug}
                due={isLearnNodeDue(node, dueSlugs)}
                cluster={findLearnCluster(tree, node.cluster)}
                dimmed={
                  !matchesLearnSkillTreeFilter(node, filter, dueSlugs) ||
                  (activeCluster !== null && node.cluster !== activeCluster)
                }
                quietActions={detailsShown}
                unmetTitles={unmet.map((prereq) => prereq.title)}
                twinRepTitles={unmet.flatMap((prereq) =>
                  prereq.hasPendingTwinRep ? [prereq.title] : [],
                )}
                onSelect={() => {
                  if (drag.current?.moved) return;
                  onSelectNode(node.slug);
                }}
                onOpen={() => onOpenNode(node.slug)}
                onBuildRoute={
                  selected && unmet.length > 0 && routeGoalSlug !== node.slug && onRouteGoalChange
                    ? () => onRouteGoalChange(node.slug)
                    : undefined
                }
              />
            );
          })}
          {gateEdges.map((edge) => (
            <div
              key={`gate:${edge.id}`}
              className="pointer-events-none absolute flex h-5 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border border-warning/50 bg-background px-2 text-2xs leading-none font-medium whitespace-nowrap text-warning"
              style={{ left: edge.midX, top: edge.midY }}
            >
              <LockIcon aria-hidden="true" className="size-3" />
              {gt("Twin-Rep gate · own {title} to unlock", { title: titleOf(edge.from) })}
            </div>
          ))}
        </div>

        {routeActive && !detailsShown ? (
          <div
            data-skill-tree-control
            data-testid="learn-route-fallback"
            data-route-goal={routeGoalSlug ?? undefined}
            className="absolute top-3 z-10 flex h-8 cursor-default items-center gap-1.5 rounded-xl border border-border bg-card/95 ps-2.5 pe-1 text-xs backdrop-blur-md"
            style={{ left: insetLeft, maxWidth: `calc(100% - ${insetLeft + insetRight + 12}px)` }}
          >
            <RouteIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            <span className="truncate font-medium text-foreground tabular-nums">
              {gt("Route · {owned}/{total}", {
                owned: routeOwned,
                total: layout.routeSlugs.length,
              })}
            </span>
            {onRouteGoalChange ? (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Exit route")}
                onClick={() => onRouteGoalChange(null)}
              >
                <XIcon />
              </Button>
            ) : null}
          </div>
        ) : null}

        <div
          ref={measureRail}
          data-skill-tree-control
          data-testid="learn-skill-tree-rail"
          className="absolute top-1/2 left-3 z-10 flex max-h-[calc(100%-1.5rem)] -translate-y-1/2 cursor-default flex-col items-stretch gap-1 overflow-y-auto rounded-xl border border-border bg-card/95 p-1.5 text-sm backdrop-blur-md"
        >
          <ToggleGroup
            size="compact"
            orientation="vertical"
            className="w-full flex-col items-stretch"
            aria-label={gt("Filter skill tree")}
            value={[filter]}
            onValueChange={(values) => {
              const next = filters.find((candidate) => candidate === values[0]);
              // Pressing All again, even while it is already on, also drops the cluster filter.
              if (next === undefined || next === "all") setClusterFilter(null);
              if (next) onFilterChange(next);
            }}
          >
            {filters.map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
                data-empty={filterEmpty(value) || undefined}
                className="justify-start"
              >
                <span
                  className={cn(
                    "px-1 tabular-nums",
                    filterEmpty(value) && value !== filter && "text-muted-foreground/60",
                  )}
                >
                  {filterLabel(value)}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {clusters.length > 1 ? (
            <>
              <span aria-hidden="true" className="h-px w-full shrink-0 bg-border" />
              <ToggleGroup
                size="compact"
                orientation="vertical"
                data-testid="learn-skill-tree-clusters"
                className="w-full flex-col items-stretch"
                aria-label={gt("Filter skill tree by cluster")}
                value={activeCluster === null ? [] : [activeCluster]}
                onValueChange={(values) => setClusterFilter(values[0] ?? null)}
              >
                {clusters.map(({ cluster, total, owned }) => (
                  <ToggleGroupItem
                    key={cluster.id}
                    value={cluster.id}
                    data-cluster={cluster.id}
                    aria-label={gt("{cluster}, {owned} of {total} owned", {
                      cluster: cluster.title,
                      owned,
                      total,
                    })}
                    className="justify-start"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "ms-1 size-2 shrink-0 rounded-full",
                        LEARN_CLUSTER_TONES[cluster.color].accent,
                      )}
                    />
                    <span className="max-w-32 truncate px-0.5">{cluster.title}</span>
                    <span className="ms-auto ps-1.5 pe-1 text-muted-foreground tabular-nums">
                      {`${owned}/${total}`}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </>
          ) : null}
          <span aria-hidden="true" className="h-px w-full shrink-0 bg-border" />
          <div
            data-testid="learn-skill-tree-legend"
            className="flex flex-col gap-1.5 px-1.5 py-0.5 text-xs text-muted-foreground"
          >
            <LegendDot className="border-2 border-success">
              <T>Owned</T>
            </LegendDot>
            <LegendDot className="border-2 border-warning">
              <T>Assisted</T>
            </LegendDot>
            <LegendDot className="border-2 border-primary">
              <T>Active</T>
            </LegendDot>
            <LegendDot className="border border-dashed border-muted-foreground">
              <T>Locked</T>
            </LegendDot>
            <LegendDot className="mx-0.5 size-2 bg-warning">
              <T context="spaced review due status">Due</T>
            </LegendDot>
          </div>
          <span aria-hidden="true" className="h-px w-full shrink-0 bg-border" />
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-0.5">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Zoom out")}
                onClick={() => zoomBy(-ZOOM_STEP)}
              >
                <MinusIcon />
              </Button>
              <span
                data-testid="learn-skill-tree-zoom"
                className="min-w-9 text-center text-xs text-muted-foreground tabular-nums"
              >
                {`${Math.round(view.scale * 100)}%`}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Zoom in")}
                onClick={() => zoomBy(ZOOM_STEP)}
              >
                <PlusIcon />
              </Button>
            </div>
            <Button size="xs" variant="ghost" className="w-full" onClick={() => setUserView(null)}>
              <ScanIcon />
              <T>Fit</T>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function ArrowMarker({ id, className }: { readonly id: string; readonly className: string }) {
  return (
    <marker
      id={id}
      viewBox="0 0 8 8"
      refX={7}
      refY={4}
      markerWidth={7}
      markerHeight={7}
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      <path d="M0 0.5 L8 4 L0 7.5 z" className={className} />
    </marker>
  );
}

/** One look per edge, in priority order: a Twin-Rep gate outranks the selection's highlights. */
function SkillEdge({
  edge,
  markerId,
  dimmed,
}: {
  readonly edge: LearnSkillTreeLayoutEdge;
  readonly markerId: string;
  readonly dimmed: boolean;
}) {
  let className: string;
  let strokeWidth: number;
  let strokeDasharray: string | undefined;
  let marker: string | undefined;
  let kind: string;
  if (edge.gated) {
    kind = "gated";
    className = "stroke-warning";
    strokeWidth = 1.75;
    strokeDasharray = "6 4";
  } else if (edge.highlightKind === "prereq") {
    kind = "prereq";
    className = "stroke-primary";
    strokeWidth = 2.25;
    marker = `url(#${markerId}-prereq)`;
  } else if (edge.highlightKind === "unlocks") {
    kind = "unlocks";
    className = "stroke-foreground/45";
    strokeWidth = 1.75;
    marker = `url(#${markerId}-unlocks)`;
  } else if (edge.highlightKind === "spine") {
    kind = "spine";
    className = "stroke-foreground/35";
    strokeWidth = 2;
  } else if (edge.isSide) {
    kind = "side";
    // The border token nearly vanishes on dark backgrounds; a muted stroke stays legible.
    className = "stroke-muted-foreground/55";
    strokeWidth = 1.25;
    strokeDasharray = "3 4";
  } else {
    kind = "core";
    className = "stroke-border opacity-80";
    strokeWidth = 1.5;
  }
  return (
    <path
      d={edge.path}
      data-edge={edge.id}
      data-edge-kind={kind}
      fill="none"
      strokeWidth={strokeWidth}
      strokeDasharray={strokeDasharray}
      markerEnd={marker}
      className={cn(className, dimmed && (kind === "side" ? "opacity-60" : "opacity-25"))}
    />
  );
}

function LegendDot({
  className,
  children,
}: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden="true" className={cn("size-3 shrink-0 rounded-full", className)} />
      {children}
    </span>
  );
}

function SkillNodeCard({
  entry,
  selected,
  upNext,
  due,
  cluster,
  dimmed,
  quietActions,
  unmetTitles,
  twinRepTitles,
  onSelect,
  onOpen,
  onBuildRoute,
}: {
  readonly entry: LearnSkillTreeLayoutNode;
  readonly selected: boolean;
  readonly upNext: boolean;
  readonly due: boolean;
  readonly cluster: LearnCluster | undefined;
  readonly dimmed: boolean;
  /** Outlines the selected card's actions while another surface owns the primary ones. */
  readonly quietActions: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
  /** Unmet prerequisites that passed with help and wait only on their Twin Rep. */
  readonly twinRepTitles: ReadonlyArray<string>;
  readonly onSelect: () => void;
  readonly onOpen: () => void;
  /** Present only on a selected card its prerequisites still block. */
  readonly onBuildRoute: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { node, role, x, y, width, height, routeStep } = entry;
  const visual = learnNodeVisual(node.status);
  const kind = resolveLearnNodeKind(node);
  const kindMeta = LEARN_NODE_KIND_META[kind];
  const tone = LEARN_CLUSTER_TONES[cluster?.color ?? kindMeta.color];
  const hub = kind === "hub";
  const retrievability = learnRetrievabilityPercent(node);
  const mistakes = node.mistakeCount ?? 0;
  const side = role === "side";
  const capstone = role === "capstone";

  let subtitle: string;
  switch (visual) {
    case "owned":
      subtitle =
        due && retrievability !== null
          ? gt("R {percent}% · due for review", { percent: retrievability })
          : retrievability !== null
            ? gt("Owned · R {percent}%", { percent: retrievability })
            : gt("Owned");
      break;
    case "assisted":
      subtitle = node.hasStartedTwinRep
        ? gt("Rep 2 in progress")
        : node.hasPendingTwinRep
          ? gt("Assisted · Rep 1/2")
          : gt("Assisted");
      break;
    case "active":
      subtitle =
        node.stepCount && node.stepCount > 0
          ? gt("Active · step {done}/{total}", {
              done: node.completedStepCount ?? 0,
              total: node.stepCount,
            })
          : gt("Active · not started");
      break;
    case "locked":
      subtitle =
        unmetTitles.length > 0
          ? gt("Locked · needs {count}", { count: unmetTitles.length })
          : gt("Locked");
      break;
    case "reading":
      subtitle = gt("Reading", { $context: "status of an open module with no check to master" });
      break;
  }

  const label = side
    ? gt("{title}, side mission, {status}", { title: node.title, status: subtitle })
    : capstone
      ? gt("{title}, capstone, {status}", { title: node.title, status: subtitle })
      : gt("{title}, {status}", { title: node.title, status: subtitle });

  return (
    <div
      className={cn("absolute", selected && "z-20")}
      data-testid="learn-skill-node"
      data-role={role}
      data-kind={kind}
      data-cluster={cluster?.id}
      style={{ left: x, top: y, width, height }}
    >
      <SkillNodeTooltip
        label={
          unmetTitles.length === 0
            ? null
            : twinRepTitles.length === unmetTitles.length
              ? gt("Complete the Twin Rep on {title} to unlock", {
                  title: twinRepTitles.join(", "),
                })
              : gt("Needs {titles}", { titles: unmetTitles.join(", ") })
        }
      >
        <button
          type="button"
          data-slug={node.slug}
          data-status={visual}
          data-role={role}
          data-kind={kind}
          data-cluster={cluster?.id}
          aria-pressed={selected}
          aria-label={label}
          onClick={onSelect}
          onDoubleClick={onOpen}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            onOpen();
          }}
          className={cn(
            "relative flex size-full cursor-pointer items-center rounded-xl border text-left outline-none focus-visible:border-primary",
            side ? "gap-2 px-3" : "gap-3 px-4",
            visual === "locked" && "border-dashed",
            side
              ? "border-border/75 bg-card/60 text-foreground"
              : capstone
                ? cn(
                    "bg-card text-foreground",
                    visual === "owned" ? "border-success/50" : "border-primary/40",
                  )
                : visual === "locked"
                  ? "border-border bg-background text-muted-foreground"
                  : "border-border bg-card text-foreground",
            side && visual === "locked" && "text-muted-foreground",
            selected && "border-2 border-primary ring-4 ring-primary/16",
            dimmed && !selected && "opacity-35",
          )}
        >
          {hub ? (
            <span
              aria-hidden="true"
              data-testid="learn-hub-accent"
              className={cn(
                "absolute inset-x-3 top-0 h-0.75 rounded-b-full",
                tone.accent,
                visual === "locked" && "opacity-40",
              )}
            />
          ) : null}
          <NodeGlyph
            visual={visual}
            icon={node.icon ?? kindMeta.icon}
            tone={tone}
            compact={side}
            landmark={hub || kind === "capstone"}
          />
          <span className="flex min-w-0 flex-col gap-1">
            <span
              className={cn(
                "line-clamp-2 font-semibold group-data-[lod=overview]/canvas:text-base",
                side ? "text-xs" : "text-sm",
              )}
            >
              {node.title}
            </span>
            <span
              className={cn(
                "flex min-w-0 items-center gap-1.5 text-xs group-data-[lod=overview]/canvas:hidden",
                visual === "assisted" || (visual === "owned" && due)
                  ? "text-warning"
                  : "text-muted-foreground",
              )}
            >
              <span
                data-testid="learn-node-kind"
                className={cn(
                  "inline-flex max-w-[55%] shrink-0 items-center gap-1 rounded-sm border px-1 text-2xs leading-4",
                  visual === "locked" ? "border-border/75 text-muted-foreground" : tone.badge,
                )}
              >
                <span className="truncate">
                  {hub && cluster
                    ? gt("{kind} · {cluster}", { kind: m(kindMeta.label), cluster: cluster.title })
                    : m(kindMeta.label)}
                </span>
              </span>
              <span className="truncate">{subtitle}</span>
            </span>
          </span>
          {due ? (
            <span
              aria-hidden="true"
              className="absolute top-2.5 right-2.5 size-2 rounded-full bg-warning"
            />
          ) : null}
        </button>
      </SkillNodeTooltip>
      {routeStep !== undefined || upNext ? (
        <div
          className={cn(
            "pointer-events-none absolute top-0 z-10 flex -translate-y-1/2 items-center gap-1.5",
            routeStep !== undefined ? "-left-2.5" : "left-3",
          )}
        >
          {routeStep !== undefined ? (
            <span
              data-testid="learn-route-step"
              aria-hidden="true"
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full text-2xs leading-none font-medium tabular-nums",
                visual === "owned"
                  ? "border border-success/50 bg-background text-success"
                  : "bg-primary text-primary-foreground",
              )}
            >
              {routeStep}
            </span>
          ) : null}
          {upNext ? (
            <span data-testid="learn-up-next" className="inline-flex rounded-sm bg-background">
              <Badge size="micro">
                <T>Up next</T>
              </Badge>
            </span>
          ) : null}
        </div>
      ) : null}
      {mistakes > 0 ? (
        <span
          data-testid="learn-node-mistakes"
          className={cn(
            "pointer-events-none absolute top-0 right-3 z-10 inline-flex -translate-y-1/2 rounded-sm bg-background",
            dimmed && !selected && "opacity-35",
          )}
        >
          <Badge size="micro" variant="error">
            <T>
              <Var>{mistakes}</Var> mistakes
            </T>
          </Badge>
        </span>
      ) : null}
      {selected ? (
        <div className="absolute right-3 bottom-0 z-20 flex translate-y-1/2 items-center gap-1.5 group-data-[lod=overview]/canvas:hidden">
          {onBuildRoute ? (
            <span className="inline-flex rounded-sm bg-background">
              <Button
                data-skill-tree-control
                size="micro"
                variant={quietActions ? "outline" : "default"}
                aria-label={gt("Build route to {title}", { title: node.title })}
                onClick={onBuildRoute}
              >
                <RouteIcon />
                {gt("Route", { $context: "verb, shows the path of prerequisites to a module" })}
              </Button>
            </span>
          ) : null}
          <span className="inline-flex rounded-sm bg-background">
            <Button
              data-skill-tree-control
              size="micro"
              variant={onBuildRoute || quietActions ? "outline" : "default"}
              aria-label={gt("Open {title}", { title: node.title })}
              onClick={onOpen}
            >
              <BookOpenIcon />
              {gt("Open", { $context: "verb, opens a skill tree module's lesson" })}
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** The node's own icon on a kind- or cluster-tinted badge, with mastery layered on its rim. */
function NodeGlyph({
  visual,
  icon,
  tone,
  compact,
  landmark,
}: {
  readonly visual: ReturnType<typeof learnNodeVisual>;
  readonly icon: LearnNodeIcon;
  readonly tone: LearnClusterTone;
  readonly compact: boolean;
  readonly landmark: boolean;
}) {
  const Icon = LEARN_NODE_ICONS[icon];
  return (
    <span
      data-testid="learn-node-glyph"
      data-icon={icon}
      className={cn(
        "relative flex shrink-0 items-center justify-center border",
        landmark ? "rounded-xl" : "rounded-full",
        compact ? "size-7" : "size-9",
        visual === "owned" && cn(tone.surface, "border-2 border-success"),
        visual === "assisted" && cn(tone.surface, "border-2 border-warning"),
        visual === "active" && cn(tone.strong, "border-2"),
        visual === "reading" && tone.surface,
        visual === "locked" && "border-dashed border-muted-foreground/60 bg-muted/40",
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          compact ? "size-3.5" : "size-4",
          visual === "locked" && "text-muted-foreground/70",
        )}
      />
      {visual === "owned" ? (
        <GlyphBadge className="bg-success text-white">
          <CheckIcon aria-hidden="true" className="size-2.5" strokeWidth={3} />
        </GlyphBadge>
      ) : null}
      {visual === "locked" ? (
        <GlyphBadge className="border border-border bg-background text-muted-foreground">
          <LockIcon aria-hidden="true" className="size-2" strokeWidth={2.5} />
        </GlyphBadge>
      ) : null}
      {visual === "assisted" ? (
        <span className="absolute -right-2 -bottom-1.5 rounded-full bg-warning px-1 text-3xs leading-3.5 font-semibold text-white tabular-nums">
          {"1/2"}
        </span>
      ) : null}
    </span>
  );
}

function GlyphBadge({
  className,
  children,
}: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full ring-2 ring-card",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Names a locked module's missing prerequisites; only locked cards pay for a tooltip. */
function SkillNodeTooltip({
  label,
  children,
}: {
  readonly label: string | null;
  readonly children: ReactElement;
}) {
  return label === null ? children : <SharedTooltipTrigger label={label} render={children} />;
}
