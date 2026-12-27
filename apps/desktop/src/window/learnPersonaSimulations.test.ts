import { assert, describe, it } from "@effect/vitest";
import {
  type DesktopLearnTargetLock,
  type DesktopLearnTargetWindow,
  showsLearnObservationChrome,
} from "@heurel/contracts/ipc";
import type * as Electron from "electron";

import {
  matchDesktopCapturerSource,
  parseMacTargetWindows,
  resolveStartTargetLock,
} from "../snapShot/learnTargetLock.ts";
import {
  canGrantLearnObservationSession,
  evaluateObservationGrant,
  normalizeTitleKey,
  type LearnObservationGrant,
} from "./learnObservationGrant.ts";
import {
  createInitialDesktopLearnOverlayState,
  setObservationGrantState,
  setTargetLockState,
  startHandsOnState,
} from "./learnOverlayMachine.ts";

function fakeCapturerSource(id: string, name: string): Electron.DesktopCapturerSource {
  return { id, name } as unknown as Electron.DesktopCapturerSource;
}

function makeGrant(input: {
  readonly windowId: string;
  readonly processId: number | undefined;
  readonly appName: string;
  readonly title: string;
}): LearnObservationGrant {
  return {
    windowId: input.windowId,
    processId: input.processId,
    appName: input.appName,
    normalizedTitleKey: normalizeTitleKey(input.title),
    grantedAt: "2026-12-08T00:00:00.000Z",
  };
}

describe("§3.6 Desktop Persona Simulations", () => {
  it("Marcus / Coding: dirty marker captures, switching to .env.local triggers document-changed", () => {
    const grant = makeGrant({
      windowId: "hwnd:101",
      processId: 4001,
      appName: "Visual Studio Code",
      title: "● retry.ts - proj - Visual Studio Code",
    });

    // Clean save without dirty dot keeps capturing under the same grant.
    assert.deepEqual(
      evaluateObservationGrant({
        grant,
        liveTarget: {
          windowId: "hwnd:101",
          processId: 4001,
          appName: "Code",
          title: "retry.ts - proj - Visual Studio Code",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:101",
        learnOverlayWindowIds: ["hwnd:900"],
        minimized: false,
        foregroundKnown: true,
        surface: "desktop",
      }),
      { decision: "capture" },
    );

    // Switching tabs to .env.local must re-prompt as document-changed.
    const switched = evaluateObservationGrant({
      grant,
      liveTarget: {
        windowId: "hwnd:101",
        processId: 4001,
        appName: "Code",
        title: ".env.local - proj - Visual Studio Code",
        hasRealTitle: true,
      },
      foregroundWindowId: "hwnd:101",
      learnOverlayWindowIds: ["hwnd:900"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    });
    assert.deepEqual(switched, {
      decision: "ask",
      reason: "document-changed",
      liveTitle: ".env.local - proj - Visual Studio Code",
      appName: "Code",
      canGrantSession: true,
    });
  });

  it("Priya / Excel: 5x AutoSave cycling captures with 0 chips, Payroll_Q3.xlsx is never matched or auto-captured", () => {
    const grant = makeGrant({
      windowId: "hwnd:201",
      processId: 5001,
      appName: "Excel",
      title: "Practice.xlsx - Saved to OneDrive - Excel",
    });

    const autoSaveTitles = [
      "Practice.xlsx - Saving... - Excel",
      "Practice.xlsx - Saved - Excel",
      "Practice.xlsx - Saved to OneDrive - Excel",
      "Practice.xlsx - Saving… - Excel",
      "Practice.xlsx - Excel",
    ];
    for (const title of autoSaveTitles) {
      assert.deepEqual(
        evaluateObservationGrant({
          grant,
          liveTarget: {
            windowId: "hwnd:201",
            processId: 5001,
            appName: "EXCEL",
            title,
            hasRealTitle: true,
          },
          foregroundWindowId: "hwnd:201",
          learnOverlayWindowIds: ["hwnd:900"],
          minimized: false,
          foregroundKnown: true,
          surface: "desktop",
        }),
        { decision: "capture" },
        title,
      );
    }

    // Foreground moves to Payroll_Q3.xlsx (different HWND) -> paused as not-foreground.
    const payrollInFront = evaluateObservationGrant({
      grant,
      liveTarget: {
        windowId: "hwnd:201",
        processId: 5001,
        appName: "EXCEL",
        title: "Practice.xlsx - Saved - Excel",
        hasRealTitle: true,
      },
      foregroundWindowId: "hwnd:202",
      learnOverlayWindowIds: ["hwnd:900"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    });
    assert.equal(payrollInFront.decision, "ask");
    if (payrollInFront.decision === "ask") {
      assert.equal(payrollInFront.reason, "not-foreground");
    }

    // If Practice.xlsx is closed, only Payroll_Q3.xlsx exists: window-gone AND never matched.
    assert.deepEqual(
      evaluateObservationGrant({
        grant,
        liveTarget: null,
        foregroundWindowId: "hwnd:202",
        learnOverlayWindowIds: ["hwnd:900"],
        minimized: false,
        foregroundKnown: true,
        surface: "desktop",
      }),
      { decision: "ask", reason: "window-gone", canGrantSession: false },
    );
    const lock: DesktopLearnTargetLock = {
      appName: "Excel",
      windowId: "hwnd:201",
      processId: 5001,
      connected: true,
      lastSeenTitle: "Practice.xlsx - Saved to OneDrive - Excel",
    };
    const matched = matchDesktopCapturerSource(
      [fakeCapturerSource("window:202:0", "Payroll_Q3.xlsx - Excel")],
      undefined,
      lock,
    );
    assert.isUndefined(matched);
  });

  it("Mateo / Blender: Save As prompts once, then dirty + Not Responding + transient render popup resume cleanly", () => {
    let grant = makeGrant({
      windowId: "hwnd:301",
      processId: 6001,
      appName: "Blender",
      title: "Blender [C:\\a\\untitled.blend]",
    });

    // Save As crate.blend triggers 1 ask (document-changed).
    const saveAs = evaluateObservationGrant({
      grant,
      liveTarget: {
        windowId: "hwnd:301",
        processId: 6001,
        appName: "Blender",
        title: "Blender [C:\\a\\crate.blend]",
        hasRealTitle: true,
      },
      foregroundWindowId: "hwnd:301",
      learnOverlayWindowIds: ["hwnd:900"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    });
    assert.equal(saveAs.decision, "ask");
    if (saveAs.decision === "ask") assert.equal(saveAs.reason, "document-changed");

    // Re-grant on crate.blend.
    grant = makeGrant({
      windowId: "hwnd:301",
      processId: 6001,
      appName: "Blender",
      title: "Blender [C:\\a\\crate.blend]",
    });

    // Render popup comes to front -> not-foreground (grant stays paused, not deleted).
    const popupInFront = evaluateObservationGrant({
      grant,
      liveTarget: {
        windowId: "hwnd:301",
        processId: 6001,
        appName: "Blender",
        title: "Blender [C:\\a\\crate.blend]*",
        hasRealTitle: true,
      },
      foregroundWindowId: "hwnd:399",
      learnOverlayWindowIds: ["hwnd:900"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    });
    assert.equal(popupInFront.decision, "ask");
    if (popupInFront.decision === "ask") assert.equal(popupInFront.reason, "not-foreground");

    // Render popup closes; 5 edits toggling * and (Not Responding) all capture with 0 prompts.
    const editTitles = [
      "Blender [C:\\a\\crate.blend]*",
      "Blender [C:\\a\\crate.blend]* (Not Responding)",
      "Blender [C:\\a\\crate.blend]",
      "Blender [C:\\a\\crate.blend] (Not Responding)",
      "Blender [C:\\a\\crate.blend]*",
    ];
    for (const title of editTitles) {
      assert.deepEqual(
        evaluateObservationGrant({
          grant,
          liveTarget: {
            windowId: "hwnd:301",
            processId: 6001,
            appName: "Blender",
            title,
            hasRealTitle: true,
          },
          foregroundWindowId: "hwnd:301",
          learnOverlayWindowIds: ["hwnd:900"],
          minimized: false,
          foregroundKnown: true,
          surface: "desktop",
        }),
        { decision: "capture" },
        title,
      );
    }
  });

  it("Hannah / Figma (macOS): parses 2 CG windows, page switch captures, Client NDA tab switch asks document-changed", () => {
    const cgFixture = JSON.stringify([
      {
        id: 41,
        ownerPid: 7001,
        ownerName: "Figma",
        title: "Design System Kit – Figma",
        layer: 0,
        alpha: 1,
        bounds: { x: 0, y: 25, width: 1440, height: 875 },
        appPath: "/Applications/Figma.app",
      },
      {
        id: 42,
        ownerPid: 7001,
        ownerName: "Figma",
        title: "Client NDA – Figma",
        layer: 0,
        alpha: 1,
        bounds: { x: 40, y: 60, width: 1440, height: 875 },
        appPath: "/Applications/Figma.app",
      },
    ]);
    const windows = parseMacTargetWindows(cgFixture, 99999);
    assert.equal(windows.length, 2);
    const locked = windows.find((win) => win.id === "cgwin:41");
    assert.isDefined(locked);

    const grant = makeGrant({
      windowId: locked!.id,
      processId: locked!.processId,
      appName: locked!.appName,
      title: locked!.title,
    });

    // Switching pages inside the same Figma file leaves the window title unchanged -> capture.
    assert.deepEqual(
      evaluateObservationGrant({
        grant,
        liveTarget: {
          windowId: "cgwin:41",
          processId: 7001,
          appName: "Figma",
          title: "Design System Kit – Figma",
          hasRealTitle: true,
        },
        foregroundWindowId: "cgwin:41",
        learnOverlayWindowIds: ["cgwin:910"],
        minimized: false,
        foregroundKnown: true,
        surface: "desktop",
      }),
      { decision: "capture" },
    );

    // Switching tabs to Client NDA inside cgwin:41 -> ask: document-changed.
    const nda = evaluateObservationGrant({
      grant,
      liveTarget: {
        windowId: "cgwin:41",
        processId: 7001,
        appName: "Figma",
        title: "Client NDA – Figma",
        hasRealTitle: true,
      },
      foregroundWindowId: "cgwin:41",
      learnOverlayWindowIds: ["cgwin:910"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    });
    assert.deepEqual(nda, {
      decision: "ask",
      reason: "document-changed",
      liveTitle: "Client NDA – Figma",
      appName: "Figma",
      canGrantSession: true,
    });
  });

  it("Devon / AE + Notion: unread counter and dirty marker capture, alt-tab to Discord pauses and resumes cleanly", () => {
    const aeGrant = makeGrant({
      windowId: "hwnd:501",
      processId: 8001,
      appName: "AfterFX",
      title: "proj.aep *",
    });
    const notionGrant = makeGrant({
      windowId: "hwnd:502",
      processId: 8002,
      appName: "Notion",
      title: "(3) Formula Lab – Notion",
    });

    // Dirty marker cleared on AE -> capture.
    assert.deepEqual(
      evaluateObservationGrant({
        grant: aeGrant,
        liveTarget: {
          windowId: "hwnd:501",
          processId: 8001,
          appName: "AfterFX",
          title: "proj.aep",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:501",
        learnOverlayWindowIds: ["hwnd:900"],
        minimized: false,
        foregroundKnown: true,
        surface: "desktop",
      }),
      { decision: "capture" },
    );

    // Unread counter bump (3) -> (4) on Notion -> capture.
    assert.deepEqual(
      evaluateObservationGrant({
        grant: notionGrant,
        liveTarget: {
          windowId: "hwnd:502",
          processId: 8002,
          appName: "Notion",
          title: "(4) Formula Lab – Notion",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:502",
        learnOverlayWindowIds: ["hwnd:900"],
        minimized: false,
        foregroundKnown: true,
        surface: "desktop",
      }),
      { decision: "capture" },
    );

    // Alt-tab to Discord pauses Notion grant as not-foreground.
    const discord = evaluateObservationGrant({
      grant: notionGrant,
      liveTarget: {
        windowId: "hwnd:502",
        processId: 8002,
        appName: "Notion",
        title: "(4) Formula Lab – Notion",
        hasRealTitle: true,
      },
      foregroundWindowId: "hwnd:888",
      learnOverlayWindowIds: ["hwnd:900"],
      minimized: false,
      foregroundKnown: true,
      surface: "desktop",
    });
    assert.equal(discord.decision, "ask");
    if (discord.decision === "ask") assert.equal(discord.reason, "not-foreground");

    // Alt-tab back to Notion resumes capture with 0 re-grant.
    assert.deepEqual(
      evaluateObservationGrant({
        grant: notionGrant,
        liveTarget: {
          windowId: "hwnd:502",
          processId: 8002,
          appName: "Notion",
          title: "(4) Formula Lab – Notion",
          hasRealTitle: true,
        },
        foregroundWindowId: "hwnd:502",
        learnOverlayWindowIds: ["hwnd:900"],
        minimized: false,
        foregroundKnown: true,
        surface: "desktop",
      }),
      { decision: "capture" },
    );
  });

  it("Samira / Math + Physics: a concept course never auto-attaches Blender; Attach GeoGebra grants, Detach revokes", () => {
    const blender: DesktopLearnTargetWindow = {
      id: "hwnd:601",
      appName: "blender",
      title: "Blender 4.2 - donut.blend",
      processId: 9001,
      platform: "windows",
    };
    const geogebra: DesktopLearnTargetWindow = {
      id: "hwnd:610",
      appName: "GeoGebra",
      title: "GeoGebra Classic - slope.ggb",
      processId: 9010,
      platform: "windows",
    };

    // Blender is open, but a concept course has nothing to practice in, so nothing is picked.
    assert.isNull(resolveStartTargetLock(null, [blender, geogebra], { targetSurface: "concept" }));
    const started = startHandsOnState(createInitialDesktopLearnOverlayState("win32"), {
      workspaceRoot: "D:/samira/physics",
      courseId: "kinematics",
      targetSurface: "concept",
    });
    assert.isNull(started.targetLock);
    assert.isFalse(showsLearnObservationChrome(started));

    // Attach a window… → GeoGebra shows Snap chrome and may take a session grant.
    const attached = setTargetLockState(started, {
      windowId: geogebra.id,
      appName: geogebra.appName,
      windowTitleContains: geogebra.title,
      processId: 9010,
    });
    assert.isTrue(showsLearnObservationChrome(attached));
    const surface = "desktop" as const;
    assert.isTrue(
      canGrantLearnObservationSession({
        windowId: geogebra.id,
        hasRealTitle: true,
        foregroundKnown: true,
        surface,
      }),
    );
    const grant = makeGrant({
      windowId: geogebra.id,
      processId: 9010,
      appName: "GeoGebra",
      title: geogebra.title,
    });
    assert.deepEqual(
      evaluateObservationGrant({
        grant,
        liveTarget: {
          windowId: geogebra.id,
          processId: 9010,
          appName: "GeoGebra",
          title: geogebra.title,
          hasRealTitle: true,
        },
        foregroundWindowId: geogebra.id,
        learnOverlayWindowIds: ["hwnd:900"],
        minimized: false,
        foregroundKnown: true,
        surface,
      }),
      { decision: "capture" },
    );
    const granted = setObservationGrantState(attached, {
      appName: "GeoGebra",
      title: geogebra.title,
    });
    assert.isNotNull(granted.observationGrant);

    // Detach window → the lock and its grant go together and the chrome disappears.
    const detached = setTargetLockState(granted, null);
    assert.isNull(detached.targetLock);
    assert.isUndefined(detached.observationGrant);
    assert.isFalse(showsLearnObservationChrome(detached));
  });
});
