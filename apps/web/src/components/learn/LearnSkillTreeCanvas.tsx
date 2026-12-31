import { observeResize } from "~/lib/observeResize";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { ContextMenuItem } from "@heurel/contracts/ipc";
import type {
  LearnAnalogyLens,
  LearnConnectedCourse,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  isLearnNodeDone,
  resolveLearnNodeRole,
  unmetLearnPrerequisites,
  skippedLearnSlugs,
} from "@heurel/shared/learnTree";
import {
  createMapCamera,
  MapSurface,
  ZoomReadout,
  type LearnMapIslandTitle,
  type Viewport,
  type XYPosition,
} from "./LearnMapSurface";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ClockIcon,
  ChevronDownIcon,
  SlidersHorizontalIcon,
  ListFilterIcon,
  NetworkIcon,
  LocateFixedIcon,
  MinusIcon,
  PlusIcon,
  ScanIcon,
  SearchIcon,
  Share2Icon,
  SquareMenuIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { ScrollArea } from "~/components/ui/scroll-area";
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
import { createPortal } from "react-dom";
import { cn } from "~/lib/utils";

import { learnReadinessLabel, type SkillTokenNodeData } from "./LearnSkillTreeNode";
import type { LearnConnectedCourseActions } from "./LearnConnectedCourseMenu";
import { LearnFindStep, type LearnFindStepEntry } from "./LearnFindStep";
import {
  LEARN_MAP_SUMMARY_CLASS,
  LearnConnectedCoursesSection,
  LearnMapIslandOverlay,
  useLearnIslandDetail,
} from "./LearnMapIslands";
import { LearnShareMapDialog } from "./LearnShareMapDialog";
import { readLearnMapPlaces, saveLearnMapPlaces } from "./learnMapPlaces";
import { buildLearnMapLand, LEARN_OWN_ISLAND } from "./learnMapScene";
import {
  fitLearnMapWithConnected,
  layoutLearnConnectedCourses,
  resolveConnectedLessonResultMark,
  revealLearnConnectedRect,
  type LearnConnectedLayoutCache,
} from "./learnConnectedCourses.logic";
import {
  findLearnCluster,
  LEARN_CLUSTER_TONES,
  LEARN_NODE_ICONS,
  learnNodeKindMeta,
} from "./learnNodeMeta";
import {
  fitLearnSkillTree,
  focusLearnSkillTree,
  isLearnNodeDue,
  isLearnStepUnavailable,
  learnCourseLocationKey,
  learnMapNodeKey,
  learnMapResultMark,
  type LearnConnectedLessonSelection,
  layoutLearnSkillTree,
  layoutLearnSkillTreeGeometry,
  LEARN_SKILL_LABEL_GAP,
  learnDueSlugSet,
  learnSkillTreeRouteRegion,
  type LearnSkillTreeGeometry,
  type LearnSkillTreeLayoutNode,
  type LearnSkillTreeView,
  matchesLearnSkillTreeFilter,
  nearestLearnMapNode,
  refocusLearnSkillTree,
  revealLearnSkillTreeNode,
  summarizeLearnClusters,
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";

const ZOOM_STEP = 0.1;
const GRAPH_ZOOM_FACTOR = 1.25;
const MIN_NODE_SCALE = 0.75;
const MAX_NODE_SCALE = 1.25;
/** Close enough for a found lesson to show its name. */
const FOUND_STEP_ZOOM = 0.72;
const NO_SOURCE_IDS: ReadonlySet<string> = new Set();

type LearnMapMenuAction = "open" | "leave-route" | "center" | "fit" | "find";
const CAMERA_DURATION_MS = 240;
const FILTER_HEADING =
  "px-1.5 pt-0.5 text-2xs font-medium tracking-wider text-muted-foreground/75 uppercase";
// Path framing keeps the first step near the top and the last step off the bottom edge.
const PATH_TOP_OFFSET_PX = 104;
const PATH_BOTTOM_OFFSET_PX = 32;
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
const learnMapCameras = new Map<string, Viewport>();
// Graph geometry kept beside the cameras: a camera saved over one layout points at empty space
// over another.
const learnGraphViews = new Map<string, LearnGraphView>();
/** Connected courses' own layouts per course on the map, so they stay put while a course changes. */
const learnConnectedLayouts = new Map<string, LearnConnectedLayoutCache>();
interface LearnGraphView {
  readonly nodeScale: number;
  readonly labels: string;
  readonly positions: ReadonlyMap<string, XYPosition>;
  readonly geometry: LearnSkillTreeGeometry | undefined;
  readonly geometryKey: string | null;
}
const DEFAULT_GRAPH_LOOK = { nodeScale: 1, labels: "auto" } as const;

function initialGraphView(courseKey: string): LearnGraphView {
  return (
    learnGraphViews.get(courseKey) ?? {
      ...DEFAULT_GRAPH_LOOK,
      positions: readLearnMapPlaces(courseKey) ?? new Map(),
      geometry: undefined,
      geometryKey: null,
    }
  );
}

function connectedLayoutsOf(courseKey: string): LearnConnectedLayoutCache {
  let layouts = learnConnectedLayouts.get(courseKey);
  if (!layouts) learnConnectedLayouts.set(courseKey, (layouts = new Map()));
  return layouts;
}

const connectedPlacesKey = (courseKey: string, sourceId: string) =>
  JSON.stringify([courseKey, sourceId]);

const graphTreeKeys = new WeakMap<LearnTreeSnapshot, string>();

function graphTreeStructureKey(tree: LearnTreeSnapshot) {
  let key = graphTreeKeys.get(tree);
  if (key !== undefined) return key;
  key = JSON.stringify([
    tree.courseId,
    tree.nodes.map((node) => [
      node.slug,
      node.title,
      node.parentSlug,
      node.prerequisites ?? [],
      node.tier,
      node.landmark,
      node.role,
      node.isOverlaySplit,
      node.cluster,
      node.buildsOn,
    ]),
    tree.relationships?.map(({ from, to, kind }) => [from, to, kind]) ?? [],
  ]);
  graphTreeKeys.set(tree, key);
  return key;
}

function layoutGraphView(tree: LearnTreeSnapshot, view: LearnGraphView): LearnGraphView {
  const geometryKey = graphTreeStructureKey(tree);
  if (view.geometryKey === geometryKey) return view;
  const geometry = layoutLearnSkillTreeGeometry(tree.nodes, tree.clusters, {
    mode: "graph",
    relationships: tree.relationships,
    previousPositions: view.positions,
  });
  const positions = new Map(geometry.nodes.map(({ node, x, y }) => [node.slug, { x, y }]));
  return { ...view, geometry, positions, geometryKey };
}

export function forgetLearnMapCameras() {
  learnMapCameras.clear();
  learnGraphViews.clear();
  learnConnectedLayouts.clear();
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

export interface LearnSkillTreeCanvasProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly onOpenDetails?: (() => void) | undefined;
  readonly footerHost?: HTMLDivElement | null;
  readonly controlsHost?: HTMLDivElement | null;
  readonly graphControlsHost?: HTMLDivElement | null;
  readonly mode?: "path" | "graph";
  readonly onModeChange?: (mode: "path" | "graph") => void;
  readonly tree: LearnTreeSnapshot;
  readonly selectedSlug: string | null;
  /** Connected courses, each an island beside the own course in Graph mode. */
  readonly connectedCourses?: ReadonlyArray<LearnConnectedCourse> | undefined;
  readonly openConnectedSourceIds?: ReadonlySet<string> | undefined;
  readonly updatingConnectedSourceIds?: ReadonlySet<string> | undefined;
  readonly revealConnectedCourseRequest?:
    | { readonly seq: number; readonly sourceId: string }
    | null
    | undefined;
  readonly onToggleConnectedCourse?: ((sourceId: string, open: boolean) => void) | undefined;
  readonly onGoToConnectedCourse?: ((course: LearnConnectedCourse) => void) | undefined;
  readonly onUpdateConnectedCourse?:
    | ((course: { readonly sourceId: string; readonly title: string }) => void)
    | undefined;
  readonly onRemoveConnectedCourse?:
    | ((course: { readonly sourceId: string; readonly title: string }) => void)
    | undefined;
  readonly onCheckConnectedCourse?: ((course: LearnConnectedCourse) => void) | undefined;
  readonly linkedConnectedSourceIds?: ReadonlySet<string> | undefined;
  readonly connectedComputerLabel?: string | null | undefined;
  /** "Connect a course" for the Graph's list of courses, when the learner may. */
  readonly connectCourse?: ReactNode | undefined;
  /** Connected-course lesson selection, kept separate from own-course `selectedSlug`. */
  readonly selectedConnected?: LearnConnectedLessonSelection | null | undefined;
  readonly onSelectConnected?:
    | ((selection: LearnConnectedLessonSelection | null) => void)
    | undefined;
  readonly onOpenConnected?: ((selection: LearnConnectedLessonSelection) => void) | undefined;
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
  /** A followed saved route's steps, numbered in the learner's order instead of the goal's. */
  readonly routeSlugs?: ReadonlyArray<string> | undefined;
  /** The learner chose this route, so it goes on after an early final project. */
  readonly routeChosen?: boolean | undefined;
  /** Leaves the guided path for the full graph. */
  readonly onRouteGoalChange?: ((slug: string | null) => void) | undefined;
  /** The node the learner just came back from (or was directed to), panned into view once. */
  readonly arrival?: {
    readonly slug: string;
    readonly unlocked: ReadonlyArray<string>;
    readonly forceFocus?: boolean | undefined;
  } | null;
}

/** Where the learner was before a jump to another course or a found step. */
interface LearnMapOrigin {
  readonly courseKey: string;
  readonly view: LearnSkillTreeView;
  readonly selectedSlug: string | null;
  readonly selectedConnected: LearnConnectedLessonSelection | null;
  readonly title: string | null;
  /** A course the jump opened, closed again on the way back. */
  readonly openedSourceId: string | null;
}

function learnIslandRect(nodes: ReadonlyArray<LearnSkillTreeLayoutNode>) {
  const x = Math.min(...nodes.map((entry) => entry.x));
  const y = Math.min(...nodes.map((entry) => entry.y));
  return {
    x,
    y,
    width: Math.max(...nodes.map((entry) => entry.x + entry.size)) - x,
    height: Math.max(...nodes.map((entry) => entry.y + entry.size)) - y,
  };
}

/**
 * The course as a pannable, zoomable map: a path from top to bottom, or a graph of lessons on
 * islands with every connected course beside it. Arrows or hjkl travel, / finds, f fits, Enter opens the selection or else
 * the step up next.
 */
export function LearnSkillTreeCanvas({
  environmentId = null,
  tree,
  selectedSlug,
  connectedCourses,
  openConnectedSourceIds,
  updatingConnectedSourceIds = NO_SOURCE_IDS,
  revealConnectedCourseRequest = null,
  onToggleConnectedCourse,
  onGoToConnectedCourse,
  onUpdateConnectedCourse,
  onRemoveConnectedCourse,
  onCheckConnectedCourse,
  linkedConnectedSourceIds = NO_SOURCE_IDS,
  connectedComputerLabel = null,
  connectCourse,
  selectedConnected = null,
  onSelectConnected,
  onOpenConnected,
  filter,
  insetRight,
  detailsShown,
  onFilterChange,
  onSelectNode,
  onOpenNode,
  onOpenDetails,
  footerHost,
  controlsHost,
  graphControlsHost,
  mode: controlledMode,
  onModeChange,
  routeGoalSlug: pathGoal = null,
  routeSlugs,
  routeChosen = false,
  onRouteGoalChange,
  arrival = null,
}: LearnSkillTreeCanvasProps) {
  const gt = useGT();
  const [localMode, setLocalMode] = useState<"path" | "graph">("path");
  const mode = controlledMode ?? localMode;
  const graph = mode === "graph";
  const courseKey = learnCourseLocationKey(environmentId, tree.workspaceRoot, tree.courseId);
  const cameraKey = JSON.stringify([courseKey, mode]);
  const routeGoalSlug = graph ? null : pathGoal;
  const [ownGraphView, setOwnGraphView] = useState(() => ({
    courseKey,
    view: initialGraphView(courseKey),
  }));
  const previousView =
    ownGraphView.courseKey === courseKey ? ownGraphView.view : initialGraphView(courseKey);
  const graphView = graph ? layoutGraphView(tree, previousView) : previousView;
  if (ownGraphView.courseKey !== courseKey || graphView !== previousView) {
    setOwnGraphView({ courseKey, view: graphView });
  }
  const { nodeScale, labels, geometry } = graphView;
  const updateGraphView = (look: { readonly nodeScale?: number; readonly labels?: string }) => {
    setOwnGraphView({ courseKey, view: { ...graphView, ...look } });
  };
  const [finding, setFinding] = useState(false);
  const [sharing, setSharing] = useState(false);
  const islandDetail = useLearnIslandDetail();
  const [origin, setOrigin] = useState<LearnMapOrigin | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const cameraStateRef = useRef<{
    initialized: boolean;
    courseId: string;
    routeKey: string | null;
    hasUserCamera: boolean;
    lastAutoTarget: Viewport | null;
    pendingTarget: Viewport | null;
    viewBeforeRoute: { readonly viewport: Viewport; readonly hadUserCamera: boolean } | null;
    pendingArrival: LearnSkillTreeCanvasProps["arrival"];
    lastArrival: LearnSkillTreeCanvasProps["arrival"];
  }>({
    initialized: false,
    courseId: cameraKey,
    routeKey: null,
    hasUserCamera: learnMapCameras.has(cameraKey),
    lastAutoTarget: null,
    pendingTarget: null,
    viewBeforeRoute: null,
    pendingArrival: arrival,
    lastArrival: arrival,
  });

  const [camera] = useState(() => createMapCamera(learnMapCameras.get(cameraKey)));
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- track the available map area and release pending camera frames on unmount
  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const unsubscribe = observeResize(element, ([entry]) => {
      if (entry)
        setViewportSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });

    return () => {
      unsubscribe();
      camera.cancel();
    };
  }, [camera]);

  const [clusterFilter, setClusterFilter] = useState<string | null>(null);
  const [lens, setLens] = useState<LearnAnalogyLens>("fresh");
  const [unlockedSlugs] = useState(() => new Set(arrival?.unlocked ?? []));

  const layout = layoutLearnSkillTree(
    tree.nodes,
    selectedSlug,
    graph
      ? { mode }
      : {
          mode,
          routeGoalSlug,
          routeSlugs,
          recommendedGoal: tree.recommendedGoal,
          courseCompletion: routeChosen ? undefined : tree.courseCompletion,
        },
    graph ? geometry : undefined,
  );
  const canResetGraph =
    labels !== DEFAULT_GRAPH_LOOK.labels || nodeScale !== DEFAULT_GRAPH_LOOK.nodeScale;
  const routeActive =
    !graph &&
    (routeGoalSlug !== null || Boolean(routeSlugs?.length)) &&
    layout.routeSlugs.length > 0;
  // The camera follows the ordered steps on show, so a saved route without a goal frames too.
  const routeKey = routeActive ? JSON.stringify(layout.routeSlugs) : null;
  const summary = summarizeLearnSkillTree(tree);
  const hasSideMissions = summary.sideTotal > 0;
  const dueSlugs = learnDueSlugSet(tree);
  const clusters = summarizeLearnClusters(tree);
  const activeCluster = clusters.some((entry) => entry.cluster.id === clusterFilter)
    ? clusterFilter
    : null;
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const skippedSlugs = skippedLearnSlugs(tree);
  const freshCourse = !tree.nodes.some(isLearnNodeDone);
  const inset = { left: 0, right: insetRight };
  const hasAnalogies = tree.nodes.some((node) => node.analogies !== undefined);
  const matchesFilters = (node: LearnTreeSnapshot["nodes"][number]) =>
    !graph ||
    (matchesLearnSkillTreeFilter(node, filter, dueSlugs) &&
      (activeCluster === null || node.cluster === activeCluster));
  const visible = layout.nodes.filter(({ node }) => matchesFilters(node));
  const connectedCourseList = connectedCourses ?? [];
  const openConnectedSet = openConnectedSourceIds ?? NO_SOURCE_IDS;
  const connectedArrangement =
    graph && geometry && connectedCourseList.length > 0
      ? layoutLearnConnectedCourses(geometry, connectedCourseList, openConnectedSet, {
          cache: connectedLayoutsOf(courseKey),
          savedPlaces: (sourceId) => readLearnMapPlaces(connectedPlacesKey(courseKey, sourceId)),
        })
      : null;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- keep only committed layouts, for this session and for after a restart
  useLayoutEffect(() => {
    if (!graph) return;
    learnGraphViews.set(courseKey, graphView);
    const connected = connectedArrangement ? [...connectedLayoutsOf(courseKey)] : [];
    saveLearnMapPlaces([
      ...connected.map(([sourceId, { nodes }]) => ({
        courseKey: connectedPlacesKey(courseKey, sourceId),
        places: new Map(nodes.map(({ lesson, x, y }) => [lesson.slug, { x, y }])),
      })),
      { courseKey, places: graphView.positions },
    ]);
  }, [graph, courseKey, graphView, connectedArrangement]);
  const pathSlugs = new Set(layout.routeSlugs);
  const openStep = (slug: string) => {
    const node = bySlug.get(slug);
    if (!node || (routeActive && !pathSlugs.has(slug))) return;
    if (isLearnStepUnavailable(node)) onSelectNode(slug);
    else onOpenNode(slug);
  };
  const filterEmptyNote =
    filter === "due" && summary.due === 0
      ? gt`Nothing due. Your reviews are up to date.`
      : filter === "mistakes" && summary.mistakes === 0
        ? gt`No open mistakes.`
        : null;

  const moveViewport = (target: Viewport, duration: number) => {
    const state = cameraStateRef.current;
    state.pendingTarget = duration > 0 ? target : null;
    camera.move(target, duration, () => {
      if (state.pendingTarget === target) state.pendingTarget = null;
    });
  };

  const fitMap = () =>
    graph
      ? fitLearnMapWithConnected(layout, connectedArrangement?.boxes ?? [], viewportSize, inset)
      : fitLearnSkillTree(
          layout,
          viewportSize,
          inset,
          routeActive ? learnSkillTreeRouteRegion(layout) : undefined,
        );

  // A centered step leaves half the path room empty above the first step or below the last.
  const settlePathView = (view: LearnSkillTreeView, height: number): LearnSkillTreeView => {
    const steps = routeActive ? layout.nodes.filter((entry) => entry.inRoute) : layout.nodes;
    if (graph || steps.length === 0 || height <= 0) return view;
    const top = Math.min(...steps.map((entry) => entry.y));
    const bottom = Math.max(
      ...steps.map((entry) => entry.y + entry.size + LEARN_SKILL_LABEL_GAP + entry.labelHeight),
    );
    const y = Math.min(
      PATH_TOP_OFFSET_PX - top * view.scale,
      Math.max(view.y, height - PATH_BOTTOM_OFFSET_PX - bottom * view.scale),
    );
    return y === view.y ? view : { ...view, y };
  };

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- drives the map camera on mount, course switch, route focus, arrival reveal, and auto-framing
  useEffect(() => {
    if (viewportSize.width <= 0 || viewportSize.height <= 0) {
      return;
    }
    const state = cameraStateRef.current;
    if (arrival !== state.lastArrival) {
      state.lastArrival = arrival;
      if (arrival !== null) state.pendingArrival = arrival;
    }
    const autoView = () =>
      toViewport(
        graph
          ? fitMap()
          : settlePathView(
              refocusLearnSkillTree(layout, selectedSlug, viewportSize, inset) ??
                focusLearnSkillTree(layout, viewportSize, inset),
              viewportSize.height,
            ),
      );
    const focusArrival = (slug: string, duration: number) => {
      const target = refocusLearnSkillTree(layout, slug, viewportSize, inset);
      if (target === null) return false;
      const next = toViewport(settlePathView(target, viewportSize.height));
      state.hasUserCamera = true;
      state.lastAutoTarget = null;
      if (!routeActive) learnMapCameras.set(cameraKey, next);
      moveViewport(next, duration);
      return true;
    };

    if (!state.initialized) {
      state.initialized = true;
      state.courseId = cameraKey;
      state.routeKey = routeKey;
      const saved = routeActive ? undefined : learnMapCameras.get(cameraKey);
      const pending = state.pendingArrival;
      state.pendingArrival = null;
      if (pending?.forceFocus && focusArrival(pending.slug, 0)) {
        return;
      }
      state.hasUserCamera = saved !== undefined;
      const base = saved ?? autoView();
      state.lastAutoTarget = saved ? null : base;
      moveViewport(base, 0);

      if (pending != null) {
        const entry = layout.nodes.find((candidate) => candidate.node.slug === pending.slug);
        if (entry?.inRoute) {
          const baseAsView = toView(base);
          const revealed = revealLearnSkillTreeNode(entry, baseAsView, viewportSize, inset);
          if (revealed !== baseAsView) {
            const revealedVp = toViewport(revealed);
            state.hasUserCamera = true;
            state.lastAutoTarget = null;
            if (!routeActive) learnMapCameras.set(cameraKey, revealedVp);
            moveViewport(revealedVp, cameraDuration());
          }
        }
      }
      return;
    }

    if (state.courseId !== cameraKey) {
      state.courseId = cameraKey;
      state.routeKey = routeKey;
      state.viewBeforeRoute = null;
      const saved = routeActive ? undefined : learnMapCameras.get(cameraKey);
      state.hasUserCamera = saved !== undefined;
      const reveal = state.pendingArrival;
      state.pendingArrival = null;
      if (reveal && focusArrival(reveal.slug, 0)) {
        return;
      }
      const next = saved ?? autoView();
      state.lastAutoTarget = state.hasUserCamera ? null : next;
      moveViewport(next, 0);
      return;
    }

    if (state.pendingArrival?.forceFocus) {
      const reveal = state.pendingArrival;
      state.pendingArrival = null;
      if (focusArrival(reveal.slug, cameraDuration())) {
        return;
      }
    }

    if (state.routeKey !== routeKey) {
      const prevRouteKey = state.routeKey;
      state.routeKey = routeKey;
      const duration = cameraDuration();
      if (prevRouteKey === null && routeKey !== null) {
        state.viewBeforeRoute = {
          viewport: state.pendingTarget ?? camera.get(),
          hadUserCamera: state.hasUserCamera,
        };
        state.hasUserCamera = false;
        const next = autoView();
        state.lastAutoTarget = next;
        moveViewport(next, duration);
      } else if (routeKey === null) {
        const savedBefore = state.viewBeforeRoute;
        state.viewBeforeRoute = null;
        if (savedBefore?.hadUserCamera) {
          state.hasUserCamera = true;
          state.lastAutoTarget = null;
          learnMapCameras.set(cameraKey, savedBefore.viewport);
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
        moveViewport(next, graph ? cameraDuration() : 0);
      }
    }
  }, [
    arrival,
    cameraStateRef,
    selectedSlug,
    graph,
    fitMap,
    inset,
    layout,
    moveViewport,
    camera,
    routeActive,
    settlePathView,
    routeKey,
    cameraKey,
    viewportSize,
  ]);

  const activeConnectedLayers = connectedArrangement?.layers ?? [];
  const connectedCrossEdges = connectedArrangement?.crossEdges ?? [];
  const connectedBoxes = connectedArrangement?.boxes ?? [];
  const pendingConnectedRevealRef = useRef<
    | {
        readonly kind: "course";
        readonly sourceId: string;
        readonly open?: boolean | undefined;
        readonly focus?: boolean | undefined;
      }
    | {
        readonly kind: "lesson";
        readonly key: string;
        readonly center: boolean;
      }
    | null
  >(null);
  const lastHandledRevealSeqRef = useRef<number | null>(null);
  const connectedEntriesByKey = new Map<
    string,
    {
      readonly sourceId: string;
      readonly slug: string;
      readonly x: number;
      readonly y: number;
      readonly size: number;
    }
  >();
  for (const layer of activeConnectedLayers) {
    for (const cnode of layer.nodes) {
      connectedEntriesByKey.set(learnMapNodeKey(layer.sourceId, cnode.slug), {
        sourceId: layer.sourceId,
        slug: cnode.slug,
        x: cnode.x,
        y: cnode.y,
        size: cnode.size,
      });
    }
  }
  const rawConnectedKey =
    graph && selectedConnected !== null
      ? learnMapNodeKey(selectedConnected.sourceId, selectedConnected.slug)
      : null;
  const activeConnectedKey =
    rawConnectedKey !== null && connectedEntriesByKey.has(rawConnectedKey) ? rawConnectedKey : null;
  const activeConnectedSelection =
    activeConnectedKey !== null && selectedConnected !== null ? selectedConnected : null;

  const handleToggleConnectedCourse = (sourceId: string, open: boolean) => {
    if (!open && selectedConnected?.sourceId === sourceId) {
      onSelectConnected?.(null);
    }
    pendingConnectedRevealRef.current = { kind: "course", sourceId, open };
    onToggleConnectedCourse?.(sourceId, open);
  };

  const moveByChoice = (target: LearnSkillTreeView) => {
    const next = toViewport(target);
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    if (!routeActive) learnMapCameras.set(cameraKey, next);
    moveViewport(next, cameraDuration());
  };
  const viewNow = () => toView(cameraStateRef.current.pendingTarget ?? camera.get());
  const centerOn = (x: number, y: number, scale: number) =>
    moveByChoice({
      scale,
      x: Math.max(0, viewportSize.width - insetRight) / 2 - x * scale,
      y: viewportSize.height / 2 - y * scale,
    });
  const centerOnStep = (entry: { readonly x: number; readonly y: number; readonly size: number }) =>
    centerOn(
      entry.x + entry.size / 2,
      entry.y + entry.size / 2,
      Math.max(FOUND_STEP_ZOOM, viewNow().scale),
    );

  const lastRevealedConnectedKeyRef = useRef<string | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- pan an off-screen selected connected lesson (e.g. via Builds on) after the camera settles on this mode/course
  useEffect(() => {
    if (activeConnectedKey === null) {
      lastRevealedConnectedKeyRef.current = null;
      return;
    }
    if (lastRevealedConnectedKeyRef.current === activeConnectedKey) return;
    if (!cameraStateRef.current.initialized || cameraStateRef.current.courseId !== cameraKey)
      return;
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
    const entry = connectedEntriesByKey.get(activeConnectedKey);
    if (!entry) return;
    lastRevealedConnectedKeyRef.current = activeConnectedKey;
    const currentView = viewNow();
    const revealed = revealLearnSkillTreeNode(entry, currentView, viewportSize, inset);
    if (revealed !== currentView) moveByChoice(revealed);
  }, [
    lastRevealedConnectedKeyRef,
    activeConnectedKey,
    connectedEntriesByKey,
    viewportSize,
    inset,
    cameraStateRef,
    cameraKey,
    moveByChoice,
    viewNow,
  ]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- bring a course or a found lesson into view and keep the focus once its island is on the map and the camera settles on this mode/course
  useEffect(() => {
    if (
      revealConnectedCourseRequest !== null &&
      lastHandledRevealSeqRef.current !== revealConnectedCourseRequest.seq
    ) {
      pendingConnectedRevealRef.current = {
        kind: "course",
        sourceId: revealConnectedCourseRequest.sourceId,
        focus: true,
      };
      lastHandledRevealSeqRef.current = revealConnectedCourseRequest.seq;
    }
    const pending = pendingConnectedRevealRef.current;
    if (!pending) return;
    if (!cameraStateRef.current.initialized || cameraStateRef.current.courseId !== cameraKey)
      return;
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
    if (pending.kind === "course") {
      const box = connectedBoxes.find((candidate) => candidate.sourceId === pending.sourceId);
      if (!box || (pending.open !== undefined && box.open !== pending.open)) return;
      const currentView = viewNow();
      const revealed = revealLearnConnectedRect(box, currentView, viewportSize, inset);
      if (revealed !== currentView) moveByChoice(revealed);
      const host = viewportRef.current;
      // The button that asked for this can be gone by now, like "Show lessons".
      if (host && (pending.focus || host.ownerDocument.activeElement === host.ownerDocument.body)) {
        const id = CSS.escape(box.sourceId);
        const controls = host.querySelectorAll<HTMLElement>(
          ["show", "title", "edge"].map((kind) => `[data-island-${kind}="${id}"] button`).join(),
        );
        const shown = [...controls].find(
          (control) => getComputedStyle(control).visibility === "visible",
        );
        (shown ?? host).focus({ preventScroll: true });
      }
      pendingConnectedRevealRef.current = null;
      return;
    }
    const entry = connectedEntriesByKey.get(pending.key);
    if (!entry) return;
    if (pending.center) centerOnStep(entry);
    else {
      const currentView = viewNow();
      const revealed = revealLearnSkillTreeNode(entry, currentView, viewportSize, inset);
      if (revealed !== currentView) moveByChoice(revealed);
    }
    pendingConnectedRevealRef.current = null;
  }, [
    pendingConnectedRevealRef,
    lastHandledRevealSeqRef,
    revealConnectedCourseRequest,
    connectedBoxes,
    connectedEntriesByKey,
    viewportSize,
    inset,
    cameraStateRef,
    cameraKey,
    centerOnStep,
    moveByChoice,
    viewNow,
  ]);

  const handleMove = (viewport: Viewport) => {
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    cameraStateRef.current.pendingTarget = null;
    if (!routeActive) learnMapCameras.set(cameraKey, viewport);
  };

  // Keeps a token the keyboard reached on screen without moving a view that already shows it.
  const bringIntoView = (id: string) => {
    const entry =
      layout.nodes.find((candidate) => candidate.node.slug === id) ?? connectedEntriesByKey.get(id);
    const { width, height } = viewportSize;
    if (!entry || width <= 0 || height <= 0) return;
    const currentView = viewNow();
    const revealed = revealLearnSkillTreeNode(entry, currentView, { width, height }, inset);
    if (revealed !== currentView) moveByChoice(revealed);
  };

  const travelTo = (slug: string | null) => {
    if (slug === null) return;
    onSelectConnected?.(null);
    onSelectNode(slug);
    bringIntoView(slug);
  };

  const titleOf = (key: string) =>
    bySlug.get(key)?.title ??
    connectedTokens.find((token) => token.id === key)?.entry.node.title ??
    null;
  const rememberPlace = (openedSourceId: string | null = null) => {
    setOrigin({
      courseKey,
      view: viewNow(),
      selectedSlug,
      selectedConnected: activeConnectedSelection,
      title: titleOf(activeConnectedKey ?? selectedSlug ?? ""),
      openedSourceId,
    });
  };
  const showIsland = (id: string) => {
    rememberPlace();
    const box = connectedBoxes.find((candidate) => candidate.sourceId === id) ?? ownIslandRect;
    centerOn(box.x + box.width / 2, box.y + box.height / 2, viewNow().scale);
  };
  const returnToOrigin = () => {
    if (!origin) return;
    setOrigin(null);
    if (origin.openedSourceId !== null) onToggleConnectedCourse?.(origin.openedSourceId, false);
    onSelectConnected?.(origin.selectedConnected);
    if (origin.selectedConnected === null && origin.selectedSlug !== null)
      onSelectNode(origin.selectedSlug);
    moveByChoice(origin.view);
    viewportRef.current?.focus({ preventScroll: true });
  };

  const zoomBy = (direction: 1 | -1) => {
    const { width, height } = viewportSize;
    const current = viewNow();
    const next = toViewport(
      zoomLearnSkillTreeView(
        current,
        graph
          ? current.scale * GRAPH_ZOOM_FACTOR ** direction
          : current.scale + ZOOM_STEP * direction,
        {
          x: Math.max(0, width - insetRight) / 2,
          y: height / 2,
        },
      ),
    );
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    if (!routeActive) learnMapCameras.set(cameraKey, next);
    moveViewport(next, 0);
  };

  // Fit frames the route in route focus, else the whole map.
  const fit = () => {
    const next = toViewport(fitMap());
    if (routeActive) {
      cameraStateRef.current.hasUserCamera = false;
      cameraStateRef.current.lastAutoTarget = next;
    } else {
      cameraStateRef.current.hasUserCamera = true;
      cameraStateRef.current.lastAutoTarget = null;
      learnMapCameras.set(cameraKey, next);
    }
    moveViewport(next, cameraDuration());
  };

  const refocus = (slug?: string | null) => {
    const connectedEntry =
      slug === undefined && activeConnectedKey !== null
        ? connectedEntriesByKey.get(activeConnectedKey)
        : undefined;
    if (connectedEntry) {
      centerOnStep(connectedEntry);
      return;
    }
    const { width, height } = viewportSize;
    const size = { width, height };
    const target = refocusLearnSkillTree(layout, slug ?? selectedSlug, size, inset);
    if (target !== null) {
      const next = toViewport(settlePathView(target, height));
      cameraStateRef.current.hasUserCamera = true;
      cameraStateRef.current.lastAutoTarget = null;
      if (!routeActive) learnMapCameras.set(cameraKey, next);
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
    if (!routeActive) learnMapCameras.delete(cameraKey);
    moveViewport(fallback, cameraDuration());
  };

  const showMapMenu = async (event: MouseEvent<HTMLElement>, hitSlug?: string) => {
    if (
      event.target instanceof Element &&
      (!event.currentTarget.contains(event.target) ||
        event.target.closest("input, textarea, [data-skill-tree-control]"))
    )
      return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const source = contextMenuSourceOf(event);
    const clicked =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-map-node]")?.dataset.id
        : undefined;
    const targetId =
      hitSlug ?? clicked ?? (source === "keyboard" ? (activeConnectedKey ?? selectedSlug) : null);
    if (targetId !== null && connectedEntriesByKey.has(targetId)) {
      const target = connectedEntriesByKey.get(targetId)!;
      onSelectConnected?.({ sourceId: target.sourceId, slug: target.slug });
      return;
    }
    const slug = targetId !== null && bySlug.has(targetId) ? targetId : null;
    if (slug !== null && slug !== selectedSlug) {
      onSelectConnected?.(null);
      onSelectNode(slug);
    }

    const leaveRoute = {
      id: "leave-route",
      label: gt`Leave route focus`,
      detail: "Esc",
    } as const satisfies ContextMenuItem<LearnMapMenuAction>;
    const items: ContextMenuItem<LearnMapMenuAction>[] =
      slug !== null
        ? [
            ...(bySlug.has(slug) && isLearnStepUnavailable(bySlug.get(slug)!)
              ? []
              : [{ id: "open" as const, label: gt`Open node`, detail: "Enter" }]),
            ...(routeActive && onRouteGoalChange ? [leaveRoute] : []),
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
            ?.querySelector(`[data-map-node][data-id="${CSS.escape(slug)}"]`)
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
        if (slug !== null) openStep(slug);
        return;
      case "leave-route":
        onRouteGoalChange?.(null);
        return;
      case "center":
        refocus(slug);
        return;
      case "fit":
        fit();
        return;
      case "find":
        openSearch();
        return;
    }
  };

  const handleCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "/" && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
      openSearch();
      return;
    }
    if (event.target instanceof Element && event.target.closest("[data-skill-tree-control]")) {
      return;
    }
    const isNonNodeInteractive =
      event.target instanceof Element &&
      (event.target.closest("[data-connected-course-control], [data-course-steps-nav]") !== null ||
        (event.target.closest("button, summary, a, input, textarea, select") !== null &&
          event.target.closest("button[data-node-key]") === null));
    if (isNonNodeInteractive && event.key !== "Escape") {
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      openContextMenuFromKeyboard(event);
      return;
    }
    const direction = VIM_DIRECTIONS[event.key];
    if (direction !== undefined) {
      event.preventDefault();
      const focusedButton =
        event.target instanceof HTMLElement
          ? event.target.closest<HTMLElement>("button[data-node-key]")
          : null;
      const focusedKey = focusedButton?.dataset.nodeKey ?? null;
      const focusedCourse =
        focusedButton?.dataset.course ??
        (focusedKey === null && activeConnectedSelection !== null
          ? activeConnectedSelection.sourceId
          : null);
      if (focusedCourse) {
        const layer = activeConnectedLayers.find((entry) => entry.sourceId === focusedCourse);
        if (!layer) return;
        const fromKey =
          focusedKey ??
          (activeConnectedSelection?.sourceId === focusedCourse
            ? learnMapNodeKey(focusedCourse, activeConnectedSelection.slug)
            : null);
        const nextKey = nearestLearnMapNode(
          layer.nodes.map((entry) => ({
            id: learnMapNodeKey(layer.sourceId, entry.slug),
            x: entry.x,
            y: entry.y,
            width: entry.size,
            height: entry.size,
          })),
          fromKey,
          direction,
        );
        const nextNode = nextKey ? connectedEntriesByKey.get(nextKey) : undefined;
        if (nextKey && nextNode) {
          onSelectConnected?.({ sourceId: nextNode.sourceId, slug: nextNode.slug });
          bringIntoView(nextKey);
          if (focusedButton) {
            event.currentTarget
              .querySelector<HTMLElement>(`button[data-node-key="${CSS.escape(nextKey)}"]`)
              ?.focus({ preventScroll: true });
          }
        }
        return;
      }
      const next = nearestLearnMapNode(
        (activeCluster ? visible : layout.nodes).map((entry) => ({
          id: entry.node.slug,
          x: entry.x,
          y: entry.y,
          width: entry.width,
          height: entry.height,
        })),
        focusedKey ?? selectedSlug,
        direction,
      );
      travelTo(next);
      if (focusedButton && next)
        event.currentTarget
          .querySelector<HTMLElement>(`button[data-node-key="${CSS.escape(next)}"]`)
          ?.focus({ preventScroll: true });
      return;
    }
    switch (event.key) {
      case "f":
        event.preventDefault();
        fit();
        return;
      case "Escape": {
        if (graph && activeConnectedSelection !== null && activeConnectedKey !== null) {
          event.preventDefault();
          const focusKey = activeConnectedKey;
          onSelectConnected?.(null);
          viewportRef.current
            ?.querySelector<HTMLElement>(`button[data-node-key="${CSS.escape(focusKey)}"]`)
            ?.focus({ preventScroll: true });
          return;
        }
        if (!routeActive || !onRouteGoalChange) return;
        event.preventDefault();
        onRouteGoalChange(null);
        return;
      }
      case "Enter": {
        if (activeConnectedSelection !== null) {
          event.preventDefault();
          onOpenConnected?.(activeConnectedSelection);
          return;
        }
        const target =
          selectedSlug !== null && (graph || pathSlugs.has(selectedSlug))
            ? selectedSlug
            : layout.upNextSlug;
        if (target === null) return;
        event.preventDefault();
        openStep(target);
        return;
      }
    }
  };

  const openCourseLesson = (sourceId: string, slug: string, center: boolean) => {
    if (!graph) changeMode("graph");
    const closed = !openConnectedSet.has(sourceId);
    if (graph) rememberPlace(closed ? sourceId : null);
    if (closed) onToggleConnectedCourse?.(sourceId, true);
    onSelectConnected?.({ sourceId, slug });
    const key = learnMapNodeKey(sourceId, slug);
    pendingConnectedRevealRef.current = { kind: "lesson", key, center };
    viewportRef.current?.focus({ preventScroll: true });
  };
  const pickFound = (key: string) => {
    setFinding(false);
    const entry = layout.nodes.find((candidate) => candidate.node.slug === key);
    if (entry) {
      rememberPlace();
      onSelectConnected?.(null);
      onSelectNode(key);
      centerOnStep(entry);
      viewportRef.current?.focus({ preventScroll: true });
      return;
    }
    for (const course of connectedCourseList) {
      const lesson = course.picture?.lessons.find(
        ({ slug }) => learnMapNodeKey(course.sourceId, slug) === key,
      );
      if (lesson) return openCourseLesson(course.sourceId, lesson.slug, true);
    }
  };
  function changeMode(next: "path" | "graph") {
    setLocalMode(next);
    onModeChange?.(next);
  }
  const openSearch = () => {
    setFinding(true);
    if (!graph) changeMode("graph");
  };
  const showAll = () => {
    if (activeCluster !== null) setClusterFilter(null);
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

  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const hasMapKey = (key: string) => bySlug.has(key) || connectedEntriesByKey.has(key);
  if (hovered !== null && !hasMapKey(hovered)) setHovered(null);
  if (focused !== null && !hasMapKey(focused)) setFocused(null);
  const activeHovered = hovered !== null && hasMapKey(hovered) ? hovered : null;
  const activeFocused = focused !== null && hasMapKey(focused) ? focused : null;
  // Only a real hover or focus dims the rest; clear stale keys when a connected course unmounts.
  const probe = graph && !finding ? (activeHovered ?? activeFocused) : null;
  const spotlight = probe ?? (graph ? (activeConnectedKey ?? selectedSlug) : null);
  const allEdges: ReadonlyArray<{ readonly fromKey: string; readonly toKey: string }> = [
    ...layout.edges.map((edge) => ({ fromKey: edge.from, toKey: edge.to })),
    ...activeConnectedLayers.flatMap((layer) => layer.edges),
    ...connectedCrossEdges,
  ];
  const neighbors = new Set<string>();
  if (spotlight !== null) {
    for (const edge of allEdges) {
      if (edge.fromKey === spotlight) neighbors.add(edge.toKey);
      if (edge.toKey === spotlight) neighbors.add(edge.fromKey);
    }
  }
  const activeCount =
    Number(filter !== "all") + Number(activeCluster !== null) + Number(lens !== "fresh");
  const useRovingCourseTab = graph && connectedCourseList.length > 0;
  const ownTabStopSlug =
    selectedSlug !== null && bySlug.has(selectedSlug)
      ? selectedSlug
      : layout.upNextSlug !== null && bySlug.has(layout.upNextSlug)
        ? layout.upNextSlug
        : (layout.nodes[0]?.node.slug ?? null);
  const ownTokens: SkillTokenNodeData[] = layout.nodes.map((entry) => {
    const { node } = entry;
    const id = learnMapNodeKey(null, node.slug);
    const unmet = unmetLearnPrerequisites(node, bySlug);
    const selected = activeConnectedKey === null && node.slug === selectedSlug;
    const cluster = findLearnCluster(tree, node.cluster);
    const offRoute = routeActive && !entry.inRoute;
    const upNext = node.slug === layout.upNextSlug;
    return {
      id,
      tabIndex: useRovingCourseTab ? (node.slug === ownTabStopSlug ? 0 : -1) : undefined,
      entry,
      selected,
      graph,
      neighbor: neighbors.has(id),
      spotlight: id === spotlight,
      onHover: setHovered,
      onFocusNode: setFocused,
      nodeScale: graph ? nodeScale : 1,
      labels: graph ? labels : "auto",
      upNext,
      startHere: freshCourse && upNext,
      tag: !graph || !upNext ? undefined : freshCourse ? gt`Start here` : gt`Up next`,
      due: isLearnNodeDue(node, dueSlugs),
      skipped: skippedSlugs.has(node.slug),
      passedEarly:
        tree.capstoneChallenge?.completedAt !== undefined &&
        node.status === "owned" &&
        tree.capstoneChallenge.capstoneSlug === node.slug,
      cluster,
      dimmed: (probe !== null && id !== probe && !neighbors.has(id)) || !matchesFilters(node),
      offRoute,
      routeActive,
      analogy: !graph || lens === "fresh" ? undefined : node.analogies?.[lens],
      quietActions: detailsShown,
      unmetTitles: unmet.map((prereq) => prereq.title),
      unlocked: unlockedSlugs.has(node.slug),
      onSelect: () => {
        onSelectConnected?.(null);
        onSelectNode(node.slug);
      },
      onOpen: () => openStep(node.slug),
    };
  });

  const connectedTokens: SkillTokenNodeData[] = activeConnectedLayers.flatMap((layer) => {
    const layerTabStopSlug =
      activeConnectedSelection?.sourceId === layer.sourceId
        ? activeConnectedSelection.slug
        : (layer.nodes[0]?.slug ?? null);
    return layer.nodes.map((cnode): SkillTokenNodeData => {
      const id = learnMapNodeKey(layer.sourceId, cnode.slug);
      const role = resolveLearnNodeRole({ role: cnode.role });
      const status =
        cnode.result === "alone" ? "owned" : cnode.result === "helped" ? "assisted" : "active";
      const entry: LearnSkillTreeLayoutNode = {
        node: {
          slug: cnode.slug,
          title: cnode.title,
          childrenSlugs: [],
          status,
          hasCheck: cnode.result === "alone" || cnode.result === "helped",
          isOverlaySplit: false,
          pendingProposalCount: 0,
          orphanedPatchCount: 0,
          hasPendingTwinRep: false,
          ...(cnode.written ? {} : { readiness: "planned" as const }),
          ...(cnode.kind === undefined ? {} : { kind: cnode.kind }),
          ...(cnode.role === undefined ? {} : { role: cnode.role }),
          ...(cnode.landmark === undefined ? {} : { landmark: cnode.landmark }),
          ...(cnode.cluster === undefined ? {} : { cluster: cnode.cluster.id }),
        },
        tier: 0,
        x: cnode.x,
        y: cnode.y,
        width: cnode.size,
        height: cnode.size,
        size: cnode.size,
        labelWidth: cnode.labelWidth,
        labelHeight: cnode.labelHeight,
        role,
        done: cnode.result === "alone" || cnode.result === "helped",
        onSpine: false,
        inSelectedRoute: false,
        inRoute: true,
      };
      return {
        id,
        courseSourceId: layer.sourceId,
        courseTitle: layer.title,
        resultMark: cnode.result,
        tabIndex: useRovingCourseTab ? (cnode.slug === layerTabStopSlug ? 0 : -1) : undefined,
        entry,
        selected: id === activeConnectedKey,
        graph: true,
        neighbor: neighbors.has(id),
        spotlight: id === spotlight,
        onHover: setHovered,
        onFocusNode: setFocused,
        nodeScale,
        labels,
        upNext: false,
        startHere: false,
        due: false,
        skipped: false,
        passedEarly: false,
        cluster: cnode.cluster,
        dimmed:
          (probe !== null && id !== probe && !neighbors.has(id)) ||
          // Reviews, mistakes and chapters to filter by are the own course's.
          filter === "due" ||
          filter === "mistakes" ||
          activeCluster !== null,
        offRoute: false,
        routeActive: false,
        analogy: undefined,
        quietActions: true,
        unmetTitles: [],
        unlocked: false,
        onSelect: () => {
          onSelectConnected?.({ sourceId: layer.sourceId, slug: cnode.slug });
        },
        onOpen: () => {
          onOpenConnected?.({ sourceId: layer.sourceId, slug: cnode.slug });
        },
      };
    });
  });

  const tokens = [...ownTokens, ...connectedTokens];

  const land =
    graph && geometry
      ? buildLearnMapLand(geometry, connectedArrangement, (slug) => {
          const node = bySlug.get(slug);
          return node !== undefined && learnMapResultMark(node, isLearnNodeDone(node)) !== "none";
        })
      : null;
  const ownIslandRect = learnIslandRect(layout.nodes);
  const islands: LearnMapIslandTitle[] = graph
    ? [
        {
          id: LEARN_OWN_ISLAND,
          title: tree.title,
          detail: islandDetail(tree.nodes.filter(isLearnNodeDone).length, tree.nodes.length),
          own: true,
        },
        ...connectedCourseList.map((course) => {
          const lessons = course.picture?.lessons ?? [];
          const { results } = course;
          const passed = results
            ? lessons.filter(({ slug }) => results[slug] === "alone" || results[slug] === "helped")
            : null;
          return {
            id: course.sourceId,
            title: course.title,
            detail:
              course.picture === undefined
                ? gt`Map unavailable`
                : passed !== null && lessons.length > 0
                  ? islandDetail(passed.length, lessons.length)
                  : lessons.length > 0 && course.source !== "unchecked"
                    ? gt`Results unavailable`
                    : null,
            own: false,
          };
        }),
      ]
    : [];
  const courseActions: LearnConnectedCourseActions = {
    onShowOnMap: (course) => showIsland(course.sourceId),
    onToggleLessons: (course, open) => handleToggleConnectedCourse(course.sourceId, open),
    onGoTo: onGoToConnectedCourse,
    onUpdate: onUpdateConnectedCourse,
    onCheckForUpdates: onCheckConnectedCourse,
    onRemove: onRemoveConnectedCourse,
  };
  const connectedResultText = (course: LearnConnectedCourse, slug: string) => {
    switch (resolveConnectedLessonResultMark(course, slug)) {
      case "alone":
        return gt`Passed alone`;
      case "helped":
        return gt`Passed with help`;
      case "unknown":
        return gt`Results unavailable`;
      case "none":
        return gt`No result yet`;
      case undefined:
        return null;
    }
  };
  const findSteps = (): ReadonlyArray<LearnFindStepEntry> => [
    ...layout.nodes.map(({ node, done }) => ({
      key: node.slug,
      title: node.title,
      course: tree.title,
      chapter: findLearnCluster(tree, node.cluster)?.title,
      status:
        learnReadinessLabel(node, gt) ??
        (skippedSlugs.has(node.slug)
          ? gt({ context: "status of a module the learner went past" })`Skipped`
          : node.status === "owned"
            ? gt`Mastered`
            : node.status === "verified" || node.status === "assisted"
              ? gt`Assisted`
              : node.status === "locked"
                ? gt`Locked`
                : done
                  ? gt`Read`
                  : node.status === "stub"
                    ? gt`Reading`
                    : gt`Active`),
      Icon: LEARN_NODE_ICONS[node.icon ?? learnNodeKindMeta(node).icon],
    })),
    ...connectedCourseList.flatMap((course) =>
      (course.picture?.lessons ?? []).map((lesson) => ({
        key: learnMapNodeKey(course.sourceId, lesson.slug),
        title: lesson.title,
        course: course.title,
        chapter: course.picture?.clusters.find(({ id }) => id === lesson.cluster)?.title,
        status: lesson.written ? connectedResultText(course, lesson.slug) : gt`Planned`,
        Icon: LEARN_NODE_ICONS[learnNodeKindMeta(lesson).icon],
      })),
    ),
  ];

  const relationshipLabel = (
    kind: (typeof layout.edges)[number]["relationship"],
    outgoing: boolean,
  ) => {
    switch (kind) {
      case "related":
        return gt`Related to`;
      case "applies-to":
        return outgoing ? gt`Applies to` : gt`Applied by`;
      case "alternative":
        return gt`Alternative to`;
      case "uses":
        return outgoing ? gt`Uses` : gt`Used by`;
      case "combines":
        return outgoing ? gt`Combines` : gt`Combined by`;
      default:
        return outgoing ? gt`Unlocks` : gt`Requires`;
    }
  };
  const nodeSizeRatio = (nodeScale - MIN_NODE_SCALE) / (MAX_NODE_SCALE - MIN_NODE_SCALE);
  const nodeSizeText = `${Math.round(nodeScale * 100)}%`;
  const connectionKey = activeConnectedKey ?? selectedSlug;
  const connections =
    !graph || connectionKey === null
      ? []
      : [
          ...layout.edges.map(({ id, from, to, relationship }) => ({
            id,
            fromKey: from,
            toKey: to,
            label: relationshipLabel(relationship, from === connectionKey),
          })),
          ...activeConnectedLayers.flatMap((layer) =>
            layer.edges.map(({ id, fromKey, toKey, relationship }) => ({
              id,
              fromKey,
              toKey,
              label: relationshipLabel(relationship, fromKey === connectionKey),
            })),
          ),
          // The details card lists what an own step builds on.
          ...(activeConnectedKey === null ? [] : connectedCrossEdges).map((edge) => ({
            id: edge.id,
            fromKey: edge.fromKey,
            toKey: edge.toKey,
            label: gt`Used by`,
          })),
        ].flatMap(({ id, fromKey, toKey, label }) =>
          fromKey === connectionKey || toKey === connectionKey
            ? [{ id, label, key: fromKey === connectionKey ? toKey : fromKey }]
            : [],
        );
  const graphControls = graph ? (
    <>
      {connectedCourses && (connectedCourses.length > 0 || connectCourse) ? (
        <LearnConnectedCoursesSection
          courses={connectedCourses}
          openSourceIds={openConnectedSet}
          updatingSourceIds={updatingConnectedSourceIds}
          actions={courseActions}
          linkedSourceIds={linkedConnectedSourceIds}
          computerLabel={connectedComputerLabel}
          connect={connectCourse}
        />
      ) : null}
      <details className="group/settings px-2 pt-2 pb-2.5">
        <ThreadDetailsControl render={<summary />} className={LEARN_MAP_SUMMARY_CLASS}>
          <SlidersHorizontalIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            <T>Graph settings</T>
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              THREAD_DETAILS_PANEL_CHEVRON_CLASS,
              "transition-transform -rotate-90 group-open/settings:rotate-0",
            )}
          />
        </ThreadDetailsControl>
        <div className="flex flex-col gap-2 px-2.5 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-1">
            <span className="text-foreground">
              <T>Labels</T>
            </span>
            <div className="w-36">
              <Select
                value={labels}
                onValueChange={(v) => updateGraphView({ labels: v ?? "auto" })}
                items={[
                  { value: "auto", label: gt`Automatic` },
                  { value: "all", label: gt`All` },
                  { value: "focus", label: gt`Selection` },
                ]}
              >
                <SelectTrigger size="xs" aria-label={gt`Node labels`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="auto">
                    <T>Automatic</T>
                  </SelectItem>
                  <SelectItem value="all">
                    <T>All</T>
                  </SelectItem>
                  <SelectItem value="focus">
                    <T>Selection</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
          </div>
          <label className="grid grid-cols-[1fr_auto] items-center gap-x-2 text-foreground">
            <T>Node size</T>
            <span className="text-muted-foreground tabular-nums">{nodeSizeText}</span>
            <input
              type="range"
              className="settings-slider col-span-2 w-full"
              style={
                {
                  "--settings-slider-progress": `${nodeSizeRatio * 100}%`,
                  "--settings-slider-fill-offset": `${0.5 - nodeSizeRatio}rem`,
                } as CSSProperties
              }
              aria-label={gt`Node size`}
              aria-valuetext={nodeSizeText}
              min={MIN_NODE_SCALE}
              max={MAX_NODE_SCALE}
              step={0.05}
              value={nodeScale}
              onChange={(event) =>
                updateGraphView({ nodeScale: event.currentTarget.valueAsNumber })
              }
            />
          </label>
          {canResetGraph ? (
            <Button size="xs" variant="outline" onClick={() => updateGraphView(DEFAULT_GRAPH_LOOK)}>
              <T>Reset graph settings</T>
            </Button>
          ) : null}
        </div>
      </details>
      {connections.length > 0 ? (
        <details
          className="group/links px-2 pt-2 pb-2.5"
          open={Boolean(controlsHost) && connections.length <= 2}
        >
          <ThreadDetailsControl render={<summary />} className={LEARN_MAP_SUMMARY_CLASS}>
            <NetworkIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Connections</T>
            </span>
            <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
              {connections.length}
            </span>
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                "transition-transform -rotate-90 group-open/links:rotate-0",
              )}
            />
          </ThreadDetailsControl>
          <nav aria-label={gt`Connected steps`} className="max-h-52 overflow-y-auto">
            {connections.map(({ id, key, label }) => (
              <button
                type="button"
                key={id}
                className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-start text-xs hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => {
                  const entry = connectedEntriesByKey.get(key);
                  if (entry) {
                    onSelectConnected?.({ sourceId: entry.sourceId, slug: entry.slug });
                    bringIntoView(key);
                  } else travelTo(key);
                  viewportRef.current?.focus();
                }}
              >
                <span className="text-2xs text-muted-foreground">{label}</span>
                <span className="line-clamp-2 wrap-anywhere">{titleOf(key)}</span>
              </button>
            ))}
          </nav>
        </details>
      ) : null}
    </>
  ) : null;
  const footer = (
    <div
      data-skill-tree-control
      data-testid="learn-map-footer"
      className="flex items-center justify-between gap-0.5 border-t border-border/65 px-2 py-1.5"
    >
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Zoom out`}
        onClick={() => zoomBy(-1)}
      >
        <MinusIcon />
      </Button>
      <ZoomReadout camera={camera} />
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Zoom in`}
        onClick={() => zoomBy(1)}
      >
        <PlusIcon />
      </Button>

      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Fit`}
        title={gt`Fit`}
        onClick={fit}
      >
        <ScanIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Refocus`}
        title={gt`Refocus`}
        onClick={() => refocus()}
      >
        <LocateFixedIcon />
      </Button>
    </div>
  );
  const controls = (
    <div
      data-skill-tree-control
      data-testid="learn-map-controls"
      className="divide-y divide-border/65 text-sm"
    >
      {!detailsShown && onOpenDetails ? (
        <div className="px-2 pt-2 pb-2.5">
          <ThreadDetailsControl onClick={onOpenDetails}>
            <SquareMenuIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Open details</T>
            </span>
          </ThreadDetailsControl>
        </div>
      ) : null}
      {graph ? (
        <details className="group/filters px-2 pt-2 pb-2.5">
          <ThreadDetailsControl render={<summary />} className={LEARN_MAP_SUMMARY_CLASS}>
            <ListFilterIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Filters</T>
            </span>
            {activeCount > 0 ? (
              <span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-xs font-normal text-primary tabular-nums">
                {activeCount}
              </span>
            ) : null}
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                "transition-transform -rotate-90 group-open/filters:rotate-0",
              )}
            />
          </ThreadDetailsControl>
          <div className="flex flex-col gap-1.5 px-1.5 pt-1.5">
            <div role="group" aria-label={gt`Filter map`} className="flex flex-col gap-1">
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
                      side="left"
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
                        {label}
                      </span>
                    </SharedTooltipTrigger>
                  );
                })}
              </div>
            </div>
            {clusters.length > 1 ? (
              <div className="flex flex-col gap-1 p-1.5">
                <div className="flex min-h-5 items-center justify-between">
                  <span className={FILTER_HEADING}>
                    <T context="map filter section heading">Clusters</T>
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
                      <span className="min-w-0 truncate px-0.5">{cluster.title}</span>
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
                <span className={FILTER_HEADING}>
                  <T context="map filter section heading">Lens</T>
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
            {activeCount > 0 ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setLens("fresh");
                  showAll();
                }}
              >
                <T>Reset filters</T>
              </Button>
            ) : null}
          </div>
        </details>
      ) : null}
      {graphControlsHost ? null : graphControls}
    </div>
  );
  const mapOverlay = graph ? (
    <>
      <LearnMapIslandOverlay
        islands={islands}
        courses={connectedCourseList}
        openSourceIds={openConnectedSet}
        updatingSourceIds={updatingConnectedSourceIds}
        actions={courseActions}
        onShowIsland={showIsland}
      />
      <div
        data-map-corner="top"
        data-skill-tree-control
        className={cn(
          "pointer-events-auto absolute top-3 left-3 flex gap-2",
          finding && "invisible",
        )}
      >
        <span className="flex rounded-lg bg-card shadow-sm">
          <Button
            size="sm"
            variant="outline"
            data-testid="learn-map-find"
            aria-keyshortcuts="/"
            onClick={openSearch}
          >
            <SearchIcon />
            <T>Find a step</T>
            <Kbd>/</Kbd>
          </Button>
        </span>
        <span className="flex rounded-lg bg-card shadow-sm">
          <Button
            size="sm"
            variant="outline"
            data-testid="learn-map-share"
            onClick={() => setSharing(true)}
          >
            <Share2Icon />
            <T>Share map</T>
          </Button>
        </span>
      </div>
      <div
        data-map-corner="bottom"
        data-skill-tree-control
        className="pointer-events-auto absolute bottom-3 left-3 flex flex-wrap gap-2"
      >
        {origin?.courseKey === courseKey ? (
          <span className="flex rounded-lg bg-card shadow-sm">
            <Button
              size="sm"
              variant="outline"
              data-testid="learn-map-return"
              onClick={returnToOrigin}
            >
              <ArrowLeftIcon />
              <span dir="auto" className="max-w-60 truncate">
                {origin.title === null
                  ? gt`Back to where you were`
                  : gt`Back to “${{ step: origin.title }}”`}
              </span>
            </Button>
          </span>
        ) : null}
        <span data-map-back="" className="flex rounded-lg bg-card shadow-sm">
          <Button size="sm" variant="outline" onClick={fit}>
            <LocateFixedIcon />
            <T>Back to your courses</T>
          </Button>
        </span>
      </div>
    </>
  ) : undefined;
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
        role="group"
        aria-label={gt`Course map. Arrows or h j k l move, / finds, f fits, Enter opens.`}
        className="@container/map relative min-h-0 flex-1 overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onKeyDown={handleCanvasKey}
        onContextMenu={(event) => void showMapMenu(event)}
      >
        <div className="absolute inset-0">
          <MapSurface
            camera={camera}
            size={viewportSize}
            insetRight={insetRight}
            graph={graph}
            nodes={tokens}
            land={land}
            islands={islands}
            probe={probe}
            overlay={mapOverlay}
            routeActive={routeActive}
            onReveal={bringIntoView}
            onMenu={showMapMenu}
            onMove={handleMove}
          />
        </div>
        {connectedCourseList.length > 0 ? (
          <nav aria-label={gt`Course steps`} data-course-steps-nav className="sr-only">
            <details>
              <summary>{tree.title}</summary>
              <ol>
                {layout.nodes.map(({ node }) => (
                  <li key={node.slug}>
                    <button
                      type="button"
                      onClick={() => {
                        if (isLearnStepUnavailable(node)) travelTo(node.slug);
                        else onOpenNode(node.slug);
                      }}
                    >
                      {node.title}
                    </button>
                  </li>
                ))}
              </ol>
            </details>
            {connectedCourseList.map((course) => {
              const lessons = course.picture?.lessons ?? [];
              return (
                <details key={course.sourceId}>
                  <summary>{gt`${{ course: course.title }}, connected course`}</summary>
                  {lessons.length > 0 ? (
                    <ol>
                      {lessons.map((lesson) => {
                        const mark = resolveConnectedLessonResultMark(course, lesson.slug);
                        const resultCopy =
                          mark === undefined
                            ? null
                            : mark === "alone"
                              ? gt`passed alone`
                              : mark === "helped"
                                ? gt`passed with help`
                                : mark === "unknown"
                                  ? gt`results unavailable`
                                  : gt`no result yet`;
                        return (
                          <li key={lesson.slug}>
                            <button
                              type="button"
                              onClick={() => openCourseLesson(course.sourceId, lesson.slug, false)}
                            >
                              {resultCopy !== null
                                ? gt`${{ course: course.title }}, ${{ title: lesson.title }}, ${{ status: resultCopy }}`
                                : gt`${{ course: course.title }}, ${{ title: lesson.title }}`}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  ) : null}
                </details>
              );
            })}
          </nav>
        ) : null}
        {sharing && geometry ? (
          <LearnShareMapDialog
            map={{
              title: tree.title,
              geometry,
              courses: connectedCourseList,
              openSourceIds: openConnectedSet,
              lessons: tokens,
            }}
            onClose={() => setSharing(false)}
          />
        ) : null}
        {graph && finding ? (
          <LearnFindStep
            steps={findSteps()}
            onPick={pickFound}
            onClose={(restoreFocus) => {
              setFinding(false);
              if (restoreFocus) viewportRef.current?.focus({ preventScroll: true });
            }}
          />
        ) : null}
        {graph && filterEmptyNote !== null ? (
          <div
            className="pointer-events-none absolute bottom-3 left-3 z-10 flex justify-center"
            style={{ right: insetRight + 12 }}
          >
            <p
              data-testid="learn-map-filter-empty"
              className="rounded-lg border border-border bg-card/95 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-md"
            >
              {filterEmptyNote}
            </p>
          </div>
        ) : null}

        {detailsShown ? (
          <>
            {graph && controlsHost ? createPortal(controls, controlsHost) : null}
            {footerHost ? createPortal(footer, footerHost) : null}
          </>
        ) : (
          <div
            data-skill-tree-control
            className="dropdown-glass absolute top-3 right-3 z-10 grid max-h-[calc(100%-1.5rem)] w-46 max-w-[calc(100%-1.5rem)] grid-rows-[minmax(0,1fr)_auto] cursor-default overflow-hidden rounded-xl has-[details[open]]:w-64"
          >
            <ScrollArea scrollFade observeContent radius="none">
              {controls}
            </ScrollArea>
            {footer}
          </div>
        )}
        {graphControlsHost && graphControls
          ? createPortal(
              <div data-skill-tree-control className="divide-y divide-border/65 text-sm">
                {graphControls}
              </div>,
              graphControlsHost,
            )
          : null}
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
      // oxlint-disable-next-line heurel/no-untranslated-copy -- a product name, which stays English
      return "Excel";
  }
}
