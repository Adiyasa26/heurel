import { describe, expect, it } from "@effect/vitest";
import type { LearnPatchRecord, LearnTwinRep } from "@t3tools/contracts/learn";

import {
  buildLearnHintLadder,
  deriveLearnCourseId,
  deriveLearnCue,
  deriveLearnNodeStatus,
  deriveLearnSheet,
  deriveLearnTreeStatuses,
  parseLearnNodeMarkdown,
  parseLearnTreeJson,
  parseLearningTreeMarkdown,
  projectLearnNodeMaterial,
  resolveLearnSelectionAnchor,
  settleLearnTwinRep,
  slugifyLearnName,
} from "./learnTree.ts";

const anchorFor = (material: string, text: string, context = 6) => {
  const start = material.indexOf(text);
  return {
    text,
    start,
    end: start + text.length,
    prefix: material.slice(Math.max(0, start - context), start),
    suffix: material.slice(start + text.length, start + text.length + context),
  };
};

const patch = (
  id: string,
  op: LearnPatchRecord["op"],
  anchor?: LearnPatchRecord["anchor"],
): Pick<LearnPatchRecord, "id" | "op" | "anchor"> =>
  anchor === undefined ? { id, op } : { id, op, anchor };

describe("names", () => {
  it("derives semantic slugs and course ids without order prefixes", () => {
    expect(slugifyLearnName("01-Type Narrowing")).toBe("type-narrowing");
    expect(slugifyLearnName("  Générics & Unwrap! ")).toBe("generics-unwrap");
    expect(deriveLearnCourseId({ workspaceRoot: "C:\\Users\\me\\TS Course\\" })).toBe("ts-course");
    expect(deriveLearnCourseId({ workspaceRoot: "/home/me/x", metadataId: "rust-basics" })).toBe(
      "rust-basics",
    );
    expect(deriveLearnCourseId({ workspaceRoot: "/home/me/x", metadataId: "01_bad id" })).toBe("x");
    expect(deriveLearnCourseId({ workspaceRoot: "/" })).toBe("course");
    expect(deriveLearnCourseId({ workspaceRoot: "/srv/2024" })).toBe("course");
  });
});

describe("parseLearningTreeMarkdown", () => {
  it("reads nested links, slug pairs, and headings, skipping prose and invalid slugs", () => {
    const tree = parseLearningTreeMarkdown(
      [
        "# TypeScript Foundations",
        "",
        "Some intro prose.",
        "",
        "- [Type narrowing](nodes/type-narrowing/material.md)",
        "  - [Discriminated unions](./nodes/discriminated-unions/)",
        "    - exhaustive-checks: Exhaustive **checks**",
        "  - [Bad](nodes/01-bad/material.md)",
        "- generic-unwrap: Generic unwrap",
        "```md",
        "- ignored: Inside a fence",
        "```",
        "## [Modules](nodes/modules/material.md)",
        "- esm: ES modules",
        "- type-narrowing: Duplicate is ignored",
      ].join("\n"),
    );
    expect(tree.title).toBe("TypeScript Foundations");
    expect(tree.entries).toEqual([
      { slug: "type-narrowing", title: "Type narrowing" },
      { slug: "discriminated-unions", title: "Discriminated unions", parentSlug: "type-narrowing" },
      {
        slug: "exhaustive-checks",
        title: "Exhaustive checks",
        parentSlug: "discriminated-unions",
      },
      { slug: "generic-unwrap", title: "Generic unwrap" },
      { slug: "modules", title: "Modules" },
      { slug: "esm", title: "ES modules", parentSlug: "modules" },
    ]);
  });

  it("reads tree.json and rejects other shapes", () => {
    expect(
      parseLearnTreeJson({
        id: "ts",
        title: "TS",
        nodes: [{ slug: "a", children: [{ slug: "b", title: "B" }, { slug: "Bad" }] }],
      }),
    ).toEqual({
      courseId: "ts",
      title: "TS",
      entries: [
        { slug: "a", title: "a" },
        { slug: "b", title: "B", parentSlug: "a" },
      ],
    });
    expect(parseLearnTreeJson([])).toBeNull();
    expect(parseLearnTreeJson({ nodes: "x" })).toBeNull();
  });
});

describe("parseLearnNodeMarkdown", () => {
  it("reads frontmatter and derives the zoom levels it leaves out", () => {
    const node = parseLearnNodeMarkdown(
      [
        "---",
        "title: Type narrowing",
        "hints: [one, two, three, four]",
        "check:",
        "  command: node exercises/checks/type-narrowing.mjs",
        "  timeoutMs: 5000",
        "twinRep:",
        "  prompt: Do it again for arrays.",
        "  check: node twin.mjs",
        "exercise: exercises/type-narrowing.ts",
        "---",
        "# Type narrowing",
        "",
        "TypeScript narrows a union when a check proves which member you hold, so later code is safe.",
        "",
        "```ts",
        "if (typeof x === 'string') x.toUpperCase();",
        "```",
        "",
        "- `typeof` narrows primitives.",
        "- `in` narrows by property.",
      ].join("\n"),
    );
    expect(node).toMatchObject({
      title: "Type narrowing",
      hints: ["one", "two", "three", "four"],
      checkSpec: { command: "node exercises/checks/type-narrowing.mjs", timeoutMs: 5000 },
      twinRep: { prompt: "Do it again for arrays.", checkSpec: { command: "node twin.mjs" } },
      exercise: "exercises/type-narrowing.ts",
      sheet: "- `typeof` narrows primitives.\n- `in` narrows by property.",
      cue: "TypeScript narrows a union when a check proves which member you hold,…",
    });
    expect(node.material.startsWith("# Type narrowing")).toBe(true);
    expect(
      parseLearnNodeMarkdown("Body only.", { sheet: "Sheet file", cue: "Cue file" }),
    ).toMatchObject({ material: "Body only.", sheet: "Sheet file", cue: "Cue file", hints: [] });
  });

  it("caps derived sheets at 60 words and cues at 12", () => {
    const long = Array.from({ length: 100 }, (_, index) => `w${index}`).join(" ");
    expect(deriveLearnSheet(long).split(" ")).toHaveLength(60);
    expect(deriveLearnCue(`${long}.`).split(" ")).toHaveLength(12);
    expect(deriveLearnCue("```\ncode\n```", "Fallback")).toBe("Fallback");
  });
});

describe("resolveLearnSelectionAnchor", () => {
  const material = "Unions narrow. A guard narrows a union. Guards narrow.";

  it("tries position, then quoted context, then a unique quote", () => {
    const exact = anchorFor(material, "A guard");
    expect(resolveLearnSelectionAnchor(material, exact)).toEqual({
      start: exact.start,
      end: exact.end,
    });

    const shifted = `Intro. ${material}`;
    const byContext = { ...anchorFor(material, "narrow", 3), start: 7, end: 13 };
    expect(resolveLearnSelectionAnchor(shifted, byContext)).toEqual({ start: 14, end: 20 });

    expect(
      resolveLearnSelectionAnchor(shifted, {
        ...exact,
        prefix: "zzz",
        suffix: "",
        start: 0,
        end: 7,
      }),
    ).toEqual({ start: shifted.indexOf("A guard"), end: shifted.indexOf("A guard") + 7 });

    expect(
      resolveLearnSelectionAnchor(material, {
        text: "narrow",
        start: 0,
        end: 6,
        prefix: "zzz",
        suffix: "",
      }),
    ).toBeNull();
    expect(
      resolveLearnSelectionAnchor("rewritten", {
        text: "",
        start: 0,
        end: 0,
        prefix: "",
        suffix: "",
      }),
    ).toBeNull();
  });
});

describe("projectLearnNodeMaterial", () => {
  const base = "# Node\n\nFirst paragraph here.\n\nSecond paragraph here.\n";

  it("applies each op over the material earlier patches left and orphans lost anchors", () => {
    const projection = projectLearnNodeMaterial(base, [
      patch("rewrite", { op: "rewrite", replacement: "1st" }, anchorFor(base, "First")),
      patch(
        "insert",
        { op: "insert", markdown: "Inserted.", position: "before" },
        anchorFor(base, "Second"),
      ),
      patch(
        "answer",
        { op: "answer", explanation: "Because." },
        anchorFor(base, "paragraph here.\n\nSecond"),
      ),
      patch(
        "split",
        {
          op: "split",
          childSlug: "deeper",
          childTitle: "Deeper",
          childMaterial: "More.",
        },
        anchorFor(base, "Second paragraph"),
      ),
      patch("lost", { op: "rewrite", replacement: "x" }, anchorFor(base, "First")),
      patch("attach", {
        op: "attach",
        kind: "check",
        title: "Extra check",
        checkSpec: { command: "node extra.mjs" },
      }),
    ]);
    expect(projection.appliedPatchIds).toEqual(["rewrite", "insert", "split", "attach"]);
    expect(projection.orphanedPatchIds).toEqual(["answer", "lost"]);
    expect(projection.attachedCheckSpec).toEqual({ command: "node extra.mjs" });
    expect(projection.material).toBe(
      [
        "# Node",
        "1st paragraph here.",
        "Inserted.",
        "Second paragraph here.",
        "> **Go deeper:** [Deeper](#learn/deeper)",
        "### Check: Extra check\n\nRun `node extra.mjs` to check your work.\n",
      ].join("\n\n"),
    );
  });

  it("renders an answer after the anchored paragraph and appends unanchored ops", () => {
    const projection = projectLearnNodeMaterial(base, [
      patch(
        "answer",
        { op: "answer", explanation: "Line one\nLine two" },
        anchorFor(base, "First"),
      ),
      patch("tail", { op: "insert", markdown: "Tail.", position: "after" }),
    ]);
    expect(projection.material).toBe(
      "# Node\n\nFirst paragraph here.\n\n> **Answer**\n>\n> Line one\n> Line two\n\nSecond paragraph here.\n\nTail.\n",
    );
  });
});

describe("statuses", () => {
  const twin = (status: LearnTwinRep["status"], checkSpec?: LearnTwinRep["checkSpec"]) =>
    ({
      id: "twin",
      nodeSlug: "a",
      conceptTag: "a",
      prompt: "again",
      status,
      createdAt: "2026-11-28T00:00:00.000Z",
      ...(checkSpec === undefined ? {} : { checkSpec }),
    }) satisfies LearnTwinRep;

  it("moves a node from active through assisted and verified to owned", () => {
    const base = { hasCheck: true, checkPassed: false, hintLevel: 0, locked: false } as const;
    expect(deriveLearnNodeStatus({ ...base, locked: true })).toBe("locked");
    expect(deriveLearnNodeStatus({ ...base, hasCheck: false })).toBe("stub");
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 2 })).toBe("active");
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 2, checkPassed: true })).toBe("owned");
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 3, twinRep: twin("pending") })).toBe(
      "assisted",
    );
    expect(
      deriveLearnNodeStatus({ ...base, hintLevel: 4, checkPassed: true, twinRep: twin("pending") }),
    ).toBe("verified");
    expect(
      deriveLearnNodeStatus({ ...base, hintLevel: 4, checkPassed: true, twinRep: twin("passed") }),
    ).toBe("owned");
  });

  it("passes a twin rep on its own check when it has one, else on the next passing node check", () => {
    expect(settleLearnTwinRep(twin("pending"), { nodeCheckPassed: true }).status).toBe("passed");
    expect(settleLearnTwinRep(twin("pending"), { nodeCheckPassed: false }).status).toBe("pending");
    const own = twin("pending", { command: "node twin.mjs" });
    expect(settleLearnTwinRep(own, { nodeCheckPassed: true }).status).toBe("pending");
    expect(settleLearnTwinRep(own, { nodeCheckPassed: true, twinCheckPassed: true }).status).toBe(
      "passed",
    );
    expect(
      settleLearnTwinRep(twin("passed"), { nodeCheckPassed: false, twinCheckPassed: false }).status,
    ).toBe("passed");
  });

  it("locks upstream children until their parent's check passes, never split children", () => {
    const node = (slug: string, extra: object = {}) => ({
      slug,
      isOverlaySplit: false,
      hasCheck: true,
      checkPassed: false,
      hintLevel: 0 as const,
      ...extra,
    });
    const tree = [
      node("parent"),
      node("child", { parentSlug: "parent" }),
      node("split", { parentSlug: "parent", isOverlaySplit: true }),
      node("intro", { hasCheck: false }),
      node("after-intro", { parentSlug: "intro" }),
    ];
    expect(Object.fromEntries(deriveLearnTreeStatuses(tree))).toEqual({
      parent: "active",
      child: "locked",
      split: "active",
      intro: "stub",
      "after-intro": "active",
    });
    tree[0] = node("parent", { checkPassed: true });
    expect(deriveLearnTreeStatuses(tree).get("child")).toBe("active");
  });

  it("builds four rungs from the node's hints, filling missing ones", () => {
    const ladder = buildLearnHintLadder({
      hints: ["Look at typeof."],
      sheet: "Rule.",
      cue: "Cue.",
    });
    expect(ladder.map((step) => [step.level, step.kind, step.marksAssisted])).toEqual([
      [1, "nudge", false],
      [2, "concept", false],
      [3, "fragment", true],
      [4, "reveal", true],
    ]);
    expect(ladder[0]?.text).toBe("Look at typeof.");
    expect(ladder[1]?.text).toBe("Rule.");
  });
});
