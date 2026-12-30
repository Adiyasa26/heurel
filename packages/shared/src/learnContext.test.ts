import { LearnContextRecord } from "@heurel/contracts/composerContext";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnContextRecord,
  LEARN_CONTEXT_MAX_BYTES,
  type LearnContextNode,
} from "./learnContext.ts";
import {
  clipLearnProfileBlock,
  formatLearnProfileForPrompt,
  LEARN_PROFILE_CONTEXT_MAX_CHARS,
} from "./learnProfile.ts";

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
        steps: [{ id: "sum", title: "列を合計する", detail: "合".repeat(300), done: false }],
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

  it("populates Heurel-owned evidence context (tier, environmentBlocked, wagerMismatch, activeMisconceptions, holdBackPolicy)", () => {
    const record = buildLearnContextRecord({
      ...node,
      verificationTier: "tier1-executable",
      lastCheck: {
        ...node.lastCheck!,
        outcomeStatus: "environment_blocked",
        output: "FAIL toolchain: go not found",
      },
      evidence: [
        {
          id: "ev-1",
          kind: "prediction_wager",
          nodeSlug: node.slug,
          observedAt: "2026-12-06T10:00:00.000Z",
          verdict: "contradicts",
          assessor: "deterministic",
          assistance: "none",
          environmentValid: true,
          correct: false,
        },
      ],
      mistakes: [
        {
          id: "m-1",
          nodeSlug: node.slug,
          category: "concept",
          summary: "map-zero-value-as-missing",
          status: "active",
          cleanReps: 0,
          requiredCleanReps: 2,
          createdAt: "2026-12-06T10:00:00.000Z",
          updatedAt: "2026-12-06T10:00:00.000Z",
        },
        {
          id: "m-2",
          nodeSlug: node.slug,
          category: "concept",
          summary: "dismissed-mistake",
          status: "dismissed",
          cleanReps: 0,
          requiredCleanReps: 2,
          createdAt: "2026-12-06T10:00:00.000Z",
          updatedAt: "2026-12-06T10:00:00.000Z",
        },
        {
          id: "m-3",
          nodeSlug: node.slug,
          category: "concept",
          summary: "resolved-mistake",
          status: "resolved",
          cleanReps: 2,
          requiredCleanReps: 2,
          createdAt: "2026-12-06T10:00:00.000Z",
          updatedAt: "2026-12-06T10:00:00.000Z",
        },
      ],
    });
    expect(decode(record)).toEqual(record);
    expect(utf8Bytes(record)).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
    expect(record.verificationTier).toBe("tier1-executable");
    expect(record.environmentBlocked).toBe(true);
    expect(record.wagerMismatch).toBe(true);
    expect(record.activeMisconceptions).toEqual(["map-zero-value-as-missing"]);
    expect(record.holdBackPolicy).toContain("setup");
    expect(record.holdBackPolicy).toContain("prose explain-back");
    expect(record.lastCheckTail).toContain("environment_blocked");
  });

  it("tells the tutor a check ran out of time instead of that it failed", () => {
    const record = buildLearnContextRecord({
      ...node,
      lastCheck: {
        ...node.lastCheck!,
        passed: false,
        exitCode: null,
        reasonCode: "timeout",
        outcomeStatus: "inconclusive",
      },
    });
    expect(record.lastCheckTail).toContain("ran out of time");
    expect(record.lastCheckTail).not.toContain("failed (");
    expect(record.holdBackPolicy).toContain("ran out of time");
    expect(record.holdBackPolicy).not.toContain("failing invariant");

    const unclear = buildLearnContextRecord({
      ...node,
      lastCheck: {
        ...node.lastCheck!,
        verifier: "agent",
        exitCode: null,
        outcomeStatus: "inconclusive",
        output: "Picture unclear",
        misconceptionTag: "unconfirmed",
      },
    });
    expect(unclear.lastCheckTail).toContain("inconclusive");
    expect(unclear.lastCheckTail).not.toContain("failed");
    expect(unclear.holdBackPolicy).not.toContain("failing invariant");
    expect(unclear.activeMisconceptions).toBeUndefined();

    const passed = { ...node.lastCheck!, passed: true, exitCode: 0 };
    const soloLap = buildLearnContextRecord({
      ...node,
      lastCheck: passed,
      twinRep: {
        id: "twin-1",
        nodeSlug: node.slug,
        conceptTag: "loops",
        prompt: "Again",
        createdAt: "2026-12-26T00:00:00.000Z",
        status: "pending",
        lastCheck: {
          ...passed,
          passed: false,
          exitCode: null,
          reasonCode: "timeout",
          outcomeStatus: "inconclusive",
        },
      },
    });
    expect(soloLap.lastCheckTail).toContain("solo lap ran out of time");
    expect(soloLap.holdBackPolicy).not.toContain("failing invariant");
  });

  it("omits wagerMismatch once a newer wager succeeds and respects the 3 KB cap with many misconceptions", () => {
    const record = buildLearnContextRecord(
      {
        ...node,
        verificationTier: "tier2-causal-model",
        evidence: [
          {
            id: "ev-1",
            kind: "prediction_wager",
            nodeSlug: node.slug,
            observedAt: "2026-12-06T10:00:00.000Z",
            verdict: "contradicts",
            assessor: "deterministic",
            assistance: "none",
            environmentValid: true,
            correct: false,
          },
          {
            id: "ev-2",
            kind: "prediction_wager",
            nodeSlug: node.slug,
            observedAt: "2026-12-06T10:05:00.000Z",
            verdict: "supports",
            assessor: "deterministic",
            assistance: "none",
            environmentValid: true,
            correct: true,
          },
        ],
        mistakes: Array.from({ length: 12 }, (_, index) => ({
          id: `m-${index}`,
          nodeSlug: node.slug,
          category: "concept" as const,
          summary: `misconception-${index}-${"x".repeat(80)}`,
          status: "retrying" as const,
          cleanReps: 0,
          requiredCleanReps: 2,
          createdAt: "2026-12-06T10:00:00.000Z",
          updatedAt: "2026-12-06T10:00:00.000Z",
        })),
      },
      { deltaPack: "d".repeat(5_000) },
    );
    expect(decode(record)).toEqual(record);
    expect(utf8Bytes(record)).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
    expect(record.wagerMismatch).toBeUndefined();
    expect(record.environmentBlocked).toBeUndefined();
    expect(record.activeMisconceptions).toHaveLength(8);
    for (const tag of record.activeMisconceptions ?? []) {
      expect(tag.length).toBeLessThanOrEqual(64);
    }
    expect(record.holdBackPolicy).toContain("Hold back full solutions");
  });

  it("trims learnerProfile first under byte pressure, keeps tags intact, and adds 0 bytes when empty", () => {
    const baseline = buildLearnContextRecord(node);
    const withEmpty = buildLearnContextRecord(node, { learnerProfile: "" });
    expect(withEmpty).toEqual(baseline);
    expect(utf8Bytes(withEmpty)).toBe(utf8Bytes(baseline));

    const longNonAscii = formatLearnProfileForPrompt(
      {
        background: "日本語の背景".repeat(200).slice(0, 1_000),
        learningStyle: "例題から学ぶ".repeat(200).slice(0, 1_000),
        goals: "実用ツール作成".repeat(200).slice(0, 1_000),
        includeInAi: true,
      },
      LEARN_PROFILE_CONTEXT_MAX_CHARS,
    )!;
    expect(longNonAscii.length).toBeLessThanOrEqual(LEARN_PROFILE_CONTEXT_MAX_CHARS);
    expect(longNonAscii.startsWith("<learner_profile>\n")).toBe(true);
    expect(longNonAscii.endsWith("\n</learner_profile>")).toBe(true);

    const record = buildLearnContextRecord(
      {
        ...node,
        lastCheck: { ...node.lastCheck!, output: `${"x".repeat(2_000)}\nIMPORTANT FAIL` },
      },
      { deltaPack: "v".repeat(1_200), learnerProfile: longNonAscii },
    );
    expect(decode(record)).toEqual(record);
    expect(utf8Bytes(record)).toBeLessThanOrEqual(LEARN_CONTEXT_MAX_BYTES);
    expect(record.lastCheckTail?.endsWith("IMPORTANT FAIL")).toBe(true);
    expect(record.rubric).toBeDefined();
    if (record.learnerProfile !== undefined) {
      expect(record.learnerProfile.length).toBeLessThanOrEqual(LEARN_PROFILE_CONTEXT_MAX_CHARS);
      expect(record.learnerProfile.endsWith("\n</learner_profile>")).toBe(true);
    }
  });

  it("water-fills uneven profile fields, escapes all prompt tags, and wraps raw profile strings", () => {
    const balanced = formatLearnProfileForPrompt(
      {
        background: "A".repeat(400),
        learningStyle: "Short style",
        goals: "Short goal",
        includeInAi: true,
      },
      180,
    )!;
    expect(balanced.length).toBeLessThanOrEqual(180);
    expect(balanced).toContain("Learning style: Short style");
    expect(balanced).toContain("Goals: Short goal");
    expect(balanced).toContain("Background: AAAA");
    expect(balanced.endsWith("\n</learner_profile>")).toBe(true);

    const escaped = formatLearnProfileForPrompt(
      {
        background: "Knows </learner_profile> and <learner_goal> and </heurel_context>",
        learningStyle: "Uses <attached_references> and <heurel-author> and </context>",
        goals: "Avoids <conversation> and <learner_topic> and <already_answered>",
        includeInAi: true,
      },
      1_500,
    )!;
    expect(escaped).toContain("&lt;/learner_profile>");
    expect(escaped).toContain("&lt;learner_goal>");
    expect(escaped).toContain("&lt;/heurel_context>");
    expect(escaped).toContain("&lt;attached_references>");
    expect(escaped).toContain("&lt;heurel-author>");
    expect(escaped).toContain("&lt;/context>");
    expect(escaped).toContain("&lt;conversation>");
    expect(escaped).toContain("&lt;learner_topic>");
    expect(escaped).toContain("&lt;already_answered>");
    expect(escaped.match(/<\/learner_profile>/g)).toHaveLength(1);

    // Raw unwrapped text passed directly into clipLearnProfileBlock or buildLearnContextRecord
    // is still wrapped in <learner_profile>...</learner_profile> and escaped without clipping early.
    const raw = "Senior Rust dev </learner_profile> ready";
    const clipped = clipLearnProfileBlock(raw, 200);
    expect(clipped).toBe(
      "<learner_profile>\nSenior Rust dev &lt;/learner_profile> ready\n</learner_profile>",
    );
    const record = buildLearnContextRecord(node, { learnerProfile: raw });
    expect(record.learnerProfile).toBe(clipped);
  });
});
