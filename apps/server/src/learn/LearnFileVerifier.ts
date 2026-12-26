// oxlint-disable effecttsgo/node-builtin-import -- the isolated parser process is an external runtime boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import {
  LEARN_CHECK_MAX_FILE_BYTES,
  type LearnCheckReasonCode,
  type LearnCheckResult,
  type LearnFileAssertion,
  type LearnFileCheckSpec,
} from "@heurel/contracts/learn";
import * as HostProcess from "@heurel/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { LearnPathEscapeError, LearnStorageError } from "./LearnErrors.ts";
import type { LearnFileVerdict } from "./learnOoxml.ts";

const LearnFileVerdictSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("graded"),
    criteria: Schema.Array(
      Schema.Struct({
        label: Schema.String,
        passed: Schema.Boolean,
        detail: Schema.optional(Schema.String),
      }),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("unreadable"), detail: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("missing") }),
]);
const decodeVerdict = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnFileVerdictSchema));

export class LearnFileWorkerError extends Schema.TaggedError<LearnFileWorkerError>()(
  "LearnFileWorkerError",
  {
    reason: Schema.Literals(["timeout", "spawn_error", "crashed"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The file check worker failed: ${this.reason}.`;
  }
}

/** Parses and grades one file out of process; tests substitute it. */
export type LearnFileWorker = (input: {
  readonly path: string;
  readonly assertions: ReadonlyArray<LearnFileAssertion>;
}) => Effect.Effect<LearnFileVerdict, LearnFileWorkerError>;

/** `graded` is false when the file could not be read, which says nothing about the learner. */
export interface LearnFileCheckOutcome {
  readonly result: LearnCheckResult;
  readonly graded: boolean;
}

export class LearnFileVerifier extends Context.Service<
  LearnFileVerifier,
  {
    /** `workspaceRoot` must already be a resolved real path. */
    readonly verify: (input: {
      readonly workspaceRoot: string;
      readonly fileCheck: LearnFileCheckSpec;
    }) => Effect.Effect<LearnFileCheckOutcome, LearnPathEscapeError | LearnStorageError>;
    /** Grades a file the server already holds, such as an upload; `label` names it to the learner. */
    readonly verifyFile: (input: {
      /** Undefined when the file is already gone, which grades as `file_missing`. */
      readonly filePath: string | undefined;
      readonly label: string;
      readonly assertions: ReadonlyArray<LearnFileAssertion>;
    }) => Effect.Effect<LearnFileCheckOutcome>;
  }
>()("heurel/learn/LearnFileVerifier") {}

const WORKER_TIMEOUT_MS = 15_000;

const workerFailureReason = (cause: unknown): LearnFileWorkerError["reason"] => {
  if (!(cause instanceof Error)) return "crashed";
  const code = "code" in cause ? cause.code : undefined;
  // OS errors such as ENOENT mean the worker never ran; a killed worker without one timed out.
  if (typeof code === "string" && /^E[A-Z0-9]+$/.test(code)) return "spawn_error";
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "crashed";
  return "killed" in cause && cause.killed === true ? "timeout" : "crashed";
};

const makeChildWorker = Effect.gen(function* () {
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const environment = yield* HostProcess.Environment;
  // In a bundle import.meta.url is bin.mjs; development and tests use this source module.
  const entry = NodeURL.fileURLToPath(
    new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "./bin.mjs", import.meta.url),
  );
  const worker: LearnFileWorker = Effect.fn("LearnFileVerifier.worker")(function* ({
    path,
    assertions,
  }) {
    const stdout = yield* Effect.tryPromise({
      try: (signal) =>
        new Promise<string>((resolve, reject) => {
          const child = NodeChildProcess.execFile(
            executable,
            [...(isExecutable ? [] : [entry]), "__learn-file-check", path],
            {
              signal,
              timeout: WORKER_TIMEOUT_MS,
              maxBuffer: 1024 * 1024,
              encoding: "utf8",
              windowsHide: true,
              env: {
                ...environment,
                ELECTRON_RUN_AS_NODE: "1",
                NODE_OPTIONS: `${environment.NODE_OPTIONS ?? ""} --max-old-space-size=192`,
              },
            },
            (error, output) => (error ? reject(error) : resolve(output)),
          );
          child.stdin?.end(JSON.stringify(assertions));
        }),
      catch: (cause) => new LearnFileWorkerError({ reason: workerFailureReason(cause), cause }),
    });
    return yield* decodeVerdict(stdout).pipe(
      Effect.mapError((cause) => new LearnFileWorkerError({ reason: "crashed", cause })),
    );
  });
  return worker;
});

const isOutside = (relative: string, path: Path.Path) =>
  relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

/** Builds the verifier around `worker`; every parse waits for the one before it. */
export const makeWithWorker = Effect.fn("LearnFileVerifier.make")(function* (
  worker: LearnFileWorker,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // One parser at a time bounds a hostile file's memory to a single 192 MiB child.
  const lock = yield* Semaphore.make(1);

  /** The file's real path, or undefined when it does not exist. */
  const resolveTarget = Effect.fn("LearnFileVerifier.resolveTarget")(function* (
    workspaceRoot: string,
    requested: string,
  ) {
    const escape = new LearnPathEscapeError({ path: requested, boundary: "workspace" });
    if (requested.includes("\0")) return yield* escape;
    const candidate = path.resolve(workspaceRoot, requested);
    if (isOutside(path.relative(workspaceRoot, candidate), path)) return yield* escape;
    const real = yield* fileSystem.realPath(candidate).pipe(
      Effect.map((resolved): string | undefined => resolved),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: candidate, cause })),
      }),
    );
    // A symlink inside the workspace may still point out of it.
    if (real !== undefined && isOutside(path.relative(workspaceRoot, real), path)) {
      return yield* escape;
    }
    return real;
  });

  const grade = Effect.fn("LearnFileVerifier.grade")(function* (input: {
    readonly target: string | undefined;
    readonly label: string;
    readonly missing: string;
    readonly assertions: ReadonlyArray<LearnFileAssertion>;
  }) {
    const { target, label, missing, assertions } = input;
    const info =
      target === undefined
        ? undefined
        : yield* fileSystem.stat(target).pipe(Effect.orElseSucceed(() => undefined));
    const ungraded = (reasonCode: LearnCheckReasonCode, output: string) =>
      Effect.map(DateTime.now, (now) => ({
        graded: false,
        result: {
          passed: false,
          exitCode: null,
          output,
          truncated: false,
          reasonCode,
          ...(reasonCode === "timeout" ? { outcomeStatus: "inconclusive" as const } : {}),
          usedDirenv: false,
          ranAt: DateTime.formatIso(now),
          verifier: "file",
        } satisfies LearnCheckResult,
      }));
    if (target === undefined || info === undefined) {
      return yield* ungraded("file_missing", missing);
    }
    if (info.type !== "File") {
      return yield* ungraded("file_unreadable", `${label} is not a file.`);
    }
    if (Number(info.size) > LEARN_CHECK_MAX_FILE_BYTES) {
      return yield* ungraded("file_too_large", `${label} is larger than 16 MB.`);
    }
    const run = yield* Effect.result(
      worker({ path: target, assertions }).pipe(lock.withPermits(1)),
    );
    if (Result.isFailure(run)) {
      const { reason } = run.failure;
      yield* Effect.logWarning("Learn file check worker failed.", { reason });
      return yield* reason === "timeout"
        ? ungraded("timeout", `${label} took too long to read.`)
        : reason === "spawn_error"
          ? ungraded("spawn_error", "The file checker could not start.")
          : ungraded("file_unreadable", `${label} could not be read safely.`);
    }
    const verdict = run.success;
    if (verdict.kind === "missing") {
      return yield* ungraded("file_missing", missing);
    }
    if (verdict.kind === "unreadable") {
      return yield* ungraded("file_unreadable", verdict.detail);
    }
    const passed =
      verdict.criteria.length > 0 && verdict.criteria.every((criterion) => criterion.passed);
    const ranAt = DateTime.formatIso(yield* DateTime.now);
    return {
      graded: true,
      result: {
        passed,
        exitCode: null,
        // The web client reads ✓/✗ lines back into a criteria list.
        output: verdict.criteria
          .map((criterion) =>
            criterion.passed
              ? `✓ ${criterion.label}`
              : `✗ ${criterion.label}${criterion.detail ? `. ${criterion.detail}` : ""}`,
          )
          .join("\n"),
        truncated: false,
        ...(passed ? {} : { reasonCode: "assertion_failed" as const }),
        usedDirenv: false,
        ranAt,
        verifier: "file",
      },
    } satisfies LearnFileCheckOutcome;
  });

  const verify: LearnFileVerifier["Service"]["verify"] = Effect.fn("LearnFileVerifier.verify")(
    function* ({ workspaceRoot, fileCheck }) {
      return yield* grade({
        target: yield* resolveTarget(workspaceRoot, fileCheck.path),
        label: fileCheck.path,
        missing: `${fileCheck.path} is not in the workspace yet.`,
        assertions: fileCheck.assertions,
      });
    },
  );

  const verifyFile: LearnFileVerifier["Service"]["verifyFile"] = ({
    filePath,
    label,
    assertions,
  }) =>
    grade({
      target: filePath,
      label,
      missing: `${label} is gone; upload it again.`,
      assertions,
    });

  return LearnFileVerifier.of({ verify, verifyFile });
});

export const layer = Layer.effect(
  LearnFileVerifier,
  Effect.flatMap(makeChildWorker, (worker) => makeWithWorker(worker)),
);
