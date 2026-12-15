const DEFAULT_INSET = 0.5;
const DEFAULT_OUTER_CUTOUT_RADIUS = 8;
const MIN_CUTOUT_WIDTH = 120;
const MIN_CUTOUT_HEIGHT = 48;

/** Sculpted top-left badge pocket geometry for mastered course detail cards. */
export const LEARN_MASTERED_CARD_CUTOUT = {
  cornerRadius: 12,
  badgeSize: 22,
  gap: 4,
} as const;

export interface TopLeftCutoutCardPathInput {
  readonly width: number;
  readonly height: number;
  readonly cornerRadius: number;
  /** Total corner pocket span (`badgeSize + gap`) reserved at the top-left. */
  readonly pocketSize: number;
  readonly outerCutoutRadius?: number;
  readonly inset?: number;
  readonly gap?: number;
}

function n(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : `${rounded}`;
}

function buildRoundedRectPath(
  left: number,
  top: number,
  right: number,
  bottom: number,
  r: number,
): string {
  if (r <= 0) {
    return `M ${n(left)} ${n(top)} L ${n(right)} ${n(top)} L ${n(right)} ${n(bottom)} L ${n(left)} ${n(bottom)} Z`;
  }
  return [
    `M ${n(left + r)} ${n(top)}`,
    `L ${n(right - r)} ${n(top)}`,
    `A ${n(r)} ${n(r)} 0 0 1 ${n(right)} ${n(top + r)}`,
    `L ${n(right)} ${n(bottom - r)}`,
    `A ${n(r)} ${n(r)} 0 0 1 ${n(right - r)} ${n(bottom)}`,
    `L ${n(left + r)} ${n(bottom)}`,
    `A ${n(r)} ${n(r)} 0 0 1 ${n(left)} ${n(bottom - r)}`,
    `L ${n(left)} ${n(top + r)}`,
    `A ${n(r)} ${n(r)} 0 0 1 ${n(left + r)} ${n(top)}`,
    "Z",
  ].join(" ");
}

/** Builds a closed clockwise SVG path with a tangent-continuous top-left concave pocket, or a plain rounded rect when the box is too tight. */
export function buildTopLeftCutoutCardPath(input: TopLeftCutoutCardPathInput): string {
  const inset = input.inset ?? DEFAULT_INSET;
  if (!Number.isFinite(input.width) || !Number.isFinite(input.height) || !Number.isFinite(inset)) {
    return "";
  }

  const left = inset;
  const top = inset;
  const right = input.width - inset;
  const bottom = input.height - inset;
  const innerWidth = right - left;
  const innerHeight = bottom - top;
  if (innerWidth <= 0 || innerHeight <= 0) {
    return "";
  }

  const r = Number.isFinite(input.cornerRadius)
    ? Math.max(0, Math.min(input.cornerRadius, innerWidth / 2, innerHeight / 2))
    : 0;

  if (
    innerWidth < MIN_CUTOUT_WIDTH ||
    innerHeight < MIN_CUTOUT_HEIGHT ||
    !Number.isFinite(input.pocketSize) ||
    input.pocketSize <= 0
  ) {
    return buildRoundedRectPath(left, top, right, bottom, r);
  }

  const rawGap = input.gap ?? LEARN_MASTERED_CARD_CUTOUT.gap;
  const gap = Math.max(
    0,
    Math.min(Number.isFinite(rawGap) ? rawGap : LEARN_MASTERED_CARD_CUTOUT.gap, input.pocketSize),
  );
  const badgeRadius = (input.pocketSize - gap) / 2;
  const concaveRadius = badgeRadius + gap;
  const rawOuterRadius = input.outerCutoutRadius ?? DEFAULT_OUTER_CUTOUT_RADIUS;
  const filletRadius = Number.isFinite(rawOuterRadius)
    ? Math.max(0, Math.min(rawOuterRadius, r))
    : 0;

  if (concaveRadius <= 0 || (gap === 0 && filletRadius === 0)) {
    return buildRoundedRectPath(left, top, right, bottom, r);
  }

  const centerDist = concaveRadius + filletRadius;
  const axisDelta = badgeRadius - filletRadius;
  // Prevent the two outer convex fillets from overlapping across the 45° diagonal.
  if (-axisDelta >= centerDist * Math.SQRT1_2) {
    return buildRoundedRectPath(left, top, right, bottom, r);
  }

  const radicand = centerDist * centerDist - axisDelta * axisDelta;
  if (radicand <= 0) {
    return buildRoundedRectPath(left, top, right, bottom, r);
  }

  const bx = left + badgeRadius;
  const by = top + badgeRadius;
  const tangentOffset = Math.sqrt(radicand);
  const fx = bx + tangentOffset;
  const ly = by + tangentOffset;

  if (!Number.isFinite(fx) || !Number.isFinite(ly) || fx >= right - r || ly >= bottom - r) {
    return buildRoundedRectPath(left, top, right, bottom, r);
  }

  const t = concaveRadius / centerDist;
  const lx = left + filletRadius;
  const fy = top + filletRadius;
  const pLeftX = bx + t * (lx - bx);
  const pLeftY = by + t * (ly - by);
  const pTopX = bx + t * (fx - bx);
  const pTopY = by + t * (fy - by);
  const concaveLargeArc = axisDelta / centerDist > Math.SQRT1_2 ? 1 : 0;

  const segments: Array<string> = [`M ${n(fx)} ${n(top)}`, `L ${n(right - r)} ${n(top)}`];
  if (r > 0) {
    segments.push(`A ${n(r)} ${n(r)} 0 0 1 ${n(right)} ${n(top + r)}`);
  }
  segments.push(`L ${n(right)} ${n(bottom - r)}`);
  if (r > 0) {
    segments.push(`A ${n(r)} ${n(r)} 0 0 1 ${n(right - r)} ${n(bottom)}`);
  }
  segments.push(`L ${n(left + r)} ${n(bottom)}`);
  if (r > 0) {
    segments.push(`A ${n(r)} ${n(r)} 0 0 1 ${n(left)} ${n(bottom - r)}`);
  }
  segments.push(`L ${n(left)} ${n(ly)}`);

  if (filletRadius > 0) {
    segments.push(
      `A ${n(filletRadius)} ${n(filletRadius)} 0 0 1 ${n(pLeftX)} ${n(pLeftY)}`,
      `A ${n(concaveRadius)} ${n(concaveRadius)} 0 ${concaveLargeArc} 0 ${n(pTopX)} ${n(pTopY)}`,
      `A ${n(filletRadius)} ${n(filletRadius)} 0 0 1 ${n(fx)} ${n(top)}`,
    );
  } else {
    segments.push(
      `A ${n(concaveRadius)} ${n(concaveRadius)} 0 ${concaveLargeArc} 0 ${n(fx)} ${n(top)}`,
    );
  }

  segments.push("Z");
  return segments.join(" ");
}
