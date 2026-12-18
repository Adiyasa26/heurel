import { describe, expect, it } from "@effect/vitest";

import {
  compileLearnCourseBlueprint,
  isSafeCheckCommandString,
  type LearnCompilerNodeSource,
} from "./learnCompiler.ts";
import {
  type LearnTreeEntry,
  parseLearnRelationshipsJson,
  parseLearnTreeJson,
  resolveLearnRelationships,
} from "./learnTree.ts";

const check = (command: string) => ({ command });

const compile = (
  entries: ReadonlyArray<LearnTreeEntry>,
  sources: Readonly<Record<string, LearnCompilerNodeSource>>,
) => compileLearnCourseBlueprint({ entries }, new Map(Object.entries(sources)));

const codes = (issues: ReadonlyArray<{ readonly code: string }>) =>
  issues.map((issue) => issue.code);

describe("isSafeCheckCommandString", () => {
  it("allows one program with arguments and refuses chaining, pipes, and redirects", () => {
    expect(isSafeCheckCommandString("node exercises/checks/parse.mjs --strict")).toBe(true);
    expect(isSafeCheckCommandString("cargo test -p cli")).toBe(true);
    for (const command of [
      "npm test; rm -rf ~",
      "npm test && curl x",
      "npm test || true",
      "cat a | sh",
      "echo `id`",
      "echo $(id)",
      "node a.js > out",
      "node a.js < in",
      "node a.js &",
      "node a.js\nrm -rf ~",
      "   ",
    ]) {
      expect(isSafeCheckCommandString(command), command).toBe(false);
    }
  });
});

describe("compileLearnCourseBlueprint", () => {
  it("passes a sound course and rates it by its weakest practice node", () => {
    const report = compile(
      [
        { slug: "intro", title: "Intro", kind: "article" },
        { slug: "parse", title: "Parse", kind: "hands-on", prerequisites: ["intro"] },
        { slug: "check-in", title: "Check-in", kind: "quiz", prerequisites: ["parse"] },
      ],
      {
        intro: {},
        parse: {
          checkSpec: check("node checks/parse.mjs"),
          parentQuestion: "How does the CLI read flags?",
          twinRep: { prompt: "Parse a second flag", checkSpec: check("node checks/twin.mjs") },
        },
        "check-in": {
          quiz: {
            passThreshold: 0.8,
            questions: [
              {
                id: "q1",
                kind: "single-choice",
                prompt: "Which?",
                options: ["a", "b"],
                correctIndices: [1],
                explanation: "b",
              },
            ],
          },
        },
      },
    );
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.verificationTier).toBe("tier2-causal-model");
    expect(report.nodeReports).toEqual([
      { slug: "intro", verificationTier: "ungraded-study-aid", hasCheck: false, hasTwin: false },
      {
        slug: "parse",
        verificationTier: "tier1-executable",
        hasCheck: true,
        hasTwin: true,
        parentQuestion: "How does the CLI read flags?",
      },
      { slug: "check-in", verificationTier: "tier2-causal-model", hasCheck: true, hasTwin: false },
    ]);
  });

  it("refuses broken graphs: cycles, missing prerequisites, and core nodes needing side ones", () => {
    const report = compile(
      [
        { slug: "a", title: "A", prerequisites: ["c"] },
        { slug: "b", title: "B", prerequisites: ["a"] },
        { slug: "c", title: "C", prerequisites: ["b"] },
        { slug: "extra", title: "Extra", role: "side" },
        { slug: "final", title: "Final", role: "capstone", prerequisites: ["extra", "ghost"] },
      ],
      { final: { steps: [{ id: "s1", title: "Ship it", done: false }] } },
    );
    expect(report.valid).toBe(false);
    expect([...codes(report.errors)].sort()).toEqual([
      "core_depends_on_side",
      "missing_prerequisite",
      "prerequisite_cycle",
    ]);
    expect(report.errors.find((issue) => issue.code === "prerequisite_cycle")?.message).toContain(
      "a → c → b → a",
    );
  });

  it("refuses practice nothing can verify, unsafe commands, bad quizzes, and hollow twin reps", () => {
    const question = {
      id: "q1",
      kind: "single-choice" as const,
      prompt: "Which?",
      options: ["a", "b"],
      correctIndices: [1],
      explanation: "b",
    };
    const report = compile(
      [
        { slug: "build", title: "Build", kind: "hands-on" },
        { slug: "legacy", title: "Legacy", kind: "challenge" },
        { slug: "unsafe", title: "Unsafe", kind: "hands-on" },
        { slug: "no-threshold", title: "No threshold", kind: "quiz" },
        { slug: "bad-index", title: "Bad index", kind: "quiz" },
        { slug: "twin-same", title: "Twin same", kind: "hands-on" },
        { slug: "twin-hollow", title: "Twin hollow", kind: "hands-on" },
      ],
      {
        build: { exercise: "exercises/build.rs", parentQuestion: "q" },
        legacy: { parentQuestion: "q" },
        unsafe: { checkSpec: check("npm test && echo ok"), parentQuestion: "q" },
        "no-threshold": { quiz: { questions: [question] } },
        "bad-index": {
          quiz: { passThreshold: 1, questions: [{ ...question, correctIndices: [2] }] },
        },
        "twin-same": {
          checkSpec: check("node checks/a.mjs"),
          parentQuestion: "q",
          twinRep: { prompt: "Again", checkSpec: check("node checks/a.mjs") },
        },
        "twin-hollow": {
          steps: [{ id: "s1", title: "Do it", done: false }],
          parentQuestion: "q",
          twinRep: { prompt: "" },
        },
      },
    );
    expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["hands_on_without_check", "build"],
      ["hands_on_without_check", "legacy"],
      ["unsafe_check_command", "unsafe"],
      ["invalid_quiz", "no-threshold"],
      ["invalid_quiz", "bad-index"],
      ["twin_not_distinct", "twin-same"],
      ["twin_without_task", "twin-hollow"],
      ["twin_without_check", "twin-hollow"],
    ]);
    expect(report.verificationTier).toBe("ungraded-study-aid");
  });

  it("warns about floating parts, underclaimed tiers, long unintegrated chains, and shared checks", () => {
    const chain = ["one", "two", "three", "four"];
    const report = compile(
      chain.map((slug, index) => ({
        slug,
        title: slug,
        kind: "hands-on" as const,
        ...(index === 0 ? {} : { prerequisites: [chain[index - 1]!] }),
      })),
      {
        one: { checkSpec: check("node checks/one.mjs"), verificationTier: "tier2-causal-model" },
        two: { checkSpec: check("node checks/shared.mjs"), parentQuestion: "q" },
        three: { checkSpec: check("node checks/shared.mjs"), parentQuestion: "q" },
        four: { checkSpec: check("node checks/four.mjs"), parentQuestion: "q" },
      },
    );
    expect(report.valid).toBe(true);
    expect(report.warnings.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["missing_whole_task_context", "one"],
      ["verification_tier_mismatch", "one"],
    ]);
    expect(report.discriminabilityIssues.map((issue) => [issue.code, issue.nodeSlugs])).toEqual([
      ["long_chain_without_integration", chain],
      ["shared_check_command", ["two", "three"]],
    ]);

    const integrated = compile(
      chain.map((slug, index) => ({
        slug,
        title: slug,
        ...(index === 0 ? {} : { prerequisites: [chain[index - 1]!] }),
      })),
      { four: { wholeTaskVersion: "The whole CLI, one flag" } },
    );
    expect(integrated.discriminabilityIssues).toEqual([]);
  });

  it("catches missing material, false/invalid quizzes, and overclaimed tiers without breaking legacy callers", () => {
    const choice = {
      id: "q1",
      kind: "single-choice" as const,
      prompt: "Which?",
      options: ["a", "b"],
      correctIndices: [1],
      explanation: "b",
    };
    const shortAnswer = {
      id: "q2",
      kind: "short-answer" as const,
      prompt: "Why?",
      sampleAnswer: "Because b.",
      explanation: "b",
    };
    const report = compile(
      [
        { slug: "stub-article", title: "Stub article", kind: "article" },
        { slug: "stub-hands-on", title: "Stub hands-on", kind: "hands-on" },
        { slug: "missing-quiz", title: "Missing quiz", kind: "quiz" },
        { slug: "self-only-quiz", title: "Self-only quiz", kind: "quiz" },
        { slug: "dup-id-quiz", title: "Dup id quiz", kind: "quiz" },
        { slug: "neg-index-quiz", title: "Neg index quiz", kind: "quiz" },
        { slug: "design-quiz", title: "Design quiz", kind: "quiz", cognitiveType: "design" },
        { slug: "overclaimed-article", title: "Overclaimed article", kind: "article" },
        { slug: "overclaimed-steps", title: "Overclaimed steps", kind: "hands-on" },
        { slug: "empty-visual", title: "Empty visual", kind: "hands-on" },
        { slug: "mixed-quiz", title: "Mixed quiz", kind: "quiz" },
      ],
      {
        "stub-article": { materialPresent: false },
        "stub-hands-on": { materialPresent: false },
        "missing-quiz": { materialPresent: true },
        "self-only-quiz": {
          materialPresent: true,
          quiz: { passThreshold: 1, questions: [shortAnswer] },
        },
        "dup-id-quiz": {
          quiz: { passThreshold: 0.8, questions: [choice, { ...choice }] },
        },
        "neg-index-quiz": {
          quiz: { passThreshold: 0.8, questions: [{ ...choice, correctIndices: [-1] }] },
        },
        "design-quiz": {
          quiz: { passThreshold: 0.9, questions: [choice] },
        },
        "overclaimed-article": {
          materialPresent: true,
          verificationTier: "tier2-causal-model",
          wager: {
            id: "w1",
            prompt: "Guess?",
            options: [
              { id: "a", label: "A" },
              { id: "b", label: "B" },
            ],
            correctOptionId: "a",
            explanation: "A",
            verificationTier: "ungraded-study-aid",
          },
        },
        "overclaimed-steps": {
          steps: [{ id: "s1", title: "Draft design", done: false }],
          parentQuestion: "q",
          verificationTier: "tier1-executable",
        },
        "empty-visual": {
          visualCheck: { predicates: [] },
          parentQuestion: "q",
        },
        "mixed-quiz": {
          materialPresent: true,
          verificationTier: "tier2-causal-model",
          quiz: { passThreshold: 0.75, questions: [choice, shortAnswer] },
        },
      },
    );

    expect(report.valid).toBe(false);
    expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["missing_material", "stub-article"],
      ["missing_material", "stub-hands-on"],
      ["missing_quiz", "missing-quiz"],
      ["invalid_quiz", "self-only-quiz"],
      ["invalid_quiz", "dup-id-quiz"],
      ["invalid_quiz", "neg-index-quiz"],
      ["quiz_incompatible_cognitive_type", "design-quiz"],
      ["verification_tier_overclaimed", "overclaimed-article"],
      ["verification_tier_overclaimed", "overclaimed-steps"],
      ["hands_on_without_check", "empty-visual"],
    ]);
    // Missing material reports missing_material only, without cascading missing-context warnings.
    expect(report.warnings).toEqual([]);

    const bySlug = new Map(report.nodeReports.map((node) => [node.slug, node]));
    expect(bySlug.get("missing-quiz")).toMatchObject({
      hasCheck: false,
      verificationTier: "ungraded-study-aid",
    });
    expect(bySlug.get("self-only-quiz")).toMatchObject({
      hasCheck: false,
      verificationTier: "ungraded-study-aid",
    });
    expect(bySlug.get("mixed-quiz")).toMatchObject({
      hasCheck: true,
      verificationTier: "tier2-causal-model",
    });
  });

  it("keeps valid relationships from tree.json and relationships.json, and only warns about bad ones", () => {
    const tree = parseLearnTreeJson({
      nodes: [
        { slug: "borrowing" },
        { slug: "lifetimes", prerequisites: ["borrowing"] },
        { slug: "smart-pointers" },
      ],
      relationships: [
        { from: "lifetimes", to: "borrowing", kind: "uses" },
        { from: "borrowing", to: "smart-pointers", kind: "alternative" },
        { from: "borrowing", to: "ghost", kind: "related" },
        { from: "borrowing", to: "borrowing", kind: "related" },
        { from: "borrowing", to: "lifetimes", kind: "prerequisite" },
      ],
    })!;
    const enrichment = parseLearnRelationshipsJson({
      relationships: [
        { from: "smart-pointers", to: "borrowing", kind: "alternative" },
        { from: "lifetimes", to: "borrowing", kind: "uses" },
        { from: "borrowing", to: "lifetimes", kind: "applies-to" },
      ],
    });
    const candidates = [...(tree.relationships ?? []), ...(enrichment.relationships ?? [])];
    const report = compileLearnCourseBlueprint(
      {
        entries: tree.entries,
        relationships: candidates,
        relationshipIssues: [
          ...(tree.relationshipIssues ?? []),
          ...(parseLearnRelationshipsJson({ links: [] }).relationshipIssues ?? []),
        ],
      },
      new Map(),
    );

    expect(
      resolveLearnRelationships(new Set(tree.entries.map((entry) => entry.slug)), candidates)
        .relationships,
    ).toEqual([
      { from: "lifetimes", to: "borrowing", kind: "uses" },
      { from: "borrowing", to: "smart-pointers", kind: "alternative" },
      // A cycle with `uses` is fine: relationships never gate.
      { from: "borrowing", to: "lifetimes", kind: "applies-to" },
    ]);
    expect(report.valid).toBe(true);
    expect(tree.entries.find((entry) => entry.slug === "borrowing")?.prerequisites).toBeUndefined();
    expect(codes(report.warnings).toSorted()).toEqual([
      "malformed_relationship",
      "malformed_relationships_file",
      "self_relationship",
      "unknown_relationship_endpoint",
    ]);
    expect(compile([{ slug: "legacy", title: "Legacy" }], {}).warnings).toEqual([]);
  });
});
