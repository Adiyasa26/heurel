// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A command entry point: it only starts other tools, repeats their failures and passes their exit code on.
// `vp run check [paths]`: format, lint and type errors, plus `astro check` for the marketing site.
// `astro check` always reads the whole site, so paths the site cannot import leave it out.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { vitePlusCommand } from "./check-changed-command.ts";
import { failureReport } from "./check-failures.ts";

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

/** Shows the tool's output as it arrives, and repeats its failures at the end if it fails. */
async function run(name: string, command: string, args: Array<string>) {
  const child = NodeChildProcess.spawn(command, args, {
    cwd: root,
    stdio: ["inherit", "pipe", "pipe"],
    // Output is piped, so keep the colors a terminal would get.
    env: process.stdout.isTTY ? { ...process.env, FORCE_COLOR: "1" } : process.env,
  });
  const chunks: Array<Buffer> = [];
  for (const [from, to] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ] as const) {
    from.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      to.write(chunk);
    });
  }
  const status = await new Promise<number>((resolve) => {
    child.on("error", (error) => {
      console.error(error.message);
      chunks.push(Buffer.from(error.message));
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
  if (status !== 0) {
    const output = Buffer.concat(chunks).toString("utf8");
    console.log(`\n${failureReport([{ name, outcome: "FAIL", output }])}`);
  }
  return status;
}

const args = process.argv.slice(2);
const paths = args.filter((arg) => !arg.startsWith("-"));
let status = 0;
if (paths.length === 0 || canAffectSite(paths)) {
  status = await run(
    "astro check",
    ...vitePlusCommand(["run", "--filter", "@heurel/marketing", "typecheck"]),
  );
} else {
  console.log("Skipped astro check: the marketing site does not use these paths.");
}
if (status === 0) {
  status = await run("format, lint and types", process.execPath, [
    NodePath.join(root, "node_modules/@effect/tsgo/dist/effect-tsgo.cjs"),
    "vp",
    "check",
    ...args,
  ]);
}
process.exitCode = status;
