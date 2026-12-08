import type { LearnNodeStatus } from "@t3tools/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { type LearnRewardContext, learnConfettiOrigin, rewardFor } from "./learnRewards";

const calm: LearnRewardContext = {
  soundsEnabled: true,
  reducedMotion: false,
  hidden: false,
  surface: "studio",
};
const STATUSES: ReadonlyArray<LearnNodeStatus | undefined> = [
  undefined,
  "locked",
  "active",
  "assisted",
  "verified",
  "owned",
  "stub",
];

describe("rewardFor", () => {
  it("celebrates only a transition into owned", () => {
    for (const previous of STATUSES) {
      for (const next of STATUSES) {
        if (next === undefined) continue;
        const mastered = next === "owned" && previous !== "owned";
        expect(
          rewardFor({ kind: "check", previous, next }, calm),
          `${previous} -> ${next}`,
        ).toEqual({ sound: mastered, confetti: mastered });
      }
    }
  });

  it("never rewards a beat step, and an assisted pass earns nothing", () => {
    expect(rewardFor({ kind: "beat-step" }, calm)).toEqual({ sound: false, confetti: false });
    expect(rewardFor({ kind: "check", previous: "active", next: "assisted" }, calm)).toEqual({
      sound: false,
      confetti: false,
    });
  });

  it("chimes on section completion only with sounds on and the page visible", () => {
    const section = { kind: "section-complete" } as const;
    expect(rewardFor(section, calm)).toEqual({ sound: true, confetti: false });
    expect(rewardFor(section, { ...calm, soundsEnabled: false }).sound).toBe(false);
    expect(rewardFor(section, { ...calm, hidden: true }).sound).toBe(false);
  });

  it("gates confetti on reduced motion, hidden pages, and the notch; sound on the setting", () => {
    const owned = { kind: "check", previous: "assisted", next: "owned" } as const;
    expect(rewardFor(owned, { ...calm, reducedMotion: true })).toEqual({
      sound: true,
      confetti: false,
    });
    expect(rewardFor(owned, { ...calm, hidden: true })).toEqual({ sound: false, confetti: false });
    expect(rewardFor(owned, { ...calm, surface: "notch" })).toEqual({
      sound: true,
      confetti: false,
    });
    expect(rewardFor(owned, { ...calm, soundsEnabled: false })).toEqual({
      sound: false,
      confetti: true,
    });
  });
});

describe("learnConfettiOrigin", () => {
  const viewport = { width: 1000, height: 800 };

  it("bursts from the completion square's center while it is on screen", () => {
    expect(learnConfettiOrigin({ left: 400, top: 300, width: 200, height: 200 }, viewport)).toEqual(
      { x: 0.5, y: 0.5 },
    );
  });

  it("falls back to mid-window for a missing, empty, or scrolled-away square", () => {
    for (const rect of [
      undefined,
      { left: 400, top: 300, width: 0, height: 0 },
      { left: 400, top: -600, width: 200, height: 200 },
      { left: 400, top: 1200, width: 200, height: 200 },
      { left: 1400, top: 300, width: 200, height: 200 },
    ]) {
      expect(learnConfettiOrigin(rect, viewport)).toEqual({ x: 0.5, y: 0.4 });
    }
  });
});
