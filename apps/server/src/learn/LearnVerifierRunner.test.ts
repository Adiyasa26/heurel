import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as LearnVerifierRunner from "./LearnVerifierRunner.ts";

const layerTest = LearnVerifierRunner.layer.pipe(Layer.provideMerge(NodeServices.layer));

const workspace = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-learn-verify-" }),
  );
});

describe("LearnVerifierRunner.run", () => {
  // Commands are written to read the same under cmd.exe and /bin/sh.
  it.live("reports exit codes and tags the first misconception rule that matches", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;

      const passed = yield* runner.run({
        workspaceRoot,
        checkSpec: { command: `node -e "console.log('all good')"` },
      });
      expect(passed).toMatchObject({
        passed: true,
        exitCode: 0,
        truncated: false,
        usedDirenv: false,
      });
      expect(passed.reasonCode).toBeUndefined();
      expect(passed.output).toContain("all good");

      const failed = yield* runner.run({
        workspaceRoot,
        checkSpec: {
          command: `node -e "console.error('misconception:typeof-array'); process.exit(3)"`,
          misconceptionRules: [
            { pattern: "([", tag: "invalid-regex", feedback: "Never matches." },
            { pattern: "misconception:typeof-\\w+", tag: "typeof-array", feedback: "Use isArray." },
          ],
        },
      });
      expect(failed).toMatchObject({
        passed: false,
        exitCode: 3,
        reasonCode: "exit_nonzero",
        misconceptionTag: "typeof-array",
        feedback: "Use isArray.",
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("keeps only the output's 16KB tail", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const result = yield* runner.run({
        workspaceRoot: yield* workspace,
        checkSpec: { command: `node -e "process.stdout.write('x'.repeat(40000) + 'END')"` },
      });
      expect(result.truncated).toBe(true);
      expect(result.output.endsWith("END")).toBe(true);
      expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(
        LearnVerifierRunner.LEARN_CHECK_OUTPUT_TAIL_BYTES,
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("stops a check at its timeout", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const result = yield* runner.run({
        workspaceRoot: yield* workspace,
        checkSpec: {
          command: `node -e "console.log('started'); setTimeout(() => {}, 20000)"`,
          timeoutMs: 1500,
        },
      });
      expect(result).toMatchObject({ passed: false, exitCode: null, reasonCode: "timeout" });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("refuses a working folder outside the workspace or missing from it", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      const run = (cwd: string) =>
        runner.run({ workspaceRoot, checkSpec: { command: "node -v", cwd } }).pipe(Effect.flip);
      expect(yield* run("..")).toMatchObject({
        _tag: "LearnPathEscapeError",
        boundary: "workspace",
      });
      expect(yield* run("missing")).toMatchObject({
        _tag: "LearnInvalidRequestError",
        reason: "check-cwd-missing",
      });
      expect(yield* run("a\0b")).toMatchObject({ _tag: "LearnPathEscapeError" });
    }).pipe(Effect.provide(layerTest)),
  );
});
