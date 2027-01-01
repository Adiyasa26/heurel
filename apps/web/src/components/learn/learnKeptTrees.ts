import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnTreeSnapshot } from "@heurel/contracts/learn";

const MAX_TREES = 8;
/** By course, the one opened longest ago first. */
const trees = new Map<string, LearnTreeSnapshot>();

const keyOf = (environmentId: EnvironmentId | null, workspaceRoot: string) =>
  JSON.stringify([environmentId, workspaceRoot]);

/** The course as last seen, so that a return to it shows it at once and refreshes it after that. */
export const readKeptLearnTree = (environmentId: EnvironmentId | null, workspaceRoot: string) =>
  trees.get(keyOf(environmentId, workspaceRoot));

export function keepLearnTree(
  environmentId: EnvironmentId | null,
  workspaceRoot: string,
  tree: LearnTreeSnapshot | null,
) {
  const key = keyOf(environmentId, workspaceRoot);
  trees.delete(key);
  if (tree === null) return;
  trees.set(key, tree);
  const [oldest] = trees.keys();
  if (trees.size > MAX_TREES && oldest !== undefined) trees.delete(oldest);
}

export const forgetLearnTrees = () => trees.clear();
