import { normalizeLearnWorkspacePath } from "@heurel/shared/learnCompiler";
import { parseLearnNodeMarkdown } from "@heurel/shared/learnTree";
import { LEGACY_LEARN_DATA_DIR } from "@heurel/shared/legacyNames";

export type LearnHistoryKind =
  | "init"
  | "plan"
  | "material"
  | "exercise"
  | "quiz"
  | "project"
  | "repair"
  | "progress"
  | "update";

/** What finished just before Learn looks for changes to commit. */
export type LearnHistoryTrigger = "turn" | "check" | "resume" | "rename" | "ids";

export interface LearnHistoryChange {
  /** Workspace-relative, `/`-separated. */
  readonly path: string;
  readonly change: "added" | "modified" | "deleted";
}

export interface LearnHistoryNodeInfo {
  readonly kind?: string;
  readonly role?: string;
}

export interface LearnHistoryCommitPlan {
  readonly kind: LearnHistoryKind;
  readonly message: string;
  readonly paths: ReadonlyArray<string>;
}

export const LEARN_HISTORY_AUTHOR = {
  name: "Heurel",
  email: "heurel@local",
} as const;

/** Written at init so `git status` already hides what Learn never commits. */
export const LEARN_COURSE_GITIGNORE = [
  "# Learn progress and private learner data",
  ".heurel-learn/",
  `${LEGACY_LEARN_DATA_DIR}/`,
  "# Secrets",
  ".env",
  ".env.*",
  "!.env.example",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "secrets/",
  "# Screenshots",
  "screenshots/",
  "Screenshot*",
  "Screen Shot*",
  "# Temporary files",
  "*.tmp",
  "*.temp",
  "*.swp",
  "*~",
  "~$*",
  "tmp/",
  "temp/",
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  "node_modules/",
  "",
].join("\n");

/** An older course has no `.gitignore` of its own, so what its exercises build is listed too. */
export const LEARN_OLDER_COURSE_EXCLUDE = [
  LEARN_COURSE_GITIGNORE.trimEnd(),
  "# Build output",
  "target/",
  "dist/",
  "build/",
  "__pycache__/",
  ".venv/",
  "obj/",
  "*.exe",
  "*.o",
  "*.obj",
  "*.pdb",
  "*.class",
  "# A lesson can have one of these names",
  "!/course/nodes/*/",
  "",
].join("\n");

const PRIVATE_DIRECTORIES: ReadonlyArray<string> = [".heurel-learn", LEGACY_LEARN_DATA_DIR];

export const isLearnPrivateFolder = (relativePath: string): boolean =>
  PRIVATE_DIRECTORIES.includes(relativePath.split("/")[0] ?? "");

const EXCLUDED_DIRECTORIES = new Set([
  ...PRIVATE_DIRECTORIES,
  ".git",
  "secrets",
  ".secrets",
  "screenshots",
  "tmp",
  "temp",
  ".tmp",
  "node_modules",
]);

const EXCLUDED_BASENAMES: ReadonlyArray<RegExp> = [
  /^\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^(\.npmrc|\.netrc|\.pypirc|credentials\.json|service-account.*\.json)$/i,
  /^secrets?\.[a-z0-9]+$/i,
  /^(screenshot|screen shot|capture)[ _-]?.*\.(png|jpe?g|gif|webp|bmp)$/i,
  /\.(tmp|temp|swp|swo|bak|orig)$/i,
  /~$/,
  /^~\$/,
  /^progress\.sqlite(-\w+)?$/i,
  /^(\.ds_store|thumbs\.db|desktop\.ini)$/i,
];

const ALLOWED_BASENAMES: ReadonlyArray<RegExp> = [/^\.env\.(example|sample|template)$/i];

/** Paths Learn never stages, whatever `.gitignore` says now. */
function isLearnHistoryExcluded(relativePath: string): boolean {
  const segments = relativePath.split("/").filter(Boolean);
  const basename = segments.at(-1) ?? "";
  if (segments.slice(0, -1).some((segment) => EXCLUDED_DIRECTORIES.has(segment.toLowerCase()))) {
    return true;
  }
  if (EXCLUDED_DIRECTORIES.has(basename.toLowerCase())) return true;
  if (ALLOWED_BASENAMES.some((pattern) => pattern.test(basename))) return false;
  return EXCLUDED_BASENAMES.some((pattern) => pattern.test(basename));
}

type Area = "plan" | "material" | "quiz" | "exercise" | "project";

const nodeArea = (node: LearnHistoryNodeInfo | undefined): Area => {
  if (node?.role === "capstone") return "project";
  if (node?.kind === "quiz") return "quiz";
  if (node?.kind === "hands-on") return "exercise";
  return "material";
};

function describe(
  path: string,
  nodes: ReadonlyMap<string, LearnHistoryNodeInfo>,
): { area: Area; scope: string; course: boolean } {
  const segments = path.split("/");
  if (segments[0] === "course") {
    if (segments[1] === "nodes" && segments.length > 3) {
      const slug = segments[2] ?? "";
      return { area: nodeArea(nodes.get(slug)), scope: slug, course: true };
    }
    const name = (segments.at(-1) ?? path).replace(/\.[^.]+$/, "");
    return { area: "plan", scope: name, course: true };
  }
  if (segments[0] === "exercises") {
    return { area: "exercise", scope: segments[1] ?? "exercises", course: false };
  }
  return { area: "project", scope: segments.length > 1 ? `${segments[0]}/` : path, course: false };
}

function scopeSummary(scopes: ReadonlyArray<string>): string {
  const unique = Array.from(new Set(scopes)).toSorted();
  const shown = unique.slice(0, 3).join(", ");
  return unique.length > 3 ? `${shown} (+${unique.length - 3} more)` : shown;
}

/**
 * The commit Learn makes for these changes, or null when nothing is left to commit. The same
 * changes always produce the same kind and message.
 */
export function planLearnHistoryCommit(input: {
  readonly trigger: LearnHistoryTrigger;
  readonly changes: ReadonlyArray<LearnHistoryChange>;
  readonly nodes?: ReadonlyMap<string, LearnHistoryNodeInfo>;
}): LearnHistoryCommitPlan | null {
  const nodes = input.nodes ?? new Map();
  const isOurs = (path: string) =>
    // Heurel wrote ids into the map. Anything else that changed is for the next commit.
    input.trigger === "ids" ? path === "course/tree.json" : !isLearnHistoryExcluded(path);
  const changes = input.changes
    .filter((change) => isOurs(change.path))
    .toSorted((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (changes.length === 0) return null;
  const described = changes.map((change) => ({ ...change, ...describe(change.path, nodes) }));
  const areas = new Set(described.map((entry) => entry.area));
  const touchesCourse = described.some((entry) => entry.course);

  let kind: LearnHistoryKind;
  if (input.trigger !== "turn") {
    // Between turns only the learner or another tool changed files.
    kind = touchesCourse ? "update" : "progress";
  } else if (described.every((entry) => entry.course && entry.change === "modified")) {
    // A turn that only edits course files that already existed fixes the course.
    kind = "repair";
  } else if (areas.has("plan") && described.some((entry) => entry.change === "added")) {
    kind = "plan";
  } else if (areas.size === 1) {
    kind = [...areas][0] ?? "update";
  } else {
    kind = "update";
  }

  const summary = scopeSummary(described.map((entry) => entry.scope));
  return {
    kind,
    message: `learn(${kind}): ${summary}`,
    paths: changes.map((change) => change.path),
  };
}

/** Parses `git status --porcelain=v1 -z` into unstaged changes; staged entries are reported apart. */
export function parseLearnHistoryStatus(stdout: string): {
  readonly changes: ReadonlyArray<LearnHistoryChange>;
  readonly staged: ReadonlyArray<string>;
} {
  const changes: LearnHistoryChange[] = [];
  const staged: string[] = [];
  const records = stdout.split("\0");
  for (let index = 0; index < records.length; index++) {
    const record = records[index] ?? "";
    if (record.length < 4) continue;
    const indexStatus = record[0];
    const worktreeStatus = record[1];
    const path = record.slice(3);
    // Renames and copies carry their source path as the next record.
    if (indexStatus === "R" || indexStatus === "C") index++;
    if (indexStatus !== " " && indexStatus !== "?" && indexStatus !== "!") {
      staged.push(path);
      continue;
    }
    if (indexStatus === "?") {
      changes.push({ path, change: "added" });
    } else if (worktreeStatus === "D") {
      changes.push({ path, change: "deleted" });
    } else if (worktreeStatus !== " ") {
      changes.push({ path, change: "modified" });
    }
  }
  return { changes, staged };
}

/** `slug -> { kind, role }` from `course/tree.json`, tolerating any shape it does not expect. */
export function readLearnHistoryNodes(
  treeJson: string | undefined,
): Map<string, LearnHistoryNodeInfo> {
  const nodes = new Map<string, LearnHistoryNodeInfo>();
  if (treeJson === undefined) return nodes;
  let parsed: unknown;
  try {
    parsed = JSON.parse(treeJson);
  } catch {
    return nodes;
  }
  const list =
    typeof parsed === "object" && parsed !== null && "nodes" in parsed ? parsed.nodes : undefined;
  if (!Array.isArray(list)) return nodes;
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.slug !== "string") continue;
    nodes.set(record.slug, {
      ...(typeof record.kind === "string" ? { kind: record.kind } : {}),
      ...(typeof record.role === "string" ? { role: record.role } : {}),
    });
  }
  return nodes;
}

/**
 * Normalized workspace-relative exercise files (`exercise` and `fileCheck.path`) named by a
 * lesson's `material.md`. Both sides go through `normalizeLearnWorkspacePath`.
 */
export function readLearnLessonExercisePaths(materialMarkdown: string): ReadonlyArray<string> {
  const parsed = parseLearnNodeMarkdown(materialMarkdown);
  const paths: string[] = [];
  const exercise = normalizeLearnWorkspacePath(parsed.exercise);
  if (exercise !== undefined) paths.push(exercise);
  const fileCheckPath = normalizeLearnWorkspacePath(parsed.fileCheck?.path);
  if (fileCheckPath !== undefined && fileCheckPath !== exercise) paths.push(fileCheckPath);
  return paths;
}

/**
 * Normalized keys of exercise files named strictly by lessons outside `chapterSlugs`. Any file
 * also named by a lesson inside `chapterSlugs` is kept so growing files are saved with the chapter.
 */
export function otherChapterExercisePathKeys(input: {
  readonly lessons: ReadonlyArray<{
    readonly slug: string;
    readonly exercisePaths: ReadonlyArray<string>;
  }>;
  readonly chapterSlugs: ReadonlyArray<string>;
  readonly caseInsensitive?: boolean | undefined;
}): ReadonlySet<string> {
  const keyOf = (file: string) => (input.caseInsensitive === true ? file.toLowerCase() : file);
  const inChapter = new Set(input.chapterSlugs);
  const thisChapterFiles = new Set<string>();
  const otherChapterFiles = new Set<string>();
  for (const lesson of input.lessons) {
    const target = inChapter.has(lesson.slug) ? thisChapterFiles : otherChapterFiles;
    for (const raw of lesson.exercisePaths) {
      const normalized = normalizeLearnWorkspacePath(raw);
      if (normalized !== undefined) target.add(keyOf(normalized));
    }
  }
  for (const file of thisChapterFiles) {
    otherChapterFiles.delete(file);
  }
  return otherChapterFiles;
}
