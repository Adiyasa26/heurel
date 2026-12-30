import { describe, expect, it } from "vite-plus/test";

import {
  buildLearnShownLesson,
  toLearnShownAnchor,
  toLearnSourceAnchor,
} from "./learnSimplified.ts";

const ORIGINAL = "The interval preceding replenishment is `lead`.";
const SIMPLE = "Lead is the wait. It is `lead`.";
const MATERIAL = `# Lead\n\n${ORIGINAL}\n\nCount backwards.\n`;

const anchorIn = (material: string, text: string) => {
  const start = material.indexOf(text);
  return { text, start, end: start + text.length, prefix: "", suffix: "" };
};
const part = (simplified: boolean) => ({
  id: "simplified-1",
  anchor: anchorIn(MATERIAL, ORIGINAL),
  ...(simplified ? { simplified: { markdown: SIMPLE, hardTerms: ["wait"] } } : {}),
});

describe("buildLearnShownLesson", () => {
  it("keeps a note on simplified words with the original passage, whichever text is shown", () => {
    const simple = buildLearnShownLesson(MATERIAL, [part(true)]);
    const original = buildLearnShownLesson(MATERIAL, [part(false)]);
    expect(simple.shown).toBe(MATERIAL.replace(ORIGINAL, SIMPLE));
    expect(original.shown).toBe(MATERIAL);

    const note = toLearnSourceAnchor(simple, anchorIn(simple.shown, "the wait"));
    expect(note.anchor.text).toBe(ORIGINAL);
    expect(note.simplified).toEqual({
      simplificationId: "simplified-1",
      text: "the wait",
      start: SIMPLE.indexOf("the wait"),
    });
    expect(toLearnShownAnchor(simple, note)?.text).toBe("the wait");
    expect(toLearnShownAnchor(original, note)?.text).toBe(ORIGINAL);
    const rewritten = { ...part(true), simplified: { markdown: "Lead: `lead`.", hardTerms: [] } };
    expect(toLearnShownAnchor(buildLearnShownLesson(MATERIAL, [rewritten]), note)?.text).toBe(
      "Lead: `lead`.",
    );
  });

  it("finds the words that were selected when the simplified text repeats them", () => {
    const markdown = "The box is full. Then the box is moved.";
    const lesson = buildLearnShownLesson(MATERIAL, [
      { ...part(true), simplified: { markdown, hardTerms: [] } },
    ]);
    const start = lesson.shown.lastIndexOf("box");
    const anchor = { text: "box", start, end: start + 3, prefix: "", suffix: "" };
    expect(toLearnShownAnchor(lesson, toLearnSourceAnchor(lesson, anchor))?.start).toBe(start);
  });

  it("moves passages around a simplified part both ways", () => {
    const lesson = buildLearnShownLesson(MATERIAL, [part(true)]);
    const own = anchorIn(MATERIAL, "Count backwards.");
    const shown = toLearnShownAnchor(lesson, { anchor: own })!;
    expect(shown).toMatchObject({ text: own.text, start: lesson.shown.indexOf(own.text) });
    expect(toLearnSourceAnchor(lesson, shown)).toMatchObject({
      anchor: { text: own.text, start: own.start, end: own.end },
    });
    expect(toLearnSourceAnchor(lesson, shown).simplified).toBeUndefined();
    expect(toLearnShownAnchor(lesson, { anchor: anchorIn(MATERIAL, "interval") })?.text).toBe(
      SIMPLE,
    );
  });
});
