import type { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import type {
  LearnCourseDepth,
  LearnTreeSnapshot,
  LearnMaterialList,
} from "@heurel/contracts/learn";
import { resolveLearnNodeRole } from "@heurel/shared/learnTree";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import { create } from "zustand";

import {
  isSameLearnWorkspaceRoot,
  type LearnOpenFile,
  type LearnThreadTab,
  learnThreadTabKey,
  liveLearnFiles,
} from "./components/learn/learnPane.logic";
import type { DraftId } from "./composerDraftStore";

/** What the Heurel page has loaded. */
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
  /** Whether the selected module is practised hands-on; reading modules have no session. */
  readonly canStartHandsOn: boolean;
  readonly startHandsOn: () => void;
  /** Whether the selected module is unlocked and has a command check to run. */
  readonly canRunCheck: boolean;
  readonly runCheck: () => void;
  /** Whether the selected module can reveal another hint rung. */
  readonly canRequestHint?: boolean;
  readonly requestHint?: () => void;
  /** Whether the selected module can take Quick Help now: unlocked, not a capstone, not on. */
  readonly canStartQuickHelp: boolean;
  readonly startQuickHelp: () => void;
  readonly quickHelpActive: boolean;
  readonly stopQuickHelp: () => void;
}

/** The open Beat Lesson's navigation, registered while it is mounted. */
export interface LearnBeatLessonActions {
  readonly nextBeat: () => void;
}

export type LearnSkillTreeFilter = "all" | "core" | "due" | "mistakes";

export type LearnSurface =
  | "list"
  | "cards"
  | "material"
  | "files"
  | "browser"
  | "planning"
  | "activity";
export type LearnThreadsView = "home" | "chat" | LearnSurface;
type SidebarState = Pick<
  LearnStudioState,
  | "threadTabs"
  | "activeDraftId"
  | "files"
  | "shownFile"
  | "threadsView"
  | "surfaces"
  | "address"
  | "browserDraft"
>;

export type LearnStudioMode = "plan" | "do" | "reflect";
interface LearnStudioState extends LearnTreeViewState {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | undefined;
  readonly projectId: ProjectId | null;
  readonly hoistSlug: string | null;
  readonly activeRouteGoalSlug: string | null;
  /** Whether the page shows its threads sidebar; the command palette toggles it too. */
  readonly tutorOpen: boolean;
  readonly savedSidebars: ReadonlyMap<string, SidebarState>;
  readonly surfaces: readonly LearnSurface[];
  readonly browserDraft: string | undefined;
  readonly address: string;
  readonly threadsView: LearnThreadsView;
  /** The threads and drafts open as tabs in the sidebar, in tab order. */
  readonly threadTabs: ReadonlyArray<LearnThreadTab>;
  /** The unsent draft the sidebar shows in place of the tutor thread. */
  readonly activeDraftId: DraftId | null;
  /** The files open as tabs behind the conversations, and the one shown over them. */
  readonly files: ReadonlyArray<LearnOpenFile>;
  readonly shownFile: string | null;
  /** The depth of the loaded course. */
  readonly depth: LearnCourseDepth | null;
  readonly selectedFilter: LearnSkillTreeFilter;
  /** The center stage reads the selected node's lesson instead of showing the skill tree. */
  readonly lessonOpen: boolean;
  readonly studioMode: LearnStudioMode;
  setStudioMode: (mode: LearnStudioMode) => void;
  /** Browsers have no overlay windows, so the page previews the hands-on overlay itself. */
  readonly handsOnPreviewOpen: boolean;
  readonly workspaceActions: LearnWorkspaceActions | null;
  readonly beatLesson: LearnBeatLessonActions | null;
  /** Goes up when an open course has to read its results again. */
  readonly resultsRevision: number;
  reloadResults: () => void;
  syncCourseSnapshot: (snapshot: LearnCourseSnapshot) => void;
  setActiveSlug: (slug: string | null) => void;
  setHoistSlug: (slug: string | null) => void;
  setActiveRouteGoalSlug: (slug: string | null) => void;
  setTutorOpen: (open: boolean) => void;
  setAddress: (address: string) => void;
  setBrowserDraft: (browserDraft: string) => void;
  closeSurface: (surface: LearnSurface) => void;
  setThreadsView: (view: LearnThreadsView) => void;
  setThreadTabs: (tabs: ReadonlyArray<LearnThreadTab>) => void;
  setActiveDraftId: (draftId: DraftId | null) => void;
  openFile: (file: LearnOpenFile) => void;
  showFile: (key: string | null) => void;
  closeFile: (key: string) => void;
  /** Closes the files that left the course's list. */
  keepListedFiles: (courseUid: string, list: LearnMaterialList) => void;
  setSelectedFilter: (filter: LearnSkillTreeFilter) => void;
  setLessonOpen: (open: boolean) => void;
  setHandsOnPreviewOpen: (open: boolean) => void;
  setWorkspaceActions: (actions: LearnWorkspaceActions | null) => void;
  setBeatLesson: (actions: LearnBeatLessonActions | null) => void;
  reset: () => void;
}

const NO_THREAD_TABS: ReadonlyArray<LearnThreadTab> = [];
const NO_FILES: ReadonlyArray<LearnOpenFile> = [];

const INITIAL_STATE = {
  environmentId: null,
  workspaceRoot: null,
  courseId: undefined,
  projectId: null,
  tree: null,
  activeSlug: null,
  hoistSlug: null,
  activeRouteGoalSlug: null,
  tutorOpen: false,
  threadsView: "home",
  savedSidebars: new Map<string, SidebarState>(),
  surfaces: [] as readonly LearnSurface[],
  address: "",
  browserDraft: undefined,
  threadTabs: NO_THREAD_TABS,
  activeDraftId: null,
  files: NO_FILES,
  shownFile: null,
  loadingTree: false,
  courseMissing: false,
  depth: null,
  selectedFilter: "all",
  lessonOpen: false,
  studioMode: "plan",
  handsOnPreviewOpen: false,
  workspaceActions: null,
  beatLesson: null,
  resultsRevision: 0,
} satisfies Partial<LearnStudioState>;

const withFiles = (
  shownFile: string | null,
  files: ReadonlyArray<LearnOpenFile>,
): Pick<LearnStudioState, "files" | "shownFile"> => ({
  files,
  shownFile: files.some(({ key }) => key === shownFile) ? shownFile : null,
});

const sidebarKey = (environment: EnvironmentId | null, root: string) =>
  JSON.stringify([environment, normalizeProjectPathForComparison(root)]);

function saveSidebar(state: LearnStudioState) {
  if (state.workspaceRoot === null) return state.savedSidebars;
  const {
    threadTabs,
    activeDraftId,
    files,
    shownFile,
    threadsView,
    surfaces,
    address,
    browserDraft,
  } = state;
  return new Map(state.savedSidebars).set(sidebarKey(state.environmentId, state.workspaceRoot), {
    threadTabs,
    activeDraftId,
    files,
    shownFile,
    threadsView,
    surfaces,
    address,
    browserDraft,
  });
}

export const useLearnStudioStore = create<LearnStudioState>()((set) => ({
  ...INITIAL_STATE,
  syncCourseSnapshot: (snapshot) =>
    set((state) => {
      const sameWorkspace =
        state.environmentId === snapshot.environmentId &&
        isSameLearnWorkspaceRoot(state.workspaceRoot, snapshot.workspaceRoot);
      const nextCourseId = snapshot.tree?.courseId ?? snapshot.courseId;
      const sameCourse = sameWorkspace && state.courseId === nextCourseId;
      const switchedWorkspace = state.workspaceRoot !== null && !sameWorkspace;
      const savedSidebars = switchedWorkspace ? saveSidebar(state) : state.savedSidebars;
      const saved =
        !sameWorkspace && snapshot.workspaceRoot !== null
          ? savedSidebars.get(sidebarKey(snapshot.environmentId, snapshot.workspaceRoot))
          : undefined;
      const sidebar = saved ?? (switchedWorkspace ? INITIAL_STATE : state);
      const requestedChat = state.workspaceRoot === null && state.threadsView === "chat";
      const candidateActiveSlug =
        sameCourse && state.activeSlug !== null ? state.activeSlug : snapshot.activeSlug;
      const activeSlug =
        snapshot.tree !== null &&
        candidateActiveSlug !== null &&
        !snapshot.tree.nodes.some((node) => node.slug === candidateActiveSlug)
          ? null
          : candidateActiveSlug;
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
        activeSlug,
        hoistSlug: sameWorkspace ? state.hoistSlug : null,
        activeRouteGoalSlug,
        selectedFilter: switchedWorkspace ? "all" : selectedFilter,
        ...(switchedWorkspace ||
        (state.tree !== null && snapshot.tree !== null && !sameCourse) ||
        snapshot.courseMissing
          ? { lessonOpen: false, studioMode: "plan" as const, handsOnPreviewOpen: false }
          : {}),
        depth: snapshot.tree?.depth ?? (sameWorkspace ? state.depth : null),
        savedSidebars,
        tutorOpen: !switchedWorkspace && state.tutorOpen,
        threadsView: requestedChat ? "chat" : sidebar.threadsView,
        surfaces: sidebar.surfaces,
        address: sidebar.address,
        browserDraft: sidebar.browserDraft,
        activeDraftId: requestedChat ? state.activeDraftId : sidebar.activeDraftId,
        threadTabs: sidebar.threadTabs,
        ...withFiles(
          requestedChat ? null : sidebar.shownFile,
          snapshot.tree
            ? liveLearnFiles(
                sidebar.files,
                snapshot.environmentId,
                snapshot.tree.courseUid,
                undefined,
              )
            : sidebar.files,
        ),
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
  setTutorOpen: (tutorOpen) =>
    set((state) => (state.tutorOpen === tutorOpen ? state : { tutorOpen })),
  setAddress: (address) => set({ address, browserDraft: undefined }),
  setBrowserDraft: (browserDraft) => set({ browserDraft }),
  closeSurface: (surface) =>
    set((state) => ({ surfaces: state.surfaces.filter((item) => item !== surface) })),
  setThreadsView: (threadsView) =>
    set((state) => ({
      threadsView,
      shownFile: null,
      surfaces:
        threadsView === "chat" || threadsView === "home" || state.surfaces.includes(threadsView)
          ? state.surfaces
          : [...state.surfaces, threadsView],
    })),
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
  openFile: (file) =>
    set((state) => ({
      files: state.files.some(({ key }) => key === file.key)
        ? state.files.map((open) => (open.key === file.key ? file : open))
        : [...state.files, file],
      shownFile: file.key,
      tutorOpen: true,
    })),
  showFile: (shownFile) => set((state) => (state.shownFile === shownFile ? state : { shownFile })),
  closeFile: (key) =>
    set((state) => {
      const index = state.files.findIndex((file) => file.key === key);
      if (index === -1) return state;
      const neighbor = state.files[index + 1] ?? state.files[index - 1];
      return {
        files: state.files.filter((file) => file.key !== key),
        shownFile: state.shownFile === key ? (neighbor?.key ?? null) : state.shownFile,
      };
    }),
  keepListedFiles: (courseUid, list) =>
    set((state) => {
      const files = liveLearnFiles(state.files, state.environmentId, courseUid, list);
      return files === state.files ? state : withFiles(state.shownFile, files);
    }),
  setSelectedFilter: (selectedFilter) =>
    set((state) => (state.selectedFilter === selectedFilter ? state : { selectedFilter })),

  setStudioMode: (studioMode) => set({ studioMode, lessonOpen: studioMode !== "plan" }),
  setLessonOpen: (lessonOpen) => set({ lessonOpen, studioMode: lessonOpen ? "do" : "plan" }),
  setHandsOnPreviewOpen: (handsOnPreviewOpen) =>
    set((state) =>
      state.handsOnPreviewOpen === handsOnPreviewOpen ? state : { handsOnPreviewOpen },
    ),
  setWorkspaceActions: (workspaceActions) => set({ workspaceActions }),
  setBeatLesson: (beatLesson) => set({ beatLesson }),
  reloadResults: () => set((state) => ({ resultsRevision: state.resultsRevision + 1 })),
  // The workspace's own registration outlives a project switch; it clears it on unmount.
  reset: () =>
    set((state) => ({
      ...INITIAL_STATE,
      savedSidebars: saveSidebar(state),
      workspaceActions: state.workspaceActions,
      beatLesson: state.beatLesson,
      resultsRevision: state.resultsRevision,
    })),
}));
