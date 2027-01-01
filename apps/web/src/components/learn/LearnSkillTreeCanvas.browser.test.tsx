import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnConnectedCourse,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import type { LearnSkillTreeFilter } from "../../learnStudioStore";

import {
  layoutLearnSkillTree,
  learnMapNodeKey,
  type LearnConnectedLessonSelection,
} from "./learnSkillTree.logic";
import { forgetLearnConnectedSession } from "./learnConnectedCourses.logic";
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
  readonly environmentId?: EnvironmentId | null;
  readonly graph?: boolean;

  readonly tree?: LearnTreeSnapshot;
  readonly selectedSlug?: string | null;
  readonly connectedCourses?: ReadonlyArray<LearnConnectedCourse>;
  readonly openConnectedSourceIds?: ReadonlySet<string>;
  readonly onToggleConnectedCourse?: (sourceId: string, open: boolean) => void;
  readonly onGoToConnectedCourse?: (course: LearnConnectedCourse) => void;
  readonly selectedConnected?: LearnConnectedLessonSelection | null;
  readonly onSelectConnected?: (selection: LearnConnectedLessonSelection | null) => void;
  readonly onOpenConnected?: (selection: LearnConnectedLessonSelection) => void;
  readonly filter?: LearnSkillTreeFilter;
  readonly insetRight?: number;

  readonly width?: number;
  readonly routeGoalSlug?: string | null;
  readonly routeSlugs?: ReadonlyArray<string>;
  readonly onRouteGoalChange?: (slug: string | null) => void;
  readonly onSelectNode?: (slug: string) => void;
  readonly onFilterChange?: (filter: LearnSkillTreeFilter) => void;
  readonly onOpenNode?: (slug: string) => void;
  readonly arrival?: {
    readonly slug: string;
    readonly unlocked: ReadonlyArray<string>;
    readonly forceFocus?: boolean;
  };
}) {
  return (
    <div style={{ width: props.width ?? 1100, height: 700, display: "flex" }}>
      <LearnSkillTreeCanvas
        environmentId={props.environmentId}
        {...(props.graph ? { mode: "graph" as const } : {})}
        tree={props.tree ?? TREE}
        selectedSlug={props.selectedSlug === undefined ? "bevel" : props.selectedSlug}
        connectedCourses={props.connectedCourses}
        openConnectedSourceIds={props.openConnectedSourceIds}
        onToggleConnectedCourse={props.onToggleConnectedCourse}
        onGoToConnectedCourse={props.onGoToConnectedCourse}
        selectedConnected={props.selectedConnected}
        onSelectConnected={props.onSelectConnected}
        onOpenConnected={props.onOpenConnected}
        filter={props.filter ?? "all"}
        insetRight={props.insetRight ?? 0}
        routeGoalSlug={props.routeGoalSlug ?? null}
        routeSlugs={props.routeSlugs}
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

/** Room for a three-column constellation at 100% beside the inspector. */
const WIDE = 1240;

// Widens the page and starts with no camera kept.
async function widenViewport() {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  forgetLearnMapCameras();
  return {
    [Symbol.asyncDispose]: async () => {
      forgetLearnMapCameras();
      await page.viewport(initial.width, initial.height);
    },
  };
}

const zoomPercent = () =>
  Math.round(
    new DOMMatrix(getComputedStyle(document.querySelector("[data-map-layer]")!).transform).a * 100,
  );

const mapTransform = () =>
  document.querySelector<HTMLElement>("[data-map-layer]")?.style.transform ?? "";

const mapPane = () => document.querySelector<HTMLElement>("[data-testid=learn-skill-tree-canvas]")!;

function zoomWithWheel(deltaY: number) {
  const pane = mapPane();
  const box = pane.getBoundingClientRect();
  pane.dispatchEvent(
    new WheelEvent("wheel", {
      ctrlKey: true,
      deltaY,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
      bubbles: true,
      cancelable: true,
    }),
  );
}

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

function graphPosition(slug: string) {
  const token = document.querySelector<HTMLElement>(`[data-map-node][data-id="${slug}"]`)!;
  const { e: x, f: y } = new DOMMatrix(token.style.transform);
  return { x, y };
}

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

describe("LearnSkillTreeCanvas", () => {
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

    for (const title of ["Why formulas break", "Compound growth sandbox"]) {
      const button = page.getByRole("button", { name: `${title}, Reading` });
      await expect.element(button).toHaveAttribute("data-status", "reading");
      await expect.element(button).toHaveAttribute("data-state", "none");
    }
    // Open reading prerequisites leave nothing unmet, yet the step itself stays locked.
    const gated = page.getByRole("button", { name: "Gated, Locked" });
    await expect.element(gated).toHaveAttribute("data-status", "locked");
    await expect.element(gated).toHaveAttribute("data-state", "locked");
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
    const before = mapTransform();
    token.dispatchEvent(new PointerEvent("pointerdown", at(0)));
    token.dispatchEvent(new PointerEvent("pointermove", at(40)));
    token.dispatchEvent(new PointerEvent("pointerup", at(40)));
    token.dispatchEvent(new MouseEvent("click", { ...at(40), detail: 1 }));
    await expect.poll(mapTransform).not.toBe(before);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it("opens on one click, and switches filters", async () => {
    const onSelectNode = vi.fn<(slug: string) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        graph
        onSelectNode={onSelectNode}
        onOpenNode={onOpenNode}
        onFilterChange={onFilterChange}
      />,
    );

    const viewport = page.getByRole("button", { name: /Viewport & Transforms/ });
    await userEvent.click(viewport);
    expect(onSelectNode).not.toHaveBeenCalled();
    expect(onOpenNode).toHaveBeenCalledWith("viewport");

    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    await userEvent.click(page.getByText("Filters", { exact: true }));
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
    await using _screen = await render(<Harness graph filter="mistakes" />);
    await expect
      .element(page.getByRole("button", { name: /Viewport & Transforms/ }))
      .toHaveAttribute("data-dimmed", "true");
    // The selection stays legible even when filtered out.
    await expect
      .element(
        page.getByRole("button", {
          name: "Bevel & Weighted Normals, Assisted · solo lap to master",
        }),
      )
      .not.toHaveAttribute("data-dimmed", "true");
  });

  it("fits and refocuses beside the inspector", async () => {
    await using _viewport = await widenViewport();
    const insetRight = 324;
    await using _screen = await render(
      <Harness graph tree={ROLE_TREE} selectedSlug="portfolio" insetRight={insetRight} />,
    );
    const toolbar = page.getByTestId("learn-map-footer");
    const zoom = toolbar.getByTestId("learn-skill-tree-zoom");
    const refocus = toolbar.getByRole("button", { name: "Refocus" });
    const viewportBox = page
      .getByTestId("learn-skill-tree-viewport")
      .element()
      .getBoundingClientRect();
    await userEvent.click(toolbar.getByRole("button", { name: "Fit" }));
    await vi.waitFor(() => {
      for (const card of document.querySelectorAll('[data-testid="learn-skill-node"]')) {
        const box = card.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(viewportBox.left);
        expect(box.right).toBeLessThanOrEqual(viewportBox.right - insetRight);
      }
    });
    await userEvent.click(toolbar.getByRole("button", { name: "Zoom out" }));
    expect(zoomPercent()).toBeLessThan(100);
    await userEvent.click(refocus);
    await expect.element(zoom).toHaveTextContent("100%");
    await expect
      .element(page.getByTestId("learn-skill-tree-canvas"))
      .toHaveAttribute("data-lod", "detail");
    const centerX = (viewportBox.left + viewportBox.right - insetRight) / 2;
    await vi.waitFor(() => {
      const box = cardOf("portfolio").getBoundingClientRect();
      expect(Math.abs(box.left + box.width / 2 - centerX)).toBeLessThanOrEqual(1);
      expect(box.bottom).toBeLessThanOrEqual(viewportBox.bottom);
      expect(box.top).toBeGreaterThanOrEqual(viewportBox.top);
    });
  });

  it("dims the Due and Mistakes filters while they would show nothing", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness graph />);
    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    await userEvent.click(page.getByText("Filters", { exact: true }));
    await expect
      .element(page.getByRole("button", { name: "Due 0" }))
      .toHaveAttribute("data-empty", "true");
    await expect
      .element(page.getByRole("button", { name: "Mistakes 2" }))
      .not.toHaveAttribute("data-empty");
  });

  it("opens a newly loaded course on its focused first view instead of the old pan and zoom", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness graph width={WIDE} tree={ROLE_TREE} />);
    // 100 until the map has measured its room.
    await expect.poll(zoomPercent).not.toBe(100);
    const first = zoomPercent();
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.poll(zoomPercent).toBeLessThan(first);
    await screen.rerender(
      <Harness graph width={WIDE} tree={{ ...ROLE_TREE, courseId: "another-course" }} />,
    );
    await expect.poll(zoomPercent).toBe(first);
  });

  it("zooms with the controls and fits the whole map with Fit or f", async () => {
    using _motion = reduceMotion();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness graph width={WIDE} tree={ROLE_TREE} />);
    const zoomOut = page.getByRole("button", { name: "Zoom out" });
    for (let step = 0; step < 3; step += 1) await userEvent.click(zoomOut);
    const zoomedOut = zoomPercent();
    await userEvent.click(page.getByRole("button", { name: "Fit" }));
    await expect.poll(zoomPercent).not.toBe(zoomedOut);
    const fitted = zoomPercent();
    expect(fitted).toBeLessThanOrEqual(100);
    for (const slug of ["basics", "modeling", "uv", "portfolio"]) {
      await expect.poll(() => tokenOnScreen(slug)).toBe(true);
    }

    for (let step = 0; step < 3; step += 1) await userEvent.click(zoomOut);
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("f");
    await expect.poll(zoomPercent).toBe(fitted);
    for (const slug of ["basics", "modeling", "uv", "portfolio"]) {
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
    await using screen = await render(<Harness graph width={WIDE} tree={ROLE_TREE} />);
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    const zoomed = zoomPercent();
    const transform = mapTransform();

    // Opening a step unmounts the map; coming back mounts it again.
    await screen.unmount();
    await using _back = await render(<Harness graph width={WIDE} tree={ROLE_TREE} />);
    await expect.poll(zoomPercent).toBe(zoomed);
    await expect.poll(mapTransform).toBe(transform);
  });

  it("offers the Core filter only when the course has side missions", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness graph onFilterChange={onFilterChange} />);
    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    await userEvent.click(page.getByText("Filters", { exact: true }));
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
    await screen.rerender(<Harness graph filter="mistakes" onFilterChange={onFilterChange} />);
    await expect.element(mistakes).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(mistakes);
    expect(onFilterChange).toHaveBeenLastCalledWith("all");

    await screen.rerender(<Harness graph tree={ROLE_TREE} onFilterChange={onFilterChange} />);
    const core = filters
      .getByRole("group", { name: "Map scope" })
      .getByRole("button", { name: "Core" });
    expect(top(all)).toBe(top(core));
    expect(top(due)).toBeGreaterThan(top(core));
    expect(top(due)).toBe(top(mistakes));
    await userEvent.click(due);
    expect(onFilterChange).toHaveBeenLastCalledWith("due");
    await screen.rerender(
      <Harness graph tree={ROLE_TREE} filter="due" onFilterChange={onFilterChange} />,
    );
    await expect.element(all).toHaveAttribute("aria-pressed", "false");
    await expect.element(due).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(due);
    expect(onFilterChange).toHaveBeenLastCalledWith("all");
    await userEvent.click(core);
    expect(onFilterChange).toHaveBeenCalledWith("core");
  });

  it("walks between modules with h j k l without creating custom paths", async () => {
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
    await userEvent.keyboard("j");
    expect(onSelectNode).toHaveBeenCalledTimes(1);
    expect(onSelectNode.mock.calls[0]?.[0]).not.toBe("basics");
    await userEvent.keyboard("r");
    expect(onRouteGoalChange).not.toHaveBeenCalled();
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
    await expect
      .element(page.getByRole("menuitem", { name: /^Show route/ }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("menuitem", { name: /^Center on step/ }));
    expect(onRouteGoalChange).not.toHaveBeenCalled();

    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.click(page.getByRole("menuitem", { name: /^Open node/ }));
    expect(onOpenNode).toHaveBeenLastCalledWith("bevel");

    const pane = document.querySelector("[data-testid=learn-skill-tree-canvas]")!;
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
      .element(page.getByRole("menuitem", { name: /^Open node/ }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("menuitem", { name: /^Find a step/ }));
    await expect.element(page.getByTestId("learn-skill-tree-find")).toHaveFocus();
  });

  it("keeps the selected Path action quiet and Graph free of a second open button", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness tree={ROLE_TREE} selectedSlug="modeling" />);
    const open = page.getByRole("button", { name: "Open Modeling" });
    await expect.element(open).not.toHaveClass(/(^|\s)bg-primary(\s|$)/);
    await screen.rerender(<Harness graph tree={ROLE_TREE} selectedSlug="modeling" />);
    await expect.element(open).not.toBeInTheDocument();
  });
  it("falls back to a kind from the role for courses authored before kinds", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug={null} />);
    await expect.element(page.getByRole("button", { name: /^Viewport Basics, / })).toBeVisible();
    expect(cardOf("basics").dataset.kind).toBe("article");
    expect(cardOf("modeling").dataset.kind).toBe("article");
    expect(cardOf("portfolio").dataset.kind).toBe("hands-on");
    expect(cardOf("basics").dataset.cluster).toBeUndefined();
    await expect.element(page.getByTestId("learn-skill-tree-clusters")).not.toBeInTheDocument();
  });

  it("keeps planned steps inspectable without opening them, and opens one that needs repair", async () => {
    const onOpenNode = vi.fn();
    const onSelectNode = vi.fn();
    const tree: LearnTreeSnapshot = {
      ...CLUSTER_TREE,
      nodes: CLUSTER_TREE.nodes.map((entry) => ({
        ...entry,
        readiness:
          entry.slug === "moves-quiz"
            ? "planned"
            : entry.slug === "ownership-map"
              ? "needs-repair"
              : "ready",
      })),
    };
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness
        tree={tree}
        selectedSlug="moves-quiz"
        onOpenNode={onOpenNode}
        onSelectNode={onSelectNode}
      />,
    );
    expect(document.querySelector('[data-testid="learn-map-group"]')).toBeNull();
    await expect
      .element(page.getByRole("button", { name: /Moves check-in, .*Planned/ }))
      .toBeVisible();
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).not.toHaveBeenCalled();
    await userEvent.keyboard("/");
    const list = page.getByRole("listbox", { name: "Course steps" });
    await expect
      .element(list.getByRole("option", { name: /Why ownership.*Needs repair/ }))
      .toBeVisible();
    await userEvent.click(list.getByRole("option", { name: /Moves check-in.*Planned/ }));
    expect(onSelectNode).toHaveBeenLastCalledWith("moves-quiz");
    expect(onOpenNode).not.toHaveBeenCalled();
    await expect.element(list).not.toBeInTheDocument();
  });

  it("dims the other clusters while a cluster chip is on, and clears it from the chip or All", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness graph tree={CLUSTER_TREE} selectedSlug={null} onFilterChange={onFilterChange} />,
    );
    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    await userEvent.click(page.getByText("Filters", { exact: true }));
    const chips = page.getByRole("group", { name: "Filter map by cluster" });
    const ownership = chips.getByRole("button", { name: "Ownership, 1 of 2 done" });
    const traits = chips.getByRole("button", {
      name: "Traits, 1 of 3 done, 0 mastered, 1 assisted",
    });
    await expect.element(ownership).toHaveAttribute("aria-pressed", "false");
    expect(cardOf("display-trait").dataset.cluster).toBe("traits");
    expect(
      [...document.querySelectorAll('[data-testid="learn-skill-node"] button')].filter((button) =>
        button.hasAttribute("data-dimmed"),
      ),
    ).toHaveLength(0);

    const dimmedSlugs = () =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="learn-skill-node"] button')]
        .filter((button) => button.hasAttribute("data-dimmed"))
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
        graph
        tree={{ ...CLUSTER_TREE, clusters: CLUSTER_TREE.clusters?.slice(0, 1) }}
        selectedSlug={null}
      />,
    );
    await expect.element(page.getByRole("button", { name: /^Implement Display, / })).toBeVisible();
    await expect.element(page.getByTestId("learn-skill-tree-clusters")).not.toBeInTheDocument();
    expect(cardOf("display-trait").dataset.cluster).toBeUndefined();
  });

  it("counts a cluster done in Filters once every core step is done", async () => {
    await using _viewport = await widenViewport();
    const done: LearnTreeSnapshot = {
      ...CLUSTER_TREE,
      nodes: CLUSTER_TREE.nodes.map((entry) =>
        entry.slug === "moves-quiz" ? { ...entry, status: "owned" } : entry,
      ),
    };
    await using _screen = await render(<Harness graph tree={done} selectedSlug={null} />);
    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    await userEvent.click(page.getByText("Filters", { exact: true }));
    await expect
      .element(page.getByRole("button", { name: "Ownership, 2 of 2 done" }))
      .toHaveTextContent("Ownership2/2");
  });

  it("keeps the selection's links clear and dims the rest only while a step is hovered", async () => {
    await using _viewport = await widenViewport();
    const tree = {
      ...ROLE_TREE,
      nodes: ROLE_TREE.nodes.map((step) =>
        step.slug === "tips" ? { ...step, mistakeCount: 1 } : step,
      ),
    };
    await using _screen = await render(<Harness graph tree={tree} selectedSlug="basics" />);
    const dimmedSlugs = () =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="learn-skill-node"] button')]
        .filter((button) => button.hasAttribute("data-dimmed"))
        .map((button) => button.dataset.slug)
        .sort();
    await expect.element(page.getByRole("button", { name: /^UV Unwrapping, / })).toBeVisible();
    expect(dimmedSlugs()).toEqual([]);
    expect(cardOf("modeling").dataset.neighbor).toBe("true");
    await userEvent.hover(page.getByRole("button", { name: /^UV Unwrapping, / }));
    // The selection stays legible while another step is hovered.
    await expect.poll(dimmedSlugs).toEqual(["tips"]);
    // The canvas paints one mark; pointing says every one in words.
    const tip = page.getByTestId("learn-lesson-tip");
    await expect.element(tip).toMatchTextContent(/^UV Unwrapping/);
    await userEvent.hover(page.getByRole("button", { name: /^Quick Tips, / }));
    await expect.element(tip).toMatchTextContent(/^Quick Tips.*1 mistake/);
    await userEvent.unhover(page.getByRole("button", { name: /^Quick Tips, / }));
    await expect.poll(dimmedSlugs).toEqual([]);
  });

  it("explores typed connections outside a route and returns to the guided path", async () => {
    await using _viewport = await widenViewport();
    const onSelectNode = vi.fn();
    const tree = {
      ...TREE,
      relationships: [{ from: "viewport", to: "boolean", kind: "uses" as const }],
    };
    await using screen = await render(
      <Harness
        graph
        tree={tree}
        selectedSlug="viewport"
        onSelectNode={onSelectNode}
        routeGoalSlug="bevel"
      />,
    );
    const surface = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(surface).toHaveAttribute("data-route-mode", "full");
    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    await userEvent.click(page.getByText(/^Connections/));
    await userEvent.click(page.getByRole("button", { name: /Uses.*Clean Boolean Cutouts/ }));
    expect(onSelectNode).toHaveBeenCalledWith("boolean");
    expect(cardOf("boolean").dataset.neighbor).toBe("true");
    await screen.rerender(
      <Harness
        tree={tree}
        selectedSlug="viewport"
        onSelectNode={onSelectNode}
        routeGoalSlug="bevel"
      />,
    );
    await expect.element(surface).toHaveAttribute("data-route-mode", "route");
    expect(document.querySelector('button[data-slug="boolean"]')).toBeNull();
  });
  it("draws the path links without arrowheads or side branches", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness tree={ROLE_TREE} selectedSlug="modeling" />);
    await expect.element(page.getByTestId("learn-skill-tree-canvas")).toBeVisible();
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="learn-skill-tree-canvas"] canvas',
    )!;
    const ctx = canvas.getContext("2d")!;
    await expect
      .poll(() =>
        ctx
          .getImageData(0, 0, canvas.width, canvas.height)
          .data.some((v, i) => i % 4 === 3 && v > 0),
      )
      .toBe(true);
    expect(document.querySelector('button[data-slug="tips"]')).toBeNull();
  });

  it("stacks the saved path in order and starts on the current step", async () => {
    await using _viewport = await widenViewport();
    const route = ["ownership-map", "traits-map", "display-trait", "inventory-cli"];
    await using _screen = await render(
      <Harness tree={CLUSTER_TREE} selectedSlug="display-trait" routeSlugs={route} />,
    );
    await expect.poll(zoomPercent).toBe(100);
    await expect.poll(() => tokenOnScreen("display-trait")).toBe(true);
    const boxes = route.map((slug) => cardOf(slug).getBoundingClientRect());
    expect(new Set(boxes.map((box) => box.left + box.width / 2)).size).toBe(1);
    for (const [index, box] of boxes.entries()) {
      if (index > 0) expect(box.top).toBeGreaterThan(boxes[index - 1]!.bottom);
    }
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
    (page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("ownership-map");
    expect(onRouteGoalChange).not.toHaveBeenCalled();
  });

  it("says when a filter has nothing to show", async () => {
    await using _viewport = await widenViewport();
    await using _screen = await render(<Harness graph filter="due" />);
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
    expect(labelShown("basics")).toBe(true);
    zoomWithWheel(300);

    await expect.element(canvas).toHaveAttribute("data-lod", "overview");
    // The capstone, the selection, and Up next keep their names; the rest go quiet.
    expect(
      ["basics", "modeling", "uv", "portfolio"].map((slug) => [slug, labelShown(slug)]),
    ).toEqual([
      ["basics", false],
      ["modeling", true],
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
    expect(cardOf("portfolio")).toBeNull();
    expect(cardOf("tips")).toBeNull();
    expect(document.querySelector('button[data-slug="tips"]')).toBeNull();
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
    // The element is visible before the first resize measurement frames the path.
    await vi.waitFor(() => expect(new DOMMatrix(mapTransform()).e).toBeGreaterThan(0));
    const framed = mapTransform();
    zoomWithWheel(80);
    await expect.poll(mapTransform).not.toBe(framed);

    const before = mapTransform();

    await screen.rerender(
      <Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} routeGoalSlug="uv" />,
    );

    await expect.poll(mapTransform).not.toBe(before);
    await screen.rerender(<Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} />);

    await expect.poll(mapTransform).toBe(before);

    // A followed saved route without a goal frames and returns the same way.
    await screen.rerender(
      <Harness
        width={WIDE}
        tree={ROLE_TREE}
        selectedSlug={null}
        routeSlugs={["basics", "modeling", "uv"]}
      />,
    );
    await expect.element(canvas).toHaveAttribute("data-route-mode", "route");
    await expect.poll(mapTransform).not.toBe(before);
    await screen.rerender(<Harness width={WIDE} tree={ROLE_TREE} selectedSlug={null} />);
    await expect.poll(mapTransform).toBe(before);
  });

  it("keeps every lesson's place and the learner's zoom when a new step arrives", async () => {
    await using _viewport = await widenViewport();
    using _motion = reduceMotion();
    await using screen = await render(<Harness graph tree={ROLE_TREE} selectedSlug={null} />);
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    const camera = mapTransform();
    const before = ROLE_TREE.nodes.map(({ slug }) => graphPosition(slug));
    const expanded = {
      ...ROLE_TREE,
      nodes: [...ROLE_TREE.nodes, node("texture", { prerequisites: ["uv"] })],
    };
    await screen.rerender(<Harness graph tree={expanded} selectedSlug={null} />);
    const settled = ROLE_TREE.nodes.map(({ slug }) => graphPosition(slug));
    expect(settled).toEqual(before);
    expect(mapTransform()).toBe(camera);

    const progressed = {
      ...expanded,
      nodes: expanded.nodes.map((step) =>
        step.slug === "modeling" ? { ...step, status: "owned" as const } : step,
      ),
    };
    await screen.rerender(<Harness graph tree={progressed} selectedSlug="modeling" />);
    expect(ROLE_TREE.nodes.map(({ slug }) => graphPosition(slug))).toEqual(settled);
    expect(cardOf("modeling").querySelector("button")?.dataset.status).toBe("owned");
  });

  it("keeps the map footer outside the scrolling controls in both views", async () => {
    await using _viewport = await widenViewport();
    await using screen = await render(<Harness />);
    const footer = page.getByTestId("learn-map-footer");
    const controls = page.getByTestId("learn-map-controls");
    await expect.element(footer.getByRole("button", { name: "Fit" })).toBeVisible();
    await screen.rerender(<Harness graph />);
    await userEvent.click(page.getByRole("button", { name: "Map tools" }));
    const filters = controls.getByText("Filters", { exact: true });
    await userEvent.click(filters);
    await userEvent.click(controls.getByText("Graph settings"));
    await expect.element(footer.getByRole("button", { name: "Refocus" })).toBeVisible();
    expect(footer.element().closest('[data-slot="scroll-area-viewport"]')).toBeNull();
    await userEvent.keyboard("{Escape}");
    const zoomed = zoomPercent();
    await userEvent.click(footer.getByRole("button", { name: "Zoom out" }));
    await expect.poll(zoomPercent).toBeLessThan(zoomed);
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
    await using screen = await render(<Harness graph tree={ROLE_TREE} selectedSlug="modeling" />);
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    const zoomed = zoomPercent();
    // Scrolls the map until the step is off screen, as a learner might before opening another.
    mapPane().dispatchEvent(
      new WheelEvent("wheel", { deltaY: 2000, bubbles: true, cancelable: true }),
    );
    await expect.poll(() => tokenOnScreen("modeling")).toBe(false);

    await screen.unmount();
    await using _back = await render(
      <Harness
        graph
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

it("keeps large graphs accessible while drawing distant tokens on canvas", async () => {
  await using _viewport = await widenViewport();
  const tree = {
    ...TREE,
    courseId: "big-map",
    nodes: Array.from({ length: 300 }, (_, i) =>
      node("lesson-" + i, {
        title: "Lesson " + i,
        kind: i % 2 ? "article" : "hands-on",
        prerequisites: i ? ["lesson-" + Math.floor((i - 1) / 2)] : [],
      }),
    ),
  };
  const opened = vi.fn();
  const selected = vi.fn();
  await using _screen = await render(
    <Harness graph tree={tree} selectedSlug={null} onOpenNode={opened} onSelectNode={selected} />,
  );
  const canvas = document.querySelector<HTMLCanvasElement>(
    '[data-testid="learn-skill-tree-canvas"] canvas',
  )!;
  await expect.poll(() => canvas.width).toBeGreaterThan(400);
  const before = new DOMMatrix(mapTransform());
  const point = { x: 310, y: 255 };
  const box = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      clientX: box.left + point.x,
      clientY: box.top + point.y,
      deltaY: -80,
    }),
  );
  await expect.poll(() => new DOMMatrix(mapTransform()).a).toBeGreaterThan(before.a);
  const after = new DOMMatrix(mapTransform());
  expect((point.x - after.e) / after.a).toBeCloseTo((point.x - before.e) / before.a, 1);
  expect((point.y - after.f) / after.d).toBeCloseTo((point.y - before.f) / before.d, 1);
  expect(document.querySelectorAll("[data-map-node]").length).toBeLessThan(10);
  const { nodes } = layoutLearnSkillTree(tree.nodes, null, { mode: "graph" });
  const visible = nodes
    .map(({ node, x, y, size }) => ({
      slug: node.slug,
      center: after.transformPoint({ x: x + size / 2, y: y + size / 2 }),
    }))
    .find(
      ({ center }) => center.x > 0 && center.x < box.width && center.y > 0 && center.y < box.height,
    )!;
  canvas.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      clientX: box.left + visible.center.x,
      clientY: box.top + visible.center.y,
    }),
  );
  expect(opened).toHaveBeenCalledWith(visible.slug);
  const last = () => document.querySelector<HTMLButtonElement>('button[data-slug="lesson-299"]')!;
  last().focus({ preventScroll: true });
  await expect
    .poll(() => last().closest("[data-map-node]") !== null && last() === document.activeElement)
    .toBe(true);
  await userEvent.keyboard("{Enter}");
  expect(opened).toHaveBeenCalledWith("lesson-299");
});

describe("LearnSkillTreeCanvas multi-course foundation", () => {
  it("keeps keyboard focus on its lesson when crossing from 64 to 65 lessons", async () => {
    await using _viewport = await widenViewport();
    const makeBigTree = (count: number): LearnTreeSnapshot => ({
      ...TREE,
      courseId: "threshold-64-65",
      nodes: Array.from({ length: count }, (_, i) =>
        node(`step-${i}`, {
          title: `Step ${i}`,
          prerequisites: i ? [`step-${Math.floor((i - 1) / 2)}`] : [],
        }),
      ),
    });

    await using screen = await render(<Harness graph tree={makeBigTree(64)} selectedSlug={null} />);
    const target = document.querySelector<HTMLButtonElement>('button[data-node-key="step-10"]')!;
    expect(target.closest("[data-map-node]")).not.toBeNull();
    target.focus({ preventScroll: true });
    expect(document.activeElement).toBe(target);

    await screen.rerender(<Harness graph tree={makeBigTree(65)} selectedSlug={null} />);
    await expect
      .poll(() => (document.activeElement as HTMLElement | null)?.dataset.nodeKey)
      .toBe("step-10");
  });

  it("separates cameras by computer and folder", async () => {
    await using _viewport = await widenViewport();
    using _motion = reduceMotion();
    await using screen = await render(
      <Harness
        environmentId={EnvironmentId.make("env-a")}
        graph
        width={WIDE}
        tree={{ ...CLUSTER_TREE, workspaceRoot: "/courses/rust-a" }}
        selectedSlug={null}
      />,
    );

    const first = zoomPercent();
    for (let step = 0; step < 12; step += 1) zoomWithWheel(200);
    await expect.poll(zoomPercent).toBe(12);
    // Same courseId in another folder starts fresh, not at 12%.
    await screen.rerender(
      <Harness
        environmentId={EnvironmentId.make("env-a")}
        graph
        width={WIDE}
        tree={{ ...CLUSTER_TREE, workspaceRoot: "/courses/rust-b" }}
        selectedSlug={null}
      />,
    );
    await expect.poll(zoomPercent).toBe(first);

    // Same folder and courseId on another computer also starts fresh.
    await screen.rerender(
      <Harness
        environmentId={EnvironmentId.make("env-b")}
        graph
        width={WIDE}
        tree={{ ...CLUSTER_TREE, workspaceRoot: "/courses/rust-a" }}
        selectedSlug={null}
      />,
    );
    await expect.poll(zoomPercent).toBe(first);
  });

  it("tells nothing about results in a shared picture until the learner says so", async () => {
    await using _viewport = await widenViewport();
    const passed: LearnTreeSnapshot = {
      ...CLUSTER_TREE,
      dueReviewSlugs: ["ownership-map"],
      nodes: CLUSTER_TREE.nodes.map((entry, index) => ({
        ...entry,
        status: index % 2 === 0 ? "owned" : "assisted",
        mistakeCount: 2,
        checkChangedSincePass: true,
        readiness: "needs-repair",
      })),
    };
    const untouched: LearnTreeSnapshot = {
      ...CLUSTER_TREE,
      nodes: CLUSTER_TREE.nodes.map((entry) => ({ ...entry, status: "locked" })),
    };
    const pictures = async (tree: LearnTreeSnapshot) => {
      await using _screen = await render(<Harness graph tree={tree} selectedSlug={null} />);
      await userEvent.click(page.getByTestId("learn-map-share"));
      const preview = page.getByTestId("learn-share-picture");
      const painted = async () => {
        await expect.element(preview).toHaveAttribute("aria-busy", "false");
        return (preview.element() as HTMLCanvasElement).toDataURL();
      };
      const closed = await painted();
      await userEvent.click(page.getByRole("switch", { name: "Show my progress" }));
      return { closed, open: await painted() };
    };
    const a = await pictures(passed);
    const b = await pictures(untouched);
    expect(a.closed === b.closed).toBe(true);
    expect(a.open === b.open).toBe(false);
  });

  describe("with connected courses", () => {
    const connected = (sourceId: string, title: string, count: number): LearnConnectedCourse => ({
      sourceId,
      title,
      source: "available",
      workspaceRoot: `/courses/${sourceId}`,
      picture: {
        title,
        clusters: [
          { id: "c1", title: "Basics", color: "blue" },
          { id: "c2", title: "Practice", color: "violet" },
        ],
        // The own course has a "viewport" and a "bevel" too.
        lessons: Array.from({ length: count }, (_, index) => ({
          slug: ["viewport", "bevel"][index] ?? `lesson-${index}`,
          title: `${title} Lesson ${index + 1}`,
          written: true,
          cluster: index % 2 === 0 ? "c1" : "c2",
          prerequisites: index === 0 ? [] : ["viewport"],
        })),
        relationships: [],
      },
      results: { viewport: "alone", bevel: "helped" },
      newer: false,
      isWriting: false,
    });

    function ConnectedMap(props: {
      readonly courses: ReadonlyArray<LearnConnectedCourse>;
      readonly shown: ReadonlyArray<string>;
      readonly onSelectNode?: (slug: string) => void;
      readonly onOpenNode?: (slug: string) => void;
      readonly onSelectConnected?: (selection: LearnConnectedLessonSelection | null) => void;
    }) {
      const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set(props.shown));
      const [selected, setSelected] = useState<LearnConnectedLessonSelection | null>(null);
      return (
        <Harness
          graph
          width={WIDE}
          connectedCourses={props.courses}
          openConnectedSourceIds={shown}
          onToggleConnectedCourse={(sourceId, open) =>
            setShown((before) => {
              const next = new Set(before);
              if (open) next.add(sourceId);
              else next.delete(sourceId);
              return next;
            })
          }
          selectedConnected={selected}
          onSelectConnected={(next) => {
            props.onSelectConnected?.(next);
            setSelected(next);
          }}
          onSelectNode={props.onSelectNode ?? (() => {})}
          onOpenNode={props.onOpenNode ?? (() => {})}
        />
      );
    }
    const lessonsOf = (sourceId: string) => [
      ...document.querySelectorAll<HTMLButtonElement>(
        `button[data-node-key][data-course="${sourceId}"]`,
      ),
    ];

    it("keeps two courses with the same lesson names apart for clicks, keys, search and hiding", async () => {
      forgetLearnMapCameras();
      forgetLearnConnectedSession();
      await using _viewport = await widenViewport();
      using _motion = reduceMotion();
      const onSelectNode = vi.fn();
      const onOpenNode = vi.fn();
      const onSelectConnected = vi.fn();
      await using _screen = await render(
        <ConnectedMap
          courses={[connected("src-js", "JavaScript", 2)]}
          shown={["src-js"]}
          onSelectNode={onSelectNode}
          onOpenNode={onOpenNode}
          onSelectConnected={onSelectConnected}
        />,
      );
      const [first] = lessonsOf("src-js");
      expect(first?.dataset.resultMark).toBe("alone");
      expect(first?.dataset.nodeKey).toBe(learnMapNodeKey("src-js", "viewport"));
      await userEvent.click(first!, { button: "right" });
      expect(onSelectConnected).toHaveBeenLastCalledWith({ sourceId: "src-js", slug: "viewport" });
      const viewport = page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement;
      for (const key of ["{ArrowRight}", "{ArrowDown}", "{ArrowLeft}", "{ArrowUp}"]) {
        viewport.focus();
        await userEvent.keyboard(key);
      }
      expect(onSelectConnected).toHaveBeenCalledWith({ sourceId: "src-js", slug: "bevel" });
      expect(onSelectNode).not.toHaveBeenCalled();

      await userEvent.click(page.getByRole("button", { name: "Map tools" }));
      // Hiding the lessons gives the keys back to the own course.
      await userEvent.click(
        page.getByTestId("learn-connected-courses-item").getByRole("button", {
          name: "JavaScript options",
        }),
      );
      await userEvent.click(page.getByRole("menuitem", { name: "Hide lessons" }));
      await expect.poll(() => lessonsOf("src-js")).toHaveLength(0);
      await userEvent.keyboard("{Escape}");
      viewport.focus();
      await userEvent.keyboard("{Enter}");
      expect(onOpenNode).toHaveBeenLastCalledWith("bevel");

      // Find reaches the hidden lessons, shows them and picks one with the keyboard alone.
      viewport.focus();
      await userEvent.keyboard("/");
      await userEvent.fill(page.getByTestId("learn-skill-tree-find"), "JavaScript Lesson 2");
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => lessonsOf("src-js")).toHaveLength(2);
      expect(onSelectConnected).toHaveBeenLastCalledWith({ sourceId: "src-js", slug: "bevel" });
      await userEvent.click(page.getByTestId("learn-map-return"));
      await expect.element(page.getByTestId("learn-map-return")).not.toBeInTheDocument();
    });

    it("keeps every course's menu in reach with three courses of 200 lessons", async () => {
      forgetLearnMapCameras();
      forgetLearnConnectedSession();
      await using _viewport = await widenViewport();
      using _motion = reduceMotion();
      const ids = ["src-a", "src-b", "src-c"];
      await using _screen = await render(
        <ConnectedMap courses={ids.map((id) => connected(id, `Course ${id}`, 200))} shown={ids} />,
      );
      await userEvent.click(page.getByRole("button", { name: "Fit" }));
      await expect.poll(zoomPercent).toBeGreaterThanOrEqual(12);
      await expect.poll(zoomPercent).toBeLessThan(100);
      await userEvent.click(page.getByRole("button", { name: "Map tools" }));
      const menus = (id: string) =>
        [...document.querySelectorAll(`[data-testid="learn-connected-course-menu-${id}"]`)].filter(
          (menu) => menu.checkVisibility({ visibilityProperty: true }),
        );
      for (const id of ids) {
        await expect
          .poll(() => menus(id).map((menu) => menu.getAttribute("data-place")))
          .toContain("list");
        // Its name on the map, or its pill at the edge.
        await expect.poll(() => menus(id)).toHaveLength(2);
      }
    });
  });
});
