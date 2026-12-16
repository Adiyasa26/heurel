import type { ContextMenuItem } from "@t3tools/contracts";
import type { LearnAnalogyLens, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { isLearnNodeDone, unmetLearnPrerequisites } from "@t3tools/shared/learnTree";
import {
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useReactFlowStoreApi,
  useShallow,
  useViewportStore,
  type EdgeTypes,
  type NodeTypes,
  type OnMove,
  type OnMoveEnd,
  type OnMoveStart,
  type Viewport,
  type ViewportStore,
} from "@xyflow/react";
import { T, useGT } from "gt-react";
import {
  ClockIcon,
  LocateFixedIcon,
  MinusIcon,
  PlusIcon,
  ScanIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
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
import { readLocalApi } from "~/localApi";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { SkillEdge, type SkillFlowEdge } from "./LearnSkillTreeEdge";
import { SkillTokenNode, type SkillTokenFlowNode } from "./LearnSkillTreeNode";
import { findLearnCluster, LEARN_CLUSTER_TONES } from "./learnNodeMeta";
import {
  fitLearnSkillTree,
  focusLearnSkillTree,
  isLearnNodeDue,
  layoutLearnSkillTree,
  layoutLearnSkillTreeGeometry,
  LEARN_SKILL_TREE_MAX_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  learnDueSlugSet,
  learnSkillTreeLod,
  learnSkillTreeRouteRegion,
  type LearnSkillTreeView,
  matchesLearnSkillTreeFilter,
  nearestLearnSkillNode,
  refocusLearnSkillTree,
  revealLearnSkillTreeNode,
  summarizeLearnClusters,
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";

const DRAG_THRESHOLD_PX = 3;
const ZOOM_STEP = 0.1;

type LearnMapMenuAction = "open" | "route" | "leave-route" | "center" | "fit" | "find";
const CAMERA_DURATION_MS = 240;
// The rail's distance from the canvas edge, and the room Fit leaves beside it.
const RAIL_EDGE_OFFSET = 12;
const RAIL_CLEARANCE = 12;
const RAIL_FALLBACK_WIDTH = 176;
const RAIL_HEADING =
  "px-1.5 pt-0.5 text-2xs font-medium tracking-wider text-muted-foreground/75 uppercase";
const HINT_STORAGE_KEY = "t3code:learn-map-hint-seen";
const ANALOGY_LENSES: ReadonlyArray<LearnAnalogyLens> = ["fresh", "typescript", "python", "excel"];
const ZOOM_ACTIVATION_KEYS = ["Control", "Meta"];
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

const NODE_TYPES: NodeTypes = {
  skillToken: SkillTokenNode,
};
const EDGE_TYPES: EdgeTypes = {
  skillEdge: SkillEdge,
};

const selectViewportSize = (state: ViewportStore) => ({
  width: state.width,
  height: state.height,
});
const selectLod = (state: ViewportStore) => learnSkillTreeLod(state.transform[2]);
const selectZoomPercent = (state: ViewportStore) => Math.round(state.transform[2] * 100);

// The learner's camera per course for this app session, so a return from a step keeps the map
// where they left it while a fresh launch opens on the focused first view again.
const learnMapCameras = new Map<string, Viewport>();

export function forgetLearnMapCameras() {
  learnMapCameras.clear();
}

function toViewport(view: LearnSkillTreeView): Viewport {
  return { x: view.x, y: view.y, zoom: view.scale };
}

function toView(viewport: Viewport): LearnSkillTreeView {
  return { x: viewport.x, y: viewport.y, scale: viewport.zoom };
}

function sameViewport(a: Viewport, b: Viewport): boolean {
  return (
    Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.zoom - b.zoom) < 0.0001
  );
}

function cameraDuration(): number {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? 0
    : CAMERA_DURATION_MS;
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
export function LearnSkillTreeCanvas(props: LearnSkillTreeCanvasProps) {
  return (
    <ReactFlowProvider>
      <LearnSkillTreeCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function LearnSkillTreeCanvasInner({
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
  const reactFlow = useReactFlow<SkillTokenFlowNode, SkillFlowEdge>();
  const { viewportStore } = useReactFlowStoreApi();
  const viewportSize = useViewportStore(useShallow(selectViewportSize));
  const viewportRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const cameraStateRef = useRef<{
    initialized: boolean;
    courseId: string;
    routeGoalSlug: string | null;
    hasUserCamera: boolean;
    lastAutoTarget: Viewport | null;
    pendingTarget: Viewport | null;
    viewBeforeRoute: { readonly viewport: Viewport; readonly hadUserCamera: boolean } | null;
    pendingArrival: string | null;
  }>({
    initialized: false,
    courseId: tree.courseId,
    routeGoalSlug,
    hasUserCamera: learnMapCameras.has(tree.courseId),
    lastAutoTarget: null,
    pendingTarget: null,
    viewBeforeRoute: null,
    pendingArrival: arrival?.slug ?? null,
  });

  const [defaultViewport] = useState<Viewport>(
    () => learnMapCameras.get(tree.courseId) ?? { x: 0, y: 0, zoom: 1 },
  );
  const [railWidth, setRailWidth] = useState(0);
  const [clusterFilter, setClusterFilter] = useState<string | null>(null);
  const [lens, setLens] = useState<LearnAnalogyLens>("fresh");
  const [query, setQuery] = useState("");
  const [hintShown, setHintShown] = useState(() => readStored(HINT_STORAGE_KEY) === null);
  const [unlockedSlugs] = useState(() => new Set(arrival?.unlocked ?? []));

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

  const moveViewport = (target: Viewport, duration: number) => {
    const state = cameraStateRef.current;
    state.pendingTarget = duration > 0 ? target : null;
    void reactFlow.setViewport(target, { duration, interpolate: "linear" }).then(() => {
      if (state.pendingTarget === target) state.pendingTarget = null;
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives React Flow's camera on mount, course switch, route focus, arrival reveal, and auto-framing
  useEffect(() => {
    if (!reactFlow.viewportInitialized || viewportSize.width <= 0 || viewportSize.height <= 0) {
      return;
    }
    const state = cameraStateRef.current;
    const autoView = () =>
      toViewport(
        routeActive
          ? fitLearnSkillTree(layout, viewportSize, inset, learnSkillTreeRouteRegion(layout))
          : focusLearnSkillTree(layout, viewportSize, inset),
      );

    if (!state.initialized) {
      state.initialized = true;
      state.courseId = tree.courseId;
      state.routeGoalSlug = routeGoalSlug;
      const saved = routeActive ? undefined : learnMapCameras.get(tree.courseId);
      state.hasUserCamera = saved !== undefined;
      const base = saved ?? autoView();
      state.lastAutoTarget = saved ? null : base;
      moveViewport(base, 0);

      if (state.pendingArrival !== null) {
        const arrivalSlug = state.pendingArrival;
        state.pendingArrival = null;
        const entry = layout.nodes.find((candidate) => candidate.node.slug === arrivalSlug);
        if (entry?.inRoute) {
          const baseAsView = toView(base);
          const revealed = revealLearnSkillTreeNode(entry, baseAsView, viewportSize, inset);
          if (revealed !== baseAsView) {
            const revealedVp = toViewport(revealed);
            state.hasUserCamera = true;
            state.lastAutoTarget = null;
            if (!routeActive) learnMapCameras.set(tree.courseId, revealedVp);
            moveViewport(revealedVp, cameraDuration());
          }
        }
      }
      return;
    }

    if (state.courseId !== tree.courseId) {
      state.courseId = tree.courseId;
      state.routeGoalSlug = routeGoalSlug;
      state.viewBeforeRoute = null;
      const saved = routeActive ? undefined : learnMapCameras.get(tree.courseId);
      state.hasUserCamera = saved !== undefined;
      const next = saved ?? autoView();
      state.lastAutoTarget = saved ? null : next;
      moveViewport(next, 0);
      return;
    }

    if (state.routeGoalSlug !== routeGoalSlug) {
      const prevRouteGoal = state.routeGoalSlug;
      state.routeGoalSlug = routeGoalSlug;
      const duration = cameraDuration();
      if (prevRouteGoal === null && routeGoalSlug !== null) {
        state.viewBeforeRoute = {
          viewport: state.pendingTarget ?? reactFlow.getViewport(),
          hadUserCamera: state.hasUserCamera,
        };
        state.hasUserCamera = false;
        const next = autoView();
        state.lastAutoTarget = next;
        moveViewport(next, duration);
      } else if (routeGoalSlug === null) {
        const savedBefore = state.viewBeforeRoute;
        state.viewBeforeRoute = null;
        if (savedBefore?.hadUserCamera) {
          state.hasUserCamera = true;
          state.lastAutoTarget = null;
          learnMapCameras.set(tree.courseId, savedBefore.viewport);
          moveViewport(savedBefore.viewport, duration);
        } else {
          state.hasUserCamera = false;
          const next = autoView();
          state.lastAutoTarget = next;
          moveViewport(next, duration);
        }
      } else {
        state.hasUserCamera = false;
        const next = autoView();
        state.lastAutoTarget = next;
        moveViewport(next, duration);
      }
      return;
    }

    if (!state.hasUserCamera) {
      const next = autoView();
      if (state.lastAutoTarget === null || !sameViewport(state.lastAutoTarget, next)) {
        state.lastAutoTarget = next;
        moveViewport(next, 0);
      }
    }
  }, [
    inset,
    layout,
    moveViewport,
    reactFlow,
    routeActive,
    routeGoalSlug,
    tree.courseId,
    viewportSize,
  ]);

  const dismissHint = () => {
    if (!hintShown) return;
    setHintShown(false);
    writeStored(HINT_STORAGE_KEY, "1");
  };

  const handleMoveStart: OnMoveStart = (event, viewport) => {
    if (event === null) return;
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    cameraStateRef.current.pendingTarget = null;
    if (!routeActive) learnMapCameras.set(tree.courseId, viewport);
    if (!(event instanceof WheelEvent && (event.ctrlKey || event.metaKey))) {
      dismissHint();
    }
  };

  const handleMove: OnMove = (event, viewport) => {
    if (event === null) return;
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    cameraStateRef.current.pendingTarget = null;
    if (!routeActive) learnMapCameras.set(tree.courseId, viewport);
  };

  const handleMoveEnd: OnMoveEnd = (event, viewport) => {
    if (event === null) return;
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    cameraStateRef.current.pendingTarget = null;
    if (!routeActive) learnMapCameras.set(tree.courseId, viewport);
  };

  // Keeps a token the keyboard reached on screen without moving a view that already shows it.
  const bringIntoView = (slug: string) => {
    const entry = layout.nodes.find((candidate) => candidate.node.slug === slug);
    const { width, height } = viewportStore.getState();
    if (!entry || width <= 0 || height <= 0) return;
    const currentView = toView(cameraStateRef.current.pendingTarget ?? reactFlow.getViewport());
    const revealed = revealLearnSkillTreeNode(entry, currentView, { width, height }, inset);
    if (revealed === currentView) return;
    const next = toViewport(revealed);
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    if (!routeActive) learnMapCameras.set(tree.courseId, next);
    moveViewport(next, cameraDuration());
  };

  const travelTo = (slug: string | null) => {
    if (slug === null) return;
    onSelectNode(slug);
    bringIntoView(slug);
  };

  const zoomBy = (delta: number) => {
    const { width, height } = viewportStore.getState();
    const current = toView(cameraStateRef.current.pendingTarget ?? reactFlow.getViewport());
    const next = toViewport(
      zoomLearnSkillTreeView(current, current.scale + delta, {
        x: insetLeft + Math.max(0, width - insetLeft - insetRight) / 2,
        y: height / 2,
      }),
    );
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    if (!routeActive) learnMapCameras.set(tree.courseId, next);
    moveViewport(next, 0);
  };

  // Fit frames the route in route focus, else the whole map.
  const fit = () => {
    const { width, height } = viewportStore.getState();
    const size = { width, height };
    const next = toViewport(
      routeActive
        ? fitLearnSkillTree(layout, size, inset, learnSkillTreeRouteRegion(layout))
        : fitLearnSkillTree(layout, size, inset),
    );
    if (routeActive) {
      cameraStateRef.current.hasUserCamera = false;
      cameraStateRef.current.lastAutoTarget = next;
    } else {
      cameraStateRef.current.hasUserCamera = true;
      cameraStateRef.current.lastAutoTarget = null;
      learnMapCameras.set(tree.courseId, next);
    }
    moveViewport(next, cameraDuration());
  };

  const refocus = (slug = selectedSlug) => {
    const { width, height } = viewportStore.getState();
    const size = { width, height };
    const target = refocusLearnSkillTree(layout, slug, size, inset);
    if (target !== null) {
      const next = toViewport(target);
      cameraStateRef.current.hasUserCamera = true;
      cameraStateRef.current.lastAutoTarget = null;
      if (!routeActive) learnMapCameras.set(tree.courseId, next);
      moveViewport(next, cameraDuration());
      return;
    }
    const fallback = toViewport(
      routeActive
        ? fitLearnSkillTree(layout, size, inset, learnSkillTreeRouteRegion(layout))
        : focusLearnSkillTree(layout, size, inset),
    );
    cameraStateRef.current.hasUserCamera = false;
    cameraStateRef.current.lastAutoTarget = fallback;
    if (!routeActive) learnMapCameras.delete(tree.courseId);
    moveViewport(fallback, cameraDuration());
  };

  const showMapMenu = async (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("input, textarea")) return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const source = contextMenuSourceOf(event);
    const clicked =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(".react-flow__node")?.dataset.id
        : undefined;
    const slug = clicked ?? (source === "keyboard" ? selectedSlug : null);
    if (slug !== null && slug !== selectedSlug) onSelectNode(slug);

    const leaveRoute = {
      id: "leave-route",
      label: gt`Leave route focus`,
      detail: "Esc",
    } as const satisfies ContextMenuItem<LearnMapMenuAction>;
    const items: ContextMenuItem<LearnMapMenuAction>[] =
      slug !== null
        ? [
            { id: "open", label: gt`Open step`, detail: "Enter" },
            ...(onRouteGoalChange
              ? [
                  routeGoalSlug === slug
                    ? leaveRoute
                    : { id: "route" as const, label: gt`Show route to this step`, detail: "R" },
                ]
              : []),
            { id: "center", label: gt`Center on step` },
          ]
        : [
            { id: "fit", label: gt`Fit map`, detail: "F" },
            {
              id: "center",
              label: gt({ context: "map control: center camera on the active step" })`Refocus`,
            },
            { id: "find", label: gt`Find a step`, detail: "/" },
            ...(routeActive && onRouteGoalChange ? [{ ...leaveRoute, separatorBefore: true }] : []),
          ];

    const anchor =
      source === "keyboard" && slug !== null
        ? viewportRef.current
            ?.querySelector(`.react-flow__node[data-id="${CSS.escape(slug)}"]`)
            ?.getBoundingClientRect()
        : undefined;
    const action = await api.contextMenu.show(
      items,
      anchor
        ? { x: anchor.right, y: anchor.top + anchor.height / 2 }
        : { x: event.clientX, y: event.clientY },
      source,
    );
    switch (action) {
      case "open":
        if (slug !== null) onOpenNode(slug);
        return;
      case "route":
        if (slug !== null) onRouteGoalChange?.(slug);
        return;
      case "leave-route":
        onRouteGoalChange?.(null);
        return;
      case "center":
        refocus(slug ?? selectedSlug);
        return;
      case "fit":
        fit();
        return;
      case "find":
        findRef.current?.focus();
        return;
    }
  };

  const handleCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof Element && event.target.closest("[data-skill-tree-control]")) {
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      openContextMenuFromKeyboard(event);
      return;
    }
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

  const measureRail = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeResize(element, (entries) => {
      const entry = entries.at(-1);
      if (entry) setRailWidth(entry.borderBoxSize[0]?.inlineSize ?? element.offsetWidth);
    });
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

  const flowNodes: SkillTokenFlowNode[] = layout.nodes.map((entry) => {
    const { node } = entry;
    const unmet = unmetLearnPrerequisites(node, bySlug);
    const selected = node.slug === selectedSlug;
    const cluster = findLearnCluster(tree, node.cluster);
    const offRoute = routeActive && !entry.inRoute;
    return {
      id: node.slug,
      type: "skillToken",
      position: { x: entry.x, y: entry.y },
      width: entry.size,
      height: entry.size,
      initialWidth: entry.size,
      initialHeight: entry.size,
      selected,
      selectable: false,
      focusable: false,
      draggable: false,
      connectable: false,
      ...(offRoute ? { className: "pointer-events-none" } : {}),
      handles: [
        { type: "target", position: Position.Top, x: entry.size / 2, y: 0 },
        { type: "source", position: Position.Bottom, x: entry.size / 2, y: entry.size },
      ],
      data: {
        entry,
        selected,
        upNext: node.slug === layout.upNextSlug,
        startHere: freshCourse && node.slug === layout.upNextSlug,
        due: isLearnNodeDue(node, dueSlugs),
        cluster,
        dimmed:
          !matchesLearnSkillTreeFilter(node, filter, dueSlugs) ||
          (activeCluster !== null && node.cluster !== activeCluster) ||
          !matchesQuery(node.title),
        offRoute,
        routeActive,
        analogy: lens === "fresh" ? undefined : node.analogies?.[lens],
        quietActions: detailsShown,
        unmetTitles: unmet.map((prereq) => prereq.title),
        unlocked: unlockedSlugs.has(node.slug),
        onSelect: () => onSelectNode(node.slug),
        onOpen: () => onOpenNode(node.slug),
        onBuildRoute:
          selected && unmet.length > 0 && routeGoalSlug !== node.slug && onRouteGoalChange
            ? () => onRouteGoalChange(node.slug)
            : undefined,
      },
    };
  });

  const flowEdges: SkillFlowEdge[] = layout.edges.map((edge) => ({
    id: edge.id,
    type: "skillEdge",
    source: edge.from,
    target: edge.to,
    selectable: false,
    focusable: false,
    data: {
      edge,
      offRoute: routeActive && !edge.inRoute,
    },
  }));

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
        className="relative min-h-0 flex-1 overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onKeyDown={handleCanvasKey}
        onContextMenu={(event) => void showMapMenu(event)}
      >
        <SkillTreeFlowSurface
          nodes={flowNodes}
          edges={flowEdges}
          defaultViewport={defaultViewport}
          routeActive={routeActive}
          onMoveStart={handleMoveStart}
          onMove={handleMove}
          onMoveEnd={handleMoveEnd}
        />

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
              <ZoomReadout />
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
              <Button size="xs" variant="ghost" className="flex-1" onClick={() => refocus()}>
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

function SkillTreeFlowSurface({
  nodes,
  edges,
  defaultViewport,
  routeActive,
  onMoveStart,
  onMove,
  onMoveEnd,
}: {
  readonly nodes: SkillTokenFlowNode[];
  readonly edges: SkillFlowEdge[];
  readonly defaultViewport: Viewport;
  readonly routeActive: boolean;
  readonly onMoveStart: OnMoveStart;
  readonly onMove: OnMove;
  readonly onMoveEnd: OnMoveEnd;
}) {
  const lod = useViewportStore(selectLod);
  return (
    <ReactFlow
      data-testid="learn-skill-tree-canvas"
      data-lod={lod}
      data-route-mode={routeActive ? "route" : "full"}
      className="group/canvas bg-background"
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      defaultViewport={defaultViewport}
      minZoom={LEARN_SKILL_TREE_MIN_SCALE}
      maxZoom={LEARN_SKILL_TREE_MAX_SCALE}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      edgesReconnectable={false}
      elementsSelectable={false}
      elevateNodesOnSelect
      elevateEdgesOnSelect={false}
      selectNodesOnDrag={false}
      panOnDrag
      paneDragThreshold={DRAG_THRESHOLD_PX}
      panOnScroll
      panOnScrollSpeed={1}
      zoomOnScroll={false}
      zoomOnPinch
      zoomOnDoubleClick={false}
      zoomActivationKeyCode={ZOOM_ACTIVATION_KEYS}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      panActivationKeyCode={null}
      disableKeyboardA11y
      onMoveStart={onMoveStart}
      onMove={onMove}
      onMoveEnd={onMoveEnd}
    />
  );
}

function ZoomReadout() {
  const percent = useViewportStore(selectZoomPercent);
  return (
    <span
      data-testid="learn-skill-tree-zoom"
      className="min-w-9 text-center text-xs text-muted-foreground tabular-nums"
    >
      {`${percent}%`}
    </span>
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
