import * as KeyedLock from "@heurel/shared/KeyedLock";
import { readLearnTreeText } from "@heurel/shared/learnTree";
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
  isLearnPrivateFolder,
  LEARN_COURSE_GITIGNORE,
  LEARN_HISTORY_AUTHOR,
  LEARN_OLDER_COURSE_EXCLUDE,
  type LearnHistoryChange,
  type LearnHistoryKind,
  type LearnHistoryTrigger,
  parseLearnHistoryStatus,
  planLearnHistoryCommit,
  readLearnHistoryNodes,
} from "./learnHistoryPlan.ts";
import { hasLikelySecret } from "./learnSecrets.ts";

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
  | { readonly _tag: "Clean"; readonly leftOut?: ReadonlyArray<string> }
  | {
      readonly _tag: "Committed";
      readonly kind: LearnHistoryKind;
      readonly message: string;
      /** What stays out of the history, when there is anything. */
      readonly leftOut?: ReadonlyArray<string>;
    };

const LEARN_COURSE_BRANCH = "master";
const COURSE_MARKER = "heurel-course";

/** How long a resume waits before looking for outside changes in the same course again. */
const RESUME_INTERVAL_MS = 60_000;

const GIT_TIMEOUT_MS = 30_000;
/** A Git that is stopped while it writes leaves a lock behind, so only a hung one runs into this. */
const GIT_WRITE_TIMEOUT_MS = 600_000;

/**
 * Git history for Learn-managed course folders only: `<baseDir>/learn/<slug>`, and older courses in
 * `<baseDir>/projects/<slug>`, which it takes over as long as nobody else keeps their history. It
 * never pushes, never stages what is already staged, and never touches any other folder.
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
      /** Runs once the course has nothing left to commit. Only for a course that Heurel made. */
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
  const olderCoursesRoot = path.resolve(config.baseDir, "projects");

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
        timeoutMs:
          operation === "add" || operation === "commit" ? GIT_WRITE_TIMEOUT_MS : GIT_TIMEOUT_MS,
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

  /** The folder's real path when it is a direct child of `parent` with its own repo. */
  const repositoryIn = Effect.fnUntraced(function* (parent: string, workspaceRoot: string) {
    const real = yield* fileSystem.realPath(path.resolve(workspaceRoot)).pipe(Effect.option);
    const realRoot = yield* fileSystem.realPath(parent).pipe(Effect.option);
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
    return real.value;
  });

  /** An older course with only the commit that came with its folder; checkpoints do not count. */
  const canTakeOver = Effect.fnUntraced(function* (root: string) {
    const map = yield* fileSystem
      .readFileString(path.join(root, "course", "tree.json"))
      .pipe(Effect.option);
    if (map._tag === "None" || "problem" in readLearnTreeText(map.value)) return false;
    if ((yield* run(root, "remote", ["remote"])).trim() !== "") return false;
    const commits = yield* run(root, "log", ["log", "--format=%s", "HEAD", "--branches"]);
    return commits.trim() === "Initial commit";
  });

  const managedCourse = Effect.fnUntraced(function* (workspaceRoot: string) {
    const newer = yield* repositoryIn(coursesRoot, workspaceRoot);
    const root = newer ?? (yield* repositoryIn(olderCoursesRoot, workspaceRoot));
    if (root === undefined) return undefined;
    const isMarked = yield* fileSystem
      .exists(path.join(root, ".git", COURSE_MARKER))
      .pipe(Effect.orElseSucceed(() => false));
    if (isMarked) return { root, isTakeOver: false };
    if (newer !== undefined || !(yield* canTakeOver(root))) return undefined;
    return { root, isTakeOver: true };
  });

  const markCourse = (root: string) =>
    fileSystem
      .writeFileString(path.join(root, ".git", COURSE_MARKER), "1\n")
      .pipe(Effect.mapError((cause) => fail(root, cause.message)));

  /** The ignore rules of a new course, kept inside `.git` so the older course's files stay as is. */
  const excludeInOlderCourse = Effect.fnUntraced(
    function* (root: string) {
      const file = path.join(root, ".git", "info", "exclude");
      const before = yield* fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
      if (before.includes(LEARN_OLDER_COURSE_EXCLUDE)) return;
      yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
      const separator = before === "" || before.endsWith("\n") ? "" : "\n";
      yield* fileSystem.writeFileString(file, `${before}${separator}${LEARN_OLDER_COURSE_EXCLUDE}`);
    },
    (effect, root) => effect.pipe(Effect.mapError((cause) => fail(root, cause.message))),
  );

  const holdsLikelySecret = (root: string, file: string) =>
    fileSystem.readFile(path.join(root, file)).pipe(
      Effect.map(hasLikelySecret),
      // A deleted file or a link to a folder has no contents to commit.
      Effect.orElseSucceed(() => false),
    );

  /** Everything on disk that is not in Git, except the learner's private folder. */
  const untrackedPaths = (root: string) =>
    run(root, "untracked", ["ls-files", "--others", "--directory", "-z"]).pipe(
      Effect.map((stdout) =>
        stdout.split("\0").filter((file) => file !== "" && !isLearnPrivateFolder(file)),
      ),
    );

  /** Finishes even when Heurel stops meanwhile: half a save would block every later one. */
  const stageAndCommit = (root: string, paths: ReadonlyArray<string>, message: string) => {
    const pathspec = `${paths.join("\0")}\0`;
    const fromInput = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    return run(root, "add", ["add", "--all", ...fromInput], pathspec).pipe(
      Effect.andThen(run(root, "commit", ["commit", "--quiet", "--message", message])),
      // Leave the index as it was so the next attempt is not refused as staged work.
      Effect.tapError(() =>
        run(root, "unstage", ["reset", "--quiet", ...fromInput], pathspec).pipe(Effect.ignore),
      ),
      Effect.asVoid,
      Effect.uninterruptible,
    );
  };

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
    yield* markCourse(root);
    yield* stageAndCommit(root, [".gitignore"], `learn(init): ${input.title.trim() || "course"}`);
  });

  const commitChanges: LearnGitHistory["Service"]["commitChanges"] = Effect.fn(
    "LearnGitHistory.commitChanges",
  )(function* (input) {
    const course = yield* managedCourse(input.workspaceRoot);
    if (course === undefined) return { _tag: "Unmanaged" } as const;
    const { root, isTakeOver } = course;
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
          "index.lock",
        ]) {
          if (
            yield* fileSystem
              .exists(path.join(root, ".git", file))
              .pipe(Effect.mapError((cause) => fail(root, cause.message)))
          )
            return yield* fail(root, "A Git operation is in progress.");
        }
        if (isTakeOver) yield* excludeInOlderCourse(root);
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
        const nodes = readLearnHistoryNodes(treeJson._tag === "Some" ? treeJson.value : undefined);
        const planFor = (changes: ReadonlyArray<LearnHistoryChange>) =>
          planLearnHistoryCommit({ trigger: input.trigger, changes, nodes });
        // An edit to a file that the older course already had in Git is not part of taking it over.
        const changes = isTakeOver
          ? status.changes.filter(({ change }) => change === "added")
          : status.changes;
        // Git reports a repository inside the course as one folder and would save only a link to it.
        const isRepository = (file: string) => file.endsWith("/");
        const paths = planFor(changes)?.paths ?? [];
        const likelySecrets = yield* Effect.filter(paths, (file) => holdsLikelySecret(root, file));
        const skipped = new Set([...paths.filter(isRepository), ...likelySecrets]);
        const plan = planFor(changes.filter((change) => !skipped.has(change.path)));
        // First, because a course with this commit but no marker would look like someone else's.
        if (isTakeOver) yield* markCourse(root);
        if (plan !== null) yield* stageAndCommit(root, plan.paths, plan.message);
        const leftOut = isTakeOver ? yield* untrackedPaths(root) : [...skipped];
        if (leftOut.length > 0) {
          yield* Effect.logWarning("learn left files out of the course history", {
            workspaceRoot: root,
            leftOut,
            likelySecrets,
          });
        }
        const named = leftOut.length === 0 ? {} : { leftOut };
        if (plan === null) return { _tag: "Clean", ...named } as const;
        return { _tag: "Committed", kind: plan.kind, message: plan.message, ...named } as const;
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
          Effect.gen(function* () {
            if (input.afterwards === undefined || result._tag === "Unmanaged") return;
            if ((yield* repositoryIn(coursesRoot, input.workspaceRoot)) === undefined) return;
            yield* input.afterwards;
          }),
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
