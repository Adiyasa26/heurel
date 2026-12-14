import { describe, expect, it } from "@effect/vitest";

import {
  compileLearnCourseBlueprint,
  isSafeCheckCommandString,
  type LearnCompilerNodeSource,
} from "./learnCompiler.ts";
import type { LearnTreeEntry } from "./learnTree.ts";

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

  it("warns about floating parts, overclaimed tiers, long unintegrated chains, and shared checks", () => {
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
});
