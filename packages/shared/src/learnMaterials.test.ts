import type { LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  formatLearnCourseMaterial,
  learnConnectedCoursePicture,
  learnConnectedFingerprintText,
  learnConnectedResults,
  learnCourseMaterialProgress,
} from "./learnMaterials.ts";

const lesson = (
  slug: string,
  fields: Partial<LearnTreeNodeSummary> = {},
): LearnTreeNodeSummary => ({
  slug,
  title: `Lesson ${slug}`,
  childrenSlugs: [],
  status: "active",
  hasCheck: false,
  isOverlaySplit: false,
  pendingProposalCount: 0,
  orphanedPatchCount: 0,
  hasPendingTwinRep: false,
  ...fields,
});

const course = (nodes: ReadonlyArray<LearnTreeNodeSummary>) => ({
  title: "Spreadsheets",
  nodes,
  clusters: [{ id: "basics", title: "Basics", color: "blue" as const }],
  relationships: [{ from: "a", to: "split-a", kind: "related" as const }],
});

describe("course material", () => {
  it("leaves out lessons the learner split for themselves", () => {
    const tree = course([
      ...Array.from({ length: 19 }, (_, index) =>
        lesson(`l${index}`, { status: index < 5 ? "owned" : "active" }),
      ),
      lesson("split-a", { isOverlaySplit: true, status: "owned" }),
      lesson("split-b", { isOverlaySplit: true, prerequisites: ["l0"] }),
      lesson("a", { prerequisites: ["split-a", "l1"], parentSlug: "split-b" }),
    ]);

    expect(learnCourseMaterialProgress(tree)).toEqual({ passed: 5, total: 20 });
    expect(formatLearnCourseMaterial(tree, [])).not.toContain("split");
    const picture = learnConnectedCoursePicture(tree, new Map());
    expect(picture.lessons.map((node) => node.slug)).not.toContain("split-a");
    expect(picture.lessons.at(-1)).toEqual({
      slug: "a",
      title: "Lesson a",
      written: true,
      prerequisites: ["l1"],
    });
    expect(picture.relationships).toEqual([]);
    expect(Object.keys(learnConnectedResults(tree) ?? {})).toHaveLength(20);
  });

  it("knows no count or result while the results cannot be read", () => {
    const tree = {
      ...course([lesson("a", { status: "owned" })]),
      resultsIssue: "results-missing" as const,
    };

    expect(learnCourseMaterialProgress(tree)).toBeUndefined();
    expect(learnConnectedResults(tree)).toBeNull();
  });

  it("puts each lesson's code behind its title when it has one", () => {
    const tree = course([
      lesson("vars", { title: "Variables", cluster: "basics", status: "owned" }),
      lesson("loops", { title: "Loops", cluster: "basics", status: "active" }),
    ]);

    const withCodes = formatLearnCourseMaterial(tree, [], new Map([["vars", "9c41e07b"]]));
    expect(withCodes).toContain(
      "After each lesson stands its code (for buildsOn) and what the learner showed there.",
    );
    expect(withCodes).toContain("- Variables [9c41e07b]: passed alone");
    expect(withCodes).toContain("- Loops: no result");

    const withoutCodes = formatLearnCourseMaterial(tree, []);
    expect(withoutCodes).toContain("After each lesson stands what the learner showed there.");
    expect(withoutCodes).toContain("- Variables: passed alone");
  });
});

describe("learnConnectedFingerprintText", () => {
  const tree = course([
    lesson("a", { lessonId: "id-a", status: "owned", cluster: "basics", kind: "article" }),
    lesson("b", { lessonId: "id-b", readiness: "planned", prerequisites: ["a"], parentSlug: "a" }),
  ]);
  const fingerprint = learnConnectedFingerprintText(
    learnConnectedCoursePicture(tree, new Map([["a", "0123abcd"]])),
  );
  const reversedKeys = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(reversedKeys)
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value)
              .reverse()
              .map(([key, v]) => [key, reversedKeys(v)]),
          )
        : value;

  it("stays the same when only results, identities, or key order change", () => {
    const rerun = course([
      lesson("a", {
        lessonId: "other-a",
        status: "active",
        testedOut: false,
        cluster: "basics",
        kind: "article",
      }),
      lesson("b", {
        status: "verified",
        readiness: "planned",
        prerequisites: ["a"],
        parentSlug: "a",
      }),
    ]);
    const picture = learnConnectedCoursePicture(rerun, new Map([["b", "ffffffff"]]));

    expect(learnConnectedFingerprintText(picture)).toBe(fingerprint);
    expect(learnConnectedFingerprintText(reversedKeys(picture) as typeof picture)).toBe(
      fingerprint,
    );
  });

  it("changes when a lesson is written or renamed", () => {
    const written = course([tree.nodes[0]!, { ...tree.nodes[1]!, readiness: "ready" }]);
    const renamed = course([{ ...tree.nodes[0]!, title: "Cells" }, tree.nodes[1]!]);

    expect(learnConnectedFingerprintText(learnConnectedCoursePicture(written, new Map()))).not.toBe(
      fingerprint,
    );
    expect(learnConnectedFingerprintText(learnConnectedCoursePicture(renamed, new Map()))).not.toBe(
      fingerprint,
    );
  });
});
