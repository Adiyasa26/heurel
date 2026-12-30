import { describe, expect, it } from "@effect/vitest";
import {
  LearnDataFigureSpec,
  type LearnPatchRecord,
  type LearnTwinRep,
} from "@heurel/contracts/learn";
import * as Schema from "effect/Schema";

import {
  buildLearnHintLadder,
  buildLearnRouteSlugs,
  collectLearnTransitivePrerequisites,
  deriveLearnCourseId,
  deriveLearnCue,
  deriveLearnNodeStatus,
  deriveLearnSheet,
  deriveLearnTreeStatuses,
  hasActionableLearnSteps,
  hasSubstantiveLearnBody,
  isLearnNodeDone,
  isMeaningfulLearnText,
  LEARN_TREE_QUOTAS,
  learnContinueSlug,
  learnNodeDirectPrerequisites,
  measureLearnTreeShape,
  normalizeLearnNodeKind,
  normalizeLearnTarget,
  parseLearnNodeMarkdown,
  parseLearnTreeJson,
  parseLearningTreeMarkdown,
  projectLearnNodeMaterial,
  readLearnTreeText,
  readVisualPrimitives,
  resolveLearnNodeHandsOn,
  resolveLearnNodeKind,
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

  it("says where tree.json is broken instead of leaving lessons out", () => {
    expect(
      readLearnTreeText('\uFEFF{"nodes":[{"slug":"a","id":" x ","children":[{"slug":"b"}]}]}'),
    ).toMatchObject({ tree: { entries: [{ slug: "a", id: "x" }, { slug: "b" }] } });
    const problem = (text: string) => {
      const read = readLearnTreeText(text);
      return "problem" in read ? read.problem : undefined;
    };
    expect(problem('{\n  "nodes": [{ "slug": "a" }\n')).toContain("line 3");
    expect(problem("[]")).toBe('It has no "nodes" list.');
    expect(
      problem(
        '{"nodes":[{"slug":"a","children":[{"slug":"01-B"},{"slug":"a"}]},7,{"slug":"c","children":{}}]}',
      ),
    ).toBe(
      'nodes[0].children[0] has no lowercase kebab-case "slug" of at most 64 characters. ' +
        'nodes[0].children[1] repeats the slug "a" of nodes[0]. nodes[1] is not a node object. ' +
        "nodes[2].children is not a list.",
    );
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

  it("reads clusters and node kinds, clusters, and icons from tree.json, dropping invalid ones", () => {
    const json = parseLearnTreeJson({
      id: "rust",
      clusters: [
        { id: "ownership", title: "Ownership", color: "amber", icon: "layers" },
        { id: "ownership", title: "Duplicate", color: "blue" },
        { id: "traits", title: "Traits", color: "violet", description: "Shared behavior." },
        { id: "bad-color", title: "Bad", color: "pink" },
        { id: "01-bad", title: "Bad", color: "blue" },
        { id: "no-title", color: "blue" },
        "not-an-object",
      ],
      nodes: [
        { slug: "ownership-map", kind: "hub", cluster: "ownership", icon: "compass" },
        { slug: "moves", kind: "lesson", cluster: "Ownership", icon: "rocket" },
        { slug: "borrow-quiz", kind: "exam", cluster: "ownership", icon: "help" },
      ],
    });
    expect(json?.clusters).toEqual([
      { id: "ownership", title: "Ownership", color: "amber", icon: "layers" },
      { id: "traits", title: "Traits", color: "violet", description: "Shared behavior." },
    ]);
    expect(json?.entries).toEqual([
      {
        slug: "ownership-map",
        title: "ownership-map",
        kind: "hub",
        cluster: "ownership",
        icon: "compass",
      },
      { slug: "moves", title: "moves", kind: "lesson" },
      { slug: "borrow-quiz", title: "borrow-quiz", cluster: "ownership", icon: "help" },
    ]);
    expect(parseLearnTreeJson({ nodes: [], clusters: [{ id: "x", color: "red" }] })).toEqual({
      courseId: undefined,
      title: undefined,
      entries: [],
    });
  });

  it("keeps a lesson's first three distinct buildsOn codes and reports what it dropped", () => {
    const many = Array.from({ length: 500 }, (_, index) => index.toString(16).padStart(8, "0"));
    const tree = parseLearnTreeJson({
      nodes: [
        { slug: "kept", buildsOn: ["9c41e07b", "0000abcd"] },
        { slug: "not-a-list", buildsOn: "9c41e07b" },
        {
          slug: "mixed",
          buildsOn: ["9c41e07b", "9C41E07B", "9c41e07b", 7, "short", "0000abcd", null],
        },
        { slug: "too-many", buildsOn: many },
        { slug: "empty", buildsOn: [] },
        { slug: "plain" },
      ],
    });
    expect(tree?.entries.map(({ slug, buildsOn }) => ({ slug, buildsOn }))).toEqual([
      { slug: "kept", buildsOn: ["9c41e07b", "0000abcd"] },
      { slug: "not-a-list", buildsOn: undefined },
      { slug: "mixed", buildsOn: ["9c41e07b", "0000abcd"] },
      { slug: "too-many", buildsOn: ["00000000", "00000001", "00000002"] },
      { slug: "empty", buildsOn: undefined },
      { slug: "plain", buildsOn: undefined },
    ]);
    expect(tree?.buildsOnIssues).toEqual([
      expect.objectContaining({ code: "malformed_builds_on", nodeSlug: "not-a-list" }),
      expect.objectContaining({ code: "malformed_builds_on", nodeSlug: "mixed" }),
      expect.objectContaining({ code: "too_many_builds_on", nodeSlug: "too-many" }),
    ]);
    expect(tree?.buildsOnIssues?.[1]?.message).toContain("4 buildsOn value(s)");
    expect(tree?.buildsOnIssues?.[2]?.message).toContain("the last 497 were left out");
    expect(tree?.buildsOnIssues?.[2]?.message).toContain("course/tree.json");
    expect(parseLearnTreeJson({ nodes: [{ slug: "a" }] })).not.toHaveProperty("buildsOnIssues");
  });
});

describe("constellation frontmatter", () => {
  it("reads clusters from LEARNING_TREE.md and analogies from node frontmatter", () => {
    const tree = parseLearningTreeMarkdown(
      [
        "---",
        "title: TS",
        "clusters:",
        "  - id: narrowing",
        "    title: Narrowing",
        "    color: blue",
        "  - id: bad",
        "    title: Bad",
        "    color: pink",
        "---",
        "# TS",
      ].join("\n"),
    );
    expect(tree?.clusters).toEqual([{ id: "narrowing", title: "Narrowing", color: "blue" }]);

    const node = parseLearnNodeMarkdown(
      [
        "---",
        "analogies:",
        "  python: Like isinstance before len.",
        "  excel: Like IF(ISNUMBER(A1)).",
        "---",
        "# Narrowing",
      ].join("\n"),
    );
    expect(node.analogies).toEqual({
      python: "Like isinstance before len.",
      excel: "Like IF(ISNUMBER(A1)).",
    });
    expect(parseLearnNodeMarkdown("---\nanalogies: {}\n---\n# Empty\n").analogies).toBeUndefined();
    expect(
      parseLearnNodeMarkdown("---\nanalogies:\n  cobol: nope\n---\n# Unknown\n").analogies,
    ).toBeUndefined();
  });

  it("reads mastery frontmatter, skipping invalid wagers and visual primitives", () => {
    const node = parseLearnNodeMarkdown(
      [
        "---",
        "verificationTier: tier2-causal-model",
        "parentQuestion: How does the CLI read its config?",
        "wholeTaskVersion: Parse one flag end to end",
        "wager:",
        "  id: w1",
        "  prompt: What prints?",
        "  options: [{ id: a, label: '1' }, { id: b, label: '2' }]",
        "  correctOptionId: b",
        "  explanation: The loop runs twice.",
        "  verificationTier: tier2-causal-model",
        "visualPrimitives:",
        "  - kind: execution-timeline",
        "    id: loop",
        "    title: Loop",
        "    steps: [{ id: s1, label: Start, caption: i is 0 }]",
        "  - kind: execution-timeline",
        "    id: broken",
        "    title: Broken",
        "    steps: []",
        "---",
        "# Loops",
      ].join("\n"),
    );
    expect(node.verificationTier).toBe("tier2-causal-model");
    expect(node.parentQuestion).toBe("How does the CLI read its config?");
    expect(node.wholeTaskVersion).toBe("Parse one flag end to end");
    expect(node.wager?.correctOptionId).toBe("b");
    expect(node.visualPrimitives?.map((primitive) => primitive.id)).toEqual(["loop"]);

    const invalid = parseLearnNodeMarkdown(
      "---\nverificationTier: gold\nwager:\n  id: w1\n---\n# Plain\n",
    );
    expect(invalid.verificationTier).toBeUndefined();
    expect(invalid.wager).toBeUndefined();
    expect(invalid.visualPrimitives).toBeUndefined();
  });
});

describe("parseLearnNodeMarkdown", () => {
  it("reads a file check and drops one that does not decode", () => {
    const fileCheck = (lines: ReadonlyArray<string>) =>
      parseLearnNodeMarkdown(["---", "fileCheck:", ...lines, "---", "# Totals"].join("\n"))
        .fileCheck;
    expect(
      fileCheck([
        "  path: exercises/orders.xlsx",
        "  assertions:",
        "    - { kind: xlsx-cell, cell: $C$5, formulaContains: 'SUM(', valueEquals: 29 }",
        "    - { kind: docx-heading, level: 2, textContains: Revenue }",
      ]),
    ).toEqual({
      path: "exercises/orders.xlsx",
      assertions: [
        { kind: "xlsx-cell", cell: "$C$5", formulaContains: "SUM(", valueEquals: 29 },
        { kind: "docx-heading", level: 2, textContains: "Revenue" },
      ],
    });
    expect(fileCheck(["  path: orders.xlsx", "  assertions: []"])).toBeUndefined();
    expect(
      fileCheck(["  path: orders.xlsx", "  assertions: [{ kind: xlsx-cell, cell: C0 }]"]),
    ).toBeUndefined();
    expect(parseLearnNodeMarkdown("# No check").fileCheck).toBeUndefined();
  });

  it("reads visualCheck predicates and rubric, including on twinRep, and drops malformed ones", () => {
    const visualCheck = (lines: ReadonlyArray<string>) =>
      parseLearnNodeMarkdown(["---", "visualCheck:", ...lines, "---", "# Bevel"].join("\n"))
        .visualCheck;
    expect(
      visualCheck([
        "  rubric: Confirm 3 bevel segments with Clamp Overlap checked.",
        "  predicates:",
        '    - { kind: element, role: checkbox, nameContains: "Clamp Overlap", state: checked }',
        '    - { kind: value, nameContains: Segments, equals: "3" }',
        "    - { kind: title, contains: Blender }",
      ]),
    ).toEqual({
      rubric: "Confirm 3 bevel segments with Clamp Overlap checked.",
      predicates: [
        { kind: "element", role: "checkbox", nameContains: "Clamp Overlap", state: "checked" },
        { kind: "value", nameContains: "Segments", equals: "3" },
        { kind: "title", contains: "Blender" },
      ],
    });
    expect(visualCheck(["  predicates: []", "  rubric: Canvas only."])).toEqual({
      predicates: [],
      rubric: "Canvas only.",
    });
    expect(
      visualCheck(["  predicates: [{ kind: value, nameContains: Segments }]"]),
    ).toBeUndefined();
    expect(parseLearnNodeMarkdown("# No visual check").visualCheck).toBeUndefined();

    const withTwin = parseLearnNodeMarkdown(
      [
        "---",
        "twinRep:",
        "  prompt: Redo with 4 segments.",
        "  visualCheck:",
        '    predicates: [{ kind: value, nameContains: Segments, equals: "4" }]',
        "---",
        "# Bevel",
      ].join("\n"),
    );
    expect(withTwin.twinRep?.visualCheck).toEqual({
      predicates: [{ kind: "value", nameContains: "Segments", equals: "4" }],
    });
  });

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

  it("parses a structured target and version-resilient step metadata", () => {
    const node = parseLearnNodeMarkdown(
      [
        "---",
        "target: { surface: desktop-app, appId: blender, versionRange: '>=4.0 <4.2' }",
        "steps:",
        "  - title: Add a Bevel modifier",
        "    intent: Round the cube's edges so they catch light.",
        "    shortcuts: Ctrl+B",
        "    command: Add Modifier > Bevel",
        "    locate: { labels: [Add Modifier, Bevel], roles: [button], region: properties panel }",
        "    versionRange: '>=4.2'",
        "  - title: Shade smooth",
        "    shortcuts: { win: Ctrl+Alt+S, mac: Cmd+Opt+S, bogus: X }",
        "    locate: { roles: [button] }",
        "---",
        "# Bevel",
      ].join("\n"),
    );
    expect(node.target).toEqual({
      surface: "desktop-app",
      appId: "blender",
      versionRange: ">=4.0 <4.2",
    });
    expect(node.steps).toEqual([
      {
        id: "step-1",
        title: "Add a Bevel modifier",
        done: false,
        intent: "Round the cube's edges so they catch light.",
        shortcuts: { default: "Ctrl+B" },
        command: "Add Modifier > Bevel",
        locate: {
          labels: ["Add Modifier", "Bevel"],
          roles: ["button"],
          region: "properties panel",
        },
        versionRange: ">=4.2",
      },
      {
        id: "step-2",
        title: "Shade smooth",
        done: false,
        shortcuts: { win: "Ctrl+Alt+S", mac: "Cmd+Opt+S" },
      },
    ]);
    const tree = parseLearnTreeJson({
      target: { surface: "concept", tier0: true },
      nodes: [{ slug: "slope", target: { surface: "bogus" } }],
    });
    expect(tree?.target).toEqual({ surface: "concept", tier0: true });
    expect(tree?.entries[0]?.target).toBeUndefined();
    const markdownTree = parseLearningTreeMarkdown(
      ["---", "target: { surface: code, appId: vscode }", "---", "- slope: Slope"].join("\n"),
    );
    expect(markdownTree.target).toEqual({ surface: "code", appId: "vscode" });
  });

  it("normalizes a course target from an authored target or a legacy targetApp", () => {
    expect(normalizeLearnTarget({ target: { surface: "desktop-app", appId: "blender" } })).toEqual({
      surface: "desktop-app",
      appId: "blender",
      displayName: "Blender",
    });
    expect(
      normalizeLearnTarget({ target: { surface: "desktop-app", displayName: "GeoGebra Classic" } }),
    ).toEqual({ surface: "desktop-app", appId: "geogebra", displayName: "GeoGebra Classic" });
    expect(normalizeLearnTarget({ targetApp: "Blender 4.3" })).toEqual({
      surface: "desktop-app",
      appId: "blender",
      displayName: "Blender 4.3",
    });
    expect(normalizeLearnTarget({ targetApp: "Microsoft Excel" })).toMatchObject({
      appId: "excel",
    });
    expect(normalizeLearnTarget({ targetApp: "VS Code" })).toMatchObject({
      surface: "code",
      appId: "vscode",
    });
    expect(normalizeLearnTarget({ targetApp: "Bash terminal" })).toEqual({
      surface: "code",
      displayName: "Bash terminal",
    });
    expect(normalizeLearnTarget({ targetApp: "My tool", verifierKind: "shell" })).toEqual({
      surface: "code",
      displayName: "My tool",
    });
    expect(normalizeLearnTarget({ targetApp: "Acme web dashboard" })).toEqual({
      surface: "web-app",
      displayName: "Acme web dashboard",
    });
    expect(normalizeLearnTarget({ targetApp: "Acme Modeler" })).toEqual({
      surface: "desktop-app",
      displayName: "Acme Modeler",
    });
    expect(normalizeLearnTarget({ handsOn: false })).toEqual({ surface: "concept" });
    expect(normalizeLearnTarget({})).toBeUndefined();
  });

  it("reads landmark, summary, and companionOf, keeping legacy kinds as written", () => {
    expect(
      parseLearnNodeMarkdown(
        [
          "---",
          "kind: hands-on",
          "landmark: true",
          "summary: Make the compiler stop the move.",
          "companionOf: moves",
          "---",
          "# Fix a move",
        ].join("\n"),
      ),
    ).toMatchObject({
      kind: "hands-on",
      landmark: true,
      summary: "Make the compiler stop the move.",
      companionOf: "moves",
    });
    const loose = parseLearnNodeMarkdown(
      ["---", "kind: playbook", "landmark: yes", "companionOf: Not A Slug", "---", "# P"].join(
        "\n",
      ),
    );
    expect(loose.kind).toBe("playbook");
    expect(loose).not.toHaveProperty("landmark");
    expect(loose).not.toHaveProperty("companionOf");
    expect(
      parseLearnTreeJson({
        nodes: [
          { slug: "moves", kind: "article", landmark: true },
          { slug: "fix-move", kind: "hands-on", companionOf: "moves" },
          { slug: "self", companionOf: "self" },
        ],
      })?.entries,
    ).toEqual([
      { slug: "moves", title: "moves", kind: "article", landmark: true },
      { slug: "fix-move", title: "fix-move", kind: "hands-on", companionOf: "moves" },
      { slug: "self", title: "self" },
    ]);
  });

  it("parses kind, cluster, and icon, and tells an authored sheet from a derived one", () => {
    const authored = parseLearnNodeMarkdown(
      [
        "---",
        "kind: hub",
        "cluster: ownership",
        "icon: compass",
        "sheet: Own it, borrow it, or clone it.",
        "---",
        "# Ownership map",
        "",
        "- Moves transfer ownership.",
      ].join("\n"),
    );
    expect(authored).toMatchObject({
      kind: "hub",
      cluster: "ownership",
      icon: "compass",
      sheet: "Own it, borrow it, or clone it.",
      hasExplicitSheet: true,
    });

    const derived = parseLearnNodeMarkdown(
      ["---", "kind: tour", "cluster: Not A Slug", "icon: rocket", "---", "- Moves move."].join(
        "\n",
      ),
    );
    expect(derived.hasExplicitSheet).toBe(false);
    expect(derived.sheet).toBe("- Moves move.");
    expect(derived).not.toHaveProperty("kind");
    expect(derived).not.toHaveProperty("cluster");
    expect(derived).not.toHaveProperty("icon");
    expect(parseLearnNodeMarkdown("Body.", { sheet: "From sheet.md" }).hasExplicitSheet).toBe(true);
    expect(parseLearnNodeMarkdown("Body.", { sheet: "   " }).hasExplicitSheet).toBe(false);
  });

  it("normalizes quiz frontmatter and skips malformed questions", () => {
    const node = parseLearnNodeMarkdown(
      [
        "---",
        "kind: quiz",
        "quiz:",
        "  passThreshold: 80",
        "  questions:",
        "    - id: moved",
        "      type: single-choice",
        "      prompt: What happens to `a` after `let b = a;` for a String?",
        "      options: [It is copied, It is moved, It is borrowed]",
        "      answer: 1",
        "      explanation: String is not Copy, so the binding moves.",
        "      misconceptionTag: move-is-copy",
        "    - kind: multi-choice",
        "      prompt: Which types are Copy?",
        "      options: [i32, String, bool]",
        "      answers: [0, 2, 2]",
        "      explanation: Scalars are Copy; heap-owning types are not.",
        "    - prompt: Why does the borrow checker reject two &mut borrows?",
        "      sampleAnswer: Aliased mutation could race.",
        "      explanation: One writer or many readers.",
        "    - id: moved",
        "      prompt: Inferred single choice?",
        "      options: [yes, no]",
        "      correctIndices: [0]",
        "      explanation: Options with one answer infer single-choice.",
        "    - prompt: Out of range",
        "      kind: single-choice",
        "      options: [a, b]",
        "      correctIndices: [2]",
        "      explanation: Dropped.",
        "    - prompt: Too few options",
        "      kind: single-choice",
        "      options: [a]",
        "      answer: 0",
        "      explanation: Dropped.",
        "    - prompt: Two answers on single choice",
        "      kind: single-choice",
        "      options: [a, b]",
        "      correctIndices: [0, 1]",
        "      explanation: Dropped.",
        "    - prompt: Fractional index",
        "      kind: multi-choice",
        "      options: [a, b]",
        "      correctIndices: [0.5]",
        "      explanation: Dropped.",
        "    - prompt: No explanation",
        "      kind: short-answer",
        "    - not-an-object",
        "---",
        "# Ownership quiz",
      ].join("\n"),
    );
    expect(node.kind).toBe("quiz");
    expect(node.quiz).toEqual({
      passThreshold: 0.8,
      questions: [
        {
          id: "moved",
          kind: "single-choice",
          prompt: "What happens to `a` after `let b = a;` for a String?",
          options: ["It is copied", "It is moved", "It is borrowed"],
          correctIndices: [1],
          explanation: "String is not Copy, so the binding moves.",
          misconceptionTag: "move-is-copy",
        },
        {
          id: "q2",
          kind: "multi-choice",
          prompt: "Which types are Copy?",
          options: ["i32", "String", "bool"],
          correctIndices: [0, 2],
          explanation: "Scalars are Copy; heap-owning types are not.",
        },
        {
          id: "q3",
          kind: "short-answer",
          prompt: "Why does the borrow checker reject two &mut borrows?",
          sampleAnswer: "Aliased mutation could race.",
          explanation: "One writer or many readers.",
        },
        {
          id: "moved-4",
          kind: "single-choice",
          prompt: "Inferred single choice?",
          options: ["yes", "no"],
          correctIndices: [0],
          explanation: "Options with one answer infer single-choice.",
        },
      ],
    });

    const quizOf = (passThreshold: unknown) =>
      parseLearnNodeMarkdown(
        [
          "---",
          "quiz:",
          `  passThreshold: ${JSON.stringify(passThreshold)}`,
          "  questions:",
          "    - prompt: Q",
          "      explanation: E",
          "---",
        ].join("\n"),
      ).quiz;
    expect(quizOf(0.75)?.passThreshold).toBe(0.75);
    expect(quizOf(100)?.passThreshold).toBe(1);
    for (const value of [0, 0.05, 7, 120, "80%"]) {
      expect(quizOf(value), String(value)).toEqual({
        questions: [{ id: "q1", kind: "short-answer", prompt: "Q", explanation: "E" }],
      });
    }
    expect(parseLearnNodeMarkdown("---\nquiz:\n  questions: []\n---\n").quiz).toBeUndefined();
    expect(parseLearnNodeMarkdown("---\nquiz: yes\n---\n").quiz).toBeUndefined();
    expect(parseLearnNodeMarkdown("No frontmatter.")).not.toHaveProperty("quiz");
  });
});

describe("resolveLearnNodeKind", () => {
  it("prefers the sent kind, else derives one from the role", () => {
    expect(resolveLearnNodeKind({ kind: "quiz", role: "capstone" })).toBe("quiz");
    expect(resolveLearnNodeKind({ role: "capstone" })).toBe("hands-on");
    expect(resolveLearnNodeKind({ role: "side" })).toBe("article");
    expect(resolveLearnNodeKind({})).toBe("article");
    expect(resolveLearnNodeKind({ handsOn: true, hasQuiz: true })).toBe("hands-on");
    expect(resolveLearnNodeKind({ hasQuiz: true })).toBe("quiz");
    expect(resolveLearnNodeKind({ kind: "article", handsOn: true })).toBe("article");
  });
});

describe("normalizeLearnNodeKind", () => {
  const plain = { hasPractice: false, hasQuiz: false };

  it("reads each legacy kind as a canonical kind with the role or landmark it implied", () => {
    expect(normalizeLearnNodeKind({ ...plain, kind: "hub" })).toEqual({
      kind: "article",
      role: undefined,
      landmark: true,
    });
    expect(normalizeLearnNodeKind({ ...plain, kind: "lesson" }).kind).toBe("article");
    expect(normalizeLearnNodeKind({ ...plain, kind: "playbook" })).toMatchObject({
      kind: "article",
      role: "side",
    });
    expect(normalizeLearnNodeKind({ ...plain, kind: "hands-on" }).kind).toBe("hands-on");
    expect(normalizeLearnNodeKind({ ...plain, kind: "capstone" })).toMatchObject({
      kind: "hands-on",
      role: "capstone",
    });
    expect(
      normalizeLearnNodeKind({ ...plain, kind: "hub", role: "side", landmark: false }),
    ).toEqual({ kind: "article", role: "side", landmark: false });
  });

  it("keeps an older lesson's exercise or quiz by typing it from its content", () => {
    expect(normalizeLearnNodeKind({ kind: "lesson", hasPractice: true, hasQuiz: false }).kind).toBe(
      "hands-on",
    );
    expect(normalizeLearnNodeKind({ kind: "hub", hasPractice: false, hasQuiz: true }).kind).toBe(
      "quiz",
    );
    expect(normalizeLearnNodeKind({ hasPractice: true, hasQuiz: true }).kind).toBe("hands-on");
    expect(normalizeLearnNodeKind({ ...plain, role: "capstone" }).kind).toBe("hands-on");
    expect(normalizeLearnNodeKind(plain).kind).toBe("article");
  });

  it("trusts a canonical kind over the node's content", () => {
    expect(normalizeLearnNodeKind({ kind: "article", hasPractice: true, hasQuiz: true }).kind).toBe(
      "article",
    );
    expect(
      normalizeLearnNodeKind({ ...plain, kind: "hands-on", role: "capstone", landmark: true }),
    ).toEqual({ kind: "hands-on", role: "capstone", landmark: true });
  });
});

describe("measureLearnTreeShape", () => {
  const node = (slug: string, ...prerequisites: string[]) => ({ slug, prerequisites });

  it("measures depth, fan-outs, merges, and the longest single-file run", () => {
    expect(
      measureLearnTreeShape([
        node("a"),
        node("b", "a"),
        node("c", "a"),
        node("d", "b", "c"),
        node("e", "d"),
        node("f", "e"),
        node("g", "f"),
      ]),
    ).toEqual({ nodeCount: 7, depth: 6, fanOuts: 1, merges: 1, longestChain: 4 });
  });

  it("ignores unknown prerequisites and survives a cycle", () => {
    expect(measureLearnTreeShape([node("a", "ghost"), node("b", "a")])).toMatchObject({
      depth: 2,
      merges: 0,
      longestChain: 2,
    });
    expect(measureLearnTreeShape([node("a", "b"), node("b", "a")]).depth).toBe(2);
    expect(measureLearnTreeShape([])).toMatchObject({ nodeCount: 0, depth: 0 });
  });

  it("asks a standard course for a deep, branching tree with short runs", () => {
    expect(LEARN_TREE_QUOTAS.standard).toEqual({
      minNodes: 18,
      maxNodes: 32,
      minDepth: 7,
      minFanOuts: 4,
      minMerges: 3,
      maxChain: 3,
    });
  });
});

describe("handsOn parsing and resolution", () => {
  it("parses boolean handsOn from tree.json, LEARNING_TREE.md, and material.md while ignoring non-booleans", () => {
    const json = parseLearnTreeJson({
      id: "linear-algebra",
      handsOn: false,
      nodes: [
        { slug: "vectors-hub", kind: "hub", handsOn: true },
        { slug: "dot-product", kind: "lesson", handsOn: false },
        { slug: "bad-flag", kind: "lesson", handsOn: "true" },
      ],
    });
    expect(json?.handsOn).toBe(false);
    expect(json?.entries).toEqual([
      { slug: "vectors-hub", title: "vectors-hub", kind: "hub", handsOn: true },
      { slug: "dot-product", title: "dot-product", kind: "lesson", handsOn: false },
      { slug: "bad-flag", title: "bad-flag", kind: "lesson" },
    ]);
    expect(parseLearnTreeJson({ nodes: [], handsOn: "false" })).not.toHaveProperty("handsOn");

    const mdFalse = parseLearningTreeMarkdown("---\nhandsOn: false\n---\n# Linear Algebra\n- a: A");
    expect(mdFalse.handsOn).toBe(false);
    const mdTrue = parseLearningTreeMarkdown("---\nhandsOn: true\n---\n# Linear Algebra\n- a: A");
    expect(mdTrue.handsOn).toBe(true);
    const mdInvalid = parseLearningTreeMarkdown(
      '---\nhandsOn: "false"\n---\n# Linear Algebra\n- a: A',
    );
    expect(mdInvalid).not.toHaveProperty("handsOn");

    expect(parseLearnNodeMarkdown("---\nhandsOn: true\n---\n# Node").handsOn).toBe(true);
    expect(parseLearnNodeMarkdown("---\nhandsOn: false\n---\n# Node").handsOn).toBe(false);
    expect(parseLearnNodeMarkdown("---\nhandsOn: yes\n---\n# Node")).not.toHaveProperty("handsOn");
    expect(parseLearnNodeMarkdown("# Plain")).not.toHaveProperty("handsOn");
  });

  it("applies exact precedence rules in resolveLearnNodeHandsOn", () => {
    // 1. Explicit per-node flag always wins.
    expect(resolveLearnNodeHandsOn({ nodeHandsOn: true, courseHandsOn: false, kind: "quiz" })).toBe(
      true,
    );
    expect(
      resolveLearnNodeHandsOn({
        nodeHandsOn: false,
        courseHandsOn: true,
        kind: "hands-on",
        hasExercise: true,
        hasCommandCheck: true,
        verifierKind: "shell",
      }),
    ).toBe(false);

    // 2. Course-level opt-out disables hands-on unless a node opts in.
    expect(
      resolveLearnNodeHandsOn({
        courseHandsOn: false,
        kind: "hands-on",
        hasExercise: true,
        hasCommandCheck: true,
        verifierKind: "shell",
      }),
    ).toBe(false);
    expect(resolveLearnNodeHandsOn({ courseHandsOn: false, kind: "hands-on" })).toBe(false);

    // 3. Quizzes happen inline.
    expect(
      resolveLearnNodeHandsOn({
        courseHandsOn: true,
        kind: "quiz",
        hasExercise: true,
        hasCommandCheck: true,
        verifierKind: "hybrid",
      }),
    ).toBe(false);

    // 4. Hands-on nodes are hands-on by default.
    expect(resolveLearnNodeHandsOn({ kind: "hands-on" })).toBe(true);

    // 5. Exercises, command checks, and verifiers make a node hands-on.
    expect(resolveLearnNodeHandsOn({ kind: "article", hasExercise: true })).toBe(true);
    expect(resolveLearnNodeHandsOn({ kind: "article", hasCommandCheck: true })).toBe(true);
    for (const verifierKind of ["shell", "file", "visual-uia", "hybrid"] as const) {
      expect(resolveLearnNodeHandsOn({ kind: "article", verifierKind }), verifierKind).toBe(true);
    }

    // 6. Reading articles and bare nodes default to false; actionable steps only promote non-articles.
    expect(resolveLearnNodeHandsOn({ kind: "article" })).toBe(false);
    expect(resolveLearnNodeHandsOn({ courseHandsOn: true, kind: "article" })).toBe(false);
    expect(resolveLearnNodeHandsOn({ kind: "article", hasSteps: true })).toBe(false);
    expect(resolveLearnNodeHandsOn({ hasSteps: true })).toBe(true);
    expect(resolveLearnNodeHandsOn({ courseHandsOn: false, hasSteps: true })).toBe(false);
    expect(resolveLearnNodeHandsOn({})).toBe(false);
  });

  it("distinguishes meaningful text, actionable steps, and substantive bodies from placeholder stubs", () => {
    expect(isMeaningfulLearnText("Draw a 1440px desktop frame")).toBe(true);
    expect(isMeaningfulLearnText("Ship it")).toBe(true);
    for (const stub of [undefined, "", "   ", "...", "TODO", "TBD", "Coming soon...", "Step 1"]) {
      expect(isMeaningfulLearnText(stub), String(stub)).toBe(false);
    }

    expect(
      hasActionableLearnSteps([{ id: "s1", title: "Press F to draw a frame", done: false }]),
    ).toBe(true);
    expect(
      hasActionableLearnSteps([
        { id: "s1", title: "Step 1", detail: "Select the card and press Shift+A", done: false },
      ]),
    ).toBe(true);
    expect(hasActionableLearnSteps([{ id: "s1", title: "TODO", done: false }])).toBe(false);
    expect(hasActionableLearnSteps([{ id: "s1", title: "Step 1", done: false }])).toBe(false);

    expect(hasSubstantiveLearnBody("# Written\n")).toBe(true);
    expect(hasSubstantiveLearnBody("# Intro\n\nEvery value has one owner.\n")).toBe(true);
    expect(hasSubstantiveLearnBody("<!-- planned -->\n")).toBe(false);
    expect(hasSubstantiveLearnBody("# Intro\n\nTODO\n")).toBe(false);
    expect(hasSubstantiveLearnBody("# TODO\n")).toBe(false);
    expect(hasSubstantiveLearnBody("Coming soon...\n")).toBe(false);
  });

  it("records frontmatter, spec, and dropped quiz diagnostics without crashing reads", () => {
    const brokenYaml = parseLearnNodeMarkdown("---\ntitle: [unclosed\n---\n# Body\n");
    expect(brokenYaml.frontmatterError).toBeDefined();
    expect(brokenYaml.material).toBe("# Body\n");

    const brokenSpecs = parseLearnNodeMarkdown(
      [
        "---",
        "fileCheck:",
        "  path: exercises/budget.xlsx",
        "  assertions: [{ kind: xlsx-cell, cell: C0 }]",
        "wager:",
        "  id: w1",
        "quiz:",
        "  passThreshold: 0.8",
        "  questions:",
        "    - id: q1",
        "      prompt: Valid?",
        "      options: [A, B]",
        "      correctIndices: [0]",
        "      explanation: A is right.",
        "    - id: q2",
        "      prompt: Missing options",
        "      kind: single-choice",
        "      options: [Only one]",
        "      correctIndices: [0]",
        "      explanation: Dropped.",
        "visualPrimitives:",
        "  - { kind: execution-timeline, id: empty, title: Empty, steps: [] }",
        "---",
        "# Broken specs",
      ].join("\n"),
    );
    expect(brokenSpecs.fileCheck).toBeUndefined();
    expect(brokenSpecs.wager).toBeUndefined();
    expect(brokenSpecs.quiz?.questions).toHaveLength(1);
    expect(brokenSpecs.droppedQuizQuestionIndices).toEqual([2]);
    expect(brokenSpecs.specIssues?.map((issue) => issue.code)).toEqual([
      "invalid_file_check",
      "invalid_wager",
    ]);
    expect(brokenSpecs.specWarnings?.map((issue) => issue.code)).toEqual([
      "invalid_visual_primitive",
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
  const twin = (
    status: LearnTwinRep["status"],
    checkSpec?: LearnTwinRep["checkSpec"],
    extra: Pick<LearnTwinRep, "assistedPassAt" | "startedAt"> = {},
  ) =>
    ({
      id: "twin",
      nodeSlug: "a",
      conceptTag: "a",
      prompt: "again",
      status,
      createdAt: "2026-11-28T00:00:00.000Z",
      ...(checkSpec === undefined ? {} : { checkSpec }),
      ...extra,
    }) satisfies LearnTwinRep;
  const REP_1_AT = "2026-11-28T00:01:00.000Z";
  const START_AT = "2026-11-28T00:02:00.000Z";
  const AFTER_START = "2026-11-28T00:03:00.000Z";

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

  it("keeps Rep 1's assisted pass through a failed Rep 2 and owns only a passed twin rep", () => {
    const base = { hasCheck: true, checkPassed: false, hintLevel: 3, locked: false } as const;
    const rep1 = twin("pending", undefined, { assistedPassAt: REP_1_AT });
    expect(deriveLearnNodeStatus({ ...base, twinRep: rep1 })).toBe("assisted");
    expect(deriveLearnNodeStatus({ ...base, checkPassed: true, twinRep: rep1 })).toBe("assisted");
    expect(
      deriveLearnNodeStatus({
        ...base,
        checkPassed: true,
        twinRep: twin("pending", undefined, { assistedPassAt: REP_1_AT, startedAt: START_AT }),
      }),
    ).toBe("assisted");
    expect(deriveLearnNodeStatus({ ...base, checkPassed: true, twinRep: twin("passed") })).toBe(
      "owned",
    );
    // Help below the fragment rung never involves a twin rep.
    expect(deriveLearnNodeStatus({ ...base, hintLevel: 2, checkPassed: true })).toBe("owned");
  });

  it("counts a pass made after the answers were shown as Silver, never Gold", () => {
    const base = { hasCheck: true, hintLevel: 0 as const, locked: false };
    expect(deriveLearnNodeStatus({ ...base, checkPassed: true, assistedPass: true })).toBe(
      "assisted",
    );
    expect(deriveLearnNodeStatus({ ...base, checkPassed: false, assistedPass: true })).toBe(
      "active",
    );
    expect(deriveLearnNodeStatus({ ...base, checkPassed: true, assistedPass: false })).toBe(
      "owned",
    );
  });

  it("calls an article done once read and a checked node once it passes", () => {
    expect(isLearnNodeDone({ status: "stub", hasCheck: false })).toBe(false);
    expect(
      isLearnNodeDone({ status: "stub", hasCheck: false, readAt: "2026-01-01T00:00:00Z" }),
    ).toBe(true);
    // A read article still waiting on its prerequisites was read all the same.
    expect(
      isLearnNodeDone({ status: "locked", hasCheck: false, readAt: "2026-01-01T00:00:00Z" }),
    ).toBe(true);
    expect(
      isLearnNodeDone({ status: "active", hasCheck: true, readAt: "2026-01-01T00:00:00Z" }),
    ).toBe(false);
    expect(isLearnNodeDone({ status: "assisted", hasCheck: true })).toBe(true);
    expect(isLearnNodeDone({ status: "owned", hasCheck: true })).toBe(true);
  });

  it("never calls practice done because it was read, even without a check", () => {
    const read = "2026-01-01T00:00:00Z";
    for (const kind of ["hands-on", "challenge", "capstone", "quiz"] as const) {
      expect(isLearnNodeDone({ status: "stub", hasCheck: false, kind, readAt: read })).toBe(false);
    }
    expect(
      isLearnNodeDone({
        status: "stub",
        hasCheck: false,
        kind: "article",
        handsOn: true,
        readAt: read,
      }),
    ).toBe(false);
    for (const kind of ["article", "hub", "lesson", "playbook"] as const) {
      expect(isLearnNodeDone({ status: "stub", hasCheck: false, kind, readAt: read })).toBe(true);
    }
    const nodes = [
      { slug: "intro", status: "stub" as const, kind: "article" as const, readAt: read },
      {
        slug: "build",
        prerequisites: ["intro"],
        status: "stub" as const,
        kind: "hands-on" as const,
        readAt: read,
      },
    ];
    expect(learnContinueSlug({ nodes })).toBe("build");
  });

  it("settles Rep 1, then passes Rep 2 only on a check that began after Start Twin Rep", () => {
    const run = (passed: boolean) => ({
      passed,
      exitCode: passed ? 0 : 1,
      output: passed ? "PASS twin" : "FAIL twin",
      truncated: false,
      usedDirenv: false,
      ranAt: AFTER_START,
    });
    const settle = (
      twinRep: LearnTwinRep,
      nodeCheckPassed: boolean,
      ranAt: string,
      extra: { twinCheck?: ReturnType<typeof run>; checkStartedAt?: string } = {},
    ) => settleLearnTwinRep(twinRep, { nodeCheckPassed, ranAt, ...extra });

    const fresh = twin("pending");
    const rep1 = twin("pending", undefined, { assistedPassAt: REP_1_AT });
    const started = twin("pending", undefined, { assistedPassAt: REP_1_AT, startedAt: START_AT });

    // Rep 1: the first passing run records assistedPassAt once and stays pending.
    expect(settle(fresh, true, REP_1_AT)).toEqual(rep1);
    expect(settle(fresh, false, REP_1_AT)).toEqual(fresh);
    // Pressing Check again without Start Twin Rep changes nothing.
    expect(settle(rep1, true, AFTER_START)).toEqual(rep1);
    // Rep 2 passes only after the start, never on a run at or before it.
    expect(settle(started, true, AFTER_START)).toEqual({ ...started, status: "passed" });
    expect(settle(started, true, START_AT)).toEqual(started);
    expect(settle(started, false, AFTER_START)).toEqual(started);
    // A run that began before the start and finished after it is not Rep 2.
    expect(settle(started, true, AFTER_START, { checkStartedAt: REP_1_AT })).toEqual(started);

    const own = twin("pending", { command: "node twin.mjs" });
    const ownRep1 = { ...own, assistedPassAt: REP_1_AT };
    const ownStarted = { ...ownRep1, startedAt: START_AT };
    expect(settle(own, true, REP_1_AT)).toEqual(own);
    expect(settle(own, true, REP_1_AT, { twinCheck: run(true) })).toEqual({
      ...ownRep1,
      lastCheck: run(true),
    });
    // A failing twin check, or a passing one beside a failing node check, is kept but not settled.
    expect(settle(ownStarted, true, AFTER_START, { twinCheck: run(false) })).toEqual({
      ...ownStarted,
      lastCheck: run(false),
    });
    expect(settle(ownStarted, false, AFTER_START, { twinCheck: run(true) })).toEqual({
      ...ownStarted,
      lastCheck: run(true),
    });
    expect(settle(ownStarted, true, AFTER_START, { twinCheck: run(true) })).toEqual({
      ...ownStarted,
      status: "passed",
      lastCheck: run(true),
    });
    expect(settle(twin("passed"), false, AFTER_START, { twinCheck: run(false) })).toEqual(
      twin("passed"),
    );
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

  it("gates multi-prerequisite DAG nodes until every valid prerequisite passes and handles cycles safely", () => {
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
      node("a", { checkPassed: false }),
      node("b", { checkPassed: true }),
      node("cycle-a", { prerequisites: ["cycle-b"] }),
      node("cycle-b", { prerequisites: ["cycle-a"] }),
    ];
    const before = deriveLearnTreeStatuses(dag);
    expect(before.get("a")).toBe("active");
    expect(before.get("b")).toBe("owned");
    expect(before.get("capstone")).toBe("locked");
    // Cycles do not throw or lock both nodes forever.
    expect(before.get("cycle-b")).toBe("active");
    expect(before.get("cycle-a")).toBe("locked");

    // Silver (an assisted pass) unlocks downstream nodes; Gold is not required.
    dag[1] = node("a", { checkPassed: true, hintLevel: 3, twinRep: twin("pending") });
    const after = deriveLearnTreeStatuses(dag);
    expect(after.get("a")).toBe("assisted");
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

  it("unlocks reading-only stub and Silver prerequisites and keeps side missions non-blocking", () => {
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
    expect(statuses.get("after-assisted")).toBe("active");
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

  describe("learnContinueSlug", () => {
    const read = "2026-01-01T00:00:00Z";
    // An article, its practice, a quiz, and the capstone, plus an optional side drill.
    const course = (overrides: Readonly<Record<string, object>> = {}) => ({
      recommendedGoal: "capstone",
      nodes: [
        { slug: "intro", status: "stub" as const, hasCheck: false },
        {
          slug: "drill",
          role: "side" as const,
          prerequisites: ["intro"],
          status: "active" as const,
          hasCheck: true,
        },
        { slug: "practice", prerequisites: ["intro"], status: "active" as const, hasCheck: true },
        {
          slug: "check-in",
          prerequisites: ["practice"],
          status: "locked" as const,
          hasCheck: true,
        },
        {
          slug: "capstone",
          role: "capstone" as const,
          prerequisites: ["check-in"],
          status: "locked" as const,
          hasCheck: true,
        },
      ].map((node) => ({ ...node, ...overrides[node.slug] })),
    });

    it("starts with the reading, never skipping an unread article", () => {
      expect(learnContinueSlug(course())).toBe("intro");
    });

    it("moves past an article once read, or once the learner leaves it", () => {
      expect(learnContinueSlug(course({ intro: { readAt: read } }))).toBe("practice");
      expect(learnContinueSlug(course(), { from: "intro" })).toBe("practice");
      expect(learnContinueSlug(course(), { from: "intro", skip: ["practice"] })).toBe("drill");
    });

    it("counts Silver as done and steps over locked nodes", () => {
      const tree = course({
        intro: { readAt: read },
        practice: { status: "assisted" },
        "check-in": { status: "active" },
      });
      expect(learnContinueSlug(tree)).toBe("check-in");
    });

    it("follows a saved route in the learner's own order, ignoring steps the course lost", () => {
      const tree = course({ intro: { readAt: read } });
      expect(learnContinueSlug(tree, { routeSlugs: ["gone", "drill", "practice"] })).toBe("drill");
      expect(
        learnContinueSlug(tree, { routeSlugs: ["drill", "practice"], routeGoal: "capstone" }),
      ).toBe("drill");
      // A route whose every step is gone falls back to the usual next step.
      expect(learnContinueSlug(tree, { routeSlugs: ["gone"] })).toBe("practice");
    });

    it("never lands on a planned step, though a step that needs repair still opens", () => {
      const tree = course({
        intro: { readAt: read },
        practice: { readiness: "planned" },
        drill: { readiness: "needs-repair" },
      });
      expect(learnContinueSlug(tree)).toBe("drill");
      expect(learnContinueSlug(tree, { routeSlugs: ["practice", "drill"] })).toBe("drill");
      // A route with only planned steps left has no next step.
      expect(learnContinueSlug(tree, { routeSlugs: ["practice"] })).toBeNull();
    });

    it("follows an active route and ends with it", () => {
      expect(learnContinueSlug(course(), { routeGoal: "drill" })).toBe("intro");
      expect(learnContinueSlug(course({ intro: { readAt: read } }), { routeGoal: "drill" })).toBe(
        "drill",
      );
      const finished = course({ intro: { readAt: read }, drill: { status: "owned" } });
      expect(learnContinueSlug(finished, { routeGoal: "drill" })).toBeNull();
    });

    it("prefers the node just finished's dependents once the recommended route is done", () => {
      const tree = {
        nodes: [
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
        ],
      };
      expect(learnContinueSlug(tree, { from: "capstone" })).toBe("core-after-cap");
      expect(learnContinueSlug(tree, { from: "capstone", skip: ["core-after-cap"] })).toBe(
        "side-after-cap",
      );
      const allDone = tree.nodes.map((node) => ({ ...node, status: "owned" as const }));
      expect(learnContinueSlug({ nodes: allDone })).toBeNull();
    });

    it("opens nothing behind a final project that was opened early and passed with help", () => {
      const open = {
        isOverlaySplit: false,
        hasCheck: true,
        checkPassed: false,
        hintLevel: 0 as const,
      };
      const nodes = [
        { ...open, slug: "practice" },
        {
          ...open,
          slug: "final",
          role: "capstone" as const,
          prerequisites: ["practice"],
          checkPassed: true,
          hintLevel: 4 as const,
        },
        { ...open, slug: "bonus", role: "side" as const, prerequisites: ["final"] },
      ];
      const statuses = deriveLearnTreeStatuses(nodes, { capstoneChallengeSlug: "final" });
      expect(statuses.get("final")).toBe("assisted");
      expect(statuses.get("bonus")).toBe("locked");
    });

    it("offers only the uncovered checks after an early final project, then nothing", () => {
      const tree = course({ capstone: { status: "owned" } });
      expect(
        learnContinueSlug({
          ...tree,
          courseCompletion: {
            status: "capstone-passed-needs-remaining",
            missingCheckSlugs: ["practice"],
          },
        }),
      ).toBe("practice");
      expect(
        learnContinueSlug({
          ...tree,
          courseCompletion: { status: "completed-via-capstone", missingCheckSlugs: [] },
        }),
      ).toBeNull();
    });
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

    // Any passing status (Silver included) meets a prerequisite; side missions never block core.
    expect(unmet("target")).toEqual(["active-prereq"]);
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

  it("lets a Silver ancestor unlock explicit-prerequisite descendants", () => {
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

    expect(chain("capstone")).toEqual(["iterators"]);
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

  it("parses optional cognitiveType from tree.json and node frontmatter, ignoring unknown values", () => {
    const parsedTree = parseLearnTreeJson({
      id: "blender",
      title: "Blender",
      nodes: [
        { slug: "terms", title: "Terms", cognitiveType: "memory" },
        { slug: "bevel", title: "Bevel", cognitiveType: "procedure" },
        { slug: "invalid", title: "Invalid", cognitiveType: "muscle" },
      ],
    });
    expect(parsedTree?.entries.map((entry) => [entry.slug, entry.cognitiveType])).toEqual([
      ["terms", "memory"],
      ["bevel", "procedure"],
      ["invalid", undefined],
    ]);

    const conceptNode = parseLearnNodeMarkdown(
      ["---", "title: Topology", "cognitiveType: concept", "---", "", "# Topology"].join("\n"),
    );
    expect(conceptNode.cognitiveType).toBe("concept");

    const unknownNode = parseLearnNodeMarkdown(
      ["---", "title: Other", "cognitiveType: magic", "---", "", "# Other"].join("\n"),
    );
    expect(unknownNode.cognitiveType).toBeUndefined();
  });

  it("decodes valid bars, points, and paired data-figure specs and skips malformed ones cleanly", () => {
    const validSpecs = [
      {
        kind: "data-figure",
        id: "bar-latency",
        title: "Latency by cache mode",
        question: "Which cache mode has the lowest p95 latency?",
        unit: "ms",
        altText: "Horizontal bars from zero comparing cold and warm cache latency.",
        chartType: "bars",
        readFirstPrompt: "Which mode is faster?",
        readFirstChoices: ["Cold", "Warm"],
        takeaway: "Warm cache cuts latency in half.",
        items: [
          { label: "Cold", value: 120, denominator: 500 },
          { label: "Warm", value: 55, denominator: 500, note: "Median of 500 runs" },
        ],
      },
      {
        kind: "data-figure",
        id: "point-spread",
        title: "Individual run times",
        question: "How spread out are the runs in each group?",
        unit: "ms",
        altText: "Individual run times plotted by group with median ticks.",
        chartType: "points",
        items: [
          { label: "Run 1", value: 42, group: "Control" },
          { label: "Run 2", value: 48, group: "Control" },
          { label: "Run 3", value: 31, group: "Variant" },
        ],
      },
      {
        kind: "data-figure",
        id: "paired-scores",
        title: "Before vs after practice",
        question: "Did learners improve after the drill?",
        unit: "%",
        altText: "Paired scores before and after practice, with one missing after score.",
        schematic: true,
        chartType: "paired",
        beforeLabel: "Pretest",
        afterLabel: "Posttest",
        items: [
          { id: "p1", label: "Learner A", before: 52, after: 84, group: "Cohort 1" },
          { id: "p2", label: "Learner B", before: 60, after: null, group: "Cohort 1" },
        ],
      },
    ];

    const decoded = readVisualPrimitives(validSpecs);
    expect(decoded.skippedCount).toBe(0);
    expect(decoded.primitives).toHaveLength(3);

    const malformed = [
      // NaN value
      { ...validSpecs[0], id: "bad-nan", items: [{ label: "A", value: Number.NaN }] },
      // Infinity value
      { ...validSpecs[0], id: "bad-inf", items: [{ label: "A", value: Number.POSITIVE_INFINITY }] },
      // Empty altText
      { ...validSpecs[0], id: "bad-alt", altText: "   " },
      // Wrong item shape: denominator on points
      {
        ...validSpecs[1],
        id: "bad-points-shape",
        items: [{ label: "Run 1", value: 10, denominator: 5 }],
      },
      // Wrong item shape: before/after on bars
      {
        ...validSpecs[0],
        id: "bad-bars-shape",
        items: [{ label: "Cold", value: 10, before: 1 }],
      },
      // Wrong item shape: value on paired
      {
        ...validSpecs[2],
        id: "bad-paired-shape",
        items: [{ id: "p1", label: "A", before: 1, after: 2, value: 3 }],
      },
      // Duplicate paired item id
      {
        ...validSpecs[2],
        id: "bad-paired-dup",
        items: [
          { id: "dup", label: "A", before: 1, after: 2 },
          { id: "dup", label: "B", before: 3, after: 4 },
        ],
      },
      // Duplicate readFirstChoices
      {
        ...validSpecs[0],
        id: "bad-dup-choices",
        readFirstChoices: ["Same", "Same"],
      },
      // Mismatched id field on bars item
      {
        ...validSpecs[0],
        id: "bad-bars-id",
        items: [{ id: "p1", label: "A", value: 10 }],
      },
      // More than 60 items
      {
        ...validSpecs[0],
        id: "bad-too-many",
        items: Array.from({ length: 61 }, (_, i) => ({ label: `Item ${i}`, value: i })),
      },
    ];

    const mixed = readVisualPrimitives([validSpecs[0], ...malformed]);
    expect(mixed.primitives?.map((item) => item.id)).toEqual(["bar-latency"]);
    expect(mixed.skippedCount).toBe(malformed.length);

    // Contract schema enforces unique paired ids and unique readFirstChoices directly too.
    const decodeDataFigure = Schema.decodeUnknownOption(LearnDataFigureSpec);
    expect(
      decodeDataFigure({
        ...validSpecs[2],
        items: [
          { id: "dup", label: "A", before: 1, after: 2 },
          { id: "dup", label: "B", before: 3, after: 4 },
        ],
      })._tag,
    ).toBe("None");
    expect(
      decodeDataFigure({
        ...validSpecs[0],
        readFirstChoices: ["Same", "Same"],
      })._tag,
    ).toBe("None");

    // Explicit undefined optional properties in JS objects are not misclassified as mismatched keys.
    const withUndefinedKeys = readVisualPrimitives([
      {
        ...validSpecs[0],
        beforeLabel: undefined,
        items: [{ label: "Cold", value: 120, before: undefined }],
      },
    ]);
    expect(withUndefinedKeys.skippedCount).toBe(0);
    expect(withUndefinedKeys.primitives).toHaveLength(1);

    // Lesson markdown still parses cleanly when one figure is malformed.
    const node = parseLearnNodeMarkdown(
      [
        "---",
        "title: Honest Charts",
        "kind: article",
        "visualPrimitives:",
        "  - kind: data-figure",
        "    id: broken-fig",
        "    title: Broken",
        "    question: Broken?",
        "    unit: ms",
        '    altText: ""',
        "    chartType: bars",
        "    items:",
        "      - label: A",
        "        value: 5",
        "---",
        "",
        "# Honest Charts",
        "",
        "Lesson body still renders when one figure fails validation.",
      ].join("\n"),
    );
    expect(node.title).toBe("Honest Charts");
    expect(node.visualPrimitives).toBeUndefined();
    expect(node.specWarnings?.some((w) => w.code === "invalid_visual_primitive")).toBe(true);
  });
});
