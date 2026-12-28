import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import { otherChapterExercisePathKeys, readLearnLessonExercisePaths } from "./learnHistoryPlan.ts";

const platformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const realGitLayer = GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer));

const expectCommitted = (result: LearnGitHistory.LearnHistoryResult) => {
  expect(result._tag).toBe("Committed");
  if (result._tag !== "Committed") throw new Error(`Expected Committed, got ${result._tag}`);
  return result;
};

const makeCourseEnv = (
  prefix: string,
  slug: string,
  title: string,
  program: (ctx: {
    readonly courseRoot: string;
    readonly history: LearnGitHistory.LearnGitHistory["Service"];
    readonly write: (relativePath: string, content: string) => Effect.Effect<void>;
    readonly read: (relativePath: string) => Effect.Effect<string>;
    readonly git: (args: ReadonlyArray<string>) => Effect.Effect<string>;
    readonly headFiles: Effect.Effect<ReadonlyArray<string>>;
    readonly dirtyFiles: Effect.Effect<ReadonlyArray<string>>;
  }) => Effect.Effect<void, LearnGitHistory.LearnHistoryError>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix });
    const layer = LearnGitHistory.layer.pipe(
      Layer.provideMerge(realGitLayer),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
      Layer.provideMerge(platformLayer),
    );
    yield* Effect.gen(function* () {
      const history = yield* LearnGitHistory.LearnGitHistory;
      const gitDriver = yield* GitVcsDriver.GitVcsDriver;
      const courseRoot = path.join(history.coursesRoot, slug);
      yield* fileSystem.makeDirectory(courseRoot, { recursive: true });
      yield* history.initCourse({ workspaceRoot: courseRoot, title });

      const write = (relativePath: string, content: string) =>
        Effect.gen(function* () {
          const full = path.join(courseRoot, ...relativePath.split("/"));
          yield* fileSystem.makeDirectory(path.dirname(full), { recursive: true });
          yield* fileSystem.writeFileString(full, content);
        }).pipe(Effect.orDie);

      const read = (relativePath: string) =>
        fileSystem
          .readFileString(path.join(courseRoot, ...relativePath.split("/")))
          .pipe(Effect.orDie);

      const git = (args: ReadonlyArray<string>) =>
        gitDriver
          .execute({
            operation: "LearnGitHistory.test",
            cwd: courseRoot,
            args,
          })
          .pipe(
            Effect.map((result) => result.stdout),
            Effect.orDie,
          );

      const headFiles = git(["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]).pipe(
        Effect.map((stdout) =>
          stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .toSorted(),
        ),
      );

      const dirtyFiles = git([
        "status",
        "--porcelain=v1",
        "--untracked-files=all",
        "--no-renames",
      ]).pipe(
        Effect.map((stdout) =>
          stdout
            .split(/\r?\n/)
            .filter((line) => line.length >= 4)
            .map((line) => line.slice(3))
            .toSorted(),
        ),
      );

      yield* program({ courseRoot, history, write, read, git, headFiles, dirtyFiles });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(platformLayer));

describe("learnHistoryPlan exercise path helpers", () => {
  it("normalizes ./ and \\ paths from exercise and fileCheck.path while ignoring invalid paths", () => {
    const markdown = [
      "---",
      "title: Budget Formulas",
      "kind: hands-on",
      "exercise: ./exercises\\starter.ts",
      "fileCheck:",
      "  path: .\\workbooks\\q1-budget.xlsx",
      "  assertions:",
      "    - kind: xlsx-cell",
      "      cell: C4",
      "      valueEquals: 100",
      "---",
      "# Budget",
    ].join("\n");
    expect(readLearnLessonExercisePaths(markdown)).toEqual([
      "exercises/starter.ts",
      "workbooks/q1-budget.xlsx",
    ]);

    const unsafe = ["---", "title: Unsafe", "exercise: ../outside.ts", "---", "# Unsafe"].join(
      "\n",
    );
    expect(readLearnLessonExercisePaths(unsafe)).toEqual([]);
  });

  it("keeps files shared with this chapter and leaves out only other chapters' named files", () => {
    const excluded = otherChapterExercisePathKeys({
      lessons: [
        {
          slug: "ch1-ex",
          exercisePaths: ["./exercises\\ex1.ts", "exercises/app.ts", "exercises/"],
        },
        { slug: "ch2-ex", exercisePaths: ["exercises/app.ts", "exercises/ex2.ts"] },
      ],
      chapterSlugs: ["ch2-ex"],
      caseInsensitive: false,
    });
    expect([...excluded].toSorted()).toEqual(["exercises", "exercises/ex1.ts"]);
    // Exact-file lookup never matches sibling files inside a named folder.
    expect(excluded.has("exercises/helpers.ts")).toBe(false);

    const folded = otherChapterExercisePathKeys({
      lessons: [
        { slug: "ch1-ex", exercisePaths: ["./Workbooks\\Q1-Budget.xlsx", "Exercises/App.ts"] },
        { slug: "ch2-ex", exercisePaths: ["exercises/app.ts"] },
      ],
      chapterSlugs: ["ch2-ex"],
      caseInsensitive: true,
    });
    expect([...folded]).toEqual(["workbooks/q1-budget.xlsx"]);
  });
});

describe("LearnGitHistory clean chapter save (PR 5)", () => {
  it.effect(
    "one file per exercise: leaves out other chapter's edited exercise without warning, then commits it on the next normal save",
    () =>
      makeCourseEnv(
        "heurel-clean-save-one-file-",
        "ts-one-file",
        "TypeScript One File",
        ({ courseRoot, history, write, read, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "vars-ex", kind: "hands-on" },
                  { slug: "fn-ex", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/vars-ex/material.md",
              "---\ntitle: Variables\nkind: hands-on\nexercise: ./exercises\\vars.ts\n---\n# Variables\n",
            );
            yield* write("exercises/vars.ts", "export const count = 0;\n");

            // Chapter 1 (no chapterSlugs): commits everything normally.
            const ch1 = expectCommitted(
              yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" }),
            );
            expect(ch1.leftOut).toBeUndefined();

            // Learner works on chapter 1 exercise while chapter 2 writes its lesson and starter file.
            yield* write("exercises/vars.ts", "export const count = 42; // learner work\n");
            yield* write(
              "course/nodes/fn-ex/material.md",
              "---\ntitle: Functions\nkind: hands-on\nexercise: exercises/fn.ts\n---\n# Functions\n",
            );
            yield* write(
              "exercises/fn.ts",
              "export const add = (a: number, b: number) => a + b;\n",
            );

            const ch2 = expectCommitted(
              yield* history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["fn-ex"],
              }),
            );
            expect(ch2.leftOut).toBeUndefined();
            expect(yield* headFiles).toEqual(["course/nodes/fn-ex/material.md", "exercises/fn.ts"]);
            expect(yield* dirtyFiles).toEqual(["exercises/vars.ts"]);
            expect(yield* read("exercises/vars.ts")).toContain("// learner work");

            // Next normal save (check or regular tutor turn) commits the learner's work.
            const normal = yield* history.commitChanges({
              workspaceRoot: courseRoot,
              trigger: "check",
            });
            expect(normal._tag).toBe("Committed");
            expect(yield* headFiles).toEqual(["exercises/vars.ts"]);
            expect(yield* dirtyFiles).toEqual([]);
          }),
      ),
  );

  it.effect(
    "shared folder: commits a new helper file in the same exercises/ folder while leaving out another chapter's exercise file",
    () =>
      makeCourseEnv(
        "heurel-clean-save-shared-folder-",
        "ts-shared-folder",
        "Shared Folder Course",
        ({ courseRoot, history, write, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "ex-1", kind: "hands-on" },
                  { slug: "ex-2", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/ex-1/material.md",
              "---\ntitle: Ex 1\nkind: hands-on\nexercise: exercises/ex1.ts\n---\n# Ex 1\n",
            );
            yield* write("exercises/ex1.ts", "export const one = 1;\n");
            yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" });

            // Learner edits exercises/ex1.ts; chapter 2 adds a shared helper in exercises/ plus ex2.ts.
            yield* write("exercises/ex1.ts", "export const one = 100;\n");
            yield* write("exercises/helpers.ts", "export const fmt = (n: number) => `${n}`;\n");
            yield* write("exercises/ex2.ts", "export const two = 2;\n");
            yield* write(
              "course/nodes/ex-2/material.md",
              "---\ntitle: Ex 2\nkind: hands-on\nexercise: exercises/ex2.ts\n---\n# Ex 2\n",
            );

            const saved = expectCommitted(
              yield* history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["ex-2"],
              }),
            );
            expect(saved.leftOut).toBeUndefined();
            expect(yield* headFiles).toEqual([
              "course/nodes/ex-2/material.md",
              "exercises/ex2.ts",
              "exercises/helpers.ts",
            ]);
            expect(yield* dirtyFiles).toEqual(["exercises/ex1.ts"]);
          }),
      ),
  );

  it.effect(
    "Rust with src/: leaves out chapter 1's src/ex1.rs while saving chapter 2's src/lib.rs and src/ex2.rs",
    () =>
      makeCourseEnv(
        "heurel-clean-save-rust-",
        "rust-src",
        "Rust Ownership",
        ({ courseRoot, history, write, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "ownership-ex", kind: "hands-on" },
                  { slug: "borrowing-ex", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/ownership-ex/material.md",
              "---\ntitle: Ownership\nkind: hands-on\nexercise: exercises/src/ex1.rs\n---\n# Ownership\n",
            );
            yield* write("exercises/Cargo.toml", '[package]\nname = "course"\nversion = "0.1.0"\n');
            yield* write("exercises/src/lib.rs", "pub mod ex1;\n");
            yield* write("exercises/src/ex1.rs", "pub fn move_it() -> i32 { 0 }\n");
            yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" });

            yield* write("exercises/src/ex1.rs", "pub fn move_it() -> i32 { 7 }\n");
            yield* write("exercises/src/lib.rs", "pub mod ex1;\npub mod ex2;\n");
            yield* write("exercises/src/ex2.rs", "pub fn borrow(x: &i32) -> i32 { *x }\n");
            yield* write(
              "course/nodes/borrowing-ex/material.md",
              "---\ntitle: Borrowing\nkind: hands-on\nexercise: exercises/src/ex2.rs\n---\n# Borrowing\n",
            );

            const saved = expectCommitted(
              yield* history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["borrowing-ex"],
              }),
            );
            expect(saved.leftOut).toBeUndefined();
            expect(yield* headFiles).toEqual([
              "course/nodes/borrowing-ex/material.md",
              "exercises/src/ex2.rs",
              "exercises/src/lib.rs",
            ]);
            expect(yield* dirtyFiles).toEqual(["exercises/src/ex1.rs"]);
          }),
      ),
  );

  it.effect(
    "Python with tests/: leaves out chapter 1's exercise while saving chapter 2's exercise, tests/, and conftest.py",
    () =>
      makeCourseEnv(
        "heurel-clean-save-python-",
        "python-tests",
        "Python Testing",
        ({ courseRoot, history, write, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "lists-ex", kind: "hands-on" },
                  { slug: "dicts-ex", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/lists-ex/material.md",
              "---\ntitle: Lists\nkind: hands-on\nexercise: exercises/lists.py\n---\n# Lists\n",
            );
            yield* write("exercises/pyproject.toml", '[project]\nname = "course"\n');
            yield* write("exercises/lists.py", "def first(xs): return None\n");
            yield* write("exercises/tests/test_lists.py", "def test_first(): assert True\n");
            yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" });

            yield* write("exercises/lists.py", "def first(xs): return xs[0]\n");
            yield* write("exercises/dicts.py", "def invert(d): return {}\n");
            yield* write("exercises/tests/conftest.py", "import pytest\n");
            yield* write("exercises/tests/test_dicts.py", "def test_invert(): assert True\n");
            yield* write(
              "course/nodes/dicts-ex/material.md",
              "---\ntitle: Dicts\nkind: hands-on\nexercise: exercises/dicts.py\n---\n# Dicts\n",
            );

            const saved = expectCommitted(
              yield* history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["dicts-ex"],
              }),
            );
            expect(saved.leftOut).toBeUndefined();
            expect(yield* headFiles).toEqual([
              "course/nodes/dicts-ex/material.md",
              "exercises/dicts.py",
              "exercises/tests/conftest.py",
              "exercises/tests/test_dicts.py",
            ]);
            expect(yield* dirtyFiles).toEqual(["exercises/lists.py"]);
          }),
      ),
  );

  it.effect(
    "growing file across chapters: saves a file named by both an earlier chapter and this chapter",
    () =>
      makeCourseEnv(
        "heurel-clean-save-growing-",
        "growing-file",
        "Growing App",
        ({ courseRoot, history, write, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "ch1-app", kind: "hands-on" },
                  { slug: "ch2-app", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/ch1-app/material.md",
              "---\ntitle: Step 1\nkind: hands-on\nexercise: exercises/app.ts\n---\n# Step 1\n",
            );
            yield* write("exercises/app.ts", "// v1\n");
            yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" });

            // Chapter 2 also names exercises/app.ts, so its changes ARE saved with chapter 2.
            yield* write(
              "course/nodes/ch2-app/material.md",
              "---\ntitle: Step 2\nkind: hands-on\nexercise: ./exercises/app.ts\n---\n# Step 2\n",
            );
            yield* write("exercises/app.ts", "// v2 scaffold\n");

            const saved = expectCommitted(
              yield* history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["ch2-app"],
              }),
            );
            expect(saved.leftOut).toBeUndefined();
            expect(yield* headFiles).toEqual([
              "course/nodes/ch2-app/material.md",
              "exercises/app.ts",
            ]);
            expect(yield* dirtyFiles).toEqual([]);
          }),
      ),
  );

  it.effect(
    "Excel course: leaves out another chapter's fileCheck.path workbook without warning while saving the new chapter's workbook",
    () =>
      makeCourseEnv(
        "heurel-clean-save-excel-",
        "excel-finance",
        "Excel Modeling",
        ({ courseRoot, history, write, read, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "q1-budget", kind: "hands-on" },
                  { slug: "q2-forecast", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/q1-budget/material.md",
              [
                "---",
                "title: Q1 Budget",
                "kind: hands-on",
                "fileCheck:",
                "  path: ./workbooks\\q1-budget.xlsx",
                "  assertions:",
                "    - kind: xlsx-cell",
                "      cell: C4",
                "      valueEquals: 100",
                "---",
                "# Q1 Budget",
              ].join("\n"),
            );
            yield* write("workbooks/q1-budget.xlsx", "starter-q1");
            yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" });

            // Learner edits Q1 workbook while chapter 2 writes Q2 workbook and lesson.
            yield* write("workbooks/q1-budget.xlsx", "learner-q1-edits");
            yield* write(
              "course/nodes/q2-forecast/material.md",
              [
                "---",
                "title: Q2 Forecast",
                "kind: hands-on",
                "fileCheck:",
                "  path: workbooks/q2-forecast.xlsx",
                "  assertions:",
                "    - kind: xlsx-cell",
                "      cell: B2",
                "      valueEquals: 200",
                "---",
                "# Q2 Forecast",
              ].join("\n"),
            );
            yield* write("workbooks/q2-forecast.xlsx", "starter-q2");

            const saved = expectCommitted(
              yield* history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["q2-forecast"],
              }),
            );
            expect(saved.leftOut).toBeUndefined();
            expect(yield* headFiles).toEqual([
              "course/nodes/q2-forecast/material.md",
              "workbooks/q2-forecast.xlsx",
            ]);
            expect(yield* dirtyFiles).toEqual(["workbooks/q1-budget.xlsx"]);
            expect(yield* read("workbooks/q1-budget.xlsx")).toBe("learner-q1-edits");

            // If a chapter writer ends with ONLY another chapter's exercise edited, save is Clean with no warning.
            const clean = yield* history.commitChanges({
              workspaceRoot: courseRoot,
              trigger: "turn",
              chapterSlugs: ["q2-forecast"],
            });
            expect(clean).toEqual({ _tag: "Clean" });
            expect(yield* dirtyFiles).toEqual(["workbooks/q1-budget.xlsx"]);

            // Next normal tutor turn (no chapterSlugs) saves the learner's Q1 workbook edits.
            const normalTurn = yield* history.commitChanges({
              workspaceRoot: courseRoot,
              trigger: "turn",
            });
            expect(normalTurn._tag).toBe("Committed");
            expect(yield* headFiles).toEqual(["workbooks/q1-budget.xlsx"]);
            expect(yield* dirtyFiles).toEqual([]);
          }),
      ),
  );

  it.effect(
    "commitInBackground with writeLessonIds preserves deferred exercises across both commits, and staged Git files still fail cleanly without blocking whenSaved",
    () =>
      makeCourseEnv(
        "heurel-clean-save-bg-",
        "bg-ids-and-staged",
        "Background Save",
        ({ courseRoot, history, write, git, headFiles, dirtyFiles }) =>
          Effect.gen(function* () {
            yield* write(
              "course/tree.json",
              JSON.stringify({
                nodes: [
                  { slug: "vars-ex", kind: "hands-on" },
                  { slug: "fn-ex", kind: "hands-on" },
                ],
              }),
            );
            yield* write(
              "course/nodes/vars-ex/material.md",
              "---\ntitle: Variables\nkind: hands-on\nexercise: exercises/vars.ts\n---\n# Variables\n",
            );
            yield* write("exercises/vars.ts", "export const v = 1;\n");
            yield* history.commitChanges({ workspaceRoot: courseRoot, trigger: "turn" });

            // Learner edits ch1 exercise; ch2 finishes and writeLessonIds updates course/tree.json.
            yield* write("exercises/vars.ts", "export const v = 2;\n");
            yield* write(
              "course/nodes/fn-ex/material.md",
              "---\ntitle: Functions\nkind: hands-on\nexercise: exercises/fn.ts\n---\n# Functions\n",
            );
            yield* write("exercises/fn.ts", "export const f = () => 2;\n");
            yield* history.commitInBackground({
              workspaceRoot: courseRoot,
              trigger: "turn",
              chapterSlugs: ["fn-ex"],
              writeLessonIds: write(
                "course/tree.json",
                JSON.stringify({
                  nodes: [
                    { slug: "vars-ex", id: "lesson-1", kind: "hands-on" },
                    { slug: "fn-ex", id: "lesson-2", kind: "hands-on" },
                  ],
                }),
              ).pipe(Effect.as(true)),
            });
            yield* history.whenSaved(courseRoot);
            // Second commit ("ids") committed only course/tree.json; vars.ts stayed untouched on disk.
            expect(yield* headFiles).toEqual(["course/tree.json"]);
            expect(yield* dirtyFiles).toEqual(["exercises/vars.ts"]);

            // Plan Case #26: learner stages a file -> save fails cleanly without committing, whenSaved resolves.
            yield* git(["add", "exercises/vars.ts"]);
            yield* write("exercises/fn.ts", "export const f = () => 3;\n");
            const stagedOutcome = yield* Effect.result(
              history.commitChanges({
                workspaceRoot: courseRoot,
                trigger: "turn",
                chapterSlugs: ["fn-ex"],
              }),
            );
            expect(stagedOutcome._tag).toBe("Failure");
            if (stagedOutcome._tag === "Failure") {
              expect(stagedOutcome.failure.detail).toContain("staged");
            }
            yield* history.commitInBackground({
              workspaceRoot: courseRoot,
              trigger: "turn",
              chapterSlugs: ["fn-ex"],
            });
            yield* history.whenSaved(courseRoot);
            expect(yield* history.hasPendingSave(courseRoot)).toBe(false);
          }),
      ),
  );

  it.effect(
    "older-course takeover (isTakeOver) omits deferred exercises inside untracked directories from leftOut while keeping unrelated sibling files and collapsed subdirs",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const baseDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "heurel-clean-save-takeover-",
        });
        const layer = LearnGitHistory.layer.pipe(
          Layer.provideMerge(realGitLayer),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
          Layer.provideMerge(platformLayer),
        );
        yield* Effect.gen(function* () {
          const history = yield* LearnGitHistory.LearnGitHistory;
          const gitDriver = yield* GitVcsDriver.GitVcsDriver;
          const makeOlderCourse = (slug: string) =>
            Effect.gen(function* () {
              const root = path.join(baseDir, "projects", slug);
              yield* fileSystem.makeDirectory(root, { recursive: true });
              const git = (args: ReadonlyArray<string>) =>
                gitDriver
                  .execute({
                    operation: "LearnGitHistory.test.takeover",
                    cwd: root,
                    args,
                    env: {
                      GIT_AUTHOR_NAME: "Test",
                      GIT_AUTHOR_EMAIL: "test@local",
                      GIT_COMMITTER_NAME: "Test",
                      GIT_COMMITTER_EMAIL: "test@local",
                    },
                  })
                  .pipe(Effect.orDie);
              const write = (rel: string, content: string) =>
                Effect.gen(function* () {
                  const full = path.join(root, ...rel.split("/"));
                  yield* fileSystem.makeDirectory(path.dirname(full), { recursive: true });
                  yield* fileSystem.writeFileString(full, content);
                }).pipe(Effect.orDie);
              yield* git(["init", "--quiet", "--initial-branch=master"]);
              yield* write("README.md", "# Older course\n");
              yield* git(["add", "README.md"]);
              yield* git(["commit", "--quiet", "--message", "Initial commit"]);
              yield* write(
                "course/tree.json",
                JSON.stringify({
                  version: 1,
                  title: "Older Excel",
                  goal: "Learn Excel",
                  nodes: [
                    { slug: "q1-budget", title: "Q1 Budget", kind: "hands-on", prerequisites: [] },
                    {
                      slug: "ch2-intro",
                      title: "Ch2 Intro",
                      kind: "article",
                      prerequisites: ["q1-budget"],
                    },
                  ],
                }),
              );
              yield* write(
                "course/nodes/q1-budget/material.md",
                [
                  "---",
                  "title: Q1 Budget",
                  "kind: hands-on",
                  "fileCheck:",
                  "  path: workbooks/q1-budget.xlsx",
                  "  assertions:",
                  "    - kind: xlsx-cell",
                  "      cell: C4",
                  "      valueEquals: 100",
                  "---",
                  "# Q1 Budget",
                ].join("\n"),
              );
              yield* write("course/nodes/ch2-intro/material.md", "---\ntitle: Ch2\n---\n# Ch2\n");
              yield* write("workbooks/q1-budget.xlsx", "learner-untracked-q1");
              return { root, write };
            });

          // Case A: untracked workbooks/ holds ONLY the deferred exercise -> leftOut is undefined.
          const pure = yield* makeOlderCourse("older-excel-pure");
          const pureRes = expectCommitted(
            yield* history.commitChanges({
              workspaceRoot: pure.root,
              trigger: "turn",
              chapterSlugs: ["ch2-intro"],
            }),
          );
          expect(pureRes.leftOut).toBeUndefined();

          // Case B: untracked workbooks/ holds the deferred exercise plus a secret file and nested git repo / unrelated dir.
          const mixed = yield* makeOlderCourse("older-excel-mixed");
          yield* mixed.write("workbooks/secret.pem", "not-committed-secret");
          yield* mixed.write("workbooks/tmp/scratch.txt", "temp-scratch");
          const mixedRes = expectCommitted(
            yield* history.commitChanges({
              workspaceRoot: mixed.root,
              trigger: "turn",
              chapterSlugs: ["ch2-intro"],
            }),
          );
          expect(mixedRes.leftOut).toEqual(["workbooks/secret.pem", "workbooks/tmp/"]);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(platformLayer)),
  );
});
