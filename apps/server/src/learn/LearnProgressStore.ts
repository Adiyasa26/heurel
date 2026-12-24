// oxlint-disable effecttsgo/node-builtin-import -- the file is opened, used and closed in one synchronous step, so Windows can move or delete its folder in between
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
import {
  createTables,
  hasProgressTables,
  importRecords,
  isDamagedRow,
  LEARN_PROGRESS_FIRST_VERSION,
  type LearnHistoryWindow,
  type LearnProgressHead,
  type LearnProgressOverview,
  type LearnProgressRecords,
  type LearnProgressView,
  readHead,
  readLearnerData,
  readView,
  requireSame,
  syncLessons,
  writeSave,
} from "./learnProgressRows.ts";

export const LEARN_PROGRESS_FILE = "progress.sqlite";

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
  /** Makes the file when there is none. Without it a missing file is an error, never a new start. */
  readonly create?: LearnNewCourse | undefined;
  /**
   * Computes the next state from the newest one. It runs inside the transaction, again after each
   * failed try, and keeps the objects it does not change.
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

/**
 * A course's `progress.sqlite`: its progress, history and routes. It is opened for one read or one
 * save and closed again. Two apps can save at once: each save reads the newest progress inside its
 * own transaction, so neither overwrites the other's answer.
 */
export class LearnProgressStore extends Context.Service<
  LearnProgressStore,
  {
    /** Course, version, `rev` and summary, whatever the version. Undefined: missing or empty. */
    readonly head: (
      file: string,
    ) => Effect.Effect<LearnProgressHead | undefined, LearnProgressError>;
    readonly read: (
      file: string,
      window?: LearnHistoryWindow,
    ) => Effect.Effect<LearnProgressView | undefined, LearnProgressError>;
    readonly save: <A, E>(
      file: string,
      input: LearnProgressSave<A, E>,
    ) => Effect.Effect<
      { readonly value: A; readonly view: LearnProgressView },
      E | LearnProgressError
    >;
    /** Makes the file from the old JSON. False: another app was faster, and its file stays. */
    readonly importCourse: (
      file: string,
      input: {
        readonly course: LearnNewCourse;
        readonly map: ReadonlyArray<LearnMapLesson>;
        readonly records: LearnProgressRecords;
        readonly overview: LearnProgressOverview;
      },
    ) => Effect.Effect<boolean, LearnProgressError>;
    /** Brings an older file to this version, or changes nothing. */
    readonly updateFormat: (file: string) => Effect.Effect<void, LearnProgressError>;
  }
>()("heurel/learn/LearnProgressStore") {}

/** `rw` fails on a missing file; `rwc` makes it. Neither ever removes a leftover journal. */
export const openProgressFile = (file: string, mode: "rw" | "rwc") => {
  const url = NodeURL.pathToFileURL(file);
  // SQLite refuses a host in the URI, so a network share's name moves into the path.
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
    ? // The low byte is the primary code; the rest only refines it.
      cause.errcode & 0xff
    : undefined;

const SQLITE_FULL = 13;
const SQLITE_CANTOPEN = 14;
const BUSY_CODES = new Set([5, 6]);
const PERMISSION_CODES = new Set([3, 8, 23]);
/** From a query without mistakes: a table or column that every file of its version has is gone. */
const SQLITE_ERROR = 1;
const DAMAGED_CODES = new Set([SQLITE_ERROR, 11, 26]);
/** The rest, such as SQLITE_CONSTRAINT and SQLITE_MISUSE, is a mistake of ours. */
const isDiskCode = (code: number) =>
  code !== SQLITE_ERROR &&
  (code <= SQLITE_CANTOPEN || PERMISSION_CODES.has(code) || DAMAGED_CODES.has(code));

const fileErrorCode = (attempt: () => void) => {
  try {
    attempt();
    return undefined;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code;
  }
};

/** Whether there is no file, as opposed to one that a missing drive or a lock hides. */
const isMissing = (file: string) =>
  fileErrorCode(() => NodeFS.lstatSync(file)) === "ENOENT" &&
  fileErrorCode(() => NodeFS.readdirSync(NodePath.dirname(NodePath.dirname(file)))) === undefined;

const unavailableReason = (file: string, code: number) => {
  if (code === SQLITE_FULL) return "disk-full" as const;
  if (BUSY_CODES.has(code)) return "busy" as const;
  if (PERMISSION_CODES.has(code)) return "no-permission" as const;
  if (code !== SQLITE_CANTOPEN) return "failed" as const;
  const reason = fileErrorCode(() => NodeFS.closeSync(NodeFS.openSync(file, "r+")));
  // SQLite says the same for a file that another program holds and one it may not write beside.
  return reason === "EBUSY" ? ("busy" as const) : ("no-permission" as const);
};

/** The typed error behind a failed use of `file`, or undefined for a bug. */
export const toLearnProgressError = (
  file: string,
  cause: unknown,
): LearnProgressError | undefined => {
  if (isUpdateError(cause)) return cause;
  if (isDamagedRow(cause)) return new LearnProgressDamagedError({ path: file, cause });
  const code = sqliteCode(cause);
  if (code === undefined) return undefined;
  if (DAMAGED_CODES.has(code)) return new LearnProgressDamagedError({ path: file, cause });
  if (code === SQLITE_CANTOPEN && isMissing(file)) {
    return new LearnProgressMissingError({ path: file });
  }
  if (!isDiskCode(code)) return undefined;
  return new LearnProgressUnavailableError({
    path: file,
    reason: unavailableReason(file, code),
    cause,
  });
};

/** Runs a change that must keep every result. Whatever goes wrong except the disk undoes it. */
const changeSafely = (file: string, change: () => void) => {
  try {
    change();
  } catch (cause) {
    const code = sqliteCode(cause);
    if (code !== undefined && isDiskCode(code)) throw cause;
    throw new LearnProgressUpdateError({ path: file, cause });
  }
};

const RETRY = Schedule.spaced("50 millis").pipe(Schedule.upTo({ duration: "3 seconds" }));

/** Opens `file`, runs `use` and closes it, and tries again for a while if the file is in use. */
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
      const error = toLearnProgressError(file, cause);
      return error === undefined ? Effect.die(cause) : Effect.fail(error);
    }
  }).pipe(
    Effect.retry({
      while: (error) => error._tag === "LearnProgressUnavailableError",
      schedule: RETRY,
    }),
  );

const transact = <A, E>(
  db: NodeSqlite.DatabaseSync,
  begin: "BEGIN" | "BEGIN IMMEDIATE",
  body: () => Result.Result<A, E>,
): Result.Result<A, E> => {
  db.exec(begin);
  try {
    const result = body();
    db.exec(Result.isSuccess(result) ? "COMMIT" : "ROLLBACK");
    return result;
  } finally {
    // Closing the file rolls back too, so a failed rollback must not hide the first error.
    if (db.isTransaction) fileErrorCode(() => db.exec("ROLLBACK"));
  }
};

/**
 * One change of the file's format. All steps stay for ever, because a course can go unused for
 * years. A step that worked is never edited; one that failed gets a corrected step with its number.
 */
export interface LearnProgressStep {
  /** The version the file has afterwards. */
  readonly version: number;
  /** Reads the file as it was before this step, in the shape `readLearnerData` has today. */
  readonly readBefore: (db: NodeSqlite.DatabaseSync) => unknown;
  readonly run: (db: NodeSqlite.DatabaseSync) => void;
}

/** `steps` are the format changes since the first version, in order. */
export const makeWithSteps = (steps: ReadonlyArray<LearnProgressStep>) => {
  const supported = steps.at(-1)?.version ?? LEARN_PROGRESS_FIRST_VERSION;

  const requireVersion = (file: string, db: NodeSqlite.DatabaseSync) => {
    const { version } = readHead(db);
    return version === supported
      ? Result.succeed(undefined)
      : Result.fail(new LearnProgressVersionError({ path: file, version, supported }));
  };

  /** Reads in one transaction, so a save by another app never shows half. */
  const readFile = <A, E>(
    file: string,
    body: (db: NodeSqlite.DatabaseSync) => Result.Result<A, E>,
  ): Effect.Effect<A | undefined, E | LearnProgressError> =>
    withProgressFile(file, "rw", (db) =>
      transact(db, "BEGIN", () =>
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
      return yield* readFile(file, (db) => Result.succeed(readHead(db)));
    },
  );

  const read: LearnProgressStore["Service"]["read"] = Effect.fn("LearnProgressStore.read")(
    function* (file, window) {
      return yield* readFile(file, (db) =>
        Result.map(requireVersion(file, db), () => readView(db, window)),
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
      transact(
        db,
        "BEGIN IMMEDIATE",
        (): Result.Result<
          { readonly value: A; readonly view: LearnProgressView },
          E | LearnProgressError
        > => {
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
            return { value, view: readView(db) };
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
      transact(db, "BEGIN IMMEDIATE", () => {
        if (hasProgressTables(db)) return Result.succeed(false);
        changeSafely(file, () => {
          createTables(db, { ...course, version: supported });
          syncLessons(db, map);
          importRecords(db, records, overview, savedAt);
        });
        return Result.succeed(true);
      }),
    );
    return yield* Effect.fromResult(imported);
  });

  const updateFormat: LearnProgressStore["Service"]["updateFormat"] = Effect.fn(
    "LearnProgressStore.updateFormat",
  )(function* (file) {
    const updated = yield* withProgressFile(file, "rw", (db) =>
      transact(db, "BEGIN IMMEDIATE", () => {
        const { version } = readHead(db);
        const pending = steps.filter((step) => step.version > version);
        const [first] = pending;
        if (first === undefined) return requireVersion(file, db);
        const before = first.readBefore(db);
        changeSafely(file, () => {
          for (const step of pending) step.run(db);
          db.prepare("UPDATE course SET version = ?").run(supported);
          requireSame(before, readLearnerData(db));
        });
        return Result.succeed(undefined);
      }),
    );
    yield* Effect.fromResult(updated);
  });

  return LearnProgressStore.of({ head, read, save, importCourse, updateFormat });
};

/** Every change of the file's format since version 1. */
const LEARN_PROGRESS_STEPS: ReadonlyArray<LearnProgressStep> = [];

export const layer = Layer.sync(LearnProgressStore, () => makeWithSteps(LEARN_PROGRESS_STEPS));
