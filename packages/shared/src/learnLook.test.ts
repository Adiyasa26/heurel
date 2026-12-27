import { describe, expect, it } from "@effect/vitest";
import type { SnapShotAccessibilityNode, SnapShotSource } from "@heurel/contracts/chatAttachment";

import { parseLearnLook, parseLearnLookBox, snapLearnLookToAccessibility } from "./learnLook.ts";

const valid = {
  attachmentId: "snap-1",
  box: [0.1, 0.2, 0.3, 0.4],
  label: "Render",
  path: ["Render", "Render Image"],
  shortcut: "F12",
  rung: 3,
};

function node(
  name: string | undefined,
  bounds: SnapShotAccessibilityNode["bounds"],
  children: SnapShotAccessibilityNode[] = [],
): SnapShotAccessibilityNode {
  return { role: "button", ...(name === undefined ? {} : { name }), bounds, children };
}

function sourceWith(root: SnapShotAccessibilityNode): Pick<SnapShotSource, "accessibility"> {
  return {
    accessibility: {
      format: "element-tree",
      coordinateSpace: "captured-image",
      imageSize: { width: 1_000, height: 500 },
      truncated: false,
      root,
    },
  };
}

describe("parseLearnLook", () => {
  it("parses a full payload and trims strings", () => {
    expect(
      parseLearnLook(JSON.stringify({ ...valid, label: "  Render  ", path: [" Render "] })),
    ).toEqual({
      attachmentId: "snap-1",
      box: [0.1, 0.2, 0.3, 0.4],
      label: "Render",
      path: ["Render"],
      shortcut: "F12",
      rung: 3,
    });
  });

  it("treats null and empty optional fields as absent", () => {
    expect(parseLearnLook(JSON.stringify({ ...valid, path: [], shortcut: null }))).toEqual({
      attachmentId: "snap-1",
      box: [0.1, 0.2, 0.3, 0.4],
      label: "Render",
      rung: 3,
    });
  });

  it.each([
    ["not JSON", "{"],
    ["an array", "[]"],
    ["a missing label", JSON.stringify({ ...valid, label: "  " })],
    ["a bad attachment id", JSON.stringify({ ...valid, attachmentId: "../x" })],
    ["a fractional rung", JSON.stringify({ ...valid, rung: 2.5 })],
    ["a rung past 4", JSON.stringify({ ...valid, rung: 5 })],
    ["a blank path item", JSON.stringify({ ...valid, path: ["File", ""] })],
    ["a non-string shortcut", JSON.stringify({ ...valid, shortcut: 12 })],
    ["a pixel box", JSON.stringify({ ...valid, box: [10, 20, 300, 400] })],
  ])("rejects %s", (_name, text) => {
    expect(parseLearnLook(text)).toBeNull();
  });
});

describe("parseLearnLookBox", () => {
  it("clamps slight overshoot into the image", () => {
    expect(parseLearnLookBox([-0.01, 0, 1.01, 0.5])).toEqual([0, 0, 1, 0.5]);
  });

  it("rejects empty, inverted, and non-finite boxes", () => {
    expect(parseLearnLookBox([0.2, 0.2, 0.2, 0.4])).toBeNull();
    expect(parseLearnLookBox([0.4, 0.2, 0.2, 0.4])).toBeNull();
    expect(parseLearnLookBox([0, 0, Number.NaN, 1])).toBeNull();
    expect(parseLearnLookBox([0, 0, 1])).toBeNull();
  });
});

describe("snapLearnLookToAccessibility", () => {
  const look = { box: [0.1, 0.1, 0.2, 0.2] as const, label: "Render" };

  it("keeps the model's box without an element tree", () => {
    expect(snapLearnLookToAccessibility(look, undefined)).toEqual({
      box: look.box,
      precision: "approximate",
    });
    expect(
      snapLearnLookToAccessibility(look, {
        accessibility: { format: "flat-text", text: "Render", truncated: false },
      }),
    ).toEqual({ box: look.box, precision: "approximate" });
  });

  it("snaps to a case-folded exact name, scaled to the encoded image", () => {
    const source = sourceWith(
      node("window", null, [
        node("Render Settings", { x: 0, y: 0, width: 100, height: 50 }),
        node("RENDER", { x: 500, y: 250, width: 100, height: 50 }),
      ]),
    );
    expect(snapLearnLookToAccessibility(look, source)).toEqual({
      box: [0.5, 0.5, 0.6, 0.6],
      precision: "exact",
    });
  });

  it("falls back to a containing name, nearest the model's box", () => {
    const source = sourceWith(
      node(undefined, null, [
        node("Render Settings", { x: 900, y: 450, width: 100, height: 50 }),
        node("Render Image", { x: 100, y: 50, width: 100, height: 50 }),
      ]),
    );
    expect(snapLearnLookToAccessibility(look, source)).toEqual({
      box: [0.1, 0.1, 0.2, 0.2],
      precision: "exact",
    });
  });

  it("does not substring-match a very short label or a node without bounds", () => {
    const source = sourceWith(
      node("window", null, [
        node("Okay then", { x: 0, y: 0, width: 10, height: 10 }),
        node("Render", null),
      ]),
    );
    expect(snapLearnLookToAccessibility({ ...look, label: "Ok" }, source).precision).toBe(
      "approximate",
    );
    expect(snapLearnLookToAccessibility(look, source).precision).toBe("approximate");
  });

  it("clips an element that runs past the image edge", () => {
    const source = sourceWith(node("Render", { x: 950, y: 0, width: 200, height: 50 }));
    expect(snapLearnLookToAccessibility(look, source)).toEqual({
      box: [0.95, 0, 1, 0.1],
      precision: "exact",
    });
  });
});
