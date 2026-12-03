import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import type { LearnSkillTreeFilter } from "../../learnStudioStore";

import { LearnSkillTreeCanvas } from "./LearnSkillTreeCanvas";

function node(slug: string, patch: Partial<LearnTreeNodeSummary>): LearnTreeNodeSummary {
  return {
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
  };
}

const TREE: LearnTreeSnapshot = {
  courseId: "hard-surface",
  title: "Hard-Surface Modeling",
  workspaceRoot: "/w",
  courseDir: "/w/course",
  updatedAt: "2026-11-28T00:00:00.000Z",
  nodes: [
    node("viewport", {
      title: "Viewport & Transforms",
      status: "owned",
      fsrs: {
        stability: 9,
        difficulty: 4,
        retrievability: 0.92,
        dueAt: "2026-12-10T00:00:00.000Z",
        reps: 3,
        lapses: 0,
        isDue: false,
      },
    }),
    node("bevel", {
      title: "Bevel & Weighted Normals",
      status: "assisted",
      hasPendingTwinRep: true,
      mistakeCount: 2,
      prerequisites: ["viewport"],
    }),
    node("boolean", { title: "Clean Boolean Cutouts", status: "locked", prerequisites: ["bevel"] }),
  ],
};

// One entry, a branch with an optional side mission, and a capstone both core branches meet at.
const ROLE_TREE: LearnTreeSnapshot = {
  ...TREE,
  courseId: "roles",
  nodes: [
    node("basics", { title: "Viewport Basics", status: "owned", role: "core" }),
    node("modeling", { title: "Modeling", role: "core", prerequisites: ["basics"] }),
    node("tips", { title: "Quick Tips", role: "side", prerequisites: ["basics"] }),
    node("uv", {
      title: "UV Unwrapping",
      status: "locked",
      role: "core",
      prerequisites: ["modeling"],
    }),
    node("portfolio", {
      title: "Portfolio Piece",
      status: "locked",
      role: "capstone",
      prerequisites: ["modeling", "uv"],
    }),
  ],
};

function Harness(props: {
  readonly tree?: LearnTreeSnapshot;
  readonly selectedSlug?: string | null;
  readonly filter?: LearnSkillTreeFilter;
  readonly insetRight?: number;
  readonly width?: number;
  readonly routeGoalSlug?: string | null;
  readonly onRouteGoalChange?: (slug: string | null) => void;
  readonly onSelectNode?: (slug: string) => void;
  readonly onFilterChange?: (filter: LearnSkillTreeFilter) => void;
  readonly onOpenNode?: (slug: string) => void;
}) {
  return (
    <div style={{ width: props.width ?? 1100, height: 700, display: "flex" }}>
      <LearnSkillTreeCanvas
        tree={props.tree ?? TREE}
        selectedSlug={props.selectedSlug === undefined ? "bevel" : props.selectedSlug}
        filter={props.filter ?? "all"}
        insetRight={props.insetRight ?? 0}
        routeGoalSlug={props.routeGoalSlug ?? null}
        onRouteGoalChange={props.onRouteGoalChange}
        onFilterChange={props.onFilterChange ?? (() => {})}
        onSelectNode={props.onSelectNode ?? (() => {})}
        onOpenNode={props.onOpenNode ?? (() => {})}
      />
    </div>
  );
}

/** The slug of each card that carries the given badge. */
const cardSlugsWith = (testId: string) =>
  [...document.querySelectorAll(`[data-testid="${testId}"]`)].map(
    (badge) =>
      badge.closest('[data-testid="learn-skill-node"]')?.querySelector("button")?.dataset.slug,
  );

async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

describe("LearnSkillTreeCanvas", () => {
  it("draws each node with its status, the Twin-Rep gate, and the mistake badge", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness />);

    await expect
      .element(page.getByRole("button", { name: "Viewport & Transforms, Owned · R 92%" }))
      .toBeVisible();
    const bevel = page.getByRole("button", {
      name: "Bevel & Weighted Normals, Assisted · Rep 1/2",
    });
    await expect.element(bevel).toHaveAttribute("aria-pressed", "true");
    await expect
      .element(page.getByRole("button", { name: /Clean Boolean Cutouts, Locked · needs Bevel/ }))
      .toBeVisible();
    await expect
      .element(page.getByText("Twin-Rep gate · own Bevel & Weighted Normals to unlock"))
      .toBeVisible();
    await expect.element(page.getByText("2 mistakes")).toBeVisible();
  });

  it("selects on click, opens on double click, and switches filters", async () => {
    const onSelectNode = vi.fn<(slug: string) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        onSelectNode={onSelectNode}
        onOpenNode={onOpenNode}
        onFilterChange={onFilterChange}
      />,
    );

    const viewport = page.getByRole("button", { name: /Viewport & Transforms/ });
    await userEvent.click(viewport);
    expect(onSelectNode).toHaveBeenCalledWith("viewport");
    await userEvent.dblClick(viewport);
    expect(onOpenNode).toHaveBeenCalledWith("viewport");

    await userEvent.click(page.getByRole("button", { name: "Mistakes 2" }));
    expect(onFilterChange).toHaveBeenCalledWith("mistakes");
  });

  it("offers Open on the selected card only, and opens with Enter too", async () => {
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness onOpenNode={onOpenNode} />);

    await expect
      .element(page.getByRole("button", { name: "Open Viewport & Transforms" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Open Bevel & Weighted Normals" }));
    expect(onOpenNode).toHaveBeenLastCalledWith("bevel");

    (
      page.getByRole("button", { name: /^Clean Boolean Cutouts, / }).element() as HTMLElement
    ).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("boolean");
  });

  it("leaves retention off cards that are not owned", async () => {
    await using _viewport = await widenViewport();
    const fsrs = TREE.nodes[0]!.fsrs!;
    await using _screen = await render(
      <Harness
        tree={{
          ...TREE,
          nodes: TREE.nodes.map((entry) =>
            entry.slug === "boolean" ? { ...entry, fsrs: { ...fsrs, isDue: true } } : entry,
          ),
          dueReviewSlugs: ["boolean"],
        }}
      />,
    );
    await expect
      .element(page.getByRole("button", { name: /^Clean Boolean Cutouts, Locked/ }))
      .toBeVisible();
    await expect.element(page.getByText(/R \d+%/).first()).toHaveTextContent("Owned · R 92%");
  });

  it("dims nodes the filter leaves out", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness filter="mistakes" />);
    await expect
      .element(page.getByRole("button", { name: /Viewport & Transforms/ }))
      .toHaveClass(/opacity-35/);
    // The selection stays legible even when filtered out.
    await expect
      .element(page.getByRole("button", { name: "Bevel & Weighted Normals, Assisted · Rep 1/2" }))
      .not.toHaveClass(/opacity-35/);
  });

  it("keeps the legend clear of the details card", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness insetRight={324} />);
    const legend = page.getByTestId("learn-skill-tree-legend").element() as HTMLElement;
    const viewport = page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement;
    expect(legend.getBoundingClientRect().right).toBeLessThanOrEqual(
      viewport.getBoundingClientRect().right - 324,
    );
  });

  it("fits a newly loaded course instead of keeping the old pan and zoom", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness />);
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(page.getByText("90%")).toBeVisible();
    await screen.rerender(<Harness tree={{ ...TREE, courseId: "another-course" }} />);
    await expect.element(page.getByText("100%")).toBeVisible();
  });

  it("zooms with the controls and fits back", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness />);
    await expect.element(page.getByText("100%")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(page.getByText("90%")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Fit" }));
    await expect.element(page.getByText("100%")).toBeVisible();
  });

  it("draws side missions and the capstone apart from core modules, and marks Up next", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug={null} />);

    const side = page.getByRole("button", {
      name: "Quick Tips, side mission, Active · not started",
    });
    await expect.element(side).toHaveAttribute("data-role", "side");
    expect((side.element() as HTMLElement).parentElement?.style.height).toBe("68px");
    const capstone = page.getByRole("button", {
      name: "Portfolio Piece, capstone, Locked · 2 prereqs",
    });
    await expect.element(capstone).toHaveAttribute("data-role", "capstone");
    expect((capstone.element() as HTMLElement).parentElement?.style.width).toBe("220px");
    await expect
      .element(page.getByRole("button", { name: "UV Unwrapping, Locked · needs Modeling" }))
      .toBeVisible();
    await expect.element(page.getByTestId("learn-up-next")).toHaveTextContent("Up next");
    expect(cardSlugsWith("learn-up-next")).toEqual(["modeling"]);
  });

  it("offers the Core filter and a side counter only when the course has side missions", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness onFilterChange={onFilterChange} />);
    await expect.element(page.getByRole("button", { name: "All" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Core" })).not.toBeInTheDocument();
    await expect.element(page.getByText("Side 0/1")).not.toBeInTheDocument();

    await screen.rerender(<Harness tree={ROLE_TREE} onFilterChange={onFilterChange} />);
    await expect.element(page.getByText("Side 0/1")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Core" }));
    expect(onFilterChange).toHaveBeenCalledWith("core");
  });

  it("paints a Twin-Rep gate in warning amber, apart from the selection's prerequisite edges", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness />);
    await expect.element(page.getByTestId("learn-skill-tree-canvas")).toBeVisible();
    const gate = document.querySelector('[data-edge="bevel->boolean"]');
    expect(gate?.getAttribute("data-edge-kind")).toBe("gated");
    expect(gate?.getAttribute("class")).toContain("stroke-warning");
    expect(gate?.getAttribute("stroke-dasharray")).toBe("6 4");
    const prereq = document.querySelector('[data-edge="viewport->bevel"]');
    expect(prereq?.getAttribute("data-edge-kind")).toBe("prereq");
    expect(prereq?.getAttribute("class")).toContain("stroke-primary");
    expect(prereq?.getAttribute("marker-end")).toMatch(/^url\(#learn-arrow-/);
    await expect
      .element(page.getByText("Twin-Rep gate · own Bevel & Weighted Normals to unlock"))
      .toHaveClass(/text-warning/);
  });

  it("offers Route beside Open on a selected locked module", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug="uv"
        onRouteGoalChange={onRouteGoalChange}
        onOpenNode={onOpenNode}
      />,
    );
    await userEvent.click(page.getByRole("button", { name: "Build route to UV Unwrapping" }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith("uv");
    await userEvent.click(page.getByRole("button", { name: "Open UV Unwrapping" }));
    expect(onOpenNode).toHaveBeenLastCalledWith("uv");

    // An unlocked module, or the route's own goal, keeps the single Open.
    await screen.rerender(
      <Harness tree={ROLE_TREE} selectedSlug="modeling" onRouteGoalChange={onRouteGoalChange} />,
    );
    await expect.element(page.getByRole("button", { name: "Open Modeling" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^Build route to / }))
      .not.toBeInTheDocument();
    await screen.rerender(
      <Harness
        tree={ROLE_TREE}
        selectedSlug="uv"
        routeGoalSlug="uv"
        onRouteGoalChange={onRouteGoalChange}
      />,
    );
    await expect.element(page.getByRole("button", { name: "Open UV Unwrapping" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^Build route to / }))
      .not.toBeInTheDocument();
  });

  it("enters Route Mode from Recommended path and narrows the canvas to numbered steps", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onSelectNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug={null}
        onRouteGoalChange={onRouteGoalChange}
        onSelectNode={onSelectNode}
      />,
    );
    const hud = page.getByTestId("learn-route-hud");
    await userEvent.click(hud.getByRole("button", { name: "Up next: Modeling" }));
    expect(onSelectNode).toHaveBeenLastCalledWith("modeling");
    await userEvent.click(hud.getByRole("button", { name: "Recommended path" }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith("portfolio");

    await screen.rerender(
      <Harness
        tree={ROLE_TREE}
        selectedSlug={null}
        routeGoalSlug="uv"
        onRouteGoalChange={onRouteGoalChange}
      />,
    );
    await expect.element(hud).toHaveAttribute("data-route-goal", "uv");
    await expect.element(hud.getByText("Route to UV Unwrapping")).toBeVisible();
    await expect.element(hud.getByText("· 1 of 3 owned")).toBeVisible();
    await expect.element(hud.getByRole("button", { name: "Up next: Modeling" })).toBeVisible();
    expect(
      [...document.querySelectorAll('[data-testid="learn-route-step"]')].map(
        (step) => step.textContent,
      ),
    ).toEqual(["1", "2", "3"]);
    await expect
      .element(page.getByRole("button", { name: /^Portfolio Piece, / }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: /^Quick Tips, / }))
      .not.toBeInTheDocument();

    await userEvent.click(hud.getByRole("button", { name: "Exit route" }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith(null);
  });

  it("fits the route when entering Route Mode", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness tree={ROLE_TREE} selectedSlug={null} />);
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toBeVisible();
    const fitted = (canvas.element() as HTMLElement).style.transform;
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(canvas).not.toHaveStyle({ transform: fitted });
    await screen.rerender(<Harness tree={ROLE_TREE} selectedSlug={null} routeGoalSlug="uv" />);
    // The three-step route fits at full size, where the five-node tree was zoomed out.
    await expect.element(page.getByText("100%")).toBeVisible();
  });

  it("hides card subtitles and actions once zoomed out to the overview", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug="uv" />);
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toHaveAttribute("data-lod", "detail");
    await expect.element(page.getByText("Locked · needs Modeling")).toBeVisible();
    for (let step = 0; step < 5; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    }
    await expect.element(canvas).toHaveAttribute("data-lod", "overview");
    await expect.element(page.getByText("Locked · needs Modeling")).not.toBeVisible();
    const open = document.querySelector('[aria-label="Open UV Unwrapping"]');
    expect(open?.checkVisibility()).toBe(false);
  });

  it("folds the legend into a popover on a narrow canvas", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness width={640} />);
    const legend = page.getByTestId("learn-skill-tree-legend");
    await expect.element(legend.getByRole("button", { name: "Legend" })).toBeVisible();
    await expect.element(legend.getByText("Due for review")).not.toBeInTheDocument();
    expect((legend.element() as HTMLElement).getBoundingClientRect().height).toBeLessThan(48);
    await userEvent.click(legend.getByRole("button", { name: "Legend" }));
    await expect
      .element(page.getByTestId("learn-skill-tree-legend-popover").getByText("Due for review"))
      .toBeVisible();
  });
});
