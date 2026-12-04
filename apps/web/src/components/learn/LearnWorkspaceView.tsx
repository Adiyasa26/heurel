import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type {
  LearnCourseDepth,
  LearnFsrsRating,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnPatchOp,
  LearnSelectionAnchor,
  LearnTreeSnapshot,
  LearnZoomLevel,
} from "@t3tools/contracts/learn";
import {
  buildLearnRouteSlugs,
  nextLearnSlug,
  unmetLearnPrerequisites,
} from "@t3tools/shared/learnTree";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BookPlusIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  FolderPlusIcon,
  GraduationCapIcon,
  PanelRightIcon,
  SettingsIcon,
  SquareMenuIcon,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { WorkspaceTitlebarControls } from "~/components/chat/PanelLayoutControls";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { RightPanelSheet } from "~/components/RightPanelSheet";
import { LearnHeaderBrand } from "~/components/sidebar/SidebarChrome";
import { SidebarUpdatePill } from "~/components/sidebar/SidebarUpdatePill";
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
import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useLearnStudioStore } from "~/learnStudioStore";
import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  useDesktopLearnOverlayState,
} from "~/lib/desktopLearnOverlay";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";

import { CourseDetailsCard } from "./CourseDetailsCard";
import { LearnGenerateCourseDialog } from "./LearnGenerateCourseDialog";
import { resolveLearnDepthPresentation } from "./learnDepth.logic";
import { LearnLessonReader } from "./LearnLessonReader";
import { LearnProjectPicker, openLearnAddProject } from "./LearnProjectSelect";
import { matchLearnShortcut } from "./learnShortcuts";
import { LearnSkillTreeCanvas } from "./LearnSkillTreeCanvas";
import {
  buildLearnTreeDisplayRows,
  isLiveLearnDraftTab,
  type LearnThreadTab,
  pickInitialLearnNodeSlug,
  resolveLearnThreadTabs,
} from "./learnPane.logic";
import {
  buildAskTutorSelectionPrompt,
  buildExplainNodePrompt,
  buildGenerateCoursePrompt,
  type LearnGenerateCourseSpec,
} from "./learnTutor.logic";
import { LearnHandsOnPreview } from "./notch/LearnHandsOnPreview";
import { useLearnTutor } from "./useLearnTutor";

// The threads sidebar embeds the full chat, which loads only when the sidebar opens.
const LearnThreadsSidebar = lazy(() =>
  import("./LearnThreadsSidebar").then((module) => ({ default: module.LearnThreadsSidebar })),
);

const THREADS_PANEL_WIDTH_STORAGE_KEY = "t3code:learn-threads-panel-width";
const THREADS_PANEL_DEFAULT_WIDTH = 480;
const DETAILS_WIDTH = 288;
const DETAILS_GAP = 12;

export interface LearnWorkspaceViewProps {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly projectId: ProjectId | null;
  /** The breadcrumb's first crumb. */
  readonly projectName: string | null;
  readonly courseId: string | undefined;
  readonly nodeSlug: string | undefined;
  /** The URL's zoom; without one the lesson opens at the depth's default. */
  readonly zoomLevel: LearnZoomLevel | undefined;
  readonly onNodeChange: (slug: string) => void;
  readonly onZoomChange: (zoom: LearnZoomLevel) => void;
  /** Under Settings or Usage: stays mounted, with its shortcuts and palette actions released. */
  readonly background?: boolean;
}

/** T3 Learn's main view: the skill tree or a lesson, with the work itself done hands-on. */
export function LearnWorkspaceView({
  environmentId,
  workspaceRoot,
  projectId,
  projectName,
  courseId,
  nodeSlug,
  zoomLevel,
  onNodeChange,
  onZoomChange,
  background = false,
}: LearnWorkspaceViewProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const client = useLearnRpcClient(environmentId);
  const permissions = useLearnPermissions(environmentId);
  const overlay = useDesktopLearnOverlayState();
  const tutor = useLearnTutor({ environmentId, projectId, workspaceRoot });

  const depth = useLearnStudioStore((state) => state.depth);
  const filter = useLearnStudioStore((state) => state.selectedFilter);
  const detailsOpen = useLearnStudioStore((state) => state.detailsOpen);
  const lessonOpen = useLearnStudioStore((state) => state.lessonOpen);
  const threadsView = useLearnStudioStore((state) => state.threadsView);
  const handsOnPreviewOpen = useLearnStudioStore((state) => state.handsOnPreviewOpen);
  const tutorOpen = useLearnStudioStore((state) => state.tutorOpen);
  const generateDialogOpen = useLearnStudioStore((state) => state.generateCourseDialogOpen);
  const storeActiveSlug = useLearnStudioStore((state) => state.activeSlug);
  const routeGoalSlug = useLearnStudioStore((state) => state.activeRouteGoalSlug);
  const shouldUseRightPanelSheet = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const [workspaceLayoutElement, setWorkspaceLayoutElement] = useState<HTMLDivElement | null>(null);
  const [maximizeRequested, setMaximizeRequested] = useState(false);

  const [tree, setTree] = useState<LearnTreeSnapshot | null>(null);
  const [courseMissing, setCourseMissing] = useState(false);
  const [loadingTree, setLoadingTree] = useState(false);
  const [nodeDocsBySlug, setNodeDocsBySlug] = useState<Readonly<Record<string, LearnNodeDocument>>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [initializingCourse, setInitializingCourse] = useState(false);
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [busyPatchId, setBusyPatchId] = useState<string | null>(null);
  const treeSeq = useRef(0);
  const nodeSeq = useRef(0);

  const activeSlug = nodeSlug ?? storeActiveSlug ?? (tree ? pickInitialLearnNodeSlug(tree) : null);
  const selected = tree?.nodes.find((node) => node.slug === activeSlug) ?? null;
  const shownDepth = depth ?? tree?.depth ?? "standard";
  const depthPresentation = resolveLearnDepthPresentation(shownDepth);
  const shownZoom = zoomLevel ?? depthPresentation.defaultZoom;
  const tutorEnabled = tutor.canUseTutor;
  const nodeDoc = activeSlug ? (nodeDocsBySlug[activeSlug] ?? null) : null;
  const cacheNodeDoc = (doc: LearnNodeDocument) =>
    setNodeDocsBySlug((prev) => ({ ...prev, [doc.slug]: doc }));
  const activeSlugRef = useRef(activeSlug);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tree refreshes land after awaits, so cache pruning must keep the slug on screen now, not the one their closure captured
  useEffect(() => {
    activeSlugRef.current = activeSlug;
  }, [activeSlug]);

  const publish = (next: {
    readonly tree: LearnTreeSnapshot | null;
    readonly loadingTree: boolean;
    readonly courseMissing: boolean;
  }) =>
    useLearnStudioStore.getState().syncCourseSnapshot({
      environmentId,
      workspaceRoot,
      courseId,
      projectId,
      activeSlug,
      ...next,
    });

  const applyTree = (next: LearnTreeSnapshot) => {
    if (tree !== null && tree.courseId !== next.courseId) {
      setNodeDocsBySlug({});
    } else if (tree !== null && tree.updatedAt !== next.updatedAt) {
      // Keep the open module's doc so the card doesn't blink; the rest revalidate on revisit.
      const shown = activeSlugRef.current;
      setNodeDocsBySlug((prev) => (shown && prev[shown] ? { [shown]: prev[shown] } : {}));
    }
    setTree(next);
    setCourseMissing(false);
    publish({ tree: next, loadingTree: false, courseMissing: false });
  };

  const loadTree = async (seq: number, root: string | null, course: string | undefined) => {
    if (!root) return;
    setLoadingTree(true);
    publish({ tree, loadingTree: true, courseMissing });
    const result = await client.getTree({
      workspaceRoot: root,
      ...(course ? { courseId: course } : {}),
    });
    if (treeSeq.current !== seq) return;
    setLoadingTree(false);
    if (!result.ok) {
      if (result.code === "not_found") {
        setTree(null);
        setNodeDocsBySlug({});
        setCourseMissing(true);
        publish({ tree: null, loadingTree: false, courseMissing: true });
        return;
      }
      setError(result.message);
      publish({ tree, loadingTree: false, courseMissing });
      return;
    }
    setError(null);
    applyTree(result.data);
  };

  const refreshTree = async (targetCourseId: string) => {
    if (!workspaceRoot) return;
    const result = await client.getTree({ workspaceRoot, courseId: targetCourseId });
    if (result.ok) applyTree(result.data);
  };

  const loadTreeForEffect = useEffectEvent(
    (seq: number, root: string | null, course: string | undefined) =>
      void loadTree(seq, root, course),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the course tree from the environment RPC when the workspace or course changes
  useEffect(() => {
    const seq = ++treeSeq.current;
    loadTreeForEffect(seq, workspaceRoot, courseId);
    return () => {
      if (treeSeq.current === seq) treeSeq.current += 1;
    };
  }, [workspaceRoot, courseId]);

  const loadNodeForEffect = useEffectEvent((slug: string, targetCourseId: string, seq: number) => {
    if (!workspaceRoot) return;
    void client
      .readNode({ workspaceRoot, courseId: targetCourseId, nodeSlug: slug })
      .then((result) => {
        if (nodeSeq.current !== seq) return;
        if (!result.ok) {
          setError(result.message);
          return;
        }
        cacheNodeDoc(result.data);
      });
  });

  const treeCourseId = tree?.courseId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the selected node's document from the environment RPC when the selection changes
  useEffect(() => {
    if (!activeSlug || !treeCourseId) return;
    const seq = ++nodeSeq.current;
    loadNodeForEffect(activeSlug, treeCourseId, seq);
    return () => {
      if (nodeSeq.current === seq) nodeSeq.current += 1;
    };
  }, [activeSlug, treeCourseId]);

  const selectNode = (slug: string) => {
    useLearnStudioStore.getState().setActiveSlug(slug);
    onNodeChange(slug);
  };

  const stopHandsOn = async () => {
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
    await desktopLearnOverlay.endHandsOn();
  };

  const startHandsOn = async (slug: string | null = activeSlug) => {
    if (!workspaceRoot || !tree) return;
    const node = tree.nodes.find((candidate) => candidate.slug === slug);
    const app = node?.targetApp ?? tree.targetApp ?? null;
    await desktopLearnOverlay.startHandsOn({
      environmentId,
      projectId,
      workspaceRoot,
      courseId: tree.courseId,
      activeNodeSlug: slug,
      tutorThreadId: tutor.activeTutorThreadId,
      targetLock: app ? { appName: app } : null,
    });
    if (!hasDesktopLearnOverlay()) useLearnStudioStore.getState().setHandsOnPreviewOpen(true);
  };

  const runCheck = async () => {
    if (!workspaceRoot || !nodeDoc || !permissions.canRunCheck) return;
    setBusyId(nodeDoc.slug);
    const result = await client.runCheck({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      nodeSlug: nodeDoc.slug,
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    cacheNodeDoc(result.data);
    await refreshTree(result.data.courseId);
  };

  const changeDepth = async (next: LearnCourseDepth) => {
    if (!workspaceRoot || !tree || next === shownDepth) return;
    const previous = depth;
    const previousZoom = shownZoom;
    useLearnStudioStore.getState().setDepth(next);
    onZoomChange(resolveLearnDepthPresentation(next).defaultZoom);
    const result = await client.setDepth({ workspaceRoot, courseId: tree.courseId, depth: next });
    if (!result.ok) {
      useLearnStudioStore.getState().setDepth(previous);
      onZoomChange(previousZoom);
      setError(result.message);
      return;
    }
    applyTree(result.data);
  };

  const recordReview = async (slug: string, rating: LearnFsrsRating) => {
    if (!workspaceRoot || !tree) return;
    setBusyId(slug);
    const result = await client.recordReview({
      workspaceRoot,
      courseId: tree.courseId,
      nodeSlug: slug,
      rating,
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.data.slug === activeSlug) cacheNodeDoc(result.data);
    await refreshTree(tree.courseId);
  };

  const resolveMistake = async (mistake: LearnMistakeEntry) => {
    if (!workspaceRoot || !tree) return;
    setBusyId(mistake.id);
    const result = await client.resolveMistake({
      workspaceRoot,
      courseId: tree.courseId,
      mistakeId: mistake.id,
      action: "resolve",
    });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.data.slug === activeSlug) cacheNodeDoc(result.data);
    await refreshTree(tree.courseId);
  };

  const initStarterCourse = async () => {
    if (!workspaceRoot || initializingCourse) return;
    setInitializingCourse(true);
    const result = await client.initStarterCourse({ workspaceRoot });
    setInitializingCourse(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    applyTree(result.data);
    const first = pickInitialLearnNodeSlug(result.data);
    if (first) selectNode(first);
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
      courseId: nodeDoc.courseId,
      nodeSlug: nodeDoc.slug,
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
    if (!workspaceRoot || !nodeDoc) return false;
    setBusyPatchId(patchId);
    const result = await client.resolvePatch({
      workspaceRoot,
      courseId: nodeDoc.courseId,
      patchId,
      action,
      ...(anchor ? { anchor } : {}),
    });
    setBusyPatchId(null);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    cacheNodeDoc(result.data);
    await refreshTree(result.data.courseId);
    return true;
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
    studio.setThreadsView("chat");
    studio.setTutorOpen(true);
  };

  const askTutor = (request: { readonly prompt: string; readonly titleSeed: string }) => {
    if (!tutorEnabled) return;
    openThreadChat();
    void tutor.sendToTutor(request);
  };

  const openLesson = (slug: string) => {
    selectNode(slug);
    useLearnStudioStore.getState().setLessonOpen(true);
  };

  const buildRoute = (slug: string) => {
    if (!tree) return;
    const studio = useLearnStudioStore.getState();
    studio.setActiveRouteGoalSlug(slug);
    studio.setLessonOpen(false);
    const routeSlugs = buildLearnRouteSlugs(tree.nodes, slug);
    const next = nextLearnSlug(tree.nodes, {
      routeGoal: slug,
      recommendedGoal: tree.recommendedGoal,
    });
    selectNode(next !== null && routeSlugs.includes(next) ? next : slug);
  };

  const changeRouteGoal = (slug: string | null) => {
    if (slug === null) useLearnStudioStore.getState().setActiveRouteGoalSlug(null);
    else buildRoute(slug);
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

  const generateCourse = (spec: LearnGenerateCourseSpec) => {
    if (!workspaceRoot) return;
    openThreadChat();
    void tutor.sendToTutor({
      prompt: buildGenerateCoursePrompt({ ...spec, workspaceRoot }),
      titleSeed: `Course: ${spec.topic}`,
      forceNewThread: true,
    });
  };

  const stableStartHandsOn = useStableCallback(() => void startHandsOn());
  const stableRunCheck = useStableCallback(() => void runCheck());
  const handleRouteKey = (event: KeyboardEvent) => {
    if (!tree || routeGoalSlug === null || (lessonOpen && workspaceRoot !== null)) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (
      event.target instanceof Element &&
      event.target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
    ) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      useLearnStudioStore.getState().setActiveRouteGoalSlug(null);
      return;
    }
    if (event.key !== "[" && event.key !== "]") return;
    const routeSlugs = buildLearnRouteSlugs(tree.nodes, routeGoalSlug);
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
    if (
      background ||
      event.defaultPrevented ||
      handsOnPreviewOpen ||
      isEditableFocused(event.target)
    )
      return;
    handleRouteKey(event);
    if (event.defaultPrevented) return;
    const action = matchLearnShortcut(event);
    // While a session runs, the desktop host owns these globally and the overlay handles them.
    if (action === "toggle-hands-on" && !overlay.active) {
      event.preventDefault();
      void startHandsOn();
    } else if (action === "check" && !overlay.active) {
      event.preventDefault();
      void runCheck();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the workspace's actions with the command palette and binds its keyboard shortcuts
  useEffect(() => {
    if (background) return;
    useLearnStudioStore
      .getState()
      .setWorkspaceActions({ startHandsOn: stableStartHandsOn, runCheck: stableRunCheck });
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      useLearnStudioStore.getState().setWorkspaceActions(null);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [background, stableStartHandsOn, stableRunCheck]);

  const reloadAfterHandsOn = useEffectEvent(() => {
    const seq = ++treeSeq.current;
    void loadTree(seq, workspaceRoot, courseId);
    if (activeSlug && treeCourseId) {
      const nodeRequest = ++nodeSeq.current;
      loadNodeForEffect(activeSlug, treeCourseId, nodeRequest);
    }
  });
  const wasHandsOnRef = useRef(overlay.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads the course once a Hands-On session ends, so progress earned in the overlay shows on the tree
  useEffect(() => {
    const ended = wasHandsOnRef.current && !overlay.active;
    wasHandsOnRef.current = overlay.active;
    if (ended) reloadAfterHandsOn();
  }, [overlay.active]);

  const detailsShown = detailsOpen && tree !== null && workspaceRoot !== null;
  const lessonShown = lessonOpen && tree !== null && workspaceRoot !== null;
  const lessonUnmet =
    tree && lessonShown && selected
      ? unmetLearnPrerequisites(selected, new Map(tree.nodes.map((node) => [node.slug, node])))
      : [];
  const routeSlugs =
    tree && routeGoalSlug !== null ? buildLearnRouteSlugs(tree.nodes, routeGoalSlug) : [];
  const lessonStepSlugs =
    tree && lessonShown
      ? routeSlugs.length > 0
        ? routeSlugs
        : buildLearnTreeDisplayRows(tree.nodes, null).map((row) => row.node.slug)
      : [];
  const threadsAvailable = tutorEnabled && environmentId !== null && projectId !== null;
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
  const handsOnNodeTitle = overlay.active
    ? (tree?.nodes.find((node) => node.slug === overlay.activeNodeSlug)?.title ?? null)
    : null;

  const threadsToggle = threadsAvailable ? (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label={threadsShown ? gt("Hide threads") : gt("Show threads")}
      side="bottom"
    >
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={threadsShown}
        onPressedChange={(pressed) => useLearnStudioStore.getState().setTutorOpen(pressed)}
        aria-label={threadsShown ? gt("Hide threads") : gt("Show threads")}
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
    >
      {threadsToggle}
    </WorkspaceTitlebarControls>
  ) : null;

  return (
    <div
      ref={setWorkspaceLayoutElement}
      className="relative flex h-dvh min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      {rightPanelControlsAtRoot ? titlebarControls : null}
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-col overflow-x-hidden",
          rightPanelMaximized ? "w-0 flex-none" : "flex-1",
        )}
        inert={rightPanelMaximized}
      >
        <WorkspacePageHeader
          electron={isElectron}
          reserveNativeControls={isElectron && !inlineRightPanelOwnsTitleBar}
          hasSidebar={false}
          className="relative justify-between"
        >
          {isElectron && rightPanelControlsAtRoot ? (
            <span
              aria-hidden
              className="pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] w-16 [-webkit-app-region:no-drag]"
            />
          ) : null}
          {!rightPanelControlsAtRoot && !rightPanelControlsInPanel ? titlebarControls : null}
          <div className="flex min-w-0 items-center gap-2">
            <LearnHeaderBrand
              isElectron={isElectron}
              onActivate={
                lessonShown ? () => useLearnStudioStore.getState().setLessonOpen(false) : undefined
              }
            />
            {projectName || tree ? (
              <span aria-hidden="true" className="relative z-10 h-4 w-px shrink-0 bg-border/65" />
            ) : null}
            <nav
              aria-label={gt("Breadcrumb")}
              className="relative z-10 flex min-w-0 items-center gap-1.5 text-sm"
            >
              {projectName ? (
                <span className="max-w-48 shrink-0 truncate text-muted-foreground">
                  {projectName}
                </span>
              ) : null}
              {tree ? (
                <>
                  {projectName ? <Crumb /> : null}
                  {lessonShown && selected ? (
                    <>
                      <button
                        type="button"
                        className="min-w-0 shrink truncate rounded-sm text-muted-foreground outline-none [-webkit-app-region:no-drag] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        onClick={() => useLearnStudioStore.getState().setLessonOpen(false)}
                      >
                        {tree.title}
                      </button>
                      <Crumb />
                      <h1 className="min-w-0 truncate font-medium text-foreground">
                        {selected.title}
                      </h1>
                    </>
                  ) : (
                    <h1 className="min-w-0 truncate font-medium text-foreground">{tree.title}</h1>
                  )}
                </>
              ) : null}
            </nav>
          </div>
          <div
            className={cn(
              "relative z-10 flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]",
              // Clears the panel toggle that floats over this header at the window's top right.
              threadsAvailable && !inlineRightPanelOwnsTitleBar && "pr-9",
            )}
          >
            <SharedTooltipTrigger
              side="bottom"
              label={gt("Settings")}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt("Settings")}
                  onClick={() => void navigate({ to: "/settings" })}
                />
              }
            >
              <SettingsIcon />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              side="bottom"
              label={gt("Usage")}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt("Usage")}
                  onClick={() => void navigate({ to: "/usage" })}
                />
              }
            >
              <ChartNoAxesColumnIcon />
            </SharedTooltipTrigger>
            <SidebarUpdatePill placement="topbar" />
            {tree ? (
              <>
                <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border/65" />
                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={detailsOpen ? gt("Hide course details") : gt("Show course details")}
                  side="bottom"
                >
                  <Toggle
                    className="relative shrink-0 [-webkit-app-region:no-drag]"
                    pressed={detailsOpen}
                    onPressedChange={(pressed) =>
                      useLearnStudioStore.getState().setDetailsOpen(pressed)
                    }
                    aria-label={detailsOpen ? gt("Hide course details") : gt("Show course details")}
                    variant="ghost"
                    size="sm"
                  >
                    <SquareMenuIcon className="size-4" />
                  </Toggle>
                </SharedTooltipTrigger>
              </>
            ) : null}
          </div>
        </WorkspacePageHeader>

        {error ? (
          <div role="alert" className="shrink-0 px-5 py-1.5 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {lessonShown && workspaceRoot ? (
            <LearnLessonReader
              node={nodeDoc}
              loading={activeSlug !== null && nodeDoc === null && error === null}
              workspaceRoot={workspaceRoot}
              environmentId={environmentId}
              zoomLevel={shownZoom}
              onZoomChange={onZoomChange}
              canProposePatch={permissions.canProposePatch}
              canResolvePatch={permissions.canResolvePatch}
              submittingProposal={submittingProposal}
              busyPatchId={busyPatchId}
              onSelectNode={selectNode}
              onProposePatch={proposePatch}
              onResolvePatch={(patchId, action) => void resolvePatch(patchId, action)}
              onReanchorPatch={(patchId, anchor) => resolvePatch(patchId, "reanchor", anchor)}
              unmetPrerequisites={lessonUnmet}
              routeStepCount={
                selected && lessonUnmet.length > 0
                  ? buildLearnRouteSlugs(tree?.nodes ?? [], selected.slug).length
                  : 0
              }
              onBuildRoute={routeGoalSlug === selected?.slug ? undefined : buildRoute}
              insetRight={detailsShown ? DETAILS_WIDTH + DETAILS_GAP * 2 : 0}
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
                        titleSeed: `Explain: ${anchor.text.trim().slice(0, 80)}`,
                      })
                  : undefined
              }
            />
          ) : tree ? (
            <LearnSkillTreeCanvas
              tree={tree}
              selectedSlug={activeSlug}
              filter={filter}
              insetRight={detailsShown ? DETAILS_WIDTH + DETAILS_GAP * 2 : 0}
              detailsShown={detailsShown}
              onFilterChange={(next) => useLearnStudioStore.getState().setSelectedFilter(next)}
              onSelectNode={selectNode}
              onOpenNode={openLesson}
              routeGoalSlug={routeGoalSlug}
              onRouteGoalChange={changeRouteGoal}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              {loadingTree ? (
                <Spinner size="sm" />
              ) : (
                <Empty size="compact">
                  <EmptyMedia variant="icon">
                    <GraduationCapIcon />
                  </EmptyMedia>
                  <EmptyHeader>
                    <EmptyTitle>
                      {workspaceRoot ? <T>No course here yet</T> : <T>Select a workspace</T>}
                    </EmptyTitle>
                    <EmptyDescription>
                      {courseMissing ? (
                        <T>
                          Generate a course with the AI Tutor, or start from the starter course.
                        </T>
                      ) : (
                        <T>Pick a project to open its course.</T>
                      )}
                    </EmptyDescription>
                  </EmptyHeader>
                  {workspaceRoot ? null : (
                    <EmptyContent>
                      <div className="flex flex-wrap justify-center gap-2">
                        <LearnProjectPicker variant="button" />
                        <Button onClick={openLearnAddProject}>
                          <FolderPlusIcon />
                          <T>Add project</T>
                        </Button>
                      </div>
                    </EmptyContent>
                  )}
                  {workspaceRoot ? (
                    <EmptyContent>
                      <div className="flex flex-wrap justify-center gap-2">
                        <LearnProjectPicker variant="button" />
                        <Button
                          disabled={!tutorEnabled}
                          onClick={() =>
                            useLearnStudioStore.getState().setGenerateCourseDialogOpen(true)
                          }
                        >
                          <BotIcon />
                          <T>Generate Course</T>
                        </Button>
                        <Button
                          variant="outline"
                          disabled={!permissions.canInitStarterCourse || initializingCourse}
                          onClick={() => void initStarterCourse()}
                        >
                          <BookPlusIcon />
                          <T>Create Starter Course</T>
                        </Button>
                      </div>
                    </EmptyContent>
                  ) : null}
                </Empty>
              )}
            </div>
          )}
          {detailsShown && tree ? (
            <CourseDetailsCard
              tree={tree}
              selected={selected}
              nodeDoc={nodeDoc}
              depth={shownDepth}
              canSetDepth={permissions.canSetDepth}
              onDepthChange={(next) => void changeDepth(next)}
              lessonOpen={lessonShown}
              zoomLevel={shownZoom}
              onZoomChange={onZoomChange}
              stepSlugs={lessonStepSlugs}
              onBackToTree={() => useLearnStudioStore.getState().setLessonOpen(false)}
              onAskTutorAboutNode={
                tutorEnabled && tutorNodeContext
                  ? () =>
                      askTutor({
                        prompt: buildExplainNodePrompt(tutorNodeContext),
                        titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
                      })
                  : undefined
              }
              onGenerateCourse={
                tutorEnabled
                  ? () => useLearnStudioStore.getState().setGenerateCourseDialogOpen(true)
                  : undefined
              }
              canRecordReview={permissions.canRecordReview}
              canResolveMistake={permissions.canResolveMistake}
              busyId={busyId}
              onSelectNode={selectNode}
              onOpenLesson={openLesson}
              onRecordReview={(slug, rating) => void recordReview(slug, rating)}
              onResolveMistake={(mistake) => void resolveMistake(mistake)}
              routeGoalSlug={routeGoalSlug}
              onRouteGoalChange={changeRouteGoal}
              handsOn={{
                active: overlay.active,
                activeNodeSlug: overlay.activeNodeSlug,
                activeNodeTitle: handsOnNodeTitle,
                onStart: () => void startHandsOn(),
                onStop: () => void stopHandsOn(),
              }}
            />
          ) : null}
        </div>
      </div>

      {threadsPresent && environmentId !== null && threadsPresence.value !== null ? (
        <LearnThreadsPanel
          sheet={shouldUseRightPanelSheet}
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
              tutor={tutor}
              view={threadsView}
              onViewChange={(view) => useLearnStudioStore.getState().setThreadsView(view)}
              onTutorTurnSettled={() => {
                const seq = ++treeSeq.current;
                void loadTree(seq, workspaceRoot, courseId);
              }}
              mode={shouldUseRightPanelSheet ? "sheet" : "inline"}
              maximized={rightPanelMaximized}
              layoutControls={rightPanelControlsInPanel ? threadsToggle : null}
            />
          </Suspense>
        </LearnThreadsPanel>
      ) : null}

      {tutorEnabled ? (
        <LearnGenerateCourseDialog
          open={generateDialogOpen}
          onOpenChange={(open) => useLearnStudioStore.getState().setGenerateCourseDialogOpen(open)}
          hasExistingCourse={tree !== null}
          canGenerate={tutor.canUseTutor}
          onGenerate={generateCourse}
        />
      ) : null}

      {handsOnPreviewOpen ? (
        <LearnHandsOnPreview
          background={background}
          onClose={() => useLearnStudioStore.getState().setHandsOnPreviewOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** The threads sidebar, resizable beside the stage or a sheet over it on narrow windows. */
function LearnThreadsPanel(props: {
  readonly sheet: boolean;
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

function Crumb() {
  return (
    <span aria-hidden="true" className="shrink-0 text-muted-foreground">
      {"/"}
    </span>
  );
}
