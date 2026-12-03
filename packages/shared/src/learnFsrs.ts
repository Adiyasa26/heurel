import type { LearnFsrsRating, LearnFsrsState } from "@t3tools/contracts/learn";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

/** Target retention probability at the scheduled due date. */
export const LEARN_FSRS_REQUEST_RETENTION = 0.9;

/** Default FSRS-4.5 model weights (w0..w16). */
const W = [
  0.4072, 1.1829, 3.1262, 15.4722, 7.2102, 0.5316, 1.0651, 0.0234, 1.616, 0.1544, 1.0824, 1.9813,
  0.0953, 0.2975, 2.2042, 0.2407, 2.9466,
] as const;

const INITIAL_STABILITY: Record<LearnFsrsRating, number> = {
  1: W[0],
  2: W[1],
  3: W[2],
  4: W[3],
};

const FSRS_FACTOR = 19 / 81;
const FSRS_DECAY = -0.5;
const MS_PER_DAY = 86_400_000;
const MIN_STABILITY = 0.1;
const MIN_INTERVAL_DAYS = 1 / 24;
const MAX_INTERVAL_DAYS = 36_500;
const DEFAULT_DIFFICULTY = 5;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

const parseEpochMs = (iso: string): number | undefined =>
  Option.getOrUndefined(Option.map(DateTime.make(iso), DateTime.toEpochMillis));

const initialDifficulty = (rating: LearnFsrsRating): number =>
  clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);

const nextIntervalDays = (stability: number): number => {
  const raw =
    (stability / FSRS_FACTOR) * (Math.pow(LEARN_FSRS_REQUEST_RETENTION, 1 / FSRS_DECAY) - 1);
  return clamp(raw, MIN_INTERVAL_DAYS, MAX_INTERVAL_DAYS);
};

export function createInitialFsrsState(nowIso: string): LearnFsrsState {
  return {
    stability: 0,
    difficulty: DEFAULT_DIFFICULTY,
    retrievability: 1,
    dueAt: nowIso,
    reps: 0,
    lapses: 0,
    isDue: true,
  };
}

export function isFsrsDue(state: Pick<LearnFsrsState, "dueAt">, nowIso: string): boolean {
  const nowMs = parseEpochMs(nowIso);
  const dueMs = parseEpochMs(state.dueAt);
  if (nowMs === undefined || dueMs === undefined) return false;
  return nowMs >= dueMs;
}

export function computeFsrsRetrievability(
  state: Pick<LearnFsrsState, "stability" | "lastReviewedAt" | "dueAt">,
  nowIso: string,
): number {
  const nowMs = parseEpochMs(nowIso) ?? 0;
  if (state.lastReviewedAt === undefined || state.stability <= 0) {
    const dueMs = parseEpochMs(state.dueAt) ?? 0;
    return nowMs <= dueMs ? 1 : 0;
  }
  const lastMs = parseEpochMs(state.lastReviewedAt) ?? 0;
  const elapsedDays = Math.max(0, (nowMs - lastMs) / MS_PER_DAY);
  if (elapsedDays === 0) return 1;
  const retrievability = Math.pow(1 + (FSRS_FACTOR * elapsedDays) / state.stability, FSRS_DECAY);
  return round4(clamp(retrievability, 0, 1));
}

export function reviewFsrsCard(
  state: LearnFsrsState | undefined,
  rating: LearnFsrsRating,
  nowIso: string,
): LearnFsrsState {
  const nowMs = parseEpochMs(nowIso) ?? 0;
  let stability: number;
  let difficulty: number;
  let reps: number;
  let lapses: number;

  if (state === undefined || state.reps === 0 || state.stability <= 0) {
    stability = Math.max(MIN_STABILITY, INITIAL_STABILITY[rating]);
    difficulty = initialDifficulty(rating);
    reps = 1;
    lapses = rating === 1 ? 1 : 0;
  } else {
    const retrievability = computeFsrsRetrievability(state, nowIso);
    const dNext = state.difficulty - W[6] * (rating - 3);
    difficulty = clamp(W[7] * initialDifficulty(3) + (1 - W[7]) * dNext, 1, 10);
    reps = state.reps + 1;

    if (rating === 1) {
      const sFail =
        W[11] *
        Math.pow(difficulty, -W[12]) *
        (Math.pow(state.stability + 1, W[13]) - 1) *
        Math.exp(W[14] * (1 - retrievability));
      stability = Math.max(MIN_STABILITY, Math.min(state.stability, sFail));
      lapses = state.lapses + 1;
    } else {
      const hardPenalty = rating === 2 ? W[15] : 1;
      const easyBonus = rating === 4 ? W[16] : 1;
      // Floor elapsed forgetting slightly so immediate same-day reviews still distinguish ratings.
      const forgettingDelta = Math.max(1 - retrievability, 0.01);
      const gain =
        Math.exp(W[8]) *
        (11 - difficulty) *
        Math.pow(state.stability, -W[9]) *
        (Math.exp(W[10] * forgettingDelta) - 1) *
        hardPenalty *
        easyBonus;
      stability = Math.max(MIN_STABILITY, state.stability * (1 + gain));
      lapses = state.lapses;
    }
  }

  const intervalDays = nextIntervalDays(stability);
  const dueAt = DateTime.formatIso(
    DateTime.makeUnsafe(nowMs + Math.round(intervalDays * MS_PER_DAY)),
  );

  return {
    stability: round4(stability),
    difficulty: round4(difficulty),
    retrievability: 1,
    dueAt,
    lastReviewedAt: nowIso,
    reps,
    lapses,
    isDue: false,
  };
}
