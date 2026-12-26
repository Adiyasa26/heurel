import { LearnCourseUid } from "@heurel/contracts/learn";
import { isWindowsRenameLock } from "@heurel/shared/atomicWrite";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import {
  fingerprintResults,
  FULL_HISTORY,
  type LearnProgressHead,
  readHead,
  readView,
  requireIntegrity,
} from "./learnProgressRows.ts";
import {
  LEARN_PROGRESS_VERSION,
  type LearnProgressError,
  withProgressFile,
} from "./LearnProgressStore.ts";

const KEPT_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1_000;

export class LearnSafetyCopyError extends Schema.TaggedError<LearnSafetyCopyError>()(
  "LearnSafetyCopyError",
  {
    step: Schema.Literals(["folder", "check", "store"]),
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Could not make a safety copy at ${this.path} (${this.step}).`;
  }
}

/** Why a copy is never deleted automatically. */
export type LearnKeepReason = "update" | "delete" | "question";

export interface LearnCourseFile {
  readonly file: string;
  readonly workspaceRoot: string;
}

export interface LearnSafetyCopy {
  readonly file: string;
  readonly head: LearnProgressHead;
}

interface CopyName {
  readonly name: string;
  /** Undefined for kept copies, which are never pruned. */
  readonly day: string | undefined;
  readonly rev: number;
}

const COPY_NAME_PATTERN =
  /^(?:day-(\d{8})|keep-(?:update|delete|question)-\d{17}-[0-9a-f]{8})-r(\d+)\.sqlite$/;
const FOLDER_KEY_PATTERN = /^[0-9a-f]{32}$/;

/** Names carry `rev` so callers can find the newest copy without opening SQLite files. */
const parseCopyName = (name: string): CopyName | undefined => {
  const match = COPY_NAME_PATTERN.exec(name);
  if (match === null) return undefined;
  const [, day, rev] = match;
  return { name, day, rev: Number(rev) };
};

const formatStamp = (now: DateTime.Utc) =>
  DateTime.formatIso(now).replaceAll(/\D/g, "").slice(0, 17);

const dayCopyName = (stamp: string, rev: number) => `day-${stamp.slice(0, 8)}-r${rev}.sqlite`;

/**
 * Stores safety copies outside each course folder in
 * `<baseDir>/learn-backups/<course UID>/<folder hash>/`.
 */
export class LearnSafetyCopies extends Context.Service<
  LearnSafetyCopies,
  {
    /** Replaces today's copy, or writes a kept copy when `keep` is set. Fails on damaged files. */
    readonly copyNow: (
      course: LearnCourseFile,
      keep?: LearnKeepReason,
    ) => Effect.Effect<void, LearnProgressError | LearnSafetyCopyError>;
    /** Queues one background copy per file; saves arriving during a copy share the next one. */
    readonly copyInBackground: (course: LearnCourseFile) => Effect.Effect<void>;
    /** Remembers damage that is not in the part of the file that everybody reads first. */
    readonly reportDamage: (file: string) => Effect.Effect<void>;
    /** Whether a copy or a reader found damage in this course file, and it is still there. */
    readonly hasDamage: (file: string) => Effect.Effect<boolean, LearnProgressError>;
    /** Tells apart the results in a copy or a course file. Undefined when it cannot be read. */
    readonly fingerprint: (file: string) => Effect.Effect<string | undefined>;
    /** Protects copies from daily pruning, because the learner was asked about them. */
    readonly keep: <Copy extends LearnSafetyCopy>(
      copies: ReadonlyArray<Copy>,
    ) => Effect.Effect<ReadonlyArray<Copy>, LearnSafetyCopyError>;
    /** Highest `rev` among copies for this course at this folder path. */
    readonly newestRev: (input: {
      readonly uid: string;
      readonly workspaceRoot: string;
    }) => Effect.Effect<number | undefined, LearnSafetyCopyError>;
    /** Lists copies filtered by `uid`, `workspaceRoot`, or both, skipping unreadable files. */
    readonly list: (input: {
      readonly uid?: string | undefined;
      readonly workspaceRoot?: string | undefined;
    }) => Effect.Effect<ReadonlyArray<LearnSafetyCopy>, LearnSafetyCopyError>;
  }
>()("heurel/learn/LearnSafetyCopies") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const locks = yield* KeyedLock.make<string>();
  const backgroundCopies = yield* FiberSet.make<void, never>();
  const queuedFiles = new Set<string>();
  const damagedFiles = new Set<string>();

  const backupsDir = path.join(config.baseDir, "learn-backups");
  const stagingDir = path.join(backupsDir, ".unfinished");

  const toCopyError = (step: LearnSafetyCopyError["step"], target: string) => (cause: unknown) =>
    new LearnSafetyCopyError({ step, path: target, cause });

  const folderKey = (workspaceRoot: string) =>
    digest
      .digest(
        Digest.sha256,
        new TextEncoder().encode(normalizeProjectPathForComparison(workspaceRoot)),
      )
      .pipe(
        Effect.map((hash) => Hex.encode(hash).slice(0, 32)),
        Effect.orDie,
      );

  /** The random part keeps a copy from the same moment from being overwritten. */
  const keptCopyName = (reason: LearnKeepReason, stamp: string, rev: number) =>
    Effect.map(
      Effect.orDie(random.uuidV4()),
      (id) => `keep-${reason}-${stamp}-${id.slice(0, 8)}-r${rev}.sqlite`,
    );

  /** Renames a daily copy to a kept one with the day it was made on. */
  const keepDailyCopy = Effect.fnUntraced(function* (
    copyDir: string,
    { day, name, rev }: CopyName,
    stamp: string,
  ) {
    const keptName = yield* keptCopyName("question", `${day}${stamp.slice(8)}`, rev);
    const keptFile = path.join(copyDir, keptName);
    yield* renameFile(path.join(copyDir, name), keptFile);
    return keptFile;
  });

  /** Nothing in a missing folder, and nothing of ours in a file with the name of one. */
  const readDirectoryNames = (directory: string) =>
    fileSystem.readDirectory(directory).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound" || cause.reason._tag === "BadResource"
            ? Effect.succeed<ReadonlyArray<string>>([])
            : Effect.fail(toCopyError("folder", directory)(cause)),
      }),
    );

  const listCopyNames = (directory: string) =>
    Effect.map(readDirectoryNames(directory), (names) =>
      names
        .flatMap((name) => parseCopyName(name) ?? [])
        .toSorted((a, b) => b.rev - a.rev || b.name.localeCompare(a.name)),
    );

  const ensureDirectory = (directory: string) =>
    fileSystem
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.mapError(toCopyError("folder", directory)));

  const renameFile = (from: string, to: string) =>
    fileSystem.rename(from, to).pipe(
      Effect.retry({
        while: isWindowsRenameLock,
        times: 20,
        schedule: Schedule.spaced("100 millis"),
      }),
      Effect.mapError(toCopyError("store", to)),
    );

  // Untraced internal helpers covered by the enclosing `makeCopy` span.
  /** Removes staging files left by a stopped server; an active copy is never a day old. */
  const removeStaleStagedFiles = Effect.fnUntraced(function* (nowMs: number) {
    for (const name of yield* readDirectoryNames(stagingDir)) {
      const target = path.join(stagingDir, name);
      const info = yield* fileSystem.stat(target).pipe(Effect.option);
      const changedAt = Option.getOrUndefined(Option.flatMap(info, (found) => found.mtime));
      if (changedAt !== undefined && nowMs - changedAt.getTime() > DAY_MS) {
        yield* fileSystem.remove(target, { recursive: true }).pipe(Effect.ignore);
      }
    }
  });

  const pruneDailyCopies = Effect.fnUntraced(function* (directory: string) {
    const keptDays = new Set<string>();
    for (const { day, name } of yield* listCopyNames(directory)) {
      if (day === undefined) continue;
      if (!keptDays.has(day) && keptDays.size < KEPT_DAYS) keptDays.add(day);
      else {
        yield* fileSystem
          .remove(path.join(directory, name))
          .pipe(
            Effect.ignore({ log: "Warn", message: "An old safety copy could not be removed." }),
          );
      }
    }
  });

  /** Fails on damage in any row, not only in what SQLite itself checks. */
  const verify = (file: string) =>
    withProgressFile(file, "rw", (db) => {
      requireIntegrity(db);
      const head = readHead(db);
      if (head.version === LEARN_PROGRESS_VERSION) readView(db, { history: FULL_HISTORY });
      return head;
    });

  const snapshotAndVerify = Effect.fnUntraced(function* (sourceFile: string, stagedDir: string) {
    // A failed attempt can leave half a file, which SQLite would not write to again.
    let attempt = 0;
    // VACUUM INTO reads every row and rebuilds indexes, catching damage ordinary reads miss.
    const stagedFile = yield* withProgressFile(sourceFile, "rw", (db) => {
      const target = path.join(stagedDir, `${++attempt}.sqlite`);
      db.prepare("VACUUM INTO ?").run(target);
      return target;
    });
    const toCheckError = toCopyError("check", stagedFile);
    const head = yield* verify(stagedFile).pipe(
      Effect.catch((error) =>
        // Either the copy went wrong, or the course file is as damaged as its copy.
        error._tag === "LearnProgressDamagedError"
          ? Effect.andThen(verify(sourceFile), Effect.fail(toCheckError(error)))
          : Effect.fail(toCheckError(error)),
      ),
    );
    yield* Effect.scoped(
      Effect.flatMap(fileSystem.open(stagedFile, { flag: "r+" }), (file) => file.sync),
    ).pipe(Effect.mapError(toCopyError("store", stagedFile)));
    return { ...head, stagedFile };
  });

  const hasSameContent = (a: string, b: string) =>
    Effect.all([fileSystem.readFile(a), fileSystem.readFile(b)]).pipe(
      Effect.map(([left, right]) => Buffer.compare(left, right) === 0),
      Effect.mapError(toCopyError("check", a)),
    );

  /**
   * After an older course folder was put back, protects the copies of the results it replaced from
   * daily pruning. Returns false when another app already saved and copied a newer `rev` instead.
   */
  const keepReplacedCopies = Effect.fnUntraced(function* (input: {
    readonly sourceFile: string;
    readonly stagedFile: string;
    readonly copyDir: string;
    readonly rev: number;
    readonly stamp: string;
  }) {
    const { copyDir, rev, sourceFile, stagedFile, stamp } = input;
    const dailyCopies = (yield* listCopyNames(copyDir)).filter((copy) => copy.day !== undefined);
    const newer = dailyCopies.filter((copy) => copy.rev > rev);
    if (newer.length > 0) {
      const latest = yield* withProgressFile(sourceFile, "rw", readHead);
      if (latest.rev >= newer[0]!.rev) return false;
    }
    const otherSaves = yield* Effect.filter(
      dailyCopies.filter((copy) => copy.rev === rev),
      (copy) =>
        Effect.map(hasSameContent(path.join(copyDir, copy.name), stagedFile), (same) => !same),
    );
    for (const copy of [...newer, ...otherSaves]) yield* keepDailyCopy(copyDir, copy, stamp);
    return true;
  });

  const makeCopy = Effect.fn("LearnSafetyCopies.makeCopy")(function* (
    course: LearnCourseFile,
    keep: LearnKeepReason | undefined,
  ) {
    const now = yield* DateTime.now;
    const stamp = formatStamp(now);
    yield* ensureDirectory(stagingDir);
    yield* removeStaleStagedFiles(now.epochMilliseconds);
    const stagedDir = yield* fileSystem
      .makeTempDirectory({ directory: stagingDir })
      .pipe(Effect.mapError(toCopyError("folder", stagingDir)));
    yield* Effect.gen(function* () {
      const { rev, stagedFile, uid } = yield* snapshotAndVerify(course.file, stagedDir);
      const copyDir = path.join(backupsDir, uid, yield* folderKey(course.workspaceRoot));
      yield* ensureDirectory(copyDir);
      if (keep !== undefined) {
        yield* renameFile(stagedFile, path.join(copyDir, yield* keptCopyName(keep, stamp, rev)));
        return;
      }
      const sourceFile = course.file;
      if (!(yield* keepReplacedCopies({ sourceFile, stagedFile, copyDir, rev, stamp }))) return;
      yield* renameFile(stagedFile, path.join(copyDir, dayCopyName(stamp, rev)));
      yield* pruneDailyCopies(copyDir);
    }).pipe(
      Effect.ensuring(
        fileSystem.remove(stagedDir, { recursive: true, force: true }).pipe(Effect.ignore),
      ),
    );
  });

  const copyNow: LearnSafetyCopies["Service"]["copyNow"] = (course, keep) =>
    locks.withLock(course.file, makeCopy(course, keep));

  const copyInBackground: LearnSafetyCopies["Service"]["copyInBackground"] = Effect.fn(
    "LearnSafetyCopies.copyInBackground",
  )(function* (course) {
    if (queuedFiles.has(course.file)) return;
    queuedFiles.add(course.file);
    yield* FiberSet.run(
      backgroundCopies,
      locks
        .withLock(
          course.file,
          Effect.suspend(() => {
            queuedFiles.delete(course.file);
            return makeCopy(course, undefined);
          }),
        )
        .pipe(
          Effect.andThen(Effect.sync(() => damagedFiles.delete(course.file))),
          Effect.tapErrorTag("LearnProgressDamagedError", () =>
            Effect.sync(() => damagedFiles.add(course.file)),
          ),
          // The save itself already committed; the next save or open will retry the copy.
          Effect.catchCause((cause) =>
            Effect.logWarning("learn safety copy failed", { path: course.file, cause }),
          ),
        ),
    );
  });

  const reportDamage: LearnSafetyCopies["Service"]["reportDamage"] = (file) =>
    Effect.sync(() => void damagedFiles.add(file));

  const hasDamage: LearnSafetyCopies["Service"]["hasDamage"] = Effect.fn(
    "LearnSafetyCopies.hasDamage",
  )(function* (file) {
    if (!damagedFiles.has(file)) return false;
    const damaged = yield* verify(file).pipe(
      Effect.as(false),
      Effect.catchTags({ LearnProgressDamagedError: () => Effect.succeed(true) }),
    );
    if (!damaged) damagedFiles.delete(file);
    return damaged;
  });

  const fingerprint: LearnSafetyCopies["Service"]["fingerprint"] = Effect.fn(
    "LearnSafetyCopies.fingerprint",
  )(function* (file) {
    return yield* withProgressFile(file, "rw", fingerprintResults).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Learn results cannot be read.", { path: file, cause }),
      ),
      Effect.orElseSucceed(() => undefined),
    );
  });

  const keep: LearnSafetyCopies["Service"]["keep"] = Effect.fn("LearnSafetyCopies.keep")(function* <
    Copy extends LearnSafetyCopy,
  >(copies: ReadonlyArray<Copy>) {
    const stamp = formatStamp(yield* DateTime.now);
    return yield* Effect.forEach(
      copies,
      Effect.fnUntraced(function* (kept) {
        const copy = parseCopyName(path.basename(kept.file));
        if (copy?.day === undefined) return kept;
        return { ...kept, file: yield* keepDailyCopy(path.dirname(kept.file), copy, stamp) };
      }),
    );
  });

  const newestRev: LearnSafetyCopies["Service"]["newestRev"] = Effect.fn(
    "LearnSafetyCopies.newestRev",
  )(function* ({ uid, workspaceRoot }) {
    const copies = yield* listCopyNames(
      path.join(backupsDir, uid, yield* folderKey(workspaceRoot)),
    );
    return copies[0]?.rev;
  });

  const list: LearnSafetyCopies["Service"]["list"] = Effect.fn("LearnSafetyCopies.list")(
    function* ({ uid, workspaceRoot }) {
      const courseUids =
        uid === undefined
          ? (yield* readDirectoryNames(backupsDir)).filter(Schema.is(LearnCourseUid))
          : [uid];
      const folderHash = workspaceRoot === undefined ? undefined : yield* folderKey(workspaceRoot);
      const copyDirs = yield* Effect.forEach(courseUids, (courseUid) =>
        folderHash === undefined
          ? Effect.map(readDirectoryNames(path.join(backupsDir, courseUid)), (hashes) =>
              hashes
                .filter((hash) => FOLDER_KEY_PATTERN.test(hash))
                .map((hash) => path.join(backupsDir, courseUid, hash)),
            )
          : Effect.succeed([path.join(backupsDir, courseUid, folderHash)]),
      );
      const copyFiles = yield* Effect.forEach(copyDirs.flat(), (directory) =>
        Effect.map(listCopyNames(directory), (names) =>
          names.map((copy) => path.join(directory, copy.name)),
        ),
      );
      const results = yield* Effect.forEach(
        copyFiles.flat(),
        (file) =>
          withProgressFile(file, "rw", (db): LearnSafetyCopy => ({
            file,
            head: readHead(db),
          })).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("A safety copy cannot be read.", { path: file, cause }),
            ),
            Effect.option,
          ),
        { concurrency: 4 },
      );
      return results.flatMap(Option.toArray);
    },
  );

  return LearnSafetyCopies.of({
    copyNow,
    copyInBackground,
    reportDamage,
    hasDamage,
    fingerprint,
    keep,
    newestRev,
    list,
  });
});

export const layer = Layer.effect(LearnSafetyCopies, make);
