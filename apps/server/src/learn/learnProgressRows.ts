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
} from "@heurel/contracts";
import * as Schema from "effect/Schema";

import { type LearnLesson, type LearnMapLesson, matchLessons } from "./learnLessonRules.ts";
import {
  LearnCheckHistoryEntry,
  LearnNodeProgress,
  type LearnProgress,
  LearnProgressFile,
  type LearnRoutes,
  LearnRoutesFile,
} from "./LearnOverlayService.ts";

/**
 * `course` and `summary` keep these columns for ever: every Heurel, older or newer, reads them
 * before it knows whether it understands the rest. A new kind of value in a JSON column needs a
 * new version too, because an older app would take the file for damaged.
 */
const TABLES = `
CREATE TABLE course (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  uid TEXT NOT NULL,
  course_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  rev INTEGER NOT NULL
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

/** A row that SQLite could read and Heurel cannot. */
export class DamagedRowError extends Schema.TaggedError<DamagedRowError>()("DamagedRowError", {
  problem: Schema.Literals(["schema", "other-database", "no-course"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `The progress file cannot be understood (${this.problem}).`;
  }
}

/** Results that would not be the same afterwards; `path` says where, never what. */
export class ProgressMismatchError extends Schema.TaggedError<ProgressMismatchError>()(
  "ProgressMismatchError",
  { path: Schema.String },
) {
  override get message(): string {
    return `Learner data differs at ${this.path}.`;
  }
}
export const isDamagedRow = Schema.is(DamagedRowError);

export interface LearnLessonRef {
  readonly slug: string;
  readonly title: string;
}

/** What a course shows about itself without its rows being understood. */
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
  /** Names of the lessons that have any result. */
  readonly resultSlugs: ReadonlyArray<string>;
}

/** The part of the summary that needs the course files, so the caller works it out. */
export type LearnProgressOverview = Pick<
  LearnProgressSummary,
  "title" | "finished" | "total" | "activeLesson" | "nextLesson"
>;

export interface LearnProgressHead {
  readonly uid: string;
  readonly courseId: string;
  readonly version: number;
  /** Counts saves. */
  readonly rev: number;
  readonly summary: LearnProgressSummary;
}

export interface LearnProgressRecords {
  readonly progress: LearnProgress;
  readonly routes: LearnRoutes;
}

/** Progress in the shape of the old JSON, with lessons under the names they have now. */
export interface LearnProgressView extends LearnProgressRecords {
  readonly uid: string;
  readonly courseId: string;
  readonly rev: number;
  readonly lessons: ReadonlyArray<LearnLesson>;
}

/** How much history a read returns; the file keeps all of it. */
export interface LearnHistoryWindow {
  readonly perLesson: number;
  readonly evidence: number;
}
export const LEARN_HISTORY_WINDOW: LearnHistoryWindow = { perLesson: 20, evidence: 500 };
export const FULL_HISTORY: LearnHistoryWindow = {
  perLesson: Number.MAX_SAFE_INTEGER,
  evidence: Number.MAX_SAFE_INTEGER,
};

export const EMPTY_RECORDS: LearnProgressRecords = {
  progress: { version: 1, nodes: {} },
  routes: { version: 1, routes: [] },
};

const { checkHistory: _checks, quizAttempts: _quizzes, ...lessonFields } = LearnNodeProgress.fields;
const LessonData = Schema.Struct(lessonFields);

const StateData = Schema.Struct({
  activeNodeSlug: LearnProgressFile.fields.activeNodeSlug,
  depth: LearnProgressFile.fields.depth,
  lastSessionHandoff: LearnProgressFile.fields.lastSessionHandoff,
  lastActiveAt: LearnProgressFile.fields.lastActiveAt,
  introSeenAt: LearnProgressFile.fields.introSeenAt,
  activeRoute: Schema.optional(LearnActiveRoute),
});

type Json = Record<string, unknown>;

const codec = <S extends Schema.Codec<unknown, unknown, never, never>>(schema: S) => ({
  encode: Schema.encodeSync(schema) as (value: S["Type"]) => unknown,
  decode: Schema.decodeUnknownSync(schema) as (value: unknown) => S["Type"],
});
const lessonCodec = codec(LessonData);
const checkCodec = codec(LearnCheckHistoryEntry);
const quizCodec = codec(LearnQuizAttempt);
const evidenceCodec = codec(LearnEvidenceEntry);
const mistakeCodec = codec(LearnMistakeEntry);
const disputeCodec = codec(LearnDisputeEntry);
const routeCodec = codec(LearnSavedRoute);
const stateCodec = codec(StateData);
const progressCodec = codec(LearnProgressFile);
const routesCodec = codec(LearnRoutesFile);

const parseRow = <A>(text: string, decode: (value: Json) => A): A => {
  try {
    return decode(JSON.parse(text) as Json);
  } catch (cause) {
    throw new DamagedRowError({ problem: "schema", cause });
  }
};

const query = <Row>(
  db: NodeSqlite.DatabaseSync,
  sql: string,
  ...values: ReadonlyArray<NodeSqlite.SQLInputValue>
) => db.prepare(sql).all(...values) as unknown as ReadonlyArray<Row>;

/** Renames `from` to `to` and maps its value, so a stored record names a lesson by its id. */
const swap = (
  record: Json,
  from: string,
  to: string,
  map: (value: string) => string | undefined,
) => {
  const { [from]: value, ...rest } = record;
  const mapped = typeof value === "string" ? map(value) : undefined;
  return mapped === undefined ? rest : { ...rest, [to]: mapped };
};

const swapInside = (record: Json, field: string, change: (inner: Json) => Json): Json => {
  const inner = record[field];
  return typeof inner === "object" && inner !== null
    ? { ...record, [field]: change(inner as Json) }
    : record;
};

/**
 * Which lesson each name means now. A removed lesson keeps its last name until a current lesson
 * takes it; its records then stay in the file unseen, so they never count for the other lesson.
 */
const nameLessons = (lessons: ReadonlyArray<LearnLesson>) => {
  const slugOf = new Map<string, string>();
  const idOf = new Map<string, string>();
  for (const lesson of lessons.toSorted((a, b) => Number(a.removed) - Number(b.removed))) {
    if (idOf.has(lesson.slug)) continue;
    idOf.set(lesson.slug, lesson.id);
    slugOf.set(lesson.id, lesson.slug);
  }
  return {
    slugOf: (id: string) => slugOf.get(id),
    idOf: (slug: string) => {
      const id = idOf.get(slug);
      if (id === undefined) throw new Error("Progress names a lesson that the map does not have.");
      return id;
    },
  };
};
type LessonNames = ReturnType<typeof nameLessons>;

export const readLessons = (db: NodeSqlite.DatabaseSync): ReadonlyArray<LearnLesson> => {
  const names = new Map<string, Array<string>>();
  for (const row of query<{ slug: string; lesson_id: string }>(db, "SELECT * FROM lesson_names")) {
    names.set(row.lesson_id, [...(names.get(row.lesson_id) ?? []), row.slug]);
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
    names: names.get(row.id) ?? [],
    mapId: row.map_id ?? undefined,
    hasResults: row.has_results === 1,
  }));
};

/** Undefined when every step was a removed lesson whose name another lesson has now. */
const readRoute = (names: LessonNames, stored: Json) => {
  const { stepIds, ...rest } = swap(stored, "goalId", "goalSlug", names.slugOf);
  const steps = (stepIds as ReadonlyArray<string>).flatMap((id) => names.slugOf(id) ?? []);
  return steps.length === 0 ? undefined : routeCodec.decode({ ...rest, steps });
};

const storeRoute = (names: LessonNames, route: LearnSavedRoute) => {
  const { steps, ...rest } = routeCodec.encode(route) as Json;
  return {
    ...swap(rest, "goalSlug", "goalId", names.idOf),
    stepIds: (steps as ReadonlyArray<string>).map(names.idOf),
  };
};

/** Where a record read from the file is stored, so a save finds what it changed. */
const storedAt = new WeakMap<object, number>();

/** Whether `db` holds progress. A file without tables was never saved to. */
export const hasProgressTables = (db: NodeSqlite.DatabaseSync) => {
  const names = query<{ name: string }>(db, "SELECT name FROM sqlite_schema WHERE type = 'table'");
  if (names.length === 0) return false;
  if (!names.some((row) => row.name === "course")) {
    throw new DamagedRowError({ problem: "other-database" });
  }
  return true;
};

const isCourse = Schema.is(Schema.Struct({ uid: LearnCourseUid, course_id: LearnCourseId }));

export const readHead = (db: NodeSqlite.DatabaseSync): LearnProgressHead => {
  const [course] = query<{ uid: string; course_id: string; version: number; rev: number }>(
    db,
    "SELECT uid, course_id, version, rev FROM course",
  );
  const [row] = query<{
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
  // Both name folders, so a file from elsewhere must not choose any other path.
  if (course === undefined || row === undefined || !isCourse(course)) {
    throw new DamagedRowError({ problem: "no-course" });
  }
  const lesson = (slug: string | null, title: string | null) =>
    slug === null ? undefined : { slug, title: title ?? slug };
  return {
    uid: course.uid,
    courseId: course.course_id,
    version: course.version,
    rev: course.rev,
    summary: {
      title: row.title,
      savedAt: row.saved_at,
      finished: row.finished,
      total: row.total,
      activeLesson: lesson(row.active_slug, row.active_title),
      nextLesson: lesson(row.next_slug, row.next_title),
      lastActiveAt: row.last_active_at ?? undefined,
      introSeenAt: row.intro_seen_at ?? undefined,
      handoff: row.handoff ?? undefined,
      resultSlugs: parseRow(
        row.result_slugs,
        Schema.decodeUnknownSync(Schema.Array(Schema.String)),
      ),
    },
  };
};

const latestPerLesson = (column: "checked" | "quiz") => `
SELECT lesson_id, ${column} AS data FROM (
  SELECT seq, lesson_id, ${column},
    row_number() OVER (PARTITION BY lesson_id ORDER BY seq DESC) AS age
  FROM history WHERE ${column} IS NOT NULL
) WHERE age <= ? ORDER BY seq`;

export const readView = (
  db: NodeSqlite.DatabaseSync,
  window: LearnHistoryWindow = LEARN_HISTORY_WINDOW,
): LearnProgressView => {
  const { uid, courseId, rev } = readHead(db);
  const lessons = readLessons(db);
  const names = nameLessons(lessons);

  const byLesson = <A>(column: "checked" | "quiz", decode: (value: unknown) => A) => {
    const found = new Map<string, Array<A>>();
    for (const row of query<{ lesson_id: string; data: string }>(
      db,
      latestPerLesson(column),
      window.perLesson,
    )) {
      const entries = found.get(row.lesson_id) ?? [];
      entries.push(parseRow(row.data, decode));
      found.set(row.lesson_id, entries);
    }
    return found;
  };
  const checks = byLesson("checked", checkCodec.decode);
  const quizzes = byLesson("quiz", quizCodec.decode);
  const stored = new Map(
    query<{ lesson_id: string; data: string }>(db, "SELECT lesson_id, data FROM progress").map(
      (row) => [
        row.lesson_id,
        parseRow(row.data, (value) =>
          lessonCodec.decode(
            swapInside(value, "twinRep", (twin) =>
              swap(twin, "lessonId", "nodeSlug", names.slugOf),
            ),
          ),
        ),
      ],
    ),
  );
  const nodes: Record<string, LearnNodeProgress> = {};
  for (const lesson of lessons) {
    const slug = names.slugOf(lesson.id);
    const data = stored.get(lesson.id);
    const lessonChecks = checks.get(lesson.id);
    const lessonQuizzes = quizzes.get(lesson.id);
    // A lesson that was reset has no data of its own any more, and still has its history.
    if (slug === undefined || (data ?? lessonChecks ?? lessonQuizzes) === undefined) continue;
    nodes[slug] = {
      ...(data ?? { hintLevel: 0 }),
      checkHistory: lessonChecks ?? [],
      ...(lessonQuizzes === undefined ? {} : { quizAttempts: lessonQuizzes }),
    };
  }

  const named = <A extends object>(
    rows: ReadonlyArray<{ seq: number; lesson_id: string; data: string }>,
    decode: (value: unknown) => A,
  ) =>
    rows.flatMap((row) => {
      const nodeSlug = names.slugOf(row.lesson_id);
      if (nodeSlug === undefined) return [];
      const entry = parseRow(row.data, (value) => decode({ ...value, nodeSlug }));
      storedAt.set(entry, row.seq);
      return [entry];
    });
  const evidence = named(
    query(
      db,
      `SELECT * FROM (
        SELECT seq, lesson_id, evidence AS data FROM history
        WHERE evidence IS NOT NULL ORDER BY seq DESC LIMIT ?
      ) ORDER BY seq`,
      window.evidence,
    ),
    evidenceCodec.decode,
  );
  const mistakes = named(query(db, "SELECT * FROM mistakes ORDER BY seq"), mistakeCodec.decode);
  const disputes = named(query(db, "SELECT * FROM disputes ORDER BY seq"), disputeCodec.decode);

  const routes = query<{ data: string }>(db, "SELECT data FROM routes ORDER BY seq").flatMap(
    (row) => parseRow(row.data, (stored) => readRoute(names, stored)) ?? [],
  );
  const [stateRow] = query<{ data: string }>(db, "SELECT data FROM state");
  const { activeRoute, ...state } = parseRow(stateRow?.data ?? "{}", (value) =>
    stateCodec.decode(readState(names, value)),
  );
  return {
    uid,
    courseId,
    rev,
    lessons,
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

const readState = (names: LessonNames, stored: Json): Json => {
  const { activeRoute, lastSessionHandoff, ...rest } = swap(
    stored,
    "activeLessonId",
    "activeNodeSlug",
    names.slugOf,
  );
  const handoff = swap((lastSessionHandoff ?? {}) as Json, "lessonId", "nodeSlug", names.slugOf);
  const route = swap((activeRoute ?? {}) as Json, "goalId", "goalSlug", names.slugOf);
  return {
    ...rest,
    ...(handoff.nodeSlug === undefined ? {} : { lastSessionHandoff: handoff }),
    ...(route.goalSlug === undefined && route.routeId === undefined ? {} : { activeRoute: route }),
  };
};

const storeState = (names: LessonNames, { progress, routes }: LearnProgressRecords): Json => {
  const state = stateCodec.encode({
    activeNodeSlug: progress.activeNodeSlug,
    depth: progress.depth,
    lastSessionHandoff: progress.lastSessionHandoff,
    lastActiveAt: progress.lastActiveAt,
    introSeenAt: progress.introSeenAt,
    activeRoute: routes.active,
  }) as Json;
  return swapInside(
    swapInside(
      swap(state, "activeNodeSlug", "activeLessonId", names.idOf),
      "lastSessionHandoff",
      (handoff) => swap(handoff, "nodeSlug", "lessonId", names.idOf),
    ),
    "activeRoute",
    (route) => swap(route, "goalSlug", "goalId", names.idOf),
  );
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

/**
 * Puts a check, its quiz answers and its evidence in one row when the lesson and moment fit and
 * nothing else could be meant. The order of each of the three lists stays as it was.
 */
const joinHistory = (
  lessons: ReadonlyMap<string, LessonHistory>,
  evidence: ReadonlyArray<{ readonly lessonId: string; readonly entry: LearnEvidenceEntry }>,
): ReadonlyArray<HistoryRow> => {
  const rows: Array<HistoryRow> = [];
  const next = new Map<string, { check: number; quiz: number }>();
  const position = (lessonId: string) => {
    const found = next.get(lessonId) ?? { check: 0, quiz: 0 };
    next.set(lessonId, found);
    return found;
  };
  /** The only entry of that moment, unless it or a later one already has its row. */
  const onlyAt = <A extends { readonly ranAt: string }>(
    entries: ReadonlyArray<A>,
    at: string,
    from: number,
  ) => {
    const index = entries.findIndex((entry) => entry.ranAt === at);
    const only = index >= from && !entries.some((entry, i) => i !== index && entry.ranAt === at);
    return only ? index : undefined;
  };
  const addQuizzes = (lessonId: string, until: number) => {
    const done = position(lessonId);
    const quizzes = lessons.get(lessonId)?.quizzes ?? [];
    for (; done.quiz < until; done.quiz++) {
      const quiz = quizzes[done.quiz]!;
      rows.push({ lessonId, at: quiz.ranAt, quiz });
    }
  };
  const addChecks = (lessonId: string, until: number, last?: LearnEvidenceEntry) => {
    const done = position(lessonId);
    const { checks = [], quizzes = [] } = lessons.get(lessonId) ?? {};
    for (; done.check < until; done.check++) {
      const check = checks[done.check]!;
      const row = {
        lessonId,
        at: check.ranAt,
        check,
        ...(last === undefined || done.check < until - 1 ? {} : { evidence: last }),
      };
      const quizAt =
        onlyAt(checks, check.ranAt, 0) === undefined
          ? undefined
          : onlyAt(quizzes, check.ranAt, done.quiz);
      if (quizAt === undefined) {
        rows.push(row);
        continue;
      }
      addQuizzes(lessonId, quizAt);
      rows.push({ ...row, quiz: quizzes[quizAt] });
      done.quiz = quizAt + 1;
    }
  };

  const isOfCheck = (entry: LearnEvidenceEntry) =>
    entry.kind === "check_result" || entry.kind === "transfer_attempt";
  const evidenceKey = (lessonId: string, entry: LearnEvidenceEntry) =>
    `${lessonId} ${entry.observedAt}`;
  const perMoment = new Map<string, number>();
  for (const { lessonId, entry } of evidence) {
    if (!isOfCheck(entry)) continue;
    const key = evidenceKey(lessonId, entry);
    perMoment.set(key, (perMoment.get(key) ?? 0) + 1);
  }
  for (const { lessonId, entry } of evidence) {
    const checkAt =
      isOfCheck(entry) && perMoment.get(evidenceKey(lessonId, entry)) === 1
        ? onlyAt(lessons.get(lessonId)?.checks ?? [], entry.observedAt, position(lessonId).check)
        : undefined;
    if (checkAt === undefined) rows.push({ lessonId, at: entry.observedAt, evidence: entry });
    else addChecks(lessonId, checkAt + 1, entry);
  }
  for (const [lessonId, { checks, quizzes }] of lessons) {
    addChecks(lessonId, checks.length);
    addQuizzes(lessonId, quizzes.length);
  }
  return rows;
};

const without = <A>(entries: ReadonlyArray<A> | undefined, known: ReadonlyArray<A> | undefined) => {
  const seen = new Set(known);
  return (entries ?? []).filter((entry) => !seen.has(entry));
};

/**
 * Stores what `after` changed in `before`, which must come from {@link readView} in the same
 * transaction: a record that is still the same object is unchanged, and one with a known id
 * replaces its row. History only grows.
 */
const writeRecords = (
  db: NodeSqlite.DatabaseSync,
  names: LessonNames,
  before: LearnProgressRecords,
  after: LearnProgressRecords,
) => {
  const putLesson = db.prepare(
    "INSERT INTO progress (lesson_id, data) VALUES (?, ?) ON CONFLICT (lesson_id) DO UPDATE SET data = excluded.data",
  );
  const lessons = new Map<string, LessonHistory>();
  for (const [slug, node] of Object.entries(after.progress.nodes)) {
    const known = before.progress.nodes[slug];
    if (node === known) continue;
    const lessonId = names.idOf(slug);
    const { checkHistory, quizAttempts, ...data } = node;
    const stored = swapInside(lessonCodec.encode(data) as Json, "twinRep", (twin) =>
      swap(twin, "nodeSlug", "lessonId", names.idOf),
    );
    putLesson.run(lessonId, JSON.stringify(stored));
    lessons.set(lessonId, {
      checks: without(checkHistory, known?.checkHistory),
      quizzes: without(quizAttempts, known?.quizAttempts),
    });
  }
  const reset = db.prepare("DELETE FROM progress WHERE lesson_id = ?");
  for (const slug of Object.keys(before.progress.nodes)) {
    if (after.progress.nodes[slug] === undefined) reset.run(names.idOf(slug));
  }

  const addHistory = db.prepare(
    "INSERT INTO history (lesson_id, at, checked, quiz, evidence) VALUES (?, ?, ?, ?, ?)",
  );
  const withoutLesson = (record: unknown) => {
    const { nodeSlug: _nodeSlug, ...rest } = record as Json;
    return JSON.stringify(rest);
  };
  const evidence = without(after.progress.evidence, before.progress.evidence);
  for (const row of joinHistory(
    lessons,
    evidence.map((entry) => ({ lessonId: names.idOf(entry.nodeSlug), entry })),
  )) {
    addHistory.run(
      row.lessonId,
      row.at,
      row.check === undefined ? null : JSON.stringify(checkCodec.encode(row.check)),
      row.quiz === undefined ? null : JSON.stringify(quizCodec.encode(row.quiz)),
      row.evidence === undefined ? null : withoutLesson(evidenceCodec.encode(row.evidence)),
    );
  }

  const putAll = <A extends { readonly id: string; readonly nodeSlug: string }>(
    table: "mistakes" | "disputes",
    known: ReadonlyArray<A> | undefined,
    entries: ReadonlyArray<A> | undefined,
    encode: (entry: A) => unknown,
  ) => {
    const add = db.prepare(`INSERT INTO ${table} (lesson_id, data) VALUES (?, ?)`);
    const change = db.prepare(`UPDATE ${table} SET lesson_id = ?, data = ? WHERE seq = ?`);
    for (const entry of without(entries, known)) {
      const previous = known?.find((candidate) => candidate.id === entry.id);
      const seq = previous === undefined ? undefined : storedAt.get(previous);
      const values = [names.idOf(entry.nodeSlug), withoutLesson(encode(entry))] as const;
      if (seq === undefined) add.run(...values);
      else change.run(...values, seq);
    }
  };
  putAll("mistakes", before.progress.mistakes, after.progress.mistakes, mistakeCodec.encode);
  putAll("disputes", before.progress.disputes, after.progress.disputes, disputeCodec.encode);

  if (after.routes.routes !== before.routes.routes) {
    db.exec("DELETE FROM routes");
    const addRoute = db.prepare("INSERT INTO routes (data) VALUES (?)");
    for (const route of after.routes.routes) {
      addRoute.run(JSON.stringify(storeRoute(names, route)));
    }
  }
  db.prepare(
    "INSERT INTO state (id, data) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data",
  ).run(JSON.stringify(storeState(names, after)));
};

const writeSummary = (
  db: NodeSqlite.DatabaseSync,
  names: LessonNames,
  progress: LearnProgress,
  overview: LearnProgressOverview,
  savedAt: string,
) => {
  const resultSlugs = query<{ lesson_id: string }>(
    db,
    "SELECT lesson_id FROM progress UNION SELECT lesson_id FROM history",
  ).flatMap((row) => names.slugOf(row.lesson_id) ?? []);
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

/** Makes the lessons of the file follow the course map. */
export const syncLessons = (
  db: NodeSqlite.DatabaseSync,
  map: ReadonlyArray<LearnMapLesson>,
): void => {
  const matches = matchLessons(readLessons(db), map);
  const rev = readHead(db).rev + 1;
  for (const { known, replaces } of matches) {
    if (known !== undefined && replaces !== undefined) replaceLesson(db, replaces.id, known.id);
  }
  // A name can go from one lesson to another, and only one current lesson may have it at a time.
  db.prepare("UPDATE lessons SET removed_rev = ? WHERE removed_rev IS NULL").run(rev);
  const keep = db.prepare(
    "UPDATE lessons SET slug = ?, removed_rev = NULL, map_id = ? WHERE id = ?",
  );
  for (const { known, mapId, newId, slug } of matches) {
    if (known === undefined) {
      addLesson(db, { id: newId, slug, mapId, addedRev: rev });
    } else {
      keep.run(slug, mapId ?? null, known.id);
      addName(db, slug, known.id);
    }
  }
};

/** Puts a lesson in the place of one without results, which only routes and the like can name. */
const replaceLesson = (db: NodeSqlite.DatabaseSync, from: string, to: string) => {
  for (const table of ["routes", "state", "progress"]) {
    db.prepare(`UPDATE ${table} SET data = replace(data, ?, ?)`).run(from, to);
  }
  db.prepare("DELETE FROM lesson_names WHERE lesson_id = ?").run(from);
  db.prepare("DELETE FROM lessons WHERE id = ?").run(from);
};

const addName = (db: NodeSqlite.DatabaseSync, slug: string, lessonId: string) =>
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
  addName(db, lesson.slug, id);
};

export const createTables = (
  db: NodeSqlite.DatabaseSync,
  course: { readonly uid: string; readonly courseId: string; readonly version: number },
) => {
  db.exec(TABLES);
  db.prepare("INSERT INTO course (id, uid, course_id, version, rev) VALUES (1, ?, ?, ?, 0)").run(
    course.uid,
    course.courseId,
    course.version,
  );
  writeSummary(
    db,
    nameLessons([]),
    EMPTY_RECORDS.progress,
    { title: "", finished: 0, total: 0 },
    "",
  );
};

/** The end of every save: the changed rows, the summary, and `rev` + 1. */
export const writeSave = (
  db: NodeSqlite.DatabaseSync,
  before: LearnProgressRecords,
  after: LearnProgressRecords,
  overview: LearnProgressOverview,
  savedAt: string,
) => {
  const names = nameLessons(readLessons(db));
  writeRecords(db, names, before, after);
  writeSummary(db, names, after.progress, overview, savedAt);
  db.exec("UPDATE course SET rev = rev + 1");
};

/** The first place where two JSON values differ, as a path without the values. */
const firstDifference = (a: unknown, b: unknown, path = "$"): string | undefined => {
  if (Object.is(a, b)) return undefined;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return path;
  if (Array.isArray(a) !== Array.isArray(b)) return path;
  const left = a as Json;
  const right = b as Json;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const difference = firstDifference(left[key], right[key], `${path}.${key}`);
    if (difference !== undefined) return difference;
  }
  return undefined;
};

export const requireSame = (before: unknown, after: unknown) => {
  const path = firstDifference(before, after);
  if (path !== undefined) throw new ProgressMismatchError({ path });
};

/** The old JSON of both files. Today's app writes some lists even when they are empty. */
const comparable = ({ progress, routes }: LearnProgressRecords) => {
  const {
    mistakes = [],
    evidence = [],
    disputes = [],
    nodes,
    ...rest
  } = progressCodec.encode(progress) as Json & { nodes: Record<string, Json> };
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

const mentionedSlugs = ({ progress, routes }: LearnProgressRecords) => [
  ...Object.keys(progress.nodes),
  ...Object.values(progress.nodes).flatMap((node) => node.twinRep?.nodeSlug ?? []),
  ...[progress.activeNodeSlug, progress.lastSessionHandoff?.nodeSlug].flatMap((slug) => slug ?? []),
  ...[progress.mistakes, progress.evidence, progress.disputes].flatMap((entries) =>
    (entries ?? []).map((entry) => entry.nodeSlug),
  ),
  ...routes.routes.flatMap((route) => [...route.steps, ...[route.goalSlug ?? []].flat()]),
  ...(routes.active?.kind === "goal" ? [routes.active.goalSlug] : []),
];

/** Fills a new file with the old JSON, and fails unless the file gives back every field of it. */
export const importRecords = (
  db: NodeSqlite.DatabaseSync,
  records: LearnProgressRecords,
  overview: LearnProgressOverview,
  savedAt: string,
) => {
  const known = new Set(readLessons(db).map((lesson) => lesson.slug));
  for (const slug of new Set(mentionedSlugs(records))) {
    if (!known.has(slug)) addLesson(db, { slug, addedRev: 0, removedRev: 0 });
  }
  writeSave(db, EMPTY_RECORDS, records, overview, savedAt);
  requireSame(comparable(records), comparable(readView(db, FULL_HISTORY)));
};

/** Everything the learner owns, row by row; an update must bring all of it across. */
export const readLearnerData = (db: NodeSqlite.DatabaseSync) => {
  const rows = (sql: string) =>
    query<Json>(db, sql).map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([column, value]) => [
          column,
          ["data", "checked", "quiz", "evidence"].includes(column) && typeof value === "string"
            ? parseRow(value, (parsed) => parsed)
            : value,
        ]),
      ),
    );
  return {
    course: rows("SELECT uid, course_id FROM course"),
    lessons: rows("SELECT * FROM lessons ORDER BY id"),
    names: rows("SELECT * FROM lesson_names ORDER BY slug, lesson_id"),
    progress: rows("SELECT * FROM progress ORDER BY lesson_id"),
    history: rows("SELECT * FROM history ORDER BY seq"),
    mistakes: rows("SELECT * FROM mistakes ORDER BY seq"),
    disputes: rows("SELECT * FROM disputes ORDER BY seq"),
    routes: rows("SELECT * FROM routes ORDER BY seq"),
    state: rows("SELECT * FROM state"),
  };
};
