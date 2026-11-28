import type { EnvironmentId } from "@t3tools/contracts";
import type { LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { create } from "zustand";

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
}

interface LearnStudioState extends LearnTreeViewState {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | undefined;
  readonly hoistSlug: string | null;
  syncCourseSnapshot: (snapshot: LearnCourseSnapshot) => void;
  setActiveSlug: (slug: string | null) => void;
  setHoistSlug: (slug: string | null) => void;
  reset: () => void;
}

const INITIAL_STATE = {
  environmentId: null,
  workspaceRoot: null,
  courseId: undefined,
  tree: null,
  activeSlug: null,
  hoistSlug: null,
  loadingTree: false,
  courseMissing: false,
} satisfies Partial<LearnStudioState>;

export const useLearnStudioStore = create<LearnStudioState>()((set) => ({
  ...INITIAL_STATE,
  syncCourseSnapshot: (snapshot) =>
    set((state) => {
      const sameWorkspace =
        state.environmentId === snapshot.environmentId &&
        state.workspaceRoot === snapshot.workspaceRoot;
      return {
        environmentId: snapshot.environmentId,
        workspaceRoot: snapshot.workspaceRoot,
        courseId: snapshot.tree?.courseId ?? snapshot.courseId,
        tree: snapshot.tree,
        loadingTree: snapshot.loadingTree,
        courseMissing: snapshot.courseMissing,
        // The page reports node changes itself; a snapshot only fills in a missing selection.
        activeSlug:
          sameWorkspace && state.activeSlug !== null ? state.activeSlug : snapshot.activeSlug,
        hoistSlug: sameWorkspace ? state.hoistSlug : null,
      };
    }),
  setActiveSlug: (activeSlug) =>
    set((state) => (state.activeSlug === activeSlug ? state : { activeSlug })),
  setHoistSlug: (hoistSlug) =>
    set((state) => (state.hoistSlug === hoistSlug ? state : { hoistSlug })),
  reset: () => set(INITIAL_STATE),
}));
