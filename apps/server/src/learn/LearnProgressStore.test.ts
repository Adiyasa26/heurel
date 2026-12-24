// oxlint-disable effecttsgo/node-builtin-import -- real files, second processes and a killed one are what these tests are about
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@heurel/shared/HostProcess";
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";

import { exportLearnCourse } from "../../scripts/learn-progress-to-json.ts";
import {
  importedCourse,
  makeCourse,
  SAMPLE_IMPORT,
  SAMPLE_MAP,
  SAMPLE_OVERVIEW,
  SAMPLE_RECORDS,
} from "./__fixtures__/learnProgressRecords.ts";
import { importAndSave, startWriter, WRITER_SAVES } from "./__fixtures__/learnProgressWriter.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import {
  FULL_HISTORY,
  type LearnProgressRecords,
  type LearnProgressView,
} from "./learnProgressRows.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";

const testLayer = Layer.mergeAll(LearnProgressStore.layer, LearnOverlayService.layer).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const updateProgress = (update: (current: LearnProgressView) => LearnProgressRecords) => ({
  map: SAMPLE_MAP,
  update: (current: LearnProgressView) =>
    Result.succeed({
      records: update(current),
      overview: SAMPLE_OVERVIEW,
      value: undefined,
    }),
});

const setHandoff = (summary: string) =>
  updateProgress(({ progress, routes }) => ({
    progress: {
      ...progress,
      lastSessionHandoff: { nodeSlug: "intro", summary, updatedAt: "2026-05-02T10:00:00.000Z" },
    },
    routes,
  }));

const EVERYONE = "*S-1-1-0";

/** Runs `use` while nobody may create a file in `folder`. */
const withoutWritePermission = <A, E, R>(folder: string, use: Effect.Effect<A, E, R>) => {
  const setWritable = Effect.fnUntraced(function* (writable: boolean) {
    if ((yield* HostProcess.Platform) !== "win32") {
      return NodeFS.chmodSync(folder, writable ? 0o755 : 0o555);
    }
    const change = writable ? ["/remove:d", EVERYONE] : ["/deny", `${EVERYONE}:(WD,AD)`];
    NodeChildProcess.execFileSync("icacls", [folder, ...change], { stdio: "ignore" });
  });
  return Effect.acquireUseRelease(
    setWritable(false),
    () => use,
    () => setWritable(true),
  );
};

/** Every statement after opening sees a disk without room for one more page. */
const fillDisk = () => {
  const exec = NodeSqlite.DatabaseSync.prototype.exec;
  return vi.spyOn(NodeSqlite.DatabaseSync.prototype, "exec").mockImplementation(function (
    this: NodeSqlite.DatabaseSync,
    sql,
  ) {
    exec.call(this, sql);
    if (sql.startsWith("BEGIN")) exec.call(this, "PRAGMA max_page_count = 1");
  });
};

it.layer(testLayer)("LearnProgressStore", (it) => {
  describe("import", () => {
    it.effect("gives back every field, and the script brings the course back to the old JSON", () =>
      Effect.gen(function* () {
        const { file, folder, root, store } = yield* importedCourse;
        const view = yield* store.read(file, FULL_HISTORY);
        expect(view?.progress).toEqual(SAMPLE_RECORDS.progress);
        expect(view?.routes).toEqual(SAMPLE_RECORDS.routes);
        // The check of 10:05, its quiz answers and its evidence are one row.
        const db = LearnProgressStore.openProgressFile(file, "rw");
        const joined = db
          .prepare(
            "SELECT count(*) AS n FROM history WHERE checked NOTNULL AND quiz NOTNULL AND evidence NOTNULL",
          )
          .get();
        db.close();
        expect(joined?.n).toBe(1);

        NodeFS.writeFileSync(
          NodePath.join(root, ".heurel-learn", "identity.json"),
          JSON.stringify({ version: 3, createdAt: "2026-04-01T10:00:00.000Z", later: true }),
        );
        const overlay = yield* LearnOverlayService.LearnOverlayService;
        const today = yield* overlay.resolveWorkspace(root);
        // The lock: an app from before the file cannot open the course at all.
        expect((yield* Effect.exit(overlay.readIdentity(today)))._tag).toBe("Failure");

        // A link that leads back into the course is no place for its copy.
        const link = NodePath.join(folder, "link");
        NodeFS.symlinkSync(root, link, "junction");
        const intoCourse = exportLearnCourse({ course: root, target: NodePath.join(link, "old") });
        expect(yield* Effect.flip(intoCourse)).toMatchObject({ reason: "overlap" });
        const { leftOut, target } = yield* exportLearnCourse({
          course: root,
          target: NodePath.join(folder, "old"),
        });
        expect(leftOut).toEqual([]);
        const old = yield* overlay.resolveWorkspace(target);
        expect(yield* overlay.readIdentity(old)).toEqual({
          version: 2,
          courseId: "sample",
          courseUid: "uid-sample",
          createdAt: "2026-04-01T10:00:00.000Z",
        });
        expect(yield* overlay.readProgress(old, "sample")).toEqual(SAMPLE_RECORDS.progress);
        expect(yield* overlay.readRoutes(old, "sample")).toEqual({
          status: "ok",
          routes: SAMPLE_RECORDS.routes,
        });
        expect(NodeFS.existsSync(NodePath.join(old.dataDir, "progress.sqlite"))).toBe(false);
        expect(NodeFS.existsSync(file)).toBe(true);
      }),
    );

    it.effect("undoes everything when one field would come back different", () =>
      Effect.gen(function* () {
        const { file } = yield* makeCourse;
        const store = yield* LearnProgressStore.LearnProgressStore;
        const { nodes } = SAMPLE_RECORDS.progress;
        const intro = nodes.intro!;
        // JSON has no negative zero.
        const changed = { ...intro, fsrs: { ...intro.fsrs!, stability: -0 } };
        const progress = { ...SAMPLE_RECORDS.progress, nodes: { ...nodes, intro: changed } };
        const error = yield* Effect.flip(
          store.importCourse(file, { ...SAMPLE_IMPORT, records: { ...SAMPLE_RECORDS, progress } }),
        );
        expect(error).toMatchObject({
          _tag: "LearnProgressUpdateError",
          cause: { path: "$.nodes.intro.fsrs.stability" },
        });
        expect(yield* store.head(file)).toBeUndefined();
        expect(yield* store.importCourse(file, SAMPLE_IMPORT)).toBe(true);
      }),
    );
  });

  describe("save", () => {
    it.effect("a reset lesson keeps its history and nothing else", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        const { loops } = SAMPLE_RECORDS.progress.nodes;
        const studied = {
          hintLevel: 2 as const,
          lastCheck: loops!.lastCheck,
          readAt: "2026-05-02T10:00:00.000Z",
        };
        // A name that every JavaScript object seems to have.
        const map = [...SAMPLE_MAP, { slug: "constructor" }];
        yield* store.save(file, {
          ...updateProgress(({ progress, routes }) => ({
            progress: {
              ...progress,
              nodes: {
                ...progress.nodes,
                intro: { ...progress.nodes.intro!, ...studied },
                constructor: { ...studied, checkHistory: [] },
              },
            },
            routes,
          })),
          map,
        });
        const { view } = yield* store.save(file, {
          ...updateProgress(({ progress, routes }) => ({
            // What "Redo cluster" does.
            progress: {
              ...progress,
              nodes: { loops: progress.nodes.loops!, history: progress.nodes.history! },
            },
            routes,
          })),
          map,
        });
        expect(view.progress.nodes).toEqual({
          loops,
          history: SAMPLE_RECORDS.progress.nodes.history,
          intro: {
            hintLevel: 0,
            checkHistory: SAMPLE_RECORDS.progress.nodes.intro!.checkHistory,
          },
        });
      }),
    );

    it.effect("keeps the whole history and changes a mistake in its place", () =>
      Effect.gen(function* () {
        const { file, folder, root, store } = yield* importedCourse;
        const [first, second] = SAMPLE_RECORDS.progress.mistakes!;
        for (let index = 0; index < 25; index++) {
          yield* store.save(
            file,
            updateProgress(({ progress, routes }) => {
              const loops = progress.nodes.loops!;
              const check = { ranAt: `later-${index}`, passed: true };
              // Like today's writer, which drops what is older than its limit.
              const checkHistory = [...loops.checkHistory, check].slice(-20);
              const mistakes = progress.mistakes!.map((mistake) =>
                mistake.id === first!.id ? { ...mistake, cleanReps: index } : mistake,
              );
              return {
                progress: {
                  ...progress,
                  nodes: { ...progress.nodes, loops: { ...loops, checkHistory } },
                  mistakes,
                },
                routes,
              };
            }),
          );
        }
        const recent = yield* store.read(file);
        expect(recent?.progress.nodes.loops?.checkHistory).toHaveLength(20);
        const { leftOut } = yield* exportLearnCourse({
          course: root,
          target: NodePath.join(folder, "old"),
        });
        expect(leftOut).toEqual(["9 older checks"]);
        const view = yield* store.read(file, FULL_HISTORY);
        expect(view?.progress.nodes.loops?.checkHistory).toEqual([
          ...SAMPLE_RECORDS.progress.nodes.loops!.checkHistory,
          ...Array.from({ length: 25 }, (_, index) => ({ ranAt: `later-${index}`, passed: true })),
        ]);
        expect(view?.progress.mistakes).toEqual([{ ...first, cleanReps: 24 }, second]);
        expect(view?.progress.evidence).toEqual(SAMPLE_RECORDS.progress.evidence);
        expect((yield* store.head(file))?.summary).toMatchObject({
          title: "Sample course",
          finished: 1,
          activeLesson: { slug: "loops", title: "Loops" },
          handoff: "Stopped at quotes",
        });
      }),
    );

    it.effect("writes nothing when the change is refused, and never makes a file unasked", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        const before = NodeFS.readFileSync(file);
        const refused = store.save(file, { map: [], update: () => Result.fail("no" as const) });
        expect(yield* Effect.flip(refused)).toBe("no");
        expect(NodeFS.readFileSync(file).equals(before)).toBe(true);

        NodeFS.rmSync(file);
        const error = yield* Effect.flip(store.save(file, setHandoff("new")));
        expect(error._tag).toBe("LearnProgressMissingError");
        expect(NodeFS.existsSync(file)).toBe(false);
      }),
    );

    it.effect("hides results while another lesson has the name, and loses none of them", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        const imported = yield* store.read(file, FULL_HISTORY);
        const loopsId = imported?.lessons.find((lesson) => lesson.slug === "loops")?.id;
        const [firstRoute] = SAMPLE_RECORDS.routes.routes;
        const route = { ...firstRoute!, id: "route-3", steps: ["intro"] };
        const shortened = { ...firstRoute!, id: "route-4" };
        const handOffLoops = updateProgress(({ progress, routes }) => ({
          progress: {
            ...progress,
            lastSessionHandoff: { ...progress.lastSessionHandoff!, nodeSlug: "loops" },
          },
          routes,
        }));
        yield* store.save(file, handOffLoops);
        yield* store.save(
          file,
          updateProgress(({ progress, routes }) => ({
            progress,
            routes: { ...routes, routes: [...routes.routes, shortened] },
          })),
        );
        const changeRoutes = updateProgress(({ progress, routes }) => ({
          progress: { ...progress, lastActiveAt: "2026-05-02T10:00:00.000Z" },
          routes: {
            ...routes,
            routes: [
              ...routes.routes.map((old) => ({
                ...old,
                name: `${old.name} again`,
                ...(old.id === shortened.id ? { steps: ["intro"] } : {}),
              })),
              route,
            ],
          },
        }));
        const otherLoops = { slug: "loops", id: "0b9f6f0e-3f0a-4a55-9a0e-0d3f6a3c1c11" };
        const keepRecords = updateProgress(({ progress, routes }) => ({ progress, routes }));
        yield* store.save(file, { ...keepRecords, map: [{ slug: "intro" }] });
        const { view: hidden } = yield* store.save(file, {
          ...changeRoutes,
          map: [{ slug: "intro" }, otherLoops],
        });
        expect(hidden.progress.nodes.loops).toBeUndefined();
        expect(hidden.progress.mistakes).toEqual([SAMPLE_RECORDS.progress.mistakes![1]]);
        expect(hidden.routes.routes[0]?.steps).toEqual(["intro"]);
        expect(hidden.routes.routes[0]?.goalSlug).toBeUndefined();
        expect(hidden.routes.active).toBeUndefined();
        expect(hidden.progress.activeNodeSlug).toBeUndefined();
        expect(hidden.progress.lastSessionHandoff).toBeUndefined();

        yield* store.save(file, {
          ...keepRecords,
          map: [{ slug: "intro" }, otherLoops, { slug: "repeats", id: loopsId }],
        });
        const view = yield* store.read(file, FULL_HISTORY);
        const { loops } = SAMPLE_RECORDS.progress.nodes;
        expect(view?.progress.nodes.repeats).toEqual({
          ...loops,
          twinRep: { ...loops!.twinRep, nodeSlug: "repeats" },
        });
        expect(view?.progress.mistakes?.[0]?.nodeSlug).toBe("repeats");
        expect(view?.routes.routes[0]).toMatchObject({
          name: "Short way again",
          steps: ["intro", "repeats"],
          goalSlug: "repeats",
        });
        const changedRoute = view?.routes.routes.find(({ id }) => id === shortened.id);
        expect(changedRoute?.steps).toEqual(["intro"]);
        expect(changedRoute?.goalSlug).toBeUndefined();
        expect(view?.routes.active).toEqual({ kind: "goal", goalSlug: "repeats" });
        expect(view?.progress).toMatchObject({
          activeNodeSlug: "repeats",
          lastSessionHandoff: { nodeSlug: "repeats", summary: "Stopped at quotes" },
          lastActiveAt: "2026-05-02T10:00:00.000Z",
        });
      }),
    );

    it.effect("waits for a file in use, and says why it gave up", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        const other = LearnProgressStore.openProgressFile(file, "rw");
        other.exec("BEGIN EXCLUSIVE");
        const refused = yield* Effect.forkChild(Effect.flip(store.save(file, setHandoff("one"))));
        yield* TestClock.adjust("4 seconds");
        expect(yield* Fiber.join(refused)).toMatchObject({ reason: "busy" });

        const waiting = yield* Effect.forkChild(store.save(file, setHandoff("two")));
        yield* TestClock.adjust("1 second");
        other.exec("ROLLBACK");
        other.close();
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(waiting);
        const view = yield* store.read(file);
        expect(view?.progress.lastSessionHandoff?.summary).toBe("two");
      }),
    );

    it.effect("keeps the old progress on a full disk", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        const view = yield* store.read(file, FULL_HISTORY);
        const large = updateProgress(({ progress, routes }) => ({
          progress: {
            ...progress,
            nodes: {
              ...progress.nodes,
              unread: {
                hintLevel: 0,
                checkHistory: [{ ranAt: "x", passed: false, misconceptionTag: "x".repeat(50_000) }],
              },
            },
          },
          routes,
        }));
        {
          using _disk = fillDisk();
          const failed = yield* Effect.forkChild(Effect.flip(store.save(file, large)));
          yield* TestClock.adjust("4 seconds");
          expect(yield* Fiber.join(failed)).toMatchObject({ reason: "disk-full" });
        }
        expect(yield* store.read(file, FULL_HISTORY)).toEqual(view);
      }),
    );
  });

  describe("what is wrong with the file", () => {
    const readOutcome = (file: string) =>
      Effect.gen(function* () {
        const store = yield* LearnProgressStore.LearnProgressStore;
        const reading = yield* Effect.forkChild(Effect.result(store.read(file)));
        yield* TestClock.adjust("4 seconds");
        const result = yield* Fiber.join(reading);
        return Result.isFailure(result) ? result.failure._tag : result.success;
      });

    it.effect("a missing or empty file is no file; a hidden or broken one is an error", () =>
      Effect.gen(function* () {
        const { file, folder, root } = yield* importedCourse;
        const good = NodeFS.readFileSync(file);
        const broken = {
          "not a database": Buffer.from("x".repeat(4_096)),
          "cut off": good.subarray(0, 4_096 * 3),
          "a page of zeros": Buffer.concat([good.subarray(0, 4_096), Buffer.alloc(4_096 * 14)]),
        };
        for (const [name, bytes] of Object.entries(broken)) {
          NodeFS.writeFileSync(file, bytes);
          expect(yield* readOutcome(file), name).toBe("LearnProgressDamagedError");
          // Reading never repairs or removes it.
          expect(NodeFS.readFileSync(file).equals(bytes), name).toBe(true);
        }
        const other = new NodeSqlite.DatabaseSync(NodePath.join(folder, "other.sqlite"));
        other.exec("CREATE TABLE cookies (id)");
        other.close();
        expect(yield* readOutcome(NodePath.join(folder, "other.sqlite"))).toBe(
          "LearnProgressDamagedError",
        );
        NodeFS.writeFileSync(file, "");
        expect(yield* readOutcome(file)).toBeUndefined();
        NodeFS.rmSync(file);
        expect(yield* readOutcome(file)).toBeUndefined();
        // Like a drive that is not connected.
        NodeFS.renameSync(root, `${root}-moved`);
        expect(yield* readOutcome(file)).toBe("LearnProgressUnavailableError");
      }),
    );

    it.effect("a folder without write permission or a missing one is never a missing file", () =>
      Effect.gen(function* () {
        const { file, root } = yield* makeCourse;
        const store = yield* LearnProgressStore.LearnProgressStore;
        const importing = Effect.gen(function* () {
          const failed = yield* Effect.forkChild(
            Effect.flip(store.importCourse(file, SAMPLE_IMPORT)),
          );
          yield* TestClock.adjust("4 seconds");
          return yield* Fiber.join(failed);
        });
        const folder = NodePath.dirname(file);
        expect(yield* withoutWritePermission(folder, importing)).toMatchObject({
          _tag: "LearnProgressUnavailableError",
          reason: "no-permission",
        });
        expect(NodeFS.readdirSync(folder)).toEqual([]);
        NodeFS.rmdirSync(folder);
        expect(yield* importing).toMatchObject({
          _tag: "LearnProgressUnavailableError",
          reason: "failed",
        });
        expect(NodeFS.readdirSync(root)).toEqual([]);
      }).pipe(Effect.scoped),
    );

    it.effect("a file without write permission is not saved to and stays readable", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        NodeFS.chmodSync(file, 0o444);
        yield* Effect.addFinalizer(() => Effect.sync(() => NodeFS.chmodSync(file, 0o644)));
        const saving = yield* Effect.forkChild(Effect.flip(store.save(file, setHandoff("no"))));
        yield* TestClock.adjust("4 seconds");
        expect(yield* Fiber.join(saving)).toMatchObject({ reason: "no-permission" });
        expect((yield* store.read(file))?.progress.activeNodeSlug).toBe("loops");
      }).pipe(Effect.scoped),
    );
  });

  describe("a newer version of the file", () => {
    it.effect("opens the sample of every version there was", () =>
      Effect.gen(function* () {
        const store = yield* LearnProgressStore.LearnProgressStore;
        for (const sample of ["progress-v1.sql"]) {
          const { file } = yield* makeCourse;
          const db = LearnProgressStore.openProgressFile(file, "rwc");
          db.exec(
            NodeFS.readFileSync(NodePath.join(import.meta.dirname, "__fixtures__", sample), "utf8"),
          );
          db.close();
          yield* store.updateFormat(file);
          const view = yield* store.read(file, FULL_HISTORY);
          expect(view, sample).toMatchObject({ uid: "uid-sample", courseId: "sample", rev: 1 });
          expect(view?.progress, sample).toEqual(SAMPLE_RECORDS.progress);
          expect(view?.routes, sample).toEqual(SAMPLE_RECORDS.routes);
        }
      }),
    );

    const addNotes = "ALTER TABLE lessons ADD COLUMN note TEXT";
    const migrationStep = (sql: string): LearnProgressStore.LearnProgressStep => ({
      version: 2,
      run: (db) => db.exec(sql),
      expect: ({ lessons = [], ...tables }) => ({
        ...tables,
        lessons: lessons.map((lesson) => ({ ...lesson, note: null })),
      }),
    });
    const storeWithMigration = (sql: string) =>
      LearnProgressStore.makeWithSteps([migrationStep(sql)]);

    it.effect("undoes a step that leaves a file this Heurel cannot read", () =>
      Effect.gen(function* () {
        const { file } = yield* importedCourse;
        const before = NodeFS.readFileSync(file);
        const app = LearnProgressStore.makeWithSteps([
          {
            version: 2,
            run: (db) => db.exec("CREATE TABLE notes (text TEXT); DROP TABLE mistakes"),
            expect: ({ mistakes: _mistakes, ...tables }) => ({ ...tables, notes: [] }),
          },
        ]);
        expect(yield* Effect.flip(app.updateFormat(file))).toMatchObject({
          _tag: "LearnProgressUpdateError",
          cause: { errcode: 1 },
        });
        expect(NodeFS.readFileSync(file).equals(before)).toBe(true);
      }),
    );

    it.effect("checks every one of several steps against the format of that step", () =>
      Effect.gen(function* () {
        const { file, store } = yield* importedCourse;
        // Version 3 has no such column and another name for a table that version 2 still had.
        const renameNote: LearnProgressStore.LearnProgressStep = {
          version: 3,
          run: (db) => db.exec("ALTER TABLE lessons RENAME COLUMN note TO remark"),
          expect: ({ lessons = [], ...tables }) => ({
            ...tables,
            lessons: lessons.map(({ note, ...lesson }) => ({ ...lesson, remark: note })),
          }),
        };
        const before = NodeFS.readFileSync(file);
        const losing = migrationStep(`${addNotes}; DELETE FROM mistakes WHERE seq = 2`);
        const losingApp = LearnProgressStore.makeWithSteps([losing, renameNote]);
        expect(yield* Effect.flip(losingApp.updateFormat(file))).toMatchObject({
          _tag: "LearnProgressUpdateError",
          cause: { path: "$.mistakes.1" },
        });
        expect(NodeFS.readFileSync(file).equals(before)).toBe(true);

        const app = LearnProgressStore.makeWithSteps([migrationStep(addNotes), renameNote]);
        yield* app.updateFormat(file);
        expect((yield* app.read(file, FULL_HISTORY))?.progress).toEqual(SAMPLE_RECORDS.progress);
        expect((yield* store.head(file))?.version).toBe(3);

        NodeFS.writeFileSync(file, "");
        expect(yield* Effect.flip(app.updateFormat(file))).toMatchObject({
          _tag: "LearnProgressMissingError",
        });
      }),
    );

    it.effect(
      "changes nothing when a step fails or loses something, and a corrected one works",
      () =>
        Effect.gen(function* () {
          const { file, store } = yield* importedCourse;
          const before = NodeFS.readFileSync(file);
          for (const [sql, cause] of [
            ["ALTER TABLE lesons ADD COLUMN note TEXT", { errcode: 1 }],
            [`${addNotes}; DELETE FROM mistakes WHERE seq = 2`, { path: "$.mistakes.1" }],
          ] as const) {
            const error = yield* Effect.flip(storeWithMigration(sql).updateFormat(file));
            expect(error).toMatchObject({ _tag: "LearnProgressUpdateError", cause });
          }
          {
            using _disk = fillDisk();
            const filling = `${addNotes}; UPDATE lessons SET note = hex(randomblob(90000))`;
            const failed = yield* Effect.forkChild(
              Effect.flip(storeWithMigration(filling).updateFormat(file)),
            );
            yield* TestClock.adjust("4 seconds");
            expect(yield* Fiber.join(failed)).toMatchObject({ reason: "disk-full" });
          }
          expect(NodeFS.readFileSync(file).equals(before)).toBe(true);

          const app = storeWithMigration(addNotes);
          expect(yield* Effect.flip(app.read(file))).toMatchObject({ version: 1, supported: 2 });
          yield* app.updateFormat(file);
          yield* app.updateFormat(file);
          expect((yield* app.read(file, FULL_HISTORY))?.progress).toEqual(SAMPLE_RECORDS.progress);

          // An app that only knows version 1 still reads the summary, and writes nothing.
          const updated = NodeFS.readFileSync(file);
          expect((yield* store.head(file))?.summary.title).toBe("Sample course");
          for (const operation of [
            store.read(file),
            store.save(file, setHandoff("old app")),
            store.updateFormat(file),
          ]) {
            expect(yield* Effect.flip(operation)).toMatchObject({
              _tag: "LearnProgressVersionError",
              version: 2,
            });
          }
          expect(NodeFS.readFileSync(file).equals(updated)).toBe(true);
        }),
    );
  });
});

describe("LearnProgressStore with real processes", () => {
  it.live("imports once when three apps open the course, and none loses a save", () =>
    Effect.gen(function* () {
      const { file } = yield* makeCourse;
      const store = yield* LearnProgressStore.LearnProgressStore;
      const writers = yield* Effect.all([startWriter(file, "a"), startWriter(file, "b")], {
        concurrency: 2,
      });
      for (const writer of writers) writer.go();
      const here = yield* importAndSave(file, "here");
      const results = yield* Effect.forEach(writers, (writer) =>
        Effect.promise(() => writer.result),
      );
      expect(results.map((result) => result.code)).toEqual([0, 0]);
      const imports = [`imported:${here}`, ...results.map((result) => result.output)];
      expect(imports.filter((text) => text.includes("imported:true"))).toHaveLength(1);

      const view = yield* store.read(file, FULL_HISTORY);
      expect(view?.rev).toBe(1 + 3 * WRITER_SAVES);
      expect(view?.progress.nodes.unread?.checkHistory.map((check) => check.ranAt).sort()).toEqual(
        ["a", "b", "here"]
          .flatMap((name) => Array.from({ length: WRITER_SAVES }, (_, i) => `${name}-${i}`))
          .sort(),
      );
      expect(view?.progress.nodes.loops).toEqual(SAMPLE_RECORDS.progress.nodes.loops);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("an app killed in the middle of a save leaves the progress from before it", () =>
    Effect.gen(function* () {
      const { file, store } = yield* importedCourse;
      const before = yield* store.read(file, FULL_HISTORY);
      const crash = `
          const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]);
          db.exec("PRAGMA cache_size = 1; BEGIN IMMEDIATE; UPDATE progress SET data = '{}'");
          const add = db.prepare("INSERT INTO routes (data) VALUES (?)");
          for (let i = 0; i < 200; i++) add.run("x".repeat(4000));
          process.kill(process.pid, "SIGKILL");`;
      const child = NodeChildProcess.spawnSync(process.execPath, ["-e", crash, file]);
      expect(child.status).not.toBe(0);
      // The save was half written into the file itself.
      expect(NodeFS.statSync(`${file}-journal`).size).toBeGreaterThan(0);
      expect(NodeFS.statSync(file).size).toBeGreaterThan(200_000);
      expect(yield* store.read(file, FULL_HISTORY)).toEqual(before);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );
});
