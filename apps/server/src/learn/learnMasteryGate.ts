import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnCheckVerifier,
  type LearnCognitiveType,
  type LearnHintLevel,
  type LearnNodeKind,
  type LearnNodeStatus,
  type LearnTwinRep,
} from "@t3tools/contracts/learn";
import { deriveLearnNodeStatus } from "@t3tools/shared/learnTree";

export { LEARN_MASTERY_QUIZ_THRESHOLD };

const PROCEDURE_VERIFIERS: ReadonlySet<LearnCheckVerifier> = new Set([
  "shell",
  "file",
  "uia",
  "agent",
  "widget",
]);

/** Evidence evaluated by a node's `cognitiveType` mastery gate. */
export interface LearnMasteryEvidence {
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly hasCheck: boolean;
  readonly locked: boolean;
  readonly checkPassed: boolean;
  /** The pass came after the answers were shown (a quiz retry): Silver at best. */
  readonly assistedPass?: boolean | undefined;
  readonly verifier?: LearnCheckVerifier | undefined;
  readonly hintLevel: LearnHintLevel;
  readonly twinRep?: Pick<LearnTwinRep, "status" | "assistedPassAt"> | undefined;
  /** Fractional quiz score in `[0, 1]` when `verifier === "quiz"`. */
  readonly quizScore?: number | undefined;
  /** True when the node was marked via an unassisted cluster diagnostic test-out (`>= 0.9`). */
  readonly testedOut?: boolean | undefined;
}

export type LearnMasteryGateReason =
  | "locked"
  | "no-check"
  | "not-passed"
  | "assisted-needs-twin-rep"
  | "memory-quiz-required"
  | "memory-score-below-threshold"
  | "procedure-real-check-required"
  | "concept-explain-back-required"
  | "owned";

export interface LearnMasteryGateDecision {
  readonly status: LearnNodeStatus;
  readonly satisfiesGate: boolean;
  readonly reason: LearnMasteryGateReason;
}

type LearnCognitiveEvidence = Pick<
  LearnMasteryEvidence,
  "cognitiveType" | "verifier" | "quizScore" | "testedOut"
>;

type LearnCognitiveGateReason = Extract<
  LearnMasteryGateReason,
  | "memory-quiz-required"
  | "memory-score-below-threshold"
  | "procedure-real-check-required"
  | "concept-explain-back-required"
>;

function cognitiveTypeGateReason(
  evidence: LearnCognitiveEvidence,
): LearnCognitiveGateReason | undefined {
  switch (evidence.cognitiveType) {
    case undefined:
      return undefined;
    case "memory": {
      if (evidence.verifier !== "quiz") return "memory-quiz-required";
      const scoreOk =
        evidence.testedOut === true ||
        (evidence.quizScore !== undefined && evidence.quizScore >= LEARN_MASTERY_QUIZ_THRESHOLD);
      return scoreOk ? undefined : "memory-score-below-threshold";
    }
    case "procedure": {
      // Canvas apps (Blender, Figma, AE) reach `owned` via `agent` at rung <= 2 or passed Twin Rep;
      // quizzes and quiz test-outs can never substitute for a real procedural check.
      const realCheck =
        evidence.testedOut !== true &&
        evidence.verifier !== undefined &&
        PROCEDURE_VERIFIERS.has(evidence.verifier);
      return realCheck ? undefined : "procedure-real-check-required";
    }
    case "concept": {
      const explainBack = evidence.verifier === "agent";
      const testedOutByQuiz =
        evidence.testedOut === true &&
        evidence.verifier === "quiz" &&
        (evidence.quizScore === undefined || evidence.quizScore >= LEARN_MASTERY_QUIZ_THRESHOLD);
      return explainBack || testedOutByQuiz ? undefined : "concept-explain-back-required";
    }
    case "design":
      return evidence.verifier === "agent" ? undefined : "concept-explain-back-required";
  }
}

/**
 * Whether a check's verifier and score count as evidence for the node's `cognitiveType`. A passed
 * check that fails this never counts as a pass, so it can settle neither Rep 1 nor the Twin Rep.
 */
export function evidenceSatisfiesCognitiveType(evidence: LearnCognitiveEvidence): boolean {
  return cognitiveTypeGateReason(evidence) === undefined;
}

/**
 * Applies `cognitiveType` mastery gates over `deriveLearnNodeStatus`: `memory` needs quiz >= 0.9,
 * `procedure` needs a real check (never a quiz), and `concept`/`design` need an agent explain-back
 * (with unassisted cluster test-out allowed for `memory`/`concept`). Evidence that misses the gate
 * counts as a failed check, so an earlier valid Rep 1 still reads `assisted`.
 */
export function evaluateLearnMasteryGate(evidence: LearnMasteryEvidence): LearnMasteryGateDecision {
  if (evidence.locked) {
    return { status: "locked", satisfiesGate: false, reason: "locked" };
  }
  if (!evidence.hasCheck) {
    return { status: "stub", satisfiesGate: false, reason: "no-check" };
  }

  const cognitiveReason = evidence.checkPassed ? cognitiveTypeGateReason(evidence) : undefined;
  const baseStatus = deriveLearnNodeStatus({
    hasCheck: evidence.hasCheck,
    checkPassed: evidence.checkPassed && cognitiveReason === undefined,
    assistedPass: evidence.assistedPass,
    hintLevel: evidence.hintLevel,
    twinRep: evidence.twinRep,
    locked: false,
  });

  switch (baseStatus) {
    case "assisted":
      return { status: "assisted", satisfiesGate: false, reason: "assisted-needs-twin-rep" };
    case "owned":
      return { status: "owned", satisfiesGate: true, reason: "owned" };
    default:
      return { status: "active", satisfiesGate: false, reason: cognitiveReason ?? "not-passed" };
  }
}

/**
 * Only `memory` and `concept` nodes (plus untyped `quiz` nodes) can be tested out by a cluster
 * diagnostic quiz. `procedure` and `design` nodes are always excluded.
 */
export function canTestOutNodeByQuiz(node: {
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly kind?: LearnNodeKind | undefined;
}): boolean {
  if (node.cognitiveType === "memory" || node.cognitiveType === "concept") return true;
  if (node.cognitiveType === "procedure" || node.cognitiveType === "design") return false;
  return node.kind === "quiz";
}

/**
 * Evaluates a cluster diagnostic test-out attempt. Unassisted scores >= 0.9 qualify eligible
 * `memory` / `concept` nodes while always excluding `procedure` and `design` nodes.
 */
export function evaluateClusterTestOut<
  T extends {
    readonly slug: string;
    readonly cognitiveType?: LearnCognitiveType | undefined;
    readonly kind?: LearnNodeKind | undefined;
  },
>(input: {
  readonly nodes: ReadonlyArray<T>;
  readonly score: number;
  readonly unassisted: boolean;
}): {
  readonly passed: boolean;
  readonly eligibleSlugs: ReadonlyArray<string>;
  readonly excludedSlugs: ReadonlyArray<string>;
} {
  const eligibleSlugs: string[] = [];
  const excludedSlugs: string[] = [];
  for (const node of input.nodes) {
    if (canTestOutNodeByQuiz(node)) {
      eligibleSlugs.push(node.slug);
    } else {
      excludedSlugs.push(node.slug);
    }
  }
  const passed = input.unassisted && input.score >= LEARN_MASTERY_QUIZ_THRESHOLD;
  return {
    passed,
    eligibleSlugs: passed ? eligibleSlugs : [],
    excludedSlugs,
  };
}
