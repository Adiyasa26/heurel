// @effect-diagnostics nodeBuiltinImport:off -- a junction needs node:fs; Effect's symlink makes Windows directory links that need admin rights.
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { LearnSelectionAnchor } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as LearnService from "./LearnService.ts";

const layerTest = LearnService.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const SOLUTIONS = {
  "exercises/type-narrowing.ts": `export function describe(value: string | number | string[]): string {
  if (Array.isArray(value)) return \`list(\${value.length})\`;
  if (typeof value === "string") return \`text(\${value.length})\`;
  return \`number(\${Number(value.toFixed(2))})\`;
}
export function label(value: boolean | Date | undefined): string {
  if (value === undefined) return "missing";
  if (typeof value === "boolean") return value ? "flag(on)" : "flag(off)";
  return \`date(\${value.toISOString().slice(0, 10)})\`;
}
`,
  "exercises/discriminated-unions.ts": `export type Event =
  | { kind: "click"; x: number; y: number }
  | { kind: "key"; key: string }
  | { kind: "scroll"; deltaY: number };
export function summarize(event: Event): string {
  switch (event.kind) {
    case "click":
      return \`click@\${event.x},\${event.y}\`;
    case "key":
      return \`key:\${event.key}\`;
    case "scroll":
      return event.deltaY > 0 ? "scroll:down" : "scroll:up";
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
export type Result = { ok: true; value: number } | { ok: false; error: string };
export function render(result: Result): string {
  return result.ok ? \`ok:\${result.value}\` : \`error:\${result.error}\`;
}
`,
  "exercises/unwrap.ts": `export type Maybe<T> = { tag: "some"; value: T } | { tag: "none" };
export const some = <T>(value: T): Maybe<T> => ({ tag: "some", value });
export const none = <T>(): Maybe<T> => ({ tag: "none" });
export function unwrapOr<T>(maybe: Maybe<T>, fallback: T): T {
  return maybe.tag === "some" ? maybe.value : fallback;
}
export function unwrapAll<T>(maybes: ReadonlyArray<Maybe<T>>): T[] {
  return [];
}
`,
  "exercises/event-pipeline.ts": `export type Maybe<T> = { tag: "some"; value: T } | { tag: "none" };
export type PipelineEvent =
  | { kind: "metric"; value: number | string }
  | { kind: "batch"; items: ReadonlyArray<number> }
  | { kind: "ignore"; reason: string };
export function extractScore(event: PipelineEvent): Maybe<number> {
  switch (event.kind) {
    case "metric": {
      const numeric =
        typeof event.value === "number"
          ? event.value
          : event.value.trim() === ""
            ? Number.NaN
            : Number(event.value);
      return Number.isFinite(numeric) ? { tag: "some", value: numeric } : { tag: "none" };
    }
    case "batch":
      return event.items.length === 0
        ? { tag: "none" }
        : { tag: "some", value: event.items.reduce((sum, item) => sum + item, 0) };
    case "ignore":
      return { tag: "none" };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
export function collectScores(events: ReadonlyArray<PipelineEvent>): number[] {
  const scores: number[] = [];
  for (const event of events) {
    const result = extractScore(event);
    if (result.tag === "some") scores.push(result.value);
  }
  return scores;
}
export function firstScoreOr(events: ReadonlyArray<PipelineEvent>, fallback: number): number {
  for (const event of events) {
    const result = extractScore(event);
    if (result.tag === "some") return result.value;
  }
  return fallback;
}
`,
} as const;

const makeWorkspace = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-learn-service-" }),
  );
});

const writeWorkspaceFile = Effect.fn("test.writeWorkspaceFile")(function* (
  workspaceRoot: string,
  relative: string,
  contents: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(workspaceRoot, ...relative.split("/"));
  yield* fileSystem.makeDirectory(path.dirname(filePath), { recursive: true });
  yield* fileSystem.writeFileString(filePath, contents);
});

const readCourse = Effect.fn("test.readCourse")(function* (workspaceRoot: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const courseDir = path.join(workspaceRoot, "course");
  const entries = yield* fileSystem.readDirectory(courseDir, { recursive: true });
  const files: Record<string, string> = {};
  for (const entry of entries.toSorted()) {
    const filePath = path.join(courseDir, entry);
    if ((yield* fileSystem.stat(filePath)).type === "File") {
      files[entry] = yield* fileSystem.readFileString(filePath);
    }
  }
  return files;
});

const anchorOn = (material: string, text: string): LearnSelectionAnchor => {
  const start = material.indexOf(text);
  return {
    text,
    start,
    end: start + text.length,
    prefix: material.slice(Math.max(0, start - 16), start),
    suffix: material.slice(start + text.length, start + text.length + 16),
  };
};

describe("LearnService", () => {
  it.live("ships a starter course whose checks fail until solved, without rewriting course/", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* makeWorkspace;

      const tree = yield* learn.initStarterCourse({ workspaceRoot });
      expect(tree.title).toBe("TypeScript Foundations");
      expect(tree.recommendedGoal).toBe("typed-event-pipeline");
      expect(
        tree.nodes.map((node) => [node.slug, node.parentSlug, node.role, node.tier, node.status]),
      ).toEqual([
        ["type-narrowing", undefined, "core", 0, "active"],
        ["discriminated-unions", "type-narrowing", "core", 1, "locked"],
        ["generic-unwrap", "type-narrowing", "core", 1, "locked"],
        ["typed-event-pipeline", undefined, "capstone", 2, "locked"],
      ]);
      expect(tree.activeNodeSlug).toBe("type-narrowing");
      for (const node of (yield* learn.getTree({ workspaceRoot })).nodes) {
        const { zoomContent } = yield* learn.readNode({ workspaceRoot, nodeSlug: node.slug });
        expect(zoomContent.cue).not.toBe("");
        expect(node.cue).toBe(zoomContent.cue);
      }
      expect(
        (yield* learn.readNode({ workspaceRoot, nodeSlug: "type-narrowing" })).exercisePath,
      ).toBe("exercises/type-narrowing.ts");
      const course = yield* readCourse(workspaceRoot);
      expect((yield* learn.initStarterCourse({ workspaceRoot }).pipe(Effect.flip))._tag).toBe(
        "LearnCourseExistsError",
      );

      const shipped = yield* learn.runCheck({ workspaceRoot, nodeSlug: "type-narrowing" });
      expect(shipped.lastCheck).toMatchObject({ passed: false, reasonCode: "exit_nonzero" });
      expect(shipped.lastCheck?.output).toContain("FAIL describe");
      expect(shipped.lastCheck?.misconceptionTag).toBeUndefined();

      yield* writeWorkspaceFile(
        workspaceRoot,
        "exercises/type-narrowing.ts",
        `export function describe(value: string | number | string[]): string {
  if (typeof value === "number") return \`number(\${value})\`;
  return \`text(\${value.length})\`;
}
export function label() { return ""; }
`,
      );
      const confused = yield* learn.runCheck({ workspaceRoot, nodeSlug: "type-narrowing" });
      expect(confused.lastCheck).toMatchObject({ passed: false, misconceptionTag: "typeof-array" });

      for (const [relative, contents] of Object.entries(SOLUTIONS)) {
        yield* writeWorkspaceFile(workspaceRoot, relative, contents);
      }
      const narrowed = yield* learn.runCheck({
        workspaceRoot,
        filePath: path.join(workspaceRoot, "exercises", "type-narrowing.ts"),
      });
      expect(narrowed).toMatchObject({ slug: "type-narrowing", status: "owned" });
      expect(narrowed.lastCheck?.output).toContain("All 5 cases passed.");

      const unlocked = yield* learn.getTree({ workspaceRoot, courseId: tree.courseId });
      expect(unlocked.nodes.find((node) => node.slug === "discriminated-unions")?.status).toBe(
        "active",
      );
      expect(unlocked.nodes.find((node) => node.slug === "generic-unwrap")?.status).toBe("active");
      expect(unlocked.nodes.find((node) => node.slug === "typed-event-pipeline")?.status).toBe(
        "locked",
      );
      expect(
        (yield* learn.runCheck({ workspaceRoot, nodeSlug: "discriminated-unions" })).status,
      ).toBe("owned");
      expect(
        (yield* learn.getTree({ workspaceRoot })).nodes.find(
          (node) => node.slug === "typed-event-pipeline",
        )?.status,
      ).toBe("locked");
      const unwrapped = yield* learn.runCheck({ workspaceRoot, filePath: "exercises/unwrap.ts" });
      expect(unwrapped).toMatchObject({ slug: "generic-unwrap", status: "owned" });
      expect(
        (yield* learn.getTree({ workspaceRoot })).nodes.find(
          (node) => node.slug === "typed-event-pipeline",
        )?.status,
      ).toBe("active");
      const capstone = yield* learn.runCheck({
        workspaceRoot,
        filePath: "exercises/event-pipeline.ts",
      });
      expect(capstone).toMatchObject({
        slug: "typed-event-pipeline",
        role: "capstone",
        status: "owned",
      });
      expect(capstone.lastCheck?.output).toContain("All 8 cases passed.");

      expect(yield* readCourse(workspaceRoot)).toEqual(course);
      expect(
        yield* fileSystem.readFileString(path.join(workspaceRoot, ".t3learn", ".gitignore")),
      ).toBe("*\n");
      expect(
        yield* fileSystem.exists(
          path.join(workspaceRoot, ".t3learn", "progress", `${tree.courseId}.json`),
        ),
      ).toBe(true);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("ships strict TypeScript configs, keeping a project's own root files", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const readJson = (root: string, relative: string) =>
        fileSystem
          .readFileString(path.join(root, ...relative.split("/")))
          .pipe(Effect.map((text): unknown => JSON.parse(text)));

      const fresh = yield* makeWorkspace;
      yield* learn.initStarterCourse({ workspaceRoot: fresh });
      expect(yield* readJson(fresh, "exercises/tsconfig.json")).toMatchObject({
        compilerOptions: { strict: true, noEmit: true, module: "NodeNext" },
        include: ["**/*.ts"],
      });
      expect(yield* readJson(fresh, "tsconfig.json")).toEqual({
        extends: "./exercises/tsconfig.json",
      });
      expect(yield* readJson(fresh, "package.json")).toMatchObject({
        type: "module",
        scripts: { typecheck: "tsc --noEmit" },
      });

      const project = yield* makeWorkspace;
      yield* writeWorkspaceFile(project, "package.json", '{ "name": "mine" }\n');
      yield* learn.initStarterCourse({ workspaceRoot: project });
      expect(yield* fileSystem.readFileString(path.join(project, "package.json"))).toBe(
        '{ "name": "mine" }\n',
      );
      expect(yield* readJson(project, "tsconfig.json")).toEqual({
        extends: "./exercises/tsconfig.json",
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("fails a check on type errors in its own exercise once TypeScript is installed", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* learn.initStarterCourse({ workspaceRoot });
      // Stands in for tsc: reports an error in each exercise that contains the marker.
      yield* writeWorkspaceFile(
        workspaceRoot,
        "node_modules/typescript/package.json",
        '{ "name": "typescript" }\n',
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "node_modules/typescript/bin/tsc",
        `const fs = require("node:fs");
let failed = false;
for (const name of fs.readdirSync(".").filter((entry) => entry.endsWith(".ts"))) {
  if (!fs.readFileSync(name, "utf8").includes("TYPE_ERROR")) continue;
  failed = true;
  console.log(name + "(1,1): error TS2322: Type 'string' is not assignable to type 'number'.");
}
process.exit(failed ? 2 : 0);
`,
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "exercises/type-narrowing.ts",
        `${SOLUTIONS["exercises/type-narrowing.ts"]}// TYPE_ERROR\n`,
      );
      yield* writeWorkspaceFile(
        workspaceRoot,
        "exercises/unwrap.ts",
        SOLUTIONS["exercises/unwrap.ts"],
      );

      const typeError = yield* learn.runCheck({ workspaceRoot, nodeSlug: "type-narrowing" });
      expect(typeError.lastCheck?.passed).toBe(false);
      expect(typeError.lastCheck?.output).toContain("FAIL tsc --noEmit");
      expect(typeError.lastCheck?.output).toContain("type-narrowing.ts(1,1): error TS2322");
      expect(typeError.lastCheck?.output).toContain("PASS describe([])");

      // Another exercise's type error never fails this one.
      const unwrapped = yield* learn.runCheck({
        workspaceRoot,
        nodeSlug: "generic-unwrap",
        recordProgress: false,
      });
      expect(unwrapped.lastCheck?.passed).toBe(true);
      expect(unwrapped.lastCheck?.output).toContain("PASS tsc --noEmit");
    }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "climbs the hint ladder one rung at a time and owns an assisted node only after its twin rep",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* learn.initStarterCourse({ workspaceRoot });
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          summary: "Owned entry node.",
        });
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "discriminated-unions",
          passed: true,
          summary: "Owned sibling branch.",
        });
        const nodeSlug = "generic-unwrap";

        const rungs = [];
        for (let request = 0; request < 5; request += 1) {
          const node = yield* learn.requestHint({ workspaceRoot, nodeSlug });
          rungs.push([node.hintLevel, node.hints.length, node.twinRep?.status, node.status]);
        }
        expect(rungs).toEqual([
          [1, 1, undefined, "active"],
          [2, 2, undefined, "active"],
          [3, 3, "pending", "active"],
          [4, 4, "pending", "active"],
          [4, 4, "pending", "active"],
        ]);
        const assisted = yield* learn.readNode({ workspaceRoot, nodeSlug });
        // Only the reveal rung logs a mistake, once, however often it is asked for again.
        expect(assisted.mistakes).toMatchObject([
          { nodeSlug, category: "application", status: "active" },
        ]);
        expect(assisted.fsrs).toBeUndefined();
        expect(assisted.hints.map((hint) => hint.kind)).toEqual([
          "nudge",
          "concept",
          "fragment",
          "reveal",
        ]);
        expect(assisted.twinRep).toMatchObject({
          conceptTag: "generic-unwrap",
          checkSpec: { command: "node exercises/checks/unwrap.mjs --twin" },
        });

        // Rep 2 runs even while the node check fails, so its state is never hidden.
        const unsolved = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(unsolved).toMatchObject({
          status: "active",
          lastCheck: { passed: false },
          twinRep: { status: "pending", lastCheck: { passed: false } },
        });
        expect(unsolved.twinRep?.lastCheck?.output).toContain("FAIL unwrapAll mixed");

        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/unwrap.ts",
          SOLUTIONS["exercises/unwrap.ts"],
        );
        const repOne = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(repOne).toMatchObject({
          status: "assisted",
          lastCheck: { passed: true },
          twinRep: { status: "pending", lastCheck: { passed: false, reasonCode: "exit_nonzero" } },
        });
        expect(repOne.fsrs).toBeUndefined();
        // Twin-Rep gating keeps the converging capstone locked while generic-unwrap is only assisted.
        expect(
          (yield* learn.getTree({ workspaceRoot })).nodes.find(
            (node) => node.slug === "typed-event-pipeline",
          )?.status,
        ).toBe("locked");

        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/unwrap.ts",
          SOLUTIONS["exercises/unwrap.ts"].replace(
            "  return [];",
            '  return maybes.flatMap((maybe) => (maybe.tag === "some" ? [maybe.value] : []));',
          ),
        );
        const owned = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(owned).toMatchObject({
          status: "owned",
          twinRep: { status: "passed", lastCheck: { passed: true } },
        });
        expect(owned.fsrs?.reps).toBe(1);
        const unlockedTree = yield* learn.getTree({ workspaceRoot });
        expect(unlockedTree.nodes.find((node) => node.slug === nodeSlug)?.hasPendingTwinRep).toBe(
          false,
        );
        expect(
          unlockedTree.nodes.find((node) => node.slug === "typed-event-pipeline")?.status,
        ).toBe("active");
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect("records an external verdict as the pending Twin-Rep's latest run", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* learn.initStarterCourse({ workspaceRoot });
      yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug: "type-narrowing",
        passed: true,
        summary: "Owned entry node.",
      });
      const nodeSlug = "generic-unwrap";
      for (let request = 0; request < 3; request += 1) {
        yield* learn.requestHint({ workspaceRoot, nodeSlug });
      }

      const failed = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: false,
        summary: "unwrapAll dropped some(0).",
        misconceptionTag: "falsy-value",
      });
      expect(failed.twinRep).toMatchObject({
        status: "pending",
        lastCheck: {
          passed: false,
          output: "unwrapAll dropped some(0).",
          misconceptionTag: "falsy-value",
        },
      });
      expect(failed.mistakes).toMatchObject([{ nodeSlug, status: "active" }]);

      const passed = yield* learn.recordExternalCheck({
        workspaceRoot,
        nodeSlug,
        passed: true,
        summary: "All cases pass.",
      });
      expect(passed).toMatchObject({
        status: "owned",
        twinRep: { status: "passed", lastCheck: { passed: true, output: "All cases pass." } },
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "keeps every patch a proposal until accepted, and orphans one whose anchor is lost",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* learn.initStarterCourse({ workspaceRoot });
        const course = yield* readCourse(workspaceRoot);
        const nodeSlug = "type-narrowing";
        const base = (yield* learn.readNode({ workspaceRoot, nodeSlug })).baseMaterial;
        const quote = "That\nproof is called **narrowing**.";

        const answer = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug,
          op: { op: "answer", explanation: "A check the compiler can follow." },
          anchor: anchorOn(base, quote),
          summary: "Explain narrowing",
        });
        expect(answer.status).toBe("pending");
        const pending = yield* learn.readNode({ workspaceRoot, nodeSlug });
        expect(pending.pendingProposals.map((patch) => patch.id)).toEqual([answer.id]);
        expect(pending.zoomContent.material).toBe(base);

        const accepted = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: answer.id,
          action: "accept",
        });
        expect(accepted.activePatches.map((patch) => patch.id)).toEqual([answer.id]);
        expect(accepted.zoomContent.material).toContain(
          "> **Answer**\n>\n> A check the compiler can follow.",
        );
        expect(
          (yield* learn
            .resolvePatch({ workspaceRoot, patchId: answer.id, action: "discard" })
            .pipe(Effect.flip))._tag,
        ).toBe("LearnPatchConflictError");

        const split = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug,
          op: {
            op: "split",
            childSlug: "typeof-null",
            childTitle: "Why typeof null is object",
            childMaterial: "A historical bug kept for compatibility.",
            checkSpec: { command: 'node -e "process.exit(0)"' },
          },
          summary: "Split out typeof null",
        });
        yield* learn.resolvePatch({ workspaceRoot, patchId: split.id, action: "accept" });
        const withChild = yield* learn.getTree({ workspaceRoot });
        expect(withChild.nodes.find((node) => node.slug === "typeof-null")).toMatchObject({
          parentSlug: nodeSlug,
          role: "side",
          isOverlaySplit: true,
          hasCheck: true,
          status: "active",
        });
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "typeof-null" })).role).toBe(
          "side",
        );
        expect(withChild.nodes.find((node) => node.slug === nodeSlug)?.childrenSlugs).toEqual([
          "discriminated-unions",
          "generic-unwrap",
          "typeof-null",
        ]);
        expect(
          yield* learn
            .proposePatch({
              workspaceRoot,
              nodeSlug,
              op: { op: "split", childSlug: "generic-unwrap", childTitle: "x", childMaterial: "x" },
              summary: "Collides",
            })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "split-slug-taken" });

        const lost = yield* learn.proposePatch({
          workspaceRoot,
          nodeSlug,
          op: { op: "rewrite", replacement: "never applied" },
          anchor: { text: "text that is not there", start: 0, end: 22, prefix: "", suffix: "" },
          summary: "Lost anchor",
        });
        const orphaned = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: lost.id,
          action: "accept",
        });
        expect(orphaned.orphanedPatches.map((patch) => [patch.id, patch.status])).toEqual([
          [lost.id, "orphaned"],
        ]);
        expect(orphaned.zoomContent.material).not.toContain("never applied");

        const reanchored = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: lost.id,
          action: "reanchor",
          anchor: anchorOn(base, "One trap"),
        });
        expect(reanchored.orphanedPatches).toEqual([]);
        expect(reanchored.zoomContent.material).toContain("never applied: `typeof []`");

        const reverted = yield* learn.resolvePatch({
          workspaceRoot,
          patchId: answer.id,
          action: "revert",
        });
        expect(reverted.activePatches.map((patch) => patch.id)).toEqual([split.id, lost.id]);
        expect(reverted.zoomContent.material).not.toContain("**Answer**");

        expect(yield* readCourse(workspaceRoot)).toEqual(course);
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "dry-runs a check without touching progress, and refuses to record one on a locked node",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* makeWorkspace;
        const tree = yield* learn.initStarterCourse({ workspaceRoot });
        const progressFile = path.join(
          workspaceRoot,
          ".t3learn",
          "progress",
          `${tree.courseId}.json`,
        );
        const nodeSlug = "discriminated-unions";
        expect(tree.nodes.find((node) => node.slug === nodeSlug)?.status).toBe("locked");
        expect(yield* learn.runCheck({ workspaceRoot, nodeSlug }).pipe(Effect.flip)).toMatchObject({
          _tag: "LearnInvalidRequestError",
          reason: "node-locked",
          nodeSlug,
        });

        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/discriminated-unions.ts",
          SOLUTIONS["exercises/discriminated-unions.ts"],
        );
        const dryRun = yield* learn.runCheck({ workspaceRoot, nodeSlug, recordProgress: false });
        expect(dryRun).toMatchObject({ status: "locked", lastCheck: { passed: true } });
        expect(dryRun.fsrs).toBeUndefined();
        expect(yield* fileSystem.exists(progressFile)).toBe(false);
        const after = yield* learn.getTree({ workspaceRoot });
        expect(after.activeNodeSlug).toBe(tree.activeNodeSlug);
        expect(after.lastSessionHandoff).toBeUndefined();
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug })).lastCheck).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect("refuses workspaces it cannot resolve and writes a planted link would redirect", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* makeWorkspace;
      const outside = yield* makeWorkspace;

      for (const [input, reason] of [
        ["relative/path", "not-absolute"],
        [path.join(workspaceRoot, "missing"), "not-found"],
        [`${workspaceRoot}\0`, "null-byte"],
      ] as const) {
        expect(yield* learn.getTree({ workspaceRoot: input }).pipe(Effect.flip)).toMatchObject({
          _tag: "LearnWorkspaceInvalidError",
          reason,
        });
      }
      expect((yield* learn.getTree({ workspaceRoot }).pipe(Effect.flip))._tag).toBe(
        "LearnCourseNotFoundError",
      );

      yield* learn.initStarterCourse({ workspaceRoot });
      expect(
        yield* learn.getTree({ workspaceRoot, courseId: "other-course" }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnCourseIdMismatchError" });

      NodeFS.symlinkSync(outside, path.join(workspaceRoot, ".t3learn"), "junction");
      expect(
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "type-narrowing" }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "LearnPathEscapeError", boundary: "learn-data" });
      expect(yield* fileSystem.readDirectory(outside)).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it("exposes only exercise paths that stay inside the workspace", () => {
    expect(LearnService.normalizeExercisePath(" ./././exercises\\a.ts ")).toBe("exercises/a.ts");
    expect(LearnService.normalizeExercisePath("exercises/./nested//b.ts")).toBe(
      "exercises/nested/b.ts",
    );
    for (const raw of [
      undefined,
      "",
      "  ",
      "./",
      "../outside.ts",
      "exercises/../../outside.ts",
      "/etc/passwd",
      "\\\\server\\share\\a.ts",
      "C:\\foo.ts",
      "c:foo.ts",
    ]) {
      expect(LearnService.normalizeExercisePath(raw), String(raw)).toBeUndefined();
    }
  });

  it.effect(
    "tracks depth, FSRS scheduling, Mistake Journal lifecycle, external checks, and session handoff",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        const initial = yield* learn.initStarterCourse({ workspaceRoot });
        expect(initial.goal).toBeDefined();
        expect(initial.targetApp).toBe("VS Code");
        expect(initial.verifierKind).toBe("shell");
        expect(
          initial.nodes.find((node) => node.slug === "discriminated-unions")?.prerequisites,
        ).toEqual(["type-narrowing"]);

        const fastTrack = yield* learn.setDepth({ workspaceRoot, depth: "fast-track" });
        expect(fastTrack.depth).toBe("fast-track");

        // External failed check with criteria and mistakeCategory auto-logs a Mistake Journal entry.
        const failed = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: false,
          summary: "2 of 3 criteria passed.",
          criteria: [
            { label: "Handles strings", passed: true },
            { label: "Handles arrays", passed: false, detail: "Check Array.isArray first." },
          ],
          misconceptionTag: "typeof-array",
          mistakeCategory: "concept",
          feedback: "typeof [] returns object.",
        });
        expect(failed.lastCheck?.passed).toBe(false);
        expect(failed.lastCheckCriteria).toHaveLength(2);
        expect(failed.fsrs).toBeUndefined();
        expect(failed.mistakes).toHaveLength(1);
        expect(failed.mistakes?.[0]).toMatchObject({
          nodeSlug: "type-narrowing",
          category: "concept",
          status: "active",
          cleanReps: 0,
          requiredCleanReps: 2,
        });

        // Repeating the same misconception dedupes rather than creating duplicate active entries.
        const repeated = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: false,
          summary: "Still using typeof on array.",
          misconceptionTag: "typeof-array",
          mistakeCategory: "concept",
          feedback: "typeof [] returns object.",
        });
        expect(repeated.mistakes).toHaveLength(1);

        // Two clean unassisted passes transition active -> retrying -> resolved.
        const firstClean = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          summary: "All criteria passed.",
          criteria: [
            { label: "Handles strings", passed: true },
            { label: "Handles arrays", passed: true },
          ],
        });
        expect(firstClean.status).toBe("owned");
        expect(firstClean.mistakes?.[0]).toMatchObject({ status: "retrying", cleanReps: 1 });
        expect(firstClean.fsrs).toMatchObject({ reps: 1, isDue: false });

        const secondClean = yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          passed: true,
          summary: "Clean second rep.",
        });
        expect(secondClean.mistakes?.[0]).toMatchObject({ status: "resolved", cleanReps: 2 });

        // Manual mistake logging, reopening, and resolving.
        const manual = yield* learn.recordMistake({
          workspaceRoot,
          nodeSlug: "generic-unwrap",
          category: "application",
          summary: "Used truthiness check on some(0)",
          requiredCleanReps: 2,
        });
        const manualId = manual.mistakes?.[0]?.id ?? "";
        expect(manualId).not.toBe("");
        const resolved = yield* learn.resolveMistake({
          workspaceRoot,
          mistakeId: manualId,
          action: "resolve",
        });
        expect(resolved.mistakes?.[0]?.status).toBe("resolved");
        const reopened = yield* learn.resolveMistake({
          workspaceRoot,
          mistakeId: manualId,
          action: "reopen",
        });
        expect(reopened.mistakes?.[0]).toMatchObject({ status: "active", cleanReps: 0 });

        // Only owned nodes are reviewed; FSRS due detection follows TestClock past dueAt.
        expect(
          yield* learn
            .recordReview({ workspaceRoot, nodeSlug: "generic-unwrap", rating: 3 })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnInvalidRequestError", reason: "node-not-owned" });
        const reviewed = yield* learn.recordReview({
          workspaceRoot,
          nodeSlug: "type-narrowing",
          rating: 3,
        });
        expect(reviewed.fsrs?.reps).toBe(3);
        expect(reviewed.fsrs?.isDue).toBe(false);

        yield* TestClock.adjust("365 days");
        const afterDays = yield* learn.getTree({ workspaceRoot });
        expect(afterDays.dueReviewSlugs).toEqual(["type-narrowing"]);
        expect(afterDays.lastSessionHandoff?.nodeSlug).toBe("type-narrowing");
        const dueNode = afterDays.nodes.find((node) => node.slug === "type-narrowing");
        expect(dueNode?.fsrs?.isDue).toBe(true);
        expect(dueNode?.fsrs?.retrievability).toBeLessThan(0.9);
        expect(afterDays.nodes.find((node) => node.slug === "generic-unwrap")?.mistakeCount).toBe(
          1,
        );
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "prefers frontmatter role over tree.json, keeps side missions non-blocking, and opens on the recommended path",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;

        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/tree.json",
          JSON.stringify(
            {
              id: "dag-roles",
              title: "DAG Roles",
              nodes: [
                { slug: "side-warmup", title: "Side Warmup", role: "core" },
                { slug: "entry-core", title: "Entry Core", prerequisites: ["side-warmup"] },
                {
                  slug: "final-capstone",
                  title: "Final Capstone",
                  role: "capstone",
                  prerequisites: ["entry-core", "side-warmup"],
                },
              ],
            },
            null,
            2,
          ),
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/side-warmup/material.md",
          '---\nrole: side\ncheck: node -e "process.exit(1)"\n---\n# Side Warmup\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/entry-core/material.md",
          '---\ncheck: node -e "process.exit(0)"\n---\n# Entry Core\n',
        );
        yield* writeWorkspaceFile(
          workspaceRoot,
          "course/nodes/final-capstone/material.md",
          '---\ncheck: node -e "process.exit(0)"\n---\n# Final Capstone\n',
        );

        const initial = yield* learn.getTree({ workspaceRoot });
        expect(initial.recommendedGoal).toBe("final-capstone");
        // Starts at the entry of the recommended path rather than the side mission listed first.
        expect(initial.activeNodeSlug).toBe("entry-core");
        expect(initial.nodes.map((node) => [node.slug, node.role, node.tier, node.status])).toEqual(
          [
            ["side-warmup", "side", undefined, "active"],
            ["entry-core", undefined, undefined, "active"],
            ["final-capstone", "capstone", undefined, "locked"],
          ],
        );
        expect((yield* learn.readNode({ workspaceRoot, nodeSlug: "side-warmup" })).role).toBe(
          "side",
        );

        // Passing entry-core unlocks final-capstone even though side-warmup is still unowned.
        yield* learn.runCheck({ workspaceRoot, nodeSlug: "entry-core" });
        const afterEntry = yield* learn.getTree({ workspaceRoot });
        expect(afterEntry.nodes.find((node) => node.slug === "final-capstone")?.status).toBe(
          "active",
        );
      }).pipe(Effect.provide(layerTest)),
  );

  it.live("verifies the starter capstone twin-rep check with real Node execution", () =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const workspaceRoot = yield* makeWorkspace;
      yield* learn.initStarterCourse({ workspaceRoot });

      for (const nodeSlug of ["type-narrowing", "discriminated-unions", "generic-unwrap"]) {
        yield* learn.recordExternalCheck({
          workspaceRoot,
          nodeSlug,
          passed: true,
          summary: `Owned ${nodeSlug}`,
        });
      }
      for (let request = 0; request < 3; request += 1) {
        yield* learn.requestHint({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      }

      const shipped = yield* learn.runCheck({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      expect(shipped).toMatchObject({
        status: "active",
        lastCheck: { passed: false },
        twinRep: { status: "pending", lastCheck: { passed: false } },
      });

      yield* writeWorkspaceFile(
        workspaceRoot,
        "exercises/event-pipeline.ts",
        SOLUTIONS["exercises/event-pipeline.ts"],
      );
      const owned = yield* learn.runCheck({ workspaceRoot, nodeSlug: "typed-event-pipeline" });
      expect(owned).toMatchObject({
        status: "owned",
        lastCheck: { passed: true },
        twinRep: { status: "passed", lastCheck: { passed: true } },
      });
      expect(owned.twinRep?.lastCheck?.output).toContain("All 4 cases passed.");
    }).pipe(Effect.provide(layerTest)),
  );
});
