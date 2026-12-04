import { describe, expect, it } from "@effect/vitest";
import type { LearnPatchRecord, LearnTwinRep } from "@t3tools/contracts/learn";

import {
  buildLearnHintLadder,
  buildLearnRouteSlugs,
  collectLearnTransitivePrerequisites,
  deriveLearnCourseId,
  deriveLearnCue,
  deriveLearnNodeStatus,
  deriveLearnSheet,
  deriveLearnTreeStatuses,
  learnNodeDirectPrerequisites,
  nextLearnSlug,
  parseLearnNodeMarkdown,
  parseLearnTreeJson,
  parseLearningTreeMarkdown,
  projectLearnNodeMaterial,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  resolveLearnSelectionAnchor,
  settleLearnTwinRep,
  slugifyLearnName,
  unmetLearnPrerequisiteChain,
  unmetLearnPrerequisites,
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

  it("parses course goal, targetApp, verifierKind, and DAG metadata from tree.json and markdown", () => {
    const md = parseLearningTreeMarkdown(
      [
        "---",
        "id: blender-hard-surface",
        "goal: Model a sci-fi crate cleanly",
        "targetApp: Blender",
        "verifierKind: visual-uia",
        "---",
        "# Hard-Surface Modeling",
        "- bevel-normals: Bevel & Normals",
      ].join("\n"),
    );
    expect(md).toMatchObject({
      courseId: "blender-hard-surface",
      title: "Hard-Surface Modeling",
      goal: "Model a sci-fi crate cleanly",
      targetApp: "Blender",
      verifierKind: "visual-uia",
    });

    const json = parseLearnTreeJson({
      id: "blender-hard-surface",
      title: "Hard-Surface",
      goal: "Build hard-surface assets",
      targetApp: "Blender",
      verifierKind: "hybrid",
      nodes: [
        { slug: "apply-scale", title: "Apply Scale", tier: 0 },
        {
          slug: "bevel-normals",
          title: "Bevel & Normals",
          prerequisites: ["apply-scale", "bevel-normals", "01-bad"],
          tier: 1,
          targetApp: "Blender 4.3",
          verifierKind: "visual-uia",
        },
      ],
    });
    expect(json).toEqual({
      courseId: "blender-hard-surface",
      title: "Hard-Surface",
      goal: "Build hard-surface assets",
      targetApp: "Blender",
      verifierKind: "hybrid",
      entries: [
        { slug: "apply-scale", title: "Apply Scale", tier: 0 },
        {
          slug: "bevel-normals",
          title: "Bevel & Normals",
          prerequisites: ["apply-scale"],
          tier: 1,
          targetApp: "Blender 4.3",
          verifierKind: "visual-uia",
        },
      ],
    });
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

  it("parses prerequisites, tier, steps, targetApp, and verifierKind from node frontmatter", () => {
    const node = parseLearnNodeMarkdown(
      [
        "---",
        "title: Bevel & Normals",
        "prerequisites: [apply-scale, bad slug, apply-scale]",
        "tier: 2",
        "targetApp: Blender",
        "verifierKind: visual-uia",
        "steps:",
        "  - Apply Scale with Ctrl+A",
        "  - id: add-bevel",
        "    title: Add Bevel modifier",
        "    detail: Use 3 segments and 0.04m offset.",
        "    done: true",
        "---",
        "# Bevel & Normals",
        "",
        "Keep shading crisp.",
      ].join("\n"),
    );
    expect(node.prerequisites).toEqual(["apply-scale"]);
    expect(node.tier).toBe(2);
    expect(node.targetApp).toBe("Blender");
    expect(node.verifierKind).toBe("visual-uia");
    expect(node.steps).toEqual([
      { id: "step-1", title: "Apply Scale with Ctrl+A", done: false },
      {
        id: "add-bevel",
        title: "Add Bevel modifier",
        detail: "Use 3 segments and 0.04m offset.",
        done: true,
      },
    ]);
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

  it("moves a node from active through assisted to owned, never assisted on hints alone", () => {
    const base = { hasCheck: true, checkPassed: false, hintLevel: 0, locked: false } as const;
    expect(deriveLearnNodeStatus({ ...base, locked: true })).toBe("locked");
    expect(deriveLearnNodeStatus({ ...base, hasCheck: false })).toBe("stub");
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 2 })).toBe("active");
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 2, checkPassed: true })).toBe("owned");
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 3, twinRep: twin("pending") })).toBe(
      "active",
    );
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 4, twinRep: twin("pending") })).toBe(
      "active",
    );
    expect(
      deriveLearnNodeStatus({ ...base, hintLevel: 4, checkPassed: true, twinRep: twin("pending") }),
    ).toBe("assisted");
    expect(
      deriveLearnNodeStatus({ ...base, hintLevel: 4, checkPassed: true, twinRep: twin("passed") }),
    ).toBe("owned");
  });

  it("passes a twin rep on its own check when it has one, else on the next passing node check", () => {
    const run = (passed: boolean) => ({
      passed,
      exitCode: passed ? 0 : 1,
      output: passed ? "PASS twin" : "FAIL twin",
      truncated: false,
      usedDirenv: false,
      ranAt: "2026-11-28T00:00:00.000Z",
    });
    expect(settleLearnTwinRep(twin("pending"), { nodeCheckPassed: true }).status).toBe("passed");
    expect(settleLearnTwinRep(twin("pending"), { nodeCheckPassed: false }).status).toBe("pending");
    const own = twin("pending", { command: "node twin.mjs" });
    expect(settleLearnTwinRep(own, { nodeCheckPassed: true })).toEqual(own);
    expect(settleLearnTwinRep(own, { nodeCheckPassed: true, twinCheck: run(true) })).toEqual({
      ...own,
      status: "passed",
      lastCheck: run(true),
    });
    // A failing Rep 2, or a passing one beside a failing node check, is kept but stays pending.
    expect(settleLearnTwinRep(own, { nodeCheckPassed: true, twinCheck: run(false) })).toEqual({
      ...own,
      lastCheck: run(false),
    });
    expect(settleLearnTwinRep(own, { nodeCheckPassed: false, twinCheck: run(true) })).toEqual({
      ...own,
      lastCheck: run(true),
    });
    expect(
      settleLearnTwinRep(twin("passed"), { nodeCheckPassed: false, twinCheck: run(false) }),
    ).toEqual(twin("passed"));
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

  it("gates multi-prerequisite DAG nodes until every valid prerequisite is owned and handles cycles safely", () => {
    const node = (slug: string, extra: object = {}) => ({
      slug,
      isOverlaySplit: false,
      hasCheck: true,
      checkPassed: false,
      hintLevel: 0 as const,
      ...extra,
    });

    const dag = [
      node("capstone", { prerequisites: ["a", "b", "missing-node", "capstone"] }),
      node("a", { checkPassed: true, hintLevel: 3, twinRep: twin("pending") }),
      node("b", { checkPassed: true }),
      node("cycle-a", { prerequisites: ["cycle-b"] }),
      node("cycle-b", { prerequisites: ["cycle-a"] }),
    ];
    const before = deriveLearnTreeStatuses(dag);
    // `a` is only `assisted` (not `owned`), so `capstone` stays locked.
    expect(before.get("a")).toBe("assisted");
    expect(before.get("b")).toBe("owned");
    expect(before.get("capstone")).toBe("locked");
    // Cycles do not throw or lock both nodes forever.
    expect(before.get("cycle-b")).toBe("active");
    expect(before.get("cycle-a")).toBe("locked");

    dag[1] = node("a", { checkPassed: true, hintLevel: 3, twinRep: twin("passed") });
    const after = deriveLearnTreeStatuses(dag);
    expect(after.get("a")).toBe("owned");
    expect(after.get("capstone")).toBe("active");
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

  it("parses role and recommendedGoal from markdown and tree.json while dropping invalid values", () => {
    const md = parseLearningTreeMarkdown(
      [
        "---",
        "id: ts-dag",
        "recommendedGoal: typed-event-pipeline",
        "---",
        "# TS DAG",
        "- type-narrowing: Type narrowing",
      ].join("\n"),
    );
    expect(md.recommendedGoal).toBe("typed-event-pipeline");

    const badMd = parseLearningTreeMarkdown(
      ["---", "recommendedGoal: 01-bad-slug", "---", "# Bad", "- a: A"].join("\n"),
    );
    expect(badMd.recommendedGoal).toBeUndefined();

    const json = parseLearnTreeJson({
      id: "ts-dag",
      title: "TS DAG",
      recommendedGoal: "final-capstone",
      nodes: [
        { slug: "intro", title: "Intro", role: "core" },
        { slug: "bonus", title: "Bonus", role: "side" },
        { slug: "final-capstone", title: "Final", role: "capstone" },
        { slug: "invalid-role", title: "Invalid", role: "extra" },
      ],
    });
    expect(json?.recommendedGoal).toBe("final-capstone");
    expect(json?.entries.map((entry) => [entry.slug, entry.role])).toEqual([
      ["intro", "core"],
      ["bonus", "side"],
      ["final-capstone", "capstone"],
      ["invalid-role", undefined],
    ]);

    expect(parseLearnNodeMarkdown("---\nrole: capstone\n---\n# Capstone\n").role).toBe("capstone");
    expect(parseLearnNodeMarkdown("---\nrole: unknown\n---\n# Core\n").role).toBeUndefined();
    expect(resolveLearnNodeRole({})).toBe("core");
    expect(resolveLearnNodeRole({ isOverlaySplit: true })).toBe("side");
    expect(resolveLearnNodeRole({ role: "capstone", isOverlaySplit: true })).toBe("capstone");
  });

  it("unlocks reading-only stub prerequisites, preserves Twin-Rep gating, and keeps side missions non-blocking", () => {
    const node = (slug: string, extra: object = {}) => ({
      slug,
      isOverlaySplit: false,
      hasCheck: true,
      checkPassed: false,
      hintLevel: 0 as const,
      ...extra,
    });

    const dag = [
      node("reading-intro", { hasCheck: false }),
      node("after-reading", { prerequisites: ["reading-intro"] }),
      node("assisted-core", { checkPassed: true, hintLevel: 3, twinRep: twin("pending") }),
      node("after-assisted", { prerequisites: ["assisted-core"] }),
      node("side-detour", { role: "side" as const }),
      node("core-after-side-prereq", { prerequisites: ["side-detour"] }),
      node("core-under-side-parent", { parentSlug: "side-detour" }),
      node("capstone-mixed", {
        role: "capstone" as const,
        prerequisites: ["reading-intro", "side-detour"],
      }),
      node("side-after-side", { role: "side" as const, prerequisites: ["side-detour"] }),
      node("side-after-core", { role: "side" as const, prerequisites: ["after-reading"] }),
    ];

    const statuses = deriveLearnTreeStatuses(dag);
    expect(statuses.get("reading-intro")).toBe("stub");
    expect(statuses.get("after-reading")).toBe("active");
    expect(statuses.get("assisted-core")).toBe("assisted");
    expect(statuses.get("after-assisted")).toBe("locked");
    expect(statuses.get("side-detour")).toBe("active");
    expect(statuses.get("core-after-side-prereq")).toBe("active");
    expect(statuses.get("core-under-side-parent")).toBe("active");
    expect(statuses.get("capstone-mixed")).toBe("active");
    expect(statuses.get("side-after-side")).toBe("locked");
    expect(statuses.get("side-after-core")).toBe("locked");
  });
});

describe("DAG routing helpers", () => {
  it("resolves direct and transitive prerequisites while filtering side blockers from non-side nodes", () => {
    const nodes = [
      { slug: "root" },
      { slug: "side-tip", role: "side" as const, parentSlug: "root" },
      { slug: "branch-a", prerequisites: ["root", "side-tip"] },
      { slug: "branch-b", parentSlug: "root" },
      { slug: "capstone", role: "capstone" as const, prerequisites: ["branch-a", "branch-b"] },
      { slug: "side-deep", role: "side" as const, prerequisites: ["side-tip"] },
    ];
    const bySlug = new Map(nodes.map((node) => [node.slug, node]));
    const slugSet = new Set(nodes.map((node) => node.slug));

    expect(learnNodeDirectPrerequisites(nodes[2]!, bySlug)).toEqual(["root"]);
    expect(learnNodeDirectPrerequisites(nodes[2]!, slugSet)).toEqual(["root", "side-tip"]);
    expect(learnNodeDirectPrerequisites(nodes[5]!, bySlug)).toEqual(["side-tip"]);

    expect([...collectLearnTransitivePrerequisites(nodes, "capstone")].toSorted()).toEqual([
      "branch-a",
      "branch-b",
      "root",
    ]);
    expect([...collectLearnTransitivePrerequisites(nodes, "side-deep")].toSorted()).toEqual([
      "root",
      "side-tip",
    ]);
    expect([...collectLearnTransitivePrerequisites(nodes, "missing")]).toEqual([]);

    const cyclic = [
      { slug: "c1", prerequisites: ["c2"] },
      { slug: "c2", prerequisites: ["c1"] },
    ];
    expect([...collectLearnTransitivePrerequisites(cyclic, "c1")]).toEqual(["c2"]);
  });

  it("picks the recommended goal by explicit slug, capstone, deepest non-side sink, then fallback", () => {
    expect(resolveLearnRecommendedGoal([])).toBeNull();

    const withCapstone = [
      { slug: "a" },
      { slug: "cap-1", role: "capstone" as const, prerequisites: ["a"] },
      { slug: "cap-2", role: "capstone" as const, prerequisites: ["a"] },
      { slug: "side-end", role: "side" as const, prerequisites: ["cap-2"] },
    ];
    expect(resolveLearnRecommendedGoal(withCapstone, "a")).toBe("a");
    expect(resolveLearnRecommendedGoal(withCapstone, "missing")).toBe("cap-2");
    expect(resolveLearnRecommendedGoal(withCapstone)).toBe("cap-2");

    const withoutCapstone = [
      { slug: "root" },
      { slug: "left", prerequisites: ["root"] },
      { slug: "right", prerequisites: ["root"] },
      { slug: "side-on-right", role: "side" as const, prerequisites: ["right"] },
    ];
    expect(resolveLearnRecommendedGoal(withoutCapstone)).toBe("right");

    const deeperSink = [
      { slug: "root" },
      { slug: "shallow-sink", prerequisites: ["root"] },
      { slug: "mid", prerequisites: ["root"] },
      { slug: "deep-sink", prerequisites: ["mid"] },
    ];
    expect(resolveLearnRecommendedGoal(deeperSink)).toBe("deep-sink");

    const sideOnly = [
      { slug: "s1", role: "side" as const },
      { slug: "s2", role: "side" as const, prerequisites: ["s1"] },
    ];
    expect(resolveLearnRecommendedGoal(sideOnly)).toBe("s2");
  });

  it("builds deterministic topological routes for arbitrary DAGs and cycles", () => {
    const reversedDag = [
      { slug: "capstone", role: "capstone" as const, prerequisites: ["b", "a"] },
      { slug: "b", prerequisites: ["root"] },
      { slug: "a", prerequisites: ["root"] },
      { slug: "unrelated" },
      { slug: "root" },
    ];
    expect(buildLearnRouteSlugs(reversedDag, "capstone")).toEqual(["root", "b", "a", "capstone"]);
    expect(buildLearnRouteSlugs(reversedDag, "missing")).toEqual([]);

    const cyclic = [
      { slug: "c1", prerequisites: ["c2"] },
      { slug: "c2", prerequisites: ["c1"] },
    ];
    expect(buildLearnRouteSlugs(cyclic, "c1")).toEqual(["c2", "c1"]);
  });

  it("selects the next actionable slug following route, recommended goal, dependent, and role priority", () => {
    const dag = [
      { slug: "side-first", role: "side" as const, status: "active" as const },
      { slug: "root", status: "active" as const },
      { slug: "branch-a", prerequisites: ["root"], status: "locked" as const },
      { slug: "branch-b", prerequisites: ["root"], status: "locked" as const },
      {
        slug: "capstone",
        role: "capstone" as const,
        prerequisites: ["branch-a", "branch-b"],
        status: "locked" as const,
      },
    ];
    // Prefers recommended path entry over an earlier side mission.
    expect(nextLearnSlug(dag)).toBe("root");

    const afterRoot = [
      { slug: "side-first", role: "side" as const, status: "active" as const },
      { slug: "root", status: "owned" as const },
      { slug: "branch-a", prerequisites: ["root"], status: "active" as const },
      { slug: "branch-b", prerequisites: ["root"], status: "active" as const },
      {
        slug: "capstone",
        role: "capstone" as const,
        prerequisites: ["branch-a", "branch-b"],
        status: "locked" as const,
      },
    ];
    expect(nextLearnSlug(afterRoot, { routeGoal: "branch-b" })).toBe("branch-b");
    expect(nextLearnSlug(afterRoot)).toBe("branch-a");

    // Once the recommended route is done, advances to direct dependents of completedSlug (non-side before side), then remaining side nodes.
    const afterCore = [
      { slug: "side-unlinked", role: "side" as const, status: "active" as const },
      { slug: "root", status: "owned" as const },
      {
        slug: "capstone",
        role: "capstone" as const,
        prerequisites: ["root"],
        status: "owned" as const,
      },
      {
        slug: "side-after-cap",
        role: "side" as const,
        prerequisites: ["capstone"],
        status: "active" as const,
      },
      { slug: "core-after-cap", prerequisites: ["capstone"], status: "active" as const },
    ];
    expect(nextLearnSlug(afterCore, { completedSlug: "capstone" })).toBe("core-after-cap");

    const onlySideDepLeft = afterCore.map((item) =>
      item.slug === "core-after-cap" ? { ...item, status: "owned" as const } : item,
    );
    expect(nextLearnSlug(onlySideDepLeft, { completedSlug: "capstone" })).toBe("side-after-cap");

    const allOwned = onlySideDepLeft.map((item) => ({ ...item, status: "owned" as const }));
    expect(nextLearnSlug(allOwned)).toBeNull();

    // Mixed stub + checked route advances through checked exercises; pure reading courses still resolve.
    const mixedStub = [
      { slug: "intro", status: "stub" as const },
      { slug: "ex1", prerequisites: ["intro"], status: "owned" as const },
      { slug: "ex2", prerequisites: ["ex1"], status: "active" as const },
    ];
    expect(nextLearnSlug(mixedStub, { completedSlug: "ex1" })).toBe("ex2");

    const readingOnly = [
      { slug: "intro", status: "stub" as const },
      { slug: "chapter-two", prerequisites: ["intro"], status: "stub" as const },
    ];
    expect(nextLearnSlug(readingOnly)).toBe("intro");
  });

  it("lists only the prerequisites still blocking a node, never one already met", () => {
    const graph = [
      { slug: "owned-prereq", status: "owned" as const },
      { slug: "stub-prereq", status: "stub" as const },
      { slug: "assisted-prereq", status: "assisted" as const },
      { slug: "active-prereq", status: "active" as const },
      { slug: "side-prereq", role: "side" as const, status: "active" as const },
      {
        slug: "target",
        status: "locked" as const,
        prerequisites: [
          "owned-prereq",
          "stub-prereq",
          "assisted-prereq",
          "active-prereq",
          "side-prereq",
        ],
      },
      { slug: "child-of-assisted", status: "active" as const, parentSlug: "assisted-prereq" },
      { slug: "child-of-active", status: "locked" as const, parentSlug: "active-prereq" },
      {
        slug: "split",
        status: "active" as const,
        parentSlug: "active-prereq",
        isOverlaySplit: true,
      },
    ];
    const bySlug = new Map(graph.map((node) => [node.slug, node]));
    const unmet = (slug: string) =>
      unmetLearnPrerequisites(bySlug.get(slug)!, bySlug).map((node) => node.slug);

    // Explicit prerequisites need owned (or reading-only); side missions never block core.
    expect(unmet("target")).toEqual(["assisted-prereq", "active-prereq"]);
    // A parent unlocks its child on any passing status.
    expect(unmet("child-of-assisted")).toEqual([]);
    expect(unmet("child-of-active")).toEqual(["active-prereq"]);
    expect(unmet("split")).toEqual([]);
  });

  it("lists every unmet prerequisite up the DAG in learning order", () => {
    const graph = [
      { slug: "root", status: "owned" as const },
      { slug: "branch-a", prerequisites: ["root"], status: "active" as const },
      { slug: "branch-b", prerequisites: ["root"], status: "active" as const },
      { slug: "side-quest", role: "side" as const, status: "active" as const },
      { slug: "mid-a", prerequisites: ["branch-a"], status: "locked" as const },
      {
        slug: "mid-b",
        prerequisites: ["branch-b", "branch-a", "side-quest"],
        status: "locked" as const,
      },
      { slug: "elsewhere", prerequisites: ["branch-b"], status: "locked" as const },
      { slug: "target", prerequisites: ["mid-b", "mid-a"], status: "locked" as const },
    ];
    const chain = (slug: string) =>
      unmetLearnPrerequisiteChain(
        graph,
        graph.find((node) => node.slug === slug)!,
      ).map((node) => node.slug);

    expect(chain("target")).toEqual(["branch-a", "branch-b", "mid-a", "mid-b"]);
    expect(chain("mid-a")).toEqual(["branch-a"]);
  });

  it("keeps a Twin-Rep assisted ancestor in the chain of explicit-prerequisite descendants", () => {
    const graph = [
      { slug: "basics", status: "owned" as const },
      { slug: "loops", prerequisites: ["basics"], status: "assisted" as const },
      { slug: "iterators", prerequisites: ["loops"], status: "locked" as const },
      {
        slug: "capstone",
        role: "capstone" as const,
        prerequisites: ["iterators"],
        status: "locked" as const,
      },
      { slug: "loop-drill", parentSlug: "loops", status: "active" as const },
    ];
    const chain = (slug: string) =>
      unmetLearnPrerequisiteChain(
        graph,
        graph.find((node) => node.slug === slug)!,
      ).map((node) => node.slug);

    expect(chain("capstone")).toEqual(["loops", "iterators"]);
    // A parent unlocks its child on any passing status, so nothing blocks the drill.
    expect(chain("loop-drill")).toEqual([]);
  });

  it("returns nothing for open nodes, split children, and side-only blockers", () => {
    const graph = [
      { slug: "owned", status: "owned" as const },
      { slug: "active", prerequisites: ["owned"], status: "active" as const },
      { slug: "gate", prerequisites: ["active"], status: "locked" as const },
      { slug: "split", parentSlug: "gate", isOverlaySplit: true, status: "active" as const },
      { slug: "side-gate", role: "side" as const, status: "active" as const },
      { slug: "core-after-side", prerequisites: ["side-gate"], status: "active" as const },
      {
        slug: "capstone",
        role: "capstone" as const,
        prerequisites: ["side-gate", "owned"],
        status: "active" as const,
      },
    ];
    const chain = (slug: string) =>
      unmetLearnPrerequisiteChain(
        graph,
        graph.find((node) => node.slug === slug)!,
      ).map((node) => node.slug);

    expect({
      owned: chain("owned"),
      active: chain("active"),
      split: chain("split"),
      coreAfterSide: chain("core-after-side"),
      capstone: chain("capstone"),
    }).toEqual({ owned: [], active: [], split: [], coreAfterSide: [], capstone: [] });
  });

  it("terminates on prerequisite cycles and never lists the target itself", () => {
    const graph = [
      { slug: "a", prerequisites: ["c"], status: "locked" as const },
      { slug: "b", prerequisites: ["a", "b"], status: "locked" as const },
      { slug: "c", prerequisites: ["b"], status: "locked" as const },
    ];
    const chain = (slug: string) =>
      unmetLearnPrerequisiteChain(
        graph,
        graph.find((node) => node.slug === slug)!,
      )
        .map((node) => node.slug)
        .toSorted();

    expect(chain("a")).toEqual(["b", "c"]);
    expect(chain("b")).toEqual(["a", "c"]);
  });
});
