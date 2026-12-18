import { describe, expect, it } from "vite-plus/test";

import {
  canTestOutNodeByQuiz,
  evaluateClusterTestOut,
  evaluateLearnMasteryGate,
  evidenceSatisfiesCognitiveType,
  isLearnReadinessCertifiable,
  LEARN_MASTERY_QUIZ_THRESHOLD,
} from "./learnMasteryGate.ts";

describe("learnMasteryGate", () => {
  it("never lets an agent verdict certify mastery, on any node type", () => {
    const base = { hasCheck: true, locked: false, checkPassed: true, verifier: "agent" as const };
    for (const cognitiveType of [undefined, "memory", "procedure", "concept", "design"] as const) {
      for (const hintLevel of [0, 1, 2] as const) {
        expect(
          evaluateLearnMasteryGate({ ...base, cognitiveType, hintLevel }),
          `${cognitiveType ?? "untyped"} at rung ${hintLevel}`,
        ).toEqual({
          status: "assisted",
          satisfiesGate: false,
          reason: "agent-evidence-cannot-certify",
        });
      }
      expect(
        evaluateLearnMasteryGate({
          ...base,
          cognitiveType,
          hintLevel: 4,
          twinRep: { status: "passed", assistedPassAt: "2026-12-07T00:00:00.000Z" },
        }),
      ).toMatchObject({ satisfiesGate: false, reason: "agent-evidence-cannot-certify" });
      expect(evidenceSatisfiesCognitiveType({ cognitiveType, verifier: "agent" })).toBe(false);
    }
  });

  it("never counts a run the environment blocked", () => {
    const base = {
      hasCheck: true,
      locked: false,
      hintLevel: 0 as const,
      verifier: "shell" as const,
    };
    expect(
      evaluateLearnMasteryGate({ ...base, checkPassed: true, environmentValid: false }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "environment-blocked" });
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "procedure",
        checkPassed: false,
        outcomeStatus: "environment_blocked",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "environment-blocked" });
    expect(
      evaluateLearnMasteryGate({ ...base, checkPassed: true, environmentValid: true }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });
  });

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
        verifier: "widget",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "memory-quiz-required" });

    // Procedure: a deterministic check at rung <= 2 or a passed Twin Rep -> owned
    for (const verifier of ["shell", "file", "uia", "widget"] as const) {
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
        verifier: "uia",
        hintLevel: 3,
        twinRep: { status: "pending", assistedPassAt: "2026-12-07T00:00:00.000Z" },
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "procedure",
        checkPassed: true,
        verifier: "file",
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

    // Concept: a deterministic check, a quiz at the threshold, or an unassisted cluster test-out
    for (const evidence of [
      { verifier: "widget" as const },
      { verifier: "quiz" as const, quizScore: LEARN_MASTERY_QUIZ_THRESHOLD },
    ]) {
      expect(
        evaluateLearnMasteryGate({
          ...base,
          cognitiveType: "concept",
          checkPassed: true,
          hintLevel: 2,
          ...evidence,
        }),
      ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });
    }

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

    // Design: a deterministic check on the artifact only (never a quiz or quiz test-out)
    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "design",
        checkPassed: true,
        verifier: "file",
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
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "design-real-check-required" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        cognitiveType: "design",
        checkPassed: true,
        verifier: "quiz",
        quizScore: 1,
        testedOut: true,
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "design-real-check-required" });
  });

  it("blocks inconclusive, failed, assisted, or weak evidence from certifying design proficiency", () => {
    const base = {
      hasCheck: true,
      locked: false,
      cognitiveType: "design" as const,
      hintLevel: 0 as const,
    };

    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        outcomeStatus: "inconclusive",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "inconclusive-evidence" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        outcomeStatus: "failed",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "not-passed" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        assistedPass: true,
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });

    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        hintLevel: 3,
        twinRep: { status: "pending" },
      }),
    ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });

    // A cold pass at hintLevel < 3 succeeds even if a stale pending twin rep remains.
    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        twinRep: { status: "pending" },
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    // Needs-repair and planned material can never newly certify mastery, while preserving prior Rep 1 credit.
    expect(isLearnReadinessCertifiable(undefined)).toBe(true);
    expect(isLearnReadinessCertifiable("ready")).toBe(true);
    expect(isLearnReadinessCertifiable("planned")).toBe(false);
    expect(isLearnReadinessCertifiable("needs-repair")).toBe(false);

    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        readiness: "needs-repair",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "material-needs-repair" });
    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        readiness: "planned",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "material-planned" });
    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "agent",
        readiness: "planned",
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "material-planned" });
    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: "shell",
        readiness: "ready",
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });
    for (const readiness of ["needs-repair", "planned"] as const) {
      expect(
        evaluateLearnMasteryGate({
          ...base,
          checkPassed: true,
          verifier: "shell",
          hintLevel: 3,
          twinRep: { status: "pending", assistedPassAt: "2026-12-07T00:00:00.000Z" },
          readiness,
        }),
        readiness,
      ).toEqual({ status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" });
      expect(
        evidenceSatisfiesCognitiveType({
          cognitiveType: "design",
          verifier: "shell",
          readiness,
        }),
        readiness,
      ).toBe(false);
    }
    expect(
      evidenceSatisfiesCognitiveType({
        cognitiveType: "memory",
        verifier: "quiz",
        quizScore: 1,
        readiness: "planned",
      }),
    ).toBe(false);
    expect(
      evidenceSatisfiesCognitiveType({
        cognitiveType: "memory",
        verifier: "quiz",
        quizScore: 1,
        readiness: "ready",
      }),
    ).toBe(true);

    expect(
      evaluateLearnMasteryGate({
        ...base,
        checkPassed: true,
        verifier: undefined,
      }),
    ).toEqual({ status: "active", satisfiesGate: false, reason: "design-real-check-required" });

    expect(
      evidenceSatisfiesCognitiveType({
        cognitiveType: "design",
        verifier: "shell",
        assistedPass: true,
      }),
    ).toBe(false);
    expect(
      evidenceSatisfiesCognitiveType({
        cognitiveType: "design",
        verifier: "shell",
        outcomeStatus: "inconclusive",
      }),
    ).toBe(false);
    expect(
      evidenceSatisfiesCognitiveType({
        cognitiveType: "memory",
        verifier: "quiz",
        testedOut: true,
        quizScore: 0.5,
      }),
    ).toBe(false);

    // Existing untyped diagnostic quizzes at authored thresholds stay allowed.
    expect(
      evaluateLearnMasteryGate({
        hasCheck: true,
        locked: false,
        checkPassed: true,
        verifier: "quiz",
        quizScore: 0.75,
        hintLevel: 0,
      }),
    ).toEqual({ status: "owned", satisfiesGate: true, reason: "owned" });

    expect(
      evaluateClusterTestOut({
        nodes: [{ slug: "vocab", cognitiveType: "memory" as const }],
        score: Number.POSITIVE_INFINITY,
        unassisted: true,
      }),
    ).toEqual({ passed: false, eligibleSlugs: [], excludedSlugs: [] });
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
      false,
    );
    expect(evidenceSatisfiesCognitiveType({ cognitiveType: "design", verifier: "uia" })).toBe(true);
    expect(evidenceSatisfiesCognitiveType({ verifier: "quiz" })).toBe(true);
  });

  it("excludes procedure and design nodes from cluster quiz test-out while admitting memory and concept", () => {
    expect(canTestOutNodeByQuiz({ cognitiveType: "memory" })).toBe(true);
    expect(canTestOutNodeByQuiz({ cognitiveType: "concept" })).toBe(true);
    expect(canTestOutNodeByQuiz({ cognitiveType: "procedure" })).toBe(false);
    expect(canTestOutNodeByQuiz({ cognitiveType: "design" })).toBe(false);
    expect(canTestOutNodeByQuiz({ kind: "quiz" })).toBe(true);
    expect(canTestOutNodeByQuiz({ kind: "quiz", readiness: "ready" })).toBe(true);
    expect(canTestOutNodeByQuiz({ kind: "quiz", readiness: "needs-repair" })).toBe(false);
    expect(canTestOutNodeByQuiz({ kind: "quiz", readiness: "planned" })).toBe(false);
    expect(canTestOutNodeByQuiz({ cognitiveType: "memory", readiness: "needs-repair" })).toBe(
      false,
    );
    expect(canTestOutNodeByQuiz({ cognitiveType: "memory", readiness: "planned" })).toBe(false);
    expect(canTestOutNodeByQuiz({ cognitiveType: "concept", readiness: "planned" })).toBe(false);
    expect(canTestOutNodeByQuiz({ cognitiveType: "concept", readiness: "ready" })).toBe(true);
    expect(canTestOutNodeByQuiz({ kind: "hands-on" })).toBe(false);

    const nodes = [
      { slug: "vocab", cognitiveType: "memory" as const },
      { slug: "mental-model", cognitiveType: "concept" as const, readiness: "ready" as const },
      { slug: "planned-quiz", kind: "quiz" as const, readiness: "planned" as const },
      { slug: "planned-concept", cognitiveType: "concept" as const, readiness: "planned" as const },
      { slug: "broken-quiz", cognitiveType: "memory" as const, readiness: "needs-repair" as const },
      { slug: "bevel-mesh", cognitiveType: "procedure" as const },
      { slug: "topology-plan", cognitiveType: "design" as const },
    ];

    expect(evaluateClusterTestOut({ nodes, score: 0.92, unassisted: true })).toEqual({
      passed: true,
      eligibleSlugs: ["vocab", "mental-model"],
      excludedSlugs: [
        "planned-quiz",
        "planned-concept",
        "broken-quiz",
        "bevel-mesh",
        "topology-plan",
      ],
    });

    expect(evaluateClusterTestOut({ nodes, score: 0.89, unassisted: true })).toEqual({
      passed: false,
      eligibleSlugs: [],
      excludedSlugs: [
        "planned-quiz",
        "planned-concept",
        "broken-quiz",
        "bevel-mesh",
        "topology-plan",
      ],
    });

    expect(evaluateClusterTestOut({ nodes, score: 1, unassisted: false })).toEqual({
      passed: false,
      eligibleSlugs: [],
      excludedSlugs: [
        "planned-quiz",
        "planned-concept",
        "broken-quiz",
        "bevel-mesh",
        "topology-plan",
      ],
    });
  });
});
