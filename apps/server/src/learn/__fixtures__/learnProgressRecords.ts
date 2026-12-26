// oxlint-disable effecttsgo/node-builtin-import -- the tests that use this work on real course folders
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { LearnEvidenceEntry } from "@heurel/contracts/learn";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { LearnProgressRecords } from "../LearnOverlayService.ts";
import type { LearnProgressOverview } from "../learnProgressRows.ts";
import { LearnProgressStore } from "../LearnProgressStore.ts";

const at = (minute: number) => `2026-05-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

const evidence = (
  id: string,
  nodeSlug: string,
  observedAt: string,
  rest: Partial<LearnEvidenceEntry> = {},
): LearnEvidenceEntry => ({
  id,
  kind: "check_result",
  nodeSlug,
  observedAt,
  verdict: "supports",
  assessor: "deterministic",
  assistance: "none",
  environmentValid: true,
  ...rest,
});

const check = {
  passed: true,
  exitCode: 0,
  output: "ok\n„Ünïcode“ \u0000",
  truncated: false,
  usedDirenv: false,
  ranAt: at(5),
  verifier: "quiz",
  score: 0.75,
  outcomeStatus: "passed",
  variant: "main",
  assessmentRevision: "rev-1",
  sandboxed: true,
} as const;

/** Lessons of the made-up course's map; `history` and `ghost` below are no longer in it. */
export const SAMPLE_MAP = [{ slug: "intro" }, { slug: "loops" }, { slug: "unread" }];

export const SAMPLE_OVERVIEW: LearnProgressOverview = {
  title: "Sample course",
  finished: 1,
  total: 3,
  activeLesson: { slug: "loops", title: "Loops" },
};

/** Old JSON that uses every field, with moments that fit together, that repeat and that do not. */
export const SAMPLE_RECORDS: LearnProgressRecords = {
  progress: {
    version: 1,
    activeNodeSlug: "loops",
    depth: "guided",
    lastActiveAt: at(40),
    introSeenAt: at(0),
    lastSessionHandoff: { nodeSlug: "intro", summary: "Stopped at quotes", updatedAt: at(39) },
    nodes: {
      loops: {
        hintLevel: 2,
        twinRep: {
          id: "twin-1",
          nodeSlug: "loops",
          conceptTag: "loop",
          prompt: "Again, with other numbers",
          status: "pending",
          createdAt: at(8),
          lastCheck: { ...check, passed: false, exitCode: null },
          assistedPassAt: at(9),
          startedAt: at(10),
        },
        lastCheck: check,
        checkHistory: [
          { ranAt: at(3), passed: false, reasonCode: "exit_nonzero", misconceptionTag: "off-by-1" },
          { ranAt: at(4), passed: false },
          { ranAt: at(4), passed: true, variant: "twin" },
          { ranAt: at(5), passed: true, outcomeStatus: "passed", assessmentRevision: "rev-1" },
        ],
        quizAttempts: [
          { ranAt: at(2), passed: false, answers: [{ questionId: "q1", passed: false }] },
          {
            ranAt: at(5),
            passed: true,
            assisted: true,
            answers: [{ questionId: "q1", passed: true, answer: "for" }],
          },
        ],
        completedStepIds: ["step-1", "step-2"],
        readAt: at(6),
      },
      intro: {
        hintLevel: 0,
        checkHistory: [{ ranAt: at(5), passed: true, sandboxed: false }],
        fsrs: {
          stability: 2.5,
          difficulty: 5.1,
          retrievability: 0.9,
          dueAt: at(50),
          lastReviewedAt: at(5),
          reps: 3,
          lapses: 1,
          isDue: false,
        },
        lastCheckCriteria: [{ label: "Prints", passed: true, detail: "yes" }],
        testedOut: true,
      },
      history: { hintLevel: 4, checkHistory: [{ ranAt: at(1), passed: true }] },
    },
    mistakes: [
      {
        id: "mistake-1",
        nodeSlug: "loops",
        category: "concept",
        summary: "Counts from one",
        detail: "Starts at 1",
        status: "active",
        cleanReps: 0,
        requiredCleanReps: 2,
        createdAt: at(3),
        updatedAt: at(3),
      },
      {
        id: "mistake-2",
        nodeSlug: "intro",
        category: "system",
        summary: "",
        status: "resolved",
        cleanReps: 2,
        requiredCleanReps: 2,
        createdAt: at(2),
        updatedAt: at(5),
      },
    ],
    evidence: [
      evidence("e-late", "loops", at(5), { variant: "main", assessmentRevision: "rev-1" }),
      evidence("e-twice", "loops", at(4), { verdict: "contradicts" }),
      evidence("e-guess", "intro", at(1), {
        kind: "prediction_wager",
        confidence: "guessing",
        selectedOptionId: "b",
        correct: false,
        challengeInstanceId: "challenge-1",
      }),
      evidence("e-first", "loops", at(3), { kind: "transfer_attempt", criterionId: "c1" }),
      evidence("e-ghost", "ghost", at(5), { kind: "explanation", summary: "Said it well" }),
    ],
    disputes: [
      {
        id: "dispute-1",
        nodeSlug: "loops",
        criterionId: "c1",
        learnerClaim: "My answer was right",
        status: "upheld",
        createdAt: at(4),
        updatedAt: at(7),
        resolutionNote: "It was",
      },
    ],
  },
  routes: {
    version: 1,
    routes: [
      {
        id: "route-1",
        name: "Short way",
        steps: ["intro", "loops"],
        goalSlug: "loops",
        createdAt: at(11),
        updatedAt: at(12),
      },
      {
        id: "route-2",
        name: "Old way",
        steps: ["history", "intro"],
        forkedFrom: "route-1",
        deactivatedAt: at(14),
        createdAt: at(13),
        updatedAt: at(14),
      },
    ],
    active: { kind: "goal", goalSlug: "loops" },
  },
};

export const SAMPLE_IMPORT = {
  course: { uid: "uid-sample", courseId: "sample" },
  map: SAMPLE_MAP,
  records: SAMPLE_RECORDS,
  overview: SAMPLE_OVERVIEW,
};

/** An empty course folder and where its progress goes. */
export const makeCourse = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const folder = yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped());
  const root = NodePath.join(folder, "course");
  NodeFS.mkdirSync(NodePath.join(root, ".heurel-learn"), { recursive: true });
  return { folder, root, file: NodePath.join(root, ".heurel-learn", "progress.sqlite") };
});

export const importedCourse = Effect.gen(function* () {
  const course = yield* makeCourse;
  const store = yield* LearnProgressStore;
  yield* store.importCourse(course.file, SAMPLE_IMPORT);
  return { ...course, store };
});
