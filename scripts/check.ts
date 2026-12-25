// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A command entry point: it only starts other tools and passes their exit code on.
// `vp run check [paths]`: format, lint and type errors, plus `astro check` for the marketing site.
// `astro check` always reads the whole site, so paths the site cannot import leave it out.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { vitePlusCommand } from "./check-changed-command.ts";

const root = NodePath.join(import.meta.dirname, "..");

/** The site's folder and those of the workspace packages it uses, directly or through another. */
function siteFolders(folder = NodePath.join(root, "apps/marketing"), found = new Set<string>()) {
  if (found.has(folder)) return found;
  found.add(folder);
  const manifest: Partial<Record<"dependencies" | "devDependencies", Record<string, string>>> =
    JSON.parse(NodeFS.readFileSync(NodePath.join(folder, "package.json"), "utf8"));
  const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
  for (const [name, version] of Object.entries(dependencies)) {
    if (!version.startsWith("workspace:")) continue;
    siteFolders(NodeFS.realpathSync(NodePath.join(folder, "node_modules", name)), found);
  }
  return found;
}

const contains = (folder: string, path: string) => {
  const relative = NodePath.relative(folder, path);
  return !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};

/**
 * Root files such as tsconfig.base.json can change any package, and a glob can match any folder.
 * A path that looks outside the checkout may reach it through a link.
 */
function canAffectSite(paths: Array<string>) {
  const folders = [...siteFolders()];
  return paths.some((path) => {
    const absolute = NodePath.resolve(path);
    return (
      /[*?[\]{}!]/.test(path) ||
      NodePath.dirname(absolute) === root ||
      !contains(root, absolute) ||
      folders.some((folder) => contains(folder, absolute) || contains(absolute, folder))
    );
  });
}

function run(command: string, args: Array<string>) {
  const result = NodeChildProcess.spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) console.error(result.error.message);
  return result.status ?? 1;
}

const args = process.argv.slice(2);
const paths = args.filter((arg) => !arg.startsWith("-"));
let status = 0;
if (paths.length === 0 || canAffectSite(paths)) {
  status = run(...vitePlusCommand(["run", "--filter", "@heurel/marketing", "typecheck"]));
} else {
  console.log("Skipped astro check: the marketing site does not use these paths.");
}
if (status === 0) {
  status = run(process.execPath, [
    NodePath.join(root, "node_modules/@effect/tsgo/dist/effect-tsgo.cjs"),
    "vp",
    "check",
    ...args,
  ]);
}
process.exitCode = status;
