import type { LearnCheckResult, LearnCheckSpec, LearnMisconceptionRule } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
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

export class LearnVerifierRunner extends Context.Service<
  LearnVerifierRunner,
  {
    /** `workspaceRoot` must already be a resolved real path. */
    readonly run: (input: {
      readonly workspaceRoot: string;
      readonly checkSpec: LearnCheckSpec;
    }) => Effect.Effect<
      LearnCheckResult,
      LearnPathEscapeError | LearnInvalidRequestError | LearnStorageError
    >;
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

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const exists = (candidate: string) =>
    fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false));

  const findOnPath = Effect.fn("LearnVerifierRunner.findOnPath")(function* (name: string) {
    const environment = yield* HostProcess.Environment;
    // Only POSIX hosts look for direnv, so the separator is always ":".
    for (const directory of (environment.PATH ?? "").split(":")) {
      if (directory.length === 0) continue;
      const candidate = path.join(directory, name);
      if (yield* exists(candidate)) return candidate;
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

  const buildCommand = Effect.fn("LearnVerifierRunner.buildCommand")(function* (
    workspaceRoot: string,
    cwd: string,
    command: string,
  ) {
    const platform = yield* HostProcess.Platform;
    // `shell: true` is `cmd.exe /d /s /c "<command>"` with verbatim arguments, which avoids
    // PowerShell's execution policy.
    if (platform === "win32") {
      return {
        command: ChildProcess.make(command, { cwd, shell: true, forceKillAfter: FORCE_KILL_AFTER }),
        usedDirenv: false,
      };
    }
    let wantsDirenv = false;
    for (const directory of new Set([cwd, workspaceRoot])) {
      if (
        (yield* exists(path.join(directory, ".envrc"))) ||
        (yield* exists(path.join(directory, "flake.nix")))
      ) {
        wantsDirenv = true;
      }
    }
    const direnv = wantsDirenv ? yield* findOnPath("direnv") : undefined;
    return direnv === undefined
      ? {
          command: ChildProcess.make(command, {
            cwd,
            shell: "/bin/sh",
            forceKillAfter: FORCE_KILL_AFTER,
          }),
          usedDirenv: false,
        }
      : {
          command: ChildProcess.make(direnv, ["exec", cwd, "sh", "-lc", command], {
            cwd,
            forceKillAfter: FORCE_KILL_AFTER,
          }),
          usedDirenv: true,
        };
  });

  const run: LearnVerifierRunner["Service"]["run"] = Effect.fn("LearnVerifierRunner.run")(
    function* ({ workspaceRoot, checkSpec }) {
      const cwd = yield* resolveCwd(workspaceRoot, checkSpec.cwd);
      const { command, usedDirenv } = yield* buildCommand(workspaceRoot, cwd, checkSpec.command);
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
          const handle = yield* spawner.spawn(command);
          yield* Stream.runForEach(handle.all, (chunk) => Effect.sync(() => tail.push(chunk)));
          return yield* handle.exitCode;
        }),
      ).pipe(
        Effect.timeoutOption(Duration.millis(timeoutMs)),
        Effect.map(
          Option.match({
            onNone: () => ({ kind: "timeout" as const }),
            onSome: (exitCode) => ({ kind: "exited" as const, exitCode: Number(exitCode) }),
          }),
        ),
        Effect.catchTags({
          PlatformError: () => Effect.succeed({ kind: "spawn_error" as const }),
        }),
        Effect.catchDefect(() => Effect.succeed({ kind: "spawn_error" as const })),
      );
      const { text, truncated } = tail.read();
      const ranAt = DateTime.formatIso(yield* DateTime.now);
      const passed = outcome.kind === "exited" && outcome.exitCode === 0;
      const misconception = passed
        ? undefined
        : matchMisconception(checkSpec.misconceptionRules ?? [], text);
      return {
        passed,
        exitCode: outcome.kind === "exited" ? outcome.exitCode : null,
        output: text,
        truncated,
        ...(passed
          ? {}
          : { reasonCode: outcome.kind === "exited" ? ("exit_nonzero" as const) : outcome.kind }),
        ...(misconception === undefined
          ? {}
          : { misconceptionTag: misconception.tag, feedback: misconception.feedback }),
        usedDirenv,
        ranAt,
      } satisfies LearnCheckResult;
    },
  );

  return LearnVerifierRunner.of({ run });
});

export const layer = Layer.effect(LearnVerifierRunner, make);
