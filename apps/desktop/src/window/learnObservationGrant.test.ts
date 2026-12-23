import { assert, describe, it } from "@effect/vitest";

import {
  canGrantLearnObservationSession,
  evaluateObservationGrant,
  normalizeTitleKey,
  type EvaluateObservationGrantInput,
  type LearnObservationGrant,
  type LiveObservationTarget,
} from "./learnObservationGrant.ts";

describe("learnObservationGrant", () => {
  // G1
  describe("normalizeTitleKey", () => {
    it("normalizes Excel M365 AutoSave variants to the same document key", () => {
      const base = normalizeTitleKey("Practice.xlsx - Excel");
      assert.equal(base, "practice.xlsx - excel");
      assert.equal(normalizeTitleKey("Practice.xlsx - Saving... - Excel"), base);
      assert.equal(normalizeTitleKey("Practice.xlsx - Saving… - Excel"), base);
      assert.equal(normalizeTitleKey("Practice.xlsx - Saved to OneDrive - Excel"), base);
      assert.equal(normalizeTitleKey("Practice.xlsx - Saved - Excel"), base);
      assert.notEqual(normalizeTitleKey("Payroll_Q3.xlsx - Excel"), base);
    });

    it("strips unread counters, dirty markers, Not Responding, and Edited suffixes", () => {
      assert.equal(
        normalizeTitleKey("(3) Formula Lab – Notion"),
        normalizeTitleKey("(99+) Formula Lab – Notion"),
      );
      assert.equal(
        normalizeTitleKey("● retry.ts - proj - Visual Studio Code"),
        "retry.ts - proj - visual studio code",
      );
      assert.equal(normalizeTitleKey("• notes.md*"), "notes.md");
      assert.equal(
        normalizeTitleKey("Blender [C:\\a\\crate.blend]* (Not Responding)"),
        "blender [c:\\a\\crate.blend]",
      );
      assert.equal(normalizeTitleKey("Design Deck – Edited"), "design deck");
      assert.equal(normalizeTitleKey("Design Deck — Edited"), "design deck");
      assert.equal(normalizeTitleKey("Design Deck - Edited"), "design deck");
      assert.equal(normalizeTitleKey("  spaced   out   title  "), "spaced out title");
    });

    it("normalizes Unicode to NFC and uses ASCII/JS lowercase (preserving Turkish I)", () => {
      const decomposed = "Cafe\u0301.xlsx";
      const composed = "Caf\u00e9.xlsx";
      assert.equal(normalizeTitleKey(decomposed), normalizeTitleKey(composed));
      assert.equal(normalizeTitleKey("I"), "i");
      assert.notEqual(normalizeTitleKey("I"), "ı");
    });
  });

  // G2-G4, MT1
  describe("canGrantLearnObservationSession", () => {
    it("allows session grants only when all 4 identity conditions hold", () => {
      assert.isTrue(
        canGrantLearnObservationSession({
          windowId: "hwnd:1001",
          hasRealTitle: true,
          foregroundKnown: true,
          surface: "desktop",
        }),
      );
      assert.isTrue(
        canGrantLearnObservationSession({
          windowId: "cgwin:41",
          hasRealTitle: true,
          foregroundKnown: true,
          surface: "desktop",
        }),
      );
      // Non-numeric / Hyprland / missing ID
      assert.isFalse(
        canGrantLearnObservationSession({
          windowId: undefined,
          hasRealTitle: true,
          foregroundKnown: true,
          surface: "desktop",
        }),
      );
      assert.isFalse(
        canGrantLearnObservationSession({
          windowId: "0x3c4d",
          hasRealTitle: true,
          foregroundKnown: true,
          surface: "desktop",
        }),
      );
      // macOS empty kCGWindowName fallback
      assert.isFalse(
        canGrantLearnObservationSession({
          windowId: "cgwin:41",
          hasRealTitle: false,
          foregroundKnown: true,
          surface: "desktop",
        }),
      );
      // Wayland / unknown foreground
      assert.isFalse(
        canGrantLearnObservationSession({
          windowId: "hwnd:1001",
          hasRealTitle: true,
          foregroundKnown: false,
          surface: "desktop",
        }),
      );
      // Non-desktop client host surfaces
      for (const surface of ["web", "mobile"] as const) {
        assert.isFalse(
          canGrantLearnObservationSession({
            windowId: "hwnd:1001",
            hasRealTitle: true,
            foregroundKnown: true,
            surface,
          }),
          surface,
        );
      }
    });
  });

  describe("evaluateObservationGrant", () => {
    const liveTarget: LiveObservationTarget = {
      windowId: "hwnd:42",
      processId: 1200,
      appName: "Code",
      title: "retry.ts - proj - Visual Studio Code",
      hasRealTitle: true,
    };

    const grant: LearnObservationGrant = {
      windowId: "hwnd:42",
      processId: 1200,
      appName: "Visual Studio Code",
      normalizedTitleKey: normalizeTitleKey(liveTarget.title),
      grantedAt: "2026-12-08T00:00:00.000Z",
    };

    const baseInput: EvaluateObservationGrantInput = {
      grant,
      liveTarget,
      foregroundWindowId: "hwnd:42",
      learnOverlayWindowIds: ["hwnd:900", "hwnd:901"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    };

    it("captures when grant matches and target or Learn overlay is foreground", () => {
      assert.deepEqual(evaluateObservationGrant(baseInput), { decision: "capture" });
      assert.deepEqual(evaluateObservationGrant({ ...baseInput, foregroundWindowId: "hwnd:900" }), {
        decision: "capture",
      });
      assert.deepEqual(evaluateObservationGrant({ ...baseInput, foregroundWindowId: "hwnd:901" }), {
        decision: "capture",
      });
    });

    it("asks with not-foreground when the main Heurel window or another app is in front", () => {
      assert.deepEqual(evaluateObservationGrant({ ...baseInput, foregroundWindowId: "hwnd:777" }), {
        decision: "ask",
        reason: "not-foreground",
        liveTitle: liveTarget.title,
        appName: liveTarget.appName,
        canGrantSession: true,
      });
      assert.deepEqual(evaluateObservationGrant({ ...baseInput, foregroundWindowId: null }), {
        decision: "ask",
        reason: "not-foreground",
        liveTitle: liveTarget.title,
        appName: liveTarget.appName,
        canGrantSession: true,
      });
    });

    it("asks with window-gone when liveTarget is null", () => {
      assert.deepEqual(evaluateObservationGrant({ ...baseInput, liveTarget: null }), {
        decision: "ask",
        reason: "window-gone",
        canGrantSession: false,
      });
    });

    it("asks with document-changed on title switch, windowId change, app mismatch, or HWND reuse PID drift", () => {
      // Tab/file switch inside same window
      assert.deepEqual(
        evaluateObservationGrant({
          ...baseInput,
          liveTarget: { ...liveTarget, title: ".env.local - proj - Visual Studio Code" },
        }),
        {
          decision: "ask",
          reason: "document-changed",
          liveTitle: ".env.local - proj - Visual Studio Code",
          appName: liveTarget.appName,
          canGrantSession: true,
        },
      );
      // HWND reuse: same hwnd:42, different PID
      assert.deepEqual(
        evaluateObservationGrant({
          ...baseInput,
          liveTarget: { ...liveTarget, processId: 9999 },
        }),
        {
          decision: "ask",
          reason: "document-changed",
          liveTitle: liveTarget.title,
          appName: liveTarget.appName,
          canGrantSession: true,
        },
      );
      // PID presence mismatch (one defined, one undefined)
      assert.deepEqual(
        evaluateObservationGrant({
          ...baseInput,
          liveTarget: { ...liveTarget, processId: undefined },
        }),
        {
          decision: "ask",
          reason: "document-changed",
          liveTitle: liveTarget.title,
          appName: liveTarget.appName,
          canGrantSession: true,
        },
      );
      // Different app name
      assert.deepEqual(
        evaluateObservationGrant({
          ...baseInput,
          liveTarget: { ...liveTarget, appName: "Notepad" },
        }),
        {
          decision: "ask",
          reason: "document-changed",
          liveTitle: liveTarget.title,
          appName: "Notepad",
          canGrantSession: true,
        },
      );
      // Different windowId
      assert.deepEqual(
        evaluateObservationGrant({
          ...baseInput,
          liveTarget: { ...liveTarget, windowId: "hwnd:43" },
        }),
        {
          decision: "ask",
          reason: "document-changed",
          liveTitle: liveTarget.title,
          appName: liveTarget.appName,
          canGrantSession: true,
        },
      );
    });

    it("handles minimized, foreground-unknown (Wayland), macOS empty title, and no-grant branches", () => {
      assert.deepEqual(evaluateObservationGrant({ ...baseInput, minimized: true }), {
        decision: "ask",
        reason: "minimized",
        liveTitle: liveTarget.title,
        appName: liveTarget.appName,
        canGrantSession: true,
      });

      assert.deepEqual(evaluateObservationGrant({ ...baseInput, foregroundKnown: false }), {
        decision: "ask",
        reason: "foreground-unknown",
        liveTitle: liveTarget.title,
        appName: liveTarget.appName,
        canGrantSession: false,
      });

      assert.deepEqual(evaluateObservationGrant({ ...baseInput, grant: null }), {
        decision: "ask",
        reason: "no-grant",
        liveTitle: liveTarget.title,
        appName: liveTarget.appName,
        canGrantSession: true,
      });

      // macOS empty kCGWindowName fallback disables session grant
      assert.deepEqual(
        evaluateObservationGrant({
          ...baseInput,
          grant: null,
          liveTarget: {
            windowId: "cgwin:41",
            processId: 500,
            appName: "Figma",
            title: "Figma",
            hasRealTitle: false,
          },
          foregroundWindowId: "cgwin:41",
        }),
        {
          decision: "ask",
          reason: "no-grant",
          liveTitle: "Figma",
          appName: "Figma",
          canGrantSession: false,
        },
      );
    });
  });
});
