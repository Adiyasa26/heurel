import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { LearnFileCheckSpec } from "@heurel/contracts/learn";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";

import * as Fixtures from "./__fixtures__/ooxmlFixtures.ts";
import * as LearnFileVerifier from "./LearnFileVerifier.ts";

const layerTest = LearnFileVerifier.layer.pipe(Layer.provideMerge(NodeServices.layer));

const workspace = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-file-check-" }),
  );
});

const writeFixture = Effect.fn(function* (root: string, name: string, bytes: Uint8Array) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.dirname(path.join(root, name)), { recursive: true });
  yield* fileSystem.writeFile(path.join(root, name), bytes);
});

const totals = (path: string): LearnFileCheckSpec => ({
  path,
  assertions: [
    { kind: "xlsx-cell", cell: "C4", formulaEquals: "A4*B4" },
    { kind: "xlsx-cell", cell: "C5", formulaContains: "SUM(", valueEquals: 29 },
  ],
});

describe("LearnFileVerifier.verify", () => {
  it.live("grades a workbook in the isolated worker and reports ✓/✗ lines", () =>
    Effect.gen(function* () {
      const verifier = yield* LearnFileVerifier.LearnFileVerifier;
      const workspaceRoot = yield* workspace;
      yield* writeFixture(workspaceRoot, "exercises/orders.xlsx", Fixtures.excelWorkbook());
      yield* writeFixture(workspaceRoot, "exercises/typed.xlsx", Fixtures.sheetsWorkbook());

      const pass = yield* verifier.verify({
        workspaceRoot,
        fileCheck: totals("exercises/orders.xlsx"),
      });
      expect(pass).toMatchObject({
        graded: true,
        result: {
          passed: true,
          exitCode: null,
          output: "✓ C4: formula is =A4*B4\n✓ C5: formula contains SUM(, value is 29",
          verifier: "file",
        },
      });
      expect(pass.result.reasonCode).toBeUndefined();

      const fail = yield* verifier.verify({
        workspaceRoot,
        fileCheck: totals("exercises/typed.xlsx"),
      });
      expect(fail).toMatchObject({
        graded: true,
        result: { passed: false, reasonCode: "assertion_failed", verifier: "file" },
      });
      expect(fail.result.output).toContain(
        "✗ C5: formula contains SUM(, value is 29. C5 has no saved result.",
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("reports unreadable and missing files as ungraded, without throwing", () =>
    Effect.gen(function* () {
      const verifier = yield* LearnFileVerifier.LearnFileVerifier;
      const workspaceRoot = yield* workspace;
      yield* writeFixture(workspaceRoot, "bomb.xlsx", Fixtures.bombWorkbook());
      yield* writeFixture(workspaceRoot, "legacy.xls", Fixtures.compoundFile());
      yield* writeFixture(workspaceRoot, "folder/keep", new Uint8Array());
      const check = (path: string) => verifier.verify({ workspaceRoot, fileCheck: totals(path) });

      expect(yield* check("bomb.xlsx")).toMatchObject({
        graded: false,
        result: { passed: false, reasonCode: "file_unreadable", verifier: "file" },
      });
      expect(yield* check("legacy.xls")).toMatchObject({
        graded: false,
        result: { reasonCode: "file_unreadable" },
      });
      expect(yield* check("missing.xlsx")).toMatchObject({
        graded: false,
        result: { reasonCode: "file_missing" },
      });
      expect(yield* check("folder")).toMatchObject({
        graded: false,
        result: { reasonCode: "file_unreadable" },
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("refuses paths that leave the workspace, including through a symlink", () =>
    Effect.gen(function* () {
      const verifier = yield* LearnFileVerifier.LearnFileVerifier;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* workspace;
      const outside = yield* workspace;
      yield* writeFixture(outside, "secret.xlsx", Fixtures.excelWorkbook());
      const check = (target: string) =>
        verifier.verify({ workspaceRoot, fileCheck: totals(target) }).pipe(Effect.flip);

      expect(yield* check("../secret.xlsx")).toMatchObject({
        _tag: "LearnPathEscapeError",
        boundary: "workspace",
      });
      expect(yield* check(path.join(outside, "secret.xlsx"))).toMatchObject({
        _tag: "LearnPathEscapeError",
      });
      expect(yield* check("a\0b.xlsx")).toMatchObject({ _tag: "LearnPathEscapeError" });
      // Windows without Developer Mode cannot create symlinks; the lexical checks above still ran.
      const linked = yield* fileSystem
        .symlink(path.join(outside, "secret.xlsx"), path.join(workspaceRoot, "link.xlsx"))
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      if (linked) {
        expect(yield* check("link.xlsx")).toMatchObject({ _tag: "LearnPathEscapeError" });
      }
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("parses one file at a time across concurrent checks (S9)", () =>
    Effect.gen(function* () {
      const workspaceRoot = yield* workspace;
      yield* writeFixture(workspaceRoot, "orders.xlsx", Fixtures.excelWorkbook());
      const started = yield* Queue.unbounded<string>();
      const gates = new Map<string, Deferred.Deferred<void>>();
      let active = 0;
      let maxActive = 0;
      const verifier = yield* LearnFileVerifier.makeWithWorker(({ path }) =>
        Effect.gen(function* () {
          active++;
          maxActive = Math.max(maxActive, active);
          const gate = yield* Deferred.make<void>();
          const call = `${gates.size}`;
          gates.set(call, gate);
          yield* Queue.offer(started, call);
          yield* Deferred.await(gate);
          active--;
          return {
            kind: "graded" as const,
            criteria: [{ label: path.endsWith("orders.xlsx") ? "ok" : "?", passed: true }],
          };
        }),
      );
      const fibers = yield* Effect.forEach(["a", "b", "c"], () =>
        Effect.forkChild(verifier.verify({ workspaceRoot, fileCheck: totals("orders.xlsx") })),
      );
      for (let index = 0; index < 3; index++) {
        const call = yield* Queue.take(started);
        expect(active).toBe(1);
        yield* Deferred.succeed(gates.get(call)!, undefined);
      }
      const outcomes = yield* Effect.forEach(fibers, Fiber.join);
      expect(maxActive).toBe(1);
      expect(outcomes.map((outcome) => outcome.result.output)).toEqual(["✓ ok", "✓ ok", "✓ ok"]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
