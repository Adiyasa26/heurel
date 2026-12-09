import { LearnContextRecord } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnContextRecord,
  LEARN_CONTEXT_MAX_BYTES,
  type LearnContextNode,
} from "./learnContext.ts";

const decode = Schema.decodeUnknownSync(LearnContextRecord);
const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

const node: LearnContextNode = {
  courseId: "sheets",
  slug: "sum-a-column",
  title: "Sum a column",
  hintLevel: 1,
  verifierKind: "file",
  steps: [
    { id: "open", title: "Open Budget.xlsx", done: true },
    { id: "sum", title: "Total the Amount column", detail: "Put the total in B10.", done: false },
  ],
  lastCheck: {
    passed: false,
    exitCode: 1,
    output: "B10 is empty",
    truncated: false,
    feedback: "No formula in B10.",
    usedDirenv: false,
    ranAt: "2026-12-06T10:00:00.000Z",
  },
};

describe("buildLearnContextRecord", () => {
  it("grounds the turn in the current step, the last check, and an observation rubric", () => {
    const record = buildLearnContextRecord(node);
    expect(decode(record)).toEqual(record);
    expect(record).toMatchObject({
      kind: "learn",
      label: "Sum a column · rung 1",
      nodeSlug: "sum-a-column",
      nodeTitle: "Sum a column",
      hintLevel: 1,
      verifierKind: "file",
      stepIntent: "Total the Amount column: Put the total in B10.",
      lastCheckTail: "failed (exit 1)\nNo formula in B10.\nB10 is empty",
      rubric: "- [x] Open Budget.xlsx\n- [ ] Total the Amount column: Put the total in B10.",
    });
    expect(record.contextId).toMatch(/^[a-z0-9_-]+$/i);
    expect(buildLearnContextRecord(node).contextId).toBe(record.contextId);
  });

  it("leaves the rubric to the command on shell steps", () => {
    const record = buildLearnContextRecord({
      ...node,
      verifierKind: "shell",
      checkSpec: { command: "npm test" },
      lastCheck: undefined,
    });
    expect(record.rubric).toBeUndefined();
    expect(record.lastCheckTail).toBeUndefined();
  });

  it("includes an authored visualCheck rubric ahead of the step checklist", () => {
    const record = buildLearnContextRecord({
      ...node,
      verifierKind: "visual-uia",
      visualCheck: {
        predicates: [{ kind: "title", contains: "Blender" }],
        rubric: "Check that Clamp Overlap is enabled and Segments equals 3.",
      },
    });
    expect(record.rubric).toBe(
      "Check that Clamp Overlap is enabled and Segments equals 3.\n- [x] Open Budget.xlsx\n- [ ] Total the Amount column: Put the total in B10.",
    );
  });

  it("stays within 3 KB, keeping the end of the check output and the start of the rest", () => {
    const record = buildLearnContextRecord(
      {
        ...node,
        title: "T".repeat(500),
        steps: Array.from({ length: 40 }, (_, index) => ({
          id: `step-${index}`,
          title: `Step ${index} "quoted" <b>`,
          detail: "d".repeat(150),
          done: false,
        })),
        lastCheck: { ...node.lastCheck!, output: `${"x".repeat(5_000)}\nFINAL LINE` },
      },
      { deltaPack: "v".repeat(5_000) },
    );
    expect(utf8Bytes(record)).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
    expect(decode(record)).toEqual(record);
    expect(record.nodeTitle.length).toBe(200);
    expect(record.lastCheckTail?.endsWith("FINAL LINE")).toBe(true);
    expect(record.stepIntent?.startsWith("Step 0")).toBe(true);
    expect(record.rubric?.startsWith('- [ ] Step 0 "quoted" <b>')).toBe(true);
  });

  it("counts UTF-8 bytes, clipping multi-byte text to fill the budget instead of dropping it", () => {
    const record = buildLearnContextRecord(
      {
        ...node,
        title: "合計",
        steps: [{ id: "sum", title: "列を合計する", detail: "合".repeat(400), done: false }],
        lastCheck: { ...node.lastCheck!, output: `${"誤".repeat(200)}最後の行` },
      },
      { deltaPack: "版".repeat(2_000) },
    );
    const bytes = utf8Bytes(record);
    expect(bytes).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
    // Within one character (3 bytes) of the cap: the last field is clipped, not skipped.
    expect(bytes).toBeGreaterThan(LEARN_CONTEXT_MAX_BYTES - 3);
    expect(decode(record)).toEqual(record);
    expect(record.stepIntent?.startsWith("列を合計する: 合")).toBe(true);
    expect(record.lastCheckTail?.endsWith("最後の行")).toBe(true);
    expect(record.rubric?.startsWith("- [ ] 列を合計する: 合")).toBe(true);
    expect(record.deltaPack?.startsWith("版")).toBe(true);
    expect(record.deltaPack?.endsWith("…")).toBe(true);
  });

  it("carries the node kind and role always and Quick Help only when the learner chose it", () => {
    expect(buildLearnContextRecord(node)).toMatchObject({ nodeKind: "article", nodeRole: "core" });
    expect(buildLearnContextRecord(node).quickHelp).toBeUndefined();
    expect(buildLearnContextRecord(node, { quickHelp: false }).quickHelp).toBeUndefined();
    expect(buildLearnContextRecord({ ...node, role: "capstone" })).toMatchObject({
      nodeKind: "hands-on",
      nodeRole: "capstone",
    });
    const helped = buildLearnContextRecord({ ...node, role: "side" }, { quickHelp: true });
    expect(decode(helped)).toEqual(helped);
    expect(helped).toMatchObject({ nodeKind: "article", nodeRole: "side", quickHelp: true });
  });

  it("still decodes a turn recorded with a legacy node kind", () => {
    const legacy = { ...buildLearnContextRecord(node), nodeKind: "playbook" };
    expect(decode(legacy)).toEqual(legacy);
  });

  it("prefers a step's intent and names its command and shortcuts", () => {
    const record = buildLearnContextRecord({
      ...node,
      steps: [
        {
          id: "sum",
          title: "Total the Amount column",
          detail: "Click AutoSum on the Home ribbon.",
          intent: "Put a SUM of B2:B9 in B10.",
          command: "=SUM(B2:B9)",
          shortcuts: { default: "Alt+=", mac: "Cmd+Shift+T" },
          done: false,
        },
      ],
    });
    expect(decode(record)).toEqual(record);
    expect(record.stepIntent).toBe(
      "Total the Amount column: Put a SUM of B2:B9 in B10. (command: =SUM(B2:B9); shortcut: Alt+=, mac Cmd+Shift+T)",
    );
    const huge = buildLearnContextRecord({
      ...node,
      steps: [
        { id: "s", title: "S", intent: "i".repeat(500), command: "c".repeat(200), done: false },
      ],
    });
    expect(utf8Bytes(huge)).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
  });

  it("never clips the Quick Help and node kind directives to fit 3 KB", () => {
    const record = buildLearnContextRecord(
      {
        ...node,
        kind: "hands-on",
        title: "T".repeat(500),
        steps: [{ id: "s", title: "S", detail: "d".repeat(5_000), done: false }],
        lastCheck: { ...node.lastCheck!, output: "x".repeat(5_000) },
      },
      { deltaPack: "v".repeat(5_000), quickHelp: true },
    );
    expect(utf8Bytes(record)).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
    expect(record).toMatchObject({ nodeKind: "hands-on", quickHelp: true, hintLevel: 1 });
  });
});
