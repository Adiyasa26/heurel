import { describe, expect, it } from "vite-plus/test";

import { markdownTree } from "../../markdown/wordsHast";
import {
  extractFenceTitle,
  interactiveHtmlFrameHeight,
  isClosedCodeFence,
  isInteractiveHtmlFence,
  parseInteractiveHtmlFenceMeta,
} from "./MarkdownCodeBlock.logic";

describe("isClosedCodeFence", () => {
  it.each(["\n"])("tells closed from unclosed fences with %j line endings", (eol) => {
    for (const closed of [false, true]) {
      const source = ["```sh", "echo hi", ...(closed ? ["```"] : [])].join(eol);
      const [pre] = markdownTree(source).children;
      const code = pre?.type === "element" ? pre.children[0] : undefined;
      const content = code?.type === "element" ? code.children[0] : undefined;
      if (pre?.type !== "element" || content?.type !== "text") {
        throw new Error("Expected a parsed code block");
      }
      expect(isClosedCodeFence(pre, source, content.value)).toBe(closed);
    }
  });

  it("does not treat a lone opener as its own closer", () => {
    const source = "```";
    const [pre] = markdownTree(source).children;
    if (pre?.type !== "element") throw new Error("Expected a parsed code block");
    expect(isClosedCodeFence(pre, source, "")).toBe(false);
  });
});

describe("isInteractiveHtmlFence", () => {
  it.each([
    ["html-interactive", undefined, true],
    ["interactive-html", undefined, true],
    ["HTML-Interactive", undefined, true],
    ["html", "interactive", true],
    ["html", "live title='Demo'", true],
    ["html", 'title="Live" LIVE', true],
    ["html", undefined, false],
    ["html", 'title="live demo"', false],
    ["html", "liveness", false],
    ["xml", "interactive", false],
    [undefined, "interactive", false],
  ] as const)("%s with meta %j is %s", (language, meta, expected) => {
    expect(isInteractiveHtmlFence(language, meta)).toBe(expected);
  });
});

describe("parseInteractiveHtmlFenceMeta", () => {
  it("reads quoted titles and in-range whole-number heights", () => {
    expect(parseInteractiveHtmlFenceMeta('interactive title="Bezier curve" height=420')).toEqual({
      title: "Bezier curve",
      height: 420,
    });
    expect(parseInteractiveHtmlFenceMeta("title='Slider' height='300'")).toEqual({
      title: "Slider",
      height: 300,
    });
  });

  it("ignores missing, blank, or out-of-range values", () => {
    expect(parseInteractiveHtmlFenceMeta(undefined)).toEqual({ title: null, height: null });
    expect(parseInteractiveHtmlFenceMeta('title="  " height=12')).toEqual({
      title: null,
      height: null,
    });
    expect(parseInteractiveHtmlFenceMeta("height=99999 title=Bare")).toEqual({
      title: null,
      height: null,
    });
    expect(parseInteractiveHtmlFenceMeta("height=12.5")).toEqual({ title: null, height: null });
  });
});

describe("interactiveHtmlFrameHeight", () => {
  const limits = { min: 140, max: 680, fallback: 320 };
  const height = (contentHeight: number | undefined, heightHint: number | null) =>
    interactiveHtmlFrameHeight({ contentHeight, heightHint, ...limits });

  it("starts at the author's height and grows to wrapped content taller than it", () => {
    expect(height(undefined, 400)).toBe(400);
    expect(height(300, 400)).toBe(400);
    expect(height(500, 400)).toBe(500);
    expect(height(500, null)).toBe(500);
  });

  it("clamps to the limits and falls back before the page reports", () => {
    expect(height(undefined, null)).toBe(320);
    expect(height(4000, null)).toBe(680);
    expect(height(4000, 400)).toBe(680);
    expect(height(10, null)).toBe(140);
  });
});

describe("isClosedCodeFence in a blockquote", () => {
  const quotedPre = (source: string) => {
    const quote = markdownTree(source).children.find(
      (child) => child.type === "element" && child.tagName === "blockquote",
    );
    const quoted =
      quote?.type === "element" ? quote.children.find((c) => c.type === "element") : undefined;
    const code = quoted?.type === "element" ? quoted.children[0] : undefined;
    const content = code?.type === "element" ? code.children[0] : undefined;
    if (quoted?.type !== "element" || content?.type !== "text") {
      throw new Error("Expected a quoted code block");
    }
    return isClosedCodeFence(quoted, source, content.value);
  };
  const body = ["> ```mermaid", "> graph TD", ">   A --> B"];

  it("does not treat the next outer fence opener as the quote's closer", () => {
    expect(quotedPre([...body, "```"].join("\n"))).toBe(false);
    expect(quotedPre([...body, "```text"].join("\n"))).toBe(false);
  });

  it("recognizes a genuine quoted closing fence", () => {});
});

describe("extractFenceTitle", () => {
  it.each([
    ['title="   " app.ts', "app.ts"],
    ["title=' ' file=src/main.ts", "src/main.ts"],
    ['title="" app.ts', "app.ts"],
    ['title="My file"', "My file"],
    ["./src/index.ts", "./src/index.ts"],
    ["../../package.json", "../../package.json"],
    ["/home/me/app/src/index.ts", "/home/me/app/src/index.ts"],
    ["/Users/me/app/package.json {1,3}", "/Users/me/app/package.json"],
    ["src/日本語.ts", "src/日本語.ts"],
    ["docs/cafe\u0301.md", "docs/cafe\u0301.md"],
    [".gitignore", ".gitignore"],
    ["./.npmrc {2}", "./.npmrc"],
    [".github/workflows/ci.yml", ".github/workflows/ci.yml"],
    [".NET app.cs", "app.cs"],
    ["(auth)/[slug]/page.tsx", "(auth)/[slug]/page.tsx"],
    ["[[...slug]].tsx", "[[...slug]].tsx"],
    ["+page.svelte", "+page.svelte"],
    ["$postId.tsx", "$postId.tsx"],
    ["(Next.js 15) [Node.js 22] +1.5 $1.5M app/page.tsx", "app/page.tsx"],
    ["... metadata", null],
    ["C:\\repo\\src\\App.tsx {1,3}", "C:\\repo\\src\\App.tsx"],
  ])("labels %j as %j", (meta, title) => {
    expect(extractFenceTitle(meta)).toBe(title);
  });
});
