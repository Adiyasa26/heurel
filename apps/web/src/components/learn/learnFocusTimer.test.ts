import { describe, expect, it } from "vite-plus/test";

import {
  applyLearnFocusTimerAction,
  createLearnFocusTimer,
  formatLearnFocusClock,
  LEARN_FOCUS_DURATION_SEC,
  learnFocusEndsAtMs,
  learnFocusProgress,
  learnFocusRemainingSec,
} from "./learnFocusTimer";

const START_MS = 1_800_000_000_000;

describe("formatLearnFocusClock", () => {
  it("pads minutes and seconds and keeps minutes past an hour", () => {
    expect(formatLearnFocusClock(0)).toBe("00:00");
    expect(formatLearnFocusClock(18 * 60 + 42)).toBe("18:42");
    expect(formatLearnFocusClock(75 * 60 + 5)).toBe("75:05");
    expect(formatLearnFocusClock(-3)).toBe("00:00");
    expect(formatLearnFocusClock(59.9)).toBe("00:59");
  });
});

describe("learnFocusRemainingSec", () => {
  it("counts down from the run's start in whole seconds and never goes negative", () => {
    const running = applyLearnFocusTimerAction(
      createLearnFocusTimer(),
      { action: "start" },
      START_MS,
    );
    expect(learnFocusRemainingSec(running, START_MS)).toBe(LEARN_FOCUS_DURATION_SEC.focus);
    expect(learnFocusRemainingSec(running, START_MS + 61_900)).toBe(
      LEARN_FOCUS_DURATION_SEC.focus - 61,
    );
    expect(learnFocusRemainingSec(running, START_MS + 3 * 3_600_000)).toBe(0);
  });

  it("reports progress and the end time from the same clock", () => {
    const running = applyLearnFocusTimerAction(
      createLearnFocusTimer(),
      { action: "start" },
      START_MS,
    );
    const halfway = START_MS + (LEARN_FOCUS_DURATION_SEC.focus / 2) * 1000;
    expect(learnFocusProgress(running, halfway)).toBeCloseTo(0.5);
    expect(learnFocusEndsAtMs(running, START_MS)).toBe(
      START_MS + LEARN_FOCUS_DURATION_SEC.focus * 1000,
    );
  });
});

describe("applyLearnFocusTimerAction", () => {
  it("pauses with the time left and resumes from it", () => {
    const running = applyLearnFocusTimerAction(
      createLearnFocusTimer(),
      { action: "start" },
      START_MS,
    );
    const paused = applyLearnFocusTimerAction(running, { action: "pause" }, START_MS + 10_000);
    expect(paused).toMatchObject({ running: false, startedAtMs: null });
    expect(paused.remainingSec).toBe(LEARN_FOCUS_DURATION_SEC.focus - 10);
    // A paused timer does not move with the clock.
    expect(learnFocusRemainingSec(paused, START_MS + 999_000)).toBe(paused.remainingSec);

    const resumed = applyLearnFocusTimerAction(paused, { action: "start" }, START_MS + 50_000);
    expect(learnFocusRemainingSec(resumed, START_MS + 55_000)).toBe(
      LEARN_FOCUS_DURATION_SEC.focus - 15,
    );
  });

  it("counts a skipped focus session and takes a long break every fourth one", () => {
    let timer = createLearnFocusTimer();
    const modes: string[] = [];
    for (let session = 0; session < 4; session += 1) {
      timer = applyLearnFocusTimerAction(timer, { action: "skip" }, START_MS);
      modes.push(timer.mode);
      timer = applyLearnFocusTimerAction(timer, { action: "skip" }, START_MS);
    }
    expect(modes).toEqual(["short", "short", "short", "long"]);
    expect(timer).toMatchObject({ mode: "focus", sessionsCompleted: 4, running: false });
  });

  it("switches mode to a fresh, stopped timer and toggles quiet focus", () => {
    const running = applyLearnFocusTimerAction(
      createLearnFocusTimer(),
      { action: "start" },
      START_MS,
    );
    const short = applyLearnFocusTimerAction(
      running,
      { action: "set-mode", mode: "short" },
      START_MS,
    );
    expect(short).toMatchObject({
      mode: "short",
      running: false,
      durationSec: LEARN_FOCUS_DURATION_SEC.short,
      remainingSec: LEARN_FOCUS_DURATION_SEC.short,
    });
    const quiet = applyLearnFocusTimerAction(short, { action: "set-quiet", quietFocus: true }, 0);
    expect(quiet.quietFocus).toBe(true);
    expect(applyLearnFocusTimerAction(quiet, { action: "set-quiet" }, 0).quietFocus).toBe(false);
    expect(applyLearnFocusTimerAction(quiet, { action: "reset" }, 0).remainingSec).toBe(
      LEARN_FOCUS_DURATION_SEC.short,
    );
  });
});
