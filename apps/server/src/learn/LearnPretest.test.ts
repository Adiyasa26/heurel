// oxlint-disable effecttsgo/node-builtin-import -- tests build real temp course workspaces and inspect SQLite state rows on disk
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AuthFilesystemReadScope, AuthFilesystemWriteScope } from "@heurel/contracts/auth";
import { CLIENT_GUARDED_RPC_SCOPES } from "@heurel/contracts/clientRpcPermissions";
import type { LearnDataFigureSpec } from "@heurel/contracts/learn";
import { WS_METHODS } from "@heurel/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import * as LearnCourseResults from "./LearnCourseResults.ts";
import { LearnInvalidRequestError, LearnOtherResultsError } from "./LearnErrors.ts";
import * as LearnFileVerifier from "./LearnFileVerifier.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import {
  createTables,
  FULL_HISTORY,
  importRecords,
  readView,
  syncLessons,
  writeSave,
} from "./learnProgressRows.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";
import * as LearnSafetyCopies from "./LearnSafetyCopies.ts";
import * as LearnService from "./LearnService.ts";
import {
  MAX_PRETEST_QUESTIONS,
  sampleLearnPretest,
  sampleLearnUnlockCheck,
  type LearnPretestCandidateNode,
} from "./learnPretest.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const isLearnInvalidRequestError = Schema.is(LearnInvalidRequestError);
const isLearnOtherResultsError = Schema.is(LearnOtherResultsError);

const temporaryFolder = Effect.acquireRelease(
  Effect.sync(() =>
    NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-pretest-"))),
  ),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const writeText = (root: string, rel: string, content: string) => {
  const full = NodePath.join(root, rel);
  NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
  NodeFS.writeFileSync(full, content, "utf8");
};

const makeTestLayer = (home: string) =>
  Layer.mergeAll(
    LearnService.layerWithFileVerifier(LearnFileVerifier.layer),
    LearnCourseResults.layer,
    LearnProgressStore.layer,
    LearnSafetyCopies.layer,
    LearnOverlayService.layer,
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), home)), Layer.provide(platform));

const SAMPLE_FIGURE: LearnDataFigureSpec = {
  kind: "data-figure",
  id: "fig-bars",
  chartType: "bars",
  title: "Cache hit rate by size",
  question: "Which cache size crosses 80%?",
  unit: "%",
  altText: "Bar chart comparing cache hit rate across sizes",
  readFirstPrompt: "Which bar is tallest?",
  readFirstChoices: ["16 MB", "64 MB"],
  takeaway: "64 MB crosses 80%.",
  items: [
    { label: "16 MB", value: 45 },
    { label: "64 MB", value: 86 },
  ],
};

describe("Step 5-3: Optional course pretest (Check what I know)", () => {
  it("declares exact read/write authorization scopes for pretest RPCs", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.learnGetPretest)).toBe(AuthFilesystemReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.learnSubmitPretest)).toBe(AuthFilesystemWriteScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.learnGetUnlockCheck)).toBe(AuthFilesystemReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.learnUnlockByCheck)).toBe(AuthFilesystemWriteScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.learnDismissPretest)).toBe(
      AuthFilesystemWriteScope,
    );
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.learnSubmitPretest]).toBe(AuthFilesystemWriteScope);
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.learnDismissPretest]).toBe(
      AuthFilesystemWriteScope,
    );
  });

  it("samples 1-2 auto-gradable questions per eligible node, caps at 10, prioritizes figure-linked questions, and skips short-answer", () => {
    const nodes: LearnPretestCandidateNode[] = Array.from({ length: 7 }, (_, index) => ({
      slug: `concept-${index + 1}`,
      title: `Concept ${index + 1}`,
      cluster: index % 2 === 0 ? "ch-1" : "ch-2",
      kind: "quiz",
      cognitiveType: "concept",
      hasCheck: true,
      visualPrimitives: index === 2 ? [SAMPLE_FIGURE] : undefined,
      quiz: {
        passThreshold: 0.9,
        questions: [
          {
            id: `q-short-${index + 1}`,
            kind: "short-answer",
            prompt: "Explain in your own words.",
            sampleAnswer: "Secret explanation",
            explanation: "Should never leak",
          },
          {
            id: "too-many-selections",
            kind: "multi-choice",
            prompt: "Select all that apply.",
            options: Array.from({ length: 22 }, (_, i) => String(i)),
            correctIndices: Array.from({ length: 21 }, (_, i) => i),
            explanation: "Cannot submit all 21 correct choices.",
          },
          {
            id: `q-plain-${index + 1}`,
            kind: "single-choice",
            prompt: `Plain question ${index + 1}`,
            options: ["Wrong", "Right"],
            correctIndices: [1],
            explanation: "Plain explanation",
          },
          {
            id: `q-fig-${index + 1}`,
            kind: "multi-choice",
            prompt: `Figure question ${index + 1}`,
            options: ["A", "B", "C"],
            correctIndices: [0, 2],
            ...(index === 2 ? { figureId: SAMPLE_FIGURE.id } : {}),
            explanation: "Figure explanation",
          },
          {
            id: `q-third-${index + 1}`,
            kind: "single-choice",
            prompt: `Third question ${index + 1}`,
            options: ["One", "Two"],
            correctIndices: [0],
            explanation: "Third explanation",
          },
        ],
      },
    }));

    expect(sampleLearnUnlockCheck(nodes).questions[0]?.questionId).toBe("q-plain-1");
    const sample = sampleLearnPretest(nodes, [{ id: "ch-1" }, { id: "ch-2" }]);
    expect(sample.available).toBe(true);
    expect(sample.eligibleNodeCount).toBe(nodes.length);
    expect(sample.questions).toHaveLength(MAX_PRETEST_QUESTIONS);

    // Every sampled question is single-choice or multi-choice and redacts answer fields.
    for (const question of sample.questions) {
      expect(["single-choice", "multi-choice"]).toContain(question.kind);
      expect("correctIndices" in question).toBe(false);
      expect("sampleAnswer" in question).toBe(false);
      expect("explanation" in question).toBe(false);
    }

    // Node with linked figure is visited first in its cluster and attaches the figure.
    expect(sample.questions[0]?.nodeSlug).toBe("concept-3");
    expect(sample.questions[0]?.questionId).toBe("q-fig-3");
    expect(sample.questions[0]?.figure?.id).toBe(SAMPLE_FIGURE.id);

    // At most 2 questions per node.
    const countsByNode = new Map<string, number>();
    for (const question of sample.questions) {
      countsByNode.set(question.nodeSlug, (countsByNode.get(question.nodeSlug) ?? 0) + 1);
    }
    for (const count of countsByNode.values()) {
      expect(count).toBeLessThanOrEqual(2);
    }
  });

  it.live(
    "tests out eligible memory/concept nodes, excludes procedure/design and concept nodes locked behind procedure, redacts answers, enforces resultsKey, and persists lesson UUIDs across renames",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "mixed-course");
        const home = NodePath.join(folder, "home");

        writeText(
          root,
          "course/tree.json",
          JSON.stringify(
            {
              id: "mixed-pretest",
              title: "Mixed Pretest Course",
              clusters: [
                { id: "basics", title: "Basics" },
                { id: "advanced", title: "Advanced" },
              ],
              nodes: [
                {
                  slug: "mem-intro",
                  title: "Memory Intro",
                  kind: "quiz",
                  cognitiveType: "memory",
                  cluster: "basics",
                  prerequisites: [],
                },
                {
                  slug: "concept-next",
                  title: "Concept Next",
                  kind: "quiz",
                  cognitiveType: "concept",
                  cluster: "basics",
                  prerequisites: ["mem-intro"],
                },
                {
                  slug: "hands-on-lab",
                  title: "Hands-On Lab",
                  kind: "practice",
                  cognitiveType: "procedure",
                  cluster: "basics",
                  prerequisites: ["mem-intro"],
                },
                {
                  slug: "concept-behind-lab",
                  title: "Concept Behind Lab",
                  kind: "quiz",
                  cognitiveType: "concept",
                  cluster: "advanced",
                  prerequisites: ["hands-on-lab"],
                },
                {
                  slug: "design-project",
                  title: "Design Project",
                  kind: "practice",
                  cognitiveType: "design",
                  cluster: "advanced",
                  prerequisites: ["hands-on-lab"],
                },
              ],
            },
            null,
            2,
          ),
        );

        writeText(
          root,
          "course/nodes/mem-intro/material.md",
          [
            "---",
            "title: Memory Intro",
            "kind: quiz",
            "cognitiveType: memory",
            "visualPrimitives:",
            `  - ${JSON.stringify(SAMPLE_FIGURE)}`,
            "quiz:",
            "  passThreshold: 0.9",
            "  questions:",
            "    - id: q-mem-short",
            "      kind: short-answer",
            "      prompt: Describe caching in prose.",
            "      sampleAnswer: Secret sample answer",
            "      explanation: Secret short explanation",
            "    - id: q-mem-1",
            "      kind: single-choice",
            "      prompt: Which cache size crosses 80%?",
            "      figureId: fig-bars",
            "      options:",
            "        - 16 MB",
            "        - 64 MB",
            "      correctIndices: [1]",
            "      explanation: Secret explanation for 64 MB",
            "---",
            "",
            "# Memory Intro",
            "",
            "Memory basics content.",
          ].join("\n"),
        );

        writeText(
          root,
          "course/nodes/concept-next/material.md",
          [
            "---",
            "title: Concept Next",
            "kind: quiz",
            "cognitiveType: concept",
            "prerequisites:",
            "  - mem-intro",
            "quiz:",
            "  passThreshold: 0.9",
            "  questions:",
            "    - id: q-concept-1",
            "      kind: multi-choice",
            "      prompt: Select valid eviction policies.",
            "      options:",
            "        - LRU",
            "        - Random",
            "        - LFU",
            "      correctIndices: [0, 2]",
            "      explanation: Secret eviction explanation",
            "---",
            "",
            "# Concept Next",
            "",
            "Concept basics content.",
          ].join("\n"),
        );

        writeText(
          root,
          "course/nodes/hands-on-lab/material.md",
          [
            "---",
            "title: Hands-On Lab",
            "kind: practice",
            "cognitiveType: procedure",
            "prerequisites:",
            "  - mem-intro",
            "check:",
            "  command: node checks/lab.mjs",
            "---",
            "",
            "# Hands-On Lab",
            "",
            "Hands-on procedure exercise.",
          ].join("\n"),
        );

        writeText(
          root,
          "course/nodes/concept-behind-lab/material.md",
          [
            "---",
            "title: Concept Behind Lab",
            "kind: quiz",
            "cognitiveType: concept",
            "prerequisites:",
            "  - hands-on-lab",
            "quiz:",
            "  passThreshold: 0.9",
            "  questions:",
            "    - id: q-behind-1",
            "      kind: single-choice",
            "      prompt: What unlocks this lesson?",
            "      options:",
            "        - Passing the lab",
            "        - Skipping everything",
            "      correctIndices: [0]",
            "      explanation: Must pass lab first",
            "---",
            "",
            "# Concept Behind Lab",
            "",
            "Depends on hands-on lab.",
          ].join("\n"),
        );

        writeText(
          root,
          "course/nodes/design-project/material.md",
          [
            "---",
            "title: Design Project",
            "kind: practice",
            "cognitiveType: design",
            "prerequisites:",
            "  - hands-on-lab",
            "check:",
            "  command: node checks/design.mjs",
            "---",
            "",
            "# Design Project",
            "",
            "Hands-on design exercise.",
          ].join("\n"),
        );

        writeText(root, "checks/lab.mjs", 'console.log("ok");\n');
        writeText(root, "checks/design.mjs", 'console.log("ok");\n');

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const initialTree = yield* learn.openCourse({ workspaceRoot: root });
          expect(initialTree.pretestAvailable).toBe(true);
          expect(initialTree.pretest).toBeUndefined();

          const blocked = {
            workspaceRoot: root,
            nodeSlug: "concept-behind-lab",
            resultsKey: initialTree.resultsKey,
          };
          const preview = yield* learn.readNode(blocked);
          expect(preview).toMatchObject({ previewOnly: true, canUnlockByCheck: false });
          expect(preview.blockingPrerequisites?.map((entry) => entry.slug)).toEqual([
            "mem-intro",
            "hands-on-lab",
          ]);
          expect(
            yield* Effect.flip(
              learn.unlockByCheck({
                ...blocked,
                sampleRevision: "fake",
                answers: [],
                unassisted: true,
              }),
            ),
          ).toMatchObject({ reason: "hands-on-prerequisite-required" });
          expect(
            yield* Effect.flip(learn.markRead({ ...blocked, nodeSlug: "hands-on-lab" })),
          ).toMatchObject({ reason: "node-locked" });

          const pretest = yield* learn.getPretest({ workspaceRoot: root });
          expect(pretest.available).toBe(true);
          expect(pretest.handsOnNodeCount).toBe(2);
          expect(pretest.eligibleNodeCount).toBe(3);
          expect(pretest.questions).toHaveLength(3);
          // No short-answer question sampled and zero answer fields leaked.
          expect(pretest.questions.some((q) => q.questionId === "q-mem-short")).toBe(false);
          const serialized = JSON.stringify(pretest);
          expect(serialized).not.toContain("correctIndices");
          expect(serialized).not.toContain("sampleAnswer");
          expect(serialized).not.toContain("Secret explanation");
          const figure = pretest.questions.find((q) => q.questionId === "q-mem-1")?.figure;
          expect(figure?.id).toBe("fig-bars");
          expect(figure?.readFirstPrompt).toBe(SAMPLE_FIGURE.readFirstPrompt);
          expect(figure).not.toHaveProperty("takeaway");

          // Case #22: Stale resultsKey is refused with zero partial write.
          const staleExit = yield* Effect.exit(
            learn.submitPretest({
              workspaceRoot: root,
              resultsKey: "stale-results-key",
              sampleRevision: pretest.sampleRevision,
              answers: [
                { nodeSlug: "mem-intro", questionId: "q-mem-1", selectedIndices: [1] },
                { nodeSlug: "concept-next", questionId: "q-concept-1", selectedIndices: [0, 2] },
              ],
            }),
          );
          expect(staleExit._tag).toBe("Failure");
          if (staleExit._tag === "Failure") {
            expect(
              staleExit.cause.reasons.some(
                (r) => r._tag === "Fail" && isLearnOtherResultsError(r.error),
              ),
            ).toBe(true);
          }
          const afterStaleTree = yield* learn.getTree({ workspaceRoot: root });
          expect(afterStaleTree.pretest).toBeUndefined();
          expect(
            afterStaleTree.nodes.find((n) => n.slug === "mem-intro")?.testedOut,
          ).toBeUndefined();

          // Even a correction to the key alone can change the grade under identical question IDs.
          const material = NodePath.join(root, "course/nodes/mem-intro/material.md");
          const original = NodeFS.readFileSync(material, "utf8");
          NodeFS.writeFileSync(
            material,
            original.replace("correctIndices: [1]", "correctIndices: [0]"),
          );
          const refused = yield* Effect.flip(
            learn.submitPretest({
              workspaceRoot: root,
              resultsKey: initialTree.resultsKey,
              sampleRevision: pretest.sampleRevision,
              answers: [{ nodeSlug: "mem-intro", questionId: "q-mem-1", selectedIndices: [0] }],
            }),
          );
          expect(refused).toMatchObject({ reason: "pretest-changed" });
          const unchanged = yield* learn.getTree({ workspaceRoot: root });
          expect(unchanged.pretest).toBeUndefined();
          expect(unchanged.nodes.some((node) => node.testedOut)).toBe(false);
          NodeFS.writeFileSync(material, original);

          // Cases #19 & #20: Answer all 3 questions correctly (including concept behind procedure).
          const submitted = yield* learn.submitPretest({
            workspaceRoot: root,
            resultsKey: initialTree.resultsKey,
            sampleRevision: pretest.sampleRevision,
            answers: [
              { nodeSlug: "mem-intro", questionId: "q-mem-1", selectedIndices: [1] },
              { nodeSlug: "concept-next", questionId: "q-concept-1", selectedIndices: [0, 2] },
              { nodeSlug: "concept-behind-lab", questionId: "q-behind-1", selectedIndices: [0] },
            ],
          });

          expect(submitted.score).toBe(1);
          expect(submitted.correctCount).toBe(3);
          expect(submitted.totalCount).toBe(3);
          // mem-intro and concept-next are tested out; concept-behind-lab stays locked!
          expect(submitted.testedOutSlugs).toEqual(["mem-intro", "concept-next"]);
          expect(submitted.handsOnSlugs).toEqual(["hands-on-lab", "design-project"]);

          const nodeBySlug = new Map(submitted.tree.nodes.map((node) => [node.slug, node]));
          expect(nodeBySlug.get("mem-intro")?.status).toBe("owned");
          expect(nodeBySlug.get("mem-intro")?.testedOut).toBe(true);
          expect(nodeBySlug.get("concept-next")?.status).toBe("owned");
          expect(nodeBySlug.get("concept-next")?.testedOut).toBe(true);
          // Procedure stays active (never tested out), and concept behind it stays locked!
          expect(nodeBySlug.get("hands-on-lab")?.status).toBe("active");
          expect(nodeBySlug.get("hands-on-lab")?.testedOut).toBeUndefined();
          expect(nodeBySlug.get("concept-behind-lab")?.status).toBe("locked");
          expect(nodeBySlug.get("concept-behind-lab")?.testedOut).toBeUndefined();
          expect(nodeBySlug.get("design-project")?.status).toBe("locked");
          expect(submitted.tree.pretest?.status).toBe("completed");
          expect(submitted.tree.pretest?.testedOutSlugs).toEqual(["mem-intro", "concept-next"]);

          // Verify SQLite state.data stores lesson UUIDs (not raw slugs).
          const sqlitePath = NodePath.join(root, ".heurel-learn", "progress.sqlite");
          const db = new NodeSqlite.DatabaseSync(sqlitePath, { readOnly: true });
          try {
            const stateRow = db.prepare("SELECT data FROM state WHERE id = 1").get() as {
              data: string;
            };
            const parsedState = JSON.parse(stateRow.data) as {
              pretest?: { testedOutLessonIds?: string[]; testedOutSlugs?: string[] };
            };
            expect(parsedState.pretest?.testedOutSlugs).toBeUndefined();
            expect(parsedState.pretest?.testedOutLessonIds).toHaveLength(2);
            expect(parsedState.pretest?.testedOutLessonIds).not.toContain("mem-intro");
            expect(parsedState.pretest?.testedOutLessonIds).not.toContain("concept-next");
          } finally {
            db.close();
          }

          const lab = yield* learn.runCheck({
            workspaceRoot: root,
            nodeSlug: "hands-on-lab",
            resultsKey: submitted.tree.resultsKey,
          });
          expect(lab.status).toBe("owned");
          const updated = yield* learn.getPretest({ workspaceRoot: root });
          expect(updated.handsOnNodeCount).toBe(1);
          const repeated = yield* learn.submitPretest({
            workspaceRoot: root,
            resultsKey: submitted.tree.resultsKey,
            sampleRevision: updated.sampleRevision,
            answers: [],
          });
          expect(repeated.handsOnSlugs).toEqual(["design-project"]);

          // Rename mem-intro -> mem-intro-renamed and verify lesson_id mapping follows the rename!
          const treeJsonPath = NodePath.join(root, "course/tree.json");
          const rawTree = JSON.parse(NodeFS.readFileSync(treeJsonPath, "utf8")) as {
            nodes: Array<{ slug: string; prerequisites: string[]; id?: string }>;
          };
          const memLessonId = nodeBySlug.get("mem-intro")?.lessonId;
          expect(memLessonId).toBeDefined();
          for (const node of rawTree.nodes) {
            if (node.slug === "mem-intro") {
              node.slug = "mem-intro-renamed";
              if (memLessonId !== undefined) {
                node.id = memLessonId;
              }
            }
            node.prerequisites = node.prerequisites.map((p) =>
              p === "mem-intro" ? "mem-intro-renamed" : p,
            );
          }
          NodeFS.writeFileSync(treeJsonPath, JSON.stringify(rawTree, null, 2), "utf8");
          NodeFS.renameSync(
            NodePath.join(root, "course/nodes/mem-intro"),
            NodePath.join(root, "course/nodes/mem-intro-renamed"),
          );

          const renamedTree = yield* learn.getTree({ workspaceRoot: root });
          expect(renamedTree.pretest?.testedOutSlugs).toContain("mem-intro-renamed");
          expect(renamedTree.pretest?.testedOutSlugs).not.toContain("mem-intro");
        }).pipe(Effect.provide(makeTestLayer(home)));
      }),
  );

  it.live(
    "shows only a teaser until an unassisted check clears the entire prerequisite chain",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "locked");
        const nodes = Array.from({ length: 10 }, (_, i) => ({
          slug: "quiz-" + i,
          title: "Lesson " + i,
          kind: "quiz",
          cognitiveType: "memory",
          cluster: "basics",
          prerequisites: i === 0 ? [] : ["quiz-" + (i - 1)],
        }));
        writeText(
          root,
          "course/tree.json",
          JSON.stringify({
            id: "locked",
            title: "Locked lessons",
            clusters: [{ id: "basics", title: "Basics" }],
            nodes: [
              ...nodes,
              { slug: "target", title: "Target", kind: "article", prerequisites: ["quiz-9"] },
              { slug: "practice", title: "Practice", kind: "practice", prerequisites: ["quiz-9"] },
            ],
          }),
        );
        for (const node of nodes) {
          writeText(
            root,
            "course/nodes/" + node.slug + "/material.md",
            [
              "---",
              "kind: quiz",
              "cognitiveType: memory",
              "quiz:",
              "  passThreshold: 0.9",
              "  questions:",
              "    - id: q",
              "      kind: single-choice",
              "      prompt: Which option matches the diagram?",
              "      options:",
              "        - First",
              "        - Second",
              "      correctIndices: [1]",
              "      explanation: Secret answer",
              "---",
              "# " + node.title,
              "",
              "Read the comparison before choosing.",
            ].join("\n"),
          );
        }
        writeText(
          root,
          "course/nodes/target/material.md",
          [
            "---",
            "kind: article",
            "cue: " + "a".repeat(620),
            "---",
            "# Target",
            "",
            "Private lesson content.",
          ].join("\n"),
        );
        writeText(
          root,
          "course/nodes/practice/material.md",
          [
            "---",
            "kind: practice",
            "exercise: exercises/private.ts",
            "check:",
            "  command: node checks/verify.mjs",
            "visualPrimitives:",
            "  - " + JSON.stringify(SAMPLE_FIGURE),
            "---",
            "# Practice",
            "",
            "Try a comparison.",
            "",
            "Private steps.",
          ].join("\n"),
        );
        writeText(root, "checks/verify.mjs", 'console.log("ok");');
        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          yield* learn.openCourse({ workspaceRoot: root });
          const target = { workspaceRoot: root, nodeSlug: "target" };
          const preview = yield* learn.readNode(target);
          expect(preview.previewOnly).toBe(true);
          expect(preview.teaser).toHaveLength(600);
          expect(preview.canUnlockByCheck).toBe(true);
          expect(preview.blockingPrerequisites?.map((entry) => entry.slug)).toEqual(
            nodes.map((n) => n.slug),
          );
          for (const nodeSlug of ["target", "practice", "quiz-9"]) {
            const input = { ...target, nodeSlug };
            const doc = yield* learn.readNode(input);
            expect(doc).toMatchObject({
              status: "locked",
              previewOnly: true,
              zoomContent: { material: "", sheet: "" },
              baseMaterial: "",
              activePatches: [],
              pendingProposals: [],
              orphanedPatches: [],
              hints: [],
            });
            for (const field of [
              "quiz",
              "wager",
              "steps",
              "checkSpec",
              "fileCheck",
              "visualCheck",
              "visualPrimitives",
              "glossary",
              "exercisePath",
              "assessmentCapability",
            ])
              expect(doc).not.toHaveProperty(field);
            expect(JSON.stringify(doc)).not.toMatch(/Private|Secret|verify.mjs|private.ts/);
            expect(yield* Effect.flip(learn.markRead(input))).toMatchObject({
              reason: "node-locked",
            });
          }
          const practiceRef = { ...target, nodeSlug: "practice" };
          const check = yield* learn.getUnlockCheck(practiceRef);
          expect(check.questions).toHaveLength(10);
          expect(JSON.stringify(check)).not.toMatch(
            /correctIndices|sampleAnswer|explanation|Secret/,
          );
          const answers = check.questions.map(({ nodeSlug, questionId }, i) => ({
            nodeSlug,
            questionId,
            selectedIndices: [i === 0 ? 0 : 1],
          }));
          yield* learn.dismissPretest({ workspaceRoot: root });
          const db = new NodeSqlite.DatabaseSync(
            NodePath.join(root, ".heurel-learn", "progress.sqlite"),
          );
          try {
            db.prepare("UPDATE course SET results_key = ?").run("other-progress");
          } finally {
            db.close();
          }
          expect(
            yield* Effect.flip(
              learn.unlockByCheck({
                ...practiceRef,
                sampleRevision: check.sampleRevision,
                answers,
                unassisted: true,
              }),
            ),
          ).toMatchObject({ reason: "unlock-check-changed" });
          const fresh = yield* learn.getUnlockCheck(practiceRef);
          const attempt = {
            ...practiceRef,
            resultsKey: "other-progress",
            sampleRevision: fresh.sampleRevision,
            answers,
            unassisted: true,
          };
          expect(
            yield* Effect.flip(learn.unlockByCheck({ ...attempt, unassisted: false })),
          ).toMatchObject({ reason: "unlock-check-failed" });
          expect(
            yield* Effect.flip(learn.unlockByCheck({ ...attempt, answers: answers.slice(0, 9) })),
          ).toMatchObject({ reason: "unlock-check-failed" });
          expect(
            yield* Effect.flip(learn.unlockByCheck({ ...attempt, sampleRevision: "stale" })),
          ).toMatchObject({ reason: "unlock-check-changed" });
          expect((yield* learn.getTree(target)).nodes.some((n) => n.testedOut || n.readAt)).toBe(
            false,
          );
          const results = yield* LearnCourseResults.LearnCourseResults;
          const courseUid = (yield* learn.getTree(target)).courseUid!;
          const revision = results.currentRevision(courseUid);
          const updated = yield* learn.unlockByCheck(attempt);
          expect(results.currentRevision(courseUid)).toBe(revision + 1);
          expect(updated.nodes.filter((n) => n.testedOut)).toHaveLength(10);
          expect(updated.nodes.find((n) => n.slug === "practice")?.status).toBe("active");
          expect(updated.nodes.find((n) => n.slug === "target")?.status).toBe("stub");
          expect(updated.pretest?.status).toBe("dismissed");
          expect((yield* learn.readNode(target)).baseMaterial).toContain("Private lesson content.");
          const practice = yield* learn.readNode({ ...target, nodeSlug: "practice" });
          expect(practice.exercisePath).toBe("exercises/private.ts");
          expect(practice.visualPrimitives).toHaveLength(1);
          expect(practice.checkSpec).toBeDefined();

          // Redo can relock a lesson the learner already passed directly.
          const redo = { workspaceRoot: root, clusterId: "basics" };
          yield* learn.redoCluster(redo);
          const second = { workspaceRoot: root, nodeSlug: "quiz-1" };
          yield* learn.unlockByCheck({
            ...second,
            sampleRevision: (yield* learn.getUnlockCheck(second)).sampleRevision,
            answers: [{ nodeSlug: "quiz-0", questionId: "q", selectedIndices: [1] }],
            unassisted: true,
          });
          const earned = yield* learn.recordExternalCheck({
            ...second,
            passed: true,
            verifier: "quiz",
            score: 1,
            summary: "Passed directly.",
          });
          expect(earned.status).toBe("owned");
          yield* learn.redoCluster(redo);
          expect((yield* learn.readNode(second)).status).toBe("locked");
          yield* learn.unlockByCheck({
            ...attempt,
            sampleRevision: (yield* learn.getUnlockCheck(practiceRef)).sampleRevision,
          });
          const kept = yield* learn.readNode(second);
          expect(kept.testedOut).not.toBe(true);
          expect(kept.lastCheck).toEqual(earned.lastCheck);
        }).pipe(Effect.provide(makeTestLayer(NodePath.join(folder, "home"))));
      }),
  );

  it.live(
    "supports dismissPretest idempotently and refuses pretest on hands-on-only courses (< 2 eligible questions)",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const handsOnRoot = NodePath.join(folder, "hands-on-only");
        const dismissRoot = NodePath.join(folder, "dismiss-course");
        const home = NodePath.join(folder, "home");

        // Course with only hands-on lessons -> pretest unavailable.
        writeText(
          handsOnRoot,
          "course/tree.json",
          JSON.stringify(
            {
              id: "hands-on-only",
              title: "Hands-On Only",
              nodes: [
                {
                  slug: "lab-1",
                  title: "Lab 1",
                  kind: "practice",
                  cognitiveType: "procedure",
                  prerequisites: [],
                },
              ],
            },
            null,
            2,
          ),
        );
        writeText(
          handsOnRoot,
          "course/nodes/lab-1/material.md",
          [
            "---",
            "title: Lab 1",
            "kind: practice",
            "cognitiveType: procedure",
            "check:",
            "  command: node checks/lab.mjs",
            "---",
            "",
            "# Lab 1",
          ].join("\n"),
        );
        writeText(handsOnRoot, "checks/lab.mjs", 'console.log("ok");\n');

        // Course with 2 eligible questions for dismissPretest test.
        writeText(
          dismissRoot,
          "course/tree.json",
          JSON.stringify(
            {
              id: "dismiss-course",
              title: "Dismiss Course",
              nodes: [
                {
                  slug: "c-1",
                  title: "Concept 1",
                  kind: "quiz",
                  cognitiveType: "concept",
                  prerequisites: [],
                },
                {
                  slug: "c-2",
                  title: "Concept 2",
                  kind: "quiz",
                  cognitiveType: "concept",
                  prerequisites: [],
                },
              ],
            },
            null,
            2,
          ),
        );
        for (const n of [1, 2]) {
          writeText(
            dismissRoot,
            `course/nodes/c-${n}/material.md`,
            [
              "---",
              `title: Concept ${n}`,
              "kind: quiz",
              "cognitiveType: concept",
              "quiz:",
              "  passThreshold: 0.9",
              "  questions:",
              `    - id: q-${n}`,
              "      kind: single-choice",
              `      prompt: Question ${n}?`,
              "      options:",
              "        - Yes",
              "        - No",
              "      correctIndices: [0]",
              `      explanation: Explanation for concept ${n}.`,
              "---",
              "",
              `# Concept ${n}`,
              "",
              `Substantive lesson explanation for concept ${n}.`,
            ].join("\n"),
          );
        }

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;

          // Case #22a: Hands-on-only course has pretestAvailable unset and refuses submitPretest.
          const hoTree = yield* learn.openCourse({ workspaceRoot: handsOnRoot });
          expect(hoTree.pretestAvailable).toBeUndefined();
          const hoPretest = yield* learn.getPretest({ workspaceRoot: handsOnRoot });
          expect(hoPretest.available).toBe(false);
          expect(hoPretest.questions).toEqual([]);
          const unavailableExit = yield* Effect.exit(
            learn.submitPretest({
              workspaceRoot: handsOnRoot,
              resultsKey: hoTree.resultsKey,
              sampleRevision: hoPretest.sampleRevision,
              answers: [],
            }),
          );
          expect(unavailableExit._tag).toBe("Failure");
          if (unavailableExit._tag === "Failure") {
            expect(
              unavailableExit.cause.reasons.some(
                (r) =>
                  r._tag === "Fail" &&
                  isLearnInvalidRequestError(r.error) &&
                  r.error.reason === "pretest-unavailable",
              ),
            ).toBe(true);
          }

          // Case #21: Skip pretest dismisses cleanly and allows taking it later via submitPretest.
          const openTree = yield* learn.openCourse({ workspaceRoot: dismissRoot });
          expect(openTree.pretestAvailable).toBe(true);
          const dismissedTree = yield* learn.dismissPretest({
            workspaceRoot: dismissRoot,
            resultsKey: openTree.resultsKey,
          });
          expect(dismissedTree.pretest?.status).toBe("dismissed");
          expect(dismissedTree.pretest?.testedOutSlugs).toEqual([]);

          // Submitting later transitions dismissed -> completed.
          const reopened = yield* learn.getPretest({ workspaceRoot: dismissRoot });
          const completed = yield* learn.submitPretest({
            workspaceRoot: dismissRoot,
            resultsKey: dismissedTree.resultsKey,
            sampleRevision: reopened.sampleRevision,
            answers: [{ nodeSlug: "c-1", questionId: "q-1", selectedIndices: [0] }],
          });
          expect(completed.testedOutSlugs).toEqual(["c-1"]);
          expect(completed.tree.pretest?.status).toBe("completed");
          // c-1 qualified (1/1 = 100%) even though overall pretest score was 0.5!
          expect(completed.score).toBe(0.5);
          expect(completed.tree.nodes.find((n) => n.slug === "c-1")?.status).toBe("owned");
          expect(completed.tree.nodes.find((n) => n.slug === "c-2")?.status).toBe("active");

          // Calling dismissPretest after completion never overwrites completed status.
          const afterDismissCompleted = yield* learn.dismissPretest({
            workspaceRoot: dismissRoot,
            resultsKey: completed.tree.resultsKey,
          });
          expect(afterDismissCompleted.pretest?.status).toBe("completed");
          expect(afterDismissCompleted.pretest?.testedOutSlugs).toEqual(["c-1"]);
          const c1Doc = yield* learn.readNode({ workspaceRoot: dismissRoot, nodeSlug: "c-1" });
          expect(c1Doc.lastCheck?.output).toBe("Course pretest passed (100%).");
        }).pipe(Effect.provide(makeTestLayer(home)));
      }),
  );

  it("skips non-check article nodes and questions exceeding RPC contract length bounds", () => {
    const sample = sampleLearnPretest([
      {
        slug: "article-with-quiz",
        title: "Article With Quiz",
        kind: "article",
        cognitiveType: "concept",
        hasCheck: false,
        quiz: {
          passThreshold: 0.9,
          questions: [
            {
              id: "q-art",
              kind: "single-choice",
              prompt: "Article question?",
              options: ["A", "B"],
              correctIndices: [0],
              explanation: "Expl",
            },
          ],
        },
      },
      {
        slug: "oversized-node",
        title: "Oversized Node",
        kind: "quiz",
        cognitiveType: "concept",
        hasCheck: true,
        quiz: {
          passThreshold: 0.9,
          questions: [
            {
              id: "q".repeat(129),
              kind: "single-choice",
              prompt: "Too long ID",
              options: ["A", "B"],
              correctIndices: [0],
              explanation: "Expl",
            },
            {
              id: "q-long-prompt",
              kind: "single-choice",
              prompt: "p".repeat(2001),
              options: ["A", "B"],
              correctIndices: [0],
              explanation: "Expl",
            },
            {
              id: "q-long-option",
              kind: "single-choice",
              prompt: "Too long option",
              options: ["A", "o".repeat(501)],
              correctIndices: [0],
              explanation: "Expl",
            },
            {
              id: "q-ok-1",
              kind: "single-choice",
              prompt: "Valid 1",
              options: ["A", "B"],
              correctIndices: [0],
              explanation: "Expl",
            },
            {
              id: "q-ok-2",
              kind: "single-choice",
              prompt: "Valid 2",
              options: ["C", "D"],
              correctIndices: [1],
              explanation: "Expl",
            },
          ],
        },
      },
    ]);
    expect(sample.available).toBe(true);
    expect(sample.questions.map((q) => q.questionId)).toEqual(["q-ok-1", "q-ok-2"]);
    expect(sample.questions.every((q) => q.nodeSlug === "oversized-node")).toBe(true);
  });

  it.live(
    "preserves directly-owned mastery and merges pretest.testedOutSlugs on repeat submissions",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "direct-mastery");
        const home = NodePath.join(folder, "home");

        writeText(
          root,
          "course/tree.json",
          JSON.stringify(
            {
              id: "direct-mastery",
              title: "Direct Mastery Course",
              nodes: [
                {
                  slug: "earned-node",
                  title: "Earned Node",
                  kind: "quiz",
                  cognitiveType: "concept",
                  prerequisites: [],
                },
                {
                  slug: "fresh-node",
                  title: "Fresh Node",
                  kind: "quiz",
                  cognitiveType: "concept",
                  prerequisites: [],
                },
                {
                  slug: "second-fresh",
                  title: "Second Fresh",
                  kind: "quiz",
                  cognitiveType: "concept",
                  prerequisites: [],
                },
              ],
            },
            null,
            2,
          ),
        );
        for (const [slug, title] of [
          ["earned-node", "Earned Node"],
          ["fresh-node", "Fresh Node"],
          ["second-fresh", "Second Fresh"],
        ] as const) {
          writeText(
            root,
            `course/nodes/${slug}/material.md`,
            [
              "---",
              `title: ${title}`,
              "kind: quiz",
              "cognitiveType: concept",
              "quiz:",
              "  passThreshold: 0.9",
              "  questions:",
              `    - id: q-${slug}`,
              "      kind: single-choice",
              `      prompt: Question for ${title}?`,
              "      options:",
              "        - Correct",
              "        - Wrong",
              "      correctIndices: [0]",
              `      explanation: Explanation for ${title}.`,
              "---",
              "",
              `# ${title}`,
              "",
              `Substantive lesson explanation for ${title}.`,
            ].join("\n"),
          );
        }

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const openTree = yield* learn.openCourse({ workspaceRoot: root });

          // Learner directly earns earned-node via regular quiz check (testedOut !== true).
          const earnedDoc = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "earned-node",
            passed: true,
            verifier: "quiz",
            score: 1,
            summary: "Passed regular quiz.",
            resultsKey: openTree.resultsKey,
          });
          expect(earnedDoc.status).toBe("owned");
          expect(earnedDoc.testedOut).toBeUndefined();

          // First pretest submission answers earned-node and fresh-node correctly.
          const { sampleRevision } = yield* learn.getPretest({ workspaceRoot: root });
          const first = yield* learn.submitPretest({
            workspaceRoot: root,
            resultsKey: openTree.resultsKey,
            sampleRevision,
            answers: [
              { nodeSlug: "earned-node", questionId: "q-earned-node", selectedIndices: [0] },
              { nodeSlug: "fresh-node", questionId: "q-fresh-node", selectedIndices: [0] },
            ],
          });
          // earned-node keeps direct mastery (not downgraded to testedOut), fresh-node is testedOut.
          expect(first.testedOutSlugs).toEqual(["fresh-node"]);
          expect(first.tree.nodes.find((n) => n.slug === "earned-node")?.testedOut).toBeUndefined();
          expect(first.tree.nodes.find((n) => n.slug === "earned-node")?.status).toBe("owned");
          expect(first.tree.nodes.find((n) => n.slug === "fresh-node")?.testedOut).toBe(true);

          // Repeat submission merges newly tested-out slugs with previously tested-out slugs.
          const second = yield* learn.submitPretest({
            workspaceRoot: root,
            resultsKey: first.tree.resultsKey,
            sampleRevision,
            answers: [
              { nodeSlug: "second-fresh", questionId: "q-second-fresh", selectedIndices: [0] },
            ],
          });
          expect(second.tree.pretest?.testedOutSlugs).toEqual(["fresh-node", "second-fresh"]);
        }).pipe(Effect.provide(makeTestLayer(home)));
      }),
  );

  it("persists pretest through importRecords, preserves hidden removed testedOutLessonIds, and deduplicates on replaceLesson", () => {
    const db = new NodeSqlite.DatabaseSync(":memory:");
    try {
      const savedAt = "2026-12-30T00:00:00.000Z";
      createTables(db, {
        uid: "11111111-1111-4111-8111-111111111111",
        courseId: "sql-pretest",
        version: LearnProgressStore.LEARN_PROGRESS_VERSION,
      });
      const alpha = { slug: "alpha", id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
      const beta = { slug: "beta", id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
      const gamma = { slug: "gamma", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
      syncLessons(db, [alpha, beta, gamma]);
      const importedRecords: LearnOverlayService.LearnProgressRecords = {
        progress: {
          version: 1,
          nodes: {
            alpha: { hintLevel: 0, checkHistory: [], testedOut: true },
            beta: { hintLevel: 0, checkHistory: [], testedOut: true },
          },
          pretest: {
            status: "completed",
            at: savedAt,
            score: 1,
            testedOutSlugs: ["alpha", "beta"],
          },
        },
        routes: { version: 1, routes: [] },
      };
      const overview = { title: "SQL Pretest", finished: 0, total: 3 };
      importRecords(db, importedRecords, overview, savedAt);

      const importedView = readView(db, { history: FULL_HISTORY });
      expect(importedView.progress.pretest?.testedOutSlugs).toEqual(["alpha", "beta"]);
      // The old slug must be free before another lesson can claim it by ID.
      syncLessons(db, [beta, gamma]);
      syncLessons(db, [{ ...gamma, slug: "alpha" }, beta]);
      const afterReuse = readView(db, { history: FULL_HISTORY });
      expect(afterReuse.lessonIds.get("alpha")).toBe(gamma.id);
      expect(afterReuse.progress.pretest?.testedOutSlugs).toEqual(["beta"]);

      writeSave(
        db,
        afterReuse,
        {
          progress: { ...afterReuse.progress, introSeenAt: "2026-12-30T01:00:00.000Z" },
          routes: afterReuse.routes,
        },
        overview,
        "2026-12-30T01:00:00.000Z",
      );
      const storedIds = () => {
        const row = db.prepare("SELECT data FROM state WHERE id = 1").get();
        const state = JSON.parse(String(row?.data)) as {
          pretest: { testedOutLessonIds: string[] };
        };
        return state.pretest.testedOutLessonIds;
      };
      expect(storedIds()).toEqual([beta.id, alpha.id]);

      // A pretest-only reference does not make a placeholder a studied lesson.
      db.prepare(
        "UPDATE state SET data = json_insert(data, '$.pretest.testedOutLessonIds[#]', ?) WHERE id = 1",
      ).run(gamma.id);
      syncLessons(db, [{ ...beta, slug: "alpha" }]);
      expect(readView(db).lessonIds.get("alpha")).toBe(beta.id);
      expect(storedIds()).toEqual([beta.id, alpha.id]);
    } finally {
      db.close();
    }
  });
});
