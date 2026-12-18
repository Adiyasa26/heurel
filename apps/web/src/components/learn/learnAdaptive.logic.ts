import type { LearnEvidenceEntry, LearnNodeDocument } from "@t3tools/contracts/learn";
import { resolveLearnNodeKind } from "@t3tools/shared/learnTree";

/**
 * How much scaffolding a step shows, from the learner's own record on it:
 * `worked` keeps every step's detail open, `guided` is the course default,
 * `faded` and `independent` fold the details away so the learner tries first.
 */
export type LearnGuidanceLevel = "worked" | "guided" | "faded" | "independent";

export type LearnGuidanceReason =
  | "repeated-misses"
  | "deep-hints"
  | "open-mistakes"
  | "recent-miss"
  | "hints"
  | "first-attempt"
  | "assisted-pass"
  | "unaided-pass";

export interface LearnGuidance {
  readonly level: LearnGuidanceLevel;
  readonly reason: LearnGuidanceReason;
}

/** What each kind of evidence on a node says, kept apart so no column can stand in for another. */
export interface LearnEvidenceLedger {
  /** Passes a deterministic check or a person graded, with no hint or reveal in play. */
  readonly unaided: number;
  /** Passes after a hint, a reveal, or a retry with the answers shown. */
  readonly guided: number;
  /** Passes the tutor judged from what the learner sent; never authoritative. */
  readonly tutorJudged: number;
  /** Entries only the learner's word stands behind, such as an ungraded wager or explanation. */
  readonly selfReport: number;
  /** Passes of a server-issued variant of the exercise (a twin rep's own check). */
  readonly variantPasses: number;
}

type EvidenceNode = Pick<
  LearnNodeDocument,
  "evidence" | "fsrs" | "hintLevel" | "mistakes" | "twinRep" | "lastCheck"
>;

const isAttempt = (entry: LearnEvidenceEntry) =>
  (entry.kind === "check_result" || entry.kind === "transfer_attempt") && entry.environmentValid;

const isAuthoritative = (entry: LearnEvidenceEntry) =>
  entry.assessor === "deterministic" || entry.assessor === "human";

/** An attempt that counts toward unaided mastery: authoritative, passing, and without help. */
export const isUnaidedPass = (entry: LearnEvidenceEntry) =>
  isAttempt(entry) &&
  isAuthoritative(entry) &&
  entry.verdict === "supports" &&
  entry.assistance === "none";

export function learnEvidenceLedger(node: EvidenceNode): LearnEvidenceLedger {
  let unaided = 0;
  let guided = 0;
  let tutorJudged = 0;
  let selfReport = 0;
  let variantPasses = 0;
  for (const entry of node.evidence ?? []) {
    // A dispute or a hint request is not a pass of any kind, whoever logged it.
    if (entry.kind === "dispute" || entry.kind === "assistance_event") continue;
    if (entry.assessor === "self") {
      selfReport += 1;
      continue;
    }
    if (!isAttempt(entry) || entry.verdict !== "supports") continue;
    if (entry.assessor === "model") tutorJudged += 1;
    else if (entry.assistance !== "none") guided += 1;
    else unaided += 1;
    if (entry.kind === "transfer_attempt" && isAuthoritative(entry)) variantPasses += 1;
  }
  return { unaided, guided, tutorJudged, selfReport, variantPasses };
}

/** Misses since the latest pass, newest first; a blocked environment says nothing about the learner. */
function trailingMisses(node: EvidenceNode): number {
  let misses = 0;
  const evidence = node.evidence ?? [];
  for (let index = evidence.length - 1; index >= 0; index -= 1) {
    const entry = evidence[index]!;
    if (!isAttempt(entry)) continue;
    if (entry.verdict === "supports") break;
    if (entry.verdict === "contradicts") misses += 1;
  }
  return misses;
}

export function deriveLearnGuidance(node: EvidenceNode): LearnGuidance {
  const misses = trailingMisses(node);
  const openMistakes = (node.mistakes ?? []).filter(
    (mistake) => mistake.status === "active" || mistake.status === "retrying",
  ).length;
  if (misses >= 2) return { level: "worked", reason: "repeated-misses" };
  if (node.hintLevel >= 3) return { level: "worked", reason: "deep-hints" };
  if (openMistakes >= 2) return { level: "worked", reason: "open-mistakes" };
  if (misses === 1) return { level: "guided", reason: "recent-miss" };
  const evidence = node.evidence ?? [];
  if (evidence.some(isUnaidedPass)) return { level: "independent", reason: "unaided-pass" };
  if (evidence.some((entry) => isAttempt(entry) && entry.verdict === "supports")) {
    return { level: "faded", reason: "assisted-pass" };
  }
  if (node.hintLevel > 0 || openMistakes > 0) return { level: "guided", reason: "hints" };
  return { level: "guided", reason: "first-attempt" };
}

/** Whether step details show: worked opens all, faded and independent fold them until asked. */
export function learnGuidanceShowsStepDetail(level: LearnGuidanceLevel): boolean | undefined {
  if (level === "worked") return true;
  if (level === "faded" || level === "independent") return false;
  return undefined;
}

/** A started challenge, kept on this device only; the server holds every result. */
export interface LearnTransferMark {
  /** The newest evidence id when the challenge started; only later entries can answer it. */
  readonly afterEvidenceId: string | null;
  /** When the challenge started; answers go by time once `afterEvidenceId` left the capped ledger. */
  readonly startedAt: string;
  readonly hintLevelAtStart: number;
  /** The learner opened the steps during the challenge, which makes any pass guided. */
  readonly peeked: boolean;
  /** Which changed context the challenge asked for. */
  readonly contextIndex: number;
}

/** `transfer` re-does a practice step in a changed context; `recall` retakes a quiz cold. */
export type LearnTransferMode = "transfer" | "recall";

export type LearnTransferState =
  | { readonly phase: "scheduled"; readonly dueAt: string }
  | { readonly phase: "due" }
  | { readonly phase: "in-progress" }
  | {
      readonly phase: "result";
      readonly outcome: "unaided" | "guided" | "tutor-judged" | "missed";
      /** A server-issued variant checked the changed context, not just the learner's word. */
      readonly variantChecked: boolean;
    };

export interface LearnTransferChallenge {
  readonly mode: LearnTransferMode;
  readonly state: LearnTransferState;
}

type TransferNode = EvidenceNode &
  Pick<LearnNodeDocument, "slug" | "hasCheck" | "kind" | "role" | "handsOn" | "quiz"> &
  Partial<Pick<LearnNodeDocument, "status">>;

/** Evidence logged after the challenge started; once the start entry is gone, only time can tell. */
function evidenceSinceMark(
  evidence: ReadonlyArray<LearnEvidenceEntry>,
  mark: LearnTransferMark,
): ReadonlyArray<LearnEvidenceEntry> {
  if (mark.afterEvidenceId === null) return evidence;
  const index = evidence.findIndex((entry) => entry.id === mark.afterEvidenceId);
  if (index >= 0) return evidence.slice(index + 1);
  const startedAt = Date.parse(mark.startedAt);
  if (Number.isNaN(startedAt)) return [];
  return evidence.filter((entry) => Date.parse(entry.observedAt) >= startedAt);
}

/**
 * The delayed challenge for a node: none until an unaided pass exists (a legacy mastered node's
 * FSRS card stands in for one), then due when the server's FSRS card says so. FSRS reviews only clean unaided passes, so the schedule is the
 * server's; this device only remembers that a challenge was started.
 */
export function deriveLearnTransferChallenge(
  node: TransferNode,
  mark: LearnTransferMark | null,
): LearnTransferChallenge | null {
  const kind = resolveLearnNodeKind(node);
  if (!node.hasCheck || kind === "article") return null;
  const evidence = node.evidence ?? [];
  const legacyBaseline = node.status === "owned" && node.fsrs !== undefined;
  if (!legacyBaseline && !evidence.some(isUnaidedPass)) return null;
  const mode: LearnTransferMode = kind === "quiz" ? "recall" : "transfer";
  const fsrs = node.fsrs;
  if (mark !== null) {
    const since = evidenceSinceMark(evidence, mark);
    const answer = since.findLast(isAttempt);
    if (answer === undefined) return { mode, state: { phase: "in-progress" } };
    // The server rescheduled after this result and the review is due again: a fresh challenge.
    if (fsrs?.isDue === true && Date.parse(fsrs.dueAt) > Date.parse(answer.observedAt)) {
      return { mode, state: { phase: "due" } };
    }
    // A twin check runs beside the node check; its pass counts only when that main check passed too.
    const main =
      answer.kind === "transfer_attempt"
        ? since.findLast((entry) => isAttempt(entry) && entry.kind === "check_result")
        : undefined;
    const graded = main === undefined ? [answer] : [answer, main];
    const passed = graded.every((entry) => entry.verdict === "supports");
    const helped =
      mark.peeked ||
      node.hintLevel > mark.hintLevelAtStart ||
      graded.some((entry) => entry.assistance !== "none");
    const outcome = !passed
      ? "missed"
      : graded.some((entry) => entry.assessor === "model")
        ? "tutor-judged"
        : helped || !graded.every(isAuthoritative)
          ? "guided"
          : "unaided";
    return {
      mode,
      state: {
        phase: "result",
        outcome,
        variantChecked: passed && answer.kind === "transfer_attempt" && isAuthoritative(answer),
      },
    };
  }
  if (fsrs?.isDue === true) return { mode, state: { phase: "due" } };
  return node.fsrs === undefined
    ? null
    : { mode, state: { phase: "scheduled", dueAt: node.fsrs.dueAt } };
}

/** The changed context a challenge asks for rotates with every unaided pass, so retries differ. */
export function nextLearnTransferContextIndex(node: EvidenceNode, contextCount: number): number {
  if (contextCount <= 0) return 0;
  return (node.evidence ?? []).filter(isUnaidedPass).length % contextCount;
}
