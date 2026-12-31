import { describe, expect, it } from "vite-plus/test";

import { type LearnKnowledgeFacts, learnKnowledgeResults } from "./learnKnowledge.ts";

const lesson = (slug: string, fields: Partial<LearnKnowledgeFacts> = {}): LearnKnowledgeFacts => ({
  slug,
  kind: "article",
  hasCheck: false,
  handsOn: false,
  statusBeforeLocks: "stub",
  testedOut: false,
  checkChanged: false,
  isRead: false,
  ...fields,
});
const article = lesson("loops", { isRead: true });
const practice = (slug: string, fields: Partial<LearnKnowledgeFacts> = {}) =>
  lesson(slug, {
    kind: "hands-on",
    handsOn: true,
    hasCheck: true,
    statusBeforeLocks: "owned",
    prerequisites: ["loops"],
    ...fields,
  });

describe("learnKnowledgeResults", () => {
  it.each([
    ["alone", practice("fix"), { state: "alone" }],
    ["check changed", practice("fix", { checkChanged: true }), { state: "changed" }],
    ["tested out", practice("fix", { testedOut: true }), { state: "tested-out" }],
    ["with help", practice("fix", { statusBeforeLocks: "assisted" }), { state: "with-help" }],
    ["not passed", practice("fix", { statusBeforeLocks: "active" }), { state: "none" }],
  ] as const)("shows practice as %s, and only 'alone' proves its article", (_name, node, shown) => {
    const [ofArticle, ofPractice] = learnKnowledgeResults([article, node], true);
    expect(ofPractice).toEqual(shown);
    expect(ofArticle).toEqual(
      shown.state === "alone" ? { state: "alone", shownIn: "fix" } : { state: "read" },
    );
  });

  it("never proves an article through a check-in or the final project", () => {
    const checkIn = practice("check-in", { kind: "quiz", handsOn: false });
    const project = practice("project", { role: "capstone" });
    expect(learnKnowledgeResults([article, checkIn, project], true)[0]).toEqual({ state: "read" });
  });

  it("names the article's companion before earlier practice", () => {
    const companion = practice("companion", { prerequisites: [], companionOf: "loops" });
    expect(learnKnowledgeResults([article, practice("fix"), companion], true)[0]).toEqual({
      state: "alone",
      shownIn: "companion",
    });
  });

  it("knows nothing while the results cannot be read", () => {
    expect(learnKnowledgeResults([article, practice("fix")], false)).toEqual([
      { state: "unknown" },
      { state: "unknown" },
    ]);
  });
});
