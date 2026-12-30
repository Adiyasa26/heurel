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
  type Viewport,
  type XYPosition,
} from "./LearnMapSurface";
import { T, useGT } from "gt-react";
import {
  ClockIcon,
  ChevronDownIcon,
  SlidersHorizontalIcon,
  ListFilterIcon,
  NetworkIcon,
  LocateFixedIcon,
  MinusIcon,
  PlusIcon,
  ScanIcon,
  SquareMenuIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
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
import { Input } from "~/components/ui/input";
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
import { LearnConnectedCourseNodes } from "./LearnConnectedCourseNodes";
import {
  fitLearnMapWithConnected,
  layoutLearnConnectedCourses,
  resolveConnectedLessonResultMark,
  revealLearnConnectedRect,
} from "./learnConnectedCourses.logic";
import { findLearnCluster, LEARN_CLUSTER_TONES } from "./learnNodeMeta";
import {
  DEFAULT_LEARN_GRAPH_SETTINGS,
  fitLearnSkillTree,
  focusLearnSkillTree,
  isLearnNodeDue,
  isLearnStepUnavailable,
  learnCourseLocationKey,
  learnMapNodeKey,
  type LearnConnectedLessonSelection,
  type LearnConnectedMapLayer,
  type LearnGraphSettings,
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
  resolveGraphOverlaps,
  revealLearnSkillTreeNode,
  summarizeLearnClusters,
  summarizeLearnSkillTree,
  zoomLearnSkillTreeView,
} from "./learnSkillTree.logic";

const ZOOM_STEP = 0.1;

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
type GraphGeometryKey = keyof LearnGraphSettings;
interface LearnGraphView {
  readonly graphSettings: LearnGraphSettings;
  readonly nodeScale: number;
  readonly labels: string;
  readonly positions: ReadonlyMap<string, XYPosition>;
  readonly pinnedSlugs: ReadonlySet<string>;
  readonly geometry: LearnSkillTreeGeometry | undefined;
  readonly geometryKey: string | null;
}
const DEFAULT_GRAPH_VIEW: LearnGraphView = {
  graphSettings: DEFAULT_LEARN_GRAPH_SETTINGS,
  nodeScale: 1,
  labels: "auto",
  positions: new Map(),
  pinnedSlugs: new Set(),
  geometry: undefined,
  geometryKey: null,
};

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
    ]),
    tree.relationships?.map(({ from, to, kind }) => [from, to, kind]) ?? [],
  ]);
  graphTreeKeys.set(tree, key);
  return key;
}

function graphGeometryKey(tree: LearnTreeSnapshot, view: LearnGraphView) {
  return JSON.stringify([
    graphTreeStructureKey(tree),
    view.graphSettings,
    view.nodeScale,
    [...view.pinnedSlugs],
  ]);
}

function settledGraphView(
  tree: LearnTreeSnapshot,
  view: LearnGraphView,
  geometry: LearnSkillTreeGeometry,
): LearnGraphView {
  const positions = new Map(geometry.nodes.map(({ node, x, y }) => [node.slug, { x, y }]));
  const pinnedSlugs = new Set([...view.pinnedSlugs].filter((slug) => positions.has(slug)));
  const next = { ...view, geometry, positions, pinnedSlugs };
  return { ...next, geometryKey: graphGeometryKey(tree, next) };
}

function layoutGraphView(tree: LearnTreeSnapshot, view: LearnGraphView) {
  if (view.geometryKey === graphGeometryKey(tree, view)) return view;
  const geometry = layoutLearnSkillTreeGeometry(tree.nodes, tree.clusters, {
    mode: "graph",
    relationships: tree.relationships,
    graphSettings: view.graphSettings,
    nodeScale: view.nodeScale,
    previousPositions: view.positions,
    pinnedSlugs: view.pinnedSlugs,
  });
  return settledGraphView(tree, view, geometry);
}

export function forgetLearnMapCameras() {
  learnMapCameras.clear();
  learnGraphViews.clear();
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
  /** Optional connected-course layers drawn beside the own course in Graph mode. */
  readonly connectedLayers?: ReadonlyArray<LearnConnectedMapLayer> | undefined;
  /** Connected courses rendered via Map A (Side by side) when `learnConnectedCourses` is active. */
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

/**
 * The course as a pannable, zoomable map: tokens ranked top to bottom by prerequisite, labels
 * under them. Arrows or hjkl travel, / finds, f fits, Enter opens the selection or else
 * the step up next.
 */
export function LearnSkillTreeCanvas({
  environmentId = null,
  tree,
  selectedSlug,
  connectedLayers,
  connectedCourses,
  openConnectedSourceIds,
  updatingConnectedSourceIds,
  revealConnectedCourseRequest = null,
  onToggleConnectedCourse,
  onGoToConnectedCourse,
  onUpdateConnectedCourse,
  onRemoveConnectedCourse,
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
    view: learnGraphViews.get(courseKey) ?? DEFAULT_GRAPH_VIEW,
  }));
  const previousView =
    ownGraphView.courseKey === courseKey
      ? ownGraphView.view
      : (learnGraphViews.get(courseKey) ?? DEFAULT_GRAPH_VIEW);
  const graphView = graph ? layoutGraphView(tree, previousView) : previousView;
  if (ownGraphView.courseKey !== courseKey || graphView !== previousView) {
    setOwnGraphView({ courseKey, view: graphView });
  }
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- persist only committed graph layouts alongside the session camera
  useLayoutEffect(() => {
    if (graph) learnGraphViews.set(courseKey, graphView);
  }, [graph, courseKey, graphView]);
  const { graphSettings, nodeScale, labels, pinnedSlugs } = graphView;
  // A dragged slider previews its value here; the layout reruns only once it is released.
  const [geometryDraft, setGeometryDraft] = useState<{
    readonly key: GraphGeometryKey;
    readonly value: number;
  } | null>(null);
  const searchRequested = useRef(false);
  const filtersRef = useRef<HTMLDetailsElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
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

  const updateGraphView = (view: LearnGraphView) => {
    setOwnGraphView({ courseKey, view });
  };
  const relayoutGraph = (view: LearnGraphView) => {
    cameraStateRef.current.hasUserCamera = false;
    cameraStateRef.current.lastAutoTarget = null;
    learnMapCameras.delete(cameraKey);
    updateGraphView(layoutGraphView(tree, view));
  };
  const resolveCollisions = (scale: number, drop?: { id: string; position: XYPosition }) => {
    const { geometry } = graphView;
    if (!geometry) return;
    if (!drop) {
      const base = layoutLearnSkillTreeGeometry(tree.nodes, tree.clusters, {
        mode: "graph",
        relationships: tree.relationships,
        graphSettings,
        nodeScale: scale,
      });
      if (pinnedSlugs.size === 0) {
        updateGraphView(settledGraphView(tree, { ...graphView, nodeScale: scale }, base));
        return;
      }
      const entries = base.nodes.map((entry) => {
        const pinned = pinnedSlugs.has(entry.node.slug)
          ? graphView.positions.get(entry.node.slug)
          : undefined;
        return pinned ? { ...entry, ...pinned } : entry;
      });
      const nodes = resolveGraphOverlaps(entries, {
        spacing: graphSettings.spacing,
        nodeScale: scale,
        pinnedSlugs,
      });
      updateGraphView(
        settledGraphView(tree, { ...graphView, nodeScale: scale }, { ...base, nodes }),
      );
      return;
    }
    const pins = new Set(pinnedSlugs).add(drop.id);
    const entries = geometry.nodes.map((entry) =>
      entry.node.slug === drop.id ? { ...entry, ...drop.position } : entry,
    );
    const nodes = resolveGraphOverlaps(entries, {
      spacing: graphSettings.spacing,
      nodeScale: scale,
      pinnedSlugs: pins,
    });
    updateGraphView(
      settledGraphView(
        tree,
        { ...graphView, nodeScale: scale, pinnedSlugs: pins },
        { ...geometry, nodes },
      ),
    );
  };
  const commitGeometryDraft = () => {
    if (geometryDraft === null) return;
    setGeometryDraft(null);
    if (graphSettings[geometryDraft.key] === geometryDraft.value) return;
    relayoutGraph({
      ...graphView,
      graphSettings: { ...graphSettings, [geometryDraft.key]: geometryDraft.value },
      positions: DEFAULT_GRAPH_VIEW.positions,
      pinnedSlugs: DEFAULT_GRAPH_VIEW.pinnedSlugs,
      geometry: undefined,
      geometryKey: null,
    });
  };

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
  const [searchFocused, setSearchFocused] = useState(false);
  const [query, setQuery] = useState("");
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
    graph ? graphView.geometry : undefined,
  );
  const canResetGraph =
    pinnedSlugs.size > 0 ||
    labels !== DEFAULT_GRAPH_VIEW.labels ||
    nodeScale !== DEFAULT_GRAPH_VIEW.nodeScale ||
    graphSettings.spacing !== DEFAULT_LEARN_GRAPH_SETTINGS.spacing ||
    graphSettings.attraction !== DEFAULT_LEARN_GRAPH_SETTINGS.attraction ||
    graphSettings.repulsion !== DEFAULT_LEARN_GRAPH_SETTINGS.repulsion;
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
  const needle = query.trim().toLowerCase();
  const matchesQuery = (title: string) => needle === "" || title.toLowerCase().includes(needle);
  const matchesFilters = (node: LearnTreeSnapshot["nodes"][number]) =>
    !graph ||
    (matchesLearnSkillTreeFilter(node, filter, dueSlugs) &&
      (activeCluster === null || node.cluster === activeCluster) &&
      matchesQuery(node.title));
  const visible = layout.nodes.filter(({ node }) => matchesFilters(node));
  const connectedCourseList = connectedCourses ?? [];
  const connectedCourseById = new Map(
    connectedCourseList.map((course) => [course.sourceId, course]),
  );
  const openConnectedSet = openConnectedSourceIds ?? new Set<string>();
  const isNarrowMap = viewportSize.width > 0 && viewportSize.width < 760;
  const connectedArrangement =
    graph && connectedCourseList.length > 0
      ? layoutLearnConnectedCourses(layout, connectedCourseList, openConnectedSet, {
          narrow: isNarrowMap,
        })
      : null;
  const connectedSearchMatches =
    graph && needle !== ""
      ? connectedCourseList.flatMap((course) => {
          if (!course.picture) return [];
          const clusterById = new Map(
            course.picture.clusters.map((cluster) => [cluster.id, cluster.title]),
          );
          return course.picture.lessons
            .filter((lesson) => {
              const clusterTitle = lesson.cluster ? clusterById.get(lesson.cluster) : undefined;
              return (
                lesson.title.toLowerCase().includes(needle) ||
                course.title.toLowerCase().includes(needle) ||
                Boolean(clusterTitle && clusterTitle.toLowerCase().includes(needle))
              );
            })
            .map((lesson) => ({
              sourceId: course.sourceId,
              courseTitle: course.title,
              slug: lesson.slug,
              title: lesson.title,
              resultMark: resolveConnectedLessonResultMark(course, lesson.slug),
            }));
        })
      : [];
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
        : visible.length === 0 && connectedSearchMatches.length === 0 && needle !== ""
          ? gt`No matching steps`
          : null;

  const moveViewport = (target: Viewport, duration: number) => {
    const state = cameraStateRef.current;
    state.pendingTarget = duration > 0 ? target : null;
    camera.move(target, duration, () => {
      if (state.pendingTarget === target) state.pendingTarget = null;
    });
  };

  const fitOwnMap = () => {
    const nodes =
      graph && nodeScale !== 1
        ? layout.nodes.map((entry) => {
            const size = entry.size * nodeScale;
            const offset = (entry.size - size) / 2;
            return { ...entry, size, x: entry.x + offset, y: entry.y + offset };
          })
        : layout.nodes;
    return fitLearnSkillTree(
      { ...layout, nodes },
      viewportSize,
      inset,
      routeActive ? learnSkillTreeRouteRegion(layout) : undefined,
    );
  };

  const fitMap = () => {
    if (graph && connectedArrangement && connectedArrangement.boxes.length > 0) {
      return fitLearnMapWithConnected(layout, connectedArrangement.boxes, viewportSize, inset);
    }
    return fitOwnMap();
  };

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
          ? fitOwnMap()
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
    fitOwnMap,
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

  const activeConnectedLayers = graph
    ? connectedArrangement
      ? connectedArrangement.layers
      : (connectedLayers ?? [])
    : [];
  const connectedCrossEdges = graph ? (connectedArrangement?.crossEdges ?? []) : [];
  const connectedBoxes = graph ? (connectedArrangement?.boxes ?? []) : [];
  const connectedFrames = graph ? (connectedArrangement?.frames ?? []) : [];
  const pendingConnectedRevealRef = useRef<
    | {
        readonly kind: "course";
        readonly sourceId: string;
        readonly open?: boolean | undefined;
        readonly focusClosedButton?: boolean | undefined;
        readonly focusCourseControl?: boolean | undefined;
      }
    | {
        readonly kind: "lesson";
        readonly key: string;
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

  const handleToggleConnectedCourse = (
    sourceId: string,
    open: boolean,
    focusClosedButton = false,
  ) => {
    if (!open && selectedConnected?.sourceId === sourceId) {
      onSelectConnected?.(null);
    }
    pendingConnectedRevealRef.current = { kind: "course", sourceId, open, focusClosedButton };
    onToggleConnectedCourse?.(sourceId, open);
  };

  const lastRevealedConnectedKeyRef = useRef<string | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- pan an off-screen selected connected lesson (e.g. via Builds on or Search) after the camera settles on this mode/course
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
    const currentView = toView(cameraStateRef.current.pendingTarget ?? camera.get());
    const revealed = revealLearnSkillTreeNode(entry, currentView, viewportSize, inset);
    if (revealed !== currentView) {
      const next = toViewport(revealed);
      cameraStateRef.current.hasUserCamera = true;
      cameraStateRef.current.lastAutoTarget = null;
      if (!routeActive) learnMapCameras.set(cameraKey, next);
      moveViewport(next, cameraDuration());
    }
  }, [
    activeConnectedKey,
    connectedEntriesByKey,
    viewportSize,
    inset,
    camera,
    cameraStateRef,
    routeActive,
    cameraKey,
    moveViewport,
  ]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- pan just far enough (keeping zoom) and restore focus after Show/Hide lessons, Show on map, or connected search once the camera settles on this mode/course
  useEffect(() => {
    if (
      revealConnectedCourseRequest !== null &&
      lastHandledRevealSeqRef.current !== revealConnectedCourseRequest.seq
    ) {
      pendingConnectedRevealRef.current = {
        kind: "course",
        sourceId: revealConnectedCourseRequest.sourceId,
        focusCourseControl: true,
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
      const targetRect = box.open ? box.revealRect : box;
      const currentView = toView(cameraStateRef.current.pendingTarget ?? camera.get());
      const revealed = revealLearnConnectedRect(targetRect, currentView, viewportSize, inset);
      if (revealed !== currentView) {
        const next = toViewport(revealed);
        cameraStateRef.current.hasUserCamera = true;
        cameraStateRef.current.lastAutoTarget = null;
        if (!routeActive) learnMapCameras.set(cameraKey, next);
        moveViewport(next, cameraDuration());
      }
      if (!box.open && (pending.focusClosedButton || pending.focusCourseControl)) {
        viewportRef.current
          ?.querySelector<HTMLElement>(
            `button[data-connected-course-button="${CSS.escape(box.sourceId)}"]`,
          )
          ?.focus({ preventScroll: true });
      } else if (box.open && pending.focusCourseControl) {
        viewportRef.current
          ?.querySelector<HTMLElement>(
            `button[data-connected-course-hide="${CSS.escape(box.sourceId)}"]`,
          )
          ?.focus({ preventScroll: true });
      }
      pendingConnectedRevealRef.current = null;
      return;
    }
    const entry = connectedEntriesByKey.get(pending.key);
    if (!entry) return;
    const currentView = toView(cameraStateRef.current.pendingTarget ?? camera.get());
    const revealed = revealLearnSkillTreeNode(entry, currentView, viewportSize, inset);
    if (revealed !== currentView) {
      const next = toViewport(revealed);
      cameraStateRef.current.hasUserCamera = true;
      cameraStateRef.current.lastAutoTarget = null;
      if (!routeActive) learnMapCameras.set(cameraKey, next);
      moveViewport(next, cameraDuration());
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
    camera,
    cameraStateRef,
    routeActive,
    cameraKey,
    moveViewport,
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
    const currentView = toView(cameraStateRef.current.pendingTarget ?? camera.get());
    const revealed = revealLearnSkillTreeNode(entry, currentView, { width, height }, inset);
    if (revealed === currentView) return;
    const next = toViewport(revealed);
    cameraStateRef.current.hasUserCamera = true;
    cameraStateRef.current.lastAutoTarget = null;
    if (!routeActive) learnMapCameras.set(cameraKey, next);
    moveViewport(next, cameraDuration());
  };

  const travelTo = (slug: string | null) => {
    if (slug === null) return;
    onSelectConnected?.(null);
    onSelectNode(slug);
    bringIntoView(slug);
  };

  const zoomBy = (delta: number) => {
    const { width, height } = viewportSize;
    const current = toView(cameraStateRef.current.pendingTarget ?? camera.get());
    const next = toViewport(
      zoomLearnSkillTreeView(current, current.scale + delta, {
        x: Math.max(0, width - insetRight) / 2,
        y: height / 2,
      }),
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

  const refocus = (slug = selectedSlug) => {
    const { width, height } = viewportSize;
    const size = { width, height };
    const target = refocusLearnSkillTree(layout, slug, size, inset);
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
      event.target.closest("input, textarea, [data-skill-tree-control]")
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
        refocus(slug ?? selectedSlug);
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
        if (graph && onToggleConnectedCourse) {
          const targetEl = event.target instanceof HTMLElement ? event.target : null;
          const focusedSourceId =
            targetEl?.closest<HTMLElement>("[data-course]")?.dataset.course ??
            targetEl?.closest<HTMLElement>("[data-connected-course-hide]")?.dataset
              .connectedCourseHide ??
            targetEl?.closest<HTMLElement>("[data-source-id][data-state='open']")?.dataset
              .sourceId ??
            connectedBoxes.find((box) => box.open)?.sourceId ??
            null;
          if (focusedSourceId !== null && openConnectedSet.has(focusedSourceId)) {
            event.preventDefault();
            handleToggleConnectedCourse(focusedSourceId, false, true);
            return;
          }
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

  const selectResult = (slug: string) => {
    travelTo(slug);
    setQuery("");
    viewportRef.current?.focus();
  };
  const selectConnectedResult = (sourceId: string, slug: string) => {
    const key = learnMapNodeKey(sourceId, slug);
    if (!graph) changeMode("graph");
    if (!openConnectedSet.has(sourceId)) {
      onToggleConnectedCourse?.(sourceId, true);
    }
    onSelectConnected?.({ sourceId, slug });
    pendingConnectedRevealRef.current = { kind: "lesson", key };
    setQuery("");
    viewportRef.current?.focus();
  };
  function changeMode(next: "path" | "graph") {
    setLocalMode(next);
    onModeChange?.(next);
  }
  const openSearch = () => {
    if (!graph) {
      searchRequested.current = true;
      changeMode("graph");
      return;
    }
    if (filtersRef.current) filtersRef.current.open = true;
    findRef.current?.focus();
  };
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- focus search once Graph's filters mount in their final host
  useEffect(() => {
    if (!graph || !searchRequested.current || (detailsShown && !controlsHost)) return;
    searchRequested.current = false;
    openSearch();
  }, [graph, detailsShown, controlsHost, openSearch]);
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

  const links =
    graph && selectedSlug !== null
      ? layout.edges.filter((edge) => edge.from === selectedSlug || edge.to === selectedSlug)
      : [];
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const hasMapKey = (key: string) => bySlug.has(key) || connectedEntriesByKey.has(key);
  if (hovered !== null && !hasMapKey(hovered)) setHovered(null);
  if (focused !== null && !hasMapKey(focused)) setFocused(null);
  const activeHovered = hovered !== null && hasMapKey(hovered) ? hovered : null;
  const activeFocused = focused !== null && hasMapKey(focused) ? focused : null;
  // Only a real hover or focus dims the rest; clear stale keys when a connected course unmounts.
  const probe = graph ? (activeHovered ?? activeFocused) : null;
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
    Number(filter !== "all") +
    Number(activeCluster !== null) +
    Number(needle !== "") +
    Number(lens !== "fresh");
  const useRovingCourseTab =
    graph && (connectedCourseList.length > 0 || activeConnectedLayers.length > 0);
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
      upNext: !graph && node.slug === layout.upNextSlug,
      startHere: !graph && freshCourse && node.slug === layout.upNextSlug,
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
        draggable: false,
        animatePosition: false,
        resultMark: cnode.result,
        tabIndex: useRovingCourseTab ? (cnode.slug === layerTabStopSlug ? 0 : -1) : undefined,
        entry,
        selected: id === activeConnectedKey,
        graph: true,
        neighbor: neighbors.has(id),
        spotlight: id === spotlight,
        onHover: setHovered,
        onFocusNode: setFocused,
        nodeScale: 1,
        labels,
        upNext: false,
        startHere: false,
        due: false,
        skipped: false,
        passedEarly: false,
        cluster: cnode.cluster,
        dimmed: probe !== null && id !== probe && !neighbors.has(id),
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

  const edges = [
    ...layout.edges.map((edge) => ({
      edge,
      fromKey: edge.from,
      toKey: edge.to,
      graph,
      connected: edge.from === spotlight || edge.to === spotlight,
      dimmed:
        (probe !== null && edge.from !== probe && edge.to !== probe) ||
        (activeCluster !== null &&
          (bySlug.get(edge.from)?.cluster !== activeCluster ||
            bySlug.get(edge.to)?.cluster !== activeCluster)),
      offRoute: routeActive && !edge.inRoute,
    })),
    ...activeConnectedLayers.flatMap((layer) =>
      layer.edges.map((cedge) => ({
        edge: {
          id: cedge.id,
          from: cedge.fromKey,
          to: cedge.toKey,
          points: cedge.points,
          path: cedge.path,
          relationship: cedge.relationship,
          highlighted: cedge.fromKey === spotlight || cedge.toKey === spotlight,
          highlightKind: "none" as const,
          emphasis:
            cedge.fromKey === spotlight || cedge.toKey === spotlight
              ? ("strong" as const)
              : ("faint" as const),
          walked: false,
          isSide: false,
          inRoute: true,
        },
        fromKey: cedge.fromKey,
        toKey: cedge.toKey,
        graph: true,
        connected: cedge.fromKey === spotlight || cedge.toKey === spotlight,
        crossCourse: cedge.crossCourse,
        dimmed: probe !== null && cedge.fromKey !== probe && cedge.toKey !== probe,
        offRoute: false,
      })),
    ),
    ...connectedCrossEdges.map((cedge) => {
      const strong = cedge.fromKey === spotlight || cedge.toKey === spotlight;
      return {
        edge: {
          id: cedge.id,
          from: cedge.fromKey,
          to: cedge.toKey,
          points: cedge.points,
          path: cedge.path,
          highlighted: strong,
          highlightKind: "none" as const,
          emphasis: strong ? ("strong" as const) : ("faint" as const),
          walked: false,
          isSide: false,
          inRoute: true,
        },
        fromKey: cedge.fromKey,
        toKey: cedge.toKey,
        ...(cedge.fromPoint ? { fromPoint: cedge.fromPoint } : {}),
        graph: true,
        connected: strong,
        crossCourse: true,
        dimmed: probe !== null && !strong,
        offRoute: false,
      };
    }),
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
  const summaryClassName = "flex list-none [&::-webkit-details-marker]:hidden";
  const graphControls = graph ? (
    <>
      <details className="group/settings px-2 pt-2 pb-2.5">
        <ThreadDetailsControl render={<summary />} className={summaryClassName}>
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
                onValueChange={(v) => updateGraphView({ ...graphView, labels: v ?? "auto" })}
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
          {(
            [
              ["nodeScale", gt`Node size`],
              ["spacing", gt`Spacing`],
              ["attraction", gt`Attraction`],
              ["repulsion", gt`Repulsion`],
            ] as const
          ).map(([key, label]) => {
            const value =
              key === "nodeScale"
                ? nodeScale
                : geometryDraft?.key === key
                  ? geometryDraft.value
                  : graphSettings[key];
            const min = key === "nodeScale" ? 0.75 : 0.5;
            const max = key === "nodeScale" ? 1.25 : 2;
            const ratio = (value - min) / (max - min);
            const percent = `${Math.round(value * 100)}%`;
            const sliderStyle = {
              "--settings-slider-progress": `${ratio * 100}%`,
              "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
            } as CSSProperties;
            return (
              <label
                key={key}
                className="grid grid-cols-[1fr_auto] items-center gap-x-2 text-foreground"
              >
                {label}
                <span className="text-muted-foreground tabular-nums">{percent}</span>
                <input
                  type="range"
                  className="settings-slider col-span-2 w-full"
                  style={sliderStyle}
                  aria-label={label}
                  aria-valuetext={percent}
                  min={min}
                  max={max}
                  step={0.05}
                  value={value}
                  onChange={(event) => {
                    const next = event.currentTarget.valueAsNumber;
                    if (key === "nodeScale") resolveCollisions(next);
                    else setGeometryDraft({ key, value: next });
                  }}
                  onPointerUp={commitGeometryDraft}
                  onKeyUp={commitGeometryDraft}
                  onBlur={commitGeometryDraft}
                />
              </label>
            );
          })}
          {canResetGraph ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setGeometryDraft(null);
                relayoutGraph(DEFAULT_GRAPH_VIEW);
              }}
            >
              <T>Reset graph settings</T>
            </Button>
          ) : null}
        </div>
      </details>
      {links.length > 0 ? (
        <details
          className="group/links px-2 pt-2 pb-2.5"
          open={Boolean(controlsHost) && links.length <= 2}
        >
          <ThreadDetailsControl render={<summary />} className={summaryClassName}>
            <NetworkIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Connections</T>
            </span>
            <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
              {links.length}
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
            {links.map((edge) => {
              const outgoing = edge.from === selectedSlug;
              const slug = outgoing ? edge.to : edge.from;
              return (
                <button
                  type="button"
                  key={edge.id}
                  className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-start text-xs hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => {
                    travelTo(slug);
                    viewportRef.current?.focus();
                  }}
                >
                  <span className="text-2xs text-muted-foreground">
                    {relationshipLabel(edge.relationship, outgoing)}
                  </span>
                  <span className="line-clamp-2 wrap-anywhere">{bySlug.get(slug)?.title}</span>
                </button>
              );
            })}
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
        onClick={() => zoomBy(-ZOOM_STEP)}
      >
        <MinusIcon />
      </Button>
      <ZoomReadout camera={camera} />
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Zoom in`}
        onClick={() => zoomBy(ZOOM_STEP)}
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
        <details ref={filtersRef} className="group/filters px-2 pt-2 pb-2.5">
          <ThreadDetailsControl render={<summary />} className={summaryClassName}>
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
            <div
              onFocus={() => setSearchFocused(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setSearchFocused(false);
              }}
            >
              <Input
                ref={findRef}
                size="sm"
                type="search"
                data-testid="learn-skill-tree-find"
                aria-label={gt`Find a step`}
                placeholder={gt`Find a step  /`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const match = visible[0];
                    if (match) {
                      selectResult(match.node.slug);
                    } else if (connectedSearchMatches[0]) {
                      selectConnectedResult(
                        connectedSearchMatches[0].sourceId,
                        connectedSearchMatches[0].slug,
                      );
                    }
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setQuery("");
                    viewportRef.current?.focus();
                  }
                }}
              />
              {searchFocused ? (
                <nav
                  aria-label={gt`Course steps`}
                  className="max-h-40 overflow-y-auto"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  <ol className="divide-y divide-border">
                    {visible.map(({ node, routeStep, done }) => {
                      const cluster = findLearnCluster(tree, node.cluster);
                      const readiness = learnReadinessLabel(node, gt);
                      const unavailable = isLearnStepUnavailable(node);
                      return (
                        <li key={node.slug}>
                          <button
                            type="button"
                            aria-current={selectedSlug === node.slug ? "step" : undefined}
                            className="flex w-full flex-wrap items-center gap-1.5 rounded-md p-1.5 text-start text-xs hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-current:bg-control-selected"
                            onClick={() => {
                              if (unavailable) selectResult(node.slug);
                              else onOpenNode(node.slug);
                            }}
                          >
                            {routeStep ? (
                              <span className="text-xs tabular-nums">{routeStep}</span>
                            ) : null}
                            <span className="min-w-0 flex-1 wrap-anywhere">
                              {cluster ? (
                                <span
                                  className={cn(
                                    "block text-xs",
                                    LEARN_CLUSTER_TONES[cluster.color].rim,
                                  )}
                                >
                                  {cluster.title}
                                </span>
                              ) : null}
                              {node.title}
                            </span>
                            {readiness ? (
                              <span className={cn("text-xs", unavailable && "font-semibold")}>
                                {readiness}
                              </span>
                            ) : null}
                            <span className="text-xs text-muted-foreground">
                              {node.status === "owned"
                                ? gt`Mastered`
                                : node.status === "verified" || node.status === "assisted"
                                  ? gt`Assisted`
                                  : node.status === "locked"
                                    ? gt`Locked`
                                    : done
                                      ? gt`Read`
                                      : node.status === "stub"
                                        ? gt`Reading`
                                        : gt`Active`}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                    {connectedSearchMatches.map((match) => (
                      <li key={learnMapNodeKey(match.sourceId, match.slug)}>
                        <button
                          type="button"
                          className="flex w-full flex-wrap items-center gap-1.5 rounded-md p-1.5 text-start text-xs hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          onClick={() => selectConnectedResult(match.sourceId, match.slug)}
                        >
                          <span className="min-w-0 flex-1 wrap-anywhere">
                            <span className="block text-xs text-muted-foreground">
                              {match.courseTitle}
                            </span>
                            {match.title}
                          </span>
                          {match.resultMark !== undefined ? (
                            <span className="text-xs text-muted-foreground">
                              {match.resultMark === "alone"
                                ? gt`Passed alone`
                                : match.resultMark === "helped"
                                  ? gt`Passed with help`
                                  : match.resultMark === "unknown"
                                    ? gt`Results unavailable`
                                    : gt`No result yet`}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ol>
                </nav>
              ) : null}
            </div>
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
                  setQuery("");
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
            animateNodes={graph}
            animationScopeKey={`${courseKey}:${mode}`}
            onReveal={bringIntoView}
            onMenu={showMapMenu}
            camera={camera}
            size={viewportSize}
            onDropNode={(id, position) => {
              if (!bySlug.has(id)) return;
              camera.cancel();
              handleMove(camera.get());
              resolveCollisions(nodeScale, { id, position });
            }}
            nodes={tokens}
            edges={edges}
            frames={connectedFrames}
            worldOverlay={
              graph && connectedBoxes.length > 0 ? (
                <LearnConnectedCourseNodes
                  camera={camera}
                  boxes={connectedBoxes}
                  updatingSourceIds={updatingConnectedSourceIds}
                  onToggleOpen={(sourceId, open) => handleToggleConnectedCourse(sourceId, open)}
                  onGoToCourse={
                    onGoToConnectedCourse
                      ? (box) => {
                          const course = connectedCourseById.get(box.sourceId);
                          if (course) onGoToConnectedCourse(course);
                        }
                      : undefined
                  }
                  onUpdateCourse={
                    onUpdateConnectedCourse
                      ? (box) =>
                          onUpdateConnectedCourse({ sourceId: box.sourceId, title: box.title })
                      : undefined
                  }
                  onRemoveCourse={
                    onRemoveConnectedCourse
                      ? (box) =>
                          onRemoveConnectedCourse({ sourceId: box.sourceId, title: box.title })
                      : undefined
                  }
                />
              ) : undefined
            }
            routeActive={routeActive}
            onMove={handleMove}
          />
        </div>
        {!searchFocused && connectedCourseList.length > 0 ? (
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
                              onClick={() => selectConnectedResult(course.sourceId, lesson.slug)}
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
