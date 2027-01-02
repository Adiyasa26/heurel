import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@heurel/client-runtime/environment";
import { type LearnLessonRef, learnLessonRef } from "@heurel/client-runtime/state/learn";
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
import { buildLearnContextRecord } from "@heurel/shared/learnContext";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  learnContinueSlug,
  learnNodeCompletesOnRead,
  resolveLearnRecommendedGoal,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  unmetLearnPrerequisites,
  skippedLearnSlugs,
} from "@heurel/shared/learnTree";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ChevronLeftIcon,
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
} from "lucide-react";
import {
  lazy,
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { MenuItem } from "../ui/menu";
import { ChatTerminalDrawers } from "~/components/chat/ChatTerminalDrawers";
import { RightPanelMaximizeControl } from "~/components/chat/PanelLayoutControls";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { lazyPanel } from "~/lib/lazyPanel";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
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
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize";
import { createPortal } from "react-dom";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  isTerminalToggleShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "~/keybindings";
import { useLearnStudioStore } from "~/learnStudioStore";
import { canSnapWindow } from "~/lib/browserCapabilities";
import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  useDesktopLearnOverlayState,
} from "~/lib/desktopLearnOverlay";
import { isEditableFocused } from "~/lib/editableFocus";
import { getTerminalFocusOwner } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";

import {
  useLearnLibraryPermissions,
  useLearnLibraryRpcClient,
  type LearnCallResult,
  useLearnPermissions,
  useLearnRpcClient,
} from "~/rpc/learn";
import { useQuietThreadShell, useServerConfigs } from "~/state/entities";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";

import {
  findLearnCitedNote,
  isLearnNoteInLesson,
  openLearnSourceCitation,
} from "./learnCitation.logic";
import { LearnCitationOpenContext, type OpenLearnCitation } from "./LearnCitationLink";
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
import {
  LearnConnectCourseButton,
  LearnConnectedCoursesControl,
} from "./LearnConnectedCoursesControl";
import { LearnCorner } from "./LearnCorner";
import type { LearnActivityTarget } from "./LearnCourseGeneration";
import { LearnCourseMaterials, LearnMaterialDialogs } from "./LearnCourseMaterials";
import { LearnCourseMessages } from "./LearnCourseMessages";
import {
  LearnCoursePanel,
  LessonActions,
  type LearnCoursePanelProps,
  type SelectedConnectedLessonDetails,
} from "./LearnCoursePanel";
import { resolveLearnDepthPresentation } from "./learnDepth.logic";
import { LearnEnrichCourse, useLearnEnrichRun } from "./LearnEnrichCourse";
import { LearnFailureHelp, learnFailureOffer } from "./LearnFailureHelp";
import { LearnFinalProjectBanner } from "./LearnFinalProjectBanner";
import { LearnFreshnessBanner, LearnFreshnessDialog } from "./LearnFreshness";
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
import { keepLearnTree, readKeptLearnTree } from "./learnKeptTrees";
import { lessonSidebarOverlays } from "./useLessonLayout";
import { useLearnKnownIdea } from "./useLearnKnownIdea";
import { LearnLessonReader } from "./LearnLessonReader";
import { LearnLessonTools } from "./LearnLessonTools";
import { findLearnCluster, findLearnPracticeNode } from "./learnNodeMeta";
import { LEARN_NOTEBOOK_START, LearnNotebookView } from "./LearnNotebookView";
import { tryLearnObservationVerify } from "./learnObservationCheck";
import {
  buildLearnTreeDisplayRows,
  isLiveLearnDraftTab,
  liveLearnFiles,
  isSameLearnWorkspaceRoot,
  type LearnThreadTab,
  pickInitialLearnNodeSlug,
  resolveLearnThreadTabs,
} from "./learnPane.logic";
import { LearnPretestDialog, LearnUnlockCheck } from "./LearnPretestDialog";
import {
  clearLearnQuickHelp,
  clearQuickHelpOnNodeChange,
  LearnQuickHelpContext,
  useLearnQuickHelp,
} from "./learnQuickHelpStore";
import type { LearnQuizResult } from "./LearnQuizCanvas";
import { LearnPreflightBanner, LearnReflection, learnEvidenceActions } from "./LearnReflection";
import { LearnResultsNotices } from "./LearnResultsNotices";
import { celebrateLearnCheck } from "./learnRewards";
import type { LearnView } from "./learnRouteSearch";
import {
  activeLearnSavedRoute,
  learnFollowedRouteSlugs,
  learnRouteGoalOf,
} from "./LearnSavedRoutes";
import { matchLearnShortcut, useLearnShortcutOverrides } from "./learnShortcuts";
import {
  diffLearnUnlocks,
  isLearnStepUnavailable,
  learnCourseLocationKey,
  learnMapNodeKey,
  learnStepNeedsRepair,
  type LearnConnectedLessonSelection,
} from "./learnSkillTree.logic";
import { LearnSkillTreeCanvas } from "./LearnSkillTreeCanvas";
import { buildConflictTutorPrompt, isConflictInLesson } from "./learnSourceConflict.logic";
import { LearnSourceConflictsDialog } from "./LearnSourceConflictsDialog";
import { LearnSources } from "./LearnSourceLink";
import { useLearnCourseWriting } from "./LearnStagedBuildBar";
import {
  LearnShellSpot,
  CoursePanelContext,
  CourseColorsContext,
  CourseActivityContext,
} from "./LearnStudioFrame";
import { LearnSuggestionsBanner } from "./LearnSuggestionsBanner";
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
import { captureLearnWindowSnapForCheck } from "./learnWindowSnap";
import { LearnHandsOnPreview } from "./notch/LearnHandsOnPreview";
import { useIsLearnPlaceLeft } from "./useIsLearnPlaceLeft";
import { useLearnConnectedCourses } from "./useLearnConnectedCourses";
import {
  type CourseMaterials,
  type CourseSourceReviewBridge,
  useLearnCourseMaterials,
} from "./useLearnCourseMaterials";
import { useLearnFreshness } from "./useLearnFreshness";
import { refreshLearnLibrary, LearnLibraryContext } from "./useLearnLibrary";
import { useLearnNotebook } from "./useLearnNotebook";
import { type LearnNoteTarget, useLearnNotes } from "./useLearnNotes";
import { useLearnProfilePrompt } from "./useLearnProfilePrompt";
import { useLearnResultsReload } from "./useLearnResultsReload";
import { useLearnSimplifications } from "./useLearnSimplifications";
import { useLearnSourceConflicts } from "./useLearnSourceConflicts";
import { useLearnTerminal } from "./useLearnTerminal";
import { readTutorExplicitModelSelection, useLearnTutor } from "./useLearnTutor";
import { useLearnUnsavedAnswers } from "./useLearnUnsavedAnswers";
import { useLearnVersionDriftDeltaPack } from "./useLearnVersionDriftDeltaPack";
import { useSyncHandsOnTutorThread } from "./useSyncHandsOnTutorThread";

const LearnCreationActivity = lazy(() =>
  import("./LearnCourseGeneration").then((module) => ({ default: module.LearnCreationActivity })),
);

const LearnThreadsSidebar = lazyPanel(async () => ({
  default: (await import("./LearnThreadsSidebar")).LearnThreadsSidebar,
}));

const THREADS_PANEL_WIDTH_STORAGE_KEY = "heurel:learn-threads-panel-width";
const THREADS_PANEL_DEFAULT_WIDTH = 480;
const THREADS_PANEL_MAX_WIDTH = 600;
const THREADS_PANEL_MAX_WIDTH_FRACTION = 0.5;
const THREADS_PANEL_MIN_SIBLING_WIDTH = 560;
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
  const panel = use(CoursePanelContext);
  const homeColors = use(CourseColorsContext);
  const studio = use(LearnLibraryContext);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fromNotebook, setFromNotebook] = useState(false);
  const closePanel = () => {
    if (panel?.open) panel.toggle();
  };
  const openFiles = useLearnStudioStore((state) => state.files);
  const openFile = useLearnStudioStore((state) => state.openFile);
  const shownFile = useLearnStudioStore((state) => state.shownFile);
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
          workspaceLayoutElement
            .closest('[data-slot="learn-home"]')
            ?.querySelector<HTMLElement>('[data-testid="learn-connected-courses-trigger"]') ??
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
  const [wholeCourse, setWholeCourse] = useState(false);
  const [prevRouteGoalSlug, setPrevRouteGoalSlug] = useState(routeGoalSlug);
  if (routeGoalSlug !== prevRouteGoalSlug) {
    setPrevRouteGoalSlug(routeGoalSlug);
    if (routeGoalSlug !== null) {
      setWholeCourse(false);
      setMapMode("path");
      setConnectedSelection(null);
    }
  }
  const smallLesson = useMediaQuery("(max-width: 767px)");
  const [paneWidth, setPaneWidth] = useState(0);
  const [paneOverlay, setPaneOverlay] = useState(false);
  const narrowPanel = useMediaQuery(
    lessonOpen || view === "notebook" ? "(max-width: 1219px)" : "(max-width: 980px)",
  );
  const shouldUseRightPanelSheet = (lessonOpen && paneWidth > 0 && paneOverlay) || narrowPanel;
  const [cardsHost, setCardsHost] = useState<HTMLDivElement | null>(null);
  const browserOpen = useLearnStudioStore((state) => state.surfaces.includes("browser"));
  // A stable portal keeps the page and its session when the panel closes or changes layout.
  const [browserHost] = useState(() => document.createElement("div"));
  const mountBrowser = (host: HTMLDivElement | null) => {
    if (!host) return;
    host.append(browserHost);
    return () => browserHost.remove();
  };
  const cardsOpen = tutorOpen && threadsView === "cards" && !shownFile;

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- warm the embedded chat once the course is idle
  useEffect(() => {
    if (background) return;
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(LearnThreadsSidebar.preload, { timeout: 1500 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(LearnThreadsSidebar.preload, 500);
    return () => clearTimeout(id);
  }, [background]);
  const [workspaceLayoutElement, setWorkspaceLayoutElement] = useState<HTMLDivElement | null>(null);
  const [maximizeRequested, setMaximizeRequested] = useState(false);
  const initialActivity = useRef(use(CourseActivityContext));
  const [activityTarget, setActivityTarget] = useState<LearnActivityTarget | null>(null);
  const activityOpenerRef = useRef<HTMLElement | null>(null);
  const activityOpenedFromWritingRef = useRef(false);
  const wasActivityOpenRef = useRef(false);

  const threadsAvailable = environmentId !== null && workspaceRoot !== null;
  const keepCurrentChat = () => {
    const studio = useLearnStudioStore.getState();
    if (studio.threadsView !== "chat") return;
    const drafts = useComposerDraftStore.getState();
    const isLiveDraft = (draftId: DraftId) =>
      isLiveLearnDraftTab({
        session: drafts.getDraftSession(draftId),
        hasUserContent: composerDraftHasUserContent(drafts.getComposerDraft(draftId)),
        hasTerminal: false,
        active: false,
      });
    // A new tutor thread may replace the chat on screen, which is a tab only by implication.
    const shown: LearnThreadTab | null =
      studio.activeDraftId !== null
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
  };
  const openWritingActivity = (target: LearnActivityTarget) => {
    setMenuOpen(false);
    const active = workspaceLayoutElement?.ownerDocument.activeElement;
    activityOpenerRef.current = active instanceof HTMLElement ? active : null;
    activityOpenedFromWritingRef.current = true;
    setActivityTarget(target);
    if (threadsAvailable) {
      const studio = useLearnStudioStore.getState();
      studio.showFile(null);
      keepCurrentChat();
      studio.setThreadsView("activity");
      studio.setTutorOpen(true);
    }
  };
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
  const [knownResult, setKnownResult] = useState<string | null>(null);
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
    setWholeCourse(false);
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
    setKnownResult(null);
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
  // The same problem again is a new message, which shows even after the learner hid the first.
  const [{ text: error, id: errorId }, setError] = useReducer(
    (last: { readonly text: string | null; readonly id: number }, text: string | null) =>
      text === null && last.text === null ? last : { text, id: last.id + 1 },
    { text: null, id: 0 },
  );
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
    readonly passed?: boolean;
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
    tree && !wholeCourse && followedRouteSlugs.length === 0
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
  const activeSlug = !lessonOpen && mapMode === "graph" && !graphSelected ? null : initialSlug;
  const selected = tree?.nodes.find((node) => node.slug === activeSlug) ?? null;
  const selectedSlug = selected?.slug ?? null;
  // Leaving the requested node any way (map, pager, URL) drops the request, so returning later
  // starts on the quiz rather than reopening that attempt.
  const [prevSelectedSlug, setPrevSelectedSlug] = useState(selectedSlug);
  if (selectedSlug !== prevSelectedSlug) {
    setPrevSelectedSlug(selectedSlug);
    setKnownResult(null);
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
      const passed =
        next.nodes.some((node) => node.slug === unlockFrom && isLearnNodeDone(node)) &&
        !tree.nodes.some((node) => node.slug === unlockFrom && isLearnNodeDone(node));
      if (passed || slugs.length > 0) {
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
    if (initialActivity.current) {
      openWritingActivity(initialActivity.current);
      initialActivity.current = null;
    }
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
      publish({ tree: tree ?? kept ?? null, loadingTree: false, courseMissing });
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
    if (nextView === "lesson" && !lessonOpen) setFromNotebook(view === "notebook");
    setGraphSelected(true);
    setConnectedSelection(null);
    const plannedKey = `${courseLocationKey}\u0000${slug}`;
    const target = tree?.nodes.find((node) => node.slug === slug);
    if (
      !lessonOpen &&
      nextView !== "lesson" &&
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

  const newThread = useNewThreadHandler();
  const askInChat = () => {
    const studio = useLearnStudioStore.getState();
    if (studio.activeDraftId && studio.threadsView === "chat") {
      studio.showFile(null);
      studio.setTutorOpen(true);
    } else if (tutor.activeTutorThreadId || !environmentId || !projectId) openThreadChat();
    else
      void newThread(scopeProjectRef(environmentId, projectId), {
        currentTarget: null,
        onOpenDraft: ({ draftId }) => {
          studio.setActiveDraftId(draftId);
          studio.setThreadsView("chat");
          studio.setTutorOpen(true);
        },
      });
  };
  const openThreadChat = () => {
    keepCurrentChat();
    const studio = useLearnStudioStore.getState();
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
    open: tutorOpen && threadsView === "material",
    show: () => {
      if (handsOnPreviewOpen) useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
      const studio = useLearnStudioStore.getState();
      keepCurrentChat();
      studio.setThreadsView("material");
      studio.setTutorOpen(true);
    },
    onList: useLearnStudioStore((state) => state.keepListedFiles),
    openFile: threadsAvailable && !handsOnPreviewOpen ? openFile : undefined,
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

  const backToMap = (to: LearnView = fromNotebook ? "notebook" : "map") => {
    setNoteTarget(null);
    setMenuOpen(false);
    const fresh =
      lastUnlock !== null &&
      !lastUnlock.shownOnMap &&
      lastUnlock.courseId === tree?.courseId &&
      lastUnlock.fromSlug === selectedSlug;
    if (fresh) setLastUnlock({ ...lastUnlock, shownOnMap: true });
    setMapArrival(
      selectedSlug === null
        ? null
        : { slug: selectedSlug, passed: fresh, unlocked: fresh ? lastUnlock.slugs : [] },
    );
    setQuizOpenRequest(null);
    useLearnStudioStore.getState().setLessonOpen(false);
    onViewChange?.(to);
  };

  const pendingPractice = useRef<string | null>(null);
  const openLesson = (slug: string, entry?: "practice") => {
    pendingPractice.current = entry === "practice" ? slug : null;
    setNoteTarget(null);
    setMapArrival(null);
    setConnectedStatusNotice(null);
    const node = tree?.nodes.find((entry) => entry.slug === slug);

    if (node !== undefined && isLearnStepUnavailable(node)) {
      selectNode(slug, "map");
      setMenuOpen(true);
      return;
    }
    selectNode(slug, "lesson");
    closePanel();
    setMenuOpen(false);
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
    setWholeCourse(true);
    useLearnStudioStore.getState().setActiveRouteGoalSlug(null);
    setLeftSavedRouteId(savedRoute?.id ?? null);
    rememberRouteGoal(null);
  };

  const saveReturnTarget = (targetWorkspaceRoot: string, selection = connectedSelection) => {
    if (!environmentId || !workspaceRoot || !tree) return;
    saveLearnConnectedReturn(environmentId, targetWorkspaceRoot, {
      fromEnvironmentId: environmentId,
      fromWorkspaceRoot: workspaceRoot,
      fromCourseUid: tree.courseUid,
      fromCourseTitle: tree.title,
      mapMode,
      selectedSlug: activeSlug,
      selectedConnected: selection,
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
    if (!course || !lesson) return;
    if (
      !course.workspaceRoot ||
      course.source === "unchecked" ||
      course.source === "missing" ||
      course.liveSlugs?.[lesson.slug] === null
    ) {
      setConnectedSelection(selection);
      setMenuOpen(true);
      return;
    }
    setMenuOpen(false);
    setConnectedSelection(selection);
    const liveSlug = course.liveSlugs ? course.liveSlugs[lesson.slug] : lesson.slug;
    if (liveSlug === null) return;
    const targetSlug = liveSlug ?? lesson.slug;
    saveReturnTarget(course.workspaceRoot, selection);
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
    uncoverPage();
    setConnectedStatusNotice(null);
    useLearnStudioStore.getState().setLessonOpen(false);
    onViewChange?.("map");
    if (mapMode !== "graph") changeMapMode("graph", "map");
    setConnectedRevealRequest((current) => ({
      seq: (current?.seq ?? 0) + 1,
      sourceId: course.sourceId,
    }));
  };

  const courseColors = new Map<string, number>();
  const courseColor =
    homeColors.get(tree?.courseUid ?? "") ?? homeColors.get(workspaceRoot ?? "") ?? 0;
  for (const { sourceId, courseUid } of materials.list?.materials ?? []) {
    const color = courseUid && homeColors.get(courseUid);
    if (typeof color === "number") courseColors.set(sourceId, color);
  }
  for (const { sourceId, workspaceRoot: folder } of connected.courses) {
    const color = folder && homeColors.get(folder);
    if (typeof color === "number") courseColors.set(sourceId, color);
  }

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
  };

  const handleSelectBuildsOn = (link: LearnConnectedBuildsOnLink) => {
    if (mapMode !== "graph") changeMapMode("graph");
    useLearnStudioStore.getState().setLessonOpen(false);
    onViewChange?.("map");
    connected.setCourseOpen(link.sourceId, true);
    handleSelectConnected({ sourceId: link.sourceId, slug: link.slug });
    setMenuOpen(true);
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
  const handleReaderKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !lessonOpen || !tree || workspaceRoot === null) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Only from the page itself: a selection, dialog, menu, or the threads panel keeps its Esc.
    const target = event.target instanceof Element ? event.target : null;
    const onPage =
      target === null ||
      target === document.body ||
      target.closest('[data-testid="learn-lesson-reader"],.learn-shell') !== null;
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
    if (
      !event.defaultPrevented &&
      threadsAvailable &&
      !terminalFocus &&
      !event.isComposing &&
      !document.querySelector(
        "[role=dialog]:not(#learn-panel-body),[role=alertdialog],[role=menu],[role=listbox]",
      )
    ) {
      const command = resolveShortcutCommand(event, keybindings, {
        context: { rightPanelOpen: tutorOpen, terminalFocus },
      });
      const studio = useLearnStudioStore.getState();
      if (
        command === "rightPanel.toggle" ||
        (event.key === "Escape" &&
          tutorOpen &&
          !event.repeat &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !isEditableFocused(event.target))
      ) {
        event.preventDefault();
        studio.setTutorOpen(!tutorOpen);
        return;
      }
      if (command === "rightPanel.toggleMaximized") {
        event.preventDefault();
        studio.setTutorOpen(true);
        setMaximizeRequested(!maximizeRequested);
        return;
      }
      if (tutorOpen && (command === "rightPanel.close" || command === "rightPanel.new")) {
        event.preventDefault();
        if (!event.repeat)
          workspaceLayoutElement
            ?.querySelector<HTMLButtonElement>(
              command === "rightPanel.close"
                ? "[data-active-tab=true] [data-tab-close]"
                : "[data-learn-add-surface]",
            )
            ?.click();
        return;
      }
    }
    if (event.defaultPrevented || isEditableFocused(event.target)) return;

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
        ?.querySelector<HTMLElement>(
          `[data-graph] button[data-node-key="${CSS.escape(targetKey)}"]`,
        )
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
        ?.closest('[data-slot="learn-home"]')
        ?.querySelector<HTMLElement>('[data-testid="learn-course-writing-action"]:not([disabled])')
        ?.focus();
    }
  }, [activityOpen, workspaceLayoutElement, activityOpenerRef]);
  if (threadsAvailable && !tutorOpen && activityTarget !== null) {
    setActivityTarget(null);
  }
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
  const knownIdea = useLearnKnownIdea({
    environmentId,
    client,
    ideas: library,
    chapter: selected?.cluster,
    article:
      openedLesson &&
      tree?.courseUid &&
      workspaceRoot &&
      selected &&
      selectedKind === "article" &&
      !selectedLocked &&
      !isLearnNodeDone(selected) &&
      learnNodeCompletesOnRead(selected) &&
      permissions.canSubmitKnownIdeas &&
      !background &&
      !showPretestBanner &&
      !pretestOpen
        ? {
            workspaceRoot,
            courseUid: tree.courseUid,
            courseId: tree.courseId,
            nodeSlug: openedLesson,
            lessonId: nodeDoc?.lessonId,
            resultsKey: tree.resultsKey,
          }
        : null,
    onPassed: (next, counted) => {
      if (!isCurrentCourse() || !selected) return;
      applyTree(next);
      void refreshActiveNodeAfterClusterChange(next);
      setKnownResult(
        counted
          ? gt`${{ title: selected.title }} is marked as read. The check-in counts as tested out.`
          : gt`${{ title: selected.title }} is marked as read. The check-in still comes later.`,
      );
    },
  });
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
  if (maximizeRequested && !threadsShown) setMaximizeRequested(false);
  const rightPanelMaximized = maximizeRequested && threadsShown;
  const overlayPanel = shouldUseRightPanelSheet && !rightPanelMaximized;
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

  const materialAttention =
    !(threadsShown && threadsView === "material" && !activeFile) &&
    (materials.failed ||
      materials.list?.materials.some((item) => item.missing || item.needsConsent) ||
      [...materials.work.values()].some(
        (task) => task.kind === "failed" || task.kind === "unreadable",
      ));
  const threadsToggle = threadsAvailable ? (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label={threadsShown ? gt`Hide right sidebar` : gt`Show right sidebar`}
      side="bottom"
    >
      <Toggle
        onPointerEnter={LearnThreadsSidebar.preload}
        onFocus={LearnThreadsSidebar.preload}
        className="relative shrink-0 [-webkit-app-region:no-drag]"
        pressed={threadsShown}
        onPressedChange={(pressed) => useLearnStudioStore.getState().setTutorOpen(pressed)}
        aria-label={threadsShown ? gt`Hide right sidebar` : gt`Show right sidebar`}
        aria-description={materialAttention ? gt`Your material needs attention` : undefined}
        data-right-panel-toggle
        variant="ghost"
        size="sm"
      >
        <PanelRightIcon className="size-4" />
        {materialAttention && (
          <span
            aria-hidden="true"
            className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary"
          />
        )}
      </Toggle>
    </SharedTooltipTrigger>
  ) : null;
  const coursePanel: LearnCoursePanelProps | null =
    tree && workspaceRoot !== null
      ? {
          tree,
          selected,
          selectedConnected: selectedConnectedDetails,
          buildsOnLinks: selectedBuildsOnLinks,
          onSelectBuildsOn: handleSelectBuildsOn,
          nodeDoc,
          lessonOpen: lessonShown,

          onAskTutorAboutNode:
            tutorEnabled && tutorNodeContext
              ? () =>
                  askTutor({
                    prompt: buildExplainNodePrompt(tutorNodeContext),
                    titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
                  })
              : undefined,
          openIn:
            environmentId !== null && workspaceRoot !== null
              ? { environmentId, workspaceRoot }
              : undefined,
          canRecordReview: permissions.canRecordReview,
          canResolveMistake: permissions.canResolveMistake,
          busyId,
          onSelectNode: (slug) => {
            useLearnStudioStore.getState().setLessonOpen(false);
            selectNode(slug, "map");
          },
          onOpenLesson: openLesson,
          onOpenQuizAttempt: openQuiz,
          onRetakeQuiz: openQuiz,
          onRecordReview: (slug, rating) => void recordReview(slug, rating),
          onResolveMistake: (mistake) => void resolveMistake(mistake),
          canWriteJournal: permissions.canAppendJournal && permissions.canRemoveJournalEntry,
          onAcceptJournalProposal: (proposal) => void acceptJournalProposal(proposal),
          onDiscardJournalProposal: (proposalId) => void removeJournalEntry(proposalId),
          onRemoveJournalEntry: (entryId) => void removeJournalEntry(entryId),
          canRedoCluster: permissions.canRedoCluster,
          onRedoCluster: (clusterId) => void redoCluster(clusterId),
          routeGoalSlug: recommendedGoal ?? routeGoalSlug,
          onRouteGoalChange: changeRouteGoal,
          savedRouteName: followedSavedRoute?.name ?? null,
          onExploreSidePath: (slug) => {
            closePanel();
            useLearnStudioStore.getState().setLessonOpen(false);
            changeMapMode("graph");
            selectNode(slug, "map");
          },
          previewingRecommendation: recommendedGoal !== null,
          routeSlugs: mapSteps,
          routeChosen,
          courseWriting,
          announceWriting: false,
          onShowDueReviews: () => {
            closePanel();
            useLearnStudioStore.getState().setLessonOpen(false);
            onViewChange?.("map");
            changeMapMode("graph");
            useLearnStudioStore.getState().setSelectedFilter("due");
          },
          onOpenPretest:
            canOpenPretest && !dismissingPretest ? () => setPretestOpen(true) : undefined,
          handsOn: handsOnControls,
        }
      : null;
  const lessonTitle = lessonShown ? selected?.title : null;
  const returnLabel = returnTarget && gt`Back to ${{ course: returnTarget.fromCourseTitle }}`;
  const backLabel = lessonTitle ? tree?.title : (returnLabel ?? gt`All courses`);
  const currentView = notebookShown ? "notebook" : mapMode;
  const writingIndicator = courseWriting?.detailsIndicator;
  const pathSuggestion =
    currentView === "path" && !lessonShown && tree?.pendingSuggestions?.[0]?.op.op === "split";
  const suggestions =
    tree?.pendingSuggestions && !tree.resultsIssue ? (
      <LearnSuggestionsBanner
        tree={tree}
        suggestions={tree.pendingSuggestions}
        canResolve={permissions.canResolvePatch}
        busyPatchId={busyPatchId}
        inline={pathSuggestion}
        onResolve={(patch, action) => void resolveSuggestion(patch, action)}
      />
    ) : null;
  const content = (
    <LearnQuickHelpContext value={quickHelp}>
      <div
        ref={setWorkspaceLayoutElement}
        className={cn(
          "relative flex h-dvh min-h-0 min-w-0 flex-1 overflow-hidden",
          !lessonShown && !notebookShown && "bg-background",
        )}
      >
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {courseWriting?.announcement ?? ""}
        </p>

        <LearnShellSpot name="head">
          <div className="ms-1.5 min-w-0 flex-1 text-start leading-tight">
            <button
              type="button"
              data-testid={returnLabel && !lessonTitle ? "learn-connected-return" : undefined}
              className="flex w-full cursor-pointer items-center text-xs text-muted-foreground hover:text-primary"
              onClick={
                lessonTitle
                  ? () => backToMap()
                  : returnTarget
                    ? returnToPreviousCourse
                    : () => void studio?.home()
              }
            >
              <ChevronLeftIcon className="-ms-0.5 size-3 shrink-0 rtl:rotate-180" />
              <span dir="auto" className="truncate">
                {backLabel}
              </span>
            </button>
            <button
              type="button"
              dir="auto"
              className="block w-full cursor-pointer truncate text-start text-sm leading-tight font-semibold hover:text-primary"
              onClick={() => {
                panel?.setSearching(true);
                panel?.show();
              }}
            >
              {lessonTitle ?? tree?.title ?? gt`Course`}
            </button>
          </div>
        </LearnShellSpot>
        <LearnShellSpot name="body">
          {coursePanel && <LearnCoursePanel {...coursePanel} color={courseColor} />}
        </LearnShellSpot>
        {menuOpen && coursePanel && (
          <Dialog open onOpenChange={setMenuOpen}>
            <DialogPopup
              className="max-w-sm"
              finalFocus={() => {
                const id = connectedSelection
                  ? learnMapNodeKey(connectedSelection.sourceId, connectedSelection.slug)
                  : selectedSlug;
                return id
                  ? (workspaceLayoutElement?.querySelector<HTMLElement>(
                      `${mapMode === "graph" ? "[data-graph]" : ".learn-path"} button[data-node-key="${CSS.escape(id)}"]`,
                    ) ?? null)
                  : null;
              }}
            >
              <DialogTitle className="sr-only">
                <T>Lesson actions</T>
              </DialogTitle>
              <div className="max-h-[75dvh] overflow-auto p-3 text-sm">
                <LessonActions
                  {...coursePanel}
                  lessonOpen={false}
                  onAskTutorAboutNode={
                    coursePanel.onAskTutorAboutNode
                      ? () => {
                          setMenuOpen(false);
                          coursePanel.onAskTutorAboutNode?.();
                        }
                      : undefined
                  }
                />
              </div>
            </DialogPopup>
          </Dialog>
        )}
        <LearnShellSpot name="middle">
          {lessonShown && selected ? (
            <>
              {returnLabel && (
                <button
                  type="button"
                  data-testid="learn-connected-return"
                  onClick={returnToPreviousCourse}
                >
                  <span dir="auto" className="max-w-48">
                    {returnLabel}
                  </span>
                </button>
              )}
              {writingIndicator && writingIndicator !== "none" && (
                <i
                  aria-label={courseWriting?.detailsButtonSummary ?? undefined}
                  data-testid="learn-details-writing-dot"
                  data-indicator={writingIndicator}
                  className={cn(
                    "size-1.5 rounded-full",
                    writingIndicator === "attention" ? "bg-warning" : "bg-primary",
                  )}
                />
              )}
            </>
          ) : (
            tree && (
              <div role="group" aria-label={gt`Course view`} className="flex min-w-0 items-center">
                {(
                  [
                    ["path", gt`Path`, RouteIcon],
                    ["graph", gt`Graph`, NetworkIcon],
                    ["notebook", gt`Notebook`, NotebookTextIcon],
                  ] as const
                ).map(([key, label, Icon]) => {
                  const book = key === "notebook";
                  if (book && (!notebook || !onViewChange)) return null;
                  return (
                    <button
                      type="button"
                      key={key}
                      aria-label={
                        book && notebook?.items?.length
                          ? `${label} ${notebook.items.length}`
                          : label
                      }
                      aria-pressed={currentView === key}
                      className="learn-view relative"
                      onClick={() => (book ? openNotebook() : changeCourseView(key))}
                    >
                      <Icon className="size-4" />
                      <span>{label}</span>
                      {book && !!notebook?.items?.length && (
                        <b className="text-xs tabular-nums">{notebook.items.length}</b>
                      )}
                      {book && writingIndicator && writingIndicator !== "none" && (
                        <i
                          aria-label={courseWriting?.detailsButtonSummary ?? undefined}
                          data-testid="learn-details-writing-dot"
                          data-indicator={writingIndicator}
                          className={cn(
                            "absolute top-0 right-0 size-1.5 rounded-full",
                            writingIndicator === "attention" ? "bg-warning" : "bg-primary",
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )
          )}
        </LearnShellSpot>
        <LearnShellSpot name="corner">
          {threadsAvailable && tutorEnabled && !threadsShown && (
            <Button variant="ghost" size="sm" aria-label={gt`Ask Tutor`} onClick={askInChat}>
              <GraduationCapIcon />
              <span
                className={cn(
                  "font-semibold",
                  lessonShown ? "max-[1183px]:sr-only" : "max-[680px]:sr-only",
                )}
              >
                <T>Ask Tutor</T>
              </span>
            </Button>
          )}
          {threadsShown && (
            <RightPanelMaximizeControl
              maximized={rightPanelMaximized}
              onToggle={() => setMaximizeRequested(!rightPanelMaximized)}
              shortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggleMaximized")}
            />
          )}
          {environmentId && (
            <LearnCorner environmentId={environmentId}>
              {showTerminalToggle && (
                <MenuItem disabled={!terminal.available} onClick={() => void terminal.toggle()}>
                  <PanelBottomIcon />
                  <T>Terminal</T>
                  {terminalShortcutLabel && (
                    <span className="ms-auto text-xs">{terminalShortcutLabel}</span>
                  )}
                </MenuItem>
              )}
            </LearnCorner>
          )}
          {threadsToggle}
        </LearnShellSpot>
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col overflow-x-hidden",
            rightPanelMaximized ? "w-0 flex-none" : "flex-1",
          )}
          inert={rightPanelMaximized}
        >
          <LearnCourseMessages lesson={lessonShown}>
            {knownResult && lessonShown ? (
              <div
                role="status"
                className="flex items-center justify-between gap-2 px-4 pb-3 text-sm wrap-anywhere"
              >
                {knownResult}
                <Button variant="ghost" size="sm" onClick={() => setKnownResult(null)}>
                  <T>Close</T>
                </Button>
              </div>
            ) : null}
            {error && tree ? (
              <div
                key={errorId}
                role="alert"
                className="shrink-0 px-5 py-1.5 text-xs text-destructive"
              >
                {error}
              </div>
            ) : null}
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
            {tree && !tree.resultsIssue ? (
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
            {!pathSuggestion && suggestions}
            {freshness ? <LearnFreshnessBanner freshness={freshness} /> : null}
            {showPretestBanner ? (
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
          </LearnCourseMessages>
          <div
            data-slot="learn-stage"
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col",
              notebookShown && "pt-12 max-[889px]:pt-24",
            )}
          >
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
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                  <LearnLessonReader
                    knownIdea={knownIdea}
                    chapter={
                      nodeDoc?.cluster
                        ? tree?.nodes.filter((item) => item.cluster === nodeDoc.cluster)
                        : undefined
                    }
                    stepSlugs={lessonStepSlugs}
                    slug={selected?.slug}
                    sidebarOpen={threadsShown}
                    overlay={overlayPanel}
                    onPaneWidth={setPaneWidth}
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
                    onBackToMap={() => backToMap("map")}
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
                    notes={
                      notes && {
                        ...notes,
                        cardsHost,
                        cardsOpen,
                        setListOpen: (open) => {
                          if (smallLesson && !cardsOpen) return notes.setListOpen(open);
                          const studio = useLearnStudioStore.getState();
                          if (open) {
                            keepCurrentChat();
                            studio.setThreadsView("cards");
                            studio.setTutorOpen(true);
                          } else if (studio.threadsView === "cards") uncoverPage();
                        },
                      }
                    }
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
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l pt-12 lg:w-[min(480px,45vw)] lg:flex-none">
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
                    className="border-t border-border/70 bg-card/85 px-4 py-2"
                  >
                    {hintsInHelp ? openExerciseButton : null}
                  </LearnFailureHelp>
                ) : null}
                {nodeDoc &&
                nodeDoc.status !== "locked" &&
                !hintsInHelp &&
                (nodeDoc.hasCheck || nodeDoc.wager || nodeDoc.assessmentCapability?.wager) &&
                (!nodeDoc.quiz || nodeDoc.hints.length > 0) ? (
                  <div className="flex flex-wrap items-center gap-2.5 border-t border-border/70 bg-background/80 px-4 py-2 text-xs">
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
                <LearnSkillTreeCanvas
                  courseColor={courseColor}
                  connectedColors={courseColors}
                  environmentId={environmentId}
                  mode={mapMode}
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
                  onConnectedMenu={(selection) => {
                    handleSelectConnected(selection);
                    setMenuOpen(true);
                  }}
                  onOpenConnected={connected.enabled ? openConnectedLesson : undefined}
                  filter={filter}
                  insetRight={56}
                  enrichment={<LearnEnrichCourse tree={tree} tutor={tutor} enrich={enrich} />}
                  onLessonMenu={(slug) => {
                    selectNode(slug);
                    setMenuOpen(true);
                  }}
                  onFilterChange={(next) => useLearnStudioStore.getState().setSelectedFilter(next)}
                  onSelectNode={(slug) => {
                    setConnectedStatusNotice(null);
                    selectNode(slug);
                  }}
                  onOpenNode={openLesson}
                  routeGoalSlug={routeGoalSlug}
                  routeSlugs={mapSteps}
                  suggestion={pathSuggestion ? suggestions : null}
                  writing={courseWriting}
                  routeChosen={routeChosen}
                  onRouteGoalChange={changeRouteGoal}
                  arrival={mapArrival}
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

        {browserOpen &&
          canOpenPracticeTab &&
          tree &&
          environmentId &&
          createPortal(
            <Suspense>
              <SidebarBrowser
                key={JSON.stringify([environmentId, workspaceRoot, tree.courseId])}
                environmentId={environmentId}
                courseId={tree.courseId}
                visible={!background && threadsShown && threadsView === "browser" && !activeFile}
              />
            </Suspense>,
            browserHost,
          )}
        {threadsShown && environmentId !== null ? (
          <LearnThreadsPanel
            paneWidth={lessonShown ? paneWidth : 0}
            onOverlay={setPaneOverlay}
            sheet={overlayPanel}
            maximized={rightPanelMaximized}
            workspaceLayoutElement={workspaceLayoutElement}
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
                projectId={projectId}
                cwd={workspaceRoot ?? undefined}
                browser={
                  <div
                    ref={mountBrowser}
                    className="flex min-h-0 flex-1 [&>div]:flex [&>div]:min-w-0 [&>div]:flex-1"
                  />
                }
                canBrowse={canOpenPracticeTab}
                toggleTerminal={
                  terminal.available
                    ? () => {
                        if (overlayPanel || rightPanelMaximized)
                          useLearnStudioStore.getState().setTutorOpen(false);
                        void terminal.toggle();
                      }
                    : undefined
                }
                material={
                  <div className="min-h-0 flex-1 overflow-auto p-3">
                    <LearnCourseMaterials
                      key={materials.courseUid}
                      state={materialsWithConnected}
                    />
                    {connected.enabled && tree?.courseUid ? (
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
                  </div>
                }
                cards={
                  <div className="min-h-0 flex-1 overflow-auto p-4">
                    <h2 className="mb-3 text-sm font-medium">
                      <T>Your cards</T>
                    </h2>
                    {lessonShown && notes ? (
                      <div ref={setCardsHost} className="flex flex-col gap-2.5" />
                    ) : (
                      notebook?.items?.filter(isLearnNoteInLesson).map((note) => (
                        <button
                          type="button"
                          key={note.id}
                          className="block w-full cursor-pointer rounded-md p-2 text-start text-sm hover:bg-control-hover"
                          onClick={() => {
                            uncoverPage();
                            openLesson(note.nodeSlug);
                            setNoteTarget({
                              slug: note.nodeSlug,
                              noteId: note.id,
                              reattach: false,
                            });
                          }}
                        >
                          <span dir="auto" className="line-clamp-2">
                            {note.kind === "margin-qa" ? note.turns[0]?.question : note.body}
                          </span>
                        </button>
                      ))
                    )}
                    {!(lessonShown && notes
                      ? notes.notes.length + notes.questions.length
                      : notebook?.items?.some(isLearnNoteInLesson)) && (
                      <p className="text-sm text-muted-foreground">
                        <T>Select text in a lesson to write a note or ask a question.</T>
                      </p>
                    )}
                  </div>
                }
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
                mode={overlayPanel ? "sheet" : "inline"}
                maximized={rightPanelMaximized}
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
                const root =
                  workspaceLayoutElement?.closest('[data-slot="learn-home"]') ??
                  workspaceLayoutElement ??
                  document;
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

function SidebarBrowser({
  environmentId,
  courseId,
  visible,
}: {
  environmentId: EnvironmentId;
  courseId: string;
  visible: boolean;
}) {
  const address = useLearnStudioStore((state) => state.address);
  const browserDraft = useLearnStudioStore((state) => state.browserDraft);
  // A tab restored with its course opens no page until the learner looks at it.
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  if (!seen && !visible) return null;
  return (
    <LearnPracticeTab
      environmentId={environmentId}
      courseId={courseId + "-sidebar"}
      url={address}
      savedAddress={browserDraft}
      onEditAddress={(value) => useLearnStudioStore.getState().setBrowserDraft(value)}
      onAddressChange={(value) => useLearnStudioStore.getState().setAddress(value)}
      embedded
      visible={visible}
    />
  );
}

/** The threads sidebar, resizable beside the stage or a sheet over it on narrow windows. */
function LearnThreadsPanel(props: {
  readonly paneWidth: number;
  readonly onOverlay: (overlay: boolean) => void;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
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
  const { paneWidth, onOverlay } = props;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a resizable second pane limits the width left for a docked tutor
  useLayoutEffect(() => {
    const update = () =>
      onOverlay(
        paneWidth > 0 && lessonSidebarOverlays(window.innerWidth, inlineSize.width, paneWidth),
      );
    update();
    if (!paneWidth) return;
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [paneWidth, inlineSize.width, onOverlay]);
  const { sheet, maximized, workspaceLayoutElement } = props;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the shell around the course makes room for this panel in CSS, and a :has() rule there slows every map frame
  useLayoutEffect(() => {
    const home = workspaceLayoutElement?.closest('[data-slot="learn-home"]');
    if (!home) return;
    home.toggleAttribute("data-learn-side-overlay", sheet);
    home.toggleAttribute("data-learn-preview-maximized", maximized);
    return () => {
      home.removeAttribute("data-learn-side-overlay");
      home.removeAttribute("data-learn-preview-maximized");
    };
  }, [workspaceLayoutElement, sheet, maximized]);
  const panel = (
    <PreviewPanelShell
      workspaceArea
      workspaceFocusKey="panel:learn-threads"
      mode={props.sheet ? "sheet" : "inline"}
      maximized={props.maximized}
      inlineSize={inlineSize}
      restoreFocusOnUnmount={() => document.querySelector("[data-right-panel-toggle]")}
    >
      {props.children}
    </PreviewPanelShell>
  );
  return props.sheet ? <div className="learn-side-overlay">{panel}</div> : panel;
}
