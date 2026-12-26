import type { SnapShotAccessibilityNode, SnapShotSource } from "@heurel/contracts/chatAttachment";

/** The fence language a tutor uses to point at a region of an image attachment. */
export const LEARN_LOOK_FENCE_LANGUAGE = "learn-look";

/** A normalized `[x0, y0, x1, y1]` region of an image, each in `0..1`, with `x1 > x0` and `y1 > y0`. */
export type LearnLookBox = readonly [number, number, number, number];

/** How strongly a tutor hints: 1 is the lightest nudge, 4 shows exactly where. */
export type LearnLookRung = 1 | 2 | 3 | 4;

/** A validated ```` ```learn-look ```` payload: where to look in one image attachment. */
export interface LearnLook {
  /** The chat image attachment the box refers to. */
  readonly attachmentId: string;
  /** The region to look at, normalized to the image. */
  readonly box: LearnLookBox;
  /** The control's visible name, used to snap the box onto the accessibility tree. */
  readonly label: string;
  /** Menu or panel breadcrumb leading to the control, outermost first. */
  readonly path?: ReadonlyArray<string>;
  /** A keyboard shortcut that reaches the control. */
  readonly shortcut?: string;
  /** The hint rung this pointer was given at. */
  readonly rung: LearnLookRung;
}

/** Whether a box comes from the accessibility tree (`exact`) or the model's own estimate. */
export type LearnLookPrecision = "exact" | "approximate";

/** A box to draw and where it came from. */
export interface ResolvedLearnLookBox {
  readonly box: LearnLookBox;
  readonly precision: LearnLookPrecision;
}

/** Upper bounds on payload strings, so a card never lays out a runaway label. */
const LEARN_LOOK_LIMITS = {
  attachmentIdChars: 128,
  labelChars: 200,
  pathItems: 8,
  pathItemChars: 80,
  shortcutChars: 40,
} as const;

// Models round boxes a little past the edges; anything further out is a different coordinate space.
const EDGE_TOLERANCE = 0.02;
// A shorter label is contained in too many unrelated names to snap by substring.
const MIN_CONTAINS_LABEL_CHARS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxChars ? trimmed : null;
}

function normalizedCoordinate(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < -EDGE_TOLERANCE || value > 1 + EDGE_TOLERANCE) return null;
  return Math.min(1, Math.max(0, value));
}

/** Validates a box, clamping slight overshoot into `0..1`; null when it is not a usable region. */
export function parseLearnLookBox(value: unknown): LearnLookBox | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [x0, y0, x1, y1] = value.map(normalizedCoordinate);
  if (x0 == null || y0 == null || x1 == null || y1 == null) return null;
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

function parsePath(value: unknown): ReadonlyArray<string> | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > LEARN_LOOK_LIMITS.pathItems) return null;
  const items: string[] = [];
  for (const item of value) {
    const parsed = boundedString(item, LEARN_LOOK_LIMITS.pathItemChars);
    if (parsed === null) return null;
    items.push(parsed);
  }
  return items.length > 0 ? items : undefined;
}

function parseRung(value: unknown): LearnLookRung | null {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : null;
}

/**
 * Parses a ```` ```learn-look ```` fence body. Returns null for anything that is not valid
 * JSON of the documented shape; `null` optional fields count as absent.
 */
export function parseLearnLook(text: string): LearnLook | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const attachmentId = boundedString(value.attachmentId, LEARN_LOOK_LIMITS.attachmentIdChars);
  const label = boundedString(value.label, LEARN_LOOK_LIMITS.labelChars);
  const box = parseLearnLookBox(value.box);
  const rung = parseRung(value.rung);
  const path = parsePath(value.path);
  const shortcut =
    value.shortcut === undefined || value.shortcut === null
      ? undefined
      : boundedString(value.shortcut, LEARN_LOOK_LIMITS.shortcutChars);
  if (attachmentId === null || !/^[a-z0-9_-]+$/i.test(attachmentId)) return null;
  if (label === null || box === null || rung === null || path === null || shortcut === null) {
    return null;
  }
  return {
    attachmentId,
    box,
    label,
    ...(path === undefined ? {} : { path }),
    ...(shortcut === undefined ? {} : { shortcut }),
    rung,
  };
}

function boxCenterDistance(a: LearnLookBox, b: LearnLookBox): number {
  return Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2);
}

/**
 * Snaps the look's box onto the accessibility element named `label` (case-folded exact name
 * first, then a name containing it), measured against the encoded image the tree was sized to.
 * Several matches resolve to the one nearest the model's box; no match keeps the model's box.
 */
export function snapLearnLookToAccessibility(
  look: Pick<LearnLook, "box" | "label">,
  source: Pick<SnapShotSource, "accessibility"> | null | undefined,
): ResolvedLearnLookBox {
  const approximate: ResolvedLearnLookBox = { box: look.box, precision: "approximate" };
  const accessibility = source?.accessibility;
  if (accessibility?.format !== "element-tree") return approximate;
  const { width, height } = accessibility.imageSize;
  const needle = look.label.toLocaleLowerCase();
  const allowContains = needle.length >= MIN_CONTAINS_LABEL_CHARS;
  let exact: { box: LearnLookBox; distance: number } | null = null;
  let contains: { box: LearnLookBox; distance: number } | null = null;
  const stack: SnapShotAccessibilityNode[] = [accessibility.root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    stack.push(...node.children);
    if (node.bounds === null || node.name === undefined) continue;
    const name = node.name.toLocaleLowerCase();
    const isExact = name === needle;
    if (!isExact && !(allowContains && name.includes(needle))) continue;
    const box = parseLearnLookBox([
      node.bounds.x / width,
      node.bounds.y / height,
      Math.min(1, (node.bounds.x + node.bounds.width) / width),
      Math.min(1, (node.bounds.y + node.bounds.height) / height),
    ]);
    if (box === null) continue;
    const candidate = { box, distance: boxCenterDistance(box, look.box) };
    if (isExact) {
      if (exact === null || candidate.distance < exact.distance) exact = candidate;
    } else if (contains === null || candidate.distance < contains.distance) {
      contains = candidate;
    }
  }
  const match = exact ?? contains;
  return match === null ? approximate : { box: match.box, precision: "exact" };
}
