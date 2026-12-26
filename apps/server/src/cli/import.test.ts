// oxlint-disable effecttsgo/node-builtin-import -- CLI integration uses temporary Node paths.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { LEGACY_LEARN_DATA_DIR } from "@heurel/shared/legacyNames";
import * as NetService from "@heurel/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { runCliWith } from "../binCli.ts";

const layerCliRuntime = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
);
const runCli = (args: ReadonlyArray<string>) =>
  runCliWith(args, { version: "0.0.0" }).pipe(Effect.provide(layerCliRuntime));

const AT = "2026-12-01T00:00:00.000Z";
const uid = (digit: number) => `00000000-0000-4000-8000-00000000000${digit}`;

const write = (file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text);
};
const read = (...parts: ReadonlyArray<string>) =>
  NodeFS.readFileSync(NodePath.join(...parts), "utf8");
const readJson = (...parts: ReadonlyArray<string>) => JSON.parse(read(...parts));

/** Every file under `root` with its text and change time. */
const contentsOf = (root: string) =>
  NodeFS.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name))
    .toSorted()
    .map((file) => [file, NodeFS.readFileSync(file, "utf8"), NodeFS.statSync(file).mtimeMs]);

const makeCourse = (folder: string, progress: string) => {
  write(NodePath.join(folder, "course", "tree.json"), "{}");
  write(NodePath.join(folder, LEGACY_LEARN_DATA_DIR, "progress", "course.json"), progress);
  // Git keeps its objects read-only.
  write(NodePath.join(folder, ".git", "objects", "aa"), "object");
  NodeFS.chmodSync(NodePath.join(folder, ".git", "objects", "aa"), 0o444);
};

it.effect(
  "copies courses, progress and drafts once, and never changes the old home or newer work",
  () =>
    Effect.gen(function* () {
      const root = NodeFS.realpathSync(
        NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-import-")),
      );
      const oldHome = NodePath.join(root, "old");
      const home = NodePath.join(root, "new");
      const learnState = NodePath.join(oldHome, "dev", "learn-state");
      const go = NodePath.join(oldHome, "learn", "go");
      const figma = NodePath.join(oldHome, "projects", "figma");
      makeCourse(go, "go progress");
      makeCourse(figma, "figma progress");
      const outside = NodePath.join(root, "elsewhere");
      makeCourse(outside, "outside progress");

      const entry = (digit: number, workspaceRoot: string) => ({
        courseUid: uid(digit),
        courseId: `course-${digit}`,
        workspaceRoot,
        projectId: `old-project-${digit}`,
        title: `Course ${digit}`,
        edition: 1,
        planningThreadId: "old-planning",
        tutorThreadId: "old-tutor",
        authoringThreadIds: ["old-author"],
        createdAt: AT,
        updatedAt: AT,
      });
      write(
        NodePath.join(learnState, "registry.json"),
        JSON.stringify({
          version: 1,
          courses: [
            entry(1, go),
            entry(2, figma),
            entry(3, NodePath.join(oldHome, "learn", "gone")),
            entry(4, outside),
          ],
        }),
      );
      write(
        NodePath.join(learnState, "shelf.json"),
        JSON.stringify({ version: 1, pinned: [uid(2)], order: [uid(3), uid(2), uid(1)] }),
      );
      const draft = (digit: number, phase: string, courseDigit: number, workspaceRoot: string) => ({
        id: uid(digit),
        revision: 2,
        phase,
        planningThreadId: "old-planning",
        topic: `Topic ${digit}`,
        sources: [],
        linkedCourses: [],
        destination: {
          courseUid: uid(courseDigit),
          courseId: `course-${courseDigit}`,
          projectId: `old-project-${courseDigit}`,
          workspaceRoot,
        },
        lastAttempt: {
          attemptId: "attempt",
          attemptNumber: 1,
          revision: 2,
          threadId: "old-author",
          commandId: "old-command",
          startedAt: AT,
        },
        createdAt: AT,
        updatedAt: AT,
      });
      const drafts = NodePath.join(learnState, "drafts");
      write(NodePath.join(drafts, `${uid(5)}.json`), JSON.stringify(draft(5, "ready", 1, go)));
      write(
        NodePath.join(drafts, `${uid(6)}.json`),
        JSON.stringify(draft(6, "generating", 7, NodePath.join(oldHome, "learn", "half"))),
      );
      write(NodePath.join(drafts, `${uid(8)}.json`), "not json");

      // A folder of the user's own has the first course's name, and an earlier run stopped twice:
      // halfway through one copy, and after another but before it was added.
      write(NodePath.join(home, "learn", "go", "mine.txt"), "mine");
      write(NodePath.join(home, "learn", "go-2.importing", "half.txt"), "half");
      NodeFS.cpSync(figma, NodePath.join(home, "projects", "figma"), { recursive: true });

      const before = contentsOf(oldHome);
      const args = ["import", "--from", oldHome, "--base-dir", home, "--yes"];
      yield* runCli([...args, "--dry-run"]);
      assert.isFalse(NodeFS.existsSync(NodePath.join(home, "userdata", "learn-state")));

      yield* runCli(args);
      const copiedGo = NodePath.join(home, "learn", "go-2");
      assert.equal(read(copiedGo, LEGACY_LEARN_DATA_DIR, "progress", "course.json"), "go progress");
      assert.equal(read(copiedGo, ".git", "objects", "aa"), "object");
      assert.deepEqual(NodeFS.readdirSync(NodePath.join(home, "learn")).toSorted(), ["go", "go-2"]);
      assert.deepEqual(NodeFS.readdirSync(NodePath.join(home, "learn", "go")), ["mine.txt"]);
      assert.deepEqual(NodeFS.readdirSync(NodePath.join(home, "projects")), ["figma"]);

      const newState = NodePath.join(home, "userdata", "learn-state");
      const courses: ReadonlyArray<Record<string, unknown>> = readJson(
        newState,
        "registry.json",
      ).courses;
      assert.deepEqual(
        courses.map((course) => [course.courseUid, course.workspaceRoot]),
        [
          [uid(1), copiedGo],
          [uid(2), NodePath.join(home, "projects", "figma")],
        ],
      );
      assert.deepEqual(readJson(newState, "shelf.json"), {
        version: 1,
        pinned: [uid(2)],
        order: [uid(2), uid(1)],
      });
      const readyDraft = readJson(newState, "drafts", `${uid(5)}.json`);
      assert.equal(readyDraft.destination.workspaceRoot, copiedGo);
      assert.equal(readyDraft.destination.projectId, courses[0]?.projectId);
      const stoppedDraft = readJson(newState, "drafts", `${uid(6)}.json`);
      assert.equal(stoppedDraft.phase, "drafting");
      assert.isUndefined(stoppedDraft.destination);
      // No saved link may lead to a chat, project or folder that stayed behind.
      const saved = contentsOf(newState)
        .map(([, text]) => text)
        .join("\n");
      assert.notInclude(saved, "old-");
      assert.notInclude(saved, JSON.stringify(oldHome).slice(1, -1));

      write(
        NodePath.join(copiedGo, LEGACY_LEARN_DATA_DIR, "progress", "course.json"),
        "newer progress",
      );
      const after = contentsOf(home).filter(([file]) => !String(file).includes("userdata"));
      const stateAfter = contentsOf(newState);
      yield* runCli(args);
      assert.deepEqual(
        contentsOf(home).filter(([file]) => !String(file).includes("userdata")),
        after,
      );
      assert.deepEqual(contentsOf(newState), stateAfter);
      assert.deepEqual(contentsOf(oldHome), before);

      // Each course is a project, which is what puts it in the library, and a run that stopped
      // before adding one is finished by the next.
      yield* runCli(["project", "remove", copiedGo, "--base-dir", home]);
      const { projectId: _project, ...unfinished } = readJson(newState, "registry.json").courses[0];
      write(
        NodePath.join(newState, "registry.json"),
        JSON.stringify({ version: 1, courses: [unfinished] }),
      );
      yield* runCli(args);
      assert.isString(
        readJson(newState, "registry.json").courses.find(
          (course: Record<string, unknown>) => course.courseUid === uid(1),
        ).projectId,
      );
      yield* runCli(["project", "remove", copiedGo, "--base-dir", home]);

      const nested = yield* Effect.flip(
        runCli(["import", "--from", oldHome, "--base-dir", NodePath.join(oldHome, "x"), "--yes"]),
      );
      assert.include(String(nested), "overlap");
      assert.deepEqual(contentsOf(oldHome), before);
    }),
);
