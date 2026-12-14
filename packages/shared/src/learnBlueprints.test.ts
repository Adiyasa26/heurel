import { describe, expect, it } from "@effect/vitest";
import { LearnVisualPrimitiveSpec, LearnWagerSpec } from "@t3tools/contracts/learn";
import * as Schema from "effect/Schema";

import {
  buildAdaptiveIntakeProbes,
  findLearnBlueprint,
  inferLearnerLevel,
  LEARN_VERIFIED_BLUEPRINTS,
  matchVerifiedBlueprint,
  materializeTsToGoAiReviewFiles,
  STARTER_TS_BLUEPRINT_ID,
  TS_TO_GO_BLUEPRINT_ID,
} from "./learnBlueprints.ts";
import { compileLearnCourseBlueprint, isSafeCheckCommandString } from "./learnCompiler.ts";
import { parseLearnNodeMarkdown, parseLearnTreeJson, type LearnNodeSource } from "./learnTree.ts";

const decodeWager = Schema.decodeUnknownSync(LearnWagerSpec);
const decodePrimitive = Schema.decodeUnknownSync(LearnVisualPrimitiveSpec);

describe("LEARN_VERIFIED_BLUEPRINTS", () => {
  it("leads with the flagship TS->Go blueprint and validates all wagers and visual primitives", () => {
    expect(LEARN_VERIFIED_BLUEPRINTS[0]?.id).toBe(TS_TO_GO_BLUEPRINT_ID);
    expect(findLearnBlueprint(TS_TO_GO_BLUEPRINT_ID)).toBe(LEARN_VERIFIED_BLUEPRINTS[0]);
    expect(findLearnBlueprint(STARTER_TS_BLUEPRINT_ID)).toBeDefined();
    expect(findLearnBlueprint("missing-id")).toBeUndefined();

    for (const blueprint of LEARN_VERIFIED_BLUEPRINTS) {
      expect(blueprint.provenance).toBe("verified-blueprint");
      expect(blueprint.runtime).toBe(blueprint.runtimeRequirement);
      expect(decodeWager(blueprint.starterWager)).toEqual(blueprint.starterWager);
      for (const primitive of blueprint.visualPrimitives) {
        expect(decodePrimitive(primitive)).toEqual(primitive);
      }
    }

    const tsToGo = findLearnBlueprint(TS_TO_GO_BLUEPRINT_ID)!;
    expect(tsToGo.verificationTier).toBe("tier1-executable");
    expect(tsToGo.estimatedFirstWinSec).toBe(90);
    expect(tsToGo.runtimeRequirement).toBe("go");
    expect(tsToGo.generators).toHaveLength(5);
    expect(tsToGo.starterWager.correctOptionId).toBe("false");
    expect(tsToGo.starterWager.codeSnippet).toContain("func HasStock");
    expect(new Set(tsToGo.visualPrimitives.map((primitive) => primitive.kind))).toEqual(
      new Set(["state-memory-diff", "execution-timeline", "causal-parameter-explorer"]),
    );
  });

  it("matches TS->Go and TypeScript starter goals while leaving unrelated domains for custom authoring", () => {
    expect(
      matchVerifiedBlueprint({
        goal: "Review AI-written Go backend services",
        priorBackground: "4 years of TypeScript and Node",
      })?.id,
    ).toBe(TS_TO_GO_BLUEPRINT_ID);

    expect(
      matchVerifiedBlueprint({
        goal: "Learn Go for backend APIs",
        priorBackground: "Senior React & JavaScript developer",
      })?.id,
    ).toBe(TS_TO_GO_BLUEPRINT_ID);

    expect(
      matchVerifiedBlueprint({
        goal: "Master TypeScript discriminated unions and type narrowing",
      })?.id,
    ).toBe(STARTER_TS_BLUEPRINT_ID);

    expect(
      matchVerifiedBlueprint({
        goal: "Hard-surface modeling in Blender 4.2",
        priorBackground: "2D illustration",
      }),
    ).toBeUndefined();
  });

  it("infers learner level from prior engineering background instead of hardcoding beginner", () => {
    expect(
      inferLearnerLevel({
        goal: "Learn Go backend services",
        priorBackground: "3 years TypeScript in production",
      }),
    ).toBe("intermediate");

    expect(
      inferLearnerLevel({
        goal: "Learn Go",
        priorBackground: "Python and Rust engineer",
      }),
    ).toBe("intermediate");

    expect(
      inferLearnerLevel({
        goal: "Deep Go runtime internals and concurrency",
        priorBackground: "Already shipping production Go services for 5 years",
      }),
    ).toBe("advanced");

    expect(
      inferLearnerLevel({
        goal: "Learn programming with Go",
        priorBackground: "Never coded before",
      }),
    ).toBe("beginner");

    expect(inferLearnerLevel({ goal: "Learn spreadsheets" })).toBe("beginner");
  });

  it("builds up to 3 tailored adaptive intake probes", () => {
    const goProbes = buildAdaptiveIntakeProbes({
      goal: "Ship AI-written Go services",
      priorBackground: "TypeScript backend developer",
    });
    expect(goProbes.length).toBeGreaterThan(0);
    expect(goProbes.length).toBeLessThanOrEqual(3);
    expect(goProbes[0]?.kind).toBe("prediction");
    expect(goProbes[0]?.codeSnippet).toContain("HasStock");
    expect(goProbes.some((probe) => probe.kind === "code-comparison")).toBe(true);

    const genericProbes = buildAdaptiveIntakeProbes({
      goal: "Financial modeling in Excel",
      priorBackground: "Accountant",
    });
    expect(genericProbes.length).toBeGreaterThan(0);
    expect(genericProbes.length).toBeLessThanOrEqual(3);
    for (const probe of genericProbes) {
      expect(probe.options.length).toBeGreaterThanOrEqual(2);
      expect(probe.affectsPlanHint.length).toBeGreaterThan(0);
    }
  });

  it("materializes ts-to-go-ai-review as a compiler-valid v0..v4 course with zero errors or warnings", () => {
    const files = new Map(materializeTsToGoAiReviewFiles());
    const rawTree = files.get("course/tree.json");
    expect(rawTree).toBeDefined();
    expect(files.get("course/LEARNING_TASTE.md")).toBeDefined();
    expect(files.get("course/glossary.md")).toBeDefined();
    expect(files.get("exercises/go.mod")).toContain("module heurel.local/inventory");
    expect(files.get("exercises/checks/go-harness.mjs")).toContain("FAIL toolchain:");
    expect(files.get("exercises/checks/preflight.mjs")).toContain("PASS preflight:");

    const tree = parseLearnTreeJson(JSON.parse(rawTree!));
    expect(tree).not.toBeNull();
    expect(tree!.entries).toHaveLength(9);

    const nodes = new Map<string, LearnNodeSource>();
    const primitiveKinds = new Set<string>();
    for (const entry of tree!.entries) {
      const material = files.get(`course/nodes/${entry.slug}/material.md`);
      expect(material, entry.slug).toBeDefined();
      const parsed = parseLearnNodeMarkdown(material!);
      nodes.set(entry.slug, parsed);
      expect(parsed.parentQuestion, entry.slug).toBeDefined();
      expect(parsed.wholeTaskVersion, entry.slug).toBeDefined();
      for (const primitive of parsed.visualPrimitives ?? []) {
        primitiveKinds.add(primitive.kind);
      }
      if (entry.kind === "hands-on") {
        expect(parsed.checkSpec, entry.slug).toBeDefined();
        expect(isSafeCheckCommandString(parsed.checkSpec!.command), entry.slug).toBe(true);
        expect(parsed.twinRep?.checkSpec, entry.slug).toBeDefined();
        expect(isSafeCheckCommandString(parsed.twinRep!.checkSpec!.command), entry.slug).toBe(true);
        expect(parsed.hints, entry.slug).toHaveLength(4);
      }
    }

    expect(primitiveKinds).toEqual(
      new Set(["state-memory-diff", "execution-timeline", "causal-parameter-explorer"]),
    );

    const report = compileLearnCourseBlueprint(tree!, nodes);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.discriminabilityIssues).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.verificationTier).toBe("tier1-executable");
  });
});
