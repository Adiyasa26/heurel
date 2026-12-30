// oxlint-disable effecttsgo/node-builtin-import -- a junction needs node:fs; Effect's symlink makes Windows directory links that need admin rights.
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@heurel/contracts/baseSchemas";
import type { SnapShotAccessibility } from "@heurel/contracts/chatAttachment";
import {
  LEARN_CHECK_MAX_FILE_BYTES,
  LEARN_OBSERVATION_MAX_BYTES,
  LEARN_START_FROM_ZERO,
  LearnRunCheckInput,
  type LearnProposePatchInput,
  type LearnSelectionAnchor,
  type LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { LEGACY_LEARN_DATA_DIR } from "@heurel/shared/legacyNames";
import { isLearnFailureHelpOffered } from "@heurel/shared/learnTree";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import {
  createAttachmentId,
  createPendingAttachmentId,
  PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as Fixtures from "./__fixtures__/ooxmlFixtures.ts";
import { countLearnFailureStreak } from "./learnFailureStreak.ts";
import * as LearnFileVerifier from "./LearnFileVerifier.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";
import * as LearnService from "./LearnService.ts";

const platformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const decodeRunCheckInput = Schema.decodeUnknownEffect(LearnRunCheckInput);
const configLayer = ServerConfig.layerTest(process.cwd(), { prefix: "heurel-learn-service-" });

const layerTest = LearnService.layer.pipe(
  Layer.provideMerge(configLayer),
  Layer.provideMerge(platformLayer),
);

const makeWorkspace = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-service-" }),
  );
});

const writeWorkspaceFile = Effect.fn("test.writeWorkspaceFile")(function* (
  workspaceRoot: string,
  relative: string,
  contents: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(workspaceRoot, ...relative.split("/"));
  yield* fileSystem.makeDirectory(path.dirname(filePath), { recursive: true });
  yield* fileSystem.writeFileString(filePath, contents);
});

const writePracticeFixture = Effect.fn("test.writePracticeFixture")(function* ({
  workspaceRoot,
}: {
  workspaceRoot: string;
}) {
  const learn = yield* LearnService.LearnService;
  const slugs = [
    "type-narrowing",
    "discriminated-unions",
    "generic-unwrap",
    "typed-event-pipeline",
  ];
  yield* writeWorkspaceFile(
    workspaceRoot,
    "course/tree.json",
    JSON.stringify({
      id: "ts-practice",
      title: "Practice",
      goal: "Practice checks",
      targetApp: "VS Code",
      verifierKind: "shell",
      recommendedGoal: "typed-event-pipeline",
      nodes: [
        {
          slug: slugs[0],
          children: [
            { slug: slugs[1], prerequisites: [slugs[0]] },
            { slug: slugs[2], prerequisites: [slugs[0]], title: "Generic unwrap" },
          ],
        },
        { slug: slugs[3], role: "capstone", prerequisites: [slugs[1], slugs[2]] },
      ],
    }),
  );
  for (const slug of slugs) {
    const file = slug.replace("generic-", "").replace("typed-", "");
    const command = "node exercises/checks/" + file + ".mjs";
    const meta = {
      title: slug === "generic-unwrap" ? "Generic unwrap" : slug,
      exercise: "exercises/" + file + ".ts",
      hints: ["Observe", "Think", "Fragment: use a guard", "Reveal: use the discriminant"],
      check: command,
      twinRep: {
        conceptTag: slug,
        prompt: "Solve another example of " + slug,
        check: command + " --twin",
      },
    };
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/nodes/" + slug + "/material.md",
      "---\n" +
        JSON.stringify(meta) +
        "\n---\n# " +
        slug +
        "\nThat\nproof is called **narrowing**. One trap: `typeof []` returns object.",
    );
    yield* writeWorkspaceFile(workspaceRoot, meta.exercise, "pending");
    yield* writeWorkspaceFile(
      workspaceRoot,
      "exercises/checks/" + file + ".mjs",
      [
        'import { readFileSync } from "node:fs"',
        "const answer = readFileSync(" + JSON.stringify(meta.exercise) + ', "utf8")',
        'const ok = answer === "both" || (answer === "main" && !process.argv.includes("--twin"))',
        'console.log(ok ? "PASS case" : "FAIL case")',
        "process.exitCode = ok ? 0 : 1",
      ].join("\n"),
    );
  }
  return yield* learn.getTree({ workspaceRoot });
});

const readCourse = Effect.fn("test.readCourse")(function* (workspaceRoot: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const courseDir = path.join(workspaceRoot, "course");
  const entries = yield* fileSystem.readDirectory(courseDir, { recursive: true });
  const files: Record<string, string> = {};
  for (const entry of entries.toSorted()) {
    const filePath = path.join(courseDir, entry);
    if ((yield* fileSystem.stat(filePath)).type === "File") {
      files[entry] = yield* fileSystem.readFileString(filePath);
    }
  }
  return files;
});

const anchorOn = (material: string, text: string): LearnSelectionAnchor => {
  const start = material.indexOf(text);
  return {
    text,
    start,
    end: start + text.length,
    prefix: material.slice(Math.max(0, start - 16), start),
    suffix: material.slice(start + text.length, start + text.length + 16),
  };
};

describe("LearnService", () => {
  it.effect("sends a lesson its format and only the glossary entries it references", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "beats",
          title: "Beats",
          nodes: [{ slug: "closures" }, { slug: "plain" }],
        }),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/glossary.md",
        "## Closure\nA function plus what it captured.\n\n## Thunk\nA deferred value.\n",
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/closures/material.md",
        "---\nformat: beats\n---\nA [[closure]].\n+++\nMore [[closures]] and [[missing]].\n",
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/plain/material.md",
        "# Plain\n\nA [[closure]].\n",
      );

      const beats = yield* learn.readNode({ workspaceRoot, nodeSlug: "closures" });
      expect(beats.format).toBe("beats");
      expect(beats.glossary).toEqual([
        { term: "Closure", definition: "A function plus what it captured." },
      ]);
      const plain = yield* learn.readNode({ workspaceRoot, nodeSlug: "plain" });
      expect(plain.format).toBeUndefined();
      expect(plain.glossary).toEqual(beats.glossary);
    }).pipe(Effect.provide(layerTest)),
  );

  describe("help after repeated failures", () => {
    it("counts only real failures since the latest pass", () => {
      const at = (second: number) => DateTime.formatIso(DateTime.makeUnsafe(second * 1_000));
      const failed = (second: number, extra: object = {}) => ({
        ranAt: at(second),
        passed: false,
        ...extra,
      });
      expect(
        countLearnFailureStreak([
          failed(0),
          { ranAt: at(10), passed: true },
          failed(20),
          failed(30, { outcomeStatus: "inconclusive" }),
          failed(40, { outcomeStatus: "environment_blocked", reasonCode: "exit_nonzero" }),
          ...(
            [
              "timeout",
              "spawn_error",
              "no_check",
              "file_missing",
              "file_too_large",
              "file_unreadable",
            ] as const
          ).map((reasonCode, index) => failed(50 + index * 10, { reasonCode })),
          failed(200, { reasonCode: "assertion_failed", assessmentRevision: "a" }),
          // A double click, a slow second try, and a try at a changed check.
          failed(202, { reasonCode: "assertion_failed", assessmentRevision: "a" }),
          failed(205, { reasonCode: "assertion_failed", assessmentRevision: "a" }),
          failed(206, { reasonCode: "assertion_failed", assessmentRevision: "b" }),
        ]),
      ).toBe(4);
    });

    it.effect("offers more at 3, 5 and 7, and stays closed until the next tier", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        yield* writePracticeFixture({ workspaceRoot });
        const record = Effect.fn("test.record")(function* (
          nodeSlug: string,
          passed: boolean,
          verifier: "quiz" | "uia" = "uia",
        ) {
          yield* TestClock.adjust("1 minute");
          return yield* learn.recordExternalCheck({
            workspaceRoot,
            nodeSlug,
            passed,
            verifier,
            ...(verifier === "quiz" ? { score: passed ? 1 : 0 } : {}),
            summary: passed ? "Good." : "Not yet.",
          });
        });
        const opened = yield* record("type-narrowing", true);
        expect(opened.failureEscalation).toBeUndefined();

        const lesson = "generic-unwrap";
        yield* record(lesson, false, "quiz");
        expect((yield* record(lesson, false)).failureEscalation).toEqual({
          consecutiveFailures: 2,
          tier: "none",
        });
        expect((yield* record(lesson, false)).failureEscalation?.tier).toBe("hint");
        const closed = yield* learn.dismissEscalation({
          workspaceRoot,
          nodeSlug: lesson,
          streak: 3,
        });
        expect(isLearnFailureHelpOffered(closed.failureEscalation!)).toBe(false);

        const tree = yield* learn.getTree({ workspaceRoot });
        const file = path.join(workspaceRoot, "course", "tree.json");
        const course = JSON.parse(yield* fileSystem.readFileString(file));
        const renamedLesson = course.nodes[0].children[1];
        renamedLesson.id = tree.nodes.find((node) => node.slug === lesson)?.lessonId;
        renamedLesson.slug = "unwrap-generics";
        course.nodes[1].prerequisites = ["discriminated-unions", "unwrap-generics"];
        yield* fileSystem.rename(
          path.join(workspaceRoot, "course", "nodes", lesson),
          path.join(workspaceRoot, "course", "nodes", "unwrap-generics"),
        );
        yield* fileSystem.writeFileString(file, JSON.stringify(course));

        const fourth = yield* record("unwrap-generics", false);
        expect(fourth.failureEscalation).toMatchObject({
          consecutiveFailures: 4,
          dismissedAtStreak: 3,
        });
        expect(isLearnFailureHelpOffered(fourth.failureEscalation!)).toBe(false);
        const fifth = yield* record("unwrap-generics", false);
        expect(fifth.failureEscalation?.tier).toBe("explain");
        expect(isLearnFailureHelpOffered(fifth.failureEscalation!)).toBe(true);
        yield* record("unwrap-generics", false);
        expect((yield* record("unwrap-generics", false)).failureEscalation).toMatchObject({
          tier: "step-back",
          recommendedPrerequisite: { slug: "type-narrowing" },
        });

        // Most practice builds on an article, which has no check of its own.
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/type-narrowing/material.md",
          "# Type narrowing\nA guard proves the type.",
        );
        const onArticle = yield* learn.readNode({ workspaceRoot, nodeSlug: "unwrap-generics" });
        expect(onArticle.failureEscalation?.recommendedPrerequisite?.slug).toBe("type-narrowing");

        yield* learn.dismissEscalation({ workspaceRoot, nodeSlug: "unwrap-generics", streak: 7 });
        // A window that still shows the first offer must not bring back the last one.
        const stale = yield* learn.dismissEscalation({
          workspaceRoot,
          nodeSlug: "unwrap-generics",
          streak: 3,
        });
        expect(isLearnFailureHelpOffered(stale.failureEscalation!)).toBe(false);
        // Old failures can leave the history, which must not count as a new offer.
        expect(isLearnFailureHelpOffered({ tier: "explain", dismissedAtStreak: 7 })).toBe(false);

        expect((yield* record("unwrap-generics", true)).failureEscalation).toBeUndefined();
        yield* record("unwrap-generics", false);
        yield* record("unwrap-generics", false);
        const again = yield* record("unwrap-generics", false);
        expect(again.failureEscalation).toEqual({ consecutiveFailures: 3, tier: "hint" });
      }).pipe(Effect.provide(layerTest)),
    );
  });

  describe("early final project", () => {
    const capstoneSlug = "typed-event-pipeline";
    const statusesOf = (tree: LearnTreeSnapshot) =>
      Object.fromEntries(tree.nodes.map((node) => [node.slug, node.status]));
    const editMap = Effect.fn("test.editMap")(function* (
      workspaceRoot: string,
      edit: (course: { nodes: Array<Record<string, unknown>> }) => void,
    ) {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(workspaceRoot, "course", "tree.json");
      const course = JSON.parse(yield* fileSystem.readFileString(file));
      edit(course);
      yield* fileSystem.writeFileString(file, JSON.stringify(course));
    });

    it.live("opens alone, and finishes the course without mastering what was skipped", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        const fresh = yield* writePracticeFixture({ workspaceRoot });
        expect(fresh.challengeableCapstoneSlug).toBe(capstoneSlug);
        expect(fresh.courseCompletion?.status).toBe("in-progress");
        expect(
          (yield* Effect.flip(
            learn.startCapstoneChallenge({ workspaceRoot, capstoneSlug: "type-narrowing" }),
          )).message,
        ).toContain("not a final project");

        // Passing a project halfway must not finish a course whose last one is not written yet.
        yield* learn.startCapstoneChallenge({ workspaceRoot, capstoneSlug });
        yield* editMap(workspaceRoot, (course) => {
          course.nodes.push({ slug: "last-project", role: "capstone" });
          Object.assign(course, { recommendedGoal: "last-project" });
        });
        const extended = yield* learn.getTree({ workspaceRoot });
        expect(extended.challengeableCapstoneSlug).toBeUndefined();
        expect(extended.capstoneChallenge).toBeUndefined();
        expect(statusesOf(extended)[capstoneSlug]).toBe("locked");
        expect(
          (yield* Effect.flip(learn.startCapstoneChallenge({ workspaceRoot, capstoneSlug })))
            .message,
        ).toContain("not a final project");
        yield* editMap(workspaceRoot, (course) => {
          course.nodes.pop();
          Object.assign(course, { recommendedGoal: capstoneSlug });
        });
        yield* learn.cancelCapstoneChallenge({ workspaceRoot });

        const started = yield* learn.startCapstoneChallenge({ workspaceRoot, capstoneSlug });
        expect(statusesOf(started)).toEqual({ ...statusesOf(fresh), [capstoneSlug]: "active" });
        const cancelled = yield* learn.cancelCapstoneChallenge({ workspaceRoot });
        expect(statusesOf(cancelled)).toEqual(statusesOf(fresh));
        expect(cancelled.capstoneChallenge).toBeUndefined();

        yield* learn.startCapstoneChallenge({ workspaceRoot, capstoneSlug });
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: capstoneSlug,
          passed: true,
          summary: "The tutor says it is fine.",
        });
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: capstoneSlug,
          passed: true,
          verifier: "uia",
          summary: "The app reports a pass.",
        });
        const byAgent = yield* learn.getTree({ workspaceRoot });
        expect(byAgent.capstoneChallenge?.completedAt).toBeUndefined();
        expect(byAgent.courseCompletion?.status).toBe("in-progress");

        yield* writeWorkspaceFile(workspaceRoot, "exercises/event-pipeline.ts", "main");
        yield* learn.runCheck({ workspaceRoot, nodeSlug: capstoneSlug });
        const done = yield* learn.getTree({ workspaceRoot });
        expect(done.courseCompletion).toEqual({
          status: "completed-via-capstone",
          missingCheckSlugs: [],
        });
        expect(statusesOf(done)).toEqual({
          "type-narrowing": "active",
          "discriminated-unions": "active",
          "generic-unwrap": "active",
          [capstoneSlug]: "owned",
        });
        expect(done.nodes.some((node) => node.testedOut === true)).toBe(false);
        expect(
          (yield* Effect.flip(learn.cancelCapstoneChallenge({ workspaceRoot }))).message,
        ).toContain("already passed");
      }).pipe(Effect.provide(layerTest)),
    );

    it.live(
      "asks for the hands-on checks that the project does not cover, also after a rename",
      () =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const workspaceRoot = yield* makeWorkspace;
          yield* writePracticeFixture({ workspaceRoot });
          yield* editMap(workspaceRoot, ({ nodes }) => {
            nodes[0]!.cognitiveType = "procedure";
            for (const child of nodes[0]!.children as Array<Record<string, unknown>>) {
              child.cognitiveType = "procedure";
            }
            nodes[1]!.covers = ["type-narrowing", "generic-unwrap"];
          });
          yield* learn.startCapstoneChallenge({ workspaceRoot, capstoneSlug });
          yield* writeWorkspaceFile(workspaceRoot, "exercises/event-pipeline.ts", "main");
          yield* learn.runCheck({ workspaceRoot, nodeSlug: capstoneSlug });
          const passed = yield* learn.getTree({ workspaceRoot });
          expect(passed.courseCompletion).toEqual({
            status: "capstone-passed-needs-remaining",
            missingCheckSlugs: ["discriminated-unions"],
          });

          let removed: Record<string, unknown> | undefined;
          yield* editMap(workspaceRoot, ({ nodes }) => {
            removed = nodes.splice(1, 1)[0];
          });
          // A save must not finish the course, or lose the pass, while the project is off the map.
          yield* learn.markRead({ workspaceRoot, nodeSlug: "type-narrowing" });
          const without = yield* learn.getTree({ workspaceRoot });
          expect(without.capstoneChallenge).toBeUndefined();
          expect(without.courseCompletion?.status).toBe("in-progress");
          yield* editMap(workspaceRoot, ({ nodes }) => {
            nodes.push(removed!);
          });
          const restored = yield* learn.getTree({ workspaceRoot });
          expect(restored.courseCompletion).toEqual(passed.courseCompletion);

          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const nodesDir = path.join(workspaceRoot, "course", "nodes");
          yield* fileSystem.rename(
            path.join(nodesDir, "discriminated-unions"),
            path.join(nodesDir, "tagged-unions"),
          );
          yield* editMap(workspaceRoot, ({ nodes }) => {
            const [lesson] = nodes[0]!.children as Array<Record<string, unknown>>;
            lesson!.slug = "tagged-unions";
            // Heurel writes this id into the map; it ties the results to the lesson.
            lesson!.id = passed.nodes.find(
              (node) => node.slug === "discriminated-unions",
            )?.lessonId;
            nodes[1]!.prerequisites = ["tagged-unions", "generic-unwrap"];
          });
          const renamed = yield* learn.getTree({ workspaceRoot });
          expect(renamed.capstoneChallenge?.capstoneSlug).toBe(capstoneSlug);
          expect(renamed.courseCompletion?.missingCheckSlugs).toEqual(["tagged-unions"]);

          yield* editMap(workspaceRoot, ({ nodes }) => {
            const [lesson] = nodes[0]!.children as Array<Record<string, unknown>>;
            lesson!.id = "0b6f6a52-6a0f-4c1e-9d58-0f7f5b0f2c11";
          });
          const replaced = yield* learn.getTree({ workspaceRoot });
          expect(replaced.courseCompletion?.missingCheckSlugs).toEqual(["tagged-unions"]);

          // A broken check is not asked for, but its repair brings it back.
          const material = path.join(nodesDir, "tagged-unions", "material.md");
          const intact = yield* fileSystem.readFileString(material);
          yield* fileSystem.writeFileString(material, intact.replace('"check":', '"fileCheck":'));
          yield* learn.markRead({ workspaceRoot, nodeSlug: "generic-unwrap" });
          const broken = yield* learn.getTree({ workspaceRoot });
          expect(broken.courseCompletion?.status).toBe("completed-via-capstone");
          yield* fileSystem.writeFileString(material, intact);
          const repaired = yield* learn.getTree({ workspaceRoot });
          expect(repaired.courseCompletion?.missingCheckSlugs).toEqual(["tagged-unions"]);

          yield* writeWorkspaceFile(workspaceRoot, "exercises/discriminated-unions.ts", "main");
          yield* learn.runCheck({ workspaceRoot, nodeSlug: "tagged-unions" });
          const done = yield* learn.getTree({ workspaceRoot });
          expect(done.courseCompletion).toEqual({
            status: "completed-via-capstone",
            missingCheckSlugs: [],
          });
          expect(statusesOf(done)["generic-unwrap"]).toBe("active");
        }).pipe(Effect.provide(layerTest)),
    );
  });

  it.live(
    "climbs the hint ladder one rung at a time and owns an assisted node only after its twin rep",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writePracticeFixture({ workspaceRoot });
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          summary: "Owned entry node.",
        });
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "discriminated-unions",
          passed: true,
          summary: "Owned sibling branch.",
        });
        const nodeSlug = "generic-unwrap";

        const rungs = [];
        for (let request = 0; request < 5; request += 1) {
          const node = yield* learn.requestHint({ workspaceRoot, nodeSlug });
          rungs.push([node.hintLevel, node.hints.length, node.twinRep?.status, node.status]);
        }
        expect(rungs).toEqual([
          [1, 1, undefined, "active"],
          [2, 2, undefined, "active"],
          [3, 3, "pending", "active"],
          [4, 4, "pending", "active"],
          [4, 4, "pending", "active"],
        ]);
        const assisted = yield* learn.readNode({ workspaceRoot, nodeSlug });
        // The reveal rung is noted once as help, never filed as the learner's mistake.
        expect(assisted.mistakes).toBeUndefined();
        expect(assisted.evidence).toMatchObject([
          { kind: "assistance_event", assistance: "reveal", nodeSlug },
        ]);
        expect(assisted.fsrs).toBeUndefined();
        expect(assisted.hints.map((hint) => hint.kind)).toEqual([
          "nudge",
          "concept",
          "fragment",
          "reveal",
        ]);
        expect(assisted.twinRep).toMatchObject({
          conceptTag: "generic-unwrap",
          checkSpec: { command: "node exercises/checks/unwrap.mjs --twin" },
        });

        // Rep 2 runs even while the node check fails, so its state is never hidden.
        const unsolved = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(unsolved).toMatchObject({
          status: "active",
          lastCheck: { passed: false },
          twinRep: { status: "pending", lastCheck: { passed: false } },
        });
        expect(unsolved.twinRep?.lastCheck?.output).toContain("FAIL case");

        yield* writeWorkspaceFile(workspaceRoot, "exercises/unwrap.ts", "main");
        const repOne = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(repOne).toMatchObject({
          status: "assisted",
          lastCheck: { passed: true },
          twinRep: { status: "pending", lastCheck: { passed: false, reasonCode: "exit_nonzero" } },
        });
        expect(repOne.fsrs).toBeUndefined();
        // Silver unlocks: an assisted generic-unwrap already opens the converging capstone.
        expect(
          (yield* learn.getTree({ workspaceRoot })).nodes.find(
            (node) => node.slug === "typed-event-pipeline",
          )?.status,
        ).toBe("active");

        yield* writeWorkspaceFile(workspaceRoot, "exercises/unwrap.ts", "both");
        // Both checks passing before Start Twin Rep is still Rep 1, and checking again proves nothing.
        const bothPass = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(bothPass).toMatchObject({
          status: "assisted",
          lastCheck: { passed: true, verifier: "shell" },
          twinRep: { status: "pending", lastCheck: { passed: true, verifier: "shell" } },
        });
        expect(bothPass.twinRep?.assistedPassAt).toBeDefined();
        expect(bothPass.fsrs).toBeUndefined();
        yield* writeWorkspaceFile(workspaceRoot, "exercises/unwrap.ts", "pending");
        expect(yield* learn.runCheck({ workspaceRoot, nodeSlug })).toMatchObject({
          status: "assisted",
          lastCheck: { passed: true },
          lastRecheckFailure: { passed: false },
          twinRep: { status: "pending", lastCheck: { passed: false } },
        });
        yield* writeWorkspaceFile(workspaceRoot, "exercises/unwrap.ts", "both");
        yield* TestClock.adjust("1 second");
        const recheck = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(recheck).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });

        const started = yield* learn.startTwinRep({ workspaceRoot, nodeSlug });
        expect(started.twinRep?.startedAt).toBeDefined();
        const inProgress = (yield* learn.getTree({ workspaceRoot })).nodes.find(
          (node) => node.slug === nodeSlug,
        );
        expect(inProgress).toMatchObject({ hasPendingTwinRep: true, hasStartedTwinRep: true });
        yield* TestClock.adjust("1 second");
        const owned = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(owned).toMatchObject({
          status: "owned",
          twinRep: { status: "passed", lastCheck: { passed: true } },
        });
        expect(owned.fsrs?.reps).toBe(1);
        const unlockedTree = yield* learn.getTree({ workspaceRoot });
        expect(unlockedTree.nodes.find((node) => node.slug === nodeSlug)).toMatchObject({
          hasPendingTwinRep: false,
        });
        expect(
          unlockedTree.nodes.find((node) => node.slug === nodeSlug)?.hasStartedTwinRep,
        ).toBeUndefined();
        expect(
          unlockedTree.nodes.find((node) => node.slug === "typed-event-pipeline")?.status,
        ).toBe("active");
      }).pipe(Effect.provide(Layer.merge(layerTest, TestClock.layer()))),
  );

  const assistedTwinRepNode = Effect.fn("test.assistedTwinRepNode")(function* () {
    const learn = yield* LearnService.LearnService;
    const workspaceRoot = yield* makeWorkspace;
    yield* writePracticeFixture({ workspaceRoot });
    yield* learn.recordExternalCheck({
      workspaceRoot,
      nodeSlug: "type-narrowing",
      passed: true,
      summary: "Owned entry node.",
    });
    const nodeSlug = "generic-unwrap";
    for (let request = 0; request < 3; request += 1) {
      yield* learn.requestHint({ workspaceRoot, nodeSlug });
    }
    return { learn, workspaceRoot, nodeSlug };
  });

  it.effect("owns an assisted node only after a real second rep started by the learner", () =>
    Effect.gen(function* () {
      const { learn, workspaceRoot, nodeSlug } = yield* assistedTwinRepNode();
      const pass = (summary: string) =>
        learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug,
          passed: true,
          summary,
          verifier: "widget",
        });

      const failed = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: false,
        summary: "unwrapAll dropped some(0).",
        misconceptionTag: "falsy-value",
      });
      expect(failed).toMatchObject({ status: "active" });
      expect(failed.twinRep).toMatchObject({
        status: "pending",
        lastCheck: {
          passed: false,
          output: "unwrapAll dropped some(0).",
          misconceptionTag: "falsy-value",
          verifier: "agent",
        },
      });
      expect(failed.twinRep?.assistedPassAt).toBeUndefined();
      expect(failed.mistakes).toMatchObject([{ nodeSlug, status: "active" }]);

      const repOne = yield* pass("All cases pass with the fragment open.");
      expect(repOne).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });
      expect(repOne.twinRep?.assistedPassAt).toBeDefined();
      expect(repOne.fsrs).toBeUndefined();

      // Pressing Check again on the same work is not a second rep.
      yield* TestClock.adjust("1 second");
      const again = yield* pass("Still passing.");
      expect(again).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });
      expect(again.twinRep?.assistedPassAt).toBe(repOne.twinRep?.assistedPassAt);
      expect(again.fsrs).toBeUndefined();

      const started = yield* learn.startTwinRep({ workspaceRoot, nodeSlug });
      expect(started.twinRep?.startedAt).toBeDefined();
      expect(
        (yield* learn.getTree({ workspaceRoot })).nodes.find((node) => node.slug === nodeSlug),
      ).toMatchObject({ status: "assisted", hasPendingTwinRep: true, hasStartedTwinRep: true });

      // A failed Rep 2 attempt keeps Rep 1's assisted credit.
      yield* TestClock.adjust("1 second");
      const missed = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: false,
        summary: "Forgot the none case.",
      });
      expect(missed).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });

      const owned = yield* pass("All cases pass.");
      expect(owned).toMatchObject({
        status: "owned",
        twinRep: { status: "passed", lastCheck: { passed: true, output: "All cases pass." } },
      });
      expect(owned.fsrs?.reps).toBe(1);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("voids a started twin rep when the learner takes another hint", () =>
    Effect.gen(function* () {
      const { learn, workspaceRoot, nodeSlug } = yield* assistedTwinRepNode();
      yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "Rep 1",
        verifier: "widget",
      });
      yield* learn.startTwinRep({ workspaceRoot, nodeSlug });
      const hinted = yield* learn.requestHint({ workspaceRoot, nodeSlug });
      expect(hinted.twinRep?.status).toBe("pending");
      expect(hinted.twinRep?.startedAt).toBeUndefined();
      expect(hinted.twinRep?.assistedPassAt).toBeDefined();

      yield* TestClock.adjust("1 second");
      const helped = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "Passed with the reveal open.",
        verifier: "widget",
      });
      expect(helped).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("refuses to start a twin rep before Rep 1 has passed", () =>
    Effect.gen(function* () {
      const { learn, workspaceRoot, nodeSlug } = yield* assistedTwinRepNode();
      expect(
        yield* learn.startTwinRep({ workspaceRoot, nodeSlug }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "twin-rep-not-ready", nodeSlug });
      // A node with no twin rep at all has nothing to start either.
      expect(
        yield* learn.startTwinRep({ workspaceRoot, nodeSlug: "type-narrowing" }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "twin-rep-not-ready" });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("records who checked a verdict, and never lets an agent's verdict own a node", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writePracticeFixture({ workspaceRoot });
      const nodeSlug = "type-narrowing";
      yield* learn.requestHint({ workspaceRoot, nodeSlug });
      yield* learn.requestHint({ workspaceRoot, nodeSlug });
      const byAgent = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "Judged by the tutor.",
      });
      // A model's verdict is Silver at best: it unlocks what follows but never owns the node.
      expect(byAgent).toMatchObject({
        hintLevel: 2,
        status: "assisted",
        lastCheck: { passed: true, verifier: "agent" },
      });
      expect(byAgent.fsrs).toBeUndefined();
      expect(byAgent.evidence?.at(-1)).toMatchObject({ assessor: "model", verdict: "supports" });
      expect(byAgent.twinRep).toBeUndefined();
      const byWidget = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "Widget passed.",
        verifier: "widget",
      });
      expect(byWidget).toMatchObject({ status: "owned", lastCheck: { verifier: "widget" } });
      const byQuiz = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "Quiz: 3/3 correct (100%), pass mark 80%.",
        verifier: "quiz",
      });
      expect(byQuiz).toMatchObject({ status: "owned", lastCheck: { verifier: "quiz" } });
      // A later agent verdict never costs the Gold a deterministic check earned.
      const agentAfterGold = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "Tutor agrees.",
      });
      expect(agentAfterGold).toMatchObject({ status: "owned", lastCheck: { verifier: "quiz" } });
    }).pipe(Effect.provide(layerTest)),
  );

  const unlockedHintNode = Effect.fn("test.unlockedHintNode")(function* (plainHints: number) {
    const learn = yield* LearnService.LearnService;
    const workspaceRoot = yield* makeWorkspace;
    yield* writePracticeFixture({ workspaceRoot });
    yield* learn.recordExternalCheck({
      workspaceRoot,
      nodeSlug: "type-narrowing",
      passed: true,
      summary: "Owned entry node.",
    });
    const nodeSlug = "generic-unwrap";
    for (let request = 0; request < plainHints; request += 1) {
      yield* learn.requestHint({ workspaceRoot, nodeSlug });
    }
    return { learn, workspaceRoot, nodeSlug };
  });

  it.effect("jumps Quick Help to the fragment rung with no mistake, from any rung", () =>
    Effect.gen(function* () {
      const outcomes = [];
      for (const plainHints of [0, 2, 3, 4]) {
        const { learn, workspaceRoot, nodeSlug } = yield* unlockedHintNode(plainHints);
        const before = yield* learn.readNode({ workspaceRoot, nodeSlug });
        // Neither the plain reveal rung nor Quick Help files a mistake.
        expect(before.mistakes ?? []).toEqual([]);
        const helped = yield* learn.requestHint({ workspaceRoot, nodeSlug, mode: "quick-help" });
        const again = yield* learn.requestHint({ workspaceRoot, nodeSlug, mode: "quick-help" });
        expect(helped.mistakes).toEqual(before.mistakes);
        expect(again.mistakes).toEqual(before.mistakes);
        expect(helped.twinRep?.status).toBe("pending");
        expect(again.twinRep?.id).toBe(helped.twinRep?.id);
        if (before.twinRep !== undefined) expect(helped.twinRep?.id).toBe(before.twinRep.id);
        expect(again.hintLevel).toBe(helped.hintLevel);
        expect((yield* learn.getTree({ workspaceRoot })).lastSessionHandoff).toMatchObject({
          nodeSlug,
          summary: "Used Quick Help on Generic unwrap.",
        });
        outcomes.push(helped.hintLevel);
      }
      expect(outcomes).toEqual([3, 3, 3, 4]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("owns a Quick Help step only after the learner's own Twin Rep", () =>
    Effect.gen(function* () {
      const { learn, workspaceRoot, nodeSlug } = yield* unlockedHintNode(0);
      yield* learn.requestHint({ workspaceRoot, nodeSlug, mode: "quick-help" });
      const pass = (summary: string) =>
        learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug,
          passed: true,
          summary,
          verifier: "widget",
        });

      const repOne = yield* pass("Passed with direct help.");
      expect(repOne).toMatchObject({ status: "assisted" });
      expect(repOne.mistakes ?? []).toEqual([]);
      expect(repOne.fsrs).toBeUndefined();
      yield* TestClock.adjust("1 second");
      expect(yield* pass("Checked again.")).toMatchObject({ status: "assisted" });

      yield* learn.startTwinRep({ workspaceRoot, nodeSlug });
      // Taking Quick Help again mid-Rep 2 voids the attempt, like any hint.
      const helpedAgain = yield* learn.requestHint({ workspaceRoot, nodeSlug, mode: "quick-help" });
      expect(helpedAgain.twinRep?.startedAt).toBeUndefined();
      yield* learn.startTwinRep({ workspaceRoot, nodeSlug });
      yield* TestClock.adjust("1 second");
      const owned = yield* pass("Solved from memory.");
      expect(owned).toMatchObject({ status: "owned", twinRep: { status: "passed" } });
      expect(owned.mistakes ?? []).toEqual([]);
      expect(owned.fsrs?.reps).toBe(1);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("refuses Quick Help on locked nodes and capstones", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writePracticeFixture({ workspaceRoot });
      const quickHelp = (nodeSlug: string) =>
        learn.requestHint({ workspaceRoot, nodeSlug, mode: "quick-help" }).pipe(Effect.flip);

      expect(yield* quickHelp("discriminated-unions")).toMatchObject({
        _tag: "LearnInvalidRequestError",
        reason: "quick-help-unavailable",
        nodeSlug: "discriminated-unions",
      });
      for (const nodeSlug of ["type-narrowing", "discriminated-unions", "generic-unwrap"]) {
        yield* learn.recordExternalCheck({ workspaceRoot, nodeSlug, passed: true, summary: "ok" });
      }
      const capstone = "typed-event-pipeline";
      expect(
        (yield* learn.getTree({ workspaceRoot })).nodes.find((node) => node.slug === capstone)
          ?.status,
      ).toBe("active");
      expect(yield* quickHelp(capstone)).toMatchObject({ reason: "quick-help-unavailable" });
      const untouched = yield* learn.readNode({ workspaceRoot, nodeSlug: capstone });
      expect(untouched.hintLevel).toBe(0);
      expect(untouched.twinRep).toBeUndefined();
      // The plain hint ladder still works on a capstone.
      expect((yield* learn.requestHint({ workspaceRoot, nodeSlug: capstone })).hintLevel).toBe(1);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "keeps every patch a proposal until accepted, and orphans one whose anchor is lost",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writePracticeFixture({ workspaceRoot });
        const course = yield* readCourse(workspaceRoot);
        const nodeSlug = "type-narrowing";
        const base = (yield* learn.readNode({ workspaceRoot, nodeSlug })).baseMaterial;
        const quote = "That\nproof is called **narrowing**.";

        const answer = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug,
          op: { op: "answer", explanation: "A check the compiler can follow." },
          anchor: anchorOn(base, quote),
          summary: "Explain narrowing",
        });
        expect(answer.status).toBe("pending");
        const pending = yield* learn.readNode({ workspaceRoot, nodeSlug });
        expect(pending.pendingProposals.map((patch) => patch.id)).toEqual([answer.id]);
        expect(pending.zoomContent.material).toBe(base);

        const accepted = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: answer.id,
          action: "accept",
        });
        expect(accepted.activePatches.map((patch) => patch.id)).toEqual([answer.id]);
        expect(accepted.zoomContent.material).toContain(
          "> **Answer**\n>\n> A check the compiler can follow.",
        );
        expect(
          (yield* learn
            .resolvePatch({ workspaceRoot, patchId: answer.id, action: "discard" })
            .pipe(Effect.flip))._tag,
        ).toBe("LearnPatchConflictError");

        const split = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug,
          op: {
            op: "split",
            childSlug: "typeof-null",
            childTitle: "Why typeof null is object",
            childMaterial: "A historical bug kept for compatibility.",
            checkSpec: { command: 'node -e "process.exit(0)"' },
          },
          summary: "Split out typeof null",
        });
        yield* learn.resolvePatch({ workspaceRoot, patchId: split.id, action: "accept" });
        const withChild = yield* learn.getTree({ workspaceRoot });
        expect(withChild.nodes.find((node) => node.slug === "typeof-null")).toMatchObject({
          parentSlug: nodeSlug,
          role: "side",
          isOverlaySplit: true,
          hasCheck: true,
          status: "active",
        });
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "typeof-null" })).role).toBe(
          "side",
        );
        expect(withChild.nodes.find((node) => node.slug === nodeSlug)?.childrenSlugs).toEqual([
          "discriminated-unions",
          "generic-unwrap",
          "typeof-null",
        ]);
        expect(
          yield* learn
            .proposePatch({
              workspaceRoot,
              nodeSlug,
              op: { op: "split", childSlug: "generic-unwrap", childTitle: "x", childMaterial: "x" },
              summary: "Collides",
            })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "split-slug-taken" });

        const suggestLesson = (childSlug: string, sent: Partial<LearnProposePatchInput> = {}) =>
          learn.proposePatch({
            workspaceRoot,
            nodeSlug,
            op: { op: "split", childSlug, childTitle: childSlug, childMaterial: "More." },
            summary: "More practice",
            trigger: "struggle",
            reason: "You failed this check three times.",
            ...sent,
          });
        const extra = yield* suggestLesson("extra");
        const again = yield* suggestLesson("extra");
        yield* suggestLesson("own-split", { trigger: undefined, reason: undefined });
        yield* suggestLesson("rewritten", { op: { op: "answer", explanation: "Not a lesson." } });
        yield* suggestLesson("graded", {
          op: { op: "attach", kind: "check", title: "Graded", checkSpec: { command: "true" } },
        });
        const suggested = yield* learn.getTree({ workspaceRoot });
        expect(suggested.pendingSuggestions?.map(({ id }) => id)).toEqual([extra.id, again.id]);
        expect(suggested.pendingSuggestions?.[0]).toMatchObject({
          trigger: "struggle",
          reason: "You failed this check three times.",
        });
        expect(suggested.nodes.some((node) => node.slug === "extra")).toBe(false);
        yield* learn.resolvePatch({ workspaceRoot, patchId: extra.id, action: "accept" });
        const added = yield* learn.getTree({ workspaceRoot });
        expect(added.pendingSuggestions).toBeUndefined();
        expect(added.nodes.find((node) => node.slug === "extra")?.role).toBe("side");
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "extra" })).splitPatchId).toBe(
          extra.id,
        );
        const removed = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: extra.id,
          action: "revert",
        });
        expect(removed.slug).toBe(nodeSlug);

        const lost = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug,
          op: { op: "rewrite", replacement: "never applied" },
          anchor: { text: "text that is not there", start: 0, end: 22, prefix: "", suffix: "" },
          summary: "Lost anchor",
        });
        const orphaned = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: lost.id,
          action: "accept",
        });
        expect(orphaned.orphanedPatches.map((patch) => [patch.id, patch.status])).toEqual([
          [lost.id, "orphaned"],
        ]);
        expect(orphaned.zoomContent.material).not.toContain("never applied");

        const reanchored = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: lost.id,
          action: "reanchor",
          anchor: anchorOn(base, "One trap"),
        });
        expect(reanchored.orphanedPatches).toEqual([]);
        expect(reanchored.zoomContent.material).toContain("never applied: `typeof []`");

        const reverted = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: answer.id,
          action: "revert",
        });
        expect(reverted.activePatches.map((patch) => patch.id)).toEqual([split.id, lost.id]);
        expect(reverted.zoomContent.material).not.toContain("**Answer**");

        expect(yield* readCourse(workspaceRoot)).toEqual(course);

        yield* writeWorkspaceFile(
          workspaceRoot,
          `course/nodes/${nodeSlug}/material.md`,
          "# Another text\n",
        );
        const moved = yield* learn.readNode({ workspaceRoot, nodeSlug });
        expect(moved.orphanedPatches.map((patch) => patch.id)).toEqual([lost.id]);
        const discarded = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: lost.id,
          action: "discard",
        });
        expect(discarded.orphanedPatches).toEqual([]);
        expect(
          yield* learn
            .resolvePatch({ workspaceRoot, patchId: split.id, action: "discard" })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnPatchConflictError" });

        // The same save finds that the extra lesson lost its own place.
        const extraLesson = yield* suggestLesson("short-lived", {
          anchor: anchorOn("# Another text\n", "Another"),
        });
        yield* learn.resolvePatch({ workspaceRoot, patchId: extraLesson.id, action: "accept" });
        const inExtra = yield* Effect.forEach(["one", "two"], (replacement) =>
          learn
            .proposePatch({
              workspaceRoot,
              nodeSlug: "short-lived",
              op: { op: "rewrite", replacement },
              anchor: { text: "not there", start: 0, end: 9, prefix: "", suffix: "" },
              summary: "Lost anchor",
            })
            .pipe(
              Effect.tap(({ id }) =>
                learn.resolvePatch({ workspaceRoot, patchId: id, action: "accept" }),
              ),
            ),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          `course/nodes/${nodeSlug}/material.md`,
          "# Rewritten\n",
        );
        for (const { id: patchId } of inExtra) {
          const parent = yield* learn.resolvePatch({ workspaceRoot, patchId, action: "discard" });
          expect(parent.slug).toBe(nodeSlug);
          expect(parent.orphanedPatches.map((patch) => patch.id)).toEqual([extraLesson.id]);
        }
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "dry-runs a check without touching progress, and refuses to record one on a locked node",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        const tree = yield* writePracticeFixture({ workspaceRoot });
        const progressFile = path.join(workspaceRoot, ".heurel-learn", "progress.sqlite");
        const nodeSlug = "discriminated-unions";
        expect(tree.nodes.find((node) => node.slug === nodeSlug)?.status).toBe("locked");
        expect(yield* learn.runCheck({ workspaceRoot, nodeSlug }).pipe(Effect.flip)).toMatchObject({
          _tag: "LearnInvalidRequestError",
          reason: "node-locked",
          nodeSlug,
        });

        yield* writeWorkspaceFile(workspaceRoot, "exercises/discriminated-unions.ts", "both");
        const dryRun = yield* learn.runCheck({ workspaceRoot, nodeSlug, recordProgress: false });
        expect(dryRun).toMatchObject({ status: "locked", lastCheck: { passed: true } });
        expect(dryRun.fsrs).toBeUndefined();
        expect(yield* fileSystem.exists(progressFile)).toBe(false);
        const after = yield* learn.getTree({ workspaceRoot });
        expect(after.activeNodeSlug).toBe(tree.activeNodeSlug);
        expect(after.lastSessionHandoff).toBeUndefined();
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug })).lastCheck).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect("refuses workspaces it cannot resolve and writes a planted link would redirect", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* makeWorkspace;
      const outside = yield* makeWorkspace;

      for (const [input, reason] of [
        ["relative/path", "not-absolute"],
        [path.join(workspaceRoot, "missing"), "not-found"],
        [`${workspaceRoot}\0`, "null-byte"],
      ] as const) {
        expect(yield* learn.getTree({ workspaceRoot: input }).pipe(Effect.flip)).toMatchObject({
          _tag: "LearnWorkspaceInvalidError",
          reason,
        });
      }
      expect((yield* learn.getTree({ workspaceRoot }).pipe(Effect.flip))._tag).toBe(
        "LearnCourseNotFoundError",
      );

      yield* writePracticeFixture({ workspaceRoot });
      expect(
        yield* learn.getTree({ workspaceRoot, courseId: "other-course" }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnCourseIdMismatchError" });

      NodeFS.symlinkSync(outside, path.join(workspaceRoot, ".heurel-learn"), "junction");
      expect(
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "type-narrowing" }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnPathEscapeError", boundary: "learn-data" });
      expect(yield* fileSystem.readDirectory(outside)).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it("exposes only exercise paths that stay inside the workspace", () => {
    expect(LearnService.normalizeExercisePath(" ./././exercises\\a.ts ")).toBe("exercises/a.ts");
    expect(LearnService.normalizeExercisePath("exercises/./nested//b.ts")).toBe(
      "exercises/nested/b.ts",
    );
    for (const raw of [
      undefined,
      "",
      "  ",
      "./",
      "../outside.ts",
      "exercises/../../outside.ts",
      "/etc/passwd",
      "\\\\server\\share\\a.ts",
      "C:\\foo.ts",
      "c:foo.ts",
    ]) {
      expect(LearnService.normalizeExercisePath(raw), String(raw)).toBeUndefined();
    }
  });

  it.effect(
    "tracks depth, FSRS scheduling, Mistake Journal lifecycle, external checks, and session handoff",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        const initial = yield* writePracticeFixture({ workspaceRoot });
        expect(initial.goal).toBeDefined();
        expect(initial.targetApp).toBe("VS Code");
        expect(initial.target).toEqual({
          surface: "code",
          appId: "vscode",
          displayName: "VS Code",
        });
        expect(initial.verifierKind).toBe("shell");
        expect(
          initial.nodes.find((node) => node.slug === "discriminated-unions")?.prerequisites,
        ).toEqual(["type-narrowing"]);

        const fastTrack = yield* learn.setDepth({ workspaceRoot, depth: "fast-track" });
        expect(fastTrack.depth).toBe("fast-track");

        // External failed check with criteria and mistakeCategory auto-logs a Mistake Journal entry.
        const failed = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: false,
          summary: "2 of 3 criteria passed.",
          criteria: [
            { label: "Handles strings", passed: true },
            { label: "Handles arrays", passed: false, detail: "Check Array.isArray first." },
          ],
          misconceptionTag: "typeof-array",
          mistakeCategory: "concept",
          feedback: "typeof [] returns object.",
        });
        expect(failed.lastCheck?.passed).toBe(false);
        expect(failed.lastCheckCriteria).toHaveLength(2);
        expect(failed.fsrs).toBeUndefined();
        expect(failed.mistakes).toHaveLength(1);
        expect(failed.mistakes?.[0]).toMatchObject({
          nodeSlug: "type-narrowing",
          category: "concept",
          status: "active",
          cleanReps: 0,
          requiredCleanReps: 2,
        });

        // Repeating the same misconception dedupes rather than creating duplicate active entries.
        const repeated = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: false,
          summary: "Still using typeof on array.",
          misconceptionTag: "typeof-array",
          mistakeCategory: "concept",
          feedback: "typeof [] returns object.",
        });
        expect(repeated.mistakes).toHaveLength(1);

        // Two clean unassisted passes transition active -> retrying -> resolved.
        const firstClean = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          verifier: "widget",
          summary: "All criteria passed.",
          criteria: [
            { label: "Handles strings", passed: true },
            { label: "Handles arrays", passed: true },
          ],
        });
        expect(firstClean.status).toBe("owned");
        expect(firstClean.mistakes?.[0]).toMatchObject({ status: "retrying", cleanReps: 1 });
        expect(firstClean.fsrs).toMatchObject({ reps: 1, isDue: false });

        // Replaying the very same submission is not another rep.
        const replayed = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          verifier: "widget",
          summary: "All criteria passed.",
          criteria: [
            { label: "Handles strings", passed: true },
            { label: "Handles arrays", passed: true },
          ],
        });
        expect(replayed.mistakes?.[0]).toMatchObject({ status: "retrying", cleanReps: 1 });
        // A model's pass is advice and never counts as a rep.
        const byAgent = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          summary: "Tutor thinks it is fixed.",
        });
        expect(byAgent.mistakes?.[0]).toMatchObject({ status: "retrying", cleanReps: 1 });

        const secondClean = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          verifier: "widget",
          summary: "Clean second rep.",
        });
        expect(secondClean.mistakes?.[0]).toMatchObject({ status: "resolved", cleanReps: 2 });

        // Manual mistake logging, reopening, and resolving.
        const manual = yield* learn.recordMistake({
          workspaceRoot,
          nodeSlug: "generic-unwrap",
          category: "application",
          summary: "Used truthiness check on some(0)",
          requiredCleanReps: 2,
        });
        const manualId = manual.mistakes?.[0]?.id ?? "";
        expect(manualId).not.toBe("");
        // Resolving without earned reps sets the entry aside rather than faking mastery.
        const resolved = yield* learn.resolveMistake({
          workspaceRoot,
          mistakeId: manualId,
          action: "resolve",
        });
        expect(resolved.mistakes?.[0]).toMatchObject({ status: "dismissed", cleanReps: 0 });
        expect(
          (yield* learn.getTree({ workspaceRoot })).nodes.find(
            (node) => node.slug === "generic-unwrap",
          )?.mistakeCount,
        ).toBe(0);
        const reopened = yield* learn.resolveMistake({
          workspaceRoot,
          mistakeId: manualId,
          action: "reopen",
        });
        expect(reopened.mistakes?.[0]).toMatchObject({ status: "active", cleanReps: 0 });

        // Only owned nodes are reviewed; FSRS due detection follows TestClock past dueAt.
        expect(
          yield* learn
            .recordReview({ workspaceRoot, nodeSlug: "generic-unwrap", rating: 3 })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "node-not-owned" });
        const reviewed = yield* learn.recordReview({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          rating: 3,
        });
        expect(reviewed.fsrs?.reps).toBe(4);
        expect(reviewed.fsrs?.isDue).toBe(false);

        yield* TestClock.adjust("365 days");
        const afterDays = yield* learn.getTree({ workspaceRoot });
        expect(afterDays.dueReviewSlugs).toEqual(["type-narrowing"]);
        expect(afterDays.lastSessionHandoff?.nodeSlug).toBe("type-narrowing");
        const dueNode = afterDays.nodes.find((node) => node.slug === "type-narrowing");
        expect(dueNode?.fsrs?.isDue).toBe(true);
        expect(dueNode?.fsrs?.retrievability).toBeLessThan(0.9);
        expect(afterDays.nodes.find((node) => node.slug === "generic-unwrap")?.mistakeCount).toBe(
          1,
        );
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect("carries a normalized target and version-resilient steps to the tree and node", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "bevels",
          title: "Bevels",
          target: { surface: "desktop-app", appId: "blender", versionRange: ">=4.0 <4.2" },
          nodes: [
            { slug: "bevel", title: "Bevel" },
            { slug: "slope", title: "Slope", targetApp: "GeoGebra" },
          ],
        }),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/bevel/material.md",
        [
          "---",
          "steps:",
          "  - title: Add a Bevel modifier",
          "    intent: Round the edges.",
          "    shortcuts: Ctrl+B",
          "    command: Add Modifier > Bevel",
          "    locate: { labels: [Bevel] }",
          "    versionRange: '>=4.2'",
          "---",
          "# Bevel",
          "",
        ].join("\n"),
      );
      yield* writeWorkspaceFile(workspaceRoot, "course/nodes/slope/material.md", "# Slope\n");

      const tree = yield* learn.getTree({ workspaceRoot });
      const blender = {
        surface: "desktop-app",
        appId: "blender",
        displayName: "Blender",
        versionRange: ">=4.0 <4.2",
      };
      expect(tree.target).toEqual(blender);
      expect(tree.targetApp).toBe("Blender");
      expect(tree.nodes.map((node) => node.target)).toEqual([
        blender,
        { surface: "desktop-app", appId: "geogebra", displayName: "GeoGebra" },
      ]);
      const node = yield* learn.readNode({ workspaceRoot, nodeSlug: "bevel" });
      expect(node.target).toEqual(blender);
      expect(node.steps?.[0]).toEqual({
        id: "step-1",
        title: "Add a Bevel modifier",
        done: false,
        intent: "Round the edges.",
        shortcuts: { default: "Ctrl+B" },
        command: "Add Modifier > Bevel",
        locate: { labels: ["Bevel"] },
        versionRange: ">=4.2",
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("fills a node's targetApp from its own target on a concept course", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "slopes",
          title: "Slopes",
          target: { surface: "concept" },
          nodes: [
            { slug: "idea", title: "Idea" },
            {
              slug: "graph",
              title: "Graph it",
              target: { surface: "desktop-app", appId: "geogebra", displayName: "GeoGebra" },
            },
          ],
        }),
      );
      yield* writeWorkspaceFile(workspaceRoot, "course/nodes/idea/material.md", "# Idea\n");
      yield* writeWorkspaceFile(workspaceRoot, "course/nodes/graph/material.md", "# Graph\n");

      const tree = yield* learn.getTree({ workspaceRoot });
      const graph = tree.nodes.find((node) => node.slug === "graph");
      expect(graph?.target).toMatchObject({ surface: "desktop-app", appId: "geogebra" });
      expect(graph?.targetApp).toBe("GeoGebra");
      expect(tree.nodes.find((node) => node.slug === "idea")?.targetApp).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "prefers frontmatter role over tree.json, keeps side missions non-blocking, and opens on the recommended path",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify(
            {
              id: "dag-roles",
              title: "DAG Roles",
              nodes: [
                { slug: "side-warmup", title: "Side Warmup", role: "core" },
                { slug: "entry-core", title: "Entry Core", prerequisites: ["side-warmup"] },
                {
                  slug: "final-capstone",
                  title: "Final Capstone",
                  role: "capstone",
                  prerequisites: ["entry-core", "side-warmup"],
                },
              ],
            },
            null,
            2,
          ),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/side-warmup/material.md",
          '---\nrole: side\ncheck: node -e "process.exit(1)"\n---\n# Side Warmup\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/entry-core/material.md",
          '---\ncheck: node -e "process.exit(0)"\n---\n# Entry Core\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/final-capstone/material.md",
          '---\ncheck: node -e "process.exit(0)"\n---\n# Final Capstone\n',
        );

        const initial = yield* learn.getTree({ workspaceRoot });
        expect(initial.recommendedGoal).toBe("final-capstone");
        // Starts at the entry of the recommended path rather than the side mission listed first.
        expect(initial.activeNodeSlug).toBe("entry-core");
        expect(initial.nodes.map((node) => [node.slug, node.role, node.tier, node.status])).toEqual(
          [
            ["side-warmup", "side", undefined, "active"],
            ["entry-core", undefined, undefined, "active"],
            ["final-capstone", "capstone", undefined, "locked"],
          ],
        );
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "side-warmup" })).role).toBe(
          "side",
        );

        // Passing entry-core unlocks final-capstone even though side-warmup is still unowned.
        yield* learn.runCheck({ workspaceRoot, nodeSlug: "entry-core" });
        const afterEntry = yield* learn.getTree({ workspaceRoot });
        expect(afterEntry.nodes.find((node) => node.slug === "final-capstone")?.status).toBe(
          "active",
        );
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect("reads legacy kinds as article, quiz, or hands-on without losing their practice", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "legacy",
          nodes: [
            { slug: "intro", kind: "lesson" },
            { slug: "drill", kind: "lesson", prerequisites: ["intro"] },
            { slug: "recipe", kind: "playbook", prerequisites: ["intro"] },
            { slug: "finale", kind: "capstone", prerequisites: ["drill"] },
            {
              slug: "practice",
              kind: "hands-on",
              companionOf: "intro",
              prerequisites: ["intro"],
            },
          ],
        }),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/intro/material.md",
        "---\nsummary: One owner per value.\n---\n# Intro\n\nEvery value has one owner.\n",
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/drill/material.md",
        '---\ncheck: node -e "process.exit(0)"\n---\n# Drill\n',
      );

      const tree = yield* learn.getTree({ workspaceRoot });
      expect(tree.nodes.map((node) => [node.slug, node.kind, node.role, node.handsOn])).toEqual([
        ["intro", "article", undefined, false],
        // An older lesson that carried a check keeps it as its own hands-on node.
        ["drill", "hands-on", undefined, true],
        ["recipe", "article", "side", false],
        ["finale", "hands-on", "capstone", true],
        ["practice", "hands-on", undefined, true],
      ]);
      expect(tree.nodes[0]?.summary).toBe("One owner per value.");
      expect(tree.nodes[4]?.companionOf).toBe("intro");
      const intro = yield* learn.readNode({ workspaceRoot, nodeSlug: "intro" });
      expect(intro).toMatchObject({ kind: "article", summary: "One owner per value." });
      expect(tree.recommendedGoal).toBe("finale");
    }).pipe(Effect.provide(layerTest)),
  );

  const writeReadingCourse = Effect.fn("test.writeReadingCourse")(function* (
    workspaceRoot: string,
  ) {
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/tree.json",
      JSON.stringify({
        id: "reading",
        recommendedGoal: "check-in",
        nodes: [
          { slug: "moves", kind: "article", cognitiveType: "concept" },
          { slug: "borrows", kind: "article", prerequisites: ["moves"] },
          { slug: "check-in", kind: "quiz", prerequisites: ["borrows"] },
        ],
      }),
    );
    yield* writeWorkspaceFile(workspaceRoot, "course/nodes/moves/material.md", "# Moves\n");
    yield* writeWorkspaceFile(workspaceRoot, "course/nodes/borrows/material.md", "# Borrows\n");
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/nodes/check-in/material.md",
      "---\nquiz:\n  passThreshold: 0.8\n  questions:\n    - prompt: Who owns it?\n      options: [One, Two]\n      answer: 0\n      explanation: One owner.\n---\n# Check-in\n",
    );
  });

  it.effect("never lets an article's cognitiveType turn it into a gate", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeReadingCourse(workspaceRoot);
      const tree = yield* learn.getTree({ workspaceRoot });
      expect(tree.nodes.map((node) => [node.slug, node.hasCheck, node.status])).toEqual([
        ["moves", false, "stub"],
        ["borrows", false, "stub"],
        ["check-in", true, "active"],
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("records reading once, on every client's tree, and moves Continue past it", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeReadingCourse(workspaceRoot);
      expect((yield* learn.getTree({ workspaceRoot })).activeNodeSlug).toBe("moves");

      const read = yield* learn.markRead({ workspaceRoot, nodeSlug: "moves" });
      const readAt = read.nodes.find((node) => node.slug === "moves")?.readAt;
      expect(readAt).toBeDefined();
      expect(read.activeNodeSlug).toBe("borrows");
      expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "moves" })).readAt).toBe(readAt);

      // Reading again keeps the first read time.
      const again = yield* learn.markRead({ workspaceRoot, nodeSlug: "moves" });
      expect(again.nodes.find((node) => node.slug === "moves")?.readAt).toBe(readAt);
      // Reading never counts as a check.
      expect(again.nodes.find((node) => node.slug === "moves")?.status).toBe("stub");
    }).pipe(Effect.provide(layerTest)),
  );

  const writeFolderNamedCourse = Effect.fn("test.writeFolderNamedCourse")(function* (
    workspaceRoot: string,
    slugs: ReadonlyArray<string> = ["moves", "borrows"],
  ) {
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/tree.json",
      JSON.stringify({
        nodes: slugs.map((slug, index) => ({
          slug,
          kind: "article",
          ...(index === 0 ? {} : { prerequisites: [slugs[index - 1]] }),
        })),
      }),
    );
  });

  it.live("pins a folder-named course on first progress, so moving the folder keeps it", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parent = yield* makeWorkspace;
      const before = path.join(parent, "rust-basics");
      yield* writeFolderNamedCourse(before);

      const fresh = yield* learn.getTree({ workspaceRoot: before });
      expect([fresh.courseId, fresh.courseIdSource]).toEqual(["rust-basics", "folder"]);
      yield* learn.markRead({ workspaceRoot: before, nodeSlug: "moves" });

      const after = path.join(parent, "renamed-later");
      yield* fileSystem.rename(before, after);
      const moved = yield* learn.getTree({ workspaceRoot: after });
      expect([moved.courseId, moved.courseIdSource]).toEqual(["rust-basics", "pinned"]);
      expect(moved.nodes.find((node) => node.slug === "moves")?.readAt).toBeDefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("keeps progress a legacy course saved under its old folder name, then pins it", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parent = yield* makeWorkspace;
      const workspaceRoot = path.join(parent, "new-name");
      yield* writeFolderNamedCourse(workspaceRoot);
      yield* writeWorkspaceFile(
        workspaceRoot,
        `${LEGACY_LEARN_DATA_DIR}/progress/old-name.json`,
        JSON.stringify({
          version: 1,
          nodes: { moves: { hintLevel: 0, checkHistory: [], readAt: "2026-01-01T00:00:00.000Z" } },
        }),
      );

      const adopted = yield* learn.getTree({ workspaceRoot });
      expect([adopted.courseId, adopted.courseIdSource]).toEqual(["old-name", "folder"]);
      expect(adopted.nodes.find((node) => node.slug === "moves")?.readAt).toBe(
        "2026-01-01T00:00:00.000Z",
      );

      yield* learn.markRead({ workspaceRoot, nodeSlug: "borrows" });
      const identity = yield* fileSystem.readFileString(
        path.join(workspaceRoot, LEGACY_LEARN_DATA_DIR, "identity.json"),
      );
      expect(JSON.parse(identity)).toMatchObject({ version: 3, courseId: "old-name" });
      expect((yield* learn.getTree({ workspaceRoot })).courseIdSource).toBe("pinned");
      // The course keeps the folder it has, so its progress never splits in two.
      expect(yield* fileSystem.exists(path.join(workspaceRoot, ".heurel-learn"))).toBe(false);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("keeps an authored course id over any pin", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeReadingCourse(workspaceRoot);
      yield* writeWorkspaceFile(
        workspaceRoot,
        ".heurel-learn/identity.json",
        JSON.stringify({ version: 1, courseId: "something-else" }),
      );
      const tree = yield* learn.getTree({ workspaceRoot });
      expect([tree.courseId, tree.courseIdSource]).toEqual(["reading", "authored"]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("says which nodes are planned, ready, or need repair", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "readiness",
          nodes: [
            { slug: "written", kind: "article" },
            { slug: "outline", kind: "article" },
            { slug: "broken", kind: "article", prerequisites: ["gone"] },
          ],
        }),
      );
      yield* writeWorkspaceFile(workspaceRoot, "course/nodes/written/material.md", "# Written\n");
      yield* writeWorkspaceFile(workspaceRoot, "course/nodes/outline/material.md", "  \n");
      yield* writeWorkspaceFile(workspaceRoot, "course/nodes/broken/material.md", "# Broken\n");
      const tree = yield* learn.getTree({ workspaceRoot });
      expect(tree.nodes.map((node) => [node.slug, node.readiness])).toEqual([
        ["written", "ready"],
        ["outline", "planned"],
        ["broken", "needs-repair"],
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("saves, edits, forks, selects and retires routes without touching progress", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeFolderNamedCourse(workspaceRoot, ["moves", "borrows", "lifetimes"]);
      const before = yield* learn.markRead({ workspaceRoot, nodeSlug: "moves" });

      const created = yield* learn.updateRoutes({
        workspaceRoot,
        change: {
          action: "create",
          name: "Quick start",
          steps: ["moves", "borrows"],
          activate: true,
        },
      });
      const route = created.routes?.saved[0];
      expect(route?.name).toBe("Quick start");
      expect(created.routes?.active).toEqual({ kind: "saved", routeId: route?.id });

      const unknown = yield* learn
        .updateRoutes({
          workspaceRoot,
          change: { action: "update", routeId: route?.id ?? "", steps: ["moves", "nope"] },
        })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("LearnInvalidRequestError");

      const forked = yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "fork", routeId: route?.id ?? "", name: "Deeper" },
      });
      const fork = forked.routes?.saved[1];
      expect([fork?.name, fork?.forkedFrom, fork?.steps]).toEqual([
        "Deeper",
        route?.id,
        ["moves", "borrows"],
      ]);
      const edited = yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "update", routeId: fork?.id ?? "", steps: ["moves", "lifetimes"] },
      });
      expect(edited.routes?.saved.map((saved) => saved.steps)).toEqual([
        ["moves", "borrows"],
        ["moves", "lifetimes"],
      ]);

      const retired = yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "deactivate", routeId: route?.id ?? "" },
      });
      expect(retired.routes?.active).toBeUndefined();
      expect(retired.routes?.saved[0]?.deactivatedAt).toBeDefined();
      const inactive = yield* learn
        .updateRoutes({
          workspaceRoot,
          change: { action: "select", route: { kind: "saved", routeId: route?.id ?? "" } },
        })
        .pipe(Effect.flip);
      expect(inactive._tag).toBe("LearnInvalidRequestError");

      const goal = yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "select", route: { kind: "goal", goalSlug: "lifetimes" } },
      });
      expect(goal.routes?.active).toEqual({ kind: "goal", goalSlug: "lifetimes" });

      // A node the course drops stays on the route, flagged, and can still be edited around.
      yield* writeFolderNamedCourse(workspaceRoot, ["moves", "lifetimes"]);
      const changed = yield* learn.getTree({ workspaceRoot });
      expect(changed.routes?.saved[0]?.missingSteps).toEqual(["borrows"]);
      yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "update", routeId: route?.id ?? "", name: "Quick start (old)" },
      });

      const deleted = yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "delete", routeId: fork?.id ?? "" },
      });
      expect(deleted.routes?.saved.map((saved) => saved.name)).toEqual(["Quick start (old)"]);
      expect(deleted.routes?.active).toEqual({ kind: "goal", goalSlug: "lifetimes" });

      // Dropping every step of an active saved route clears active while keeping the route for repair.
      yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "reactivate", routeId: route?.id ?? "" },
      });
      const followed = yield* learn.updateRoutes({
        workspaceRoot,
        change: { action: "select", route: { kind: "saved", routeId: route?.id ?? "" } },
      });
      expect(followed.routes?.active).toEqual({ kind: "saved", routeId: route?.id });
      yield* writeFolderNamedCourse(workspaceRoot, ["lifetimes"]);
      const emptied = yield* learn.getTree({ workspaceRoot });
      expect(emptied.routes?.active).toBeUndefined();
      expect(emptied.routes?.saved[0]?.missingSteps).toEqual(["moves", "borrows"]);
      yield* writeFolderNamedCourse(workspaceRoot, ["moves", "borrows", "lifetimes"]);
      expect((yield* learn.getTree({ workspaceRoot })).nodes).toEqual(before.nodes);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "keeps opening a course whose old routes JSON is malformed, and leaves that file alone",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeFolderNamedCourse(workspaceRoot, ["moves", "borrows"]);
        const initial = yield* learn.getTree({ workspaceRoot });
        const relativeRoutesPath = `.heurel-learn/routes/${initial.courseId}.json`;
        const routesPath = path.join(workspaceRoot, ...relativeRoutesPath.split("/"));
        const malformed = '{"version":1,"routes":[broken\n';
        yield* writeWorkspaceFile(workspaceRoot, relativeRoutesPath, malformed);

        const reopened = yield* learn.getTree({ workspaceRoot });
        expect(reopened.courseId).toBe(initial.courseId);
        expect(reopened.nodes.map((node) => node.slug)).toEqual(["moves", "borrows"]);
        expect(reopened.routes).toEqual({ saved: [] });
        expect(reopened.routes?.active).toBeUndefined();

        const created = yield* learn.updateRoutes({
          workspaceRoot,
          change: { action: "create", name: "Fresh", steps: ["moves"] },
        });
        expect(created.routes?.saved.map((route) => route.name)).toEqual(["Fresh"]);
        expect(yield* fileSystem.readFileString(routesPath)).toBe(malformed);
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect("records a quiz passed on a retry as Silver, and never takes back a cold Gold", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeReadingCourse(workspaceRoot);
      const quiz = {
        workspaceRoot,
        nodeSlug: "check-in",
        verifier: "quiz" as const,
        score: 1,
        quizAnswers: [{ questionId: "q1", passed: true, answer: "Borrow it" }],
      };

      const retry = yield* learn.recordExternalCheck({
        ...quiz,
        passed: true,
        summary: "Quiz: 1/1 on a retry.",
        assisted: true,
      });
      expect(retry).toMatchObject({ status: "assisted", lastCheck: { assisted: true } });
      expect(retry.fsrs).toBeUndefined();

      const cold = yield* learn.recordExternalCheck({ ...quiz, passed: true, summary: "1/1" });
      expect(cold.status).toBe("owned");

      const practice = yield* learn.recordExternalCheck({
        ...quiz,
        passed: true,
        summary: "Quiz: 1/1 on a retry.",
        assisted: true,
      });
      expect(practice.status).toBe("owned");
      expect(practice.lastCheck?.assisted).toBeUndefined();
      // Every attempt lands in the history, the one that keeps Gold included.
      expect(practice.quizAttempts?.map(({ passed, assisted }) => ({ passed, assisted }))).toEqual([
        { passed: true, assisted: true },
        { passed: true, assisted: undefined },
        { passed: true, assisted: true },
      ]);
      expect(practice.quizAttempts?.[0]?.answers).toEqual(quiz.quizAnswers);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "merges relationships.json into the tree's relationships without touching prerequisites",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            nodes: [{ slug: "borrowing" }, { slug: "lifetimes", prerequisites: ["borrowing"] }],
            relationships: [{ from: "lifetimes", to: "borrowing", kind: "uses" }],
          }),
        );
        const before = yield* learn.getTree({ workspaceRoot });
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/relationships.json",
          JSON.stringify({
            relationships: [
              { from: "lifetimes", to: "borrowing", kind: "uses" },
              { from: "borrowing", to: "lifetimes", kind: "related" },
              { from: "borrowing", to: "missing", kind: "combines" },
            ],
          }),
        );

        const tree = yield* learn.getTree({ workspaceRoot });
        expect(tree.relationships).toEqual([
          { from: "lifetimes", to: "borrowing", kind: "uses" },
          { from: "borrowing", to: "lifetimes", kind: "related" },
        ]);
        expect(tree.nodes.map((node) => [node.slug, node.prerequisites, node.status])).toEqual(
          before.nodes.map((node) => [node.slug, node.prerequisites, node.status]),
        );
        const report = yield* learn.compileCourse({ workspaceRoot });
        expect(report.warnings.map((issue) => issue.code)).toContain(
          "unknown_relationship_endpoint",
        );
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "carries clusters, node kinds, icons, sheets, and quizzes, and completes a quiz through an external check",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "rust-ownership",
            title: "Rust Ownership",
            clusters: [
              { id: "ownership", title: "Ownership", color: "amber", icon: "layers" },
              { id: "ownership", title: "Duplicate", color: "blue" },
              { id: "practice", title: "Practice", color: "emerald" },
            ],
            nodes: [
              { slug: "ownership-map", kind: "hub", cluster: "ownership", icon: "compass" },
              {
                slug: "move-quiz",
                kind: "lesson",
                cluster: "ownership",
                icon: "book",
                prerequisites: ["ownership-map"],
              },
              {
                slug: "ownership-capstone",
                role: "capstone",
                cluster: "practice",
                prerequisites: ["ownership-map", "move-quiz"],
              },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/ownership-map/material.md",
          "---\nsheet: Own, borrow, or clone.\n---\n# Ownership map\n\nEvery value has one owner.\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/move-quiz/material.md",
          [
            "---",
            "kind: quiz",
            "icon: help",
            "quiz:",
            "  passThreshold: 80",
            "  questions:",
            "    - prompt: What happens to a String after `let b = a;`?",
            "      options: [It is copied, It is moved]",
            "      answer: 1",
            "      explanation: String is not Copy.",
            "      misconceptionTag: move-is-copy",
            "---",
            "# Move quiz",
            "",
            "- Moves transfer ownership.",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/ownership-capstone/material.md",
          '---\ncheck: node -e "process.exit(0)"\n---\n# Ownership capstone\n',
        );

        const tree = yield* learn.getTree({ workspaceRoot });
        expect(tree.clusters).toEqual([
          { id: "ownership", title: "Ownership", color: "amber", icon: "layers" },
          { id: "practice", title: "Practice", color: "emerald" },
        ]);
        expect(
          tree.nodes.map((node) => [
            node.slug,
            node.kind,
            node.cluster,
            node.icon,
            node.hasCheck,
            node.hasQuiz,
            node.status,
          ]),
        ).toEqual([
          // A legacy hub reads as a landmark article.
          ["ownership-map", "article", "ownership", "compass", false, undefined, "stub"],
          // Frontmatter overrides tree.json, and a quiz is checkable without a shell command.
          ["move-quiz", "quiz", "ownership", "help", true, true, "active"],
          ["ownership-capstone", "hands-on", "practice", undefined, true, undefined, "locked"],
        ]);
        expect(tree.nodes.map((node) => node.landmark)).toEqual([true, undefined, undefined]);
        // The unread overview comes before the quiz that checks it.
        expect(tree.activeNodeSlug).toBe("ownership-map");

        const hub = yield* learn.readNode({ workspaceRoot, nodeSlug: "ownership-map" });
        expect(hub).toMatchObject({
          hasSheet: true,
          zoomContent: { sheet: "Own, borrow, or clone." },
        });
        const quiz = yield* learn.readNode({ workspaceRoot, nodeSlug: "move-quiz" });
        expect(quiz.hasSheet).toBe(false);
        expect(quiz.zoomContent.sheet).toBe("- Moves transfer ownership.");
        expect(quiz.quiz).toEqual({
          passThreshold: 0.8,
          questions: [
            {
              id: "q1",
              kind: "single-choice",
              prompt: "What happens to a String after `let b = a;`?",
              options: ["It is copied", "It is moved"],
              correctIndices: [1],
              explanation: "String is not Copy.",
              misconceptionTag: "move-is-copy",
            },
          ],
        });

        const missed = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "move-quiz",
          passed: false,
          summary: "Quiz: 0/1 correct.",
          misconceptionTag: "move-is-copy",
          mistakeCategory: "concept",
        });
        expect(missed).toMatchObject({ status: "active", lastCheck: { passed: false } });
        expect(missed.mistakes).toMatchObject([{ nodeSlug: "move-quiz", status: "active" }]);

        const passed = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "move-quiz",
          passed: true,
          verifier: "quiz",
          summary: "Quiz: 1/1 correct.",
          criteria: [{ label: "q1", passed: true }],
        });
        expect(passed).toMatchObject({ status: "owned", lastCheck: { passed: true } });
        expect(passed.fsrs?.reps).toBe(1);

        // A stray command check on a node without one leaves an owned quiz and a hub untouched.
        const rerunQuiz = yield* learn.runCheck({ workspaceRoot, nodeSlug: "move-quiz" });
        expect(rerunQuiz).toMatchObject({ status: "owned", lastCheck: { passed: true } });
        expect(rerunQuiz.lastCheck?.reasonCode).toBeUndefined();
        const rerunHub = yield* learn.runCheck({ workspaceRoot, nodeSlug: "ownership-map" });
        expect(rerunHub.status).toBe("stub");
        expect(rerunHub.lastCheck).toBeUndefined();
        expect(yield* learn.readNode({ workspaceRoot, nodeSlug: "move-quiz" })).toMatchObject({
          status: "owned",
          lastCheck: { passed: true },
        });
        expect(
          (yield* learn.readNode({ workspaceRoot, nodeSlug: "ownership-map" })).lastCheck,
        ).toBeUndefined();
        expect(
          (yield* learn.getTree({ workspaceRoot })).nodes.find(
            (node) => node.slug === "ownership-capstone",
          )?.status,
        ).toBe("active");
      }).pipe(Effect.provide(layerTest)),
  );

  it.live("verifies the starter capstone twin-rep check with real Node execution", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writePracticeFixture({ workspaceRoot });

      for (const nodeSlug of ["type-narrowing", "discriminated-unions", "generic-unwrap"]) {
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug,
          passed: true,
          summary: `Owned ${nodeSlug}`,
        });
      }
      for (let request = 0; request < 3; request += 1) {
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      }

      const shipped = yield* learn.runCheck({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      expect(shipped).toMatchObject({
        status: "active",
        lastCheck: { passed: false },
        twinRep: { status: "pending", lastCheck: { passed: false } },
      });

      yield* writeWorkspaceFile(workspaceRoot, "exercises/event-pipeline.ts", "both");
      const repOne = yield* learn.runCheck({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      expect(repOne).toMatchObject({
        status: "assisted",
        lastCheck: { passed: true },
        twinRep: { status: "pending", lastCheck: { passed: true } },
      });
      expect(repOne.twinRep?.lastCheck?.output).toContain("PASS case");

      yield* learn.startTwinRep({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      yield* TestClock.adjust("1 second");
      const owned = yield* learn.runCheck({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      expect(owned).toMatchObject({
        status: "owned",
        lastCheck: { passed: true },
        twinRep: { status: "passed", lastCheck: { passed: true } },
      });
    }).pipe(Effect.provide(Layer.merge(layerTest, TestClock.layer()))),
  );

  it.effect(
    "resolves handsOn eligibility on tree snapshots, node summaries, and node documents",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;

        // 1. Default auto-detection with frontmatter overrides and overlay splits.
        const autoWorkspace = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/tree.json",
          JSON.stringify({
            id: "auto-hands-on",
            title: "Auto Hands-On",
            nodes: [
              { slug: "overview-hub", kind: "hub" },
              { slug: "concept-lesson", kind: "lesson", prerequisites: ["overview-hub"] },
              {
                slug: "lesson-with-exercise",
                kind: "lesson",
                prerequisites: ["concept-lesson"],
              },
              {
                slug: "inline-quiz",
                kind: "quiz",
                verifierKind: "hybrid",
                prerequisites: ["concept-lesson"],
              },
              {
                slug: "practice-challenge",
                kind: "challenge",
                prerequisites: ["inline-quiz"],
              },
              {
                slug: "opt-out-challenge",
                kind: "challenge",
                handsOn: true,
                prerequisites: ["inline-quiz"],
              },
              {
                slug: "opt-in-hub",
                kind: "hub",
                handsOn: false,
                prerequisites: ["overview-hub"],
              },
              {
                slug: "final-capstone",
                kind: "capstone",
                role: "capstone",
                prerequisites: ["practice-challenge"],
              },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/overview-hub/material.md",
          "# Overview\n\nJust reading.\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/concept-lesson/material.md",
          "# Concept\n\nMental model only.\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/lesson-with-exercise/material.md",
          "---\nexercise: exercises/small.ts\n---\n# Exercise Lesson\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/inline-quiz/material.md",
          "---\nkind: quiz\nverifierKind: hybrid\nquiz:\n  questions:\n    - prompt: Q?\n      explanation: Because.\n---\n# Quiz\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/practice-challenge/material.md",
          "# Practice\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/opt-out-challenge/material.md",
          "---\nhandsOn: false\n---\n# Conceptual Challenge\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/opt-in-hub/material.md",
          "---\nhandsOn: true\n---\n# Interactive Setup Hub\n",
        );
        yield* writeWorkspaceFile(
          autoWorkspace,
          "course/nodes/final-capstone/material.md",
          "# Capstone\n",
        );

        const autoTree = yield* learn.getTree({ workspaceRoot: autoWorkspace });
        expect(autoTree.handsOn).toBeUndefined();
        expect(autoTree.nodes.map((node) => [node.slug, node.handsOn])).toEqual([
          ["overview-hub", false],
          ["concept-lesson", false],
          ["lesson-with-exercise", true],
          ["inline-quiz", false],
          ["practice-challenge", true],
          ["opt-out-challenge", false],
          ["opt-in-hub", true],
          ["final-capstone", true],
        ]);
        for (const summary of autoTree.nodes) {
          const doc = yield* learn.readNode({
            workspaceRoot: autoWorkspace,
            nodeSlug: summary.slug,
          });
          expect(doc.handsOn).toBe(summary.handsOn);
        }

        // Overlay split children resolve handsOn based on whether they carry a checkSpec.
        const splitReading = yield* learn.proposePatch({
          workspaceRoot: autoWorkspace,
          nodeSlug: "concept-lesson",
          op: {
            op: "split",
            childSlug: "side-reading",
            childTitle: "Side Reading",
            childMaterial: "Pure note.",
          },
          summary: "Split reading",
        });
        yield* learn.resolvePatch({
          workspaceRoot: autoWorkspace,
          patchId: splitReading.id,
          action: "accept",
        });
        const splitDrill = yield* learn.proposePatch({
          workspaceRoot: autoWorkspace,
          nodeSlug: "concept-lesson",
          op: {
            op: "split",
            childSlug: "side-drill",
            childTitle: "Side Drill",
            childMaterial: "Checked drill.",
            checkSpec: { command: 'node -e "process.exit(0)"' },
          },
          summary: "Split drill",
        });
        yield* learn.resolvePatch({
          workspaceRoot: autoWorkspace,
          patchId: splitDrill.id,
          action: "accept",
        });
        const afterSplits = yield* learn.getTree({ workspaceRoot: autoWorkspace });
        expect(afterSplits.nodes.find((node) => node.slug === "side-reading")?.handsOn).toBe(false);
        expect(afterSplits.nodes.find((node) => node.slug === "side-drill")?.handsOn).toBe(true);

        // 2. Course-level opt-out disables hands-on unless a node explicitly opts in.
        const conceptualWorkspace = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          conceptualWorkspace,
          "course/tree.json",
          JSON.stringify({
            id: "linear-algebra-concepts",
            title: "Linear Algebra Concepts",
            handsOn: false,
            nodes: [
              { slug: "vectors", kind: "lesson" },
              {
                slug: "matrix-challenge",
                kind: "challenge",
                prerequisites: ["vectors"],
              },
              {
                slug: "numeric-lab",
                kind: "challenge",
                handsOn: true,
                prerequisites: ["vectors"],
              },
              {
                slug: "frontmatter-lab",
                kind: "lesson",
                prerequisites: ["vectors"],
              },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          conceptualWorkspace,
          "course/nodes/vectors/material.md",
          "# Vectors\n",
        );
        yield* writeWorkspaceFile(
          conceptualWorkspace,
          "course/nodes/matrix-challenge/material.md",
          "---\nexercise: exercises/matrix.py\ncheck: python -m pytest\n---\n# Matrix Challenge\n",
        );
        yield* writeWorkspaceFile(
          conceptualWorkspace,
          "course/nodes/numeric-lab/material.md",
          "# Numeric Lab\n",
        );
        yield* writeWorkspaceFile(
          conceptualWorkspace,
          "course/nodes/frontmatter-lab/material.md",
          "---\nhandsOn: true\n---\n# Frontmatter Lab\n",
        );

        const conceptualTree = yield* learn.getTree({ workspaceRoot: conceptualWorkspace });
        expect(conceptualTree.handsOn).toBe(false);
        expect(conceptualTree.nodes.map((node) => [node.slug, node.handsOn])).toEqual([
          ["vectors", false],
          ["matrix-challenge", false],
          ["numeric-lab", true],
          ["frontmatter-lab", true],
        ]);
        expect(
          (yield* learn.readNode({
            workspaceRoot: conceptualWorkspace,
            nodeSlug: "matrix-challenge",
          })).handsOn,
        ).toBe(false);
        expect(
          (yield* learn.readNode({
            workspaceRoot: conceptualWorkspace,
            nodeSlug: "numeric-lab",
          })).handsOn,
        ).toBe(true);
        expect(
          (yield* learn.readNode({
            workspaceRoot: conceptualWorkspace,
            nodeSlug: "frontmatter-lab",
          })).handsOn,
        ).toBe(true);

        // 3. A course-level verifierKind (e.g. file) must not mark reading hubs/lessons as checked or hands-on.
        const fileCourseWorkspace = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          fileCourseWorkspace,
          "course/tree.json",
          JSON.stringify({
            id: "spreadsheet-course",
            title: "Spreadsheet Course",
            verifierKind: "file",
            nodes: [
              { slug: "why-formulas-break", kind: "hub" },
              {
                slug: "relative-refs",
                kind: "lesson",
                prerequisites: ["why-formulas-break"],
              },
              {
                slug: "price-lookup",
                kind: "challenge",
                prerequisites: ["relative-refs"],
              },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          fileCourseWorkspace,
          "course/nodes/why-formulas-break/material.md",
          "# Why formulas break\n",
        );
        yield* writeWorkspaceFile(
          fileCourseWorkspace,
          "course/nodes/relative-refs/material.md",
          "# Relative refs\n",
        );
        yield* writeWorkspaceFile(
          fileCourseWorkspace,
          "course/nodes/price-lookup/material.md",
          "# Price lookup\n",
        );
        const fileTree = yield* learn.getTree({ workspaceRoot: fileCourseWorkspace });
        expect(
          fileTree.nodes.map((node) => ({
            slug: node.slug,
            hasCheck: node.hasCheck,
            handsOn: node.handsOn,
            verifierKind: node.verifierKind,
            status: node.status,
          })),
        ).toEqual([
          {
            slug: "why-formulas-break",
            hasCheck: false,
            handsOn: false,
            verifierKind: undefined,
            status: "stub",
          },
          {
            slug: "relative-refs",
            hasCheck: false,
            handsOn: false,
            verifierKind: undefined,
            status: "stub",
          },
          {
            slug: "price-lookup",
            hasCheck: true,
            handsOn: true,
            verifierKind: "file",
            status: "active",
          },
        ]);

        // 4. A node checked by observation refuses a command check instead of silently passing it by.
        for (const recordProgress of [true, false]) {
          expect(
            yield* learn
              .runCheck({
                workspaceRoot: fileCourseWorkspace,
                nodeSlug: "price-lookup",
                recordProgress,
              })
              .pipe(Effect.flip),
          ).toMatchObject({
            _tag: "LearnInvalidRequestError",
            reason: "observation-check-required",
            nodeSlug: "price-lookup",
            message: expect.stringContaining("learn_record_external_check"),
          });
        }
        const untouched = yield* learn.readNode({
          workspaceRoot: fileCourseWorkspace,
          nodeSlug: "price-lookup",
        });
        expect(untouched.status).toBe("active");
        expect(untouched.lastCheck).toBeUndefined();
        const readingRerun = yield* learn.runCheck({
          workspaceRoot: fileCourseWorkspace,
          nodeSlug: "why-formulas-break",
        });
        expect(readingRerun.status).toBe("stub");
        expect(readingRerun.lastCheck).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
  );
  it.live("grades a saved workbook, and never moves progress on a file it cannot read", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* makeWorkspace;
      const saveWorkbook = (bytes: Uint8Array) =>
        fileSystem.writeFile(path.join(workspaceRoot, "exercises", "orders.xlsx"), bytes);
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "orders-course",
          title: "Orders",
          nodes: [
            { slug: "order-totals", kind: "challenge" },
            { slug: "escape-hatch", kind: "challenge" },
          ],
        }),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/order-totals/material.md",
        [
          "---",
          "fileCheck:",
          "  path: exercises/orders.xlsx",
          "  assertions:",
          "    - { kind: xlsx-cell, cell: C4, formulaEquals: A4*B4 }",
          '    - { kind: xlsx-cell, cell: C5, formulaContains: "SUM(", valueEquals: 29 }',
          "---",
          "# Order totals",
          "",
        ].join("\n"),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/escape-hatch/material.md",
        [
          "---",
          "fileCheck:",
          "  path: ../outside.xlsx",
          "  assertions: [{ kind: text-contains, text: secret }]",
          "---",
          "# Escape hatch",
          "",
        ].join("\n"),
      );
      yield* fileSystem.makeDirectory(path.join(workspaceRoot, "exercises"));
      const nodeSlug = "order-totals";

      const tree = yield* learn.getTree({ workspaceRoot });
      expect(tree.nodes.find((node) => node.slug === nodeSlug)).toMatchObject({
        hasCheck: true,
        handsOn: true,
        verifierKind: "file",
        status: "active",
      });

      // 1. Nothing saved yet: the learner sees why, and nothing is recorded.
      const missing = yield* learn.runCheck({ workspaceRoot, nodeSlug });
      expect(missing).toMatchObject({
        status: "active",
        fileCheck: { path: "exercises/orders.xlsx" },
        lastCheck: { passed: false, reasonCode: "file_missing", verifier: "file" },
      });
      expect((yield* learn.readNode({ workspaceRoot, nodeSlug })).lastCheck).toBeUndefined();

      // 2. The workbook as Excel saves it, with dragged-down shared formulas, owns the node.
      yield* saveWorkbook(Fixtures.excelWorkbook());
      const owned = yield* learn.runCheck({ workspaceRoot, nodeSlug });
      expect(owned).toMatchObject({
        status: "owned",
        lastCheck: { passed: true, verifier: "file" },
      });

      // 3. A bomb or a corrupt save is reported but cannot cost the learner mastery.
      yield* saveWorkbook(Fixtures.bombWorkbook());
      const bomb = yield* learn.runCheck({ workspaceRoot, nodeSlug });
      expect(bomb).toMatchObject({
        status: "owned",
        lastCheck: { passed: false, reasonCode: "file_unreadable" },
      });
      expect(yield* learn.readNode({ workspaceRoot, nodeSlug })).toMatchObject({
        status: "owned",
        lastCheck: { passed: true },
      });

      // 4. A graded failure on an already-owned node preserves prior mastery and records lastRecheckFailure.
      yield* saveWorkbook(Fixtures.sheetsWorkbook());
      const failed = yield* learn.runCheck({ workspaceRoot, nodeSlug });
      expect(failed).toMatchObject({
        status: "owned",
        lastCheck: { passed: true, verifier: "file" },
        lastRecheckFailure: { passed: false, reasonCode: "assertion_failed", verifier: "file" },
      });

      // 5. A path out of the workspace is refused before anything is read.
      expect(
        yield* learn.runCheck({ workspaceRoot, nodeSlug: "escape-hatch" }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnPathEscapeError", boundary: "workspace" });
      expect(
        (yield* learn.readNode({ workspaceRoot, nodeSlug: "escape-hatch" })).lastCheck,
      ).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  describe("uploaded file checks", () => {
    const nodeSlug = "order-totals";
    const writeUploadCourse = Effect.fn("test.writeUploadCourse")(function* (
      workspaceRoot: string,
    ) {
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "orders-course",
          title: "Orders",
          nodes: [
            { slug: nodeSlug, kind: "challenge" },
            { slug: "shell-step", kind: "challenge" },
          ],
        }),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        `course/nodes/${nodeSlug}/material.md`,
        [
          "---",
          "fileCheck:",
          "  path: exercises/orders.xlsx",
          "  assertions:",
          "    - { kind: xlsx-cell, cell: C4, formulaEquals: A4*B4 }",
          '    - { kind: xlsx-cell, cell: C5, formulaContains: "SUM(", valueEquals: 29 }',
          "---",
          "# Order totals",
          "",
        ].join("\n"),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/shell-step/material.md",
        [
          "---",
          "check:",
          `  command: node -e "require('fs').writeFileSync('spawned.txt', 'x')"`,
          "---",
          "# Shell step",
          "",
        ].join("\n"),
      );
    });

    /** Writes bytes where an upload with this id would land and returns that path. */
    const stage = Effect.fn("test.stageUpload")(function* (
      attachmentId: string,
      bytes: Uint8Array,
    ) {
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
      const filePath = path.join(config.attachmentsDir, `${attachmentId}.xlsx`);
      yield* fileSystem.writeFile(filePath, bytes);
      return filePath;
    });
    const learnCheckId = () =>
      createPendingAttachmentId(".xlsx", PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT);

    // S4, S7′, S9–S11
    it.live(
      "grades an upload, deletes it on every outcome, and only a graded run moves progress",
      () =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const workspaceRoot = yield* makeWorkspace;
          yield* writeUploadCourse(workspaceRoot);
          const check = Effect.fn("test.checkUpload")(function* (bytes: Uint8Array | undefined) {
            const attachmentId = learnCheckId();
            const filePath = bytes === undefined ? undefined : yield* stage(attachmentId, bytes);
            const document = yield* learn.runCheck({ workspaceRoot, nodeSlug, attachmentId });
            if (filePath !== undefined) expect(NodeFS.existsSync(filePath)).toBe(false);
            return document;
          });

          expect(yield* check(Fixtures.excelWorkbook())).toMatchObject({
            status: "owned",
            lastCheck: { passed: true, verifier: "file" },
          });
          // The workspace path was never written: the upload's bytes were graded.
          expect(NodeFS.existsSync(`${workspaceRoot}/exercises/orders.xlsx`)).toBe(false);

          for (const [bytes, reasonCode] of [
            [new Uint8Array(LEARN_CHECK_MAX_FILE_BYTES + 1), "file_too_large"],
            [Fixtures.bombWorkbook(), "file_unreadable"],
            [undefined, "file_missing"],
          ] as const) {
            expect(yield* check(bytes)).toMatchObject({
              status: "owned",
              lastCheck: { passed: false, reasonCode },
            });
            expect(yield* learn.readNode({ workspaceRoot, nodeSlug })).toMatchObject({
              status: "owned",
              lastCheck: { passed: true },
            });
          }

          expect(yield* check(Fixtures.sheetsWorkbook())).toMatchObject({
            status: "owned",
            lastCheck: { passed: true, verifier: "file" },
            lastRecheckFailure: { passed: false, reasonCode: "assertion_failed" },
          });
        }).pipe(Effect.provide(layerTest)),
    );

    it.live("lets every newer check replace criteria an earlier verifier reported", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeUploadCourse(workspaceRoot);
        const tutorVerdict = (slug: string) =>
          learn.recordExternalCheck({
            workspaceRoot,
            nodeSlug: slug,
            passed: false,
            summary: "Tutor review.",
            criteria: [{ label: "Tutor criterion", passed: false }],
          });

        expect((yield* tutorVerdict(nodeSlug)).lastCheckCriteria).toHaveLength(1);
        // An ungraded run shows its own result and leaves the stored verdict alone.
        const lost = yield* learn.runCheck({
          workspaceRoot,
          nodeSlug,
          attachmentId: learnCheckId(),
        });
        expect(lost.lastCheck).toMatchObject({ reasonCode: "file_missing" });
        expect(lost).not.toHaveProperty("lastCheckCriteria");
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug })).lastCheckCriteria).toHaveLength(
          1,
        );

        const attachmentId = learnCheckId();
        yield* stage(attachmentId, Fixtures.excelWorkbook());
        const graded = yield* learn.runCheck({ workspaceRoot, nodeSlug, attachmentId });
        expect(graded.lastCheck).toMatchObject({ passed: true, verifier: "file" });
        expect(graded.lastCheck?.output).toMatch(/^✓ /);
        expect(graded).not.toHaveProperty("lastCheckCriteria");
        expect(yield* learn.readNode({ workspaceRoot, nodeSlug })).not.toHaveProperty(
          "lastCheckCriteria",
        );

        yield* tutorVerdict("shell-step");
        const shell = yield* learn.runCheck({ workspaceRoot, nodeSlug: "shell-step" });
        expect(shell.lastCheck).toMatchObject({ passed: true, verifier: "shell" });
        expect(shell).not.toHaveProperty("lastCheckCriteria");

        yield* tutorVerdict("shell-step");
        const plain = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "shell-step",
          passed: false,
          summary: "✗ Prints the total",
        });
        expect(plain).not.toHaveProperty("lastCheckCriteria");
      }).pipe(Effect.provide(layerTest)),
    );

    // S5, S10, S12, S12′
    it.live("borrows only the calling thread's attachments and never runs a shell node", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeUploadCourse(workspaceRoot);
        const ownThread = ThreadId.make("thread-a");
        const ownId = createAttachmentId(ownThread, ".xlsx")!;
        const ownPath = yield* stage(ownId, Fixtures.excelWorkbook());
        const chatId = createPendingAttachmentId(".xlsx");
        const chatPath = yield* stage(chatId, Fixtures.excelWorkbook());

        // A client over RPC has no caller thread, and a tool input cannot carry one.
        const decoded = yield* decodeRunCheckInput({
          workspaceRoot,
          nodeSlug,
          attachmentId: ownId,
          callerThreadId: ownThread,
        });
        expect(decoded).not.toHaveProperty("callerThreadId");
        for (const [attachmentId, context] of [
          [ownId, undefined],
          [ownId, { callerThreadId: ThreadId.make("thread-b") }],
          [chatId, { callerThreadId: ownThread }],
        ] as const) {
          expect(
            yield* learn
              .runCheck({ workspaceRoot, nodeSlug, attachmentId }, context)
              .pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "attachment-not-allowed" });
        }
        expect(NodeFS.existsSync(ownPath)).toBe(true);
        expect(NodeFS.existsSync(chatPath)).toBe(true);
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug })).lastCheck).toBeUndefined();

        const borrowed = yield* learn.runCheck(
          { workspaceRoot, nodeSlug, attachmentId: ownId },
          { callerThreadId: ownThread },
        );
        expect(borrowed).toMatchObject({ status: "owned", lastCheck: { passed: true } });
        expect(NodeFS.existsSync(ownPath)).toBe(true);

        // A deleted attachment is gone from disk: it grades nothing and records nothing.
        NodeFS.rmSync(ownPath);
        expect(
          yield* learn.runCheck(
            { workspaceRoot, nodeSlug, attachmentId: ownId },
            { callerThreadId: ownThread },
          ),
        ).toMatchObject({ lastCheck: { reasonCode: "file_missing" } });

        const uploadId = learnCheckId();
        const uploadPath = yield* stage(uploadId, Fixtures.excelWorkbook());
        expect(
          yield* learn
            .runCheck({ workspaceRoot, nodeSlug: "shell-step", attachmentId: uploadId })
            .pipe(Effect.flip),
        ).toMatchObject({ reason: "attachment-needs-file-check", nodeSlug: "shell-step" });
        expect(NodeFS.existsSync(`${workspaceRoot}/spawned.txt`)).toBe(false);
        expect(NodeFS.existsSync(uploadPath)).toBe(false);
      }).pipe(Effect.provide(layerTest)),
    );

    // S4 (timeout and interruption)
    it.effect("deletes an upload when its check times out or is interrupted", () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        let hang = false;
        let duringCheck: Effect.Effect<unknown> = Effect.void;
        const worker: LearnFileVerifier.LearnFileWorker = () =>
          hang
            ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never))
            : duringCheck.pipe(
                Effect.andThen(
                  Effect.fail(new LearnFileVerifier.LearnFileWorkerError({ reason: "timeout" })),
                ),
              );
        const layer = LearnService.layerWithFileVerifier(
          Layer.effect(
            LearnFileVerifier.LearnFileVerifier,
            LearnFileVerifier.makeWithWorker(worker),
          ),
        ).pipe(Layer.provideMerge(configLayer), Layer.provideMerge(platformLayer));

        yield* Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const workspaceRoot = yield* makeWorkspace;
          yield* writeUploadCourse(workspaceRoot);

          const timedOutId = learnCheckId();
          const timedOutPath = yield* stage(timedOutId, Fixtures.excelWorkbook());
          expect(
            yield* learn.runCheck({ workspaceRoot, nodeSlug, attachmentId: timedOutId }),
          ).toMatchObject({ status: "active", lastCheck: { reasonCode: "timeout" } });
          expect(NodeFS.existsSync(timedOutPath)).toBe(false);

          // An answer from before the hint would hide it, and the next click would spend another.
          duringCheck = learn.requestHint({ workspaceRoot, nodeSlug }).pipe(Effect.orDie);
          const retryId = learnCheckId();
          yield* stage(retryId, Fixtures.excelWorkbook());
          expect(
            yield* learn.runCheck({ workspaceRoot, nodeSlug, attachmentId: retryId }),
          ).toMatchObject({ hintLevel: 1, lastCheck: { reasonCode: "timeout" } });

          hang = true;
          const interruptedId = learnCheckId();
          const interruptedPath = yield* stage(interruptedId, Fixtures.excelWorkbook());
          const fiber = yield* learn
            .runCheck({ workspaceRoot, nodeSlug, attachmentId: interruptedId })
            .pipe(Effect.forkChild);
          yield* Deferred.await(started);
          expect(NodeFS.existsSync(interruptedPath)).toBe(true);
          yield* Fiber.interrupt(fiber);
          expect(NodeFS.existsSync(interruptedPath)).toBe(false);
        }).pipe(Effect.provide(layer));
      }),
    );
  });

  describe("verifyObservation", () => {
    const writeVisualCourse = Effect.fn("test.writeVisualCourse")(function* (
      workspaceRoot: string,
    ) {
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({
          id: "ui-course",
          title: "UI Course",
          nodes: [
            { slug: "bevel-ui", kind: "challenge" },
            { slug: "canvas-only", kind: "challenge" },
            { slug: "locked-next", kind: "challenge", prerequisites: ["bevel-ui"] },
          ],
        }),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/bevel-ui/material.md",
        [
          "---",
          "visualCheck:",
          "  rubric: Enable Clamp Overlap and set Segments to 3.",
          "  predicates:",
          '    - { kind: element, role: checkbox, nameContains: "Clamp Overlap", state: checked }',
          '    - { kind: value, nameContains: Segments, equals: "3" }',
          "twinRep:",
          "  prompt: Redo with Segments set to 4 from memory.",
          "  visualCheck:",
          '    predicates: [{ kind: value, nameContains: Segments, equals: "4" }]',
          "---",
          "# Bevel modifier",
          "",
        ].join("\n"),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/canvas-only/material.md",
        [
          "---",
          "verifierKind: visual-uia",
          "visualCheck:",
          "  predicates: []",
          "  rubric: Inspect the bevel silhouette.",
          "---",
          "# Canvas step",
          "",
        ].join("\n"),
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/nodes/locked-next/material.md",
        [
          "---",
          "visualCheck:",
          "  predicates: [{ kind: title, contains: Blender }]",
          "---",
          "# Next",
        ].join("\n"),
      );
    });

    const uiObservation = (input: {
      readonly checked: "on" | "off";
      readonly segments: string;
    }): SnapShotAccessibility => ({
      format: "element-tree",
      coordinateSpace: "captured-image",
      imageSize: { width: 1280, height: 720 },
      truncated: false,
      root: {
        role: "window",
        name: "Bevel.blend - Blender",
        bounds: { x: 0, y: 0, width: 1280, height: 720 },
        children: [
          {
            role: "checkbox",
            name: "Clamp Overlap",
            bounds: { x: 20, y: 20, width: 100, height: 24 },
            state: { checked: input.checked },
            children: [],
          },
          {
            role: "spinbutton",
            name: "Segments",
            value: input.segments,
            bounds: { x: 20, y: 50, width: 100, height: 24 },
            children: [],
          },
        ],
      },
    });

    const canvasObservation: SnapShotAccessibility = {
      format: "element-tree",
      coordinateSpace: "captured-image",
      imageSize: { width: 1280, height: 720 },
      truncated: false,
      root: {
        role: "window",
        name: "Bevel.blend - Blender",
        bounds: { x: 0, y: 0, width: 1280, height: 720 },
        children: [
          {
            role: "canvas",
            name: "3D Viewport",
            bounds: { x: 0, y: 32, width: 1280, height: 688 },
            children: [],
          },
        ],
      },
    };

    it.effect(
      "records pass and fail with verifier uia, replaces stale criteria, and records nothing on inconclusive",
      () =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const workspaceRoot = yield* makeWorkspace;
          yield* writeVisualCourse(workspaceRoot);

          // Seed stale criteria from an earlier tutor verdict.
          yield* learn.recordExternalCheck({
            workspaceRoot,
            nodeSlug: "bevel-ui",
            passed: false,
            summary: "Earlier tutor verdict",
            criteria: [{ label: "Stale tutor criterion", passed: false }],
          });

          // Inconclusive (canvas tree) must record zero checks and leave existing progress intact.
          const inconclusive = yield* learn.verifyObservation({
            workspaceRoot,
            nodeSlug: "bevel-ui",
            observation: canvasObservation,
          });
          expect(inconclusive).toEqual({ verdict: "inconclusive" });
          expect(yield* learn.readNode({ workspaceRoot, nodeSlug: "bevel-ui" })).toMatchObject({
            status: "active",
            lastCheck: { verifier: "agent", output: "Earlier tutor verdict" },
            lastCheckCriteria: [{ label: "Stale tutor criterion", passed: false }],
          });

          // Empty predicates node is also inconclusive and records nothing.
          expect(
            yield* learn.verifyObservation({
              workspaceRoot,
              nodeSlug: "canvas-only",
              observation: uiObservation({ checked: "on", segments: "3" }),
            }),
          ).toEqual({ verdict: "inconclusive" });
          expect(
            (yield* learn.readNode({ workspaceRoot, nodeSlug: "canvas-only" })).lastCheck,
          ).toBeUndefined();

          // Failing UIA check replaces stale criteria with per-predicate criteria.
          const failed = yield* learn.verifyObservation({
            workspaceRoot,
            nodeSlug: "bevel-ui",
            observation: uiObservation({ checked: "on", segments: "1" }),
          });
          expect(failed).toMatchObject({
            verdict: "fail",
            criteria: [
              { label: 'checkbox "Clamp Overlap" (checked)', passed: true },
              {
                label: '"Segments" equals "3"',
                passed: false,
                detail: 'Observed value was "1".',
              },
            ],
            node: {
              status: "active",
              lastCheck: { passed: false, reasonCode: "assertion_failed", verifier: "uia" },
              lastCheckCriteria: [
                { label: 'checkbox "Clamp Overlap" (checked)', passed: true },
                {
                  label: '"Segments" equals "3"',
                  passed: false,
                  detail: 'Observed value was "1".',
                },
              ],
            },
          });
          expect(failed.node?.lastCheckCriteria?.some((c) => c.label.includes("Stale"))).toBe(
            false,
          );

          // Passing UIA check owns the node, updates FSRS, and replaces prior criteria.
          const passed = yield* learn.verifyObservation({
            workspaceRoot,
            nodeSlug: "bevel-ui",
            observation: uiObservation({ checked: "on", segments: "3" }),
          });
          expect(passed).toMatchObject({
            verdict: "pass",
            criteria: [
              { label: 'checkbox "Clamp Overlap" (checked)', passed: true },
              { label: '"Segments" equals "3"', passed: true },
            ],
            node: {
              status: "owned",
              lastCheck: { passed: true, verifier: "uia" },
            },
          });
          expect(passed.node?.fsrs?.reps).toBe(1);

          // A later inconclusive observation never demotes an owned node or mutates progress.
          expect(
            yield* learn.verifyObservation({
              workspaceRoot,
              nodeSlug: "bevel-ui",
              observation: canvasObservation,
            }),
          ).toEqual({ verdict: "inconclusive" });
          expect(yield* learn.readNode({ workspaceRoot, nodeSlug: "bevel-ui" })).toMatchObject({
            status: "owned",
            lastCheck: { passed: true, verifier: "uia" },
          });
        }).pipe(Effect.provide(Layer.merge(layerTest, TestClock.layer()))),
    );

    it.effect("honors Twin Rep lifecycle (Rep 1 -> startTwinRep -> Rep 2 -> owned)", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeVisualCourse(workspaceRoot);
        const nodeSlug = "bevel-ui";

        // Reach rung 3 to issue the twin rep.
        for (let step = 0; step < 3; step += 1) {
          yield* learn.requestHint({ workspaceRoot, nodeSlug });
        }

        // Rep 1 pass leaves status assisted and sets assistedPassAt; FSRS waits for Rep 2.
        const rep1 = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug,
          observation: uiObservation({ checked: "on", segments: "3" }),
        });
        expect(rep1).toMatchObject({
          verdict: "pass",
          node: {
            status: "assisted",
            lastCheck: { passed: true, verifier: "uia" },
            twinRep: { status: "pending" },
          },
        });
        expect(rep1.node?.twinRep?.assistedPassAt).toBeDefined();
        expect(rep1.node?.fsrs).toBeUndefined();

        // Re-running Check without Start Twin Rep stays assisted.
        yield* TestClock.adjust("1 second");
        const recheck = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug,
          observation: uiObservation({ checked: "on", segments: "3" }),
        });
        expect(recheck.node).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });

        // Start Twin Rep switches grading to the twin rep's own visualCheck (Segments = 4).
        yield* learn.startTwinRep({ workspaceRoot, nodeSlug });
        yield* TestClock.adjust("1 second");
        const rep2Fail = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug,
          observation: uiObservation({ checked: "on", segments: "3" }),
        });
        expect(rep2Fail).toMatchObject({
          verdict: "fail",
          node: { status: "assisted", twinRep: { status: "pending" } },
        });

        yield* TestClock.adjust("1 second");
        const rep2Pass = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug,
          observation: uiObservation({ checked: "on", segments: "4" }),
        });
        expect(rep2Pass).toMatchObject({
          verdict: "pass",
          node: {
            status: "owned",
            lastCheck: { passed: true, verifier: "uia" },
            twinRep: { status: "passed" },
          },
        });
        expect(rep2Pass.node?.fsrs?.reps).toBe(1);
      }).pipe(Effect.provide(Layer.merge(layerTest, TestClock.layer()))),
    );

    it.effect("rejects observations over 64 KB and locked nodes with typed errors", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeVisualCourse(workspaceRoot);

        const oversized: SnapShotAccessibility = {
          format: "flat-text",
          text: "あ".repeat(Math.ceil(LEARN_OBSERVATION_MAX_BYTES / 3) + 10),
          truncated: false,
        };
        expect(
          yield* learn
            .verifyObservation({ workspaceRoot, nodeSlug: "bevel-ui", observation: oversized })
            .pipe(Effect.flip),
        ).toMatchObject({ reason: "observation-too-large", nodeSlug: "bevel-ui" });

        expect(
          yield* learn
            .verifyObservation({
              workspaceRoot,
              nodeSlug: "locked-next",
              observation: uiObservation({ checked: "on", segments: "3" }),
            })
            .pipe(Effect.flip),
        ).toMatchObject({ reason: "node-locked", nodeSlug: "locked-next" });
      }).pipe(Effect.provide(layerTest)),
    );
  });

  describe("Soft Learning Journal (A2.6)", () => {
    it.effect(
      "keeps proposeJournal pending without writing .heurel-learn/journal.md, then appends, reads human edits, and removes entries",
      () =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const workspaceRoot = yield* makeWorkspace;
          yield* writePracticeFixture({ workspaceRoot });

          const journalFile = path.join(workspaceRoot, ".heurel-learn", "journal.md");

          // Proposing creates a pending proposal only; .heurel-learn/journal.md must not exist yet.
          const proposal = yield* learn.proposeJournal({
            workspaceRoot,
            kind: "mission",
            text: "Master discriminated unions for billing workflows.",
            summary: "Billing workflow goal",
          });
          expect(proposal).toMatchObject({
            kind: "mission",
            text: "Master discriminated unions for billing workflows.",
            status: "pending",
          });
          expect(yield* fileSystem.exists(journalFile)).toBe(false);

          const beforeAccept = yield* learn.getTree({ workspaceRoot });
          expect(beforeAccept.journal).toBeUndefined();
          expect(beforeAccept.pendingJournalProposals?.map((item) => item.id)).toEqual([
            proposal.id,
          ]);

          // Accepting calls appendJournal with proposalId, writing .heurel-learn/journal.md and resolving the proposal.
          const afterAccept = yield* learn.appendJournal({
            workspaceRoot,
            kind: proposal.kind,
            text: proposal.text,
            proposalId: proposal.id,
          });
          expect(yield* fileSystem.exists(journalFile)).toBe(true);
          expect(afterAccept.pendingJournalProposals).toBeUndefined();
          expect(afterAccept.journal).toHaveLength(1);
          const savedEntry = afterAccept.journal![0]!;
          expect(savedEntry).toMatchObject({
            kind: "mission",
            text: "Master discriminated unions for billing workflows.",
          });

          // Direct human edit of .heurel-learn/journal.md is picked up cleanly.
          const rawMarkdown = yield* fileSystem.readFileString(journalFile);
          yield* fileSystem.writeFileString(
            journalFile,
            rawMarkdown.replace(
              "Master discriminated unions for billing workflows.",
              "Master discriminated unions and exhaustiveness for billing.",
            ),
          );
          const afterHumanEdit = yield* learn.getTree({ workspaceRoot });
          expect(afterHumanEdit.journal?.[0]?.text).toBe(
            "Master discriminated unions and exhaustiveness for billing.",
          );

          // Discarding a pending proposal removes it from pending proposals without touching journal.md.
          const discardedProposal = yield* learn.proposeJournal({
            workspaceRoot,
            kind: "insight",
            nodeSlug: "type-narrowing",
            text: "Check Array.isArray first.",
          });
          const afterDiscard = yield* learn.removeJournalEntry({
            workspaceRoot,
            entryId: discardedProposal.id,
          });
          expect(afterDiscard.pendingJournalProposals).toBeUndefined();
          expect(afterDiscard.journal).toHaveLength(1);

          // Removing a saved entry removes it from .heurel-learn/journal.md.
          const afterRemove = yield* learn.removeJournalEntry({
            workspaceRoot,
            entryId: savedEntry.id,
          });
          expect(afterRemove.journal).toBeUndefined();

          // Removing a missing entry fails with LearnJournalEntryNotFoundError.
          expect(
            yield* learn
              .removeJournalEntry({ workspaceRoot, entryId: "journal-missing" })
              .pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnJournalEntryNotFoundError", entryId: "journal-missing" });
        }).pipe(Effect.provide(layerTest)),
    );
  });

  describe("cognitiveType mastery gates and reversible cluster test-out (A2.7)", () => {
    const writeCognitiveCourse = (
      workspaceRoot: string,
      prerequisites: Readonly<Record<string, ReadonlyArray<string>>> = {},
    ) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const courseDir = path.join(workspaceRoot, "course");
        yield* fileSystem.makeDirectory(courseDir, { recursive: true });
        yield* fileSystem.writeFileString(
          path.join(courseDir, "tree.json"),
          JSON.stringify({
            id: "blender-foundations",
            title: "Blender Foundations",
            clusters: [{ id: "mesh-basics", title: "Mesh Basics", color: "amber" }],
            nodes: [
              {
                slug: "shortcuts-memory",
                prerequisites: prerequisites["shortcuts-memory"],
                title: "Viewport Shortcuts",
                cluster: "mesh-basics",
                cognitiveType: "memory",
                kind: "quiz",
              },
              {
                slug: "normals-concept",
                prerequisites: prerequisites["normals-concept"],
                title: "Face Normals",
                cluster: "mesh-basics",
                cognitiveType: "concept",
              },
              {
                slug: "bevel-procedure",
                prerequisites: prerequisites["bevel-procedure"],
                title: "Bevel Edge",
                cluster: "mesh-basics",
                cognitiveType: "procedure",
                verifierKind: "visual-uia",
              },
              {
                slug: "topology-design",
                prerequisites: prerequisites["topology-design"],
                title: "Topology Critique",
                cluster: "mesh-basics",
                cognitiveType: "design",
              },
            ],
          }),
        );
        for (const [slug, title, cognitiveType] of [
          ["shortcuts-memory", "Viewport Shortcuts", "memory"],
          ["normals-concept", "Face Normals", "concept"],
          ["bevel-procedure", "Bevel Edge", "procedure"],
          ["topology-design", "Topology Critique", "design"],
        ] as const) {
          const dir = path.join(courseDir, "nodes", slug);
          yield* fileSystem.makeDirectory(dir, { recursive: true });
          const visualCheck =
            slug === "bevel-procedure"
              ? 'visualCheck:\n  predicates: [{ kind: value, nameContains: Segments, equals: "3" }]\n'
              : "";
          const quiz =
            slug === "shortcuts-memory"
              ? [
                  "quiz:",
                  "  passThreshold: 0.9",
                  "  questions:",
                  "    - id: q1",
                  "      kind: single-choice",
                  "      prompt: Which key frames the active selection?",
                  "      options: [Numpad ., Shift+A]",
                  "      correctIndices: [0]",
                  "      explanation: Numpad . frames the active selection.",
                  "",
                ].join("\n")
              : "";
          yield* fileSystem.writeFileString(
            path.join(dir, "material.md"),
            `---\ntitle: ${title}\ncognitiveType: ${cognitiveType}\ncluster: mesh-basics\n${visualCheck}${quiz}---\n\n# ${title}\n`,
          );
        }
      });

    it.effect("enforces cognitiveType gates, and an agent's verdict owns no node type", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeCognitiveCourse(workspaceRoot);

        // Memory node: quiz 0.85 stays active; quiz 0.9 becomes owned.
        const memLow = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "shortcuts-memory",
          passed: true,
          summary: "85%",
          verifier: "quiz",
          score: 0.85,
        });
        expect(memLow.status).toBe("active");

        const memHigh = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "shortcuts-memory",
          passed: true,
          summary: "90%",
          verifier: "quiz",
          score: 0.9,
        });
        expect(memHigh.status).toBe("owned");

        // Procedure node: neither a quiz nor an agent owns it; a deterministic check at rung 1 does.
        const procQuiz = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "100% quiz",
          verifier: "quiz",
          score: 1,
        });
        expect(procQuiz.status).toBe("active");

        yield* learn.requestHint({ workspaceRoot, nodeSlug: "bevel-procedure" });
        const procAgent = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "Bevel has 3 clean segments.",
          verifier: "agent",
        });
        expect(procAgent.hintLevel).toBe(1);
        expect(procAgent.status).toBe("assisted");
        const procWidget = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "Bevel has 3 clean segments.",
          verifier: "widget",
        });
        expect(procWidget.status).toBe("owned");

        // Concept and Design nodes: an agent explain-back is Silver; deterministic evidence owns.
        for (const nodeSlug of ["normals-concept", "topology-design"]) {
          const explained = yield* learn.recordExternalCheck({
            workspaceRoot,
            nodeSlug,
            passed: true,
            summary: "Explained it clearly.",
            verifier: "agent",
          });
          expect(explained.status, nodeSlug).toBe("assisted");
        }
        const conceptOwned = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "normals-concept",
          passed: true,
          summary: "Predicted every normal flip.",
          verifier: "quiz",
          score: 0.9,
        });
        expect(conceptOwned.status).toBe("owned");
        const designOwned = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "topology-design",
          passed: true,
          summary: "Quad flow follows every crease.",
          verifier: "widget",
        });
        expect(designOwned.status).toBe("owned");
      }).pipe(Effect.provide(layerTest)),
    );

    it.effect(
      "tests out memory/concept cluster nodes at >= 0.9 unassisted, excludes procedures, and reverses cleanly on Redo",
      () =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const workspaceRoot = yield* makeWorkspace;
          yield* writeCognitiveCourse(workspaceRoot);

          // Earn the procedure node via a deterministic check before testing out.
          const earnedProcedure = yield* learn.recordExternalCheck({
            workspaceRoot,
            nodeSlug: "bevel-procedure",
            passed: true,
            summary: "Canvas bevel verified.",
            verifier: "widget",
          });
          expect(earnedProcedure.status).toBe("owned");

          // Below 0.9 or assisted fails test-out and mutates nothing.
          const lowScore = yield* learn.testOutCluster({
            workspaceRoot,
            clusterId: "mesh-basics",
            score: 0.85,
            unassisted: true,
          });
          expect(lowScore.passed).toBe(false);
          expect(lowScore.testedOutSlugs).toEqual([]);

          const assistedAttempt = yield* learn.testOutCluster({
            workspaceRoot,
            clusterId: "mesh-basics",
            score: 0.95,
            unassisted: false,
          });
          expect(assistedAttempt.passed).toBe(false);
          expect(assistedAttempt.testedOutSlugs).toEqual([]);

          // Unassisted >= 0.9 marks memory and concept nodes owned (testedOut) and excludes procedure/design.
          const testedOut = yield* learn.testOutCluster({
            workspaceRoot,
            clusterId: "mesh-basics",
            score: 0.92,
            unassisted: true,
          });
          expect(testedOut.passed).toBe(true);
          expect(testedOut.testedOutSlugs).toEqual(["shortcuts-memory", "normals-concept"]);
          expect(testedOut.excludedSlugs).toEqual(["bevel-procedure", "topology-design"]);

          const bySlug = new Map(testedOut.tree.nodes.map((node) => [node.slug, node]));
          expect(bySlug.get("shortcuts-memory")).toMatchObject({
            status: "owned",
            testedOut: true,
          });
          expect(bySlug.get("normals-concept")).toMatchObject({
            status: "owned",
            testedOut: true,
          });
          expect(bySlug.get("bevel-procedure")).toMatchObject({ status: "owned" });
          expect(bySlug.get("bevel-procedure")?.testedOut).toBeUndefined();
          expect(bySlug.get("topology-design")).toMatchObject({ status: "active" });

          // Redo this cluster resets tested-out nodes cleanly while preserving the earned procedure node.
          const redone = yield* learn.redoCluster({
            workspaceRoot,
            clusterId: "mesh-basics",
          });
          const afterRedo = new Map(redone.nodes.map((node) => [node.slug, node]));
          expect(afterRedo.get("shortcuts-memory")).toMatchObject({ status: "active" });
          expect(afterRedo.get("shortcuts-memory")?.testedOut).toBeUndefined();
          expect(afterRedo.get("normals-concept")).toMatchObject({ status: "active" });
          expect(afterRedo.get("normals-concept")?.testedOut).toBeUndefined();
          expect(afterRedo.get("bevel-procedure")).toMatchObject({ status: "owned" });

          // Unknown cluster fails with LearnClusterNotFoundError.
          expect(
            yield* learn
              .redoCluster({ workspaceRoot, clusterId: "missing-cluster" })
              .pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnClusterNotFoundError", clusterId: "missing-cluster" });
        }).pipe(Effect.provide(layerTest)),
    );

    it.effect(
      "redoCluster removes only the test-out and keeps earlier read marks, steps, quiz attempts, and check history",
      () =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          const store = yield* LearnProgressStore.LearnProgressStore;
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const workspaceRoot = yield* makeWorkspace;
          yield* writeCognitiveCourse(workspaceRoot);
          const normalsPath = path.join(
            workspaceRoot,
            "course",
            "nodes",
            "normals-concept",
            "material.md",
          );
          yield* fileSystem.writeFileString(
            normalsPath,
            `---\ntitle: Face Normals\nkind: article\ncognitiveType: concept\ncluster: mesh-basics\n---\n\n# Face Normals\n`,
          );

          const readTree = yield* learn.markRead({
            workspaceRoot,
            nodeSlug: "normals-concept",
          });
          const readNodeBefore = readTree.nodes.find((node) => node.slug === "normals-concept");
          const readAt = readNodeBefore?.readAt;
          expect(readAt).toBeDefined();

          const failedQuiz = yield* learn.recordExternalCheck({
            workspaceRoot,
            nodeSlug: "shortcuts-memory",
            passed: false,
            summary: "0/1",
            verifier: "quiz",
            score: 0,
            quizAnswers: [{ questionId: "q1", answer: "Wrong choice", passed: false }],
          });
          expect(failedQuiz.quizAttempts).toHaveLength(1);
          expect(failedQuiz.status).toBe("active");

          const testedOut = yield* learn.testOutCluster({
            workspaceRoot,
            clusterId: "mesh-basics",
            score: 0.95,
            unassisted: true,
          });
          expect(testedOut.testedOutSlugs).toEqual(["shortcuts-memory", "normals-concept"]);

          const redone = yield* learn.redoCluster({
            workspaceRoot,
            clusterId: "mesh-basics",
          });
          const treeNormals = redone.nodes.find((node) => node.slug === "normals-concept");
          expect(treeNormals).toMatchObject({ status: readNodeBefore?.status, readAt });
          expect(treeNormals?.testedOut).toBeUndefined();
          expect(treeNormals?.fsrs).toBeUndefined();

          const normalsDoc = yield* learn.readNode({
            workspaceRoot,
            nodeSlug: "normals-concept",
          });
          expect(normalsDoc.status).toBe(readNodeBefore?.status);
          expect(normalsDoc.testedOut).toBeUndefined();
          expect(normalsDoc.lastCheck).toBeUndefined();
          expect(normalsDoc.fsrs).toBeUndefined();
          expect(normalsDoc.readAt).toBe(readAt);

          const memoryDoc = yield* learn.readNode({
            workspaceRoot,
            nodeSlug: "shortcuts-memory",
          });
          expect(memoryDoc.status).toBe("active");
          expect(memoryDoc.testedOut).toBeUndefined();
          expect(memoryDoc.lastCheck).toBeUndefined();
          expect(memoryDoc.fsrs).toBeUndefined();
          expect(memoryDoc.quizAttempts).toHaveLength(1);
          expect(memoryDoc.quizAttempts?.[0]?.answers).toEqual([
            { questionId: "q1", answer: "Wrong choice", passed: false },
          ]);

          const stored = yield* store.read(
            path.join(workspaceRoot, ".heurel-learn", "progress.sqlite"),
          );
          expect(stored?.progress.nodes["normals-concept"]?.readAt).toBe(readAt);
          expect(stored?.progress.nodes["shortcuts-memory"]?.checkHistory).toHaveLength(2);
          expect(stored?.progress.nodes["shortcuts-memory"]?.checkHistory[0]?.passed).toBe(false);

          // An entry already tested out before this fix (imported with steps + readAt + quizAttempts) also redoes cleanly.
          const legacyRoot = yield* makeWorkspace;
          yield* writeCognitiveCourse(legacyRoot);
          yield* writeWorkspaceFile(
            legacyRoot,
            "course/nodes/normals-concept/material.md",
            `---\ntitle: Face Normals\nkind: article\ncognitiveType: concept\ncluster: mesh-basics\n---\n\n# Face Normals\n`,
          );
          yield* writeWorkspaceFile(
            legacyRoot,
            ".heurel-learn/progress/blender-foundations.json",
            JSON.stringify({
              version: 1,
              nodes: {
                "normals-concept": {
                  hintLevel: 0,
                  readAt: "2026-04-01T10:00:00.000Z",
                  completedStepIds: ["step-1"],
                  testedOut: true,
                  lastCheck: {
                    passed: true,
                    exitCode: 0,
                    output: "Cluster diagnostic test-out passed (95%).",
                    truncated: false,
                    usedDirenv: false,
                    ranAt: "2026-04-02T10:00:00.000Z",
                    verifier: "quiz",
                    score: 0.95,
                  },
                  fsrs: {
                    stability: 3.1,
                    difficulty: 5,
                    retrievability: 1,
                    dueAt: "2026-04-05T10:00:00.000Z",
                    lastReviewedAt: "2026-04-02T10:00:00.000Z",
                    reps: 1,
                    lapses: 0,
                    isDue: false,
                  },
                  checkHistory: [
                    { ranAt: "2026-04-01T10:05:00.000Z", passed: false },
                    { ranAt: "2026-04-02T10:00:00.000Z", passed: true },
                  ],
                  quizAttempts: [
                    {
                      ranAt: "2026-04-01T10:05:00.000Z",
                      passed: false,
                      answers: [{ questionId: "q1", answer: "Inward", passed: false }],
                    },
                  ],
                },
              },
            }),
          );
          yield* learn.openCourse({ workspaceRoot: legacyRoot });
          yield* learn.redoCluster({ workspaceRoot: legacyRoot, clusterId: "mesh-basics" });
          const legacyDoc = yield* learn.readNode({
            workspaceRoot: legacyRoot,
            nodeSlug: "normals-concept",
          });
          expect(legacyDoc.testedOut).toBeUndefined();
          expect(legacyDoc.lastCheck).toBeUndefined();
          expect(legacyDoc.fsrs).toBeUndefined();
          expect(legacyDoc.readAt).toBe("2026-04-01T10:00:00.000Z");
          expect(legacyDoc.quizAttempts).toHaveLength(1);
          const legacyStored = yield* store.read(
            path.join(legacyRoot, ".heurel-learn", "progress.sqlite"),
          );
          expect(legacyStored?.progress.nodes["normals-concept"]?.completedStepIds).toEqual([
            "step-1",
          ]);
          expect(legacyStored?.progress.nodes["normals-concept"]?.checkHistory).toHaveLength(2);
        }).pipe(Effect.provide(Layer.mergeAll(layerTest, LearnProgressStore.layer))),
    );

    it.effect("never settles Rep 1 or the Twin Rep with evidence the cognitiveType rejects", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeCognitiveCourse(workspaceRoot);
        for (const nodeSlug of ["shortcuts-memory", "bevel-procedure"]) {
          for (let rung = 0; rung < 3; rung += 1) {
            yield* learn.requestHint({ workspaceRoot, nodeSlug });
          }
        }

        const memoryLow = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "shortcuts-memory",
          passed: true,
          summary: "70%",
          verifier: "quiz",
          score: 0.7,
        });
        expect(memoryLow).toMatchObject({ hintLevel: 3, status: "active" });
        expect(memoryLow.twinRep?.assistedPassAt).toBeUndefined();

        const procedureQuiz = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "100% quiz",
          verifier: "quiz",
          score: 1,
        });
        expect(procedureQuiz.status).toBe("active");
        expect(procedureQuiz.twinRep?.assistedPassAt).toBeUndefined();

        const agentRepOne = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "Bevel looks right.",
          verifier: "agent",
        });
        expect(agentRepOne.twinRep?.assistedPassAt).toBeUndefined();

        const repOne = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "Bevel verified.",
          verifier: "widget",
        });
        expect(repOne).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });
        expect(repOne.twinRep?.assistedPassAt).toBeDefined();

        yield* learn.startTwinRep({ workspaceRoot, nodeSlug: "bevel-procedure" });
        const quizRepTwo = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "bevel-procedure",
          passed: true,
          summary: "100% quiz",
          verifier: "quiz",
          score: 1,
        });
        expect(quizRepTwo).toMatchObject({ status: "assisted", twinRep: { status: "pending" } });
      }).pipe(Effect.provide(layerTest)),
    );

    it.effect("tests out only nodes whose prerequisites unlock, re-deriving locks per round", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const chained = yield* makeWorkspace;
        yield* writeCognitiveCourse(chained, { "normals-concept": ["shortcuts-memory"] });
        const unlocked = yield* learn.testOutCluster({
          workspaceRoot: chained,
          clusterId: "mesh-basics",
          score: 0.95,
          unassisted: true,
        });
        expect(unlocked.testedOutSlugs).toEqual(["shortcuts-memory", "normals-concept"]);

        // After Redo the kept attempts pass nothing and unlock nothing.
        yield* learn.redoCluster({ workspaceRoot: chained, clusterId: "mesh-basics" });
        const redone = yield* learn.getTree({ workspaceRoot: chained });
        expect(redone.nodes.filter(({ status }) => status === "owned")).toEqual([]);
        expect(redone.nodes.find(({ slug }) => slug === "normals-concept")?.status).toBe("locked");
        expect((yield* learn.getOverview({ workspaceRoot: chained })).finished).toBe(0);
        const readAgain = yield* learn.readNode({
          workspaceRoot: chained,
          nodeSlug: "shortcuts-memory",
        });
        expect(readAgain.status).toBe("active");
        expect(readAgain.lastCheck).toBeUndefined();

        const blocked = yield* makeWorkspace;
        yield* writeCognitiveCourse(blocked, { "normals-concept": ["bevel-procedure"] });
        const partial = yield* learn.testOutCluster({
          workspaceRoot: blocked,
          clusterId: "mesh-basics",
          score: 0.95,
          unassisted: true,
        });
        expect(partial.testedOutSlugs).toEqual(["shortcuts-memory"]);
        const concept = partial.tree.nodes.find((node) => node.slug === "normals-concept");
        expect(concept?.status).toBe("locked");
        expect(concept?.testedOut).toBeUndefined();
        const conceptDoc = yield* learn.readNode({
          workspaceRoot: blocked,
          nodeSlug: "normals-concept",
        });
        expect(conceptDoc.lastCheck).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
    );
  });

  describe("journal writes", () => {
    it.effect("accepts a journal proposal once and fails a repeat without a duplicate", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writePracticeFixture({ workspaceRoot });
        const proposal = yield* learn.proposeJournal({
          workspaceRoot,
          kind: "insight",
          text: "Narrow arrays first.",
        });
        const accept = { workspaceRoot, kind: proposal.kind, text: proposal.text };
        const accepted = yield* learn.appendJournal({ ...accept, proposalId: proposal.id });
        expect(accepted.journal).toHaveLength(1);

        expect(
          yield* learn.appendJournal({ ...accept, proposalId: proposal.id }).pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnJournalEntryNotFoundError", entryId: proposal.id });
        expect(
          yield* learn
            .appendJournal({ ...accept, proposalId: "journal-proposal-missing" })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnJournalEntryNotFoundError" });
        expect((yield* learn.getTree({ workspaceRoot })).journal).toHaveLength(1);
      }).pipe(Effect.provide(layerTest)),
    );

    it.effect("keeps the learner's freeform journal notes across append and remove", () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        yield* writePracticeFixture({ workspaceRoot });
        const journalFile = path.join(workspaceRoot, ".heurel-learn", "journal.md");
        const preamble = "# Learning Journal\n\nMy own notes: revisit generics on Friday.";
        yield* fileSystem.makeDirectory(path.dirname(journalFile), { recursive: true });
        yield* fileSystem.writeFileString(journalFile, `${preamble}\n`);

        const appended = yield* learn.appendJournal({
          workspaceRoot,
          kind: "mission",
          text: "Ship the billing state machine.",
        });
        const afterAppend = yield* fileSystem.readFileString(journalFile);
        expect(afterAppend.startsWith(preamble)).toBe(true);
        expect(afterAppend).toContain("Ship the billing state machine.");

        yield* learn.removeJournalEntry({ workspaceRoot, entryId: appended.journal![0]!.id });
        const afterRemove = yield* fileSystem.readFileString(journalFile);
        expect(afterRemove).toBe(`${preamble}\n`);
      }).pipe(Effect.provide(layerTest)),
    );
  });
});

describe("LearnService evidence ledger", () => {
  const writeEvidenceCourse = Effect.fn("test.writeEvidenceCourse")(function* (
    workspaceRoot: string,
  ) {
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/tree.json",
      JSON.stringify({
        id: "evidence-course",
        title: "Evidence Course",
        nodes: [
          { slug: "predict", kind: "article" },
          { slug: "toolchain", kind: "challenge" },
          { slug: "explain", cognitiveType: "concept" },
          { slug: "practice", kind: "challenge" },
        ],
      }),
    );
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/nodes/predict/material.md",
      [
        "---",
        "wager:",
        "  id: w1",
        "  prompt: What does the loop print last?",
        "  options: [{ id: a, label: '2' }, { id: b, label: '3' }]",
        "  correctOptionId: b",
        "  explanation: The loop runs three times.",
        "  verificationTier: tier2-causal-model",
        "---",
        "# Predict",
        "",
      ].join("\n"),
    );
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/nodes/toolchain/material.md",
      [
        "---",
        "check:",
        "  command: node checks/_run.mjs",
        "  misconceptionRules: [{ pattern: FAIL, tag: anything, feedback: Never logged. }]",
        "---",
        "# Needs Go",
        "",
      ].join("\n"),
    );
    yield* writeWorkspaceFile(
      workspaceRoot,
      "checks/_run.mjs",
      "console.log('FAIL toolchain: go is not installed')\nprocess.exit(1)\n",
    );
    yield* writeWorkspaceFile(workspaceRoot, "course/nodes/explain/material.md", "# Explain\n");
    yield* writeWorkspaceFile(
      workspaceRoot,
      "course/nodes/practice/material.md",
      ["---", "handsOn: true", "---", "# Practice", ""].join("\n"),
    );
  });

  it.live("shows a blocked toolchain but grades nothing on it", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeEvidenceCourse(workspaceRoot);
      const blocked = yield* learn.runCheck({ workspaceRoot, nodeSlug: "toolchain" });
      expect(blocked.lastCheck).toMatchObject({
        passed: false,
        outcomeStatus: "environment_blocked",
        sandboxed: true,
      });
      expect(blocked.lastCheck?.misconceptionTag).toBeUndefined();
      expect(blocked.mistakes).toBeUndefined();
      expect(blocked.evidence).toMatchObject([
        { kind: "check_result", environmentValid: false, verdict: "inconclusive" },
      ]);
      const stored = yield* learn.readNode({ workspaceRoot, nodeSlug: "toolchain" });
      expect(stored.status).toBe("active");
      expect(stored.lastCheck).toBeUndefined();
      expect(stored.fsrs).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("keeps a mastered lesson and saves nothing when a check runs out of time", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeWorkspaceFile(
        workspaceRoot,
        "course/tree.json",
        JSON.stringify({ id: "slow", title: "Slow", nodes: [{ slug: "loop", kind: "challenge" }] }),
      );
      yield* writeWorkspaceFile(workspaceRoot, "checks/pass.mjs", "console.log('PASS loop')\n");
      yield* writeWorkspaceFile(
        workspaceRoot,
        "checks/hang.mjs",
        "console.log('FAIL loop')\nsetInterval(function () {}, 1000)\n",
      );
      const hang = {
        command: "node checks/hang.mjs",
        timeoutMs: 1500,
        misconceptionRules: [{ pattern: "FAIL", tag: "anything", feedback: "Never logged." }],
      };
      const writeLesson = (check: unknown) =>
        writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/loop/material.md",
          `---\ncheck: ${JSON.stringify(check)}\nparentQuestion: Loop\ntwinRep: ${JSON.stringify({ prompt: "Again", check: { ...hang, command: `${hang.command} --twin` } })}\n---\n# Loop\n`,
        );
      const lesson = { workspaceRoot, nodeSlug: "loop" };

      yield* writeLesson("node checks/pass.mjs");
      expect((yield* learn.runCheck(lesson)).status).toBe("owned");
      yield* writeLesson(hang);
      const before = yield* learn.readNode(lesson);
      const slow = yield* learn.runCheck(lesson);
      const after = yield* learn.readNode(lesson);
      expect(after.status).toBe("owned");
      expect(after).toEqual(before);
      expect(slow).toMatchObject({
        status: "owned",
        lastCheck: { passed: false, reasonCode: "timeout", outcomeStatus: "inconclusive" },
      });

      const report = yield* learn.compileCourse({ workspaceRoot, dryRunChecks: true });
      expect(report.errors.filter((issue) => issue.code === "check_not_runnable")).toEqual([]);
      expect(report.warnings.filter((issue) => issue.code === "check_timed_out")).toHaveLength(2);

      yield* writeLesson("node checks/pass.mjs");
      for (let rung = 0; rung < 3; rung += 1) yield* learn.requestHint(lesson);
      const twinSlow = yield* learn.runCheck(lesson);
      expect(twinSlow.lastCheck?.passed).toBe(true);
      expect(twinSlow.twinRep?.lastCheck).toMatchObject({
        reasonCode: "timeout",
        outcomeStatus: "inconclusive",
      });
      const stored = yield* learn.readNode(lesson);
      expect(stored.twinRep).toMatchObject({ status: "pending" });
      expect(stored.twinRep?.lastCheck).toBeUndefined();
      expect(stored.evidence?.some((entry) => entry.kind === "transfer_attempt")).toBe(false);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("dry-runs a node's twin check on its own without recording it", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writePracticeFixture({ workspaceRoot });
      const nodeSlug = "generic-unwrap";
      const twin = yield* learn.runCheck({
        workspaceRoot,
        nodeSlug,
        recordProgress: false,
        variant: "twin",
      });
      expect(twin.lastCheck).toMatchObject({ passed: false, variant: "twin", verifier: "shell" });
      expect(twin.lastCheck?.output).toContain("FAIL case");
      const main = yield* learn.runCheck({ workspaceRoot, nodeSlug, recordProgress: false });
      expect(main.lastCheck).toMatchObject({ variant: "main" });
      expect(main.lastCheck?.assessmentRevision).not.toBe(twin.lastCheck?.assessmentRevision);
      const stored = yield* learn.readNode({ workspaceRoot, nodeSlug });
      expect(stored.lastCheck).toBeUndefined();
      expect(stored.evidence).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("never finishes practice by reading it, nor issues a Rep 2 with no check to run", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeEvidenceCourse(workspaceRoot);
      const read = yield* learn.markRead({ workspaceRoot, nodeSlug: "practice" });
      expect(read.nodes.find((node) => node.slug === "practice")?.readAt).toBeUndefined();
      const article = yield* learn.markRead({ workspaceRoot, nodeSlug: "predict" });
      expect(article.nodes.find((node) => node.slug === "predict")?.readAt).toBeDefined();

      for (let rung = 0; rung < 4; rung += 1) {
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "explain" });
      }
      const hinted = yield* learn.readNode({ workspaceRoot, nodeSlug: "explain" });
      expect(hinted.hintLevel).toBe(4);
      expect(hinted.twinRep).toBeUndefined();
      expect(hinted.mistakes).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("records a wager and a dispute as evidence without touching mastery", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writeEvidenceCourse(workspaceRoot);
      const node = yield* learn.readNode({ workspaceRoot, nodeSlug: "predict" });
      expect(node).toMatchObject({
        verificationTier: "tier2-causal-model",
        wager: { id: "w1", correctOptionId: "b" },
        assessmentCapability: { hasExecutableCheck: false, verificationTier: "tier2-causal-model" },
      });
      const wagered = yield* learn.recordWager({
        workspaceRoot,
        nodeSlug: "predict",
        wagerId: "w1",
        selectedOptionId: "a",
        confidence: "sure",
      });
      expect(wagered.evidence).toMatchObject([
        {
          kind: "prediction_wager",
          correct: false,
          verdict: "contradicts",
          confidence: "sure",
          assessor: "deterministic",
        },
      ]);
      expect(wagered.status).toBe(node.status);
      expect(wagered.mistakes).toBeUndefined();
      expect(
        yield* learn
          .recordWager({
            workspaceRoot,
            nodeSlug: "predict",
            wagerId: "w1",
            selectedOptionId: "z",
            confidence: "guessing",
          })
          .pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "wager-mismatch" });

      const disputed = yield* learn.disputeEvidence({
        workspaceRoot,
        nodeSlug: "predict",
        criterionId: "w1",
        learnerClaim: "Option a is right on 32-bit targets.",
      });
      expect(disputed.disputes).toMatchObject([{ status: "contested", criterionId: "w1" }]);
      expect(disputed.evidence?.at(-1)).toMatchObject({ kind: "dispute", verdict: "inconclusive" });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("compiles and preflights executable practice", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* writePracticeFixture({ workspaceRoot });
      const report = yield* learn.compileCourse({ workspaceRoot, dryRunChecks: true });
      expect(report.errors).toEqual([]);
      expect(report.valid).toBe(true);
      expect(report.verificationTier).toBe("tier1-executable");
      expect(report.warnings.map((warning) => warning.code)).not.toContain(
        "check_passes_before_work",
      );
      expect(yield* learn.preflight({ workspaceRoot })).toMatchObject({
        ready: true,
        status: "ready",
        runtime: "node",
      });
      const untouched = yield* learn.readNode({ workspaceRoot, nodeSlug: "generic-unwrap" });
      expect(untouched.evidence).toBeUndefined();
      expect(untouched.lastCheck).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "preserves tree.json-only procedure/design cognitiveType when compiling quiz nodes",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "tree-only-cognitive-quiz",
            title: "Tree-Only Cognitive Quiz",
            nodes: [
              {
                slug: "proc-quiz",
                title: "Procedure Quiz",
                kind: "quiz",
                cognitiveType: "procedure",
              },
              {
                slug: "design-quiz",
                title: "Design Quiz",
                kind: "quiz",
                cognitiveType: "design",
              },
              {
                slug: "concept-quiz",
                title: "Concept Quiz",
                kind: "quiz",
                cognitiveType: "concept",
              },
            ],
          }),
        );
        const quizMaterial = (heading: string) =>
          [
            "---",
            "quiz:",
            "  passThreshold: 0.8",
            "  questions:",
            "    - id: q1",
            "      kind: single-choice",
            "      prompt: Which choice is right?",
            "      options: [A, B]",
            "      correctIndices: [0]",
            "      explanation: A is right.",
            "---",
            `# ${heading}`,
            "",
          ].join("\n");
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/proc-quiz/material.md",
          quizMaterial("Procedure Quiz"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/design-quiz/material.md",
          quizMaterial("Design Quiz"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/concept-quiz/material.md",
          quizMaterial("Concept Quiz"),
        );

        const report = yield* learn.compileCourse({ workspaceRoot });
        expect(report.valid).toBe(false);
        expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
          ["quiz_incompatible_cognitive_type", "proc-quiz"],
          ["quiz_incompatible_cognitive_type", "design-quiz"],
        ]);

        const tree = yield* learn.getTree({ workspaceRoot });
        expect(tree.nodes.map((node) => [node.slug, node.readiness])).toEqual([
          ["proc-quiz", "needs-repair"],
          ["design-quiz", "needs-repair"],
          ["concept-quiz", "ready"],
        ]);
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "compiles frontmatter-only quiz and interactive material as ready while keeping missing or blank articles planned",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "frontmatter-readiness",
            title: "Frontmatter Readiness",
            nodes: [
              { slug: "fm-quiz", kind: "quiz", cognitiveType: "memory" },
              { slug: "fm-hands-on", kind: "hands-on" },
              { slug: "fm-wager", kind: "article" },
              { slug: "missing-article", kind: "article" },
              { slug: "blank-article", kind: "article" },
              { slug: "meta-only-article", kind: "article" },
              { slug: "planned-quiz", kind: "quiz" },
              { slug: "broken-fm-quiz", kind: "quiz" },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/fm-quiz/material.md",
          [
            "---",
            "quiz:",
            "  passThreshold: 0.9",
            "  questions:",
            "    - id: q1",
            "      kind: single-choice",
            "      prompt: Which?",
            "      options: [A, B]",
            "      correctIndices: [0]",
            "      explanation: A.",
            "---",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/fm-hands-on/material.md",
          [
            "---",
            'check: node -e "process.exit(0)"',
            "parentQuestion: Can you run the task?",
            "---",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/fm-wager/material.md",
          [
            "---",
            "wager:",
            "  id: w1",
            "  prompt: Which branch runs?",
            "  options: [{ id: a, label: A }, { id: b, label: B }]",
            "  correctOptionId: a",
            "  explanation: Branch A runs.",
            "  verificationTier: tier2-causal-model",
            "---",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/blank-article/material.md",
          "  \n\t\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/meta-only-article/material.md",
          "---\ntitle: Outline\nsummary: Written later.\n---\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/broken-fm-quiz/material.md",
          "---\nkind: quiz\nquiz:\n  questions: []\n---\n",
        );

        const report = yield* learn.compileCourse({ workspaceRoot });
        expect(report.valid).toBe(false);
        expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
          ["missing_material", "missing-article"],
          ["missing_material", "blank-article"],
          ["missing_material", "meta-only-article"],
          ["missing_material", "planned-quiz"],
          ["missing_quiz", "broken-fm-quiz"],
        ]);

        const tree = yield* learn.getTree({ workspaceRoot });
        expect(tree.nodes.map((node) => [node.slug, node.readiness])).toEqual([
          ["fm-quiz", "ready"],
          ["fm-hands-on", "ready"],
          ["fm-wager", "ready"],
          ["missing-article", "planned"],
          ["blank-article", "planned"],
          ["meta-only-article", "planned"],
          ["planned-quiz", "planned"],
          ["broken-fm-quiz", "needs-repair"],
        ]);
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "blocks needs-repair material from newly earning mastery while preserving valid owned evidence and cold passes",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        const validQuizMaterial = [
          "---",
          "quiz:",
          "  passThreshold: 0.9",
          "  questions:",
          "    - id: q1",
          "      kind: single-choice",
          "      prompt: Which?",
          "      options: [A, B]",
          "      correctIndices: [0]",
          "      explanation: A.",
          "---",
          "",
        ].join("\n");
        const selfOnlyQuizMaterial = [
          "---",
          "quiz:",
          "  passThreshold: 1",
          "  questions:",
          "    - id: q1",
          "      kind: short-answer",
          "      prompt: Why?",
          "      explanation: Because.",
          "---",
          "# Self-only quiz",
          "",
        ].join("\n");

        yield* writeWorkspaceFile(
          workspaceRoot,
          ".heurel-learn/progress/repair-mastery.json",
          JSON.stringify({
            version: 1,
            nodes: {
              "cold-quiz": {
                hintLevel: 0,
                checkHistory: [],
                twinRep: {
                  id: "twin-stale",
                  nodeSlug: "cold-quiz",
                  conceptTag: "cold-quiz",
                  prompt: "Stale twin",
                  status: "pending",
                  createdAt: "2026-01-01T00:00:00.000Z",
                },
              },
            },
          }),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "repair-mastery",
            title: "Repair Mastery",
            clusters: [{ id: "basics", title: "Basics", color: "blue" }],
            nodes: [
              { slug: "broken-quiz", kind: "quiz", cognitiveType: "memory", cluster: "basics" },
              { slug: "valid-quiz", kind: "quiz", cognitiveType: "memory", cluster: "basics" },
              { slug: "cold-quiz", kind: "quiz", cognitiveType: "concept" },
              { slug: "broken-check", kind: "hands-on" },
              { slug: "broken-ui", kind: "hands-on", prerequisites: ["missing-node"] },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/broken-quiz/material.md",
          selfOnlyQuizMaterial,
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/valid-quiz/material.md",
          validQuizMaterial,
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/cold-quiz/material.md",
          validQuizMaterial,
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/broken-check/material.md",
          [
            "---",
            'check: node -e "process.exit(0)"',
            "parentQuestion: Verify task",
            "twinRep:",
            "  prompt: Same command",
            '  check: node -e "process.exit(0)"',
            "---",
            "# Broken twin",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/broken-ui/material.md",
          [
            "---",
            "parentQuestion: Verify UI",
            "visualCheck:",
            '  predicates: [{ kind: value, nameContains: Segments, equals: "3" }]',
            "---",
            "# Broken UI",
            "",
          ].join("\n"),
        );

        // 1. Needs-repair quiz cannot earn mastery via external check or cluster test-out.
        const invalidAttempt = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "broken-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "1/1",
        });
        expect(invalidAttempt.status).toBe("active");
        expect(invalidAttempt.fsrs).toBeUndefined();
        expect(invalidAttempt.lastCheck?.outcomeStatus).toBe("inconclusive");
        expect(invalidAttempt.evidence?.at(-1)).toMatchObject({ verdict: "inconclusive" });

        // 2. Needs-repair shell and UI nodes cannot newly earn mastery either.
        const brokenShell = yield* learn.runCheck({ workspaceRoot, nodeSlug: "broken-check" });
        expect(brokenShell.status).toBe("active");
        expect(brokenShell.fsrs).toBeUndefined();
        expect(brokenShell.lastCheck?.outcomeStatus).toBe("inconclusive");

        const brokenUi = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug: "broken-ui",
          observation: {
            format: "element-tree",
            coordinateSpace: "captured-image",
            imageSize: { width: 1280, height: 720 },
            truncated: false,
            root: {
              role: "window",
              name: "Blender",
              bounds: { x: 0, y: 0, width: 1280, height: 720 },
              children: [
                {
                  role: "spinbutton",
                  name: "Segments",
                  value: "3",
                  bounds: { x: 20, y: 50, width: 100, height: 24 },
                  children: [],
                },
              ],
            },
          },
        });
        expect(brokenUi.node?.status).toBe("active");
        expect(brokenUi.node?.fsrs).toBeUndefined();
        expect(brokenUi.node?.lastCheck?.outcomeStatus).toBe("inconclusive");

        // 3. Earn valid ownership on valid-quiz, then break its material into needs-repair:
        //    previously valid owned evidence stays preserved, even after a check against broken material.
        const earned = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "valid-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "Valid pass.",
        });
        expect(earned.status).toBe("owned");
        expect(earned.fsrs?.reps).toBe(1);

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/valid-quiz/material.md",
          selfOnlyQuizMaterial,
        );
        const treeAfterBreak = yield* learn.getTree({ workspaceRoot });
        expect(treeAfterBreak.nodes.find((node) => node.slug === "valid-quiz")).toMatchObject({
          status: "owned",
          readiness: "needs-repair",
        });

        const checkAfterBreak = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "valid-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "Attempt on broken quiz.",
        });
        expect(checkAfterBreak.status).toBe("owned");
        expect(checkAfterBreak.lastCheck?.output).toBe("Valid pass.");
        expect(checkAfterBreak.fsrs?.reps).toBe(1);

        // 4. Cluster test-out excludes needs-repair nodes.
        const clusterOut = yield* learn.testOutCluster({
          workspaceRoot,
          clusterId: "basics",
          score: 1,
          unassisted: true,
        });
        expect(clusterOut.testedOutSlugs).toEqual([]);
        expect(clusterOut.excludedSlugs).toEqual(["broken-quiz", "valid-quiz"]);

        // 5. Repairing broken-quiz never retroactively promotes its prior invalid pass; a fresh
        //    valid pass after repair does.
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/broken-quiz/material.md",
          validQuizMaterial,
        );
        const afterRepair = yield* learn.readNode({ workspaceRoot, nodeSlug: "broken-quiz" });
        expect(afterRepair.status).toBe("active");
        const earnedAfterRepair = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "broken-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "Passed repaired quiz.",
        });
        expect(earnedAfterRepair.status).toBe("owned");

        // 6. A cold pass at hintLevel < 3 succeeds and clears a stale pending twin rep.
        const stale = yield* learn.readNode({ workspaceRoot, nodeSlug: "cold-quiz" });
        expect(stale.twinRep?.status).toBe("pending");
        const coldPass = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "cold-quiz",
          passed: true,
          verifier: "quiz",
          score: 0.95,
          summary: "Cold pass.",
        });
        expect(coldPass.status).toBe("owned");
        expect(coldPass.fsrs?.reps).toBe(1);
        expect(coldPass.twinRep).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "blocks planned material from cluster test-out, direct checks, scheduling, and retroactive certification while preserving prior mastery",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        const validQuizMaterial = [
          "---",
          "quiz:",
          "  passThreshold: 0.9",
          "  questions:",
          "    - id: q1",
          "      kind: single-choice",
          "      prompt: Which?",
          "      options: [A, B]",
          "      correctIndices: [0]",
          "      explanation: A.",
          "---",
          "",
        ].join("\n");
        const validUiMaterial = [
          "---",
          "parentQuestion: Verify UI",
          "visualCheck:",
          '  predicates: [{ kind: value, nameContains: Segments, equals: "3" }]',
          "twinRep:",
          "  prompt: Set Segments to 4 from memory.",
          "  visualCheck:",
          '    predicates: [{ kind: value, nameContains: Segments, equals: "4" }]',
          "---",
          "# Bevel UI",
          "",
        ].join("\n");
        const uiObservation = (segments: string): SnapShotAccessibility => ({
          format: "element-tree",
          coordinateSpace: "captured-image",
          imageSize: { width: 1280, height: 720 },
          truncated: false,
          root: {
            role: "window",
            name: "Blender",
            bounds: { x: 0, y: 0, width: 1280, height: 720 },
            children: [
              {
                role: "spinbutton",
                name: "Segments",
                value: segments,
                bounds: { x: 20, y: 50, width: 100, height: 24 },
                children: [],
              },
            ],
          },
        });

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "planned-mastery",
            title: "Planned Mastery",
            clusters: [{ id: "basics", title: "Basics", color: "blue" }],
            nodes: [
              { slug: "planned-quiz", kind: "quiz", cognitiveType: "memory", cluster: "basics" },
              { slug: "planned-concept", cognitiveType: "concept", cluster: "basics" },
              { slug: "ready-quiz", kind: "quiz", cognitiveType: "memory", cluster: "basics" },
              { slug: "earned-quiz", kind: "quiz", cognitiveType: "memory", cluster: "basics" },
              { slug: "planned-shell", kind: "hands-on" },
              { slug: "planned-ui", kind: "hands-on", verifierKind: "visual-uia" },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/planned-concept/material.md",
          "  \n\t\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/ready-quiz/material.md",
          validQuizMaterial,
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/earned-quiz/material.md",
          validQuizMaterial,
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/planned-ui/material.md",
          validUiMaterial,
        );

        // 1. Earn valid ownership on earned-quiz, then remove its material so it becomes planned.
        const earned = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "earned-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "Valid earned pass.",
        });
        expect(earned.status).toBe("owned");
        expect(earned.fsrs?.reps).toBe(1);
        yield* fileSystem.remove(path.join(workspaceRoot, "course/nodes/earned-quiz/material.md"));

        // 2. Cluster test-out excludes planned quizzes/concepts and preserves previously owned ones.
        const clusterOut = yield* learn.testOutCluster({
          workspaceRoot,
          clusterId: "basics",
          score: 1,
          unassisted: true,
        });
        expect(clusterOut.passed).toBe(true);
        expect(clusterOut.testedOutSlugs).toEqual(["ready-quiz"]);
        expect(clusterOut.excludedSlugs).toEqual([
          "planned-quiz",
          "planned-concept",
          "earned-quiz",
        ]);
        expect(clusterOut.tree.nodes.find((node) => node.slug === "planned-quiz")).toMatchObject({
          status: "active",
          readiness: "planned",
        });
        expect(
          clusterOut.tree.nodes.find((node) => node.slug === "planned-quiz")?.testedOut,
        ).toBeUndefined();
        expect(clusterOut.tree.nodes.find((node) => node.slug === "planned-concept")).toMatchObject(
          {
            status: "active",
            readiness: "planned",
          },
        );
        expect(clusterOut.tree.nodes.find((node) => node.slug === "earned-quiz")).toMatchObject({
          status: "owned",
          readiness: "planned",
        });
        expect(
          (yield* learn.readNode({ workspaceRoot, nodeSlug: "planned-quiz" })).fsrs,
        ).toBeUndefined();
        expect(
          (yield* learn.readNode({ workspaceRoot, nodeSlug: "planned-concept" })).fsrs,
        ).toBeUndefined();

        // 3. Direct external checks on planned nodes cannot earn mastery, Silver, or FSRS, while
        //    previously earned ownership stays intact.
        const plannedQuizAttempt = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "planned-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "1/1",
        });
        expect(plannedQuizAttempt.status).toBe("active");
        expect(plannedQuizAttempt.fsrs).toBeUndefined();
        expect(plannedQuizAttempt.lastCheck?.outcomeStatus).toBe("inconclusive");
        expect(plannedQuizAttempt.evidence?.at(-1)).toMatchObject({ verdict: "inconclusive" });

        const plannedConceptAgent = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "planned-concept",
          passed: true,
          verifier: "agent",
          summary: "Looks good.",
        });
        expect(plannedConceptAgent.status).toBe("active");
        expect(plannedConceptAgent.fsrs).toBeUndefined();
        expect(plannedConceptAgent.lastCheck?.outcomeStatus).toBe("inconclusive");

        const checkOnEarnedPlanned = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "earned-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "Attempt while planned.",
        });
        expect(checkOnEarnedPlanned.status).toBe("owned");
        expect(checkOnEarnedPlanned.lastCheck?.output).toBe("Valid earned pass.");
        expect(checkOnEarnedPlanned.fsrs?.reps).toBe(1);

        // 4. A planned node with an attached shell check patch cannot earn mastery via runCheck.
        const attachCheck = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug: "planned-shell",
          op: {
            op: "attach",
            kind: "check",
            title: "Attached check",
            checkSpec: { command: 'node -e "process.exit(0)"' },
          },
          summary: "Attach shell check",
        });
        yield* learn.resolvePatch({ workspaceRoot, patchId: attachCheck.id, action: "accept" });
        const plannedShellAttempt = yield* learn.runCheck({
          workspaceRoot,
          nodeSlug: "planned-shell",
        });
        expect(plannedShellAttempt.status).toBe("active");
        expect(plannedShellAttempt.fsrs).toBeUndefined();
        expect(plannedShellAttempt.lastCheck?.outcomeStatus).toBe("inconclusive");
        expect(plannedShellAttempt.evidence?.at(-1)).toMatchObject({ verdict: "inconclusive" });

        // 5. verifyObservation cannot settle Rep 2 or schedule FSRS once a node becomes planned.
        for (let step = 0; step < 3; step += 1) {
          yield* learn.requestHint({ workspaceRoot, nodeSlug: "planned-ui" });
        }
        const rep1 = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug: "planned-ui",
          observation: uiObservation("3"),
        });
        expect(rep1.node?.status).toBe("assisted");
        yield* learn.startTwinRep({ workspaceRoot, nodeSlug: "planned-ui" });
        yield* TestClock.adjust("1 second");
        yield* writeWorkspaceFile(workspaceRoot, "course/nodes/planned-ui/material.md", "  \n");
        const rep2WhilePlanned = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug: "planned-ui",
          observation: uiObservation("4"),
        });
        expect(rep2WhilePlanned.node).toMatchObject({
          status: "assisted",
          twinRep: { status: "pending" },
          lastCheck: { outcomeStatus: "inconclusive" },
        });
        expect(rep2WhilePlanned.node?.fsrs).toBeUndefined();

        // 6. Authoring material later never retroactively certifies prior inconclusive checks;
        //    a fresh passing check after authoring does.
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/planned-quiz/material.md",
          validQuizMaterial,
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/planned-shell/material.md",
          '---\ncheck: node -e "process.exit(0)"\nparentQuestion: Run check\n---\n# Shell\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/planned-ui/material.md",
          validUiMaterial,
        );
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "planned-quiz" })).status).toBe(
          "active",
        );
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "planned-shell" })).status).toBe(
          "active",
        );
        expect(yield* learn.readNode({ workspaceRoot, nodeSlug: "planned-ui" })).toMatchObject({
          status: "assisted",
          twinRep: { status: "pending" },
        });

        const retry = {
          workspaceRoot,
          nodeSlug: "planned-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          assisted: true,
          summary: "Assisted pass",
        } as const;
        const silver = yield* learn.recordExternalCheck(retry);
        expect(silver.status).toBe("assisted");
        yield* writeWorkspaceFile(workspaceRoot, "course/nodes/planned-quiz/material.md", "");
        const blocked = yield* learn.recordExternalCheck({
          ...retry,
          summary: "Inconclusive retry",
        });
        expect(blocked.attempt?.outcomeStatus).toBe("inconclusive");
        expect(blocked.status).toBe("assisted");
        expect(blocked.lastCheck).toEqual(silver.lastCheck);
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/planned-quiz/material.md",
          validQuizMaterial,
        );

        const freshQuiz = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "planned-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "Passed after authoring.",
        });
        expect(freshQuiz.status).toBe("owned");
        expect(freshQuiz.fsrs?.reps).toBe(1);

        const freshShell = yield* learn.runCheck({ workspaceRoot, nodeSlug: "planned-shell" });
        expect(freshShell.status).toBe("owned");
        expect(freshShell.fsrs?.reps).toBe(1);

        yield* TestClock.adjust("1 second");
        const freshUi = yield* learn.verifyObservation({
          workspaceRoot,
          nodeSlug: "planned-ui",
          observation: uiObservation("4"),
        });
        expect(freshUi.node).toMatchObject({
          status: "owned",
          twinRep: { status: "passed" },
        });
        expect(freshUi.node?.fsrs?.reps).toBe(1);
      }).pipe(Effect.provide(Layer.merge(layerTest, TestClock.layer()))),
  );

  it.effect(
    "recognizes a legacy Figma hub carrying actionable steps as hands-on while preserving reading hubs and canonical articles",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "legacy-figma",
            title: "Legacy Figma",
            targetApp: "Figma",
            nodes: [
              { slug: "frames-hub", title: "Frames & Auto Layout", kind: "hub" },
              { slug: "overview-hub", title: "Design Systems Map", kind: "hub" },
              { slug: "opted-out-hub", title: "Concept Hub", kind: "hub", handsOn: false },
              { slug: "pure-article", title: "Constraints", kind: "article" },
            ],
          }),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/frames-hub/material.md",
          [
            "---",
            "parentQuestion: How do frames keep card spacing consistent when labels grow?",
            "steps:",
            "  - id: draw-frame",
            "    title: Press F and draw a 390x844 frame",
            "    detail: Name the frame Card in the Layers panel.",
            "    shortcuts: F",
            "  - id: add-auto-layout",
            "    title: Enable Auto Layout",
            "    detail: Select the frame and press Shift+A.",
            "    shortcuts: Shift+A",
            "---",
            "# Frames & Auto Layout",
            "",
            "Build a responsive card frame directly in Figma.",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/overview-hub/material.md",
          "# Design Systems Map\n\nOrientation reading only.\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/opted-out-hub/material.md",
          [
            "---",
            "steps:",
            "  - Review the spacing tokens",
            "---",
            "# Concept Hub",
            "",
            "Explicitly opted out of hands-on.",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/pure-article/material.md",
          [
            "---",
            "steps:",
            "  - Draw a frame in Figma",
            "---",
            "# Constraints",
            "",
            "Canonical articles stay articles even if steps were left in frontmatter.",
            "",
          ].join("\n"),
        );

        const tree = yield* learn.getTree({ workspaceRoot });
        expect(
          tree.nodes.map((node) => ({
            slug: node.slug,
            kind: node.kind,
            handsOn: node.handsOn,
            landmark: node.landmark,
            readiness: node.readiness,
            stepCount: node.stepCount,
          })),
        ).toEqual([
          {
            slug: "frames-hub",
            kind: "hands-on",
            handsOn: true,
            landmark: true,
            readiness: "ready",
            stepCount: 2,
          },
          {
            slug: "overview-hub",
            kind: "article",
            handsOn: false,
            landmark: true,
            readiness: "ready",
            stepCount: undefined,
          },
          {
            slug: "opted-out-hub",
            kind: "article",
            handsOn: false,
            landmark: true,
            readiness: "ready",
            stepCount: 1,
          },
          {
            slug: "pure-article",
            kind: "article",
            handsOn: false,
            landmark: undefined,
            readiness: "ready",
            stepCount: 1,
          },
        ]);

        const figmaDoc = yield* learn.readNode({ workspaceRoot, nodeSlug: "frames-hub" });
        expect(figmaDoc).toMatchObject({
          kind: "hands-on",
          handsOn: true,
          landmark: true,
          targetApp: "Figma",
          target: { surface: "desktop-app", appId: "figma", displayName: "Figma" },
        });
        expect(figmaDoc.steps).toHaveLength(2);

        // Hands-on practice never completes by reading; reading hubs and articles still do.
        const afterHubRead = yield* learn.markRead({ workspaceRoot, nodeSlug: "frames-hub" });
        expect(
          afterHubRead.nodes.find((node) => node.slug === "frames-hub")?.readAt,
        ).toBeUndefined();
        const afterOverviewRead = yield* learn.markRead({
          workspaceRoot,
          nodeSlug: "overview-hub",
        });
        expect(
          afterOverviewRead.nodes.find((node) => node.slug === "overview-hub")?.readAt,
        ).toBeDefined();

        const report = yield* learn.compileCourse({ workspaceRoot });
        expect(report.valid).toBe(true);
        expect(report.errors).toEqual([]);
        expect(report.warnings.map((issue) => [issue.code, issue.nodeSlug])).toContainEqual([
          "article_has_practice_fields",
          "pure-article",
        ]);
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "statically flags missing or empty starters, broken checks, malformed frontmatter, and placeholder stubs without executing course code",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "static-validation",
            title: "Static Validation",
            recommendedGoal: "planned-capstone",
            clusters: [
              { id: "basics", title: "Basics", color: "blue" },
              { id: "later", title: "Later", color: "violet" },
            ],
            nodes: [
              { slug: "ready-shell", kind: "hands-on", cluster: "basics" },
              { slug: "missing-starter", kind: "hands-on", cluster: "basics" },
              { slug: "empty-check", kind: "hands-on", cluster: "basics" },
              { slug: "broken-yaml", kind: "article", cluster: "basics" },
              { slug: "todo-article", kind: "article", cluster: "basics" },
              { slug: "dropped-quiz", kind: "quiz", cognitiveType: "memory", cluster: "basics" },
              {
                slug: "planned-capstone",
                kind: "hands-on",
                role: "capstone",
                cluster: "later",
                prerequisites: ["ready-shell"],
              },
            ],
          }),
        );
        // Side-effecting check script: static reads and compileCourse (without dryRunChecks) must never run it.
        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/ready.ts",
          "export const answer = 42;\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/checks/ready.mjs",
          'import fs from "node:fs"; fs.writeFileSync("side-effect.txt", "ran");\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/ready-shell/material.md",
          [
            "---",
            "exercise: exercises/ready.ts",
            "check: node exercises/checks/ready.mjs",
            "parentQuestion: Does static validation avoid running check scripts?",
            "---",
            "# Ready shell",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/missing-starter/material.md",
          [
            "---",
            "exercise: exercises/missing.ts",
            "check: node exercises/checks/missing.mjs",
            "parentQuestion: Are missing files caught?",
            "---",
            "# Missing starter",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(workspaceRoot, "exercises/empty-starter.ts", "   \n\t\n");
        yield* writeWorkspaceFile(workspaceRoot, "exercises/checks/empty.mjs", "\n");
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/empty-check/material.md",
          [
            "---",
            "exercise: exercises/empty-starter.ts",
            "check: node exercises/checks/empty.mjs",
            "parentQuestion: Are empty files caught?",
            "---",
            "# Empty check",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/broken-yaml/material.md",
          "---\ntitle: [unclosed\n---\n# Broken YAML\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/todo-article/material.md",
          "---\ntitle: Outline\n---\n# Outline\n\nTODO\n",
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/dropped-quiz/material.md",
          [
            "---",
            "quiz:",
            "  passThreshold: 0.9",
            "  questions:",
            "    - id: q1",
            "      prompt: Valid?",
            "      options: [A, B]",
            "      correctIndices: [0]",
            "      explanation: A.",
            "    - id: q2",
            "      kind: single-choice",
            "      prompt: Out of bounds?",
            "      options: [A, B]",
            "      correctIndices: [9]",
            "      explanation: Dropped.",
            "---",
            "# Dropped quiz",
            "",
          ].join("\n"),
        );

        const tree = yield* learn.getTree({ workspaceRoot });
        expect(tree.nodes.map((node) => [node.slug, node.readiness])).toEqual([
          ["ready-shell", "ready"],
          ["missing-starter", "needs-repair"],
          ["empty-check", "needs-repair"],
          ["broken-yaml", "needs-repair"],
          ["todo-article", "planned"],
          ["dropped-quiz", "needs-repair"],
          ["planned-capstone", "planned"],
        ]);

        const report = yield* learn.compileCourse({ workspaceRoot });
        expect(report.valid).toBe(false);
        expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
          ["missing_check_file", "missing-starter"],
          ["empty_check_file", "empty-check"],
          ["invalid_frontmatter", "broken-yaml"],
          ["missing_material", "todo-article"],
          ["invalid_quiz", "dropped-quiz"],
          ["missing_material", "planned-capstone"],
        ]);

        expect(report.warnings.map((issue) => issue.code)).toEqual(
          expect.arrayContaining(["missing_exercise_file", "empty_exercise_file"]),
        );

        // Reads and non-dry-run compiles never execute model-generated check scripts.
        yield* learn.readNode({ workspaceRoot, nodeSlug: "ready-shell" });
        expect(yield* fileSystem.exists(path.join(workspaceRoot, "side-effect.txt"))).toBe(false);

        // False-readiness guard: a quiz with dropped questions cannot newly certify mastery.
        const blockedQuiz = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "dropped-quiz",
          passed: true,
          verifier: "quiz",
          score: 1,
          summary: "1/1",
        });
        expect(blockedQuiz.status).toBe("active");
        expect(blockedQuiz.lastCheck?.outcomeStatus).toBe("inconclusive");
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "dry-runs starter file checks and misconception guards in compileCourse without touching progress",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify({
            id: "dry-run-starters",
            title: "Dry Run Starters",
            nodes: [
              { slug: "pre-solved-sheet", kind: "hands-on" },
              { slug: "corrupt-sheet", kind: "hands-on" },
              { slug: "noisy-starter", kind: "hands-on" },
            ],
          }),
        );
        yield* fileSystem.makeDirectory(path.join(workspaceRoot, "exercises"), { recursive: true });
        yield* fileSystem.writeFile(
          path.join(workspaceRoot, "exercises", "solved.xlsx"),
          Fixtures.excelWorkbook(),
        );
        yield* fileSystem.writeFile(
          path.join(workspaceRoot, "exercises", "corrupt.xlsx"),
          Fixtures.bombWorkbook(),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/checks/noisy.mjs",
          'console.log("misconception:false-alarm"); process.exit(1);\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/pre-solved-sheet/material.md",
          [
            "---",
            "parentQuestion: Can learners verify totals?",
            "fileCheck:",
            "  path: exercises/solved.xlsx",
            "  assertions:",
            "    - { kind: xlsx-cell, cell: C4, formulaEquals: A4*B4 }",
            "---",
            "# Pre-solved sheet",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/corrupt-sheet/material.md",
          [
            "---",
            "parentQuestion: Can learners open the workbook?",
            "fileCheck:",
            "  path: exercises/corrupt.xlsx",
            "  assertions:",
            "    - { kind: xlsx-cell, cell: C4, formulaEquals: A4*B4 }",
            "---",
            "# Corrupt sheet",
            "",
          ].join("\n"),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/noisy-starter/material.md",
          [
            "---",
            "parentQuestion: Does the starter fail cleanly?",
            "check:",
            "  command: node exercises/checks/noisy.mjs",
            "  misconceptionRules:",
            "    - pattern: misconception:false-alarm",
            "      tag: false-alarm",
            "      feedback: Starter should not trigger a misconception.",
            "---",
            "# Noisy starter",
            "",
          ].join("\n"),
        );

        const report = yield* learn.compileCourse({ workspaceRoot, dryRunChecks: true });
        expect(report.valid).toBe(false);
        expect(report.errors.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
          ["file_check_unreadable", "corrupt-sheet"],
        ]);
        expect(report.warnings.map((issue) => [issue.code, issue.nodeSlug])).toEqual([
          ["check_passes_before_work", "pre-solved-sheet"],
          ["starter_triggers_misconception", "noisy-starter"],
        ]);
        expect(
          (yield* learn.readNode({ workspaceRoot, nodeSlug: "pre-solved-sheet" })).lastCheck,
        ).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
  );
});

describe("lessons that get another name", () => {
  type MapLesson = {
    readonly slug: string;
    readonly id?: string | undefined;
    readonly role?: string;
    readonly prerequisites?: ReadonlyArray<string>;
  };
  const writeMap = (workspaceRoot: string, nodes: ReadonlyArray<MapLesson>) =>
    writeWorkspaceFile(
      workspaceRoot,
      "course/tree.json",
      JSON.stringify({ id: "renames", title: "Renames", nodes }),
    );
  const writeRenameCourse = Effect.fn("test.writeRenameCourse")(function* (workspaceRoot: string) {
    yield* writeMap(workspaceRoot, [{ slug: "loops" }, { slug: "other" }]);
    yield* writeWorkspaceFile(workspaceRoot, "exercises/work.xlsx", "work");
    for (const slug of ["loops", "repeating", "other"]) {
      yield* writeWorkspaceFile(
        workspaceRoot,
        `course/nodes/${slug}/material.md`,
        [
          "---",
          "fileCheck:",
          "  path: exercises/work.xlsx",
          "  assertions:",
          "    - { kind: xlsx-cell, cell: C4, valueEquals: 1 }",
          "---",
          `# ${slug}`,
        ].join("\n"),
      );
    }
  });
  const lessonOf = Effect.fn("test.lessonOf")(function* (workspaceRoot: string, slug: string) {
    const learn = yield* LearnService.LearnService;
    const { nodes } = yield* learn.getTree({ workspaceRoot });
    return nodes.find((node) => node.slug === slug)!;
  });

  it.effect("still asks about a rename when the learner saved between its two halves", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const rename = Effect.fn("test.rename")(function* (runId: string | undefined) {
        const workspaceRoot = yield* makeWorkspace;
        yield* writeRenameCourse(workspaceRoot);
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "loops" });
        const { lessonId } = yield* lessonOf(workspaceRoot, "loops");
        if (runId !== undefined) yield* learn.startRun({ runId, workspaceRoot });
        yield* writeMap(workspaceRoot, [{ slug: "other" }]);
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "other" });
        yield* writeMap(workspaceRoot, [{ slug: "repeating" }, { slug: "other" }]);
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "other" });
        return { workspaceRoot, lessonId };
      });

      const inRun = yield* rename("run-1");
      const during = yield* learn.compileCourse({ workspaceRoot: inRun.workspaceRoot });
      expect(during.warnings.map(({ message }) => message)).toContainEqual(
        expect.stringMatching(
          new RegExp(`Renamed, maybe to "repeating"\\?.*"id": "${inRun.lessonId}"`),
        ),
      );
      // The tutor gives the id back, as the warning says.
      yield* writeMap(inRun.workspaceRoot, [
        { slug: "repeating", id: inRun.lessonId },
        { slug: "other" },
      ]);
      yield* learn.endRun({ runId: "run-1", workspaceRoot: inRun.workspaceRoot });
      expect(
        yield* learn.readNode({ workspaceRoot: inRun.workspaceRoot, nodeSlug: "repeating" }),
      ).toMatchObject({
        lessonId: inRun.lessonId,
        hintLevel: 1,
      });

      // Without a run these are two changes, of which nobody can say that they belong together.
      const alone = yield* rename(undefined);
      const later = yield* learn.compileCourse({ workspaceRoot: alone.workspaceRoot });
      expect(later.warnings.map(({ code }) => code)).not.toContain("lesson_with_results_missing");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("saves a check on the lesson it began with, whatever happened meanwhile", () =>
    Effect.gen(function* () {
      let whileChecking: Effect.Effect<unknown> = Effect.void;
      const layer = LearnService.layerWithFileVerifier(
        Layer.effect(
          LearnFileVerifier.LearnFileVerifier,
          LearnFileVerifier.makeWithWorker(() =>
            Effect.suspend(() => whileChecking).pipe(
              Effect.as({ kind: "graded" as const, criteria: [{ label: "C4", passed: true }] }),
            ),
          ),
        ),
      ).pipe(Layer.provideMerge(configLayer), Layer.provideMerge(platformLayer));

      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
        const duringCheck = <E>(
          change: Effect.Effect<unknown, E, FileSystem.FileSystem | Path.Path>,
        ) => {
          whileChecking = change.pipe(Effect.provide(context), Effect.orDie);
        };
        const prepare = Effect.gen(function* () {
          const workspaceRoot = yield* makeWorkspace;
          yield* writeRenameCourse(workspaceRoot);
          yield* learn.requestHint({ workspaceRoot, nodeSlug: "loops" });
          const { lessonId } = yield* lessonOf(workspaceRoot, "loops");
          return { workspaceRoot, lessonId };
        });

        const renamed = yield* prepare;
        duringCheck(
          writeMap(renamed.workspaceRoot, [
            { slug: "repeating", id: renamed.lessonId },
            { slug: "loops" },
            { slug: "other" },
          ]),
        );
        const reached = yield* learn.runCheck({ ...renamed, nodeSlug: "loops" });
        expect(reached).toMatchObject({ slug: "repeating", lastCheck: { passed: true } });
        expect((yield* lessonOf(renamed.workspaceRoot, "loops")).status).not.toBe("owned");

        // The id comes back while the check runs on the empty lesson that the rename left behind.
        const givenBack = yield* prepare;
        const { workspaceRoot } = givenBack;
        yield* writeMap(workspaceRoot, [{ slug: "repeating" }, { slug: "other" }]);
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "other" });
        const empty = yield* lessonOf(workspaceRoot, "repeating");
        expect(empty.lessonId).not.toBe(givenBack.lessonId);
        duringCheck(
          Effect.andThen(
            writeMap(workspaceRoot, [
              { slug: "repeating", id: givenBack.lessonId },
              { slug: "other" },
            ]),
            learn.requestHint({ workspaceRoot, nodeSlug: "other" }),
          ),
        );
        yield* learn.runCheck({
          workspaceRoot,
          nodeSlug: "repeating",
          lessonId: empty.lessonId,
        });
        expect(yield* learn.readNode({ workspaceRoot, nodeSlug: "repeating" })).toMatchObject({
          lessonId: givenBack.lessonId,
          hintLevel: 1,
          lastCheck: { passed: true },
        });

        const removed = yield* prepare;
        duringCheck(writeMap(removed.workspaceRoot, [{ slug: "other" }]));
        expect(
          yield* learn.runCheck({ ...removed, nodeSlug: "loops" }).pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnNodeNotFoundError" });

        // A check from an earlier try at the final project says nothing about the try open now.
        const retried = yield* prepare;
        yield* writeMap(retried.workspaceRoot, [
          { slug: "loops" },
          { slug: "other", role: "capstone", prerequisites: ["loops"] },
        ]);
        const finalProject = { workspaceRoot: retried.workspaceRoot, capstoneSlug: "other" };
        yield* learn.startCapstoneChallenge(finalProject);
        duringCheck(
          learn
            .cancelCapstoneChallenge(finalProject)
            .pipe(
              Effect.andThen(TestClock.adjust("1 minute")),
              Effect.andThen(learn.startCapstoneChallenge(finalProject)),
            ),
        );
        expect(
          yield* learn
            .runCheck({ workspaceRoot: retried.workspaceRoot, nodeSlug: "other" })
            .pipe(Effect.flip),
        ).toMatchObject({ reason: "node-locked" });
        expect((yield* lessonOf(retried.workspaceRoot, "other")).status).toBe("active");

        const replaced = yield* prepare;
        duringCheck(
          Effect.gen(function* () {
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            yield* fileSystem.remove(path.join(replaced.workspaceRoot, ".heurel-learn"), {
              recursive: true,
            });
            yield* writeWorkspaceFile(
              replaced.workspaceRoot,
              ".heurel-learn/identity.json",
              JSON.stringify({ version: 2, courseId: "renames", courseUid: "uid-other" }),
            );
            yield* writeMap(replaced.workspaceRoot, [{ slug: "loops" }, { slug: "x" }]);
          }),
        );
        expect(
          yield* learn.runCheck({ ...replaced, nodeSlug: "loops" }).pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnOtherCourseError" });
        const other = yield* learn.readNode({ ...replaced, nodeSlug: "loops" });
        expect(other).toMatchObject({ hintLevel: 0, status: "active" });
        expect(other.lastCheck).toBeUndefined();

        const chosen = yield* prepare;
        duringCheck(
          Effect.gen(function* () {
            const { seen } = yield* learn.listResults(chosen);
            const choiceId = LEARN_START_FROM_ZERO;
            yield* learn.chooseResults({ ...chosen, choiceId, seen });
          }),
        );
        expect(
          yield* learn.runCheck({ ...chosen, nodeSlug: "loops" }).pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnOtherResultsError" });
        expect((yield* learn.readNode({ ...chosen, nodeSlug: "loops" })).lastCheck).toBeUndefined();

        const { workspaceRoot: root } = chosen;
        const old = { workspaceRoot: root, resultsKey: "results-of-before" };
        const unassisted = { clusterId: "none", score: 1, unassisted: true };
        const before = yield* learn.getTree({ workspaceRoot: root });
        const refusals = [
          learn.redoCluster({ ...old, clusterId: "none" }).pipe(Effect.flip),
          learn.testOutCluster({ ...old, ...unassisted }).pipe(Effect.flip),
          learn.resolveMistake({ ...old, mistakeId: "none", action: "dismiss" }).pipe(Effect.flip),
          learn.setDepth({ ...old, depth: "fast-track" }).pipe(Effect.flip),
          learn
            .updateRoutes({ ...old, change: { action: "select", route: null } })
            .pipe(Effect.flip),
        ];
        for (const refused of refusals) {
          expect(yield* refused).toMatchObject({ _tag: "LearnOtherResultsError" });
        }
        expect(yield* learn.getTree({ workspaceRoot: root })).toEqual(before);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "warns on malformed buildsOn always, and on unknown codes only when connected course files are all readable",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        const writeCourse = (buildsOn: unknown) =>
          Effect.gen(function* () {
            yield* writeWorkspaceFile(
              workspaceRoot,
              "course/tree.json",
              JSON.stringify({
                id: "ts-course",
                title: "TypeScript",
                targetApp: "VS Code",
                recommendedGoal: "types",
                nodes: [
                  {
                    slug: "types",
                    title: "Types",
                    kind: "article",
                    buildsOn,
                  },
                ],
              }),
            );
            yield* writeWorkspaceFile(
              workspaceRoot,
              "course/nodes/types/material.md",
              [
                "---",
                "title: Types",
                "kind: article",
                'summary: "Type basics."',
                'cue: "Check types early."',
                "---",
                "",
                "# Types",
                "",
                "Types catch mismatches before the code runs.",
              ].join("\n"),
            );
          });

        // 1. Malformed buildsOn warns ALWAYS (even with no connected courses), never blocks.
        yield* writeCourse(["not-a-code", "9c41e07b"]);
        const malformed = yield* learn.compileCourse({ workspaceRoot });
        expect(malformed.valid).toBe(true);
        expect(malformed.errors).toEqual([]);
        expect(malformed.warnings.map((issue) => issue.code)).toContain("malformed_builds_on");
        expect(malformed.warnings.map((issue) => issue.code)).not.toContain("unknown_builds_on");

        // 2. Validly formatted unknown code with NO connected courses: silent (Case 20 / another PC).
        yield* writeCourse(["deadbeef"]);
        const noConnected = yield* learn.compileCourse({ workspaceRoot });
        expect(noConnected.valid).toBe(true);
        expect(noConnected.warnings.map((issue) => issue.code)).not.toContain("unknown_builds_on");

        // Prepare learn-files/<courseUid>/ with a readable connected course file.
        const courseUid = "uid-ts-builds-on";
        yield* writeWorkspaceFile(
          workspaceRoot,
          ".heurel-learn/identity.json",
          JSON.stringify({ version: 2, courseId: "ts-course", courseUid }),
        );
        const filesFolder = path.join(config.baseDir, "learn-files", courseUid);
        yield* fileSystem.makeDirectory(filesFolder, { recursive: true });
        const writeConnectedMaterial = (
          items: ReadonlyArray<{ readonly sourceId: string; readonly kind: "course" | "file" }>,
          courseFiles: Readonly<Record<string, string>>,
        ) =>
          Effect.gen(function* () {
            yield* fileSystem.writeFileString(
              path.join(filesFolder, "index.json"),
              JSON.stringify({
                version: 1,
                nextNumber: items.length + 1,
                removed: [],
                items: items.map((item, idx) => ({
                  sourceId: item.sourceId,
                  number: idx + 1,
                  kind: item.kind,
                  name: item.sourceId,
                  ...(item.kind === "course" ? { courseUid: `uid-${item.sourceId}` } : {}),
                })),
              }),
            );
            for (const [sourceId, body] of Object.entries(courseFiles)) {
              yield* fileSystem.writeFileString(
                path.join(filesFolder, `${sourceId}.course.json`),
                body,
              );
            }
          });

        const jsCourseJson = JSON.stringify({
          version: 1,
          takenAt: "2026-12-28T00:00:00.000Z",
          fingerprint: "fp-js",
          courseId: "javascript",
          pinned: true,
          text: "Course that the learner already has: JavaScript",
          title: "JavaScript",
          clusters: [],
          lessons: [
            {
              slug: "vars",
              code: "9c41e07b",
              title: "Variables",
              written: true,
              prerequisites: [],
            },
          ],
          relationships: [],
          results: { vars: "alone" },
        });

        // 3. Connected course readable + unknown code -> warns with exact advice sentence, never blocks.
        yield* writeConnectedMaterial([{ sourceId: "src-js", kind: "course" }], {
          "src-js": jsCourseJson,
        });
        const unknown = yield* learn.compileCourse({ workspaceRoot });
        expect(unknown.valid).toBe(true);
        expect(unknown.errors).toEqual([]);
        expect(unknown.warnings).toContainEqual(
          expect.objectContaining({
            code: "unknown_builds_on",
            nodeSlug: "types",
            message: expect.stringContaining(
              "Fix this only in lessons you wrote in this run. Leave it in older lessons.",
            ),
          }),
        );

        // 4. Known code -> zero unknown_builds_on warnings.
        yield* writeCourse(["9c41e07b"]);
        const known = yield* learn.compileCourse({ workspaceRoot });
        expect(known.valid).toBe(true);
        expect(known.warnings.map((issue) => issue.code)).not.toContain("unknown_builds_on");

        // 5. If ANY connected course file is damaged or unreadable -> suppress unknown_builds_on.
        yield* writeCourse(["deadbeef"]);
        yield* writeConnectedMaterial(
          [
            { sourceId: "src-js", kind: "course" },
            { sourceId: "src-broken", kind: "course" },
          ],
          {
            "src-js": jsCourseJson,
            "src-broken": "{not-valid-json",
          },
        );
        const partialBroken = yield* learn.compileCourse({ workspaceRoot });
        expect(partialBroken.valid).toBe(true);
        expect(partialBroken.warnings.map((issue) => issue.code)).not.toContain(
          "unknown_builds_on",
        );
      }).pipe(Effect.provide(layerTest)),
  );
});
