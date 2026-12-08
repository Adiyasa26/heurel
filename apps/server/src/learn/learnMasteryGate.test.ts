import { describe, expect, it } from "vite-plus/test";

import {
  canTestOutNodeByQuiz,
  evaluateClusterTestOut,
  evaluateLearnMasteryGate,
  evidenceSatisfiesCognitiveType,
  LEARN_MASTERY_QUIZ_THRESHOLD,
} from "./learnMasteryGate.ts";

describe("learnMasteryGate", () => {
  it("enforces cognitiveType mastery gates across memory, procedure, concept, and design", () => {
    const base = { hasCheck: true, locked: false, hintLevel: 0 as const };

    // Memory: requires quiz >= 0.9
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "memory",
        checkPassed: true,
        verifier: "quiz",
        quizScore: LEARN_MASTERY_QUIZ_THRESHOLD,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "memory",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 0.89,
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "memory-score-below-threshold" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "memory",
        checkPassed: true,
        verifier: "agent",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "memory-quiz-required" });

    // Procedure: any real check (shell | file | uia | agent) at rung <= 2 or passed Twin Rep -> owned
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "procedure",
        checkPassed: true,
        verifier: "agent",
        hintLevel: 1,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    for (const verifier of ["shell", "file", "uia", "agent", "widget"] as const) {
      expect(
        evaluateLearnMasteryGate({
          ...base,
          cognitiveType: "procedure",
          checkPassed: true,
          verifier,
          hintLevel: 2,
        }),
        verifier,
      ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });
    }

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "procedure",
        checkPassed: true,
        verifier: "agent",
        hintLevel: 3,
        twinRep: { status: "pending", assistedPassAt: "2026-12-07T00:00:00.000Z" },
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "procedure",
        checkPassed: true,
        verifier: "agent",
        hintLevel: 4,
        twinRep: { status: "passed", assistedPassAt: "2026-12-07T00:00:00.000Z" },
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    // Procedure cannot be owned via quiz or quiz test-out
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "procedure",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 1,
        testedOut: true,
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "procedure-real-check-required" });

    // Concept: agent explain-back OR unassisted cluster test-out
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "concept",
        checkPassed: true,
        verifier: "agent",
        hintLevel: 2,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "concept",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 0.95,
        testedOut: true,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "concept",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 0.85,
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "concept-explain-back-required" });

    // Design: agent explain-back only (never quiz test-out)
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "design",
        checkPassed: true,
        verifier: "agent",
        hintLevel: 1,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "design",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 1,
        testedOut: true,
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "concept-explain-back-required" });
  });

  it("preserves legacy deriveLearnNodeStatus behavior, locked gates, stubs, and monotonic assisted credit", () => {
    expect(
      evaluateLearnMasteryGate({
        hasCheck: true,
        locked: true,
        cognitiveType: "memory",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 1,
        hintLevel: 0,
      }),
    ).toEqual({ status: "locked", satisfiesGate: false, reason: "locked" });

    expect(
      evaluateLearnMasteryGate({
        hasCheck: false,
        locked: false,
        checkPassed: false,
        hintLevel: 0,
      }),
    ).toEqual({ status: "stub", satisfiesGate: false, reason: "no-check" });

    expect(
      evaluateLearnMasteryGate({
        hasCheck: true,
        locked: false,
        checkPassed: true,
        hintLevel: 2,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    // Failed Rep 2 keeps monotonic assisted credit from Rep 1
    expect(
      evaluateLearnMasteryGate({
        hasCheck: true,
        locked: false,
        cognitiveType: "procedure",
        checkPassed: false,
        verifier: "shell",
        hintLevel: 3,
        twinRep: { status: "pending", assistedPassAt: "2026-12-07T00:00:00.000Z" },
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });
  });

  it("checks cognitiveType evidence before rung-3 assisted credit", () => {
    const rung3 = { hasCheck: true, locked: false, hintLevel: 3 as const, checkPassed: true };

    expect(
      evaluateLearnMasteryGate({
        ...rung3,
        cognitiveType: "memory",
        verifier: "quiz",
        quizScore: 0.7,
        twinRep: { status: "pending" },
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "memory-score-below-threshold" });
    expect(
      evaluateLearnMasteryGate({
        ...rung3,
        cognitiveType: "procedure",
        verifier: "quiz",
        quizScore: 1,
        twinRep: { status: "pending" },
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "procedure-real-check-required" });
    // A later invalid check never erases a valid Rep 1.
    expect(
      evaluateLearnMasteryGate({
        ...rung3,
        cognitiveType: "procedure",
        verifier: "quiz",
        twinRep: { status: "pending", assistedPassAt: "2026-12-07T00:00:00.000Z" },
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });
    expect(
      evaluateLearnMasteryGate({
        ...rung3,
        cognitiveType: "procedure",
        verifier: "shell",
        twinRep: { status: "pending" },
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });

    expect(
      evidenceSatisfiesCognitiveType({ cognitiveType: "memory", verifier: "quiz", quizScore: 0.7 }),
    ).toBe(false);
    expect(evidenceSatisfiesCognitiveType({ cognitiveType: "procedure", verifier: "quiz" })).toBe(
      false,
    );
    expect(evidenceSatisfiesCognitiveType({ cognitiveType: "design", verifier: "agent" })).toBe(
      true,
    );
    expect(evidenceSatisfiesCognitiveType({ verifier: "quiz" })).toBe(true);
  });

  it("excludes procedure and design nodes from cluster quiz test-out while admitting memory and concept", () => {
    expect(canTestOutNodeByQuiz({ cognitiveType: "memory" })).toBe(true);
    expect(canTestOutNodeByQuiz({ cognitiveType: "concept" })).toBe(true);
    expect(canTestOutNodeByQuiz({ cognitiveType: "procedure" })).toBe(false);
    expect(canTestOutNodeByQuiz({ cognitiveType: "design" })).toBe(false);
    expect(canTestOutNodeByQuiz({ kind: "quiz" })).toBe(true);
    expect(canTestOutNodeByQuiz({ kind: "challenge" })).toBe(false);

    const nodes = [
      { slug: "vocab", cognitiveType: "memory" as const },
      { slug: "mental-model", cognitiveType: "concept" as const },
      { slug: "bevel-mesh", cognitiveType: "procedure" as const },
      { slug: "topology-plan", cognitiveType: "design" as const },
    ];

    expect(evaluateClusterTestOut({ nodes, score: 0.92, unassisted: true })).toEqual({
      passed: true,
      eligibleSlugs: ["vocab", "mental-model"],
      excludedSlugs: ["bevel-mesh", "topology-plan"],
    });

    expect(evaluateClusterTestOut({ nodes, score: 0.89, unassisted: true })).toEqual({
      passed: false,
      eligibleSlugs: [],
      excludedSlugs: ["bevel-mesh", "topology-plan"],
    });

    expect(evaluateClusterTestOut({ nodes, score: 1, unassisted: false })).toEqual({
      passed: false,
      eligibleSlugs: [],
      excludedSlugs: ["bevel-mesh", "topology-plan"],
    });
  });
});
