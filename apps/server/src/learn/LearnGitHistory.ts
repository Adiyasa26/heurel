import * as KeyedLock from "@heurel/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  LEARN_COURSE_GITIGNORE,
  LEARN_HISTORY_AUTHOR,
  type LearnHistoryKind,
  type LearnHistoryTrigger,
  parseLearnHistoryStatus,
  planLearnHistoryCommit,
  readLearnHistoryNodes,
} from "./learnHistoryPlan.ts";

export class LearnHistoryError extends Schema.TaggedError<LearnHistoryError>()(
  "LearnHistoryError",
  {
    workspaceRoot: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `Learn could not save the course history: ${this.detail}`;
  }
}

export type LearnHistoryResult =
  | { readonly _tag: "Unmanaged" }
  | { readonly _tag: "Clean" }
  | { readonly _tag: "Committed"; readonly kind: LearnHistoryKind; readonly message: string };

export const LEARN_COURSE_BRANCH = "master";

/** How long a resume waits before looking for outside changes in the same course again. */
const RESUME_INTERVAL_MS = 60_000;

/**
 * Git history for Learn-managed course folders (`<baseDir>/learn/<slug>`) only. It never pushes,
 * never stages what is already staged, and never touches a folder it did not create.
 */
export class LearnGitHistory extends Context.Service<
  LearnGitHistory,
  {
    readonly coursesRoot: string;
    /** `git init` on master plus the first commit; the folder must be inside `coursesRoot`. */
    readonly initCourse: (input: {
      readonly workspaceRoot: string;
      readonly title: string;
    }) => Effect.Effect<void, LearnHistoryError>;
    readonly commitChanges: (input: {
      readonly workspaceRoot: string;
      readonly trigger: LearnHistoryTrigger;
    }) => Effect.Effect<LearnHistoryResult, LearnHistoryError>;
    /** Commits in the background and logs failures; a resume is throttled per course. */
    readonly commitInBackground: (input: {
      readonly workspaceRoot: string;
      readonly trigger: LearnHistoryTrigger;
      /** Runs once the course has nothing left to commit. Never for a folder it did not create. */
      readonly afterwards?: Effect.Effect<void> | undefined;
    }) => Effect.Effect<void>;
  }
>()("heurel/learn/LearnGitHistory") {}

const historyEnv = {
  GIT_AUTHOR_NAME: LEARN_HISTORY_AUTHOR.name,
  GIT_AUTHOR_EMAIL: LEARN_HISTORY_AUTHOR.email,
  GIT_COMMITTER_NAME: LEARN_HISTORY_AUTHOR.name,
  GIT_COMMITTER_EMAIL: LEARN_HISTORY_AUTHOR.email,
};

// Literal pathspecs keep a file named `*` from matching others; a signing prompt would hang.
const commitConfig = [
  "--literal-pathspecs",
  "-c",
  "core.safecrlf=false",
  "-c",
  "commit.gpgsign=false",
];

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const locks = yield* KeyedLock.make<string>();
  const background = yield* FiberSet.make<void, never>();
  const lastResume = new Map<string, number>();

  const coursesRoot = path.resolve(config.baseDir, "learn");

  const fail = (workspaceRoot: string, detail: string) =>
    new LearnHistoryError({ workspaceRoot, detail });

  const run = (
    workspaceRoot: string,
    operation: string,
    args: ReadonlyArray<string>,
    stdin?: string,
  ) =>
    git
      .execute({
        operation: `LearnGitHistory.${operation}`,
        cwd: workspaceRoot,
        args: [...commitConfig, ...args],
        env: historyEnv,
        allowNonZeroExit: true,
        timeoutMs: 30_000,
        ...(stdin === undefined ? {} : { stdin }),
      })
      .pipe(
        Effect.mapError((cause) => fail(workspaceRoot, cause.message)),
        Effect.flatMap((result) =>
          result.exitCode === 0
            ? Effect.succeed(result.stdout)
            : Effect.fail(
                fail(
                  workspaceRoot,
                  result.stderr.trim().split("\n").at(-1) || `git ${args[0]} failed`,
                ),
              ),
        ),
      );

  /** The course folder's real path when it is a direct child of `coursesRoot` with its own repo. */
  const managedRoot = Effect.fnUntraced(function* (workspaceRoot: string) {
    const real = yield* fileSystem.realPath(path.resolve(workspaceRoot)).pipe(Effect.option);
    const realRoot = yield* fileSystem.realPath(coursesRoot).pipe(Effect.option);
    if (real._tag === "None" || realRoot._tag === "None") return undefined;
    const relative = path.relative(realRoot.value, real.value);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
    if (relative.split(/[\\/]/).length !== 1) return undefined;
    // A `.git` file would point Git at another repository.
    const gitDir = yield* fileSystem.stat(path.join(real.value, ".git")).pipe(Effect.option);
    if (gitDir._tag === "None" || gitDir.value.type !== "Directory") return undefined;
    const gitRoot = path.join(real.value, ".git");
    const actualGitRoot = yield* fileSystem.realPath(gitRoot).pipe(Effect.option);
    if (actualGitRoot._tag === "None" || path.relative(gitRoot, actualGitRoot.value) !== "")
      return undefined;
    if (
      !(yield* fileSystem
        .exists(path.join(gitRoot, "heurel-course"))
        .pipe(Effect.orElseSucceed(() => false)))
    )
      return undefined;
    return real.value;
  });

  const stageAndCommit = Effect.fnUntraced(function* (
    root: string,
    paths: ReadonlyArray<string>,
    message: string,
  ) {
    yield* run(
      root,
      "add",
      ["add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"],
      `${paths.join("\0")}\0`,
    );
    yield* run(root, "commit", ["commit", "--quiet", "--message", message]).pipe(
      // Leave the index as it was so the next attempt is not refused as staged work.
      Effect.tapError(() =>
        run(
          root,
          "unstage",
          ["reset", "--quiet", "--pathspec-from-file=-", "--pathspec-file-nul"],
          `${paths.join("\0")}\0`,
        ).pipe(Effect.ignore),
      ),
    );
  });

  const initCourse: LearnGitHistory["Service"]["initCourse"] = Effect.fn(
    "LearnGitHistory.initCourse",
  )(function* (input) {
    const root = path.resolve(input.workspaceRoot);
    const relative = path.relative(coursesRoot, root);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      return yield* fail(root, "the folder is not a Learn course folder.");
    }
    yield* run(root, "init", ["init", "--quiet", `--initial-branch=${LEARN_COURSE_BRANCH}`]);
    yield* fileSystem
      .writeFileString(path.join(root, ".gitignore"), LEARN_COURSE_GITIGNORE)
      .pipe(Effect.mapError((cause) => fail(root, cause.message)));
    yield* fileSystem
      .writeFileString(path.join(root, ".git", "heurel-course"), "1\n")
      .pipe(Effect.mapError((cause) => fail(root, cause.message)));
    yield* stageAndCommit(root, [".gitignore"], `learn(init): ${input.title.trim() || "course"}`);
  });

  const commitChanges: LearnGitHistory["Service"]["commitChanges"] = Effect.fn(
    "LearnGitHistory.commitChanges",
  )(function* (input) {
    const root = yield* managedRoot(input.workspaceRoot);
    if (root === undefined) return { _tag: "Unmanaged" } as const;
    return yield* locks.withLock(
      root,
      Effect.gen(function* () {
        const branch = (yield* run(root, "branch", ["branch", "--show-current"])).trim();
        if (branch !== LEARN_COURSE_BRANCH)
          return yield* fail(root, "Course history requires master.");
        for (const file of [
          "MERGE_HEAD",
          "REBASE_HEAD",
          "rebase-merge",
          "rebase-apply",
          "CHERRY_PICK_HEAD",
          "REVERT_HEAD",
          "sequencer",
        ]) {
          if (
            yield* fileSystem
              .exists(path.join(root, ".git", file))
              .pipe(Effect.mapError((cause) => fail(root, cause.message)))
          )
            return yield* fail(root, "A Git operation is in progress.");
        }
        const status = parseLearnHistoryStatus(
          yield* run(root, "status", [
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--no-renames",
          ]),
        );
        if (status.staged.length > 0) {
          return yield* fail(
            root,
            `${status.staged.length} staged change(s) are waiting in the index; Learn leaves them for you to commit.`,
          );
        }
        const treeJson = yield* fileSystem
          .readFileString(path.join(root, "course", "tree.json"))
          .pipe(Effect.option);
        const plan = planLearnHistoryCommit({
          trigger: input.trigger,
          changes: status.changes,
          nodes: readLearnHistoryNodes(treeJson._tag === "Some" ? treeJson.value : undefined),
        });
        if (plan === null) return { _tag: "Clean" } as const;
        yield* stageAndCommit(root, plan.paths, plan.message);
        return { _tag: "Committed", kind: plan.kind, message: plan.message } as const;
      }),
    );
  });

  const commitInBackground: LearnGitHistory["Service"]["commitInBackground"] = Effect.fn(
    "LearnGitHistory.commitInBackground",
  )(function* (input) {
    if (input.trigger === "resume") {
      const key = path.resolve(input.workspaceRoot);
      const now = yield* Clock.currentTimeMillis;
      const last = lastResume.get(key);
      if (last !== undefined && now - last < RESUME_INTERVAL_MS) return;
      lastResume.set(key, now);
    }
    yield* FiberSet.run(
      background,
      commitChanges(input).pipe(
        Effect.tap((result) =>
          result._tag === "Unmanaged" ? Effect.void : (input.afterwards ?? Effect.void),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("learn course history commit failed", {
            workspaceRoot: input.workspaceRoot,
            trigger: input.trigger,
            cause,
          }),
        ),
        Effect.asVoid,
      ),
    );
  });

  return LearnGitHistory.of({ coursesRoot, initCourse, commitChanges, commitInBackground });
});

export const layer = Layer.effect(LearnGitHistory, make);
