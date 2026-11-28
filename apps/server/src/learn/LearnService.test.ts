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
      expect(tree.nodes.map((node) => [node.slug, node.parentSlug, node.status])).toEqual([
        ["type-narrowing", undefined, "active"],
        ["discriminated-unions", "type-narrowing", "locked"],
        ["generic-unwrap", undefined, "active"],
      ]);
      expect(tree.activeNodeSlug).toBe("type-narrowing");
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
      expect(
        (yield* learn.runCheck({ workspaceRoot, nodeSlug: "discriminated-unions" })).status,
      ).toBe("owned");
      const unwrapped = yield* learn.runCheck({ workspaceRoot, filePath: "exercises/unwrap.ts" });
      expect(unwrapped).toMatchObject({ slug: "generic-unwrap", status: "owned" });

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

  it.live(
    "climbs the hint ladder one rung at a time and owns an assisted node only after its twin rep",
    () =>
      Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const workspaceRoot = yield* makeWorkspace;
        yield* learn.initStarterCourse({ workspaceRoot });
        const nodeSlug = "generic-unwrap";

        const rungs = [];
        for (let request = 0; request < 5; request += 1) {
          const node = yield* learn.requestHint({ workspaceRoot, nodeSlug });
          rungs.push([node.hintLevel, node.hints.length, node.twinRep?.status, node.status]);
        }
        expect(rungs).toEqual([
          [1, 1, undefined, "active"],
          [2, 2, undefined, "active"],
          [3, 3, "pending", "assisted"],
          [4, 4, "pending", "assisted"],
          [4, 4, "pending", "assisted"],
        ]);
        const assisted = yield* learn.readNode({ workspaceRoot, nodeSlug });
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

        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/unwrap.ts",
          SOLUTIONS["exercises/unwrap.ts"],
        );
        const verified = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(verified).toMatchObject({ status: "verified", twinRep: { status: "pending" } });

        yield* writeWorkspaceFile(
          workspaceRoot,
          "exercises/unwrap.ts",
          SOLUTIONS["exercises/unwrap.ts"].replace(
            "  return [];",
            '  return maybes.flatMap((maybe) => (maybe.tag === "some" ? [maybe.value] : []));',
          ),
        );
        const owned = yield* learn.runCheck({ workspaceRoot, nodeSlug });
        expect(owned).toMatchObject({ status: "owned", twinRep: { status: "passed" } });
        expect(
          (yield* learn.getTree({ workspaceRoot })).nodes.find((node) => node.slug === nodeSlug)
            ?.hasPendingTwinRep,
        ).toBe(false);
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
          isOverlaySplit: true,
          hasCheck: true,
          status: "active",
        });
        expect(withChild.nodes.find((node) => node.slug === nodeSlug)?.childrenSlugs).toEqual([
          "discriminated-unions",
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
});
