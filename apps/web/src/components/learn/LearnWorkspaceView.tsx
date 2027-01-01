import * as Schema from "effect/Schema";

import { LearnCitationOpenContext, type OpenLearnCitation } from "./LearnCitationLink";
import {
  findLearnCitedNote,
  isLearnNoteInLesson,
  openLearnSourceCitation,
} from "./learnCitation.logic";
import { useIsLearnPlaceLeft } from "./useIsLearnPlaceLeft";
import { LearnSources } from "./LearnSourceLink";
import {
  type CourseMaterials,
  type CourseSourceReviewBridge,
  useLearnCourseMaterials,
} from "./useLearnCourseMaterials";
import { LearnMaterialDialogs } from "./LearnCourseMaterials";
import { LearnFreshnessBanner, LearnFreshnessDialog } from "./LearnFreshness";
import { useLearnFreshness } from "./useLearnFreshness";
import { LearnSourceConflictsDialog } from "./LearnSourceConflictsDialog";
import { buildConflictTutorPrompt, isConflictInLesson } from "./learnSourceConflict.logic";
import { useLearnSourceConflicts } from "./useLearnSourceConflicts";
import {
  LearnConnectCourseButton,
  LearnConnectedCoursesControl,
} from "./LearnConnectedCoursesControl";
import { type LearnLessonRef, learnLessonRef } from "@heurel/client-runtime/state/learn";
import {
  activeLearnSavedRoute,
  learnFollowedRouteSlugs,
  learnRouteGoalOf,
} from "./LearnSavedRoutes";
import { LearnPreflightBanner, LearnReflection, learnEvidenceActions } from "./LearnReflection";
import { LearnPretestDialog, LearnUnlockCheck } from "./LearnPretestDialog";
import type { LearnActivityTarget } from "./LearnCourseGeneration";
import { useLearnCourseWriting } from "./LearnStagedBuildBar";

import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import type { LearnView } from "./learnRouteSearch";
import { refreshLearnLibrary } from "./useLearnLibrary";
import { useLearnUnsavedAnswers } from "./useLearnUnsavedAnswers";
import { LearnResultsNotices } from "./LearnResultsNotices";
import { useLearnResultsReload } from "./useLearnResultsReload";
import { useLearnLibraryPermissions, useLearnLibraryRpcClient } from "~/rpc/learn";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@heurel/client-runtime/environment";
import { AuthPreviewOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import type {
  LearnConnectedCourse,
  LearnFsrsRating,
  LearnJournalProposal,
  LearnLibraryCourse,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnPatchOp,
  LearnPatchRecord,
  LearnRecordLessonCheckInput,
  LearnSelectionAnchor,
  LearnSubmitPretestResult,
  LearnRouteChange,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  learnContinueSlug,
  resolveLearnRecommendedGoal,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  unmetLearnPrerequisites,
  skippedLearnSlugs,
} from "@heurel/shared/learnTree";
import { buildLearnContextRecord } from "@heurel/shared/learnContext";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  GraduationCapIcon,
  LibraryIcon,
  LightbulbIcon,
  NetworkIcon,
  NotebookTextIcon,
  PanelBottomIcon,
  PanelRightIcon,
  PlusIcon,
  RefreshCwIcon,
  RouteIcon,
  SquareMenuIcon,
} from "lucide-react";
import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ChatTerminalDrawers } from "~/components/chat/ChatTerminalDrawers";
import { WorkspaceTitlebarControls } from "~/components/chat/PanelLayoutControls";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { RightPanelSheet } from "~/components/RightPanelSheet";
import { WorkspaceBreadcrumbItem, WorkspaceBreadcrumbText } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { Toggle } from "~/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useMediaQuery } from "~/hooks/useMediaQuery";

import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { isTerminalToggleShortcut, shortcutLabelForCommand } from "~/keybindings";
import { useLearnStudioStore } from "~/learnStudioStore";
import { canSnapWindow } from "~/lib/browserCapabilities";
import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  useDesktopLearnOverlayState,
} from "~/lib/desktopLearnOverlay";
import { isEditableFocused } from "~/lib/editableFocus";
import { observeResize } from "~/lib/observeResize";
import { getTerminalFocusOwner } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { useQuietThreadShell, useServerConfigs } from "~/state/entities";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { type LearnCallResult, useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";

import { CourseDetailsCard, type SelectedConnectedLessonDetails } from "./CourseDetailsCard";
import {
  clearLearnConnectedRestore,
  peekLearnConnectedRestore,
  readLearnConnectedReturn,
  resolveConnectedLessonResultMark,
  resolveLearnBuildsOn,
  saveLearnConnectedReturn,
  triggerLearnConnectedReturn,
  type LearnConnectedBuildsOnLink,
} from "./learnConnectedCourses.logic";
import { useLearnConnectedCourses } from "./useLearnConnectedCourses";
import { resolveLearnDepthPresentation } from "./learnDepth.logic";
import { useSyncHandsOnTutorThread } from "./useSyncHandsOnTutorThread";
import {
  canCheckLearnNode,
  hasLearnServerCheck,
  isLearnObservationCheck,
  hasLearnVisualPredicates,
  ungradedCheck,
  isLearnNativeAppExercise,
  isLearnNodeHandsOnEligible,
  isLearnTwinRepReady,
  resolveHandsOnTargetLockInput,
} from "./learnHandsOn.logic";
import { findLearnCluster, findLearnPracticeNode } from "./learnNodeMeta";
import { tryLearnObservationVerify } from "./learnObservationCheck";
import { LearnLessonTools } from "./LearnLessonTools";
import { LearnLessonReader } from "./LearnLessonReader";
import { celebrateLearnCheck } from "./learnRewards";
import { LearnLibraryCrumb } from "./LearnLibraryCrumb";
import { LearnBreadcrumbButton, LearnBreadcrumbSeparator, LearnHeading } from "./LearnPageHeader";
import type { LearnQuizResult } from "./LearnQuizCanvas";
import {
  clearLearnQuickHelp,
  clearQuickHelpOnNodeChange,
  LearnQuickHelpContext,
  useLearnQuickHelp,
} from "./learnQuickHelpStore";
import { matchLearnShortcut, useLearnShortcutOverrides } from "./learnShortcuts";
import { LearnEnrichCourse, useLearnEnrichRun } from "./LearnEnrichCourse";
import { LearnFailureHelp, learnFailureOffer } from "./LearnFailureHelp";
import { LearnFinalProjectBanner } from "./LearnFinalProjectBanner";
import { LearnSuggestionsBanner } from "./LearnSuggestionsBanner";
import { LearnSkillTreeCanvas } from "./LearnSkillTreeCanvas";
import {
  diffLearnUnlocks,
  isLearnStepUnavailable,
  learnCourseLocationKey,
  learnMapNodeKey,
  learnStepNeedsRepair,
  type LearnConnectedLessonSelection,
} from "./learnSkillTree.logic";
import {
  buildLearnTreeDisplayRows,
  isLiveLearnDraftTab,
  liveLearnFiles,
  isSameLearnWorkspaceRoot,
  type LearnThreadTab,
  pickInitialLearnNodeSlug,
  resolveLearnThreadTabs,
} from "./learnPane.logic";
import { keepLearnTree, readKeptLearnTree } from "./learnKeptTrees";
import {
  buildAskTutorQuizMissPrompt,
  buildAskTutorSelectionPrompt,
  buildContinueMarginNotePrompt,
  learnPassageTitle,
  buildRewriteSelectionPrompt,
  buildDifferentExplanationPrompt,
  buildExplainNodePrompt,
  LEARN_SNAP_PROMPTS,
} from "./learnTutor.logic";
import { LearnHandsOnPreview } from "./notch/LearnHandsOnPreview";
import { captureLearnWindowSnapForCheck } from "./learnWindowSnap";
import { useLearnTerminal } from "./useLearnTerminal";
import { useLearnProfilePrompt } from "./useLearnProfilePrompt";
import { LEARN_NOTEBOOK_START, LearnNotebookView } from "./LearnNotebookView";
import { useLearnNotebook } from "./useLearnNotebook";
import { type LearnNoteTarget, useLearnNotes } from "./useLearnNotes";
import { useLearnSimplifications } from "./useLearnSimplifications";
import { readTutorExplicitModelSelection, useLearnTutor } from "./useLearnTutor";
import { useLearnVersionDriftDeltaPack } from "./useLearnVersionDriftDeltaPack";

// The threads sidebar embeds the full chat, which loads only when the sidebar opens.
const LearnCreationActivity = lazy(() =>
  import("./LearnCourseGeneration").then((module) => ({ default: module.LearnCreationActivity })),
);

const LearnThreadsSidebar = lazy(() =>
  import("./LearnThreadsSidebar").then((module) => ({ default: module.LearnThreadsSidebar })),
);

const THREADS_PANEL_WIDTH_STORAGE_KEY = "heurel:learn-threads-panel-width";
const THREADS_PANEL_DEFAULT_WIDTH = 480;
const THREADS_PANEL_MAX_WIDTH = 600;
const THREADS_PANEL_MAX_WIDTH_FRACTION = 0.5;
const THREADS_PANEL_MIN_SIBLING_WIDTH = 560;
const DETAILS_WIDTH = 288;
const DETAILS_GAP = 12;
const DETAILS_INSET = DETAILS_WIDTH + DETAILS_GAP * 2;

function nodeDocumentKey(courseId: string, slug: string) {
  return `${courseId}\u0000${slug}`;
}

const LearnExerciseEditor = lazy(() =>
  import("./LearnExerciseEditor").then((module) => ({ default: module.LearnExerciseEditor })),
);
const LearnPracticeTab = lazy(() =>
  import("./LearnPracticeTab").then((module) => ({ default: module.LearnPracticeTab })),
);
export interface LearnWorkspaceViewProps {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly projectId: ProjectId | null;
  readonly courseId: string | undefined;
  readonly nodeSlug: string | undefined;
  readonly onNodeChange: (slug: string, view?: LearnView) => void;
  readonly view?: LearnView;
  readonly onViewChange?: (view: LearnView) => void;
  /** Under Settings or Usage: stays mounted, with its shortcuts and palette actions released. */
  readonly background?: boolean;
}

/** Heurel's main view: the skill tree or a lesson, with the work itself done hands-on. */
export function LearnWorkspaceView({
  environmentId,
  workspaceRoot,
  projectId,
  courseId,
  nodeSlug,
  onNodeChange,
  view,
  onViewChange,
  background = false,
}: LearnWorkspaceViewProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const client = useLearnRpcClient(environmentId);
  const permissions = useLearnPermissions(environmentId);
  const overlay = useDesktopLearnOverlayState();
  const loadedCourseId = useLearnStudioStore((state) =>
    state.environmentId === environmentId &&
    isSameLearnWorkspaceRoot(state.workspaceRoot, workspaceRoot)
      ? state.courseId
      : undefined,
  );
  const [tree, setTree] = useState<LearnTreeSnapshot | null>(null);
  const library = useLearnLibraryRpcClient(environmentId);
  const { canRecordCourseOpened, canEnsureDraft, canChangeMaterial, canUpdateConnectedCourse } =
    useLearnLibraryPermissions(environmentId);
  const [courseMissing, setCourseMissing] = useState(false);
  const tutor = useLearnTutor({
    ...(courseMissing ? {} : { tree }),
    environmentId,
    projectId,
    workspaceRoot,
    courseId: courseId ?? loadedCourseId,
  });
  useSyncHandsOnTutorThread({
    environmentId,
    workspaceRoot,
    threadId: tutor.activeTutorThreadId,
  });
  const terminal = useLearnTerminal({
    environmentId,
    tutor,
    onTutorUnavailable: () => useLearnStudioStore.getState().setTutorOpen(true),
  });
  const showTerminalToggle = environmentId !== null && projectId !== null;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const terminalShortcutLabel = shortcutLabelForCommand(keybindings, "terminal.toggle");

  const depth = useLearnStudioStore((state) => state.depth);
  const filter = useLearnStudioStore((state) => state.selectedFilter);

  const [initialRestore] = useState(() => peekLearnConnectedRestore(environmentId, workspaceRoot));
  const [initialRestoreWorkspaceRoot] = useState(workspaceRoot);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- clear the one-shot Back-to restore entry only after commit so StrictMode double-initializations never drop it
  useEffect(() => {
    if (initialRestore !== null) {
      clearLearnConnectedRestore(environmentId, workspaceRoot, initialRestore);
    }
  }, [environmentId, workspaceRoot, initialRestore]);
  const [mapFooter, setMapFooter] = useState<HTMLDivElement | null>(null);
  const [mapControls, setMapControls] = useState<HTMLDivElement | null>(null);
  const [graphControls, setGraphControls] = useState<HTMLDivElement | null>(null);
  const [mapMode, setMapMode] = useState<"path" | "graph">(initialRestore?.mapMode ?? "path");
  const [graphSelected, setGraphSelected] = useState(Boolean(initialRestore?.selectedSlug));
  const [connectedStatusNotice, setConnectedStatusNotice] = useState<{
    readonly text: string;
    readonly tone: "status" | "error";
  } | null>(null);
  const [updatingConnectedSourceIds, setUpdatingConnectedSourceIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [connectingCourse, setConnectingCourse] = useState(false);
  const [removingConnectedCourse, setRemovingConnectedCourse] = useState<{
    readonly open: boolean;
    readonly sourceId: string;
    readonly title: string;
  } | null>(null);
  const activeCourseUidRef = useRef<string | null>(null);
  const [connectedRevealRequest, setConnectedRevealRequest] = useState<{
    readonly seq: number;
    readonly sourceId: string;
  } | null>(null);
  const detailsOpen = useLearnStudioStore((state) => state.detailsOpen);
  const openFiles = useLearnStudioStore((state) => state.files);
  const openFile = useLearnStudioStore((state) => state.openFile);
  const shownFile = useLearnStudioStore((state) => state.shownFile);
  const [crowded, setCrowded] = useState(false);
  // The floating card changes the reader's inset but never the stage width.
  const observeStage = (stage: HTMLDivElement | null) => {
    if (!stage) return;
    let previous: boolean | undefined;
    return observeResize(stage, ([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.width < THREADS_PANEL_MIN_SIBLING_WIDTH + DETAILS_INSET;
      if (next === previous) return;
      previous = next;
      setCrowded(next);
    });
  };
  const [detailsPopupOpen, setDetailsPopupOpen] = useState(false);
  const detailsToggleRef = useRef<HTMLButtonElement>(null);
  const storedLessonOpen = useLearnStudioStore((state) => state.lessonOpen);
  const lessonOpen = view === undefined ? storedLessonOpen : view === "lesson";
  const [notebookPlace, setNotebookPlace] = useState(LEARN_NOTEBOOK_START);
  // In memory only, so that loading the page again does not jump again.
  const [noteTarget, setNoteTarget] = useState<
    (LearnNoteTarget & { readonly slug: string }) | null
  >(null);
  const mode = useLearnStudioStore((state) => state.studioMode);
  const [editorSlug, setEditorSlug] = useState<string | null>(null);
  const [practiceTab, setPracticeTab] = useState<{
    readonly courseId: string;
    readonly url: string;
  } | null>(null);
  const serverConfigs = useServerConfigs();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const environmentCapabilities =
    environmentId === null ? undefined : serverConfigs.get(environmentId)?.environment.capabilities;
  const canOpenPracticeTab =
    environmentId !== null &&
    canOperatePreview &&
    environmentCapabilities?.learnPracticeTab === true &&
    ((isElectron && environmentId === primaryEnvironmentId) ||
      environmentCapabilities.serverBrowser === true);
  const activeTutorRef =
    environmentId !== null && tutor.activeTutorThreadId !== null
      ? scopeThreadRef(environmentId, tutor.activeTutorThreadId)
      : null;
  const activeTutorModelSelection = useQuietThreadShell(activeTutorRef)?.modelSelection;
  const practiceTutorModelSelection =
    activeTutorModelSelection ??
    (environmentId !== null && projectId !== null
      ? readTutorExplicitModelSelection(environmentId, projectId)
      : undefined);
  const practiceTutorModelLabel = (() => {
    if (practiceTutorModelSelection === undefined) return undefined;
    const providers =
      environmentId === null ? [] : (providersByEnvironment.get(environmentId) ?? []);
    const provider = providers.find(
      (candidate) => candidate.instanceId === practiceTutorModelSelection.instanceId,
    );
    const model = provider?.models.find(
      (candidate) => candidate.slug === practiceTutorModelSelection.model,
    );
    const providerLabel = provider?.displayName ?? practiceTutorModelSelection.instanceId;
    const modelLabel = model?.name ?? practiceTutorModelSelection.model;
    return `${providerLabel} (${modelLabel})`;
  })();
  const canShowPracticeTutor =
    environmentCapabilities?.learnPracticeSnapshot === true &&
    permissions.canReviewPracticeSnapshot &&
    practiceTutorModelSelection !== undefined;
  const [hintPending, setHintPending] = useState(false);
  // The same gate as every other New course control, and as course planning itself.
  const canStartCourse = tutor.canStartTutorElsewhere && canEnsureDraft;
  const threadsView = useLearnStudioStore((state) => state.threadsView);
  const handsOnPreviewOpen = useLearnStudioStore((state) => state.handsOnPreviewOpen);
  const tutorOpen = useLearnStudioStore((state) => state.tutorOpen);
  // The store outlives a project switch, so its selection counts only for this course.
  const storeActiveSlug = useLearnStudioStore((state) =>
    state.environmentId === environmentId &&
    isSameLearnWorkspaceRoot(state.workspaceRoot, workspaceRoot) &&
    (courseId === undefined || state.courseId === undefined || state.courseId === courseId)
      ? state.activeSlug
      : null,
  );
  const [connectedSelection, setConnectedSelection] =
    useState<LearnConnectedLessonSelection | null>(initialRestore?.selectedConnected ?? null);
  const connected = useLearnConnectedCourses({
    environmentId,
    courseUid: tree?.courseUid,
    initialHiddenSourceIds: initialRestore?.hiddenSourceIds,
    onCourseRemoved: (removed) => {
      const hadSelectedCourse = connectedSelection?.sourceId === removed.sourceId;
      setConnectedSelection((current) => (current?.sourceId === removed.sourceId ? null : current));
      setConnectedStatusNotice({
        text: gt`${{ course: removed.title }} was removed.`,
        tone: "status",
      });
      if (background || lessonOpen || !workspaceLayoutElement) return;
      const active = workspaceLayoutElement.ownerDocument.activeElement;
      const escapedId = CSS.escape(removed.sourceId);
      const focusInRemovedCourse =
        active instanceof Element &&
        workspaceLayoutElement.contains(active) &&
        active.closest(
          `[data-source-id="${escapedId}"], [data-course="${escapedId}"], [data-connected-course-button="${escapedId}"], [data-connected-course-hide="${escapedId}"]`,
        ) !== null;
      if ((hadSelectedCourse || focusInRemovedCourse) && !isEditableFocused(active)) {
        (
          workspaceLayoutElement.querySelector<HTMLElement>(
            '[data-testid="learn-connected-courses-trigger"]',
          ) ??
          workspaceLayoutElement.querySelector<HTMLElement>(
            '[data-testid="learn-skill-tree-viewport"]',
          )
        )?.focus({ preventScroll: true });
      }
    },
  });
  const returnTarget = connected.enabled
    ? readLearnConnectedReturn(environmentId, workspaceRoot)
    : null;
  const routeGoalSlug = useLearnStudioStore((state) => state.activeRouteGoalSlug);
  // Follow a goal chosen on another surface when the map is already mounted.
  const [prevRouteGoalSlug, setPrevRouteGoalSlug] = useState(routeGoalSlug);
  if (routeGoalSlug !== prevRouteGoalSlug) {
    setPrevRouteGoalSlug(routeGoalSlug);
    if (routeGoalSlug !== null) {
      setMapMode("path");
      setConnectedSelection(null);
    }
  }
  const shouldUseRightPanelSheet = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const isNarrowViewport = shouldUseRightPanelSheet;
  const narrowDetailsOpen = useLearnStudioStore((state) => state.sheet === "details");
  const setNarrowDetailsOpen = (open: boolean) =>
    useLearnStudioStore.getState().setSheet(open ? "details" : null);
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const [workspaceLayoutElement, setWorkspaceLayoutElement] = useState<HTMLDivElement | null>(null);
  const [maximizeRequested, setMaximizeRequested] = useState(false);
  const [activityTarget, setActivityTarget] = useState<LearnActivityTarget | null>(null);
  const activityOpenerRef = useRef<HTMLElement | null>(null);
  const activityOpenedFromWritingRef = useRef(false);
  const wasActivityOpenRef = useRef(false);

  const folderLocationKey = learnCourseLocationKey(
    environmentId,
    workspaceRoot ?? tree?.workspaceRoot,
    undefined,
  );
  const courseLocationKey = learnCourseLocationKey(
    environmentId,
    workspaceRoot ?? tree?.workspaceRoot,
    tree?.courseId,
  );
  const [prevPlannedRequestKey, setPrevPlannedRequestKey] = useState<string | null>(null);
  const [suppressedPlannedKey, setSuppressedPlannedKey] = useState<string | null>(null);
  const [pretestOpen, setPretestOpen] = useState(false);
  const [dismissingPretestKey, setDismissingPretestKey] = useState<string | null>(null);
  const [finalProjectBusyKey, setFinalProjectBusyKey] = useState<string | null>(null);
  const finalProjectBusy = finalProjectBusyKey === (tree?.resultsKey ?? "");
  const [finalProjectNotNow, setFinalProjectNotNow] = useLocalStorage(
    `learn.final-project.${tree?.courseUid ?? tree?.courseId ?? ""}.not-now`,
    false,
    Schema.Boolean,
  );
  const dismissingPretest = dismissingPretestKey === (tree?.resultsKey ?? "");
  const [prevFolderLocationKey, setPrevFolderLocationKey] = useState(folderLocationKey);
  const [prevLoadedCourseId, setPrevLoadedCourseId] = useState<string | null>(
    tree?.courseId ?? courseId ?? null,
  );
  const loadedCourseKey = tree?.courseId ?? courseId ?? null;
  if (
    folderLocationKey !== prevFolderLocationKey ||
    (prevLoadedCourseId !== null &&
      loadedCourseKey !== null &&
      loadedCourseKey !== prevLoadedCourseId)
  ) {
    setPrevFolderLocationKey(folderLocationKey);
    setPrevLoadedCourseId(loadedCourseKey);
    setGraphSelected(false);
    setConnectedSelection(null);
    setSuppressedPlannedKey(null);
    setActivityTarget(null);
    setConnectedStatusNotice(null);
    setRemovingConnectedCourse(null);
    setConnectedRevealRequest(null);
    setUpdatingConnectedSourceIds(new Set());
    setConnectingCourse(false);
    setPretestOpen(false);
    setDismissingPretestKey(null);
    setFinalProjectBusyKey(null);
  } else if (prevLoadedCourseId === null && loadedCourseKey !== null) {
    setPrevLoadedCourseId(loadedCourseKey);
  }
  const [prevNodeSlug, setPrevNodeSlug] = useState(nodeSlug);
  if (nodeSlug !== prevNodeSlug) {
    setPrevNodeSlug(nodeSlug);
    if (nodeSlug !== undefined) {
      setGraphSelected(true);
      setConnectedSelection(null);
    }
  }
  // A guided path can share a goal with a saved route but have different steps, even before the save lands.
  const [leftSavedRouteId, setLeftSavedRouteId] = useState<string | null>(null);
  const savedRoute = activeLearnSavedRoute(tree);
  const followedSavedRoute =
    savedRoute &&
    savedRoute.id !== leftSavedRouteId &&
    (savedRoute.goalSlug ?? null) === routeGoalSlug
      ? savedRoute
      : null;
  const followedRouteSlugs =
    tree === null
      ? []
      : learnFollowedRouteSlugs(followedSavedRoute ? tree : { nodes: tree.nodes }, routeGoalSlug);
  // A route the learner chose goes on after an early final project; the recommended one ends with it.
  const routeChosen =
    followedSavedRoute !== null ||
    (tree !== null &&
      routeGoalSlug !== null &&
      routeGoalSlug !== resolveLearnRecommendedGoal(tree.nodes, tree.recommendedGoal));
  const [loadingTree, setLoadingTree] = useState(false);
  const [nodeDocs, setNodeDocs] = useState<Readonly<Record<string, LearnNodeDocument>>>({});
  const [error, setError] = useState<string | null>(null);
  const unsaved = useLearnUnsavedAnswers(environmentId, workspaceRoot, setError);
  const [busyId, setBusyId] = useState<string | null>(null);
  const whileBusy =
    <Input, A>(id: string, request: (input: Input) => Promise<A>) =>
    async (input: Input) => {
      setBusyId(id);
      const result = await request(input);
      setBusyId(null);
      return result;
    };
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [busyPatchId, setBusyPatchId] = useState<string | null>(null);
  const [startingTwinRep, setStartingTwinRep] = useState(false);
  // What the latest pass opened, and from which node; `shownOnMap` once the map has played it.
  const [lastUnlock, setLastUnlock] = useState<{
    readonly courseId: string;
    readonly fromSlug: string;
    readonly slugs: ReadonlyArray<string>;
    readonly shownOnMap: boolean;
  } | null>(null);
  // The node the learner just left for the map (or was directed to), which the map centers on once.
  const [mapArrival, setMapArrival] = useState<{
    readonly slug: string;
    readonly unlocked: ReadonlyArray<string>;
    readonly forceFocus?: boolean | undefined;
  } | null>(null);
  const treeSeq = useRef(0);
  const nodeSeq = useRef(0);
  // Keep a request from the sidebar until the target quiz mounts.
  const [quizOpenRequest, setQuizOpenRequest] = useState<{
    readonly courseId: string;
    readonly nodeSlug: string;
    readonly ranAt?: string | undefined;
    readonly seq: number;
  } | null>(null);
  const quizOpenSeq = useRef(0);

  const preferredSlug = nodeSlug ?? storeActiveSlug;

  const recommendedGoal =
    tree && followedRouteSlugs.length === 0
      ? resolveLearnRecommendedGoal(tree.nodes, tree.recommendedGoal)
      : null;
  const mapSteps =
    tree && recommendedGoal
      ? buildLearnRouteSlugs(tree.nodes, recommendedGoal)
      : followedRouteSlugs;
  const requestedNode =
    tree !== null && nodeSlug !== undefined
      ? (tree.nodes.find((node) => node.slug === nodeSlug) ?? null)
      : null;
  const requestedPlanned =
    requestedNode !== null && isLearnStepUnavailable(requestedNode) ? requestedNode : null;
  const plannedRequestKey =
    requestedPlanned !== null ? `${courseLocationKey}\u0000${requestedPlanned.slug}` : null;
  if (plannedRequestKey !== prevPlannedRequestKey) {
    setPrevPlannedRequestKey(plannedRequestKey);
    if (plannedRequestKey !== null && plannedRequestKey === suppressedPlannedKey) {
      setSuppressedPlannedKey(null);
    } else if (requestedPlanned !== null && plannedRequestKey !== null) {
      if (suppressedPlannedKey !== null) setSuppressedPlannedKey(null);
      if (!mapSteps.includes(requestedPlanned.slug) && mapMode !== "graph") {
        setMapMode("graph");
      }
      setGraphSelected(true);
      setConnectedSelection(null);
      setMapArrival({ slug: requestedPlanned.slug, unlocked: [], forceFocus: true });
    }
  }
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- redirect an unwritten lesson URL back to the map
  useEffect(() => {
    if (requestedPlanned === null || !lessonOpen) return;
    useLearnStudioStore.getState().setLessonOpen(false);
    onViewChange?.("map");
  }, [requestedPlanned, lessonOpen, onViewChange]);

  const initialSlug = tree ? pickInitialLearnNodeSlug(tree, preferredSlug) : preferredSlug;
  const activeSlug =
    !lessonOpen && mapMode === "graph" && !graphSelected
      ? null
      : !lessonOpen &&
          mapMode === "path" &&
          tree &&
          mapSteps.length &&
          (!initialSlug || !mapSteps.includes(initialSlug))
        ? (learnContinueSlug({ nodes: tree.nodes }, { routeSlugs: mapSteps }) ?? mapSteps[0]!)
        : initialSlug;
  const selected = tree?.nodes.find((node) => node.slug === activeSlug) ?? null;
  const selectedSlug = selected?.slug ?? null;
  // Leaving the requested node any way (map, pager, URL) drops the request, so returning later
  // starts on the quiz rather than reopening that attempt.
  const [prevSelectedSlug, setPrevSelectedSlug] = useState(selectedSlug);
  if (selectedSlug !== prevSelectedSlug) {
    setPrevSelectedSlug(selectedSlug);
    if (quizOpenRequest !== null && quizOpenRequest.nodeSlug !== selectedSlug) {
      setQuizOpenRequest(null);
    }
  }
  const shownDepth = depth ?? tree?.depth ?? "standard";
  const depthPresentation = resolveLearnDepthPresentation(shownDepth);
  const tutorEnabled = tutor.canUseTutor;
  const needsOnboarding = workspaceRoot === null || projectId === null;
  const cachedDoc =
    activeSlug && tree ? (nodeDocs[nodeDocumentKey(tree.courseId, activeSlug)] ?? null) : null;
  const selectedLocked = selected?.status === "locked";
  const nodeDoc = selectedLocked && cachedDoc?.status !== "locked" ? null : cachedDoc;
  const activePracticeLessonKey =
    nodeDoc === null
      ? ""
      : `${nodeDoc.courseId}:${nodeDoc.lessonId ?? nodeDoc.slug}:${nodeDoc.resultsKey ?? ""}`;
  const activePracticeContextRef = useRef<{
    readonly mounted: boolean;
    readonly environmentId: EnvironmentId | null;
    readonly workspaceRoot: string | null;
    readonly courseId: string | null;
    readonly resultsKey: string | undefined;
    readonly lessonKey: string;
  }>({
    mounted: true,
    environmentId,
    workspaceRoot,
    courseId: tree?.courseId ?? null,
    resultsKey: tree?.resultsKey,
    lessonKey: activePracticeLessonKey,
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- tracks mounted workspace/course/results/lesson identity so late practice-snapshot reviews never publish stale state
  useEffect(() => {
    activePracticeContextRef.current = {
      mounted: true,
      environmentId,
      workspaceRoot,
      courseId: tree?.courseId ?? null,
      resultsKey: tree?.resultsKey,
      lessonKey: activePracticeLessonKey,
    };
  }, [environmentId, workspaceRoot, tree?.courseId, tree?.resultsKey, activePracticeLessonKey]);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- invalidates late practice-snapshot callbacks when the Learn workspace unmounts
  useEffect(
    () => () => {
      activePracticeContextRef.current = {
        mounted: false,
        environmentId: null,
        workspaceRoot: null,
        courseId: null,
        resultsKey: undefined,
        lessonKey: "",
      };
    },
    [],
  );
  const selectedHandsOnEligible = isLearnNodeHandsOnEligible(
    tree,
    selected,
    nodeDoc !== null && nodeDoc.slug === selected?.slug ? nodeDoc : null,
  );
  const canStartSelectedHandsOn = selectedHandsOnEligible && selected?.status !== "locked";
  // A session in another project or course shares no modules with this one, even by slug.
  const handsOnHere =
    overlay.active &&
    tree !== null &&
    overlay.courseId === tree.courseId &&
    isSameLearnWorkspaceRoot(overlay.workspaceRoot, workspaceRoot);
  const handsOnNodeSlug = handsOnHere ? overlay.activeNodeSlug : null;
  // A step no command checks goes to UIA predicates when locked on this node, else the tutor.
  const canRunSelectedCheck =
    permissions.canRunCheck &&
    nodeDoc !== null &&
    canCheckLearnNode(nodeDoc) &&
    (!isLearnObservationCheck(nodeDoc) ||
      tutorEnabled ||
      (handsOnNodeSlug === nodeDoc.slug &&
        hasLearnVisualPredicates(nodeDoc) &&
        permissions.canVerifyObservation));
  const cacheNodeDoc = (doc: LearnNodeDocument) =>
    setNodeDocs((prev) => ({ ...prev, [nodeDocumentKey(doc.courseId, doc.slug)]: doc }));
  const activeSlugRef = useRef(activeSlug);
  const shownView = view ?? (lessonOpen ? "lesson" : "map");
  const shownViewRef = useRef(shownView);
  const requestedRef = useRef({ nodeSlug, preferredSlug });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- answers land after awaits, so they must see the lesson on screen now, not the one their closure captured
  useEffect(() => {
    activeSlugRef.current = activeSlug;
    shownViewRef.current = shownView;
    requestedRef.current = { nodeSlug, preferredSlug };
  }, [activeSlug, shownView, nodeSlug, preferredSlug]);

  const publish = (next: {
    readonly tree: LearnTreeSnapshot | null;
    readonly loadingTree: boolean;
    readonly courseMissing: boolean;
    readonly activeSlug?: string | null;
  }) =>
    useLearnStudioStore.getState().syncCourseSnapshot({
      environmentId,
      workspaceRoot,
      courseId,
      projectId,
      activeSlug,
      ...next,
    });

  /** `unlockFrom` names the node whose check just ran, so what it opened can be shown. */
  const applyTree = (next: LearnTreeSnapshot, unlockFrom?: string) => {
    if (unlockFrom !== undefined && tree !== null && tree.courseId === next.courseId) {
      const skipped = skippedLearnSlugs(next);
      const slugs = diffLearnUnlocks(tree.nodes, next.nodes).filter((slug) => !skipped.has(slug));
      if (slugs.length > 0) {
        setLastUnlock({ courseId: next.courseId, fromSlug: unlockFrom, slugs, shownOnMap: false });
      }
    }
    if (tree !== null && tree.courseId !== next.courseId) {
      setNodeDocs({});
    } else if (tree !== null && tree.updatedAt !== next.updatedAt) {
      // Keep the open module's doc so the card doesn't blink; the rest revalidate on revisit.
      const shown = activeSlugRef.current;
      const key = shown && nodeDocumentKey(next.courseId, shown);
      setNodeDocs((prev) => (key && prev[key] ? { [key]: prev[key] } : {}));
    }
    setTree(next);
    if (workspaceRoot) keepLearnTree(environmentId, workspaceRoot, next);
    setCourseMissing(false);
    const requested = requestedRef.current;
    const resolvedSlug = pickInitialLearnNodeSlug(
      next,
      requested.preferredSlug ?? next.activeNodeSlug,
    );
    publish({ tree: next, loadingTree: false, courseMissing: false, activeSlug: resolvedSlug });
    // A `node` param from another course or a deleted node would otherwise stick in the URL.
    if (
      requested.nodeSlug !== undefined &&
      resolvedSlug !== null &&
      requested.nodeSlug !== resolvedSlug
    ) {
      onNodeChange(resolvedSlug, shownViewRef.current);
    }
  };

  const loadTree = async (
    seq: number,
    root: string | null,
    course: string | undefined,
    unlockFrom?: string,
  ) => {
    if (!root) return;
    setLoadingTree(true);
    const kept = tree === null ? readKeptLearnTree(environmentId, root) : undefined;
    if (kept && (course === undefined || course === kept.courseId)) applyTree(kept);
    else publish({ tree, loadingTree: true, courseMissing });
    const result = await client.getTree({
      workspaceRoot: root,
      ...(course ? { courseId: course } : {}),
    });
    if (treeSeq.current !== seq) return;
    setLoadingTree(false);
    if (!result.ok) {
      if (result.code === "not_found") {
        setTree(null);
        keepLearnTree(environmentId, root, null);
        setNodeDocs({});
        setCourseMissing(true);
        publish({ tree: null, loadingTree: false, courseMissing: true });
        return;
      }
      setError(result.message);
      publish({ tree, loadingTree: false, courseMissing });
      return;
    }
    setError(null);
    applyTree(result.data, unlockFrom);
    // A route chosen on another surface or in an earlier session comes back with the course.
    const savedGoal = learnRouteGoalOf(result.data);
    const studio = useLearnStudioStore.getState();
    const keepRestoredGraph =
      initialRestore?.mapMode === "graph" &&
      isSameLearnWorkspaceRoot(root, initialRestoreWorkspaceRoot);
    if (!keepRestoredGraph && savedGoal !== null && studio.activeRouteGoalSlug === null) {
      studio.setActiveRouteGoalSlug(savedGoal);
    }
  };

  const refreshTree = async (targetCourseId: string, unlockFrom?: string) => {
    if (!workspaceRoot) return;
    const result = await client.getTree({ workspaceRoot, courseId: targetCourseId });
    if (result.ok) applyTree(result.data, unlockFrom);
  };

  const loadTreeForEffect = useEffectEvent(
    (seq: number, root: string | null, course: string | undefined) =>
      void loadTree(seq, root, course),
  );

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads the course tree from the environment RPC when the workspace or course changes
  useEffect(() => {
    const seq = ++treeSeq.current;
    loadTreeForEffect(seq, workspaceRoot, courseId);
    return () => {
      if (treeSeq.current === seq) treeSeq.current += 1;
    };
  }, [workspaceRoot, courseId]);

  const loadNodeForEffect = useEffectEvent(
    (slug: string, targetCourseId: string, seq: number, expectedLocked?: boolean) => {
      if (!workspaceRoot) return;
      void client
        .readNode({ workspaceRoot, courseId: targetCourseId, nodeSlug: slug })
        .then((result) => {
          if (nodeSeq.current !== seq) return;
          if (!result.ok) {
            setError(result.message);
            return;
          }
          setError(null);
          cacheNodeDoc(result.data);
          if (
            expectedLocked !== undefined &&
            (result.data.status === "locked") !== expectedLocked
          ) {
            loadTreeForEffect(++treeSeq.current, workspaceRoot, targetCourseId);
          }
        });
    },
  );

  const treeCourseId = tree?.courseId ?? null;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- reads the selected node's document from the environment RPC when the selection changes
  useEffect(() => {
    if (!selectedSlug || !treeCourseId) return;
    const seq = ++nodeSeq.current;
    loadNodeForEffect(selectedSlug, treeCourseId, seq, selectedLocked);
    return () => {
      if (nodeSeq.current === seq) nodeSeq.current += 1;
    };
  }, [selectedSlug, treeCourseId, selectedLocked]);

  const selectNode = (slug: string, nextView?: LearnView) => {
    setGraphSelected(true);
    setConnectedSelection(null);
    const plannedKey = `${courseLocationKey}\u0000${slug}`;
    const target = tree?.nodes.find((node) => node.slug === slug);
    if (
      !lessonOpen &&
      nextView !== "lesson" &&
      (mapMode === "graph" || mapSteps.includes(slug)) &&
      target !== undefined &&
      isLearnStepUnavailable(target) &&
      plannedRequestKey !== plannedKey
    ) {
      setSuppressedPlannedKey(plannedKey);
    } else if (suppressedPlannedKey !== null) {
      setSuppressedPlannedKey(null);
    }
    clearQuickHelpOnNodeChange(slug);
    useLearnStudioStore.getState().setActiveSlug(slug);
    onNodeChange(slug, nextView);
  };

  const stopHandsOn = async () => {
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
    await desktopLearnOverlay.endHandsOn();
  };

  const startHandsOn = async (slug: string | null = activeSlug) => {
    if (!workspaceRoot || !tree) return;
    const node = tree.nodes.find((candidate) => candidate.slug === slug);
    const targetSurface = node?.target?.surface ?? tree.target?.surface ?? null;
    const app = targetSurface === "concept" ? null : (node?.targetApp ?? tree.targetApp ?? null);
    await desktopLearnOverlay.startHandsOn({
      environmentId,
      projectId,
      workspaceRoot,
      courseId: tree.courseId,
      activeNodeSlug: slug,
      tutorThreadId: tutor.activeTutorThreadId,
      targetLock: resolveHandsOnTargetLockInput(app || null, overlay.targetLock),
      targetSurface,
    });
    if (!hasDesktopLearnOverlay()) useLearnStudioStore.getState().setHandsOnPreviewOpen(true);
  };

  const reflectVerdict = (doc: LearnNodeDocument) => {
    const studio = useLearnStudioStore.getState();
    if (
      studio.activeSlug === doc.slug &&
      studio.environmentId === environmentId &&
      isSameLearnWorkspaceRoot(studio.workspaceRoot, workspaceRoot) &&
      studio.courseId === doc.courseId
    )
      studio.setStudioMode("reflect");
  };
  const evidenceActions = learnEvidenceActions(
    client,
    permissions,
    workspaceRoot,
    nodeDoc,
    (doc, reflect) => {
      cacheNodeDoc(doc);
      if (reflect) reflectVerdict(doc);
    },
    unsaved.save,
  );
  const runCheck = async () => {
    if (!workspaceRoot || !nodeDoc || !canRunSelectedCheck) return;
    if (isLearnObservationCheck(nodeDoc)) {
      if (handsOnNodeSlug === nodeDoc.slug) {
        setBusyId(nodeDoc.slug);
        const outcome = await tryLearnObservationVerify({
          verifyObservation: (input) =>
            unsaved.checkInOrder(input.nodeSlug, () => client.verifyObservation(input)),
          workspaceRoot,
          node: nodeDoc,
          canVerifyObservation: permissions.canVerifyObservation,
          captureTargetContext: () => desktopLearnOverlay.captureTargetContext(),
        });
        setBusyId(null);
        if (outcome.kind === "recorded") {
          celebrateLearnCheck(nodeDoc.status, outcome.node.status);
          cacheNodeDoc(outcome.node);
          reflectVerdict(outcome.node);
          await refreshTree(outcome.node.courseId, outcome.node.slug);
          return;
        }
        if (outcome.kind === "error") {
          setError(outcome.message);
          return;
        }
        if (outcome.kind === "cancelled") return;
        await desktopLearnOverlay.snapToTutor({ checkStep: true });
      } else {
        askTutor({
          prompt: LEARN_SNAP_PROMPTS.checkWithoutSnap,
          titleSeed: `Check: ${nodeDoc.title}`,
        });
      }
      return;
    }
    const request = whileBusy(nodeDoc.slug, (lesson: LearnLessonRef) =>
      client.runCheck({ workspaceRoot, ...lesson }),
    );
    await unsaved.save(nodeDoc, request, async (checked) => {
      reflectVerdict(checked);
      if (!ungradedCheck(checked)) celebrateLearnCheck(nodeDoc.status, checked.status);
      cacheNodeDoc(checked);
      await refreshTree(checked.courseId, checked.slug);
    });
  };

  const runUploadedFileCheck = async (
    attachmentId: string,
  ): Promise<LearnCallResult<LearnNodeDocument>> => {
    if (!workspaceRoot || !nodeDoc) {
      return { ok: false, code: "unavailable", message: gt`No course is open.` };
    }
    const input = { workspaceRoot, ...learnLessonRef(nodeDoc), attachmentId };
    return unsaved.checkInOrder(input.nodeSlug, () => client.runCheck(input));
  };

  const applyCheckedNode = (checked: LearnNodeDocument) => {
    celebrateLearnCheck(
      nodeDoc?.slug === checked.slug
        ? nodeDoc.status
        : tree?.nodes.find((candidate) => candidate.slug === checked.slug)?.status,
      checked.status,
    );
    cacheNodeDoc(checked);
    reflectVerdict(checked);
    void refreshTree(checked.courseId, checked.slug);
  };

  const recordCheck = async (
    check: Omit<LearnRecordLessonCheckInput, "workspaceRoot" | "courseId" | "nodeSlug">,
    reflect: boolean,
  ): Promise<boolean> => {
    if (!workspaceRoot || !nodeDoc || !permissions.canRecordExternalCheck) return false;
    const request = whileBusy(nodeDoc.slug, (lesson: LearnLessonRef) =>
      client.recordExternalCheck({ workspaceRoot, ...lesson, ...check }),
    );
    return unsaved.save(nodeDoc, request, async (checked) => {
      if (reflect && checked.lastCheck) reflectVerdict(checked);
      celebrateLearnCheck(nodeDoc.status, checked.status);
      cacheNodeDoc(checked);
      await refreshTree(checked.courseId, checked.slug);
    });
  };

  const recordLessonCheck = (
    check: Omit<LearnRecordLessonCheckInput, "workspaceRoot" | "courseId" | "nodeSlug">,
  ) => recordCheck(check, true);

  // The quiz card shows its own result and keeps the attempt, so it opens no verdict dialog.
  const recordQuizResult = (quiz: LearnQuizResult) =>
    recordCheck(
      {
        passed: quiz.passed,
        summary: quiz.summary,
        criteria: quiz.criteria,
        verifier: "quiz",
        score: quiz.score,
        ...(quiz.assisted ? { assisted: true } : {}),
        // A pass with a slip is still a pass; only a failed attempt files a Mistake Journal entry.
        ...(!quiz.passed && quiz.misconceptionTag !== undefined
          ? { misconceptionTag: quiz.misconceptionTag }
          : {}),
        quizAnswers: quiz.answers,
        ...(nodeDoc?.assessmentCapability?.assessmentRevision === undefined
          ? {}
          : { assessmentRevision: nodeDoc.assessmentCapability.assessmentRevision }),
      },
      false,
    );

  const acceptJournalProposal = async (proposal: LearnJournalProposal) => {
    if (!workspaceRoot || !tree || !permissions.canAppendJournal) return;
    setBusyId(proposal.id);
    const result = await client.appendJournal({
      workspaceRoot,
      courseId: tree.courseId,
      kind: proposal.kind,
      text: proposal.text,
      ...(proposal.nodeSlug === undefined ? {} : { nodeSlug: proposal.nodeSlug }),
      proposalId: proposal.id,
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    applyTree(result.data);
  };

  const removeJournalEntry = async (entryId: string) => {
    if (!workspaceRoot || !tree || !permissions.canRemoveJournalEntry) return;
    setBusyId(entryId);
    const result = await client.removeJournalEntry({
      workspaceRoot,
      courseId: tree.courseId,
      entryId,
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    applyTree(result.data);
  };

  const isCurrentCourse = () => {
    const current = activePracticeContextRef.current;
    return (
      current.mounted &&
      current.environmentId === environmentId &&
      isSameLearnWorkspaceRoot(current.workspaceRoot, workspaceRoot) &&
      current.courseId === tree?.courseId &&
      current.resultsKey === tree?.resultsKey
    );
  };

  const refreshActiveNodeAfterClusterChange = async (nextTree: LearnTreeSnapshot) => {
    if (!workspaceRoot || !activeSlug) return;
    const reread = await client.readNode({
      workspaceRoot,
      courseId: nextTree.courseId,
      nodeSlug: activeSlug,
    });
    if (reread.ok && isCurrentCourse()) cacheNodeDoc(reread.data);
  };

  const testOutCluster = async (clusterId: string, score: number, unassisted: boolean) => {
    if (!workspaceRoot || !tree || !permissions.canTestOutCluster) return;
    setBusyId(clusterId);
    const result = await client.testOutCluster({
      workspaceRoot,
      courseId: tree.courseId,
      resultsKey: tree.resultsKey,
      clusterId,
      score,
      unassisted,
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    applyTree(result.data.tree);
    await refreshActiveNodeAfterClusterChange(result.data.tree);
  };

  const redoCluster = async (clusterId: string) => {
    if (!workspaceRoot || !tree || !permissions.canRedoCluster) return;
    setBusyId(clusterId);
    const result = await client.redoCluster({
      workspaceRoot,
      courseId: tree.courseId,
      resultsKey: tree.resultsKey,
      clusterId,
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    applyTree(result.data);
    await refreshActiveNodeAfterClusterChange(result.data);
  };

  const dismissPretest = async () => {
    if (!workspaceRoot || !tree || !permissions.canDismissPretest || dismissingPretest) return;
    setDismissingPretestKey(tree.resultsKey ?? "");
    const result = await client.dismissPretest({
      workspaceRoot,
      courseId: tree.courseId,
      resultsKey: tree.resultsKey,
    });
    if (!isCurrentCourse()) return;
    setDismissingPretestKey(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    applyTree(result.data);
  };

  const handlePretestCompleted = (result: LearnSubmitPretestResult) => {
    if (!isCurrentCourse()) return;
    setError(null);
    applyTree(result.tree);
    void refreshActiveNodeAfterClusterChange(result.tree);
  };

  const hasPassedAnyLesson =
    tree?.nodes.some(
      (node) => node.status === "owned" || node.status === "assisted" || node.testedOut === true,
    ) ?? false;
  const canOpenPretest =
    tree !== null &&
    workspaceRoot !== null &&
    tree.pretestAvailable === true &&
    tree.pretest?.status !== "completed" &&
    !tree.resultsIssue &&
    permissions.canGetPretest &&
    permissions.canSubmitPretest;
  const showFinalProjectCard =
    tree?.challengeableCapstoneSlug !== undefined &&
    permissions.canStartCapstoneChallenge &&
    !finalProjectNotNow;
  // One offer at a time: the pretest waits until the final project's card is a strip.
  const showPretestBanner =
    canOpenPretest &&
    tree.pretest === undefined &&
    !hasPassedAnyLesson &&
    !showFinalProjectCard &&
    tree.capstoneChallenge === undefined;

  const changeFinalProject = async (
    call: (input: {
      readonly workspaceRoot: string;
      readonly courseId: string;
      readonly resultsKey: LearnTreeSnapshot["resultsKey"];
    }) => ReturnType<typeof client.cancelCapstoneChallenge>,
  ) => {
    if (!workspaceRoot || !tree || finalProjectBusy) return false;
    const busyKey = tree.resultsKey ?? "";
    setFinalProjectBusyKey(busyKey);
    const result = await call({
      workspaceRoot,
      courseId: tree.courseId,
      resultsKey: tree.resultsKey,
    });
    setFinalProjectBusyKey((current) => (current === busyKey ? null : current));
    if (!isCurrentCourse()) return false;
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    setError(null);
    applyTree(result.data);
    return true;
  };
  const startFinalProject = async (capstoneSlug: string) => {
    const started = await changeFinalProject((input) =>
      client.startCapstoneChallenge({ ...input, capstoneSlug }),
    );
    if (started) openLesson(capstoneSlug);
  };

  const canStartTwinRep = permissions.canStartTwinRep && isLearnTwinRepReady(nodeDoc);
  const startTwinRep = async () => {
    if (!workspaceRoot || !nodeDoc || !canStartTwinRep || startingTwinRep) return;
    // Starting Rep 2 means the solution is closed, so direct help ends with it.
    clearLearnQuickHelp({ courseId: nodeDoc.courseId, nodeSlug: nodeDoc.slug });
    setStartingTwinRep(true);
    const result = await client.startTwinRep({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
    });
    setStartingTwinRep(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    cacheNodeDoc(result.data);
    await refreshTree(result.data.courseId);
  };

  const recordReview = async (slug: string, rating: LearnFsrsRating) => {
    const node = tree?.nodes.find((candidate) => candidate.slug === slug);
    if (!workspaceRoot || !tree || !node) return;
    const { courseId: reviewedCourseId, resultsKey } = tree;
    const lesson = { ...node, courseId: reviewedCourseId, resultsKey };
    const request = whileBusy(slug, (ref: LearnLessonRef) =>
      client.recordReview({ workspaceRoot, ...ref, rating }),
    );
    await unsaved.save(lesson, request, async (reviewed) => {
      if (reviewed.slug === activeSlugRef.current) cacheNodeDoc(reviewed);
      await refreshTree(tree.courseId);
    });
  };

  const resolveMistake = async (mistake: LearnMistakeEntry) => {
    if (!workspaceRoot || !tree) return;
    setBusyId(mistake.id);
    const result = await client.resolveMistake({
      workspaceRoot,
      courseId: tree.courseId,
      resultsKey: tree.resultsKey,
      mistakeId: mistake.id,
      action: mistake.status === "dismissed" ? "reopen" : "dismiss",
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.data.slug === activeSlug) cacheNodeDoc(result.data);
    await refreshTree(tree.courseId);
  };

  const proposePatch = async (input: {
    readonly op: LearnPatchOp;
    readonly anchor: LearnSelectionAnchor;
    readonly summary: string;
  }) => {
    if (!workspaceRoot || !nodeDoc) return false;
    setSubmittingProposal(true);
    const result = await client.proposePatch({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
      ...input,
    });
    setSubmittingProposal(false);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    const reread = await client.readNode({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      nodeSlug: nodeDoc.slug,
    });
    if (reread.ok) cacheNodeDoc(reread.data);
    return true;
  };

  const resolvePatch = async (
    patchId: string,
    action: "accept" | "discard" | "revert" | "reanchor",
    anchor?: LearnSelectionAnchor,
  ) => {
    if (!workspaceRoot || !nodeDoc || busyPatchId !== null) return false;
    setBusyPatchId(patchId);
    const result = await client.resolvePatch({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      patchId,
      action,
      ...(anchor ? { anchor } : {}),
    });
    if (!result.ok) {
      setBusyPatchId(null);
      setError(result.message);
      return false;
    }
    cacheNodeDoc(result.data);
    if (result.data.slug === nodeDoc.slug) {
      setBusyPatchId(null);
      await refreshTree(result.data.courseId);
      return true;
    }
    // The lesson on the screen is gone, and the answer holds the one it belonged to. A tree without
    // the open lesson picks another one, so whether it is still open is read before that.
    const next = await client.getTree({ workspaceRoot, courseId: result.data.courseId });
    setBusyPatchId(null);
    if (!isCurrentCourse()) return true;
    const isShown = shownViewRef.current === "lesson" && activeSlugRef.current === nodeDoc.slug;
    if (next.ok) applyTree(next.data);
    if (isShown) openLesson(result.data.slug);
    return true;
  };

  const resolveSuggestion = async (
    { id: patchId, op }: LearnPatchRecord,
    action: "accept" | "discard",
  ) => {
    if (!workspaceRoot || !tree) return;
    const shown = activeSlugRef.current;
    setBusyPatchId(patchId);
    const result = await client.resolvePatch({
      workspaceRoot,
      courseId: tree.courseId,
      patchId,
      action,
    });
    if (isCurrentCourse()) {
      setError(result.ok ? null : result.message);
      if (result.ok) cacheNodeDoc(result.data);
      // After a failure too: one that can no longer be decided would hide the suggestions after it.
      await refreshTree(tree.courseId);
    }
    setBusyPatchId(null);
    // The path leaves side lessons out, so an added one opens instead of seeming to do nothing.
    if (
      result.ok &&
      action === "accept" &&
      op.op === "split" &&
      isCurrentCourse() &&
      activeSlugRef.current === shown &&
      shownViewRef.current === "map"
    ) {
      // Unless the lesson that it belongs to went away in the same moment.
      const isAdded = result.data.childrenSlugs.includes(op.childSlug);
      openLesson(isAdded ? op.childSlug : result.data.slug);
    }
  };

  const openThreadChat = () => {
    const studio = useLearnStudioStore.getState();
    const drafts = useComposerDraftStore.getState();
    const isLiveDraft = (draftId: DraftId) =>
      isLiveLearnDraftTab({
        session: drafts.getDraftSession(draftId),
        hasUserContent: composerDraftHasUserContent(drafts.getComposerDraft(draftId)),
        hasTerminal: false,
        active: false,
      });
    // A new tutor thread may replace the chat on screen, which is a tab only by implication.
    const shownChat = studio.tutorOpen && studio.threadsView === "chat";
    const shown: LearnThreadTab | null = !shownChat
      ? null
      : studio.activeDraftId !== null
        ? isLiveDraft(studio.activeDraftId)
          ? { kind: "draft", draftId: studio.activeDraftId }
          : null
        : tutor.activeTutorThreadId !== null
          ? { kind: "thread", threadId: tutor.activeTutorThreadId }
          : null;
    studio.setThreadTabs(
      resolveLearnThreadTabs(studio.threadTabs, shown, (tab) =>
        tab.kind === "thread" ? tutor.isLiveThread(tab.threadId) : isLiveDraft(tab.draftId),
      ),
    );
    studio.setActiveDraftId(null);
    studio.showFile(null);
    studio.setThreadsView("chat");
    studio.setTutorOpen(true);
  };

  const enrich = useLearnEnrichRun({
    environmentId,
    workspaceRoot,
    courseId: tree?.courseId ?? null,
    tutor,
    onSent: openThreadChat,
    onSettled: (run) => {
      // Another course on show reloads itself when the learner returns to this one.
      if (run.workspaceRoot !== workspaceRoot || run.courseId !== tree?.courseId) return;
      void refreshTree(run.courseId);
    },
  });

  const quickHelp = useLearnQuickHelp({
    learnClient: client,
    canRequestHint: permissions.canRequestHint,
    workspaceRoot,
    node: nodeDoc,
    onNode: async (doc) => {
      cacheNodeDoc(doc);
      await refreshTree(doc.courseId);
    },
    onError: setError,
  });
  const deltaPack = useLearnVersionDriftDeltaPack({
    target: nodeDoc?.target ?? tree?.target,
    steps: nodeDoc?.steps,
  });
  const threadsAvailable = tutorEnabled && environmentId !== null && projectId !== null;
  // Without room beside the page, the card opens over it and leaves the learner's own choice alone.
  const detailsAsPopup =
    !isNarrowViewport &&
    crowded &&
    view !== "notebook" &&
    (lessonOpen || (threadsAvailable && tutorOpen));
  if (detailsPopupOpen && !detailsAsPopup) setDetailsPopupOpen(false);
  const effectiveDetailsOpen = isNarrowViewport
    ? narrowDetailsOpen
    : detailsAsPopup
      ? detailsPopupOpen
      : detailsOpen;
  const setEffectiveDetailsOpen = (open: boolean) => {
    if (isNarrowViewport) setNarrowDetailsOpen(open);
    else if (detailsAsPopup) setDetailsPopupOpen(open);
    else useLearnStudioStore.getState().setDetailsOpen(open);
  };
  const openDetails = () => setEffectiveDetailsOpen(true);
  const sourceReview: CourseSourceReviewBridge | undefined =
    workspaceRoot !== null &&
    tree?.nodes.some((node) => node.readiness !== "planned") &&
    environmentCapabilities?.learnSourceReview === true &&
    permissions.canSuggestSourceChanges
      ? {
          workspaceRoot,
          modelLabel: practiceTutorModelLabel,
          canResolve: permissions.canResolvePatch,
          lessonTitle: (nodeSlug) =>
            tree.nodes.find((node) => node.slug === nodeSlug)?.title ?? nodeSlug,
          suggest: async (sourceId, signal) => {
            const result = await client.suggestChangesFromSource(
              {
                workspaceRoot,
                courseId: tree.courseId,
                sourceId,
                ...(practiceTutorModelSelection
                  ? { modelSelection: practiceTutorModelSelection }
                  : {}),
              },
              signal,
            );
            // The learner can have opened another lesson of this course by now.
            const shown = activeSlugRef.current;
            if (result.ok && shown !== null && isCurrentCourse()) {
              const reread = await client.readNode({
                workspaceRoot,
                courseId: tree.courseId,
                nodeSlug: shown,
              });
              if (reread.ok && isCurrentCourse()) cacheNodeDoc(reread.data);
            }
            return result;
          },
          resolve: (patchId, action) =>
            client.resolvePatch({ workspaceRoot, courseId: tree.courseId, patchId, action }),
          settle: async () => {
            const next = await client.getTree({ workspaceRoot, courseId: tree.courseId });
            if (!next.ok || !isCurrentCourse()) return;
            applyTree(next.data);
            await refreshActiveNodeAfterClusterChange(next.data);
          },
        }
      : undefined;
  const materials = useLearnCourseMaterials(environmentId, tree, {
    open: effectiveDetailsOpen,
    show: () => {
      if (handsOnPreviewOpen) useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
      setMaximizeRequested(false);
      openDetails();
    },
    onList: useLearnStudioStore((state) => state.keepListedFiles),
    openFile:
      threadsAvailable && !handsOnPreviewOpen
        ? (file) => {
            setDetailsPopupOpen(false);
            openFile(file);
          }
        : undefined,
    sourceReview,
  });
  const files = liveLearnFiles(openFiles, environmentId, materials.courseUid, materials.list);
  const activeFile = files.find((file) => file.key === shownFile) ?? null;
  const learnerProfile = useLearnProfilePrompt(environmentId);
  const readLearnContext = nodeDoc
    ? () =>
        buildLearnContextRecord(nodeDoc, {
          quickHelp: quickHelp.active,
          deltaPack,
          hasMaterial: materials.hasMaterial,
          learnerProfile,
        })
    : undefined;
  const askTutor = (request: { readonly prompt: string; readonly titleSeed: string }) => {
    if (!tutorEnabled) return;
    openThreadChat();
    void tutor.sendToTutor({ ...request, learnContext: readLearnContext?.() ?? null });
  };
  const sourceConflicts = useLearnSourceConflicts(
    workspaceRoot !== null &&
      tree !== null &&
      environmentCapabilities?.learnSourceConflicts === true &&
      permissions.canReadSourceConflicts
      ? {
          courseKey: courseLocationKey,
          modelLabel: practiceTutorModelLabel,
          canCompare: permissions.canCompareSources,
          canResolve: permissions.canResolveSourceConflict,
          hasLessons: tree.nodes.some((node) => node.readiness !== "planned"),
          list: () => client.listSourceConflicts({ workspaceRoot, courseId: tree.courseId }),
          compare: (input, signal) =>
            client.compareCourseSources(
              {
                workspaceRoot,
                courseId: tree.courseId,
                ...input,
                ...(practiceTutorModelSelection
                  ? { modelSelection: practiceTutorModelSelection }
                  : {}),
              },
              signal,
            ),
          resolve: (conflictId, resolution) =>
            client.resolveSourceConflict({
              workspaceRoot,
              courseId: tree.courseId,
              conflictId,
              resolution,
            }),
          openLesson: (slug) => selectNode(slug, "lesson"),
          askTutor: tutorEnabled
            ? (conflict) =>
                askTutor({
                  prompt: buildConflictTutorPrompt(conflict),
                  titleSeed: conflict.topic,
                })
            : undefined,
        }
      : undefined,
    JSON.stringify([
      materials.list?.materials.map(({ sourceId }) => sourceId),
      tree?.nodes.map(({ slug, title }) => [slug, title]),
    ]),
    tree?.updatedAt,
  );
  const freshness = useLearnFreshness(
    workspaceRoot !== null &&
      tree !== null &&
      environmentCapabilities?.learnFreshness === true &&
      permissions.canReadFreshness
      ? {
          courseKey: courseLocationKey,
          target: tree.target,
          canCheck: permissions.canCheckFreshness,
          canDismiss: permissions.canDismissFreshness,
          lessonTitle: (slug) => tree.nodes.find((node) => node.slug === slug)?.title,
          openLesson: (slug) => selectNode(slug, "lesson"),
          read: () => client.getFreshness({ workspaceRoot, courseId: tree.courseId }),
          check: (discoveredApps) =>
            client.checkFreshnessNow({
              workspaceRoot,
              courseId: tree.courseId,
              ...(discoveredApps === undefined ? {} : { discoveredApps }),
            }),
          dismiss: () => client.dismissFreshness({ workspaceRoot, courseId: tree.courseId }),
        }
      : undefined,
  );
  const lessonConflicts =
    nodeDoc === null
      ? []
      : (sourceConflicts?.open.filter((conflict) => isConflictInLesson(conflict, nodeDoc.slug)) ??
        []);

  const snapWindowForCheck = async () => {
    if (!workspaceRoot || !nodeDoc || !canRunSelectedCheck || environmentId === null) return;
    if (!tutorEnabled || !canSnapWindow()) return;
    setBusyId(nodeDoc.slug);
    await captureLearnWindowSnapForCheck({
      environmentId,
      ensureTutorThread: async () =>
        tutor.activeTutorThreadId ?? (await tutor.startNewTutorThread()),
      onLanded: openThreadChat,
    });
    setBusyId(null);
  };

  // Leaving an unchecked node (an article) through its pager is what marks it read.
  const markRead = async (slug: string) => {
    const node = tree?.nodes.find((candidate) => candidate.slug === slug);
    if (
      !workspaceRoot ||
      !tree ||
      !node ||
      node.status === "locked" ||
      node.hasCheck ||
      node.readAt !== undefined
    )
      return;
    if (!permissions.canMarkRead) return;
    const result = await client.markRead({
      workspaceRoot,
      ...learnLessonRef({ ...node, courseId: tree.courseId, resultsKey: tree.resultsKey }),
    });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    applyTree(result.data);
  };

  const backToMap = () => {
    setNoteTarget(null);
    setDetailsPopupOpen(false);
    const fresh =
      lastUnlock !== null &&
      !lastUnlock.shownOnMap &&
      lastUnlock.courseId === tree?.courseId &&
      lastUnlock.fromSlug === selectedSlug;
    if (fresh) setLastUnlock({ ...lastUnlock, shownOnMap: true });
    setMapArrival(
      selectedSlug === null
        ? null
        : { slug: selectedSlug, unlocked: fresh ? lastUnlock.slugs : [] },
    );
    setQuizOpenRequest(null);
    useLearnStudioStore.getState().setLessonOpen(false);
    onViewChange?.("map");
  };

  const pendingPractice = useRef<string | null>(null);
  const openLesson = (slug: string, entry?: "practice") => {
    pendingPractice.current = entry === "practice" ? slug : null;
    setNoteTarget(null);
    setMapArrival(null);
    setConnectedStatusNotice(null);
    const node = tree?.nodes.find((entry) => entry.slug === slug);
    // A planned step has no lesson yet: it stays selected on the map instead.
    if (node !== undefined && isLearnStepUnavailable(node)) {
      selectNode(slug, "map");
      return;
    }
    selectNode(slug, "lesson");
    if (narrowDetailsOpen) setNarrowDetailsOpen(false);
    setDetailsPopupOpen(false);
    useLearnStudioStore.getState().setLessonOpen(true);
  };

  /**
   * Opens a node's lesson scrolled to its quiz: on the Attempts tab showing the attempt that ran at
   * `ranAt`, or without one on the Quiz tab.
   */
  const openQuiz = (slug: string, ranAt?: string) => {
    if (!tree) return;
    quizOpenSeq.current += 1;
    setQuizOpenRequest({
      courseId: tree.courseId,
      nodeSlug: slug,
      ranAt,
      seq: quizOpenSeq.current,
    });
    openLesson(slug);
  };

  // Route saves reach the server one at a time, and only the latest replaces the tree: an earlier
  // response landing late would undo a quicker toggle.
  const routeSaves = useRef<{ queue: Promise<unknown>; seq: number }>({
    queue: Promise.resolve(),
    seq: 0,
  });
  const rememberRouteGoal = (slug: string | null) => {
    if (!workspaceRoot || !tree || !permissions.canUpdateRoutes) return;
    const change: LearnRouteChange = {
      action: "select",
      route: slug === null ? null : { kind: "goal", goalSlug: slug },
    };
    const { courseId, resultsKey } = tree;
    const input = { workspaceRoot, courseId, resultsKey, change };
    const saves = routeSaves.current;
    const courseSeq = treeSeq.current;
    const seq = ++saves.seq;
    const save = async () => {
      const result = await client.updateRoutes(input);
      if (seq !== saves.seq || courseSeq !== treeSeq.current) return;
      if (result.ok) applyTree(result.data);
      else setError(result.message);
    };
    saves.queue = saves.queue.then(save, save);
  };

  const followPath = (slug: string) => {
    setMapMode("path");
    if (!tree) return;
    setLeftSavedRouteId(savedRoute?.id ?? null);
    setQuizOpenRequest(null);
    const studio = useLearnStudioStore.getState();
    studio.setActiveRouteGoalSlug(slug);
    studio.setLessonOpen(false);
    selectNode(learnContinueSlug({ nodes: tree.nodes }, { routeGoal: slug }) ?? slug, "map");
    rememberRouteGoal(slug);
  };

  const changeMapMode = (next: "path" | "graph", nextView?: LearnView) => {
    setMapMode(next);
    setConnectedSelection(null);
    setConnectedStatusNotice(null);
    if (next === "graph") {
      setGraphSelected(false);
      setMapArrival(null);
    } else if (tree && mapSteps.length > 0) {
      if (recommendedGoal) {
        useLearnStudioStore.getState().setActiveRouteGoalSlug(recommendedGoal);
      }
      if (!activeSlug || !mapSteps.includes(activeSlug)) {
        selectNode(
          learnContinueSlug({ nodes: tree.nodes }, { routeSlugs: mapSteps }) ?? mapSteps[0]!,
          nextView,
        );
      }
    }
  };

  const changeRouteGoal = (slug: string | null) => {
    if (slug !== null) return followPath(slug);
    // Leaving the path returns to the whole graph rather than an empty path view.
    changeMapMode("graph");
    useLearnStudioStore.getState().setActiveRouteGoalSlug(null);
    setLeftSavedRouteId(savedRoute?.id ?? null);
    rememberRouteGoal(null);
  };

  const saveReturnTarget = (targetWorkspaceRoot: string) => {
    if (!environmentId || !workspaceRoot || !tree) return;
    saveLearnConnectedReturn(environmentId, targetWorkspaceRoot, {
      fromEnvironmentId: environmentId,
      fromWorkspaceRoot: workspaceRoot,
      fromCourseUid: tree.courseUid,
      fromCourseTitle: tree.title,
      mapMode,
      selectedSlug: activeSlug,
      selectedConnected: connectedSelection,
      hiddenSourceIds: connected.courses.flatMap(({ sourceId }) =>
        connected.openSourceIds.has(sourceId) ? [] : [sourceId],
      ),
    });
  };

  const goToConnectedCourse = (course: LearnConnectedCourse) => {
    if (!environmentId || !course.workspaceRoot) return;
    saveReturnTarget(course.workspaceRoot);
    void navigate({
      to: "/learn",
      search: {
        env: environmentId,
        workspace: course.workspaceRoot,
        view: "map",
      },
    });
  };

  const openConnectedLesson = (selection: LearnConnectedLessonSelection) => {
    if (!environmentId) return;
    const course = connected.courses.find((entry) => entry.sourceId === selection.sourceId);
    const lesson = course?.picture?.lessons.find((entry) => entry.slug === selection.slug);
    if (!course || !lesson || !course.workspaceRoot) return;
    if (course.source === "unchecked" || course.source === "missing") return;
    const liveSlug = course.liveSlugs ? course.liveSlugs[lesson.slug] : lesson.slug;
    if (liveSlug === null) return;
    const targetSlug = liveSlug ?? lesson.slug;
    saveReturnTarget(course.workspaceRoot);
    void navigate({
      to: "/learn",
      search: {
        env: environmentId,
        workspace: course.workspaceRoot,
        view: lesson.written ? "lesson" : "map",
        node: targetSlug,
      },
    });
  };

  const returnToPreviousCourse = () => {
    const target = triggerLearnConnectedReturn(environmentId, workspaceRoot);
    if (!target) return;
    void navigate({
      to: "/learn",
      search: {
        env: target.fromEnvironmentId,
        ...(target.fromCourseUid ? { course: target.fromCourseUid } : {}),
        workspace: target.fromWorkspaceRoot,
        view: "map",
        ...(target.selectedSlug ? { node: target.selectedSlug } : {}),
      },
    });
  };

  const buildsOnByOwnSlug =
    connected.enabled && tree && connected.courses.length > 0
      ? resolveLearnBuildsOn(tree.nodes, connected.courses)
      : null;

  const linkedConnectedSourceIds = new Set<string>();
  if (buildsOnByOwnSlug) {
    for (const links of buildsOnByOwnSlug.values()) {
      for (const link of links) linkedConnectedSourceIds.add(link.sourceId);
    }
  }

  const connectedCoursesById = new Map<string, LearnConnectedCourse>();
  for (const course of connected.courses) {
    connectedCoursesById.set(course.sourceId, course);
  }

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- connected-course mutations land after awaits, so post-await updates must verify the active courseUid and mount state
  useEffect(() => {
    activeCourseUidRef.current = tree?.courseUid ?? null;
    return () => {
      activeCourseUidRef.current = null;
    };
  }, [tree?.courseUid]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- timer auto-dismisses non-error connected-course status notices after 6s
  useEffect(() => {
    if (connectedStatusNotice?.tone !== "status") return;
    const timer = setTimeout(() => {
      setConnectedStatusNotice((current) => (current === connectedStatusNotice ? null : current));
    }, 6000);
    return () => clearTimeout(timer);
  }, [connectedStatusNotice]);

  const connectCourse = async (target: LearnLibraryCourse) => {
    const courseUid = tree?.courseUid;
    if (!courseUid || !canChangeMaterial || connectingCourse) return;
    setConnectingCourse(true);
    const result = await library
      .addMaterial({
        owner: { _tag: "Course", courseUid },
        item: { _tag: "Course", courseUid: target.courseUid },
      })
      .catch(() => null);
    if (activeCourseUidRef.current !== courseUid) return;
    setConnectingCourse(false);
    if (result?.ok) {
      setConnectedStatusNotice({
        text: gt`${{ course: target.title }} connected.`,
        tone: "status",
      });
      void Promise.all([connected.refresh(), materials.refresh()]);
      return;
    }
    setConnectedStatusNotice({
      text: gt`Couldn't connect ${{ course: target.title }}.`,
      tone: "error",
    });
    void connected.refresh();
  };

  const updateConnectedCourse = async (target: {
    readonly sourceId: string;
    readonly title: string;
  }) => {
    const courseUid = tree?.courseUid;
    if (
      !courseUid ||
      !canUpdateConnectedCourse ||
      updatingConnectedSourceIds.has(target.sourceId)
    ) {
      return;
    }
    setUpdatingConnectedSourceIds((current) => {
      const next = new Set(current);
      next.add(target.sourceId);
      return next;
    });
    const result = await library
      .updateConnectedCourse({
        courseUid,
        sourceId: target.sourceId,
      })
      .catch(() => null);
    if (activeCourseUidRef.current !== courseUid) return;
    setUpdatingConnectedSourceIds((current) => {
      if (!current.has(target.sourceId)) return current;
      const next = new Set(current);
      next.delete(target.sourceId);
      return next;
    });
    if (result?.ok) {
      setConnectedStatusNotice({
        text: gt`${{ course: target.title }} updated.`,
        tone: "status",
      });
      void Promise.all([connected.refresh(), materials.refresh()]);
      return;
    }
    if (result && !result.ok && result.materialProblem === "course-writing") {
      setConnectedStatusNotice({
        text: gt`The tutor is writing in ${{ course: target.title }}. Try again when it finishes.`,
        tone: "error",
      });
    } else {
      setConnectedStatusNotice({
        text: gt`Couldn't update ${{ course: target.title }}. Your saved version is unchanged.`,
        tone: "error",
      });
    }
    void connected.refresh();
  };

  const checkConnectedCourse = async (target: LearnConnectedCourse) => {
    setConnectedStatusNotice(null);
    const courseUid = tree?.courseUid;
    if (!courseUid) return;
    const courses = await connected.refresh();
    if (activeCourseUidRef.current !== courseUid || courses === "replaced") return;
    const course = courses?.find((entry) => entry.sourceId === target.sourceId);
    if (course && course.source !== "available" && course.source !== "archived" && !course.newer) {
      setConnectedStatusNotice({
        text: gt`${{ course: target.title }} isn't available right now.`,
        tone: "error",
      });
      return;
    }
    setConnectedStatusNotice(
      course
        ? {
            text: course.newer
              ? gt`An update for ${{ course: target.title }} is available.`
              : gt`${{ course: target.title }} is up to date.`,
            tone: "status",
          }
        : { text: gt`Couldn't check ${{ course: target.title }} for updates.`, tone: "error" },
    );
  };

  const confirmRemoveConnectedCourse = async (target: {
    readonly sourceId: string;
    readonly title: string;
  }) => {
    setRemovingConnectedCourse((current) => (current ? { ...current, open: false } : null));
    const courseUid = tree?.courseUid;
    if (!courseUid || !canChangeMaterial) return;
    const result = await library
      .removeMaterial({
        owner: { _tag: "Course", courseUid },
        sourceId: target.sourceId,
      })
      .catch(() => null);
    if (activeCourseUidRef.current !== courseUid) return;
    if (result?.ok || (result && !result.ok && result.code === "not_found")) {
      setConnectedSelection((current) => (current?.sourceId === target.sourceId ? null : current));
      setConnectedStatusNotice({
        text: gt`${{ course: target.title }} was removed.`,
        tone: "status",
      });
      void Promise.all([connected.refresh(), materials.refresh()]);
      return;
    }
    setConnectedStatusNotice({
      text: result && !result.ok ? result.message : gt`Learn request failed.`,
      tone: "error",
    });
  };

  const showConnectedCourseOnMap = (course: LearnConnectedCourse) => {
    setConnectedStatusNotice(null);
    if (mapMode !== "graph") changeMapMode("graph");
    setConnectedRevealRequest((current) => ({
      seq: (current?.seq ?? 0) + 1,
      sourceId: course.sourceId,
    }));
  };

  const courseMaterials: CourseMaterials = { ...materials, sourceConflicts, freshness };
  const materialsWithConnected: CourseMaterials = connected.enabled
    ? {
        ...courseMaterials,
        connectedCourses: {
          enabled: true,
          coursesBySourceId: connectedCoursesById,
          updatingSourceIds: updatingConnectedSourceIds,
          canUpdate: canUpdateConnectedCourse,
          onUpdate: (course) => void updateConnectedCourse(course),
          onMutated: () => {
            void connected.refresh();
          },
        },
      }
    : courseMaterials;

  const selectedBuildsOnLinks =
    selected && buildsOnByOwnSlug ? buildsOnByOwnSlug.get(selected.slug) : undefined;

  const selectedConnectedCourse =
    connected.enabled && connectedSelection !== null
      ? (connected.courses.find((entry) => entry.sourceId === connectedSelection.sourceId) ?? null)
      : null;
  const selectedConnectedLesson =
    selectedConnectedCourse && connectedSelection !== null
      ? (selectedConnectedCourse.picture?.lessons.find(
          (entry) => entry.slug === connectedSelection.slug,
        ) ?? null)
      : null;
  const selectedConnectedDetails: SelectedConnectedLessonDetails | null =
    selectedConnectedCourse && selectedConnectedLesson && connectedSelection !== null
      ? {
          sourceId: selectedConnectedCourse.sourceId,
          courseTitle: selectedConnectedCourse.title,
          slug: selectedConnectedLesson.slug,
          title: selectedConnectedLesson.title,
          written: selectedConnectedLesson.written,
          resultMark: resolveConnectedLessonResultMark(
            selectedConnectedCourse,
            selectedConnectedLesson.slug,
          ),
          resultsAt: selectedConnectedCourse.resultsAt,
          source: selectedConnectedCourse.source,
          workspaceRoot: selectedConnectedCourse.workspaceRoot,
          liveSlug:
            selectedConnectedCourse.liveSlugs &&
            Object.hasOwn(selectedConnectedCourse.liveSlugs, selectedConnectedLesson.slug)
              ? selectedConnectedCourse.liveSlugs[selectedConnectedLesson.slug]
              : undefined,
          computerLabel: connected.computerLabel,
          onOpenInCourse: () => openConnectedLesson(connectedSelection),
        }
      : null;

  const handleSelectConnected = (selection: LearnConnectedLessonSelection | null) => {
    setConnectedStatusNotice(null);
    setConnectedSelection(selection);
    if (selection !== null && !isNarrowViewport && !effectiveDetailsOpen) {
      openDetails();
    }
  };

  const handleSelectBuildsOn = (link: LearnConnectedBuildsOnLink) => {
    if (mapMode !== "graph") changeMapMode("graph");
    connected.setCourseOpen(link.sourceId, true);
    handleSelectConnected({ sourceId: link.sourceId, slug: link.slug });
  };

  const tutorNodeContext =
    tree && selected
      ? {
          courseTitle: tree.title,
          courseId: tree.courseId,
          nodeSlug: selected.slug,
          nodeTitle: selected.title,
          depth: shownDepth,
        }
      : null;
  const simplifier = useLearnSimplifications({
    environmentId,
    workspaceRoot,
    node: nodeDoc,
    modelSelection: practiceTutorModelSelection,
  });
  const notes = useLearnNotes({
    environmentId,
    workspaceRoot,
    node: nodeDoc,
    target: lessonOpen && noteTarget?.slug === nodeDoc?.slug ? noteTarget : null,
    onTargetSettled: () => setNoteTarget(null),
    modelSelection: practiceTutorModelSelection,
    modelLabel: practiceTutorModelLabel,
    continueInTutor:
      tutorEnabled && tutorNodeContext
        ? (note) =>
            askTutor({
              prompt: buildContinueMarginNotePrompt({ ...tutorNodeContext, note }),
              titleSeed: `Question: ${note.turns[0]!.question.slice(0, 80)}`,
            })
        : undefined,
  });

  const notebook = useLearnNotebook({
    environmentId,
    workspaceRoot,
    courseId: tree?.courseId,
    reading: !lessonOpen,
    revision: [
      ...(tree?.journal ?? []).map(({ id }) => id),
      ...(tree?.nodes ?? []).map(({ slug }) => slug),
    ].join(),
    onChanged: (note) => {
      notes?.reload();
      if (note?.kind === "journal" && tree) void refreshTree(tree.courseId);
    },
  });
  const notebookShown = view === "notebook" && notebook !== null && tree !== null;
  const openNotebook = () => {
    setConnectedStatusNotice(null);
    useLearnStudioStore.getState().setLessonOpen(false);
    onViewChange?.("notebook");
  };
  const startOpening = useIsLearnPlaceLeft(
    JSON.stringify([environmentId, workspaceRoot, tree?.courseId, selectedSlug, view]),
  );
  /** The tutor covers the page on a narrow window, and when the learner made it as large as it gets. */
  const uncoverPage = () => {
    setMaximizeRequested(false);
    if (shouldUseRightPanelSheet) useLearnStudioStore.getState().setTutorOpen(false);
  };
  const openCitation: OpenLearnCitation = async (citation) => {
    if (!tree || workspaceRoot === null) return "failed";
    const isLeft = startOpening();
    if (citation.kind === "source") {
      const show = (sourceId: string) => {
        uncoverPage();
        materials.show(sourceId);
      };
      return openLearnSourceCitation({ ...materials, show }, citation);
    }
    if (citation.kind === "lesson") {
      const { passage, slug } = citation;
      if (!tree.nodes.some((node) => node.slug === slug)) return "missing";
      uncoverPage();
      openLesson(slug);
      if (passage !== undefined) setNoteTarget({ passage, slug });
      return "opened";
    }
    const note = await findLearnCitedNote(
      client,
      { workspaceRoot, courseId: tree.courseId },
      citation.noteId,
    );
    if (isLeft()) return "opened";
    if (typeof note === "string") return note;
    if (!isLearnNoteInLesson(note) && notebook === null) return "missing";
    uncoverPage();
    if (isLearnNoteInLesson(note)) {
      openLesson(note.nodeSlug);
      setNoteTarget({ noteId: note.id, reattach: false, slug: note.nodeSlug });
      return "opened";
    }
    setNotebookPlace({ ...LEARN_NOTEBOOK_START, noteId: note.id });
    openNotebook();
    return "opened";
  };
  const changeCourseView = (next: "path" | "graph") => {
    if (notebookShown) {
      setMapArrival(selectedSlug === null ? null : { slug: selectedSlug, unlocked: [] });
      onViewChange?.("map");
    }
    if (next !== mapMode) changeMapMode(next, "map");
  };

  const learnShortcuts = useLearnShortcutOverrides();
  const requestHint = async () => {
    if (!workspaceRoot || !nodeDoc || !permissions.canRequestHint || nodeDoc.status === "locked") {
      return;
    }
    if (hintPending) return;
    setHintPending(true);
    const result = await client.requestHint({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
    });
    setHintPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    cacheNodeDoc(result.data);
    await refreshTree(result.data.courseId);
  };
  const dismissFailureHelp = async () => {
    const streak = nodeDoc?.failureEscalation?.consecutiveFailures;
    if (!workspaceRoot || !nodeDoc || streak === undefined || hintPending) return;
    setHintPending(true);
    const result = await client.dismissEscalation({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
      streak,
    });
    setHintPending(false);
    if (result.ok) cacheNodeDoc(result.data);
    else setError(result.message);
  };
  // The offer of a hint takes the hint bar's place instead of repeating it.
  const hintsInHelp =
    nodeDoc !== null &&
    nodeDoc.status !== "locked" &&
    learnFailureOffer(nodeDoc, {
      canHint: permissions.canRequestHint,
      canExplain: tutorEnabled && tutorNodeContext !== null,
      canReview: true,
    }) === "hint";
  const canRequestSelectedHint =
    permissions.canRequestHint &&
    nodeDoc !== null &&
    nodeDoc.status !== "locked" &&
    nodeDoc.hintLevel < 4;

  // Only an unlocked module practised in its target app starts a session; stopping one is always allowed.
  const stableStartHandsOn = useStableCallback(() => {
    if (canStartSelectedHandsOn) void startHandsOn();
  });
  const stableRunCheck = useStableCallback(() => void runCheck());
  const stableRequestHint = useStableCallback(() => void requestHint());
  const stableStartQuickHelp = useStableCallback(() => void quickHelp.start());
  const stableStopQuickHelp = useStableCallback(() => quickHelp.stop());
  const canStartQuickHelp = nodeDoc !== null && quickHelp.blocked === null && !quickHelp.active;
  const handleDetailsPopupKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !detailsPopupOpen) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (
      event.target instanceof Element &&
      event.target.closest(
        '[role="dialog"],[role="alertdialog"],[role="menu"],[data-testid="learn-threads-sidebar"]',
      )
    ) {
      return;
    }
    event.preventDefault();
    if (
      workspaceLayoutElement
        ?.querySelector('[data-testid="learn-course-details"]')
        ?.contains(document.activeElement)
    ) {
      detailsToggleRef.current?.focus();
    }
    setDetailsPopupOpen(false);
  };
  const handleReaderKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !lessonOpen || !tree || workspaceRoot === null) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Only from the page itself: a selection, dialog, menu, or the threads panel keeps its Esc.
    const target = event.target instanceof Element ? event.target : null;
    const onPage =
      target === null ||
      target === document.body ||
      target.closest('[data-testid="learn-lesson-reader"]') !== null;
    if (!onPage || target?.closest('[role="dialog"],[role="alertdialog"],[role="menu"]')) return;
    if (window.getSelection()?.isCollapsed === false) return;
    event.preventDefault();
    backToMap();
  };

  const handleRouteKey = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      notebookShown ||
      mapMode === "graph" ||
      !tree ||
      (lessonOpen && workspaceRoot !== null)
    )
      return;
    const followed = mapSteps;
    if (followed.length === 0) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (
      event.target instanceof Element &&
      event.target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
    ) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      changeRouteGoal(null);
      return;
    }
    if (event.key !== "[" && event.key !== "]") return;
    const routeSlugs = followed.filter((slug) => {
      const node = tree.nodes.find((entry) => entry.slug === slug);
      return slug === activeSlug || (node !== undefined && !isLearnStepUnavailable(node));
    });
    if (routeSlugs.length === 0) return;
    event.preventDefault();
    const index = activeSlug === null ? -1 : routeSlugs.indexOf(activeSlug);
    const target =
      index === -1
        ? routeSlugs[0]
        : routeSlugs[
            Math.min(routeSlugs.length - 1, Math.max(0, index + (event.key === "]" ? 1 : -1)))
          ];
    if (target !== undefined && target !== activeSlug) selectNode(target);
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (background || handsOnPreviewOpen) return;
    // As in the chat, a chord a focused terminal hands on may arrive default-prevented.
    const terminalFocus = getTerminalFocusOwner() !== null;
    if (
      (!event.defaultPrevented || terminalFocus) &&
      terminal.available &&
      isTerminalToggleShortcut(event, keybindings, {
        context: { terminalFocus, terminalOpen: terminal.open },
      })
    ) {
      event.preventDefault();
      void terminal.toggle();
      return;
    }
    if (event.defaultPrevented || isEditableFocused(event.target)) return;
    handleDetailsPopupKey(event);
    if (event.defaultPrevented) return;
    handleReaderKey(event);
    handleRouteKey(event);
    if (
      !event.defaultPrevented &&
      event.key === "Escape" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      mapMode === "graph" &&
      !lessonOpen &&
      connectedSelection !== null &&
      !(
        event.target instanceof Element &&
        event.target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
      )
    ) {
      const targetKey = learnMapNodeKey(connectedSelection.sourceId, connectedSelection.slug);
      event.preventDefault();
      setConnectedSelection(null);
      workspaceLayoutElement
        ?.querySelector<HTMLElement>(`button[data-node-key="${CSS.escape(targetKey)}"]`)
        ?.focus({ preventScroll: true });
      return;
    }
    if (event.defaultPrevented) return;
    const action = matchLearnShortcut(event, navigator.platform, learnShortcuts);
    // While a session runs, the desktop host owns these globally and the overlay handles them;
    // a browser has no host, so they reopen its closed preview and check from the page.
    const browserPreview = !hasDesktopLearnOverlay();
    if (action === "toggle-hands-on" && overlay.active) {
      if (!browserPreview) return;
      event.preventDefault();
      useLearnStudioStore.getState().setHandsOnPreviewOpen(true);
    } else if (action === "toggle-hands-on") {
      if (!canStartSelectedHandsOn) return;
      event.preventDefault();
      void startHandsOn();
    } else if (action === "check" && (browserPreview || !overlay.active)) {
      if (!canRunSelectedCheck) return;
      event.preventDefault();
      void runCheck();
    }
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- registers the workspace's actions with the command palette and binds its keyboard shortcuts
  useEffect(() => {
    if (background) return;
    useLearnStudioStore.getState().setWorkspaceActions({
      canStartHandsOn: canStartSelectedHandsOn,
      startHandsOn: stableStartHandsOn,
      canRunCheck: canRunSelectedCheck,
      runCheck: stableRunCheck,
      canRequestHint: canRequestSelectedHint,
      requestHint: stableRequestHint,
      canStartQuickHelp,
      startQuickHelp: stableStartQuickHelp,
      quickHelpActive: quickHelp.active,
      stopQuickHelp: stableStopQuickHelp,
    });
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      useLearnStudioStore.getState().setWorkspaceActions(null);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    background,
    canStartSelectedHandsOn,
    canRunSelectedCheck,
    stableStartHandsOn,
    stableRunCheck,
    canRequestSelectedHint,
    stableRequestHint,
    canStartQuickHelp,
    quickHelp.active,
    stableStartQuickHelp,
    stableStopQuickHelp,
  ]);

  const reloadCourse = () => {
    const seq = ++treeSeq.current;
    void loadTree(seq, workspaceRoot, courseId, selectedSlug ?? undefined);
    if (selectedSlug && treeCourseId) {
      const nodeRequest = ++nodeSeq.current;
      loadNodeForEffect(selectedSlug, treeCourseId, nodeRequest);
    }
    void connected.refresh();
  };
  useLearnResultsReload(() => {
    reloadCourse();
    unsaved.retry();
  });
  const reloadAfterHandsOn = useEffectEvent(reloadCourse);
  const wasHandsOnRef = useRef(overlay.active);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- re-reads the course once a Hands-On session ends, so progress earned in the overlay shows on the tree
  useEffect(() => {
    const ended = wasHandsOnRef.current && !overlay.active;
    wasHandsOnRef.current = overlay.active;
    if (ended) reloadAfterHandsOn();
  }, [overlay.active]);

  const lessonShown =
    lessonOpen &&
    tree !== null &&
    workspaceRoot !== null &&
    !(selected !== null && isLearnStepUnavailable(selected)) &&
    requestedPlanned === null;
  const rememberLesson = useEffectEvent(async (slug: string) => {
    if (!environmentId || !workspaceRoot || !tree || !canRecordCourseOpened) return;
    const result = await library.recordCourseOpened({
      workspaceRoot,
      ...(tree.courseUid ? { courseUid: tree.courseUid } : {}),
      nodeSlug: slug,
    });
    if (result.ok) refreshLearnLibrary(environmentId);
    return result;
  });
  const openedLesson =
    lessonShown && selected && !isLearnStepUnavailable(selected) && nodeDoc?.slug === selected.slug
      ? selected.slug
      : null;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- persist the lesson actually opened, including direct links and browser history
  useEffect(() => {
    if (openedLesson && canRecordCourseOpened)
      void rememberLesson(openedLesson).then((result) => {
        // Only the bookmark is lost. An answer that cannot be saved has its own notice.
        if (result && !result.ok && result.saveProblem === undefined) setError(result.message);
      });
  }, [openedLesson, canRecordCourseOpened]);
  const unseenRoot =
    !background && canRecordCourseOpened && tree && !tree.introSeenAt && !tree.lastActiveAt
      ? tree.workspaceRoot
      : null;
  const rememberSeen = useEffectEvent(async () => {
    if (!environmentId || !workspaceRoot) return;
    const result = await library.recordCourseOpened({ workspaceRoot, introSeen: true });
    if (result.ok) refreshLearnLibrary(environmentId);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the server clears the New tag once the course is on screen, however it was reached
  useEffect(() => {
    if (unseenRoot) void rememberSeen();
  }, [unseenRoot]);
  const openWritingActivity = (target: LearnActivityTarget) => {
    const active = workspaceLayoutElement?.ownerDocument.activeElement;
    activityOpenerRef.current = active instanceof HTMLElement ? active : null;
    activityOpenedFromWritingRef.current = true;
    setActivityTarget(target);
    if (threadsAvailable) {
      const studio = useLearnStudioStore.getState();
      studio.showFile(null);
      studio.setThreadsView("list");
      studio.setTutorOpen(true);
    }
  };
  const handleSidebarActivityTargetChange = (target: LearnActivityTarget | null) => {
    if (target !== null) {
      const active = workspaceLayoutElement?.ownerDocument.activeElement;
      activityOpenerRef.current = active instanceof HTMLElement ? active : null;
      activityOpenedFromWritingRef.current = false;
    }
    setActivityTarget(target);
  };
  const courseWriting = useLearnCourseWriting({
    environmentId,
    projectId,
    tree: tree && { ...tree, hasMaterial: materials.hasMaterial },
    tutor,
    onStageSent: openThreadChat,
    onCourseChanged: () => {
      if (tree) void refreshTree(tree.courseId);
    },
    onOpenActivity: environmentId !== null ? openWritingActivity : undefined,
  });
  const activityOpen = activityTarget !== null;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- restores keyboard focus to the trigger when closing creation activity
  useLayoutEffect(() => {
    const wasOpen = wasActivityOpenRef.current;
    wasActivityOpenRef.current = activityOpen;
    if (!wasOpen || activityOpen) return;
    const opener = activityOpenerRef.current;
    const openedFromWriting = activityOpenedFromWritingRef.current;
    activityOpenerRef.current = null;
    activityOpenedFromWritingRef.current = false;
    const doc = workspaceLayoutElement?.ownerDocument ?? document;
    const active = doc.activeElement;
    if (active !== null && active !== doc.body && active !== doc.documentElement) {
      return;
    }
    if (opener && opener.isConnected && !opener.hasAttribute("disabled") && opener.offsetParent) {
      opener.focus();
      return;
    }
    if (openedFromWriting) {
      workspaceLayoutElement
        ?.querySelector<HTMLElement>('[data-testid="learn-course-writing-action"]:not([disabled])')
        ?.focus();
    }
  }, [activityOpen, workspaceLayoutElement]);
  if (threadsAvailable && !tutorOpen && activityTarget !== null) {
    setActivityTarget(null);
  }
  const detailsShown =
    effectiveDetailsOpen && tree !== null && workspaceRoot !== null && !notebookShown;
  // The map always knows what the card covers, so that it can show a node beside it.
  const mapInset = detailsShown && !isNarrowViewport ? DETAILS_INSET : 0;
  const detailsInset = detailsAsPopup ? 0 : mapInset;
  const blockedNode =
    nodeDoc && ungradedCheck(nodeDoc) === "environment_blocked" ? nodeDoc.slug : undefined;
  const editablePath =
    nodeDoc?.exercisePath &&
    hasLearnServerCheck(nodeDoc) &&
    !nodeDoc.fileCheck &&
    !nodeDoc.assessmentCapability?.hasFileCheck &&
    nodeDoc.status !== "locked" &&
    !isLearnNativeAppExercise(nodeDoc)
      ? nodeDoc.exercisePath
      : null;
  const editorOpen = Boolean(environmentId && editablePath && editorSlug === nodeDoc?.slug);
  const openExerciseButton =
    nodeDoc && editablePath && environmentId && !editorOpen ? (
      <Button size="xs" variant="outline" onClick={() => setEditorSlug(nodeDoc.slug)}>
        <T>Open exercise</T>
      </Button>
    ) : null;
  const hintBarStyle =
    detailsInset > 0
      ? ({ "--learn-lesson-inset-right": `${detailsInset + 16}px` } as CSSProperties)
      : undefined;
  const lessonUnmet =
    tree && lessonShown && selected
      ? unmetLearnPrerequisites(selected, new Map(tree.nodes.map((node) => [node.slug, node])))
      : [];
  const routeSlugs = mapMode === "path" ? followedRouteSlugs : [];
  const lessonStepSlugs =
    tree && lessonShown
      ? (routeSlugs.length > 0
          ? routeSlugs.flatMap((slug) => tree.nodes.find((node) => node.slug === slug) ?? [])
          : buildLearnTreeDisplayRows(tree.nodes, null).map((row) => row.node)
        )
          .filter((node) => node.slug === selected?.slug || !isLearnStepUnavailable(node))
          .map((node) => node.slug)
      : [];
  const selectedKind = selected ? resolveLearnNodeKind(selected) : null;
  const lessonPractice =
    tree && lessonShown && selected && selectedKind === "article"
      ? findLearnPracticeNode(tree.nodes, selected.slug)
      : undefined;
  const lessonCompanion =
    tree && lessonShown && selected && selectedKind === "hands-on" && selected.companionOf
      ? tree.nodes.find((node) => node.slug === selected.companionOf)
      : undefined;
  const lessonNextSlug =
    tree && lessonShown && selected
      ? learnContinueSlug(routeChosen && routeSlugs.length > 0 ? { nodes: tree.nodes } : tree, {
          routeSlugs,
          from: selected.slug,
          // The practice and Reread cards already offer these.
          skip: [lessonPractice?.slug, lessonCompanion?.slug].filter(
            (slug): slug is string => slug !== undefined,
          ),
        })
      : null;
  const lessonNext = tree?.nodes.find((node) => node.slug === lessonNextSlug);
  const lessonRouteIndex = selected ? routeSlugs.indexOf(selected.slug) : -1;
  const lessonUnlocked =
    tree &&
    selected &&
    lastUnlock?.courseId === tree.courseId &&
    lastUnlock.fromSlug === selected.slug
      ? tree.nodes.filter((node) => lastUnlock.slugs.includes(node.slug))
      : [];
  const lessonJournalProposals =
    tree && nodeDoc
      ? (tree.pendingJournalProposals ?? []).filter(
          (proposal) => proposal.nodeSlug === undefined || proposal.nodeSlug === nodeDoc.slug,
        )
      : [];
  const lessonClusterTestOut = (() => {
    if (!tree || !nodeDoc || !nodeDoc.cluster) return undefined;
    const cluster = tree.clusters?.find((candidate) => candidate.id === nodeDoc.cluster);
    const members = tree.nodes.filter((candidate) => candidate.cluster === nodeDoc.cluster);
    const eligibleCount = members.filter(
      (candidate) =>
        candidate.status !== "owned" &&
        candidate.hasCheck &&
        (candidate.cognitiveType === "memory" ||
          candidate.cognitiveType === "concept" ||
          (candidate.cognitiveType === undefined && candidate.kind === "quiz")),
    ).length;
    if (eligibleCount === 0) return undefined;
    // Only unowned procedure/design nodes "still need" their real check or explain-back.
    const excludedProcedureCount = members.filter(
      (candidate) => candidate.status !== "owned" && candidate.cognitiveType === "procedure",
    ).length;
    const excludedDesignCount = members.filter(
      (candidate) => candidate.status !== "owned" && candidate.cognitiveType === "design",
    ).length;
    const clusterId = nodeDoc.cluster;
    return {
      clusterTitle: cluster?.title ?? clusterId,
      eligibleCount,
      excludedProcedureCount,
      excludedDesignCount,
      canTestOut: permissions.canTestOutCluster,
      unassisted: nodeDoc.hintLevel === 0 && !quickHelp.active,
      busy: busyId === clusterId,
      onTestOut: (score: number) => void testOutCluster(clusterId, score, true),
    };
  })();

  const threadsShown = tutorOpen && threadsAvailable;
  if (maximizeRequested && (!threadsShown || shouldUseRightPanelSheet)) setMaximizeRequested(false);
  const rightPanelMaximized = maximizeRequested && threadsShown && !shouldUseRightPanelSheet;
  const threadsPresence = usePanelPresence(
    threadsShown,
    projectId,
    panelAnimationsActive,
    projectId,
    panelAnimationDurationMs,
  );
  const threadsPresent = threadsPresence.present;
  const rightPanelControlsInPanel = shouldUseRightPanelSheet && threadsPresent && threadsShown;
  const rightPanelControlsAtRoot = threadsPresent && !shouldUseRightPanelSheet;
  const inlineRightPanelOwnsTitleBar = threadsShown && !shouldUseRightPanelSheet;
  const handsOnControls = {
    active: overlay.active,
    activeNodeSlug: handsOnNodeSlug,
    activeNodeTitle: tree?.nodes.find((node) => node.slug === handsOnNodeSlug)?.title ?? null,
    onStart: () => void startHandsOn(),
    onStop: () => void stopHandsOn(),
    onShow:
      overlay.active && !handsOnPreviewOpen && !hasDesktopLearnOverlay()
        ? () => useLearnStudioStore.getState().setHandsOnPreviewOpen(true)
        : undefined,
  };

  const pathLabel = <T context="a learning path through the course map">Path</T>;
  const graphLabel = <T>Graph</T>;
  const notebookLabel = <T>Notebook</T>;
  // Opening or closing the panel moves the toggle, which would drop its focus to the body.
  const toggleHadFocus = useRef(false);
  const keepToggleFocus = (toggle: HTMLButtonElement | null) => {
    if (!toggle) return;
    const { ownerDocument } = toggle;
    if (toggleHadFocus.current && ownerDocument.activeElement === ownerDocument.body) {
      toggle.focus({ preventScroll: true });
    }
    toggleHadFocus.current = false;
    return () => {
      toggleHadFocus.current = ownerDocument.activeElement === toggle;
      // A move puts the new toggle in place at once. One that appears later must not take focus.
      queueMicrotask(() => {
        toggleHadFocus.current = false;
      });
    };
  };
  const threadsToggle = threadsAvailable ? (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label={threadsShown ? gt`Hide conversations` : gt`Show conversations`}
      side="bottom"
    >
      <Toggle
        ref={keepToggleFocus}
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={threadsShown}
        onPressedChange={(pressed) => useLearnStudioStore.getState().setTutorOpen(pressed)}
        aria-label={threadsShown ? gt`Hide conversations` : gt`Show conversations`}
        data-right-panel-toggle
        variant="ghost"
        size="sm"
      >
        <PanelRightIcon className="size-4" />
      </Toggle>
    </SharedTooltipTrigger>
  ) : null;
  const titlebarControls = threadsToggle ? (
    <WorkspaceTitlebarControls
      showMaximizeControl={!shouldUseRightPanelSheet}
      rightPanelOpen={threadsShown}
      animationsActive={panelAnimationsActive}
      maximized={rightPanelMaximized}
      onToggleMaximized={() => setMaximizeRequested(!rightPanelMaximized)}
      maximizeShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggleMaximized")}
    >
      {threadsToggle}
    </WorkspaceTitlebarControls>
  ) : null;

  const lessonTitle = lessonShown ? (selected?.title ?? null) : null;
  const heading = (
    <LearnHeading hasSidebar>
      <LearnLibraryCrumb />
      {tree ? (
        <>
          <LearnBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem
            current={lessonTitle === null}
            className={lessonTitle === null ? "min-w-10 flex-1" : "min-w-0 shrink"}
          >
            {lessonTitle === null ? (
              <WorkspaceBreadcrumbText>{tree.title}</WorkspaceBreadcrumbText>
            ) : (
              <LearnBreadcrumbButton onClick={backToMap}>{tree.title}</LearnBreadcrumbButton>
            )}
          </WorkspaceBreadcrumbItem>
          {lessonTitle !== null ? (
            <>
              <LearnBreadcrumbSeparator />
              <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
                <WorkspaceBreadcrumbText>{lessonTitle}</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
            </>
          ) : null}
        </>
      ) : null}
    </LearnHeading>
  );
  const content = (
    <LearnQuickHelpContext value={quickHelp}>
      <div
        ref={setWorkspaceLayoutElement}
        className="relative flex h-dvh min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
      >
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {courseWriting?.announcement ?? ""}
        </p>
        {rightPanelControlsAtRoot ? titlebarControls : null}
        <div
          ref={observeStage}
          className={cn(
            "flex min-h-0 min-w-0 flex-col overflow-x-hidden",
            rightPanelMaximized ? "w-0 flex-none" : "flex-1",
          )}
          inert={rightPanelMaximized}
        >
          <WorkspacePageHeader
            data-slot="learn-workspace-header"
            data-testid="learn-workspace-header"
            electron={isElectron}
            reserveNativeControls={isElectron && !inlineRightPanelOwnsTitleBar}
            hasSidebar
            className="@container/learn-topbar relative justify-between max-sm:gap-1"
          >
            {isElectron && rightPanelControlsAtRoot ? (
              <span
                aria-hidden
                className="pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] w-16 [-webkit-app-region:no-drag]"
              />
            ) : null}
            {!rightPanelControlsAtRoot && !rightPanelControlsInPanel ? titlebarControls : null}
            {heading}
            {returnTarget ? (
              <Button
                size="xs"
                variant="outline"
                data-testid="learn-connected-return"
                className="relative z-10 shrink-0 [-webkit-app-region:no-drag]"
                onClick={returnToPreviousCourse}
              >
                <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
                <span className="max-w-44 truncate">
                  {gt`Back to ${{ course: returnTarget.fromCourseTitle }}`}
                </span>
              </Button>
            ) : null}
            <div
              className={cn(
                "relative z-10 flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag] max-sm:gap-0.5",
                // Clears the panel toggle that floats over this header at the window's top right.
                threadsAvailable && !inlineRightPanelOwnsTitleBar && "pr-9",
              )}
            >
              {tree && !lessonShown ? (
                <>
                  <ToggleGroup
                    aria-label={gt`Course view`}
                    className="grid w-fit shrink-0 auto-cols-fr grid-flow-col"
                    value={[notebookShown ? "notebook" : mapMode]}
                    onValueChange={([next]) => {
                      if (next === "path" || next === "graph") changeCourseView(next);
                      else if (next === "notebook") openNotebook();
                    }}
                  >
                    <SharedTooltipTrigger
                      side="bottom"
                      label={pathLabel}
                      render={<ToggleGroupItem value="path" />}
                    >
                      <RouteIcon aria-hidden="true" className="size-3.5" />
                      <span className="@max-[38rem]/learn-topbar:sr-only">{pathLabel}</span>
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      side="bottom"
                      label={graphLabel}
                      render={<ToggleGroupItem value="graph" />}
                    >
                      <NetworkIcon aria-hidden="true" className="size-3.5" />
                      <span className="@max-[38rem]/learn-topbar:sr-only">{graphLabel}</span>
                    </SharedTooltipTrigger>
                    {notebook !== null && onViewChange !== undefined ? (
                      <SharedTooltipTrigger
                        side="bottom"
                        label={notebookLabel}
                        render={<ToggleGroupItem value="notebook" />}
                      >
                        <NotebookTextIcon aria-hidden="true" className="size-3.5" />
                        <span className="@max-[38rem]/learn-topbar:sr-only">{notebookLabel}</span>
                        {notebook.items !== undefined && notebook.items.length > 0 ? (
                          <span className="tabular-nums opacity-70">{notebook.items.length}</span>
                        ) : null}
                      </SharedTooltipTrigger>
                    ) : null}
                  </ToggleGroup>
                </>
              ) : null}
              {tree && !lessonShown ? (
                <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border/65" />
              ) : null}
              {tree && !notebookShown ? (
                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={
                    effectiveDetailsOpen
                      ? gt`Hide course details`
                      : courseWriting?.detailsButtonSummary
                        ? gt`Show course details, ${{ status: courseWriting.detailsButtonSummary }}`
                        : gt`Show course details`
                  }
                  side="bottom"
                >
                  <Toggle
                    ref={detailsToggleRef}
                    className="relative shrink-0 [-webkit-app-region:no-drag]"
                    pressed={effectiveDetailsOpen}
                    onPressedChange={setEffectiveDetailsOpen}
                    aria-label={
                      effectiveDetailsOpen
                        ? gt`Hide course details`
                        : courseWriting?.detailsButtonSummary
                          ? gt`Show course details, ${{ status: courseWriting.detailsButtonSummary }}`
                          : gt`Show course details`
                    }
                    variant="ghost"
                    size="sm"
                  >
                    <SquareMenuIcon className="size-4" />
                    {!effectiveDetailsOpen &&
                    courseWriting !== null &&
                    courseWriting.detailsIndicator !== "none" ? (
                      <span
                        aria-hidden="true"
                        data-testid="learn-details-writing-dot"
                        data-indicator={courseWriting.detailsIndicator}
                        className={cn(
                          "absolute top-1 right-1 size-1.5 rounded-full",
                          courseWriting.detailsIndicator === "attention"
                            ? "bg-warning"
                            : courseWriting.detailsIndicator === "writing"
                              ? "bg-primary"
                              : "bg-primary/55",
                        )}
                      />
                    ) : null}
                  </Toggle>
                </SharedTooltipTrigger>
              ) : null}
              {showTerminalToggle ? (
                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={
                    terminal.available
                      ? terminalShortcutLabel
                        ? gt`Toggle terminal drawer (${{ shortcut: terminalShortcutLabel }})`
                        : gt`Toggle terminal drawer`
                      : gt`Terminal drawer is unavailable`
                  }
                  side="bottom"
                >
                  <Toggle
                    className="shrink-0 [-webkit-app-region:no-drag]"
                    pressed={terminal.open}
                    onPressedChange={() => void terminal.toggle()}
                    aria-label={gt`Toggle terminal drawer`}
                    variant="ghost"
                    size="sm"
                    disabled={!terminal.available}
                  >
                    <PanelBottomIcon className="size-4" />
                  </Toggle>
                </SharedTooltipTrigger>
              ) : null}
            </div>
          </WorkspacePageHeader>

          {tree && permissions.canPreflight && blockedNode ? (
            <LearnPreflightBanner
              key={tree.courseId + (blockedNode ?? "")}
              tree={tree}
              client={client}
              blockedNode={blockedNode}
            />
          ) : null}
          {tree ? (
            <LearnResultsNotices
              environmentId={environmentId}
              issue={tree.resultsIssue}
              resultsKey={tree.resultsKey}
              unsaved={unsaved}
              workspaceRoot={workspaceRoot}
            />
          ) : null}
          {error && tree ? (
            <div role="alert" className="shrink-0 px-5 py-1.5 text-xs text-destructive">
              {error}
            </div>
          ) : null}
          {!lessonShown && !notebookShown && tree && !tree.resultsIssue ? (
            <LearnFinalProjectBanner
              tree={tree}
              canStart={permissions.canStartCapstoneChallenge}
              canCancel={permissions.canCancelCapstoneChallenge}
              busy={finalProjectBusy}
              notNow={finalProjectNotNow}
              onNotNow={() => setFinalProjectNotNow(true)}
              onStart={(slug) => void startFinalProject(slug)}
              onCancel={() => void changeFinalProject(client.cancelCapstoneChallenge)}
              onOpenLesson={openLesson}
            />
          ) : null}
          {!lessonShown && !notebookShown && tree?.pendingSuggestions && !tree.resultsIssue ? (
            <LearnSuggestionsBanner
              tree={tree}
              suggestions={tree.pendingSuggestions}
              canResolve={permissions.canResolvePatch}
              busyPatchId={busyPatchId}
              onResolve={(patch, action) => void resolveSuggestion(patch, action)}
            />
          ) : null}
          {!lessonShown && !notebookShown && freshness ? (
            <LearnFreshnessBanner freshness={freshness} />
          ) : null}
          {!lessonShown && !notebookShown && showPretestBanner ? (
            <div
              data-testid="learn-pretest-banner"
              className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-card/85 px-5 py-2.5 text-xs"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium text-foreground">
                  <T>Already know some of this?</T>
                </p>
                <p className="text-muted-foreground">
                  <T>
                    Take a short check to skip concepts you know. Hands-on exercises still need a
                    real check.
                  </T>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="xs"
                  data-testid="learn-pretest-start"
                  disabled={dismissingPretest}
                  onClick={() => setPretestOpen(true)}
                >
                  <T>Check what I know</T>
                </Button>
                {permissions.canDismissPretest ? (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    data-testid="learn-pretest-skip"
                    disabled={dismissingPretest}
                    onClick={() => void dismissPretest()}
                  >
                    <T>Skip</T>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div data-slot="learn-stage" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {lessonShown && nodeDoc && nodeDoc.status !== "locked" ? (
              <Dialog
                open={mode === "reflect"}
                onOpenChange={(open) => {
                  if (!open) useLearnStudioStore.getState().setStudioMode("do");
                }}
              >
                <LearnReflection
                  key={nodeDoc.slug}
                  node={nodeDoc}
                  {...evidenceActions}
                  onResume={() => useLearnStudioStore.getState().setStudioMode("do")}
                  onOpenQuizAttempt={openQuiz}
                />
              </Dialog>
            ) : null}
            {lessonShown && workspaceRoot ? (
              <div
                className="flex min-h-0 flex-1 flex-col"
                onPointerDown={() => setDetailsPopupOpen(false)}
              >
                <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                  <LearnLessonReader
                    lessonTools={
                      nodeDoc ? (
                        <LearnLessonTools
                          inReader
                          key={nodeDoc.courseId + ":" + nodeDoc.slug}
                          node={nodeDoc}
                          courseTargetApp={tree?.targetApp}
                          environmentId={environmentId}
                          tutor={tutor}
                          readLearnContext={readLearnContext}
                          onOpenTutor={openThreadChat}
                          onPracticeHere={
                            canOpenPracticeTab
                              ? (url) => setPracticeTab({ courseId: nodeDoc.courseId, url })
                              : undefined
                          }
                        />
                      ) : null
                    }
                    {...evidenceActions}
                    // A fresh reader per node: the scroll position and quiz attempt start over.
                    key={selected?.slug}
                    node={nodeDoc}
                    loading={activeSlug !== null && nodeDoc === null && error === null}
                    workspaceRoot={workspaceRoot}
                    environmentId={environmentId}
                    defaultSheetOpen={depthPresentation.defaultSheetOpen}
                    canProposePatch={permissions.canProposePatch}
                    canResolvePatch={permissions.canResolvePatch}
                    submittingProposal={submittingProposal}
                    busyPatchId={busyPatchId}
                    onSelectNode={selectNode}
                    onProposePatch={proposePatch}
                    onResolvePatch={(patchId, action) => void resolvePatch(patchId, action)}
                    onReanchorPatch={(patchId, anchor) => resolvePatch(patchId, "reanchor", anchor)}
                    unmetPrerequisites={lessonUnmet}
                    unlockCheck={
                      nodeDoc?.canUnlockByCheck &&
                      selectedLocked &&
                      !tree?.resultsIssue &&
                      permissions.canGetUnlockCheck &&
                      permissions.canUnlockByCheck ? (
                        <LearnUnlockCheck
                          key={activePracticeLessonKey}
                          input={{ workspaceRoot, ...learnLessonRef(nodeDoc) }}
                          commands={client}
                          onUnlocked={(updated) => {
                            if (!isCurrentCourse()) return;
                            setError(null);
                            applyTree(updated);
                          }}
                        />
                      ) : undefined
                    }
                    needsRepair={selected !== null && learnStepNeedsRepair(selected)}
                    disagreement={
                      sourceConflicts && lessonConflicts.length > 0
                        ? { count: lessonConflicts.length, review: sourceConflicts.review }
                        : undefined
                    }
                    insetRight={detailsInset}
                    clearInsetAtLg={
                      editorOpen ||
                      (canOpenPracticeTab &&
                        nodeDoc !== null &&
                        practiceTab !== null &&
                        practiceTab.courseId === nodeDoc.courseId)
                    }
                    showMasteryRule={!detailsShown || detailsAsPopup}
                    onSubmitQuizResult={
                      permissions.canRecordExternalCheck && nodeDoc?.status !== "locked"
                        ? (quiz) => void recordQuizResult(quiz)
                        : undefined
                    }
                    submittingQuiz={nodeDoc !== null && busyId === nodeDoc.slug}
                    quizOpenRequest={
                      quizOpenRequest !== null &&
                      nodeDoc !== null &&
                      quizOpenRequest.courseId === nodeDoc.courseId &&
                      quizOpenRequest.nodeSlug === nodeDoc.slug
                        ? quizOpenRequest
                        : undefined
                    }
                    onQuizOpenRequestHandled={(seq) =>
                      setQuizOpenRequest((current) => (current?.seq === seq ? null : current))
                    }
                    clusterTestOut={lessonClusterTestOut}
                    journalProposals={lessonJournalProposals}
                    canResolveJournal={
                      permissions.canAppendJournal && permissions.canRemoveJournalEntry
                    }
                    busyJournalId={busyId}
                    onAcceptJournalProposal={(proposal) => void acceptJournalProposal(proposal)}
                    onDiscardJournalProposal={(proposalId) => void removeJournalEntry(proposalId)}
                    onConfirmWidgetResult={
                      permissions.canRecordExternalCheck && nodeDoc?.status !== "locked"
                        ? recordLessonCheck
                        : undefined
                    }
                    twinRep={{ canStartTwinRep, startingTwinRep, startTwinRep }}
                    rechecking={nodeDoc !== null && busyId === nodeDoc.slug}
                    onRecheck={(() => {
                      if (
                        !nodeDoc ||
                        (nodeDoc.status !== "owned" && nodeDoc.status !== "assisted") ||
                        (!nodeDoc.checkChangedSincePass && nodeDoc.lastRecheckFailure === undefined)
                      ) {
                        return undefined;
                      }
                      if (nodeDoc.quiz?.questions.length) {
                        return permissions.canRecordExternalCheck
                          ? () => openQuiz(nodeDoc.slug)
                          : undefined;
                      }
                      if (!canRunSelectedCheck) return undefined;
                      if (
                        isLearnObservationCheck(nodeDoc) &&
                        handsOnNodeSlug !== nodeDoc.slug &&
                        canSnapWindow() &&
                        environmentId !== null &&
                        tutorEnabled
                      ) {
                        return () => void snapWindowForCheck();
                      }
                      return () => void runCheck();
                    })()}
                    handsOnCard={
                      selectedHandsOnEligible
                        ? {
                            ref: (element) => {
                              if (!element || pendingPractice.current !== nodeDoc?.slug) return;
                              pendingPractice.current = null;
                              element.scrollIntoView({ block: "center" });
                            },
                            courseTargetApp: tree?.targetApp,
                            depth: shownDepth,
                            handsOn: handsOnControls,
                            canRunCheck: canRunSelectedCheck,
                            checking: nodeDoc !== null && busyId === nodeDoc.slug,
                            onRunCheck: () => void runCheck(),
                            onSnapWindowForCheck:
                              canSnapWindow() && environmentId !== null && tutorEnabled
                                ? () => void snapWindowForCheck()
                                : undefined,
                            fileCheck: { check: runUploadedFileCheck, onChecked: applyCheckedNode },
                            onPracticeHere:
                              canOpenPracticeTab && nodeDoc
                                ? (url) => setPracticeTab({ courseId: nodeDoc.courseId, url })
                                : undefined,
                          }
                        : undefined
                    }
                    cluster={tree && nodeDoc ? findLearnCluster(tree, nodeDoc.cluster) : undefined}
                    practice={
                      lessonPractice
                        ? {
                            slug: lessonPractice.slug,
                            title: lessonPractice.title,
                            // An optional drill, or one already passed, never outranks the main path.
                            leads:
                              !isLearnNodeDone(lessonPractice) &&
                              (resolveLearnNodeRole(lessonPractice) !== "side" ||
                                routeSlugs.includes(lessonPractice.slug)),
                          }
                        : undefined
                    }
                    companion={lessonCompanion}
                    next={
                      lessonNext
                        ? {
                            slug: lessonNext.slug,
                            title: lessonNext.title,
                            kind: resolveLearnNodeKind(lessonNext),
                          }
                        : undefined
                    }
                    routeActive={routeSlugs.length > 0}
                    routeStep={
                      lessonRouteIndex < 0
                        ? undefined
                        : { current: lessonRouteIndex + 1, total: routeSlugs.length }
                    }
                    onMoveOn={selected ? () => void markRead(selected.slug) : undefined}
                    onBackToMap={backToMap}
                    unlocked={lessonUnlocked}
                    practiceRunAfter={
                      nodeDoc?.status === "locked" && lessonUnmet.length > 0
                        ? lessonUnmet.map((prereq) => prereq.title).join(", ")
                        : undefined
                    }
                    onAskTutorAboutQuiz={
                      tutorEnabled && tutorNodeContext
                        ? ({ question, answer }) =>
                            askTutor({
                              prompt: buildAskTutorQuizMissPrompt({
                                ...tutorNodeContext,
                                question: question.prompt,
                                answer,
                                explanation: question.explanation,
                                misconceptionTag: question.misconceptionTag,
                              }),
                              titleSeed: `Quiz: ${learnPassageTitle(question.prompt)}`,
                            })
                        : undefined
                    }
                    onRewriteSelection={
                      tutorEnabled && tutorNodeContext
                        ? (anchor, instruction) =>
                            askTutor({
                              prompt: buildRewriteSelectionPrompt({
                                ...tutorNodeContext,
                                anchor,
                                instruction,
                              }),
                              titleSeed: `Rewrite: ${learnPassageTitle(anchor.text)}`,
                            })
                        : undefined
                    }
                    notes={notes}
                    simplifier={simplifier}
                    onAskTutor={
                      tutorEnabled && tutorNodeContext
                        ? (anchor) =>
                            askTutor({
                              prompt: buildAskTutorSelectionPrompt({
                                ...tutorNodeContext,
                                selectedText: anchor.text,
                                headingPath: anchor.headingPath,
                                exercisePath: nodeDoc?.exercisePath,
                              }),
                              titleSeed: `Explain: ${learnPassageTitle(anchor.text)}`,
                            })
                        : undefined
                    }
                  />
                  {editorOpen && environmentId && editablePath && nodeDoc ? (
                    <div
                      className="flex min-h-0 min-w-0 flex-1 flex-col border-l md:pe-(--learn-lesson-inset-right)"
                      style={
                        detailsInset > 0
                          ? ({ "--learn-lesson-inset-right": `${detailsInset}px` } as CSSProperties)
                          : undefined
                      }
                    >
                      <Suspense fallback={null}>
                        <LearnExerciseEditor
                          environmentId={environmentId}
                          cwd={workspaceRoot}
                          relativePath={editablePath}
                          hasCheck={nodeDoc.hasCheck}
                          canRunCheck={canRunSelectedCheck}
                          runningCheck={busyId === nodeDoc.slug}
                          onSaveAndCheck={() => void runCheck()}
                          onClose={() => setEditorSlug(null)}
                        />
                      </Suspense>
                    </div>
                  ) : null}
                  {canOpenPracticeTab &&
                  environmentId &&
                  workspaceRoot &&
                  nodeDoc &&
                  practiceTab !== null &&
                  practiceTab.courseId === nodeDoc.courseId ? (
                    <Suspense fallback={null}>
                      <LearnPracticeTab
                        key={`${environmentId}:${nodeDoc.courseId}`}
                        environmentId={environmentId}
                        courseId={nodeDoc.courseId}
                        url={practiceTab.url}
                        visible={!background}
                        lessonSlug={nodeDoc.slug}
                        lessonKey={activePracticeLessonKey}
                        targetModelSelection={practiceTutorModelSelection}
                        targetModelLabel={practiceTutorModelLabel}
                        canShowTutor={canShowPracticeTutor && nodeDoc.status !== "locked"}
                        canCheckWithPicture={nodeDoc.status !== "locked" && nodeDoc.hasCheck}
                        onReviewSnapshot={async (request) => {
                          const targetEnvironmentId = environmentId;
                          const targetWorkspaceRoot = workspaceRoot;
                          const targetCourseId = nodeDoc.courseId;
                          const targetResultsKey = nodeDoc.resultsKey ?? tree?.resultsKey;
                          const targetLessonKey = activePracticeLessonKey;
                          const targetLessonRef = learnLessonRef(nodeDoc);
                          const targetSelection =
                            request.modelSelection ?? practiceTutorModelSelection;
                          const isSameMountedCourse = (
                            ctx: typeof activePracticeContextRef.current,
                          ) =>
                            ctx.mounted &&
                            ctx.environmentId === targetEnvironmentId &&
                            isSameLearnWorkspaceRoot(ctx.workspaceRoot, targetWorkspaceRoot) &&
                            ctx.courseId === targetCourseId &&
                            (targetResultsKey === undefined ||
                              ctx.resultsKey === undefined ||
                              ctx.resultsKey === targetResultsKey);
                          const runSnapshotReview = () =>
                            client.reviewPracticeSnapshot({
                              workspaceRoot: targetWorkspaceRoot,
                              ...targetLessonRef,
                              imageBase64: request.imageBase64,
                              mimeType: request.mimeType,
                              ...(request.learnerQuestion === undefined
                                ? {}
                                : { learnerQuestion: request.learnerQuestion }),
                              recordAsCheck: request.recordAsCheck,
                              ...(targetSelection === undefined
                                ? {}
                                : { modelSelection: targetSelection }),
                            });
                          const result = request.recordAsCheck
                            ? await unsaved.checkInOrder(
                                targetLessonRef.nodeSlug,
                                runSnapshotReview,
                              )
                            : await runSnapshotReview();
                          if (result.ok && result.data.node) {
                            const current = activePracticeContextRef.current;
                            if (!isSameMountedCourse(current)) {
                              return result;
                            }
                            const checked = result.data.node;
                            const sameLesson = current.lessonKey === targetLessonKey;
                            if (sameLesson) {
                              celebrateLearnCheck(
                                nodeDoc.slug === checked.slug
                                  ? nodeDoc.status
                                  : tree?.nodes.find((candidate) => candidate.slug === checked.slug)
                                      ?.status,
                                checked.status,
                              );
                              cacheNodeDoc(checked);
                              reflectVerdict(checked);
                            }
                            const refreshResult = await client.getTree({
                              workspaceRoot: targetWorkspaceRoot,
                              courseId: checked.courseId,
                            });
                            if (
                              refreshResult.ok &&
                              isSameMountedCourse(activePracticeContextRef.current)
                            ) {
                              applyTree(refreshResult.data, sameLesson ? checked.slug : undefined);
                            }
                          }
                          return result;
                        }}
                        onClose={() => setPracticeTab(null)}
                      />
                    </Suspense>
                  ) : null}
                </div>
                {nodeDoc && nodeDoc.status !== "locked" ? (
                  <LearnFailureHelp
                    node={nodeDoc}
                    busy={hintPending}
                    showHint={hintsInHelp}
                    onHint={permissions.canRequestHint ? () => void requestHint() : undefined}
                    onExplain={
                      tutorEnabled && tutorNodeContext
                        ? () =>
                            askTutor({
                              prompt: buildDifferentExplanationPrompt({
                                ...tutorNodeContext,
                                exercisePath: nodeDoc.exercisePath,
                                failures: nodeDoc.failureEscalation?.consecutiveFailures ?? 0,
                              }),
                              titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
                            })
                        : undefined
                    }
                    onReview={openLesson}
                    onDismiss={
                      permissions.canDismissEscalation ? () => void dismissFailureHelp() : undefined
                    }
                    className="border-t border-border/70 bg-card/85 px-4 py-2 md:pe-(--learn-lesson-inset-right)"
                    style={hintBarStyle}
                  >
                    {hintsInHelp ? openExerciseButton : null}
                  </LearnFailureHelp>
                ) : null}
                {nodeDoc &&
                nodeDoc.status !== "locked" &&
                !hintsInHelp &&
                (nodeDoc.hasCheck || nodeDoc.wager || nodeDoc.assessmentCapability?.wager) &&
                (!nodeDoc.quiz || nodeDoc.hints.length > 0) ? (
                  <div
                    className="flex flex-wrap items-center gap-2.5 border-t border-border/70 bg-background/80 px-4 py-2 text-xs md:pe-(--learn-lesson-inset-right)"
                    style={hintBarStyle}
                  >
                    <LightbulbIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <p className="max-h-24 min-w-32 flex-1 overflow-auto whitespace-pre-wrap text-muted-foreground">
                      {nodeDoc.hints.find((h) => h.level === nodeDoc.hintLevel)?.text ?? (
                        <T>Stuck? Ask for a hint.</T>
                      )}
                    </p>
                    {openExerciseButton}
                    {nodeDoc.quiz ? null : (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!canRequestSelectedHint || hintPending}
                        onClick={() => void requestHint()}
                      >
                        {nodeDoc.hintLevel ? <T>Next hint</T> : <T>Show a hint</T>}
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
            ) : notebookShown && workspaceRoot !== null ? (
              <>
                <h1 className="sr-only">{tree.title}</h1>
                <LearnNotebookView
                  key={tree.courseId}
                  tree={tree}
                  notebook={notebook}
                  environmentId={environmentId}
                  cwd={workspaceRoot}
                  place={notebookPlace}
                  onPlaceChange={(change) =>
                    setNotebookPlace((current) => ({ ...current, ...change }))
                  }
                  onOpenLesson={(slug) => {
                    const target =
                      slug ??
                      learnContinueSlug({ nodes: tree.nodes }, { routeSlugs: mapSteps }) ??
                      selectedSlug ??
                      tree.nodes[0]?.slug;
                    if (target !== undefined) openLesson(target);
                  }}
                  onOpenDraft={(draftId) => {
                    if (environmentId === null) return;
                    void navigate({
                      to: "/learn/new",
                      search: { env: environmentId, draft: draftId },
                    });
                  }}
                  onShowNote={(note, { reattach }) => {
                    if (note.nodeSlug === undefined) return;
                    openLesson(note.nodeSlug);
                    setNoteTarget({ noteId: note.id, reattach, slug: note.nodeSlug });
                  }}
                />
              </>
            ) : tree ? (
              <>
                <h1 className="sr-only">{tree.title}</h1>
                {connected.enabled && tree.courseUid && mapMode === "path" ? (
                  <LearnConnectedCoursesControl
                    environmentId={environmentId}
                    courseUid={tree.courseUid}
                    courses={connected.courses}
                    materials={materials.list?.materials ?? []}
                    computerLabel={connected.computerLabel}
                    linkedSourceIds={linkedConnectedSourceIds}
                    updatingSourceIds={updatingConnectedSourceIds}
                    connecting={connectingCourse}
                    canConnect={canChangeMaterial}
                    canUpdate={canUpdateConnectedCourse}
                    canRemove={canChangeMaterial}
                    onOpenConnect={
                      materials.list === undefined ? () => void materials.refresh() : undefined
                    }
                    onConnectCourse={
                      canChangeMaterial ? (course) => void connectCourse(course) : undefined
                    }
                    onShowOnMap={showConnectedCourseOnMap}
                    onGoToCourse={goToConnectedCourse}
                    onUpdateCourse={
                      canUpdateConnectedCourse
                        ? (course) => void updateConnectedCourse(course)
                        : undefined
                    }
                    onRemoveCourse={
                      canChangeMaterial
                        ? (course) => setRemovingConnectedCourse({ ...course, open: true })
                        : undefined
                    }
                  />
                ) : null}
                <LearnSkillTreeCanvas
                  environmentId={environmentId}
                  controlsHost={detailsShown ? mapControls : null}
                  graphControlsHost={detailsShown ? graphControls : null}
                  mode={mapMode}
                  footerHost={detailsShown ? mapFooter : null}
                  onModeChange={changeMapMode}
                  tree={tree}
                  selectedSlug={activeSlug}
                  connectedCourses={connected.enabled ? connected.courses : undefined}
                  openConnectedSourceIds={connected.enabled ? connected.openSourceIds : undefined}
                  updatingConnectedSourceIds={
                    connected.enabled ? updatingConnectedSourceIds : undefined
                  }
                  revealConnectedCourseRequest={
                    connected.enabled ? connectedRevealRequest : undefined
                  }
                  onToggleConnectedCourse={connected.enabled ? connected.setCourseOpen : undefined}
                  onGoToConnectedCourse={connected.enabled ? goToConnectedCourse : undefined}
                  onUpdateConnectedCourse={
                    connected.enabled && canUpdateConnectedCourse
                      ? (course) => void updateConnectedCourse(course)
                      : undefined
                  }
                  onRemoveConnectedCourse={
                    connected.enabled && canChangeMaterial
                      ? (course) => setRemovingConnectedCourse({ ...course, open: true })
                      : undefined
                  }
                  onCheckConnectedCourse={
                    connected.enabled ? (course) => void checkConnectedCourse(course) : undefined
                  }
                  linkedConnectedSourceIds={linkedConnectedSourceIds}
                  connectedComputerLabel={connected.computerLabel}
                  connectCourse={
                    connected.enabled && environmentId && tree.courseUid && canChangeMaterial ? (
                      <LearnConnectCourseButton
                        environmentId={environmentId}
                        courseUid={tree.courseUid}
                        materials={materials.list?.materials ?? []}
                        connecting={connectingCourse}
                        onOpenConnect={
                          materials.list === undefined ? () => void materials.refresh() : undefined
                        }
                        onConnectCourse={(course) => void connectCourse(course)}
                      />
                    ) : undefined
                  }
                  selectedConnected={connectedSelection}
                  onSelectConnected={handleSelectConnected}
                  onOpenConnected={connected.enabled ? openConnectedLesson : undefined}
                  filter={filter}
                  insetRight={mapInset}
                  detailsShown={detailsShown}
                  onFilterChange={(next) => useLearnStudioStore.getState().setSelectedFilter(next)}
                  onSelectNode={(slug) => {
                    setConnectedStatusNotice(null);
                    selectNode(slug);
                    if (mapMode === "graph" && !isNarrowViewport && !effectiveDetailsOpen) {
                      openDetails();
                    }
                  }}
                  onOpenNode={openLesson}
                  routeGoalSlug={routeGoalSlug}
                  routeSlugs={mapMode === "path" ? mapSteps : []}
                  routeChosen={routeChosen}
                  onRouteGoalChange={changeRouteGoal}
                  arrival={mapArrival}
                  onOpenDetails={openDetails}
                />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6">
                {loadingTree ? (
                  <Spinner size="sm" />
                ) : error !== null && !needsOnboarding ? (
                  <Empty size="compact">
                    <EmptyHeader>
                      <EmptyTitle>
                        <T>This course didn't load.</T>
                      </EmptyTitle>
                      <EmptyDescription role="alert">{error}</EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setError(null);
                          const seq = ++treeSeq.current;
                          void loadTree(seq, workspaceRoot, courseId);
                        }}
                      >
                        <RefreshCwIcon />
                        <T>Try again</T>
                      </Button>
                    </EmptyContent>
                  </Empty>
                ) : (
                  <Empty size="compact">
                    <EmptyMedia variant="icon">
                      <GraduationCapIcon />
                    </EmptyMedia>
                    <EmptyHeader>
                      <EmptyTitle>
                        {needsOnboarding ? (
                          <T>What would you like to learn?</T>
                        ) : (
                          <T>No course yet</T>
                        )}
                      </EmptyTitle>
                      <EmptyDescription>
                        {courseMissing && !needsOnboarding ? (
                          <T>Tell the tutor what you want to learn.</T>
                        ) : (
                          <T>Describe a goal or try a short activity to get started.</T>
                        )}
                      </EmptyDescription>
                    </EmptyHeader>
                    {needsOnboarding ? (
                      <EmptyContent>
                        <div className="flex flex-wrap justify-center gap-2">
                          <Button
                            disabled={!canStartCourse}
                            onClick={() =>
                              void navigate({
                                to: "/learn/new",
                                search: environmentId ? { env: environmentId } : {},
                              })
                            }
                          >
                            <PlusIcon />
                            <T>New course</T>
                          </Button>
                        </div>
                      </EmptyContent>
                    ) : (
                      <EmptyContent>
                        <div className="flex flex-wrap justify-center gap-2">
                          <Button
                            disabled={!canStartCourse}
                            onClick={() =>
                              void navigate({
                                to: "/learn/new",
                                search: environmentId ? { env: environmentId } : {},
                              })
                            }
                          >
                            <PlusIcon />
                            <T>New course</T>
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() =>
                              void navigate({
                                to: "/learn",
                                search: environmentId ? { env: environmentId } : {},
                              })
                            }
                          >
                            <LibraryIcon />
                            <T>Library</T>
                          </Button>
                        </div>
                      </EmptyContent>
                    )}
                  </Empty>
                )}
              </div>
            )}
            {connectedStatusNotice && tree ? (
              <div
                data-skill-tree-control
                data-testid="learn-connected-status-notice"
                className={cn(
                  "pointer-events-auto absolute left-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border border-border bg-card/95 py-1.5 ps-3 pe-1.5 text-xs shadow-sm backdrop-blur-md",
                  lessonShown || mapMode === "graph" ? "bottom-14" : "top-12",
                  connectedStatusNotice.tone === "error" ? "text-destructive" : "text-foreground",
                )}
              >
                <span
                  role={connectedStatusNotice.tone === "error" ? "alert" : "status"}
                  className="min-w-0 wrap-anywhere"
                >
                  {connectedStatusNotice.text}
                </span>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => setConnectedStatusNotice(null)}
                >
                  <T>Dismiss</T>
                </Button>
              </div>
            ) : null}
            {detailsShown && tree ? (
              <CourseDetailsCard
                materials={materialsWithConnected}
                mapMode={mapMode}
                mapControlsRef={setMapControls}
                mapFooterRef={setMapFooter}
                graphControlsRef={setGraphControls}
                enrichment={
                  workspaceRoot !== null ? (
                    <LearnEnrichCourse tree={tree} tutor={tutor} enrich={enrich} />
                  ) : null
                }
                tree={tree}
                selected={selected}
                selectedConnected={selectedConnectedDetails}
                buildsOnLinks={selectedBuildsOnLinks}
                onSelectBuildsOn={handleSelectBuildsOn}
                nodeDoc={nodeDoc}
                lessonOpen={lessonShown}
                stepSlugs={lessonStepSlugs}
                onBackToTree={backToMap}
                onAskTutorAboutNode={
                  tutorEnabled && tutorNodeContext
                    ? () =>
                        askTutor({
                          prompt: buildExplainNodePrompt(tutorNodeContext),
                          titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
                        })
                    : undefined
                }
                openIn={
                  environmentId !== null && workspaceRoot !== null
                    ? { environmentId, workspaceRoot }
                    : undefined
                }
                canRecordReview={permissions.canRecordReview}
                canResolveMistake={permissions.canResolveMistake}
                busyId={busyId}
                onSelectNode={selectNode}
                onOpenLesson={openLesson}
                onOpenQuizAttempt={openQuiz}
                onRetakeQuiz={openQuiz}
                onRecordReview={(slug, rating) => void recordReview(slug, rating)}
                onResolveMistake={(mistake) => void resolveMistake(mistake)}
                canWriteJournal={permissions.canAppendJournal && permissions.canRemoveJournalEntry}
                onAcceptJournalProposal={(proposal) => void acceptJournalProposal(proposal)}
                onDiscardJournalProposal={(proposalId) => void removeJournalEntry(proposalId)}
                onRemoveJournalEntry={(entryId) => void removeJournalEntry(entryId)}
                canRedoCluster={permissions.canRedoCluster}
                onRedoCluster={(clusterId) => void redoCluster(clusterId)}
                routeGoalSlug={
                  mapMode === "path" ? (recommendedGoal ?? routeGoalSlug) : routeGoalSlug
                }
                onRouteGoalChange={followPath}
                savedRouteName={followedSavedRoute?.name ?? null}
                onExploreSidePath={(slug) => {
                  changeMapMode("graph");
                  selectNode(slug);
                }}
                previewingRecommendation={mapMode === "path" && recommendedGoal !== null}
                routeSlugs={mapMode === "path" ? mapSteps : followedRouteSlugs}
                routeChosen={routeChosen}
                courseWriting={courseWriting}
                announceWriting={false}
                onShowDueReviews={() => {
                  changeMapMode("graph");
                  useLearnStudioStore.getState().setSelectedFilter("due");
                }}
                onOpenPretest={
                  canOpenPretest && !dismissingPretest ? () => setPretestOpen(true) : undefined
                }
                handsOn={handsOnControls}
              />
            ) : null}
          </div>
          <ChatTerminalDrawers
            activeThreadKey={terminal.threadRef ? scopedThreadKey(terminal.threadRef) : null}
            activeTerminalOpen={terminal.open}
            onTerminalOpenChange={(open) => {
              if (open !== terminal.open) void terminal.toggle();
            }}
            toggleShortcutLabel={terminalShortcutLabel ?? undefined}
            composerHeight={0}
            launchContext={null}
            splitShortcutLabel={undefined}
            splitVerticalShortcutLabel={undefined}
            newShortcutLabel={undefined}
            closeShortcutLabel={undefined}
            keybindings={keybindings}
          />
        </div>

        {threadsPresent && environmentId !== null && threadsPresence.value !== null ? (
          <LearnThreadsPanel
            sheet={shouldUseRightPanelSheet}
            fileReading={activeFile !== null}
            open={threadsShown}
            maximized={rightPanelMaximized}
            workspaceLayoutElement={workspaceLayoutElement}
            sheetAnimationDurationMs={panelAnimationsActive ? panelAnimationDurationMs : 0}
            onCloseSheet={() => useLearnStudioStore.getState().setTutorOpen(false)}
          >
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center">
                  <Spinner size="sm" />
                </div>
              }
            >
              <LearnThreadsSidebar
                environmentId={environmentId}
                projectId={threadsPresence.value}
                files={files}
                file={activeFile}
                tutor={tutor}
                planningThreadId={tree?.planningThreadId}
                authoringThreadIds={tree?.authoringThreadIds}
                writing={courseWriting?.record ?? null}
                activityTarget={activityTarget}
                onActivityTargetChange={handleSidebarActivityTargetChange}
                view={threadsView}
                onViewChange={(view) => useLearnStudioStore.getState().setThreadsView(view)}
                onTutorTurnSettled={() => {
                  const seq = ++treeSeq.current;
                  void loadTree(seq, workspaceRoot, courseId);
                }}
                readLearnContext={readLearnContext}
                readSessionHandoff={() => tree?.lastSessionHandoff ?? null}
                mode={shouldUseRightPanelSheet ? "sheet" : "inline"}
                maximized={rightPanelMaximized}
                layoutControls={rightPanelControlsInPanel ? threadsToggle : null}
              />
            </Suspense>
          </LearnThreadsPanel>
        ) : null}

        <LearnMaterialDialogs state={materialsWithConnected} />
        {freshness?.isReviewing ? <LearnFreshnessDialog freshness={freshness} /> : null}
        {sourceConflicts?.isReviewing ? (
          <LearnSourceConflictsDialog
            conflicts={sourceConflicts}
            materials={materials.list?.materials ?? []}
            openSource={materials.openFile}
          />
        ) : null}
        {tree && workspaceRoot ? (
          <LearnPretestDialog
            open={pretestOpen}
            onOpenChange={setPretestOpen}
            workspaceRoot={workspaceRoot}
            courseId={tree.courseId}
            resultsKey={tree.resultsKey}
            client={client}
            canSubmit={permissions.canSubmitPretest}
            onCompleted={handlePretestCompleted}
          />
        ) : null}
        {activityTarget !== null && !threadsAvailable && environmentId !== null ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setActivityTarget(null);
            }}
          >
            <DialogPopup
              className="h-[min(80dvh,42rem)] max-w-2xl overflow-hidden"
              showCloseButton={false}
            >
              <DialogTitle className="sr-only">
                <T>Creation activity</T>
              </DialogTitle>
              <Suspense
                fallback={
                  <div className="flex flex-1 items-center justify-center">
                    <Spinner size="sm" />
                  </div>
                }
              >
                <LearnCreationActivity
                  key={
                    activityTarget.initialThreadRef
                      ? `${activityTarget.threadId}:${scopedThreadKey(activityTarget.initialThreadRef)}`
                      : activityTarget.threadId
                  }
                  environmentId={environmentId}
                  threadId={activityTarget.threadId}
                  initialThreadRef={activityTarget.initialThreadRef}
                  focusRequest={activityTarget.focusRequest}
                  onClose={() => setActivityTarget(null)}
                />
              </Suspense>
            </DialogPopup>
          </Dialog>
        ) : null}
        {removingConnectedCourse ? (
          <AlertDialog
            open={removingConnectedCourse.open}
            onOpenChange={(open) => {
              if (!open) {
                setRemovingConnectedCourse((current) =>
                  current ? { ...current, open: false } : null,
                );
              }
            }}
            onOpenChangeComplete={(open) => {
              if (!open) {
                setRemovingConnectedCourse((current) =>
                  current && !current.open ? null : current,
                );
              }
            }}
          >
            <AlertDialogPopup
              finalFocus={() => {
                const root = workspaceLayoutElement ?? document;
                return (
                  root.querySelector<HTMLElement>(
                    '[data-testid="learn-connected-courses-trigger"]',
                  ) ??
                  root.querySelector<HTMLElement>('[data-testid="learn-skill-tree-viewport"]') ??
                  null
                );
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {gt`Remove ${{ name: removingConnectedCourse.title }}?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {gt`This removes ${{ course: removingConnectedCourse.title }} from this map and your tutor's material. The course and your progress stay.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <Button
                  variant="outline"
                  onClick={() =>
                    setRemovingConnectedCourse((current) =>
                      current ? { ...current, open: false } : null,
                    )
                  }
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => void confirmRemoveConnectedCourse(removingConnectedCourse)}
                >
                  <T>Remove</T>
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        ) : null}
        {handsOnPreviewOpen ? (
          <LearnHandsOnPreview
            background={background}
            onClose={() => useLearnStudioStore.getState().setHandsOnPreviewOpen(false)}
            onOpenLesson={(slug) => {
              if (slug !== null) openLesson(slug);
              else onViewChange?.("lesson");
              useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
            }}
          />
        ) : null}
      </div>
    </LearnQuickHelpContext>
  );
  return (
    <LearnSources value={materialsWithConnected}>
      <LearnCitationOpenContext value={openCitation}>{content}</LearnCitationOpenContext>
    </LearnSources>
  );
}

/** The threads sidebar, resizable beside the stage or a sheet over it on narrow windows. */
function LearnThreadsPanel(props: {
  readonly sheet: boolean;
  readonly fileReading: boolean;
  readonly open: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
  readonly children: ReactNode;
}) {
  // Lives apart from the workspace view, whose render this would repeat every frame of a drag.
  const inlineSize = usePreviewPanelInlineSize({
    enabled: !props.sheet && !props.maximized,
    container: props.workspaceLayoutElement,
    widthStorageKey: THREADS_PANEL_WIDTH_STORAGE_KEY,
    defaultWidth: THREADS_PANEL_DEFAULT_WIDTH,
    maxWidth: THREADS_PANEL_MAX_WIDTH,
    maxWidthFraction: THREADS_PANEL_MAX_WIDTH_FRACTION,
    minSiblingWidth: THREADS_PANEL_MIN_SIBLING_WIDTH,
  });
  if (!props.sheet) {
    return (
      <PreviewPanelShell
        workspaceArea
        workspaceFocusKey="panel:learn-threads"
        mode="inline"
        open={props.open}
        maximized={props.maximized}
        inlineSize={inlineSize}
      >
        {props.children}
      </PreviewPanelShell>
    );
  }
  return (
    <RightPanelSheet
      focusActiveTab
      fileReading={props.fileReading}
      animationDurationMs={props.sheetAnimationDurationMs}
      open={props.open}
      onClose={props.onCloseSheet}
    >
      <PreviewPanelShell
        workspaceArea
        workspaceFocusKey="panel:learn-threads"
        mode="sheet"
        inlineSize={inlineSize}
      >
        {props.children}
      </PreviewPanelShell>
    </RightPanelSheet>
  );
}
