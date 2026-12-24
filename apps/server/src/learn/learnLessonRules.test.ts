import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";

import {
  checkLessonIds,
  findLessonByName,
  type LearnMapLesson,
  matchLessons,
  splitLessonId,
} from "./learnLessonRules.ts";
import { createTables, readLessons, syncLessons } from "./learnProgressRows.ts";

/** What a save does with the map. */
const sync = (db: NodeSqlite.DatabaseSync, map: ReadonlyArray<LearnMapLesson>) => {
  syncLessons(db, map);
  db.exec("UPDATE course SET rev = rev + 1");
};

/** A course whose first map had `names` without ids. Lessons are called by their first name. */
const makeCourse = (...names: ReadonlyArray<string>) => {
  const db = new NodeSqlite.DatabaseSync(":memory:");
  createTables(db, { uid: "uid", courseId: "course", version: 1 });
  sync(
    db,
    names.map((slug) => ({ slug })),
  );
  const originalNameById = new Map(readLessons(db).map((lesson) => [lesson.id, lesson.slug]));
  const idOf = (name: string) =>
    [...originalNameById].find(([, originalName]) => originalName === name)?.[0] ?? name;
  const toMap = (lessons: Record<string, string | undefined>): ReadonlyArray<LearnMapLesson> =>
    Object.entries(lessons).map(([slug, name]) => ({
      slug,
      id: name === undefined ? undefined : idOf(name),
    }));
  return {
    db,
    idOf,
    study: (slug: string) => {
      const lesson = readLessons(db).find((known) => !known.removed && known.slug === slug);
      db.prepare("INSERT OR REPLACE INTO progress (lesson_id, data) VALUES (?, ?)").run(
        lesson!.id,
        `{"hintLevel":0,"of":"${slug}"}`,
      );
    },
    /** Gives the course a new map, each name with the lesson whose id it has. */
    edit: (lessons: Record<string, string | undefined>) => sync(db, toMap(lessons)),
    check: (lessons: Record<string, string | undefined>) =>
      checkLessonIds(readLessons(db), toMap(lessons)),
    /** Which lesson each name is now. */
    lessons: () =>
      Object.fromEntries(
        readLessons(db)
          .filter((lesson) => !lesson.removed)
          .map((lesson) => [lesson.slug, originalNameById.get(lesson.id) ?? "new"]),
      ),
  };
};

const NEW_ID = "0b9f6f0e-3f0a-4a55-9a0e-0d3f6a3c1c11";

describe("which lesson a name of the map is", () => {
  it("follows a rename by its id, also through a chain of names", () => {
    const course = makeCourse("a", "b", "c");
    course.study("a");
    course.study("b");
    course.edit({ b: "a", d: "b", c: undefined });
    expect(course.lessons()).toEqual({ b: "a", d: "b", c: "c" });
    expect(course.check({ b: "a", d: "b", c: undefined })).toEqual({ errors: [], warnings: [] });
    // Older texts still say "a"; "b" was two lessons, and is the one that has the name now.
    expect(findLessonByName(readLessons(course.db), "a")?.slug).toBe("b");
    expect(findLessonByName(readLessons(course.db), "b")?.id).toBe(course.idOf("a"));
  });

  it("brings a renamed lesson back when it gets its id again", () => {
    const course = makeCourse("a", "b");
    course.study("a");
    course.edit({ renamed: undefined, b: undefined });
    expect(course.lessons()).toEqual({ renamed: "new", b: "b" });
    const added = readLessons(course.db).find((lesson) => lesson.slug === "renamed")!;
    course.db.prepare("INSERT INTO routes (data) VALUES (?)").run(`{"stepIds":["${added.id}"]}`);
    const { warnings } = course.check({ renamed: undefined, b: undefined });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain(`maybe to "renamed"? Then give it back this ID`);
    expect(warnings[0]?.message).toContain(course.idOf("a"));

    course.edit({ renamed: "a", b: undefined });
    expect(course.lessons()).toEqual({ renamed: "a", b: "b" });
    expect(readLessons(course.db)).toHaveLength(2);
    expect(course.db.prepare("SELECT data FROM routes").get()?.data).toBe(
      `{"stepIds":["${course.idOf("a")}"]}`,
    );
  });

  it("never gives results of one name to another that was studied too", () => {
    const course = makeCourse("a");
    course.study("a");
    course.edit({ renamed: undefined });
    course.study("renamed");
    course.edit({ renamed: "a" });
    expect(course.lessons()).toEqual({ renamed: "new" });
    expect(course.check({ renamed: "a" }).errors).toMatchObject([
      { code: "wrong_lesson_id", nodeSlug: "renamed" },
    ]);
  });

  it("trusts the name when an id is copied, invented or on the wrong lesson", () => {
    const course = makeCourse("a", "b", "c");
    course.edit({ a: "a", b: "a", c: NEW_ID, d: "a", e: "e", f: NEW_ID });
    expect(course.lessons()).toEqual({ a: "a", b: "b", c: "c", d: "new", e: "new", f: "new" });
    expect(
      course.check({ a: "a", b: "a", c: "b", e: "e" }).errors.map((issue) => issue.nodeSlug),
    ).toEqual(["b", "c", "e"]);
    course.edit({ a: "b", b: "a" });
    expect(course.lessons()).toEqual({ a: "a", b: "b" });
  });

  it("knows a removed lesson again by its name, unless two lessons had it", () => {
    const course = makeCourse("a", "b");
    course.study("a");
    course.edit({ b: undefined });
    expect(course.lessons()).toEqual({ b: "b" });
    course.edit({ a: undefined, b: undefined });
    expect(course.lessons()).toEqual({ a: "a", b: "b" });
    course.edit({ b: "a", c: "b" });
    course.edit({ d: undefined });
    course.edit({ b: undefined, c: undefined });
    expect(course.lessons()).toEqual({ b: "new", c: "b" });
  });

  it("keeps the id of a lesson that came with one", () => {
    const course = makeCourse("a");
    course.edit({ a: undefined, split: splitLessonId(`patch-${NEW_ID.toUpperCase()}`) });
    expect(readLessons(course.db).map((lesson) => lesson.id)).toEqual([course.idOf("a"), NEW_ID]);
  });

  it("asks about a lost lesson only when another came at the same time", () => {
    const course = makeCourse("a", "b", "unread");
    course.study("a");
    expect(course.check({ b: undefined, unread: undefined }).warnings).toEqual([]);
    expect(course.check({ b: undefined, later: undefined }).warnings).toHaveLength(1);
  });
});

const makeRandom = (seed: number) => {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    chance: (probability: number) => next() < probability,
    pick: <A>(items: ReadonlyArray<A>) => items[Math.floor(next() * items.length)],
    shuffle: <A>(items: ReadonlyArray<A>) =>
      items
        .map((item) => ({ item, order: next() }))
        .toSorted((a, b) => a.order - b.order)
        .map(({ item }) => item),
  };
};

const openMemoryDb = () => {
  const db = new NodeSqlite.DatabaseSync(":memory:");
  createTables(db, { uid: "uid", courseId: "course", version: 1 });
  return db;
};
const currentIds = (db: NodeSqlite.DatabaseSync) =>
  Object.fromEntries(
    readLessons(db)
      .filter((lesson) => !lesson.removed)
      .map((lesson) => [lesson.slug, lesson.id]),
  );
const addResult = (db: NodeSqlite.DatabaseSync, id: string) =>
  db.prepare("INSERT OR IGNORE INTO progress (lesson_id, data) VALUES (?, '{}')").run(id);
const resultIds = (db: NodeSqlite.DatabaseSync) =>
  db
    .prepare("SELECT lesson_id FROM progress ORDER BY lesson_id")
    .all()
    .map((row) => row.lesson_id);

describe("random histories of a map", () => {
  it("a tutor who keeps ids on renames never moves or hides a result", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = makeRandom(seed);
      const db = openMemoryDb();
      let nextLessonNumber = 0;
      /** The lessons as the tutor means them; `id` is learned from the file. */
      let course: Array<{ name: string; id?: string; written: boolean }> = [];
      const removed: Array<{ name: string; id: string }> = [];
      const slugOwnerCount = new Map<string, number>();
      const recordSlugOwner = (name: string) =>
        slugOwnerCount.set(name, (slugOwnerCount.get(name) ?? 0) + 1);
      const nextFreshSlug = () => `lesson-${++nextLessonNumber}`;
      for (let step = 0; step < 12; step++) {
        const freed: string[] = [];
        for (const lesson of random.shuffle(course)) {
          if (lesson.written && random.chance(0.3)) {
            const old = lesson.name;
            lesson.name = (random.chance(0.6) ? freed.pop() : undefined) ?? nextFreshSlug();
            recordSlugOwner(lesson.name);
            freed.push(old);
          } else if (random.chance(0.1) && freed.length === 0) {
            course = course.filter((other) => other !== lesson);
            removed.push({ name: lesson.name, id: lesson.id! });
          } else if (random.chance(0.2)) {
            lesson.written = !lesson.written;
          }
        }
        const restoredLesson = random.chance(0.4) ? removed.pop() : undefined;
        if (
          restoredLesson !== undefined &&
          !course.some((lesson) => lesson.name === restoredLesson.name)
        ) {
          // Without its id, only a name that never meant another lesson brings it back.
          const written = slugOwnerCount.get(restoredLesson.name) !== 1 || random.chance(0.5);
          course.push({ ...restoredLesson, written });
        }
        for (let added = 0; added < (step === 0 ? 5 : 1); added++) {
          const name = nextFreshSlug();
          recordSlugOwner(name);
          course.push({ name, written: false });
        }
        course = random.shuffle(course);
        const map = course.map(({ id, name, written }) => ({
          slug: name,
          id: written ? id : undefined,
        }));

        const expected = course.map(({ id, name }) => [name, id ?? "new"]);
        const known = new Set(readLessons(db).map((lesson) => lesson.id));
        sync(db, map);
        const now = currentIds(db);
        const label = `seed ${seed}, step ${step}`;
        expect(
          course.map(({ name }) => [name, known.has(now[name]!) ? now[name] : "new"]),
          label,
        ).toEqual(expected);
        for (const lesson of course) lesson.id = now[lesson.name]!;
        expect(checkLessonIds(readLessons(db), map).errors, label).toEqual([]);
        // Reading it again changes nothing, also without the memory of the last map.
        const lessonsWithoutMapIds = readLessons(db).map((lesson) => ({
          ...lesson,
          mapId: "forgotten",
        }));
        expect(
          Object.fromEntries(
            matchLessons(lessonsWithoutMapIds, map).map((match) => [match.slug, match.known?.id]),
          ),
          label,
        ).toEqual(now);
        for (const lesson of course) if (random.chance(0.4)) addResult(db, lesson.id!);
      }
      db.close();
    }
  });

  it("any map at all gives each name one lesson and keeps every result", () => {
    const names = ["a", "b", "c", "d", "e"];
    for (let seed = 1; seed <= 300; seed++) {
      const random = makeRandom(seed);
      const db = openMemoryDb();
      for (let step = 0; step < 10; step++) {
        const ids = [...readLessons(db).map((lesson) => lesson.id), NEW_ID, "not-an-id", undefined];
        const map = random
          .shuffle(names)
          .filter(() => random.chance(0.7))
          .map((slug) => ({ slug, id: random.pick(ids) }));
        const results = resultIds(db);
        sync(db, map);
        const now = currentIds(db);
        const label = `seed ${seed}, step ${step}`;
        expect(Object.keys(now).sort(), label).toEqual(map.map((lesson) => lesson.slug).sort());
        expect(new Set(Object.values(now)).size, label).toBe(map.length);
        expect(resultIds(db), label).toEqual(results);
        sync(db, map);
        expect(currentIds(db), label).toEqual(now);
        for (const id of Object.values(now)) if (random.chance(0.3)) addResult(db, id);
      }
      db.close();
    }
  });
});
