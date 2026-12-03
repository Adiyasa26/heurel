import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import { useLearnStudioStore } from "../../learnStudioStore";
import { SidebarProvider } from "../ui/sidebar";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
  useQuietThreadShells: () => [],
}));

import { LearnAppSidebar } from "./LearnAppSidebar";

const TREE: LearnTreeSnapshot = {
  courseId: "hard-surface",
  title: "Hard Surface Modeling",
  workspaceRoot: "/workspace/blender",
  courseDir: "/workspace/blender/course",
  nodes: [
    {
      slug: "basics",
      title: "Viewport Basics",
      childrenSlugs: ["bevel"],
      status: "owned",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "bevel",
      title: "Bevel & Weighted Normals",
      parentSlug: "basics",
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
  ],
  updatedAt: "2026-11-28T00:00:00.000Z",
};

function Harness() {
  return (
    <SharedTooltipProvider>
      <SidebarProvider>
        <div style={{ width: 300, height: 700, display: "flex", flexDirection: "column" }}>
          <LearnAppSidebar />
        </div>
      </SidebarProvider>
    </SharedTooltipProvider>
  );
}

describe("LearnAppSidebar", () => {
  it("pairs module search with a project picker that also works with no projects", async () => {
    useLearnStudioStore.getState().reset();
    await using _screen = await render(<Harness />);

    const picker = page.getByLabelText("Select project");
    await expect.element(picker).toBeVisible();
    await userEvent.click(picker);
    await expect.element(page.getByRole("option", { name: "Add project" })).toBeVisible();
  });

  it("indents child modules and clears the module search", async () => {
    useLearnStudioStore.getState().reset();
    useLearnStudioStore.getState().syncCourseSnapshot({
      environmentId: null,
      workspaceRoot: "/workspace/blender",
      courseId: undefined,
      projectId: null,
      activeSlug: "bevel",
      tree: TREE,
      loadingTree: false,
      courseMissing: false,
    });
    await using _screen = await render(<Harness />);

    const parent = page.getByRole("button", { name: /Viewport Basics/ });
    const child = page.getByRole("button", { name: /Bevel & Weighted Normals/ });
    await expect.element(child).toBeVisible();
    expect((child.element() as HTMLElement).style.paddingLeft).toBe("22px");
    expect((parent.element() as HTMLElement).style.paddingLeft).toBe("");

    const search = page.getByRole("searchbox", { name: "Search modules" });
    await userEvent.fill(search, "bevel");
    await expect.element(parent).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Clear module search" }));
    await expect.element(search).toHaveValue("");
    await expect.element(parent).toBeVisible();
  });

  it("shows retention only on owned modules and leaves threads to the right sidebar", async () => {
    const fsrs = {
      stability: 9,
      difficulty: 4,
      retrievability: 0.94,
      dueAt: "2026-12-10T00:00:00.000Z",
      reps: 1,
      lapses: 0,
      isDue: false,
    };
    useLearnStudioStore.getState().reset();
    useLearnStudioStore.getState().syncCourseSnapshot({
      environmentId: null,
      workspaceRoot: "/workspace/blender",
      courseId: undefined,
      projectId: null,
      activeSlug: "bevel",
      tree: { ...TREE, nodes: TREE.nodes.map((node) => ({ ...node, fsrs })) },
      loadingTree: false,
      courseMissing: false,
    });
    await using _screen = await render(<Harness />);

    const owned = page.getByRole("button", { name: /Viewport Basics/ });
    await expect.element(owned).toBeVisible();
    expect(owned.element().textContent).toContain("R 94%");
    expect(
      page.getByRole("button", { name: /Bevel & Weighted Normals/ }).element().textContent,
    ).not.toContain("%");
    await expect.element(page.getByText("Course threads")).not.toBeInTheDocument();
  });

  it("numbers the route's steps and counts side missions apart from core progress", async () => {
    const summary = (slug: string, patch: Partial<LearnTreeNodeSummary>): LearnTreeNodeSummary => ({
      slug,
      title: slug,
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
      ...patch,
    });
    useLearnStudioStore.getState().reset();
    useLearnStudioStore.getState().syncCourseSnapshot({
      environmentId: null,
      workspaceRoot: "/workspace/blender",
      courseId: undefined,
      projectId: null,
      activeSlug: "modeling",
      tree: {
        ...TREE,
        nodes: [
          summary("basics", { title: "Viewport Basics", status: "owned" }),
          summary("modeling", { title: "Modeling", prerequisites: ["basics"] }),
          summary("tips", { title: "Quick Tips", role: "side", prerequisites: ["basics"] }),
          summary("uv", { title: "UV Unwrapping", status: "locked", prerequisites: ["modeling"] }),
        ],
      },
      loadingTree: false,
      courseMissing: false,
    });
    await using _screen = await render(<Harness />);

    await expect.element(page.getByText("1 / 3 Owned · 0 Assisted · 33% · 0/1 Side")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Quick Tips/ })).toBeVisible();
    expect(document.querySelectorAll('[data-testid="learn-sidebar-route-step"]')).toHaveLength(0);

    act(() => useLearnStudioStore.getState().setActiveRouteGoalSlug("uv"));
    await expect.element(page.getByText("Route to UV Unwrapping")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Quick Tips/ })).not.toBeInTheDocument();
    expect(
      [...document.querySelectorAll('[data-testid="learn-sidebar-route-step"]')].map((step) =>
        step.closest("button")?.textContent?.trim(),
      ),
    ).toEqual(["1Viewport Basics", "2Modeling", "3UV Unwrapping"]);
    useLearnStudioStore.getState().reset();
  });
});
