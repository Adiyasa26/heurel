import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { HostToPaneMessage, PaneToHostMessage } from "./hostBridge.ts";
import {
  DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
  DESKTOP_LEARN_SHORTCUTS,
  DesktopLearnNotchUpdateInput,
  DesktopLearnShortcutAction,
  DesktopLearnOverlayState,
  DesktopLearnStartHandsOnInput,
  DesktopLearnFocusTimerActionInput,
  desktopLearnOverlayPreferencesEqual,
  sanitizeDesktopLearnOverlayPreferences,
} from "./ipc.ts";
import {
  LearnFsrsState,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnNodeRole,
  LearnPatchOp,
  LearnProposePatchInput,
  LearnRecordExternalCheckInput,
  LearnRecordMistakeInput,
  LearnRecordReviewInput,
  LearnResolveMistakeInput,
  LearnRunCheckInput,
  LearnSetDepthInput,
  LearnSlug,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "./learn.ts";

const accepts = (decode: (value: unknown) => Exit.Exit<unknown, unknown>, value: unknown) =>
  Exit.isSuccess(decode(value));
const slug = Schema.decodeUnknownExit(LearnSlug);
const patchOp = Schema.decodeUnknownExit(LearnPatchOp);
const proposal = Schema.decodeUnknownExit(LearnProposePatchInput);
const hostMessage = Schema.decodeUnknownExit(HostToPaneMessage);
const paneMessage = Schema.decodeUnknownExit(PaneToHostMessage);
const decodeFsrsState = Schema.decodeSync(LearnFsrsState);
const encodeFsrsState = Schema.encodeSync(LearnFsrsState);
const decodeMistakeEntry = Schema.decodeSync(LearnMistakeEntry);
const encodeMistakeEntry = Schema.encodeSync(LearnMistakeEntry);

describe("learn contracts", () => {
  it("accepts only semantic slugs that cannot name a path", () => {
    for (const value of ["type-narrowing", "a", "2d-geometry", "es2025"]) {
      expect(accepts(slug, value), value).toBe(true);
    }
    for (const value of ["01-intro", "42", "../x", "a/b", "A", "a--b", "-a", "a-", "", "a\0"]) {
      expect(accepts(slug, value), value).toBe(false);
    }
  });

  it("decodes each patch op by its tag and refuses unknown ones", () => {
    expect(accepts(patchOp, { op: "insert", markdown: "x", position: "after" })).toBe(true);
    expect(
      accepts(patchOp, {
        op: "split",
        childSlug: "deeper",
        childTitle: "Deeper",
        childMaterial: "More",
        checkSpec: { command: "node check.mjs", timeoutMs: 1000 },
      }),
    ).toBe(true);
    expect(accepts(patchOp, { op: "insert", markdown: "x", position: "inside" })).toBe(false);
    expect(
      accepts(patchOp, {
        op: "split",
        childSlug: "../escape",
        childTitle: "x",
        childMaterial: "x",
      }),
    ).toBe(false);
    expect(accepts(patchOp, { op: "delete" })).toBe(false);
    expect(
      accepts(proposal, {
        workspaceRoot: "/work",
        nodeSlug: "a",
        op: { op: "answer", explanation: "Because." },
        summary: "Explains a",
      }),
    ).toBe(true);
  });

  it("lets a check run without recording progress, and records by default", () => {
    const runCheck = Schema.decodeUnknownSync(LearnRunCheckInput);
    expect(runCheck({ workspaceRoot: "/work", nodeSlug: "type-narrowing" })).not.toHaveProperty(
      "recordProgress",
    );
    expect(
      runCheck({ workspaceRoot: "/work", nodeSlug: "type-narrowing", recordProgress: false }),
    ).toMatchObject({ recordProgress: false });
    expect(
      accepts(Schema.decodeUnknownExit(LearnRunCheckInput), {
        workspaceRoot: "/work",
        recordProgress: "no",
      }),
    ).toBe(false);
  });

  it("pins the host bridge to protocol version 1", () => {
    expect(
      accepts(hostMessage, { type: "host:hello", protocolVersion: 1, hostKind: "vscode" }),
    ).toBe(true);
    expect(
      accepts(hostMessage, { type: "host:hello", protocolVersion: 2, hostKind: "vscode" }),
    ).toBe(false);
    expect(accepts(hostMessage, { type: "host:authBootstrap", token: "" })).toBe(false);
    expect(accepts(paneMessage, { type: "pane:openFile", filePath: "a.ts", line: -1 })).toBe(false);
    expect(accepts(paneMessage, { type: "pane:requestContext" })).toBe(true);
  });

  it("decodes and encodes FSRS, Mistake Journal, external check, and depth schemas", () => {
    const now = "2026-11-28T00:00:00.000Z";
    const fsrs: LearnFsrsState = {
      stability: 3.12,
      difficulty: 5.3,
      retrievability: 0.95,
      dueAt: now,
      lastReviewedAt: now,
      reps: 2,
      lapses: 0,
      isDue: false,
    };
    const mistake: LearnMistakeEntry = {
      id: "mistake-1",
      nodeSlug: "type-narrowing",
      category: "concept",
      summary: "Used typeof on an array",
      detail: "typeof [] returns object",
      status: "active",
      cleanReps: 0,
      requiredCleanReps: 2,
      createdAt: now,
      updatedAt: now,
    };

    expect(decodeFsrsState(encodeFsrsState(fsrs))).toEqual(fsrs);
    expect(decodeMistakeEntry(encodeMistakeEntry(mistake))).toEqual(mistake);

    expect(
      accepts(Schema.decodeUnknownExit(LearnSetDepthInput), {
        workspaceRoot: "/work",
        depth: "fast-track",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnSetDepthInput), {
        workspaceRoot: "/work",
        depth: "expert",
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordReviewInput), {
        workspaceRoot: "/work",
        nodeSlug: "type-narrowing",
        rating: 3,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordReviewInput), {
        workspaceRoot: "/work",
        nodeSlug: "type-narrowing",
        rating: 5,
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordMistakeInput), {
        workspaceRoot: "/work",
        nodeSlug: "type-narrowing",
        category: "application",
        summary: "Forgot Array.isArray",
        requiredCleanReps: 2,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnResolveMistakeInput), {
        workspaceRoot: "/work",
        mistakeId: "mistake-1",
        action: "resolve",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordExternalCheckInput), {
        workspaceRoot: "/work",
        nodeSlug: "bevel-normals",
        passed: false,
        summary: "3/4 criteria passed",
        criteria: [
          { label: "Scale applied", passed: true },
          { label: "Weighted normals", passed: false, detail: "Add Weighted Normal modifier" },
        ],
        mistakeCategory: "application",
      }),
    ).toBe(true);

    // Backwards compatibility: existing minimal payloads without new optional fields still decode.
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeSnapshot), {
        courseId: "ts",
        title: "TS",
        workspaceRoot: "/work",
        courseDir: "/work/course",
        nodes: [
          {
            slug: "type-narrowing",
            title: "Type narrowing",
            childrenSlugs: [],
            status: "active",
            hasCheck: true,
            isOverlaySplit: false,
            pendingProposalCount: 0,
            orphanedPatchCount: 0,
            hasPendingTwinRep: false,
          },
        ],
        updatedAt: now,
      }),
    ).toBe(true);

    expect(
      accepts(Schema.decodeUnknownExit(LearnNodeDocument), {
        courseId: "ts",
        slug: "type-narrowing",
        title: "Type narrowing",
        childrenSlugs: [],
        status: "owned",
        hasCheck: true,
        zoomContent: { material: "m", sheet: "s", cue: "c" },
        baseMaterial: "m",
        activePatches: [],
        pendingProposals: [],
        orphanedPatches: [],
        hintLevel: 0,
        hints: [],
        prerequisites: ["intro"],
        steps: [{ id: "step-1", title: "Apply scale", done: true }],
        targetApp: "Blender",
        verifierKind: "visual-uia",
        fsrs,
        mistakes: [mistake],
        lastCheckCriteria: [{ label: "Bevel active", passed: true }],
      }),
    ).toBe(true);

    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnOverlayState), {
        active: true,
        presentationMode: "notch",
        environmentId: null,
        projectId: null,
        workspaceRoot: "/work",
        courseId: "ts",
        activeNodeSlug: "type-narrowing",
        notchExpanded: false,
        notchPinned: false,
        notchTab: "step",
        railTab: "step",
        notchTheme: "black",
        notchXFraction: null,
        notchHoverDelayMs: 220,
        notchCollapseDelayMs: 400,
        notchExpandedWidth: 640,
        notchMotionPreset: "lively",
        notchGlassOpacity: 0.78,
        autoMinimizeOnHandsOn: true,
        tutorMode: "closed",
        tutorOrbPosition: null,
        tutorThreadId: null,
        targetLock: null,
        focusTimer: {
          running: false,
          mode: "focus",
          durationSec: 1500,
          remainingSec: 1500,
          startedAtMs: null,
          sessionsCompleted: 0,
          quietFocus: false,
        },
        railDocked: false,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnStartHandsOnInput), {
        workspaceRoot: "/work",
        presentationMode: "huddle-rail",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnFocusTimerActionInput), {
        action: "set-mode",
        mode: "short",
      }),
    ).toBe(true);
  });

  it("decodes LearnNodeRole on summaries and documents, and recommendedGoal on snapshots", () => {
    const role = Schema.decodeUnknownExit(LearnNodeRole);
    for (const value of ["core", "side", "capstone"]) {
      expect(accepts(role, value), value).toBe(true);
    }
    for (const value of ["optional", "main", "", 1]) {
      expect(accepts(role, value), String(value)).toBe(false);
    }

    const now = "2026-11-28T00:00:00.000Z";
    const summaryBase = {
      slug: "typed-event-pipeline",
      title: "Typed event pipeline",
      childrenSlugs: [],
      status: "locked",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    };
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeNodeSummary), {
        ...summaryBase,
        role: "capstone",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeNodeSummary), {
        ...summaryBase,
        role: "bonus",
      }),
    ).toBe(false);

    expect(
      accepts(Schema.decodeUnknownExit(LearnNodeDocument), {
        courseId: "ts",
        slug: "typed-event-pipeline",
        title: "Typed event pipeline",
        childrenSlugs: [],
        status: "active",
        role: "side",
        hasCheck: true,
        zoomContent: { material: "m", sheet: "s", cue: "c" },
        baseMaterial: "m",
        activePatches: [],
        pendingProposals: [],
        orphanedPatches: [],
        hintLevel: 0,
        hints: [],
      }),
    ).toBe(true);

    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeSnapshot), {
        courseId: "ts",
        title: "TS",
        workspaceRoot: "/work",
        courseDir: "/work/course",
        recommendedGoal: "typed-event-pipeline",
        nodes: [{ ...summaryBase, role: "capstone" }],
        updatedAt: now,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeSnapshot), {
        courseId: "ts",
        title: "TS",
        workspaceRoot: "/work",
        courseDir: "/work/course",
        recommendedGoal: "01-invalid-slug",
        nodes: [],
        updatedAt: now,
      }),
    ).toBe(false);
  });
});

describe("Learn Hands-On shortcuts", () => {
  it("defines one platform-neutral mod chord per shortcut action", () => {
    expect(Object.keys(DESKTOP_LEARN_SHORTCUTS).toSorted()).toEqual(
      [...DesktopLearnShortcutAction.literals].toSorted(),
    );
    for (const chord of Object.values(DESKTOP_LEARN_SHORTCUTS)) {
      expect(chord).toMatch(/^mod\+shift\+[a-z]$/);
    }
  });
});

describe("Learn overlay preferences", () => {
  it("accepts notch adjustments on the update input", () => {
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnNotchUpdateInput), {
        hoverDelayMs: 450,
        collapseDelayMs: 0,
        expandedWidth: 700,
        motionPreset: "subtle",
        glassOpacity: 0.6,
        autoMinimizeOnHandsOn: false,
        xFraction: null,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnNotchUpdateInput), { motionPreset: "bouncy" }),
    ).toBe(false);
  });

  it("falls back to defaults for missing or unreadable values", () => {
    expect(sanitizeDesktopLearnOverlayPreferences(undefined)).toEqual(
      DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
    );
    expect(
      sanitizeDesktopLearnOverlayPreferences({
        notchTheme: "neon",
        notchMotionPreset: 3,
        notchHoverDelayMs: "fast",
        notchXFraction: Number.NaN,
        tutorOrbPosition: { x: 10 },
        autoMinimizeOnHandsOn: "yes",
      }),
    ).toEqual(DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES);
  });

  it("clamps every number into its range and snaps the width to 20px steps", () => {
    expect(
      sanitizeDesktopLearnOverlayPreferences({
        notchTheme: "pill",
        notchXFraction: 1.4,
        tutorOrbPosition: { x: 12, y: 40 },
        notchHoverDelayMs: 9000,
        notchCollapseDelayMs: -5,
        notchExpandedWidth: 611,
        notchMotionPreset: "off",
        notchGlassOpacity: 0.2,
        autoMinimizeOnHandsOn: false,
      }),
    ).toEqual({
      notchTheme: "pill",
      notchXFraction: 1,
      tutorOrbPosition: { x: 12, y: 40 },
      notchHoverDelayMs: 2000,
      notchCollapseDelayMs: 0,
      notchExpandedWidth: 620,
      notchMotionPreset: "off",
      notchGlassOpacity: 0.45,
      autoMinimizeOnHandsOn: false,
    });
    expect(
      sanitizeDesktopLearnOverlayPreferences({ notchExpandedWidth: 9999 }).notchExpandedWidth,
    ).toBe(700);
    expect(sanitizeDesktopLearnOverlayPreferences({ notchGlassOpacity: 1 }).notchGlassOpacity).toBe(
      0.96,
    );
  });

  it("defaults to auto-minimizing on Start Hands-On", () => {
    expect(DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES.autoMinimizeOnHandsOn).toBe(true);
    expect(
      desktopLearnOverlayPreferencesEqual(DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES, {
        ...DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
        autoMinimizeOnHandsOn: false,
      }),
    ).toBe(false);
  });

  it("compares orb positions by value", () => {
    const left = { ...DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES, tutorOrbPosition: { x: 1, y: 2 } };
    expect(
      desktopLearnOverlayPreferencesEqual(left, { ...left, tutorOrbPosition: { x: 1, y: 2 } }),
    ).toBe(true);
    expect(
      desktopLearnOverlayPreferencesEqual(left, DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES),
    ).toBe(false);
  });
});
