import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import {
  LEARN_FSRS_REQUEST_RETENTION,
  computeFsrsRetrievability,
  createInitialFsrsState,
  isFsrsDue,
  reviewFsrsCard,
} from "./learnFsrs.ts";

const addDays = (iso: string, days: number) =>
  DateTime.formatIso(
    DateTime.makeUnsafe(
      DateTime.toEpochMillis(DateTime.makeUnsafe(iso)) + Math.round(days * 86_400_000),
    ),
  );

describe("learnFsrs", () => {
  const t0 = "2026-11-28T00:00:00.000Z";

  it("creates an initial unreviewed card that is due immediately", () => {
    const initial = createInitialFsrsState(t0);
    expect(initial).toEqual({
      stability: 0,
      difficulty: 5,
      retrievability: 1,
      dueAt: t0,
      reps: 0,
      lapses: 0,
      isDue: true,
    });
    expect(isFsrsDue(initial, t0)).toBe(true);
    expect(computeFsrsRetrievability(initial, t0)).toBe(1);
    expect(computeFsrsRetrievability(initial, addDays(t0, 1))).toBe(0);
  });

  it("orders first-review stability across Again < Hard < Good < Easy", () => {
    const again = reviewFsrsCard(undefined, 1, t0);
    const hard = reviewFsrsCard(undefined, 2, t0);
    const good = reviewFsrsCard(undefined, 3, t0);
    const easy = reviewFsrsCard(undefined, 4, t0);

    expect(again.stability).toBeLessThan(hard.stability);
    expect(hard.stability).toBeLessThan(good.stability);
    expect(good.stability).toBeLessThan(easy.stability);

    expect(again.difficulty).toBeGreaterThan(hard.difficulty);
    expect(hard.difficulty).toBeGreaterThan(good.difficulty);
    expect(good.difficulty).toBeGreaterThan(easy.difficulty);

    expect(again.lapses).toBe(1);
    expect(good.lapses).toBe(0);
    expect(good.reps).toBe(1);
    expect(good.isDue).toBe(false);
    expect(isFsrsDue(good, t0)).toBe(false);
  });

  it("decays retrievability to the target retention right at the due date", () => {
    const reviewed = reviewFsrsCard(undefined, 3, t0);
    expect(computeFsrsRetrievability(reviewed, t0)).toBe(1);

    const atDue = computeFsrsRetrievability(reviewed, reviewed.dueAt);
    expect(atDue).toBeCloseTo(LEARN_FSRS_REQUEST_RETENTION, 3);
    expect(isFsrsDue(reviewed, reviewed.dueAt)).toBe(true);

    const overdue = computeFsrsRetrievability(reviewed, addDays(reviewed.dueAt, 10));
    expect(overdue).toBeLessThan(atDue);
    expect(overdue).toBeGreaterThan(0);
  });

  it("grows stability on subsequent good/easy recalls and shrinks it on lapses", () => {
    const first = reviewFsrsCard(undefined, 3, t0);
    const t1 = first.dueAt;
    const hardNext = reviewFsrsCard(first, 2, t1);
    const goodNext = reviewFsrsCard(first, 3, t1);
    const easyNext = reviewFsrsCard(first, 4, t1);
    const lapsed = reviewFsrsCard(first, 1, t1);

    expect(goodNext.stability).toBeGreaterThan(first.stability);
    expect(hardNext.stability).toBeLessThan(goodNext.stability);
    expect(goodNext.stability).toBeLessThan(easyNext.stability);
    expect(lapsed.stability).toBeLessThanOrEqual(first.stability);
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.reps).toBe(2);
    expect(lapsed.difficulty).toBeGreaterThan(first.difficulty);
    expect(easyNext.difficulty).toBeLessThan(first.difficulty);
  });
});
