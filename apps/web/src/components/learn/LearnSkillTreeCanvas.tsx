import type { LearnAnalogyLens, LearnCluster, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import {
  isLearnNodeDone,
  resolveLearnNodeKind,
  unmetLearnPrerequisites,
} from "@t3tools/shared/learnTree";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  ClockIcon,
  LocateFixedIcon,
  LockIcon,
  MinusIcon,
  PlusIcon,
  RouteIcon,
  ScanIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import type { LearnSkillTreeFilter } from "~/learnStudioStore";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import {
  fitLearnSkillTree,
  focusLearnSkillTree,
  isLearnNodeDue,
  layoutLearnSkillTree,
  layoutLearnSkillTreeGeometry,
  LEARN_SKILL_LABEL_GAP,
  learnDueSlugSet,
  learnNodeVisual,
  learnRetrievabilityPercent,
  learnSkillTreeLod,
  learnSkillTreeRouteRegion,
  type LearnSkillTreeLayoutEdge,
  type LearnSkillTreeLayoutNode,
  type LearnSkillTreeLod,
  type LearnSkillTreeView,
  matchesLearnSkillTreeFilter,
  nearestLearnSkillNode,
  refocusLearnSkillTree,
  revealLearnSkillTreeNode,
  summarizeLearnClusters,
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";
import {
  findLearnCluster,
  LEARN_CLUSTER_TONES,
  LEARN_NODE_ICONS,
  learnNodeKindMeta,
} from "./learnNodeMeta";

const DRAG_THRESHOLD_PX = 3;
const ZOOM_STEP = 0.1;
// The rail's distance from the canvas edge, and the room Fit leaves beside it.
const RAIL_EDGE_OFFSET = 12;
const RAIL_CLEARANCE = 12;
const RAIL_FALLBACK_WIDTH = 176;
const RAIL_HEADING =
  "px-1.5 pt-0.5 text-2xs font-medium tracking-wider text-muted-foreground/75 uppercase";
const HINT_STORAGE_KEY = "t3code:learn-map-hint-seen";
const ANALOGY_LENSES: ReadonlyArray<LearnAnalogyLens> = ["fresh", "typescript", "python", "excel"];
const VIM_DIRECTIONS: Readonly<Record<string, "left" | "right" | "up" | "down">> = {
  h: "left",
  j: "down",
  k: "up",
  l: "right",
  ArrowLeft: "left",
  ArrowDown: "down",
  ArrowUp: "up",
  ArrowRight: "right",
};

// The learner's camera per course for this app session, so a return from a step keeps the map
// where they left it while a fresh launch opens on the focused first view again.
const learnMapCameras = new Map<string, LearnSkillTreeView>();

export function forgetLearnMapCameras() {
  learnMapCameras.clear();
}

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A blocked or full store only means the hint shows again.
  }
}

export interface LearnSkillTreeCanvasProps {
  readonly tree: LearnTreeSnapshot;
  readonly selectedSlug: string | null;
  readonly filter: LearnSkillTreeFilter;
  /** Room the floating details card covers on the right, so Fit centers in what stays visible. */
  readonly insetRight: number;
  /** The details card is open: it owns the strong actions, so the canvas quiets. */
  readonly detailsShown: boolean;
  readonly onFilterChange: (filter: LearnSkillTreeFilter) => void;
  readonly onSelectNode: (slug: string) => void;
  readonly onOpenNode: (slug: string) => void;
  /** The goal route focus narrows the map to; null shows the whole map. */
  readonly routeGoalSlug?: string | null;
  /** Without it the canvas offers no way into or out of route focus. */
  readonly onRouteGoalChange?: ((slug: string | null) => void) | undefined;
  /** The node the learner just came back from, panned into view once, and what its pass opened. */
  readonly arrival?: { readonly slug: string; readonly unlocked: ReadonlyArray<string> } | null;
}

/**
 * The course as a pannable, zoomable map: tokens ranked top to bottom by prerequisite, labels
 * under them. Arrows or hjkl travel, / finds, r routes, f fits, Enter opens the selection or else
 * the step up next.
 */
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
  arrival = null,
}: LearnSkillTreeCanvasProps) {
  const gt = useGT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    readonly startX: number;
    readonly startY: number;
    readonly view: LearnSkillTreeView;
    moved: boolean;
  } | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [railWidth, setRailWidth] = useState(0);
  const [userView, setUserView] = useState<LearnSkillTreeView | null>(
    () => learnMapCameras.get(tree.courseId) ?? null,
  );
  // Camera moves the learner didn't drive ease; pans and zooms they drive follow the hand.
  const [easeCamera, setEaseCamera] = useState(false);
  const [viewBeforeRoute, setViewBeforeRoute] = useState<LearnSkillTreeView | null>(null);
  const [clusterFilter, setClusterFilter] = useState<string | null>(null);
  const [lens, setLens] = useState<LearnAnalogyLens>("fresh");
  const [query, setQuery] = useState("");
  const [hintShown, setHintShown] = useState(() => readStored(HINT_STORAGE_KEY) === null);
  const [pendingArrival, setPendingArrival] = useState(arrival?.slug ?? null);
  const [unlockedSlugs] = useState(() => new Set(arrival?.unlocked ?? []));
  const findRef = useRef<HTMLInputElement>(null);
  // A new course opens on its own camera or the focused first view; entering a route frames it,
  // and leaving returns to the view before.
  const [viewKey, setViewKey] = useState({ courseId: tree.courseId, routeGoalSlug });
  if (viewKey.courseId !== tree.courseId) {
    setViewKey({ courseId: tree.courseId, routeGoalSlug });
    setUserView(learnMapCameras.get(tree.courseId) ?? null);
    setViewBeforeRoute(null);
  } else if (viewKey.routeGoalSlug !== routeGoalSlug) {
    setViewKey({ courseId: tree.courseId, routeGoalSlug });
    setEaseCamera(true);
    if (viewKey.routeGoalSlug === null) {
      setViewBeforeRoute(userView);
      setUserView(null);
    } else if (routeGoalSlug === null) {
      setUserView(viewBeforeRoute);
      setViewBeforeRoute(null);
    } else {
      setUserView(null);
    }
  }

  const geometry = layoutLearnSkillTreeGeometry(tree.nodes);
  const layout = layoutLearnSkillTree(
    tree.nodes,
    selectedSlug,
    { routeGoalSlug, recommendedGoal: tree.recommendedGoal },
    geometry,
  );
  const routeActive = layout.routeSlugs.length > 0;
  const summary = summarizeLearnSkillTree(tree);
  const hasSideMissions = summary.sideTotal > 0;
  const dueSlugs = learnDueSlugSet(tree);
  const clusters = summarizeLearnClusters(tree);
  const activeCluster = clusters.some((entry) => entry.cluster.id === clusterFilter)
    ? clusterFilter
    : null;
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const freshCourse = !tree.nodes.some(isLearnNodeDone);
  const insetLeft = RAIL_EDGE_OFFSET + (railWidth || RAIL_FALLBACK_WIDTH) + RAIL_CLEARANCE;
  const inset = { left: insetLeft, right: insetRight };
  const view =
    userView ??
    (routeActive
      ? fitLearnSkillTree(layout, viewport, inset, learnSkillTreeRouteRegion(layout))
      : focusLearnSkillTree(layout, viewport, inset));
  if (pendingArrival !== null && viewport.width > 0) {
    setPendingArrival(null);
    const entry = layout.nodes.find((candidate) => candidate.node.slug === pendingArrival);
    const revealed = entry?.inRoute ? revealLearnSkillTreeNode(entry, view, viewport, inset) : view;
    if (revealed !== view) {
      setEaseCamera(true);
      setUserView(revealed);
    }
  }
  const lod = learnSkillTreeLod(view.scale);
  const hasAnalogies = tree.nodes.some((node) => node.analogies !== undefined);
  const needle = query.trim().toLowerCase();
  const matchesQuery = (title: string) => needle === "" || title.toLowerCase().includes(needle);
  const reachable = routeActive ? layout.nodes.filter((entry) => entry.inRoute) : layout.nodes;
  const filterEmptyNote =
    filter === "due" && summary.due === 0
      ? gt`Nothing due. Your reviews are up to date.`
      : filter === "mistakes" && summary.mistakes === 0
        ? gt`No open mistakes.`
        : null;

  const dismissHint = () => {
    if (!hintShown) return;
    setHintShown(false);
    writeStored(HINT_STORAGE_KEY, "1");
  };

  // Keeps a token the keyboard reached on screen without moving a view that already shows it.
  const bringIntoView = (slug: string) => {
    const entry = layout.nodes.find((candidate) => candidate.node.slug === slug);
    if (!entry || viewport.width === 0) return;
    const revealed = revealLearnSkillTreeNode(entry, view, viewport, inset);
    if (revealed === view) return;
    setEaseCamera(true);
    setUserView(revealed);
  };
  const travelTo = (slug: string | null) => {
    if (slug === null) return;
    onSelectNode(slug);
    bringIntoView(slug);
  };

  const handleCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof Element && event.target.closest("[data-skill-tree-control]"))
      return;
    const direction = VIM_DIRECTIONS[event.key];
    if (direction !== undefined) {
      event.preventDefault();
      travelTo(nearestLearnSkillNode(reachable, selectedSlug, direction));
      return;
    }
    switch (event.key) {
      case "/":
        event.preventDefault();
        findRef.current?.focus();
        return;
      case "f":
        event.preventDefault();
        fit();
        return;
      case "r":
        if (!onRouteGoalChange || selectedSlug === null) return;
        event.preventDefault();
        onRouteGoalChange(routeGoalSlug === selectedSlug ? null : selectedSlug);
        return;
      case "Escape":
        if (!routeActive || !onRouteGoalChange) return;
        event.preventDefault();
        onRouteGoalChange(null);
        return;
      case "Enter": {
        const target = selectedSlug ?? layout.upNextSlug;
        if (target === null) return;
        event.preventDefault();
        onOpenNode(target);
        return;
      }
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the learner's camera in the session's module store, outside React
  useEffect(() => {
    if (userView === null) learnMapCameras.delete(tree.courseId);
    else learnMapCameras.set(tree.courseId, userView);
  }, [tree.courseId, userView]);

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
    setEaseCamera(false);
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
    dismissHint();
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

  const zoomBy = (delta: number) => {
    setEaseCamera(false);
    setUserView(
      zoomLearnSkillTreeView(view, view.scale + delta, {
        x: insetLeft + Math.max(0, viewport.width - insetLeft - insetRight) / 2,
        y: viewport.height / 2,
      }),
    );
  };
  // Fit frames the route in route focus, else the whole map.
  const fit = () => {
    setEaseCamera(true);
    setUserView(routeActive ? null : fitLearnSkillTree(layout, viewport, inset));
  };
  const refocus = () => {
    setEaseCamera(true);
    setUserView(refocusLearnSkillTree(layout, selectedSlug, viewport, inset));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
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
      setEaseCamera(false);
      dismissHint();
    }
    setUserView({ ...current.view, x: current.view.x + dx, y: current.view.y + dy });
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.moved && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    drag.current = null;
  };

  const showAll = () => {
    setClusterFilter(null);
    onFilterChange("all");
  };
  const filterLabel = (value: LearnSkillTreeFilter) => {
    switch (value) {
      case "all":
        return gt({ context: "skill tree filter showing every node" })`All`;
      case "core":
        return gt({ context: "skill tree filter hiding optional side missions" })`Core`;
      case "due":
        return gt`Due ${{ count: summary.due }}`;
      case "mistakes":
        return gt`Mistakes ${{ count: summary.mistakes }}`;
    }
  };
  const filterEmpty = (value: LearnSkillTreeFilter) =>
    (value === "due" && summary.due === 0) || (value === "mistakes" && summary.mistakes === 0);

  return (
    <section
      aria-label={gt({ context: "the course map of steps and routes" })`Map`}
      data-testid="learn-skill-tree"
      className="relative flex min-h-0 flex-1 flex-col bg-background"
    >
      <div
        ref={viewportRef}
        data-testid="learn-skill-tree-viewport"
        tabIndex={0}
        aria-label={gt`Course map. Arrows or h j k l move, / finds, r routes, f fits, Enter opens.`}
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset active:cursor-grabbing"
        onKeyDown={handleCanvasKey}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          data-testid="learn-skill-tree-canvas"
          data-lod={lod}
          data-route-mode={routeActive ? "route" : "full"}
          className={cn(
            "group/canvas absolute top-0 left-0 origin-top-left",
            easeCamera &&
              "transition-transform duration-240 ease-out motion-reduce:transition-none",
          )}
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
            {layout.edges.map((edge) => (
              <SkillEdge key={edge.id} edge={edge} offRoute={routeActive && !edge.inRoute} />
            ))}
          </svg>
          {layout.nodes.map((entry) => {
            const { node } = entry;
            const unmet = unmetLearnPrerequisites(node, bySlug);
            const selected = node.slug === selectedSlug;
            const cluster = findLearnCluster(tree, node.cluster);
            return (
              <SkillToken
                key={node.slug}
                entry={entry}
                selected={selected}
                upNext={node.slug === layout.upNextSlug}
                startHere={freshCourse && node.slug === layout.upNextSlug}
                due={isLearnNodeDue(node, dueSlugs)}
                cluster={cluster}
                dimmed={
                  !matchesLearnSkillTreeFilter(node, filter, dueSlugs) ||
                  (activeCluster !== null && node.cluster !== activeCluster) ||
                  !matchesQuery(node.title)
                }
                offRoute={routeActive && !entry.inRoute}
                routeActive={routeActive}
                lod={lod}
                analogy={lens === "fresh" ? undefined : node.analogies?.[lens]}
                quietActions={detailsShown}
                unmetTitles={unmet.map((prereq) => prereq.title)}
                unlocked={unlockedSlugs.has(node.slug)}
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
        </div>

        {filterEmptyNote !== null || hintShown ? (
          <div
            className="pointer-events-none absolute bottom-3 z-10 flex justify-center"
            style={{ left: insetLeft, right: insetRight + 12 }}
          >
            <p
              data-testid={filterEmptyNote !== null ? "learn-map-filter-empty" : "learn-map-hint"}
              className="rounded-lg border border-border bg-card/95 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-md"
            >
              {filterEmptyNote ?? gt`Drag to pan · Ctrl+scroll to zoom · / to find`}
            </p>
          </div>
        ) : null}

        <div
          ref={measureRail}
          data-skill-tree-control
          data-testid="learn-skill-tree-rail"
          className="absolute top-1/2 left-3 z-10 flex max-h-[calc(100%-1.5rem)] w-44 -translate-y-1/2 cursor-default flex-col items-stretch divide-y divide-border overflow-y-auto rounded-xl border border-border bg-card/95 text-sm backdrop-blur-md"
        >
          <div className="flex flex-col gap-1.5 p-1.5">
            <Input
              ref={findRef}
              size="sm"
              type="search"
              data-testid="learn-skill-tree-find"
              aria-label={gt`Find a step`}
              placeholder={gt`Find…`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const match = reachable.find(
                    (entry) => needle !== "" && matchesQuery(entry.node.title),
                  );
                  if (match) travelTo(match.node.slug);
                  viewportRef.current?.focus();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setQuery("");
                  viewportRef.current?.focus();
                }
              }}
            />
            <div role="group" aria-label={gt`Filter map`} className="flex flex-col gap-1">
              <span className={RAIL_HEADING}>
                <T context="map rail section heading">View</T>
              </span>
              {hasSideMissions ? (
                <ToggleGroup
                  size="compact"
                  className="w-full"
                  aria-label={gt`Map scope`}
                  value={filter === "all" || filter === "core" ? [filter] : []}
                  onValueChange={([next]) => {
                    if (next === "core") onFilterChange("core");
                    else if (next === "all" || filter === "all") showAll();
                    else if (next === undefined && filter === "core") onFilterChange("all");
                  }}
                >
                  <ToggleGroupItem value="all" className="flex-1">
                    {filterLabel("all")}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="core" className="flex-1">
                    {filterLabel("core")}
                  </ToggleGroupItem>
                </ToggleGroup>
              ) : null}
              <div
                className={hasSideMissions ? "grid grid-cols-2 gap-1" : "flex items-center gap-1"}
              >
                {!hasSideMissions ? (
                  <Button
                    size="xs"
                    variant={filter === "all" ? "secondary" : "ghost"}
                    aria-pressed={filter === "all"}
                    className="flex-1"
                    onClick={showAll}
                  >
                    {filterLabel("all")}
                  </Button>
                ) : null}
                {(["due", "mistakes"] as const).map((value) => {
                  const label = filterLabel(value);
                  const empty = filterEmpty(value);
                  const active = filter === value;
                  const Icon = value === "due" ? ClockIcon : TriangleAlertIcon;
                  return (
                    <SharedTooltipTrigger
                      key={value}
                      side="right"
                      label={label}
                      render={
                        <Button
                          size="xs"
                          variant={active ? "secondary" : "ghost"}
                          aria-pressed={active}
                          aria-label={label}
                          data-empty={empty || undefined}
                          className={cn("justify-center", hasSideMissions && "w-full")}
                          onClick={() => onFilterChange(active ? "all" : value)}
                        />
                      }
                    >
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 tabular-nums",
                          empty && !active && "text-muted-foreground/60",
                        )}
                      >
                        <Icon />
                        {summary[value]}
                      </span>
                    </SharedTooltipTrigger>
                  );
                })}
              </div>
            </div>
          </div>
          {clusters.length > 1 ? (
            <div className="flex flex-col gap-1 p-1.5">
              <div className="flex min-h-5 items-center justify-between">
                <span className={RAIL_HEADING}>
                  <T context="map rail section heading">Clusters</T>
                </span>
                {activeCluster !== null ? (
                  <Button size="micro" variant="ghost" onClick={() => setClusterFilter(null)}>
                    <T>Clear</T>
                  </Button>
                ) : null}
              </div>
              <ToggleGroup
                size="compact"
                variant="default"
                orientation="vertical"
                data-testid="learn-skill-tree-clusters"
                className="w-full flex-col items-stretch"
                aria-label={gt`Filter map by cluster`}
                value={activeCluster === null ? [] : [activeCluster]}
                onValueChange={(values) => setClusterFilter(values[0] ?? null)}
              >
                {clusters.map(({ cluster, total, done, owned, assisted }) => (
                  <ToggleGroupItem
                    key={cluster.id}
                    value={cluster.id}
                    data-cluster={cluster.id}
                    aria-label={
                      assisted > 0
                        ? gt`${{ cluster: cluster.title }}, ${{ done }} of ${{ total }} done, ${{ owned }} mastered, ${{ assisted }} assisted`
                        : gt`${{ cluster: cluster.title }}, ${{ done }} of ${{ total }} done`
                    }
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
                      {`${done}/${total}`}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          {hasAnalogies ? (
            <div className="flex flex-col gap-1 p-1.5">
              <span className={RAIL_HEADING}>
                <T context="map rail section heading">Lens</T>
              </span>
              <Select
                value={lens}
                onValueChange={(value) => setLens(value ?? "fresh")}
                items={ANALOGY_LENSES.map((value) => ({ value, label: lensLabel(value, gt) }))}
              >
                <SelectTrigger
                  size="xs"
                  data-testid="learn-skill-tree-lens"
                  aria-label={gt`Analogy lens`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {ANALOGY_LENSES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {lensLabel(value, gt)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
          <MapKey />
          <div className="flex flex-col gap-1 p-1.5">
            <div className="flex items-center justify-evenly gap-0.5">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Zoom out`}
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
                aria-label={gt`Zoom in`}
                onClick={() => zoomBy(ZOOM_STEP)}
              >
                <PlusIcon />
              </Button>
            </div>
            {/* w-0 min-w-full: takes the rail's width without widening it, so the pair wraps when it doesn't fit. */}
            <div className="flex w-0 min-w-full flex-wrap gap-0.5">
              <Button size="xs" variant="ghost" className="flex-1" onClick={fit}>
                <ScanIcon />
                <T>Fit</T>
              </Button>
              <Button size="xs" variant="ghost" className="flex-1" onClick={refocus}>
                <LocateFixedIcon />
                <T context="map control: center camera on the active step">Refocus</T>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function lensLabel(lens: LearnAnalogyLens, gt: ReturnType<typeof useGT>): string {
  switch (lens) {
    case "fresh":
      return gt({ context: "analogy lens that shows no analogy" })`Fresh`;
    case "typescript":
      return "TypeScript";
    case "python":
      return "Python";
    case "excel":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- a product name, which stays English
      return "Excel";
  }
}

/** Three strengths and no arrowheads: the flow always runs downhill. */
function SkillEdge({
  edge,
  offRoute,
}: {
  readonly edge: LearnSkillTreeLayoutEdge;
  /** Outside the active route: hidden with the steps it joins. */
  readonly offRoute: boolean;
}) {
  let className: string;
  let strokeWidth: number;
  if (edge.highlightKind === "prereq") {
    className = "stroke-primary";
    strokeWidth = 2;
  } else if (edge.highlightKind === "unlocks") {
    className = "stroke-foreground/50";
    strokeWidth = 1.75;
  } else if (edge.walked) {
    className = "stroke-primary/60";
    strokeWidth = 2;
  } else if (edge.emphasis === "normal") {
    className = "stroke-foreground/30";
    strokeWidth = 1.5;
  } else {
    className = "stroke-muted-foreground/30";
    strokeWidth = 1.25;
  }
  return (
    <path
      d={edge.path}
      data-edge={edge.id}
      data-edge-kind={
        edge.highlightKind === "none" ? (edge.isSide ? "side" : "core") : edge.highlightKind
      }
      data-edge-emphasis={edge.emphasis}
      fill="none"
      strokeLinecap="round"
      strokeWidth={strokeWidth}
      strokeDasharray={edge.isSide && edge.emphasis !== "strong" ? "3 4" : undefined}
      className={cn(
        className,
        "transition-opacity duration-160 motion-reduce:transition-none",
        offRoute && "invisible opacity-0",
      )}
    />
  );
}

function MapKey() {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-1.5 p-1.5">
      <span className={RAIL_HEADING}>{gt`Map key`}</span>
      <div
        data-testid="learn-skill-tree-legend"
        className="flex flex-col gap-1.5 text-xs text-muted-foreground"
      >
        <LegendRow tone="border-foreground/35 bg-foreground/10" badge={<MasteredBadge />}>
          <T>Mastered</T>
        </LegendRow>
        <LegendRow
          tone="border-foreground/35 bg-linear-to-t from-foreground/15 from-50% to-background to-50%"
          badge={<AssistedBadge />}
        >
          <T>Assisted</T>
        </LegendRow>
        <LegendRow tone="border-border bg-background" badge={<DueBadge />}>
          <T>Review due</T>
        </LegendRow>
        <LegendRow tone="border-border bg-background" badge={<LockedBadge selected />}>
          <T>Locked</T>
        </LegendRow>
      </div>
    </div>
  );
}

function LegendRow({
  tone,
  badge,
  children,
}: {
  readonly tone: string;
  readonly badge: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-2.5 px-1">
      <span
        aria-hidden="true"
        className={cn("relative size-6 shrink-0 rounded-full border-2", tone)}
      >
        {badge}
      </span>
      {children}
    </span>
  );
}

function SkillToken({
  entry,
  selected,
  upNext,
  startHere,
  due,
  cluster,
  dimmed,
  offRoute,
  routeActive,
  lod,
  analogy,
  quietActions,
  unmetTitles,
  unlocked,
  onSelect,
  onOpen,
  onBuildRoute,
}: {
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
  readonly lod: LearnSkillTreeLod;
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
}) {
  const gt = useGT();
  const m = useMessages();
  const { node, role, x, y, size, labelWidth, labelHeight, routeStep, done } = entry;
  const visual = learnNodeVisual(node.status);
  const kind = resolveLearnNodeKind(node);
  const kindMeta = learnNodeKindMeta(node);
  const landmark = node.landmark === true;
  const capstone = role === "capstone";
  const tone = LEARN_CLUSTER_TONES[cluster?.color ?? kindMeta.color];
  const retrievability = learnRetrievabilityPercent(node);
  const mistakes = node.mistakeCount ?? 0;
  const Icon = LEARN_NODE_ICONS[node.icon ?? kindMeta.icon];
  const keepLabel = landmark || capstone || selected || upNext || (routeActive && entry.inRoute);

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
    <span className="flex max-w-64 flex-col gap-0.5 text-start">
      <span className="font-medium">{node.title}</span>
      <span className="text-muted-foreground">
        {cluster
          ? gt`${{ kind: m(kindMeta.label) }} · ${{ cluster: cluster.title }}`
          : m(kindMeta.label)}
      </span>
      {node.summary ? <span className="line-clamp-1">{node.summary}</span> : null}
      <span>
        {unmetTitles.length > 0 ? gt`Opens after ${{ titles: unmetTitles.join(", ") }}` : status}
      </span>
      {mistakes > 0 ? (
        <span className="text-destructive-foreground">
          {gt`${plural({ count: mistakes }, { "=1": "1 mistake", other: part`${{ count: mistakes }} mistakes` })}`}
        </span>
      ) : null}
    </span>
  );

  return (
    <div
      className={cn(
        "group/token absolute transition-[opacity,visibility] duration-160 motion-reduce:transition-none",
        selected && "z-20",
        offRoute && "pointer-events-none invisible opacity-0",
      )}
      data-testid="learn-skill-node"
      data-in-route={entry.inRoute}
      data-role={role}
      data-kind={kind}
      data-cluster={cluster?.id}
      data-landmark={landmark || undefined}
      style={{ left: x, top: y, width: size, height: size }}
    >
      <SharedTooltipTrigger
        label={tooltip}
        side="right"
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
            onClick={onSelect}
            onDoubleClick={onOpen}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              onOpen();
            }}
            className={cn(
              "relative flex size-full cursor-pointer items-center justify-center rounded-full border-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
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
            {visual === "owned" ? <MasteredBadge /> : null}
            {visual === "assisted" ? <AssistedBadge /> : null}
            {visual === "locked" ? <LockedBadge selected={selected} /> : null}
            {due ? <DueBadge /> : null}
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
      {mistakes > 0 ? (
        <span
          data-testid="learn-node-mistakes"
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -bottom-1 -left-1.5 inline-flex rounded-sm bg-background group-data-[lod=overview]/canvas:hidden",
            dimmed && !selected && "opacity-35",
          )}
        >
          <Badge size="micro" variant="error">
            {mistakes}
          </Badge>
        </span>
      ) : null}
      <span
        data-testid="learn-node-label"
        className={cn(
          "pointer-events-none absolute left-1/2 flex -translate-x-1/2 flex-col items-center text-center leading-4 learn-node-label",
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
      {lod === "cue" && !offRoute && analogy ? (
        <span
          data-testid="learn-node-cue"
          className="pointer-events-none absolute left-1/2 line-clamp-1 -translate-x-1/2 text-center text-2xs leading-3.5 text-muted-foreground"
          style={{ top: size + LEARN_SKILL_LABEL_GAP + labelHeight, width: labelWidth }}
        >
          <span data-testid="learn-node-analogy" className="text-foreground">
            {analogy}
          </span>
        </span>
      ) : null}
      {selected && !offRoute ? (
        <div className="absolute top-1/2 left-full z-20 ms-2 flex -translate-y-1/2 items-center gap-1.5 group-data-[lod=overview]/canvas:hidden">
          {onBuildRoute ? (
            <span className="inline-flex rounded-sm bg-background">
              <Button
                data-skill-tree-control
                size="micro"
                variant={quietActions ? "outline" : "default"}
                aria-label={gt`Build route to ${{ title: node.title }}`}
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
              aria-label={gt`Open ${{ title: node.title }}`}
              onClick={onOpen}
            >
              <BookOpenIcon />
              {gt({ context: "verb, opens a skill tree module's lesson" })`Open`}
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}

function TokenBadge({
  className,
  children,
}: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-background",
        className,
      )}
    >
      {children}
    </span>
  );
}

function MasteredBadge() {
  return (
    <TokenBadge className="bg-success text-white">
      <CheckIcon className="size-2.5" strokeWidth={3} />
    </TokenBadge>
  );
}

function AssistedBadge() {
  return (
    <span
      aria-hidden="true"
      className="absolute -right-2 -bottom-1 rounded-full border border-border bg-card px-1 text-3xs leading-3.5 font-semibold text-foreground tabular-nums ring-2 ring-background group-data-[lod=overview]/canvas:hidden"
    >
      {"1/2"}
    </span>
  );
}

function LockedBadge({ selected }: { readonly selected: boolean }) {
  return (
    <TokenBadge
      className={cn(
        "border border-border bg-background text-muted-foreground transition-opacity duration-160 group-data-[lod=overview]/canvas:hidden motion-reduce:transition-none",
        !selected && "opacity-0 group-hover/token:opacity-100",
      )}
    >
      <LockIcon className="size-2" strokeWidth={2.5} />
    </TokenBadge>
  );
}

function DueBadge() {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-warning text-white ring-2 ring-background"
    >
      <ClockIcon className="size-2.5" strokeWidth={2.5} />
    </span>
  );
}
