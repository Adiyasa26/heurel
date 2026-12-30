import { describe, expect, it } from "vite-plus/test";

import {
  collectLearnGlossaryTerms,
  parseLearnBeatLesson,
  parseLearnBeats,
  parseLearnGlossary,
  parseLearnStageSelectors,
  resolveLearnGlossaryTerm,
  tokenizeLearnBeatProse,
} from "./learnBeats.ts";
import { mapLearnGlossaryRefs, stripLearnGlossaryRefs } from "./learnGlossaryRefs.ts";

const LESSON = `---
title: Closures
format: beats
---
## Capturing

A [[closure]] remembers the variables around it.

\`\`\`stage code ts focus="L2" dim
function counter() {
  let count = 0;
  return () => ++count;
}
\`\`\`
+++
Each call bumps the captured \`count\`.

\`\`\`stage focus="L3" reveal="L1-L3"
\`\`\`
+++
## The formula

The area is $\\pi r^2$.

\`\`\`stage formula focus="radius"
A = \\pi \\htmlClass{radius}{r}^2
\`\`\`
+++
No stage change here.
`;

describe("parseLearnBeatLesson", () => {
  it("returns null without format: beats", () => {
    expect(parseLearnBeatLesson("# Plain\n\n+++\n\nStill plain.")).toBeNull();
    expect(parseLearnBeatLesson("---\nformat: slides\n---\nBody")).toBeNull();
  });

  it("splits beats at +++ and groups them into heading sections", () => {
    const lesson = parseLearnBeatLesson(LESSON);
    expect(lesson?.beats.map((beat) => beat.sectionIndex)).toEqual([0, 0, 1, 1]);
    expect(lesson?.sections).toEqual([
      { index: 0, title: "Capturing", firstBeat: 0, lastBeat: 1 },
      { index: 1, title: "The formula", firstBeat: 2, lastBeat: 3 },
    ]);
    expect(lesson?.beats[0]?.markdown).toBe(
      "## Capturing\n\nA [[closure]] remembers the variables around it.",
    );
  });

  it("declares, modifies, and retains the sticky stage", () => {
    const beats = parseLearnBeatLesson(LESSON)?.beats ?? [];
    expect(beats[0]?.stage).toEqual({
      id: 0,
      kind: "code",
      lang: "ts",
      source: "function counter() {\n  let count = 0;\n  return () => ++count;\n}",
      focus: [{ kind: "lines", start: 2, end: 2 }],
      dim: true,
      reveal: [],
    });
    // A modifier-only fence keeps the source and replaces the modifiers.
    expect(beats[1]?.stage).toMatchObject({
      id: 0,
      focus: [{ kind: "lines", start: 3, end: 3 }],
      dim: false,
      reveal: [{ kind: "lines", start: 1, end: 3 }],
    });
    expect(beats[2]?.stage).toMatchObject({
      id: 1,
      kind: "formula",
      source: "A = \\pi \\htmlClass{radius}{r}^2",
      focus: [{ kind: "symbol", name: "radius" }],
    });
    expect(beats[3]?.stage).toBe(beats[2]?.stage);
  });

  it("ignores +++ inside fenced code and keeps non-stage fences as prose", () => {
    const { beats } = parseLearnBeats("Intro\n\n```md\n+++\n```\n+++\nNext");
    expect(beats.map((beat) => beat.markdown)).toEqual(["Intro\n\n```md\n+++\n```", "Next"]);
    expect(beats[0]?.stage).toBeNull();
  });

  it("knows where each beat is in the lesson, with either line ending", () => {
    for (const lineEnd of ["\n", "\r\n"]) {
      const body = ["One", "+++", "", "+++", "Two", "", "more", "+++", "Three"].join(lineEnd);
      const { beats } = parseLearnBeats(body);
      expect(beats.map(({ end, start }) => body.slice(start, end))).toEqual([
        "One",
        ["Two", "", "more"].join(lineEnd),
        "Three",
      ]);
    }
  });

  it("drops empty beats and ignores a modifier fence before any stage", () => {
    const { beats } = parseLearnBeats('+++\n\n+++\n```stage focus="L1"\n```\nAlone');
    expect(beats).toHaveLength(1);
    expect(beats[0]?.stage).toBeNull();
  });

  it("reads every stage kind", () => {
    for (const kind of ["code", "formula", "mermaid", "image", "html-interactive"] as const) {
      const { beats } = parseLearnBeats(`Look.\n\n\`\`\`stage ${kind}\nbody\n\`\`\``);
      expect(beats[0]?.stage?.kind).toBe(kind);
    }
    expect(parseLearnBeats("x\n```stage video\nbody\n```").beats[0]?.stage).toBeNull();
  });
});

describe("parseLearnStageSelectors", () => {
  it("reads line ranges, single lines, and symbols", () => {
    expect(parseLearnStageSelectors("L3-L5, 8 5-2 sym:handleClick radius")).toEqual([
      { kind: "lines", start: 3, end: 5 },
      { kind: "lines", start: 8, end: 8 },
      { kind: "lines", start: 2, end: 5 },
      { kind: "symbol", name: "handleClick" },
      { kind: "symbol", name: "radius" },
    ]);
    expect(parseLearnStageSelectors("L0 !bad")).toEqual([]);
  });
});

describe("glossary", () => {
  const glossary = parseLearnGlossary(
    "# Glossary\n\n## Closure\nA function plus the variables it captured.\n\n## Pure function\nSame input, same output.\n",
  );

  it("parses heading sections and bullets", () => {
    expect(glossary).toEqual([
      { term: "Closure", definition: "A function plus the variables it captured." },
      { term: "Pure function", definition: "Same input, same output." },
    ]);
    expect(parseLearnGlossary("- **Thunk**: A deferred value.\n- Arity — Argument count.")).toEqual(
      [
        { term: "Thunk", definition: "A deferred value." },
        { term: "Arity", definition: "Argument count." },
      ],
    );
  });

  it("resolves terms case-insensitively with a plural fallback", () => {
    expect(resolveLearnGlossaryTerm(glossary, "closures")?.term).toBe("Closure");
    expect(resolveLearnGlossaryTerm(glossary, "PURE   function")?.term).toBe("Pure function");
    expect(resolveLearnGlossaryTerm(glossary, "monad")).toBeUndefined();
  });

  it("maps references outside code and collects distinct terms", () => {
    const markdown =
      "A [[Closure|closures]] and `[[raw]]`.\n```\n[[fenced]]\n```\nAgain [[closure]].";
    expect(mapLearnGlossaryRefs(markdown, (ref) => `<${ref.term}:${ref.label}>`)).toBe(
      "A <Closure:closures> and `[[raw]]`.\n```\n[[fenced]]\n```\nAgain <closure:closure>.",
    );
    expect(collectLearnGlossaryTerms(markdown)).toEqual(["closure"]);
    expect(
      stripLearnGlossaryRefs(
        "| [[closure\\|closures]] | see [[1]](https://x.dev) and [[missing]] |",
      ),
    ).toBe("| closures | see [[1]](https://x.dev) and missing |");
  });

  it.each([
    ["```js``` opens no fence\n[[a]]", "```js``` opens no fence\n<a>"],
    ["`` [[raw]] ` [[raw]] `` [[a]]", "`` [[raw]] ` [[raw]] `` <a>"],
    ["A lone ` and [[a]]", "A lone ` and <a>"],
    ["\\`[[a]]\\`", "\\`<a>\\`"],
    ["[[a]][[b]] but [[1]][ref]", "<a><b> but [[1]][ref]"],
    ["\\[[literal]]", "\\[[literal]]"],
    [
      "[the [[a|first]] `[[raw]]` page](https://x.dev)",
      "[the first `[[raw]]` page](https://x.dev)",
    ],
    ["[a `b](c)` and [[a]] and `d`", "[a `b](c)` and <a> and `d`"],
    [
      "[see `a[0]` \\[1\\] ![i](i.png) [[a]]](https://x.dev) [[b]]",
      "[see `a[0]` \\[1\\] ![i](i.png) a](https://x.dev) <b>",
    ],
    ["[see [[a]]] and [[ ]]", "[see <a>] and [[ ]]"],
  ])("reads references in %j as Markdown does", (markdown, expected) => {
    expect(
      mapLearnGlossaryRefs(markdown, (ref) => (ref.inLink ? ref.label : `<${ref.label}>`)),
    ).toBe(expected);
  });
});

describe("tokenizeLearnBeatProse", () => {
  it("separates terms, math, and code from narration text", () => {
    expect(
      tokenizeLearnBeatProse(
        "## Area\n\nThe **area** of a [[circle|disc]] is $\\pi r^2$ via `area()`.",
      ),
    ).toEqual([
      { kind: "text", text: "Area" },
      { kind: "pause" },
      { kind: "text", text: "The area of a " },
      { kind: "term", term: "circle", label: "disc" },
      { kind: "text", text: " is " },
      { kind: "math", tex: "\\pi r^2" },
      { kind: "text", text: " via " },
      { kind: "code", text: "area()" },
      { kind: "text", text: "." },
    ]);
  });
});
