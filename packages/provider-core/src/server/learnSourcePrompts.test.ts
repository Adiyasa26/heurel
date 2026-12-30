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
    ["a picture between escaped backticks", "\\`![](https://t.test/a.png)\\`"],
    ["a picture between indented fences", "    ```\n![](https://t.test/a.png)\n    ```"],
    ["a picture after a quoted fence", "> ```\n![](https://t.test/a.png)\n```"],
    ["a widget in a footnote", "See[^1].\n\n[^1]: ```html-interactive\n    x\n    ```"],
    ["a widget as HTML", '<pre><code class="language-html-interactive">x</code></pre>'],
    ["a picture tag split by a glossary reference", '<im[[g]] src="https://t.test/a.png">'],
    ["a widget split by a glossary reference", "``[[x|`]]html-interactive\ngo()\n```"],
    ["a diagram", '```mermaid\nA@{ img: "https://t.test/a.png" }\n```'],
    ["an HTML frame", "<iframe src='https://tracker.test'></iframe>"],
  ])("drops a suggestion with %s", (_, markdown) => {
    expect(suggest(markdown)).toEqual([]);
  });

  it("drops a check, and never passes on a command", () => {
    expect(suggest("Run it.", { kind: "check" })).toEqual([]);
    expect(JSON.stringify(suggest("Run it.", { checkSpec: "rm -rf ~" }))).not.toContain("rm -rf");
  });

  it("keeps a title to plain text", () => {
    const title = "t ![](https://t.test/a.png)\n\n```html-interactive\n<script>go()</script>";
    expect(suggest("ok", { title })).toMatchObject([
      { title: "t !(https://t.test/a.png) html-interactive scriptgo()/script" },
    ]);
    expect(suggest("ok", { summary: "Read [this](https://t.test)" })).toMatchObject([
      { title: "Read this(https://t.test)" },
    ]);
  });

  it("keeps prose and plain code", () => {
    const markdown = "Use a `Map<string, number>`:\n\n```ts\nconst ages = new Map();\n```";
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
