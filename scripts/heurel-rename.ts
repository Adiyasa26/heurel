#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot maintenance script; synchronous Node APIs keep it small.
// Renames a T3 Code source tree to Heurel. Run it on a clean checkout of upstream, then merge the
// result: docs/operations/06_upstream-merges.md has the steps.
//
//   node scripts/heurel-rename.ts <dir>          rename the checkout at <dir>
//   node scripts/heurel-rename.ts <dir> --check  change nothing, fail when something is left to do
//
// The same tree always gives the same result, and a second run changes nothing. The formatter and
// the translation catalogs come from this checkout's node_modules, so <dir> needs no install.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { isKeptFile, renamePath, renameText } from "./lib/heurel-rename-rules.ts";

const TOOLS = NodePath.resolve(import.meta.dirname, "..");
const CATALOG_APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const CATALOGS = "src/i18n/translations";

const args = process.argv.slice(2);
const check = args.includes("--check");
const target = args.find((argument) => !argument.startsWith("--"));
if (!target) {
  console.error("Usage: node scripts/heurel-rename.ts <checkout> [--check]");
  process.exit(2);
}
const root = NodePath.resolve(target);
const inRoot = (path: string) => NodePath.join(root, path);

const run = (command: string, commandArgs: ReadonlyArray<string>, cwd: string) => {
  const result = NodeChildProcess.spawnSync(command, commandArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${commandArgs.join(" ")} failed in ${cwd}\n${result.error?.message ?? ""}${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout;
};

type Catalog = Record<string, unknown>;
const readCatalog = (path: string): Catalog => JSON.parse(NodeFS.readFileSync(path, "utf8"));

const files = run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], root)
  .split("\0")
  .filter((path) => path !== "" && !path.startsWith(".repos/"))
  .filter((path) => NodeFS.lstatSync(inRoot(path), { throwIfNoEntry: false })?.isFile());

const moves = files.flatMap((from) => {
  const to = renamePath(from);
  return to === from ? [] : [{ from, to }];
});
const taken = new Set(files.map((path) => path.toLowerCase()));
const clashes = moves.filter(({ to }) => taken.has(to.toLowerCase()));
if (clashes.length > 0) {
  throw new Error(
    `These files would replace another:\n${clashes.map(({ from, to }) => `${from} -> ${to}`).join("\n")}`,
  );
}

const edits = files.flatMap((path) => {
  if (isKeptFile(path)) return [];
  const bytes = NodeFS.readFileSync(inRoot(path));
  if (bytes.includes(0)) return [];
  const before = bytes.toString("utf8");
  const after = renameText(path, before);
  return after === before ? [] : [{ path, before, after }];
});

if (check) {
  for (const { path } of edits) console.log(`text  ${path}`);
  for (const { from, to } of moves) console.log(`move  ${from} -> ${to}`);
  console.log(`${edits.length} files to edit, ${moves.length} to move.`);
  process.exit(edits.length + moves.length === 0 ? 0 : 1);
}

// pnpm-lock.yaml records the hash of each patch and of pnpm's own hook file.
const lockfile = edits.find(({ path }) => path === "pnpm-lock.yaml");
const sha256 = (text: string, encoding: "hex" | "base64") =>
  NodeCrypto.createHash("sha256").update(text).digest(encoding);
if (lockfile) {
  for (const { path, before, after } of edits) {
    const encoding = path.startsWith("patches/") ? "hex" : "base64";
    if (encoding === "base64" && path !== ".pnpmfile.cjs") continue;
    lockfile.after = lockfile.after.replaceAll(sha256(before, encoding), sha256(after, encoding));
  }
}

for (const { path, after } of edits) NodeFS.writeFileSync(inRoot(path), after);
for (const { from, to } of moves) {
  NodeFS.mkdirSync(NodePath.dirname(inRoot(to)), { recursive: true });
  NodeFS.renameSync(inRoot(from), inRoot(to));
  let folder = NodePath.dirname(inRoot(from));
  while (folder !== root && NodeFS.readdirSync(folder).length === 0) {
    NodeFS.rmdirSync(folder);
    folder = NodePath.dirname(folder);
  }
}
// Windows keeps neither executable bits nor symlinks on disk, so Git would record a moved one as a
// plain file. The "git add" that follows reads the renamed content and keeps the mode set here.
const special = new Map(
  run("git", ["ls-files", "-s", "-z"], root)
    .split("\0")
    .filter((entry) => /^(?:100755|120000) /.test(entry))
    .map((entry) => {
      const [mode, blob] = entry.split(" ");
      return [entry.slice(entry.indexOf("\t") + 1), [mode, blob].join(",")] as const;
    }),
);
const movedSpecial = moves.flatMap(({ from, to }) => {
  const entry = special.get(from);
  return entry ? ["--cacheinfo", [entry, to].join(",")] : [];
});
if (movedSpecial.length > 0) run("git", ["update-index", "--add", ...movedSpecial], root);
console.log(`Edited ${edits.length} files and moved ${moves.length}.`);

if (edits.length > 0) {
  withTools(() => {
    for (const app of CATALOG_APPS) rekeyCatalogs(app);
    run(process.execPath, [viteplus(), "fmt"], root);
  });
  console.log("Rebuilt the translation catalogs and formatted the tree.");
}

function viteplus() {
  const manifest = NodePath.join(TOOLS, "node_modules/vite-plus/package.json");
  const { bin } = JSON.parse(NodeFS.readFileSync(manifest, "utf8")) as {
    bin: Record<string, string>;
  };
  return NodePath.join(NodePath.dirname(manifest), bin.vp ?? "bin/vp");
}

/** Lends <dir> this checkout's node_modules for as long as `use` runs. */
function withTools(use: () => void) {
  const lent = ["", ...CATALOG_APPS]
    .map((folder) => NodePath.join(folder, "node_modules"))
    .filter((path) => !NodeFS.existsSync(inRoot(path)));
  for (const path of lent) {
    NodeFS.symlinkSync(NodePath.join(TOOLS, path), inRoot(path), "junction");
  }
  try {
    use();
  } finally {
    // unlink removes the link itself. A recursive delete would empty this checkout's node_modules.
    for (const path of lent) NodeFS.unlinkSync(inRoot(path));
  }
}

/**
 * A catalog key is a hash of the English message, so a renamed message has a new key. GT writes the
 * new keys with English text; this puts each translation back under the key its message has now.
 */
function rekeyCatalogs(app: string) {
  const folder = NodePath.join(root, app, CATALOGS);
  const source = NodePath.join(folder, "en.json");
  const locales = NodeFS.readdirSync(folder).filter(
    (name) => name.endsWith(".json") && name !== "en.json",
  );
  const oldEnglish = readCatalog(source);
  const oldLocales = new Map(
    locales.map((name) => [name, readCatalog(NodePath.join(folder, name))]),
  );
  run(process.execPath, ["node_modules/gt/bin/main.js", "generate"], NodePath.join(root, app));

  const newEnglish = readCatalog(source);
  const retired = new Map<string, Array<string>>();
  for (const [key, message] of Object.entries(oldEnglish)) {
    if (key in newEnglish) continue;
    const text = JSON.stringify(message);
    const keys = retired.get(text);
    if (keys) keys.push(key);
    else retired.set(text, [key]);
  }
  // Messages with equal text differ only by context, and GT lists both catalogs in source order.
  const previousKey = new Map(
    Object.entries(newEnglish).flatMap(([key, message]) => {
      const previous =
        key in oldEnglish ? undefined : retired.get(JSON.stringify(message))?.shift();
      return previous === undefined ? [] : [[key, previous] as const];
    }),
  );
  for (const [name, old] of oldLocales) {
    const path = NodePath.join(folder, name);
    const translated = Object.entries(readCatalog(path)).map(([key, seeded]) => {
      const previous = previousKey.get(key);
      return [key, previous === undefined ? seeded : (old[previous] ?? seeded)] as const;
    });
    NodeFS.writeFileSync(path, `${JSON.stringify(Object.fromEntries(translated), null, 2)}\n`);
  }
  const lost = Object.keys(newEnglish).filter(
    (key) => !(key in oldEnglish) && !previousKey.has(key),
  );
  if (lost.length > 0)
    console.warn(`${app}: ${lost.length} messages need a translation: ${lost.join(", ")}`);
}
