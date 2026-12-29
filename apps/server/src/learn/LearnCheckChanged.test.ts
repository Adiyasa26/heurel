// oxlint-disable effecttsgo/node-builtin-import -- tests build real temp course workspaces and v1 SQLite fixtures on disk
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as ServerConfig from "../config.ts";
import * as LearnCourseResults from "./LearnCourseResults.ts";
import * as LearnFileVerifier from "./LearnFileVerifier.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";
import * as LearnSafetyCopies from "./LearnSafetyCopies.ts";
import * as LearnService from "./LearnService.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

const temporaryFolder = Effect.acquireRelease(
  Effect.sync(() =>
    NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-recheck-"))),
  ),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const writeText = (root: string, rel: string, content: string) => {
  const full = NodePath.join(root, rel);
  NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
  NodeFS.writeFileSync(full, content, "utf8");
};

const makeTestLayer = (home: string, fileWorker?: LearnFileVerifier.LearnFileWorker) => {
  const fileVerifierLayer =
    fileWorker === undefined
      ? LearnFileVerifier.layer
      : Layer.effect(
          LearnFileVerifier.LearnFileVerifier,
          LearnFileVerifier.makeWithWorker(fileWorker),
        );
  return Layer.mergeAll(
    LearnService.layerWithFileVerifier(fileVerifierLayer),
    LearnCourseResults.layer,
    LearnProgressStore.layer,
    LearnSafetyCopies.layer,
    LearnOverlayService.layer,
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), home)), Layer.provide(platform));
};

describe("Step 5-2: Changed since you passed and short recheck", () => {
  it.live(
    "ignores prose typos and learner exercise edits, flags check script edits, preserves prior pass and downstream locks on failed recheck, and clears on passing recheck",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "course");
        const home = NodePath.join(folder, "home");

        writeText(
          root,
          "course/tree.json",
          JSON.stringify(
            {
              id: "shell-course",
              title: "Shell Course",
              nodes: [
                { slug: "step-one", title: "Step One", kind: "hands-on", prerequisites: [] },
                {
                  slug: "step-two",
                  title: "Step Two",
                  kind: "hands-on",
                  prerequisites: ["step-one"],
                },
              ],
            },
            null,
            2,
          ),
        );
        const writeMaterial = (prose: string) =>
          writeText(
            root,
            "course/nodes/step-one/material.md",
            [
              "---",
              "title: Step One",
              "kind: hands-on",
              "exercise: exercises/solution.txt",
              "check:",
              "  cwd: exercises",
              "  command: node ../checks/check.mjs solution.txt",
              "---",
              "",
              "# Step One",
              "",
              prose,
            ].join("\n"),
          );
        writeMaterial("Initial lesson prose explaining the exercise clearly.");
        writeText(
          root,
          "course/nodes/step-two/material.md",
          [
            "---",
            "title: Step Two",
            "kind: hands-on",
            "prerequisites:",
            "  - step-one",
            "check:",
            "  command: node checks/check.mjs exercises/solution.txt",
            "---",
            "",
            "# Step Two",
            "",
            "Unlocked once Step One passes.",
          ].join("\n"),
        );
        writeText(root, "exercises/solution.txt", "ok\n");
        writeText(
          root,
          "checks/check.mjs",
          [
            'import fs from "node:fs";',
            'const text = fs.readFileSync(process.argv[2], "utf8").trim();',
            'if (text !== "ok") { console.error("Expected ok"); process.exit(1); }',
            'console.log("PASS");',
          ].join("\n"),
        );

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const initialTree = yield* learn.openCourse({ workspaceRoot: root });
          expect(initialTree.nodes.find((n) => n.slug === "step-two")?.status).toBe("locked");

          // Pass Step One cleanly.
          const passedDoc = yield* learn.runCheck({ workspaceRoot: root, nodeSlug: "step-one" });
          expect(passedDoc.status).toBe("owned");
          expect(passedDoc.checkChangedSincePass).toBeUndefined();
          expect(passedDoc.lastCheck?.passed).toBe(true);
          expect(passedDoc.lastCheck?.assessmentRevision).toMatch(/^sha256:/);

          const unlockedTree = yield* learn.getTree({ workspaceRoot: root });
          expect(unlockedTree.nodes.find((n) => n.slug === "step-two")?.status).toBe("active");

          // Case #14a: Prose typo fix in material.md keeps checkChangedSincePass false.
          writeMaterial("Updated lesson prose with a typo fix and clearer wording.");
          const afterProse = yield* learn.readNode({ workspaceRoot: root, nodeSlug: "step-one" });
          expect(afterProse.checkChangedSincePass).toBeUndefined();

          // Case #14b: Learner editing their own exercise file keeps checkChangedSincePass false.
          writeText(root, "exercises/solution.txt", "ok   \n");
          const afterExerciseEdit = yield* learn.readNode({
            workspaceRoot: root,
            nodeSlug: "step-one",
          });
          expect(afterExerciseEdit.checkChangedSincePass).toBeUndefined();

          // Case #15 (shell): Editing the check script flips checkChangedSincePass to true while preserving Gold.
          writeText(
            root,
            "checks/check.mjs",
            [
              'import fs from "node:fs";',
              'const text = fs.readFileSync(process.argv[2], "utf8").trim();',
              'if (text !== "v2-ok") { console.error("✗ Requires v2-ok"); process.exit(1); }',
              'console.log("✓ Matches v2-ok");',
            ].join("\n"),
          );
          const changedDoc = yield* learn.readNode({ workspaceRoot: root, nodeSlug: "step-one" });
          expect(changedDoc.status).toBe("owned");
          expect(changedDoc.checkChangedSincePass).toBe(true);

          const changedTree = yield* learn.getTree({ workspaceRoot: root });
          expect(changedTree.nodes.find((n) => n.slug === "step-one")?.checkChangedSincePass).toBe(
            true,
          );

          // Case #17: Failing a recheck preserves prior Gold pass, keeps downstream unlocked, and stores lastRecheckFailure.
          const failedRecheck = yield* learn.runCheck({
            workspaceRoot: root,
            nodeSlug: "step-one",
          });
          expect(failedRecheck.status).toBe("owned");
          expect(failedRecheck.lastCheck?.passed).toBe(true);
          expect(failedRecheck.lastRecheckFailure?.passed).toBe(false);
          expect(failedRecheck.lastRecheckFailure?.output).toContain("Requires v2-ok");
          expect(failedRecheck.checkChangedSincePass).toBe(true);

          const afterFailedRecheckTree = yield* learn.getTree({ workspaceRoot: root });
          expect(afterFailedRecheckTree.nodes.find((n) => n.slug === "step-one")?.status).toBe(
            "owned",
          );
          expect(afterFailedRecheckTree.nodes.find((n) => n.slug === "step-two")?.status).toBe(
            "active",
          );

          // keepsGold: an agent/assisted external pass on an owned node never clears the badge.
          const agentAttempt = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "step-one",
            passed: true,
            summary: "Agent looked at it",
            verifier: "agent",
          });
          expect(agentAttempt.attempt).toMatchObject({
            passed: true,
            output: "Agent looked at it",
          });
          expect(agentAttempt.status).toBe("owned");
          expect(agentAttempt.checkChangedSincePass).toBe(true);
          expect(agentAttempt.lastRecheckFailure?.passed).toBe(false);

          // Case #16: Updating solution and passing recheck cleanly updates passedAssessmentRevision and clears failure + badge.
          writeText(root, "exercises/solution.txt", "v2-ok\n");
          const recheckPassed = yield* learn.runCheck({
            workspaceRoot: root,
            nodeSlug: "step-one",
          });
          expect(recheckPassed.status).toBe("owned");
          expect(recheckPassed.checkChangedSincePass).toBeUndefined();
          expect(recheckPassed.lastRecheckFailure).toBeUndefined();
          expect(recheckPassed.lastCheck?.passed).toBe(true);
        }).pipe(Effect.provide(makeTestLayer(home)));
      }).pipe(Effect.scoped),
  );

  it.live(
    "detects check changes and preserves prior pass across file, quiz, and visual-uia checks",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "course");
        const home = NodePath.join(folder, "home");

        let filePasses = true;
        const fakeFileWorker: LearnFileVerifier.LearnFileWorker = ({ assertions }) =>
          Effect.succeed({
            kind: "graded",
            criteria: assertions.map((_, index) => ({
              label: `Assertion ${index + 1}`,
              passed: filePasses,
              ...(filePasses ? {} : { detail: "Mismatch" }),
            })),
          });

        writeText(
          root,
          "course/tree.json",
          JSON.stringify(
            {
              id: "multi-kind",
              title: "Multi Kind",
              nodes: [
                { slug: "file-node", title: "File Node", kind: "hands-on", prerequisites: [] },
                { slug: "quiz-node", title: "Quiz Node", kind: "quiz", prerequisites: [] },
                { slug: "uia-node", title: "UIA Node", kind: "hands-on", prerequisites: [] },
                {
                  slug: "after-uia",
                  title: "After UIA",
                  kind: "hands-on",
                  prerequisites: ["uia-node"],
                },
              ],
            },
            null,
            2,
          ),
        );
        const writeFileNode = (expectedText: string) =>
          writeText(
            root,
            "course/nodes/file-node/material.md",
            [
              "---",
              "title: File Node",
              "kind: hands-on",
              "fileCheck:",
              "  path: budget.xlsx",
              "  assertions:",
              "    - kind: text-contains",
              `      text: ${JSON.stringify(expectedText)}`,
              "---",
              "",
              "# File Node",
              "",
              "Check the spreadsheet.",
            ].join("\n"),
          );
        const writeQuizNode = (passThreshold: number, correctIndex: number) =>
          writeText(
            root,
            "course/nodes/quiz-node/material.md",
            [
              "---",
              "title: Quiz Node",
              "kind: quiz",
              "quiz:",
              `  passThreshold: ${passThreshold}`,
              "  questions:",
              "    - id: q1",
              "      kind: single-choice",
              "      prompt: Which value?",
              "      options:",
              "        - Alpha",
              "        - Beta",
              `      correctIndices: [${correctIndex}]`,
              "      explanation: Because.",
              "---",
              "",
              "# Quiz Node",
              "",
              "Answer the question.",
            ].join("\n"),
          );
        const writeUiaNode = (expectedTitle: string) =>
          writeText(
            root,
            "course/nodes/uia-node/material.md",
            [
              "---",
              "title: UIA Node",
              "kind: hands-on",
              "visualCheck:",
              "  predicates:",
              "    - kind: title",
              `      contains: ${JSON.stringify(expectedTitle)}`,
              "---",
              "",
              "# UIA Node",
              "",
              "Check the target window.",
            ].join("\n"),
          );

        writeFileNode("Total");
        writeQuizNode(0.8, 0);
        writeUiaNode("Project A");
        writeText(
          root,
          "course/nodes/after-uia/material.md",
          [
            "---",
            "title: After UIA",
            "kind: hands-on",
            "prerequisites:",
            "  - uia-node",
            "visualCheck:",
            "  predicates:",
            "    - kind: title",
            '      contains: "Done"',
            "---",
            "",
            "# After UIA",
            "",
            "Follows UIA.",
          ].join("\n"),
        );
        writeText(root, "budget.xlsx", "placeholder");

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          yield* learn.openCourse({ workspaceRoot: root });

          // 1. File check: pass -> edit assertion -> flagged -> fail recheck keeps Gold -> pass clears.
          const filePass = yield* learn.runCheck({ workspaceRoot: root, nodeSlug: "file-node" });
          expect(filePass.status).toBe("owned");
          expect(filePass.checkChangedSincePass).toBeUndefined();
          writeFileNode("Net Total");
          expect(
            (yield* learn.readNode({ workspaceRoot: root, nodeSlug: "file-node" }))
              .checkChangedSincePass,
          ).toBe(true);
          filePasses = false;
          const fileRecheckFail = yield* learn.runCheck({
            workspaceRoot: root,
            nodeSlug: "file-node",
          });
          expect(fileRecheckFail.status).toBe("owned");
          expect(fileRecheckFail.lastCheck?.passed).toBe(true);
          expect(fileRecheckFail.lastRecheckFailure?.passed).toBe(false);
          filePasses = true;
          const fileRecheckPass = yield* learn.runCheck({
            workspaceRoot: root,
            nodeSlug: "file-node",
          });
          expect(fileRecheckPass.checkChangedSincePass).toBeUndefined();
          expect(fileRecheckPass.lastRecheckFailure).toBeUndefined();

          // 2. Quiz check: pass (assisted) -> edit passThreshold/answer -> flagged -> failed recheck keeps assisted -> pass clears.
          const quizPass = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "quiz-node",
            passed: true,
            assisted: true,
            score: 1,
            verifier: "quiz",
            summary: "1/1",
          });
          expect(quizPass.status).toBe("assisted");
          expect(quizPass.checkChangedSincePass).toBeUndefined();
          writeQuizNode(0.9, 1);
          expect(
            (yield* learn.readNode({ workspaceRoot: root, nodeSlug: "quiz-node" }))
              .checkChangedSincePass,
          ).toBe(true);
          const quizRecheckFail = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "quiz-node",
            passed: false,
            score: 0,
            verifier: "quiz",
            summary: "0/1",
            criteria: [{ label: "q1", passed: false, detail: "Chose Alpha" }],
          });
          expect(quizRecheckFail.status).toBe("assisted");
          expect(quizRecheckFail.lastCheck?.passed).toBe(true);
          expect(quizRecheckFail.lastRecheckFailure?.passed).toBe(false);
          expect(quizRecheckFail.lastRecheckFailureCriteria).toEqual([
            { label: "q1", passed: false, detail: "Chose Alpha" },
          ]);
          const quizRecheckPass = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "quiz-node",
            passed: true,
            score: 1,
            verifier: "quiz",
            summary: "1/1",
          });
          expect(quizRecheckPass.status).toBe("owned");
          expect(quizRecheckPass.checkChangedSincePass).toBeUndefined();
          expect(quizRecheckPass.lastRecheckFailure).toBeUndefined();
          expect(quizRecheckPass.lastRecheckFailureCriteria).toBeUndefined();

          // 3. Visual-UIA check: pass -> edit predicate -> flagged -> fail recheck keeps Gold + downstream unlocked -> pass clears.
          const uiaPass = yield* learn.verifyObservation({
            workspaceRoot: root,
            nodeSlug: "uia-node",
            windowTitle: "Project A — App",
            observation: { format: "flat-text", text: "App window", truncated: false },
          });
          expect(uiaPass.verdict).toBe("pass");
          expect(uiaPass.node?.status).toBe("owned");
          expect(uiaPass.node?.checkChangedSincePass).toBeUndefined();

          writeUiaNode("Project B");
          expect(
            (yield* learn.readNode({ workspaceRoot: root, nodeSlug: "uia-node" }))
              .checkChangedSincePass,
          ).toBe(true);

          const uiaFail = yield* learn.verifyObservation({
            workspaceRoot: root,
            nodeSlug: "uia-node",
            windowTitle: "Project A — App",
            observation: { format: "flat-text", text: "App window", truncated: false },
          });
          expect(uiaFail.verdict).toBe("fail");
          expect(uiaFail.node?.status).toBe("owned");
          expect(uiaFail.node?.lastCheck?.passed).toBe(true);
          expect(uiaFail.node?.lastRecheckFailure?.passed).toBe(false);
          expect(uiaFail.node?.lastRecheckFailureCriteria?.[0]?.passed).toBe(false);
          expect(
            (yield* learn.getTree({ workspaceRoot: root })).nodes.find(
              (n) => n.slug === "after-uia",
            )?.status,
          ).toBe("active");

          const uiaRecheckPass = yield* learn.verifyObservation({
            workspaceRoot: root,
            nodeSlug: "uia-node",
            windowTitle: "Project B — App",
            observation: { format: "flat-text", text: "App window", truncated: false },
          });
          expect(uiaRecheckPass.verdict).toBe("pass");
          expect(uiaRecheckPass.node?.checkChangedSincePass).toBeUndefined();
          expect(uiaRecheckPass.node?.lastRecheckFailure).toBeUndefined();
        }).pipe(Effect.provide(makeTestLayer(home, fakeFileWorker)));
      }).pipe(Effect.scoped),
  );

  it.live(
    "upgrades an unopened v1 course cleanly on direct readNode or runCheck without update-failed while keeping LearnCourseResults.look read-only",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "v1-course");
        const home = NodePath.join(folder, "home");

        writeText(
          root,
          "course/tree.json",
          JSON.stringify(
            {
              id: "sample",
              title: "Sample course",
              nodes: [
                { slug: "intro", title: "Intro", kind: "article", prerequisites: [] },
                { slug: "loops", title: "Loops", kind: "quiz", prerequisites: ["intro"] },
                { slug: "unread", title: "Unread", kind: "article", prerequisites: ["loops"] },
              ],
            },
            null,
            2,
          ),
        );
        writeText(
          root,
          "course/nodes/intro/material.md",
          "---\ntitle: Intro\nkind: article\n---\n\n# Intro\n\nWelcome.",
        );
        writeText(
          root,
          "course/nodes/loops/material.md",
          [
            "---",
            "title: Loops",
            "kind: quiz",
            "prerequisites:",
            "  - intro",
            "quiz:",
            "  passThreshold: 0.8",
            "  questions:",
            "    - id: q1",
            "      kind: single-choice",
            "      prompt: Loop?",
            "      options:",
            "        - Yes",
            "        - No",
            "      correctIndices: [0]",
            "      explanation: Yes.",
            "---",
            "",
            "# Loops",
            "",
            "Quiz body.",
          ].join("\n"),
        );
        writeText(
          root,
          "course/nodes/unread/material.md",
          "---\ntitle: Unread\nkind: article\nprerequisites:\n  - loops\n---\n\n# Unread\n\nLater.",
        );
        writeText(
          root,
          ".heurel-learn/identity.json",
          JSON.stringify({ version: 3, courseId: "sample", courseUid: "uid-sample" }),
        );

        const progressFile = NodePath.join(root, ".heurel-learn", "progress.sqlite");
        const db = LearnProgressStore.openProgressFile(progressFile, "rwc");
        db.exec(
          NodeFS.readFileSync(
            NodePath.join(import.meta.dirname, "__fixtures__", "progress-v1.sql"),
            "utf8",
          ),
        );
        db.close();

        yield* Effect.gen(function* () {
          const store = yield* LearnProgressStore.LearnProgressStore;
          const results = yield* LearnCourseResults.LearnCourseResults;
          const overlay = yield* LearnOverlayService.LearnOverlayService;
          const learn = yield* LearnService.LearnService;

          expect((yield* store.head(progressFile))?.version).toBe(1);

          // LearnCourseResults.look stays strictly read-only on a v1 database.
          const workspace = yield* overlay.resolveWorkspace(root);
          const foundBefore = yield* results.find(workspace, "sample");
          yield* results.look(foundBefore, {
            map: [{ slug: "intro" }, { slug: "loops" }, { slug: "unread" }],
            overview: () => ({ title: "Sample course", finished: 1, total: 3 }),
          });
          expect((yield* store.head(progressFile))?.version).toBe(1);

          // Direct readNode (without getTree/openCourse first) upgrades v1 -> v2 cleanly and keeps legacy passes unflagged.
          const loopsDoc = yield* learn.readNode({ workspaceRoot: root, nodeSlug: "loops" });
          expect(loopsDoc.status).toBe("owned");
          expect(loopsDoc.checkChangedSincePass).toBeUndefined();
          expect((yield* store.head(progressFile))?.version).toBe(2);

          // Saving new v2 progress fields succeeds cleanly after the automatic upgrade.
          const markResult = yield* Effect.result(
            learn.markRead({ workspaceRoot: root, nodeSlug: "unread" }),
          );
          expect(Result.isSuccess(markResult)).toBe(true);
        }).pipe(Effect.provide(makeTestLayer(home)));
      }).pipe(Effect.scoped),
  );

  it.live(
    "handles review edge cases: prose-referenced shell commands, stale quiz submissions, quiz figureId edits, readiness-blocked failures, and cluster test-out cleanup",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "edge-course");
        const home = NodePath.join(folder, "home");

        writeText(
          root,
          "course/tree.json",
          JSON.stringify(
            {
              id: "edge-cases",
              title: "Edge Cases",
              clusters: [{ id: "basics", label: "Basics", color: "blue" }],
              nodes: [
                {
                  slug: "shell-reads-prose",
                  title: "Shell Reads Prose",
                  kind: "hands-on",
                  prerequisites: [],
                },
                {
                  slug: "quiz-fig",
                  title: "Quiz Figure",
                  kind: "quiz",
                  cluster: "basics",
                  cognitiveType: "concept",
                  prerequisites: [],
                },
              ],
            },
            null,
            2,
          ),
        );
        const writeShellReadsProse = (prose: string) =>
          writeText(
            root,
            "course/nodes/shell-reads-prose/material.md",
            [
              "---",
              "title: Shell Reads Prose",
              "kind: hands-on",
              "check:",
              "  command: node exercises/check.mjs course/nodes/shell-reads-prose/material.md",
              "---",
              "",
              "# Shell Reads Prose",
              "",
              prose,
            ].join("\n"),
          );
        const writeQuizFig = (figureId: string) =>
          writeText(
            root,
            "course/nodes/quiz-fig/material.md",
            [
              "---",
              "title: Quiz Figure",
              "kind: quiz",
              "cluster: basics",
              "cognitiveType: concept",
              "quiz:",
              "  passThreshold: 0.9",
              "  questions:",
              "    - id: q1",
              "      kind: single-choice",
              `      figureId: ${figureId}`,
              "      prompt: Read the chart",
              "      options:",
              "        - High",
              "        - Low",
              "      correctIndices: [0]",
              "      explanation: High.",
              "---",
              "",
              "# Quiz Figure",
              "",
              "Quiz with figure.",
            ].join("\n"),
          );
        writeShellReadsProse("Initial body text.");
        writeQuizFig("fig-a");
        writeText(root, "exercises/check.mjs", 'console.log("PASS");\n');

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          yield* learn.openCourse({ workspaceRoot: root });

          // 1. Shell command referencing material.md ignores prose typo edits.
          const shellPass = yield* learn.runCheck({
            workspaceRoot: root,
            nodeSlug: "shell-reads-prose",
          });
          expect(shellPass.status).toBe("owned");
          writeShellReadsProse("Updated body text with a typo fixed.");
          expect(
            (yield* learn.readNode({ workspaceRoot: root, nodeSlug: "shell-reads-prose" }))
              .checkChangedSincePass,
          ).toBeUndefined();

          // 2. Readiness-blocked (`needs-repair`) failure on an owned lesson still records lastRecheckFailure.
          writeText(
            root,
            "course/nodes/shell-reads-prose/material.md",
            [
              "---",
              "title: Shell Reads Prose",
              "kind: hands-on",
              "practiceUrl: http://127.0.0.1/private",
              "check:",
              "  command: node exercises/check.mjs course/nodes/shell-reads-prose/material.md",
              "---",
              "",
              "# Shell Reads Prose",
              "",
              "Needs repair due to invalid practiceUrl.",
            ].join("\n"),
          );
          const blockedFail = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "shell-reads-prose",
            passed: false,
            summary: "Failed while needs-repair",
            criteria: [{ label: "Check", passed: false, detail: "Still fails" }],
          });
          expect(blockedFail.status).toBe("owned");
          expect(blockedFail.lastRecheckFailure?.passed).toBe(false);
          expect(blockedFail.lastRecheckFailureCriteria).toEqual([
            { label: "Check", passed: false, detail: "Still fails" },
          ]);

          // 3. Quiz figureId edit triggers checkChangedSincePass, and stale quiz submission cannot clear it.
          const beforeQuizDoc = yield* learn.readNode({
            workspaceRoot: root,
            nodeSlug: "quiz-fig",
          });
          const revA = beforeQuizDoc.assessmentCapability?.assessmentRevision;
          expect(revA).toMatch(/^sha256:/);
          const quizAssistedPass = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "quiz-fig",
            passed: true,
            assisted: true,
            score: 1,
            verifier: "quiz",
            summary: "1/1",
            assessmentRevision: revA,
          });
          expect(quizAssistedPass.status).toBe("assisted");

          writeQuizFig("fig-b");
          const afterFigEdit = yield* learn.readNode({
            workspaceRoot: root,
            nodeSlug: "quiz-fig",
          });
          expect(afterFigEdit.checkChangedSincePass).toBe(true);

          // Submitting a passing quiz graded against stale revA does NOT clear the badge.
          const staleSubmit = yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "quiz-fig",
            passed: true,
            score: 1,
            verifier: "quiz",
            assisted: true,
            summary: "1/1 stale",
            assessmentRevision: revA,
          });
          expect(staleSubmit.checkChangedSincePass).toBe(true);

          // Fail a recheck so lastRecheckFailure is populated on the assisted lesson, then testOutCluster clears stale recheck metadata.
          yield* learn.recordExternalCheck({
            workspaceRoot: root,
            nodeSlug: "quiz-fig",
            passed: false,
            score: 0,
            verifier: "quiz",
            summary: "0/1",
          });
          const testOut = yield* learn.testOutCluster({
            workspaceRoot: root,
            clusterId: "basics",
            score: 1,
            unassisted: true,
          });
          expect(testOut.testedOutSlugs).toContain("quiz-fig");
          const afterTestOut = yield* learn.readNode({
            workspaceRoot: root,
            nodeSlug: "quiz-fig",
          });
          expect(afterTestOut.status).toBe("owned");
          expect(afterTestOut.lastRecheckFailure).toBeUndefined();
          expect(afterTestOut.checkChangedSincePass).toBeUndefined();
        }).pipe(Effect.provide(makeTestLayer(home)));
      }).pipe(Effect.scoped),
  );
});
