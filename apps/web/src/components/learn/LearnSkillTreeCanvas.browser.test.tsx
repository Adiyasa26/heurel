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

// The same course before the learner has done anything.
const FRESH_TREE: LearnTreeSnapshot = {
  ...CLUSTER_TREE,
  courseId: "fresh",
  recommendedGoal: "inventory-cli",
  nodes: CLUSTER_TREE.nodes.map((entry) =>
    entry.kind === "article"
      ? { ...entry, status: "stub", hasCheck: false }
      : entry.slug === "inventory-cli"
        ? entry
        : { ...entry, status: "active" },
  ),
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
  readonly arrival?: { readonly slug: string; readonly unlocked: ReadonlyArray<string> };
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
        arrival={props.arrival ?? null}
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

const HINT_KEY = "t3code:learn-map-hint-seen";
const GREETED_KEY = "t3code:learn-map-greeted";

// Widens the page and starts from a learner who has seen the hint and not been greeted.
async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  localStorage.setItem(HINT_KEY, "1");
  localStorage.removeItem(GREETED_KEY);
  return {
    [Symbol.asyncDispose]: async () => {
      localStorage.removeItem(HINT_KEY);
      localStorage.removeItem(GREETED_KEY);
      await page.viewport(initial.width, initial.height);
    },
  };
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
    const mistakes = page.getByTestId("learn-node-mistakes");
    await expect.element(mistakes).toHaveTextContent("2");
    await userEvent.hover(bevel);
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
    await expect.element(page.getByText("Opens after UV Unwrapping")).toBeVisible();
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
    // Open reading prerequisites leave nothing unmet, yet the step itself stays locked: a plain
    // rim, its lock shown on hover.
    const gated = page.getByRole("button", { name: "Gated, Locked" });
    await expect.element(gated).toHaveAttribute("data-status", "locked");
    await expect.element(gated).toHaveClass("border-border");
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
    const filters = rail.getByRole("group", { name: "Filter map" });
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
    const chips = page.getByRole("group", { name: "Filter map by cluster" });
    const ownership = chips.getByRole("button", { name: "Ownership, 1 of 2 done" });
    const traits = chips.getByRole("button", { name: "Traits, 1 of 3 done" });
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

  it("draws round tokens, a size up for landmarks and the capstone, filled when done and hollow to do", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={CLUSTER_TREE} selectedSlug={null} />);
    await expect.element(page.getByRole("button", { name: /^Why ownership, / })).toBeVisible();
    const sizeOf = (slug: string) => cardOf(slug).style.width;
    expect(["ownership-map", "moves-quiz", "display-trait", "inventory-cli"].map(sizeOf)).toEqual([
      "52px",
      "44px",
      "44px",
      "52px",
    ]);
    const button = (slug: string) => cardOf(slug).querySelector("button")!;
    for (const slug of ["ownership-map", "moves-quiz"]) {
      expect(button(slug).className).toContain("rounded-full");
    }
    // Done fills with the cluster's tone; to do is the page with a toned rim.
    expect(button("ownership-map").dataset.done).toBe("true");
    expect(button("ownership-map").className).toContain("bg-amber-500/15");
    expect(button("ownership-map").className).toContain("border-success");
    expect(button("traits-map").className).toContain("bg-violet-500/15");
    expect(button("traits-map").className).toContain("border-warning");
    expect(button("traits-map").textContent).toBe("1/2");
    expect(button("moves-quiz").dataset.done).toBeUndefined();
    expect(button("moves-quiz").className).toContain("bg-background");
    expect(button("moves-quiz").className).toContain("border-amber-500/70");
    expect(button("display-trait").className).toContain("border-border");
    // The author's icon, or the kind's.
    expect(button("display-trait").querySelector(".lucide-flame")).not.toBeNull();
    expect(button("traits-map").querySelector(".lucide-code")).not.toBeNull();
    expect(document.querySelector('[data-testid="learn-cluster-hull"]')).toBeNull();
    // A landmark's label names its cluster, and says so once its core steps are done.
    const labelOf = (slug: string) =>
      cardOf(slug).querySelector('[data-testid="learn-node-label"]')!.textContent;
    expect(labelOf("ownership-map")).toBe("Why ownershipOwnership");
    expect(labelOf("moves-quiz")).toBe("Moves check-in");
  });

  it("marks a cluster done on its landmark once every core step is done", async () => {
    await using _viewport = await widenViewport();
    const done: LearnTreeSnapshot = {
      ...CLUSTER_TREE,
      nodes: CLUSTER_TREE.nodes.map((entry) =>
        entry.slug === "moves-quiz" ? { ...entry, status: "owned" } : entry,
      ),
    };
    await using _screen = await render(<Harness tree={done} selectedSlug={null} />);
    await expect
      .element(
        cardOf("ownership-map").querySelector<HTMLElement>('[data-testid="learn-node-label"]'),
      )
      .toMatchTextContent("Ownership · done");
    await expect
      .element(page.getByRole("button", { name: "Ownership, 2 of 2 done" }))
      .toHaveTextContent("Ownership2/2");
  });

  it("draws edges without arrowheads, loud for the selection and faint for the rest", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug="modeling" />);
    await expect.element(page.getByTestId("learn-skill-tree-canvas")).toBeVisible();
    expect(document.querySelector("marker")).toBeNull();
    expect(document.querySelector("path[marker-end]")).toBeNull();
    const edge = (id: string) => document.querySelector<SVGPathElement>(`[data-edge="${id}"]`)!;
    expect(edge("basics->modeling").dataset.edgeEmphasis).toBe("strong");
    expect(edge("basics->modeling").getAttribute("class")).toContain("stroke-primary");
    expect(edge("modeling->uv").dataset.edgeKind).toBe("unlocks");
    expect(edge("basics->tips").dataset.edgeEmphasis).toBe("faint");
    expect(edge("basics->tips").getAttribute("stroke-dasharray")).toBe("3 4");
  });

  it("shows a fresh course whole, puts Start here on the first step, and starts with Enter", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={FRESH_TREE}
        selectedSlug={null}
        onRouteGoalChange={onRouteGoalChange}
        onOpenNode={onOpenNode}
      />,
    );
    const card = page.getByTestId("learn-route-card");
    await expect.element(card).toHaveAttribute("data-variant", "suggested");
    await expect.element(card.getByText("Suggested route")).toBeVisible();
    await expect.element(card.getByText("The way to Inventory CLI")).toBeVisible();
    await expect.element(card.getByText("5 steps · about 27 min")).toBeVisible();
    await expect.element(card.getByRole("button", { name: /^Start: Why ownership/ })).toBeVisible();
    expect(cardSlugsWith("learn-up-next")).toEqual(["ownership-map"]);
    await expect.element(page.getByTestId("learn-up-next")).toHaveTextContent("Start here");
    expect(cardOf("ownership-map").querySelector("button")!.className).toContain("ring-primary");
    // The card sits above the map, clear of the first step.
    const cardBox = (card.element() as HTMLElement).getBoundingClientRect();
    expect(cardOf("ownership-map").getBoundingClientRect().top).toBeGreaterThan(cardBox.bottom);

    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onRouteGoalChange).toHaveBeenLastCalledWith("inventory-cli");
    expect(onOpenNode).toHaveBeenLastCalledWith("ownership-map");
  });

  it("offers a drag hint once per viewer and drops it after the first pan", async () => {
    await using _viewport = await widenViewport();
    localStorage.removeItem(HINT_KEY);
    await using screen = await render(<Harness tree={ROLE_TREE} selectedSlug={null} />);
    const hint = page.getByTestId("learn-map-hint");
    await expect.element(hint).toHaveTextContent("Drag to pan · Ctrl+scroll to zoom · / to find");
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).dispatchEvent(
      new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true }),
    );
    await expect.element(hint).not.toBeInTheDocument();
    expect(localStorage.getItem(HINT_KEY)).toBe("1");
    await screen.rerender(<Harness tree={{ ...ROLE_TREE, courseId: "again" }} />);
    await expect.element(page.getByTestId("learn-map-hint")).not.toBeInTheDocument();
  });

  it("says when a filter has nothing to show", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness filter="due" />);
    await expect
      .element(page.getByTestId("learn-map-filter-empty"))
      .toHaveTextContent("Nothing due. Your reviews are up to date.");
  });

  it("hides every label but the waypoints once zoomed out to the overview", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug="uv" />);
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toHaveAttribute("data-lod", "detail");
    const labelShown = (slug: string) =>
      cardOf(slug)
        .querySelector('[data-testid="learn-node-label"]')!
        .checkVisibility({ visibilityProperty: true });
    expect(labelShown("tips")).toBe(true);
    for (let step = 0; step < 6; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    }
    await expect.element(canvas).toHaveAttribute("data-lod", "overview");
    // The capstone, the selection, and Up next keep their names; the rest go quiet.
    expect(
      ["basics", "modeling", "tips", "uv", "portfolio"].map((slug) => [slug, labelShown(slug)]),
    ).toEqual([
      ["basics", false],
      ["modeling", true],
      ["tips", false],
      ["uv", true],
      ["portfolio", true],
    ]);
    const open = document.querySelector('[aria-label="Open UV Unwrapping"]');
    expect(open?.checkVisibility({ visibilityProperty: true })).toBe(false);
  });

  it("focuses a route: hides what is off it, numbers its steps, and leaves with Exit or Esc", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug={null}
        routeGoalSlug="uv"
        detailsShown
        onRouteGoalChange={onRouteGoalChange}
        onOpenNode={onOpenNode}
      />,
    );
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toHaveAttribute("data-route-mode", "route");
    expect(
      [...document.querySelectorAll('[data-testid="learn-route-step"]')].map(
        (step) => step.textContent,
      ),
    ).toEqual(["", "2", "3"]);
    // A done step carries a check instead of its number.
    expect(cardOf("basics").querySelector('[data-testid="learn-route-step"] svg')).not.toBeNull();
    for (const slug of ["portfolio", "tips"]) {
      expect(cardOf(slug).dataset.inRoute).toBe("false");
      await expect
        .poll(() => cardOf(slug).checkVisibility({ visibilityProperty: true }))
        .toBe(false);
    }
    expect(
      document
        .querySelector<SVGPathElement>('[data-edge="basics->tips"]')!
        .checkVisibility({ visibilityProperty: true }),
    ).toBe(false);
    expect(cardOf("uv").checkVisibility({ visibilityProperty: true })).toBe(true);

    const card = page.getByTestId("learn-route-card");
    await expect.element(card).toHaveAttribute("data-route-goal", "uv");
    await expect.element(card).toMatchTextContent("The way to UV Unwrapping · 1/3");
    await userEvent.click(card.getByRole("button", { name: /^Up next: Modeling/ }));
    expect(onOpenNode).toHaveBeenLastCalledWith("modeling");
    await userEvent.click(card.getByRole("button", { name: /^Exit route/ }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith(null);
    onRouteGoalChange.mockClear();
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Escape}");
    expect(onRouteGoalChange).toHaveBeenLastCalledWith(null);
  });

  it("walks only the route's steps with h j k l", async () => {
    const onSelectNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug="basics"
        routeGoalSlug="uv"
        onSelectNode={onSelectNode}
      />,
    );
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    for (const key of ["j", "l", "h", "k"]) await userEvent.keyboard(key);
    for (const [slug] of onSelectNode.mock.calls) {
      expect(["basics", "modeling", "uv"]).toContain(slug);
    }
  });

  it("frames the route on entry and returns to the view from before on exit", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} />,
    );
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    const before = (canvas.element() as HTMLElement).style.transform;
    const zoom = page.getByTestId("learn-skill-tree-zoom");
    const zoomedOut = (zoom.element() as HTMLElement).textContent;
    await screen.rerender(
      <Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} routeGoalSlug="uv" />,
    );
    await expect.element(zoom).not.toHaveTextContent(zoomedOut ?? "");
    expect((canvas.element() as HTMLElement).style.transform).not.toBe(before);
    await screen.rerender(<Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} />);
    await expect.element(zoom).toHaveTextContent(zoomedOut ?? "");
    expect((canvas.element() as HTMLElement).style.transform).toBe(before);
  });

  it("congratulates a finished route and opens a goal that needs nothing first", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    const onSelectNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug={null}
        routeGoalSlug="basics"
        onRouteGoalChange={onRouteGoalChange}
        onSelectNode={onSelectNode}
      />,
    );
    const card = page.getByTestId("learn-route-card");
    await expect.element(card).toHaveAttribute("data-variant", "complete");
    await expect.element(card.getByText("You reached Viewport Basics.")).toBeVisible();
    await userEvent.click(card.getByRole("button", { name: "Explore side paths (1)" }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith(null);
    expect(onSelectNode).toHaveBeenLastCalledWith("tips");
    await userEvent.click(card.getByRole("button", { name: "Pick a new goal" }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith(null);

    await screen.rerender(
      <Harness
        tree={FRESH_TREE}
        selectedSlug={null}
        routeGoalSlug="ownership-map"
        onRouteGoalChange={onRouteGoalChange}
        onOpenNode={onOpenNode}
      />,
    );
    await expect.element(card).toHaveAttribute("data-variant", "direct");
    await expect.element(card.getByText("Nothing stands in the way.")).toBeVisible();
    await userEvent.click(card.getByRole("button", { name: /^Open Why ownership/ }));
    expect(onOpenNode).toHaveBeenLastCalledWith("ownership-map");
  });

  it("centers once on the step the learner came back from and eases what it opened", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug="modeling"
        arrival={{ slug: "modeling", unlocked: ["uv"] }}
      />,
    );
    await expect.element(page.getByRole("button", { name: /^Modeling, / })).toBeVisible();
    const viewportBox = (
      page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement
    ).getBoundingClientRect();
    await expect
      .poll(() => {
        const box = cardOf("modeling").getBoundingClientRect();
        return Math.abs(box.top + box.height / 2 - (viewportBox.top + viewportBox.height / 2));
      })
      .toBeLessThan(2);
    expect(cardOf("uv").querySelector("button")!.className).toContain("learn-token-unlocked");
    expect(cardOf("portfolio").querySelector("button")!.className).not.toContain(
      "learn-token-unlocked",
    );
  });

  it("welcomes the learner back once after a long break, with reviews optional", async () => {
    const onOpenNode = vi.fn<(slug: string) => void>();
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    const away: LearnTreeSnapshot = {
      ...ROLE_TREE,
      dueReviewSlugs: ["basics"],
      lastSessionHandoff: {
        nodeSlug: "basics",
        summary: "Framed the viewport.",
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    };
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        tree={away}
        selectedSlug={null}
        onOpenNode={onOpenNode}
        onFilterChange={onFilterChange}
      />,
    );
    const card = page.getByTestId("learn-route-card");
    await expect.element(card).toHaveAttribute("data-variant", "resume");
    await expect.element(card.getByText("Welcome back")).toBeVisible();
    await expect.element(card.getByText("Last time: Viewport Basics (Gold)")).toBeVisible();
    expect((card.element() as HTMLElement).textContent).not.toMatch(/streak|missed/i);
    await userEvent.click(card.getByRole("button", { name: "1 quick review first · 1 min" }));
    expect(onFilterChange).toHaveBeenLastCalledWith("due");
    await expect.element(card).toHaveAttribute("data-variant", "suggested");

    // A map opened again for the same break goes straight to the route.
    await screen.unmount();
    await using _again = await render(<Harness tree={away} selectedSlug={null} />);
    await expect
      .element(page.getByTestId("learn-route-card"))
      .toHaveAttribute("data-variant", "suggested");
  });
});
