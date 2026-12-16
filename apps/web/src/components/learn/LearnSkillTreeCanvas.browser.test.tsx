import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import type { LearnSkillTreeFilter } from "../../learnStudioStore";

import { forgetLearnMapCameras, LearnSkillTreeCanvas } from "./LearnSkillTreeCanvas";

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
      icon: "flame",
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

// Widens the page and starts from a learner who has seen the hint, with no camera kept.
async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  localStorage.setItem(HINT_KEY, "1");
  forgetLearnMapCameras();
  return {
    [Symbol.asyncDispose]: async () => {
      localStorage.removeItem(HINT_KEY);
      forgetLearnMapCameras();
      await page.viewport(initial.width, initial.height);
    },
  };
}

const zoomPercent = () =>
  Number.parseInt(page.getByTestId("learn-skill-tree-zoom").element().textContent ?? "", 10);

const flowViewportTransform = () =>
  document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";

const flowPane = () => document.querySelector<HTMLElement>(".react-flow__pane")!;

const reduceMotion = () =>
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query.includes("prefers-reduced-motion: reduce"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));

/** Whether the token sits fully inside the canvas viewport. */
function tokenOnScreen(slug: string) {
  const viewport = page.getByTestId("learn-skill-tree-viewport").element().getBoundingClientRect();
  const box = cardOf(slug).querySelector("button")!.getBoundingClientRect();
  return (
    box.left >= viewport.left &&
    box.right <= viewport.right &&
    box.top >= viewport.top &&
    box.bottom <= viewport.bottom
  );
}

function expectCornerSlot(stack: Element) {
  const circle = stack.closest("button")!.getBoundingClientRect();
  const first = stack.children[0]!.getBoundingClientRect();
  expect(Math.abs(first.left + first.height - circle.right)).toBeLessThan(1);
  expect(Math.abs(first.bottom - circle.bottom)).toBeLessThan(1);
}

function expectOverlappingStatuses(stack: Element) {
  expectCornerSlot(stack);
  expect(stack.children).toHaveLength(2);
  const first = stack.children[0]!.getBoundingClientRect();
  const second = stack.children[1]!.getBoundingClientRect();
  expect(second.left).toBeGreaterThan(first.left);
  expect(second.left).toBeLessThan(first.right);
  expect(Math.abs(first.top - second.top)).toBeLessThanOrEqual(2);
}

async function expectTooltipBadge(text: string, icon: string) {
  const label = page.getByTestId("learn-node-tooltip-status").getByText(text, { exact: true });
  await expect.element(label).toBeVisible();
  expect(
    label.element().closest('[data-slot="badge"]')?.querySelector(icon)?.checkVisibility(),
  ).toBe(true);
}

function expectStackClearOfTooltip(stack: Element) {
  const popup = page
    .getByTestId("learn-node-tooltip-status")
    .element()
    .closest('[data-slot="tooltip-popup"]')!;
  expect(stack.getBoundingClientRect().right).toBeLessThan(popup.getBoundingClientRect().left);
}

describe("LearnSkillTreeCanvas", () => {
  it("keeps the widest stack clear of Open and the tooltip at cue zoom", async () => {
    await using _viewport = await widenViewport();
    const tree = {
      ...TREE,
      nodes: TREE.nodes.map((entry) =>
        entry.slug === "bevel" ? { ...entry, mistakeCount: 12 } : entry,
      ),
    };
    await using _screen = await render(<Harness tree={tree} />);
    for (let step = 0; step < 5; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    }
    const token = page.getByRole("button", { name: /^Bevel &/ });
    const stack = token.getByTestId("learn-node-status-stack");
    const open = page.getByRole("button", { name: /^Open / });
    expect(stack.element().getBoundingClientRect().right).toBeLessThan(
      open.element().getBoundingClientRect().left,
    );
    await userEvent.hover(token);
    await expectTooltipBadge("12 mistakes", ".lucide-triangle-alert");
    await vi.waitFor(() => expectStackClearOfTooltip(stack.element()));
  });

  it("stacks concurrent statuses clear of Open and shows both badges on hover", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness />);

    await expect
      .element(page.getByRole("button", { name: "Viewport & Transforms, Mastered · R 92%" }))
      .toBeVisible();
    const bevel = page.getByRole("button", {
      name: "Bevel & Weighted Normals, Assisted · solo lap to master",
    });
    await expect.element(bevel).toHaveAttribute("aria-pressed", "true");
    // An assisted pass already opens what comes next, so nothing is left to need.
    await expect
      .element(page.getByRole("button", { name: "Clean Boolean Cutouts, Locked" }))
      .toBeVisible();
    const stack = bevel.getByTestId("learn-node-status-stack");
    expect(bevel.element().querySelector(".lucide-flame")?.checkVisibility()).toBe(true);
    expect(stack.element().querySelector(".lucide-contrast")?.checkVisibility()).toBe(true);
    await expect.element(stack.getByText("1/2")).toBeVisible();
    await expect.element(stack.getByTestId("learn-node-mistakes")).toHaveTextContent("2");
    expectOverlappingStatuses(stack.element());
    const open = page.getByRole("button", { name: /^Open / });
    expect(stack.element().getBoundingClientRect().right).toBeLessThan(
      open.element().getBoundingClientRect().left,
    );
    await userEvent.hover(bevel);
    await expectTooltipBadge("Assisted", ".lucide-contrast");
    await expectTooltipBadge("2 mistakes", ".lucide-triangle-alert");
    const status = page.getByTestId("learn-node-tooltip-status");
    expect(status.element().parentElement?.querySelector(".lucide-flame")?.checkVisibility()).toBe(
      true,
    );
    await expect.element(status.getByText("Solo lap to master")).toBeVisible();
    await vi.waitFor(() => expectStackClearOfTooltip(stack.element()));

    const mastered = cardOf("viewport").querySelector("button")!;
    const single = mastered.querySelector('[data-testid="learn-node-status-stack"]')!;
    expect(single.children).toHaveLength(1);
    expectCornerSlot(single);
    await screen.rerender(
      <Harness tree={{ ...TREE, dueReviewSlugs: ["viewport"] }} selectedSlug="viewport" />,
    );
    const viewport = page.getByRole("button", {
      name: "Viewport & Transforms, R 92% · due for review",
    });
    const dueStack = viewport.getByTestId("learn-node-status-stack");
    expectOverlappingStatuses(dueStack.element());
    expect(dueStack.element().getBoundingClientRect().right).toBeLessThan(
      open.element().getBoundingClientRect().left,
    );
    await userEvent.hover(viewport);
    await expectTooltipBadge("Mastered", ".lucide-check");
    await expectTooltipBadge("Review due", ".lucide-clock");
    await expect.element(status.getByText("R 92%")).toBeVisible();
    await vi.waitFor(() => expectStackClearOfTooltip(dueStack.element()));

    await screen.rerender(
      <Harness
        tree={{ ...TREE, nodes: [node("practice", { mistakeCount: 2 })] }}
        selectedSlug="practice"
      />,
    );
    const practice = page.getByTestId("learn-node-status-stack");
    expect(practice.element().children).toHaveLength(1);
    await expect.element(practice.getByTestId("learn-node-mistakes")).toHaveTextContent("2");
    expectCornerSlot(practice.element());
  });

  it("summarizes extra statuses on the token and restores the review clock at overview zoom", async () => {
    await using _viewport = await widenViewport();
    const tree = {
      ...TREE,
      dueReviewSlugs: ["viewport"],
      nodes: TREE.nodes.map((entry) =>
        entry.slug === "viewport" ? { ...entry, mistakeCount: 2 } : entry,
      ),
    };
    await using _screen = await render(<Harness tree={tree} selectedSlug="viewport" />);
    const canvas = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(canvas).toHaveAttribute("data-lod", "detail");
    const viewport = page.getByRole("button", { name: /^Viewport & Transforms, / });
    const stack = viewport.getByTestId("learn-node-status-stack");
    const overflow = stack.getByTestId("learn-node-status-overflow");
    expectOverlappingStatuses(stack.element());
    expect(stack.element().children[0]!.querySelector(".lucide-check")?.checkVisibility()).toBe(
      true,
    );
    expect(stack.element().children[1]).toBe(overflow.element());
    await expect.element(overflow).toHaveTextContent("+2");
    const open = page.getByRole("button", { name: "Open Viewport & Transforms" });
    expect(stack.element().getBoundingClientRect().right).toBeLessThan(
      open.element().getBoundingClientRect().left,
    );
    await userEvent.hover(viewport);
    await expectTooltipBadge("Mastered", ".lucide-check");
    await expectTooltipBadge("Review due", ".lucide-clock");
    await expectTooltipBadge("2 mistakes", ".lucide-triangle-alert");
    await vi.waitFor(() => expectStackClearOfTooltip(stack.element()));

    for (let step = 0; step < 6; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    }
    await expect.element(canvas).toHaveAttribute("data-lod", "overview");
    await expect.element(overflow).not.toBeInTheDocument();
    expect(stack.element().querySelector(".lucide-check")?.checkVisibility()).toBe(true);
    expect(stack.element().querySelector(".lucide-clock")?.checkVisibility()).toBe(true);
    expectOverlappingStatuses(stack.element());
  });

  it("names only the prerequisites a locked capstone still needs, excluding assisted steps", async () => {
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

  it("pans without selecting when a drag starts on a step", async () => {
    const onSelectNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness onSelectNode={onSelectNode} />);
    const token = page.getByRole("button", { name: /Viewport & Transforms/ }).element();
    const box = token.getBoundingClientRect();
    const at = (dx: number) => ({
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      clientX: box.left + box.width / 2 + dx,
      clientY: box.top + box.height / 2,
    });
    const before = flowViewportTransform();
    token.dispatchEvent(new MouseEvent("mousedown", at(0)));
    window.dispatchEvent(new MouseEvent("mousemove", at(40)));
    window.dispatchEvent(new MouseEvent("mouseup", at(40)));
    token.dispatchEvent(new MouseEvent("click", at(40)));
    expect(flowViewportTransform()).not.toBe(before);
    expect(onSelectNode).not.toHaveBeenCalled();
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
    const open = page.getByRole("button", { name: "Open Bevel & Weighted Normals" });
    // A will-change layer is rastered once and blurs when the map zooms.
    expect(getComputedStyle(open.element()).willChange).toBe("auto");
    await userEvent.click(open);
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
        page.getByRole("button", {
          name: "Bevel & Weighted Normals, Assisted · solo lap to master",
        }),
      )
      .not.toHaveClass(/opacity-35/);
  });

  it("stacks its controls in a rail at the left edge and fits the tree beside it", async () => {
    await using _viewport = await widenViewport();
    const insetRight = 324;
    await using _screen = await render(
      <Harness tree={ROLE_TREE} selectedSlug="portfolio" insetRight={insetRight} />,
    );
    const rail = page.getByTestId("learn-skill-tree-rail");
    const filters = rail.getByRole("group", { name: "Filter map" });
    const zoom = rail.getByTestId("learn-skill-tree-zoom");
    const fit = rail.getByRole("button", { name: "Fit" });
    const refocus = rail.getByRole("button", { name: "Refocus" });
    await expect.element(filters).toBeVisible();
    await expect.element(rail.getByRole("button", { name: "Zoom in" })).toBeVisible();
    await expect.element(rail.getByTestId("learn-skill-tree-legend")).not.toBeInTheDocument();
    await expect.element(rail.getByText("Map key")).not.toBeInTheDocument();
    await expect.element(zoom).toBeVisible();
    await expect.element(fit).toBeVisible();
    await expect.element(refocus).toBeVisible();

    const filtersEl = filters.element() as HTMLElement;
    const zoomEl = zoom.element() as HTMLElement;
    const fitEl = fit.element() as HTMLElement;
    const refocusEl = refocus.element();
    expect(zoomEl.compareDocumentPosition(fitEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(fitEl.compareDocumentPosition(refocusEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(filtersEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      zoomEl.getBoundingClientRect().top,
    );
    expect(zoomEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      fitEl.getBoundingClientRect().top,
    );
    // A wide rail puts Fit and Refocus on one row.
    expect(fitEl.getBoundingClientRect().right).toBeLessThanOrEqual(
      refocusEl.getBoundingClientRect().left,
    );
    expect(fitEl.getBoundingClientRect().top).toBe(refocusEl.getBoundingClientRect().top);
    const railBox = (rail.element() as HTMLElement).getBoundingClientRect();
    const viewportBox = (
      page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement
    ).getBoundingClientRect();
    expect(railBox.left - viewportBox.left).toBeLessThanOrEqual(16);
    expect(railBox.height).toBeGreaterThan(railBox.width);
    expect(railBox.height).toBeLessThanOrEqual(viewportBox.height - 24);
    const railCenter = railBox.top + railBox.height / 2;
    const viewportCenter = viewportBox.top + viewportBox.height / 2;
    expect(Math.abs(railCenter - viewportCenter)).toBeLessThan(2);
    // Fit centers the tree between the rail and the details card, clear of both.
    await userEvent.click(fit);
    await vi.waitFor(() => {
      for (const card of document.querySelectorAll('[data-testid="learn-skill-node"]')) {
        const box = card.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(railBox.right);
        expect(box.right).toBeLessThanOrEqual(viewportBox.right - insetRight);
      }
    });
    await userEvent.click(rail.getByRole("button", { name: "Zoom out" }));
    expect(zoomPercent()).toBeLessThan(100);
    await userEvent.click(refocus);
    await expect.element(zoom).toHaveTextContent("100%");
    await expect
      .element(page.getByTestId("learn-skill-tree-canvas"))
      .toHaveAttribute("data-lod", "detail");
    const centerX = (railBox.right + 12 + viewportBox.right - insetRight) / 2;
    await vi.waitFor(() => {
      const box = cardOf("portfolio").getBoundingClientRect();
      expect(Math.abs(box.left + box.width / 2 - centerX)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.top + box.height / 2 - viewportCenter)).toBeLessThanOrEqual(1);
    });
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

  it("opens a newly loaded course on its focused first view instead of the old pan and zoom", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness width={WIDE} />);
    await expect.element(page.getByText("110%")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(page.getByText("100%")).toBeVisible();
    await screen.rerender(<Harness width={WIDE} tree={{ ...TREE, courseId: "another-course" }} />);
    await expect.element(page.getByText("110%")).toBeVisible();
  });

  it("zooms with the controls and fits the whole map with Fit or f", async () => {
    using _motion = reduceMotion();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness width={WIDE} tree={ROLE_TREE} />);
    const zoomOut = page.getByRole("button", { name: "Zoom out" });
    for (let step = 0; step < 3; step += 1) await userEvent.click(zoomOut);
    const zoomedOut = zoomPercent();
    await userEvent.click(page.getByRole("button", { name: "Fit" }));
    await expect.poll(zoomPercent).not.toBe(zoomedOut);
    const fitted = zoomPercent();
    expect(fitted).toBeLessThanOrEqual(100);
    for (const slug of ["basics", "modeling", "tips", "uv", "portfolio"]) {
      await expect.poll(() => tokenOnScreen(slug)).toBe(true);
    }

    for (let step = 0; step < 3; step += 1) await userEvent.click(zoomOut);
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("f");
    await expect.poll(zoomPercent).toBe(fitted);
    for (const slug of ["basics", "modeling", "tips", "uv", "portfolio"]) {
      await expect.poll(() => tokenOnScreen(slug)).toBe(true);
    }
  });

  it("opens on the open steps at a readable zoom, with the step up next in view", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness width={WIDE} tree={FRESH_TREE} selectedSlug={null} />,
    );
    await expect.element(page.getByTestId("learn-up-next")).toBeVisible();
    const scale = zoomPercent();
    expect(scale).toBeGreaterThanOrEqual(85);
    expect(scale).toBeLessThanOrEqual(110);
    await expect.poll(() => tokenOnScreen("ownership-map")).toBe(true);
    await expect
      .element(page.getByTestId("learn-skill-tree-canvas"))
      .toHaveAttribute("data-lod", "detail");
  });

  it("keeps the learner's zoom and pan when they come back to the map this session", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness width={WIDE} tree={ROLE_TREE} />);
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    const zoomed = zoomPercent();
    const transform = flowViewportTransform();

    // Opening a step unmounts the map; coming back mounts it again.
    await screen.unmount();
    await using _back = await render(<Harness width={WIDE} tree={ROLE_TREE} />);
    await expect.poll(zoomPercent).toBe(zoomed);
    await expect.poll(flowViewportTransform).toBe(transform);
  });

  it("offers the Core filter only when the course has side missions", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness onFilterChange={onFilterChange} />);
    await expect.element(page.getByRole("button", { name: "All" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Core" })).not.toBeInTheDocument();
    const filters = page.getByRole("group", { name: "Filter map", exact: true });
    const all = filters.getByRole("button", { name: "All" });
    const due = filters.getByRole("button", { name: "Due 0" });
    const mistakes = filters.getByRole("button", { name: /^Mistakes / });
    const top = (control: typeof all) => control.element().getBoundingClientRect().top;
    expect(top(all)).toBe(top(due));
    expect(top(due)).toBe(top(mistakes));
    await userEvent.click(mistakes);
    expect(onFilterChange).toHaveBeenLastCalledWith("mistakes");
    await screen.rerender(<Harness filter="mistakes" onFilterChange={onFilterChange} />);
    await expect.element(mistakes).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(mistakes);
    expect(onFilterChange).toHaveBeenLastCalledWith("all");

    await screen.rerender(<Harness tree={ROLE_TREE} onFilterChange={onFilterChange} />);
    const core = filters
      .getByRole("group", { name: "Map scope" })
      .getByRole("button", { name: "Core" });
    expect(top(all)).toBe(top(core));
    expect(top(due)).toBeGreaterThan(top(core));
    expect(top(due)).toBe(top(mistakes));
    await userEvent.click(due);
    expect(onFilterChange).toHaveBeenLastCalledWith("due");
    await screen.rerender(
      <Harness tree={ROLE_TREE} filter="due" onFilterChange={onFilterChange} />,
    );
    await expect.element(all).toHaveAttribute("aria-pressed", "false");
    await expect.element(due).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(due);
    expect(onFilterChange).toHaveBeenLastCalledWith("all");
    await userEvent.click(core);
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

  it("swaps the browser menu for step actions on a step and map actions elsewhere", async () => {
    const onSelectNode = vi.fn<(slug: string) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        onSelectNode={onSelectNode}
        onOpenNode={onOpenNode}
        onRouteGoalChange={onRouteGoalChange}
      />,
    );

    await userEvent.click(page.getByRole("button", { name: /Viewport & Transforms/ }), {
      button: "right",
    });
    expect(onSelectNode).toHaveBeenLastCalledWith("viewport");
    await userEvent.click(page.getByRole("menuitem", { name: /^Show route to this step/ }));
    expect(onRouteGoalChange).toHaveBeenLastCalledWith("viewport");

    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.click(page.getByRole("menuitem", { name: /^Open step/ }));
    expect(onOpenNode).toHaveBeenLastCalledWith("bevel");

    const pane = document.querySelector(".react-flow__pane")!;
    const bounds = pane.getBoundingClientRect();
    pane.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: bounds.right - 8,
        clientY: bounds.top + 8,
      }),
    );
    await expect
      .element(page.getByRole("menuitem", { name: /^Open step/ }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("menuitem", { name: /^Find a step/ }));
    await expect.element(page.getByTestId("learn-skill-tree-find")).toHaveFocus();
  });

  it("offers Route beside Open on a selected locked module", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(
      <Harness
        tree={{
          ...ROLE_TREE,
          nodes: ROLE_TREE.nodes.map((entry) =>
            entry.slug === "uv" ? { ...entry, mistakeCount: 2 } : entry,
          ),
        }}
        selectedSlug="uv"
        onRouteGoalChange={onRouteGoalChange}
        onOpenNode={onOpenNode}
      />,
    );
    const routeButton = page.getByRole("button", { name: "Build route to UV Unwrapping" });
    const openButton = page.getByRole("button", { name: "Open UV Unwrapping" });
    const stack = cardOf("uv").querySelector('[data-testid="learn-node-status-stack"]')!;
    expectOverlappingStatuses(stack);
    expect(stack.getBoundingClientRect().right).toBeLessThan(
      routeButton.element().getBoundingClientRect().left,
    );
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
    const rail = page.getByTestId("learn-skill-tree-rail");
    const chips = rail.getByRole("group", { name: "Filter map by cluster" });
    expect(chips.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      rail.getByTestId("learn-skill-tree-zoom").element().getBoundingClientRect().top,
    );
    const ownership = chips.getByRole("button", { name: "Ownership, 1 of 2 done" });
    const traits = chips.getByRole("button", {
      name: "Traits, 1 of 3 done, 0 mastered, 1 assisted",
    });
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

    await userEvent.click(traits);
    const clear = page.getByRole("button", { name: "Clear", exact: true });
    await userEvent.click(clear);
    await expect.element(clear).not.toBeInTheDocument();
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
    expect(button("ownership-map").className).toContain("border-amber-500/70");
    expect(button("traits-map").className).toContain("from-violet-500/22");
    expect(button("traits-map").className).toContain("border-violet-500/70");
    expect(button("traits-map").textContent).toBe("1/2");
    expect(button("moves-quiz").dataset.done).toBeUndefined();
    expect(button("moves-quiz").className).toContain("bg-background");
    expect(button("moves-quiz").className).toContain("border-amber-500/70");
    expect(button("display-trait").className).toContain("border-border");
    // The author's icon, or the kind's.
    expect(button("display-trait").querySelector(".lucide-flame")).not.toBeNull();
    expect(button("traits-map").querySelector(".lucide-code")).not.toBeNull();
    expect(document.querySelector('[data-testid="learn-cluster-hull"]')).toBeNull();
    // Labels carry the title alone; the rail and the tooltip name the cluster.
    const labelOf = (slug: string) =>
      cardOf(slug).querySelector('[data-testid="learn-node-label"]')!.textContent;
    expect(labelOf("ownership-map")).toBe("Why ownership");
    expect(labelOf("moves-quiz")).toBe("Moves check-in");
  });

  it("counts a cluster done in the rail once every core step is done", async () => {
    await using _viewport = await widenViewport();
    const done: LearnTreeSnapshot = {
      ...CLUSTER_TREE,
      nodes: CLUSTER_TREE.nodes.map((entry) =>
        entry.slug === "moves-quiz" ? { ...entry, status: "owned" } : entry,
      ),
    };
    await using _screen = await render(<Harness tree={done} selectedSlug={null} />);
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

  it("puts Start here on a fresh course's first step and opens the step up next with Enter", async () => {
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
    // Nothing floats over the map: the next move lives in the details card.
    await expect.element(page.getByTestId("learn-route-card")).not.toBeInTheDocument();
    expect(cardSlugsWith("learn-up-next")).toEqual(["ownership-map"]);
    await expect.element(page.getByTestId("learn-up-next")).toHaveTextContent("Start here");
    expect(cardOf("ownership-map").querySelector("button")!.className).toContain("ring-primary");

    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("ownership-map");
    expect(onRouteGoalChange).not.toHaveBeenCalled();
  });

  it("offers a drag hint once per viewer and drops it after the first pan", async () => {
    await using _viewport = await widenViewport();
    localStorage.removeItem(HINT_KEY);
    await using screen = await render(<Harness tree={ROLE_TREE} selectedSlug={null} />);
    const hint = page.getByTestId("learn-map-hint");
    await expect.element(hint).toHaveTextContent("Drag to pan · Ctrl+scroll to zoom · / to find");
    flowPane().dispatchEvent(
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

  it("shows a selected analogy at cue zoom and clears it with Fresh", async () => {
    await using _viewport = await widenViewport();
    const tree = {
      ...TREE,
      nodes: [node("bevel", { analogies: { python: "Like a Python slice" } })],
    };
    await using _screen = await render(<Harness tree={tree} />);
    const lens = page.getByRole("combobox", { name: "Analogy lens" });
    await expect.element(lens).toHaveTextContent("Fresh");
    await userEvent.click(lens);
    await userEvent.click(page.getByRole("option", { name: "Python" }));
    await expect.element(lens).toHaveTextContent("Python");
    const analogy = page.getByTestId("learn-node-analogy");
    await expect.element(analogy).not.toBeInTheDocument();
    for (let step = 0; step < 3; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    }
    await expect.element(analogy).toHaveTextContent("Like a Python slice");
    const zoomed = zoomPercent();
    await userEvent.click(lens);
    await expect.element(page.getByRole("listbox")).toBeVisible();
    await userEvent.keyboard("f");
    expect(zoomPercent()).toBe(zoomed);
    await userEvent.click(page.getByRole("option", { name: "Fresh" }));
    await expect.element(analogy).not.toBeInTheDocument();
  });

  it("keeps mastery and due visible while hiding secondary badges at overview zoom", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={{ ...TREE, dueReviewSlugs: ["viewport"] }}
        routeGoalSlug="boolean"
        selectedSlug="boolean"
      />,
    );
    const routeStep = page.getByTestId("learn-route-step").first();
    await expect.element(routeStep).toBeVisible();
    const secondary = [
      page.getByTestId("learn-node-mistakes"),
      page.getByTestId("learn-skill-tree-canvas").getByText("1/2", { exact: true }),
    ];
    for (const badge of secondary) await expect.element(badge).toBeVisible();
    const lock = cardOf("boolean").querySelector(".lucide-lock")!;
    expect(lock.checkVisibility()).toBe(true);
    for (let step = 0; step < 6; step += 1) {
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    }
    await expect
      .element(page.getByTestId("learn-skill-tree-canvas"))
      .toHaveAttribute("data-lod", "overview");
    await expect.element(routeStep).not.toBeVisible();
    for (const badge of secondary) await expect.element(badge).not.toBeInTheDocument();
    expect(cardOf("boolean").querySelector(".lucide-lock")).toBeNull();
    const stack = cardOf("viewport").querySelector('[data-testid="learn-node-status-stack"]')!;
    expect(stack.querySelector(".lucide-check")?.checkVisibility()).toBe(true);
    expect(stack.querySelector(".lucide-clock")?.checkVisibility()).toBe(true);
    expectOverlappingStatuses(stack);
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

  it("focuses a route: hides what is off it, numbers its steps, opens with Enter, and leaves with Esc", async () => {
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
    ).toEqual(["1", "2", "3"]);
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

    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("modeling");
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
    const before = flowViewportTransform();
    const zoom = page.getByTestId("learn-skill-tree-zoom");
    const zoomedOut = (zoom.element() as HTMLElement).textContent;
    await screen.rerender(
      <Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} routeGoalSlug="uv" />,
    );
    await expect.element(zoom).not.toHaveTextContent(zoomedOut ?? "");
    await expect.poll(flowViewportTransform).not.toBe(before);
    await screen.rerender(<Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} />);
    await expect.element(zoom).toHaveTextContent(zoomedOut ?? "");
    await expect.poll(flowViewportTransform).toBe(before);
  });

  it("opens a route goal that needs nothing first with Enter", async () => {
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={FRESH_TREE}
        selectedSlug={null}
        routeGoalSlug="ownership-map"
        onRouteGoalChange={() => {}}
        onOpenNode={onOpenNode}
      />,
    );
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("ownership-map");
  });

  it("pans the step the learner came back from into view, keeping their zoom, and eases what it opened", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness tree={ROLE_TREE} selectedSlug="modeling" />);
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    const zoomed = zoomPercent();
    // Scrolls the map until the step is off screen, as a learner might before opening another.
    flowPane().dispatchEvent(
      new WheelEvent("wheel", { deltaY: 2000, bubbles: true, cancelable: true }),
    );
    await expect.poll(() => tokenOnScreen("modeling")).toBe(false);

    await screen.unmount();
    await using _back = await render(
      <Harness
        tree={ROLE_TREE}
        selectedSlug="modeling"
        arrival={{ slug: "modeling", unlocked: ["uv"] }}
      />,
    );
    await expect.poll(() => tokenOnScreen("modeling")).toBe(true);
    expect(zoomPercent()).toBe(zoomed);
    expect(cardOf("uv").querySelector("button")!.className).toContain("learn-token-unlocked");
    expect(cardOf("portfolio").querySelector("button")!.className).not.toContain(
      "learn-token-unlocked",
    );
  });
});
