import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnVersionDeltaPack,
  compareLearnAppVersion,
  versionMatchesLearnRange,
} from "./learnVersionDrift.ts";

describe("compareLearnAppVersion", () => {
  it("compares dotted numeric parts, treating missing parts as zero", () => {
    expect(compareLearnAppVersion("4.2.1", "4.10")).toBe(-1);
    expect(compareLearnAppVersion("4.2", "4.2.0")).toBe(0);
    expect(compareLearnAppVersion("Blender 4.3", "4.2.9")).toBe(1);
    expect(compareLearnAppVersion("latest", "4.2")).toBeUndefined();
  });
});

describe("versionMatchesLearnRange", () => {
  it.each([
    ["4.2.1", ">=4.2", true],
    ["4.1.9", ">=4.2", false],
    ["4.0.2", "<4.1", true],
    ["4.1.0", "<4.1", false],
    ["4.1.3", ">=4.0 <4.2", true],
    ["4.2.1", ">=4.0 <4.2", false],
    ["4.7", "4.x", true],
    ["5.0", "4.x", false],
    ["4.9", "^4.2", true],
    ["5.0", "^4.2", false],
    ["4.2.7", "~4.2", true],
    ["4.3.0", "~4.2", false],
    ["4.2.3", "4.2", true],
    ["4.3", "4.2", false],
    ["2024.1", "2024", true],
    ["2023", "2024", false],
    ["365", "365", true],
    ["3.6", "<3 || >=3.5", true],
    ["4", "4.0", true],
    ["4", "=4.0.0", true],
    ["4", "<=4.0", true],
    ["5", "4.0", false],
  ] as const)("%s in %s is %s", (version, range, expected) => {
    expect(versionMatchesLearnRange(version, range)).toBe(expected);
  });

  it("reads an Office 16.x build as any Office 2016+ release, including Microsoft 365", () => {
    const excel = { appId: "excel" };
    expect(versionMatchesLearnRange("16.0.17928.20114", "365", excel)).toBe(true);
    expect(versionMatchesLearnRange("16.0.17928.20114", ">=2021", excel)).toBe(true);
    expect(versionMatchesLearnRange("16.0.17928.20114", "2013", excel)).toBe(false);
    expect(versionMatchesLearnRange("15.0.4569", "365", excel)).toBe(false);
    expect(versionMatchesLearnRange("16.0.17928", "365")).toBe(false);
    expect(versionMatchesLearnRange("16.2", "365", { appId: "blender" })).toBe(false);
  });

  it("reads neither an unversioned app nor an unreadable range", () => {
    expect(versionMatchesLearnRange("unknown", ">=4.2")).toBeUndefined();
    expect(versionMatchesLearnRange("4.2", "newest")).toBeUndefined();
  });
});

describe("buildLearnVersionDeltaPack", () => {
  it("does not report drift for Microsoft 365 Excel against a 365 course", () => {
    expect(
      buildLearnVersionDeltaPack({
        target: { appId: "excel", displayName: "Microsoft Excel", versionRange: "365" },
        discoveredApp: { appId: "excel", displayName: "Microsoft Excel", version: "16.0.17928" },
      }),
    ).toBeUndefined();
  });

  const target = { appId: "blender", displayName: "Blender", versionRange: ">=4.0 <4.2" };
  const blender = { appId: "blender", displayName: "Blender", version: "4.2.1" };

  it("explains drift and points the tutor at learn_propose_patch", () => {
    const pack = buildLearnVersionDeltaPack({ target, discoveredApp: blender });
    expect(pack).toBe(
      "Version drift: course targets Blender >=4.0 <4.2; learner runs 4.2.1. Translate " +
        "moved/renamed controls directly and suggest learn_propose_patch when step paths changed.",
    );
    expect(pack?.length).toBeLessThanOrEqual(400);
  });

  it("prefers the active step's range over the course's", () => {
    expect(
      buildLearnVersionDeltaPack({
        target,
        discoveredApp: blender,
        activeStep: { versionRange: ">=4.2" },
      }),
    ).toBeUndefined();
    expect(
      buildLearnVersionDeltaPack({
        target: { appId: "blender" },
        discoveredApp: blender,
        activeStep: { versionRange: "<4.1" },
      }),
    ).toContain("course targets Blender <4.1");
  });

  it("says nothing when versions match, a side is missing, or the apps differ", () => {
    expect(
      buildLearnVersionDeltaPack({ target, discoveredApp: { ...blender, version: "4.1.0" } }),
    ).toBeUndefined();
    expect(
      buildLearnVersionDeltaPack({ target, discoveredApp: { appId: "blender", displayName: "B" } }),
    ).toBeUndefined();
    expect(buildLearnVersionDeltaPack({ target, discoveredApp: undefined })).toBeUndefined();
    expect(
      buildLearnVersionDeltaPack({ target: { appId: "blender" }, discoveredApp: blender }),
    ).toBeUndefined();
    expect(
      buildLearnVersionDeltaPack({ target, discoveredApp: { ...blender, appId: "maya" } }),
    ).toBeUndefined();
  });
});
