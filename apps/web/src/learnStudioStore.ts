import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { LearnCourseDepth, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { resolveLearnNodeRole } from "@t3tools/shared/learnTree";
import { create } from "zustand";

import { type LearnThreadTab, learnThreadTabKey } from "./components/learn/learnPane.logic";
import type { DraftId } from "./composerDraftStore";

/** What the T3 Learn page has loaded, so the app sidebar shows it without fetching it again. */
export interface LearnTreeViewState {
  readonly tree: LearnTreeSnapshot | null;
  readonly activeSlug: string | null;
  readonly loadingTree: boolean;
  readonly courseMissing: boolean;
}

export interface LearnCourseSnapshot extends LearnTreeViewState {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId?: string | undefined;
  readonly projectId?: ProjectId | null | undefined;
}

/** What the open workspace lets the command palette do; it registers these while mounted. */
export interface LearnWorkspaceActions {
  readonly startHandsOn: () => void;
  readonly runCheck: () => void;
}

export type LearnSkillTreeFilter = "all" | "core" | "due" | "mistakes";

/** What the right sidebar shows: the project's threads, or one of them as a chat. */
export type LearnThreadsView = "list" | "chat";

interface LearnStudioState extends LearnTreeViewState {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | undefined;
  readonly projectId: ProjectId | null;
  readonly hoistSlug: string | null;
  readonly activeRouteGoalSlug: string | null;
  /** The sidebar opens the page's Generate course dialog through this. */
  readonly generateCourseDialogOpen: boolean;
  /** Whether the page shows its threads sidebar; the command palette toggles it too. */
  readonly tutorOpen: boolean;
  readonly threadsView: LearnThreadsView;
  /** The threads and drafts open as tabs in the sidebar, in tab order. */
  readonly threadTabs: ReadonlyArray<LearnThreadTab>;
  /** The unsent draft the sidebar shows in place of the tutor thread. */
  readonly activeDraftId: DraftId | null;
  /** The course depth, shown before the server confirms a change. */
  readonly depth: LearnCourseDepth | null;
  readonly selectedFilter: LearnSkillTreeFilter;
  readonly detailsOpen: boolean;
  /** The center stage reads the selected node's lesson instead of showing the skill tree. */
  readonly lessonOpen: boolean;
  /** The app a hands-on session locks to, picked before one starts. */
  readonly targetAppLock: string | null;
  readonly targetAppIconDataUrl: string | null;
  /** Browsers have no overlay windows, so the page previews the hands-on overlay itself. */
  readonly handsOnPreviewOpen: boolean;
  readonly workspaceActions: LearnWorkspaceActions | null;
  syncCourseSnapshot: (snapshot: LearnCourseSnapshot) => void;
  setActiveSlug: (slug: string | null) => void;
  setHoistSlug: (slug: string | null) => void;
  setActiveRouteGoalSlug: (slug: string | null) => void;
  setGenerateCourseDialogOpen: (open: boolean) => void;
  setTutorOpen: (open: boolean) => void;
  setThreadsView: (view: LearnThreadsView) => void;
  setThreadTabs: (tabs: ReadonlyArray<LearnThreadTab>) => void;
  setActiveDraftId: (draftId: DraftId | null) => void;
  setDepth: (depth: LearnCourseDepth | null) => void;
  setSelectedFilter: (filter: LearnSkillTreeFilter) => void;
  setDetailsOpen: (open: boolean) => void;
  setLessonOpen: (open: boolean) => void;
  setTargetAppLock: (appName: string | null, iconDataUrl?: string | null) => void;
  setHandsOnPreviewOpen: (open: boolean) => void;
  setWorkspaceActions: (actions: LearnWorkspaceActions | null) => void;
  reset: () => void;
}

const NO_THREAD_TABS: ReadonlyArray<LearnThreadTab> = [];

const INITIAL_STATE = {
  environmentId: null,
  workspaceRoot: null,
  courseId: undefined,
  projectId: null,
  tree: null,
  activeSlug: null,
  hoistSlug: null,
  activeRouteGoalSlug: null,
  generateCourseDialogOpen: false,
  tutorOpen: false,
  threadsView: "list",
  threadTabs: NO_THREAD_TABS,
  activeDraftId: null,
  loadingTree: false,
  courseMissing: false,
  depth: null,
  selectedFilter: "all",
  detailsOpen: true,
  lessonOpen: false,
  targetAppLock: null,
  targetAppIconDataUrl: null,
  handsOnPreviewOpen: false,
  workspaceActions: null,
} satisfies Partial<LearnStudioState>;

export const useLearnStudioStore = create<LearnStudioState>()((set) => ({
  ...INITIAL_STATE,
  syncCourseSnapshot: (snapshot) =>
    set((state) => {
      const sameWorkspace =
        state.environmentId === snapshot.environmentId &&
        state.workspaceRoot === snapshot.workspaceRoot;
      const nextCourseId = snapshot.tree?.courseId ?? snapshot.courseId;
      const sameCourse = sameWorkspace && state.courseId === nextCourseId;
      const activeRouteGoalSlug =
        sameCourse &&
        state.activeRouteGoalSlug !== null &&
        (snapshot.tree?.nodes.some((node) => node.slug === state.activeRouteGoalSlug) ?? false)
          ? state.activeRouteGoalSlug
          : null;
      // The Core filter only shows while the course has side missions to filter out.
      const selectedFilter =
        state.selectedFilter === "core" &&
        !(snapshot.tree?.nodes.some((node) => resolveLearnNodeRole(node) === "side") ?? false)
          ? "all"
          : state.selectedFilter;
      return {
        environmentId: snapshot.environmentId,
        workspaceRoot: snapshot.workspaceRoot,
        courseId: nextCourseId,
        projectId: snapshot.projectId ?? (sameWorkspace ? state.projectId : null),
        tree: snapshot.tree,
        loadingTree: snapshot.loadingTree,
        courseMissing: snapshot.courseMissing,
        // The page reports node changes itself; a snapshot only fills in a missing selection.
        activeSlug:
          sameWorkspace && state.activeSlug !== null ? state.activeSlug : snapshot.activeSlug,
        hoistSlug: sameWorkspace ? state.hoistSlug : null,
        activeRouteGoalSlug,
        selectedFilter,
        depth: snapshot.tree?.depth ?? (sameWorkspace ? state.depth : null),
        targetAppLock: sameWorkspace ? state.targetAppLock : null,
        targetAppIconDataUrl: sameWorkspace ? state.targetAppIconDataUrl : null,
        activeDraftId: sameWorkspace ? state.activeDraftId : null,
        threadTabs: sameWorkspace ? state.threadTabs : NO_THREAD_TABS,
      };
    }),
  setActiveSlug: (activeSlug) =>
    set((state) => (state.activeSlug === activeSlug ? state : { activeSlug })),
  setHoistSlug: (hoistSlug) =>
    set((state) => (state.hoistSlug === hoistSlug ? state : { hoistSlug })),
  setActiveRouteGoalSlug: (activeRouteGoalSlug) =>
    set((state) =>
      state.activeRouteGoalSlug === activeRouteGoalSlug ? state : { activeRouteGoalSlug },
    ),
  setGenerateCourseDialogOpen: (generateCourseDialogOpen) =>
    set((state) =>
      state.generateCourseDialogOpen === generateCourseDialogOpen
        ? state
        : { generateCourseDialogOpen },
    ),
  setTutorOpen: (tutorOpen) =>
    set((state) => (state.tutorOpen === tutorOpen ? state : { tutorOpen })),
  setThreadsView: (threadsView) =>
    set((state) => (state.threadsView === threadsView ? state : { threadsView })),
  setThreadTabs: (threadTabs) =>
    set((state) =>
      state.threadTabs.length === threadTabs.length &&
      state.threadTabs.every((tab, index) => {
        const next = threadTabs[index];
        return next !== undefined && learnThreadTabKey(tab) === learnThreadTabKey(next);
      })
        ? state
        : { threadTabs },
    ),
  setActiveDraftId: (activeDraftId) =>
    set((state) => (state.activeDraftId === activeDraftId ? state : { activeDraftId })),
  setDepth: (depth) => set((state) => (state.depth === depth ? state : { depth })),
  setSelectedFilter: (selectedFilter) =>
    set((state) => (state.selectedFilter === selectedFilter ? state : { selectedFilter })),
  setDetailsOpen: (detailsOpen) =>
    set((state) => (state.detailsOpen === detailsOpen ? state : { detailsOpen })),
  setLessonOpen: (lessonOpen) =>
    set((state) => (state.lessonOpen === lessonOpen ? state : { lessonOpen })),
  setTargetAppLock: (targetAppLock, iconDataUrl) =>
    set((state) => {
      const targetAppIconDataUrl = targetAppLock === null ? null : (iconDataUrl ?? null);
      return state.targetAppLock === targetAppLock &&
        state.targetAppIconDataUrl === targetAppIconDataUrl
        ? state
        : { targetAppLock, targetAppIconDataUrl };
    }),
  setHandsOnPreviewOpen: (handsOnPreviewOpen) =>
    set((state) =>
      state.handsOnPreviewOpen === handsOnPreviewOpen ? state : { handsOnPreviewOpen },
    ),
  setWorkspaceActions: (workspaceActions) => set({ workspaceActions }),
  // The workspace's own registration outlives a project switch; it clears it on unmount.
  reset: () => set((state) => ({ ...INITIAL_STATE, workspaceActions: state.workspaceActions })),
}));
