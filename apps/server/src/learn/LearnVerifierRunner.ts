// oxlint-disable-next-line effecttsgo/node-builtin-import -- a synchronous sha256 over a few small check files
import * as NodeCrypto from "node:crypto";

import type {
  LearnCheckOutcomeStatus,
  LearnCheckResult,
  LearnCheckSpec,
  LearnCheckVariant,
  LearnFileCheckSpec,
  LearnMisconceptionRule,
  LearnPreflightResult,
  LearnQuizSpec,
  LearnVisualCheckSpec,
} from "@heurel/contracts/learn";
import * as HostProcess from "@heurel/shared/HostProcess";
import {
  LEARN_CHECK_EXECUTABLES,
  type LearnCheckArgvParse,
  parseSafeCheckArgv,
} from "@heurel/shared/learnCompiler";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import {
  LearnInvalidRequestError,
  LearnPathEscapeError,
  LearnStorageError,
} from "./LearnErrors.ts";

/** A course's own `timeoutMs` can shorten this, never extend it. */
const LEARN_CHECK_TIMEOUT_CEILING_MS = 30_000;
export const LEARN_CHECK_OUTPUT_TAIL_BYTES = 16 * 1024;
const FORCE_KILL_AFTER = "1 second";
const GO_CACHE_FILL_TIMEOUT = "5 minutes";
const GO_CACHE_FILL_ATTEMPTS = 2;
/** With a check's own 30 seconds, it stays under the 60 many agents give a tool call. */
const GO_CACHE_FILL_WAIT = "25 seconds";
const MAX_REVISION_FILE_BYTES = 1024 * 1024;
const MAX_REVISION_CACHE_ENTRIES = 1_000;

const canonicalizeJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (typeof value === "object" && value !== null) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).toSorted()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) sorted[key] = canonicalizeJson(entry);
    }
    return sorted;
  }
  return value;
};

const sha256Tagged = (kind: string, payload: unknown): string => {
  const hash = NodeCrypto.createHash("sha256");
  hash.update(`${kind}\0`);
  hash.update(JSON.stringify(canonicalizeJson(payload)));
  return `sha256:${hash.digest("hex")}`;
};

/** Deterministic revision of a `fileCheck` (target path + assertions; ignores lesson prose). */
export const computeFileCheckRevision = (fileCheck: LearnFileCheckSpec): string =>
  sha256Tagged("file", {
    path: fileCheck.path,
    assertions: fileCheck.assertions,
  });

/** Deterministic revision of a quiz check (threshold + graded question fields; ignores prose). */
export const computeQuizRevision = (quiz: LearnQuizSpec): string =>
  sha256Tagged("quiz", {
    passThreshold: quiz.passThreshold,
    questions: quiz.questions.map((question) => ({
      id: question.id,
      kind: question.kind,
      prompt: question.prompt,
      options: question.options,
      correctIndices: question.correctIndices,
      sampleAnswer: question.sampleAnswer,
      figureId: question.figureId,
    })),
  });

/** Deterministic revision of a `visualCheck` (UIA/AX predicates; ignores lesson prose). */
export const computeVisualCheckRevision = (visualCheck: LearnVisualCheckSpec): string =>
  sha256Tagged("visual-uia", {
    predicates: visualCheck.predicates,
  });

/** Combines one or more per-kind check revisions into a single deterministic node revision. */
export const combineAssessmentRevisions = (
  parts: ReadonlyArray<readonly [kind: "shell" | "file" | "quiz" | "visual-uia", rev: string]>,
): string | undefined => {
  if (parts.length === 0) return undefined;
  if (parts.length === 1) return parts[0]![1];
  return sha256Tagged("combined", parts);
};

const WINDOWS_EXECUTABLE_SUFFIX = /\.(?:exe|cmd|bat|com)$/i;
const WINDOWS_SHIM_SUFFIX = /\.(?:cmd|bat)$/i;
/** cmd.exe still expands or escapes these inside quotes, so a shim never receives them. */
const CMD_SHIM_UNSAFE = /["%^!]/;
/** The second is direnv refusing an `.envrc` that nobody has allowed yet. */
const TOOLCHAIN_BLOCKED = /^FAIL toolchain\b|direnv: error .*\.envrc is blocked\b/m;

export { type LearnCheckArgvParse, parseSafeCheckArgv };

const executableBaseName = (name: string) => name.replace(WINDOWS_EXECUTABLE_SUFFIX, "");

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
 * never reach the course's code. Without `goCacheDir`, Go builds from zero inside `tempHome`.
 */
export function buildSanitizedCheckEnv(
  tempHome: string,
  hostEnv: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
  goCacheDir?: string,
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
    GOCACHE: goCacheDir ?? inHome("go-build"),
    // A kept GOCACHE also keeps test passes, and Go replays one even after a program the test
    // starts has changed. `-count=1` makes every test really run.
    GOFLAGS: "-count=1",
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
  node: "Install Node.js from https://nodejs.org and restart Heurel so it is on PATH.",
  go: "Install Go from https://go.dev/dl and restart Heurel so `go` is on PATH.",
  cargo: "Install Rust with rustup (https://rustup.rs) and restart Heurel.",
  rustc: "Install Rust with rustup (https://rustup.rs) and restart Heurel.",
  python: "Install Python 3 from https://python.org and restart Heurel.",
  python3: "Install Python 3 from https://python.org and restart Heurel.",
  pytest: "Install pytest (`python -m pip install pytest`) and restart Heurel.",
  bun: "Install Bun from https://bun.sh and restart Heurel.",
  deno: "Install Deno from https://deno.com and restart Heurel.",
};

export class LearnVerifierRunner extends Context.Service<
  LearnVerifierRunner,
  {
    /** `workspaceRoot` must already be a resolved real path. */
    readonly run: (input: {
      readonly workspaceRoot: string;
      readonly checkSpec: LearnCheckSpec;
      readonly variant?: LearnCheckVariant | undefined;
      /** Workspace-relative paths (such as the learner's exercise file) excluded from `assessmentRevision`. */
      readonly excludeFiles?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<
      LearnCheckResult,
      LearnPathEscapeError | LearnInvalidRequestError | LearnStorageError
    >;
    /**
     * Deterministic `sha256:...` revision of a shell check (command, cwd, timeoutMs,
     * misconceptionRules, and referenced check files excluding `excludeFiles`). Memoized by
     * referenced file mtime and size so `getTree` stays fast.
     */
    readonly assessmentRevision: (input: {
      readonly workspaceRoot: string;
      readonly checkSpec: LearnCheckSpec;
      readonly excludeFiles?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<string | undefined>;
    /** Whether the toolchain a check needs is on PATH, without running any course code. */
    readonly preflight: (input: {
      readonly command?: string | undefined;
      readonly runtime?: string | undefined;
      readonly cwd: string;
    }) => Effect.Effect<LearnPreflightResult>;
    /**
     * Builds what most Go checks need into the kept build folder, so the first one fits its time
     * limit. Runs no course code. Does nothing unless one of the course's `commands` starts Go.
     */
    readonly fillGoCache: (commands: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("heurel/learn/LearnVerifierRunner") {}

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

const startsGo = (command: string) => {
  const parsed = parseSafeCheckArgv(command);
  return parsed.ok && executableBaseName(parsed.argv[0]).toLowerCase() === "go";
};

// `testing` already builds fmt, strings, errors, sort, sync, os and time; `encoding/json` is the
// common extra. net/http is left out: it is large, and small exercises rarely need it.
const GO_CACHE_FILL_TEST = `package fill

import (
	_ "encoding/json"
	"testing"
)

func TestFill(t *testing.T) {}
`;

const quoteForCmd = (arg: string) => (/[\s"]/.test(arg) || arg.length === 0 ? `"${arg}"` : arg);

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const { providerStatusCacheDir } = yield* ServerConfig.ServerConfig;
  const revisionCache = new Map<string, string>();

  const normalizeComparablePath = (filePath: string) => {
    const normalized = path.normalize(filePath).replaceAll("\\", "/");
    return platform === "win32" ? normalized.toLowerCase() : normalized;
  };

  const resolveExcludedPaths = Effect.fnUntraced(function* (
    workspaceRoot: string,
    excludeFiles: ReadonlyArray<string> | undefined,
  ) {
    const excluded = new Set<string>();
    if (excludeFiles === undefined || excludeFiles.length === 0) return excluded;
    for (const raw of excludeFiles) {
      if (raw.trim().length === 0 || raw.includes("\0")) continue;
      const resolved = path.resolve(workspaceRoot, raw);
      excluded.add(normalizeComparablePath(resolved));
      const real = yield* fileSystem.realPath(resolved).pipe(Effect.option);
      if (Option.isSome(real)) excluded.add(normalizeComparablePath(real.value));
    }
    return excluded;
  });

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

  interface ReferencedFileMeta {
    readonly name: string;
    readonly candidate: string;
    readonly mtimeMs: number;
    readonly size: number;
  }

  const referencedFileMetas = Effect.fn("LearnVerifierRunner.referencedFiles")(function* (
    workspaceRoot: string,
    cwd: string,
    args: ReadonlyArray<string>,
    excluded: ReadonlySet<string>,
  ) {
    const files: Array<ReferencedFileMeta> = [];
    for (const arg of args) {
      if (arg.startsWith("-") || arg.includes("\0")) continue;
      const candidate = path.resolve(cwd, arg);
      const relative = path.relative(workspaceRoot, candidate);
      if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) continue;
      if (excluded.has(normalizeComparablePath(candidate))) continue;
      const real = yield* fileSystem.realPath(candidate).pipe(Effect.option);
      if (Option.isNone(real) || excluded.has(normalizeComparablePath(real.value))) continue;
      const resolved = path.relative(workspaceRoot, real.value);
      if (resolved.startsWith("..") || path.isAbsolute(resolved)) continue;
      const info = yield* fileSystem.stat(real.value).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") continue;
      if (Number(info.value.size) > MAX_REVISION_FILE_BYTES) continue;
      const mtimeMs = Option.match(info.value.mtime, {
        onNone: () => 0,
        onSome: (date) => date.getTime(),
      });
      files.push({
        name: relative.replaceAll("\\", "/"),
        candidate: real.value,
        mtimeMs,
        size: Number(info.value.size),
      });
    }
    return files;
  });

  /** Changes whenever the check's spec or a check script it runs changes, never between runs. */
  const assessmentRevisionOf = Effect.fn("LearnVerifierRunner.assessmentRevision")(function* (
    workspaceRoot: string,
    checkSpec: LearnCheckSpec,
    cwd: string,
    args: ReadonlyArray<string>,
    excluded: ReadonlySet<string>,
    options?: { readonly fresh?: boolean | undefined },
  ) {
    const specParts = [
      checkSpec.command.trim(),
      checkSpec.cwd ?? ".",
      String(checkSpec.timeoutMs ?? ""),
      ...(checkSpec.misconceptionRules ?? []).flatMap((rule) => [
        rule.pattern,
        rule.tag,
        rule.feedback,
      ]),
    ];
    const metas = yield* referencedFileMetas(workspaceRoot, cwd, args, excluded);
    const cacheKey = [
      cwd,
      ...specParts,
      "",
      ...metas.map((meta) => `${meta.name}\u0001${meta.mtimeMs}\u0001${meta.size}`),
    ].join("\0");
    if (options?.fresh !== true) {
      const cached = revisionCache.get(cacheKey);
      if (cached !== undefined) return cached;
    }
    const hash = NodeCrypto.createHash("sha256");
    for (const part of specParts) {
      hash.update(`${part}\0`);
    }
    for (const meta of metas) {
      const bytes = yield* fileSystem.readFile(meta.candidate).pipe(Effect.option);
      if (Option.isSome(bytes)) {
        hash.update(`\0${meta.name}\0`);
        hash.update(bytes.value);
      }
    }
    const revision = `sha256:${hash.digest("hex")}`;
    if (revisionCache.size >= MAX_REVISION_CACHE_ENTRIES) {
      const oldest = revisionCache.keys().next().value;
      if (oldest !== undefined) revisionCache.delete(oldest);
    }
    revisionCache.set(cacheKey, revision);
    return revision;
  });

  const assessmentRevision: LearnVerifierRunner["Service"]["assessmentRevision"] = Effect.fn(
    "LearnVerifierRunner.assessmentRevisionForSpec",
  )(function* ({ workspaceRoot, checkSpec, excludeFiles }) {
    const parsed = parseSafeCheckArgv(checkSpec.command);
    if (!parsed.ok) return undefined;
    const cwd = yield* resolveCwd(workspaceRoot, checkSpec.cwd).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (cwd === undefined) return undefined;
    const excluded = yield* resolveExcludedPaths(workspaceRoot, excludeFiles);
    const [, ...args] = parsed.argv;
    return yield* assessmentRevisionOf(workspaceRoot, checkSpec, cwd, args, excluded);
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

  /** Go's build files, kept between checks. Undefined when the folder cannot be written. */
  const sharedGoCache = Effect.gen(function* () {
    const directory = path.join(providerStatusCacheDir, "learn-go-build");
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    // A new entry each time: overwriting an old one can work where creating is denied.
    const probe = yield* fileSystem.makeTempDirectory({ directory, prefix: "write-probe-" });
    yield* fileSystem.remove(probe, { recursive: true }).pipe(Effect.ignore);
    return directory;
  }).pipe(Effect.orElseSucceed(() => undefined));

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
      ...buildSanitizedCheckEnv(
        input.tempHome,
        hostEnv,
        platform,
        // Go keeps fuzz inputs by package name, not content, so a shared folder would mix two
        // exercises that have the same module name.
        args.some((arg) => /^--?(test\.)?fuzz(=|$)/.test(arg)) ? undefined : yield* sharedGoCache,
      ),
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
    fileSystem.makeTempDirectory({ prefix: "heurel-learn-check-" }),
    (directory) => fileSystem.remove(directory, { recursive: true }).pipe(Effect.ignore),
  ).pipe(
    Effect.flatMap((directory) => fileSystem.realPath(directory)),
    Effect.catchTags({
      PlatformError: (cause) =>
        Effect.fail(new LearnStorageError({ operation: "write", path: "tmp", cause })),
    }),
  );

  /** Completed when the fill ends, however it ends. */
  let runningGoCacheFill: Deferred.Deferred<void> | undefined;

  const run: LearnVerifierRunner["Service"]["run"] = Effect.fn("LearnVerifierRunner.run")(
    function* ({ workspaceRoot, checkSpec, variant, excludeFiles }) {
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
      // Beside a fill, both build the same packages and the check runs out of time.
      if (runningGoCacheFill !== undefined && startsGo(checkSpec.command)) {
        yield* Deferred.await(runningGoCacheFill).pipe(Effect.timeoutOption(GO_CACHE_FILL_WAIT));
      }
      const [, ...args] = parsed.argv;
      const excluded = yield* resolveExcludedPaths(workspaceRoot, excludeFiles);
      const assessmentRevision = yield* assessmentRevisionOf(
        workspaceRoot,
        checkSpec,
        cwd,
        args,
        excluded,
        {
          fresh: true,
        },
      );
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
                "Install it and restart Heurel."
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
          : outcome.kind === "timeout"
            ? "inconclusive"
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
      guidance: RUNTIME_GUIDANCE[base] ?? `Install ${runtime} and restart Heurel.`,
      fallbackAvailable: nodeFallback,
    } satisfies LearnPreflightResult;
  });

  const fillGoCacheOnce = Effect.gen(function* () {
    // Without the kept folder, the build files would be deleted with the scratch home.
    if ((yield* sharedGoCache) === undefined) return false;
    const tempHome = yield* scratchHome;
    const cwd = path.join(tempHome, "fill");
    yield* fileSystem.makeDirectory(cwd);
    yield* fileSystem.writeFileString(path.join(cwd, "go.mod"), "module fill\n\ngo 1.18\n");
    yield* fileSystem.writeFileString(path.join(cwd, "fill_test.go"), GO_CACHE_FILL_TEST);
    const prepared = yield* prepareCommand({
      workspaceRoot: cwd,
      cwd,
      argv: ["go", "test", "."],
      tempHome,
    });
    if (prepared.kind !== "ready") return false;
    // Its own scope, so Go has stopped before the scratch home is removed.
    const exitCode = yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(prepared.command);
        yield* Stream.runDrain(handle.all);
        return yield* handle.exitCode;
      }),
    ).pipe(Effect.timeout(GO_CACHE_FILL_TIMEOUT));
    return Number(exitCode) === 0;
  }).pipe(
    Effect.scoped,
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logDebug("Go's build files for Learn checks were not prepared", cause).pipe(
            Effect.as(false),
          ),
    ),
  );

  // Clients open a course again on every refresh, so tries are counted, not only kept apart.
  let goCacheFillsLeft = GO_CACHE_FILL_ATTEMPTS;
  const fillGoCache: LearnVerifierRunner["Service"]["fillGoCache"] = Effect.fn(
    "LearnVerifierRunner.fillGoCache",
  )(function* (commands) {
    if (runningGoCacheFill !== undefined || goCacheFillsLeft === 0 || !commands.some(startsGo)) {
      return;
    }
    const ended = Deferred.makeUnsafe<void>();
    runningGoCacheFill = ended;
    goCacheFillsLeft -= 1;
    const filled = yield* fillGoCacheOnce.pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          runningGoCacheFill = undefined;
          return Deferred.succeed(ended, undefined);
        }),
      ),
    );
    if (filled) goCacheFillsLeft = 0;
  });

  return LearnVerifierRunner.of({ run, assessmentRevision, preflight, fillGoCache });
});

export const layer = Layer.effect(LearnVerifierRunner, make);
