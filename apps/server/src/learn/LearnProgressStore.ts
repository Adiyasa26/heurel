// oxlint-disable effecttsgo/node-builtin-import -- the file is opened, used and closed in one synchronous step, so Windows can move or delete its folder in between
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import type { LearnMapLesson } from "./learnLessonRules.ts";
import type { LearnProgress, LearnProgressRecords } from "./LearnOverlayService.ts";
import {
  createTables,
  dropTables,
  dumpTables,
  FULL_HISTORY,
  hasProgressTables,
  importRecords,
  isDamagedRow,
  LEARN_PROGRESS_FIRST_VERSION,
  type LearnProgressHead,
  type LearnProgressOverview,
  type LearnProgressTables,
  type LearnProgressView,
  type LearnReadOptions,
  readHead,
  readTables,
  readView,
  requireForeignKeys,
  requireIntegrity,
  requireSame,
  restoreTables,
  setCourseRow,
  syncAfterRun,
  syncLessons,
  writeSave,
} from "./learnProgressRows.ts";

/** The file is there and its contents are broken. Trying again never helps. */
export class LearnProgressDamagedError extends Schema.TaggedError<LearnProgressDamagedError>()(
  "LearnProgressDamagedError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `The progress file ${this.path} is damaged.`;
  }
}

/** The file could not be used right now. It never means that there is no file. */
export class LearnProgressUnavailableError extends Schema.TaggedError<LearnProgressUnavailableError>()(
  "LearnProgressUnavailableError",
  {
    path: Schema.String,
    reason: Schema.Literals(["disk-full", "no-permission", "busy", "failed"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `The progress file ${this.path} cannot be used right now (${this.reason}).`;
  }
}

export class LearnProgressMissingError extends Schema.TaggedError<LearnProgressMissingError>()(
  "LearnProgressMissingError",
  { path: Schema.String },
) {
  override get message(): string {
    return `The progress file ${this.path} is gone.`;
  }
}

/** Written by a newer Heurel, or by an older one and not updated yet. */
export class LearnProgressVersionError extends Schema.TaggedError<LearnProgressVersionError>()(
  "LearnProgressVersionError",
  { path: Schema.String, version: Schema.Number, supported: Schema.Number },
) {
  override get message(): string {
    return `The progress file ${this.path} has version ${this.version}; this Heurel reads version ${this.supported}.`;
  }
}

/** An import or a format update did not work out. The file is as it was before. */
export class LearnProgressUpdateError extends Schema.TaggedError<LearnProgressUpdateError>()(
  "LearnProgressUpdateError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `The results in ${this.path} could not be updated, so nothing was changed.`;
  }
}

const isUpdateError = Schema.is(LearnProgressUpdateError);

export type LearnProgressError =
  | LearnProgressDamagedError
  | LearnProgressUnavailableError
  | LearnProgressMissingError
  | LearnProgressVersionError
  | LearnProgressUpdateError;

export interface LearnNewCourse {
  readonly uid: string;
  readonly courseId: string;
}

export interface LearnProgressSave<A, E> {
  readonly map: ReadonlyArray<LearnMapLesson>;
  /** Creates the file when missing; without it a missing file fails instead of starting over. */
  readonly create?: LearnNewCourse | undefined;
  /**
   * Computes the next state from the newest one inside the transaction. May re-run on retry, and
   * must keep object identity for unchanged records.
   */
  readonly update: (current: LearnProgressView) => Result.Result<
    {
      readonly records: LearnProgressRecords;
      readonly overview: LearnProgressOverview;
      readonly value: A;
    },
    E
  >;
}

export interface LearnSavedProgress<A> {
  readonly value: A;
  readonly view: LearnProgressView;
  readonly head: LearnProgressHead;
}

/** A map with results that belong to it, as an import takes them. */
export interface LearnRecordsImport {
  readonly map: ReadonlyArray<LearnMapLesson>;
  readonly records: LearnProgressRecords;
  readonly overview: LearnProgressOverview;
}

export interface LearnProgressReplacement {
  /** What the file has to hold still. Undefined for no file, or an empty one. */
  readonly expected: { readonly uid: string; readonly rev: number } | undefined;
  readonly course: LearnNewCourse;
  readonly rev: number;
  readonly resultsKey: string;
  readonly results:
    | { readonly from: "here" }
    | { readonly from: "copy"; readonly file: string }
    | ({ readonly from: "records" } & LearnRecordsImport);
}

/**
 * One course's `progress.sqlite`. Opened for one read or save and closed right away so Windows can
 * move or delete the folder, and so concurrent saves run in separate transactions without
 * overwriting each other.
 */
export class LearnProgressStore extends Context.Service<
  LearnProgressStore,
  {
    /** The format that this Heurel reads and writes. */
    readonly supportedVersion: number;
    /** Course, version, `rev`, and summary for any version. Undefined when missing or empty. */
    readonly head: (
      file: string,
    ) => Effect.Effect<LearnProgressHead | undefined, LearnProgressError>;
    readonly read: (
      file: string,
      options?: LearnReadOptions,
    ) => Effect.Effect<LearnProgressView | undefined, LearnProgressError>;
    readonly save: <A, E>(
      file: string,
      input: LearnProgressSave<A, E>,
    ) => Effect.Effect<LearnSavedProgress<A>, E | LearnProgressError>;
    /** Imports legacy JSON into the file. False when another app created the tables first. */
    readonly importCourse: (
      file: string,
      input: LearnRecordsImport & { readonly course: LearnNewCourse },
    ) => Effect.Effect<boolean, LearnProgressError>;
    /**
     * Follows the map when a tutor run ends, so the learner's next save is not the first to see a
     * rename. Returns false when the file already did.
     */
    readonly followMap: (
      file: string,
      input: {
        readonly map: ReadonlyArray<LearnMapLesson>;
        readonly overview: (progress: LearnProgress) => LearnProgressOverview;
        /** `rev` when the run began. */
        readonly runStartRev?: number | undefined;
      },
    ) => Effect.Effect<boolean, LearnProgressError>;
    /** Puts other results in the file, in one step. False when it does not hold `expected` now. */
    readonly replace: (
      file: string,
      input: LearnProgressReplacement,
    ) => Effect.Effect<boolean, LearnProgressError>;
    /** Updates an older file to the current format, or leaves it unchanged on failure. */
    readonly updateFormat: (file: string) => Effect.Effect<void, LearnProgressError>;
  }
>()("heurel/learn/LearnProgressStore") {}

/** `rw` fails on a missing file; `rwc` creates it. Neither removes a leftover rollback journal. */
export const openProgressFile = (file: string, mode: "rw" | "rwc") => {
  const url = NodeURL.pathToFileURL(file);
  // SQLite rejects a host in the URI, so a network share name moves into the path.
  const location = url.host === "" ? url.href : `file:////${url.host}${url.pathname}`;
  const db = new NodeSqlite.DatabaseSync(`${location}?mode=${mode}`, { timeout: 0 });
  try {
    db.exec("PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF;");
    return db;
  } catch (cause) {
    db.close();
    throw cause;
  }
};

const sqliteCode = (cause: unknown) =>
  cause instanceof Error && "errcode" in cause && typeof cause.errcode === "number"
    ? // Low byte is the primary SQLite result code; upper bits are extended details.
      cause.errcode & 0xff
    : undefined;

const SQLITE_ERROR = 1;
const SQLITE_PERM = 3;
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_READONLY = 8;
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_CANTOPEN = 14;
const SQLITE_PROTOCOL = 15;
const SQLITE_NOLFS = 22;
const SQLITE_AUTH = 23;
const SQLITE_NOTADB = 26;

const BUSY_CODES = new Set([SQLITE_BUSY, SQLITE_LOCKED]);
const PERMISSION_CODES = new Set([SQLITE_PERM, SQLITE_READONLY, SQLITE_AUTH]);
// SQLITE_ERROR on a valid query means a required table or column is gone.
const DAMAGED_CODES = new Set([SQLITE_ERROR, SQLITE_CORRUPT, SQLITE_NOTADB]);

/** Codes from disk, locks, permissions, or corruption; others (e.g. CONSTRAINT, MISUSE) are bugs. */
const isEnvironmentSqliteCode = (code: number) =>
  code !== SQLITE_ERROR &&
  (code <= SQLITE_PROTOCOL ||
    code === SQLITE_NOLFS ||
    PERMISSION_CODES.has(code) ||
    DAMAGED_CODES.has(code));

const fsErrorCode = (attempt: () => void) => {
  try {
    attempt();
    return undefined;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code;
  }
};

/** True only when the file is absent inside an existing course folder, not on a missing drive. */
const isFileMissing = (file: string) => {
  const courseRoot = NodePath.dirname(NodePath.dirname(file));
  return (
    fsErrorCode(() => NodeFS.lstatSync(file)) === "ENOENT" &&
    fsErrorCode(() => NodeFS.readdirSync(courseRoot)) === undefined
  );
};

/** Asks the file system, because SQLite reports a lock, a permission and a missing folder alike. */
const openErrorCode = (file: string) => {
  const fileError = fsErrorCode(() => NodeFS.closeSync(NodeFS.openSync(file, "r+")));
  if (fileError !== undefined && fileError !== "ENOENT") return fileError;
  const probe = `${file}.write-test-${NodeCrypto.randomUUID()}`;
  // A full disk can still make the file, and only its contents do not fit.
  const writeError = fsErrorCode(() => NodeFS.writeFileSync(probe, new Uint8Array(4096)));
  const removeError = fsErrorCode(() => NodeFS.rmSync(probe, { force: true }));
  return writeError ?? removeError;
};

const unavailableReason = (file: string, code: number) => {
  if (code === SQLITE_FULL) return "disk-full" as const;
  if (BUSY_CODES.has(code)) return "busy" as const;
  if (PERMISSION_CODES.has(code)) return "no-permission" as const;
  if (code !== SQLITE_CANTOPEN) return "failed" as const;
  switch (openErrorCode(file)) {
    case "EBUSY":
      return "busy" as const;
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return "no-permission" as const;
    case "ENOSPC":
    case "EDQUOT":
      return "disk-full" as const;
    default:
      return "failed" as const;
  }
};

/** Maps a SQLite or row failure to a typed error, or returns undefined for a bug. */
const toLearnProgressError = (
  file: string,
  mode: "rw" | "rwc",
  cause: unknown,
): LearnProgressError | undefined => {
  if (isUpdateError(cause)) return cause;
  if (isDamagedRow(cause)) return new LearnProgressDamagedError({ path: file, cause });
  const code = sqliteCode(cause);
  if (code === undefined) return undefined;
  if (DAMAGED_CODES.has(code)) return new LearnProgressDamagedError({ path: file, cause });
  // With `rwc` a missing file is no error, so something else kept SQLite from creating it.
  if (code === SQLITE_CANTOPEN && mode === "rw" && isFileMissing(file)) {
    return new LearnProgressMissingError({ path: file });
  }
  if (!isEnvironmentSqliteCode(code)) return undefined;
  return new LearnProgressUnavailableError({
    path: file,
    reason: unavailableReason(file, code),
    cause,
  });
};

/** Turns non-disk failures during import or format update into `LearnProgressUpdateError`. */
const wrapUpdateErrors = (file: string, run: () => void) => {
  try {
    run();
  } catch (cause) {
    const code = sqliteCode(cause);
    if (code !== undefined && isEnvironmentSqliteCode(code)) throw cause;
    throw new LearnProgressUpdateError({ path: file, cause });
  }
};

const RETRY_SCHEDULE = Schedule.spaced("50 millis").pipe(Schedule.upTo({ duration: "3 seconds" }));

/** Opens `file`, runs `use`, closes it, and retries transient availability errors up to 3s. */
export const withProgressFile = <A>(
  file: string,
  mode: "rw" | "rwc",
  use: (db: NodeSqlite.DatabaseSync) => A,
): Effect.Effect<A, LearnProgressError> =>
  Effect.suspend(() => {
    try {
      const db = openProgressFile(file, mode);
      try {
        return Effect.succeed(use(db));
      } finally {
        db.close();
      }
    } catch (cause) {
      const error = toLearnProgressError(file, mode, cause);
      return error === undefined ? Effect.die(cause) : Effect.fail(error);
    }
  }).pipe(
    Effect.retry({
      while: (error) => error._tag === "LearnProgressUnavailableError",
      schedule: RETRY_SCHEDULE,
    }),
  );

const runTransaction = <A, E>(
  db: NodeSqlite.DatabaseSync,
  beginMode: "BEGIN" | "BEGIN IMMEDIATE",
  body: () => Result.Result<A, E>,
): Result.Result<A, E> => {
  db.exec(beginMode);
  try {
    const result = body();
    db.exec(Result.isSuccess(result) ? "COMMIT" : "ROLLBACK");
    return result;
  } finally {
    // Closing the file rolls back too, so a failed rollback must not hide the original error.
    if (db.isTransaction) fsErrorCode(() => db.exec("ROLLBACK"));
  }
};

/**
 * One format upgrade step. Keep old steps forever so dormant courses still upgrade; replace a
 * broken step with a fixed one using the same version number. Every step needs its own test with
 * real-looking old data: nothing here notices a mistake that `run` and `expect` share.
 */
export interface LearnProgressStep {
  readonly version: number;
  readonly run: (db: NodeSqlite.DatabaseSync) => void;
  /** What every table must hold after `run`, from what it held before. Anything else undoes it. */
  readonly expect: (before: LearnProgressTables) => LearnProgressTables;
}

export const makeWithSteps = (steps: ReadonlyArray<LearnProgressStep>) => {
  const supported = latestVersion(steps);

  const requireVersion = (file: string, db: NodeSqlite.DatabaseSync) => {
    const { version } = readHead(db);
    return version === supported
      ? Result.succeed(undefined)
      : Result.fail(new LearnProgressVersionError({ path: file, version, supported }));
  };

  /** Reads in a transaction so a concurrent save never exposes partial rows. */
  const readIfPresent = <A, E>(
    file: string,
    body: (db: NodeSqlite.DatabaseSync) => Result.Result<A, E>,
  ): Effect.Effect<A | undefined, E | LearnProgressError> =>
    withProgressFile(file, "rw", (db) =>
      runTransaction(db, "BEGIN", () =>
        hasProgressTables(db) ? body(db) : Result.succeed<A | undefined>(undefined),
      ),
    ).pipe(
      Effect.catchTags({
        LearnProgressMissingError: () => Effect.succeed(Result.succeed<A | undefined>(undefined)),
      }),
      Effect.flatMap(Effect.fromResult),
    );

  const head: LearnProgressStore["Service"]["head"] = Effect.fn("LearnProgressStore.head")(
    function* (file) {
      return yield* readIfPresent(file, (db) => Result.succeed(readHead(db)));
    },
  );

  const read: LearnProgressStore["Service"]["read"] = Effect.fn("LearnProgressStore.read")(
    function* (file, options) {
      return yield* readIfPresent(file, (db) =>
        Result.map(requireVersion(file, db), () => readView(db, options)),
      );
    },
  );

  const save = Effect.fn("LearnProgressStore.save")(function* <A, E>(
    file: string,
    input: LearnProgressSave<A, E>,
  ) {
    const savedAt = DateTime.formatIso(yield* DateTime.now);
    const { create, map, update } = input;
    const saved = yield* withProgressFile(file, create === undefined ? "rw" : "rwc", (db) =>
      runTransaction(
        db,
        "BEGIN IMMEDIATE",
        (): Result.Result<LearnSavedProgress<A>, E | LearnProgressError> => {
          if (!hasProgressTables(db)) {
            if (create === undefined) {
              return Result.fail(new LearnProgressMissingError({ path: file }));
            }
            createTables(db, { ...create, version: supported });
          }
          const version = requireVersion(file, db);
          if (Result.isFailure(version)) return Result.fail(version.failure);
          syncLessons(db, map);
          const before = readView(db);
          return Result.map(update(before), ({ overview, records, value }) => {
            writeSave(db, before, records, overview, savedAt);
            return { value, view: readView(db), head: readHead(db) };
          });
        },
      ),
    );
    return yield* Effect.fromResult(saved);
  });

  const importCourse: LearnProgressStore["Service"]["importCourse"] = Effect.fn(
    "LearnProgressStore.importCourse",
  )(function* (file, { course, map, overview, records }) {
    const savedAt = DateTime.formatIso(yield* DateTime.now);
    const imported = yield* withProgressFile(file, "rwc", (db) =>
      runTransaction(db, "BEGIN IMMEDIATE", () => {
        if (hasProgressTables(db)) return Result.succeed(false);
        wrapUpdateErrors(file, () => {
          createTables(db, { ...course, version: supported });
          syncLessons(db, map);
          importRecords(db, records, overview, savedAt);
        });
        return Result.succeed(true);
      }),
    );
    return yield* Effect.fromResult(imported);
  });

  const followMap: LearnProgressStore["Service"]["followMap"] = Effect.fn(
    "LearnProgressStore.followMap",
  )(function* (file, input) {
    const followed = yield* withProgressFile(file, "rw", (db) =>
      runTransaction(db, "BEGIN IMMEDIATE", (): Result.Result<boolean, LearnProgressError> => {
        if (!hasProgressTables(db)) {
          return Result.fail(new LearnProgressMissingError({ path: file }));
        }
        return Result.map(requireVersion(file, db), () => syncAfterRun(db, input));
      }),
    );
    return yield* Effect.fromResult(followed);
  });

  const replace: LearnProgressStore["Service"]["replace"] = Effect.fn("LearnProgressStore.replace")(
    function* (file, { course, expected, results, resultsKey, rev }) {
      const savedAt = DateTime.formatIso(yield* DateTime.now);
      const copy =
        results.from === "copy"
          ? yield* withProgressFile(results.file, "rw", (db) => {
              requireIntegrity(db);
              return dumpTables(db);
            })
          : undefined;
      const replaced = yield* withProgressFile(
        file,
        expected === undefined ? "rwc" : "rw",
        (db) => {
          // SQLite ignores this inside a transaction, and no order of dropping the tables suits them.
          db.exec("PRAGMA foreign_keys = OFF");
          return runTransaction(db, "BEGIN IMMEDIATE", () => {
            const now = hasProgressTables(db) ? readHead(db) : undefined;
            if (now?.uid !== expected?.uid || now?.rev !== expected?.rev) {
              return Result.succeed(false);
            }
            wrapUpdateErrors(file, () => {
              if (copy !== undefined) restoreTables(db, copy);
              if (results.from === "records") {
                dropTables(db);
                createTables(db, { ...course, version: supported });
                syncLessons(db, results.map);
                importRecords(db, results.records, results.overview, savedAt);
              }
              setCourseRow(db, { ...course, resultsKey, rev });
              requireForeignKeys(db);
            });
            return Result.succeed(true);
          });
        },
      );
      return yield* Effect.fromResult(replaced);
    },
  );

  const updateFormat: LearnProgressStore["Service"]["updateFormat"] = Effect.fn(
    "LearnProgressStore.updateFormat",
  )(function* (file) {
    const updated = yield* withProgressFile(file, "rw", (db) =>
      runTransaction(db, "BEGIN IMMEDIATE", (): Result.Result<void, LearnProgressError> => {
        if (!hasProgressTables(db)) {
          return Result.fail(new LearnProgressMissingError({ path: file }));
        }
        const { version } = readHead(db);
        const pending = steps.filter((step) => step.version > version);
        if (pending.length === 0) return requireVersion(file, db);
        for (const step of pending) {
          const before = readTables(db);
          wrapUpdateErrors(file, () => {
            step.run(db);
            requireSame(step.expect(before), readTables(db));
          });
        }
        db.prepare("UPDATE course SET version = ?").run(supported);
        wrapUpdateErrors(file, () => void readView(db, { history: FULL_HISTORY }));
        return Result.succeed(undefined);
      }),
    );
    yield* Effect.fromResult(updated);
  });

  return LearnProgressStore.of({
    supportedVersion: supported,
    head,
    read,
    save,
    importCourse,
    followMap,
    replace,
    updateFormat,
  });
};

/**
 * Version 2 adds optional `passedAssessmentRevision`, `lastRecheckFailure`, and
 * `lastRecheckFailureCriteria` inside `progress.data` JSON (and prepares `state.data` JSON for
 * Phase 5 learner state). Existing v1 rows remain valid as-is; bumping `course.version` prevents
 * older Heurel builds from treating v2 JSON fields as damaged rows.
 */
const LEARN_PROGRESS_STEPS: ReadonlyArray<LearnProgressStep> = [
  {
    version: 2,
    run: () => {},
    expect: (before) => before,
  },
];

const latestVersion = (steps: ReadonlyArray<LearnProgressStep>) =>
  steps.at(-1)?.version ?? LEARN_PROGRESS_FIRST_VERSION;

/** The format that this Heurel reads and writes. */
export const LEARN_PROGRESS_VERSION = latestVersion(LEARN_PROGRESS_STEPS);

export const layer = Layer.sync(LearnProgressStore, () => makeWithSteps(LEARN_PROGRESS_STEPS));
