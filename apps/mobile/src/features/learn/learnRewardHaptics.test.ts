import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  reduceMotion: false,
  haptics: vi.fn(async () => undefined),
  audioPlayers: vi.fn(),
}));

vi.mock("expo-haptics", () => ({
  notificationAsync: mocks.haptics,
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("expo-audio", () => ({ createAudioPlayer: mocks.audioPlayers }));
vi.mock("react-native", () => ({
  AccessibilityInfo: { isReduceMotionEnabled: async () => mocks.reduceMotion },
}));

import { playLearnMasteryHaptic, shouldPlayLearnMasteryHaptic } from "./learnRewardHaptics";

beforeEach(() => {
  mocks.reduceMotion = false;
  mocks.haptics.mockClear();
  mocks.audioPlayers.mockClear();
});

describe("Learn mastery haptics (M1)", () => {
  it("fires one Success haptic and no audio on mastery", async () => {
    expect(await playLearnMasteryHaptic("assisted", "owned")).toBe(true);
    expect(mocks.haptics).toHaveBeenCalledTimes(1);
    expect(mocks.haptics).toHaveBeenCalledWith("success");
    expect(mocks.audioPlayers).not.toHaveBeenCalled();
  });

  it("stays still under Reduce Motion, on assisted passes, and on repeat passes", async () => {
    mocks.reduceMotion = true;
    expect(await playLearnMasteryHaptic("active", "owned")).toBe(false);
    mocks.reduceMotion = false;
    expect(await playLearnMasteryHaptic("active", "assisted")).toBe(false);
    expect(await playLearnMasteryHaptic("owned", "owned")).toBe(false);
    expect(mocks.haptics).not.toHaveBeenCalled();
    expect(
      shouldPlayLearnMasteryHaptic({ previous: undefined, next: "owned", reduceMotion: false }),
    ).toBe(true);
  });

  it("has no Learn sounds row in mobile Settings", () => {
    const settingsDir = NodeURL.fileURLToPath(new URL("../settings/", import.meta.url));
    const sources = NodeFS.readdirSync(settingsDir, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .map((file) => NodeFS.readFileSync(`${settingsDir}${file}`, "utf8"));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).not.toContain("learnSoundsEnabled");
      expect(source).not.toContain("Lesson sounds");
    }
  });
});
