import { describe, expect, it } from "@effect/vitest";

import {
  compileLearnCourseBlueprint,
  extractCheckScriptPath,
  isSafeCheckCommandString,
  type LearnCompilerNodeSource,
  parseSafeCheckArgv,
} from "./learnCompiler.ts";
import {
  type LearnTreeEntry,
  parseLearnNodeMarkdown,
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

  it("recognizes a legacy Figma hub with actionable steps as hands-on while rejecting hollow rubrics and invalid specs", () => {
    const figmaReport = compile(
      [
        { slug: "frames-hub", title: "Frames", kind: "hub" },
        { slug: "plain-hub", title: "Overview", kind: "hub" },
        { slug: "hollow-steps", title: "Hollow", kind: "hands-on" },
        { slug: "hollow-rubric", title: "Hollow rubric", kind: "hands-on" },
        { slug: "bad-exec", title: "Bad exec", kind: "hands-on" },
        { slug: "bad-file", title: "Bad file", kind: "hands-on" },
        { slug: "mismatch-file", title: "Mismatch file", kind: "hands-on" },
        { slug: "dup-options-quiz", title: "Dup options", kind: "quiz" },
        { slug: "dropped-q-quiz", title: "Dropped q", kind: "quiz" },
        { slug: "broken-yaml", title: "Broken yaml", kind: "article" },
        { slug: "same-visual-twin", title: "Same visual", kind: "hands-on" },
      ],
      {
        "frames-hub": {
          steps: [{ id: "s1", title: "Press F and draw a 390x844 frame", done: false }],
          parentQuestion: "How do frames constrain responsive layouts?",
        },
        "plain-hub": {},
        "hollow-steps": {
          steps: [{ id: "s1", title: "TODO", done: false }],
          parentQuestion: "q",
        },
        "hollow-rubric": {
          visualCheck: { predicates: [], rubric: "TBD" },
          parentQuestion: "q",
        },
        "bad-exec": {
          checkSpec: { command: "bash checks/run.sh", cwd: "../outside" },
          parentQuestion: "q",
        },
        "bad-file": {
          fileCheck: {
            path: "exercises/design.fig",
            assertions: [{ kind: "text-contains", text: "Frame" }],
          },
          parentQuestion: "q",
        },
        "mismatch-file": {
          fileCheck: {
            path: "exercises/report.docx",
            assertions: [{ kind: "xlsx-cell", cell: "A1", valueEquals: 10 }],
          },
          parentQuestion: "q",
        },
        "dup-options-quiz": {
          quiz: {
            passThreshold: 0.8,
            questions: [
              {
                id: "q1",
                kind: "single-choice",
                prompt: "Which?",
                options: ["Auto Layout", "auto layout"],
                correctIndices: [0],
                explanation: "Distinct choices are required.",
              },
            ],
          },
        },
        "dropped-q-quiz": parseLearnNodeMarkdown(
          [
            "---",
            "quiz:",
            "  passThreshold: 0.8",
            "  questions:",
            "    - id: q1",
            "      prompt: Valid question?",
            "      options: [Yes, No]",
            "      correctIndices: [0]",
            "      explanation: Yes is right.",
            "    - id: q2",
            "      kind: single-choice",
            "      prompt: Broken question?",
            "      options: [Only one]",
            "      correctIndices: [0]",
            "      explanation: Dropped.",
            "---",
            "# Quiz",
          ].join("\n"),
        ),
        "broken-yaml": parseLearnNodeMarkdown("---\ntitle: [unclosed\n---\n# Broken\n"),
        "same-visual-twin": {
          parentQuestion: "q",
          visualCheck: { predicates: [{ kind: "title", contains: "Figma" }] },
          twinRep: {
            prompt: "Repeat on a second frame",
            visualCheck: { predicates: [{ kind: "title", contains: "figma" }] },
          },
        },
      },
    );

    const reportBySlug = new Map(figmaReport.nodeReports.map((node) => [node.slug, node]));
    expect(reportBySlug.get("frames-hub")).toMatchObject({
      hasCheck: true,
      verificationTier: "tier2-causal-model",
    });
    expect(reportBySlug.get("plain-hub")).toMatchObject({
      hasCheck: false,
      verificationTier: "ungraded-study-aid",
    });
    expect(figmaReport.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["hands_on_without_check", "hollow-steps"],
      ["hands_on_without_check", "hollow-rubric"],
      ["invalid_check_command", "bad-exec"],
      ["invalid_check_cwd", "bad-exec"],
      ["unsupported_file_check_format", "bad-file"],
      ["invalid_file_check", "mismatch-file"],
      ["invalid_quiz", "dup-options-quiz"],
      ["invalid_quiz", "dropped-q-quiz"],
      ["invalid_frontmatter", "broken-yaml"],
      ["twin_not_distinct", "same-visual-twin"],
    ]);
  });

  it("distinguishes actionable advice warnings from blocking errors consistently with staged planned nodes", () => {
    const validStaged = compileLearnCourseBlueprint(
      {
        recommendedGoal: "capstone",
        clusters: [
          { id: "basics", title: "Basics", color: "blue" },
          { id: "systems", title: "Systems", color: "violet" },
        ],
        entries: [
          { slug: "intro", title: "Intro", kind: "article", cluster: "basics" },
          {
            slug: "practice",
            title: "Practice",
            kind: "hands-on",
            cluster: "basics",
            prerequisites: ["intro"],
          },
          {
            slug: "tokens",
            title: "Tokens",
            kind: "article",
            cluster: "systems",
            prerequisites: ["practice"],
          },
          {
            slug: "capstone",
            title: "Capstone",
            kind: "hands-on",
            role: "capstone",
            cluster: "systems",
            prerequisites: ["tokens"],
          },
        ],
      },
      new Map<string, LearnCompilerNodeSource>([
        ["intro", { materialPresent: true, hasBody: true }],
        [
          "practice",
          {
            materialPresent: true,
            hasBody: true,
            parentQuestion: "How do frames resize?",
            steps: [{ id: "s1", title: "Apply Auto Layout with Shift+A", done: false }],
          },
        ],
        ["tokens", { materialPresent: false }],
        ["capstone", { materialPresent: false }],
      ]),
    );
    expect(validStaged.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["missing_material", "tokens"],
      ["missing_material", "capstone"],
    ]);
    expect(validStaged.warnings).toEqual([]);

    const advised = compileLearnCourseBlueprint(
      {
        recommendedGoal: "missing-goal",
        clusters: [{ id: "basics", title: "Basics", color: "blue" }],
        entries: [
          { slug: "entry", title: "Entry", kind: "article", cluster: "basics" },
          {
            slug: "written-after-planned",
            title: "Written",
            kind: "hands-on",
            cognitiveType: "procedure",
            cluster: "ghost-cluster",
            companionOf: "ghost-article",
            prerequisites: ["entry"],
          },
          {
            slug: "article-with-steps",
            title: "Impure article",
            kind: "article",
            cluster: "basics",
          },
          {
            slug: "low-threshold-quiz",
            title: "Memory quiz",
            kind: "quiz",
            cognitiveType: "memory",
            cluster: "basics",
          },
        ],
      },
      new Map<string, LearnCompilerNodeSource>([
        ["entry", { materialPresent: false }],
        [
          "written-after-planned",
          {
            materialPresent: true,
            hasBody: true,
            parentQuestion: "q",
            steps: [{ id: "s1", title: "Create Auto Layout frame", done: false }],
          },
        ],
        [
          "article-with-steps",
          {
            materialPresent: true,
            hasBody: true,
            steps: [{ id: "s1", title: "Draw a frame", done: false }],
          },
        ],
        [
          "low-threshold-quiz",
          {
            materialPresent: true,
            hasBody: true,
            quiz: {
              passThreshold: 0.75,
              questions: [
                {
                  id: "q1",
                  kind: "single-choice",
                  prompt: "Which shortcut creates a frame?",
                  options: ["F", "R"],
                  correctIndices: [0],
                  explanation: "F creates a frame.",
                },
                {
                  id: "q2",
                  kind: "short-answer",
                  prompt: "Why use Auto Layout?",
                  explanation: "It keeps spacing consistent.",
                },
              ],
            },
          },
        ],
      ]),
    );

    expect(advised.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["missing_material", "entry"],
      ["invalid_recommended_goal", undefined],
    ]);
    expect(advised.warnings.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["hands_on_without_deterministic_check", "written-after-planned"],
      ["unknown_companion_of", "written-after-planned"],
      ["unknown_cluster", "written-after-planned"],
      ["article_has_practice_fields", "article-with-steps"],
      ["quiz_threshold_below_mastery", "low-threshold-quiz"],
      ["quiz_short_answer_without_sample", "low-threshold-quiz"],
      ["ready_depends_on_planned", "written-after-planned"],
      ["first_lesson_not_ready", "entry"],
    ]);
  });

  it("extracts explicit check script paths without flagging inline evals or module invocations", () => {
    const scriptOf = (command: string) => {
      const parsed = parseSafeCheckArgv(command);
      expect(parsed.ok, command).toBe(true);
      return parsed.ok ? extractCheckScriptPath(parsed.argv) : undefined;
    };
    expect(scriptOf("node exercises/checks/parse.mjs --twin")).toBe("exercises/checks/parse.mjs");
    expect(scriptOf('node -e "process.exit(0)"')).toBeUndefined();
    expect(scriptOf("python3 exercises/checks/verify.py --strict")).toBe(
      "exercises/checks/verify.py",
    );
    expect(scriptOf("python -m pytest -q")).toBeUndefined();
    expect(scriptOf("pytest -q exercises/tests/test_budget.py::test_sum")).toBe(
      "exercises/tests/test_budget.py",
    );
    expect(scriptOf("cargo test --offline --quiet")).toBeUndefined();
  });

  it("rejects non-public course and lesson practiceUrl values during compile", () => {
    const report = compileLearnCourseBlueprint(
      {
        practiceUrl: "https://excalidraw.com/",
        target: { surface: "web-app", practiceUrl: "http://127.0.0.1:3000/" },
        entries: [
          { slug: "public-lesson", title: "Public", kind: "article" },
          { slug: "private-lesson", title: "Private", kind: "article" },
          { slug: "file-lesson", title: "File", kind: "article" },
          { slug: "mixed-lesson", title: "Mixed", kind: "article" },
        ],
      },
      new Map([
        ["public-lesson", { practiceUrl: "https://excalidraw.com/" }],
        ["private-lesson", { practiceUrl: "http://169.254.169.254/latest/meta-data/" }],
        ["file-lesson", { practiceUrl: "file:///etc/passwd" }],
        [
          "mixed-lesson",
          {
            practiceUrl: "https://excalidraw.com/",
            target: { surface: "web-app", practiceUrl: "http://10.0.0.5/" },
          },
        ],
      ]),
    );

    expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["invalid_practice_url", undefined],
      ["invalid_practice_url", "private-lesson"],
      ["invalid_practice_url", "file-lesson"],
      ["invalid_practice_url", "mixed-lesson"],
    ]);
  });

  it("warns on mixed-sign bars without a note and paired figures with all missing endpoints", () => {
    const report = compile(
      [
        { slug: "mixed-warn", title: "Mixed Warn", kind: "article" },
        { slug: "mixed-noted", title: "Mixed Noted", kind: "article" },
        { slug: "paired-empty", title: "Paired Empty", kind: "article" },
        { slug: "paired-ok", title: "Paired OK", kind: "article" },
      ],
      {
        "mixed-warn": {
          visualPrimitives: [
            {
              kind: "data-figure",
              id: "delta-no-note",
              title: "Revenue delta",
              question: "Which quarters grew or shrank?",
              unit: "%",
              altText: "Bars with positive and negative deltas.",
              chartType: "bars",
              items: [
                { label: "Q1", value: 12 },
                { label: "Q2", value: -5 },
              ],
            },
          ],
        },
        "mixed-noted": {
          visualPrimitives: [
            {
              kind: "data-figure",
              id: "delta-with-note",
              title: "Revenue delta",
              question: "Which quarters grew or shrank?",
              unit: "%",
              altText: "Bars with positive and negative deltas.",
              sourceNote: "Percent change relative to 0% baseline.",
              chartType: "bars",
              items: [
                { label: "Q1", value: 12 },
                { label: "Q2", value: -5 },
              ],
            },
          ],
        },
        "paired-empty": {
          visualPrimitives: [
            {
              kind: "data-figure",
              id: "all-missing",
              title: "Incomplete pairs",
              question: "Did scores change?",
              unit: "pts",
              altText: "Paired chart where every item is missing an endpoint.",
              chartType: "paired",
              items: [
                { id: "a", label: "A", before: 10, after: null },
                { id: "b", label: "B", before: null, after: 15 },
              ],
            },
          ],
        },
        "paired-ok": {
          visualPrimitives: [
            {
              kind: "data-figure",
              id: "has-complete",
              title: "Mostly complete pairs",
              question: "Did scores change?",
              unit: "pts",
              altText: "Paired chart with one complete pair and one missing after.",
              chartType: "paired",
              items: [
                { id: "a", label: "A", before: 10, after: 18 },
                { id: "b", label: "B", before: 12, after: null },
              ],
            },
          ],
        },
      },
    );

    expect(report.valid).toBe(true);
    expect(report.warnings.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
      ["data_figure_mixed_sign_bars", "mixed-warn"],
      ["data_figure_all_missing_pairs", "paired-empty"],
    ]);
  });
});
