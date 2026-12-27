import {
  type DesktopLearnOverlayState,
  type DesktopLearnQuickHelp,
  type DesktopLearnTargetLock,
  showsLearnObservationChrome,
} from "@heurel/contracts/ipc";
import type { LearnTwinRep } from "@heurel/contracts/learn";
import { deriveLearnNodeStatus, settleLearnTwinRep } from "@heurel/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";

import { rewardFor, type LearnRewardContext } from "./learnRewards";
import { learnTargetLockInputFromWindow } from "./learnHandsOn.logic";
import { isQuickHelpActive, quickHelpAfterNodeChange } from "./learnTutor.logic";

describe("§3.6 Client Persona Simulations", () => {
  it("Marcus / Coding: Quick Help clears across A->B->A, B passes owned, C stays assisted on Check-twice without Start Twin Rep", () => {
    const courseId = "ts-systems";
    let localQuickHelp: DesktopLearnQuickHelp | null = { courseId, nodeSlug: "node-a" };
    expect(
      isQuickHelpActive({ overlay: null, local: localQuickHelp, courseId, nodeSlug: "node-a" }),
    ).toBe(true);

    // Select B -> Quick Help clears; returning to A stays false.
    localQuickHelp = quickHelpAfterNodeChange(localQuickHelp, "node-b");
    expect(localQuickHelp).toBeNull();
    localQuickHelp = quickHelpAfterNodeChange(localQuickHelp, "node-a");
    expect(
      isQuickHelpActive({ overlay: null, local: localQuickHelp, courseId, nodeSlug: "node-a" }),
    ).toBe(false);

    // Pass B with no fragment hint -> owned.
    expect(
      deriveLearnNodeStatus({
        hasCheck: true,
        checkPassed: true,
        hintLevel: 1,
        locked: false,
      }),
    ).toBe("owned");

    // Rung-3 hint on C -> pass Rep 1 -> assisted; pressing Check again without Start Twin Rep stays assisted.
    const initialTwinRep: LearnTwinRep = {
      id: "twin-c",
      nodeSlug: "node-c",
      conceptTag: "retry",
      prompt: "Redo node C from memory.",
      status: "pending",
      createdAt: "2026-12-08T00:00:00.000Z",
    };
    const afterRep1 = settleLearnTwinRep(initialTwinRep, {
      nodeCheckPassed: true,
      ranAt: "2026-12-08T00:01:00.000Z",
    });
    expect(afterRep1.status).toBe("pending");
    expect(afterRep1.assistedPassAt).toBe("2026-12-08T00:01:00.000Z");
    expect(
      deriveLearnNodeStatus({
        hasCheck: true,
        checkPassed: true,
        hintLevel: 3,
        twinRep: afterRep1,
        locked: false,
      }),
    ).toBe("assisted");

    const afterSecondCheck = settleLearnTwinRep(afterRep1, {
      nodeCheckPassed: true,
      ranAt: "2026-12-08T00:02:00.000Z",
    });
    expect(afterSecondCheck.status).toBe("pending");
    expect(
      deriveLearnNodeStatus({
        hasCheck: true,
        checkPassed: true,
        hintLevel: 3,
        twinRep: afterSecondCheck,
        locked: false,
      }),
    ).toBe("assisted");
  });

  it("Priya / Excel: Quick Help -> assisted pass -> Start Twin Rep -> owned pass fires confetti exactly once", () => {
    const context: LearnRewardContext = {
      soundsEnabled: false,
      reducedMotion: false,
      hidden: false,
      surface: "studio",
    };
    const rep1 = settleLearnTwinRep(
      {
        id: "twin-excel",
        nodeSlug: "sumifs",
        conceptTag: "sumifs",
        prompt: "Write the SUMIFS formula from memory.",
        status: "pending",
        createdAt: "2026-12-08T00:00:00.000Z",
      },
      { nodeCheckPassed: true, ranAt: "2026-12-08T00:01:00.000Z" },
    );
    const statusAfterRep1 = deriveLearnNodeStatus({
      hasCheck: true,
      checkPassed: true,
      hintLevel: 3,
      twinRep: rep1,
      locked: false,
    });
    expect(statusAfterRep1).toBe("assisted");
    expect(
      rewardFor({ kind: "check", previous: "active", next: statusAfterRep1 }, context).confetti,
    ).toBe(false);

    // Start Twin Rep sets startedAt, then a later pass moves to owned and triggers confetti once.
    const started: LearnTwinRep = { ...rep1, startedAt: "2026-12-08T00:02:00.000Z" };
    const rep2 = settleLearnTwinRep(started, {
      nodeCheckPassed: true,
      ranAt: "2026-12-08T00:03:00.000Z",
    });
    expect(rep2.status).toBe("passed");
    const statusAfterRep2 = deriveLearnNodeStatus({
      hasCheck: true,
      checkPassed: true,
      hintLevel: 3,
      twinRep: rep2,
      locked: false,
    });
    expect(statusAfterRep2).toBe("owned");
    expect(
      rewardFor({ kind: "check", previous: statusAfterRep1, next: statusAfterRep2 }, context),
    ).toEqual({ sound: false, confetti: true });
    // Re-checking an already-owned node does not re-fire confetti.
    expect(rewardFor({ kind: "check", previous: "owned", next: "owned" }, context).confetti).toBe(
      false,
    );
  });

  it("Hannah / Figma: mastery with reduced motion off fires confetti cleanly on * -> owned", () => {
    const context: LearnRewardContext = {
      soundsEnabled: false,
      reducedMotion: false,
      hidden: false,
      surface: "studio",
    };
    expect(rewardFor({ kind: "check", previous: "active", next: "owned" }, context)).toEqual({
      sound: false,
      confetti: true,
    });
    expect(rewardFor({ kind: "check", previous: "active", next: "assisted" }, context)).toEqual({
      sound: false,
      confetti: false,
    });
  });

  it("Devon / AE + Notion: 30 beat steps + 2 sections + 1 owned yields sound 3 times; restart clears Quick Help while hintLevel 3 remains", () => {
    const context: LearnRewardContext = {
      soundsEnabled: true,
      reducedMotion: false,
      hidden: false,
      surface: "studio",
    };
    let soundCount = 0;
    for (let index = 0; index < 30; index += 1) {
      if (rewardFor({ kind: "beat-step" }, context).sound) soundCount += 1;
    }
    for (let index = 0; index < 2; index += 1) {
      if (rewardFor({ kind: "section-complete" }, context).sound) soundCount += 1;
    }
    if (rewardFor({ kind: "check", previous: "active", next: "owned" }, context).sound) {
      soundCount += 1;
    }
    expect(soundCount).toBe(3);

    // After restart, Quick Help is null, while server hintLevel 3 still gates mastery on Twin Rep.
    expect(
      isQuickHelpActive({
        overlay: { active: false, courseId: null, quickHelp: null },
        local: null,
        courseId: "ae-notion",
        nodeSlug: "formula-lab",
      }),
    ).toBe(false);
    expect(
      deriveLearnNodeStatus({
        hasCheck: true,
        checkPassed: true,
        hintLevel: 3,
        twinRep: {
          status: "pending",
          assistedPassAt: "2026-12-08T00:01:00.000Z",
        },
        locked: false,
      }),
    ).toBe("assisted");
  });

  it("Samira / Concept: starts with no Snap chrome, Attach shows it, Detach hides it, reduced motion has 0 confetti", () => {
    type Overlay = Pick<DesktopLearnOverlayState, "targetLock" | "targetSurface">;
    const started: Overlay = { targetLock: null, targetSurface: "concept" };
    expect(showsLearnObservationChrome(started)).toBe(false);

    const attachInput = learnTargetLockInputFromWindow({
      id: "hwnd:610",
      appName: "GeoGebra",
      title: "GeoGebra Classic - slope.ggb",
      processId: 9010,
      platform: "windows",
    });
    expect(attachInput).toEqual({
      windowId: "hwnd:610",
      appName: "GeoGebra",
      windowTitleContains: "GeoGebra Classic - slope.ggb",
      processId: 9010,
    });
    const lock: DesktopLearnTargetLock = { ...attachInput, connected: true };
    const attached: Overlay = { ...started, targetLock: lock };
    expect(showsLearnObservationChrome(attached)).toBe(true);

    const detached: Overlay = { ...attached, targetLock: null };
    expect(showsLearnObservationChrome(detached)).toBe(false);

    const context: LearnRewardContext = {
      soundsEnabled: false,
      reducedMotion: true,
      hidden: false,
      surface: "studio",
    };
    expect(rewardFor({ kind: "check", previous: "active", next: "owned" }, context)).toEqual({
      sound: false,
      confetti: false,
    });
  });
});
