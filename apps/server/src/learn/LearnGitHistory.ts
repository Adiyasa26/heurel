import * as HostProcess from "@heurel/shared/HostProcess";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { normalizeLearnWorkspacePath } from "@heurel/shared/learnCompiler";
import { readLearnTreeText } from "@heurel/shared/learnTree";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import { windowsPowerShellPath } from "@heurel/shared/windowsSystem";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  isLearnPrivateFolder,
  LEARN_COURSE_GITIGNORE,
  LEARN_HISTORY_AUTHOR,
  LEARN_OLDER_COURSE_EXCLUDE,
  type LearnHistoryChange,
  type LearnHistoryKind,
  type LearnHistoryTrigger,
  otherChapterExercisePathKeys,
  parseLearnHistoryStatus,
  planLearnHistoryCommit,
  readLearnHistoryNodes,
  readLearnLessonExercisePaths,
} from "./learnHistoryPlan.ts";
import { hasLikelySecret } from "./learnSecrets.ts";

export class LearnHistoryError extends Schema.TaggedError<LearnHistoryError>()(
  "LearnHistoryError",
  {
    workspaceRoot: Schema.String,
    detail: Schema.String,
    isStopping: Schema.optionalKey(Schema.Literal(true)),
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
/** The paths of a running save. A save that Heurel or Windows cut off leaves this file behind. */
const SAVE_NOTE = "heurel-saving";
/** What a Git killed during `git add` or `git commit` leaves behind, inside `.git`. */
const GIT_SAVE_LOCKS = ["index.lock", "HEAD.lock", `refs/heads/${LEARN_COURSE_BRANCH}.lock`];

/** How long a resume waits before looking for outside changes in the same course again. */
const RESUME_INTERVAL_MS = 60_000;

const GIT_TIMEOUT_MS = 30_000;
/** A Git that is stopped while it writes leaves a lock behind, so only a hung one runs into this. */
const GIT_WRITE_TIMEOUT_MS = 600_000;
const EMPTY_PATH_SET: ReadonlySet<string> = new Set();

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
      /**
       * Slugs written by a staged chapter writer. When set on a turn save, changed files named as
       * exercises (`exercise` or `fileCheck.path`) only by lessons outside this chapter stay out
       * of the commit without warning and remain on disk for the next normal save.
       */
      readonly chapterSlugs?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<LearnHistoryResult, LearnHistoryError>;
    /** Commits in the background and logs failures; a resume is throttled per course. */
    readonly commitInBackground: (input: {
      readonly workspaceRoot: string;
      readonly trigger: LearnHistoryTrigger;
      /** Only for a course that Heurel made. True when the map needs a second commit. */
      readonly writeLessonIds?: Effect.Effect<boolean> | undefined;
      /**
       * Slugs written by a staged chapter writer; passed to `commitChanges` so other chapters'
       * named exercise files stay untouched on disk.
       */
      readonly chapterSlugs?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<void>;
    /**
     * Waits until every accepted save and lesson-ID write for `workspaceRoot` has finished,
     * whether it succeeded or failed, without blocking other courses.
     */
    readonly whenSaved: (workspaceRoot: string) => Effect.Effect<void>;
    /** True while an accepted save or lesson-ID write is still running for `workspaceRoot`. */
    readonly hasPendingSave: (workspaceRoot: string) => Effect.Effect<boolean>;
    /** Synchronous pending-save check for an already-resolved canonical path (per-course isolated). */
    readonly hasPendingSaveSync: (canonicalWorkspaceRoot: string) => boolean;
    /**
     * Waits for accepted saves, including lesson IDs, and refuses new saves during shutdown.
     */
    readonly finishSaves: Effect.Effect<void>;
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

// Single quotes only: Windows argument quoting would escape double quotes for PowerShell's parser.
const LIST_WINDOWS_GIT_SCRIPT =
  "$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Filter 'Name = ''git.exe''' " +
  "| ForEach-Object { $_.CreationDate.ToUniversalTime().ToString('o') + ' ' + $_.CommandLine }";

/** Process start times have whole seconds, and a file system may round its times too. */
const LOCK_TIME_MARGIN_MS = 2_000;

/**
 * When the listed process started, if it could be a Git that holds a course's lock. A line is a
 * start time and a command line. Paths can hold spaces without quotes, so `git` is matched loosely:
 * a wrong match only postpones a save, and a missed Git would lose its lock.
 */
const gitStartTime = (line: string, isWindows: boolean): number | undefined => {
  const [, start = "", command = line] =
    /^\s*(\S+Z|\w{3} +\w{3} +\d+ +[\d:]+ +\d{4})(?: +(.*))?$/.exec(line) ?? [];
  const git = /(?:^|[\\/])git(?:\.exe)?"?(?=\s|$)/i.exec(command);
  // The Windows list holds nothing but Git.
  if (git === null && !isWindows) return undefined;
  if (git !== null) {
    const rest = command.slice(git.index + git[0].length);
    if (/^\s+(?:fsmonitor|credential-cache)--daemon\b/.test(rest)) return undefined;
  }
  const time = Date.parse(isWindows ? start : `${start} UTC`);
  return Number.isNaN(time) ? 0 : time;
};

/** @public */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const processes = yield* ProcessRunner.ProcessRunner;
  const isWindows = yield* HostProcess.isWindows;
  const environment = yield* HostProcess.Environment;
  const savesFinished = yield* Deferred.make<void>();
  let runningSaves = 0;
  let isStopping = false;
  const locks = yield* KeyedLock.make<string>();
  const background = yield* FiberSet.make<void, never>();
  const lastResume = new Map<string, number>();
  const pendingByCourse = new Map<
    string,
    { count: number; readonly done: Deferred.Deferred<void> }
  >();

  const courseSaveKey = (workspaceRoot: string) => {
    const resolved = path.resolve(workspaceRoot);
    return fileSystem.realPath(resolved).pipe(
      Effect.orElseSucceed(() => resolved),
      Effect.map(normalizeProjectPathForComparison),
    );
  };

  const beginCourseSave = Effect.fnUntraced(function* (key: string) {
    const existing = pendingByCourse.get(key);
    if (existing !== undefined) {
      existing.count += 1;
      return;
    }
    const done = yield* Deferred.make<void>();
    pendingByCourse.set(key, { count: 1, done });
  });

  const endCourseSave = (key: string) =>
    Effect.suspend(() => {
      const existing = pendingByCourse.get(key);
      if (existing === undefined) return Effect.void;
      existing.count -= 1;
      if (existing.count > 0) return Effect.void;
      pendingByCourse.delete(key);
      return Deferred.succeed(existing.done, undefined);
    });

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

  const removeSaveNote = (root: string) =>
    fileSystem.remove(path.join(root, ".git", SAVE_NOTE), { force: true });

  const endSave = Effect.suspend(() => {
    runningSaves -= 1;
    return isStopping && runningSaves === 0
      ? Deferred.succeed(savesFinished, undefined)
      : Effect.void;
  });

  // Admit the whole save once. Shutdown can start before Git runs or between its two commits.
  const withSave = <A>(root: string, save: Effect.Effect<A, LearnHistoryError>) =>
    Effect.acquireUseRelease(
      Effect.suspend(() => {
        if (isStopping) {
          return Effect.fail(
            new LearnHistoryError({
              workspaceRoot: root,
              detail: "Heurel is stopping.",
              isStopping: true,
            }),
          );
        }
        runningSaves += 1;
        return Effect.void;
      }),
      () => save,
      () => endSave,
    );

  /** Finishes even when Heurel stops meanwhile: half a save would block every later one. */
  const stageAndCommit = (root: string, paths: ReadonlyArray<string>, message: string) => {
    const pathspec = `${paths.join("\0")}\0`;
    const fromInput = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    return fileSystem.writeFileString(path.join(root, ".git", SAVE_NOTE), pathspec).pipe(
      Effect.mapError((cause) => fail(root, cause.message)),
      Effect.andThen(run(root, "add", ["add", "--all", ...fromInput], pathspec)),
      Effect.andThen(run(root, "commit", ["commit", "--quiet", "--message", message])),
      Effect.tap(() => removeSaveNote(root).pipe(Effect.ignore)),
      // Leave the index as it was so the next attempt is not refused as staged work.
      Effect.tapError(() =>
        run(root, "unstage", ["reset", "--quiet", ...fromInput], pathspec).pipe(
          // With a lock left, every later save would fail too: the note lets the next one clean up.
          Effect.andThen(
            Effect.forEach(GIT_SAVE_LOCKS, (name) =>
              fileSystem.exists(path.join(root, ".git", name)),
            ),
          ),
          Effect.flatMap((found) => (found.includes(true) ? Effect.void : removeSaveNote(root))),
          Effect.ignore,
        ),
      ),
      Effect.asVoid,
      Effect.uninterruptible,
    );
  };

  /** When the oldest running Git started: `Infinity` without one, nothing if that is unknown. */
  const oldestGitStart = processes
    .run(
      isWindows
        ? {
            command: windowsPowerShellPath(environment),
            args: ["-NoProfile", "-NonInteractive", "-Command", LIST_WINDOWS_GIT_SCRIPT],
            timeout: "60 seconds",
          }
        : {
            command: "ps",
            args: ["-A", "-ww", "-o", "lstart=,args="],
            env: { LC_ALL: "C", TZ: "UTC" },
            timeout: "20 seconds",
          },
    )
    .pipe(
      Effect.map((result) => {
        const lines = result.stdout.split(/\r?\n/).filter((line) => line.trim() !== "");
        if (result.code !== 0 || (!isWindows && lines.length === 0)) return undefined;
        return Math.min(...lines.map((line) => gitStartTime(line, isWindows) ?? Infinity));
      }),
      Effect.orElseSucceed(() => undefined),
    );

  const lockTime = (file: string) =>
    fileSystem.stat(file).pipe(
      Effect.map((info) => Option.getOrUndefined(info.mtime)?.getTime()),
      Effect.orElseSucceed(() => undefined),
    );

  /**
   * Undoes a save that was cut off, for example by a forced stop, so the next one can run. The
   * owner of a lock started before the lock was made, so without such a Git the lock has no owner.
   */
  const undoCutOffSave = Effect.fnUntraced(
    function* (root: string) {
      const note = path.join(root, ".git", SAVE_NOTE);
      if (!(yield* fileSystem.exists(note))) return;
      const left: Array<{ readonly file: string; readonly time: number }> = [];
      for (const name of GIT_SAVE_LOCKS) {
        const file = path.join(root, ".git", name);
        const time = yield* lockTime(file);
        if (time !== undefined) left.push({ file, time });
      }
      if (left.length > 0) {
        const start = yield* oldestGitStart;
        if (start === undefined) {
          return yield* fail(
            root,
            "the last save was cut off, and it is unknown whether its Git still runs.",
          );
        }
        if (left.some(({ time }) => start <= time + LOCK_TIME_MARGIN_MS)) {
          return yield* fail(root, "the last save was cut off, and its Git may still be running.");
        }
        for (const { file, time } of left) {
          // Another Git may have released it and a new one taken it since the first look.
          if ((yield* lockTime(file)) === time) yield* fileSystem.remove(file, { force: true });
        }
      }
      // A note without a complete list was cut off before Git staged anything. An empty list would
      // unstage everything, also what the learner staged.
      if (/[^\0]\0$/.test(yield* fileSystem.readFileString(note))) {
        yield* run(root, "unstage", [
          "reset",
          "--quiet",
          `--pathspec-from-file=${note}`,
          "--pathspec-file-nul",
        ]);
      }
      yield* removeSaveNote(root);
      yield* Effect.logWarning("learn cleaned up a course save that was cut off", {
        workspaceRoot: root,
      });
    },
    (effect, root) =>
      effect.pipe(
        Effect.mapError((cause) => fail(root, "detail" in cause ? cause.detail : cause.message)),
      ),
  );

  const initCourse: LearnGitHistory["Service"]["initCourse"] = Effect.fnUntraced(function* (input) {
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

  /**
   * Exercise file paths named strictly by lessons outside `chapterSlugs`. Reads every lesson's
   * `course/nodes/<lesson>/material.md` so only named exercise files (never whole folders) stay out
   * of a staged chapter writer's post-turn commit.
   */
  const deferredChapterExerciseKeys = Effect.fnUntraced(function* (
    root: string,
    chapterSlugs: ReadonlyArray<string> | undefined,
  ) {
    if (chapterSlugs === undefined || chapterSlugs.length === 0) return EMPTY_PATH_SET;
    const nodesDir = path.join(root, "course", "nodes");
    const slugs = yield* fileSystem
      .readDirectory(nodesDir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    const lessons: Array<{ readonly slug: string; readonly exercisePaths: ReadonlyArray<string> }> =
      [];
    for (const slug of slugs) {
      const material = yield* fileSystem
        .readFileString(path.join(nodesDir, slug, "material.md"))
        .pipe(Effect.option);
      if (material._tag === "None") continue;
      const exercisePaths = readLearnLessonExercisePaths(material.value);
      if (exercisePaths.length > 0) lessons.push({ slug, exercisePaths });
    }
    return otherChapterExercisePathKeys({
      lessons,
      chapterSlugs,
      caseInsensitive: isWindows,
    });
  });

  /**
   * For older-course takeover (`isTakeOver`), expands only untracked directory entries returned by
   * `git ls-files --others --directory` that are strict prefixes of a deferred exercise file, so
   * deferred exercises never appear in `leftOut` while unrelated directories stay collapsed.
   */
  const expandTakeOverLeftOut = Effect.fnUntraced(function* (
    root: string,
    untracked: ReadonlyArray<string>,
    deferredExercises: ReadonlySet<string>,
    isDeferredExercise: (file: string) => boolean,
  ) {
    if (deferredExercises.size === 0) return [...untracked];
    const pathKey = (normalized: string) => (isWindows ? normalized.toLowerCase() : normalized);
    const deferredDirPrefixes = new Set<string>();
    for (const key of deferredExercises) {
      const parts = key.split("/");
      for (let i = 1; i < parts.length; i++) {
        deferredDirPrefixes.add(parts.slice(0, i).join("/"));
      }
    }
    const result: string[] = [];
    const pendingDirs: string[] = [];
    for (const entry of untracked) {
      if (!entry.endsWith("/")) {
        if (!isDeferredExercise(entry)) result.push(entry);
        continue;
      }
      const normalized = normalizeLearnWorkspacePath(entry);
      if (normalized === undefined || !deferredDirPrefixes.has(pathKey(normalized))) {
        result.push(entry);
        continue;
      }
      pendingDirs.push(normalized);
    }
    while (pendingDirs.length > 0) {
      const relDir = pendingDirs.shift()!;
      const names = yield* fileSystem
        .readDirectory(path.join(root, ...relDir.split("/")))
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const name of names.toSorted()) {
        const childRel = `${relDir}/${name}`;
        if (isLearnPrivateFolder(childRel)) continue;
        const info = yield* fileSystem
          .stat(path.join(root, ...childRel.split("/")))
          .pipe(Effect.option);
        if (info._tag === "Some" && info.value.type === "Directory") {
          const normalized = normalizeLearnWorkspacePath(childRel);
          if (normalized !== undefined && deferredDirPrefixes.has(pathKey(normalized))) {
            pendingDirs.push(childRel);
          } else {
            result.push(`${childRel}/`);
          }
        } else if (!isDeferredExercise(childRel)) {
          result.push(childRel);
        }
      }
    }
    return result;
  });

  const commit: LearnGitHistory["Service"]["commitChanges"] = Effect.fnUntraced(function* (input) {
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
          ...GIT_SAVE_LOCKS,
        ]) {
          // Only now, because a merge of the learner's must keep its index.
          if (file === GIT_SAVE_LOCKS[0]) yield* undoCutOffSave(root);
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
        const candidateChanges = isTakeOver
          ? status.changes.filter(({ change }) => change === "added")
          : status.changes;
        const deferredExercises =
          input.trigger === "turn"
            ? yield* deferredChapterExerciseKeys(root, input.chapterSlugs)
            : EMPTY_PATH_SET;
        const isDeferredExercise = (file: string) => {
          if (deferredExercises.size === 0) return false;
          const normalized = normalizeLearnWorkspacePath(file);
          if (normalized === undefined) return false;
          return deferredExercises.has(isWindows ? normalized.toLowerCase() : normalized);
        };
        const changes =
          deferredExercises.size === 0
            ? candidateChanges
            : candidateChanges.filter((change) => !isDeferredExercise(change.path));
        // Git reports a repository inside the course as one folder and would save only a link to it.
        const isRepository = (file: string) => file.endsWith("/");
        const paths = planFor(changes)?.paths ?? [];
        const likelySecrets = yield* Effect.filter(paths, (file) => holdsLikelySecret(root, file));
        const skipped = new Set([...paths.filter(isRepository), ...likelySecrets]);
        const plan = planFor(changes.filter((change) => !skipped.has(change.path)));
        // First, because a course with this commit but no marker would look like someone else's.
        if (isTakeOver) yield* markCourse(root);
        if (plan !== null) yield* stageAndCommit(root, plan.paths, plan.message);
        const leftOut = isTakeOver
          ? yield* expandTakeOverLeftOut(
              root,
              yield* untrackedPaths(root),
              deferredExercises,
              isDeferredExercise,
            )
          : [...skipped];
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
    const { workspaceRoot, writeLessonIds } = input;
    const saveKey = yield* courseSaveKey(workspaceRoot);
    const save = Effect.gen(function* () {
      const result = yield* commit(input);
      if (writeLessonIds === undefined || result._tag === "Unmanaged") return;
      if ((yield* repositoryIn(coursesRoot, workspaceRoot)) === undefined) return;
      if (yield* writeLessonIds) yield* commit({ workspaceRoot, trigger: "ids" });
    });
    // Count the save before forking so `whenSaved` / `hasPendingSave` see it immediately.
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        yield* beginCourseSave(saveKey);
        yield* FiberSet.run(
          background,
          withSave(workspaceRoot, save).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("learn course history commit failed", {
                workspaceRoot: input.workspaceRoot,
                trigger: input.trigger,
                cause,
              }),
            ),
            Effect.ensuring(endCourseSave(saveKey)),
          ),
          { startImmediately: true },
        ).pipe(Effect.onError(() => endCourseSave(saveKey)));
      }),
    );
  });

  const withTrackedSave = <A>(workspaceRoot: string, effect: Effect.Effect<A, LearnHistoryError>) =>
    Effect.flatMap(courseSaveKey(workspaceRoot), (saveKey) =>
      Effect.acquireUseRelease(
        beginCourseSave(saveKey),
        () => withSave(workspaceRoot, effect),
        () => endCourseSave(saveKey),
      ),
    );

  const whenSaved: LearnGitHistory["Service"]["whenSaved"] = Effect.fn("LearnGitHistory.whenSaved")(
    function* (workspaceRoot) {
      const key = yield* courseSaveKey(workspaceRoot);
      while (true) {
        const pending = pendingByCourse.get(key);
        if (pending === undefined) return;
        yield* Deferred.await(pending.done);
      }
    },
  );

  const hasPendingSave: LearnGitHistory["Service"]["hasPendingSave"] = Effect.fn(
    "LearnGitHistory.hasPendingSave",
  )(function* (workspaceRoot) {
    const key = yield* courseSaveKey(workspaceRoot);
    return pendingByCourse.has(key);
  });

  const hasPendingSaveSync: LearnGitHistory["Service"]["hasPendingSaveSync"] = (
    canonicalWorkspaceRoot,
  ) => pendingByCourse.has(normalizeProjectPathForComparison(path.resolve(canonicalWorkspaceRoot)));

  return LearnGitHistory.of({
    coursesRoot,
    initCourse: Effect.fn("LearnGitHistory.initCourse")((input) =>
      withTrackedSave(input.workspaceRoot, initCourse(input)),
    ),
    commitChanges: Effect.fn("LearnGitHistory.commitChanges")((input) =>
      withTrackedSave(input.workspaceRoot, commit(input)),
    ),
    commitInBackground,
    whenSaved,
    hasPendingSave,
    hasPendingSaveSync,
    finishSaves: Effect.suspend(() => {
      isStopping = true;
      return runningSaves === 0 ? Effect.void : Deferred.await(savesFinished);
    }),
  });
});

export const layer = Layer.effect(LearnGitHistory, make).pipe(Layer.provide(ProcessRunner.layer));
