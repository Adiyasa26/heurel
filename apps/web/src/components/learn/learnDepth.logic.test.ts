import { describe, expect, it } from "vite-plus/test";

import {
  LEARN_DEPTHS,
  learnDepthTutorGuidance,
  resolveLearnDepth,
  resolveLearnDepthPresentation,
  showLearnStepDetail,
} from "./learnDepth.logic";

describe("resolveLearnDepthPresentation", () => {
  it("falls back to Standard when the course sets no depth", () => {
    expect(resolveLearnDepth(undefined)).toBe("standard");
    expect(resolveLearnDepth(null)).toBe("standard");
    expect(resolveLearnDepthPresentation(undefined).depth).toBe("standard");
  });

  it("gives each depth its own Quick reference default, inspector focus, and step detail", () => {
    expect(
      LEARN_DEPTHS.map((depth) => {
        const presentation = resolveLearnDepthPresentation(depth);
        return [
          depth,
          presentation.defaultSheetOpen,
          presentation.inspectorFocus,
          presentation.stepDetail,
          presentation.hintAsksFirst,
        ];
      }),
    ).toEqual([
      ["guided", false, "steps", "all", false],
      ["standard", true, "balanced", "active", false],
      ["fast-track", true, "verifier", "none", true],
    ]);
  });
});

describe("showLearnStepDetail", () => {
  it("shows every detail in Guided, only the active one in Standard, none in Fast-Track", () => {
    const visible = (stepDetail: "all" | "active" | "none") =>
      [0, 1, 2].map((index) => showLearnStepDetail(stepDetail, index, 1));
    expect(visible("all")).toEqual([true, true, true]);
    expect(visible("active")).toEqual([false, true, false]);
    expect(visible("none")).toEqual([false, false, false]);
  });
});

describe("learnDepthTutorGuidance", () => {
  it("names the depth so the Tutor pitches its scaffolding to it", () => {
    expect(learnDepthTutorGuidance("guided")).toContain("Guided");
    expect(learnDepthTutorGuidance("standard")).toContain("Standard");
    expect(learnDepthTutorGuidance("fast-track")).toContain("Fast-Track");
  });
});
