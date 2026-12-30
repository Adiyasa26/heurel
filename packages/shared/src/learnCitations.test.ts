import { describe, expect, it } from "vite-plus/test";

import {
  formatLearnCitationHref,
  learnPassageAnchor,
  learnPassages,
  parseLearnCitationHref,
} from "./learnCitations.ts";

const MATERIAL = [
  "# Orders",
  "",
  "A market order trades now.",
  "",
  "## Limits",
  "",
  "- a limit order",
  "- a stop order",
  "",
  "```mermaid",
  "flowchart LR",
  "```",
  "",
  "```ts",
  "const a = 1;",
  "",
  "const b = 2;",
  "```",
  "---",
  "The last words.",
].join("\r\n");

describe("learn citations", () => {
  it("counts what the learner reads, and finds the same words again", () => {
    expect(learnPassages(MATERIAL).map(({ headingPath }) => headingPath)).toEqual([
      "Orders",
      "Orders > Limits",
      "Orders > Limits",
      "Orders > Limits",
    ]);
    const list = learnPassageAnchor(MATERIAL, 2)!;
    expect(MATERIAL.slice(list.start, list.end)).toBe("- a limit order\r\n- a stop order");
    expect(learnPassageAnchor(MATERIAL, 3)?.text).toContain("const b = 2;");
    expect(learnPassageAnchor(MATERIAL, 5)).toBeUndefined();
  });

  it("keeps the steps of a lesson apart", () => {
    expect(learnPassages("One\n+++\nTwo\n\n+++\n\nThree").map(({ text }) => text)).toEqual([
      "One",
      "Two",
      "Three",
    ]);
  });

  it("reads back its own links and refuses every other address", () => {
    for (const citation of [
      { kind: "lesson", slug: "what-is-a-stock", passage: 3 },
      { kind: "lesson", slug: "orders" },
      { kind: "note", noteId: "note-1" },
      { kind: "note", noteId: "my (own) goal" },
      { kind: "source", sourceId: "1f0c2d3e-0000-4000-8000-000000000001", page: 7 },
    ] as const) {
      expect(parseLearnCitationHref(formatLearnCitationHref(citation))).toEqual(citation);
    }
    expect(formatLearnCitationHref({ kind: "note", noteId: "a) b" })).not.toMatch(/[) ]/);
    for (const href of [
      "heurel-learn://note/%E0%A4%A",
      "https://lesson/orders",
      "heurel-learn://lesson/../secret",
      "heurel-learn://lesson/Orders Now",
      "heurel-learn://lesson/orders?p=0",
      "heurel-learn://source/keys.txt",
      "heurel-learn://settings/open",
      "heurel-learn://note/a?p=2",
    ]) {
      expect(parseLearnCitationHref(href), href).toBeNull();
    }
  });
});
