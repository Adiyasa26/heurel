import { describe, expect, it } from "vite-plus/test";

import {
  markLearnSimplified,
  prepareLearnSimplifySource,
  restoreLearnSimplified,
  snapLearnSimplifyPassage,
} from "./learnSimplify.ts";

const NONCE = "0badf00d";
const snapped = (material: string, selected: string) => {
  const start = material.indexOf(selected);
  const passage = snapLearnSimplifyPassage(material, { start, end: start + selected.length });
  return passage && [passage.scope, material.slice(passage.start, passage.end)];
};

describe("learnSimplify", () => {
  it("takes whole sentences, and whole blocks across paragraphs", () => {
    const material =
      "One is **bold. Two** ends. Three `a. b` here.\n\n- first item\n- second one\n\n```ts\nx\n```\n\n> [!NOTE]\n> Mind this.\n";
    expect(snapped(material, "Three")).toEqual(["sentence", "Three `a. b` here."]);
    expect(snapped(material, "One")).toEqual(["sentence", "One is **bold. Two** ends."]);
    expect(snapped(material, "Two** ends. Three")).toEqual([
      "paragraph",
      "One is **bold. Two** ends. Three `a. b` here.",
    ]);
    expect(snapped(material, "second")).toEqual(["paragraph", "second one"]);
    expect(snapped(material, "here.\n\n- first")).toEqual([
      "section",
      "One is **bold. Two** ends. Three `a. b` here.\n\n- first item\n- second one",
    ]);
    expect(snapped(material, "x")).toBeNull();
    expect(snapped(material, "Mind")).toBeNull();

    const beat = "Utilise [this][g].\n\n<!-- open note";
    const lesson = `${beat}\n\n+++\n\nThe next beat.\n\n[g]: https://x.dev`;
    const within = { start: 0, end: beat.length };
    expect(snapLearnSimplifyPassage(lesson, within, within)).toEqual({
      ...within,
      scope: "section",
    });
  });

  it("puts code, formulas, tables, terms and links back exactly as they were", () => {
    const kept = [
      "`foo()`",
      "$x^2$",
      "[[Lead time|lead]]",
      "[file](#learn-file/a.ts)",
      "```ts\nconst a = '[[HEUREL_KEEP_0]]';\n```",
      "| a | b |\n| - | - |\n| 1 | $& |",
      "$$\n\\sum x\n$$",
    ];
    const passage = `Utilise ${kept.slice(0, 4).join(" and ")}.\n\n${kept.slice(4).join("\n\n")}`;
    const source = prepareLearnSimplifySource(passage, "section", NONCE, passage)!;
    expect(source.kept.map(({ written }) => written)).toEqual(kept);
    expect(restoreLearnSimplified(source, source.text.replace("Utilise", "Use"))).toBe(
      passage.replace("Utilise", "Use"),
    );
  });

  it("refuses a rewrite that loses, repeats, hides or invents a kept part", () => {
    const source = prepareLearnSimplifySource(
      "Call `foo()` first.\n\n```\nx\n```",
      "section",
      NONCE,
      "",
    )!;
    const [inline, block] = source.kept.map(({ token }) => token) as [string, string];
    const refused = [
      `Call it.\n\n${block}`,
      `${inline} ${inline}\n\n${block}`,
      `\`${inline}\`\n\n${block}`,
      `~~~\n${inline}\n~~~\n\n${block}`,
      `${inline} then ${block}`,
      `${inline} [[HEUREL_KEEP_${NONCE}_7]]\n\n${block}`,
      `${inline} [see](https://x.dev)\n\n${block}`,
    ];
    for (const rewritten of refused) {
      expect(restoreLearnSimplified(source, rewritten), rewritten).toBeNull();
    }
    expect(restoreLearnSimplified(source, `Use ${inline}.\n\n${block}`)).toBe(
      "Use `foo()`.\n\n```\nx\n```",
    );
    expect(prepareLearnSimplifySource("```\nx\n```", "section", NONCE, "")).toBeNull();
    // One sentence cannot become a list or two paragraphs in the middle of its own.
    const sentence = prepareLearnSimplifySource("It is\n> quoted.", "sentence", NONCE, "")!;
    expect(sentence.text).toBe("It is quoted.");
    expect(restoreLearnSimplified(sentence, "- a list")).toBeNull();
  });

  it("keeps links and footnotes that point to the end of the lesson", () => {
    const passage = "Utilise the buffer[^1] and see [the buffer guide][g] now.";
    const lesson = `${passage}\n\n[^1]: Spare stock.\n\n[g]: https://x.dev`;
    const source = prepareLearnSimplifySource(passage, "paragraph", NONCE, lesson)!;
    expect(source.kept.map(({ written }) => written)).toEqual(["[^1]", "[the buffer guide][g]"]);
    expect(restoreLearnSimplified(source, source.text.replace("Utilise", "Use"))).toBe(
      passage.replace("Utilise", "Use"),
    );
    expect(restoreLearnSimplified(source, `${source.text} See [more][g].`)).toBeNull();
    const mark = (written: string) => `<${written}>`;
    expect(markLearnSimplified("See [the buffer][g].", ["buffer"], mark, "", lesson)).toBe(
      "See [the buffer][g].",
    );
  });

  it("allows brackets that the text had, and no new term or beat", () => {
    const passage = "Utilise the list [[1, 2], [3, 4]] here.\n\nThen stop.";
    const source = prepareLearnSimplifySource(passage, "section", NONCE, passage)!;
    const simple = passage.replace("Utilise", "Use");
    expect(restoreLearnSimplified(source, simple)).toBe(simple);
    expect(restoreLearnSimplified(source, "Use the [[list]].")).toBeNull();
    expect(restoreLearnSimplified(source, "Use the list.\n\n+++\n\nThen stop.")).toBeNull();
    const beats = "One beat.\n\n+++\n\nAnother.";
    expect(prepareLearnSimplifySource(beats, "section", NONCE, beats)).toBeNull();
  });

  it("marks each hard word once in a paragraph, outside code, headings and links", () => {
    const markdown =
      "## Buffer\n\n`buffer` [buffer](https://x.dev) [[buffer]] A Buffer, a buffer, buffers.\n\nThe buffer.";
    expect(markLearnSimplified(markdown, ["buffer"], (written) => `<${written}>`, "|", "")).toBe(
      "## Buffer\n\n`buffer` [buffer](https://x.dev) [[buffer]] A <Buffer>, a buffer, buffers.|\n\nThe <buffer>.|",
    );
  });
});
