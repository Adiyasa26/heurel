import { describe, expect, it } from "vite-plus/test";

import { buildTopLeftCutoutCardPath, LEARN_MASTERED_CARD_CUTOUT } from "./learnCardGeometry";

const DEFAULT_POCKET_SIZE = LEARN_MASTERED_CARD_CUTOUT.badgeSize + LEARN_MASTERED_CARD_CUTOUT.gap;

const CONCAVE_ARC_RE = /A\s+[\d.]+\s+[\d.]+\s+0\s+0\s+0\s+[\d.]+\s+[\d.]+/;

describe("buildTopLeftCutoutCardPath", () => {
  it("builds a closed, finite SVG path with a top-left concave sweep for standard card sizes", () => {
    for (const [width, height] of [
      [264, 92],
      [363, 187],
    ] as const) {
      const path = buildTopLeftCutoutCardPath({
        width,
        height,
        cornerRadius: LEARN_MASTERED_CARD_CUTOUT.cornerRadius,
        pocketSize: DEFAULT_POCKET_SIZE,
      });

      expect(path).toMatch(/^M .+ Z$/);
      expect(path).not.toMatch(/NaN|Infinity/);
      expect(path).toMatch(CONCAVE_ARC_RE);
    }
  });

  it("places the concave transition points tangent to both outer fillets and the badge clearance circle", () => {
    const inset = 0.5;
    const path = buildTopLeftCutoutCardPath({
      width: 264,
      height: 92,
      cornerRadius: LEARN_MASTERED_CARD_CUTOUT.cornerRadius,
      pocketSize: DEFAULT_POCKET_SIZE,
      inset,
    });

    const match = path.match(
      /A\s+([\d.]+)\s+[\d.]+\s+0\s+0\s+1\s+([\d.]+)\s+([\d.]+)\s+A\s+([\d.]+)\s+[\d.]+\s+0\s+0\s+0\s+([\d.]+)\s+([\d.]+)/,
    );
    expect(match).not.toBeNull();
    if (!match) return;

    const filletRadius = Number(match[1]);
    const pLeftX = Number(match[2]);
    const pLeftY = Number(match[3]);
    const concaveRadius = Number(match[4]);
    const pTopX = Number(match[5]);
    const pTopY = Number(match[6]);

    const badgeRadius = LEARN_MASTERED_CARD_CUTOUT.badgeSize / 2;
    const bx = inset + badgeRadius;
    const by = inset + badgeRadius;
    const expectedR = badgeRadius + LEARN_MASTERED_CARD_CUTOUT.gap;

    expect(filletRadius).toBe(8);
    expect(concaveRadius).toBe(expectedR);
    expect(Math.hypot(pLeftX - bx, pLeftY - by)).toBeCloseTo(expectedR, 1);
    expect(Math.hypot(pTopX - bx, pTopY - by)).toBeCloseTo(expectedR, 1);
    // Symmetric across the top-left 45° diagonal.
    expect(pLeftX).toBeCloseTo(pTopY, 2);
    expect(pLeftY).toBeCloseTo(pTopX, 2);
  });

  it("falls back to a plain rounded rectangle on narrow or short cards", () => {
    const path = buildTopLeftCutoutCardPath({
      width: 100,
      height: 40,
      cornerRadius: LEARN_MASTERED_CARD_CUTOUT.cornerRadius,
      pocketSize: DEFAULT_POCKET_SIZE,
    });

    expect(path).toMatch(/^M .+ Z$/);
    expect(path).not.toMatch(/NaN|Infinity/);
    expect(path).not.toMatch(CONCAVE_ARC_RE);
    expect(path.match(/A\s+[\d.]+\s+[\d.]+\s+0\s+0\s+1\s+/g)).toHaveLength(4);
  });

  it("falls back cleanly when the pocket would collide with adjacent corners", () => {
    const path = buildTopLeftCutoutCardPath({
      width: 130,
      height: 66,
      cornerRadius: 12,
      pocketSize: 80,
    });

    expect(path).toMatch(/^M .+ Z$/);
    expect(path).not.toMatch(/NaN|Infinity/);
    expect(path).not.toMatch(CONCAVE_ARC_RE);
  });
});
