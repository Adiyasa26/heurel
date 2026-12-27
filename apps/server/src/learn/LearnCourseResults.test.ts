// oxlint-disable effecttsgo/node-builtin-import -- the tests damage, move and copy real course folders
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { LEARN_START_FROM_ZERO, type LearnTreeSnapshot } from "@heurel/contracts/learn";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { SAMPLE_RECORDS } from "./__fixtures__/learnProgressRecords.ts";
import { withoutWritePermission } from "./__fixtures__/withoutWritePermission.ts";
import * as LearnCourseResults from "./LearnCourseResults.ts";
import { type LearnError, toLearnRpcError } from "./LearnErrors.ts";
import { LearnProgressFile, LearnRoutesFile } from "./LearnOverlayService.ts";
import * as LearnProgressStore from "./LearnProgressStore.ts";
import { FULL_HISTORY } from "./learnProgressRows.ts";
import * as LearnSafetyCopies from "./LearnSafetyCopies.ts";
import * as LearnService from "./LearnService.ts";

const encodeProgress = Schema.encodeSync(LearnProgressFile);
const encodeRoutes = Schema.encodeSync(LearnRoutesFile);

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

/** Ends like a killed app: from one step on, nothing reaches the disk any more. */
interface Stop {
  readonly step: number;
  readonly when: "before" | "after";
  stepsDone: number;
  happened: boolean;
}

const stoppingFileSystem = (stop: Stop) => {
  const killed = Effect.suspend(() => {
    stop.happened = true;
    return Effect.die("the app was killed");
  });
  const step = <A, E, R>(change: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const isLast = stop.stepsDone === stop.step;
      if (stop.happened || (isLast && stop.when === "before")) return killed;
      stop.stepsDone++;
      return isLast ? Effect.andThen(change, killed) : change;
    });
  return Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) => ({
      ...real,
      copy: (...args) => step(real.copy(...args)),
      copyFile: (...args) => step(real.copyFile(...args)),
      makeDirectory: (...args) => step(real.makeDirectory(...args)),
      remove: (...args) => step(real.remove(...args)),
      rename: (...args) => step(real.rename(...args)),
      writeFile: (...args) => step(real.writeFile(...args)),
      writeFileString: (...args) => step(real.writeFileString(...args)),
    })),
  );
};

/** Another program has the files named `name` open. */
const lockedFile = (name: string) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) => ({
      ...real,
      readFileString: (file, ...args) =>
        NodePath.basename(file) === name
          ? Effect.fail(
              PlatformError.systemError({
                _tag: "Busy",
                module: "FileSystem",
                method: "readFileString",
                cause: Object.assign(new Error("in use"), { code: "EBUSY" }),
              }),
            )
          : real.readFileString(file, ...args),
    })),
  );

/** Runs one Heurel from its start to its end on the data folder `home`. */
const inApp =
  (home: string, fileSystem?: ReturnType<typeof stoppingFileSystem>) =>
  <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | LearnService.LearnService
      | LearnCourseResults.LearnCourseResults
      | LearnProgressStore.LearnProgressStore
      | LearnSafetyCopies.LearnSafetyCopies
    >,
  ) =>
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          LearnService.layer,
          LearnCourseResults.layer,
          LearnProgressStore.layer,
          LearnSafetyCopies.layer,
        ).pipe(
          Layer.provide(ServerConfig.layerTest(process.cwd(), home)),
          Layer.provide(fileSystem ?? Layer.empty),
          Layer.provide(platform),
        ),
        { local: true },
      ),
    );

const temporaryFolder = Effect.acquireRelease(
  Effect.sync(() =>
    NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-results-"))),
  ),
  (folder) => Effect.sync(() => NodeFS.rmSync(folder, { recursive: true, force: true })),
);

const write = (file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text);
};

const writeMap = (root: string, slugs: ReadonlyArray<string>) =>
  write(
    NodePath.join(root, "course", "tree.json"),
    JSON.stringify({ id: "sample", title: "Sample", nodes: slugs.map((slug) => ({ slug })) }),
  );

const dataOf = (root: string) => NodePath.join(root, ".heurel-learn");
const fileOf = (root: string) => NodePath.join(dataOf(root), "progress.sqlite");
const LESSONS = ["intro", "loops", "unread"];
const DAMAGED = "SQLite format 3\u0000 and then nonsense".repeat(400);

/** A course as the Heurel before `progress.sqlite` left it. */
const writeOldCourse = (root: string) => {
  writeMap(root, LESSONS);
  const { progress, routes } = SAMPLE_RECORDS;
  const data = dataOf(root);
  write(NodePath.join(data, "progress", "sample.json"), JSON.stringify(encodeProgress(progress)));
  write(NodePath.join(data, "routes", "sample.json"), JSON.stringify(encodeRoutes(routes)));
  write(
    NodePath.join(data, "identity.json"),
    JSON.stringify({ version: 2, courseId: "sample", courseUid: "uid-sample" }),
  );
};

const readOldFiles = (root: string) =>
  ["progress", "routes"].map((folder) =>
    NodeFS.readFileSync(NodePath.join(dataOf(root), folder, "sample.json"), "utf8"),
  );

const readIdentity = (root: string): Record<string, unknown> =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(dataOf(root), "identity.json"), "utf8"));

const open = Effect.fnUntraced(function* (root: string) {
  const learn = yield* LearnService.LearnService;
  return yield* learn.openCourse({ workspaceRoot: root, showsResultsIssue: true });
});

/** Everything the progress file has, or undefined without one. */
const saved = Effect.fnUntraced(function* (root: string) {
  const store = yield* LearnProgressStore.LearnProgressStore;
  const view = yield* store.read(fileOf(root), { history: FULL_HISTORY });
  return view && { progress: view.progress, routes: view.routes };
});

const markRead = Effect.fnUntraced(function* (root: string, nodeSlug: string, resultsKey?: string) {
  const learn = yield* LearnService.LearnService;
  return yield* learn.markRead({ workspaceRoot: root, nodeSlug, resultsKey });
});

/** What a client hears about an answer that was not saved. */
const problemOf = <A, R>(save: Effect.Effect<A, LearnError, R>) =>
  Effect.map(Effect.flip(save), (error) => toLearnRpcError(error).saveProblem);

/** Waits for the safety copy of now. */
const copyNow = Effect.fnUntraced(function* (root: string) {
  const copies = yield* LearnSafetyCopies.LearnSafetyCopies;
  yield* copies.copyNow({ file: fileOf(root), workspaceRoot: root });
});

const chooseSafetyCopy = Effect.fnUntraced(function* (root: string) {
  const learn = yield* LearnService.LearnService;
  const { choices, seen } = yield* learn.listResults({ workspaceRoot: root });
  const choiceId = choices.find(({ source }) => source === "safety-copy")!.id;
  yield* learn.chooseResults({ workspaceRoot: root, choiceId, seen });
});

/**
 * Kills an app before and after each step of `act`, each time with the same `prepare`d folders, and
 * lets the next app `check` what is left.
 */
const stoppedAfterEveryStep = <S, E1, E2, E3>(input: {
  readonly prepare: (folder: string) => Effect.Effect<S, E1>;
  readonly act: (
    prepared: S,
  ) => Effect.Effect<
    unknown,
    E2,
    | LearnService.LearnService
    | LearnProgressStore.LearnProgressStore
    | LearnSafetyCopies.LearnSafetyCopies
  >;
  readonly check: (prepared: S, home: string) => Effect.Effect<void, E3>;
}) =>
  Effect.gen(function* () {
    const folder = yield* temporaryFolder;
    const backup = yield* temporaryFolder;
    const home = NodePath.join(folder, "home");
    const prepared = yield* input.prepare(folder);
    NodeFS.cpSync(folder, backup, { recursive: true });
    let steps = 0;
    for (let isStopped = true; isStopped; steps++) {
      for (const when of ["before", "after"] as const) {
        const stop: Stop = { step: steps, when, stepsDone: 0, happened: false };
        yield* input.act(prepared).pipe(inApp(home, stoppingFileSystem(stop)), Effect.exit);
        isStopped = stop.happened;
        yield* input.check(prepared, home);
        NodeFS.rmSync(folder, { recursive: true });
        NodeFS.cpSync(backup, folder, { recursive: true });
      }
    }
    return steps;
  }).pipe(Effect.scoped);

// Live, because Windows keeps new files locked for a moment and the app then waits to try again.
describe("LearnCourseResults", () => {
  it.live("an app killed at any step of the import loses nothing and asks nothing", () =>
    Effect.gen(function* () {
      const complete = yield* Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const root = NodePath.join(folder, "course");
        writeOldCourse(root);
        return yield* Effect.andThen(open(root), saved(root)).pipe(
          inApp(NodePath.join(folder, "home")),
        );
      }).pipe(Effect.scoped);
      expect(complete?.progress.nodes).toEqual(SAMPLE_RECORDS.progress.nodes);

      const steps = yield* stoppedAfterEveryStep({
        prepare: (folder) =>
          Effect.sync(() => {
            const root = NodePath.join(folder, "course");
            writeOldCourse(root);
            return { root, before: readOldFiles(root) };
          }),
        act: ({ root }) => Effect.andThen(open(root), copyNow(root)),
        check: ({ before, root }, home) =>
          Effect.gen(function* () {
            const tree = yield* open(root);
            expect(tree.resultsIssue).toBeUndefined();
            expect(tree.courseUid).toBe("uid-sample");
            expect(yield* saved(root)).toEqual(complete);
            expect(readOldFiles(root)).toEqual(before);
            expect(readIdentity(root)).toMatchObject({ version: 3, courseUid: "uid-sample" });
          }).pipe(inApp(home)),
      });
      expect(steps).toBeGreaterThan(3);
    }),
  );

  it.live("an app killed at any step of an answer keeps every set of results", () =>
    Effect.gen(function* () {
      const steps = yield* stoppedAfterEveryStep({
        prepare: (folder) =>
          Effect.gen(function* () {
            const root = NodePath.join(folder, "course");
            writeOldCourse(root);
            yield* open(root);
            yield* markRead(root, "unread");
            yield* copyNow(root);
            const results = yield* saved(root);
            NodeFS.writeFileSync(fileOf(root), DAMAGED);
            return { root, results };
          }).pipe(inApp(NodePath.join(folder, "home"))),
        act: ({ root }) => Effect.andThen(chooseSafetyCopy(root), copyNow(root)),
        check: ({ results, root }, home) =>
          Effect.gen(function* () {
            const tree = yield* open(root);
            if (tree.resultsIssue !== undefined) {
              expect(tree.resultsIssue).toBe("results-missing");
              yield* chooseSafetyCopy(root);
            }
            expect(yield* saved(root)).toEqual(results);
          }).pipe(inApp(home)),
      });
      expect(steps).toBeGreaterThan(3);
    }),
  );

  it.live("Separate, killed at any step, leaves both courses with their results", () =>
    Effect.gen(function* () {
      const steps = yield* stoppedAfterEveryStep({
        prepare: (folder) =>
          Effect.gen(function* () {
            const original = NodePath.join(folder, "course");
            const copy = NodePath.join(folder, "copy");
            writeOldCourse(original);
            yield* open(original);
            NodeFS.cpSync(original, copy, { recursive: true });
            return { copy, original, results: yield* saved(original) };
          }).pipe(inApp(NodePath.join(folder, "home"))),
        act: ({ copy, original }) =>
          Effect.gen(function* () {
            const learn = yield* LearnService.LearnService;
            yield* learn.separateCourse({
              workspaceRoot: copy,
              courseUid: "uid-copy",
              courseId: "sample-copy",
              original: { courseUid: "uid-sample", workspaceRoot: original },
            });
            yield* copyNow(copy);
          }),
        check: ({ copy, original, results }, home) =>
          Effect.gen(function* () {
            const separated = yield* open(copy);
            expect(separated.resultsIssue).toBeUndefined();
            const { courseId, courseUid } = separated;
            expect(readIdentity(copy)).toMatchObject({ version: 3, courseId, courseUid });
            yield* markRead(copy, "unread");
            const kept = yield* open(original);
            expect(kept).toMatchObject({ courseUid: "uid-sample", courseId: "sample" });
            expect(kept.resultsIssue).toBeUndefined();
            expect(yield* saved(original)).toEqual(results);
          }).pipe(inApp(home)),
      });
      expect(steps).toBeGreaterThan(3);
    }),
  );

  const SITUATIONS: ReadonlyArray<{
    readonly name: string;
    /** Changes a course that was opened, studied and copied. `before` is its data from before that. */
    readonly change: (root: string, before: string) => void;
    readonly issue: "other-results" | "results-missing";
  }> = [
    {
      name: "the private folder is gone",
      change: (root) => NodeFS.rmSync(dataOf(root), { recursive: true }),
      issue: "results-missing",
    },
    {
      name: "only the progress file is gone",
      change: (root) => NodeFS.rmSync(fileOf(root)),
      issue: "results-missing",
    },
    {
      name: "the progress file is empty",
      change: (root) => NodeFS.writeFileSync(fileOf(root), ""),
      issue: "results-missing",
    },
    {
      name: "the progress file is damaged and its identity broken",
      change: (root) => {
        NodeFS.writeFileSync(fileOf(root), DAMAGED);
        NodeFS.writeFileSync(NodePath.join(dataOf(root), "identity.json"), "{");
      },
      issue: "results-missing",
    },
    {
      name: "the folder from before the first opening was put back",
      change: (root) => {
        NodeFS.rmSync(dataOf(root), { recursive: true });
        writeOldCourse(root);
      },
      issue: "other-results",
    },
    {
      name: "an older progress file was put back",
      change: (root, before) =>
        NodeFS.copyFileSync(NodePath.join(before, "progress.sqlite"), fileOf(root)),
      issue: "other-results",
    },
  ];
  it.live.each(SITUATIONS)("asks when $name, and a wrong answer can be changed", (situation) =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const app = inApp(NodePath.join(folder, "home"));
      writeOldCourse(root);
      const before = NodePath.join(folder, "before");
      const latest = yield* Effect.gen(function* () {
        yield* open(root);
        NodeFS.cpSync(dataOf(root), before, { recursive: true });
        yield* markRead(root, "unread");
        yield* copyNow(root);
        return yield* saved(root);
      }).pipe(app);
      situation.change(root, before);

      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const lookAt = () => learn.listResults({ workspaceRoot: root });
        const choose = Effect.fnUntraced(function* (choiceId: string) {
          const { seen } = yield* lookAt();
          return yield* learn.chooseResults({ workspaceRoot: root, choiceId, seen });
        });
        const tree = yield* open(root);
        expect(tree.resultsIssue).toBe(situation.issue);
        expect(
          (yield* learn.readNode({
            workspaceRoot: root,
            nodeSlug: "intro",
            showsResultsIssue: true,
          })).slug,
        ).toBe("intro");
        expect(yield* learn.getTree({ workspaceRoot: root }).pipe(Effect.flip)).toMatchObject({
          _tag: "LearnResultsIssueError",
        });
        expect(yield* markRead(root, "intro").pipe(Effect.flip)).toMatchObject({
          issue: situation.issue,
        });

        const first = yield* lookAt();
        const newest = first.choices.find(({ source }) => source === "safety-copy")!;
        expect(newest).toMatchObject({ title: "Sample", totalLessons: 3 });
        const started = yield* choose(LEARN_START_FROM_ZERO);
        expect(started.resultsIssue).toBeUndefined();
        expect((yield* saved(root))?.progress).toMatchObject({ nodes: {} });
        yield* markRead(root, "intro");
        expect(
          yield* learn
            .chooseResults({ workspaceRoot: root, choiceId: newest.id, seen: first.seen })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnResultsChangedError" });

        const ids = (yield* lookAt()).choices.map(({ id }) => id);
        expect(ids).toContain(newest.id);
        expect((yield* choose(newest.id)).resultsIssue).toBeUndefined();
        expect(yield* saved(root)).toEqual(latest);
        // The results that began from zero are kept, too.
        expect((yield* lookAt()).choices.length).toBeGreaterThan(first.choices.length);
      }).pipe(app);
      // The next app has nothing to ask.
      const later = yield* open(root).pipe(app);
      expect(later.resultsIssue).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.live("a course never gets the results of another one that had its folder", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const app = inApp(NodePath.join(folder, "home"));
      writeOldCourse(root);
      yield* Effect.andThen(open(root), copyNow(root)).pipe(app);

      yield* Effect.gen(function* () {
        NodeFS.rmSync(root, { recursive: true });
        writeMap(root, ["ownership", "borrowing", "lifetimes"]);
        const other = yield* open(root);
        expect(other.resultsIssue).toBeUndefined();
        expect(other.nodes.every(({ readAt }) => readAt === undefined)).toBe(true);
        yield* markRead(root, "ownership");
        expect((yield* open(root)).courseUid).not.toBe("uid-sample");

        // The same lessons can be the same course, and only the learner knows.
        NodeFS.rmSync(root, { recursive: true });
        writeMap(root, LESSONS);
        const same = yield* open(root);
        expect(same.resultsIssue).toBe("results-missing");
        expect(same.nodes.every(({ status }) => status !== "owned")).toBe(true);

        // With another answer it is a course of its own, and the results stay in the list.
        const learn = yield* LearnService.LearnService;
        const { choices, seen } = yield* learn.listResults({ workspaceRoot: root });
        const started = yield* learn.chooseResults({
          workspaceRoot: root,
          choiceId: LEARN_START_FROM_ZERO,
          seen,
        });
        expect(started.courseUid).not.toBe("uid-sample");
        const later = yield* learn.listResults({ workspaceRoot: root });
        expect(later.choices.map(({ id }) => id)).toEqual(
          expect.arrayContaining(choices.map(({ id }) => id)),
        );
      }).pipe(app);
    }).pipe(Effect.scoped),
  );

  it.live("a course that a newer Heurel saved can be read and is not changed", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const app = inApp(NodePath.join(folder, "home"));
      writeOldCourse(root);
      yield* open(root).pipe(app);
      const db = new NodeSqlite.DatabaseSync(fileOf(root));
      db.exec("UPDATE course SET version = 99");
      db.close();
      const file = NodeFS.readFileSync(fileOf(root));

      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        expect((yield* open(root)).resultsIssue).toBe("newer-app");
        expect(yield* markRead(root, "unread").pipe(Effect.flip)).toMatchObject({
          issue: "newer-app",
        });
        const { choices, seen } = yield* learn.listResults({ workspaceRoot: root });
        expect(choices).toEqual([]);
        yield* learn
          .chooseResults({ workspaceRoot: root, choiceId: LEARN_START_FROM_ZERO, seen })
          .pipe(Effect.flip);
      }).pipe(app);
      expect(NodeFS.readFileSync(fileOf(root)).equals(file)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live("an answer from before a choice is not saved in the results chosen since", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const app = inApp(NodePath.join(folder, "home"));
      writeOldCourse(root);
      const first = yield* open(root).pipe(
        Effect.tap(() => copyNow(root)),
        app,
      );
      NodeFS.rmSync(fileOf(root));

      const choose = Effect.fnUntraced(function* (source: "here" | "safety-copy") {
        const learn = yield* LearnService.LearnService;
        const { choices, seen } = yield* learn.listResults({ workspaceRoot: root });
        const choiceId = choices.find((choice) => choice.source === source)!.id;
        return yield* learn.chooseResults({ workspaceRoot: root, choiceId, seen });
      });
      // Two apps, as with two windows.
      const asked = yield* open(root).pipe(app);
      expect(asked.resultsIssue).toBe("results-missing");
      const chosen = yield* choose("safety-copy").pipe(app);
      yield* Effect.gen(function* () {
        for (const { resultsKey } of [first, asked]) {
          expect(resultsKey).toBeDefined();
          expect(yield* problemOf(markRead(root, "unread", resultsKey))).toBe("results-changed");
        }
        expect((yield* saved(root))?.progress.nodes.unread).toBeUndefined();

        const again = yield* choose("here");
        expect(yield* problemOf(markRead(root, "unread", chosen.resultsKey))).toBe(
          "results-changed",
        );
        const read = yield* markRead(root, "unread", again.resultsKey);
        expect(read.resultsKey).toBe(again.resultsKey);
        expect((yield* saved(root))?.progress.nodes.unread?.readAt).toBeDefined();

        // The other app can choose after this one looked and before it saves.
        const results = yield* LearnCourseResults.LearnCourseResults;
        const course = {
          map: LESSONS.map((slug) => ({ slug })),
          overview: () => ({ title: "Sample", finished: 0, total: 3 }),
        };
        const workspace = {
          root,
          courseDir: NodePath.join(root, "course"),
          dataDir: dataOf(root),
        };
        const state = yield* results.look(yield* results.find(workspace, undefined), course);
        yield* choose("safety-copy");
        const late = results.save(state, course, ({ progress, routes }) =>
          Result.succeed({ records: { progress, routes }, value: undefined }),
        );
        expect(yield* problemOf(late)).toBe("results-changed");
      }).pipe(app);
    }).pipe(Effect.scoped),
  );

  it.live("an answer waits while the course map cannot be read", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const map = NodePath.join(root, "course", "tree.json");
      writeOldCourse(root);
      yield* Effect.gen(function* () {
        yield* open(root);
        NodeFS.writeFileSync(map, '{ "nodes": [');
        expect(yield* problemOf(markRead(root, "unread"))).toBe("course-unreadable");
        NodeFS.rmSync(map);
        expect(yield* problemOf(markRead(root, "unread"))).toBe("course-unreadable");
        writeMap(root, LESSONS);
        yield* markRead(root, "unread");
      }).pipe(inApp(NodePath.join(folder, "home")));
    }).pipe(Effect.scoped),
  );

  it.live("a newer safety copy is in the question, also when only the map changed", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      writeOldCourse(root);
      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        yield* open(root);
        const older = NodeFS.readFileSync(fileOf(root));
        writeMap(root, [...LESSONS, "added"]);
        yield* learn.endRun({ workspaceRoot: root, runId: "run" });
        yield* copyNow(root);
        NodeFS.writeFileSync(fileOf(root), older);

        expect((yield* open(root)).resultsIssue).toBe("other-results");
        const { choices } = yield* learn.listResults({ workspaceRoot: root });
        expect(choices.map(({ source }) => source).toSorted()).toEqual(["here", "safety-copy"]);
        yield* chooseSafetyCopy(root);
        expect((yield* open(root)).resultsIssue).toBeUndefined();
        // The same results are one choice, however often Heurel copied them.
        yield* copyNow(root);
        expect((yield* learn.listResults({ workspaceRoot: root })).choices).toHaveLength(2);

        // The older format can hold less, so it does not hide the same results in a newer one.
        const db = new NodeSqlite.DatabaseSync(fileOf(root));
        db.exec("UPDATE course SET version = 0");
        db.close();
        expect((yield* learn.listResults({ workspaceRoot: root })).choices).toHaveLength(3);
      }).pipe(inApp(NodePath.join(folder, "home")));
    }).pipe(Effect.scoped),
  );

  it.live("asks about newer results also when the file has an older format", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const home = NodePath.join(folder, "home");
      const app = inApp(home);
      writeOldCourse(root);
      const older = NodePath.join(folder, "older.sqlite");
      yield* Effect.gen(function* () {
        yield* open(root);
        NodeFS.copyFileSync(fileOf(root), older);
        const db = new NodeSqlite.DatabaseSync(older);
        db.exec("UPDATE course SET version = 0");
        db.close();
        yield* markRead(root, "unread");
        yield* copyNow(root);
      }).pipe(app);

      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        NodeFS.copyFileSync(older, fileOf(root));
        expect((yield* open(root)).resultsIssue).toBe("other-results");
        yield* chooseSafetyCopy(root);
        expect((yield* open(root)).resultsIssue).toBeUndefined();

        // This Heurel has no update for version 0, so all it can do is try.
        NodeFS.copyFileSync(older, fileOf(root));
        const { choices, seen } = yield* learn.listResults({ workspaceRoot: root });
        const choiceId = choices.find(({ source }) => source === "here")!.id;
        yield* learn.chooseResults({ workspaceRoot: root, choiceId, seen });
        const copies = NodeFS.readdirSync(NodePath.join(home, "learn-backups"), {
          recursive: true,
          encoding: "utf8",
        });
        expect(copies.some((file) => NodePath.basename(file).startsWith("keep-update-"))).toBe(
          true,
        );
      }).pipe(app);
    }).pipe(Effect.scoped),
  );

  it.live("a copy without results is no choice for another course", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        writeMap(root, ["ownership"]);
        yield* learn.recordOpened({ workspaceRoot: root, nodeSlug: "ownership" });
        yield* copyNow(root);
        NodeFS.rmSync(root, { recursive: true });
        writeOldCourse(root);
        yield* open(root);
        expect((yield* learn.listResults({ workspaceRoot: root })).choices).toHaveLength(1);
      }).pipe(inApp(NodePath.join(folder, "home")));
    }).pipe(Effect.scoped),
  );

  it.live("old results that are in use are not taken for broken ones", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const home = NodePath.join(folder, "home");
      writeOldCourse(root);
      const inUse = { _tag: "LearnResultsUnavailableError", reason: "busy" };
      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        expect(yield* open(root).pipe(Effect.flip)).toMatchObject(inUse);
        // The course is deleted only after its results are in a safety copy.
        expect(yield* learn.keepResults({ workspaceRoot: root }).pipe(Effect.flip)).toMatchObject(
          inUse,
        );
      }).pipe(inApp(home, lockedFile("sample.json")));
      expect((yield* open(root).pipe(inApp(home))).resultsIssue).toBeUndefined();

      const broken = NodePath.join(folder, "broken");
      writeOldCourse(broken);
      NodeFS.writeFileSync(NodePath.join(dataOf(broken), "progress", "sample.json"), "{");
      expect((yield* open(broken).pipe(inApp(home))).resultsIssue).toBe("update-failed");
    }).pipe(Effect.scoped),
  );

  it.live("a read-only course from before shows its results and is imported later", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const app = inApp(NodePath.join(folder, "home"));
      writeOldCourse(root);
      const readAt = (tree: LearnTreeSnapshot) =>
        tree.nodes.find(({ slug }) => slug === "loops")?.readAt;
      yield* withoutWritePermission(
        dataOf(root),
        Effect.gen(function* () {
          const tree = yield* open(root);
          expect(readAt(tree)).toBe(SAMPLE_RECORDS.progress.nodes.loops?.readAt);
          yield* markRead(root, "unread").pipe(Effect.flip);
        }).pipe(app),
      );
      expect(NodeFS.existsSync(fileOf(root))).toBe(false);
      expect(readIdentity(root).version).toBe(2);
      const later = yield* open(root).pipe(app);
      expect(later.resultsIssue).toBeUndefined();
      expect(NodeFS.existsSync(fileOf(root))).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live("a moved course keeps its results without a question", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      const moved = NodePath.join(folder, "moved");
      const app = inApp(NodePath.join(folder, "home"));
      writeOldCourse(root);
      const results = yield* Effect.andThen(open(root), saved(root)).pipe(app);
      NodeFS.renameSync(root, moved);
      yield* Effect.gen(function* () {
        const tree = yield* open(moved);
        expect(tree).toMatchObject({ courseId: "sample", courseUid: "uid-sample" });
        expect(tree.resultsIssue).toBeUndefined();
        expect(yield* saved(moved)).toEqual(results);
      }).pipe(app);
    }).pipe(Effect.scoped),
  );

  it.live("a deleted course leaves a safety copy, or is not deleted", () =>
    stoppedAfterEveryStep({
      prepare: (folder) =>
        Effect.sync(() => {
          const root = NodePath.join(folder, "course");
          writeOldCourse(root);
          return root;
        }),
      act: (root) =>
        Effect.gen(function* () {
          const learn = yield* LearnService.LearnService;
          yield* learn.keepResults({ workspaceRoot: root });
          NodeFS.rmSync(root, { recursive: true });
        }),
      check: (root, home) =>
        Effect.gen(function* () {
          const copies = yield* LearnSafetyCopies.LearnSafetyCopies;
          const kept = yield* copies.list({ uid: "uid-sample" });
          expect(NodeFS.existsSync(root) || kept.length === 1).toBe(true);
        }).pipe(inApp(home)),
    }),
  );
});
