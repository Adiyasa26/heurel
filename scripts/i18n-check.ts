#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const APPS = [
  { app: "apps/web", inputs: ["apps/web"] },
  { app: "apps/mobile", inputs: ["apps/mobile", "apps/mobile-nitro"] },
  { app: "apps/desktop", inputs: ["apps/desktop"] },
];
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
function fingerprint({ app, inputs }: (typeof APPS)[number]) {
  try {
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

let failed = false;
let drifted = false;
const unchanged: Array<string> = [];

for (const target of APPS) {
  const { app } = target;
  const cwd = NodePath.join(root, app);
  if (!NodeFS.existsSync(NodePath.join(cwd, "node_modules/gt/bin/main.js"))) {
    failed = true;
    console.error(
      `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
    );
    continue;
  }
  const inputs = fingerprint(target);
  if (inputs !== undefined && readPassed()[app]?.includes(inputs)) {
    unchanged.push(app);
    continue;
  }
  // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
  const gt = NodeChildProcess.spawnSync(
    process.execPath,
    ["node_modules/gt/bin/main.js", "generate", "--check"],
    { cwd, encoding: "utf8" },
  );
  if (gt.status !== 0) {
    failed = true;
    if (gt.error || gt.signal) {
      console.error(`${app}: GT check did not complete: ${gt.error?.message ?? gt.signal}`);
      continue;
    }
    drifted = true;
    console.error(`${app}: catalog check failed\n${gt.stdout}${gt.stderr}`);
    continue;
  }
  // gt may have missed an edit made while it ran, so a pass counts only if nothing changed.
  if (inputs !== undefined && inputs === fingerprint(target)) {
    const passed = readPassed();
    passed[app] = [inputs, ...(passed[app] ?? [])].slice(0, KEPT_PASSES);
    try {
      NodeFS.mkdirSync(NodePath.dirname(passedFile), { recursive: true });
      NodeFS.writeFileSync(passedFile, JSON.stringify(passed));
    } catch {
      // Without the record the next run checks this app again.
    }
  }
}

if (failed) {
  if (drifted) {
    console.error(
      "\nIf catalogs drifted, run `vp run i18n:generate` in the app and translate any new keys.",
    );
  }
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.map(({ app }) => app).join(", ")}.`);
  if (unchanged.length > 0) {
    console.log(`Not checked again, same files as an earlier pass: ${unchanged.join(", ")}.`);
  }
}
