import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnCheckOutcomeStatus,
  type LearnCheckVerifier,
  type LearnCognitiveType,
  type LearnHintLevel,
  type LearnNodeKind,
  type LearnNodeReadiness,
  type LearnNodeStatus,
  type LearnTwinRep,
} from "@heurel/contracts/learn";
import { deriveLearnNodeStatus } from "@heurel/shared/learnTree";

export { LEARN_MASTERY_QUIZ_THRESHOLD };

/** Verifiers that judge an artifact by fixed rules. Neither `agent` nor `quiz` is one. */
export const DETERMINISTIC_VERIFIERS: ReadonlySet<LearnCheckVerifier> = new Set([
  "shell",
  "file",
  "uia",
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
  /** False when the environment, not the learner, decided the run. */
  readonly environmentValid?: boolean | undefined;
  readonly outcomeStatus?: LearnCheckOutcomeStatus | undefined;
  /** Study-readiness of the node's material; unavailable (`planned` / `needs-repair`) material can never certify mastery. */
  readonly readiness?: LearnNodeReadiness | undefined;
}

export type LearnMasteryGateReason =
  | "locked"
  | "no-check"
  | "not-passed"
  | "environment-blocked"
  | "inconclusive-evidence"
  | "material-planned"
  | "material-needs-repair"
  | "agent-evidence-cannot-certify"
  | "assisted-needs-twin-rep"
  | "memory-quiz-required"
  | "memory-score-below-threshold"
  | "procedure-real-check-required"
  | "concept-explain-back-required"
  | "design-real-check-required"
  | "owned";

export interface LearnMasteryGateDecision {
  readonly status: LearnNodeStatus;
  readonly satisfiesGate: boolean;
  readonly reason: LearnMasteryGateReason;
}

type LearnCognitiveEvidence = Pick<
  LearnMasteryEvidence,
  | "cognitiveType"
  | "verifier"
  | "quizScore"
  | "testedOut"
  | "assistedPass"
  | "environmentValid"
  | "outcomeStatus"
  | "readiness"
>;

type LearnCognitiveGateReason = Extract<
  LearnMasteryGateReason,
  | "environment-blocked"
  | "inconclusive-evidence"
  | "material-planned"
  | "material-needs-repair"
  | "agent-evidence-cannot-certify"
  | "memory-quiz-required"
  | "memory-score-below-threshold"
  | "procedure-real-check-required"
  | "concept-explain-back-required"
  | "design-real-check-required"
>;

const isValidPassingQuizScore = (score: number | undefined): boolean =>
  score !== undefined &&
  Number.isFinite(score) &&
  score >= LEARN_MASTERY_QUIZ_THRESHOLD &&
  score <= 1;

const quizMeetsThreshold = (evidence: LearnCognitiveEvidence) =>
  evidence.verifier === "quiz" &&
  (evidence.testedOut === true
    ? evidence.quizScore === undefined || isValidPassingQuizScore(evidence.quizScore)
    : isValidPassingQuizScore(evidence.quizScore));

const deterministicCheck = (evidence: LearnCognitiveEvidence) =>
  evidence.testedOut !== true &&
  evidence.verifier !== undefined &&
  DETERMINISTIC_VERIFIERS.has(evidence.verifier);

const readinessGateReason = (
  readiness: LearnNodeReadiness | undefined,
): Extract<LearnCognitiveGateReason, "material-planned" | "material-needs-repair"> | undefined =>
  readiness === "planned"
    ? "material-planned"
    : readiness === "needs-repair"
      ? "material-needs-repair"
      : undefined;

/** Legacy callers omit `readiness`; `planned` and `needs-repair` material cannot certify mastery. */
export const isLearnReadinessCertifiable = (readiness: LearnNodeReadiness | undefined): boolean =>
  readinessGateReason(readiness) === undefined;

function cognitiveTypeGateReason(
  evidence: LearnCognitiveEvidence,
): LearnCognitiveGateReason | undefined {
  if (evidence.environmentValid === false || evidence.outcomeStatus === "environment_blocked") {
    return "environment-blocked";
  }
  if (evidence.outcomeStatus === "inconclusive") {
    return "inconclusive-evidence";
  }
  const readinessReason = readinessGateReason(evidence.readiness);
  if (readinessReason !== undefined) {
    return readinessReason;
  }
  // A model's verdict is advice: it never certifies mastery, whatever the node's type.
  if (evidence.verifier === "agent") return "agent-evidence-cannot-certify";
  switch (evidence.cognitiveType) {
    case undefined:
      if (evidence.testedOut === true) {
        if (evidence.verifier !== "quiz") return "memory-quiz-required";
        if (evidence.quizScore !== undefined && !isValidPassingQuizScore(evidence.quizScore)) {
          return "memory-score-below-threshold";
        }
      }
      return undefined;
    case "memory":
      if (evidence.verifier !== "quiz") return "memory-quiz-required";
      return quizMeetsThreshold(evidence) ? undefined : "memory-score-below-threshold";
    case "procedure":
      // Quizzes and quiz test-outs can never substitute for a real procedural check.
      return deterministicCheck(evidence) ? undefined : "procedure-real-check-required";
    case "concept":
      return deterministicCheck(evidence) || quizMeetsThreshold(evidence)
        ? undefined
        : "concept-explain-back-required";
    case "design":
      return deterministicCheck(evidence) ? undefined : "design-real-check-required";
  }
}

/**
 * Whether a check's verifier and score count as independent evidence for the node's
 * `cognitiveType`. An assisted, failed, or non-qualifying pass settles neither Rep 1 nor Rep 2.
 */
export function evidenceSatisfiesCognitiveType(evidence: LearnCognitiveEvidence): boolean {
  if (evidence.assistedPass === true || evidence.outcomeStatus === "failed") return false;
  return cognitiveTypeGateReason(evidence) === undefined;
}

/**
 * `cognitiveType` gates over `deriveLearnNodeStatus`: `memory` needs quiz >= 0.9, `procedure` and
 * `design` a deterministic check, `concept` either. An `agent` pass is Silver at best; other
 * evidence that misses the gate counts as a failed check, so a valid Rep 1 still reads `assisted`.
 */
export function evaluateLearnMasteryGate(evidence: LearnMasteryEvidence): LearnMasteryGateDecision {
  if (evidence.locked) {
    return { status: "locked", satisfiesGate: false, reason: "locked" };
  }
  if (!evidence.hasCheck) {
    return { status: "stub", satisfiesGate: false, reason: "no-check" };
  }

  const passed = evidence.checkPassed && evidence.outcomeStatus !== "failed";
  const cognitiveReason = passed ? cognitiveTypeGateReason(evidence) : undefined;
  if (cognitiveReason === "agent-evidence-cannot-certify") {
    return { status: "assisted", satisfiesGate: false, reason: cognitiveReason };
  }
  const baseStatus = deriveLearnNodeStatus({
    hasCheck: evidence.hasCheck,
    checkPassed: passed && cognitiveReason === undefined,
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
      return {
        status: "active",
        satisfiesGate: false,
        reason:
          cognitiveReason ??
          (evidence.environmentValid === false || evidence.outcomeStatus === "environment_blocked"
            ? "environment-blocked"
            : evidence.outcomeStatus === "inconclusive"
              ? "inconclusive-evidence"
              : "not-passed"),
      };
  }
}

/**
 * Only certifiable `memory` and `concept` nodes (plus untyped `quiz` nodes) can be tested out by a
 * cluster diagnostic quiz. `procedure`, `design`, `planned`, and `needs-repair` nodes are excluded.
 */
export function canTestOutNodeByQuiz(node: {
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly kind?: LearnNodeKind | undefined;
  readonly readiness?: LearnNodeReadiness | undefined;
}): boolean {
  if (!isLearnReadinessCertifiable(node.readiness)) return false;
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
    readonly readiness?: LearnNodeReadiness | undefined;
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
  const passed = input.unassisted && isValidPassingQuizScore(input.score);
  return {
    passed,
    eligibleSlugs: passed ? eligibleSlugs : [],
    excludedSlugs,
  };
}
