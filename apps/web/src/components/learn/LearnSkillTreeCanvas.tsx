import type {
  LearnAnalogyLens,
  LearnCluster,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import {
  isLearnNodeDone,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  unmetLearnPrerequisites,
} from "@t3tools/shared/learnTree";
import { T, useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  LockIcon,
  MinusIcon,
  PlusIcon,
  RouteIcon,
  ScanIcon,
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
import { Kbd } from "~/components/ui/kbd";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import type { LearnSkillTreeFilter } from "~/learnStudioStore";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import {
  centerLearnSkillTreeView,
  estimateLearnRouteMinutes,
  fitLearnSkillTree,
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
const RAIL_FALLBACK_WIDTH = 120;
const CARD_FALLBACK_HEIGHT = 120;
/** The zoom a return to the map centers at, so the finished node's label reads. */
const ARRIVAL_MIN_SCALE = 0.75;
const RESUME_AFTER_MS = 8 * 60 * 60 * 1000;
const HINT_STORAGE_KEY = "t3code:learn-map-hint-seen";
const GREETED_STORAGE_KEY = "t3code:learn-map-greeted";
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
    // A blocked or full store only means the hint or welcome shows again.
  }
}

/** The last session's node, when the learner comes back after a long break this viewer hasn't greeted. */
function readResume(tree: LearnTreeSnapshot, now: number) {
  const handoff = tree.lastSessionHandoff;
  if (handoff === undefined) return null;
  const at = Date.parse(handoff.updatedAt);
  if (!Number.isFinite(at) || now - at <= RESUME_AFTER_MS) return null;
  const key = `${tree.courseId}@${handoff.updatedAt}`;
  if (readStored(GREETED_STORAGE_KEY) === key) return null;
  return { courseId: tree.courseId, slug: handoff.nodeSlug, key };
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
  /** The node the learner just came back from, centered once, and what its pass opened. */
  readonly arrival?: { readonly slug: string; readonly unlocked: ReadonlyArray<string> } | null;
}

/**
 * The course as a pannable, zoomable map: tokens ranked top to bottom by prerequisite, labels
 * under them, and one card naming the next move. Arrows or hjkl travel, / finds, r routes, f fits,
 * Enter opens.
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
  const [cardHeight, setCardHeight] = useState(0);
  const [userView, setUserView] = useState<LearnSkillTreeView | null>(null);
  // Camera moves the learner didn't drive ease; pans and zooms they drive follow the hand.
  const [easeCamera, setEaseCamera] = useState(false);
  const [viewBeforeRoute, setViewBeforeRoute] = useState<LearnSkillTreeView | null>(null);
  const [clusterFilter, setClusterFilter] = useState<string | null>(null);
  const [lens, setLens] = useState<LearnAnalogyLens>("fresh");
  const [query, setQuery] = useState("");
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [hintShown, setHintShown] = useState(() => readStored(HINT_STORAGE_KEY) === null);
  const [resume, setResume] = useState(() => readResume(tree, Date.now()));
  const [pendingArrival, setPendingArrival] = useState(arrival?.slug ?? null);
  const [unlockedSlugs] = useState(() => new Set(arrival?.unlocked ?? []));
  const findRef = useRef<HTMLInputElement>(null);
  // A new course fits fresh; entering a route frames it, and leaving returns to the view before.
  const [viewKey, setViewKey] = useState({ courseId: tree.courseId, routeGoalSlug });
  if (viewKey.courseId !== tree.courseId) {
    setViewKey({ courseId: tree.courseId, routeGoalSlug });
    setUserView(null);
    setViewBeforeRoute(null);
    setSuggestionDismissed(false);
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
  const filters: ReadonlyArray<LearnSkillTreeFilter> = hasSideMissions
    ? ["all", "core", "due", "mistakes"]
    : ["all", "due", "mistakes"];
  const dueSlugs = learnDueSlugSet(tree);
  const clusters = summarizeLearnClusters(tree);
  const activeCluster = clusters.some((entry) => entry.cluster.id === clusterFilter)
    ? clusterFilter
    : null;
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const doneClusters = new Set(
    clusters
      .filter(({ cluster }) =>
        tree.nodes
          .filter((node) => node.cluster === cluster.id && resolveLearnNodeRole(node) !== "side")
          .every(isLearnNodeDone),
      )
      .map(({ cluster }) => cluster.id),
  );
  const freshCourse = !tree.nodes.some(isLearnNodeDone);
  const upNext = layout.upNextSlug === null ? undefined : bySlug.get(layout.upNextSlug);
  const card = routeCardModel({
    tree,
    layout,
    upNext,
    resume: resume?.courseId === tree.courseId ? bySlug.get(resume.slug) : undefined,
    dueCount: summary.due,
    suggestionDismissed,
  });
  const insetLeft = RAIL_EDGE_OFFSET + (railWidth || RAIL_FALLBACK_WIDTH) + RAIL_CLEARANCE;
  const insetTop = card === null ? 0 : (cardHeight || CARD_FALLBACK_HEIGHT) + 24;
  const inset = { left: insetLeft, right: insetRight, top: insetTop };
  const view =
    userView ?? fitLearnSkillTree(layout, viewport, inset, learnSkillTreeRouteRegion(layout));
  if (pendingArrival !== null && viewport.width > 0) {
    setPendingArrival(null);
    const entry = layout.nodes.find((candidate) => candidate.node.slug === pendingArrival);
    if (entry?.inRoute) {
      setUserView(
        centerLearnSkillTreeView(
          entry,
          viewport,
          inset,
          Math.min(1, Math.max(view.scale, ARRIVAL_MIN_SCALE)),
        ),
      );
    }
  }
  const lod = learnSkillTreeLod(view.scale);
  const hasAnalogies = tree.nodes.some((node) => node.analogies !== undefined);
  const needle = query.trim().toLowerCase();
  const matchesQuery = (title: string) => needle === "" || title.toLowerCase().includes(needle);
  const reachable = routeActive ? layout.nodes.filter((entry) => entry.inRoute) : layout.nodes;
  const filterEmptyNote =
    filter === "due" && summary.due === 0
      ? gt("Nothing due. Your reviews are up to date.")
      : filter === "mistakes" && summary.mistakes === 0
        ? gt("No open mistakes.")
        : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers in this viewer's storage that the welcome back was shown, so it greets once per break
  useEffect(() => {
    if (resume !== null) writeStored(GREETED_STORAGE_KEY, resume.key);
  }, [resume]);

  const dismissHint = () => {
    if (!hintShown) return;
    setHintShown(false);
    writeStored(HINT_STORAGE_KEY, "1");
  };

  const runCard = () => {
    if (card === null) return;
    switch (card.kind) {
      case "suggested":
        onRouteGoalChange?.(card.goal.slug);
        onOpenNode(card.next.slug);
        return;
      case "route":
        if (card.next) onOpenNode(card.next.slug);
        return;
      case "resume":
        setResume(null);
        if (card.next) onOpenNode(card.next.slug);
        return;
      case "direct":
        onOpenNode(card.goal.slug);
        return;
      case "complete":
        onRouteGoalChange?.(null);
        return;
    }
  };
  const cardTarget =
    card === null
      ? null
      : card.kind === "direct"
        ? card.goal.slug
        : card.kind === "complete"
          ? null
          : (card.next?.slug ?? null);

  // Keeps a token the keyboard reached on screen without moving a view that already shows it.
  const bringIntoView = (slug: string) => {
    const entry = layout.nodes.find((candidate) => candidate.node.slug === slug);
    if (!entry || viewport.width === 0) return;
    const left = view.x + entry.x * view.scale;
    const top = view.y + entry.y * view.scale;
    const right = left + entry.size * view.scale;
    const bottom = top + entry.size * view.scale;
    if (
      left >= insetLeft &&
      right <= viewport.width - insetRight &&
      top >= insetTop &&
      bottom <= viewport.height
    ) {
      return;
    }
    setEaseCamera(true);
    setUserView(centerLearnSkillTreeView(entry, viewport, inset, view.scale));
  };
  const travelTo = (slug: string | null) => {
    if (slug === null) return;
    onSelectNode(slug);
    bringIntoView(slug);
  };

  const handleCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof HTMLInputElement) return;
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
        setEaseCamera(true);
        setUserView(null);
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
      case "Enter":
        // Enter takes the card's one action when it names the step in hand.
        if (cardTarget !== null && (selectedSlug === null || selectedSlug === cardTarget)) {
          event.preventDefault();
          runCard();
          return;
        }
        if (selectedSlug === null) return;
        event.preventDefault();
        onOpenNode(selectedSlug);
        return;
    }
  };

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
  const measureCard = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeResize(element, (entries) => {
      const entry = entries.at(-1);
      if (entry) setCardHeight(entry.borderBoxSize[0]?.blockSize ?? element.offsetHeight);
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
  const fit = () => {
    setEaseCamera(true);
    setUserView(null);
  };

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
      aria-label={gt("Map", { $context: "the course map of steps and routes" })}
      data-testid="learn-skill-tree"
      className="relative flex min-h-0 flex-1 flex-col bg-background"
    >
      <div
        ref={viewportRef}
        data-testid="learn-skill-tree-viewport"
        tabIndex={0}
        aria-label={gt(
          "Course map. Arrows or h j k l move, / finds, r routes, f fits, Enter opens.",
        )}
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
                clusterDone={cluster !== undefined && doneClusters.has(cluster.id)}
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

        {card !== null ? (
          <div
            ref={measureCard}
            data-skill-tree-control
            data-testid="learn-route-card"
            data-variant={card.kind}
            data-route-goal={routeActive ? (routeGoalSlug ?? undefined) : undefined}
            className="absolute top-3 z-10 flex w-80 cursor-default flex-col gap-2.5 rounded-xl border border-border bg-card/95 p-3 text-sm backdrop-blur-md"
            style={{ left: insetLeft, maxWidth: `calc(100% - ${insetLeft + insetRight + 12}px)` }}
          >
            <RouteCardBody
              card={card}
              canChangeRoute={onRouteGoalChange !== undefined}
              onPrimary={runCard}
              onDismissSuggestion={() => setSuggestionDismissed(true)}
              onExit={() => onRouteGoalChange?.(null)}
              onReviewsFirst={() => {
                setResume(null);
                onFilterChange("due");
              }}
              onExploreSidePaths={(slug) => {
                onRouteGoalChange?.(null);
                onSelectNode(slug);
              }}
            />
          </div>
        ) : null}

        {filterEmptyNote !== null || hintShown ? (
          <div
            className="pointer-events-none absolute bottom-3 z-10 flex justify-center"
            style={{ left: insetLeft, right: insetRight + 12 }}
          >
            <p
              data-testid={filterEmptyNote !== null ? "learn-map-filter-empty" : "learn-map-hint"}
              className="rounded-lg border border-border bg-card/95 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-md"
            >
              {filterEmptyNote ?? gt("Drag to pan · Ctrl+scroll to zoom · / to find")}
            </p>
          </div>
        ) : null}

        <div
          ref={measureRail}
          data-skill-tree-control
          data-testid="learn-skill-tree-rail"
          className="absolute top-1/2 left-3 z-10 flex max-h-[calc(100%-1.5rem)] -translate-y-1/2 cursor-default flex-col items-stretch gap-1 overflow-y-auto rounded-xl border border-border bg-card/95 p-1.5 text-sm backdrop-blur-md"
        >
          <Input
            ref={findRef}
            size="sm"
            type="search"
            data-testid="learn-skill-tree-find"
            aria-label={gt("Find a step")}
            placeholder={gt("Find…")}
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
          <ToggleGroup
            size="compact"
            orientation="vertical"
            className="w-full flex-col items-stretch"
            aria-label={gt("Filter map")}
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
                aria-label={gt("Filter map by cluster")}
                value={activeCluster === null ? [] : [activeCluster]}
                onValueChange={(values) => setClusterFilter(values[0] ?? null)}
              >
                {clusters.map(({ cluster, total, done }) => (
                  <ToggleGroupItem
                    key={cluster.id}
                    value={cluster.id}
                    data-cluster={cluster.id}
                    aria-label={gt("{cluster}, {done} of {total} done", {
                      cluster: cluster.title,
                      done,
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
                      {`${done}/${total}`}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </>
          ) : null}
          {hasAnalogies ? (
            <>
              <span aria-hidden="true" className="h-px w-full shrink-0 bg-border" />
              <ToggleGroup
                size="compact"
                orientation="vertical"
                data-testid="learn-skill-tree-lens"
                className="w-full flex-col items-stretch"
                aria-label={gt("Analogy lens")}
                value={[lens]}
                onValueChange={(values) => {
                  const next = ANALOGY_LENSES.find((candidate) => candidate === values[0]);
                  setLens(next ?? "fresh");
                }}
              >
                {ANALOGY_LENSES.map((value) => (
                  <ToggleGroupItem key={value} value={value} className="justify-start">
                    <span className="px-1">{lensLabel(value, gt)}</span>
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
            <LegendDot className="border-2 border-primary/70 bg-primary/15">
              <T context="map legend: a step that is read or passed">Done</T>
            </LegendDot>
            <LegendDot className="border-2 border-primary/70">
              <T context="map legend: an open step not done yet">To do</T>
            </LegendDot>
            <LegendDot className="border-2 border-success">
              <T context="mastery medal for a module passed solo">Gold</T>
            </LegendDot>
            <LegendDot className="border-2 border-warning">
              <T context="mastery medal for a module passed with help">Silver</T>
            </LegendDot>
            <LegendDot className="border-2 border-border">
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
            <Button size="xs" variant="ghost" className="w-full" onClick={fit}>
              <ScanIcon />
              <T>Fit</T>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

type RouteCard =
  | {
      /** No route yet: the recommended one, with its first or next step. */
      readonly kind: "suggested";
      readonly goal: LearnTreeNodeSummary;
      readonly next: LearnTreeNodeSummary;
      readonly started: boolean;
      readonly remaining: number;
      readonly minutes: number;
    }
  | {
      readonly kind: "route";
      readonly goal: LearnTreeNodeSummary;
      readonly next: LearnTreeNodeSummary | undefined;
      readonly steps: ReadonlyArray<{ readonly slug: string; readonly done: boolean }>;
    }
  | {
      /** A route whose goal needs nothing first. */
      readonly kind: "direct";
      readonly goal: LearnTreeNodeSummary;
    }
  | {
      readonly kind: "complete";
      readonly goal: LearnTreeNodeSummary;
      readonly sidePaths: ReadonlyArray<LearnTreeNodeSummary>;
    }
  | {
      /** Back after a long break: where the learner left off, and the next step. */
      readonly kind: "resume";
      readonly last: LearnTreeNodeSummary;
      readonly next: LearnTreeNodeSummary | undefined;
      readonly dueCount: number;
    };

/** The one card over the map, and so its one primary action. */
function routeCardModel({
  tree,
  layout,
  upNext,
  resume,
  dueCount,
  suggestionDismissed,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly layout: ReturnType<typeof layoutLearnSkillTree>;
  readonly upNext: LearnTreeNodeSummary | undefined;
  readonly resume: LearnTreeNodeSummary | undefined;
  readonly dueCount: number;
  readonly suggestionDismissed: boolean;
}): RouteCard | null {
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const nodesOf = (slugs: Iterable<string>) =>
    [...slugs].flatMap((slug) => {
      const node = bySlug.get(slug);
      return node === undefined ? [] : [node];
    });
  if (layout.routeSlugs.length > 0) {
    const route = nodesOf(layout.routeSlugs);
    const goal = route.at(-1)!;
    const steps = route.map((node) => ({ slug: node.slug, done: isLearnNodeDone(node) }));
    if (steps.every((step) => step.done)) {
      return {
        kind: "complete",
        goal,
        sidePaths: tree.nodes.filter(
          (node) =>
            resolveLearnNodeRole(node) === "side" &&
            node.status !== "locked" &&
            !isLearnNodeDone(node),
        ),
      };
    }
    if (route.length === 1) return { kind: "direct", goal };
    return { kind: "route", goal, next: upNext, steps };
  }
  if (resume !== undefined) return { kind: "resume", last: resume, next: upNext, dueCount };
  if (suggestionDismissed || layout.recommendedGoalSlug === null || upNext === undefined) {
    return null;
  }
  const goal = bySlug.get(layout.recommendedGoalSlug);
  const spine = nodesOf(layout.spineSlugs);
  const left = spine.filter((node) => !isLearnNodeDone(node));
  if (goal === undefined || left.length === 0) return null;
  return {
    kind: "suggested",
    goal,
    next: upNext,
    started: left.length < spine.length,
    remaining: left.length,
    minutes: estimateLearnRouteMinutes(left),
  };
}

function RouteCardBody({
  card,
  canChangeRoute,
  onPrimary,
  onDismissSuggestion,
  onExit,
  onReviewsFirst,
  onExploreSidePaths,
}: {
  readonly card: RouteCard;
  readonly canChangeRoute: boolean;
  readonly onPrimary: () => void;
  readonly onDismissSuggestion: () => void;
  readonly onExit: () => void;
  readonly onReviewsFirst: () => void;
  readonly onExploreSidePaths: (slug: string) => void;
}) {
  const gt = useGT();
  const enter = (
    <span aria-hidden className="ms-auto text-xs opacity-70">
      ↵
    </span>
  );
  switch (card.kind) {
    case "suggested":
      return (
        <>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">
              <T>Suggested route</T>
            </span>
            <span className="truncate font-semibold text-foreground">
              {gt("The way to {goal}", { goal: card.goal.title })}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {gt("{count, plural, =1 {1 step} other {{count} steps}} · about {minutes} min", {
                count: card.remaining,
                minutes: card.minutes,
              })}
            </span>
          </div>
          <Button size="sm" className="w-full justify-start" onClick={onPrimary}>
            <span className="truncate">
              {card.started
                ? gt("Continue: {title}", { title: card.next.title })
                : gt("Start: {title}", { title: card.next.title })}
            </span>
            {enter}
          </Button>
          {canChangeRoute ? (
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={onDismissSuggestion}
            >
              <T>Pick another goal</T>
            </button>
          ) : null}
        </>
      );
    case "route":
      return (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <RouteIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate font-semibold text-foreground tabular-nums">
              {gt("The way to {goal} · {done}/{total}", {
                goal: card.goal.title,
                done: card.steps.filter((step) => step.done).length,
                total: card.steps.length,
              })}
            </span>
          </div>
          <div aria-hidden="true" className="flex h-1 gap-0.5">
            {card.steps.map((step) => (
              <span
                key={step.slug}
                className={cn("h-full flex-1 rounded-full", step.done ? "bg-primary" : "bg-muted")}
              />
            ))}
          </div>
          {card.next ? (
            <Button size="sm" className="w-full justify-start" onClick={onPrimary}>
              <span className="truncate">{gt("Up next: {title}", { title: card.next.title })}</span>
              {enter}
            </Button>
          ) : null}
          {canChangeRoute ? (
            <Button size="xs" variant="ghost" className="self-start" onClick={onExit}>
              <T>Exit route</T>
              <Kbd>Esc</Kbd>
            </Button>
          ) : null}
        </>
      );
    case "direct":
      return (
        <>
          <span className="font-semibold text-foreground">
            <T>Nothing stands in the way.</T>
          </span>
          <Button size="sm" className="w-full justify-start" onClick={onPrimary}>
            <span className="truncate">{gt("Open {title}", { title: card.goal.title })}</span>
            {enter}
          </Button>
          {canChangeRoute ? (
            <Button size="xs" variant="ghost" className="self-start" onClick={onExit}>
              <T>Exit route</T>
              <Kbd>Esc</Kbd>
            </Button>
          ) : null}
        </>
      );
    case "complete":
      return (
        <>
          <span className="font-semibold text-foreground">
            {gt("You reached {goal}.", { goal: card.goal.title })}
          </span>
          {canChangeRoute ? (
            <Button size="sm" className="w-full justify-start" onClick={onPrimary}>
              <T>Pick a new goal</T>
            </Button>
          ) : null}
          {canChangeRoute && card.sidePaths[0] !== undefined ? (
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => onExploreSidePaths(card.sidePaths[0]!.slug)}
            >
              {gt("Explore side paths ({count})", { count: card.sidePaths.length })}
            </button>
          ) : null}
        </>
      );
    case "resume":
      return (
        <>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">
              <T>Welcome back</T>
            </span>
            <span className="truncate text-foreground">
              {gt("Last time: {title} ({state})", {
                title: card.last.title,
                state: progressWord(card.last, gt),
              })}
            </span>
          </div>
          {card.next ? (
            <Button size="sm" className="w-full justify-start" onClick={onPrimary}>
              <span className="truncate">
                {gt("Continue: {title}", { title: card.next.title })}
              </span>
              {enter}
            </Button>
          ) : null}
          {card.dueCount > 0 ? (
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={onReviewsFirst}
            >
              {gt(
                "{count, plural, =1 {1 quick review first} other {{count} quick reviews first}} · {minutes} min",
                { count: card.dueCount, minutes: Math.max(1, Math.round(card.dueCount / 2)) },
              )}
            </button>
          ) : null}
        </>
      );
  }
}

/** One word for where a node stands, for the welcome back line. */
function progressWord(node: LearnTreeNodeSummary, gt: ReturnType<typeof useGT>): string {
  switch (learnNodeVisual(node.status)) {
    case "owned":
      return gt("Gold", { $context: "mastery medal for a module passed solo" });
    case "assisted":
      return gt("Silver", { $context: "mastery medal for a module passed with help" });
    default:
      return isLearnNodeDone(node)
        ? gt("Read", { $context: "status of an article the learner has read" })
        : gt("in progress", { $context: "status of a step the learner started" });
  }
}

function lensLabel(lens: LearnAnalogyLens, gt: ReturnType<typeof useGT>): string {
  switch (lens) {
    case "fresh":
      return gt("Fresh", { $context: "analogy lens that shows no analogy" });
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

function SkillToken({
  entry,
  selected,
  upNext,
  startHere,
  due,
  cluster,
  clusterDone,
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
  /** Every core step of this landmark's cluster is done. */
  readonly clusterDone: boolean;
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
          ? gt("R {percent}% · due for review", { percent: retrievability })
          : retrievability !== null
            ? gt("Gold · R {percent}%", { percent: retrievability })
            : gt("Gold", { $context: "mastery medal for a module passed solo" });
      break;
    case "assisted":
      status = node.hasStartedTwinRep
        ? gt("Solo lap running")
        : node.hasPendingTwinRep
          ? gt("Silver · solo lap for Gold")
          : gt("Silver", { $context: "mastery medal for a module passed with help" });
      break;
    case "active":
      status =
        node.stepCount && node.stepCount > 0
          ? gt("Active · step {done}/{total}", {
              done: node.completedStepCount ?? 0,
              total: node.stepCount,
            })
          : gt("Active · not started");
      break;
    case "locked":
      status =
        unmetTitles.length > 0
          ? gt("Locked · needs {count}", { count: unmetTitles.length })
          : gt("Locked");
      break;
    case "reading":
      status = done
        ? gt("Read", { $context: "status of an article the learner has read" })
        : gt("Reading", { $context: "status of an open module with no check to master" });
      break;
  }

  const label =
    role === "side"
      ? gt("{title}, side mission, {status}", { title: node.title, status })
      : capstone
        ? gt("{title}, capstone, {status}", { title: node.title, status })
        : gt("{title}, {status}", { title: node.title, status });
  const tooltip = (
    <span className="flex max-w-64 flex-col gap-0.5 text-start">
      <span className="font-medium">{node.title}</span>
      <span className="text-muted-foreground">
        {cluster
          ? gt("{kind} · {cluster}", { kind: m(kindMeta.label), cluster: cluster.title })
          : m(kindMeta.label)}
      </span>
      {node.summary ? <span className="line-clamp-1">{node.summary}</span> : null}
      <span>
        {unmetTitles.length > 0
          ? gt("Opens after {titles}", { titles: unmetTitles.join(", ") })
          : status}
      </span>
      {mistakes > 0 ? (
        <span className="text-destructive-foreground">
          {gt("{count, plural, =1 {1 mistake} other {{count} mistakes}}", { count: mistakes })}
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
                : done
                  ? tone.strong
                  : cn("bg-background", tone.rim),
              visual === "owned" && "border-success",
              visual === "assisted" && "border-warning",
              selected
                ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
                : startHere && "ring-2 ring-primary ring-offset-2 ring-offset-background",
              dimmed && !selected && "opacity-35",
              unlocked && "learn-token-unlocked",
            )}
          >
            <Icon aria-hidden="true" className={landmark || capstone ? "size-5" : "size-4"} />
            {visual === "owned" ? (
              <TokenBadge className="bg-success text-white">
                <CheckIcon className="size-2.5" strokeWidth={3} />
              </TokenBadge>
            ) : null}
            {visual === "assisted" ? (
              <span
                aria-hidden="true"
                className="absolute -right-2 -bottom-1 rounded-full bg-warning px-1 text-3xs leading-3.5 font-semibold text-white tabular-nums ring-2 ring-background"
              >
                {"1/2"}
              </span>
            ) : null}
            {visual === "locked" ? (
              <TokenBadge
                className={cn(
                  "border border-border bg-background text-muted-foreground transition-opacity duration-160 motion-reduce:transition-none",
                  !selected && "opacity-0 group-hover/token:opacity-100",
                )}
              >
                <LockIcon className="size-2" strokeWidth={2.5} />
              </TokenBadge>
            ) : null}
            {due ? (
              <span
                aria-hidden="true"
                className="absolute top-0 right-0 size-2.5 rounded-full bg-warning ring-2 ring-background"
              />
            ) : null}
          </button>
        }
      />
      {routeStep !== undefined && !offRoute ? (
        <span
          data-testid="learn-route-step"
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full text-2xs leading-none font-medium tabular-nums ring-2 ring-background",
            done ? "bg-primary/15 text-primary" : "bg-primary text-primary-foreground",
          )}
        >
          {done ? <CheckIcon className="size-3" strokeWidth={3} /> : routeStep}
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
            "pointer-events-none absolute -bottom-1 -left-1.5 inline-flex rounded-sm bg-background",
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
        {landmark && cluster ? (
          <span className="w-full truncate text-xs text-muted-foreground">
            {clusterDone ? gt("{cluster} · done", { cluster: cluster.title }) : cluster.title}
          </span>
        ) : null}
      </span>
      {lod === "cue" && !offRoute && (analogy || node.cue) ? (
        <span
          data-testid="learn-node-cue"
          className="pointer-events-none absolute left-1/2 line-clamp-1 -translate-x-1/2 text-center text-2xs leading-3.5 text-muted-foreground"
          style={{ top: size + LEARN_SKILL_LABEL_GAP + labelHeight, width: labelWidth }}
        >
          {analogy ? (
            <span data-testid="learn-node-analogy" className="text-foreground">
              {analogy}
            </span>
          ) : (
            node.cue
          )}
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
