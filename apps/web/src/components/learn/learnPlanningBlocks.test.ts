import { describe, expect, it } from "vite-plus/test";

import {
  buildCourseSpecFromProposal,
  parseLearnCourseProposal,
  parseLearnPlanningQuestion,
} from "@t3tools/shared/learnPlanning";

describe("learnPlanningBlocks", () => {
  it("parses single-question and multi-question learn-question blocks", () => {
    const single = parseLearnPlanningQuestion(
      JSON.stringify({
        kind: "skill",
        question: "How familiar are you with Go?",
        options: ["Brand new", "Read some code", "Built a service"],
      }),
    );
    expect(single).toEqual({
      kind: "skill",
      questions: [
        {
          question: "How familiar are you with Go?",
          options: ["Brand new", "Read some code", "Built a service"],
        },
      ],
    });

    const invalid = parseLearnPlanningQuestion('{"question":"Only one","options":["Yes"]}');
    expect(invalid).toBeNull();
  });

  it("parses learn-course-proposal blocks and preserves approved level and modules in spec", () => {
    const block = parseLearnCourseProposal(
      JSON.stringify({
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
      }),
    );
    expect(block).not.toBeNull();
    const spec = buildCourseSpecFromProposal({
      block: block!,
      recentLearnerMessages: ["I know TS/Express", "Use SQLite and weekends only"],
    });
    expect(spec.topic).toBe("Go backend APIs for a TypeScript developer");
    expect(spec.approvedLevel).toBe("Go beginner (experienced TypeScript dev)");
    expect(spec.level).toBe("intermediate");
    expect(spec.weeklyHours).toBe(5);
    expect(spec.staged).toBe(true);
    expect(spec.diagnosticSummary).toContain("SQLite-backed REST API");
    expect(spec.diagnosticSummary).toContain("HTTP and SQLite");
  });
});
