import { LearnCourseUid } from "@heurel/contracts";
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
import { type LearnProgressHead, readHead } from "./learnProgressRows.ts";
import { type LearnProgressError, withProgressFile } from "./LearnProgressStore.ts";

/** Days with changes that keep their copy. */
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
  /** The course folder's real path. */
  readonly workspaceRoot: string;
}

export interface LearnSafetyCopy {
  readonly file: string;
  readonly head: LearnProgressHead;
}

interface CopyName {
  readonly name: string;
  /** Undefined for a copy that is kept for ever. */
  readonly day: string | undefined;
  readonly rev: number;
}

/** The names carry `rev`, so the newest copy is found without opening any. */
const parseCopyName = (name: string): CopyName | undefined => {
  const match = /^(?:day-(\d{8})|keep-(?:update|delete|question)-\d{17})-r(\d+)\.sqlite$/.exec(
    name,
  );
  return match === null ? undefined : { name, day: match[1], rev: Number(match[2]) };
};

/**
 * Copies of each course's progress outside its folder, in
 * `<baseDir>/learn-backups/<course UID>/<key of the folder path>/`.
 */
export class LearnSafetyCopies extends Context.Service<
  LearnSafetyCopies,
  {
    /** Replaces today's copy, or with `keep` makes one that stays. Fails if the file is damaged. */
    readonly copyNow: (
      course: LearnCourseFile,
      keep?: LearnKeepReason,
    ) => Effect.Effect<void, LearnProgressError | LearnSafetyCopyError>;
    /** After a save. Saves made while a copy runs share the next one. */
    readonly copyInBackground: (course: LearnCourseFile) => Effect.Effect<void>;
    /** The highest `rev` among the copies of this course at this path. */
    readonly newestRev: (input: {
      readonly uid: string;
      readonly workspaceRoot: string;
    }) => Effect.Effect<number | undefined, LearnSafetyCopyError>;
    /** Copies of one course, of whatever was at one path, or of both. Skips unreadable ones. */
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
  const background = yield* FiberSet.make<void, never>();
  const waiting = new Set<string>();

  const root = path.join(config.baseDir, "learn-backups");
  const unfinished = path.join(root, ".unfinished");

  const fail = (step: LearnSafetyCopyError["step"], target: string) => (cause: unknown) =>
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

  const readNames = (directory: string) =>
    fileSystem.readDirectory(directory).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeed<ReadonlyArray<string>>([])
            : Effect.fail(fail("folder", directory)(cause)),
      }),
    );
  const readCopies = (directory: string) =>
    Effect.map(readNames(directory), (names) =>
      names.flatMap((name) => parseCopyName(name) ?? []).toSorted((a, b) => b.rev - a.rev),
    );

  const makeFolder = (directory: string) =>
    fileSystem
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.mapError(fail("folder", directory)));

  const rename = (from: string, to: string) =>
    fileSystem.rename(from, to).pipe(
      Effect.retry({
        while: isWindowsRenameLock,
        times: 20,
        schedule: Schedule.spaced("100 millis"),
      }),
      Effect.mapError(fail("store", to)),
    );

  /** A copy that a stopped server left behind; a running one is never a day old. */
  const removeLeftovers = Effect.fnUntraced(function* (now: number) {
    for (const name of yield* readNames(unfinished)) {
      const target = path.join(unfinished, name);
      const info = yield* fileSystem.stat(target).pipe(Effect.option);
      const changedAt = Option.getOrUndefined(Option.flatMap(info, (found) => found.mtime));
      if (changedAt !== undefined && now - changedAt.getTime() > DAY_MS) {
        yield* fileSystem.remove(target).pipe(Effect.ignore);
      }
    }
  });

  const prune = Effect.fnUntraced(function* (directory: string) {
    const days = new Set<string>();
    for (const { day, name } of yield* readCopies(directory)) {
      if (day === undefined) continue;
      if (!days.has(day) && days.size < KEPT_DAYS) days.add(day);
      else {
        yield* fileSystem
          .remove(path.join(directory, name))
          .pipe(
            Effect.ignore({ log: "Warn", message: "An old safety copy could not be removed." }),
          );
      }
    }
  });

  const makeCopy = Effect.fn("LearnSafetyCopies.makeCopy")(function* (
    course: LearnCourseFile,
    keep: LearnKeepReason | undefined,
  ) {
    const now = yield* DateTime.now;
    const stamp = DateTime.formatIso(now).replaceAll(/\D/g, "").slice(0, 17);
    yield* makeFolder(unfinished);
    yield* removeLeftovers(now.epochMilliseconds);
    const draft = path.join(unfinished, `${yield* Effect.orDie(random.uuidV4())}.sqlite`);
    yield* Effect.gen(function* () {
      // Reads every row and rebuilds every index, so it also finds damage that a read would miss.
      yield* withProgressFile(course.file, "rw", (db) => {
        db.prepare("VACUUM INTO ?").run(draft);
      });
      const { rev, uid } = yield* withProgressFile(draft, "rw", (db) => {
        const [result] = db.prepare("PRAGMA integrity_check").all();
        return result?.integrity_check === "ok" ? readHead(db) : undefined;
      }).pipe(
        Effect.mapError(fail("check", draft)),
        Effect.filterOrFail((head) => head !== undefined, fail("check", draft)),
      );
      yield* Effect.scoped(
        Effect.flatMap(fileSystem.open(draft, { flag: "r+" }), (file) => file.sync),
      ).pipe(Effect.mapError(fail("store", draft)));

      const directory = path.join(root, uid, yield* folderKey(course.workspaceRoot));
      yield* makeFolder(directory);
      if (keep !== undefined) {
        yield* rename(draft, path.join(directory, `keep-${keep}-${stamp}-r${rev}.sqlite`));
        return;
      }
      const newer = (yield* readCopies(directory)).filter(
        (copy) => copy.day !== undefined && copy.rev > rev,
      );
      if (newer.length > 0) {
        const latest = yield* withProgressFile(course.file, "rw", readHead);
        // Another app saved and copied meanwhile.
        if (latest.rev >= newer[0]!.rev) return;
        // The course went back to an older file. Its later results must outlive today's copy.
        for (const copy of newer) {
          yield* rename(
            path.join(directory, copy.name),
            path.join(directory, `keep-question-${stamp}-r${copy.rev}.sqlite`),
          );
        }
      }
      yield* rename(draft, path.join(directory, `day-${stamp.slice(0, 8)}-r${rev}.sqlite`));
      yield* prune(directory);
    }).pipe(Effect.ensuring(fileSystem.remove(draft, { force: true }).pipe(Effect.ignore)));
  });

  const copyNow: LearnSafetyCopies["Service"]["copyNow"] = (course, keep) =>
    locks.withLock(course.file, makeCopy(course, keep));

  const copyInBackground: LearnSafetyCopies["Service"]["copyInBackground"] = Effect.fn(
    "LearnSafetyCopies.copyInBackground",
  )(function* (course) {
    if (waiting.has(course.file)) return;
    waiting.add(course.file);
    yield* FiberSet.run(
      background,
      locks
        .withLock(
          course.file,
          Effect.suspend(() => {
            waiting.delete(course.file);
            return makeCopy(course, undefined);
          }),
        )
        .pipe(
          // The save itself is safe. The next save or opening makes the copy.
          Effect.catchCause((cause) =>
            Effect.logWarning("learn safety copy failed", { path: course.file, cause }),
          ),
        ),
    );
  });

  const newestRev: LearnSafetyCopies["Service"]["newestRev"] = Effect.fn(
    "LearnSafetyCopies.newestRev",
  )(function* ({ uid, workspaceRoot }) {
    const copies = yield* readCopies(path.join(root, uid, yield* folderKey(workspaceRoot)));
    return copies[0]?.rev;
  });

  const list: LearnSafetyCopies["Service"]["list"] = Effect.fn("LearnSafetyCopies.list")(
    function* ({ uid, workspaceRoot }) {
      const uids =
        uid === undefined ? (yield* readNames(root)).filter(Schema.is(LearnCourseUid)) : [uid];
      const key = workspaceRoot === undefined ? undefined : yield* folderKey(workspaceRoot);
      const directories = yield* Effect.forEach(uids, (name) =>
        key === undefined
          ? Effect.map(readNames(path.join(root, name)), (keys) =>
              keys.map((found) => path.join(root, name, found)),
            )
          : Effect.succeed([path.join(root, name, key)]),
      );
      const copies = yield* Effect.forEach(directories.flat(), (directory) =>
        Effect.map(readCopies(directory), (names) =>
          names.map((copy) => path.join(directory, copy.name)),
        ),
      );
      const heads = yield* Effect.forEach(
        copies.flat(),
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
      return heads.flatMap(Option.toArray);
    },
  );

  return LearnSafetyCopies.of({ copyNow, copyInBackground, newestRev, list });
});

export const layer = Layer.effect(LearnSafetyCopies, make);
