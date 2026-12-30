import { describe, expect, it } from "vite-plus/test";

import { searchLearnItems } from "./learnSearchRanking.ts";

describe("searchLearnItems", () => {
  const items = [
    { value: "intro", title: "Welcome", text: "This course is about the market and the market." },
    { value: "dividend", title: "Income", text: `${"Some words. ".repeat(80)}A dividend is paid.` },
    { value: "title", title: "Dividends", text: "Cash for owners." },
    { value: "ko", title: "주문", text: "시장에서 주식을 삽니다." },
    { value: "ja", title: "注文", text: "指値注文は価格を決めます。" },
  ];
  const find = (query: string) =>
    searchLearnItems(items, query, { limit: 2, snippetChars: 60 }).map(({ value }) => value);

  it("ranks rare words above common ones, in every language", () => {
    expect(find("the dividend")).toHaveLength(2);
    expect(find("dividend").toSorted()).toEqual(["dividend", "title"]);
    expect(find("価格")).toEqual(["ja"]);
    expect(find("주식")).toEqual(["ko"]);
    expect(find("end")).toEqual([]);
    for (const [query, text] of [
      ["Docker", "使用Docker部署应用"],
      ["2024", "我们在2024年开始"],
      ["ETF", "ETFは便利です"],
      ["API", "API를 사용한다"],
    ] as const) {
      const item = { value: query, title: "", text };
      expect(searchLearnItems([item], query, { limit: 1, snippetChars: 60 }), query).toHaveLength(
        1,
      );
    }
    expect(find("bond")).toEqual([]);
    expect(find("?!")).toEqual([]);
  });

  it("shows the found words in a short piece of the text", () => {
    const [hit] = searchLearnItems(items, "paid", { limit: 1, snippetChars: 60 });
    expect(hit!.snippet).toContain("paid");
    const decomposed = { value: 1, title: "", text: `${"각 ".normalize("NFD").repeat(400)}paid` };
    const [far] = searchLearnItems([decomposed], "paid", { limit: 1, snippetChars: 60 });
    expect(far!.snippet).toContain("paid");
    expect(hit!.snippet.length).toBeLessThanOrEqual(62);
  });
});
