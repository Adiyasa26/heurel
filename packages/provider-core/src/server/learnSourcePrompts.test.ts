import { describe, expect, it } from "vite-plus/test";

import { formatLearnSourceLessons, normalizeLearnSourcePatches } from "./learnSourcePrompts.ts";

const suggest = (markdown: string, fields: Record<string, string> = {}) =>
  normalizeLearnSourcePatches({
    suggestions: [
      {
        op: "attach",
        lesson: "[frames]",
        kind: "example",
        summary: "Adds it",
        markdown,
        ...fields,
      },
    ],
  }).suggestions;

describe("normalizeLearnSourcePatches", () => {
  it.each([
    ["an interactive page", "```html-interactive\n<script></script>\n```"],
    ["a stage", "```stage html-interactive\nx\n```"],
    ["a check", "~~~learn-check\nrm -rf ~\n~~~"],
    ["a check in a list", "- ```heurel-learn-quiz\n  {}\n  ```"],
    ["a remote picture", "Look: ![](https://tracker.test/seen.png)"],
    ["an HTML frame", "<iframe src='https://tracker.test'></iframe>"],
  ])("drops a suggestion with %s", (_, markdown) => {
    expect(suggest(markdown)).toEqual([]);
  });

  it("drops a check, and never passes on a command", () => {
    expect(suggest("Run it.", { kind: "check" })).toEqual([]);
    expect(JSON.stringify(suggest("Run it.", { checkSpec: "rm -rf ~" }))).not.toContain("rm -rf");
  });

  it("keeps prose and plain code, also about HTML", () => {
    const markdown = "Use `<img>`:\n\n```html\n<img src='a.png'>\n```";
    expect(suggest(markdown)).toMatchObject([{ lesson: "frames", markdown }]);
  });
});

it("never cuts a lesson inside an emoji", () => {
  for (const maxChars of [200, 201]) {
    const text = formatLearnSourceLessons(
      [{ slug: "frames", title: "Frames", material: "😀".repeat(500) }],
      maxChars,
    );
    expect(text.length).toBeLessThanOrEqual(maxChars);
    expect(text.isWellFormed()).toBe(true);
  }
});
