import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { AttachmentCreateUploadUrlInput } from "./assets.ts";
import { ModelCapabilities } from "./model.ts";
import { ClientSettingsSchema, resolveDesktopLearnShortcuts } from "./settings.ts";
import { HostToPaneMessage, PaneToHostMessage } from "./hostBridge.ts";
import {
  DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
  DESKTOP_LEARN_NOTCH_SIZES,
  DESKTOP_LEARN_SHORTCUTS,
  DesktopLearnNotchUpdateInput,
  DesktopLearnShortcutAction,
  DesktopLearnOverlayState,
  DesktopLearnStartHandsOnInput,
  DesktopLearnFocusTimerActionInput,
  desktopLearnOverlayPreferencesEqual,
  sanitizeDesktopLearnOverlayPreferences,
  showsLearnTutor,
  toggleLearnTutorUpdate,
} from "./ipc.ts";
import {
  LearnAppendJournalInput,
  LearnCluster,
  LearnCognitiveType,
  LearnCheckResult,
  LearnCourseCompileReport,
  LearnDisputeEvidenceInput,
  LearnDraft,
  LearnDraftBrief,
  LearnDraftBriefPatch,
  LearnEnsureDraftInput,
  LearnGetDraftInput,
  LearnPlanDraftWizardInput,
  LearnUpdateDraftInput,
  LearnPreflightResult,
  LearnRecordWagerInput,
  LearnVisualPrimitiveSpec,
  LearnWagerSpec,
  LearnFileCheckSpec,
  LearnFsrsState,
  LearnJournalEntry,
  LearnJournalProposal,
  LearnLearnerClass,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnNodeKind,
  LearnNodeRole,
  LearnPatchOp,
  LearnProposeJournalInput,
  LearnQuizSpec,
  LearnProposePatchInput,
  LearnRecordExternalCheckInput,
  LearnRecordMistakeInput,
  LearnRecordReviewInput,
  LearnRedoClusterInput,
  LearnRemoveJournalEntryInput,
  LearnResolveMistakeInput,
  LearnRunCheckInput,
  LearnSetDepthInput,
  LearnSlug,
  LearnStartTwinRepInput,
  LearnTargetSurface,
  LearnTestOutClusterInput,
  LearnTestOutClusterResult,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
  LearnTwinRep,
  LearnUiPredicate,
  LearnVerifyObservationInput,
  LearnVerifyObservationResult,
  LearnVisualCheckSpec,
  LEARN_CHECK_MAX_FILE_BYTES,
  LEARN_MASTERY_QUIZ_THRESHOLD,
  LEARN_OBSERVATION_MAX_BYTES,
} from "./learn.ts";

const accepts = (decode: (value: unknown) => Exit.Exit<unknown, unknown>, value: unknown) =>
  Exit.isSuccess(decode(value));
const slug = Schema.decodeUnknownExit(LearnSlug);
const patchOp = Schema.decodeUnknownExit(LearnPatchOp);
const proposal = Schema.decodeUnknownExit(LearnProposePatchInput);
const hostMessage = Schema.decodeUnknownExit(HostToPaneMessage);
const paneMessage = Schema.decodeUnknownExit(PaneToHostMessage);
const fileCheck = Schema.decodeUnknownExit(LearnFileCheckSpec);
const visualCheck = Schema.decodeUnknownExit(LearnVisualCheckSpec);
const uiPredicate = Schema.decodeUnknownExit(LearnUiPredicate);
const verifyObservationInput = Schema.decodeUnknownExit(LearnVerifyObservationInput);
const verifyObservationResult = Schema.decodeUnknownExit(LearnVerifyObservationResult);
const decodeFsrsState = Schema.decodeSync(LearnFsrsState);
const encodeFsrsState = Schema.encodeSync(LearnFsrsState);
const decodeMistakeEntry = Schema.decodeSync(LearnMistakeEntry);
const encodeMistakeEntry = Schema.encodeSync(LearnMistakeEntry);
const decodeClientSettings = Schema.decodeSync(ClientSettingsSchema);
const decodeModelCapabilities = Schema.decodeUnknownSync(ModelCapabilities);

describe("learn contracts", () => {
  it("names the starter learner classes and practice surfaces onboarding sends", () => {
    const learnerClass = Schema.decodeUnknownExit(LearnLearnerClass);
    const surface = Schema.decodeUnknownExit(LearnTargetSurface);
    for (const value of ["explorer", "switcher", "practitioner"]) {
      expect(accepts(learnerClass, value), value).toBe(true);
    }
    for (const value of ["desktop-app", "web-app", "concept", "code"]) {
      expect(accepts(surface, value), value).toBe(true);
    }
    expect(accepts(learnerClass, "expert")).toBe(false);
    expect(accepts(surface, "mobile-app")).toBe(false);
  });

  it("accepts only semantic slugs that cannot name a path", () => {
    for (const value of ["type-narrowing", "a", "2d-geometry", "es2025"]) {
      expect(accepts(slug, value), value).toBe(true);
    }
    for (const value of ["01-intro", "42", "../x", "a/b", "A", "a--b", "-a", "a-", "", "a\0"]) {
      expect(accepts(slug, value), value).toBe(false);
    }
  });

  it("decodes file checks by assertion kind and refuses malformed ones", () => {
    const check = (assertions: ReadonlyArray<unknown>) =>
      accepts(fileCheck, { path: "exercises/orders.xlsx", assertions });
    expect(
      check([
        {
          kind: "xlsx-cell",
          cell: "$C$5",
          formulaContains: "SUM(",
          valueEquals: 29,
          tolerance: 0.5,
        },
        { kind: "xlsx-cell", cell: "xfd1048576", sheet: "Orders", valueEquals: true },
        { kind: "docx-heading", level: 1, textContains: "Report" },
        { kind: "pptx-slide", index: 1, titleContains: "Plan", minBullets: 3 },
        { kind: "text-contains", text: "forecast" },
      ]),
    ).toBe(true);
    for (const bad of [
      { kind: "xlsx-cell", cell: "C0" },
      { kind: "xlsx-cell", cell: "Sheet1!C5" },
      { kind: "xlsx-cell", cell: "C5", tolerance: -1 },
      { kind: "docx-heading", level: 7, textContains: "x" },
      { kind: "pptx-slide", index: 0 },
      { kind: "text-contains", text: " " },
      { kind: "regex", pattern: ".*" },
    ]) {
      expect(check([bad]), JSON.stringify(bad)).toBe(false);
    }
    expect(check([])).toBe(false);
  });

  it("decodes visual checks, UI predicates, and bounded observation inputs", () => {
    const predicates = [
      { kind: "element", role: "checkbox", nameContains: "Clamp Overlap", state: "checked" },
      { kind: "value", nameContains: "Segments", equals: "3", contains: "3" },
      { kind: "title", contains: "Blender" },
    ];
    expect(accepts(visualCheck, { predicates, rubric: "Verify 3 bevel segments." })).toBe(true);
    // Empty predicates with a rubric is allowed so canvas courses can still carry a rubric.
    expect(accepts(visualCheck, { predicates: [], rubric: "Inspect viewport bevel." })).toBe(true);
    expect(accepts(visualCheck, { predicates: [], rubric: "x".repeat(2_001) })).toBe(false);
    expect(
      accepts(visualCheck, {
        predicates: Array.from({ length: 65 }, (_, index) => ({
          kind: "title",
          contains: `T${index}`,
        })),
      }),
    ).toBe(false);

    for (const bad of [
      { kind: "element", nameContains: " " },
      { kind: "value", nameContains: "Segments" },
      { kind: "title", contains: "" },
      { kind: "regex", pattern: ".*" },
    ]) {
      expect(accepts(uiPredicate, bad), JSON.stringify(bad)).toBe(false);
    }

    const baseObservation = {
      format: "element-tree",
      coordinateSpace: "captured-image",
      imageSize: { width: 800, height: 600 },
      truncated: false,
      root: {
        role: "window",
        name: "Blender",
        bounds: { x: 0, y: 0, width: 800, height: 600 },
        children: [],
      },
    };
    expect(
      accepts(verifyObservationInput, {
        workspaceRoot: "/work",
        nodeSlug: "bevel",
        observation: baseObservation,
        windowTitle: "Blender",
      }),
    ).toBe(true);
    // 25,000 3-byte UTF-8 chars stay under the 32k char limit but exceed 64 KB serialized UTF-8.
    const oversizedFlatText = "あ".repeat(Math.ceil(LEARN_OBSERVATION_MAX_BYTES / 3) + 10);
    expect(
      accepts(verifyObservationInput, {
        workspaceRoot: "/work",
        nodeSlug: "bevel",
        observation: { format: "flat-text", text: oversizedFlatText, truncated: false },
      }),
    ).toBe(false);

    expect(accepts(verifyObservationResult, { verdict: "inconclusive" })).toBe(true);
    expect(accepts(verifyObservationResult, { verdict: "maybe" })).toBe(false);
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

  it("decodes twin reps saved before Start Twin Rep, and keeps check provenance display-only", () => {
    const legacy = {
      id: "twin-1",
      nodeSlug: "type-narrowing",
      conceptTag: "narrowing",
      prompt: "Again from memory.",
      status: "pending",
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    const twinRep = Schema.decodeUnknownSync(LearnTwinRep);
    expect(twinRep(legacy)).toEqual(legacy);
    expect(
      twinRep({
        ...legacy,
        assistedPassAt: "2026-11-28T00:05:00.000Z",
        startedAt: "2026-11-28T00:06:00.000Z",
      }),
    ).toMatchObject({ startedAt: "2026-11-28T00:06:00.000Z" });
    const startTwinRep = Schema.decodeUnknownSync(LearnStartTwinRepInput);
    expect(
      startTwinRep({
        workspaceRoot: "/work",
        nodeSlug: "type-narrowing",
      }),
    ).toEqual({ workspaceRoot: "/work", nodeSlug: "type-narrowing" });

    const external = Schema.decodeUnknownExit(LearnRecordExternalCheckInput);
    const verdict = {
      workspaceRoot: "/work",
      nodeSlug: "type-narrowing",
      passed: true,
      summary: "",
    };
    expect(accepts(external, { ...verdict, verifier: "widget" })).toBe(true);
    // Only a server-run command is a shell verdict; an agent cannot claim one.
    expect(accepts(external, { ...verdict, verifier: "shell" })).toBe(false);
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
        notchTheme: "black",
        notchMode: "wide",
        notchXFraction: null,
        notchHoverDelayMs: 220,
        notchCollapseDelayMs: 400,
        notchMotionPreset: "lively",
        notchGlassOpacity: 0.78,
        autoMinimizeOnHandsOn: true,
        companionSize: null,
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
        away: false,
        quickHelp: { courseId: "ts", nodeSlug: "type-narrowing" },
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnStartHandsOnInput), {
        workspaceRoot: "/work",
        presentationMode: "companion",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnStartHandsOnInput), {
        workspaceRoot: "/work",
        presentationMode: "huddle-rail",
      }),
    ).toBe(false);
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

  it("decodes node kinds, clusters, icons, and quizzes while keeping them optional", () => {
    const kind = Schema.decodeUnknownExit(LearnNodeKind);
    for (const value of ["article", "quiz", "hands-on"]) {
      expect(accepts(kind, value), value).toBe(true);
    }
    expect(accepts(kind, "side")).toBe(false);
    expect(accepts(kind, "lesson")).toBe(false);

    const cluster = Schema.decodeUnknownExit(LearnCluster);
    expect(
      accepts(cluster, {
        id: "ownership",
        title: "Ownership",
        color: "amber",
        description: "Moves, borrows, lifetimes.",
        icon: "layers",
      }),
    ).toBe(true);
    expect(accepts(cluster, { id: "ownership", title: "Ownership", color: "pink" })).toBe(false);
    expect(accepts(cluster, { id: "01-ownership", title: "Ownership", color: "blue" })).toBe(false);
    expect(accepts(cluster, { id: "ownership", title: "  ", color: "blue" })).toBe(false);
    expect(
      accepts(cluster, { id: "ownership", title: "Ownership", color: "blue", icon: "rocket" }),
    ).toBe(false);

    const quiz = Schema.decodeUnknownExit(LearnQuizSpec);
    const question = {
      id: "q1",
      kind: "single-choice",
      prompt: "What does `typeof []` return?",
      options: ["array", "object"],
      correctIndices: [1],
      explanation: "Arrays are objects.",
      misconceptionTag: "typeof-array",
    };
    expect(
      accepts(quiz, {
        passThreshold: 0.8,
        questions: [
          question,
          {
            id: "q2",
            kind: "short-answer",
            prompt: "Why narrow?",
            sampleAnswer: "So the compiler can prove the type.",
            explanation: "Narrowing is proof.",
          },
        ],
      }),
    ).toBe(true);
    expect(accepts(quiz, { questions: [] })).toBe(true);
    expect(accepts(quiz, { questions: [{ ...question, kind: "true-false" }] })).toBe(false);
    expect(accepts(quiz, { questions: [{ ...question, correctIndices: [-1] }] })).toBe(false);
    expect(accepts(quiz, { questions: [{ ...question, explanation: "" }] })).toBe(false);

    const now = "2026-11-28T00:00:00.000Z";
    const summary = {
      slug: "borrow-quiz",
      title: "Borrowing quiz",
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    };
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeNodeSummary), {
        ...summary,
        kind: "quiz",
        cluster: "ownership",
        icon: "help",
        hasQuiz: true,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeNodeSummary), { ...summary, cluster: "Bad Slug" }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnNodeDocument), {
        courseId: "rust",
        slug: "borrow-quiz",
        title: "Borrowing quiz",
        childrenSlugs: [],
        status: "active",
        hasCheck: true,
        zoomContent: { material: "m", sheet: "", cue: "c" },
        baseMaterial: "m",
        activePatches: [],
        pendingProposals: [],
        orphanedPatches: [],
        hintLevel: 0,
        hints: [],
        kind: "quiz",
        cluster: "ownership",
        icon: "help",
        quiz: { passThreshold: 0.8, questions: [question] },
        hasSheet: false,
      }),
    ).toBe(true);
    const snapshot = {
      courseId: "rust",
      title: "Rust",
      workspaceRoot: "/work",
      courseDir: "/work/course",
      nodes: [summary],
      updatedAt: now,
    };
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeSnapshot), {
        ...snapshot,
        clusters: [{ id: "ownership", title: "Ownership", color: "amber" }],
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeSnapshot), {
        ...snapshot,
        clusters: [{ id: "ownership", title: "Ownership", color: "gold" }],
      }),
    ).toBe(false);
  });
});

describe("Learn Hands-On shortcuts", () => {
  it("defines defaults for every shortcut action, leaving snap unbound by default", () => {
    expect(Object.keys(DESKTOP_LEARN_SHORTCUTS).toSorted()).toEqual(
      [...DesktopLearnShortcutAction.literals].toSorted(),
    );
    expect(DESKTOP_LEARN_SHORTCUTS.snap).toBeNull();
    for (const [action, chord] of Object.entries(DESKTOP_LEARN_SHORTCUTS)) {
      if (action === "snap") continue;
      expect(chord).toMatch(/^mod\+shift\+[a-z]$/);
    }
  });

  it("resolves rebinds, clears, and Wayland snap chords from client settings", () => {
    expect(resolveDesktopLearnShortcuts(undefined)).toEqual(DESKTOP_LEARN_SHORTCUTS);
    expect(
      resolveDesktopLearnShortcuts({
        hint: null,
        check: "mod+alt+k",
        snap: "mod+shift+s",
      }),
    ).toEqual({
      ...DESKTOP_LEARN_SHORTCUTS,
      hint: null,
      check: "mod+alt+k",
      snap: "mod+shift+s",
    });

    const decoded = decodeClientSettings({
      learnShortcuts: { hint: null, snap: "mod+alt+s" },
    });
    expect(decoded.learnShortcuts).toEqual({ hint: null, snap: "mod+alt+s" });
    expect(decoded.learnHideFromRecordings).toBe(false);
    expect(decodeClientSettings({ learnHideFromRecordings: true }).learnHideFromRecordings).toBe(
      true,
    );
  });
});

describe("ModelCapabilities.imageInput", () => {
  it("accepts optional imageInput flags while preserving unknown as omitted", () => {
    expect(decodeModelCapabilities({}).imageInput).toBeUndefined();
    expect(decodeModelCapabilities({ imageInput: false }).imageInput).toBe(false);
    expect(decodeModelCapabilities({ imageInput: true }).imageInput).toBe(true);
  });
});

describe("Learn overlay preferences", () => {
  it("accepts notch adjustments on the update input", () => {
    expect(
      accepts(Schema.decodeUnknownExit(DesktopLearnNotchUpdateInput), {
        hoverDelayMs: 450,
        collapseDelayMs: 0,
        mode: "wide",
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
        notchMode: "huge",
        companionSize: { width: 900 },
        autoMinimizeOnHandsOn: "yes",
      }),
    ).toEqual(DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES);
  });

  it("clamps every number into its range and keeps the chosen mode", () => {
    expect(
      sanitizeDesktopLearnOverlayPreferences({
        notchTheme: "pill",
        notchMode: "wide",
        notchXFraction: 1.4,
        notchHoverDelayMs: 9000,
        notchCollapseDelayMs: -5,
        notchExpandedWidth: 611,
        notchMotionPreset: "off",
        notchGlassOpacity: 0.2,
        autoMinimizeOnHandsOn: false,
        companionSize: { width: 200, height: 812.4 },
      }),
    ).toEqual({
      notchTheme: "pill",
      notchMode: "wide",
      notchXFraction: 1,
      notchHoverDelayMs: 2000,
      notchCollapseDelayMs: 0,
      notchMotionPreset: "off",
      notchGlassOpacity: 0.45,
      autoMinimizeOnHandsOn: false,
      companionSize: { width: 520, height: 812 },
    });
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

  it("reads every retired notch shape back as the one wide notch", () => {
    for (const notchMode of ["card", "split", "tall", "huge"]) {
      expect(sanitizeDesktopLearnOverlayPreferences({ notchMode }).notchMode).toBe("wide");
    }
    expect(DESKTOP_LEARN_NOTCH_SIZES.wide).toEqual({ width: 680, height: 400 });
  });

  it("shows the tutor in the notch's Tutor window while open and always in the companion", () => {
    const closed = { presentationMode: "notch" } as const;
    expect(showsLearnTutor(closed)).toBe(false);
    expect(toggleLearnTutorUpdate(closed)).toEqual({
      tutorOpen: true,
      expanded: false,
    });
    const open = { ...closed, notchTutorOpen: true };
    expect(showsLearnTutor(open)).toBe(true);
    expect(toggleLearnTutorUpdate(open)).toEqual({ tutorOpen: false });
    const companion = { presentationMode: "companion", notchTutorOpen: false } as const;
    expect(showsLearnTutor(companion)).toBe(true);
    expect(toggleLearnTutorUpdate(companion)).toEqual({});
  });

  it("compares companion sizes by value", () => {
    const left = {
      ...DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES,
      companionSize: { width: 900, height: 600 },
    };
    expect(
      desktopLearnOverlayPreferencesEqual(left, {
        ...left,
        companionSize: { width: 900, height: 600 },
      }),
    ).toBe(true);
    expect(
      desktopLearnOverlayPreferencesEqual(left, DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES),
    ).toBe(false);
  });
});

// C1
const decodeRunCheckWire = Schema.decodeUnknownExit(LearnRunCheckInput);
const encodeRunCheck = Schema.encodeSync(LearnRunCheckInput);
const decodeUploadWire = Schema.decodeUnknownExit(AttachmentCreateUploadUrlInput);
const encodeUpload = Schema.encodeSync(AttachmentCreateUploadUrlInput);
const decodedValue = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isSuccess(exit) ? exit.value : undefined;

describe("uploaded file checks", () => {
  it("round-trips a check of an upload and never carries a caller thread from the wire", () => {
    const input = {
      workspaceRoot: "/work",
      nodeSlug: "order-totals",
      attachmentId: "pending_learn-1",
    };
    const wire: unknown = { ...input, callerThreadId: "thread-a" };
    const decoded = decodedValue(decodeRunCheckWire(wire));
    expect(decoded).toEqual(input);
    expect(decoded && encodeRunCheck(decoded)).toEqual(input);
    const blank: unknown = { ...input, attachmentId: " " };
    expect(Exit.isFailure(decodeRunCheckWire(blank))).toBe(true);
  });

  it("caps a learn-check upload at 16 MiB and keeps the purpose through a round trip", () => {
    const upload = {
      type: "file",
      purpose: "learn-check",
      name: "orders.xlsx",
      mimeType: "application/octet-stream",
      sizeBytes: LEARN_CHECK_MAX_FILE_BYTES,
    } as const;
    const atCap: unknown = upload;
    const decoded = decodedValue(decodeUploadWire(atCap));
    expect(decoded && encodeUpload(decoded)).toEqual(upload);
    const overCap: unknown = { ...upload, sizeBytes: LEARN_CHECK_MAX_FILE_BYTES + 1 };
    expect(Exit.isFailure(decodeUploadWire(overCap))).toBe(true);
    const otherPurpose: unknown = { ...upload, purpose: "chat" };
    expect(Exit.isFailure(decodeUploadWire(otherPurpose))).toBe(true);
  });
});

describe("Soft Learning Journal and cognitive-type cluster test-out contracts", () => {
  it("decodes journal entries, proposals, and RPC inputs while rejecting invalid kinds or empty text", () => {
    const now = "2026-12-07T00:00:00.000Z";
    expect(
      accepts(Schema.decodeUnknownExit(LearnJournalEntry), {
        id: "journal-1",
        kind: "mission",
        text: "Build a billing state machine.",
        createdAt: now,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnJournalEntry), {
        id: "journal-1",
        kind: "diary",
        text: "Invalid kind",
        createdAt: now,
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnJournalProposal), {
        id: "journal-proposal-1",
        courseId: "ts-starter",
        kind: "insight",
        text: "Use Array.isArray before typeof.",
        summary: "Array narrowing",
        nodeSlug: "type-narrowing",
        status: "pending",
        createdAt: now,
        updatedAt: now,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnProposeJournalInput), {
        workspaceRoot: "/work",
        kind: "handoff",
        text: "Stopped after Rep 1.",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnAppendJournalInput), {
        workspaceRoot: "/work",
        kind: "mission",
        text: "Master unions",
        proposalId: "journal-proposal-1",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRemoveJournalEntryInput), {
        workspaceRoot: "/work",
        entryId: "journal-1",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRemoveJournalEntryInput), {
        workspaceRoot: "/work",
        entryId: "   ",
      }),
    ).toBe(false);
  });

  it("decodes cognitiveType, cluster test-out, redo cluster, and bounded quiz scores", () => {
    const cognitive = Schema.decodeUnknownExit(LearnCognitiveType);
    for (const value of ["memory", "concept", "procedure", "design"]) {
      expect(accepts(cognitive, value), value).toBe(true);
    }
    expect(accepts(cognitive, "skill")).toBe(false);
    expect(LEARN_MASTERY_QUIZ_THRESHOLD).toBe(0.9);

    expect(
      accepts(Schema.decodeUnknownExit(LearnTestOutClusterInput), {
        workspaceRoot: "/work",
        clusterId: "fundamentals",
        score: 0.95,
        unassisted: true,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTestOutClusterInput), {
        workspaceRoot: "/work",
        clusterId: "fundamentals",
        score: 1.5,
        unassisted: true,
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRedoClusterInput), {
        workspaceRoot: "/work",
        clusterId: "fundamentals",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTestOutClusterResult), {
        passed: true,
        testedOutSlugs: ["vocab"],
        excludedSlugs: ["bevel"],
        tree: {
          courseId: "blender",
          title: "Blender",
          workspaceRoot: "/work",
          courseDir: "/work/course",
          nodes: [
            {
              slug: "vocab",
              title: "Vocab",
              childrenSlugs: [],
              status: "owned",
              hasCheck: true,
              isOverlaySplit: false,
              pendingProposalCount: 0,
              orphanedPatchCount: 0,
              hasPendingTwinRep: false,
              cognitiveType: "memory",
              testedOut: true,
            },
          ],
          updatedAt: "2026-12-07T00:00:00.000Z",
        },
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordExternalCheckInput), {
        workspaceRoot: "/work",
        nodeSlug: "vocab",
        passed: true,
        summary: "9/10",
        verifier: "quiz",
        score: 0.9,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordExternalCheckInput), {
        workspaceRoot: "/work",
        nodeSlug: "vocab",
        passed: true,
        summary: "bad",
        verifier: "quiz",
        score: -0.1,
      }),
    ).toBe(false);
  });
});

describe("learn mastery evidence contracts", () => {
  const now = "2026-12-14T00:00:00.000Z";
  const legacyDocument = {
    courseId: "ts",
    slug: "type-narrowing",
    title: "Type narrowing",
    childrenSlugs: [],
    status: "active",
    hasCheck: true,
    zoomContent: { material: "m", sheet: "s", cue: "c" },
    baseMaterial: "m",
    activePatches: [],
    pendingProposals: [],
    orphanedPatches: [],
    hintLevel: 0,
    hints: [],
    lastCheck: {
      passed: false,
      exitCode: 1,
      output: "",
      truncated: false,
      usedDirenv: false,
      ranAt: now,
    },
    mistakes: [
      {
        id: "m1",
        nodeSlug: "type-narrowing",
        category: "concept",
        summary: "s",
        status: "dismissed",
        cleanReps: 0,
        requiredCleanReps: 2,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  const wager = {
    id: "w1",
    prompt: "What does this print?",
    options: [
      { id: "a", label: "1" },
      { id: "b", label: "2" },
    ],
    correctOptionId: "b",
    explanation: "The closure captures the variable, not its value.",
    verificationTier: "tier2-causal-model",
  };

  it("decodes legacy documents unchanged and the new evidence fields when present", () => {
    const document = Schema.decodeUnknownExit(LearnNodeDocument);
    expect(accepts(document, legacyDocument)).toBe(true);
    expect(
      accepts(document, {
        ...legacyDocument,
        lastCheck: {
          ...legacyDocument.lastCheck,
          outcomeStatus: "environment_blocked",
          variant: "twin",
          assessmentRevision: "r1",
          sandboxed: true,
        },
        verificationTier: "tier1-executable",
        parentQuestion: "How does the CLI parse flags?",
        wager,
        evidence: [
          {
            id: "e1",
            kind: "prediction_wager",
            nodeSlug: "type-narrowing",
            observedAt: now,
            verdict: "contradicts",
            assessor: "deterministic",
            assistance: "none",
            environmentValid: true,
            confidence: "sure",
            selectedOptionId: "a",
            correct: false,
          },
        ],
        disputes: [
          {
            id: "d1",
            nodeSlug: "type-narrowing",
            learnerClaim: "The check rejects a valid answer.",
            status: "open",
            createdAt: now,
            updatedAt: now,
          },
        ],
        assessmentCapability: {
          hasExecutableCheck: true,
          hasTwinCheck: false,
          hasFileCheck: false,
          hasVisualCheck: false,
          verificationTier: "tier1-executable",
        },
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnCheckResult), {
        ...legacyDocument.lastCheck,
        outcomeStatus: "skipped",
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnTreeSnapshot), {
        courseId: "ts",
        title: "TS",
        workspaceRoot: "/work",
        courseDir: "/work/course",
        nodes: [],
        updatedAt: now,
        verificationTier: "ungraded-study-aid",
        compileReport: {
          valid: false,
          verificationTier: "ungraded-study-aid",
          errors: [{ code: "hands_on_without_check", nodeSlug: "intro", message: "m" }],
          warnings: [],
          discriminabilityIssues: [
            { code: "shared_check_command", nodeSlugs: ["a"], message: "m" },
          ],
          nodeReports: [
            {
              slug: "intro",
              verificationTier: "ungraded-study-aid",
              hasCheck: false,
              hasTwin: false,
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it("refuses wagers and visual primitives that cannot be graded or rendered", () => {
    const decodeWager = Schema.decodeUnknownExit(LearnWagerSpec);
    const primitive = Schema.decodeUnknownExit(LearnVisualPrimitiveSpec);
    expect(accepts(decodeWager, wager)).toBe(true);
    expect(accepts(decodeWager, { ...wager, correctOptionId: "c" })).toBe(false);
    expect(accepts(decodeWager, { ...wager, options: [wager.options[0]] })).toBe(false);

    expect(
      accepts(primitive, {
        kind: "state-memory-diff",
        id: "move",
        title: "After the move",
        frames: [
          { id: "f1", label: "Before", slots: [{ name: "s", value: "hi", status: "unchanged" }] },
        ],
      }),
    ).toBe(true);
    expect(
      accepts(primitive, {
        kind: "execution-timeline",
        id: "loop",
        title: "Loop",
        steps: [{ id: "s1", label: "Start", caption: "i = 0", activeLine: 1, outcome: "ok" }],
      }),
    ).toBe(true);
    const explorer = {
      kind: "causal-parameter-explorer",
      id: "cache",
      title: "Cache size",
      parameters: [{ id: "size", label: "Size", min: 0, max: 10, step: 1, defaultValue: 4 }],
      outcomes: [{ id: "thrash", label: "Thrashing" }],
      presets: [{ id: "tiny", label: "Tiny", values: { size: 1 } }],
      rules: [{ outcomeId: "thrash", when: [{ parameterId: "size", op: "lt", value: 2 }] }],
    };
    expect(accepts(primitive, explorer)).toBe(true);
    expect(
      accepts(primitive, {
        ...explorer,
        parameters: [{ id: "size", label: "Size", min: 0, max: 10, step: 1, defaultValue: 11 }],
      }),
    ).toBe(false);
    expect(accepts(primitive, { kind: "script", id: "x", title: "x" })).toBe(false);
    expect(accepts(primitive, { kind: "execution-timeline", id: "x", title: "x", steps: [] })).toBe(
      false,
    );
  });

  it("decodes the new Learn RPC payloads and keeps their additions optional", () => {
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordWagerInput), {
        workspaceRoot: "/work",
        nodeSlug: "closures",
        wagerId: "w1",
        selectedOptionId: "a",
        confidence: "think-so",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRecordWagerInput), {
        workspaceRoot: "/work",
        nodeSlug: "closures",
        wagerId: "w1",
        selectedOptionId: "a",
        confidence: "certain",
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnDisputeEvidenceInput), {
        workspaceRoot: "/work",
        nodeSlug: "closures",
        learnerClaim: "  ",
      }),
    ).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnPreflightResult), {
        ready: false,
        status: "missing_toolchain",
        runtime: "python",
        message: "python3 was not found",
        fallbackAvailable: true,
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnRunCheckInput), {
        workspaceRoot: "/w",
        variant: "twin",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnResolveMistakeInput), {
        workspaceRoot: "/w",
        mistakeId: "m1",
        action: "dismiss",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnCourseCompileReport), {
        valid: true,
        verificationTier: "tier1-executable",
        errors: [],
        warnings: [],
        discriminabilityIssues: [],
        nodeReports: [],
      }),
    ).toBe(true);
  });
});

const decodeLearnDraftSync = Schema.decodeUnknownSync(LearnDraft);

describe("learn draft contracts", () => {
  const draft = {
    id: "draft-1",
    revision: 3,
    phase: "drafting",
    planningThreadId: "thread-1",
    sources: [],
    linkedCourses: [],
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
  };

  it("decodes a fresh draft and one whose last attempt failed", () => {
    expect(accepts(Schema.decodeUnknownExit(LearnDraft), draft)).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnDraft), {
        ...draft,
        lastAttempt: {
          attemptId: "attempt-1",
          attemptNumber: 1,
          revision: 2,
          threadId: "thread-2",
          commandId: "learn-generate:attempt-1",
          startedAt: "2026-12-21T00:00:00.000Z",
          endedAt: "2026-12-21T00:01:00.000Z",
          outcome: "failed",
          failureReason: "invalid_course",
        },
      }),
    ).toBe(true);
    expect(accepts(Schema.decodeUnknownExit(LearnDraft), { ...draft, phase: "done" })).toBe(false);
  });

  it("lets a brief patch clear tool fields that a saved brief cannot hold as null", () => {
    const cleared = { tool: null, toolFamiliarity: null, toolInstalled: null };
    expect(accepts(Schema.decodeUnknownExit(LearnDraftBriefPatch), cleared)).toBe(true);
    expect(accepts(Schema.decodeUnknownExit(LearnDraftBriefPatch), { depth: null })).toBe(false);
    expect(accepts(Schema.decodeUnknownExit(LearnDraftBrief), { tool: null })).toBe(false);
  });

  it("names a draft by id or planning thread", () => {
    expect(accepts(Schema.decodeUnknownExit(LearnGetDraftInput), { draftId: "draft-1" })).toBe(
      true,
    );
    expect(
      accepts(Schema.decodeUnknownExit(LearnGetDraftInput), { planningThreadId: "thread-1" }),
    ).toBe(true);
    expect(accepts(Schema.decodeUnknownExit(LearnGetDraftInput), {})).toBe(false);
  });

  it("names drafts only in lowercase, so no two draft files collide on a case-insensitive disk", () => {
    const decode = Schema.decodeUnknownExit(LearnGetDraftInput);
    expect(accepts(decode, { draftId: "0f8fad5b-d9cb-469f-a165-70867728950e" })).toBe(true);
    expect(accepts(decode, { draftId: "0F8FAD5B-D9CB-469F-A165-70867728950E" })).toBe(false);
    expect(accepts(decode, { draftId: "Draft-1" })).toBe(false);
    expect(accepts(Schema.decodeUnknownExit(LearnDraft), { ...draft, id: "Draft-1" })).toBe(false);
  });

  it("decodes a wizard brief beside a legacy proposal, and drops a legacy pending question", () => {
    const decode = Schema.decodeUnknownExit(LearnDraft);
    const legacy = {
      ...draft,
      proposal: {
        title: "Go",
        topic: "Go",
        size: "standard",
        includeExercises: true,
        staged: true,
        proposal: {
          summary: "Go.",
          capstone: "An API.",
          pace: "Weekly",
          level: "Beginner",
          approach: "Hands-on",
          modules: ["Basics"],
        },
      },
      brief: {
        goal: "Build HTTP services in Go",
        depth: "deep",
        weeklyHours: 5,
        exclude: ["gRPC"],
        tool: "VS Code",
        toolFamiliarity: "some",
        toolInstalled: false,
        learnerFields: ["depth", "tool", "toolFamiliarity", "toolInstalled"],
        answers: [
          {
            questionId: "q1",
            field: "depth",
            question: "How deep?",
            answer: "",
            skipped: true,
            answeredAt: "2026-12-21T00:00:00.000Z",
          },
        ],
      },
      pendingQuestion: { questionId: "q2", question: "How many hours a week?" },
    };
    expect(accepts(decode, legacy)).toBe(true);
    expect(decodeLearnDraftSync(legacy)).not.toHaveProperty("pendingQuestion");
    expect(accepts(decode, { ...legacy, brief: { weeklyHours: 0 } })).toBe(false);
    expect(accepts(decode, { ...legacy, brief: { depth: "huge" } })).toBe(false);
    expect(accepts(decode, { ...legacy, brief: { toolFamiliarity: "expert" } })).toBe(false);
  });

  it("decodes a threadless wizard draft with exactly three options per question", () => {
    const decode = Schema.decodeUnknownExit(LearnDraft);
    const options = [
      { value: "new", label: "Brand new" },
      { value: "some", label: "Tried a bit", description: "A tutorial or two." },
      { value: "pro", label: "Use it at work" },
    ];
    const step = {
      stepId: "background",
      field: "background",
      question: "Where are you starting from?",
      options,
      skippable: true,
    };
    const { planningThreadId: _none, ...threadless } = draft;
    const wizardDraft = {
      ...threadless,
      wizard: {
        topic: "Learn Figma",
        steps: [step],
        tool: { question: "Which app?", options },
        generatedAt: "2026-12-21T00:00:00.000Z",
        source: "ai",
      },
    };
    expect(accepts(decode, wizardDraft)).toBe(true);
    expect(accepts(decode, { ...wizardDraft, wizard: { ...wizardDraft.wizard, steps: [] } })).toBe(
      true,
    );
    const withStep = (patch: object) => ({
      ...wizardDraft,
      wizard: { ...wizardDraft.wizard, steps: [{ ...step, ...patch }] },
    });
    expect(accepts(decode, withStep({ options: options.slice(0, 2) }))).toBe(false);
    expect(accepts(decode, withStep({ options: [...options, options[0]] }))).toBe(false);
    expect(accepts(decode, withStep({ field: "depth" }))).toBe(false);
    expect(
      accepts(decode, {
        ...wizardDraft,
        wizard: { ...wizardDraft.wizard, steps: [step, step, step, step, step] },
      }),
    ).toBe(false);
  });

  it("ensures a draft by a client-minted id or a legacy planning thread", () => {
    const decode = Schema.decodeUnknownExit(LearnEnsureDraftInput);
    expect(accepts(decode, { draftId: "draft-1", brief: { tool: "Figma" } })).toBe(true);
    expect(accepts(decode, { planningThreadId: "thread-1" })).toBe(true);
    expect(accepts(decode, { topic: "Go" })).toBe(false);
    expect(
      accepts(Schema.decodeUnknownExit(LearnUpdateDraftInput), {
        draftId: "draft-1",
        expectedRevision: 3,
        brief: { include: ["SQLite"], toolInstalled: true },
        wizardAnswers: [
          { stepId: "background", answer: "Brand new" },
          { stepId: "goal", skipped: true },
        ],
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnPlanDraftWizardInput), {
        draftId: "draft-1",
        topic: "Learn Figma for UI design",
      }),
    ).toBe(true);
    expect(
      accepts(Schema.decodeUnknownExit(LearnPlanDraftWizardInput), {
        draftId: "draft-1",
        topic: " ",
      }),
    ).toBe(false);
  });
});
