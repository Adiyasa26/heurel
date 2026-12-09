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

// Two clusters, each opened by a landmark, with every node kind the canvas draws.
const CLUSTER_TREE: LearnTreeSnapshot = {
  ...TREE,
  courseId: "clusters",
  clusters: [
    { id: "ownership", title: "Ownership", color: "amber" },
    { id: "traits", title: "Traits", color: "violet" },
  ],
  nodes: [
    node("ownership-map", {
      title: "Why ownership",
      status: "owned",
      kind: "article",
      landmark: true,
      cluster: "ownership",
    }),
    node("moves-quiz", {
      title: "Moves check-in",
      kind: "quiz",
      cluster: "ownership",
      prerequisites: ["ownership-map"],
    }),
    node("traits-map", {
      title: "Why traits",
      status: "assisted",
      kind: "article",
      landmark: true,
      cluster: "traits",
      icon: "code",
      prerequisites: ["ownership-map"],
    }),
    node("display-trait", {
      title: "Implement Display",
      status: "locked",
      kind: "hands-on",
      cluster: "traits",
      prerequisites: ["traits-map"],
    }),
    node("inventory-cli", {
      title: "Inventory CLI",
      status: "locked",
      role: "capstone",
      kind: "hands-on",
      cluster: "traits",
      prerequisites: ["moves-quiz", "display-trait"],
    }),
  ],
};

const cardOf = (slug: string) =>
  document.querySelector<HTMLElement>(
    `[data-testid="learn-skill-node"]:has([data-slug="${slug}"])`,
  )!;

function Harness(props: {
  readonly tree?: LearnTreeSnapshot;
  readonly selectedSlug?: string | null;
  readonly filter?: LearnSkillTreeFilter;
  readonly insetRight?: number;
  readonly detailsShown?: boolean;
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
        detailsShown={props.detailsShown ?? false}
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

/** Room for a three-column constellation at 100% beside the rail. */
const WIDE = 1240;

async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

describe("LearnSkillTreeCanvas", () => {
  it("draws each node with its Gold or Silver medal and the mistake badge", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness />);

    await expect
      .element(page.getByRole("button", { name: "Viewport & Transforms, Gold · R 92%" }))
      .toBeVisible();
    const bevel = page.getByRole("button", {
      name: "Bevel & Weighted Normals, Silver · solo lap for Gold",
    });
    await expect.element(bevel).toHaveAttribute("aria-pressed", "true");
    // Silver already opens what comes next, so nothing is left to need.
    await expect
      .element(page.getByRole("button", { name: "Clean Boolean Cutouts, Locked" }))
      .toBeVisible();
    await expect.element(page.getByText("2 mistakes")).toBeVisible();
  });

  it("names only the prerequisites a locked capstone still needs, never a Silver one", async () => {
    await using _viewport = await widenViewport();
    const capstoneTree: LearnTreeSnapshot = {
      ...ROLE_TREE,
      nodes: ROLE_TREE.nodes.map((entry) =>
        entry.slug === "modeling"
          ? { ...entry, status: "assisted", hasPendingTwinRep: true }
          : entry.slug === "uv"
            ? { ...entry, status: "active" }
            : entry,
      ),
    };
    await using _screen = await render(<Harness tree={capstoneTree} />);
    const capstone = page.getByRole("button", { name: /^Portfolio Piece, capstone, Locked/ });
    await userEvent.hover(capstone);
    await expect.element(page.getByText("Needs UV Unwrapping")).toBeVisible();
  });

  it("draws reading stubs as open modules, without the locked look", async () => {
    await using _viewport = await widenViewport();
    const readingTree: LearnTreeSnapshot = {
      ...TREE,
      courseId: "reading",
      nodes: [
        node("why", {
          title: "Why formulas break",
          status: "stub",
          kind: "article",
          landmark: true,
          hasCheck: false,
        }),
        node("sandbox", {
          title: "Compound growth sandbox",
          status: "stub",
          kind: "article",
          hasCheck: false,
          prerequisites: ["why"],
        }),
        node("gated", { title: "Gated", status: "locked", prerequisites: ["sandbox"] }),
      ],
    };
    await using _screen = await render(<Harness tree={readingTree} selectedSlug={null} />);

    for (const [slug, title] of [
      ["why", "Why formulas break"],
      ["sandbox", "Compound growth sandbox"],
    ] as const) {
      const button = page.getByRole("button", { name: `${title}, Reading` });
      await expect.element(button).toHaveAttribute("data-status", "reading");
      await expect.element(button).not.toHaveClass("border-dashed");
      expect(cardOf(slug).querySelector(".lucide-lock")).toBeNull();
    }
    // Open reading prerequisites leave nothing unmet, yet the module itself stays locked.
    const gated = page.getByRole("button", { name: "Gated, Locked" });
    await expect.element(gated).toHaveAttribute("data-status", "locked");
    await expect.element(gated).toHaveClass("border-dashed");
    expect(cardOf("gated").querySelector(".lucide-lock")).not.toBeNull();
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
        width={WIDE}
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
    await expect.element(page.getByText(/R \d+%/).first()).toHaveTextContent("Gold · R 92%");
  });

  it("dims nodes the filter leaves out", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness filter="mistakes" />);
    await expect
      .element(page.getByRole("button", { name: /Viewport & Transforms/ }))
      .toHaveClass(/opacity-35/);
    // The selection stays legible even when filtered out.
    await expect
      .element(
        page.getByRole("button", { name: "Bevel & Weighted Normals, Silver · solo lap for Gold" }),
      )
      .not.toHaveClass(/opacity-35/);
  });

  it("stacks its controls in a rail at the left edge and fits the tree beside it", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} insetRight={324} />);
    const rail = page.getByTestId("learn-skill-tree-rail");
    const filters = rail.getByRole("group", { name: "Filter skill tree" });
    const legend = rail.getByTestId("learn-skill-tree-legend");
    const zoom = rail.getByTestId("learn-skill-tree-zoom");
    const fit = rail.getByRole("button", { name: "Fit" });
    await expect.element(filters).toBeVisible();
    await expect.element(rail.getByRole("button", { name: "Zoom in" })).toBeVisible();
    await expect.element(rail.getByRole("button", { name: "Legend" })).not.toBeInTheDocument();
    await expect.element(legend).toBeVisible();
    await expect.element(zoom).toBeVisible();
    await expect.element(fit).toBeVisible();

    const filtersEl = filters.element() as HTMLElement;
    const legendEl = legend.element() as HTMLElement;
    const zoomEl = zoom.element() as HTMLElement;
    const fitEl = fit.element() as HTMLElement;
    expect(filtersEl.compareDocumentPosition(legendEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(legendEl.compareDocumentPosition(zoomEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(zoomEl.compareDocumentPosition(fitEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(filtersEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      legendEl.getBoundingClientRect().top,
    );
    expect(legendEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      zoomEl.getBoundingClientRect().top,
    );
    expect(zoomEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      fitEl.getBoundingClientRect().top,
    );
    const railBox = (rail.element() as HTMLElement).getBoundingClientRect();
    const viewportBox = (
      page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement
    ).getBoundingClientRect();
    expect(railBox.left - viewportBox.left).toBeLessThanOrEqual(16);
    expect(railBox.height).toBeGreaterThan(railBox.width);
    const railCenter = railBox.top + railBox.height / 2;
    const viewportCenter = viewportBox.top + viewportBox.height / 2;
    expect(Math.abs(railCenter - viewportCenter)).toBeLessThan(2);
    // Fit centers the tree between the rail and the details card, clear of both.
    for (const card of document.querySelectorAll('[data-testid="learn-skill-node"]')) {
      const box = card.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(railBox.right);
      expect(box.right).toBeLessThanOrEqual(viewportBox.right - 324);
    }
  });

  it("dims the Due and Mistakes filters while they would show nothing", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness />);
    await expect
      .element(page.getByRole("button", { name: "Due 0" }))
      .toHaveAttribute("data-empty", "true");
    await expect
      .element(page.getByRole("button", { name: "Mistakes 2" }))
      .not.toHaveAttribute("data-empty");
  });

  it("fits a newly loaded course instead of keeping the old pan and zoom", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness width={WIDE} />);
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(page.getByText("90%")).toBeVisible();
    await screen.rerender(<Harness width={WIDE} tree={{ ...TREE, courseId: "another-course" }} />);
    await expect.element(page.getByText("100%")).toBeVisible();
  });

  it("zooms with the controls and fits back", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness width={WIDE} />);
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
      name: "Portfolio Piece, capstone, Locked · needs 2",
    });
    await expect.element(capstone).toHaveAttribute("data-role", "capstone");
    expect((capstone.element() as HTMLElement).parentElement?.style.width).toBe("248px");
    await expect
      .element(page.getByRole("button", { name: "UV Unwrapping, Locked · needs 1" }))
      .toBeVisible();
    await expect.element(page.getByTestId("learn-up-next")).toHaveTextContent("Up next");
    expect(cardSlugsWith("learn-up-next")).toEqual(["modeling"]);
  });

  it("offers the Core filter only when the course has side missions", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness onFilterChange={onFilterChange} />);
    await expect.element(page.getByRole("button", { name: "All" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Core" })).not.toBeInTheDocument();
    const legend = page.getByTestId("learn-skill-tree-legend");
    await expect.element(legend.getByText("Due", { exact: true })).toBeVisible();
    await expect.element(legend.getByText("Side 0/1")).not.toBeInTheDocument();

    await screen.rerender(<Harness tree={ROLE_TREE} onFilterChange={onFilterChange} />);
    await expect.element(legend.getByText("Side 0/1")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Core" }));
    expect(onFilterChange).toHaveBeenCalledWith("core");
  });

  it("draws the selection's prerequisite edges in the primary tone with arrows", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness />);
    await expect.element(page.getByTestId("learn-skill-tree-canvas")).toBeVisible();
    const prereq = document.querySelector('[data-edge="viewport->bevel"]');
    expect(prereq?.getAttribute("data-edge-kind")).toBe("prereq");
    expect(prereq?.getAttribute("class")).toContain("stroke-primary");
    expect(prereq?.getAttribute("marker-end")).toMatch(/^url\(#learn-arrow-/);
    expect(document.querySelector('[data-edge-kind="gated"]')).toBeNull();
  });

  it("draws cluster islands behind their modules", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={CLUSTER_TREE} selectedSlug={null} />);
    await expect.element(page.getByRole("button", { name: /^Why ownership, / })).toBeVisible();
    const hulls = [...document.querySelectorAll<HTMLElement>('[data-testid="learn-cluster-hull"]')];
    expect(hulls.map((hull) => hull.dataset.cluster)).toEqual(["ownership", "traits"]);
    expect(hulls[0]?.textContent).toBe("Ownership");
    const hullBox = hulls[1]!.getBoundingClientRect();
    const cardBox = cardOf("display-trait").getBoundingClientRect();
    expect(cardBox.left).toBeGreaterThanOrEqual(hullBox.left);
    expect(cardBox.right).toBeLessThanOrEqual(hullBox.right);
  });

  it("walks between modules with h j k l and toggles a route with r", async () => {
    const onSelectNode = vi.fn<(slug: string) => void>();
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug="basics"
        onSelectNode={onSelectNode}
        onRouteGoalChange={onRouteGoalChange}
      />,
    );
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("l");
    expect(onSelectNode).toHaveBeenCalledTimes(1);
    expect(onSelectNode.mock.calls[0]?.[0]).not.toBe("basics");
    await userEvent.keyboard("r");
    expect(onRouteGoalChange).toHaveBeenLastCalledWith("basics");
    await userEvent.keyboard("/");
    await expect.element(page.getByTestId("learn-skill-tree-find")).toHaveFocus();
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
    const routeButton = page.getByRole("button", { name: "Build route to UV Unwrapping" });
    const openButton = page.getByRole("button", { name: "Open UV Unwrapping" });
    expect((routeButton.element() as HTMLElement).parentElement?.className).toContain(
      "bg-background",
    );
    expect((openButton.element() as HTMLElement).parentElement?.className).toContain(
      "bg-background",
    );
    await userEvent.click(routeButton);
    expect(onRouteGoalChange).toHaveBeenLastCalledWith("uv");
    await userEvent.click(openButton);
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

  it("quiets the selected card's actions while the details card is open", async () => {
    const solid = /(^|\s)bg-primary(\s|$)/;
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness tree={ROLE_TREE} selectedSlug="modeling" />);
    await expect.element(page.getByRole("button", { name: "Open Modeling" })).toHaveClass(solid);
    await screen.rerender(<Harness tree={ROLE_TREE} selectedSlug="modeling" detailsShown />);
    await expect
      .element(page.getByRole("button", { name: "Open Modeling" }))
      .not.toHaveClass(solid);
  });

  it("numbers the route, dims the rest, and keeps a route pill only while details are hidden", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug={null}
        routeGoalSlug="uv"
        detailsShown
        onRouteGoalChange={onRouteGoalChange}
      />,
    );
    // The details card owns the route while it is open.
    await expect.element(page.getByTestId("learn-skill-tree-canvas")).toBeVisible();
    await expect.element(page.getByTestId("learn-route-fallback")).not.toBeInTheDocument();
    await expect.element(page.getByText("Recommended path")).not.toBeInTheDocument();
    expect(
      [...document.querySelectorAll('[data-testid="learn-route-step"]')].map(
        (step) => step.textContent,
      ),
    ).toEqual(["1", "2", "3"]);
    // Off-route modules stay on the map, faded, so the route keeps its context.
    for (const slug of ["portfolio", "tips"]) {
      expect(cardOf(slug).dataset.inRoute).toBe("false");
      expect(cardOf(slug).className).toContain("opacity-20");
    }
    expect(cardOf("uv").dataset.inRoute).toBe("true");
    expect(cardOf("uv").className).not.toContain("opacity-20");

    await screen.rerender(
      <Harness
        tree={ROLE_TREE}
        selectedSlug={null}
        routeGoalSlug="uv"
        onRouteGoalChange={onRouteGoalChange}
      />,
    );
    const pill = page.getByTestId("learn-route-fallback");
    await expect.element(pill).toHaveAttribute("data-route-goal", "uv");
    await expect.element(pill).toHaveTextContent("Route · 1/3");
    await userEvent.click(pill.getByRole("button", { name: "Exit route" }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith(null);
  });

  it("fits the route when entering Route Mode", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} />,
    );
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toBeVisible();
    const fitted = (canvas.element() as HTMLElement).style.transform;
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(canvas).not.toHaveStyle({ transform: fitted });
    await screen.rerender(
      <Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} routeGoalSlug="uv" />,
    );
    // The three-step route fits at full size, where the five-node tree was zoomed out.
    await expect.element(page.getByText("100%")).toBeVisible();
  });

  it("hides card subtitles and actions once zoomed out to the overview", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug="uv" />);
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toHaveAttribute("data-lod", "detail");
    await expect.element(page.getByText("Locked · needs 1")).toBeVisible();
    for (let step = 0; step < 5; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    }
    await expect.element(canvas).toHaveAttribute("data-lod", "overview");
    await expect.element(page.getByText("Locked · needs 1")).not.toBeVisible();
    const open = document.querySelector('[aria-label="Open UV Unwrapping"]');
    expect(open?.checkVisibility()).toBe(false);
  });

  it("renders all legend items directly inline in the rail without a popover trigger", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} width={640} />);
    const rail = page.getByTestId("learn-skill-tree-rail");
    await expect.element(rail.getByRole("button", { name: "Legend" })).not.toBeInTheDocument();
    const legend = rail.getByTestId("learn-skill-tree-legend");
    await expect.element(legend).toBeVisible();
    for (const label of ["Gold", "Silver", "Active", "Locked", "Due"]) {
      await expect.element(legend.getByText(label, { exact: true })).toBeVisible();
    }
    await expect.element(legend.getByText("Side 0/1")).not.toBeInTheDocument();
  });

  it("unifies node floating chips and action buttons to 20px height, 11px medium type, and centered borders", async () => {
    const assertMicroChip = (boxElement: Element, textElement: Element = boxElement) => {
      expect(boxElement.getBoundingClientRect().height).toBeCloseTo(20, 1);
      const style = getComputedStyle(textElement);
      expect(style.fontSize).toBe("11px");
      expect(style.fontWeight).toBe("500");
    };

    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        width={WIDE}
        tree={TREE}
        selectedSlug="bevel"
        routeGoalSlug="boolean"
        onRouteGoalChange={() => {}}
      />,
    );

    await expect.element(page.getByText("100%")).toBeVisible();
    const bevelCard = document
      .querySelector('[data-slug="bevel"]')
      ?.closest('[data-testid="learn-skill-node"]');
    expect(bevelCard).not.toBeNull();
    const bevelBox = bevelCard!.getBoundingClientRect();

    const routeStep = bevelCard!.querySelector('[data-testid="learn-route-step"]');
    const upNext = bevelCard!.querySelector('[data-testid="learn-up-next"]');
    const upNextBadge = upNext?.querySelector('[data-slot="badge"]');
    const mistakes = bevelCard!.querySelector('[data-testid="learn-node-mistakes"]');
    const mistakesBadge = mistakes?.querySelector('[data-slot="badge"]');
    const openBevel = page.getByRole("button", { name: "Open Bevel & Weighted Normals" }).element();

    expect(routeStep).not.toBeNull();
    expect(upNext).not.toBeNull();
    expect(upNextBadge).not.toBeNull();
    expect(mistakes).not.toBeNull();
    expect(mistakesBadge).not.toBeNull();

    assertMicroChip(routeStep!);
    assertMicroChip(upNext!, upNextBadge!);
    assertMicroChip(mistakes!, mistakesBadge!);
    assertMicroChip(openBevel);

    const stepRect = routeStep!.getBoundingClientRect();
    const upNextRect = upNext!.getBoundingClientRect();
    const mistakesRect = mistakes!.getBoundingClientRect();
    const openBevelRect = openBevel.getBoundingClientRect();

    const stepCenterY = stepRect.top + stepRect.height / 2;
    const upNextCenterY = upNextRect.top + upNextRect.height / 2;
    const mistakesCenterY = mistakesRect.top + mistakesRect.height / 2;
    const openBevelCenterY = openBevelRect.top + openBevelRect.height / 2;

    expect(Math.abs(stepCenterY - upNextCenterY)).toBeLessThan(0.5);
    expect(Math.abs(stepCenterY - bevelBox.top)).toBeLessThan(0.5);
    expect(Math.abs(mistakesCenterY - bevelBox.top)).toBeLessThan(0.5);
    expect(Math.abs(openBevelCenterY - bevelBox.bottom)).toBeLessThan(0.5);

    await screen.rerender(
      <Harness
        tree={{
          ...TREE,
          nodes: TREE.nodes.map((entry) =>
            entry.slug === "bevel"
              ? { ...entry, status: "active", hasPendingTwinRep: false }
              : entry,
          ),
        }}
        selectedSlug="boolean"
        routeGoalSlug={null}
        onRouteGoalChange={() => {}}
      />,
    );
    await expect.element(page.getByText("100%")).toBeVisible();
    const booleanCard = document
      .querySelector('[data-slug="boolean"]')
      ?.closest('[data-testid="learn-skill-node"]');
    expect(booleanCard).not.toBeNull();
    const booleanBox = booleanCard!.getBoundingClientRect();

    const routeButton = page
      .getByRole("button", { name: "Build route to Clean Boolean Cutouts" })
      .element();
    const openButton = page.getByRole("button", { name: "Open Clean Boolean Cutouts" }).element();
    assertMicroChip(routeButton);
    assertMicroChip(openButton);
    expect(routeButton.parentElement?.className).toContain("rounded-sm");
    expect(openButton.parentElement?.className).toContain("rounded-sm");

    const routeRect = routeButton.getBoundingClientRect();
    const openRect = openButton.getBoundingClientRect();
    expect(Math.abs(routeRect.top + routeRect.height / 2 - booleanBox.bottom)).toBeLessThan(0.5);
    expect(Math.abs(openRect.top + openRect.height / 2 - booleanBox.bottom)).toBeLessThan(0.5);
  });
  it("draws each node kind with its own icon, shape, and pill, and layers mastery on the glyph", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={CLUSTER_TREE} selectedSlug={null} />);
    await expect.element(page.getByRole("button", { name: /^Why ownership, / })).toBeVisible();

    const expectations = [
      {
        slug: "ownership-map",
        kind: "article",
        icon: "book",
        shape: "rounded-xl",
        status: "owned",
      },
      { slug: "moves-quiz", kind: "quiz", icon: "help", shape: "rounded-full", status: "active" },
      {
        slug: "traits-map",
        kind: "article",
        icon: "code",
        shape: "rounded-xl",
        status: "assisted",
      },
      {
        slug: "display-trait",
        kind: "hands-on",
        icon: "flame",
        shape: "rounded-full",
        status: "locked",
      },
      {
        slug: "inventory-cli",
        kind: "hands-on",
        icon: "trophy",
        shape: "rounded-xl",
        status: "locked",
      },
    ];
    for (const { slug, kind, icon, shape, status } of expectations) {
      const card = cardOf(slug);
      expect(card.dataset.kind, slug).toBe(kind);
      const button = card.querySelector("button")!;
      expect(button.dataset.kind, slug).toBe(kind);
      expect(button.dataset.status, slug).toBe(status);
      const glyph = card.querySelector<HTMLElement>('[data-testid="learn-node-glyph"]')!;
      expect(glyph.dataset.icon, slug).toBe(icon);
      expect(glyph.className, slug).toContain(shape);
      expect(glyph.querySelector("svg"), slug).not.toBeNull();
    }

    expect(cardOf("moves-quiz").querySelector('[data-testid="learn-node-kind"]')?.textContent).toBe(
      "Quiz",
    );
    expect(
      cardOf("display-trait").querySelector('[data-testid="learn-node-kind"]')?.textContent,
    ).toBe("Hands-on");
    expect(
      cardOf("inventory-cli").querySelector('[data-testid="learn-node-kind"]')?.textContent,
    ).toBe("Capstone");
    // Landmarks open their clusters: an accent bar and the cluster's name.
    expect(
      cardOf("ownership-map").querySelector('[data-testid="learn-node-kind"]')?.textContent,
    ).toBe("Article · Ownership");
    expect(
      cardOf("ownership-map").querySelector('[data-testid="learn-hub-accent"]')?.className,
    ).toContain("bg-amber-500");
    expect(cardOf("moves-quiz").querySelector('[data-testid="learn-hub-accent"]')).toBeNull();

    // Mastery sits on the glyph's rim without replacing the icon.
    expect(
      cardOf("ownership-map").querySelector('[data-testid="learn-node-glyph"]')?.className,
    ).toContain("border-success");
    expect(
      cardOf("traits-map").querySelector('[data-testid="learn-node-glyph"]')?.textContent,
    ).toBe("1/2");
    expect(
      cardOf("display-trait").querySelector('[data-testid="learn-node-glyph"]')?.className,
    ).toContain("border-dashed");
  });

  it("falls back to a kind from the role for courses authored before kinds", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug={null} />);
    await expect.element(page.getByRole("button", { name: /^Viewport Basics, / })).toBeVisible();
    expect(cardOf("basics").dataset.kind).toBe("article");
    expect(cardOf("tips").dataset.kind).toBe("article");
    expect(cardOf("portfolio").dataset.kind).toBe("hands-on");
    expect(cardOf("basics").dataset.cluster).toBeUndefined();
    await expect.element(page.getByTestId("learn-skill-tree-clusters")).not.toBeInTheDocument();
  });

  it("dims the other clusters while a cluster chip is on, and clears it from the chip or All", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness tree={CLUSTER_TREE} selectedSlug={null} onFilterChange={onFilterChange} />,
    );
    const chips = page.getByRole("group", { name: "Filter skill tree by cluster" });
    const ownership = chips.getByRole("button", { name: "Ownership, 1 of 2 owned" });
    const traits = chips.getByRole("button", { name: "Traits, 0 of 3 owned" });
    await expect.element(ownership).toHaveAttribute("aria-pressed", "false");
    expect(cardOf("display-trait").dataset.cluster).toBe("traits");
    expect(
      [...document.querySelectorAll('[data-testid="learn-skill-node"] button')].filter((button) =>
        button.className.includes("opacity-35"),
      ),
    ).toHaveLength(0);

    const dimmedSlugs = () =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="learn-skill-node"] button')]
        .filter((button) => button.className.includes("opacity-35"))
        .map((button) => button.dataset.slug);

    await userEvent.click(traits);
    await expect.element(traits).toHaveAttribute("aria-pressed", "true");
    expect(dimmedSlugs()).toEqual(["ownership-map", "moves-quiz"]);

    await userEvent.click(ownership);
    await expect.element(ownership).toHaveAttribute("aria-pressed", "true");
    await expect.element(traits).toHaveAttribute("aria-pressed", "false");
    expect(dimmedSlugs()).toEqual(["traits-map", "display-trait", "inventory-cli"]);

    // Pressing the active chip again shows every cluster.
    await userEvent.click(ownership);
    await expect.element(ownership).toHaveAttribute("aria-pressed", "false");
    expect(dimmedSlugs()).toEqual([]);

    // So does All.
    await userEvent.click(traits);
    expect(dimmedSlugs()).toHaveLength(2);
    await userEvent.click(page.getByRole("button", { name: "All", exact: true }));
    await expect.element(traits).toHaveAttribute("aria-pressed", "false");
    expect(dimmedSlugs()).toEqual([]);
  });

  it("hides the cluster chips for a course with a single cluster", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={{ ...CLUSTER_TREE, clusters: CLUSTER_TREE.clusters?.slice(0, 1) }}
        selectedSlug={null}
      />,
    );
    await expect.element(page.getByRole("button", { name: /^Implement Display, / })).toBeVisible();
    await expect.element(page.getByTestId("learn-skill-tree-clusters")).not.toBeInTheDocument();
    expect(cardOf("display-trait").dataset.cluster).toBeUndefined();
  });
});
