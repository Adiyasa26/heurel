import {
  DEFAULT_LEARN_GRAPH_SETTINGS,
  layoutLearnSkillTree,
  learnMapNodeKey,
  type LearnConnectedLessonSelection,
  type LearnConnectedMapLayer,
} from "./learnSkillTree.logic";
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
  readonly onOpenDetails?: () => void;
  readonly tree?: LearnTreeSnapshot;
  readonly selectedSlug?: string | null;
  readonly connectedLayers?: ReadonlyArray<LearnConnectedMapLayer>;
  readonly connectedCourses?: ReadonlyArray<LearnConnectedCourse>;
  readonly openConnectedSourceIds?: ReadonlySet<string>;
  readonly onToggleConnectedCourse?: (sourceId: string, open: boolean) => void;
  readonly onGoToConnectedCourse?: (course: LearnConnectedCourse) => void;
  readonly selectedConnected?: LearnConnectedLessonSelection | null;
  readonly onSelectConnected?: (selection: LearnConnectedLessonSelection | null) => void;
  readonly onOpenConnected?: (selection: LearnConnectedLessonSelection) => void;
  readonly filter?: LearnSkillTreeFilter;
  readonly insetRight?: number;
  readonly detailsShown?: boolean;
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
        onOpenDetails={props.onOpenDetails}
        tree={props.tree ?? TREE}
        selectedSlug={props.selectedSlug === undefined ? "bevel" : props.selectedSlug}
        connectedLayers={props.connectedLayers}
        connectedCourses={props.connectedCourses}
        openConnectedSourceIds={props.openConnectedSourceIds}
        onToggleConnectedCourse={props.onToggleConnectedCourse}
        onGoToConnectedCourse={props.onGoToConnectedCourse}
        selectedConnected={props.selectedConnected}
        onSelectConnected={props.onSelectConnected}
        onOpenConnected={props.onOpenConnected}
        filter={props.filter ?? "all"}
        insetRight={props.insetRight ?? 0}
        detailsShown={props.detailsShown ?? false}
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

function dropOnto(from: string, to: string) {
  const token = cardOf(from).querySelector("button")!;
  const start = token.getBoundingClientRect();
  const end = cardOf(to).querySelector("button")!.getBoundingClientRect();
  const pointer = (type: string, box: DOMRect) =>
    token.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      }),
    );
  pointer("pointerdown", start);
  pointer("pointermove", end);
  pointer("pointerup", end);
}

function expectClearGraph(tree: LearnTreeSnapshot) {
  const boxes = tree.nodes.map(({ slug }) => {
    const card = cardOf(slug);
    const token = card.querySelector("button")!.getBoundingClientRect();
    const label = card.querySelector("[data-testid=learn-node-label]")!.getBoundingClientRect();
    return {
      slug,
      left: Math.min(token.left, label.left),
      right: Math.max(token.right, label.right),
      top: token.top,
      bottom: label.bottom,
    };
  });
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      expect(
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        `${a.slug} overlaps ${b.slug}`,
      ).toBe(true);
    }
  }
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
    await using _screen = await render(<Harness graph tree={tree} />);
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
    await using _screen = await render(<Harness graph tree={tree} selectedSlug="viewport" />);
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
    expect(cardOf("gated").querySelector("svg[data-shape]")).not.toBeNull();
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
    const before = mapTransform();
    token.dispatchEvent(new PointerEvent("pointerdown", at(0)));
    token.dispatchEvent(new PointerEvent("pointermove", at(40)));
    token.dispatchEvent(new PointerEvent("pointerup", at(40)));
    token.dispatchEvent(new MouseEvent("click", { ...at(40), detail: 1 }));
    expect(mapTransform()).not.toBe(before);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it("selects on click, opens on double click, and switches filters", async () => {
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
    expect(onSelectNode).toHaveBeenCalledWith("viewport");
    await userEvent.dblClick(viewport);
    expect(onOpenNode).toHaveBeenCalledWith("viewport");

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
    await using screen = await render(<Harness graph width={WIDE} />);
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(page.getByText("90%")).toBeVisible();
    await screen.rerender(
      <Harness graph width={WIDE} tree={{ ...TREE, courseId: "another-course" }} />,
    );
    await expect.element(page.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("100%");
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

  it("keeps Open clear of the badges on a selected locked module", async () => {
    const onRouteGoalChange = vi.fn<(slug: string | null) => void>();
    const onOpenNode = vi.fn<(slug: string) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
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
    await expect
      .element(page.getByRole("button", { name: /^Build route/ }))
      .not.toBeInTheDocument();
    const openButton = page.getByRole("button", { name: "Open UV Unwrapping" });
    const stack = cardOf("uv").querySelector('[data-testid="learn-node-status-stack"]')!;
    expectOverlappingStatuses(stack);
    expect(stack.getBoundingClientRect().right).toBeLessThan(
      openButton.element().getBoundingClientRect().left,
    );
    expect((openButton.element() as HTMLElement).parentElement?.className).toContain(
      "bg-background",
    );
    await userEvent.click(openButton);
    expect(onOpenNode).toHaveBeenLastCalledWith("uv");
    expect(onRouteGoalChange).not.toHaveBeenCalled();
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
    const list = page.getByRole("navigation", { name: "Course steps" });
    await expect
      .element(list.getByRole("button", { name: /Why ownership.*Needs repair.*Mastered/ }))
      .toBeVisible();
    await userEvent.click(list.getByRole("button", { name: /Moves check-in.*Planned/ }));
    expect(onSelectNode).toHaveBeenLastCalledWith("moves-quiz");
    expect(onOpenNode).not.toHaveBeenCalled();
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(page.getByTestId("learn-skill-tree-viewport")).toHaveFocus();
    await userEvent.keyboard("/");
    await userEvent.click(list.getByRole("button", { name: /Why ownership.*Needs repair/ }));
    expect(onOpenNode).toHaveBeenLastCalledWith("ownership-map");
  });

  it("dims the other clusters while a cluster chip is on, and clears it from the chip or All", async () => {
    const onFilterChange = vi.fn<(filter: LearnSkillTreeFilter) => void>();
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Harness graph tree={CLUSTER_TREE} selectedSlug={null} onFilterChange={onFilterChange} />,
    );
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

  it("draws document tiles and hexagons along the path, a size up for landmarks and the capstone, filled when done and hollow to do", async () => {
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
    expect(button("ownership-map").querySelector('svg[data-shape="document"] rect')).not.toBeNull();
    for (const slug of ["moves-quiz", "display-trait"]) {
      expect(button(slug).querySelector('svg[data-shape="memory"] polygon')).not.toBeNull();
    }
    expect(button("ownership-map").dataset.done).toBe("true");
    expect(button("ownership-map").querySelector(".bg-amber-500\\/15")).not.toBeNull();
    expect(button("traits-map").querySelector(".from-violet-500\\/22")).not.toBeNull();
    expect(button("traits-map").textContent).toBe("1/2");
    expect(button("moves-quiz").dataset.done).toBeUndefined();
    expect(button("display-trait").querySelector(".lucide-lock")).not.toBeNull();
    // The author's icon, or the kind's.
    expect(button("display-trait").querySelector(".lucide-flame")).not.toBeNull();
    expect(button("traits-map").querySelector(".lucide-code")).not.toBeNull();
    expect(document.querySelector('[data-testid="learn-cluster-hull"]')).toBeNull();
    // Labels carry the title alone; the filters and the tooltip name the cluster.
    const labelOf = (slug: string) =>
      cardOf(slug).querySelector('[data-testid="learn-node-label"]')!.textContent;
    expect(labelOf("ownership-map")).toBe("Why ownership");
    expect(labelOf("moves-quiz")).toBe("Moves check-in");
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
    const tips = cardOf("tips");
    const button = tips.querySelector("button")!;
    const label = tips.querySelector('[data-testid="learn-node-label"]')!;
    const badge = tips.querySelector('[data-testid="learn-node-mistakes"]')!;
    const mask = button.querySelector("[data-shape] g:first-child")!;
    expect(button).toHaveAttribute("data-dimmed", "true");
    for (const layer of [button, mask, label, label.firstElementChild!, badge]) {
      expect(getComputedStyle(layer).opacity).toBe("1");
    }
    for (const paper of ["rgb(255, 255, 255)", "rgb(24, 24, 27)"]) {
      tips.style.setProperty("--background", paper);
      expect(getComputedStyle(mask).fill).toBe(paper);
      expect(getComputedStyle(mask).stroke).toBe(paper);
      expect(getComputedStyle(label.firstElementChild!).backgroundColor).toBe(paper);
      expect(getComputedStyle(badge).backgroundColor).toBe(paper);
    }
    tips.style.removeProperty("--background");
    await expect.poll(() => getComputedStyle(badge.firstElementChild!).opacity).toBe("0.35");
    await userEvent.unhover(page.getByRole("button", { name: /^UV Unwrapping, / }));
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
    expect(
      cardOf("ownership-map")
        .querySelector("svg[data-shape]")!
        .classList.contains("stroke-primary"),
    ).toBe(true);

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

  it("shows a selected analogy at cue zoom and clears it with Fresh", async () => {
    await using _viewport = await widenViewport();
    const tree = {
      ...TREE,
      nodes: [node("bevel", { analogies: { python: "Like a Python slice" } })],
    };
    await using _screen = await render(<Harness graph tree={tree} />);
    await userEvent.click(page.getByText("Filters", { exact: true }));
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
    zoomWithWheel(300);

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
    zoomWithWheel(80);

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

  it("pins a dropped graph token and pushes its neighbor clear without moving the camera", async () => {
    await using _viewport = await widenViewport();
    using _motion = reduceMotion();
    await using _screen = await render(<Harness graph />);
    await userEvent.click(page.getByText("Graph settings"));
    const reset = page.getByRole("button", { name: "Reset graph settings" });
    await expect.element(reset).not.toBeInTheDocument();
    const target = graphPosition("bevel");
    const camera = mapTransform();
    dropOnto("viewport", "bevel");
    await expect.element(reset).toBeVisible();
    const dropped = graphPosition("viewport");
    expect(dropped.x).toBeCloseTo(target.x, 2);
    expect(dropped.y).toBeCloseTo(target.y, 2);
    expect(graphPosition("bevel")).not.toEqual(target);
    expectClearGraph(TREE);
    expect(mapTransform()).toBe(camera);
  });

  it("keeps nearby graph positions and the learner's zoom when a new step arrives", async () => {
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
    expectClearGraph(expanded);
    const settled = ROLE_TREE.nodes.map(({ slug }) => graphPosition(slug));
    const distances = settled.map(({ x, y }, index) =>
      Math.hypot(x - before[index]!.x, y - before[index]!.y),
    );
    const median = distances.toSorted((a, b) => a - b)[Math.floor(distances.length / 2)];
    expect(median).toBeLessThan(20);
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

  it("clears scaled tokens around a pin and restores the cold graph on reset", async () => {
    await using _viewport = await widenViewport();
    using _motion = reduceMotion();
    await using _screen = await render(<Harness graph />);
    await userEvent.click(page.getByText("Graph settings"));
    const original = TREE.nodes.map(({ slug }) => graphPosition(slug));
    const reset = page.getByRole("button", { name: "Reset graph settings" });
    const size = page.getByRole("slider", { name: "Node size" });
    (size.element() as HTMLElement).focus();
    await userEvent.keyboard("{End}");
    await expect.element(size).toHaveValue("1.25");
    await expect.element(reset).toBeVisible();
    expectClearGraph(TREE);
    await userEvent.keyboard("{ArrowLeft>5/}");
    await expect.element(size).toHaveValue("1");
    await expect.element(reset).not.toBeInTheDocument();
    expect(TREE.nodes.map(({ slug }) => graphPosition(slug))).toEqual(original);

    dropOnto("viewport", "bevel");
    await expect.element(reset).toBeVisible();
    const pin = graphPosition("viewport");
    const neighbor = graphPosition("bevel");
    (size.element() as HTMLElement).focus();
    await userEvent.keyboard("{End}");
    await expect.element(size).toHaveValue("1.25");
    expect(graphPosition("viewport")).toEqual(pin);
    expect(graphPosition("bevel")).not.toEqual(neighbor);
    expectClearGraph(TREE);
    await userEvent.keyboard("{ArrowLeft>5/}");
    await expect.element(size).toHaveValue("1");
    await expect.element(reset).toBeVisible();
    await userEvent.click(reset);
    await expect.element(reset).not.toBeInTheDocument();
    expect(TREE.nodes.map(({ slug }) => graphPosition(slug))).toEqual(original);
  });

  it("keeps the course's graph settings across a remount and relayouts once a slider is released", async () => {
    await using _viewport = await widenViewport();
    const openGraphSettings = async () => {
      await userEvent.click(page.getByText("Graph settings"));
    };
    await using screen = await render(<Harness graph tree={ROLE_TREE} selectedSlug={null} />);
    await openGraphSettings();
    const spacing = page.getByRole("slider", { name: "Spacing" });
    await expect.element(spacing).toHaveValue("1");
    const before = new Map(ROLE_TREE.nodes.map(({ slug }) => [slug, graphPosition(slug)]));
    (spacing.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight>}");
    await expect.element(spacing).toHaveValue("1.05");
    expect(graphPosition("modeling")).toEqual(before.get("modeling"));
    await userEvent.keyboard("{/ArrowRight}");
    // The first changed transform can be an intermediate spring frame.
    const target = layoutLearnSkillTree(ROLE_TREE.nodes, null, {
      mode: "graph",
      graphSettings: { ...DEFAULT_LEARN_GRAPH_SETTINGS, spacing: 1.05 },
    }).nodes.find(({ node }) => node.slug === "modeling")!;
    const expectSettled = () => {
      const position = graphPosition("modeling");
      expect(position.x).toBeCloseTo(target.x, 2);
      expect(position.y).toBeCloseTo(target.y, 2);
    };
    await vi.waitFor(expectSettled);
    expect(graphPosition("modeling")).not.toEqual(before.get("modeling"));

    // Opening a step unmounts the map; the camera kept for it matches the layout it comes back to.
    await screen.unmount();
    await using _again = await render(<Harness graph tree={ROLE_TREE} selectedSlug={null} />);
    await openGraphSettings();
    await expect.element(page.getByRole("slider", { name: "Spacing" })).toHaveValue("1.05");
    expectSettled();
  });

  it("keeps the map footer outside the scrolling controls in both views", async () => {
    await using _viewport = await widenViewport();
    const onOpenDetails = vi.fn();
    await using screen = await render(<Harness onOpenDetails={onOpenDetails} />);
    const controls = page.getByTestId("learn-map-controls");
    const footer = page.getByTestId("learn-map-footer");
    const open = controls.getByRole("button", { name: "Open details" });
    await expect.element(controls.getByText("Filters")).not.toBeInTheDocument();
    await expect.element(footer.getByRole("button", { name: "Fit" })).toBeVisible();
    await userEvent.click(open);
    expect(onOpenDetails).toHaveBeenCalledOnce();

    await screen.rerender(<Harness graph onOpenDetails={onOpenDetails} />);
    const filters = controls.getByText("Filters", { exact: true });
    expect(open.getByText("Open details").element().getBoundingClientRect().left).toBe(
      filters.element().getBoundingClientRect().left,
    );
    await userEvent.click(filters);
    await userEvent.click(controls.getByText("Graph settings"));
    await expect.element(footer.getByRole("button", { name: "Refocus" })).toBeVisible();
    expect(footer.element().closest('[data-slot="scroll-area-viewport"]')).toBeNull();
    await userEvent.click(footer.getByRole("button", { name: "Zoom out" }));
    await expect.element(footer.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("90%");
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
  const after = new DOMMatrix(mapTransform());
  expect(after.a).toBeGreaterThan(before.a);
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
  expect(selected).toHaveBeenCalledWith(visible.slug);
  const last = () => document.querySelector<HTMLButtonElement>('button[data-slug="lesson-299"]')!;
  last().focus({ preventScroll: true });
  await expect
    .poll(() => last().closest("[data-map-node]") !== null && last() === document.activeElement)
    .toBe(true);
  await userEvent.keyboard("{Enter}");
  expect(opened).toHaveBeenCalledWith("lesson-299");
});

describe("LearnSkillTreeCanvas multi-course foundation", () => {
  it("keeps two courses with identical slugs separate for clicks, marks, dragging, and keyboard", async () => {
    await using _viewport = await widenViewport();
    const onSelectNode = vi.fn();
    const onSelectConnected = vi.fn();
    const onOpenConnected = vi.fn();
    const connectedLayer: LearnConnectedMapLayer = {
      sourceId: "src-js",
      title: "JavaScript",
      nodes: [
        {
          slug: "viewport",
          title: "JS Viewport",
          x: -260,
          y: 40,
          size: 44,
          labelWidth: 112,
          labelHeight: 32,
          written: true,
          result: "unknown",
        },
        {
          slug: "bevel",
          title: "JS Bevel",
          x: -120,
          y: 40,
          size: 44,
          labelWidth: 112,
          labelHeight: 32,
          written: true,
          result: "helped",
        },
      ],
      edges: [
        {
          id: "cross-1",
          fromKey: learnMapNodeKey("src-js", "viewport"),
          toKey: learnMapNodeKey(null, "viewport"),
          points: [
            { x: -238, y: 62 },
            { x: 0, y: 62 },
          ],
          path: "M-238,62L0,62",
          crossCourse: true,
        },
      ],
    };

    await using screen = await render(
      <Harness
        graph
        tree={TREE}
        selectedSlug="bevel"
        connectedLayers={[connectedLayer]}
        selectedConnected={null}
        onSelectNode={onSelectNode}
        onSelectConnected={onSelectConnected}
        onOpenConnected={onOpenConnected}
      />,
    );

    const ownViewport = document.querySelector<HTMLButtonElement>(
      'button[data-node-key="viewport"]',
    )!;
    const connectedViewportKey = learnMapNodeKey("src-js", "viewport");
    const connectedViewport = document.querySelector<HTMLButtonElement>(
      `button[data-node-key="${connectedViewportKey}"]`,
    )!;
    expect(ownViewport).not.toBeNull();
    expect(connectedViewport).not.toBeNull();
    expect(connectedViewport.dataset.resultMark).toBe("unknown");
    expect(
      connectedViewport.querySelector('[data-testid="learn-node-result-unknown"]'),
    ).not.toBeNull();

    // Clicking the connected lesson selects only the connected lesson, never own onSelectNode.
    await userEvent.click(connectedViewport);
    expect(onSelectConnected).toHaveBeenLastCalledWith({ sourceId: "src-js", slug: "viewport" });
    expect(onSelectNode).not.toHaveBeenCalled();

    // Dragging a connected lesson pans the map instead of moving the connected node or own nodes.
    const ownBefore = graphPosition("viewport");
    const connectedNodeEl = document.querySelector<HTMLElement>(
      `[data-map-node][data-id="${connectedViewportKey}"]`,
    )!;
    const connectedBefore = connectedNodeEl.style.transform;
    const box = connectedViewport.getBoundingClientRect();
    const pointer = (type: string, dx: number) =>
      connectedViewport.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: box.left + box.width / 2 + dx,
          clientY: box.top + box.height / 2,
        }),
      );
    pointer("pointerdown", 0);
    pointer("pointermove", 50);
    pointer("pointerup", 50);
    expect(connectedNodeEl.style.transform).toBe(connectedBefore);
    expect(graphPosition("viewport")).toEqual(ownBefore);

    // Arrow navigation inside the connected course stays on the connected course's keys.
    await screen.rerender(
      <Harness
        graph
        tree={TREE}
        selectedSlug="bevel"
        connectedLayers={[connectedLayer]}
        selectedConnected={{ sourceId: "src-js", slug: "viewport" }}
        onSelectNode={onSelectNode}
        onSelectConnected={onSelectConnected}
        onOpenConnected={onOpenConnected}
      />,
    );
    connectedViewport.focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowRight}");
    expect(onSelectConnected).toHaveBeenLastCalledWith({ sourceId: "src-js", slug: "bevel" });
    expect(onSelectNode).not.toHaveBeenCalled();

    // Hovering a connected lesson and then collapsing its layer must clear hover so own lessons are not dimmed now or when re-expanded.
    await userEvent.hover(connectedViewport);
    await expect
      .poll(() =>
        document.querySelector('button[data-node-key="boolean"]')?.hasAttribute("data-dimmed"),
      )
      .toBe(true);
    const onOpenNode = vi.fn();
    await screen.rerender(
      <Harness
        graph
        tree={TREE}
        selectedSlug="bevel"
        connectedLayers={[]}
        selectedConnected={{ sourceId: "src-js", slug: "viewport" }}
        onSelectNode={onSelectNode}
        onOpenNode={onOpenNode}
        onSelectConnected={onSelectConnected}
        onOpenConnected={onOpenConnected}
      />,
    );
    expect(
      document.querySelector('button[data-node-key="boolean"]')?.hasAttribute("data-dimmed"),
    ).toBe(false);
    // With the connected layer unmounted, own selection is active again and keyboard Enter/arrows operate on own lessons without leaking connected keys.
    expect(
      document.querySelector('button[data-node-key="bevel"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    const viewportEl = page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement;
    viewportEl.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.click(page.getByRole("menuitem", { name: /^Open node/ }));
    expect(onOpenNode).toHaveBeenLastCalledWith("bevel");
    expect(onSelectNode).not.toHaveBeenCalled();
    onOpenNode.mockClear();
    viewportEl.focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("bevel");
    expect(onOpenConnected).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowUp}");
    expect(onSelectNode).toHaveBeenCalled();
    expect(onSelectNode.mock.calls.every(([slug]) => !String(slug).startsWith("connected:"))).toBe(
      true,
    );

    // Re-expanding the connected layer with the pointer elsewhere must not phantom-dim own lessons.
    await userEvent.unhover(viewportEl);
    await screen.rerender(
      <Harness
        graph
        tree={TREE}
        selectedSlug="bevel"
        connectedLayers={[connectedLayer]}
        selectedConnected={null}
        onSelectNode={onSelectNode}
        onOpenNode={onOpenNode}
        onSelectConnected={onSelectConnected}
        onOpenConnected={onOpenConnected}
      />,
    );
    expect(
      document.querySelector('button[data-node-key="boolean"]')?.hasAttribute("data-dimmed"),
    ).toBe(false);

    // Switching to Path ignores any stale selectedConnected for Enter and arrow keys.
    onOpenNode.mockClear();
    await screen.rerender(
      <Harness
        tree={TREE}
        selectedSlug="bevel"
        connectedLayers={[connectedLayer]}
        selectedConnected={{ sourceId: "src-js", slug: "viewport" }}
        onSelectNode={onSelectNode}
        onOpenNode={onOpenNode}
        onSelectConnected={onSelectConnected}
        onOpenConnected={onOpenConnected}
      />,
    );
    viewportEl.focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenLastCalledWith("bevel");
    expect(onOpenConnected).not.toHaveBeenCalled();
  });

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

  it("keeps landmark names at least 12px tall at 12% zoom and separates cameras by computer and folder", async () => {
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

    // Zoom all the way down to 12%.
    for (let step = 0; step < 12; step += 1) zoomWithWheel(200);
    await expect.poll(zoomPercent).toBe(12);
    const landmarkLabel = cardOf("ownership-map").querySelector<HTMLElement>(
      '[data-testid="learn-node-label"]',
    )!;
    expect(landmarkLabel.getBoundingClientRect().height).toBeGreaterThanOrEqual(12);

    // Same courseId in another folder starts fresh (100%), not at 12%.
    await screen.rerender(
      <Harness
        environmentId={EnvironmentId.make("env-a")}
        graph
        width={WIDE}
        tree={{ ...CLUSTER_TREE, workspaceRoot: "/courses/rust-b" }}
        selectedSlug={null}
      />,
    );
    await expect.poll(zoomPercent).toBe(100);

    // Same folder and courseId on another computer also starts fresh (100%).
    await screen.rerender(
      <Harness
        environmentId={EnvironmentId.make("env-b")}
        graph
        width={WIDE}
        tree={{ ...CLUSTER_TREE, workspaceRoot: "/courses/rust-a" }}
        selectedSlug={null}
      />,
    );
    await expect.poll(zoomPercent).toBe(100);
  });

  it("renders Map A big nodes, open frames, closed-course search, Escape, and 3x200 connected courses above 64 lessons", async () => {
    forgetLearnMapCameras();
    forgetLearnConnectedSession();
    await using _viewport = await widenViewport();

    const makeConnected = (
      sourceId: string,
      title: string,
      count: number,
      codes: Record<number, string> = {},
    ): LearnConnectedCourse => ({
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
        lessons: Array.from({ length: count }, (_, idx) => ({
          slug: `lesson-${idx}`,
          title: `${title} Lesson ${idx + 1}`,
          written: true,
          ...(codes[idx] ? { code: codes[idx] } : {}),
          cluster: idx % 2 === 0 ? "c1" : "c2",
          prerequisites: idx > 0 ? [`lesson-${Math.floor((idx - 1) / 2)}`] : [],
        })),
        relationships: [],
      },
      results: Object.fromEntries(
        Array.from({ length: count }, (_, idx) => [
          `lesson-${idx}`,
          idx === 0 ? "alone" : idx === 1 ? "helped" : "none",
        ]),
      ),
      newer: false,
      isWriting: false,
    });

    const jsCourse = makeConnected("src-js", "JavaScript", 4, { 0: "aaaaaaaa" });
    const ownTree: LearnTreeSnapshot = {
      ...TREE,
      nodes: TREE.nodes.map((entry) =>
        entry.slug === "bevel" ? { ...entry, buildsOn: ["aaaaaaaa"] } : entry,
      ),
    };

    const onSelectConnected = vi.fn();
    const onGoToConnectedCourse = vi.fn();
    function InteractiveMap({
      courses,
      initialOpen = [],
    }: {
      readonly courses: ReadonlyArray<LearnConnectedCourse>;
      readonly initialOpen?: ReadonlyArray<string>;
    }) {
      const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(initialOpen));
      const [selectedConn, setSelectedConn] = useState<LearnConnectedLessonSelection | null>(null);
      return (
        <Harness
          graph
          width={WIDE}
          tree={ownTree}
          selectedSlug="bevel"
          connectedCourses={courses}
          openConnectedSourceIds={openIds}
          onToggleConnectedCourse={(sourceId, open) => {
            setOpenIds((prev) => {
              const next = new Set(prev);
              if (open) next.add(sourceId);
              else next.delete(sourceId);
              return next;
            });
          }}
          onGoToConnectedCourse={onGoToConnectedCourse}
          selectedConnected={selectedConn}
          onSelectConnected={(next) => {
            onSelectConnected(next);
            setSelectedConn(next);
          }}
        />
      );
    }

    await using screen = await render(<InteractiveMap courses={[jsCourse]} />);

    // Closed big node: one button for the card ("Show JavaScript lessons"), sibling menu button outside it (not nested).
    const card = document.querySelector<HTMLElement>(
      '[data-testid="learn-connected-course-card"][data-source-id="src-js"]',
    )!;
    expect(card).not.toBeNull();
    expect(card.getAttribute("aria-label")).toBe("JavaScript, connected course");
    const bigButton = card.querySelector<HTMLButtonElement>(
      'button[data-connected-course-button="src-js"]',
    )!;
    const menuButton = card.querySelector<HTMLButtonElement>(
      '[data-testid="learn-connected-course-menu-src-js"]',
    )!;
    expect(bigButton).not.toBeNull();
    expect(bigButton.getAttribute("aria-label")).toBe("Show JavaScript lessons");
    expect(menuButton).not.toBeNull();
    expect(bigButton.contains(menuButton)).toBe(false);
    expect(card.textContent).toContain("2 chapters");
    expect(card.textContent).toContain("1 of 4 passed alone");
    expect(card.textContent).toContain("Show lessons");

    // Pressing Enter on the focused closed big node opens JavaScript instead of being hijacked by the map.
    bigButton.focus();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByTestId("learn-connected-course-frame-header"))
      .toBeInTheDocument();
    // Roving tabIndex: only one own lesson and one connected lesson are Tab stops.
    const ownTabStops = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button[data-node-key]:not([data-course])"),
    ).filter((btn) => btn.tabIndex === 0);
    const connectedTabStops = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button[data-node-key][data-course="src-js"]'),
    ).filter((btn) => btn.tabIndex === 0);
    expect(ownTabStops).toHaveLength(1);
    expect(connectedTabStops).toHaveLength(1);

    // Close again with Escape from Hide lessons so we can test closed-course search.
    const hideBtn = document.querySelector<HTMLButtonElement>(
      'button[data-connected-course-hide="src-js"]',
    )!;
    hideBtn.focus();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("button", { name: "Show JavaScript lessons" }))
      .toBeInTheDocument();

    // Fixed "Course steps" screen-reader list exists even when search is NOT focused.
    const srSteps = page.getByRole("navigation", { name: "Course steps" });
    await expect.element(srSteps).toBeInTheDocument();
    expect(srSteps.element().textContent).toContain("JavaScript, connected course");

    // Search finds a lesson inside the CLOSED connected course with its course name, and opens it.
    const viewportEl = page.getByTestId("learn-skill-tree-viewport").element() as HTMLElement;
    viewportEl.focus();
    await userEvent.keyboard("/");
    const searchInput = page.getByTestId("learn-skill-tree-find");
    await userEvent.fill(searchInput, "JavaScript Lesson 2");
    await userEvent.click(page.getByRole("button", { name: /JavaScript.*JavaScript Lesson 2/ }));
    await expect
      .element(page.getByTestId("learn-connected-course-frame-header"))
      .toBeInTheDocument();
    expect(onSelectConnected).toHaveBeenLastCalledWith({
      sourceId: "src-js",
      slug: "lesson-1",
    });

    // Escape closes the connected lesson selection first, then closes the connected course and returns focus to its big node.
    viewportEl.focus();
    await userEvent.keyboard("{Escape}");
    expect(onSelectConnected).toHaveBeenLastCalledWith(null);
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("button", { name: "Show JavaScript lessons" }))
      .toBeInTheDocument();
    await expect
      .poll(() => document.activeElement?.getAttribute("data-connected-course-button"))
      .toBe("src-js");

    // Three connected courses of 200 lessons each (600 connected lessons, > 64 canvas mode):
    // open frame headings (Hide lessons) and menus stay real buttons, Fit frames all, Refocus returns to own course.
    const threeBig = [
      makeConnected("src-a", "Course Alpha", 200),
      makeConnected("src-b", "Course Beta", 200),
      makeConnected("src-c", "Course Gamma", 200),
    ];
    await screen.rerender(
      <InteractiveMap
        key="three-big"
        courses={threeBig}
        initialOpen={["src-a", "src-b", "src-c"]}
      />,
    );
    await expect
      .poll(
        () =>
          document.querySelectorAll('[data-testid="learn-connected-course-frame-header"]').length,
      )
      .toBe(3);
    expect(document.querySelector('button[data-connected-course-hide="src-b"]')).not.toBeNull();
    expect(
      document.querySelector('[data-testid="learn-connected-course-menu-src-b"]'),
    ).not.toBeNull();

    // Fit frames everything open (zooming down smoothly, >= 12%) so all three frames are in view.
    await userEvent.click(page.getByRole("button", { name: "Fit" }));
    await expect.poll(zoomPercent).toBeGreaterThanOrEqual(12);
    await expect.poll(zoomPercent).toBeLessThan(100);

    // Closing the middle course keeps all remaining frames interactive.
    document
      .querySelector<HTMLButtonElement>('button[data-connected-course-hide="src-b"]')!
      .click();
    await expect
      .poll(
        () =>
          document.querySelectorAll('[data-testid="learn-connected-course-frame-header"]').length,
      )
      .toBe(2);
    expect(
      document.querySelector('[data-testid="learn-connected-course-card"][data-source-id="src-b"]'),
    ).not.toBeNull();

    // Refocus returns to the own course at 100%.
    await userEvent.click(page.getByRole("button", { name: "Refocus" }));
    await expect.poll(zoomPercent).toBe(100);
  });
});
