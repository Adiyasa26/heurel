import { describe, expect, it } from "vite-plus/test";

import {
  LEARN_WIDGET_RESULT_MAX_BYTES,
  learnWidgetSeedMessage,
  readLearnWidgetResult,
} from "./learnWidgetResult";

const RESULT = { type: "t3-learn:result", passed: false, summary: "  Row 2 is off by 4.  " };

describe("readLearnWidgetResult", () => {
  it("reads a well-formed result with widget provenance, dropping unknown fields", () => {
    expect(
      readLearnWidgetResult({
        ...RESULT,
        criteria: [{ label: " Row 2 ", passed: false, detail: "Expected 120." }],
        verifier: "agent",
        extra: "ignored",
      }),
    ).toEqual({
      passed: false,
      summary: "Row 2 is off by 4.",
      criteria: [{ label: "Row 2", passed: false, detail: "Expected 120." }],
      verifier: "widget",
    });
    expect(readLearnWidgetResult({ ...RESULT, criteria: [] })).toEqual({
      passed: false,
      summary: "Row 2 is off by 4.",
      verifier: "widget",
    });
  });

  it("ignores anything that is not a small, well-formed result", () => {
    const cyclic: Record<string, unknown> = { ...RESULT };
    cyclic.self = cyclic;
    for (const data of [
      null,
      "t3-learn:result",
      { ...RESULT, type: "t3-learn:seed" },
      { ...RESULT, passed: 1 },
      { ...RESULT, summary: "" },
      { ...RESULT, summary: "x".repeat(501) },
      { ...RESULT, criteria: [{ label: "", passed: true }] },
      { ...RESULT, criteria: "all" },
      { ...RESULT, padding: "x".repeat(LEARN_WIDGET_RESULT_MAX_BYTES) },
      // Multi-byte text counts in bytes, not characters.
      { ...RESULT, summary: "é".repeat(500), padding: "é".repeat(500) },
      cyclic,
    ]) {
      expect(readLearnWidgetResult(data)).toBeUndefined();
    }
  });
});

describe("learnWidgetSeedMessage", () => {
  it("wraps exercise parameters in the seed message", () => {
    expect(learnWidgetSeedMessage({ rows: 3 })).toEqual({
      type: "t3-learn:seed",
      seed: { rows: 3 },
    });
  });
});
