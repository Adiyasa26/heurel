import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@heurel/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import type * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as LearnVerifierRunner from "./LearnVerifierRunner.ts";

const layerTest = LearnVerifierRunner.layer.pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "heurel-learn-verify-home-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const workspace = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-verify-" }),
  );
});

const writeScript = (root: string, name: string, contents: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fileSystem.writeFileString(path.join(root, name), contents);
  });

describe("parseSafeCheckArgv", () => {
  it("splits quoted arguments and keeps Windows backslashes literal", () => {
    expect(LearnVerifierRunner.parseSafeCheckArgv(`node -e "console.log('a b')"`)).toEqual({
      ok: true,
      argv: ["node", "-e", "console.log('a b')"],
    });
    expect(
      LearnVerifierRunner.parseSafeCheckArgv(`node exercises\\checks\\unwrap.mjs --twin ""`),
    ).toEqual({ ok: true, argv: ["node", "exercises\\checks\\unwrap.mjs", "--twin", ""] });
    expect(LearnVerifierRunner.parseSafeCheckArgv(`Node.EXE 'say "hi"'`)).toEqual({
      ok: true,
      argv: ["Node.EXE", 'say "hi"'],
    });
  });

  it("refuses chaining, pipes, redirects, substitution, unknown programs, and paths", () => {
    for (const command of [
      "node a.mjs; rm -rf /",
      "node a.mjs && curl x",
      "node a.mjs || true",
      "node a.mjs | sh",
      "node a.mjs &",
      "node `whoami`",
      "node $(whoami)",
      "node a.mjs > out",
      "node < in",
      "node a.mjs\nrm x",
    ]) {
      expect(LearnVerifierRunner.parseSafeCheckArgv(command), command).toEqual({
        ok: false,
        reason: "unsafe-metacharacter",
      });
    }
    for (const command of ["curl https://x", "./check.sh", "/usr/bin/node a.mjs", "bash -c x"]) {
      expect(LearnVerifierRunner.parseSafeCheckArgv(command), command).toEqual({
        ok: false,
        reason: "not-allowed",
      });
    }
    expect(LearnVerifierRunner.parseSafeCheckArgv(`node "a.mjs`)).toEqual({
      ok: false,
      reason: "unterminated-quote",
    });
    expect(LearnVerifierRunner.parseSafeCheckArgv("   ")).toEqual({ ok: false, reason: "empty" });
  });
});

describe("buildSanitizedCheckEnv", () => {
  it("keeps PATH and locale, redirects home and temp, and drops every credential", () => {
    const env = LearnVerifierRunner.buildSanitizedCheckEnv(
      "/scratch",
      {
        PATH: "/usr/bin",
        LANG: "en_US.UTF-8",
        HOME: "/home/me",
        ANTHROPIC_API_KEY: "k",
        OPENAI_API_KEY: "k",
        AWS_SECRET_ACCESS_KEY: "k",
        GITHUB_TOKEN: "k",
        HEUREL_AUTH_TOKEN: "k",
        NPM_TOKEN: "k",
      },
      "linux",
    );
    expect(env).toMatchObject({
      PATH: "/usr/bin",
      LANG: "en_US.UTF-8",
      HOME: "/scratch",
      USERPROFILE: "/scratch",
      TMPDIR: "/scratch",
      GOTOOLCHAIN: "local",
      GOPROXY: "off",
      GOWORK: "off",
      NPM_CONFIG_OFFLINE: "true",
    });
    expect(
      Object.keys(env).filter((key) => /KEY|TOKEN|SECRET|^HEUREL_|^AWS_|^GITHUB_/.test(key)),
    ).toEqual([]);
  });

  it("reads Windows variables whatever their casing", () => {
    const env = LearnVerifierRunner.buildSanitizedCheckEnv(
      "C:\\scratch",
      { Path: "C:\\node", SYSTEMROOT: "C:\\Windows", PathExt: ".EXE;.CMD" },
      "win32",
    );
    expect(env).toMatchObject({
      PATH: "C:\\node",
      SystemRoot: "C:\\Windows",
      PATHEXT: ".EXE;.CMD",
      LOCALAPPDATA: "C:\\scratch\\LocalAppData",
    });
  });
});

describe("LearnVerifierRunner.run", () => {
  it.live("reports exit codes and tags the first misconception rule that matches", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      yield* writeScript(workspaceRoot, "ok.mjs", "console.log('all good')\n");
      yield* writeScript(
        workspaceRoot,
        "fail.mjs",
        "console.error('misconception:typeof-array')\nprocess.exit(3)\n",
      );

      const passed = yield* runner.run({
        workspaceRoot,
        checkSpec: { command: "node ok.mjs" },
      });
      expect(passed).toMatchObject({
        passed: true,
        exitCode: 0,
        truncated: false,
        usedDirenv: false,
        outcomeStatus: "passed",
        sandboxed: true,
      });
      expect(passed.reasonCode).toBeUndefined();
      expect(passed.output).toContain("all good");
      expect(passed.assessmentRevision).toMatch(/^sha256:[0-9a-f]{64}$/);

      const failed = yield* runner.run({
        workspaceRoot,
        checkSpec: {
          command: "node fail.mjs",
          misconceptionRules: [
            { pattern: "([", tag: "invalid-regex", feedback: "Never matches." },
            { pattern: "misconception:typeof-\\w+", tag: "typeof-array", feedback: "Use isArray." },
          ],
        },
        variant: "twin",
      });
      expect(failed).toMatchObject({
        passed: false,
        exitCode: 3,
        reasonCode: "exit_nonzero",
        outcomeStatus: "failed",
        misconceptionTag: "typeof-array",
        feedback: "Use isArray.",
        variant: "twin",
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("keeps only the output's 16KB tail", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      yield* writeScript(
        workspaceRoot,
        "loud.mjs",
        "process.stdout.write('x'.repeat(40000) + 'END')\n",
      );
      const result = yield* runner.run({ workspaceRoot, checkSpec: { command: "node loud.mjs" } });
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
      const workspaceRoot = yield* workspace;
      yield* writeScript(
        workspaceRoot,
        "hang.mjs",
        "console.log('started')\nsetTimeout(function () {}, 20000)\n",
      );
      const result = yield* runner.run({
        workspaceRoot,
        checkSpec: { command: "node hang.mjs", timeoutMs: 1500 },
      });
      expect(result).toMatchObject({
        passed: false,
        exitCode: null,
        reasonCode: "timeout",
        outcomeStatus: "inconclusive",
      });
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

  it.live("never shows the server's secrets or home folder to the check", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      yield* writeScript(
        workspaceRoot,
        "env.mjs",
        "console.log(JSON.stringify({ keys: Object.keys(process.env), home: process.env.HOME }))\n",
      );
      const hostEnv: NodeJS.ProcessEnv = {
        ...process.env,
        LEARN_TEST_SECRET_TOKEN: "do-not-leak",
        ANTHROPIC_API_KEY: "do-not-leak",
        HEUREL_LEARN_TEST: "do-not-leak",
      };
      const result = yield* runner
        .run({ workspaceRoot, checkSpec: { command: "node env.mjs" } })
        .pipe(Effect.provideService(HostProcess.Environment, hostEnv));
      expect(result.passed).toBe(true);
      expect(result.output).not.toContain("do-not-leak");
      const seen: { keys: ReadonlyArray<string>; home: string } = JSON.parse(result.output);
      for (const name of ["LEARN_TEST_SECRET_TOKEN", "ANTHROPIC_API_KEY", "HEUREL_LEARN_TEST"]) {
        expect(seen.keys.map((key) => key.toUpperCase())).not.toContain(name);
      }
      expect(seen.home).not.toBe(hostEnv.HOME ?? hostEnv.USERPROFILE);
      expect(seen.home).toContain("heurel-learn-check-");
      const fileSystem = yield* FileSystem.FileSystem;
      expect(yield* fileSystem.exists(seen.home)).toBe(false);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("keeps Go's build files between checks but never a test result", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const { providerStatusCacheDir } = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* workspace;
      yield* writeScript(
        workspaceRoot,
        "env.mjs",
        "const { GOCACHE, GOFLAGS, HOME } = process.env\nconsole.log(JSON.stringify({ GOCACHE, GOFLAGS, HOME }))\n",
      );
      const goEnv = Effect.fnUntraced(function* (command: string) {
        const result = yield* runner.run({ workspaceRoot, checkSpec: { command } });
        expect(result.passed).toBe(true);
        const env: { GOCACHE: string; GOFLAGS: string; HOME: string } = JSON.parse(result.output);
        expect(env.GOFLAGS).toBe("-count=1");
        return env;
      });

      const shared = path.join(providerStatusCacheDir, "learn-go-build");
      expect((yield* goEnv("node env.mjs")).GOCACHE).toBe(shared);
      expect(yield* fileSystem.exists(shared)).toBe(true);
      const fuzzing = yield* goEnv("node env.mjs -fuzz=FuzzAdd");
      expect(path.dirname(fuzzing.GOCACHE)).toBe(fuzzing.HOME);

      yield* fileSystem.remove(shared, { recursive: true });
      yield* fileSystem.writeFileString(shared, "a file where the folder should be");
      const fallback = yield* goEnv("node env.mjs");
      expect(path.dirname(fallback.GOCACHE)).toBe(fallback.HOME);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("refuses unsafe or unknown commands without running them", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      for (const command of [
        `node -e "require('fs').writeFileSync('ran.txt', 'x')" && node -v`,
        "curl https://example.com",
      ]) {
        const result = yield* runner.run({ workspaceRoot, checkSpec: { command } });
        expect(result, command).toMatchObject({
          passed: false,
          outcomeStatus: "inconclusive",
          reasonCode: "spawn_error",
        });
      }
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      expect(yield* fileSystem.exists(path.join(workspaceRoot, "ran.txt"))).toBe(false);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("reports a missing toolchain as environment_blocked, not a failure", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      const missing = yield* runner
        .run({ workspaceRoot, checkSpec: { command: "go version" } })
        .pipe(Effect.provideService(HostProcess.Environment, { PATH: workspaceRoot }));
      expect(missing).toMatchObject({
        passed: false,
        exitCode: null,
        outcomeStatus: "environment_blocked",
        sandboxed: true,
      });
      expect(missing.output).toContain("go");

      yield* writeScript(
        workspaceRoot,
        "_run.mjs",
        "console.log('FAIL toolchain: go was not found')\nprocess.exit(1)\n",
      );
      const blocked = yield* runner.run({ workspaceRoot, checkSpec: { command: "node _run.mjs" } });
      expect(blocked).toMatchObject({ passed: false, outcomeStatus: "environment_blocked" });

      // What direnv prints for an .envrc nobody has allowed yet.
      yield* writeScript(
        workspaceRoot,
        "_envrc.mjs",
        "console.error('\\x1b[31mdirenv: error /course/.envrc is blocked. Run direnv allow\\x1b[0m')\nprocess.exit(1)\n",
      );
      const envrc = yield* runner.run({ workspaceRoot, checkSpec: { command: "node _envrc.mjs" } });
      expect(envrc).toMatchObject({ passed: false, outcomeStatus: "environment_blocked" });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("revises the assessment only when the check or its script changes", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const workspaceRoot = yield* workspace;
      const check = { command: "node check.mjs" };
      yield* writeScript(workspaceRoot, "check.mjs", "console.log(1)\n");
      const first = yield* runner.run({ workspaceRoot, checkSpec: check });
      const again = yield* runner.run({ workspaceRoot, checkSpec: check });
      expect(again.assessmentRevision).toBe(first.assessmentRevision);
      yield* writeScript(workspaceRoot, "check.mjs", "console.log(2)\n");
      const edited = yield* runner.run({ workspaceRoot, checkSpec: check });
      expect(edited.assessmentRevision).not.toBe(first.assessmentRevision);
    }).pipe(Effect.provide(layerTest)),
  );

  // oxlint-disable-next-line heurel/no-global-process-runtime -- only a Windows host has cmd.exe
  it.live.skipIf(process.platform !== "win32")(
    "starts an allowlisted .cmd shim on Windows from parsed arguments",
    () =>
      Effect.gen(function* () {
        const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
        const workspaceRoot = yield* workspace;
        yield* writeScript(workspaceRoot, "tsc.cmd", "@echo off\r\necho shim-ran %~1\r\n");
        const result = yield* runner
          .run({ workspaceRoot, checkSpec: { command: `tsc "hello world"` } })
          .pipe(
            Effect.provideService(HostProcess.Environment, {
              ...process.env,
              PATH: workspaceRoot,
              PATHEXT: ".EXE;.CMD",
            }),
          );
        expect(result).toMatchObject({ passed: true, outcomeStatus: "passed" });
        expect(result.output).toContain("shim-ran hello world");
      }).pipe(Effect.provide(layerTest)),
  );
});

describe("LearnVerifierRunner.fillGoCache", () => {
  it.effect("fills once at a time, only for Go, and only Go checks wait for it", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bin = yield* workspace;
      const spawned = yield* Deferred.make<void>();
      const firstExit = yield* Deferred.make<number>();
      const spawns: Array<string> = [];
      const spawner = ChildProcessSpawner.make((command) =>
        Effect.gen(function* () {
          const { args, options } = command as ChildProcess.StandardCommand;
          spawns.push(path.basename(options.cwd ?? "") === "fill" ? "fill" : args.join(" "));
          const code = spawns.length === 1 ? Deferred.await(firstExit) : Effect.succeed(0);
          yield* Deferred.succeed(spawned, undefined);
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.map(code, (exit) => ChildProcessSpawner.ExitCode(exit)),
            exitStatus: Effect.map(code, (exit) => ({
              _tag: "Exited" as const,
              code: ChildProcessSpawner.ExitCode(exit),
            })),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          });
        }),
      );
      const makeRunner = LearnVerifierRunner.LearnVerifierRunner.pipe(
        Effect.provide(
          Layer.fresh(LearnVerifierRunner.layer).pipe(
            Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)),
          ),
        ),
      );
      const withPath = Effect.provideService(HostProcess.Environment, { PATH: bin });
      const goCourse = ["node check.mjs", "go test ./..."];

      const withoutGo = yield* makeRunner;
      yield* withoutGo.fillGoCache(goCourse).pipe(withPath);
      expect(spawns).toEqual([]);

      for (const name of ["go", "go.exe", "node", "node.exe"]) {
        yield* fileSystem.writeFileString(path.join(bin, name), "");
      }
      const runner = yield* makeRunner;
      yield* runner.fillGoCache(["node check.mjs", "cargo test"]).pipe(withPath);
      expect(spawns).toEqual([]);

      const first = yield* runner.fillGoCache(goCourse).pipe(withPath, Effect.forkChild);
      yield* Deferred.await(spawned);
      yield* runner.fillGoCache(goCourse).pipe(withPath);
      expect(spawns).toEqual(["fill"]);

      const check = (command: string) =>
        runner.run({ workspaceRoot: bin, checkSpec: { command } }).pipe(withPath);
      const goCheck = yield* check("go test ./...").pipe(Effect.forkChild);
      // The test clock never moves, so a node check that waited would never end.
      yield* check("node check.mjs");
      expect(spawns).toEqual(["fill", "check.mjs"]);

      yield* Deferred.succeed(firstExit, 1);
      yield* Fiber.join(first);
      expect((yield* Fiber.join(goCheck)).passed).toBe(true);
      expect(spawns).toEqual(["fill", "check.mjs", "test ./..."]);

      yield* runner.fillGoCache(goCourse).pipe(withPath);
      yield* runner.fillGoCache(goCourse).pipe(withPath);
      expect(spawns.filter((spawn) => spawn === "fill")).toHaveLength(2);
    }).pipe(Effect.provide(layerTest)),
  );
});

describe("LearnVerifierRunner.preflight", () => {
  it.live("finds node and names what to install when a runtime is missing", () =>
    Effect.gen(function* () {
      const runner = yield* LearnVerifierRunner.LearnVerifierRunner;
      const cwd = yield* workspace;
      expect(yield* runner.preflight({ cwd, command: "node check.mjs" })).toMatchObject({
        ready: true,
        status: "ready",
        runtime: "node",
      });
      const missing = yield* runner
        .preflight({ cwd, runtime: "go" })
        .pipe(Effect.provideService(HostProcess.Environment, { PATH: cwd }));
      expect(missing).toMatchObject({
        ready: false,
        status: "missing_toolchain",
        runtime: "go",
        fallbackAvailable: false,
      });
      expect(missing.guidance).toContain("go.dev");
      expect(yield* runner.preflight({ cwd, command: "bash -c x" })).toMatchObject({
        ready: false,
        status: "unsupported",
      });
    }).pipe(Effect.provide(layerTest)),
  );
});
