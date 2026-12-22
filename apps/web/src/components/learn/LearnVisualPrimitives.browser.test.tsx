import type { LearnVisualPrimitiveSpec } from "@t3tools/contracts/learn";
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
