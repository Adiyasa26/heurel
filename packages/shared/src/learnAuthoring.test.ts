// oxlint-disable effecttsgo/node-builtin-import -- compares the embedded pack with the skill files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "@effect/vitest";
import { LearnNodeKind } from "@t3tools/contracts/learn";

import {
  buildLearnCourseAuthoringPrompt,
  LEARN_AUTHORING_PACK,
  type LearnGenerateCourseSpec,
} from "./learnAuthoring.ts";
import {
  LEARN_TREE_QUOTAS,
  measureLearnTreeShape,
  parseLearnNodeMarkdown,
  parseLearnTreeJson,
} from "./learnTree.ts";

const SKILL_DIR = NodeURL.fileURLToPath(
  new URL("../../../skills/t3-learn-author/", import.meta.url),
);

const listFiles = (dir: string, prefix = ""): ReadonlyArray<string> =>
  NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(NodePath.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );

const pack: Readonly<Record<string, string>> = LEARN_AUTHORING_PACK;

const templateOf = (form: string) => {
  const match = /^## Template\n\n(`{3,4})markdown[^\n]*\n([\s\S]*?)\n\1$/m.exec(pack[form] ?? "");
  return match?.[2] ?? "";
};

const baseSpec: LearnGenerateCourseSpec = {
  topic: "Rust ownership",
  level: "intermediate",
  size: "standard",
  includeExercises: true,
  mode: "create",
  workspaceRoot: "/work/rust",
};

describe("LEARN_AUTHORING_PACK", () => {
  it("matches skills/t3-learn-author/ byte for byte", () => {
    expect(Object.keys(pack).toSorted()).toEqual(listFiles(SKILL_DIR).toSorted());
    for (const [file, contents] of Object.entries(pack)) {
      const onDisk = NodeFS.readFileSync(NodePath.join(SKILL_DIR, file), "utf8").replace(
        /\r\n/g,
        "\n",
      );
      expect(contents, file).toBe(onDisk);
    }
  });

  it("ships a tree example that parses with every kind and cluster intact", () => {
    const json = /```json[^\n]*\n([\s\S]*?)\n```/.exec(pack["forms/tree.md"] ?? "")?.[1] ?? "";
    const raw: unknown = JSON.parse(json);
    const tree = parseLearnTreeJson(raw);
    expect(tree?.clusters).toHaveLength(json.match(/"color":/g)?.length ?? -1);
    expect(tree?.entries).toHaveLength(json.match(/"slug":/g)?.length ?? -1);
    expect(new Set(tree?.entries.map((entry) => entry.kind))).toEqual(
      new Set(LearnNodeKind.literals),
    );
    for (const entry of tree?.entries ?? []) {
      expect(entry, entry.slug).toMatchObject({
        kind: expect.any(String),
        cluster: expect.any(String),
      });
      expect(entry.title.length, entry.slug).toBeLessThanOrEqual(32);
      expect(entry.title, entry.slug).not.toMatch(/\b(?:and)\b|&/i);
      if (entry.kind === "hands-on" && entry.role !== "capstone") {
        expect(entry.prerequisites, entry.slug).toContain(entry.companionOf);
      }
    }
  });

  it("ships a tree example that meets the standard shape quotas it teaches", () => {
    const json = /```json[^\n]*\n([\s\S]*?)\n```/.exec(pack["forms/tree.md"] ?? "")?.[1] ?? "";
    const shape = measureLearnTreeShape(parseLearnTreeJson(JSON.parse(json))?.entries ?? []);
    const quota = LEARN_TREE_QUOTAS.standard;
    expect(shape.nodeCount).toBeGreaterThanOrEqual(quota.minNodes);
    expect(shape.nodeCount).toBeLessThanOrEqual(quota.maxNodes);
    expect(shape.depth).toBeGreaterThanOrEqual(quota.minDepth);
    expect(shape.fanOuts).toBeGreaterThanOrEqual(quota.minFanOuts);
    expect(shape.merges).toBeGreaterThanOrEqual(quota.minMerges);
    expect(shape.longestChain).toBeLessThanOrEqual(quota.maxChain);
    expect(pack["forms/tree.md"]).toContain(
      `${shape.nodeCount} nodes, ${shape.depth} deep, ${shape.fanOuts} fan-outs, ${shape.merges} merges, and no single-file run longer than ${shape.longestChain}`,
    );
  });

  it("ships a node template per kind whose frontmatter T3 Learn parses", () => {
    for (const kind of LearnNodeKind.literals) {
      const node = parseLearnNodeMarkdown(templateOf(`forms/${kind}.md`));
      expect(node.kind, kind).toBe(kind);
      expect(node.cluster, kind).toBeDefined();
      expect(node.icon, kind).toBeDefined();
      expect(node.cue, kind).not.toBe("");
    }
    const article = parseLearnNodeMarkdown(templateOf("forms/article.md"));
    expect(article.steps).toBeUndefined();
    expect(article.checkSpec).toBeUndefined();
    expect(article.exercise).toBeUndefined();
    const words = article.material.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(60);
    expect(words).toBeLessThanOrEqual(320);
    const quiz = parseLearnNodeMarkdown(templateOf("forms/quiz.md"));
    expect(quiz.quiz?.passThreshold).toBe(0.66);
    expect(quiz.quiz?.questions.map((question) => question.kind)).toEqual([
      "single-choice",
      "multi-choice",
      "short-answer",
    ]);
    expect(quiz.checkSpec).toBeUndefined();
    const handsOn = parseLearnNodeMarkdown(templateOf("forms/hands-on.md"));
    expect(handsOn.checkSpec).toBeDefined();
    expect(handsOn.steps?.length).toBeGreaterThanOrEqual(2);
    expect(handsOn.steps?.length).toBeLessThanOrEqual(4);
    expect(handsOn.hints).toHaveLength(4);
    expect(handsOn.twinRep?.checkSpec).toBeDefined();
    expect(handsOn.companionOf).toBe("display-trait");
  });
});

describe("buildLearnCourseAuthoringPrompt", () => {
  it("embeds the whole pack and names every node kind", () => {
    const prompt = buildLearnCourseAuthoringPrompt(baseSpec);
    for (const [file, contents] of Object.entries(pack)) {
      expect(prompt).toContain(`<t3-learn-author file="${file}">\n${contents.trimEnd()}\n`);
    }
    for (const kind of LearnNodeKind.literals) {
      expect(prompt).toContain(`\`${kind}\``);
    }
    for (const phrase of [
      "`course/LEARNING_TASTE.md`",
      "`course/nodes/<slug>/material.md`",
      "inline in `material.md` YAML frontmatter",
      "optional overrides and not needed by default",
      "No numeric prefixes such as `01-`",
      "Never touch `.t3learn/`",
      "Never touch `AGENTS.md`",
      "`learn_read_node`",
      "workspaceRoot `/work/rust`",
    ]) {
      expect(prompt, phrase).toContain(phrase);
    }
  });

  it("writes a fresh course on create and grows the existing one on expand", () => {
    const create = buildLearnCourseAuthoringPrompt(baseSpec);
    expect(create.startsWith("Author a T3 Learn course in `/work/rust` on: Rust ownership")).toBe(
      true,
    );
    expect(create).toContain("Write `course/LEARNING_TASTE.md`");
    expect(create).toContain("replace its tree and node files");

    const expand = buildLearnCourseAuthoringPrompt({
      ...baseSpec,
      mode: "expand",
      topic: "  Lifetimes  ",
      background: "Finished the ownership course.",
    });
    expect(
      expand.startsWith(
        "Expand the T3 Learn course in `/work/rust` with new material on: Lifetimes",
      ),
    ).toBe(true);
    expect(expand).toContain("What they already know: Finished the ownership course.");
    expect(expand).toContain("Update `course/LEARNING_TASTE.md`");
    expect(expand).toContain("Keep existing nodes, slugs, clusters, and the course id");
    expect(expand).not.toContain("replace its tree and node files");
  });

  it("adds onboarding context only when the spec carries it", () => {
    const plain = buildLearnCourseAuthoringPrompt(baseSpec);
    expect(plain).not.toContain("Their goal:");
    expect(plain).not.toContain("Starter challenge:");
    expect(plain).not.toContain("Practiced in:");

    const onboarded = buildLearnCourseAuthoringPrompt({
      ...baseSpec,
      outcome: "  Freelance bookkeeping  ",
      learnerClass: "switcher",
      surface: "desktop-app",
      appId: "excel",
      version: "16.0",
    });
    expect(onboarded).toContain("Their goal: Freelance bookkeeping\n");
    expect(onboarded).toContain("Starter challenge: a switcher who knows a neighbouring tool");
    expect(onboarded).toContain("Practiced in: a desktop app.");
    expect(onboarded).toContain("App: Microsoft Excel 16.0. Set `targetApp` to it");
    expect(onboarded).toContain("`target.appId` to `excel`");
    expect(buildLearnCourseAuthoringPrompt({ ...baseSpec, level: "beginner" })).toContain(
      "land a first win in Tier 0",
    );
    expect(
      buildLearnCourseAuthoringPrompt({ ...baseSpec, appId: "not-a-registered-app" }),
    ).not.toContain("Set `targetApp` to it");
  });

  it("sizes the course by its preset", () => {
    expect(buildLearnCourseAuthoringPrompt({ ...baseSpec, size: "quick" })).toContain(
      "`quick`: 8 to 14 nodes, at least 4 deep",
    );
    expect(buildLearnCourseAuthoringPrompt(baseSpec)).toContain(
      "`standard`: 18 to 32 nodes, at least 7 deep, with at least 4 fan-outs and 3 merges and no run longer than 3, in 2 to 4 clusters",
    );
    expect(buildLearnCourseAuthoringPrompt({ ...baseSpec, size: "deep" })).toContain(
      "`deep`: 32 to 48 nodes, at least 9 deep",
    );
  });

  it("asks for exercises and dry-run checks only when exercises are on", () => {
    const withExercises = buildLearnCourseAuthoringPrompt(baseSpec);
    expect(withExercises).toContain("### Toolchain first");
    expect(withExercises).toContain("`learn_run_check` with `recordProgress: false`");
    expect(withExercises).not.toContain("### No exercises");

    const readingOnly = buildLearnCourseAuthoringPrompt({ ...baseSpec, includeExercises: false });
    expect(readingOnly).toContain("### No exercises");
    expect(readingOnly).toContain("Leave out `exercise`, `check`, `hints`, and `twinRep`");
    expect(readingOnly).not.toContain("### Toolchain first");
    expect(readingOnly).not.toContain("`learn_run_check` with `recordProgress: false`");
  });
});
