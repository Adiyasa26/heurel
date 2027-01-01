import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnTreeSnapshot } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { useLearnStudioStore } from "../../learnStudioStore";
import { prepareLearnWorkspaceSwitch } from "./openLearnWorkspace";

const ENV = EnvironmentId.make("local");

function tree(workspaceRoot: string): LearnTreeSnapshot {
  return {
    courseId: "course",
    title: "Course",
    workspaceRoot,
    courseDir: `${workspaceRoot}/course`,
    nodes: [],
    updatedAt: "2026-11-28T00:00:00.000Z",
  };
}

function syncWorkspace(environmentId: EnvironmentId | null, workspaceRoot: string) {
  useLearnStudioStore.getState().syncCourseSnapshot({
    environmentId,
    workspaceRoot,
    tree: tree(workspaceRoot),
    activeSlug: null,
    loadingTree: false,
    courseMissing: false,
  });
}

describe("prepareLearnWorkspaceSwitch", () => {
  it("restores course tabs across resets and gives a requested conversation priority", () => {
    const studio = useLearnStudioStore.getState();
    syncWorkspace(ENV, "/work/course");
    studio.setThreadsView("cards");
    studio.reset();
    syncWorkspace(ENV, "/work/other");
    studio.setThreadsView("material");
    studio.reset();
    studio.setThreadsView("chat");
    studio.setTutorOpen(true);
    syncWorkspace(ENV, "/work/course");
    expect(useLearnStudioStore.getState()).toMatchObject({
      surfaces: ["cards"],
      threadsView: "chat",
      tutorOpen: true,
    });
    syncWorkspace(ENV, "/work/other");
    expect(useLearnStudioStore.getState().threadsView).toBe("material");
  });

  it("resets for another workspace without an environment, so a lesson opened there stays open", () => {
    useLearnStudioStore.getState().reset();
    syncWorkspace(ENV, "/work/a");
    useLearnStudioStore.getState().setTutorOpen(true);

    prepareLearnWorkspaceSwitch({ environmentId: null, workspaceRoot: "/work/b" });
    expect(useLearnStudioStore.getState()).toMatchObject({ workspaceRoot: null, tutorOpen: false });

    useLearnStudioStore.getState().setLessonOpen(true);
    syncWorkspace(null, "/work/b");
    expect(useLearnStudioStore.getState().lessonOpen).toBe(true);
  });

  it("keeps the studio for the same workspace when the request names no environment", () => {
    useLearnStudioStore.getState().reset();
    syncWorkspace(ENV, "/work/a");
    useLearnStudioStore.getState().setTutorOpen(true);

    prepareLearnWorkspaceSwitch({ environmentId: null, workspaceRoot: "/work/a" });
    expect(useLearnStudioStore.getState()).toMatchObject({
      workspaceRoot: "/work/a",
      tutorOpen: true,
    });
  });
});
