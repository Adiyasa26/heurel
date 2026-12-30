import { describe, expect, it } from "vite-plus/test";

import { isLearnQuoteInText, isSameLearnQuote } from "./learnQuoteVerify.ts";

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
    ["a short sentence without spaces", "水在一百度沸腾。冰在零度融化。", "水在一百度沸腾。"],
    [
      "a layout hyphen and one of its own",
      "Threads are sched-\nuled by a well-\nknown part of the kernel.",
      "Threads are scheduled by a well-known part of the kernel.",
    ],
    [
      "italics and quoted lines",
      "> A closure keeps its _outer_ scope\n> as long as it lives.",
      "A closure keeps its outer scope as long as it lives.",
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
    [
      "drops a hyphenated part",
      "All non-blocking calls return at once.",
      "blocking calls return at once.",
    ],
    ["drops a minus", "A low of -5 degrees is the limit.", "5 degrees is the limit."],
    ["starts inside a number", "At most 1.5 times the normal dose.", "5 times the normal dose."],
    [
      "ends inside a number",
      "The server takes at most 10,000 calls.",
      "The server takes at most 10",
    ],
    ["drops a unit", "The daily limit of this is 10% of it.", "The daily limit of this is 10"],
    ["flattens a power", "There are 10⁵ cells in each dish.", "There are 105 cells in each dish."],
    [
      "ends before a negation",
      "In that case you really can't do it.",
      "In that case you really can",
    ],
    [
      "drops a comparison at a line start",
      "Order again if the stock is\n> 50 boxes on Monday.",
      "Order again if the stock is 50 boxes on Monday.",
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

  it("knows the same place when it is quoted a little longer or further on", () => {
    const quote = "The cache is cleared after every request";
    expect(isSameLearnQuote(quote, `By default, ${quote}.`)).toBe(true);
    expect(isSameLearnQuote(quote, "cache is cleared after every request, and then filled")).toBe(
      true,
    );
    expect(isSameLearnQuote(quote, "The cache is cleared once a day, at midnight")).toBe(false);
  });
});
