import type {
  LearnCheckResult,
  LearnEvidenceEntry,
  LearnNodeDocument,
  LearnTwinRep,
} from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnHintRungs,
  canCheckLearnNode,
  deriveLearnNotchRestingState,
  hasLearnServerCheck,
  isLearnObservationCheck,
  isLearnCheckPassing,
  isLearnNativeAppExercise,
  joinLearnWorkspacePath,
  learnActiveStep,
  learnStepInPlay,
  learnCheckCriteria,
  learnEvidenceQuizAttemptAt,
  learnStepCue,
  learnNativeAppName,
  learnStepProgress,
  learnStepShortcut,
  parseLearnCheckOutputCriteria,
  learnTwinRepCheckCriteria,
  learnTwinRepStage,
  nextLearnModuleSlug,
  nextLearnNotchTab,
  resolveHandsOnTargetLockInput,
  tallyLearnCheck,
  ungradedCheck,
} from "./learnHandsOn.logic";

const check = (passed: boolean): LearnCheckResult => ({
  passed,
  exitCode: passed ? 0 : 1,
  output: "",
  truncated: false,
  usedDirenv: false,
  ranAt: "2026-11-28T00:00:00.000Z",
});

const pendingTwinRep: LearnTwinRep = {
  id: "t1",
  nodeSlug: "bevel",
  conceptTag: "bevel",
  prompt: "Bevel a fresh cube",
  status: "pending",
  createdAt: "2026-11-28T00:00:00.000Z",
};

describe("learnEvidenceQuizAttemptAt", () => {
  it("only links a check with one exact recorded quiz attempt", () => {
    const entry: LearnEvidenceEntry = {
      id: "first-check",
      nodeSlug: "bevel",
      kind: "check_result",
      observedAt: "2026-11-28T00:00:00.000Z",
      verdict: "supports",
      assessor: "deterministic",
      assistance: "none",
      environmentValid: true,
    };
    const node: Pick<LearnNodeDocument, "slug" | "quiz" | "quizAttempts" | "evidence"> = {
      slug: entry.nodeSlug,
      quiz: {
        questions: [
          {
            id: "q1",
            kind: "single-choice",
            prompt: "Which edge is beveled?",
            options: ["Selected", "Hidden"],
            correctIndices: [0],
            explanation: "The operation acts on the selected edge.",
          },
        ],
      },
      quizAttempts: [
        { ranAt: entry.observedAt, passed: true, answers: [{ questionId: "q1", passed: true }] },
      ],
      evidence: [entry],
    };

    expect(learnEvidenceQuizAttemptAt(node, entry)).toBe(entry.observedAt);
    expect(learnEvidenceQuizAttemptAt({ ...node, quizAttempts: [] }, entry)).toBeUndefined();
    expect(learnEvidenceQuizAttemptAt({ ...node, kind: "article" }, entry)).toBeUndefined();
    expect(
      learnEvidenceQuizAttemptAt(
        { ...node, evidence: [entry, { ...entry, id: "other-check" }] },
        entry,
      ),
    ).toBeUndefined();
  });
});

describe("deriveLearnNotchRestingState", () => {
  const base = { node: null, targetLock: null, checking: false, focusRunning: false };

  it("ranks a running check, then a lost window, above the check result", () => {
    const node = { lastCheck: check(false) };
    expect(deriveLearnNotchRestingState({ ...base, node, checking: true })).toBe("checking");
    expect(deriveLearnNotchRestingState({ ...base, node, targetLock: { connected: false } })).toBe(
      "target-lost",
    );
    expect(deriveLearnNotchRestingState({ ...base, node })).toBe("failing");
  });

  it("reports a failed recheck while the prior pass still holds mastery", () => {
    const node = { lastCheck: check(true), lastRecheckFailure: check(false) };
    expect(deriveLearnNotchRestingState({ ...base, node })).toBe("failing");
    expect(isLearnCheckPassing(node)).toBe(false);
    expect(tallyLearnCheck(node)).toEqual({ passed: 0, total: 1 });
  });

  it("drops the Twin-Rep prompt after a pass and cues it until then", () => {
    expect(
      deriveLearnNotchRestingState({
        ...base,
        node: { lastCheck: check(true), twinRep: pendingTwinRep },
      }),
    ).toBe("passing");
    expect(deriveLearnNotchRestingState({ ...base, node: { twinRep: pendingTwinRep } })).toBe(
      "twin-rep-cue",
    );
  });

  it("fails while Rep 2 fails, even after Rep 1 passed", () => {
    const failedTwin = { ...pendingTwinRep, lastCheck: check(false) };
    expect(
      deriveLearnNotchRestingState({
        ...base,
        node: { lastCheck: check(true), twinRep: failedTwin },
      }),
    ).toBe("failing");
    expect(
      deriveLearnNotchRestingState({
        ...base,
        node: { lastCheck: check(true), twinRep: { ...failedTwin, status: "passed" } },
      }),
    ).toBe("passing");
  });

  it("celebrates a clean pass with no Twin-Rep left", () => {
    expect(deriveLearnNotchRestingState({ ...base, node: { lastCheck: check(true) } })).toBe(
      "passing",
    );
  });

  it("falls back to focus, then the lock, then idle", () => {
    expect(
      deriveLearnNotchRestingState({
        ...base,
        focusRunning: true,
        targetLock: { connected: true },
      }),
    ).toBe("focus-running");
    expect(deriveLearnNotchRestingState({ ...base, targetLock: { connected: true } })).toBe(
      "target-locked",
    );
    expect(deriveLearnNotchRestingState(base)).toBe("idle");
  });
});

describe("nextLearnModuleSlug", () => {
  const nodes = [
    { slug: "a", status: "owned" },
    { slug: "b", status: "owned" },
    { slug: "c", status: "locked" },
    { slug: "d", status: "active" },
    { slug: "e", status: "assisted" },
  ] as const;

  it("goes on to the next open, unowned module, wrapping to earlier ones", () => {
    expect(nextLearnModuleSlug(nodes, "b")).toBe("d");
    expect(nextLearnModuleSlug(nodes, "d")).toBe("e");
    expect(nextLearnModuleSlug(nodes, "e")).toBe("d");
    expect(nextLearnModuleSlug(nodes, null)).toBe("d");
  });

  it("finds nothing once every open module is owned", () => {
    expect(nextLearnModuleSlug(nodes.slice(0, 3), "a")).toBeNull();
  });

  it("follows routeGoal and core spine priorities on DAG courses", () => {
    const dag = [
      { slug: "basics", status: "owned", role: "core" },
      { slug: "side-tips", status: "active", role: "side", prerequisites: ["basics"] },
      { slug: "modeling", status: "active", role: "core", prerequisites: ["basics"] },
      { slug: "capstone", status: "locked", role: "capstone", prerequisites: ["modeling"] },
    ] as const;

    // Default spine prefers core progression over optional side missions.
    expect(nextLearnModuleSlug(dag, "basics")).toBe("modeling");
    // Explicit route goal prioritizes the chosen side mission's route.
    expect(nextLearnModuleSlug(dag, "basics", { routeGoal: "side-tips" })).toBe("side-tips");
    // Explicit recommendedGoal steers progression when no routeGoal is active.
    expect(nextLearnModuleSlug(dag, "basics", { recommendedGoal: "side-tips" })).toBe("side-tips");
    // Never returns currentSlug itself even while still active.
    expect(nextLearnModuleSlug(dag, "modeling")).toBe("side-tips");
  });
});

describe("joinLearnWorkspacePath", () => {
  it("joins onto the workspace's own separator", () => {
    expect(joinLearnWorkspacePath("/w/repo/", "src/a.ts")).toBe("/w/repo/src/a.ts");
    expect(joinLearnWorkspacePath("D:\\repo", "src/a.ts")).toBe("D:\\repo\\src\\a.ts");
  });
});

describe("tallyLearnCheck", () => {
  it("counts criteria, or the check itself when there are none", () => {
    expect(
      tallyLearnCheck({
        lastCheck: check(false),
        lastCheckCriteria: [
          { label: "Scale applied", passed: true },
          { label: "Weighted normal", passed: false },
          { label: "Segments", passed: true },
        ],
      }),
    ).toEqual({ passed: 2, total: 3 });
    expect(tallyLearnCheck({ lastCheck: check(true) })).toEqual({ passed: 1, total: 1 });
    expect(tallyLearnCheck({})).toBeNull();
  });

  it("counts pass/fail lines a shell check printed when no criteria were reported", () => {
    const lastCheck = { ...check(false), output: "PASS src/a.test.ts\nFAIL src/b.test.ts\n" };
    expect(tallyLearnCheck({ lastCheck })).toEqual({ passed: 1, total: 2 });
  });

  it("adds Rep 2 to the count, as one item until its own check prints lines", () => {
    const criteria = [{ label: "Scale applied", passed: true }];
    expect(
      tallyLearnCheck({
        lastCheck: check(true),
        lastCheckCriteria: criteria,
        twinRep: pendingTwinRep,
      }),
    ).toEqual({ passed: 1, total: 2 });
    const twinRep = {
      ...pendingTwinRep,
      lastCheck: { ...check(false), output: "PASS unwrapAll empty\nFAIL unwrapAll mixed\n" },
    };
    expect(
      tallyLearnCheck({ lastCheck: check(true), lastCheckCriteria: criteria, twinRep }),
    ).toEqual({ passed: 2, total: 3 });
    expect(tallyLearnCheck({ twinRep })).toBeNull();
  });
});

describe("learnTwinRepCheckCriteria and isLearnCheckPassing", () => {
  it("shows Rep 2 pending until it runs, then its own result lines", () => {
    expect(learnTwinRepCheckCriteria({})).toBeNull();
    expect(learnTwinRepCheckCriteria({ twinRep: pendingTwinRep })).toEqual({
      state: "pending",
      prompt: "Bevel a fresh cube",
      criteria: [],
      lastCheck: undefined,
    });
    const failed = { ...check(false), output: "FAIL label(true): expected flag(on)\n" };
    expect(
      learnTwinRepCheckCriteria({ twinRep: { ...pendingTwinRep, lastCheck: failed } }),
    ).toMatchObject({
      state: "failed",
      criteria: [{ label: "label(true): expected flag(on)", passed: false }],
    });
    expect(
      learnTwinRepCheckCriteria({ twinRep: { ...pendingTwinRep, status: "passed" } })?.state,
    ).toBe("passed");
  });

  it("passes only once Rep 1 and a pending Rep 2 both pass", () => {
    const blocked = {
      lastCheck: { ...check(false), outcomeStatus: "environment_blocked" as const },
    };
    expect(isLearnCheckPassing(blocked)).toBe(false);
    expect(
      deriveLearnNotchRestingState({
        node: blocked,
        checking: false,
        focusRunning: false,
        targetLock: null,
      }),
    ).toBe("environment_blocked");
    const timeout = { ...check(false), reasonCode: "timeout" as const, output: "FAIL a\n" };
    const timedOut = { ...timeout, outcomeStatus: "inconclusive" as const };
    expect(ungradedCheck({ lastCheck: timedOut })).toBe("timeout");
    expect(learnCheckCriteria({ lastCheck: timedOut })).toEqual([]);
    expect(
      learnTwinRepCheckCriteria({ twinRep: { ...pendingTwinRep, lastCheck: timedOut } }),
    ).toMatchObject({ state: "pending", criteria: [] });
    // Saved before timeouts stopped being graded.
    const savedTimeout = { ...timeout, outcomeStatus: "failed" as const };
    expect(ungradedCheck({ lastCheck: savedTimeout })).toBeUndefined();
    expect(isLearnCheckPassing({ lastCheck: check(true) })).toBe(true);
    expect(isLearnCheckPassing({ lastCheck: check(true), twinRep: pendingTwinRep })).toBe(false);
    expect(
      isLearnCheckPassing({
        lastCheck: check(true),
        twinRep: { ...pendingTwinRep, lastCheck: check(false) },
      }),
    ).toBe(false);
    expect(
      isLearnCheckPassing({
        lastCheck: check(false),
        twinRep: { ...pendingTwinRep, lastCheck: check(true) },
      }),
    ).toBe(false);
    expect(
      isLearnCheckPassing({
        lastCheck: check(true),
        twinRep: { ...pendingTwinRep, status: "passed", lastCheck: check(true) },
      }),
    ).toBe(true);
  });

  it("keeps Rep 2 pending while only Rep 1's passing check is recorded on it", () => {
    const assisted = {
      lastCheck: check(true),
      twinRep: {
        ...pendingTwinRep,
        assistedPassAt: "2026-11-28T00:00:00.000Z",
        lastCheck: check(true),
      },
    };
    expect(learnTwinRepCheckCriteria(assisted)?.state).toBe("pending");
    expect(isLearnCheckPassing(assisted)).toBe(false);
    expect(tallyLearnCheck(assisted)).toEqual({ passed: 1, total: 2 });
  });
});

describe("isLearnNativeAppExercise and learnNativeAppName", () => {
  it("sends spreadsheets, 3D and office files to their own app, and code to the editor", () => {
    for (const exercisePath of ["sheets/budget.XLSX", "scene.blend", "deck.pptx", "data.csv"]) {
      expect(isLearnNativeAppExercise({ exercisePath })).toBe(true);
    }
    for (const exercisePath of ["exercises/unwrap.ts", "bevel.py", "Makefile", ".blend"]) {
      expect(isLearnNativeAppExercise({ exercisePath })).toBe(false);
    }
    expect(isLearnNativeAppExercise({})).toBe(false);
  });

  it("names a native target app, never a code editor", () => {
    expect(learnNativeAppName("Blender")).toBe("Blender");
    expect(learnNativeAppName(" Microsoft Excel ")).toBe("Microsoft Excel");
    expect(learnNativeAppName("VS Code")).toBeNull();
    expect(learnNativeAppName("cursor")).toBeNull();
    expect(learnNativeAppName(undefined)).toBeNull();
  });
});

describe("learnCheckCriteria", () => {
  it("prefers the verifier's criteria", () => {
    const reported = [{ label: "Scale applied", passed: true }];
    expect(
      learnCheckCriteria({
        lastCheck: { ...check(true), output: "✓ ignored" },
        lastCheckCriteria: reported,
      }),
    ).toBe(reported);
  });

  it("parses runner result lines, dropping colour codes, repeats and other output", () => {
    const output = [
      "\u001b[32m✓\u001b[39m adds numbers (3 ms)",
      "× rejects strings",
      "  console.log noise",
      "not ok 3 - handles null",
      "ok 4 - handles zero",
      "✓ adds numbers (3 ms)",
      "PASS",
    ].join("\n");
    expect(learnCheckCriteria({ lastCheck: { ...check(false), output } })).toEqual([
      { label: "adds numbers (3 ms)", passed: true },
      { label: "rejects strings", passed: false },
      { label: "3 - handles null", passed: false },
      { label: "4 - handles zero", passed: true },
      { label: "PASS", passed: true },
    ]);
  });

  it("keeps at most twelve lines and is empty when nothing matches", () => {
    const output = Array.from({ length: 15 }, (_, index) => `✓ case ${index}`).join("\n");
    expect(parseLearnCheckOutputCriteria(output)).toHaveLength(12);
    expect(learnCheckCriteria({ lastCheck: { ...check(true), output: "done\n" } })).toEqual([]);
    expect(learnCheckCriteria({})).toEqual([]);
  });
});

describe("learnStepCue", () => {
  it("drops the Expected line when it would repeat the headline", () => {
    expect(learnStepCue({ zoomContent: { cue: "Bevel the cube" } })).toEqual({
      headline: "Bevel the cube",
      expected: null,
    });
    expect(learnStepCue({ steps: [], zoomContent: { cue: "" } })).toEqual({
      headline: "",
      expected: null,
    });
  });

  it("keeps the cue as the expectation under the current step", () => {
    const steps = [
      { id: "1", title: "Reset scale", done: true },
      { id: "2", title: "Add bevel", done: false },
    ];
    expect(learnStepCue({ steps, zoomContent: { cue: "Bevel the cube" } })).toEqual({
      headline: "Add bevel",
      expected: "Bevel the cube",
    });
  });
});

describe("learnStepProgress", () => {
  it("points at the first open step", () => {
    const steps = [
      { id: "1", title: "Reset", done: true },
      { id: "2", title: "Bevel", done: false },
      { id: "3", title: "Weighted", done: false },
    ];
    expect(learnStepProgress({ steps })).toEqual({ current: 2, total: 3, done: 1 });
    expect(learnStepProgress({ steps: steps.map((step) => ({ ...step, done: true })) })).toEqual({
      current: 3,
      total: 3,
      done: 3,
    });
    expect(learnStepProgress({})).toEqual({ current: 0, total: 0, done: 0 });
  });
});

describe("buildLearnHintRungs", () => {
  it("marks revealed, current, next and locked rungs", () => {
    const rungs = buildLearnHintRungs({
      hintLevel: 2,
      hints: [
        { level: 1, kind: "nudge", text: "Look at scale", marksAssisted: false },
        { level: 2, kind: "concept", text: "Normals interpolate", marksAssisted: false },
      ],
    });
    expect(rungs.map((rung) => rung.state)).toEqual(["revealed", "current", "next", "locked"]);
    expect(rungs[1]?.text).toBe("Normals interpolate");
    expect(rungs.map((rung) => rung.marksAssisted)).toEqual([false, false, true, true]);
  });
});

describe("learnTwinRepStage and nextLearnNotchTab", () => {
  it("walks Rep 1, Rep 2, Owned", () => {
    expect(learnTwinRepStage({ status: "active" })).toBe("rep-1");
    expect(learnTwinRepStage({ status: "assisted", twinRep: pendingTwinRep })).toBe("rep-2");
    expect(learnTwinRepStage({ status: "owned", twinRep: pendingTwinRep })).toBe("owned");
  });

  it("steps through tabs on wheel without wrapping", () => {
    expect(nextLearnNotchTab("step", 30)).toBe("check");
    expect(nextLearnNotchTab("step", -30)).toBe("step");
    expect(nextLearnNotchTab("focus", 30)).toBe("focus");
    expect(nextLearnNotchTab("hints", 0)).toBe("hints");
  });
});

describe("canCheckLearnNode", () => {
  const node = { hasCheck: true, status: "active" } as const;
  it("checks a command step and a step the tutor grades, never a quiz, reading, or locked step", () => {
    const shell = { ...node, checkSpec: { command: "node check.js" } };
    expect(canCheckLearnNode(shell)).toBe(true);
    expect(isLearnObservationCheck(shell)).toBe(false);
    const file = {
      ...node,
      fileCheck: {
        path: "exercises/orders.xlsx",
        assertions: [{ kind: "xlsx-cell" as const, cell: "C5", formulaContains: "SUM(" }],
      },
    };
    expect(canCheckLearnNode(file)).toBe(true);
    expect(isLearnObservationCheck(file)).toBe(false);
    expect(
      hasLearnServerCheck({
        assessmentCapability: {
          hasExecutableCheck: true,
          hasFileCheck: false,
          hasTwinCheck: false,
          hasVisualCheck: false,
          verificationTier: "tier1-executable",
        },
      }),
    ).toBe(true);
    expect(hasLearnServerCheck(file)).toBe(true);
    expect(hasLearnServerCheck({ checkSpec: undefined, fileCheck: undefined })).toBe(false);
    expect(canCheckLearnNode(node)).toBe(true);
    expect(isLearnObservationCheck(node)).toBe(true);
    for (const off of [
      { ...node, kind: "quiz" as const },
      { ...node, hasCheck: false },
      { ...node, status: "locked" as const },
    ]) {
      expect(canCheckLearnNode(off)).toBe(false);
      expect(isLearnObservationCheck(off)).toBe(false);
    }
  });
});

describe("resolveHandsOnTargetLockInput", () => {
  const pinned = {
    appName: "Microsoft Excel",
    windowTitleContains: "Budget.xlsx",
    windowId: "hwnd:42",
    processId: 7,
    connected: true,
    lastSeenTitle: "Budget.xlsx - Excel",
  };

  it("keeps the window the learner pinned when it is the course app", () => {
    expect(resolveHandsOnTargetLockInput("Excel", pinned)).toEqual({
      appName: "Microsoft Excel",
      windowTitleContains: "Budget.xlsx",
      windowId: "hwnd:42",
      processId: 7,
    });
  });

  it("locks the course app by name when nothing, or another app, is pinned", () => {
    expect(resolveHandsOnTargetLockInput("Excel", null)).toEqual({ appName: "Excel" });
    expect(resolveHandsOnTargetLockInput("Excel", { ...pinned, appName: "Word" })).toEqual({
      appName: "Excel",
    });
    const { windowId: _windowId, ...unpinned } = pinned;
    expect(resolveHandsOnTargetLockInput("Excel", unpinned)).toEqual({ appName: "Excel" });
  });

  it("keeps a pinned browser window whose tab runs the course's web app", () => {
    const chrome = {
      appName: "chrome",
      windowId: "hwnd:51",
      processId: 9,
      connected: true,
      lastSeenTitle: "Untitled – Figma - Google Chrome",
    };
    expect(resolveHandsOnTargetLockInput("Figma", chrome)).toEqual({
      appName: "chrome",
      windowId: "hwnd:51",
      processId: 9,
    });
    expect(
      resolveHandsOnTargetLockInput("Figma", { ...chrome, lastSeenTitle: "Inbox - Google Chrome" }),
    ).toEqual({ appName: "Figma" });
  });

  it("locks nothing for a course with no app", () => {
    expect(resolveHandsOnTargetLockInput(null, pinned)).toBeNull();
  });
});

describe("learnActiveStep and learnStepShortcut", () => {
  it("points at the first open step and its shortcut for this platform", () => {
    const steps = [
      { id: "open", title: "Open the panel", done: true },
      {
        id: "bevel",
        title: "Add a bevel",
        done: false,
        shortcuts: { mac: "Cmd+B", default: "Ctrl+B" },
      },
    ];
    const step = learnActiveStep({ steps });
    expect(step?.id).toBe("bevel");
    expect(learnStepShortcut(step!, "MacIntel")).toBe("Cmd+B");
    expect(learnStepShortcut(step!, "Win32")).toBe("Ctrl+B");
    expect(learnStepShortcut(steps[0]!, "Linux x86_64")).toBeNull();
    expect(learnActiveStep({})).toBeNull();
  });
});

describe("learnStepInPlay", () => {
  const steps = [
    { id: "frame", title: "Draw a frame", done: false },
    { id: "fill", title: "Set its fill", done: false },
    { id: "export", title: "Export it", done: false },
  ];

  it("follows the learner's ticks and focus, not only the server's done steps", () => {
    const none = { focusedStepId: null, checkedStepIds: [] };
    expect(learnStepInPlay({ steps }, none)?.id).toBe("frame");
    expect(learnStepInPlay({ steps }, { ...none, checkedStepIds: ["frame"] })?.id).toBe("fill");
    expect(learnStepInPlay({ steps }, { ...none, focusedStepId: "export" })?.id).toBe("export");
    expect(
      learnStepInPlay({ steps }, { ...none, checkedStepIds: ["frame", "fill", "export"] })?.id,
    ).toBe("frame");
    expect(learnStepInPlay({}, none)).toBeNull();
  });
});
