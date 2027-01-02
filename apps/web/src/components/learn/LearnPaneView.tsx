import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { LearnLockedPreview } from "./LearnLockedPreview";
import { LearnUnlockCheck } from "./LearnPretestDialog";
import { unmetLearnPrerequisiteChain } from "@heurel/shared/learnTree";
import { LearnCitationOpenContext, type OpenLearnCitation } from "./LearnCitationLink";
import {
  findLearnCitedNote,
  isLearnNoteInLesson,
  openLearnSourceCitation,
} from "./learnCitation.logic";
import { useIsLearnPlaceLeft } from "./useIsLearnPlaceLeft";
import { LearnSources } from "./LearnSourceLink";
import { useLearnCourseMaterials } from "./useLearnCourseMaterials";
import { LearnMaterialDialogs } from "./LearnCourseMaterials";
import { scopedThreadKey } from "@heurel/client-runtime/environment";
import { learnLessonRef } from "@heurel/client-runtime/state/learn";
import { LearnResultsNotices } from "./LearnResultsNotices";
import { useLearnResultsReload } from "./useLearnResultsReload";
import { useLearnUnsavedAnswers } from "./useLearnUnsavedAnswers";
import { LearnSavedRoutes, learnFollowedRouteSlugs, learnRouteGoalOf } from "./LearnSavedRoutes";
import { LearnPreflightBanner, learnEvidenceActions } from "./LearnReflection";
import { LearnWagerCard } from "./LearnWagerCard";
import { LearnVisualPrimitives } from "./LearnVisualPrimitives";

import type { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import { parseLearnBeats } from "@heurel/shared/learnBeats";
import { buildLearnContextRecord } from "@heurel/shared/learnContext";
import type {
  LearnJournalProposal,
  LearnRouteChange,
  LearnNodeDocument,
  LearnPatchOp,
  LearnPatchRecord,
  LearnSelectionAnchor,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
  LearnZoomLevel,
} from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BookOpenIcon,
  BookPlusIcon,
  PlusIcon,
  Code2Icon,
  FileCode2Icon,
  GraduationCapIcon,
  Minimize2Icon,
  PanelLeftIcon,
  RefreshCwIcon,
  RouteIcon,
} from "lucide-react";
import {
  type CSSProperties,
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { flushFileSaveSession } from "~/components/files/fileSaveSessions";

import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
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
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import type { LearnTreeViewState } from "~/learnStudioStore";
import { canSnapWindow } from "~/lib/browserCapabilities";
import { desktopLearnOverlay, readDesktopLearnOverlayState } from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";
import type { LearnHostBridge, LearnHostBridgeState } from "~/lib/learnHostBridge";
import { isInSideChatPane } from "~/lib/sideChatPane";
import {
  useLearnPermissions,
  useLearnRpcClient,
  type LearnCallResult,
  type LearnPermissions,
  type LearnRpcClient,
  type LearnStudioPermissions,
  type LearnStudioRpcClient,
} from "~/rpc/learn";
import { useQuietThreadShell } from "~/state/entities";

import { LearnChallengeBar } from "./LearnChallengeBar";
import { LearnFailureHelp } from "./LearnFailureHelp";
import { LearnFileCheckControl } from "./LearnFileCheckControl";
import { LearnExerciseEditor } from "./LearnExerciseEditor";
import { useSyncHandsOnTutorThread } from "./useSyncHandsOnTutorThread";
import { learnStepNeedsRepair } from "./learnSkillTree.logic";
import { LearnBeatLesson } from "./LearnBeatLesson";
import { LearnMaterialCanvas } from "./LearnMaterialCanvas";
import { celebrateLearnCheck } from "./learnRewards";
import { LearnPatchProposalCard } from "./LearnPatchProposalCard";
import { LearnLessonTools } from "./LearnLessonTools";
import { type LearnWidgetCheck, LearnWidgetResultContext } from "./learnWidgetResult";
import {
  LEARN_STUDIO_RATIO_PROPERTY,
  LearnStudioDivider,
  learnStudioRatioValue,
  readLearnStudioRatio,
} from "./LearnStudioDivider";
import { LearnTreeSidebar } from "./LearnTreeSidebar";
import {
  clearLearnQuickHelp,
  clearQuickHelpOnNodeChange,
  LearnQuickHelpContext,
  useLearnQuickHelp,
} from "./learnQuickHelpStore";
import {
  buildLearnBreadcrumb,
  countTreePendingItems,
  findAdjacentLearnNodes,
  isEditableEventTarget,
  isLearnDialogOpen,
  isSameLearnWorkspaceRoot,
  type LearnOpenedFile,
  learnPathBasename,
  nodeDirectionForShortcutKey,
  isSameLesson,
  normalizeLearnWorkspaceRelativePath,
  pickInitialLearnNodeSlug,
  resolveLearnEditorFilePath,
  zoomLevelForShortcutKey,
} from "./learnPane.logic";
import {
  canCheckLearnNode,
  latestMainCheck,
  ungradedCheck,
  isLearnObservationCheck,
} from "./learnHandsOn.logic";
import { tryLearnObservationVerify } from "./learnObservationCheck";
import type { LearnActivityTarget } from "./LearnCourseGeneration";
import { LearnStagedBuildBar } from "./LearnStagedBuildBar";
import {
  buildAskTutorSelectionPrompt,
  buildContinueMarginNotePrompt,
  learnPassageTitle,
  buildRewriteSelectionPrompt,
  buildExplainCheckFailurePrompt,
  buildDifferentExplanationPrompt,
  buildExplainNodePrompt,
  buildGuideExercisePrompt,
  LEARN_SNAP_PROMPTS,
} from "./learnTutor.logic";
import { useLearnProfilePrompt } from "./useLearnProfilePrompt";
import { type LearnNoteTarget, useLearnNotes } from "./useLearnNotes";
import { useLearnSimplifications } from "./useLearnSimplifications";
import { readTutorExplicitModelSelection, useLearnTutor } from "./useLearnTutor";
import { useLearnVersionDriftDeltaPack } from "./useLearnVersionDriftDeltaPack";
import { captureLearnWindowSnapForCheck } from "./learnWindowSnap";

// The tutor embeds the full chat, which only full-page Learn loads.
const LearnTutorPane = lazy(() =>
  import("./LearnTutorPane").then((module) => ({ default: module.LearnTutorPane })),
);
const LearnCreationActivity = lazy(() =>
  import("./LearnCourseGeneration").then((module) => ({ default: module.LearnCreationActivity })),
);

type LearnMobilePane = "lesson" | "code" | "tutor";

/** An injected client may carry the studio's progress writes; the pane uses whichever it has. */
type LearnPaneClient = LearnRpcClient &
  Partial<
    Pick<
      LearnStudioRpcClient,
      | "dismissEscalation"
      | "getNotebook"
      | "getUnlockCheck"
      | "unlockByCheck"
      | "recordWager"
      | "disputeEvidence"
      | "preflight"
      | "recordExternalCheck"
      | "appendJournal"
      | "removeJournalEntry"
      | "updateRoutes"
    >
  >;
type LearnPanePermissions = LearnPermissions &
  Partial<
    Pick<
      LearnStudioPermissions,
      | "canDismissEscalation"
      | "canGetUnlockCheck"
      | "canUnlockByCheck"
      | "canRecordWager"
      | "canDisputeEvidence"
      | "canPreflight"
      | "canRecordExternalCheck"
      | "canAppendJournal"
      | "canRemoveJournalEntry"
      | "canUpdateRoutes"
    >
  >;

export interface LearnPaneViewProps {
  readonly workspaceRoot: string | null;
  readonly courseId?: string | undefined;
  readonly initialNodeSlug?: string | undefined;
  readonly initialZoomLevel?: LearnZoomLevel | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly hostBridge?: LearnHostBridge | null | undefined;
  readonly hostBridgeState?: LearnHostBridgeState | undefined;
  readonly client?: LearnPaneClient | undefined;
  readonly permissions?: LearnPanePermissions | undefined;
  readonly onNodeChange?: ((slug: string) => void) | undefined;
  readonly onZoomChange?: ((zoom: LearnZoomLevel) => void) | undefined;
  /** Hides the in-pane Living Tree where the host shows the tree itself. */
  readonly hideTreeSidebar?: boolean | undefined;
  /** Controls the zoomed-into subtree; uncontrolled when undefined. */
  readonly hoistSlug?: string | null | undefined;
  readonly onHoistChange?: ((slug: string | null) => void) | undefined;
  /** A node the host selected; switches the shown node without remounting the pane. */
  readonly externalActiveSlug?: string | null | undefined;
  readonly onTreeSnapshotChange?: ((state: LearnTreeViewState) => void) | undefined;
  /** Whether the in-pane Living Tree starts open; defaults to open on wide viewports. */
  readonly defaultTreeOpen?: boolean | undefined;
  /** The 1/2/3 zoom and [/] node keys listen on the window, so a pane beside other content turns them off. */
  readonly zoomShortcutsEnabled?: boolean | undefined;
  /** Edits the node's exercise beside the lesson; only full-page Learn has the room. */
  readonly enableExerciseEditor?: boolean | undefined;
  /** The project whose threads the AI Tutor uses; the tutor needs it. */
  readonly projectId?: ProjectId | null | undefined;
  /** Docks an AI Tutor chat beside the lesson; only full-page Learn has the room. */
  readonly enableTutor?: boolean | undefined;
  /** Controls the Generate course dialog; uncontrolled when undefined. */
  readonly generateCourseDialogOpen?: boolean | undefined;
  readonly onGenerateCourseDialogOpenChange?: ((open: boolean) => void) | undefined;
  /** Controls whether the AI Tutor is docked; uncontrolled when undefined. */
  readonly tutorOpen?: boolean | undefined;
  readonly onTutorOpenChange?: ((open: boolean) => void) | undefined;
}

const DEFAULT_BRIDGE_STATE: LearnHostBridgeState = {
  embedded: false,
  connected: false,
  hostKind: "standalone",
  workspaceRoot: undefined,
  context: null,
  hasAuthBootstrapToken: false,
};

export function LearnPaneView({
  workspaceRoot,
  courseId,
  initialNodeSlug,
  initialZoomLevel = "material",
  environmentId = null,
  hostBridge = null,
  hostBridgeState = DEFAULT_BRIDGE_STATE,
  client: clientOverride,
  permissions: permissionsOverride,
  onNodeChange,
  onZoomChange,
  hideTreeSidebar = false,
  hoistSlug: controlledHoistSlug,
  onHoistChange,
  externalActiveSlug,
  onTreeSnapshotChange,
  defaultTreeOpen,
  zoomShortcutsEnabled = true,
  enableExerciseEditor = false,
  projectId = null,
  enableTutor = false,
  generateCourseDialogOpen: controlledGenerateOpen,
  onGenerateCourseDialogOpenChange,
  tutorOpen: controlledTutorOpen,
  onTutorOpenChange,
}: LearnPaneViewProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const defaultClient = useLearnRpcClient(environmentId);
  const defaultPermissions = useLearnPermissions(environmentId);
  const client: LearnPaneClient = clientOverride ?? defaultClient;
  const permissions: LearnPanePermissions = permissionsOverride ?? defaultPermissions;

  const [tree, setTree] = useState<LearnTreeSnapshot | null>(null);
  const [courseMissing, setCourseMissing] = useState(false);
  const [loadingTree, setLoadingTree] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);

  const [internalActiveSlug, setInternalActiveSlug] = useState<string | null>(
    initialNodeSlug ?? null,
  );
  const activeSlug = externalActiveSlug ?? internalActiveSlug;
  const [internalHoistSlug, setInternalHoistSlug] = useState<string | null>(null);
  const hoistSlug = controlledHoistSlug !== undefined ? controlledHoistSlug : internalHoistSlug;
  const [zoomLevel, setZoomLevel] = useState<LearnZoomLevel>(initialZoomLevel);
  const [treeOpen, setTreeOpen] = useState(
    () => defaultTreeOpen ?? (typeof window !== "undefined" ? window.innerWidth >= 768 : true),
  );

  const [nodeDoc, setNodeDoc] = useState<LearnNodeDocument | null>(null);
  const [loadingNode, setLoadingNode] = useState(false);
  const [nodeError, setNodeError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const unsaved = useLearnUnsavedAnswers(environmentId, workspaceRoot, setActionError);

  const [runningCheck, setRunningCheck] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);
  const [startingTwinRep, setStartingTwinRep] = useState(false);
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [busyPatchId, setBusyPatchId] = useState<string | null>(null);
  const [reanchoringPatch, setReanchoringPatch] = useState<LearnPatchRecord | null>(null);

  const studioEnabled = enableExerciseEditor && environmentId !== null && workspaceRoot !== null;
  const [editorDismissed, setEditorDismissed] = useState(false);
  const [openedFile, setOpenedFile] = useState<LearnOpenedFile | null>(null);
  const [activityTarget, setActivityTarget] = useState<LearnActivityTarget | null>(null);
  const paneRootRef = useRef<HTMLDivElement>(null);
  const activityOpenerRef = useRef<HTMLElement | null>(null);
  const wasActivityOpenRef = useRef(false);
  const activityCourseKey = `${environmentId ?? ""}\u0000${workspaceRoot ?? ""}\u0000${courseId ?? ""}`;
  const [prevActivityCourseKey, setPrevActivityCourseKey] = useState(activityCourseKey);
  if (activityCourseKey !== prevActivityCourseKey) {
    setPrevActivityCourseKey(activityCourseKey);
    setActivityTarget(null);
  }
  const [noteTarget, setNoteTarget] = useState<
    (LearnNoteTarget & { readonly slug: string }) | null
  >(null);
  const [mobilePane, setMobilePane] = useState<LearnMobilePane>("lesson");
  const [splitRatio, setSplitRatio] = useState(readLearnStudioRatio);
  const revealRequestSeq = useRef(0);
  const shownSlug = nodeDoc?.slug ?? null;
  // Each node opens on its own exercise, even after the last one's editor was closed.
  const [editorNodeSlug, setEditorNodeSlug] = useState(shownSlug);
  if (editorNodeSlug !== shownSlug) {
    setEditorNodeSlug(shownSlug);
    setEditorDismissed(false);
    setOpenedFile(null);
  }
  const activeEditorPath =
    studioEnabled && nodeDoc
      ? resolveLearnEditorFilePath({
          editorDismissed,
          openedFile,
          activeSlug: nodeDoc.slug,
          nodeExercisePath: nodeDoc.exercisePath,
        })
      : null;
  const editorVisible = activeEditorPath !== null;
  const canToggleEditor =
    studioEnabled &&
    nodeDoc !== null &&
    (nodeDoc.exercisePath !== undefined || openedFile?.nodeSlug === nodeDoc.slug);

  const tutorEnabled =
    enableTutor && environmentId !== null && projectId !== null && workspaceRoot !== null;
  // A step no command checks goes to the tutor, so it needs one.
  const canRunSelectedCheck =
    permissions.canRunCheck &&
    nodeDoc !== null &&
    canCheckLearnNode(nodeDoc) &&
    (!isLearnObservationCheck(nodeDoc) || tutorEnabled);
  const tutor = useLearnTutor({
    environmentId: tutorEnabled ? environmentId : null,
    projectId: tutorEnabled ? projectId : null,
    workspaceRoot: tutorEnabled ? workspaceRoot : null,
    courseId: tree?.courseId,
    tree,
  });
  useSyncHandsOnTutorThread({
    environmentId: tutorEnabled ? (environmentId ?? null) : null,
    workspaceRoot,
    threadId: tutor.activeTutorThreadId,
  });
  const [internalTutorOpen, setInternalTutorOpen] = useState(false);
  const tutorOpen = controlledTutorOpen ?? internalTutorOpen;
  // The command palette opens the tutor from outside, so it comes forward on narrow screens too.
  const [seenTutorOpen, setSeenTutorOpen] = useState(tutorOpen);
  if (seenTutorOpen !== tutorOpen) {
    setSeenTutorOpen(tutorOpen);
    if (tutorOpen) setMobilePane("tutor");
  }
  const tutorShown = tutorEnabled && tutorOpen;
  const shownMobilePane: LearnMobilePane =
    (mobilePane === "code" && !editorVisible) || (mobilePane === "tutor" && !tutorShown)
      ? "lesson"
      : mobilePane;
  const canStartCourse = tutorEnabled;
  const openNewCourse = () => {
    onGenerateCourseDialogOpenChange?.(true);
    void navigate({ to: "/learn/new", search: environmentId ? { env: environmentId } : {} });
  };

  const treeRequestSeq = useRef(0);
  const nodeRequestSeq = useRef(0);
  const treeViewRef = useRef<LearnTreeViewState>({
    tree: null,
    activeSlug: initialNodeSlug ?? null,
    loadingTree: false,
    courseMissing: false,
  });

  const publishTreeView = (patch: Partial<LearnTreeViewState>) => {
    treeViewRef.current = { ...treeViewRef.current, ...patch };
    onTreeSnapshotChange?.(treeViewRef.current);
  };

  // Every tree, selection and loading change goes through here so the host hears each one.
  const applyTreeView = (patch: Partial<LearnTreeViewState>) => {
    if (patch.tree !== undefined) setTree(patch.tree);
    if (patch.loadingTree !== undefined) setLoadingTree(patch.loadingTree);
    if (patch.courseMissing !== undefined) setCourseMissing(patch.courseMissing);
    if (patch.activeSlug !== undefined) setInternalActiveSlug(patch.activeSlug);
    publishTreeView(patch);
  };

  const changeHoist = (slug: string | null) => {
    setInternalHoistSlug(slug);
    onHoistChange?.(slug);
  };

  const effectiveCourseId = courseId ?? tree?.courseId;

  const setZoom = (next: LearnZoomLevel) => {
    setZoomLevel(next);
    onZoomChange?.(next);
  };

  const selectNode = (slug: string) => {
    clearQuickHelpOnNodeChange(slug);
    applyTreeView({ activeSlug: slug });
    setReanchoringPatch(null);
    setNoteTarget(null);
    setActionError(null);
    onNodeChange?.(slug);
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setTreeOpen(false);
    }
  };

  const loadNode = async (targetWorkspace: string, slug: string, targetCourseId?: string) => {
    const seq = ++nodeRequestSeq.current;
    setLoadingNode(true);
    setNodeError(null);
    const result = await client.readNode({
      workspaceRoot: targetWorkspace,
      ...(targetCourseId ? { courseId: targetCourseId } : {}),
      nodeSlug: slug,
    });
    if (nodeRequestSeq.current !== seq) return;
    setLoadingNode(false);
    if (!result.ok) {
      setNodeError(result.message);
      return;
    }
    setNodeDoc(result.data);
  };

  const loadTree = async (
    targetWorkspace: string,
    preferredSlug?: string | null,
    targetCourseId?: string,
  ) => {
    const seq = ++treeRequestSeq.current;
    setTreeError(null);
    applyTreeView({ loadingTree: true, courseMissing: false });
    const result = await client.getTree({
      workspaceRoot: targetWorkspace,
      ...(targetCourseId ? { courseId: targetCourseId } : {}),
    });
    if (treeRequestSeq.current !== seq) return;
    if (!result.ok) {
      if (result.code === "not_found") {
        setNodeDoc(null);
        applyTreeView({ loadingTree: false, tree: null, courseMissing: true });
        return;
      }
      setTreeError(result.message);
      applyTreeView({ loadingTree: false });
      return;
    }
    const nextSlug = pickInitialLearnNodeSlug(result.data, preferredSlug);
    applyTreeView({
      loadingTree: false,
      tree: result.data,
      courseMissing: false,
      ...(nextSlug !== null ? { activeSlug: nextSlug } : {}),
    });
    if (nextSlug !== null) {
      onNodeChange?.(nextSlug);
      await loadNode(targetWorkspace, nextSlug, result.data.courseId);
    } else {
      setNodeDoc(null);
    }
  };

  const refreshTreeOnly = async (targetWorkspace: string, targetCourseId?: string) => {
    const result = await client.getTree({
      workspaceRoot: targetWorkspace,
      ...(targetCourseId ? { courseId: targetCourseId } : {}),
    });
    if (result.ok) {
      applyTreeView({ tree: result.data });
    }
  };

  const fetchTreeForEffect = useEffectEvent(
    (targetWorkspace: string, targetCourseId: string | undefined, seq: number) => {
      // Only the host hears this load start; the pane keeps rendering what it has until it ends.
      publishTreeView({ loadingTree: true });
      return client
        .getTree({
          workspaceRoot: targetWorkspace,
          ...(targetCourseId ? { courseId: targetCourseId } : {}),
        })
        .then((result) => {
          if (treeRequestSeq.current !== seq) return;
          if (!result.ok) {
            if (result.code === "not_found") {
              setNodeDoc(null);
              setTreeError(null);
              applyTreeView({ loadingTree: false, tree: null, courseMissing: true });
              return;
            }
            setTreeError(result.message);
            applyTreeView({ loadingTree: false });
            return;
          }
          setTreeError(null);
          const nextSlug = pickInitialLearnNodeSlug(result.data, initialNodeSlug ?? activeSlug);
          applyTreeView({
            loadingTree: false,
            tree: result.data,
            courseMissing: false,
            ...(nextSlug !== null ? { activeSlug: nextSlug } : {}),
          });
          if (nextSlug !== null) {
            onNodeChange?.(nextSlug);
            void loadNode(targetWorkspace, nextSlug, result.data.courseId);
          } else {
            setNodeDoc(null);
          }
        });
    },
  );

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads course tree from the environment RPC when workspaceRoot or courseId changes
  useEffect(() => {
    if (!workspaceRoot) return;
    const seq = ++treeRequestSeq.current;
    void fetchTreeForEffect(workspaceRoot, courseId, seq);
    return () => {
      if (treeRequestSeq.current === seq) {
        treeRequestSeq.current += 1;
      }
    };
  }, [workspaceRoot, courseId]);

  const fetchNodeForEffect = useEffectEvent(
    (targetWorkspace: string, slug: string, targetCourseId: string, seq: number) => {
      if (nodeDoc?.slug === slug && nodeDoc.courseId === targetCourseId) return;
      void client
        .readNode({
          workspaceRoot: targetWorkspace,
          courseId: targetCourseId,
          nodeSlug: slug,
        })
        .then((result) => {
          if (nodeRequestSeq.current !== seq) return;
          setLoadingNode(false);
          if (!result.ok) {
            setNodeError(result.message);
            return;
          }
          setNodeError(null);
          setNodeDoc(result.data);
        });
    },
  );

  const treeCourseId = tree?.courseId ?? null;

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads the selected course node document when activeSlug changes
  useEffect(() => {
    if (!workspaceRoot || !activeSlug || !treeCourseId) return;
    const seq = ++nodeRequestSeq.current;
    fetchNodeForEffect(workspaceRoot, activeSlug, treeCourseId, seq);
    return () => {
      if (nodeRequestSeq.current === seq) {
        nodeRequestSeq.current += 1;
      }
    };
  }, [workspaceRoot, activeSlug, treeCourseId]);

  const handleHostFileSaved = useEffectEvent((filePath: string) => {
    if (!workspaceRoot || !tree || !permissions.canRunCheck || runningCheck) return;
    setRunningCheck(true);
    setActionError(null);
    const { courseId: checkedCourseId, resultsKey } = tree;
    const input = { workspaceRoot, courseId: checkedCourseId, resultsKey, filePath };
    void unsaved
      .checkInOrder(undefined, () => client.runCheck(input))
      .then((result) => {
        setRunningCheck(false);
        if (!result.ok) {
          // A save checks only what a command can: an unmapped file, a locked node, or a step
          // the tutor grades by observation is not a failure to report.
          if (result.code !== "not_found" && result.code !== "invalid_request") {
            setActionError(result.message);
          }
          return;
        }
        celebrateLearnCheck(
          tree.nodes.find((candidate) => candidate.slug === result.data.slug)?.status,
          result.data.status,
        );
        setNodeDoc(result.data);
        // A save can check another module's file, which moves the pane to that module.
        clearQuickHelpOnNodeChange(result.data.slug);
        applyTreeView({ activeSlug: result.data.slug });
        onNodeChange?.(result.data.slug);
        void refreshTreeOnly(workspaceRoot, tree.courseId);
      });
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- subscribes to external host bridge file-save notifications to auto-run exercise checks
  useEffect(() => {
    if (!hostBridge) return;
    return hostBridge.onFileSaved(handleHostFileSaved);
  }, [hostBridge]);

  // The route saved with the course orders the pager here too, as on the workspace.
  const adjacentNodes = tree
    ? findAdjacentLearnNodes(
        tree.nodes,
        hoistSlug,
        activeSlug,
        learnFollowedRouteSlugs(tree, learnRouteGoalOf(tree)),
      )
    : { previous: null, next: null };

  const handleShortcutKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (controlledGenerateOpen) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (
      isEditableEventTarget(event.target) ||
      isInSideChatPane(event.target) ||
      isLearnDialogOpen(event.target, document)
    ) {
      return;
    }
    const nextZoom = zoomLevelForShortcutKey(event.key);
    if (nextZoom !== null) {
      event.preventDefault();
      setZoom(nextZoom);
      return;
    }
    const direction = nodeDirectionForShortcutKey(event.key);
    const target = direction === null ? null : adjacentNodes[direction];
    if (target) {
      event.preventDefault();
      selectNode(target.slug);
    }
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- binds 1/2/3 zoom and [/] node keyboard shortcuts outside editable inputs and dialogs
  useEffect(() => {
    if (!zoomShortcutsEnabled) return;
    window.addEventListener("keydown", handleShortcutKeyDown);
    return () => window.removeEventListener("keydown", handleShortcutKeyDown);
  }, [zoomShortcutsEnabled]);

  /** The learner may have gone on to another lesson while the answer was on its way. */
  const showUpdatedLesson = (doc: LearnNodeDocument) =>
    setNodeDoc((current) => (current !== null && isSameLesson(current, doc) ? doc : current));

  const wager = nodeDoc?.wager ?? nodeDoc?.assessmentCapability?.wager;
  const evidenceActions = learnEvidenceActions(
    client,
    permissions,
    workspaceRoot,
    nodeDoc,
    showUpdatedLesson,
    unsaved.save,
  );
  const handleProposePatch = async (input: {
    readonly op: LearnPatchOp;
    readonly anchor: LearnSelectionAnchor;
    readonly summary: string;
  }): Promise<boolean> => {
    if (!workspaceRoot || !nodeDoc || !permissions.canProposePatch) return false;
    setSubmittingProposal(true);
    setActionError(null);
    const result = await client.proposePatch({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
      op: input.op,
      anchor: input.anchor,
      summary: input.summary,
    });
    setSubmittingProposal(false);
    if (!result.ok) {
      setActionError(result.message);
      return false;
    }
    const reread = await client.readNode({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      nodeSlug: nodeDoc.slug,
    });
    if (reread.ok) showUpdatedLesson(reread.data);
    else setActionError(reread.message);
    await refreshTreeOnly(workspaceRoot, nodeDoc.courseId);
    return true;
  };

  const handleResolvePatch = async (patchId: string, action: "accept" | "discard" | "revert") => {
    if (!workspaceRoot || !nodeDoc || !permissions.canResolvePatch) return;
    setBusyPatchId(patchId);
    setActionError(null);
    const result = await client.resolvePatch({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      patchId,
      action,
    });
    setBusyPatchId(null);
    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    showUpdatedLesson(result.data);
    // When the lesson on the screen is gone, the answer holds the lesson it belonged to.
    if (
      result.data.slug !== nodeDoc.slug &&
      treeViewRef.current.activeSlug === nodeDoc.slug &&
      treeViewRef.current.tree?.courseId === nodeDoc.courseId
    ) {
      setNodeDoc(result.data);
      setLoadingNode(false);
      setNodeError(null);
      selectNode(result.data.slug);
    }
    await refreshTreeOnly(workspaceRoot, nodeDoc.courseId);
  };

  const handleReanchorPatch = async (
    patchId: string,
    anchor: LearnSelectionAnchor,
  ): Promise<boolean> => {
    if (!workspaceRoot || !nodeDoc || !permissions.canResolvePatch) return false;
    if (busyPatchId !== null) return false;
    setBusyPatchId(patchId);
    setActionError(null);
    const result = await client.resolvePatch({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      patchId,
      action: "reanchor",
      anchor,
    });
    setBusyPatchId(null);
    if (!result.ok) {
      setActionError(result.message);
      return false;
    }
    setReanchoringPatch(null);
    showUpdatedLesson(result.data);
    await refreshTreeOnly(workspaceRoot, nodeDoc.courseId);
    return true;
  };

  const handleRequestHint = async () => {
    if (!workspaceRoot || !nodeDoc || !permissions.canRequestHint || requestingHint) return;
    setRequestingHint(true);
    setActionError(null);
    const result = await client.requestHint({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
    });
    setRequestingHint(false);
    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    showUpdatedLesson(result.data);
    await refreshTreeOnly(workspaceRoot, nodeDoc.courseId);
  };

  const handleDismissFailureHelp = async () => {
    const streak = nodeDoc?.failureEscalation?.consecutiveFailures;
    const dismiss = client.dismissEscalation;
    if (!workspaceRoot || !nodeDoc || !dismiss || streak === undefined || requestingHint) return;
    setRequestingHint(true);
    setActionError(null);
    const result = await dismiss({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
      streak,
    });
    setRequestingHint(false);
    if (result.ok) showUpdatedLesson(result.data);
    else setActionError(result.message);
  };

  const handleStartTwinRep = async () => {
    if (!workspaceRoot || !nodeDoc || !permissions.canStartTwinRep || startingTwinRep) return;
    // Starting Rep 2 means the solution is closed, so direct help ends with it.
    clearLearnQuickHelp({ courseId: nodeDoc.courseId, nodeSlug: nodeDoc.slug });
    setStartingTwinRep(true);
    setActionError(null);
    const result = await client.startTwinRep({
      workspaceRoot,
      ...learnLessonRef(nodeDoc),
    });
    setStartingTwinRep(false);
    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    showUpdatedLesson(result.data);
    await refreshTreeOnly(workspaceRoot, nodeDoc.courseId);
  };

  /** The learner may have gone on to another lesson while the answer waited to be saved. */
  const showChecked = async (before: LearnNodeDocument, checked: LearnNodeDocument) => {
    celebrateLearnCheck(before.status, checked.status);
    setNodeDoc((current) =>
      current === null || isSameLesson(current, before) ? checked : current,
    );
    if (workspaceRoot) await refreshTreeOnly(workspaceRoot, checked.courseId);
  };
  const recordExternalCheck = client.recordExternalCheck;
  const recordWidgetResult = async (check: LearnWidgetCheck): Promise<boolean> => {
    if (!workspaceRoot || !nodeDoc || recordExternalCheck === undefined) return false;
    setActionError(null);
    return unsaved.save(
      nodeDoc,
      (lesson) => recordExternalCheck({ workspaceRoot, ...lesson, ...check }),
      (checked) => showChecked(nodeDoc, checked),
    );
  };
  const widgetResultHandler =
    permissions.canRecordExternalCheck === true &&
    typeof recordExternalCheck === "function" &&
    nodeDoc?.status !== "locked"
      ? recordWidgetResult
      : null;

  const parsedBeats =
    nodeDoc?.format === "beats" ? parseLearnBeats(nodeDoc.zoomContent.material) : null;
  const beatLesson = parsedBeats !== null && parsedBeats.beats.length > 0 ? parsedBeats : null;

  const [busyJournalId, setBusyJournalId] = useState<string | null>(null);
  const appendJournal = client.appendJournal;
  const removeJournalEntry = client.removeJournalEntry;
  const canResolveJournal =
    permissions.canAppendJournal === true &&
    permissions.canRemoveJournalEntry === true &&
    typeof appendJournal === "function" &&
    typeof removeJournalEntry === "function";
  const lessonJournalProposals =
    tree && nodeDoc
      ? (tree.pendingJournalProposals ?? []).filter(
          (proposal) => proposal.nodeSlug === undefined || proposal.nodeSlug === nodeDoc.slug,
        )
      : [];
  const resolveJournalProposal = async (
    proposalId: string,
    write: () => Promise<LearnCallResult<LearnTreeSnapshot>>,
  ) => {
    setBusyJournalId(proposalId);
    setActionError(null);
    const result = await write();
    setBusyJournalId(null);
    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    applyTreeView({ tree: result.data });
  };
  const updateRoutes = client.updateRoutes;
  const canUpdateRoutes = permissions.canUpdateRoutes === true && updateRoutes !== undefined;
  const changeSavedRoutes = async (change: LearnRouteChange) => {
    if (!workspaceRoot || !tree || !canUpdateRoutes) return false;
    setActionError(null);
    const result = await updateRoutes({
      workspaceRoot,
      courseId: tree.courseId,
      resultsKey: tree.resultsKey,
      change,
    });
    if (!result.ok) {
      setActionError(result.message);
      return false;
    }
    applyTreeView({ tree: result.data });
    return true;
  };
  const acceptJournalProposal = (proposal: LearnJournalProposal) => {
    if (!workspaceRoot || !tree || !canResolveJournal || appendJournal === undefined) return;
    void resolveJournalProposal(proposal.id, () =>
      appendJournal({
        workspaceRoot,
        courseId: tree.courseId,
        kind: proposal.kind,
        text: proposal.text,
        ...(proposal.nodeSlug === undefined ? {} : { nodeSlug: proposal.nodeSlug }),
        proposalId: proposal.id,
      }),
    );
  };
  const discardJournalProposal = (proposalId: string) => {
    if (!workspaceRoot || !tree || !canResolveJournal || removeJournalEntry === undefined) return;
    void resolveJournalProposal(proposalId, () =>
      removeJournalEntry({ workspaceRoot, courseId: tree.courseId, entryId: proposalId }),
    );
  };

  const flushStudioEdits = async (): Promise<boolean> => {
    if (!studioEnabled || environmentId === null || workspaceRoot === null) return true;
    const paths = new Set([activeEditorPath, nodeDoc?.exercisePath]);
    const results = await Promise.all(
      [...paths].flatMap((relativePath) =>
        relativePath
          ? [flushFileSaveSession({ environmentId, cwd: workspaceRoot, relativePath })]
          : [],
      ),
    );
    return !results.includes(false);
  };

  const handleRunCheck = async () => {
    if (!workspaceRoot || !nodeDoc || !canRunSelectedCheck || runningCheck) return;
    if (isLearnObservationCheck(nodeDoc)) {
      const overlay = readDesktopLearnOverlayState();
      const handsOnHere =
        overlay.active &&
        overlay.courseId === nodeDoc.courseId &&
        overlay.activeNodeSlug === nodeDoc.slug &&
        isSameLearnWorkspaceRoot(overlay.workspaceRoot, workspaceRoot);
      // Locked on this node, a step without UIA predicates still snaps the target window.
      if (handsOnHere) {
        setRunningCheck(true);
        setActionError(null);
        const outcome = await tryLearnObservationVerify({
          verifyObservation: (input) =>
            unsaved.checkInOrder(input.nodeSlug, () => client.verifyObservation(input)),
          workspaceRoot,
          node: nodeDoc,
          canVerifyObservation: permissions.canVerifyObservation,
          captureTargetContext: () => desktopLearnOverlay.captureTargetContext(),
        });
        setRunningCheck(false);
        if (outcome.kind === "recorded") {
          celebrateLearnCheck(nodeDoc.status, outcome.node.status);
          showUpdatedLesson(outcome.node);
          await refreshTreeOnly(workspaceRoot, outcome.node.courseId);
          return;
        }
        if (outcome.kind === "error") {
          setActionError(outcome.message);
          return;
        }
        if (outcome.kind === "cancelled") return;
        await desktopLearnOverlay.snapToTutor({ checkStep: true });
        return;
      }
      askTutor({
        prompt: LEARN_SNAP_PROMPTS.checkWithoutSnap,
        titleSeed: `Check: ${nodeDoc.title}`,
      });
      return;
    }
    setRunningCheck(true);
    setActionError(null);
    if (!(await flushStudioEdits())) {
      setRunningCheck(false);
      setActionError(gt`Your edits could not be saved, so the check did not run.`);
      return;
    }
    await unsaved.save(
      nodeDoc,
      async (lesson) => {
        setRunningCheck(true);
        const result = await client.runCheck({ workspaceRoot, ...lesson });
        setRunningCheck(false);
        return result;
      },
      (checked) => showChecked(nodeDoc, checked),
    );
  };

  const showEditor = (visible: boolean) => {
    setEditorDismissed(!visible);
    setMobilePane(visible ? "code" : "lesson");
  };

  const showTutor = (visible: boolean) => {
    setInternalTutorOpen(visible);
    onTutorOpenChange?.(visible);
    if (visible) setMobilePane("tutor");
    else if (mobilePane === "tutor") setMobilePane("lesson");
  };

  const quickHelp = useLearnQuickHelp({
    learnClient: client,
    canRequestHint: permissions.canRequestHint,
    workspaceRoot,
    node: nodeDoc,
    onNode: async (doc) => {
      setNodeDoc(doc);
      if (workspaceRoot) await refreshTreeOnly(workspaceRoot, doc.courseId);
    },
    onError: setActionError,
  });
  const deltaPack = useLearnVersionDriftDeltaPack({
    target: nodeDoc?.target ?? tree?.target,
    steps: nodeDoc?.steps,
  });
  const materials = useLearnCourseMaterials(environmentId, tree);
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
  const askTutor = (request: {
    readonly prompt: string;
    readonly titleSeed: string;
    readonly forceNewThread?: boolean;
  }) => {
    if (!tutorEnabled) return;
    showTutor(true);
    void tutor.sendToTutor({
      ...request,
      // Only a new course starts a fresh thread, and it is not about the module on screen.
      learnContext: request.forceNewThread === true ? null : (readLearnContext?.() ?? null),
    });
  };

  const handleSnapWindowForCheck = async () => {
    if (
      !workspaceRoot ||
      !nodeDoc ||
      !canRunSelectedCheck ||
      runningCheck ||
      environmentId === null ||
      !tutorEnabled ||
      !canSnapWindow()
    ) {
      return;
    }
    setRunningCheck(true);
    setActionError(null);
    await captureLearnWindowSnapForCheck({
      environmentId,
      ensureTutorThread: async () =>
        tutor.activeTutorThreadId ?? (await tutor.startNewTutorThread()),
      onLanded: () => showTutor(true),
    });
    setRunningCheck(false);
  };

  const tutorNodeContext = nodeDoc
    ? {
        courseTitle: tree?.title ?? nodeDoc.courseId,
        courseId: nodeDoc.courseId,
        nodeSlug: nodeDoc.slug,
        nodeTitle: nodeDoc.title,
      }
    : null;
  const activeTutorModelSelection = useQuietThreadShell(
    environmentId !== null && tutor.activeTutorThreadId !== null
      ? scopeThreadRef(environmentId, tutor.activeTutorThreadId)
      : null,
  )?.modelSelection;
  const modelSelection =
    activeTutorModelSelection ??
    (environmentId !== null && projectId !== null
      ? readTutorExplicitModelSelection(environmentId, projectId)
      : undefined);
  const simplifier = useLearnSimplifications({
    environmentId,
    workspaceRoot,
    node: nodeDoc,
    modelSelection,
  });
  const startOpening = useIsLearnPlaceLeft(
    JSON.stringify([environmentId, workspaceRoot, tree?.courseId, activeSlug]),
  );
  const openCitedLesson = (slug: string, target: LearnNoteTarget | null) => {
    setMobilePane("lesson");
    // Only the full text has the passages and the notes.
    if (zoomLevel !== "material") setZoom("material");
    selectNode(slug);
    if (target !== null) setNoteTarget({ ...target, slug });
  };
  const openCitation: OpenLearnCitation = async (citation) => {
    if (!tree || !workspaceRoot) return "failed";
    const isLeft = startOpening();
    if (citation.kind === "source") return openLearnSourceCitation(materials, citation);
    if (citation.kind === "lesson") {
      const { passage, slug } = citation;
      if (!tree.nodes.some((node) => node.slug === slug)) return "missing";
      openCitedLesson(slug, passage === undefined ? null : { passage });
      return "opened";
    }
    const note = await findLearnCitedNote(
      client,
      { workspaceRoot, courseId: tree.courseId },
      citation.noteId,
    );
    if (isLeft()) return "opened";
    if (typeof note === "string") return note;
    if (!isLearnNoteInLesson(note)) return "missing";
    openCitedLesson(note.nodeSlug, { noteId: note.id, reattach: false });
    return "opened";
  };
  const notes = useLearnNotes({
    environmentId,
    workspaceRoot,
    node: nodeDoc,
    target: noteTarget?.slug === nodeDoc?.slug ? noteTarget : null,
    onTargetSettled: () => setNoteTarget(null),
    modelSelection,
    modelLabel: undefined,
    continueInTutor:
      tutorEnabled && tutorNodeContext
        ? (note) =>
            askTutor({
              prompt: buildContinueMarginNotePrompt({ ...tutorNodeContext, note }),
              titleSeed: `Question: ${note.turns[0]!.question.slice(0, 80)}`,
            })
        : undefined,
  });
  const mainCheck = nodeDoc && latestMainCheck(nodeDoc);
  const failedCheck =
    nodeDoc && !ungradedCheck(nodeDoc) && mainCheck?.passed === false ? mainCheck : null;

  const askTutorAboutSelection = (anchor: LearnSelectionAnchor) => {
    if (!tutorNodeContext) return;
    askTutor({
      prompt: buildAskTutorSelectionPrompt({
        ...tutorNodeContext,
        selectedText: anchor.text,
        headingPath: anchor.headingPath,
        exercisePath: nodeDoc?.exercisePath,
      }),
      titleSeed: `Explain: ${learnPassageTitle(anchor.text)}`,
    });
  };

  const askTutorAboutFailure = () => {
    if (!tutorNodeContext || !failedCheck) return;
    askTutor({
      prompt: buildExplainCheckFailurePrompt({
        ...tutorNodeContext,
        exercisePath: nodeDoc?.exercisePath,
        checkCommand: nodeDoc?.assessmentCapability ? undefined : nodeDoc?.checkSpec?.command,
        exitCode: failedCheck.exitCode,
        output: failedCheck.output,
        misconceptionTag: failedCheck.misconceptionTag,
        feedback: failedCheck.feedback,
      }),
      titleSeed: `Failed check: ${tutorNodeContext.nodeTitle}`,
    });
  };

  const askTutorToExplainNode = () => {
    if (!tutorNodeContext) return;
    askTutor({
      prompt: buildExplainNodePrompt(tutorNodeContext),
      titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
    });
  };

  const askTutorForDifferentExplanation = () => {
    if (!tutorNodeContext) return;
    askTutor({
      prompt: buildDifferentExplanationPrompt({
        ...tutorNodeContext,
        exercisePath: nodeDoc?.exercisePath,
        failures: nodeDoc?.failureEscalation?.consecutiveFailures ?? 0,
      }),
      titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
    });
  };

  const exercisePath = nodeDoc?.exercisePath;
  const askTutorAboutExercise = () => {
    if (!tutorNodeContext || !exercisePath) return;
    askTutor({
      prompt: buildGuideExercisePrompt({ ...tutorNodeContext, exercisePath }),
      titleSeed: `Exercise: ${tutorNodeContext.nodeTitle}`,
    });
  };

  // The tutor's agent writes course files and patches outside this pane.
  const reloadCourseAfterTutor = () => {
    if (workspaceRoot) void loadTree(workspaceRoot, activeSlug, courseId);
  };
  useLearnResultsReload(() => {
    reloadCourseAfterTutor();
    unsaved.retry();
  });

  const openWorkspaceFile = (filePath: string, line?: number) => {
    if (!studioEnabled || workspaceRoot === null) {
      hostBridge?.openFile({ filePath, ...(line === undefined ? {} : { line }) });
      return;
    }
    const relativePath = normalizeLearnWorkspaceRelativePath(filePath, workspaceRoot);
    if (relativePath === null) return;
    revealRequestSeq.current += 1;
    setOpenedFile({
      nodeSlug: shownSlug,
      relativePath,
      ...(line === undefined ? {} : { line }),
      requestId: revealRequestSeq.current,
    });
    showEditor(true);
  };
  const handleOpenWorkspaceFile =
    studioEnabled || (hostBridge !== null && hostBridgeState.connected)
      ? openWorkspaceFile
      : undefined;
  const openedFileForEditor =
    openedFile !== null && openedFile.relativePath === activeEditorPath ? openedFile : null;

  const lockedSummary =
    nodeDoc?.status === "locked" && !nodeDoc.blockingPrerequisites
      ? tree?.nodes.find((entry) => entry.slug === nodeDoc.slug)
      : undefined;
  const breadcrumb = tree ? buildLearnBreadcrumb(tree.nodes, activeSlug) : [];
  const pendingCounts = tree
    ? countTreePendingItems(tree.nodes)
    : { pendingProposals: 0, orphanedPatches: 0 };
  const totalAttention = pendingCounts.pendingProposals + pendingCounts.orphanedPatches;
  const hostContext = hostBridgeState.context;
  const hostDiagnostics = hostContext?.diagnostics ?? [];
  const hostErrorCount = hostDiagnostics.filter((d) => d.severity === "error").length;

  const activityOpen = activityTarget !== null;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- restores keyboard focus when closing chapter creation activity
  useLayoutEffect(() => {
    const wasOpen = wasActivityOpenRef.current;
    wasActivityOpenRef.current = activityOpen;
    if (!wasOpen || activityOpen) return;
    const opener = activityOpenerRef.current;
    activityOpenerRef.current = null;
    if (opener && opener.isConnected && !opener.hasAttribute("disabled") && opener.offsetParent) {
      opener.focus();
      return;
    }
    paneRootRef.current
      ?.querySelector<HTMLElement>('[data-testid="learn-course-writing-action"]:not([disabled])')
      ?.focus();
  }, [activityOpen]);
  if (tutorEnabled && !tutorShown && activityTarget !== null) {
    setActivityTarget(null);
  }

  const openWritingActivity = (target: LearnActivityTarget) => {
    const active = paneRootRef.current?.ownerDocument.activeElement;
    activityOpenerRef.current = active instanceof HTMLElement ? active : null;
    setActivityTarget(target);
    if (tutorEnabled) {
      showTutor(true);
      setMobilePane("tutor");
    }
  };

  const content = (
    <LearnQuickHelpContext value={quickHelp}>
      <LearnMaterialDialogs state={materials} />
      <div
        ref={paneRootRef}
        className="flex h-full min-h-0 w-full flex-col bg-background text-foreground"
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {tree && !hideTreeSidebar ? (
              <SharedTooltipTrigger
                label={treeOpen ? gt`Hide Living Tree` : gt`Show Living Tree`}
                render={
                  <Button
                    aria-label={treeOpen ? gt`Hide Living Tree` : gt`Show Living Tree`}
                    aria-pressed={treeOpen}
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => setTreeOpen(!treeOpen)}
                  >
                    <PanelLeftIcon />
                  </Button>
                }
              />
            ) : null}

            <nav
              aria-label={gt`Course breadcrumb`}
              className="flex min-w-0 items-center gap-1 overflow-hidden text-xs"
            >
              {breadcrumb.length > 0 ? (
                breadcrumb.map((crumb, index) => {
                  const isLast = index === breadcrumb.length - 1;
                  return (
                    <span key={crumb.slug} className="flex min-w-0 items-center gap-1">
                      {index > 0 ? (
                        <span aria-hidden="true" className="text-muted-foreground/60">
                          /
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className={
                          isLast
                            ? "truncate font-semibold text-foreground"
                            : "hidden truncate text-muted-foreground hover:text-foreground sm:inline"
                        }
                        onClick={() => selectNode(crumb.slug)}
                      >
                        {crumb.title}
                      </button>
                    </span>
                  );
                })
              ) : (
                <span className="truncate font-semibold text-foreground">
                  {tree?.title ?? gt`Heurel`}
                </span>
              )}
            </nav>

            {hoistSlug !== null ? (
              <Button size="micro" variant="outline" onClick={() => changeHoist(null)}>
                <Minimize2Icon />
                <T>Exit zoom</T>
              </Button>
            ) : null}

            {totalAttention > 0 && !treeOpen && !hideTreeSidebar ? (
              <Badge size="sm" variant="info">
                {totalAttention}
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {hostBridgeState.connected && hostContext?.activeFile ? (
              <SharedTooltipTrigger
                label={gt`Open ${{ file: hostContext.activeFile }} in editor`}
                render={
                  <Button
                    size="micro"
                    variant="outline"
                    onClick={() => {
                      if (hostContext.activeFile) {
                        hostBridge?.openFile({ filePath: hostContext.activeFile });
                      }
                    }}
                  >
                    <FileCode2Icon />
                    <span className="max-w-28 truncate">
                      {learnPathBasename(hostContext.activeFile)}
                    </span>
                    {hostContext.dirty ? (
                      <span
                        aria-label={gt`Unsaved changes`}
                        className="size-1.5 rounded-full bg-warning"
                      />
                    ) : null}
                    {hostDiagnostics.length > 0 ? (
                      <Badge size="sm" variant={hostErrorCount > 0 ? "error" : "warning"}>
                        {hostDiagnostics.length}
                      </Badge>
                    ) : null}
                  </Button>
                }
              />
            ) : null}

            {canToggleEditor ? (
              <SharedTooltipTrigger
                label={editorVisible ? gt`Hide code editor` : gt`Show code editor`}
                render={
                  <Button
                    aria-pressed={editorVisible}
                    size="micro"
                    variant="outline"
                    onClick={() => showEditor(!editorVisible)}
                  >
                    <Code2Icon />
                    <T context="toggle, shows the exercise code editor">Code</T>
                  </Button>
                }
              />
            ) : null}

            {tutorEnabled ? (
              <SharedTooltipTrigger
                label={tutorShown ? gt`Hide AI Tutor` : gt`Show AI Tutor`}
                render={
                  <Button
                    aria-pressed={tutorShown}
                    size="micro"
                    variant="outline"
                    onClick={() => showTutor(!tutorShown)}
                  >
                    <GraduationCapIcon />
                    <T context="toggle, shows the AI tutor chat">Tutor</T>
                  </Button>
                }
              />
            ) : null}

            <ToggleGroup
              aria-label={gt`Zoom level`}
              value={[zoomLevel]}
              onValueChange={(values) => {
                const next = values[0] as LearnZoomLevel | undefined;
                if (next) setZoom(next);
              }}
            >
              <ToggleGroupItem value="material" aria-label={gt`Material zoom (1)`}>
                <T>Material</T>
              </ToggleGroupItem>
              <ToggleGroupItem value="sheet" aria-label={gt`Sheet zoom (2)`}>
                <T>Sheet</T>
              </ToggleGroupItem>
              <ToggleGroupItem value="cue" aria-label={gt`Cue zoom (3)`}>
                <T>Cue</T>
              </ToggleGroupItem>
            </ToggleGroup>

            {tree ? (
              <Popover>
                <SharedTooltipTrigger
                  label={gt`Your routes`}
                  render={
                    <PopoverTrigger
                      render={
                        <Button aria-label={gt`Your routes`} size="icon-xs" variant="ghost" />
                      }
                    >
                      <RouteIcon />
                    </PopoverTrigger>
                  }
                />
                <PopoverPopup align="end" width="md">
                  <LearnSavedRoutes
                    tree={tree}
                    goalSlug={learnRouteGoalOf(tree)}
                    selectedSlug={activeSlug}
                    canEdit={canUpdateRoutes}
                    onChange={changeSavedRoutes}
                    onOpenStep={selectNode}
                  />
                </PopoverPopup>
              </Popover>
            ) : null}

            {workspaceRoot ? (
              <SharedTooltipTrigger
                label={gt`Refresh course`}
                render={
                  <Button
                    aria-label={gt`Refresh course`}
                    disabled={loadingTree || loadingNode}
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => void loadTree(workspaceRoot, activeSlug, effectiveCourseId)}
                  >
                    <RefreshCwIcon />
                  </Button>
                }
              />
            ) : null}
          </div>
        </header>

        {tree && workspaceRoot !== null ? (
          <LearnStagedBuildBar
            environmentId={environmentId}
            projectId={projectId}
            tree={{ ...tree, hasMaterial: materials.hasMaterial }}
            tutor={tutor}
            onStageSent={() => showTutor(true)}
            onCourseChanged={() => void refreshTreeOnly(workspaceRoot, effectiveCourseId)}
            onOpenActivity={environmentId !== null ? openWritingActivity : undefined}
            activeSlug={activeSlug}
            onStart={selectNode}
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
        {actionError ? (
          <div className="shrink-0 px-3 pt-2">
            <Alert variant="error">
              <AlertCircleIcon />
              <AlertTitle>
                <T>Action failed</T>
              </AlertTitle>
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {tree && !hideTreeSidebar ? (
            <LearnTreeSidebar
              tree={tree}
              activeSlug={activeSlug}
              hoistSlug={hoistSlug}
              open={treeOpen}
              onClose={() => setTreeOpen(false)}
              onSelectNode={selectNode}
              onHoist={(slug) => {
                changeHoist(slug);
                selectNode(slug);
              }}
              onExitHoist={() => changeHoist(null)}
            />
          ) : null}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {editorVisible || tutorShown ? (
              <div className="flex shrink-0 justify-center border-b border-border/70 px-3 py-1.5 lg:hidden">
                <ToggleGroup
                  aria-label={
                    tutorShown
                      ? gt`Show the lesson, the code, or the tutor`
                      : gt`Show the lesson or the code`
                  }
                  value={[shownMobilePane]}
                  onValueChange={(values) => {
                    const next = values[0];
                    if (next === "lesson" || next === "code" || next === "tutor") {
                      setMobilePane(next);
                    }
                  }}
                >
                  <ToggleGroupItem value="lesson">
                    <T>Lesson</T>
                  </ToggleGroupItem>
                  {editorVisible ? (
                    <ToggleGroupItem value="code">
                      <T context="toggle, shows the exercise code editor">Code</T>
                    </ToggleGroupItem>
                  ) : null}
                  {tutorShown ? (
                    <ToggleGroupItem value="tutor">
                      <T context="toggle, shows the AI tutor chat">Tutor</T>
                    </ToggleGroupItem>
                  ) : null}
                </ToggleGroup>
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <main
                className={cn(
                  "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                  shownMobilePane === "tutor" && "max-lg:hidden",
                )}
              >
                {!workspaceRoot ? (
                  <Empty size="compact">
                    <EmptyMedia variant="icon">
                      <BookOpenIcon />
                    </EmptyMedia>
                    <EmptyHeader>
                      <EmptyTitle>
                        <T>Select a workspace</T>
                      </EmptyTitle>
                      <EmptyDescription>
                        <T>
                          Open a project folder with a <code>course/</code> directory, or pick a
                          project to create a starter course.
                        </T>
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : loadingTree && tree === null ? (
                  <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Spinner size="sm" />
                    <T>Loading course…</T>
                  </div>
                ) : courseMissing ? (
                  <Empty size="compact">
                    <EmptyMedia variant="icon">
                      <BookPlusIcon />
                    </EmptyMedia>
                    <EmptyHeader>
                      <EmptyTitle>
                        <T>No course in this workspace yet</T>
                      </EmptyTitle>
                      <EmptyDescription>
                        <T>Describe a goal or try a short activity to get started.</T>
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <div className="flex flex-wrap justify-center gap-2">
                        {canStartCourse ? (
                          <Button disabled={!tutor.canUseTutor} onClick={openNewCourse}>
                            <PlusIcon />
                            <T>New course</T>
                          </Button>
                        ) : null}
                      </div>
                    </EmptyContent>
                  </Empty>
                ) : treeError ? (
                  <div className="p-4">
                    <Alert variant="error">
                      <AlertCircleIcon />
                      <AlertTitle>
                        <T>Unable to load course</T>
                      </AlertTitle>
                      <AlertDescription>
                        <p>{treeError}</p>
                        <div>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              void loadTree(workspaceRoot, activeSlug, effectiveCourseId)
                            }
                          >
                            <T>Try again</T>
                          </Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  </div>
                ) : (
                  <>
                    <div
                      className="flex min-h-0 flex-1 overflow-hidden"
                      style={
                        editorVisible
                          ? ({
                              [LEARN_STUDIO_RATIO_PROPERTY]: learnStudioRatioValue(splitRatio),
                            } as CSSProperties)
                          : undefined
                      }
                    >
                      <div
                        className={cn(
                          "flex min-h-0 min-w-0 flex-1 flex-col",
                          editorVisible && "lg:flex-none lg:basis-(--learn-lesson-ratio)",
                          editorVisible && shownMobilePane === "code" && "max-lg:hidden",
                        )}
                      >
                        <ScrollArea className="min-h-0 flex-1">
                          <div
                            tabIndex={-1}
                            data-testid="learn-lesson-pane"
                            className={cn(
                              "mx-auto flex w-full flex-col gap-4 px-4 py-4 outline-none",
                              beatLesson ? "max-w-6xl" : "max-w-3xl",
                            )}
                          >
                            {loadingNode && nodeDoc === null ? (
                              <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                                <Spinner size="sm" />
                                <T>Loading node…</T>
                              </div>
                            ) : nodeError ? (
                              <Alert variant="error">
                                <AlertCircleIcon />
                                <AlertTitle>
                                  <T>Unable to read node</T>
                                </AlertTitle>
                                <AlertDescription>{nodeError}</AlertDescription>
                              </Alert>
                            ) : nodeDoc ? (
                              <>
                                {nodeDoc.status === "locked" ? (
                                  <LearnLockedPreview
                                    node={nodeDoc}
                                    onSelectNode={selectNode}
                                    unmetPrerequisites={
                                      tree && lockedSummary
                                        ? unmetLearnPrerequisiteChain(tree.nodes, lockedSummary)
                                        : []
                                    }
                                    unlockCheck={
                                      nodeDoc.canUnlockByCheck &&
                                      tree &&
                                      !tree.resultsIssue &&
                                      tree.resultsKey === nodeDoc.resultsKey &&
                                      tree.courseId === nodeDoc.courseId &&
                                      activeSlug === nodeDoc.slug &&
                                      permissions.canGetUnlockCheck &&
                                      permissions.canUnlockByCheck &&
                                      client.getUnlockCheck &&
                                      client.unlockByCheck ? (
                                        <LearnUnlockCheck
                                          key={JSON.stringify([
                                            activityCourseKey,
                                            nodeDoc.courseId,
                                            nodeDoc.slug,
                                            nodeDoc.resultsKey,
                                          ])}
                                          input={{ workspaceRoot, ...learnLessonRef(nodeDoc) }}
                                          commands={{
                                            getUnlockCheck: client.getUnlockCheck,
                                            unlockByCheck: client.unlockByCheck,
                                          }}
                                          onUnlocked={(updated) => {
                                            applyTreeView({ tree: updated });
                                            void loadNode(
                                              workspaceRoot,
                                              nodeDoc.slug,
                                              updated.courseId,
                                            );
                                          }}
                                        />
                                      ) : null
                                    }
                                  />
                                ) : (
                                  <>
                                    {tree &&
                                    permissions.canPreflight &&
                                    client.preflight &&
                                    ungradedCheck(nodeDoc) === "environment_blocked" ? (
                                      <LearnPreflightBanner
                                        tree={tree}
                                        client={{ preflight: client.preflight }}
                                        blockedNode={
                                          ungradedCheck(nodeDoc) === "environment_blocked"
                                            ? nodeDoc.slug
                                            : undefined
                                        }
                                      />
                                    ) : null}
                                    {tree?.nodes.some(
                                      (node) =>
                                        node.slug === nodeDoc.slug && learnStepNeedsRepair(node),
                                    ) ? (
                                      <Alert
                                        variant="warning"
                                        data-testid="learn-needs-repair-banner"
                                      >
                                        <AlertDescription>
                                          <T>
                                            This lesson needs repair. You can read it, but parts may
                                            be wrong until the course is fixed.
                                          </T>
                                        </AlertDescription>
                                      </Alert>
                                    ) : null}
                                    <LearnLessonTools
                                      key={nodeDoc.courseId + ":" + nodeDoc.slug}
                                      node={nodeDoc}
                                      courseTargetApp={tree?.targetApp}
                                      environmentId={environmentId}
                                      tutor={tutor}
                                      readLearnContext={readLearnContext}
                                      onOpenTutor={() => showTutor(true)}
                                    />
                                    {wager ? (
                                      <LearnWagerCard
                                        key={nodeDoc.slug + wager.id}
                                        wager={wager}
                                        evidence={nodeDoc.evidence}
                                        disputes={nodeDoc.disputes}
                                        {...evidenceActions}
                                      />
                                    ) : null}
                                    <LearnWidgetResultContext value={widgetResultHandler}>
                                      {beatLesson !== null ? (
                                        <LearnBeatLesson
                                          // Every module starts at its first beat.
                                          key={`${nodeDoc.courseId}:${nodeDoc.slug}`}
                                          node={nodeDoc}
                                          lesson={beatLesson}
                                          cwd={workspaceRoot}
                                          environmentId={environmentId}
                                          notes={notes}
                                          simplifier={simplifier}
                                          onAskTutor={
                                            tutorEnabled ? askTutorAboutSelection : undefined
                                          }
                                        />
                                      ) : (
                                        <LearnMaterialCanvas
                                          node={nodeDoc}
                                          notes={notes}
                                          simplifier={simplifier}
                                          zoomLevel={zoomLevel}
                                          cwd={workspaceRoot}
                                          environmentId={environmentId}
                                          canProposePatch={permissions.canProposePatch}
                                          reanchoringPatch={reanchoringPatch}
                                          submittingProposal={submittingProposal}
                                          onCancelReanchor={() => setReanchoringPatch(null)}
                                          onSelectNode={selectNode}
                                          onProposePatch={handleProposePatch}
                                          onReanchorPatch={handleReanchorPatch}
                                          onOpenWorkspaceFile={handleOpenWorkspaceFile}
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
                                          onAskTutor={
                                            tutorEnabled ? askTutorAboutSelection : undefined
                                          }
                                        />
                                      )}
                                    </LearnWidgetResultContext>
                                    {!beatLesson ? (
                                      <LearnVisualPrimitives
                                        specs={
                                          nodeDoc.visualPrimitives ??
                                          nodeDoc.assessmentCapability?.visualPrimitives
                                        }
                                      />
                                    ) : null}

                                    <LearnPatchProposalCard
                                      node={nodeDoc}
                                      canResolvePatch={permissions.canResolvePatch}
                                      busyPatchId={busyPatchId}
                                      reanchoringPatchId={reanchoringPatch?.id ?? null}
                                      onResolvePatch={(patchId, action) =>
                                        void handleResolvePatch(patchId, action)
                                      }
                                      onStartReanchor={(patch) => {
                                        setReanchoringPatch(patch);
                                        if (zoomLevel !== "material") setZoom("material");
                                      }}
                                      onCancelReanchor={() => setReanchoringPatch(null)}
                                      journalProposals={lessonJournalProposals}
                                      canResolveJournal={canResolveJournal}
                                      busyJournalId={busyJournalId}
                                      onAcceptJournalProposal={acceptJournalProposal}
                                      onDiscardJournalProposal={discardJournalProposal}
                                    />
                                  </>
                                )}
                                {adjacentNodes.previous || adjacentNodes.next ? (
                                  <LearnNodePager
                                    previous={adjacentNodes.previous}
                                    next={adjacentNodes.next}
                                    nodePassed={
                                      nodeDoc.lastCheck?.passed === true ||
                                      nodeDoc.status === "verified" ||
                                      nodeDoc.status === "owned"
                                    }
                                    onSelectNode={selectNode}
                                  />
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        </ScrollArea>
                      </div>
                      {editorVisible &&
                      activeEditorPath !== null &&
                      environmentId !== null &&
                      nodeDoc ? (
                        <>
                          <LearnStudioDivider ratio={splitRatio} onRatioChange={setSplitRatio} />
                          <div
                            className={cn(
                              "flex min-h-0 min-w-0 flex-1 flex-col",
                              shownMobilePane === "lesson" && "max-lg:hidden",
                            )}
                          >
                            <LearnExerciseEditor
                              environmentId={environmentId}
                              cwd={workspaceRoot}
                              relativePath={activeEditorPath}
                              exercisePath={nodeDoc.exercisePath}
                              revealLine={openedFileForEditor?.line}
                              revealRequestId={openedFileForEditor?.requestId}
                              hasCheck={nodeDoc.hasCheck}
                              canRunCheck={canRunSelectedCheck}
                              runningCheck={runningCheck}
                              onSaveAndCheck={() => void handleRunCheck()}
                              onOpenExerciseFile={() => setOpenedFile(null)}
                              onClose={() => showEditor(false)}
                            />
                          </div>
                        </>
                      ) : null}
                    </div>

                    {nodeDoc && nodeDoc.status !== "locked" ? (
                      <LearnFailureHelp
                        node={nodeDoc}
                        busy={requestingHint}
                        onHint={
                          permissions.canRequestHint ? () => void handleRequestHint() : undefined
                        }
                        onExplain={tutorEnabled ? askTutorForDifferentExplanation : undefined}
                        onReview={selectNode}
                        onDismiss={
                          permissions.canDismissEscalation
                            ? () => void handleDismissFailureHelp()
                            : undefined
                        }
                        className="shrink-0 border-t border-border/70 bg-card/85 px-3 py-2"
                      />
                    ) : null}
                    {nodeDoc && nodeDoc.status !== "locked" ? (
                      <LearnChallengeBar
                        node={nodeDoc}
                        fileCheckControl={
                          workspaceRoot === null ? null : (
                            <LearnFileCheckControl
                              environmentId={environmentId}
                              node={nodeDoc}
                              disabled={!canRunSelectedCheck || runningCheck}
                              check={(attachmentId) =>
                                client.runCheck({
                                  workspaceRoot,
                                  ...learnLessonRef(nodeDoc),
                                  attachmentId,
                                })
                              }
                              onChecked={(checked) => {
                                celebrateLearnCheck(nodeDoc.status, checked.status);
                                showUpdatedLesson(checked);
                                void refreshTreeOnly(workspaceRoot, checked.courseId);
                              }}
                            />
                          )
                        }
                        canRunCheck={canRunSelectedCheck}
                        canRequestHint={permissions.canRequestHint}
                        canStartTwinRep={permissions.canStartTwinRep}
                        runningCheck={runningCheck}
                        requestingHint={requestingHint}
                        startingTwinRep={startingTwinRep}
                        onRunCheck={() => void handleRunCheck()}
                        onSnapWindowForCheck={
                          canSnapWindow() && environmentId !== null && tutorEnabled
                            ? () => void handleSnapWindowForCheck()
                            : undefined
                        }
                        onRequestHint={() => void handleRequestHint()}
                        onStartTwinRep={() => void handleStartTwinRep()}
                        quickHelp={quickHelp}
                        onAskTutorAboutFailure={tutorEnabled ? askTutorAboutFailure : undefined}
                      />
                    ) : null}
                  </>
                )}
              </main>
              {tutorShown && environmentId !== null ? (
                <div
                  className={cn(
                    "flex min-h-0 w-full min-w-0 flex-col lg:w-[380px] lg:shrink-0 lg:border-l lg:border-border/70 xl:w-[420px]",
                    shownMobilePane !== "tutor" && "max-lg:hidden",
                  )}
                >
                  <Suspense
                    fallback={
                      <div className="flex flex-1 items-center justify-center">
                        <Spinner size="sm" />
                      </div>
                    }
                  >
                    {activityTarget !== null ? (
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
                    ) : (
                      <LearnTutorPane
                        environmentId={environmentId}
                        tutor={tutor}
                        onExplainConcept={tutorNodeContext ? askTutorToExplainNode : undefined}
                        onGuideExercise={
                          tutorNodeContext && exercisePath ? askTutorAboutExercise : undefined
                        }
                        onExplainFailure={
                          tutorNodeContext && failedCheck ? askTutorAboutFailure : undefined
                        }
                        onGenerateCourse={courseMissing ? openNewCourse : undefined}
                        onTutorTurnSettled={reloadCourseAfterTutor}
                        onOpenWorkspaceFile={handleOpenWorkspaceFile}
                        readLearnContext={readLearnContext}
                        readSessionHandoff={() => tree?.lastSessionHandoff ?? null}
                        onClose={() => showTutor(false)}
                      />
                    )}
                  </Suspense>
                </div>
              ) : null}
            </div>
          </div>
        </div>
        {activityTarget !== null && !tutorEnabled && environmentId !== null ? (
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
      </div>
    </LearnQuickHelpContext>
  );
  return (
    <LearnSources value={materials}>
      <LearnCitationOpenContext value={openCitation}>{content}</LearnCitationOpenContext>
    </LearnSources>
  );
}

function LearnNodePager({
  previous,
  next,
  nodePassed,
  onSelectNode,
}: {
  readonly previous: LearnTreeNodeSummary | null;
  readonly next: LearnTreeNodeSummary | null;
  /** A passed check makes moving on the suggested step. */
  readonly nodePassed: boolean;
  readonly onSelectNode: (slug: string) => void;
}) {
  const gt = useGT();
  return (
    <nav
      aria-label={gt`Lesson navigation`}
      className="flex items-center gap-2 border-t border-border/70 pt-4"
    >
      {previous ? (
        <div className="flex min-w-0 flex-1 justify-start">
          <Button size="sm" variant="outline" onClick={() => onSelectNode(previous.slug)}>
            <ArrowLeftIcon />
            <span className="opacity-70">
              <T context="button, goes to the previous lesson">Previous</T>
            </span>
            <span className="max-w-48 truncate">{previous.title}</span>
          </Button>
        </div>
      ) : (
        <div className="flex-1" />
      )}
      {next ? (
        <div className="flex min-w-0 flex-1 justify-end">
          <Button
            size="sm"
            variant={nodePassed ? "default" : "outline"}
            onClick={() => onSelectNode(next.slug)}
          >
            <span className="opacity-70">
              <T context="button, goes to the next lesson">Next</T>
            </span>
            <span className="max-w-48 truncate">{next.title}</span>
            <ArrowRightIcon />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
