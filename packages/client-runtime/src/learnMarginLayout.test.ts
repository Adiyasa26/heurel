import { describe, expect, it } from "vite-plus/test";

import { layoutLearnMarginCards } from "./learnMarginLayout.ts";

const cards = [
  { id: "c", passageTop: 210, height: 80 },
  { id: "a", passageTop: 100, height: 80 },
  { id: "b", passageTop: 120, height: 80 },
];
const tops = (options: Parameters<typeof layoutLearnMarginCards>[1]) =>
  Object.fromEntries(layoutLearnMarginCards(cards, options));

describe("layoutLearnMarginCards", () => {
  it("puts the active card beside its passage and never lets two cards overlap", () => {
    expect(tops({ activeId: null })).toEqual({ a: 100, b: 190, c: 280 });
    expect(tops({ activeId: "c" })).toEqual({ a: 30, b: 120, c: 210 });
    // No room above for the others, so the active card gives way instead of cutting them off.
    expect(tops({ activeId: "c", minTop: 60 })).toEqual({ a: 60, b: 150, c: 240 });
  });
});
