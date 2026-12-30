// oxlint-disable effecttsgo/node-builtin-import -- one save is one synchronous SQLite transaction, which no other fiber may enter
import * as NodeCrypto from "node:crypto";
import type * as NodeSqlite from "node:sqlite";

import {
  LearnActiveRoute,
  LearnCourseId,
  LearnCourseUid,
  LearnDisputeEntry,
  LearnEvidenceEntry,
  LearnMistakeEntry,
  LearnQuizAttempt,
  LearnSavedRoute,
} from "@heurel/contracts/learn";
import * as Schema from "effect/Schema";

import {
  followMap,
  type LearnLesson,
  type LearnMapLesson,
  matchLessons,
} from "./learnLessonRules.ts";
import {
  EMPTY_LEARN_RECORDS,
  LearnCheckHistoryEntry,
  LearnNodeProgress,
  type LearnProgress,
  LearnProgressFile,
  type LearnProgressRecords,
  LearnRoutesFile,
} from "./LearnOverlayService.ts";

/**
 * `course` and `summary` keep these columns forever: older and newer Heurel versions read them
 * before checking format version. Adding a new value shape to any JSON column also requires a new
 * version, or older apps would treat the file as damaged.
 */
const TABLES = `
CREATE TABLE course (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  uid TEXT NOT NULL,
  course_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  results_key TEXT NOT NULL
) STRICT;
CREATE TABLE summary (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  title TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  finished INTEGER NOT NULL,
  total INTEGER NOT NULL,
  active_slug TEXT,
  active_title TEXT,
  next_slug TEXT,
  next_title TEXT,
  last_active_at TEXT,
  intro_seen_at TEXT,
  handoff TEXT,
  result_slugs TEXT NOT NULL
) STRICT;
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  map_id TEXT,
  added_rev INTEGER NOT NULL,
  removed_rev INTEGER
) STRICT;
CREATE UNIQUE INDEX lessons_current ON lessons (slug) WHERE removed_rev IS NULL;
CREATE TABLE lesson_names (
  slug TEXT NOT NULL,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  PRIMARY KEY (slug, lesson_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE progress (
  lesson_id TEXT PRIMARY KEY REFERENCES lessons (id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE history (
  seq INTEGER PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  at TEXT NOT NULL,
  checked TEXT,
  quiz TEXT,
  evidence TEXT
) STRICT;
CREATE INDEX history_lesson ON history (lesson_id, seq);
CREATE TABLE mistakes (
  seq INTEGER PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE disputes (
  seq INTEGER PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE routes (
  seq INTEGER PRIMARY KEY,
  data TEXT NOT NULL
) STRICT;
CREATE TABLE state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
) STRICT;
`;

export const LEARN_PROGRESS_FIRST_VERSION = 1;

/** The `results_key` until the learner first chooses results, also while there is no file. */
export const LEARN_FIRST_RESULTS_KEY = "first";

/** A row that SQLite could read and Heurel cannot. */
export class DamagedRowError extends Schema.TaggedError<DamagedRowError>()("DamagedRowError", {
  problem: Schema.Literals(["schema", "other-database", "no-course", "integrity", "references"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `The progress file cannot be understood (${this.problem}).`;
  }
}

export const isDamagedRow = Schema.is(DamagedRowError);

/** Results differ after round-trip; `path` says where, never what. */
export class ProgressMismatchError extends Schema.TaggedError<ProgressMismatchError>()(
  "ProgressMismatchError",
  { path: Schema.String },
) {
  override get message(): string {
    return `Learner data differs at ${this.path}.`;
  }
}

export interface LearnLessonRef {
  readonly slug: string;
  readonly title: string;
}

/** Course summary readable by any app version without decoding other tables. */
export interface LearnProgressSummary {
  readonly title: string;
  readonly savedAt: string;
  readonly finished: number;
  readonly total: number;
  readonly activeLesson?: LearnLessonRef | undefined;
  readonly nextLesson?: LearnLessonRef | undefined;
  readonly lastActiveAt?: string | undefined;
  readonly introSeenAt?: string | undefined;
  readonly handoff?: string | undefined;
  readonly resultSlugs: ReadonlyArray<string>;
}

/** Summary fields derived from course files by the caller. */
export type LearnProgressOverview = Pick<
  LearnProgressSummary,
  "title" | "finished" | "total" | "activeLesson" | "nextLesson"
>;

export interface LearnProgressHead {
  readonly uid: string;
  readonly courseId: string;
  readonly version: number;
  /** Monotonic save counter. */
  readonly rev: number;
  /** Changes with every choice of results, and with nothing else. */
  readonly resultsKey: string;
  readonly summary: LearnProgressSummary;
}

/** Progress in the legacy JSON shape, keyed by current lesson slugs. */
export interface LearnProgressView extends LearnProgressRecords {
  readonly uid: string;
  readonly courseId: string;
  readonly rev: number;
  readonly resultsKey: string;
  /** As the last save left them. */
  readonly lessons: ReadonlyArray<LearnLesson>;
  /** By slug, for each lesson that the course has now and that is stored. */
  readonly lessonIds: ReadonlyMap<string, string>;
}

export interface LearnReadOptions {
  /** Reads the results as a save with this map would leave them. */
  readonly map?: ReadonlyArray<LearnMapLesson> | undefined;
  readonly history?: LearnHistoryWindow | undefined;
}

/** How much history a read returns; the file keeps all of it. */
export interface LearnHistoryWindow {
  readonly perLesson: number;
  readonly evidence: number;
}

const LEARN_HISTORY_WINDOW: LearnHistoryWindow = { perLesson: 20, evidence: 500 };

export const FULL_HISTORY: LearnHistoryWindow = {
  perLesson: Number.MAX_SAFE_INTEGER,
  evidence: Number.MAX_SAFE_INTEGER,
};

const { checkHistory: _checks, quizAttempts: _quizzes, ...lessonFields } = LearnNodeProgress.fields;
const LessonData = Schema.Struct(lessonFields);

const StateData = Schema.Struct({
  activeNodeSlug: LearnProgressFile.fields.activeNodeSlug,
  depth: LearnProgressFile.fields.depth,
  lastSessionHandoff: LearnProgressFile.fields.lastSessionHandoff,
  lastActiveAt: LearnProgressFile.fields.lastActiveAt,
  introSeenAt: LearnProgressFile.fields.introSeenAt,
  pretest: LearnProgressFile.fields.pretest,
  capstoneChallenge: LearnProgressFile.fields.capstoneChallenge,
  dismissedEscalation: LearnProgressFile.fields.dismissedEscalation,
  activeRoute: Schema.optional(LearnActiveRoute),
});

type JsonObject = Record<string, unknown>;

const makeCodec = <S extends Schema.Codec<unknown, unknown, never, never>>(schema: S) => ({
  encode: Schema.encodeSync(schema) as (value: S["Type"]) => unknown,
  decode: Schema.decodeUnknownSync(schema) as (value: unknown) => S["Type"],
});

const lessonCodec = makeCodec(LessonData);
const checkCodec = makeCodec(LearnCheckHistoryEntry);
const quizCodec = makeCodec(LearnQuizAttempt);
const evidenceCodec = makeCodec(LearnEvidenceEntry);
const mistakeCodec = makeCodec(LearnMistakeEntry);
const disputeCodec = makeCodec(LearnDisputeEntry);
const routeCodec = makeCodec(LearnSavedRoute);
const stateCodec = makeCodec(StateData);
const progressCodec = makeCodec(LearnProgressFile);
const routesCodec = makeCodec(LearnRoutesFile);
const decodeStringArray = Schema.decodeUnknownSync(Schema.Array(Schema.String));

const isValidCourseRow = Schema.is(
  Schema.Struct({ uid: LearnCourseUid, course_id: LearnCourseId }),
);

/** Tracks each decoded mistake/dispute object's SQLite `seq` so saves can update rows in place. */
const entrySeqByObject = new WeakMap<object, number>();

const query = <Row>(
  db: NodeSqlite.DatabaseSync,
  sql: string,
  ...values: ReadonlyArray<NodeSqlite.SQLInputValue>
) => db.prepare(sql).all(...values) as unknown as ReadonlyArray<Row>;

const decodeRow = <A>(decode: () => A): A => {
  try {
    return decode();
  } catch (cause) {
    throw isDamagedRow(cause) ? cause : new DamagedRowError({ problem: "schema", cause });
  }
};

const parseRow = <A>(text: string, decode: (value: JsonObject) => A): A =>
  decodeRow(() => decode(JSON.parse(text) as JsonObject));

const renameField = (
  record: JsonObject,
  from: string,
  to: string,
  mapValue: (value: string) => string | undefined,
): JsonObject => {
  const { [from]: value, ...rest } = record;
  const mapped = typeof value === "string" ? mapValue(value) : undefined;
  return mapped === undefined ? rest : { ...rest, [to]: mapped };
};

const mapNestedField = (
  record: JsonObject,
  field: string,
  transform: (inner: JsonObject) => JsonObject,
): JsonObject => {
  const inner = record[field];
  return typeof inner === "object" && inner !== null
    ? { ...record, [field]: transform(inner as JsonObject) }
    : record;
};

/** Returns false for an empty file that was never initialized. */
export const hasProgressTables = (db: NodeSqlite.DatabaseSync) => {
  const tables = query<{ name: string }>(db, "SELECT name FROM sqlite_schema WHERE type = 'table'");
  if (tables.length === 0) return false;
  if (!tables.some((row) => row.name === "course")) {
    throw new DamagedRowError({ problem: "other-database" });
  }
  return true;
};

export const createTables = (
  db: NodeSqlite.DatabaseSync,
  course: { readonly uid: string; readonly courseId: string; readonly version: number },
) => {
  db.exec(TABLES);
  db.prepare(
    "INSERT INTO course (id, uid, course_id, version, rev, results_key) VALUES (1, ?, ?, ?, 0, ?)",
  ).run(course.uid, course.courseId, course.version, LEARN_FIRST_RESULTS_KEY);
  writeSummary(
    db,
    buildLessonLookup([]),
    EMPTY_LEARN_RECORDS.progress,
    { title: "", finished: 0, total: 0 },
    "",
  );
};

/**
 * Maps between lesson IDs and visible slugs. A removed lesson keeps its last slug until a current
 * lesson takes it; after that its rows stay in SQLite unseen so they never mix into the new lesson.
 */
const buildLessonLookup = (lessons: ReadonlyArray<LearnLesson>) => {
  const slugById = new Map<string, string>();
  const idBySlug = new Map<string, string>();
  const removedIds = new Set(lessons.flatMap((lesson) => (lesson.removed ? [lesson.id] : [])));
  for (const lesson of lessons.toSorted((a, b) => Number(a.removed) - Number(b.removed))) {
    if (idBySlug.has(lesson.slug)) continue;
    idBySlug.set(lesson.slug, lesson.id);
    slugById.set(lesson.id, lesson.slug);
  }
  return {
    slugOf: (id: string) => slugById.get(id),
    isRemoved: (id: string) => removedIds.has(id),
    lastSlugOf: (id: string) => lessons.find((lesson) => lesson.id === id)?.slug,
    idOf: (slug: string) => {
      const id = idBySlug.get(slug);
      if (id === undefined) throw new Error("Progress names a lesson that the map does not have.");
      return id;
    },
  };
};

type LessonLookup = ReturnType<typeof buildLessonLookup>;

/** Removed lessons that no slug leads to, because another lesson has theirs now. */
export const findHiddenLessons = (lessons: ReadonlyArray<LearnLesson>) => {
  const lookup = buildLessonLookup(lessons);
  return lessons.filter((lesson) => lookup.slugOf(lesson.id) === undefined);
};

export const readLessons = (db: NodeSqlite.DatabaseSync): ReadonlyArray<LearnLesson> => {
  const namesByLessonId = new Map<string, Array<string>>();
  for (const row of query<{ slug: string; lesson_id: string }>(db, "SELECT * FROM lesson_names")) {
    namesByLessonId.set(row.lesson_id, [...(namesByLessonId.get(row.lesson_id) ?? []), row.slug]);
  }
  return query<{
    id: string;
    slug: string;
    map_id: string | null;
    added_rev: number;
    removed_rev: number | null;
    has_results: number;
  }>(
    db,
    `SELECT lessons.*, id IN (
      SELECT lesson_id FROM progress UNION SELECT lesson_id FROM history
      UNION SELECT lesson_id FROM mistakes UNION SELECT lesson_id FROM disputes
    ) AS has_results FROM lessons ORDER BY rowid`,
  ).map((row) => ({
    id: row.id,
    slug: row.slug,
    removed: row.removed_rev !== null,
    addedRev: row.added_rev,
    removedRev: row.removed_rev ?? undefined,
    names: namesByLessonId.get(row.id) ?? [],
    mapId: row.map_id ?? undefined,
    hasResults: row.has_results === 1,
  }));
};

const addLessonName = (db: NodeSqlite.DatabaseSync, slug: string, lessonId: string) =>
  db
    .prepare("INSERT OR IGNORE INTO lesson_names (slug, lesson_id) VALUES (?, ?)")
    .run(slug, lessonId);

const addLesson = (
  db: NodeSqlite.DatabaseSync,
  lesson: {
    readonly id?: string | undefined;
    readonly slug: string;
    readonly mapId?: string | undefined;
    readonly addedRev: number;
    readonly removedRev?: number;
  },
) => {
  const id = lesson.id ?? NodeCrypto.randomUUID();
  db.prepare(
    "INSERT INTO lessons (id, slug, map_id, added_rev, removed_rev) VALUES (?, ?, ?, ?, ?)",
  ).run(id, lesson.slug, lesson.mapId ?? null, lesson.addedRev, lesson.removedRev ?? null);
  addLessonName(db, lesson.slug, id);
};

/** Replaces an unstudied placeholder lesson (which only routes, state, or twinRep can reference). */
const replaceLesson = (db: NodeSqlite.DatabaseSync, fromId: string, toId: string) => {
  for (const table of ["routes", "state", "progress"]) {
    db.prepare(`UPDATE ${table} SET data = replace(data, ?, ?)`).run(fromId, toId);
  }
  // A route that had both lessons now has one of them twice.
  const updateRoute = db.prepare("UPDATE routes SET data = ? WHERE seq = ?");
  for (const row of query<{ seq: number; data: string }>(db, "SELECT * FROM routes")) {
    const route = parseRow(row.data, (stored) => stored as { stepIds: ReadonlyArray<string> });
    const stepIds = [...new Set(route.stepIds)];
    if (stepIds.length < route.stepIds.length) {
      updateRoute.run(JSON.stringify({ ...route, stepIds }), row.seq);
    }
  }
  const [stateRow] = query<{ data: string }>(db, "SELECT data FROM state WHERE id = 1");
  if (stateRow !== undefined) {
    const state = parseRow(stateRow.data, (stored) => stored);
    const pretest =
      typeof state.pretest === "object" && state.pretest !== null
        ? (state.pretest as JsonObject)
        : undefined;
    if (pretest !== undefined && Array.isArray(pretest.testedOutLessonIds)) {
      const testedOutLessonIds = [...new Set(pretest.testedOutLessonIds)];
      if (testedOutLessonIds.length < pretest.testedOutLessonIds.length) {
        db.prepare("UPDATE state SET data = ? WHERE id = 1").run(
          JSON.stringify({ ...state, pretest: { ...pretest, testedOutLessonIds } }),
        );
      }
    }
  }
  db.prepare("DELETE FROM lesson_names WHERE lesson_id = ?").run(fromId);
  db.prepare("DELETE FROM lessons WHERE id = ?").run(fromId);
};

export const syncLessons = (
  db: NodeSqlite.DatabaseSync,
  map: ReadonlyArray<LearnMapLesson>,
): void => {
  const matches = matchLessons(readLessons(db), map);
  const rev = readHead(db).rev + 1;
  for (const { known, replaces } of matches) {
    if (known !== undefined && replaces !== undefined) replaceLesson(db, replaces.id, known.id);
  }
  // Clear current flags first so slugs can move between lessons without hitting lessons_current.
  db.prepare("UPDATE lessons SET removed_rev = ? WHERE removed_rev IS NULL").run(rev);
  const keepLesson = db.prepare(
    "UPDATE lessons SET slug = ?, removed_rev = NULL, map_id = ? WHERE id = ?",
  );
  for (const { known, mapId, newId, slug } of matches) {
    if (known === undefined) {
      addLesson(db, { id: newId, slug, mapId, addedRev: rev });
    } else {
      keepLesson.run(slug, mapId ?? null, known.id);
      addLessonName(db, slug, known.id);
    }
  }
};

/** Reads every page, which finds damage that ordinary reads do not meet. */
export const requireIntegrity = (db: NodeSqlite.DatabaseSync) => {
  const [result] = query<{ integrity_check: string }>(db, "PRAGMA integrity_check");
  if (result?.integrity_check !== "ok") throw new DamagedRowError({ problem: "integrity" });
};

export const requireForeignKeys = (db: NodeSqlite.DatabaseSync) => {
  if (query(db, "PRAGMA foreign_key_check").length > 0) {
    throw new DamagedRowError({ problem: "references" });
  }
};

export const readHead = (db: NodeSqlite.DatabaseSync): LearnProgressHead => {
  const [course] = query<{
    uid: string;
    course_id: string;
    version: number;
    rev: number;
    results_key: string;
  }>(db, "SELECT uid, course_id, version, rev, results_key FROM course");
  const [summary] = query<{
    title: string;
    saved_at: string;
    finished: number;
    total: number;
    active_slug: string | null;
    active_title: string | null;
    next_slug: string | null;
    next_title: string | null;
    last_active_at: string | null;
    intro_seen_at: string | null;
    handoff: string | null;
    result_slugs: string;
  }>(db, "SELECT * FROM summary");
  // Both values name folders on disk, so an untrusted file must not slip past validation.
  if (course === undefined || summary === undefined || !isValidCourseRow(course)) {
    throw new DamagedRowError({ problem: "no-course" });
  }
  const toLessonRef = (slug: string | null, title: string | null): LearnLessonRef | undefined =>
    slug === null ? undefined : { slug, title: title ?? slug };
  return {
    uid: course.uid,
    courseId: course.course_id,
    version: course.version,
    rev: course.rev,
    resultsKey: course.results_key,
    summary: {
      title: summary.title,
      savedAt: summary.saved_at,
      finished: summary.finished,
      total: summary.total,
      activeLesson: toLessonRef(summary.active_slug, summary.active_title),
      nextLesson: toLessonRef(summary.next_slug, summary.next_title),
      lastActiveAt: summary.last_active_at ?? undefined,
      introSeenAt: summary.intro_seen_at ?? undefined,
      handoff: summary.handoff ?? undefined,
      resultSlugs: parseRow(summary.result_slugs, decodeStringArray),
    },
  };
};

/** Returns undefined when every step belonged to a removed lesson whose slug was reused. */
const decodeRouteRow = (lookup: LessonLookup, stored: JsonObject) => {
  const { stepIds, ...rest } = renameField(stored, "goalId", "goalSlug", lookup.slugOf);
  const steps = (stepIds as ReadonlyArray<string>).flatMap((id) => lookup.slugOf(id) ?? []);
  return steps.length === 0 ? undefined : routeCodec.decode({ ...rest, steps });
};

const readStateRow = (db: NodeSqlite.DatabaseSync): JsonObject => {
  const [row] = query<{ data: string }>(db, "SELECT data FROM state");
  return parseRow(row?.data ?? "{}", (stored) => stored);
};

const decodePretest = (lookup: LessonLookup, raw: unknown): JsonObject | undefined => {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { testedOutLessonIds, ...rest } = raw as JsonObject;
  const ids = Array.isArray(testedOutLessonIds) ? testedOutLessonIds : [];
  const testedOutSlugs = [
    ...new Set(ids.flatMap((id) => (typeof id === "string" ? (lookup.slugOf(id) ?? []) : []))),
  ];
  return { ...rest, testedOutSlugs };
};

const encodePretest = (
  lookup: LessonLookup,
  encodedPretest: unknown,
  storedPretest: unknown,
): JsonObject | undefined => {
  if (typeof encodedPretest !== "object" || encodedPretest === null) return undefined;
  const { testedOutSlugs, ...rest } = encodedPretest as JsonObject;
  const currentIds = (Array.isArray(testedOutSlugs) ? testedOutSlugs : []).flatMap((slug) =>
    typeof slug === "string" ? [lookup.idOf(slug)] : [],
  );
  const storedRecord =
    typeof storedPretest === "object" && storedPretest !== null
      ? (storedPretest as JsonObject)
      : undefined;
  const hiddenIds =
    storedRecord !== undefined &&
    storedRecord.status === rest.status &&
    storedRecord.at === rest.at &&
    Array.isArray(storedRecord.testedOutLessonIds)
      ? storedRecord.testedOutLessonIds.filter(
          (id): id is string => typeof id === "string" && lookup.slugOf(id) === undefined,
        )
      : [];
  return {
    ...rest,
    testedOutLessonIds: [...new Set([...currentIds, ...hiddenIds])],
  };
};

/** An unfinished challenge needs its final project on the map; a finished course stays finished. */
const decodeCapstoneChallenge = (lookup: LessonLookup, raw: unknown): JsonObject | undefined => {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { capstoneLessonId, ...rest } = raw as JsonObject;
  if (typeof capstoneLessonId !== "string") return undefined;
  if (rest.finishedAt === undefined && lookup.isRemoved(capstoneLessonId)) return undefined;
  // Another lesson may have taken the slug since; that must not reopen a finished course.
  const capstoneSlug =
    rest.finishedAt === undefined
      ? lookup.slugOf(capstoneLessonId)
      : lookup.lastSlugOf(capstoneLessonId);
  return capstoneSlug === undefined ? undefined : { ...rest, capstoneSlug };
};

/** Keeps the challenge while its final project is not on the map. */
const encodeCapstoneChallenge = (
  lookup: LessonLookup,
  challenge: LearnProgress["capstoneChallenge"],
  stored: unknown,
): unknown => {
  if (challenge === undefined) {
    return decodeCapstoneChallenge(lookup, stored) === undefined ? stored : undefined;
  }
  // A finished challenge never changes, and its slug may name another lesson by now.
  if ((stored as JsonObject | undefined)?.finishedAt !== undefined) return stored;
  const { capstoneSlug, ...rest } = challenge;
  return { ...rest, capstoneLessonId: lookup.idOf(capstoneSlug) };
};

const recordOrUndefined = (entries: ReadonlyArray<readonly [string, unknown]>) =>
  entries.length === 0 ? undefined : Object.fromEntries(entries);

const decodeDismissedEscalation = (lookup: LessonLookup, raw: unknown) =>
  recordOrUndefined(
    Object.entries((raw ?? {}) as JsonObject).flatMap(([id, streak]) => {
      const slug = lookup.slugOf(id);
      return slug === undefined ? [] : [[slug, streak] as const];
    }),
  );

const encodeDismissedEscalation = (
  lookup: LessonLookup,
  dismissed: LearnProgress["dismissedEscalation"],
  stored: unknown,
) =>
  recordOrUndefined([
    ...Object.entries((stored ?? {}) as JsonObject).filter(
      ([id]) => lookup.slugOf(id) === undefined,
    ),
    ...Object.entries(dismissed ?? {}).map(
      ([slug, streak]) => [lookup.idOf(slug), streak] as const,
    ),
  ]);

const decodeStateRow = (lookup: LessonLookup, stored: JsonObject): JsonObject => {
  const {
    activeRoute,
    lastSessionHandoff,
    pretest,
    capstoneChallenge,
    dismissedEscalation,
    ...rest
  } = renameField(stored, "activeLessonId", "activeNodeSlug", lookup.slugOf);
  const handoff = renameField(
    (lastSessionHandoff ?? {}) as JsonObject,
    "lessonId",
    "nodeSlug",
    lookup.slugOf,
  );
  const route = renameField((activeRoute ?? {}) as JsonObject, "goalId", "goalSlug", lookup.slugOf);
  const decodedPretest = decodePretest(lookup, pretest);
  const challenge = decodeCapstoneChallenge(lookup, capstoneChallenge);
  const dismissed = decodeDismissedEscalation(lookup, dismissedEscalation);
  return {
    ...rest,
    ...(handoff.nodeSlug === undefined ? {} : { lastSessionHandoff: handoff }),
    ...(decodedPretest === undefined ? {} : { pretest: decodedPretest }),
    ...(challenge === undefined ? {} : { capstoneChallenge: challenge }),
    ...(dismissed === undefined ? {} : { dismissedEscalation: dismissed }),
    ...(route.goalSlug === undefined && route.routeId === undefined ? {} : { activeRoute: route }),
  };
};

const latestHistoryPerLessonSql = (column: "checked" | "quiz") => `
SELECT lesson_id, ${column} AS data FROM (
  SELECT seq, lesson_id, ${column},
    row_number() OVER (PARTITION BY lesson_id ORDER BY seq DESC) AS age
  FROM history WHERE ${column} IS NOT NULL
) WHERE age <= ? ORDER BY seq`;

const readHistoryByLesson = <A>(
  db: NodeSqlite.DatabaseSync,
  column: "checked" | "quiz",
  limit: number,
  decode: (value: unknown) => A,
) => {
  const byLesson = new Map<string, Array<A>>();
  for (const row of query<{ lesson_id: string; data: string }>(
    db,
    latestHistoryPerLessonSql(column),
    limit,
  )) {
    const entries = byLesson.get(row.lesson_id) ?? [];
    entries.push(parseRow(row.data, decode));
    byLesson.set(row.lesson_id, entries);
  }
  return byLesson;
};

const readNodeProgress = (
  db: NodeSqlite.DatabaseSync,
  lessons: ReadonlyArray<LearnLesson>,
  lookup: LessonLookup,
  perLessonLimit: number,
): Record<string, LearnNodeProgress> => {
  const checksByLesson = readHistoryByLesson(db, "checked", perLessonLimit, checkCodec.decode);
  const quizzesByLesson = readHistoryByLesson(db, "quiz", perLessonLimit, quizCodec.decode);
  const progressByLesson = new Map(
    query<{ lesson_id: string; data: string }>(db, "SELECT lesson_id, data FROM progress").map(
      (row) => [row.lesson_id, row.data],
    ),
  );
  const nodes: Record<string, LearnNodeProgress> = {};
  for (const lesson of lessons) {
    const slug = lookup.slugOf(lesson.id);
    const stored = progressByLesson.get(lesson.id);
    const checks = checksByLesson.get(lesson.id);
    const quizzes = quizzesByLesson.get(lesson.id);
    // A reset lesson has no progress row of its own, only its history.
    if (slug === undefined || (stored ?? checks ?? quizzes) === undefined) continue;
    nodes[slug] = {
      ...(stored === undefined
        ? { hintLevel: 0 }
        : parseRow(stored, (value) =>
            lessonCodec.decode(
              mapNestedField(value, "twinRep", (twin) =>
                renameField(twin, "lessonId", "nodeSlug", (id) => lookup.slugOf(id) ?? slug),
              ),
            ),
          )),
      checkHistory: checks ?? [],
      ...(quizzes === undefined ? {} : { quizAttempts: quizzes }),
    };
  }
  return nodes;
};

const decodeLessonRows = <A extends object>(
  rows: ReadonlyArray<{ seq: number; lesson_id: string; data: string }>,
  lookup: LessonLookup,
  decode: (value: unknown) => A,
) =>
  rows.flatMap((row) => {
    const nodeSlug = lookup.slugOf(row.lesson_id);
    if (nodeSlug === undefined) return [];
    const entry = parseRow(row.data, (value) => decode({ ...value, nodeSlug }));
    entrySeqByObject.set(entry, row.seq);
    return [entry];
  });

export const readView = (
  db: NodeSqlite.DatabaseSync,
  { history = LEARN_HISTORY_WINDOW, map }: LearnReadOptions = {},
): LearnProgressView => {
  const { uid, courseId, resultsKey, rev } = readHead(db);
  const lessons = readLessons(db);
  const shownLessons = map === undefined ? lessons : followMap(lessons, map);
  const lookup = buildLessonLookup(shownLessons);
  const nodes = readNodeProgress(db, shownLessons, lookup, history.perLesson);

  const evidence = decodeLessonRows(
    query(
      db,
      `SELECT * FROM (
        SELECT seq, lesson_id, evidence AS data FROM history
        WHERE evidence IS NOT NULL ORDER BY seq DESC LIMIT ?
      ) ORDER BY seq`,
      history.evidence,
    ),
    lookup,
    evidenceCodec.decode,
  );
  const mistakes = decodeLessonRows(
    query(db, "SELECT * FROM mistakes ORDER BY seq"),
    lookup,
    mistakeCodec.decode,
  );
  const disputes = decodeLessonRows(
    query(db, "SELECT * FROM disputes ORDER BY seq"),
    lookup,
    disputeCodec.decode,
  );
  const routes = query<{ seq: number; data: string }>(
    db,
    "SELECT * FROM routes ORDER BY seq",
  ).flatMap((row) => {
    const route = parseRow(row.data, (stored) => decodeRouteRow(lookup, stored));
    if (route === undefined) return [];
    entrySeqByObject.set(route, row.seq);
    return [route];
  });
  const { activeRoute, ...state } = decodeRow(() =>
    stateCodec.decode(decodeStateRow(lookup, readStateRow(db))),
  );

  return {
    uid,
    courseId,
    rev,
    resultsKey,
    lessons,
    lessonIds: new Map(
      shownLessons
        .filter((lesson) => !lesson.removed && lesson.id !== "")
        .map((lesson) => [lesson.slug, lesson.id]),
    ),
    progress: {
      version: 1,
      ...state,
      nodes,
      ...(mistakes.length === 0 ? {} : { mistakes }),
      ...(evidence.length === 0 ? {} : { evidence }),
      ...(disputes.length === 0 ? {} : { disputes }),
    },
    routes: { version: 1, routes, ...(activeRoute === undefined ? {} : { active: activeRoute }) },
  };
};

interface HistoryRow {
  readonly lessonId: string;
  readonly at: string;
  readonly check?: LearnCheckHistoryEntry | undefined;
  readonly quiz?: LearnQuizAttempt | undefined;
  readonly evidence?: LearnEvidenceEntry | undefined;
}

interface LessonHistory {
  readonly checks: ReadonlyArray<LearnCheckHistoryEntry>;
  readonly quizzes: ReadonlyArray<LearnQuizAttempt>;
}

const isCheckEvidence = (entry: LearnEvidenceEntry) =>
  entry.kind === "check_result" || entry.kind === "transfer_attempt";

const momentKey = (lessonId: string, at: string) => `${lessonId} ${at}`;

/** Returns the index of `at` only if it appears once in `entries` and is at or after `fromIndex`. */
const findUniqueIndexAt = <A extends { readonly ranAt: string }>(
  entries: ReadonlyArray<A>,
  at: string,
  fromIndex: number,
) => {
  const index = entries.findIndex((entry) => entry.ranAt === at);
  const isUnique =
    index >= fromIndex && !entries.some((entry, i) => i !== index && entry.ranAt === at);
  return isUnique ? index : undefined;
};

/**
 * Merges a check, its quiz attempt, and its evidence into one history row when lesson and
 * timestamp match uniquely. Preserves the relative order of all three lists.
 */
const joinHistory = (
  lessons: ReadonlyMap<string, LessonHistory>,
  evidence: ReadonlyArray<{ readonly lessonId: string; readonly entry: LearnEvidenceEntry }>,
): ReadonlyArray<HistoryRow> => {
  const rows: Array<HistoryRow> = [];
  const cursors = new Map<string, { check: number; quiz: number }>();
  const cursorFor = (lessonId: string) => {
    const existing = cursors.get(lessonId);
    if (existing !== undefined) return existing;
    const created = { check: 0, quiz: 0 };
    cursors.set(lessonId, created);
    return created;
  };

  const emitQuizzesBefore = (lessonId: string, untilIndex: number) => {
    const cursor = cursorFor(lessonId);
    const quizzes = lessons.get(lessonId)?.quizzes ?? [];
    for (; cursor.quiz < untilIndex; cursor.quiz++) {
      const quiz = quizzes[cursor.quiz]!;
      rows.push({ lessonId, at: quiz.ranAt, quiz });
    }
  };

  const emitChecksUpTo = (
    lessonId: string,
    untilIndex: number,
    trailingEvidence?: LearnEvidenceEntry,
  ) => {
    const cursor = cursorFor(lessonId);
    const { checks = [], quizzes = [] } = lessons.get(lessonId) ?? {};
    for (; cursor.check < untilIndex; cursor.check++) {
      const check = checks[cursor.check]!;
      const evidenceForRow = cursor.check === untilIndex - 1 ? trailingEvidence : undefined;
      const row: HistoryRow = {
        lessonId,
        at: check.ranAt,
        check,
        ...(evidenceForRow === undefined ? {} : { evidence: evidenceForRow }),
      };
      const hasUniqueCheckTime = findUniqueIndexAt(checks, check.ranAt, 0) !== undefined;
      const quizIndex = hasUniqueCheckTime
        ? findUniqueIndexAt(quizzes, check.ranAt, cursor.quiz)
        : undefined;
      if (quizIndex === undefined) {
        rows.push(row);
        continue;
      }
      emitQuizzesBefore(lessonId, quizIndex);
      rows.push({ ...row, quiz: quizzes[quizIndex] });
      cursor.quiz = quizIndex + 1;
    }
  };

  const checkEvidenceCountByMoment = new Map<string, number>();
  for (const { lessonId, entry } of evidence) {
    if (!isCheckEvidence(entry)) continue;
    const key = momentKey(lessonId, entry.observedAt);
    checkEvidenceCountByMoment.set(key, (checkEvidenceCountByMoment.get(key) ?? 0) + 1);
  }

  for (const { lessonId, entry } of evidence) {
    const hasUniqueEvidence =
      isCheckEvidence(entry) &&
      checkEvidenceCountByMoment.get(momentKey(lessonId, entry.observedAt)) === 1;
    const checkIndex = hasUniqueEvidence
      ? findUniqueIndexAt(
          lessons.get(lessonId)?.checks ?? [],
          entry.observedAt,
          cursorFor(lessonId).check,
        )
      : undefined;
    if (checkIndex === undefined) {
      rows.push({ lessonId, at: entry.observedAt, evidence: entry });
    } else {
      emitChecksUpTo(lessonId, checkIndex + 1, entry);
    }
  }

  for (const [lessonId, { checks, quizzes }] of lessons) {
    emitChecksUpTo(lessonId, checks.length);
    emitQuizzesBefore(lessonId, quizzes.length);
  }
  return rows;
};

const encodeRouteRow = (lookup: LessonLookup, route: LearnSavedRoute) => {
  const { steps, ...rest } = routeCodec.encode(route) as JsonObject;
  return {
    ...renameField(rest, "goalSlug", "goalId", lookup.idOf),
    stepIds: (steps as ReadonlyArray<string>).map(lookup.idOf),
  };
};

/** Keeps what `stored` says about a lesson that is not shown now, unless something took its place. */
const encodeStateRow = (
  lookup: LessonLookup,
  { progress, routes }: LearnProgressRecords,
  stored: JsonObject,
): JsonObject => {
  const state = stateCodec.encode({
    activeNodeSlug: progress.activeNodeSlug,
    depth: progress.depth,
    lastSessionHandoff: progress.lastSessionHandoff,
    lastActiveAt: progress.lastActiveAt,
    introSeenAt: progress.introSeenAt,
    pretest: progress.pretest,
    activeRoute: routes.active,
  }) as JsonObject;
  const { pretest: rawPretest, ...stateWithoutPretest } = state;
  const encodedPretest = encodePretest(lookup, rawPretest, stored.pretest);
  const encoded = mapNestedField(
    mapNestedField(
      renameField(stateWithoutPretest, "activeNodeSlug", "activeLessonId", lookup.idOf),
      "lastSessionHandoff",
      (handoff) => renameField(handoff, "nodeSlug", "lessonId", lookup.idOf),
    ),
    "activeRoute",
    (route) => renameField(route, "goalSlug", "goalId", lookup.idOf),
  );
  const capstoneChallenge = encodeCapstoneChallenge(
    lookup,
    progress.capstoneChallenge,
    stored.capstoneChallenge,
  );
  const dismissedEscalation = encodeDismissedEscalation(
    lookup,
    progress.dismissedEscalation,
    stored.dismissedEscalation,
  );
  const shown = decodeStateRow(lookup, stored);
  const keepHidden = (field: string, shownAs = field) =>
    encoded[field] ?? (shown[shownAs] === undefined ? stored[field] : undefined);
  return {
    ...encoded,
    ...(encodedPretest === undefined ? {} : { pretest: encodedPretest }),
    ...(capstoneChallenge === undefined ? {} : { capstoneChallenge }),
    ...(dismissedEscalation === undefined ? {} : { dismissedEscalation }),
    activeLessonId: keepHidden("activeLessonId", "activeNodeSlug"),
    lastSessionHandoff: keepHidden("lastSessionHandoff"),
    activeRoute: keepHidden("activeRoute"),
  };
};

const entriesNotIn = <A>(
  entries: ReadonlyArray<A> | undefined,
  known: ReadonlyArray<A> | undefined,
) => {
  const seen = new Set(known);
  return (entries ?? []).filter((entry) => !seen.has(entry));
};

const stringifyWithoutNodeSlug = (record: unknown) => {
  const { nodeSlug: _nodeSlug, ...rest } = record as JsonObject;
  return JSON.stringify(rest);
};

const writeNodeProgress = (
  db: NodeSqlite.DatabaseSync,
  lookup: LessonLookup,
  beforeNodes: LearnProgress["nodes"],
  afterNodes: LearnProgress["nodes"],
) => {
  const upsertProgress = db.prepare(
    "INSERT INTO progress (lesson_id, data) VALUES (?, ?) ON CONFLICT (lesson_id) DO UPDATE SET data = excluded.data",
  );
  const newLessonHistory = new Map<string, LessonHistory>();
  for (const [slug, node] of Object.entries(afterNodes)) {
    const previous = Object.hasOwn(beforeNodes, slug) ? beforeNodes[slug] : undefined;
    if (node === previous) continue;
    const lessonId = lookup.idOf(slug);
    const { checkHistory, quizAttempts, ...data } = node;
    const encoded = mapNestedField(lessonCodec.encode(data) as JsonObject, "twinRep", (twin) =>
      renameField(twin, "nodeSlug", "lessonId", lookup.idOf),
    );
    upsertProgress.run(lessonId, JSON.stringify(encoded));
    newLessonHistory.set(lessonId, {
      checks: entriesNotIn(checkHistory, previous?.checkHistory),
      quizzes: entriesNotIn(quizAttempts, previous?.quizAttempts),
    });
  }
  const deleteProgress = db.prepare("DELETE FROM progress WHERE lesson_id = ?");
  for (const slug of Object.keys(beforeNodes)) {
    if (!Object.hasOwn(afterNodes, slug)) deleteProgress.run(lookup.idOf(slug));
  }
  return newLessonHistory;
};

const writeKeyedEntries = <A extends { readonly id: string; readonly nodeSlug: string }>(
  db: NodeSqlite.DatabaseSync,
  lookup: LessonLookup,
  table: "mistakes" | "disputes",
  before: ReadonlyArray<A> | undefined,
  after: ReadonlyArray<A> | undefined,
  encode: (entry: A) => unknown,
) => {
  const insert = db.prepare(`INSERT INTO ${table} (lesson_id, data) VALUES (?, ?)`);
  const update = db.prepare(`UPDATE ${table} SET lesson_id = ?, data = ? WHERE seq = ?`);
  for (const entry of entriesNotIn(after, before)) {
    const previous = before?.find((candidate) => candidate.id === entry.id);
    const seq = previous === undefined ? undefined : entrySeqByObject.get(previous);
    const lessonId = lookup.idOf(entry.nodeSlug);
    const data = stringifyWithoutNodeSlug(encode(entry));
    if (seq === undefined) insert.run(lessonId, data);
    else update.run(lessonId, data, seq);
  }
};

/** Keeps the steps and goal that a route has and does not show now, unless the learner chose others. */
const writeRoutes = (
  db: NodeSqlite.DatabaseSync,
  lookup: LessonLookup,
  before: ReadonlyArray<LearnSavedRoute>,
  after: ReadonlyArray<LearnSavedRoute>,
) => {
  const insert = db.prepare("INSERT INTO routes (data) VALUES (?)");
  const readStored = db.prepare("SELECT data FROM routes WHERE seq = ?");
  const update = db.prepare("UPDATE routes SET data = ? WHERE seq = ?");
  for (const route of entriesNotIn(after, before)) {
    const encoded = encodeRouteRow(lookup, route);
    const previous = before.find((candidate) => candidate.id === route.id);
    const seq = previous === undefined ? undefined : entrySeqByObject.get(previous);
    if (previous === undefined || seq === undefined) {
      insert.run(JSON.stringify(encoded));
      continue;
    }
    const stored = parseRow(String(readStored.get(seq)?.data), (value) => value);
    const unchanged = route.steps === previous.steps && {
      stepIds: stored.stepIds,
      ...(route.goalSlug === previous.goalSlug ? { goalId: stored.goalId } : {}),
    };
    update.run(JSON.stringify({ ...encoded, ...unchanged }), seq);
  }
  const remove = db.prepare("DELETE FROM routes WHERE seq = ?");
  const kept = new Set(after.map((route) => route.id));
  for (const route of before) {
    const seq = entrySeqByObject.get(route);
    if (seq !== undefined && !kept.has(route.id)) remove.run(seq);
  }
};

/**
 * Persists changes from `before` to `after`. `before` must come from {@link readView} in the same
 * transaction: unchanged objects keep reference identity, and history only grows.
 */
const writeRecords = (
  db: NodeSqlite.DatabaseSync,
  lookup: LessonLookup,
  before: LearnProgressRecords,
  after: LearnProgressRecords,
) => {
  const newLessonHistory = writeNodeProgress(
    db,
    lookup,
    before.progress.nodes,
    after.progress.nodes,
  );

  const insertHistory = db.prepare(
    "INSERT INTO history (lesson_id, at, checked, quiz, evidence) VALUES (?, ?, ?, ?, ?)",
  );
  const newEvidence = entriesNotIn(after.progress.evidence, before.progress.evidence).map(
    (entry) => ({ lessonId: lookup.idOf(entry.nodeSlug), entry }),
  );
  for (const row of joinHistory(newLessonHistory, newEvidence)) {
    insertHistory.run(
      row.lessonId,
      row.at,
      row.check === undefined ? null : JSON.stringify(checkCodec.encode(row.check)),
      row.quiz === undefined ? null : JSON.stringify(quizCodec.encode(row.quiz)),
      row.evidence === undefined
        ? null
        : stringifyWithoutNodeSlug(evidenceCodec.encode(row.evidence)),
    );
  }

  writeKeyedEntries(
    db,
    lookup,
    "mistakes",
    before.progress.mistakes,
    after.progress.mistakes,
    mistakeCodec.encode,
  );
  writeKeyedEntries(
    db,
    lookup,
    "disputes",
    before.progress.disputes,
    after.progress.disputes,
    disputeCodec.encode,
  );

  writeRoutes(db, lookup, before.routes.routes, after.routes.routes);
  db.prepare(
    "INSERT INTO state (id, data) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data",
  ).run(JSON.stringify(encodeStateRow(lookup, after, readStateRow(db))));
};

const writeSummary = (
  db: NodeSqlite.DatabaseSync,
  lookup: LessonLookup,
  progress: LearnProgress,
  overview: LearnProgressOverview,
  savedAt: string,
) => {
  const resultSlugs = readLessons(db).flatMap((lesson) =>
    lesson.hasResults ? (lookup.slugOf(lesson.id) ?? []) : [],
  );
  db.prepare(
    `INSERT OR REPLACE INTO summary (
      id, title, saved_at, finished, total, active_slug, active_title, next_slug, next_title,
      last_active_at, intro_seen_at, handoff, result_slugs
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    overview.title,
    savedAt,
    overview.finished,
    overview.total,
    overview.activeLesson?.slug ?? null,
    overview.activeLesson?.title ?? null,
    overview.nextLesson?.slug ?? null,
    overview.nextLesson?.title ?? null,
    progress.lastActiveAt ?? null,
    progress.introSeenAt ?? null,
    progress.lastSessionHandoff?.summary ?? null,
    JSON.stringify(resultSlugs),
  );
};

/** Writes changed rows, refreshes summary, and bumps `rev`. */
export const writeSave = (
  db: NodeSqlite.DatabaseSync,
  before: LearnProgressRecords,
  after: LearnProgressRecords,
  overview: LearnProgressOverview,
  savedAt: string,
) => {
  const lookup = buildLessonLookup(readLessons(db));
  writeRecords(db, lookup, before, after);
  writeSummary(db, lookup, after.progress, overview, savedAt);
  db.exec("UPDATE course SET rev = rev + 1");
};

/** Returns the first JSON path where `a` and `b` differ, without exposing values. */
const firstDifference = (a: unknown, b: unknown, path = "$"): string | undefined => {
  if (Object.is(a, b)) return undefined;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return path;
  if (Array.isArray(a) !== Array.isArray(b)) return path;
  const left = a as JsonObject;
  const right = b as JsonObject;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const difference = firstDifference(left[key], right[key], `${path}.${key}`);
    if (difference !== undefined) return difference;
  }
  return undefined;
};

/** Makes every change of the map after `runStartRev` one change, as {@link checkLessonIds} does. */
const joinRunChanges = (db: NodeSqlite.DatabaseSync, runStartRev: number) => {
  const revs = readLessons(db)
    .flatMap(({ addedRev, removedRev }) => [addedRev, removedRev ?? 0])
    .filter((rev) => rev > runStartRev);
  if (new Set(revs).size < 2) return;
  const latest = Math.max(...revs);
  for (const column of ["added_rev", "removed_rev"]) {
    db.prepare(`UPDATE lessons SET ${column} = ? WHERE ${column} > ?`).run(latest, runStartRev);
  }
};

/** Follows the map without a save by the learner. Returns false when that changes nothing. */
export const syncAfterRun = (
  db: NodeSqlite.DatabaseSync,
  input: {
    readonly map: ReadonlyArray<LearnMapLesson>;
    readonly overview: (progress: LearnProgress) => LearnProgressOverview;
    readonly runStartRev?: number | undefined;
  },
): boolean => {
  const { summary } = readHead(db);
  const before = readLessons(db);
  syncLessons(db, input.map);
  if (input.runStartRev !== undefined) joinRunChanges(db, input.runStartRev);
  const lessons = readLessons(db);
  const { progress } = readView(db);
  const overview = input.overview(progress);
  const { activeLesson, finished, nextLesson, title, total } = summary;
  if (
    firstDifference(before, lessons) === undefined &&
    firstDifference({ activeLesson, finished, nextLesson, title, total }, overview) === undefined
  ) {
    return false;
  }
  writeSummary(db, buildLessonLookup(lessons), progress, overview, summary.savedAt);
  db.exec("UPDATE course SET rev = rev + 1");
  return true;
};

export const requireSame = (before: unknown, after: unknown) => {
  const path = firstDifference(before, after);
  if (path !== undefined) throw new ProgressMismatchError({ path });
};

/** Normalizes optional empty lists that legacy JSON files may write explicitly. */
const normalizeForComparison = ({ progress, routes }: LearnProgressRecords) => {
  const {
    mistakes = [],
    evidence = [],
    disputes = [],
    nodes,
    ...rest
  } = progressCodec.encode(progress) as JsonObject & { nodes: Record<string, JsonObject> };
  return {
    ...rest,
    mistakes,
    evidence,
    disputes,
    nodes: Object.fromEntries(
      Object.entries(nodes).map(([slug, node]) => [
        slug,
        { ...node, quizAttempts: node.quizAttempts ?? [] },
      ]),
    ),
    routes: routesCodec.encode(routes),
  };
};

const collectReferencedSlugs = ({ progress, routes }: LearnProgressRecords) => [
  ...Object.keys(progress.nodes),
  ...Object.values(progress.nodes).flatMap((node) => node.twinRep?.nodeSlug ?? []),
  ...[progress.activeNodeSlug, progress.lastSessionHandoff?.nodeSlug].flatMap((slug) => slug ?? []),
  ...(progress.pretest?.testedOutSlugs ?? []),
  ...(progress.capstoneChallenge === undefined ? [] : [progress.capstoneChallenge.capstoneSlug]),
  ...Object.keys(progress.dismissedEscalation ?? {}),
  ...[progress.mistakes, progress.evidence, progress.disputes].flatMap((entries) =>
    (entries ?? []).map((entry) => entry.nodeSlug),
  ),
  ...routes.routes.flatMap((route) => [
    ...route.steps,
    ...(route.goalSlug === undefined ? [] : [route.goalSlug]),
  ]),
  ...(routes.active?.kind === "goal" ? [routes.active.goalSlug] : []),
];

/** Imports legacy JSON records and fails unless reading them back matches every field. */
export const importRecords = (
  db: NodeSqlite.DatabaseSync,
  records: LearnProgressRecords,
  overview: LearnProgressOverview,
  savedAt: string,
) => {
  const knownSlugs = new Set(readLessons(db).map((lesson) => lesson.slug));
  for (const slug of new Set(collectReferencedSlugs(records))) {
    if (!knownSlugs.has(slug)) addLesson(db, { slug, addedRev: 0, removedRev: 0 });
  }
  // The same old results are recognized in every copy by when the learner last worked on them.
  writeSave(db, EMPTY_LEARN_RECORDS, records, overview, records.progress.lastActiveAt ?? savedAt);
  requireSame(
    normalizeForComparison(records),
    normalizeForComparison(readView(db, { history: FULL_HISTORY })),
  );
};

/** Everything in one progress file, whatever format it has. */
export interface LearnProgressDump {
  readonly schema: ReadonlyArray<string>;
  readonly rows: Readonly<Record<string, ReadonlyArray<JsonObject>>>;
}

const listTables = (db: NodeSqlite.DatabaseSync) =>
  query<{ name: string }>(
    db,
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
  ).map(({ name }) => name);

export const dumpTables = (db: NodeSqlite.DatabaseSync): LearnProgressDump => ({
  schema: query<{ sql: string }>(
    db,
    "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid",
  ).map(({ sql }) => sql),
  rows: Object.fromEntries(
    listTables(db).map((name) => [name, query<JsonObject>(db, `SELECT * FROM "${name}"`)]),
  ),
});

/** The connection must have foreign keys off. */
export const dropTables = (db: NodeSqlite.DatabaseSync) => {
  for (const name of listTables(db)) db.exec(`DROP TABLE "${name}"`);
};

/** Replaces every table, as {@link dropTables} needs it. */
export const restoreTables = (db: NodeSqlite.DatabaseSync, dump: LearnProgressDump) => {
  dropTables(db);
  for (const sql of dump.schema) db.exec(sql);
  for (const [name, rows] of Object.entries(dump.rows)) {
    const columns = Object.keys(rows[0] ?? {});
    if (columns.length === 0) continue;
    const insert = db.prepare(
      `INSERT INTO "${name}" (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    );
    for (const row of rows) {
      insert.run(...columns.map((column) => row[column] as NodeSqlite.SQLInputValue));
    }
  }
  requireSame(dump, dumpTables(db));
};

const RANDOM_ID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g;

/**
 * The same for the same results, however often they were copied, chosen or imported. An import gives
 * a lesson without an id a random one, so ids count as the lesson that they belong to. The same rows
 * in another format are other results: they can mean something else there.
 */
export const fingerprintResults = (db: NodeSqlite.DatabaseSync): string => {
  const { course = [], ...tables } = dumpTables(db).rows;
  const names = new Map(
    (tables.lessons ?? []).map(({ id, slug }, index) => [id, `${String(slug)} ${index}`]),
  );
  const hash = NodeCrypto.createHash("sha256");
  hash.update(JSON.stringify(course.map(({ version }) => version)));
  for (const [table, rows] of Object.entries(tables)) {
    const texts = rows.map((row) =>
      JSON.stringify(row).replaceAll(RANDOM_ID, (id) => names.get(id) ?? id),
    );
    hash.update(JSON.stringify([table, texts.toSorted()]));
  }
  return hash.digest("hex");
};

export const setCourseRow = (
  db: NodeSqlite.DatabaseSync,
  course: {
    readonly uid: string;
    readonly courseId: string;
    readonly rev: number;
    readonly resultsKey: string;
  },
) =>
  db
    .prepare("UPDATE course SET uid = ?, course_id = ?, rev = ?, results_key = ?")
    .run(course.uid, course.courseId, course.rev, course.resultsKey);

const JSON_DATA_COLUMNS = new Set(["data", "checked", "quiz", "evidence"]);

export type LearnProgressTables = Readonly<Record<string, ReadonlyArray<JsonObject>>>;

/**
 * Every row of every table with parsed JSON columns. Knows no column of its own, so an update can
 * compare the file before and after each step, whatever format it has there.
 */
export const readTables = (db: NodeSqlite.DatabaseSync): LearnProgressTables =>
  Object.fromEntries(
    listTables(db).map((name) => {
      const columns = db.prepare(`SELECT * FROM "${name}"`).columns();
      const order = columns.map((_, index) => index + 1).join(", ");
      const rows = query<JsonObject>(db, `SELECT * FROM "${name}" ORDER BY ${order}`);
      return [
        name,
        rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([column, value]) => [
              column,
              JSON_DATA_COLUMNS.has(column) && typeof value === "string"
                ? parseRow(value, (parsed) => parsed)
                : value,
            ]),
          ),
        ),
      ];
    }),
  );
