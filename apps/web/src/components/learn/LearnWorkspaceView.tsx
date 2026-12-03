import type { DesktopLearnTargetWindow, EnvironmentId, ProjectId } from "@t3tools/contracts";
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
import { T, useGT } from "gt-react";
import {
  BookPlusIcon,
  BotIcon,
  FolderPlusIcon,
  GraduationCapIcon,
  LockIcon,
  PanelRightIcon,
  PlayIcon,
  SquareIcon,
  SquareMenuIcon,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { WorkspaceTitlebarControls } from "~/components/chat/PanelLayoutControls";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { RightPanelSheet } from "~/components/RightPanelSheet";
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
import { openLearnAddProject } from "./LearnProjectSelect";
import { learnShortcutLabel, matchLearnShortcut } from "./learnShortcuts";
import { LearnSkillTreeCanvas } from "./LearnSkillTreeCanvas";
import { LearnTargetWindowMenu, TargetAppIcon } from "./LearnTargetWindowMenu";
import {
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
  /** Shown at the end of the header, such as the project picker while the sidebar is hidden. */
  readonly headerAccessory?: ReactNode;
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
  headerAccessory,
}: LearnWorkspaceViewProps) {
  const gt = useGT();
  const client = useLearnRpcClient(environmentId);
  const permissions = useLearnPermissions(environmentId);
  const overlay = useDesktopLearnOverlayState();
  const tutor = useLearnTutor({ environmentId, projectId, workspaceRoot });

  const depth = useLearnStudioStore((state) => state.depth);
  const filter = useLearnStudioStore((state) => state.selectedFilter);
  const detailsOpen = useLearnStudioStore((state) => state.detailsOpen);
  const lessonOpen = useLearnStudioStore((state) => state.lessonOpen);
  const threadsView = useLearnStudioStore((state) => state.threadsView);
  const targetAppLock = useLearnStudioStore((state) => state.targetAppLock);
  const targetAppIconDataUrl = useLearnStudioStore((state) => state.targetAppIconDataUrl);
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
  const [nodeDoc, setNodeDoc] = useState<LearnNodeDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [initializingCourse, setInitializingCourse] = useState(false);
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [busyPatchId, setBusyPatchId] = useState<string | null>(null);
  const treeSeq = useRef(0);
  const nodeSeq = useRef(0);

  const activeSlug = nodeSlug ?? storeActiveSlug ?? (tree ? pickInitialLearnNodeSlug(tree) : null);
  const selected = tree?.nodes.find((node) => node.slug === activeSlug) ?? null;
  const targetApp = targetAppLock ?? selected?.targetApp ?? tree?.targetApp ?? null;
  const shownDepth = depth ?? tree?.depth ?? "standard";
  const depthPresentation = resolveLearnDepthPresentation(shownDepth);
  const shownZoom = zoomLevel ?? depthPresentation.defaultZoom;
  const tutorEnabled = tutor.canUseTutor;
  const selectedDoc = nodeDoc?.slug === activeSlug ? nodeDoc : null;
  // While a session runs the overlay owns the lock; otherwise the header shows the course default.
  const headerLock = overlay.active
    ? overlay.targetLock
    : targetApp
      ? { appName: targetApp, connected: false }
      : null;
  const headerLockIcon = overlay.active
    ? (overlay.targetLock?.iconDataUrl ?? null)
    : targetAppLock !== null
      ? targetAppIconDataUrl
      : null;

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
        setNodeDoc(null);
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
        setNodeDoc(result.data);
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
    const app = targetAppLock ?? node?.targetApp ?? tree.targetApp ?? null;
    await desktopLearnOverlay.startHandsOn({
      environmentId,
      projectId,
      workspaceRoot,
      courseId: tree.courseId,
      activeNodeSlug: slug,
      tutorThreadId: tutor.activeTutorThreadId,
      targetLock: app
        ? {
            appName: app,
            ...(app === targetAppLock && targetAppIconDataUrl !== null
              ? { iconDataUrl: targetAppIconDataUrl }
              : {}),
          }
        : null,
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
    setNodeDoc(result.data);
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
    if (result.data.slug === activeSlug) setNodeDoc(result.data);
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
    if (result.data.slug === activeSlug) setNodeDoc(result.data);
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
    if (reread.ok) setNodeDoc(reread.data);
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
    setNodeDoc(result.data);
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

  const tutorNodeContext = selectedDoc
    ? {
        courseTitle: tree?.title ?? selectedDoc.courseId,
        courseId: selectedDoc.courseId,
        nodeSlug: selectedDoc.slug,
        nodeTitle: selectedDoc.title,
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

  const pickTarget = (window: DesktopLearnTargetWindow) => {
    if (!overlay.active) {
      useLearnStudioStore.getState().setTargetAppLock(window.appName, window.iconDataUrl ?? null);
      return;
    }
    void desktopLearnOverlay.setTargetLock({
      windowId: window.id,
      appName: window.appName,
      windowTitleContains: window.title,
      ...(window.processId === undefined ? {} : { processId: window.processId }),
      ...(window.iconDataUrl ? { iconDataUrl: window.iconDataUrl } : {}),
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
    if (event.defaultPrevented || handsOnPreviewOpen || isEditableFocused(event.target)) return;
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
    useLearnStudioStore
      .getState()
      .setWorkspaceActions({ startHandsOn: stableStartHandsOn, runCheck: stableRunCheck });
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      useLearnStudioStore.getState().setWorkspaceActions(null);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [stableStartHandsOn, stableRunCheck]);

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
  // Naming the session's module matters once the tree shows a different one.
  const handsOnElsewhere = handsOnNodeTitle !== null && overlay.activeNodeSlug !== activeSlug;

  const targetAppMenu = (
    <LearnTargetWindowMenu
      trigger={
        <ThreadDetailsControl
          part="select"
          aria-label={gt("Change target app")}
          className="active:scale-100"
        />
      }
      fitTrigger
      selected={headerLock}
      onPick={pickTarget}
      reset={
        overlay.active
          ? overlay.targetLock
            ? {
                label: <T>Unlock</T>,
                onSelect: () => void desktopLearnOverlay.setTargetLock(null),
              }
            : null
          : targetAppLock
            ? {
                label: <T>Use course default</T>,
                onSelect: () => useLearnStudioStore.getState().setTargetAppLock(null),
              }
            : null
      }
    >
      {headerLock !== null ? (
        <TargetAppIcon iconDataUrl={headerLockIcon} className={THREAD_DETAILS_PANEL_ICON_CLASS} />
      ) : (
        <LockIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
      )}
      <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
        {overlay.active && overlay.targetLock
          ? gt("Locked: {app}", { app: overlay.targetLock.appName })
          : !overlay.active && targetApp
            ? targetApp
            : gt("Pick target app")}
      </span>
    </LearnTargetWindowMenu>
  );

  const handsOnShortcut = learnShortcutLabel("toggle-hands-on");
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
          className="justify-between"
        >
          {isElectron && rightPanelControlsAtRoot ? (
            <span
              aria-hidden
              className="pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] w-16 [-webkit-app-region:no-drag]"
            />
          ) : null}
          {!rightPanelControlsAtRoot && !rightPanelControlsInPanel ? titlebarControls : null}
          <nav aria-label={gt("Breadcrumb")} className="flex min-w-0 items-center gap-1.5 text-sm">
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
          <div
            className={cn(
              "flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]",
              // Clears the panel toggle that floats over this header at the window's top right.
              threadsAvailable && !inlineRightPanelOwnsTitleBar && "pr-9",
            )}
          >
            {overlay.active ? (
              <SharedTooltipTrigger
                side="bottom"
                label={
                  handsOnNodeTitle ? (
                    <span className="flex flex-col gap-0.5">
                      <span>{gt("Stop Hands-On ({shortcut})", { shortcut: handsOnShortcut })}</span>
                      <span className="text-muted-foreground">
                        {gt("Hands-On: {module}", { module: handsOnNodeTitle })}
                      </span>
                    </span>
                  ) : (
                    gt("Stop Hands-On ({shortcut})", { shortcut: handsOnShortcut })
                  )
                }
                render={
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => void stopHandsOn()}
                  />
                }
              >
                <SquareIcon />
                {handsOnElsewhere ? (
                  <span className="max-w-48 truncate">
                    {gt("Stop Hands-On · {module}", { module: handsOnNodeTitle })}
                  </span>
                ) : (
                  <T>Stop Hands-On</T>
                )}
              </SharedTooltipTrigger>
            ) : (
              <SharedTooltipTrigger
                side="bottom"
                render={<span className="flex shrink-0" />}
                label={gt("Start Hands-On ({shortcut})", { shortcut: handsOnShortcut })}
              >
                <Button
                  size="sm"
                  disabled={!tree || !activeSlug || selected?.status === "locked"}
                  onClick={() => void startHandsOn()}
                >
                  <PlayIcon />
                  <T>Start Hands-On</T>
                </Button>
              </SharedTooltipTrigger>
            )}
            {tree ? (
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
            ) : null}
            {headerAccessory}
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
              node={selectedDoc}
              loading={activeSlug !== null && selectedDoc === null && error === null}
              workspaceRoot={workspaceRoot}
              environmentId={environmentId}
              zoomLevel={shownZoom}
              onZoomChange={onZoomChange}
              canProposePatch={permissions.canProposePatch}
              canResolvePatch={permissions.canResolvePatch}
              submittingProposal={submittingProposal}
              busyPatchId={busyPatchId}
              onBackToTree={() => useLearnStudioStore.getState().setLessonOpen(false)}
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
              onBuildRoute={buildRoute}
              onAskTutor={
                tutorEnabled && tutorNodeContext
                  ? (anchor) =>
                      askTutor({
                        prompt: buildAskTutorSelectionPrompt({
                          ...tutorNodeContext,
                          selectedText: anchor.text,
                          headingPath: anchor.headingPath,
                          exercisePath: selectedDoc?.exercisePath,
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
                        <T>Pick a project in the sidebar to open its course.</T>
                      )}
                    </EmptyDescription>
                  </EmptyHeader>
                  {workspaceRoot ? null : (
                    <EmptyContent>
                      <Button onClick={openLearnAddProject}>
                        <FolderPlusIcon />
                        <T>Add project</T>
                      </Button>
                    </EmptyContent>
                  )}
                  {workspaceRoot ? (
                    <EmptyContent>
                      <div className="flex flex-wrap justify-center gap-2">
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
          {detailsShown && tree && workspaceRoot ? (
            <CourseDetailsCard
              tree={tree}
              selected={selected}
              nodeDoc={nodeDoc}
              environmentId={environmentId}
              workspaceRoot={workspaceRoot}
              depth={shownDepth}
              canSetDepth={permissions.canSetDepth}
              onDepthChange={(next) => void changeDepth(next)}
              lessonOpen={lessonShown}
              zoomLevel={shownZoom}
              onZoomChange={onZoomChange}
              onAskTutorAboutNode={
                tutorEnabled && tutorNodeContext
                  ? () =>
                      askTutor({
                        prompt: buildExplainNodePrompt(tutorNodeContext),
                        titleSeed: `Explain ${tutorNodeContext.nodeTitle}`,
                      })
                  : undefined
              }
              targetApp={targetAppMenu}
              canRecordReview={permissions.canRecordReview}
              canResolveMistake={permissions.canResolveMistake}
              busyId={busyId}
              onSelectNode={selectNode}
              onOpenLesson={openLesson}
              onRecordReview={(slug, rating) => void recordReview(slug, rating)}
              onResolveMistake={(mistake) => void resolveMistake(mistake)}
              onClose={() => useLearnStudioStore.getState().setDetailsOpen(false)}
              routeGoalSlug={routeGoalSlug}
              onBuildRoute={buildRoute}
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
