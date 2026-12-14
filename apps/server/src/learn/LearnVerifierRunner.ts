// oxlint-disable-next-line effecttsgo/node-builtin-import -- a synchronous sha256 over a few small check files
import * as NodeCrypto from "node:crypto";

import type {
  LearnCheckOutcomeStatus,
  LearnCheckResult,
  LearnCheckSpec,
  LearnCheckVariant,
  LearnMisconceptionRule,
  LearnPreflightResult,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isSafeCheckCommandString } from "@t3tools/shared/learnCompiler";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  LearnInvalidRequestError,
  LearnPathEscapeError,
  LearnStorageError,
} from "./LearnErrors.ts";

/** A course's own `timeoutMs` can shorten this, never extend it. */
const LEARN_CHECK_TIMEOUT_CEILING_MS = 30_000;
export const LEARN_CHECK_OUTPUT_TAIL_BYTES = 16 * 1024;
const FORCE_KILL_AFTER = "1 second";
const MAX_REVISION_FILE_BYTES = 1024 * 1024;

/** Toolchains a check may start. Anything else, a path included, is refused before it runs. */
const LEARN_CHECK_EXECUTABLES: ReadonlySet<string> = new Set([
  "node",
  "go",
  "cargo",
  "python",
  "python3",
  "pytest",
  "npx",
  "pnpm",
  "bun",
  "deno",
  "rustc",
  "vitest",
  "tsc",
]);

const WINDOWS_EXECUTABLE_SUFFIX = /\.(?:exe|cmd|bat|com)$/i;
const WINDOWS_SHIM_SUFFIX = /\.(?:cmd|bat)$/i;
/** cmd.exe still expands or escapes these inside quotes, so a shim never receives them. */
const CMD_SHIM_UNSAFE = /["%^!]/;
const TOOLCHAIN_BLOCKED = /^FAIL toolchain\b/m;

export type LearnCheckArgvParse =
  | { readonly ok: true; readonly argv: readonly [string, ...string[]] }
  | {
      readonly ok: false;
      readonly reason: "empty" | "unsafe-metacharacter" | "unterminated-quote" | "not-allowed";
    };

const executableBaseName = (name: string) => name.replace(WINDOWS_EXECUTABLE_SUFFIX, "");

/**
 * Splits a check command into a program and its arguments, with no shell between them. Quotes
 * group words; inside double quotes `\"` and `\\` are escapes and every other backslash is
 * literal, so Windows paths survive. The program must be a bare allowlisted toolchain name.
 */
export function parseSafeCheckArgv(command: string): LearnCheckArgvParse {
  if (command.trim().length === 0) return { ok: false, reason: "empty" };
  if (!isSafeCheckCommandString(command)) return { ok: false, reason: "unsafe-metacharacter" };
  const argv: string[] = [];
  let current = "";
  let inWord = false;
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else current += char;
      continue;
    }
    if (quote === '"') {
      const next = command[index + 1];
      if (char === "\\" && (next === '"' || next === "\\")) {
        current += next;
        index += 1;
      } else if (char === '"') {
        quote = undefined;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      inWord = true;
    } else if (/\s/.test(char)) {
      if (inWord) argv.push(current);
      current = "";
      inWord = false;
    } else {
      current += char;
      inWord = true;
    }
  }
  if (quote !== undefined) return { ok: false, reason: "unterminated-quote" };
  if (inWord) argv.push(current);
  const [executable, ...args] = argv;
  if (
    executable === undefined ||
    /[\\/]/.test(executable) ||
    !LEARN_CHECK_EXECUTABLES.has(executableBaseName(executable).toLowerCase())
  ) {
    return { ok: false, reason: "not-allowed" };
  }
  return { ok: true, argv: [executable, ...args] };
}

/** Host variables a toolchain needs to start, copied as they are. Nothing else is inherited. */
const PASSTHROUGH_ENV = ["PATH", "LANG", "LC_ALL", "NO_COLOR"] as const;
const WINDOWS_PASSTHROUGH_ENV = ["SystemRoot", "ComSpec", "PATHEXT", "WINDIR"] as const;

const readHostEnv = (
  hostEnv: Readonly<Record<string, string | undefined>>,
  name: string,
  platform: NodeJS.Platform,
) => {
  if (platform !== "win32") return hostEnv[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(hostEnv)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
};

/**
 * The whole environment of a check: the host's PATH and locale, home and temp folders inside
 * `tempHome`, and offline toolchain settings. Keys, tokens, and anything else the server holds
 * never reach the course's code.
 */
export function buildSanitizedCheckEnv(
  tempHome: string,
  hostEnv: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): Record<string, string> {
  const env: Record<string, string> = {};
  const names =
    platform === "win32" ? [...PASSTHROUGH_ENV, ...WINDOWS_PASSTHROUGH_ENV] : PASSTHROUGH_ENV;
  for (const name of names) {
    const value = readHostEnv(hostEnv, name, platform);
    if (value !== undefined) env[name] = value;
  }
  const separator = platform === "win32" ? "\\" : "/";
  const inHome = (name: string) => `${tempHome}${separator}${name}`;
  Object.assign(env, {
    HOME: tempHome,
    USERPROFILE: tempHome,
    TMP: tempHome,
    TEMP: tempHome,
    TMPDIR: tempHome,
    GOTOOLCHAIN: "local",
    GOPROXY: "off",
    GOWORK: "off",
    GOPATH: inHome("go"),
    GOCACHE: inHome("go-build"),
    NPM_CONFIG_OFFLINE: "true",
    CARGO_NET_OFFLINE: "true",
  });
  if (platform === "win32") {
    env.APPDATA = inHome("AppData");
    env.LOCALAPPDATA = inHome("LocalAppData");
  }
  return env;
}

/**
 * rustup keeps toolchains under the real home, so a check that runs `cargo` or `rustc` is pointed
 * back at them; those folders hold toolchains, and the env stays offline.
 */
const rustToolchainEnv = (
  hostEnv: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
  hostHome: string,
  join: (...parts: ReadonlyArray<string>) => string,
): Record<string, string> => ({
  RUSTUP_HOME: readHostEnv(hostEnv, "RUSTUP_HOME", platform) ?? join(hostHome, ".rustup"),
  CARGO_HOME: readHostEnv(hostEnv, "CARGO_HOME", platform) ?? join(hostHome, ".cargo"),
});

const RUNTIME_GUIDANCE: Readonly<Record<string, string>> = {
  node: "Install Node.js from https://nodejs.org and restart T3 Code so it is on PATH.",
  go: "Install Go from https://go.dev/dl and restart T3 Code so `go` is on PATH.",
  cargo: "Install Rust with rustup (https://rustup.rs) and restart T3 Code.",
  rustc: "Install Rust with rustup (https://rustup.rs) and restart T3 Code.",
  python: "Install Python 3 from https://python.org and restart T3 Code.",
  python3: "Install Python 3 from https://python.org and restart T3 Code.",
  pytest: "Install pytest (`python -m pip install pytest`) and restart T3 Code.",
  bun: "Install Bun from https://bun.sh and restart T3 Code.",
  deno: "Install Deno from https://deno.com and restart T3 Code.",
};

export class LearnVerifierRunner extends Context.Service<
  LearnVerifierRunner,
  {
    /** `workspaceRoot` must already be a resolved real path. */
    readonly run: (input: {
      readonly workspaceRoot: string;
      readonly checkSpec: LearnCheckSpec;
      readonly variant?: LearnCheckVariant | undefined;
    }) => Effect.Effect<
      LearnCheckResult,
      LearnPathEscapeError | LearnInvalidRequestError | LearnStorageError
    >;
    /** Whether the toolchain a check needs is on PATH, without running any course code. */
    readonly preflight: (input: {
      readonly command?: string | undefined;
      readonly runtime?: string | undefined;
      readonly cwd: string;
    }) => Effect.Effect<LearnPreflightResult>;
  }
>()("t3/learn/LearnVerifierRunner") {}

/** Keeps the last `limit` bytes of everything pushed. */
const makeTail = (limit: number) => {
  let chunks: Uint8Array[] = [];
  let held = 0;
  let total = 0;
  return {
    push: (chunk: Uint8Array) => {
      chunks.push(chunk);
      held += chunk.byteLength;
      total += chunk.byteLength;
      while (chunks.length > 1 && held - (chunks[0]?.byteLength ?? 0) >= limit) {
        held -= chunks.shift()?.byteLength ?? 0;
      }
    },
    read: () => {
      const joined = Buffer.concat(chunks);
      chunks = [joined];
      const bytes = joined.byteLength > limit ? joined.subarray(joined.byteLength - limit) : joined;
      return { text: bytes.toString("utf8").replace(/^�+/, ""), truncated: total > limit };
    },
  };
};

const matchMisconception = (
  rules: ReadonlyArray<LearnMisconceptionRule>,
  output: string,
): LearnMisconceptionRule | undefined =>
  rules.find((rule) => {
    try {
      return new RegExp(rule.pattern, "m").test(output);
    } catch {
      return output.includes(rule.pattern);
    }
  });

const quoteForCmd = (arg: string) => (/[\s"]/.test(arg) || arg.length === 0 ? `"${arg}"` : arg);

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const exists = (candidate: string) =>
    fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false));

  const isFile = (candidate: string) =>
    fileSystem.stat(candidate).pipe(
      Effect.map((info) => info.type === "File"),
      Effect.orElseSucceed(() => false),
    );

  /** Resolves `name` the way the OS would, PATHEXT included on Windows, but only from `PATH`. */
  const findOnPath = Effect.fn("LearnVerifierRunner.findOnPath")(function* (
    name: string,
    env: Readonly<Record<string, string | undefined>>,
  ) {
    const platform = yield* HostProcess.Platform;
    const delimiter = platform === "win32" ? ";" : ":";
    const extensions =
      platform !== "win32" || WINDOWS_EXECUTABLE_SUFFIX.test(name)
        ? [""]
        : (readHostEnv(env, "PATHEXT", platform) ?? ".COM;.EXE;.BAT;.CMD")
            .split(";")
            .filter((extension) => extension.length > 0);
    for (const directory of (readHostEnv(env, "PATH", platform) ?? "").split(delimiter)) {
      if (directory.length === 0) continue;
      for (const extension of extensions) {
        const candidate = path.join(directory, `${name}${extension}`);
        if (yield* isFile(candidate)) return candidate;
      }
    }
    return undefined;
  });

  const resolveCwd = Effect.fn("LearnVerifierRunner.resolveCwd")(function* (
    workspaceRoot: string,
    cwd: string | undefined,
  ) {
    const requested = cwd ?? ".";
    if (requested.includes("\0")) {
      return yield* new LearnPathEscapeError({ path: requested, boundary: "workspace" });
    }
    const candidate = path.resolve(workspaceRoot, requested);
    const real = yield* fileSystem.realPath(candidate).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.fail(new LearnInvalidRequestError({ reason: "check-cwd-missing" }))
            : Effect.fail(new LearnStorageError({ operation: "read", path: candidate, cause })),
      }),
    );
    const relative = path.relative(workspaceRoot, real);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      return yield* new LearnPathEscapeError({ path: requested, boundary: "workspace" });
    }
    return real;
  });

  /** Arguments that name a file inside `cwd`, such as `exercises/checks/unwrap.mjs`. */
  const referencedFiles = Effect.fn("LearnVerifierRunner.referencedFiles")(function* (
    cwd: string,
    args: ReadonlyArray<string>,
  ) {
    const files: Array<{ readonly name: string; readonly bytes: Uint8Array }> = [];
    for (const arg of args) {
      if (arg.startsWith("-") || arg.includes("\0")) continue;
      const candidate = path.resolve(cwd, arg);
      const relative = path.relative(cwd, candidate);
      if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) continue;
      const info = yield* fileSystem.stat(candidate).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") continue;
      if (Number(info.value.size) > MAX_REVISION_FILE_BYTES) continue;
      const bytes = yield* fileSystem.readFile(candidate).pipe(Effect.option);
      if (Option.isSome(bytes))
        files.push({ name: relative.replaceAll("\\", "/"), bytes: bytes.value });
    }
    return files;
  });

  /** Changes whenever the check's spec or a check script it runs changes, never between runs. */
  const assessmentRevisionOf = Effect.fn("LearnVerifierRunner.assessmentRevision")(function* (
    checkSpec: LearnCheckSpec,
    cwd: string,
    args: ReadonlyArray<string>,
  ) {
    const hash = NodeCrypto.createHash("sha256");
    for (const part of [
      checkSpec.command.trim(),
      checkSpec.cwd ?? ".",
      String(checkSpec.timeoutMs ?? ""),
      ...(checkSpec.misconceptionRules ?? []).flatMap((rule) => [
        rule.pattern,
        rule.tag,
        rule.feedback,
      ]),
    ]) {
      hash.update(`${part}\0`);
    }
    for (const file of yield* referencedFiles(cwd, args)) {
      hash.update(`\0${file.name}\0`);
      hash.update(file.bytes);
    }
    return `sha256:${hash.digest("hex")}`;
  });

  const wantsDirenv = Effect.fn("LearnVerifierRunner.wantsDirenv")(function* (
    workspaceRoot: string,
    cwd: string,
  ) {
    for (const directory of new Set([cwd, workspaceRoot])) {
      if (
        (yield* exists(path.join(directory, ".envrc"))) ||
        (yield* exists(path.join(directory, "flake.nix")))
      ) {
        return true;
      }
    }
    return false;
  });

  type Prepared =
    | {
        readonly kind: "ready";
        readonly command: ChildProcess.Command;
        readonly usedDirenv: boolean;
      }
    | { readonly kind: "missing"; readonly executable: string }
    | { readonly kind: "refused"; readonly message: string };

  const prepareCommand = Effect.fn("LearnVerifierRunner.prepareCommand")(function* (input: {
    readonly workspaceRoot: string;
    readonly cwd: string;
    readonly argv: readonly [string, ...string[]];
    readonly tempHome: string;
  }) {
    const platform = yield* HostProcess.Platform;
    const hostEnv = yield* HostProcess.Environment;
    const hostHome = yield* HostProcess.HomeDirectory;
    const [executable, ...args] = input.argv;
    const base = executableBaseName(executable).toLowerCase();
    const env = {
      ...buildSanitizedCheckEnv(input.tempHome, hostEnv, platform),
      ...(base === "cargo" || base === "rustc"
        ? rustToolchainEnv(hostEnv, platform, hostHome, (...parts) => path.join(...parts))
        : {}),
    };
    if (platform !== "win32" && (yield* wantsDirenv(input.workspaceRoot, input.cwd))) {
      const direnv = yield* findOnPath("direnv", hostEnv);
      if (direnv !== undefined) {
        // direnv finds its allow list under the real data and config homes.
        const direnvEnv = {
          ...env,
          XDG_DATA_HOME:
            readHostEnv(hostEnv, "XDG_DATA_HOME", platform) ?? path.join(hostHome, ".local/share"),
          XDG_CONFIG_HOME:
            readHostEnv(hostEnv, "XDG_CONFIG_HOME", platform) ?? path.join(hostHome, ".config"),
        };
        return {
          kind: "ready",
          command: ChildProcess.make(direnv, ["exec", input.cwd, executable, ...args], {
            cwd: input.cwd,
            env: direnvEnv,
            forceKillAfter: FORCE_KILL_AFTER,
          }),
          usedDirenv: true,
        } satisfies Prepared;
      }
    }
    const resolved = yield* findOnPath(executable, env);
    if (resolved === undefined) return { kind: "missing", executable } satisfies Prepared;
    if (platform === "win32" && WINDOWS_SHIM_SUFFIX.test(resolved)) {
      // Windows starts a .cmd shim only through cmd.exe. The line is rebuilt from the parsed,
      // allowlisted argv, never the course's raw text, and chaining characters were refused.
      if (args.some((arg) => CMD_SHIM_UNSAFE.test(arg))) {
        return {
          kind: "refused",
          message: `"${executable}" runs through cmd.exe on Windows, which cannot pass arguments containing ", %, ^, or ! safely.`,
        } satisfies Prepared;
      }
      return {
        kind: "ready",
        command: ChildProcess.make([resolved, ...args].map(quoteForCmd).join(" "), {
          cwd: input.cwd,
          env,
          shell: true,
          forceKillAfter: FORCE_KILL_AFTER,
        }),
        usedDirenv: false,
      } satisfies Prepared;
    }
    return {
      kind: "ready",
      command: ChildProcess.make(resolved, args, {
        cwd: input.cwd,
        env,
        forceKillAfter: FORCE_KILL_AFTER,
      }),
      usedDirenv: false,
    } satisfies Prepared;
  });

  /** A scratch home for one check, removed when the check ends, however it ends. */
  const scratchHome = Effect.acquireRelease(
    fileSystem.makeTempDirectory({ prefix: "t3-learn-check-" }),
    (directory) => fileSystem.remove(directory, { recursive: true }).pipe(Effect.ignore),
  ).pipe(
    Effect.flatMap((directory) => fileSystem.realPath(directory)),
    Effect.catchTags({
      PlatformError: (cause) =>
        Effect.fail(new LearnStorageError({ operation: "write", path: "tmp", cause })),
    }),
  );

  const run: LearnVerifierRunner["Service"]["run"] = Effect.fn("LearnVerifierRunner.run")(
    function* ({ workspaceRoot, checkSpec, variant }) {
      const cwd = yield* resolveCwd(workspaceRoot, checkSpec.cwd);
      const parsed = parseSafeCheckArgv(checkSpec.command);
      const ranAtNow = Effect.map(DateTime.now, DateTime.formatIso);
      const common = {
        usedDirenv: false,
        sandboxed: true,
        ...(variant === undefined ? {} : { variant }),
      };
      if (!parsed.ok) {
        return {
          passed: false,
          exitCode: null,
          output: `This check was not run: ${
            parsed.reason === "not-allowed"
              ? `its program is not one of ${[...LEARN_CHECK_EXECUTABLES].join(", ")}.`
              : parsed.reason === "unsafe-metacharacter"
                ? "it chains, pipes, redirects, or substitutes commands."
                : parsed.reason === "unterminated-quote"
                  ? "a quote is never closed."
                  : "it is empty."
          } The course needs fixing; this says nothing about your work.`,
          truncated: false,
          reasonCode: "spawn_error",
          outcomeStatus: "inconclusive",
          ranAt: yield* ranAtNow,
          ...common,
        } satisfies LearnCheckResult;
      }
      const [, ...args] = parsed.argv;
      const assessmentRevision = yield* assessmentRevisionOf(checkSpec, cwd, args);
      const timeoutMs = Math.max(
        1,
        Math.min(
          checkSpec.timeoutMs ?? LEARN_CHECK_TIMEOUT_CEILING_MS,
          LEARN_CHECK_TIMEOUT_CEILING_MS,
        ),
      );
      const tail = makeTail(LEARN_CHECK_OUTPUT_TAIL_BYTES);
      const outcome = yield* Effect.scoped(
        Effect.gen(function* () {
          const tempHome = yield* scratchHome;
          const prepared = yield* prepareCommand({
            workspaceRoot,
            cwd,
            argv: parsed.argv,
            tempHome,
          });
          if (prepared.kind !== "ready") return prepared;
          const exitCode = yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(prepared.command);
              yield* Stream.runForEach(handle.all, (chunk) => Effect.sync(() => tail.push(chunk)));
              return yield* handle.exitCode;
            }),
          ).pipe(
            Effect.timeoutOption(Duration.millis(timeoutMs)),
            Effect.map(
              Option.match({
                onNone: () => ({ kind: "timeout" as const, usedDirenv: prepared.usedDirenv }),
                onSome: (code) => ({
                  kind: "exited" as const,
                  exitCode: Number(code),
                  usedDirenv: prepared.usedDirenv,
                }),
              }),
            ),
            Effect.catchTags({
              PlatformError: () =>
                Effect.succeed({ kind: "spawn_error" as const, usedDirenv: prepared.usedDirenv }),
            }),
            Effect.catchDefect(() =>
              Effect.succeed({ kind: "spawn_error" as const, usedDirenv: prepared.usedDirenv }),
            ),
          );
          return exitCode;
        }),
      );
      const ranAt = yield* ranAtNow;
      if (outcome.kind === "missing" || outcome.kind === "refused") {
        const guidance =
          outcome.kind === "missing"
            ? `"${outcome.executable}" is not installed or not on PATH. ${
                RUNTIME_GUIDANCE[executableBaseName(outcome.executable).toLowerCase()] ??
                "Install it and restart T3 Code."
              }`
            : outcome.message;
        return {
          passed: false,
          exitCode: null,
          output: `${guidance} This says nothing about your work.`,
          truncated: false,
          reasonCode: "spawn_error",
          outcomeStatus: outcome.kind === "missing" ? "environment_blocked" : "inconclusive",
          assessmentRevision,
          ranAt,
          ...common,
        } satisfies LearnCheckResult;
      }
      const { text, truncated } = tail.read();
      const exited = outcome.kind === "exited";
      const toolchainBlocked = !(exited && outcome.exitCode === 0) && TOOLCHAIN_BLOCKED.test(text);
      const passed = exited && outcome.exitCode === 0 && !toolchainBlocked;
      const outcomeStatus: LearnCheckOutcomeStatus = passed
        ? "passed"
        : toolchainBlocked || outcome.kind === "spawn_error"
          ? "environment_blocked"
          : "failed";
      const misconception =
        outcomeStatus === "failed"
          ? matchMisconception(checkSpec.misconceptionRules ?? [], text)
          : undefined;
      return {
        passed,
        exitCode: exited ? outcome.exitCode : null,
        output: text,
        truncated,
        ...(passed ? {} : { reasonCode: exited ? ("exit_nonzero" as const) : outcome.kind }),
        ...(misconception === undefined
          ? {}
          : { misconceptionTag: misconception.tag, feedback: misconception.feedback }),
        ranAt,
        outcomeStatus,
        assessmentRevision,
        ...common,
        usedDirenv: outcome.usedDirenv,
      } satisfies LearnCheckResult;
    },
  );

  const preflight: LearnVerifierRunner["Service"]["preflight"] = Effect.fn(
    "LearnVerifierRunner.preflight",
  )(function* (input) {
    const parsed = input.command === undefined ? undefined : parseSafeCheckArgv(input.command);
    if (parsed !== undefined && !parsed.ok) {
      return {
        ready: false,
        status: "unsupported",
        runtime: input.runtime ?? "unknown",
        message:
          "The course's check command cannot run here: it is not a single allowlisted program.",
        guidance: `Checks must start one of ${[...LEARN_CHECK_EXECUTABLES].join(", ")}, with no shell operators.`,
        fallbackAvailable: false,
      } satisfies LearnPreflightResult;
    }
    const runtime = (input.runtime ?? parsed?.argv[0] ?? "node").trim();
    const platform = yield* HostProcess.Platform;
    const hostEnv = yield* HostProcess.Environment;
    const env = buildSanitizedCheckEnv(input.cwd, hostEnv, platform);
    const resolved = yield* findOnPath(runtime, env);
    if (resolved !== undefined) {
      return {
        ready: true,
        status: "ready",
        runtime,
        message: `${runtime} is available (${resolved}).`,
        fallbackAvailable: false,
      } satisfies LearnPreflightResult;
    }
    const base = executableBaseName(runtime).toLowerCase();
    const nodeFallback = base !== "node" && (yield* findOnPath("node", env)) !== undefined;
    return {
      ready: false,
      status: "missing_toolchain",
      runtime,
      message: `${runtime} is not installed or not on PATH, so this course's checks cannot run yet.`,
      guidance: RUNTIME_GUIDANCE[base] ?? `Install ${runtime} and restart T3 Code.`,
      fallbackAvailable: nodeFallback,
    } satisfies LearnPreflightResult;
  });

  return LearnVerifierRunner.of({ run, preflight });
});

export const layer = Layer.effect(LearnVerifierRunner, make);
