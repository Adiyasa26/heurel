import type {
  LearnEvidenceEntry,
  LearnFsrsState,
  LearnNodeDocument,
} from "@t3tools/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveLearnGuidance,
  deriveLearnTransferChallenge,
  learnEvidenceLedger,
  type LearnTransferMark,
} from "./learnAdaptive.logic";

let seq = 0;
const entry = (overrides: Partial<LearnEvidenceEntry>): LearnEvidenceEntry => ({
  id: `evidence-${(seq += 1)}`,
  kind: "check_result",
  nodeSlug: "frames",
  observedAt: "2026-12-01T00:00:00.000Z",
  verdict: "supports",
  assessor: "deterministic",
  assistance: "none",
  environmentValid: true,
  ...overrides,
});

const fsrs = (isDue: boolean): LearnFsrsState => ({
  stability: 3,
  difficulty: 5,
  retrievability: 0.8,
  // A due card fell due before any answer in these fixtures; a scheduled one is still ahead.
  dueAt: isDue ? "2026-11-30T00:00:00.000Z" : "2026-12-10T00:00:00.000Z",
  reps: 1,
  lapses: 0,
  isDue,
});

const node = (
  evidence: LearnEvidenceEntry[],
  extra: Partial<Pick<LearnNodeDocument, "fsrs" | "hintLevel" | "status">> = {},
) => ({
  slug: "frames",
  hasCheck: true,
  kind: "hands-on" as const,
  hintLevel: 0 as LearnNodeDocument["hintLevel"],
  evidence,
  ...extra,
});

const mark = (afterEvidenceId: string | null, peeked = false): LearnTransferMark => ({
  afterEvidenceId,
  startedAt: "2026-12-05T00:00:00.000Z",
  hintLevelAtStart: 0,
  peeked,
  contextIndex: 0,
});

describe("learnEvidenceLedger", () => {
  it("keeps unaided, guided, tutor-judged and self-report apart", () => {
    expect(
      learnEvidenceLedger(
        node([
          entry({}),
          entry({ assistance: "hint" }),
          entry({ assessor: "model" }),
          entry({ kind: "prediction_wager", assessor: "self" }),
          entry({ kind: "assistance_event", assessor: "self", assistance: "hint" }),
          entry({ environmentValid: false, verdict: "inconclusive" }),
          entry({ verdict: "contradicts" }),
        ]),
      ),
    ).toEqual({ unaided: 1, guided: 1, tutorJudged: 1, selfReport: 1, variantPasses: 0 });
  });
});

describe("deriveLearnGuidance", () => {
  it("adds support after misses and fades it after an unaided pass", () => {
    expect(deriveLearnGuidance(node([])).level).toBe("guided");
    expect(
      deriveLearnGuidance(
        node([entry({ verdict: "contradicts" }), entry({ verdict: "contradicts" })]),
      ).level,
    ).toBe("worked");
    expect(deriveLearnGuidance(node([entry({ assistance: "reveal" })])).level).toBe("faded");
    expect(deriveLearnGuidance(node([entry({})])).level).toBe("independent");
  });
});

describe("deriveLearnTransferChallenge", () => {
  it("waits for an unaided pass and follows the server's review schedule", () => {
    expect(deriveLearnTransferChallenge(node([entry({ assistance: "hint" })]), null)).toBeNull();
    const passed = [entry({})];
    expect(
      deriveLearnTransferChallenge(node(passed, { fsrs: fsrs(false) }), null)?.state.phase,
    ).toBe("scheduled");
    expect(deriveLearnTransferChallenge(node(passed, { fsrs: fsrs(true) }), null)?.state).toEqual({
      phase: "due",
    });
  });

  it("grades only attempts after the start, and peeking or hints make a pass guided", () => {
    const basis = entry({});
    const due = { fsrs: fsrs(true) };
    expect(deriveLearnTransferChallenge(node([basis], due), mark(basis.id))?.state.phase).toBe(
      "in-progress",
    );
    const later = [basis, entry({})];
    expect(deriveLearnTransferChallenge(node(later, due), mark(basis.id))?.state).toEqual({
      phase: "result",
      outcome: "unaided",
      variantChecked: false,
    });
    expect(
      deriveLearnTransferChallenge(node(later, due), mark(basis.id, true))?.state,
    ).toMatchObject({ outcome: "guided" });
    expect(
      deriveLearnTransferChallenge(node(later, { ...due, hintLevel: 1 }), mark(basis.id))?.state,
    ).toMatchObject({ outcome: "guided" });
    expect(
      deriveLearnTransferChallenge(
        node([basis, entry({ verdict: "contradicts" })], due),
        mark(basis.id),
      )?.state,
    ).toMatchObject({ outcome: "missed" });
    expect(
      deriveLearnTransferChallenge(
        node([basis, entry({ kind: "transfer_attempt", variant: "twin" })], due),
        mark(basis.id),
      )?.state,
    ).toMatchObject({ outcome: "unaided", variantChecked: true });
  });

  it("does not let a twin pass stand in for a failing main check beside it", () => {
    const basis = entry({});
    const run = [entry({ verdict: "contradicts" }), entry({ kind: "transfer_attempt" })];
    expect(
      deriveLearnTransferChallenge(node([basis, ...run], { fsrs: fsrs(true) }), mark(basis.id))
        ?.state,
    ).toEqual({ phase: "result", outcome: "missed", variantChecked: false });
  });

  it("grades by start time once the start entry has left the capped ledger", () => {
    const old = entry({ observedAt: "2026-12-04T00:00:00.000Z" });
    const due = { fsrs: fsrs(true) };
    expect(deriveLearnTransferChallenge(node([old], due), mark("evicted"))?.state.phase).toBe(
      "in-progress",
    );
    const fresh = entry({ observedAt: "2026-12-06T00:00:00.000Z", verdict: "contradicts" });
    expect(
      deriveLearnTransferChallenge(node([old, fresh], due), mark("evicted"))?.state,
    ).toMatchObject({ outcome: "missed" });
  });

  it("opens a fresh challenge when the review falls due again after a result", () => {
    const basis = entry({});
    const answer = entry({ observedAt: "2026-12-06T00:00:00.000Z" });
    const rescheduled = { ...fsrs(true), dueAt: "2026-12-20T00:00:00.000Z" };
    expect(
      deriveLearnTransferChallenge(node([basis, answer], { fsrs: rescheduled }), mark(basis.id))
        ?.state,
    ).toEqual({ phase: "due" });
  });

  it("treats a legacy mastered node's review card as the baseline", () => {
    expect(
      deriveLearnTransferChallenge(node([], { status: "owned", fsrs: fsrs(true) }), null)?.state,
    ).toEqual({ phase: "due" });
    expect(deriveLearnTransferChallenge(node([], { fsrs: fsrs(true) }), null)).toBeNull();
  });
});
