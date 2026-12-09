import type { LearnTreeNodeSummary } from "@t3tools/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { findLearnPracticeNode, learnReadingMinutes } from "./learnNodeMeta";

const node = (slug: string, patch: Partial<LearnTreeNodeSummary> = {}): LearnTreeNodeSummary => ({
  slug,
  title: slug,
  childrenSlugs: [],
  status: "active",
  hasCheck: false,
  isOverlaySplit: false,
  pendingProposalCount: 0,
  orphanedPatchCount: 0,
  hasPendingTwinRep: false,
  ...patch,
});

describe("findLearnPracticeNode", () => {
  it("prefers the declared companion, then a hands-on node building on the article", () => {
    const article = node("moves", { kind: "article" });
    const lab = node("moves-lab", { kind: "hands-on", prerequisites: ["moves"] });
    const companion = node("moves-drill", { kind: "hands-on", companionOf: "moves" });
    const quiz = node("moves-quiz", { kind: "quiz", prerequisites: ["moves"] });
    expect(findLearnPracticeNode([article, quiz, lab, companion], "moves")?.slug).toBe(
      "moves-drill",
    );
    expect(findLearnPracticeNode([article, quiz, lab], "moves")?.slug).toBe("moves-lab");
    expect(findLearnPracticeNode([article, quiz], "moves")).toBeUndefined();
  });
});

describe("learnReadingMinutes", () => {
  it("reads about 220 words a minute and never says zero", () => {
    expect(learnReadingMinutes("")).toBe(1);
    expect(learnReadingMinutes("word ".repeat(660))).toBe(3);
  });
});
