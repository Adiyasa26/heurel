import type { LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { unmetLearnPrerequisites } from "@t3tools/shared/learnTree";
import { T, useGT, Var } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  CircleDotIcon,
  FlagIcon,
  InfoIcon,
  LockIcon,
  MinusIcon,
  PlusIcon,
  RouteIcon,
  XIcon,
} from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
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
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";

const DRAG_THRESHOLD_PX = 3;
const ZOOM_STEP = 0.1;
const NARROW_LEGEND_WIDTH = 760;

export interface LearnSkillTreeCanvasProps {
  readonly tree: LearnTreeSnapshot;
  readonly selectedSlug: string | null;
  readonly filter: LearnSkillTreeFilter;
  /** Room the floating details card covers on the right, so Fit centers in what stays visible. */
  readonly insetRight: number;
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
  const [userView, setUserView] = useState<LearnSkillTreeView | null>(null);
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
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const titleOf = (slug: string) => bySlug.get(slug)?.title ?? slug;
  const visibleViewport = {
    width: Math.max(0, viewport.width - insetRight),
    height: viewport.height,
  };
  const view = userView ?? fitLearnSkillTree(layout, visibleViewport);
  const narrow = visibleViewport.width > 0 && visibleViewport.width < NARROW_LEGEND_WIDTH;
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
        x: visibleViewport.width / 2,
        y: visibleViewport.height / 2,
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

  const legendDots = (
    <>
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
      <LegendDot className="size-2 bg-warning">
        <T>Due for review</T>
      </LegendDot>
    </>
  );

  const upNextTitle = layout.upNextSlug === null ? null : titleOf(layout.upNextSlug);
  const upNextButton =
    layout.upNextSlug !== null && upNextTitle !== null ? (
      <Button
        size="xs"
        variant="ghost"
        className="min-w-0"
        onClick={() => {
          if (layout.upNextSlug !== null) onSelectNode(layout.upNextSlug);
        }}
      >
        <span className="truncate">{gt("Up next: {title}", { title: upNextTitle })}</span>
      </Button>
    ) : null;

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
                dimmed={!matchesLearnSkillTreeFilter(node, filter, dueSlugs)}
                unmetTitles={unmet.map((prereq) => prereq.title)}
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
              className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border border-warning/50 bg-background px-2.5 py-0.5 text-xs whitespace-nowrap text-warning"
              style={{ left: edge.midX, top: edge.midY }}
            >
              <LockIcon aria-hidden="true" className="size-3" />
              {gt("Twin-Rep gate · own {title} to unlock", { title: titleOf(edge.from) })}
            </div>
          ))}
        </div>

        {routeActive ? (
          <div
            data-skill-tree-control
            data-testid="learn-route-hud"
            data-route-goal={routeGoalSlug ?? undefined}
            className="absolute top-3 left-3 flex cursor-default items-center gap-1 rounded-xl border border-border bg-card py-1 ps-3 pe-1 text-sm"
            style={{ maxWidth: `calc(100% - ${insetRight + 24}px)` }}
          >
            <RouteIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <span className="ms-1 min-w-0 truncate font-medium text-foreground">
              {gt("Route to {title}", { title: titleOf(routeGoalSlug ?? "") })}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {gt("· {owned} of {total} owned", {
                owned: routeOwned,
                total: layout.routeSlugs.length,
              })}
            </span>
            {upNextButton}
            {onRouteGoalChange ? (
              <Button
                size="xs"
                variant="ghost"
                aria-label={gt("Exit route")}
                onClick={() => onRouteGoalChange(null)}
              >
                <XIcon />
                <T>Exit</T>
              </Button>
            ) : null}
          </div>
        ) : (layout.recommendedGoalSlug !== null && onRouteGoalChange) || upNextButton ? (
          <div
            data-skill-tree-control
            data-testid="learn-route-hud"
            className="absolute top-3 left-3 flex cursor-default items-center gap-1 rounded-xl border border-border bg-card p-1 text-sm"
            style={{ maxWidth: `calc(100% - ${insetRight + 24}px)` }}
          >
            {layout.recommendedGoalSlug !== null && onRouteGoalChange ? (
              <Button
                size="xs"
                variant="ghost"
                className="shrink-0"
                onClick={() => {
                  if (layout.recommendedGoalSlug !== null) {
                    onRouteGoalChange(layout.recommendedGoalSlug);
                  }
                }}
              >
                <RouteIcon />
                <T>Recommended path</T>
              </Button>
            ) : null}
            {upNextButton}
          </div>
        ) : null}

        <div
          data-skill-tree-control
          data-testid="learn-skill-tree-legend"
          className={cn(
            "absolute bottom-3 left-3 flex cursor-default items-center gap-x-4 gap-y-1 rounded-xl border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground",
            narrow ? "flex-nowrap gap-x-2" : "flex-wrap",
          )}
          style={{ maxWidth: `calc(100% - ${insetRight + 24}px)` }}
        >
          {narrow ? (
            <Popover>
              <PopoverTrigger render={<Button size="xs" variant="ghost" />}>
                <InfoIcon />
                <T>Legend</T>
              </PopoverTrigger>
              <PopoverPopup side="top" align="start" padding="compact">
                <div
                  data-testid="learn-skill-tree-legend-popover"
                  className="flex flex-col gap-1.5 text-sm text-muted-foreground"
                >
                  {legendDots}
                </div>
              </PopoverPopup>
            </Popover>
          ) : (
            legendDots
          )}
          {hasSideMissions ? (
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {gt("Side {owned}/{total}", {
                owned: summary.sideOwned,
                total: summary.sideTotal,
              })}
            </span>
          ) : null}
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
          <ToggleGroup
            size="compact"
            aria-label={gt("Filter skill tree")}
            value={[filter]}
            onValueChange={(values) => {
              const next = filters.find((candidate) => candidate === values[0]);
              if (next) onFilterChange(next);
            }}
          >
            {filters.map((value) => (
              <ToggleGroupItem key={value} value={value}>
                {filterLabel(value)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Zoom out")}
              onClick={() => zoomBy(-ZOOM_STEP)}
            >
              <MinusIcon />
            </Button>
            <span className="w-11 text-center text-foreground tabular-nums">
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
            <Button size="xs" variant="ghost" onClick={() => setUserView(null)}>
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
    className = "stroke-border opacity-60";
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
      className={cn(className, dimmed && "opacity-25")}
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
      <span aria-hidden="true" className={cn("size-3 rounded-full", className)} />
      {children}
    </span>
  );
}

function SkillNodeCard({
  entry,
  selected,
  upNext,
  due,
  dimmed,
  unmetTitles,
  onSelect,
  onOpen,
  onBuildRoute,
}: {
  readonly entry: LearnSkillTreeLayoutNode;
  readonly selected: boolean;
  readonly upNext: boolean;
  readonly due: boolean;
  readonly dimmed: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
  readonly onSelect: () => void;
  readonly onOpen: () => void;
  /** Present only on a selected card its prerequisites still block. */
  readonly onBuildRoute: (() => void) | undefined;
}) {
  const gt = useGT();
  const { node, role, x, y, width, height, routeStep } = entry;
  const visual = learnNodeVisual(node.status);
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
      subtitle = node.hasPendingTwinRep ? gt("Assisted · Rep 1/2") : gt("Assisted");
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
        unmetTitles.length === 1
          ? gt("Locked · needs {title}", { title: unmetTitles[0] ?? "" })
          : unmetTitles.length > 1
            ? gt("Locked · {count} prereqs", { count: unmetTitles.length })
            : gt("Locked");
      break;
  }

  const label = side
    ? gt("{title}, side mission, {status}", { title: node.title, status: subtitle })
    : capstone
      ? gt("{title}, capstone, {status}", { title: node.title, status: subtitle })
      : gt("{title}, {status}", { title: node.title, status: subtitle });

  return (
    <div
      className="absolute"
      data-testid="learn-skill-node"
      data-role={role}
      style={{ left: x, top: y, width, height }}
    >
      <button
        type="button"
        data-slug={node.slug}
        data-status={visual}
        data-role={role}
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
        <NodeGlyph visual={visual} compact={side} milestone={capstone} />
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
            {side ? (
              <span
                aria-hidden="true"
                className="shrink-0 rounded-sm border border-border/75 px-1 text-2xs leading-4 text-muted-foreground"
              >
                <T>Side</T>
              </span>
            ) : null}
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
      {routeStep !== undefined ? (
        <span
          data-testid="learn-route-step"
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -top-2.5 -left-2.5 z-10 flex size-5 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
            visual === "owned"
              ? "border border-success/50 bg-background text-success"
              : "bg-primary text-primary-foreground",
          )}
        >
          {routeStep}
        </span>
      ) : null}
      {upNext ? (
        <span
          data-testid="learn-up-next"
          className="pointer-events-none absolute -top-2.5 left-4 z-10 inline-flex rounded-sm bg-background"
        >
          <Badge size="sm">
            <T>Up next</T>
          </Badge>
        </span>
      ) : null}
      {mistakes > 0 ? (
        <span
          className={cn(
            "pointer-events-none absolute -top-2.5 right-3 z-10 inline-flex rounded-sm bg-background",
            dimmed && !selected && "opacity-35",
          )}
        >
          <Badge variant="error">
            <T>
              <Var>{mistakes}</Var> mistakes
            </T>
          </Badge>
        </span>
      ) : null}
      {selected ? (
        <div className="absolute right-3 -bottom-3 z-10 flex gap-1.5 group-data-[lod=overview]/canvas:hidden">
          {onBuildRoute ? (
            <Button
              data-skill-tree-control
              size="xs"
              aria-label={gt("Build route to {title}", { title: node.title })}
              onClick={onBuildRoute}
            >
              <RouteIcon />
              {gt("Route", { $context: "verb, shows the path of prerequisites to a module" })}
            </Button>
          ) : null}
          <Button
            data-skill-tree-control
            size="xs"
            variant={onBuildRoute ? "outline" : "default"}
            aria-label={gt("Open {title}", { title: node.title })}
            onClick={onOpen}
          >
            <BookOpenIcon />
            {gt("Open", { $context: "verb, opens a skill tree module's lesson" })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function NodeGlyph({
  visual,
  compact,
  milestone,
}: {
  readonly visual: ReturnType<typeof learnNodeVisual>;
  readonly compact: boolean;
  readonly milestone: boolean;
}) {
  const ring = cn(
    "flex shrink-0 items-center justify-center rounded-full",
    compact ? "size-7" : "size-9",
  );
  const icon = compact ? "size-3.5" : "size-4";
  switch (visual) {
    case "owned":
      return (
        <span className={cn(ring, "border-2 border-success text-success")}>
          <CheckIcon aria-hidden="true" className={icon} />
        </span>
      );
    case "assisted":
      return (
        <span
          className={cn(
            ring,
            "border-2 border-warning text-xs font-semibold text-warning tabular-nums",
          )}
        >
          {"1/2"}
        </span>
      );
    case "active":
      return (
        <span className={cn(ring, "border-2 border-primary text-primary")}>
          {milestone ? (
            <FlagIcon aria-hidden="true" className={icon} />
          ) : (
            <CircleDotIcon aria-hidden="true" className={icon} />
          )}
        </span>
      );
    case "locked":
      return (
        <span
          className={cn(
            ring,
            "border border-dashed",
            milestone ? "border-primary/50 text-primary/70" : "border-muted-foreground",
          )}
        >
          {milestone ? (
            <FlagIcon aria-hidden="true" className={icon} />
          ) : (
            <LockIcon aria-hidden="true" className={compact ? "size-3" : "size-3.5"} />
          )}
        </span>
      );
  }
}
