// oxlint-disable effecttsgo/node-builtin-import -- the tests damage, move and copy real course files
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import {
  importedCourse,
  SAMPLE_MAP,
  SAMPLE_OVERVIEW,
  SAMPLE_RECORDS,
} from "./__fixtures__/learnProgressRecords.ts";
import { startWriter } from "./__fixtures__/learnProgressWriter.ts";
import { FULL_HISTORY } from "./learnProgressRows.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";
import * as LearnSafetyCopies from "./LearnSafetyCopies.ts";

const testLayer = Layer.mergeAll(LearnProgressStore.layer, LearnSafetyCopies.layer).pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "heurel-learn-copies-" }).pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

const setup = Effect.gen(function* () {
  const copies = yield* LearnSafetyCopies.LearnSafetyCopies;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const { file, folder, root, store } = yield* importedCourse;
  const course = { file, workspaceRoot: root };
  const saveHandoff = (summary: string) =>
    store.save(file, {
      map: SAMPLE_MAP,
      update: ({ progress, routes }) =>
        Result.succeed({
          records: {
            progress: {
              ...progress,
              lastSessionHandoff: {
                nodeSlug: "intro",
                summary,
                updatedAt: "2026-05-02T10:00:00.000Z",
              },
            },
            routes,
          },
          overview: SAMPLE_OVERVIEW,
          value: undefined,
        }),
    });
  const courseLocation = { uid: "uid-sample", workspaceRoot: root };
  const savedHandoffs = Effect.map(copies.list(courseLocation), (found) =>
    found.map(({ head }) => head.summary.handoff),
  );
  const unfinishedFiles = () =>
    NodeFS.readdirSync(NodePath.join(baseDir, "learn-backups", ".unfinished"));
  return {
    copies,
    course,
    courseLocation,
    file,
    folder,
    root,
    savedHandoffs,
    saveHandoff,
    store,
    unfinishedFiles,
  };
});

describe("LearnSafetyCopies", () => {
  it.effect("keeps the newest progress outside the course, whatever happens to its folder", () =>
    Effect.gen(function* () {
      const { copies, course, courseLocation, file, folder, root, saveHandoff, store } =
        yield* setup;
      for (const summary of ["one", "two", "three"]) {
        yield* saveHandoff(summary);
        yield* copies.copyInBackground(course);
      }
      // Runs after the copies above, which it would otherwise share the file with.
      yield* copies.copyNow(course);
      const newest = yield* store.read(file, { history: FULL_HISTORY });

      const git = (...args: ReadonlyArray<string>) =>
        NodeChildProcess.execFileSync("git", ["-C", root, ...args]);
      NodeFS.writeFileSync(NodePath.join(root, ".gitignore"), ".heurel-learn\n");
      git("init", "-q");
      git("clean", "-fdxq");
      expect(NodeFS.existsSync(file)).toBe(false);

      const [copy, ...older] = yield* copies.list(courseLocation);
      expect(older).toEqual([]);
      expect(yield* store.read(copy!.file, { history: FULL_HISTORY })).toEqual(newest);
      expect(newest?.progress.nodes).toEqual(SAMPLE_RECORDS.progress.nodes);
      expect(yield* copies.newestRev(courseLocation)).toBe(newest?.rev);

      // Another folder with the same course has its own copies; both are found by the course.
      const moved = NodePath.join(folder, "moved");
      expect(yield* copies.newestRev({ ...courseLocation, workspaceRoot: moved })).toBeUndefined();
      expect(yield* copies.list({ uid: courseLocation.uid })).toHaveLength(1);
      expect(yield* copies.list({ workspaceRoot: root })).toHaveLength(1);
      expect(yield* copies.list({ workspaceRoot: moved })).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("keeps one copy a day for seven days with changes, and the special ones for ever", () =>
    Effect.gen(function* () {
      const { copies, course, savedHandoffs, saveHandoff } = yield* setup;
      yield* saveHandoff("before the update");
      yield* copies.copyNow(course, "update");
      for (let day = 1; day <= 9; day++) {
        for (const time of ["morning", "evening"]) {
          yield* saveHandoff(`day ${day} ${time}`);
          yield* copies.copyNow(course);
        }
        yield* TestClock.adjust(day === 4 ? "20 days" : "1 day");
      }
      expect(yield* savedHandoffs).toEqual([
        ...[9, 8, 7, 6, 5, 4, 3].map((day) => `day ${day} evening`),
        "before the update",
      ]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("keeps later results when an old course folder is put back", () =>
    Effect.gen(function* () {
      const { copies, course, file, savedHandoffs, saveHandoff } = yield* setup;
      const old = NodeFS.readFileSync(file);
      yield* saveHandoff("later");
      yield* saveHandoff("latest");
      yield* copies.copyNow(course);
      NodeFS.writeFileSync(file, old);
      yield* saveHandoff("on the old results");
      yield* copies.copyNow(course);
      yield* copies.copyNow(course);
      expect(yield* savedHandoffs).toEqual(["latest", "on the old results"]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("keeps both when an old course folder reaches the same number of saves again", () =>
    Effect.gen(function* () {
      const { copies, course, file, savedHandoffs, saveHandoff } = yield* setup;
      const old = NodeFS.readFileSync(file);
      yield* saveHandoff("first time");
      yield* copies.copyNow(course);
      yield* copies.copyNow(course);
      NodeFS.writeFileSync(file, old);
      yield* saveHandoff("second time");
      yield* copies.copyNow(course);
      // Two at the same moment, like a second click on an answer.
      yield* copies.copyNow(course, "question");
      yield* copies.copyNow(course, "question");
      expect((yield* savedHandoffs).toSorted()).toEqual([
        "first time",
        "second time",
        "second time",
        "second time",
      ]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("finds the copies next to files that are not ours", () =>
    Effect.gen(function* () {
      const { copies, course, courseLocation, saveHandoff } = yield* setup;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      yield* saveHandoff("safe");
      yield* copies.copyNow(course);
      const backups = NodePath.join(baseDir, "learn-backups");
      NodeFS.writeFileSync(NodePath.join(backups, "stray"), "");
      NodeFS.writeFileSync(NodePath.join(backups, courseLocation.uid, "desktop.ini"), "");
      for (const search of [
        { uid: courseLocation.uid },
        { workspaceRoot: courseLocation.workspaceRoot },
        {},
      ]) {
        expect(yield* copies.list(search)).toHaveLength(1);
      }
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("a short error during a copy is no damage", () =>
    Effect.gen(function* () {
      const { copies, course, savedHandoffs, saveHandoff, unfinishedFiles } = yield* setup;
      yield* saveHandoff("good");
      const failedOnce = yield* Deferred.make<void>();
      const prepare = NodeSqlite.DatabaseSync.prototype.prepare;
      {
        using _disk = vi
          .spyOn(NodeSqlite.DatabaseSync.prototype, "prepare")
          .mockImplementation(function (this: NodeSqlite.DatabaseSync, sql) {
            const statement = prepare.call(this, sql);
            if (sql.startsWith("VACUUM INTO") && !Deferred.isDoneUnsafe(failedOnce)) {
              vi.spyOn(statement, "run").mockImplementation((target) => {
                NodeFS.writeFileSync(String(target), "half a cop");
                Deferred.doneUnsafe(failedOnce, Effect.void);
                throw Object.assign(new Error("disk I/O error"), { errcode: 10 });
              });
            }
            return statement;
          });
        const copying = yield* Effect.forkChild(copies.copyNow(course));
        yield* Deferred.await(failedOnce);
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(copying);
      }
      expect(yield* savedHandoffs).toEqual(["good"]);
      expect(unfinishedFiles()).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("damage that only the copy shows is damage of the course file", () =>
    Effect.gen(function* () {
      const { copies, course, file, savedHandoffs, saveHandoff, unfinishedFiles } = yield* setup;
      yield* saveHandoff("good");
      yield* copies.copyNow(course);
      // SQLite can copy this row, and Heurel cannot use it.
      const db = LearnProgressStore.openProgressFile(file, "rw");
      db.exec("UPDATE course SET uid = '../elsewhere'");
      db.close();
      expect(yield* Effect.flip(copies.copyNow(course))).toMatchObject({
        _tag: "LearnProgressDamagedError",
        path: file,
      });
      expect(yield* savedHandoffs).toEqual(["good"]);
      expect(unfinishedFiles()).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("a damaged file or a full disk never replaces a good copy", () =>
    Effect.gen(function* () {
      const { copies, course, file, savedHandoffs, saveHandoff, unfinishedFiles } = yield* setup;
      yield* saveHandoff("good");
      yield* copies.copyNow(course);
      yield* saveHandoff("newer");

      const vacuumStarted = yield* Deferred.make<void>();
      const prepare = NodeSqlite.DatabaseSync.prototype.prepare;
      {
        using _disk = vi
          .spyOn(NodeSqlite.DatabaseSync.prototype, "prepare")
          .mockImplementation(function (this: NodeSqlite.DatabaseSync, sql) {
            const statement = prepare.call(this, sql);
            if (sql.startsWith("VACUUM INTO")) {
              vi.spyOn(statement, "run").mockImplementation((target) => {
                NodeFS.writeFileSync(String(target), "half a cop");
                Deferred.doneUnsafe(vacuumStarted, Effect.void);
                throw Object.assign(new Error("database or disk is full"), { errcode: 13 });
              });
            }
            return statement;
          });
        const failed = yield* Effect.forkChild(Effect.flip(copies.copyNow(course)));
        yield* Deferred.await(vacuumStarted);
        yield* TestClock.adjust("4 seconds");
        expect(yield* Fiber.join(failed)).toMatchObject({ reason: "disk-full" });
      }
      expect(yield* savedHandoffs).toEqual(["good"]);
      expect(unfinishedFiles()).toEqual([]);

      // Damage in a page that no ordinary read of the summary touches.
      const bytes = NodeFS.readFileSync(file);
      bytes.fill(0xff, bytes.length - 4_096);
      NodeFS.writeFileSync(file, bytes);
      expect(yield* Effect.flip(copies.copyNow(course))).toMatchObject({
        _tag: "LearnProgressDamagedError",
      });
      expect(yield* savedHandoffs).toEqual(["good"]);
      expect(unfinishedFiles()).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("a folder copied during saves holds one whole save or is known to be damaged", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const { copies, file, folder, store } = yield* setup;
      const writer = yield* startWriter(file, "app");
      writer.go();
      const targets = Array.from({ length: 12 }, (_, index) =>
        NodePath.join(folder, `copy-${index}`),
      );
      for (const target of targets) {
        // Lets the saves of the other process and this one's copies alternate.
        yield* store.head(file);
        const data = NodePath.join(target, ".heurel-learn");
        NodeFS.mkdirSync(data, { recursive: true });
        NodeFS.copyFileSync(file, NodePath.join(data, "progress.sqlite"));
        // Fails when the save was over by then.
        yield* Effect.ignore(
          fileSystem.copyFile(`${file}-journal`, NodePath.join(data, "progress.sqlite-journal")),
        );
      }
      expect((yield* Effect.promise(() => writer.result)).code).toBe(0);
      expect((yield* store.read(file))?.progress.nodes.unread?.checkHistory).toHaveLength(20);

      for (const target of targets) {
        const copied = NodePath.join(target, ".heurel-learn", "progress.sqlite");
        const checked = yield* Effect.result(
          copies.copyNow({ file: copied, workspaceRoot: target }),
        );
        if (Result.isFailure(checked)) {
          expect(checked.failure._tag).toBe("LearnProgressDamagedError");
          continue;
        }
        const view = yield* store.read(copied, { history: FULL_HISTORY });
        const saves = view!.rev - 1;
        expect((view?.progress.nodes.unread?.checkHistory ?? []).map((c) => c.ranAt)).toEqual(
          Array.from({ length: saves }, (_, index) => `app-${index}`),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );
});
