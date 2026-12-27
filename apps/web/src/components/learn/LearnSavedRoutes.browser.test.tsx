import type { LearnTreeSnapshot } from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { LearnSavedRoutes } from "./LearnSavedRoutes";

const node = (slug: string, title: string, extra: object = {}) => ({
  slug,
  title,
  childrenSlugs: [],
  status: "active" as const,
  hasCheck: false,
  isOverlaySplit: false,
  pendingProposalCount: 0,
  orphanedPatchCount: 0,
  hasPendingTwinRep: false,
  kind: "article" as const,
  ...extra,
});

const tree = (routes: LearnTreeSnapshot["routes"]): LearnTreeSnapshot => ({
  courseId: "rust",
  courseIdSource: "pinned",
  title: "Rust",
  workspaceRoot: "/w",
  courseDir: "/w/course",
  updatedAt: "2026-12-16T00:00:00.000Z",
  nodes: [
    node("moves", "Moves", { readAt: "2026-12-16T00:00:00.000Z" }),
    node("borrows", "Borrows", { prerequisites: ["moves"] }),
    node("lifetimes", "Lifetimes", { prerequisites: ["borrows"] }),
  ],
  ...(routes === undefined ? {} : { routes }),
});

const SAVED = {
  id: "route-1",
  name: "Quick start",
  steps: ["moves", "gone", "borrows"],
  goalSlug: "borrows",
  createdAt: "2026-12-16T00:00:00.000Z",
  updatedAt: "2026-12-16T00:00:00.000Z",
  missingSteps: ["gone"],
};

describe("LearnSavedRoutes", () => {
  it("saves the map's route, then resumes a followed route at its next open step", async () => {
    const onChange = vi.fn(async () => true);
    const onOpenStep = vi.fn();
    await using screen = await render(
      <LearnSavedRoutes
        tree={tree(undefined)}
        goalSlug="lifetimes"
        selectedSlug={null}
        canEdit
        onChange={onChange}
        onOpenStep={onOpenStep}
      />,
    );
    await expect.element(screen.getByTestId("learn-course-identity")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Save route to Lifetimes" }));
    expect(onChange).toHaveBeenCalledWith({
      action: "create",
      name: "Lifetimes",
      steps: ["moves", "borrows", "lifetimes"],
      goalSlug: "lifetimes",
      activate: true,
    });

    await screen.rerender(
      <LearnSavedRoutes
        tree={tree({ saved: [SAVED], active: { kind: "saved", routeId: "route-1" } })}
        goalSlug="borrows"
        selectedSlug={null}
        canEdit
        onChange={onChange}
        onOpenStep={onOpenStep}
      />,
    );
    await expect.element(screen.getByTestId("learn-route-missing")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onOpenStep).toHaveBeenCalledWith("borrows");
  });

  it("offers to save a goal's route only once, and resumes past a planned step", async () => {
    const onOpenStep = vi.fn();
    const followed = {
      ...SAVED,
      steps: ["moves", "borrows", "lifetimes"],
      goalSlug: "lifetimes",
      missingSteps: [],
    };
    const base = tree({ saved: [followed], active: { kind: "saved", routeId: "route-1" } });
    await using screen = await render(
      <LearnSavedRoutes
        tree={{
          ...base,
          nodes: base.nodes.map((entry) =>
            entry.slug === "borrows" ? { ...entry, readiness: "planned" as const } : entry,
          ),
        }}
        goalSlug="lifetimes"
        selectedSlug={null}
        canEdit
        onChange={vi.fn(async () => true)}
        onOpenStep={onOpenStep}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onOpenStep).toHaveBeenCalledWith("lifetimes");
    await expect
      .element(screen.getByRole("button", { name: "Save route to Lifetimes" }))
      .not.toBeInTheDocument();
  });

  it("edits a route's steps, keeping a lost step flagged until the learner removes it", async () => {
    const onChange = vi.fn(async () => true);
    await using screen = await render(
      <LearnSavedRoutes
        tree={tree({ saved: [SAVED] })}
        goalSlug={null}
        selectedSlug="lifetimes"
        canEdit
        onChange={onChange}
        onOpenStep={() => {}}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Options for Quick start" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit steps" }));
    await expect.element(screen.getByText("gone (missing)")).toBeVisible();
    const removes = screen.getByRole("button", { name: "Remove step" });
    await userEvent.click(removes.nth(1));
    await userEvent.click(screen.getByRole("button", { name: "Add Lifetimes" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onChange).toHaveBeenCalledWith({
      action: "update",
      routeId: "route-1",
      name: "Quick start",
      steps: ["moves", "borrows", "lifetimes"],
    });
  });
});
