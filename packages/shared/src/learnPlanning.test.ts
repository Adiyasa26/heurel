import { describe, expect, it } from "vite-plus/test";

import { buildLearnStagedStagePrompt, learnStagedProgress } from "./learnAuthoring.ts";
import {
  applyLearnWizardAnswers,
  briefForReplannedWizard,
  briefPatchFromWizardAnswers,
  buildCourseSpecFromBrief,
  buildCourseSpecFromProposal,
  buildGenerateCourseTurn,
  buildStagedCourseTurn,
  buildWizardFallback,
  deriveLearnTitleFromTopic,
  findLatestLearnCourseProposal,
  mergeLearnDraftBrief,
  parseLearnCourseProposal,
  parseLearnPlanningQuestion,
  parseLearnWizardPlan,
  retractLearnWizardAnswers,
} from "./learnPlanning.ts";

const proposalJson = {
  title: "Go Backend Development",
  topic: "Go backend APIs for a TypeScript developer",
  language: "en",
  background: "TypeScript and Express",
  weeklyHours: 5,
  size: "standard",
  includeExercises: true,
  staged: true,
  learnerClass: "switcher",
  summary: "Map Express mental models onto idiomatic Go HTTP services.",
  capstone: "SQLite-backed REST API",
  level: "Go beginner (experienced TypeScript dev)",
  pace: "5 hours/week",
  approach: "Project-based",
  modules: ["Go for TS devs", "Structs and errors", "HTTP and SQLite"],
};

describe("learnPlanning", () => {
  it("parses learn-question blocks and rejects ones without two options", () => {
    expect(
      parseLearnPlanningQuestion(
        JSON.stringify({
          kind: "skill",
          question: "How familiar are you with Go?",
          options: ["Brand new", "Read some code", "Built a service"],
        }),
      ),
    ).toEqual({
      kind: "skill",
      questions: [
        {
          question: "How familiar are you with Go?",
          options: ["Brand new", "Read some code", "Built a service"],
        },
      ],
    });
    expect(parseLearnPlanningQuestion('{"question":"Only one","options":["Yes"]}')).toBeNull();
    expect(
      parseLearnPlanningQuestion(
        JSON.stringify({
          kind: "depth",
          question: "How deep?",
          options: [{ value: "quick", label: "Quick start" }, { value: "deep" }],
        }),
      ),
    ).toEqual({
      kind: "single",
      questions: [{ question: "How deep?", options: ["Quick start", "deep"] }],
    });
    expect(
      parseLearnPlanningQuestion(
        JSON.stringify({
          kind: "pace",
          questions: [
            { question: "First?", options: ["A", "B"] },
            { question: "Second?", options: ["C", "D"] },
          ],
        }),
      ),
    ).toEqual({ kind: "time", questions: [{ question: "First?", options: ["A", "B"] }] });
  });

  it("parses a proposal and keeps its approved level and modules in the spec", () => {
    const block = parseLearnCourseProposal(JSON.stringify(proposalJson));
    expect(block).not.toBeNull();
    const spec = buildCourseSpecFromProposal({
      block: block!,
      recentLearnerMessages: ["I know TS/Express", "Use SQLite and weekends only"],
    });
    expect(spec).toMatchObject({
      topic: "Go backend APIs for a TypeScript developer",
      approvedLevel: "Go beginner (experienced TypeScript dev)",
      level: "intermediate",
      weeklyHours: 5,
      staged: true,
    });
    expect(spec.diagnosticSummary).toContain("SQLite-backed REST API");
    expect(spec.diagnosticSummary).toContain("Use SQLite and weekends only");
  });

  it("takes the last valid proposal in an assistant message", () => {
    const first = { ...proposalJson, title: "First plan" };
    const second = { ...proposalJson, title: "Revised plan" };
    const markdown = [
      "Here is a plan:",
      "```learn-course-proposal",
      JSON.stringify(first),
      "```",
      "Actually, better:",
      "```learn-course-proposal",
      JSON.stringify(second),
      "```",
      "```learn-course-proposal",
      "{not json",
      "```",
    ].join("\n");
    expect(findLatestLearnCourseProposal(markdown)?.title).toBe("Revised plan");
    expect(findLatestLearnCourseProposal("No plan yet.")).toBeNull();
  });

  it("tells a retry to reconcile partial files and never to author the course id", () => {
    const block = parseLearnCourseProposal(JSON.stringify(proposalJson))!;
    const spec = {
      ...buildCourseSpecFromProposal({ block, recentLearnerMessages: [] }),
      workspaceRoot: "/courses/go",
      briefId: "attempt-1",
    };
    const first = buildGenerateCourseTurn(spec);
    const retry = buildGenerateCourseTurn({ ...spec, isRetry: true });
    expect(first.prompt).toBe(
      "Create a Heurel course on: Go backend APIs for a TypeScript developer",
    );
    expect(first.brief.contextId).toBe("learn-brief_attempt-1");
    expect(first.brief.brief).toContain("Do not write `id` or `courseId` in `course/tree.json`");
    expect(first.brief.brief).not.toContain("This is a retry");
    expect(retry.brief.brief).toContain("This is a retry");
  });
});

describe("learnPlanning brief", () => {
  it("clears tool fields a null patch names and keeps extraction from refilling them", () => {
    const picked = mergeLearnDraftBrief(
      { depth: "deep" },
      { tool: "Figma", toolFamiliarity: "some", toolInstalled: true },
      "learner",
    );
    const switched = mergeLearnDraftBrief(
      picked,
      { tool: "Sketch", toolFamiliarity: null, toolInstalled: null },
      "learner",
    );
    expect(switched).toEqual({
      depth: "deep",
      tool: "Sketch",
      learnerFields: ["tool", "toolFamiliarity", "toolInstalled"],
    });
    const skipped = mergeLearnDraftBrief(switched, { tool: null }, "learner");
    expect(skipped.tool).toBeUndefined();
    expect(
      mergeLearnDraftBrief(skipped, { tool: "Figma", toolInstalled: true }, "extracted"),
    ).toEqual(skipped);
  });

  it("merges briefs so the learner's own fields and answers win", () => {
    const learner = mergeLearnDraftBrief(
      { goal: "Go", include: ["HTTP"] },
      { depth: "deep", exclude: ["gRPC"] },
      "learner",
    );
    const extracted = mergeLearnDraftBrief(
      learner,
      {
        depth: "quick",
        goal: "Go services",
        include: ["http", "gRPC"],
        preferences: ["Weekends"],
        ready: true,
      },
      "extracted",
    );
    expect(extracted).toMatchObject({
      goal: "Go services",
      depth: "deep",
      preferences: ["Weekends"],
      ready: true,
    });
    // An excluded topic the learner chose stays theirs; extracted list additions merge in.
    expect(extracted.exclude).toEqual(["gRPC"]);
    expect(extracted.include).toEqual(["HTTP"]);
    const answer = (questionId: string, text: string) => ({
      questionId,
      field: "outcome" as const,
      question: "What do you want to build?",
      answer: text,
      answeredAt: "2026-12-21T00:00:00.000Z",
    });
    const answered = mergeLearnDraftBrief(
      mergeLearnDraftBrief(extracted, { answers: [answer("q1", "A CLI"), answer("q2", "An API")] }),
      { answers: [answer("q1", "A web app")] },
    );
    expect(answered.answers?.map((item) => [item.questionId, item.answer])).toEqual([
      ["q2", "An API"],
      ["q1", "A web app"],
    ]);
  });

  it("builds a course spec from the brief, falling back to a legacy proposal", () => {
    const spec = buildCourseSpecFromBrief({
      draft: {
        brief: {
          goal: "Build HTTP services in Go",
          outcome: "A production REST API",
          background: "Experienced TypeScript developer",
          depth: "deep",
          weeklyHours: 6,
          include: ["SQLite"],
          exclude: ["gRPC"],
          ready: true,
          learnerFields: ["depth"],
          answers: [
            {
              questionId: "q1",
              field: "depth",
              question: "How deep?",
              answer: "deep",
              answeredAt: "2026-12-21T00:00:00.000Z",
            },
          ],
        },
      },
      recentLearnerMessages: ["x".repeat(3000), "Weekends only"],
    })!;
    expect(spec).toMatchObject({
      topic: "Build HTTP services in Go",
      level: "intermediate",
      size: "deep",
      outcome: "A production REST API",
      weeklyHours: 6,
      includeExercises: true,
      staged: true,
    });
    expect(spec.hasApprovedPlan).toBeUndefined();
    expect(spec.diagnosticSummary).toContain('"exclude":["gRPC"]');
    expect(spec.diagnosticSummary).toContain('{"question":"How deep?","answer":"deep"}');
    expect(spec.diagnosticSummary).toContain("Weekends only");
    expect(spec.diagnosticSummary).toContain("x".repeat(2000));
    expect(spec.diagnosticSummary).not.toContain("learnerFields");

    const block = parseLearnCourseProposal(JSON.stringify(proposalJson))!;
    const legacy = buildCourseSpecFromBrief({
      draft: { proposal: block },
      recentLearnerMessages: [],
    })!;
    expect(legacy).toMatchObject({ approvedLevel: block.proposal.level, hasApprovedPlan: true });
    expect(
      buildCourseSpecFromBrief({ draft: { topic: "Rust" }, recentLearnerMessages: [] }),
    ).toMatchObject({ topic: "Rust", size: "standard", staged: true });
    expect(buildCourseSpecFromBrief({ draft: {}, recentLearnerMessages: [] })).toBeNull();
  });
});

describe("learnPlanning brief edge cases", () => {
  it("keeps a list the learner emptied out of extraction's reach", () => {
    const cleared = mergeLearnDraftBrief({ exclude: ["gRPC"] }, { exclude: [] }, "learner");
    expect(cleared.exclude).toBeUndefined();
    expect(cleared.learnerFields).toContain("exclude");
    expect(
      mergeLearnDraftBrief(cleared, { exclude: ["GraphQL"] }, "extracted").exclude,
    ).toBeUndefined();
  });

  it("starts a learner new to the subject at the beginning, whatever they know elsewhere", () => {
    const level = (background: string) =>
      buildCourseSpecFromBrief({
        draft: { brief: { goal: "Learn Rust", background } },
        recentLearnerMessages: [],
      })?.level;
    expect(level("Senior TypeScript developer, brand new to Rust")).toBe("beginner");
    expect(level("Senior Rust developer")).toBe("advanced");
    expect(level("")).toBe("beginner");
  });

  it("writes a legacy draft's proposal even once its brief records a goal", () => {
    const block = parseLearnCourseProposal(JSON.stringify(proposalJson))!;
    expect(
      buildCourseSpecFromBrief({
        draft: { proposal: block, brief: { goal: "Something else" } },
        recentLearnerMessages: [],
      }),
    ).toMatchObject({ topic: block.topic, hasApprovedPlan: true });
  });
});

describe("learnPlanning wizard", () => {
  const options = (...labels: string[]) => labels.map((label) => ({ label }));
  const at = "2026-12-21T00:00:00.000Z";

  it("keeps facts the topic stated, and never asks about a field it already answered", () => {
    const plan = parseLearnWizardPlan(
      JSON.stringify({
        extractedBrief: {
          title: "Figma for UI design",
          background: "Five years as a print designer, new to UI work",
          tool: "Figma",
          weeklyHours: 4,
          ready: true,
          summary: "Not the model's to set",
          include: [],
        },
        steps: [
          {
            field: "background",
            question: "How much design experience do you have?",
            options: options("None", "Some", "Lots"),
          },
          {
            field: "goal",
            question: "What do you want to design?",
            description: "Pick the closest.",
            options: [
              { value: "app", label: "A mobile app", description: "Screens and flows." },
              { label: "A website" },
              { label: "A design system" },
              { label: "A fourth option the UI never shows" },
            ],
            customPlaceholder: "Something else",
          },
          { field: "other", question: "Only two options?", options: options("A", "B") },
          { field: "other", question: "Duplicate labels?", options: options("A", "a", "B") },
        ],
        tool: {
          question: "Which app?",
          options: options("Figma", "Sketch", "Penpot"),
        },
      }),
      "I want to learn Figma for UI design, I was a print designer for 5 years",
      at,
    );
    expect(plan?.extractedBrief).toEqual({
      title: "Figma for UI design",
      background: "Five years as a print designer, new to UI work",
      tool: "Figma",
      weeklyHours: 4,
    });
    expect(plan?.wizard).toEqual({
      topic: "I want to learn Figma for UI design, I was a print designer for 5 years",
      steps: [
        {
          stepId: "outcome",
          field: "outcome",
          question: "What do you want to design?",
          description: "Pick the closest.",
          options: [
            { value: "app", label: "A mobile app", description: "Screens and flows." },
            { value: "A website", label: "A website" },
            { value: "A design system", label: "A design system" },
          ],
          customPlaceholder: "Something else",
          skippable: true,
        },
      ],
      // The topic named Figma, so the wizard never asks which app again.
      generatedAt: at,
      source: "ai",
    });
  });

  it("caps steps at four, numbers repeated fields, and reads JSON wrapped in prose", () => {
    const steps = Array.from({ length: 6 }, (_, index) => ({
      field: "other",
      question: `Question ${index + 1}?`,
      options: options("A", "B", "C"),
    }));
    const plan = parseLearnWizardPlan(
      `Here you go:\n\`\`\`json\n${JSON.stringify({ extractedBrief: null, steps, tool: null })}\n\`\`\``,
      "Learn chess openings",
      at,
    );
    expect(plan?.wizard.steps.map((step) => step.stepId)).toEqual([
      "other",
      "other-2",
      "other-3",
      "other-4",
    ]);
    expect(plan?.wizard.tool).toBeUndefined();
    expect(plan?.extractedBrief).toEqual({ title: "chess openings" });
  });

  it("derives a tidy title when omitted, strips includeExercises, and keeps non-English topics", () => {
    expect(deriveLearnTitleFromTopic("I want to learn TypeScript generics")).toBe(
      "TypeScript generics",
    );
    expect(deriveLearnTitleFromTopic("Teach me how to build REST APIs in Go")).toBe(
      "build REST APIs in Go",
    );
    expect(deriveLearnTitleFromTopic("Teach me portrait lighting with File 1 and File 2")).toBe(
      "portrait lighting",
    );
    expect(deriveLearnTitleFromTopic("How do I use SQL window functions?")).toBe(
      "use SQL window functions",
    );
    expect(deriveLearnTitleFromTopic("Belajar desain UI di Figma")).toBe(
      "Belajar desain UI di Figma",
    );
    expect(deriveLearnTitleFromTopic("日本語の文法を基礎から勉強したい")).toBe(
      "日本語の文法を基礎から勉強したい",
    );
    expect(deriveLearnTitleFromTopic("Learn")).toBe("Learn");
    expect(
      deriveLearnTitleFromTopic(
        "I want to learn distributed consensus algorithms like Raft and Paxos for building fault-tolerant databases",
      ).length,
    ).toBeLessThanOrEqual(60);

    const parsed = parseLearnWizardPlan(
      { extractedBrief: { title: null, includeExercises: false }, steps: [] },
      "I want to learn Rust ownership",
      at,
    );
    expect(parsed?.extractedBrief).toEqual({ title: "Rust ownership" });
    expect(parsed?.extractedBrief.includeExercises).toBeUndefined();

    // Existing drafts with includeExercises: false keep it; undefined defaults to true.
    expect(
      buildCourseSpecFromBrief({
        draft: { topic: "Rust", brief: { includeExercises: false } },
        recentLearnerMessages: [],
      })?.includeExercises,
    ).toBe(false);
    expect(
      buildCourseSpecFromBrief({ draft: { topic: "Rust" }, recentLearnerMessages: [] })
        ?.includeExercises,
    ).toBe(true);
  });

  it("asks nothing when the topic said it all, and refuses a plan it cannot use", () => {
    expect(
      parseLearnWizardPlan({ extractedBrief: { goal: "Learn Go" }, steps: [] }, "Learn Go", at)
        ?.wizard.steps,
    ).toEqual([]);
    expect(parseLearnWizardPlan("{not json", "Learn Go", at)).toBeNull();
    expect(parseLearnWizardPlan({ steps: "none" }, "Learn Go", at)).toBeNull();
    expect(
      parseLearnWizardPlan(
        { steps: [{ field: "other", question: "Q?", options: options("A") }] },
        "Learn Go",
        at,
      ),
    ).toBeNull();
  });

  it("drops a tool question for subjects practiced away from a screen", () => {
    const withTool = (topic: string, labels = ["Duolingo", "Anki", "Busuu"]) =>
      parseLearnWizardPlan(
        { steps: [], tool: { question: "Which app?", options: options(...labels) } },
        topic,
        at,
      )?.wizard.tool;
    expect(withTool("Speak conversational Spanish")).toBeUndefined();
    expect(withTool("Play piano")).toBeUndefined();
    expect(
      withTool("Play piano in a DAW", ["Ableton Live", "FL Studio", "Logic Pro"]),
    ).toBeDefined();
    expect(withTool("Data analysis", ["Excel", "None", "Google Sheets"])).toBeUndefined();
    expect(withTool("Data analysis", ["Excel", "Python", "Google Sheets"])).toBeDefined();
    expect(withTool("Learn Spanish")).toBeUndefined();
    expect(withTool("Learn sign language")).toBeUndefined();
  });

  it("keeps a tool question for software subjects that mention an offline word", () => {
    const withTool = (topic: string) =>
      parseLearnWizardPlan(
        { steps: [], tool: { question: "Which app?", options: options("One", "Two", "Three") } },
        topic,
        at,
      )?.wizard.tool;
    for (const topic of [
      "Learn the Rust language",
      "Build a chess game in Godot",
      "Linear algebra in MATLAB",
      "DaVinci Resolve for cooking videos",
      "Learn UI design in Indonesian",
      "Belajar desain UI dalam bahasa Indonesia",
      "Learn the Go language",
      "Music theory for guitar in Ableton Live",
      "Math animations in GeoGebra",
      "C++ for chess engines",
    ]) {
      expect(withTool(topic), topic).toBeDefined();
    }
    expect(withTool("Conversational Spanish in Spanish")).toBeUndefined();
  });

  it("asks no app question when the topic already named its tool", () => {
    const plan = parseLearnWizardPlan(
      {
        extractedBrief: { tool: "Blender" },
        steps: [],
        tool: { question: "Which app?", options: options("Blender", "Maya", "Cinema 4D") },
      },
      "3D modeling in Blender",
      at,
    );
    expect(plan?.extractedBrief.tool).toBe("Blender");
    expect(plan?.wizard.tool).toBeUndefined();
  });

  it("counts a short CJK phrase as a full answer", () => {
    const step = (field: string) => ({
      field,
      question: `${field}?`,
      options: options("A", "B", "C"),
    });
    const fields = (extractedBrief: object) =>
      parseLearnWizardPlan(
        { extractedBrief, steps: [step("background"), step("outcome")] },
        "Figma",
        at,
      )?.wizard.steps.map((kept) => kept.field);
    expect(fields({ background: "印刷デザイナーを五年間", outcome: "自分のアプリを作る" })).toEqual(
      [],
    );
    expect(fields({ background: "做过五年平面设计师", outcome: "设计一个手机应用" })).toEqual([]);
    expect(fields({ outcome: "모바일 앱 화면 디자인" })).toEqual(["background"]);
    expect(fields({ background: "初心者", outcome: "Apps" })).toEqual(["background", "outcome"]);
  });

  it("falls back to two crisp questions, with an app question only for plain software topics", () => {
    const fallback = buildWizardFallback("  Learn   Spanish  ", at);
    expect(fallback).toMatchObject({ topic: "Learn Spanish", source: "fallback", generatedAt: at });
    expect(fallback.steps.map((step) => [step.stepId, step.field, step.options.length])).toEqual([
      ["background", "background", 3],
      ["outcome", "outcome", 3],
    ]);
    expect(fallback.tool).toBeUndefined();
    expect(buildWizardFallback("Python for data analysis", at).tool?.options[0]?.label).toBe(
      "VS Code",
    );
    expect(buildWizardFallback("3D modeling", at).tool?.options[0]?.label).toBe("Blender");
  });

  it("folds wizard replies into the brief and keeps each one verbatim", () => {
    const wizard = buildWizardFallback("Learn Rust", at);
    const constraints = {
      ...wizard.steps[0]!,
      stepId: "constraints",
      field: "constraints" as const,
      question: "Any constraints?",
    };
    const patch = briefPatchFromWizardAnswers(
      { ...wizard, steps: [...wizard.steps, constraints] },
      [
        { stepId: "background", answer: "  I know the basics " },
        { stepId: "outcome", skipped: true },
        { stepId: "constraints", answer: "Weekends only" },
        { stepId: "unknown", answer: "Ignored" },
      ],
      at,
    );
    expect(patch).toMatchObject({
      background: "I know the basics",
      preferences: ["Weekends only"],
    });
    expect(patch.outcome).toBeUndefined();
    expect(
      patch.answers.map((answer) => [answer.questionId, answer.answer, answer.skipped]),
    ).toEqual([
      ["background", "I know the basics", undefined],
      ["outcome", "", true],
      ["constraints", "Weekends only", undefined],
    ]);
  });

  it("takes back a changed or skipped answer before applying the new one", () => {
    const fallback = buildWizardFallback("Learn Rust", at);
    const constraints = {
      ...fallback.steps[0]!,
      stepId: "constraints",
      field: "constraints" as const,
      question: "Any constraints?",
    };
    const wizard = { ...fallback, steps: [...fallback.steps, constraints] };
    const first = applyLearnWizardAnswers(
      { preferences: ["Short sessions"], learnerFields: ["preferences"] },
      wizard,
      [
        { stepId: "background", answer: "I know the basics" },
        { stepId: "outcome", answer: "Build a CLI" },
        { stepId: "constraints", answer: "Weekends only" },
      ],
      at,
    );
    expect(first).toMatchObject({
      background: "I know the basics",
      outcome: "Build a CLI",
      preferences: ["Short sessions", "Weekends only"],
    });

    const changed = applyLearnWizardAnswers(
      first,
      wizard,
      [
        { stepId: "background", skipped: true },
        { stepId: "outcome", answer: "Build a web server" },
        { stepId: "constraints", answer: "Evenings only" },
      ],
      at,
    );
    expect(changed.background).toBeUndefined();
    expect(changed.learnerFields).not.toContain("background");
    expect(changed.outcome).toBe("Build a web server");
    expect(changed.preferences).toEqual(["Short sessions", "Evenings only"]);
    expect(changed.answers?.map((answer) => [answer.questionId, answer.skipped])).toEqual([
      ["background", true],
      ["outcome", undefined],
      ["constraints", undefined],
    ]);

    const skipped = applyLearnWizardAnswers(
      changed,
      wizard,
      [{ stepId: "constraints", skipped: true }],
      at,
    );
    expect(skipped.preferences).toEqual(["Short sessions"]);

    // A field the learner rewrote after answering is theirs now, not the answer's.
    const edited = mergeLearnDraftBrief(first, { background: "Ten years of C" }, "learner");
    expect(retractLearnWizardAnswers(edited, new Set(["background"]))?.background).toBe(
      "Ten years of C",
    );
  });

  it("drops what an earlier topic extracted and answered when the wizard is re-planned", () => {
    const figma = buildWizardFallback("Figma UI design", at);
    const extracted = mergeLearnDraftBrief(
      undefined,
      { title: "Figma UI", tool: "Figma", goal: "Design apps", include: ["Auto layout"] },
      "extracted",
    );
    const answered = applyLearnWizardAnswers(
      mergeLearnDraftBrief(
        extracted,
        { depth: "deep", tool: "Figma", toolFamiliarity: "some", toolInstalled: true },
        "learner",
      ),
      figma,
      [
        { stepId: "background", answer: "Print designer" },
        { stepId: "outcome", answer: "A design system" },
      ],
      at,
    );
    expect(briefForReplannedWizard(answered, figma, { topic: "  figma ui DESIGN " })).toBe(
      answered,
    );
    expect(briefForReplannedWizard(answered, figma, { topic: "Speak Spanish" })).toEqual({
      depth: "deep",
      learnerFields: ["depth"],
    });
    expect(briefForReplannedWizard(answered, undefined, { topic: "Speak Spanish" })).toBe(answered);

    // With new material for the same topic the answers still hold, but not as the new questions'.
    const kept = briefForReplannedWizard(answered, figma, { ...figma, materialKey: "a" })!;
    expect(kept).toMatchObject({ tool: "Figma", background: "Print designer" });
    expect(kept.answers!.map(({ answer }) => answer)).toEqual([
      "Print designer",
      "A design system",
    ]);
    const again = applyLearnWizardAnswers(
      kept,
      figma,
      [{ stepId: "background", answer: "Web designer" }],
      at,
    );
    expect(again.background).toBe("Web designer");
    expect(again.answers).toHaveLength(3);
  });

  it("carries the learner's tool readiness into the course spec and its authoring brief", () => {
    const spec = buildCourseSpecFromBrief({
      draft: {
        topic: "UI design",
        brief: { tool: "figma", toolFamiliarity: "never", toolInstalled: false },
      },
      recentLearnerMessages: [],
    })!;
    expect(spec).toMatchObject({
      tool: "figma",
      toolFamiliarity: "never",
      toolInstalled: false,
      appId: "figma",
    });
    expect(spec.surface).toBeDefined();
    const turn = buildGenerateCourseTurn({ ...spec, workspaceRoot: "/courses/ui", briefId: "a1" });
    expect(turn.brief.brief).toContain("Tool: the learner chose figma.");
    expect(turn.brief.brief).toContain("figma is not installed yet");
    expect(turn.brief.brief).toContain("introduce its core workflow gently");
    const installed = buildGenerateCourseTurn({
      ...spec,
      tool: "My Custom App",
      appId: undefined,
      toolInstalled: true,
      toolFamiliarity: "regular",
      workspaceRoot: "/courses/ui",
      briefId: "a2",
    }).brief.brief;
    expect(installed).toContain("My Custom App is already installed: skip installation");
    expect(installed).toContain("skip tool basics completely");
    expect(installed).not.toContain("not installed yet");
  });

  it("builds a staged course turn with the exact same prompt as buildLearnStagedStagePrompt", () => {
    const nodes = [
      {
        slug: "vars",
        title: "Variables",
        kind: "article",
        cluster: "basics",
        readiness: "ready" as const,
      },
      {
        slug: "fns",
        title: "Functions",
        kind: "hands-on",
        cluster: "functions",
        readiness: "planned" as const,
      },
      {
        slug: "closures",
        title: "Closures",
        kind: "quiz",
        cluster: "functions",
        readiness: "planned" as const,
      },
    ];
    const clusters = [
      { id: "basics", title: "Basics" },
      { id: "functions", title: "Functions" },
    ];
    const progress = learnStagedProgress(nodes, clusters)!;
    const input = {
      workspaceRoot: "/courses/ts",
      courseTitle: "  TypeScript Basics  ",
      nodes,
      progress,
      hasMaterial: true,
    };
    const turn = buildStagedCourseTurn({ ...input, briefId: "stage-1" })!;
    expect(turn.prompt).toBe("Continue the Heurel course TypeScript Basics: Functions");
    expect(turn.brief.brief).toBe(buildLearnStagedStagePrompt(input));
    expect(turn.brief.contextId).toContain("stage-1");

    const repairNodes = [
      {
        slug: "vars",
        title: "Variables",
        kind: "article",
        cluster: "basics",
        readiness: "needs-repair" as const,
      },
    ];
    const repairProgress = learnStagedProgress(repairNodes, clusters)!;
    const repairInput = {
      workspaceRoot: "/courses/ts",
      courseTitle: "TypeScript Basics",
      nodes: repairNodes,
      progress: repairProgress,
    };
    const repairTurn = buildStagedCourseTurn({ ...repairInput, briefId: "repair-1" })!;
    expect(repairTurn.prompt).toBe("Repair the Heurel course TypeScript Basics");
    expect(repairTurn.brief.brief).toBe(buildLearnStagedStagePrompt(repairInput));

    const withProfile = buildStagedCourseTurn({
      ...input,
      learnerProfile: "<learner_profile>\nBackground: Knows Python\n</learner_profile>",
      briefId: "stage-2",
    })!;
    expect(withProfile.brief.brief).toContain("<learner_profile>");
    expect(withProfile.brief.brief).toContain("Background: Knows Python");
    expect(turn.brief.brief).not.toContain("<learner_profile>");
  });
});
