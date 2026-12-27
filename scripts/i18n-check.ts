#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- The record of earlier passes uses synchronous Node APIs to stay small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"] as const;
type App = (typeof APPS)[number];

const APP_INPUTS: Record<App, ReadonlyArray<string>> = {
  "apps/web": ["apps/web"],
  "apps/mobile": ["apps/mobile", "apps/mobile-nitro"],
  "apps/desktop": ["apps/desktop"],
};
// gt follows imports and tsconfig paths out of the folders in gt.config.json, so every package
// counts for every app. It also compares GT versions across all manifests. It never reads tests.
const COMMON_INPUTS = [
  "packages",
  "scripts/lib",
  "tsconfig*.json",
  "pnpm-workspace.yaml",
  ":(exclude)*.test.ts",
  ":(exclude)*.test.tsx",
];
// Only tracked ones: finding new manifests would walk the whole checkout, and an install adds them
// to the installed lockfile.
const MANIFESTS = [":(glob)**/package.json", ":(exclude).repos"];
const KEPT_PASSES = 20;

const root = NodePath.resolve(import.meta.dirname, "..");
const passedFile = NodePath.join(root, "node_modules/.cache/heurel-i18n-check.json");

const git = (args: Array<string>, input = "") =>
  NodeChildProcess.execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "ignore"],
  });

/**
 * Identifies everything an app's check reads, or undefined without Git. Git compares file dates, so
 * only edited files are opened. gt opens every source, which is slow under a virus scanner.
 */
function fingerprint(app: App) {
  try {
    const inputs = APP_INPUTS[app];
    const paths = ["--", ...inputs, ...COMMON_INPUTS];
    const trackedPaths = [...paths, ...MANIFESTS];
    // gt also reads files Git ignores: generated sources and .env files. Exact paths keep Git out
    // of node_modules.
    const ignored = [
      ...[...inputs, "packages/client-runtime", "packages/shared"].map((folder) => `${folder}/src`),
      ...[".env", ".env.local", ".env.production"].map((file) => `${app}/${file}`),
    ];
    const edited = [
      ...new Set(
        [
          git(["ls-files", "-z", "--modified", ...trackedPaths]),
          git(["ls-files", "-z", "--others", "--exclude-standard", ...paths]),
          git(["ls-files", "-z", "--others", "--", ...ignored]),
        ]
          .join("")
          .split("\0")
          .filter((file) => file !== ""),
      ),
    ].sort();
    const present = edited.filter((file) => NodeFS.existsSync(NodePath.join(root, file)));
    const hash = NodeCrypto.createHash("sha256");
    hash.update(NodeFS.readFileSync(import.meta.filename));
    // The installed packages, which can be older than pnpm-lock.yaml.
    hash.update(NodeFS.readFileSync(NodePath.join(root, "node_modules/.pnpm/lock.yaml")));
    hash.update(git(["ls-files", "-z", "--stage", ...trackedPaths]));
    hash.update(JSON.stringify([edited, present]));
    if (present.length > 0) hash.update(git(["hash-object", "--stdin-paths"], present.join("\n")));
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}

function readPassed(): Record<string, Array<string>> {
  try {
    return JSON.parse(NodeFS.readFileSync(passedFile, "utf8")) ?? {};
  } catch {
    return {};
  }
}

function recordPass(app: App, inputs: string) {
  const passed = readPassed();
  passed[app] = [inputs, ...(passed[app] ?? [])].slice(0, KEPT_PASSES);
  try {
    NodeFS.mkdirSync(NodePath.dirname(passedFile), { recursive: true });
    NodeFS.writeFileSync(passedFile, JSON.stringify(passed));
  } catch {
    // Without the record the next run checks this app again.
  }
}

const checkCatalogs = Effect.fn("i18nCheck")(function* (apps: ReadonlyArray<App>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const unchanged: Array<App> = [];
  let failed = false;
  let drifted = false;

  const check = Effect.fnUntraced(function* (app: App) {
    const cwd = path.join(root, app);
    if (!(yield* fs.exists(path.join(cwd, "node_modules/gt/bin/main.js")))) {
      failed = true;
      yield* Console.error(
        `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
      );
      return;
    }
    const inputs = yield* Effect.sync(() => fingerprint(app));
    if (inputs !== undefined && readPassed()[app]?.includes(inputs)) {
      unchanged.push(app);
      return;
    }
    // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
    const gt = yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make("node", ["node_modules/gt/bin/main.js", "generate", "--check"], {
            cwd,
          }),
        );
        const [output, exitCode] = yield* Effect.all(
          [Stream.mkString(Stream.decodeText(handle.all)), handle.exitCode],
          { concurrency: 2 },
        );
        return { output, exitCode };
      }),
    ).pipe(Effect.result);
    if (gt._tag === "Failure") {
      failed = true;
      yield* Console.error(`${app}: GT check did not complete: ${gt.failure.message}`);
    } else if (gt.success.exitCode !== 0) {
      failed = true;
      drifted = true;
      yield* Console.error(`${app}: catalog check failed\n${gt.success.output}`);
    } else {
      // gt may have missed an edit made while it ran, so a pass counts only if nothing changed.
      yield* Effect.sync(() => {
        if (inputs !== undefined && inputs === fingerprint(app)) recordPass(app, inputs);
      });
    }
  });
  yield* Effect.forEach(new Set(apps), check, { concurrency: "unbounded", discard: true });

  if (failed) {
    if (drifted) {
      yield* Console.error(
        "\nIf catalogs drifted, run `vp run i18n:generate` in the app and translate any new keys.",
      );
    }
    yield* Effect.sync(() => (process.exitCode = 1));
  } else {
    yield* Console.log(`i18n catalogs match the source in ${apps.join(", ")}.`);
    if (unchanged.length > 0) {
      yield* Console.log(
        `Not checked again, same files as an earlier pass: ${unchanged.join(", ")}.`,
      );
    }
  }
});

const command = Command.make(
  "i18n-check",
  {
    apps: Argument.Literals("app", APPS).pipe(
      Argument.withDescription("Apps to check. Defaults to all of them."),
      Argument.variadic(),
    ),
  },
  ({ apps }) => checkCatalogs(apps.length > 0 ? apps : APPS),
).pipe(Command.withDescription("Check that committed GT catalogs match the source."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
