import type { LearnVisualPrimitiveSpec } from "@heurel/contracts/learn";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LearnVisualPrimitives } from "./LearnVisualPrimitives";

const TS_TO_GO_VISUAL_PRIMITIVES: ReadonlyArray<LearnVisualPrimitiveSpec> = [
  {
    kind: "state-memory-diff",
    id: "go-slice-backing-array-diff",
    title: "Slice header copy vs shared backing array",
    summary:
      "Appending to a sub-slice with spare capacity overwrites the original slice's backing array.",
    language: "go",
    frames: [
      {
        id: "before-append",
        label: 'Before append(sub, "promo")',
        caption: "`base` and `sub` have distinct slice headers, but both point at array `0x100`.",
        slots: [
          {
            name: "backing[0..3]",
            value: '["pen", "pad", "ink", ""]',
            address: "0x100",
            status: "unchanged",
          },
          {
            name: "base",
            value: "ptr=0x100 len=3 cap=4",
            pointsTo: "backing[0..3]",
            status: "aliased",
          },
          {
            name: "sub := base[:2]",
            value: "ptr=0x100 len=2 cap=4",
            pointsTo: "backing[0..3]",
            status: "aliased",
          },
        ],
      },
      {
        id: "after-append",
        label: 'After append(sub, "promo")',
        caption:
          'Because `cap(sub) == 4`, Go writes "promo" into slot 2 of `0x100`, silently mutating `base[2]`.',
        slots: [
          {
            name: "backing[0..3]",
            value: '["pen", "pad", "promo", ""]',
            address: "0x100",
            status: "changed",
          },
          {
            name: "base",
            value: '["pen", "pad", "promo"]',
            pointsTo: "backing[0..3]",
            status: "aliased",
          },
          {
            name: "sub",
            value: '["pen", "pad", "promo"]',
            pointsTo: "backing[0..3]",
            status: "changed",
          },
        ],
      },
    ],
  },
  {
    kind: "execution-timeline",
    id: "go-error-value-guard-timeline",
    title: "Swallowed error vs guarded return",
    summary:
      "Ignoring `err` lets execution continue with a zero-value struct instead of failing fast.",
    language: "go",
    code: [
      "order, err := LoadOrder(id)",
      "if err != nil {",
      '    return 0, fmt.Errorf("load order %s: %w", id, err)',
      "}",
      "return order.TotalCents, nil",
    ].join("\n"),
    steps: [
      {
        id: "call-load",
        label: "Call LoadOrder(id)",
        caption: "Storage returns `Order{}` and `ErrNotFound`; Go does not throw an exception.",
        activeLine: 1,
        stateSummary: "order = Order{TotalCents: 0}, err = ErrNotFound",
        outcome: "warn",
      },
      {
        id: "check-err",
        label: "Guard `if err != nil`",
        caption:
          "Explicitly checking `err` stops zero-value `TotalCents == 0` from leaking downstream.",
        activeLine: 2,
        stateSummary: "branch taken -> wrap error with %w",
        outcome: "error",
      },
      {
        id: "return-wrapped",
        label: "Return wrapped error",
        caption: "Callers can inspect the cause with `errors.Is(err, ErrNotFound)`.",
        activeLine: 3,
        stateSummary: 'returns (0, "load order ord-9: not found")',
        outcome: "ok",
      },
    ],
  },
  {
    kind: "causal-parameter-explorer",
    id: "go-channel-buffer-explorer",
    title: "Channel buffer capacity vs blocking sends",
    summary:
      "Predict when a producer goroutine finishes immediately, blocks for a consumer, or deadlocks.",
    predictPrompt:
      "Before moving the sliders, predict what happens when `inFlightSends` exceeds `bufferSize` with zero active receivers.",
    parameters: [
      {
        id: "bufferSize",
        label: "Channel buffer size",
        min: 0,
        max: 4,
        step: 1,
        defaultValue: 1,
        unit: "slots",
      },
      {
        id: "inFlightSends",
        label: "Queued sends",
        min: 1,
        max: 5,
        step: 1,
        defaultValue: 2,
        unit: "msgs",
      },
      {
        id: "activeReceivers",
        label: "Active receivers",
        min: 0,
        max: 2,
        step: 1,
        defaultValue: 0,
        unit: "goroutines",
      },
    ],
    outcomes: [
      {
        id: "non-blocking",
        label: "Send completes immediately",
        description: "Buffer capacity absorbs every queued send without waiting for a receiver.",
        thresholdHint: "inFlightSends <= bufferSize",
      },
      {
        id: "deadlock",
        label: "Goroutine leaks or deadlocks",
        description: "Buffer is full and no receiver will drain it, so the sender blocks forever.",
        thresholdHint: "inFlightSends > bufferSize and activeReceivers == 0",
      },
      {
        id: "backpressure",
        label: "Blocks until receiver drains",
        description:
          "Producer pauses on backpressure until an active receiver reads from the channel.",
        thresholdHint: "inFlightSends > bufferSize and activeReceivers >= 1",
      },
    ],
    presets: [
      {
        id: "unbuffered-deadlock",
        label: "Unbuffered with no receiver",
        values: { bufferSize: 0, inFlightSends: 1, activeReceivers: 0 },
      },
      {
        id: "buffered-burst",
        label: "Buffer absorbs burst",
        values: { bufferSize: 2, inFlightSends: 2, activeReceivers: 0 },
      },
      {
        id: "steady-worker",
        label: "Consumer drains backpressure",
        values: { bufferSize: 1, inFlightSends: 3, activeReceivers: 1 },
      },
    ],
    rules: [
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 1 },
          { parameterId: "bufferSize", op: "gte", value: 1 },
        ],
      },
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 2 },
          { parameterId: "bufferSize", op: "gte", value: 2 },
        ],
      },
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 3 },
          { parameterId: "bufferSize", op: "gte", value: 3 },
        ],
      },
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 4 },
          { parameterId: "bufferSize", op: "gte", value: 4 },
        ],
      },
      {
        outcomeId: "deadlock",
        when: [{ parameterId: "activeReceivers", op: "eq", value: 0 }],
      },
      {
        outcomeId: "backpressure",
        when: [{ parameterId: "activeReceivers", op: "gte", value: 1 }],
      },
    ],
  },
];

it("keeps the execution trace and alias frames independent and gates all causal controls until prediction", async () => {
  await using screen = await render(<LearnVisualPrimitives specs={TS_TO_GO_VISUAL_PRIMITIVES} />);
  await userEvent.click(screen.getByRole("button", { name: /After append/ }));
  await expect.element(screen.getByText(/silently mutating/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Next", exact: true }));
  await expect.element(screen.getByText(/branch taken/)).toBeVisible();
  const preset = screen.getByRole("button", { name: "Buffer absorbs burst" });
  await expect.element(preset).toBeDisabled();
  const slider = screen.getByRole("slider", { name: "Channel buffer size" });
  await expect.element(slider).toBeDisabled();
  await userEvent.click(screen.getByRole("radio", { name: "Goroutine leaks or deadlocks" }));
  await expect.element(slider).toBeEnabled();
  await userEvent.click(preset);
  await expect.element(slider).toHaveValue("2");
  expect(
    screen.getByText("Outcome", { exact: true }).element().parentElement?.textContent,
  ).toContain("Send completes immediately");
  await userEvent.click(screen.getByRole("button", { name: "Reset" }));
  await expect.element(preset).toBeDisabled();
});

const DATA_FIGURE_SPECS: ReadonlyArray<LearnVisualPrimitiveSpec> = [
  {
    kind: "data-figure",
    id: "cache-bars",
    title: "Cache latency comparison",
    question: "How much faster is the warm cache?",
    unit: "ms",
    altText: "Horizontal bar chart from zero comparing cold and warm cache latency.",
    schematic: true,
    sourceNote: "Illustrative benchmark across 200 synthetic requests.",
    readFirstPrompt: "Before reading the takeaway, which cache mode has the shorter bar?",
    readFirstChoices: ["Cold cache", "Warm cache"],
    takeaway: "Warm cache drops median latency from 120 ms to 45 ms.",
    chartType: "bars",
    items: [
      { label: "Cold cache", value: 120, group: "Baseline", denominator: 200 },
      { label: "Warm cache", value: 45, group: "Optimized", denominator: 200 },
    ],
  },
  {
    kind: "data-figure",
    id: "run-points",
    title: "Individual run spread",
    question: "Do individual runs overlap between groups?",
    unit: "ms",
    altText: "Dot plot showing individual run latencies and group median ticks.",
    chartType: "points",
    items: [
      { label: "Run A", value: 30, group: "Fast" },
      { label: "Run B", value: 34, group: "Fast" },
      { label: "Run C", value: 78, group: "Slow" },
      { label: "Run D", value: 84, group: "Slow" },
    ],
  },
  {
    kind: "data-figure",
    id: "drill-paired",
    title: "Before and after drill",
    question: "How did each learner's score shift after the drill?",
    unit: "%",
    altText: "Paired slope chart before and after the drill with one missing posttest.",
    chartType: "paired",
    beforeLabel: "Pretest",
    afterLabel: "Posttest",
    items: [
      { id: "l1", label: "Ada", before: 55, after: 88, group: "Track A" },
      { id: "l2", label: "Lin", before: 62, after: null, group: "Track B" },
    ],
  },
];

it("renders bars, points, and paired data figures with zero baseline, missing-value callouts, table toggle, schematic badge, and read-first gating", async () => {
  await using screen = await render(<LearnVisualPrimitives specs={DATA_FIGURE_SPECS} />);

  // Schematic badge + bars zero baseline + direct labels with denominators.
  await expect.element(screen.getByText("Schematic", { exact: true })).toBeVisible();
  expect(
    screen.container.querySelector('[data-chart-type="bars"] [data-zero-baseline="true"]'),
  ).not.toBeNull();
  await expect.element(screen.getByText("120 ms (n=200)")).toBeVisible();

  // Points chart plots individual shapes and group median ticks.
  expect(
    screen.container.querySelectorAll('[data-chart-type="points"] [data-summary-tick="median"]')
      .length,
  ).toBe(2);
  expect(
    screen.container.querySelector('[data-chart-type="points"] [data-shape="circle"]'),
  ).not.toBeNull();
  expect(
    screen.container.querySelector('[data-chart-type="points"] [data-shape="square"]'),
  ).not.toBeNull();

  // Paired chart marks missing after value explicitly (never plotted as 0).
  expect(
    screen.container.querySelector('[data-chart-type="paired"] [data-pair-status="missing-after"]'),
  ).not.toBeNull();
  expect(screen.container.querySelector('[data-missing-pairs="true"]')?.textContent).toContain(
    "Lin: missing Posttest",
  );

  // readFirstPrompt gates takeaway until choice or Reveal explanation, and supports Hide explanation.
  expect(screen.container.querySelector('[data-figure-takeaway="true"]')).toBeNull();
  await userEvent.click(screen.getByRole("radio", { name: "Warm cache" }));
  await expect
    .element(screen.getByText("Warm cache drops median latency from 120 ms to 45 ms."))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Hide explanation" }));
  expect(screen.container.querySelector('[data-figure-takeaway="true"]')).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Reveal explanation" }));
  await expect
    .element(screen.getByText("Warm cache drops median latency from 120 ms to 45 ms."))
    .toBeVisible();

  // View as table toggle renders exact values, denominators, and Missing cells.
  const tableButtons = screen.getByRole("button", { name: "View as table" }).all();
  expect(tableButtons).toHaveLength(3);
  await userEvent.click(tableButtons[0]!);
  await expect.element(screen.getByRole("table")).toBeVisible();
  expect(screen.getByRole("table").element().textContent).toContain("120");
  expect(screen.getByRole("table").element().textContent).toContain("200");
  await userEvent.click(screen.getByRole("button", { name: "View as figure" }));
  expect(screen.container.querySelector('[data-chart-type="bars"]')).not.toBeNull();

  // Paired table renders explicit "Missing" text for null endpoints.
  await userEvent.click(screen.getByRole("button", { name: "View as table" }).all()[2]!);
  expect(screen.getByRole("table").element().textContent).toContain("Missing");
  expect(screen.getByRole("table").element().textContent).toContain("55");
  expect(screen.getByRole("table").element().textContent).toContain("88");
});

it("handles colored bar patterns, negative bars, dense multi-group paired keys, and large identical values without NaN", async () => {
  const edgeSpecs: ReadonlyArray<LearnVisualPrimitiveSpec> = [
    {
      kind: "data-figure",
      id: "negative-bars",
      title: "Delta across cohorts",
      question: "Which cohorts gained or lost?",
      unit: "errors / 100 lines",
      altText: "Negative and positive bars across two groups.",
      sourceNote: "Relative to 0 baseline.",
      chartType: "bars",
      items: [
        { label: "Cohort A", value: -120, group: "Control", denominator: 200 },
        { label: "Cohort B", value: 95, group: "Treatment", denominator: 200 },
      ],
    },
    {
      kind: "data-figure",
      id: "large-identical-points",
      title: "Closely spaced large measurements",
      question: "Do closely spaced large values render safely?",
      unit: "ops",
      altText: "Points around 1e16 and 13-digit timestamps.",
      chartType: "points",
      items: [
        { label: "A", value: 1e16, group: "all" },
        { label: "B", value: 1e16 + 2 },
      ],
    },
    {
      kind: "data-figure",
      id: "timestamp-points",
      title: "Timestamp precision",
      question: "Do 13-digit values produce unique ticks?",
      unit: "ms",
      altText: "Two 13-digit Unix ms timestamps.",
      chartType: "points",
      items: [
        { label: "Start", value: 1_767_000_000_000 },
        { label: "End", value: 1_767_000_000_010 },
      ],
    },
    {
      kind: "data-figure",
      id: "dense-paired",
      title: "Dense cohort pairs",
      question: "How did 14 learners shift by track?",
      unit: "errors / 100 lines",
      altText: "14 paired scores split across two tracks.",
      chartType: "paired",
      items: Array.from({ length: 14 }, (_, idx) => ({
        id: `learner-${idx + 1}`,
        label: `Learner ${idx + 1}`,
        before: 40 + idx,
        after: 65 + idx,
        group: idx % 2 === 0 ? "Track A" : "Track B",
      })),
    },
  ];

  await using screen = await render(<LearnVisualPrimitives specs={edgeSpecs} />);

  // Pattern <defs> carry group color classes so SVG pattern fills inherit group colors.
  const hatchPattern = screen.container.querySelector(
    '[data-chart-type="bars"] pattern[id$="-hatch"]',
  );
  expect(hatchPattern?.getAttribute("class")).toContain("text-orange-700");

  // Dense multi-group paired chart (>12 items) renders an inline group key.
  const groupKey = screen.container.querySelector('[data-paired-group-key="true"]');
  expect(groupKey?.textContent).toContain("Track A");
  expect(groupKey?.textContent).toContain("Track B");

  // No SVG coordinate is NaN even for identical 1e16 values.
  expect(screen.container.innerHTML).not.toContain("NaN");
});
