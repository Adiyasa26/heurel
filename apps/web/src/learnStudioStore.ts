import type { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import type {
  LearnCourseDepth,
  LearnTreeSnapshot,
  LearnMaterialList,
} from "@heurel/contracts/learn";
import { resolveLearnNodeRole } from "@heurel/shared/learnTree";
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

/** What the right sidebar shows: the project's threads, or one of them as a chat. */
export type LearnThreadsView = "list" | "chat";

export type LearnStudioMode = "plan" | "do" | "reflect";
interface LearnStudioState extends LearnTreeViewState {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | undefined;
  readonly projectId: ProjectId | null;
  readonly hoistSlug: string | null;
  readonly activeRouteGoalSlug: string | null;
  readonly sheet: "details" | null;
  setSheet: (sheet: LearnStudioState["sheet"]) => void;
  /** Whether the page shows its threads sidebar; the command palette toggles it too. */
  readonly tutorOpen: boolean;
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
  readonly detailsOpen: boolean;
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
  setThreadsView: (view: LearnThreadsView) => void;
  setThreadTabs: (tabs: ReadonlyArray<LearnThreadTab>) => void;
  setActiveDraftId: (draftId: DraftId | null) => void;
  openFile: (file: LearnOpenFile) => void;
  showFile: (key: string | null) => void;
  closeFile: (key: string) => void;
  /** Closes the files that left the course's list. */
  keepListedFiles: (courseUid: string, list: LearnMaterialList) => void;
  setSelectedFilter: (filter: LearnSkillTreeFilter) => void;
  setDetailsOpen: (open: boolean) => void;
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
  sheet: null,
  tutorOpen: false,
  threadsView: "list",
  threadTabs: NO_THREAD_TABS,
  activeDraftId: null,
  files: NO_FILES,
  shownFile: null,
  loadingTree: false,
  courseMissing: false,
  depth: null,
  selectedFilter: "all",
  detailsOpen: true,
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

export const useLearnStudioStore = create<LearnStudioState>()((set) => ({
  ...INITIAL_STATE,
  syncCourseSnapshot: (snapshot) =>
    set((state) => {
      const sameWorkspace =
        state.environmentId === snapshot.environmentId &&
        isSameLearnWorkspaceRoot(state.workspaceRoot, snapshot.workspaceRoot);
      const nextCourseId = snapshot.tree?.courseId ?? snapshot.courseId;
      const sameCourse = sameWorkspace && state.courseId === nextCourseId;
      // A fresh store keeps the view the page was opened with; leaving a workspace drops it.
      const switchedWorkspace = state.workspaceRoot !== null && !sameWorkspace;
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
        activeDraftId: sameWorkspace ? state.activeDraftId : null,
        threadTabs: sameWorkspace ? state.threadTabs : NO_THREAD_TABS,
        ...withFiles(
          state.shownFile,
          !sameWorkspace
            ? NO_FILES
            : snapshot.tree
              ? liveLearnFiles(
                  state.files,
                  snapshot.environmentId,
                  snapshot.tree.courseUid,
                  undefined,
                )
              : state.files,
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
  setSheet: (sheet) => set({ sheet, ...(sheet ? { tutorOpen: false } : {}) }),
  setTutorOpen: (tutorOpen) =>
    set((state) =>
      state.tutorOpen === tutorOpen ? state : { tutorOpen, ...(tutorOpen ? { sheet: null } : {}) },
    ),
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
  openFile: (file) =>
    set((state) => ({
      files: state.files.some(({ key }) => key === file.key)
        ? state.files.map((open) => (open.key === file.key ? file : open))
        : [...state.files, file],
      shownFile: file.key,
      tutorOpen: true,
      sheet: null,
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
  setDetailsOpen: (detailsOpen) =>
    set((state) => (state.detailsOpen === detailsOpen ? state : { detailsOpen })),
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
      workspaceActions: state.workspaceActions,
      beatLesson: state.beatLesson,
      resultsRevision: state.resultsRevision,
    })),
}));
