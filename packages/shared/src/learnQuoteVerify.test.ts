import { describe, expect, it } from "vite-plus/test";

import { isLearnQuoteInText } from "./learnQuoteVerify.ts";

describe("isLearnQuoteInText", () => {
  it.each([
    [
      "a PDF page break",
      "The cache is\fcleared after every request.",
      "The cache is cleared after every request.",
    ],
    [
      "a word cut by the layout",
      "Threads are sched-\nuled by the kernel.",
      "Threads are scheduled by the kernel.",
    ],
    [
      "a hyphen of its own at a line end",
      "This is a well-\nknown limit of the parser.",
      "This is a well-known limit of the parser.",
    ],
    [
      "typeset quote marks",
      "It’s called a “closure” in JavaScript.",
      'It\'s called a "closure" in JavaScript.',
    ],
    [
      "inline Markdown",
      "A **closure** keeps its [[scope|outer scope]] in `memory`.",
      "A closure keeps its outer scope in memory.",
    ],
    [
      "text without spaces",
      "首先缓存会在每次请求之后被清空然后重新加载所有的数据内容",
      "缓存会在每次请求之后被清空然后重新加载所有的数据",
    ],
  ])("finds a quote across %s", (_, text, quote) => {
    expect(isLearnQuoteInText(quote, text)).toBe(true);
  });

  it.each([
    [
      "changes a word",
      "The cache is cleared after every request.",
      "The cache is cleared before every request.",
    ],
    ["starts inside a word", "The worker is unable to run two jobs.", "able to run two jobs."],
    [
      "drops an operator",
      "The result of 2 * 3 is stored in the frame.",
      "The result of 2 3 is stored in the frame.",
    ],
    [
      "leaves words out",
      "The cache is cleared, by default, after every request.",
      "The cache is cleared … after every request.",
    ],
    ["is too short", "The cache is cleared after every request.", "The cache"],
  ])("refuses a quote that %s", (_, text, quote) => {
    expect(isLearnQuoteInText(quote, text)).toBe(false);
  });
});
