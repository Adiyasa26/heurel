export const DESIGN_EXPORT_MAX_BYTES = 2 * 1024 * 1024;
const TOLERANCE = 0.01;
const PADDING = 80;

export type DesignExportTargetId = "phone" | "button";
export const designExportTargets = {
  phone: { width: 390, height: 844 },
  button: { width: 280, height: 48 },
} satisfies Record<DesignExportTargetId, { width: number; height: number }>;

export type DesignExportResult =
  | { kind: "match"; width: number; height: number }
  | { kind: "not-svg" }
  | { kind: "too-large" }
  | { kind: "no-size" }
  | { kind: "units"; unit: string }
  | { kind: "viewbox"; width: number; height: number }
  | { kind: "swapped"; width: number; height: number }
  | { kind: "padded"; width: number; height: number }
  | { kind: "fractional"; width: number; height: number }
  | { kind: "mismatch"; width: number; height: number };

function attributes(tag: string) {
  const found = new Map<string, string>();
  for (const [, name, , double, single] of tag.matchAll(
    /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g,
  )) {
    if (name) found.set(name, (double ?? single ?? "").trim());
  }
  return found;
}

/** A bare number or `px` is a pixel size, another unit is named, and anything else is unreadable. */
function length(value: string | undefined) {
  if (value === undefined) return null;
  const match = /^\+?((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]+|%)?$/i.exec(value);
  if (!match) return { invalid: true as const };
  const unit = match[2];
  return unit && unit.toLowerCase() !== "px" ? { unit } : { value: Number(match[1]) };
}

const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;

/** Reads only the root `<svg>` tag as text. Nothing is parsed into a DOM, rendered or fetched. */
export function checkDesignExport(
  text: string,
  target: { width: number; height: number },
): DesignExportResult {
  const body = text
    .replace(/^﻿/, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!DOCTYPE[^>]*>/i, "")
    .trimStart();
  const root = /^<svg\b([^>]*)>/i.exec(body);
  if (!root) return { kind: "not-svg" };
  const attrs = attributes(root[1] ?? "");
  const width = length(attrs.get("width"));
  const height = length(attrs.get("height"));
  if (width && "unit" in width) return { kind: "units", unit: width.unit };
  if (height && "unit" in height) return { kind: "units", unit: height.unit };
  if ((width && "invalid" in width) || (height && "invalid" in height)) return { kind: "no-size" };
  const box = attrs
    .get("viewBox")
    ?.split(/[\s,]+/)
    .map(Number);
  const viewBox = box?.length === 4 && box.every(Number.isFinite) ? box : null;
  const w = width?.value ?? viewBox?.[2];
  const h = height?.value ?? viewBox?.[3];
  if (w === undefined || h === undefined || w <= 0 || h <= 0) return { kind: "no-size" };
  if (viewBox && (!near(viewBox[2]!, w) || !near(viewBox[3]!, h))) {
    return { kind: "viewbox", width: w, height: h };
  }
  if (near(w, target.width) && near(h, target.height))
    return { kind: "match", width: w, height: h };
  if (near(w, target.height) && near(h, target.width))
    return { kind: "swapped", width: w, height: h };
  if (Math.abs(w - target.width) < 1 && Math.abs(h - target.height) < 1) {
    return { kind: "fractional", width: w, height: h };
  }
  const dw = w - target.width;
  const dh = h - target.height;
  // A shadow offset along one axis grows only that side, so the other may still be exact.
  if (dw >= -TOLERANCE && dh >= -TOLERANCE && dw <= PADDING && dh <= PADDING) {
    return { kind: "padded", width: w, height: h };
  }
  return { kind: "mismatch", width: w, height: h };
}
