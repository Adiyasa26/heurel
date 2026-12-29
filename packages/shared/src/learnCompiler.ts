import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnCheckSpec,
  type LearnCourseCompileIssue,
  type LearnCourseCompileNodeReport,
  type LearnCourseCompileReport,
  type LearnCourseDiscriminabilityIssue,
  type LearnFileAssertion,
  type LearnFileCheckSpec,
  type LearnQuizSpec,
  type LearnUiPredicate,
  type LearnVerificationTier,
  type LearnVisualCheckSpec,
  type LearnWagerSpec,
} from "@heurel/contracts/learn";

import { parseLearnPracticeUrl } from "./learnPracticeUrl.ts";
import {
  buildLearnRouteSlugs,
  hasActionableLearnSteps,
  isMeaningfulLearnText,
  learnNodeDirectPrerequisites,
  type LearnNodeSource,
  type ParsedLearnTree,
  normalizeLearnNodeKind,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  resolveLearnRelationships,
} from "./learnTree.ts";

const UNSAFE_COMMAND = /[;&|`<>\r\n]|\$\(/;

/** Toolchains a check may start. Anything else, a path included, is refused before it runs. */
export const LEARN_CHECK_EXECUTABLES: ReadonlySet<string> = new Set([
  "node",
  "go",
  "cargo",
  "python",
  "python3",
  "pytest",
  "npx",
  "pnpm",
  "bun",
  "deno",
  "rustc",
  "vitest",
  "tsc",
]);

const WINDOWS_EXECUTABLE_SUFFIX = /\.(?:exe|cmd|bat|com)$/i;

export type LearnCheckArgvParse =
  | { readonly ok: true; readonly argv: readonly [string, ...string[]] }
  | {
      readonly ok: false;
      readonly reason: "empty" | "unsafe-metacharacter" | "unterminated-quote" | "not-allowed";
    };

const executableBaseName = (name: string) => name.replace(WINDOWS_EXECUTABLE_SUFFIX, "");

/**
 * A check command runs as one program with arguments: no chaining, pipes, redirects, background
 * jobs, or command substitution, so a course cannot smuggle a second command past review.
 */
export function isSafeCheckCommandString(command: string): boolean {
  return command.trim().length > 0 && !UNSAFE_COMMAND.test(command);
}

/**
 * Splits a check command into a program and its arguments, with no shell between them. Quotes
 * group words; inside double quotes `\"` and `\\` are escapes and every other backslash is
 * literal, so Windows paths survive. The program must be a bare allowlisted toolchain name.
 */
export function parseSafeCheckArgv(command: string): LearnCheckArgvParse {
  if (command.trim().length === 0) return { ok: false, reason: "empty" };
  if (!isSafeCheckCommandString(command)) return { ok: false, reason: "unsafe-metacharacter" };
  const argv: string[] = [];
  let current = "";
  let inWord = false;
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else current += char;
      continue;
    }
    if (quote === '"') {
      const next = command[index + 1];
      if (char === "\\" && (next === '"' || next === "\\")) {
        current += next;
        index += 1;
      } else if (char === '"') {
        quote = undefined;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      inWord = true;
    } else if (/\s/.test(char)) {
      if (inWord) argv.push(current);
      current = "";
      inWord = false;
    } else {
      current += char;
      inWord = true;
    }
  }
  if (quote !== undefined) return { ok: false, reason: "unterminated-quote" };
  if (inWord) argv.push(current);
  const [executable, ...args] = argv;
  if (
    executable === undefined ||
    /[\\/]/.test(executable) ||
    !LEARN_CHECK_EXECUTABLES.has(executableBaseName(executable).toLowerCase())
  ) {
    return { ok: false, reason: "not-allowed" };
  }
  return { ok: true, argv: [executable, ...args] };
}

/**
 * Normalizes a workspace-relative path using `/` separators and rejects null bytes, absolute
 * paths, drive letters, UNC paths, and `..` traversal segments.
 */
export function normalizeLearnWorkspacePath(
  raw: string | undefined,
  options?: { readonly allowRoot?: boolean | undefined },
): string | undefined {
  if (raw === undefined || raw.includes("\0")) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const slashed = trimmed.replaceAll("\\", "/");
  if (slashed.startsWith("/") || /^[a-zA-Z]:/.test(slashed)) return undefined;
  const normalized = slashed.replace(/^(?:\.\/)+/, "");
  const segments = normalized.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) return undefined;
  if (segments.length === 0) {
    return options?.allowRoot === true ? "." : undefined;
  }
  return segments.join("/");
}

const NODE_INLINE_FLAGS = new Set([
  "-e",
  "--eval",
  "-p",
  "--print",
  "-v",
  "--version",
  "-h",
  "--help",
]);
const NODE_VALUE_FLAGS = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "-C",
  "--conditions",
  "--env-file",
  "--env-file-if-exists",
  "--inspect-port",
  "--redirect-warnings",
  "--title",
  "--max-old-space-size",
  "--test-name-pattern",
  "--test-reporter",
  "--test-reporter-destination",
]);
const PYTHON_INLINE_FLAGS = new Set(["-c", "-m", "-V", "--version", "-h", "--help"]);
const PYTHON_VALUE_FLAGS = new Set(["-W", "-X"]);
const PYTEST_VALUE_FLAGS = new Set([
  "-k",
  "-m",
  "-c",
  "-o",
  "--rootdir",
  "--confcutdir",
  "--junitxml",
  "--maxfail",
  "-n",
]);
const SCRIPT_FILE_EXT = /\.(?:mjs|cjs|js|mts|cts|ts|tsx|jsx)$/i;
const GLOB_CHARS = /[*?[\]{}]/;

/**
 * Extracts a single explicit script file argument from an allowlisted check argv so static
 * validation can verify the file exists and is non-empty without executing any course code.
 */
export function extractCheckScriptPath(argv: readonly [string, ...string[]]): string | undefined {
  const [executable, ...args] = argv;
  const base = executableBaseName(executable).toLowerCase();
  if (base === "node") {
    let testMode = false;
    let afterSeparator = false;
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]!;
      if (!afterSeparator) {
        if (arg === "--") {
          afterSeparator = true;
          continue;
        }
        if (NODE_INLINE_FLAGS.has(arg)) return undefined;
        if (arg === "--test") {
          testMode = true;
          continue;
        }
        if (NODE_VALUE_FLAGS.has(arg)) {
          index += 1;
          continue;
        }
        if (arg.startsWith("-")) continue;
      }
      if (GLOB_CHARS.test(arg)) return undefined;
      if (testMode && !SCRIPT_FILE_EXT.test(arg)) return undefined;
      return arg;
    }
    return undefined;
  }
  if (base === "python" || base === "python3") {
    let afterSeparator = false;
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]!;
      if (!afterSeparator) {
        if (arg === "--") {
          afterSeparator = true;
          continue;
        }
        if (arg === "-") return undefined;
        if (PYTHON_INLINE_FLAGS.has(arg)) return undefined;
        if (PYTHON_VALUE_FLAGS.has(arg)) {
          index += 1;
          continue;
        }
        if (arg.startsWith("-")) continue;
      }
      return GLOB_CHARS.test(arg) ? undefined : arg;
    }
    return undefined;
  }
  if (base === "bun" || base === "deno") {
    let start = 0;
    if (args[0] === "run") start = 1;
    else if (base === "deno") return undefined;
    for (let index = start; index < args.length; index += 1) {
      const arg = args[index]!;
      if (arg === "-e" || arg === "--eval" || arg === "-p" || arg === "--print") return undefined;
      if (arg === "-c" || arg === "--config" || arg === "--env-file") {
        index += 1;
        continue;
      }
      if (arg.startsWith("-")) continue;
      if (SCRIPT_FILE_EXT.test(arg) && !GLOB_CHARS.test(arg)) return arg;
      return undefined;
    }
    return undefined;
  }
  if (base === "pytest") {
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]!;
      if (PYTEST_VALUE_FLAGS.has(arg)) {
        index += 1;
        continue;
      }
      if (arg.startsWith("-")) continue;
      const target = arg.split("::", 1)[0] ?? "";
      if (target.toLowerCase().endsWith(".py") && !GLOB_CHARS.test(target)) return target;
    }
    return undefined;
  }
  return undefined;
}

export type LearnCompilerNodeSource = Pick<
  LearnNodeSource,
  | "checkSpec"
  | "fileCheck"
  | "visualCheck"
  | "twinRep"
  | "exercise"
  | "steps"
  | "quiz"
  | "kind"
  | "cognitiveType"
  | "role"
  | "handsOn"
  | "prerequisites"
  | "verificationTier"
  | "parentQuestion"
  | "wholeTaskVersion"
  | "wager"
  | "visualPrimitives"
  | "cluster"
  | "companionOf"
  | "target"
  | "targetApp"
  | "practiceUrl"
  | "verifierKind"
  | "frontmatterError"
  | "specIssues"
  | "specWarnings"
  | "droppedQuizQuestionIndices"
  | "hasAuthoredQuiz"
> & {
  /** Whether the node's authored `material.md` exists and is non-empty; omitted by legacy callers. */
  readonly materialPresent?: boolean | undefined;
  /** Whether the node has substantive markdown body prose outside frontmatter; omitted by legacy callers. */
  readonly hasBody?: boolean | undefined;
  /** Static workspace file checks (existence/emptiness/path boundary) gathered without executing course code. */
  readonly workspaceIssues?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
};

const NO_SOURCE: LearnCompilerNodeSource = {};

const TIER_RANK: Record<LearnVerificationTier, number> = {
  "tier1-executable": 2,
  "tier2-causal-model": 1,
  "ungraded-study-aid": 0,
};

/** Longest run of single-file nodes a course may have before a check must tie them together. */
const MAX_UNINTEGRATED_CHAIN = 3;

const SUPPORTED_FILE_CHECK_EXTENSIONS = new Set(["xlsx", "xlsm", "docx", "pptx"]);

const fileExtension = (filePath: string): string => {
  const base = filePath.split("/").at(-1) ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
};

const assertionCompatibleWithExtension = (assertion: LearnFileAssertion, ext: string): boolean => {
  switch (assertion.kind) {
    case "xlsx-cell":
      return ext === "xlsx" || ext === "xlsm";
    case "docx-heading":
      return ext === "docx";
    case "pptx-slide":
      return ext === "pptx";
    case "text-contains":
      return SUPPORTED_FILE_CHECK_EXTENSIONS.has(ext);
  }
};

const fileCheckProblem = (
  fileCheck: LearnFileCheckSpec,
): { readonly code: string; readonly message: string } | undefined => {
  const normalized = normalizeLearnWorkspacePath(fileCheck.path);
  if (normalized === undefined) {
    return {
      code: "invalid_file_check_path",
      message: `fileCheck path ${JSON.stringify(fileCheck.path)} must stay inside the workspace.`,
    };
  }
  const ext = fileExtension(normalized);
  if (!SUPPORTED_FILE_CHECK_EXTENSIONS.has(ext)) {
    return {
      code: "unsupported_file_check_format",
      message: `fileCheck path ${JSON.stringify(fileCheck.path)} must name a .xlsx, .xlsm, .docx, or .pptx file.`,
    };
  }
  if (fileCheck.assertions.length === 0) {
    return {
      code: "invalid_file_check",
      message: `fileCheck on ${JSON.stringify(fileCheck.path)} has no assertions.`,
    };
  }
  const incompatible = fileCheck.assertions.find(
    (assertion) => !assertionCompatibleWithExtension(assertion, ext),
  );
  if (incompatible !== undefined) {
    return {
      code: "invalid_file_check",
      message: `fileCheck assertion kind "${incompatible.kind}" cannot grade a .${ext} file (${JSON.stringify(fileCheck.path)}).`,
    };
  }
  return undefined;
};

const isValidUiPredicate = (predicate: LearnUiPredicate): boolean => {
  switch (predicate.kind) {
    case "element":
      return predicate.nameContains.trim().length > 0;
    case "value":
      return (
        predicate.nameContains.trim().length > 0 &&
        (predicate.equals !== undefined ||
          (predicate.contains !== undefined && predicate.contains.trim().length > 0))
      );
    case "title":
      return predicate.contains.trim().length > 0;
  }
};

const isValidWager = (wager: LearnWagerSpec): boolean => {
  if (!isMeaningfulLearnText(wager.prompt) || !isMeaningfulLearnText(wager.explanation)) {
    return false;
  }
  if (wager.options.length < 2) return false;
  const optionIds = new Set<string>();
  for (const option of wager.options) {
    const id = option.id.trim();
    if (id.length === 0 || option.label.trim().length === 0 || optionIds.has(id)) return false;
    optionIds.add(id);
  }
  return optionIds.has(wager.correctOptionId);
};

const isValidCheckSpec = (spec: LearnCheckSpec | undefined): boolean => {
  if (spec === undefined) return false;
  if (!parseSafeCheckArgv(spec.command).ok) return false;
  if (
    spec.cwd !== undefined &&
    normalizeLearnWorkspacePath(spec.cwd, { allowRoot: true }) === undefined
  ) {
    return false;
  }
  if (spec.timeoutMs !== undefined && (!Number.isFinite(spec.timeoutMs) || spec.timeoutMs <= 0)) {
    return false;
  }
  return true;
};

const hasValidCheckSpec = (node: LearnCompilerNodeSource) => isValidCheckSpec(node.checkSpec);

const hasValidFileCheck = (node: LearnCompilerNodeSource) =>
  node.fileCheck !== undefined && fileCheckProblem(node.fileCheck) === undefined;

const hasDeterministicVisualCheck = (node: LearnCompilerNodeSource) =>
  node.visualCheck !== undefined &&
  node.visualCheck.predicates.length > 0 &&
  node.visualCheck.predicates.every(isValidUiPredicate);

const hasRubricVisualCheck = (node: LearnCompilerNodeSource) =>
  node.visualCheck !== undefined && isMeaningfulLearnText(node.visualCheck.rubric);

const hasGradedWager = (node: LearnCompilerNodeSource) =>
  node.wager !== undefined &&
  isValidWager(node.wager) &&
  node.wager.verificationTier !== "ungraded-study-aid";

const hasExecutableCheck = (node: LearnCompilerNodeSource) =>
  hasValidCheckSpec(node) || hasValidFileCheck(node) || hasDeterministicVisualCheck(node);

const hasModelCheck = (node: LearnCompilerNodeSource, hasValidQuiz: boolean) =>
  hasValidQuiz ||
  hasGradedWager(node) ||
  hasActionableLearnSteps(node.steps) ||
  hasRubricVisualCheck(node) ||
  (node.visualPrimitives ?? []).some(
    (primitive) =>
      primitive.kind === "causal-parameter-explorer" && (primitive.rules?.length ?? 0) > 0,
  );

const nodeTier = (node: LearnCompilerNodeSource, hasValidQuiz: boolean): LearnVerificationTier =>
  hasExecutableCheck(node)
    ? "tier1-executable"
    : hasModelCheck(node, hasValidQuiz)
      ? "tier2-causal-model"
      : "ungraded-study-aid";

const quizProblem = (quiz: LearnQuizSpec): string | undefined => {
  if (quiz.passThreshold === undefined) return "has no passThreshold";
  if (
    !Number.isFinite(quiz.passThreshold) ||
    !(quiz.passThreshold > 0 && quiz.passThreshold <= 1)
  ) {
    return `has passThreshold ${quiz.passThreshold}, outside (0, 1]`;
  }
  if (quiz.questions.length === 0) return "has no questions";

  const seenIds = new Set<string>();
  let objectiveCount = 0;

  for (const question of quiz.questions) {
    const id = question.id.trim();
    if (id.length === 0) return "contains a question with an empty id";
    if (seenIds.has(id)) return `has duplicate question id "${id}"`;
    seenIds.add(id);

    if (!isMeaningfulLearnText(question.prompt)) {
      return `question "${id}" has an empty or placeholder prompt`;
    }
    if (!isMeaningfulLearnText(question.explanation)) {
      return `question "${id}" has an empty or placeholder explanation`;
    }
    if (question.kind === "short-answer") continue;

    objectiveCount += 1;
    const options = question.options ?? [];
    const correct = question.correctIndices ?? [];
    if (options.length < 2) return `question "${id}" has fewer than two options`;
    if (options.some((option) => option.trim().length === 0)) {
      return `question "${id}" has an empty option`;
    }
    const normalizedOptions = new Set(options.map((option) => option.trim().toLowerCase()));
    if (normalizedOptions.size !== options.length) {
      return `question "${id}" has duplicate options`;
    }
    if (
      correct.length === 0 ||
      new Set(correct).size !== correct.length ||
      correct.some((index) => !Number.isInteger(index) || index < 0 || index >= options.length)
    ) {
      return `question "${id}" has missing or out-of-range correctIndices`;
    }
    if (question.kind === "single-choice" && correct.length !== 1) {
      return `single-choice question "${id}" marks ${correct.length} answers correct`;
    }
  }

  if (objectiveCount === 0) {
    return "has only self-graded short-answer questions; add at least one single-choice or multi-choice question";
  }

  return undefined;
};

/** Cycles among `edges`, each listed once in the order it was walked. */
const findCycles = (
  slugs: ReadonlyArray<string>,
  edges: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const state = new Map<string, "open" | "closed">();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();
  const visit = (slug: string) => {
    state.set(slug, "open");
    stack.push(slug);
    for (const next of edges.get(slug) ?? []) {
      const nextState = state.get(next);
      if (nextState === undefined) {
        visit(next);
      } else if (nextState === "open") {
        const cycle = stack.slice(stack.indexOf(next));
        const key = [...cycle].sort().join(" ");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      }
    }
    stack.pop();
    state.set(slug, "closed");
  };
  for (const slug of slugs) if (!state.has(slug)) visit(slug);
  return cycles;
};

/** Maximal runs where each link is its prerequisite's only way out and its dependent's only way in. */
const findChains = (
  slugs: ReadonlyArray<string>,
  edges: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const dependents = new Map<string, string[]>();
  for (const slug of slugs) {
    for (const prereq of edges.get(slug) ?? []) {
      dependents.set(prereq, [...(dependents.get(prereq) ?? []), slug]);
    }
  }
  const soleNext = (slug: string) => {
    const next = dependents.get(slug) ?? [];
    return next.length === 1 && edges.get(next[0]!)?.length === 1 ? next[0] : undefined;
  };
  const hasSolePrevious = (slug: string) => {
    const previous = edges.get(slug) ?? [];
    return previous.length === 1 && soleNext(previous[0]!) === slug;
  };
  const chains: string[][] = [];
  for (const slug of slugs) {
    if (hasSolePrevious(slug)) continue;
    const chain = [slug];
    const visited = new Set(chain);
    for (let next = soleNext(slug); next !== undefined && !visited.has(next);) {
      chain.push(next);
      visited.add(next);
      next = soleNext(next);
    }
    if (chain.length > 1) chains.push(chain);
  }
  return chains;
};

const sameCommand = (a: LearnCheckSpec | undefined, b: LearnCheckSpec | undefined) => {
  if (!a || !b) return false;
  const left = parseSafeCheckArgv(a.command);
  const right = parseSafeCheckArgv(b.command);
  if (!left.ok || !right.ok) return a.command.trim() === b.command.trim();
  const normalized = (arg: string) => arg.replace(/^(?:\.\/)+/, "");
  return (
    left.argv.length === right.argv.length &&
    left.argv.every((arg, index) => normalized(arg) === normalized(right.argv[index]!))
  );
};

const normalizePredicateKey = (predicate: LearnUiPredicate): string => {
  switch (predicate.kind) {
    case "element":
      return `element:${predicate.role?.trim().toLowerCase() ?? ""}:${predicate.nameContains.trim().toLowerCase()}:${predicate.state?.trim().toLowerCase() ?? ""}`;
    case "value":
      return `value:${predicate.nameContains.trim().toLowerCase()}:${predicate.equals?.trim().toLowerCase() ?? ""}:${predicate.contains?.trim().toLowerCase() ?? ""}`;
    case "title":
      return `title:${predicate.contains.trim().toLowerCase()}`;
  }
};

const sameVisualPredicates = (
  a: LearnVisualCheckSpec | undefined,
  b: LearnVisualCheckSpec | undefined,
): boolean => {
  if (a === undefined || b === undefined) return false;
  if (a.predicates.length === 0 || a.predicates.length !== b.predicates.length) return false;
  const left = a.predicates.map(normalizePredicateKey).sort();
  const right = b.predicates.map(normalizePredicateKey).sort();
  return left.every((entry, index) => entry === right[index]);
};

/**
 * Checks that a course can verify what it claims: a sound prerequisite graph, a real check on
 * every practice node, safe commands, well-formed quizzes, and distinct twin reps. Warnings flag
 * what weakens evidence without making it wrong, including authored relationships that were
 * dropped. The course tier is its weakest practice node's.
 */
export function compileLearnCourseBlueprint(
  tree: Pick<
    ParsedLearnTree,
    | "entries"
    | "relationships"
    | "relationshipIssues"
    | "buildsOnIssues"
    | "recommendedGoal"
    | "clusters"
    | "target"
    | "targetApp"
    | "practiceUrl"
    | "handsOn"
  >,
  nodes: ReadonlyMap<string, LearnCompilerNodeSource>,
): LearnCourseCompileReport {
  const errors: LearnCourseCompileIssue[] = [];
  const warnings: LearnCourseCompileIssue[] = [];
  const discriminabilityIssues: LearnCourseDiscriminabilityIssue[] = [];
  const nodeReports: LearnCourseCompileNodeReport[] = [];

  const merged = tree.entries.map((entry) => {
    const source = nodes.get(entry.slug) ?? NO_SOURCE;
    return {
      ...source,
      slug: entry.slug,
      parentSlug: entry.parentSlug,
      kind: source.kind ?? entry.kind,
      cognitiveType: source.cognitiveType ?? entry.cognitiveType,
      role: source.role ?? entry.role,
      handsOn: source.handsOn ?? entry.handsOn,
      prerequisites: source.prerequisites ?? entry.prerequisites,
      cluster: source.cluster ?? entry.cluster,
      companionOf: source.companionOf ?? entry.companionOf,
      target: source.target ?? entry.target,
      targetApp: source.targetApp ?? entry.targetApp,
      practiceUrl: source.practiceUrl ?? entry.practiceUrl,
      verifierKind: source.verifierKind ?? entry.verifierKind,
    };
  });
  const bySlug = new Map(merged.map((node) => [node.slug, node]));
  const slugs = merged.map((node) => node.slug);
  const clusterIds = new Set((tree.clusters ?? []).map((cluster) => cluster.id));
  const edges = new Map<string, ReadonlyArray<string>>();
  const commandOwners = new Map<string, string[]>();
  const resolvedKindBySlug = new Map<string, "article" | "quiz" | "hands-on">();
  let courseTier: LearnVerificationTier | undefined;

  for (const [label, candidate] of [
    ["Course practiceUrl", tree.practiceUrl],
    ["Course target practiceUrl", tree.target?.practiceUrl],
  ] as const) {
    if (candidate !== undefined && parseLearnPracticeUrl(candidate) === undefined) {
      errors.push({
        code: "invalid_practice_url",
        message: `${label} ${JSON.stringify(candidate)} must be a public http(s) URL (no localhost, private LAN, link-local, or file:// addresses).`,
      });
    }
  }

  for (const node of merged) {
    const role = resolveLearnNodeRole(node);
    const explicit = [...new Set(node.prerequisites ?? [])].filter((slug) => slug !== node.slug);
    for (const prereq of explicit) {
      const target = bySlug.get(prereq);
      if (target === undefined) {
        errors.push({
          code: "missing_prerequisite",
          nodeSlug: node.slug,
          message: `"${node.slug}" requires "${prereq}", which is not in the course.`,
        });
      } else if (role !== "side" && resolveLearnNodeRole(target) === "side") {
        errors.push({
          code: "core_depends_on_side",
          nodeSlug: node.slug,
          message: `${role} node "${node.slug}" requires side node "${prereq}"; side nodes must stay optional.`,
        });
      }
    }
    const known = explicit.filter((slug) => bySlug.has(slug));
    edges.set(
      node.slug,
      known.length > 0
        ? known
        : node.parentSlug !== undefined && bySlug.has(node.parentSlug)
          ? [node.parentSlug]
          : [],
    );

    if (node.frontmatterError !== undefined) {
      errors.push({
        code: "invalid_frontmatter",
        nodeSlug: node.slug,
        message: `Frontmatter on "${node.slug}" failed to parse (${node.frontmatterError}); quote values containing ": " or starting with a backtick.`,
      });
    }

    const materialMissing = node.materialPresent === false;
    if (materialMissing) {
      errors.push({
        code: "missing_material",
        nodeSlug: node.slug,
        message: `Node "${node.slug}" has no authored material.md yet; write course/nodes/${node.slug}/material.md before treating it as ready.`,
      });
    }

    const hasActionableSteps = hasActionableLearnSteps(node.steps);
    const hasPractice =
      node.checkSpec !== undefined ||
      node.fileCheck !== undefined ||
      node.visualCheck !== undefined ||
      node.exercise !== undefined ||
      node.handsOn === true ||
      (hasActionableSteps && node.handsOn !== false);
    const { kind } = normalizeLearnNodeKind({
      kind: node.kind,
      role: node.role,
      hasPractice,
      hasQuiz: node.quiz !== undefined,
    });
    resolvedKindBySlug.set(node.slug, kind);

    if (!materialMissing) {
      for (const issue of node.specIssues ?? []) {
        errors.push({ ...issue, nodeSlug: node.slug });
      }
      for (const issue of node.specWarnings ?? []) {
        warnings.push({ ...issue, nodeSlug: node.slug });
      }
    }

    const quizIssue = node.quiz === undefined ? undefined : quizProblem(node.quiz);
    const droppedQuizQuestions = node.droppedQuizQuestionIndices ?? [];
    const hasValidQuiz =
      node.quiz !== undefined && quizIssue === undefined && droppedQuizQuestions.length === 0;
    const tier = nodeTier(node, hasValidQuiz);
    const hasCheck = hasExecutableCheck(node) || hasModelCheck(node, hasValidQuiz);

    const hasAuthoredSpecError = (node.specIssues ?? []).some(
      (issue) =>
        issue.code === "invalid_check_command" ||
        issue.code === "invalid_file_check" ||
        issue.code === "invalid_visual_check",
    );

    if (!materialMissing && node.fileCheck !== undefined) {
      const problem = fileCheckProblem(node.fileCheck);
      if (problem !== undefined) {
        errors.push({
          code: problem.code,
          nodeSlug: node.slug,
          message: `On "${node.slug}", ${problem.message}`,
        });
      }
    }

    if (
      !materialMissing &&
      node.visualCheck !== undefined &&
      node.visualCheck.predicates.some((predicate) => !isValidUiPredicate(predicate))
    ) {
      errors.push({
        code: "invalid_visual_check",
        nodeSlug: node.slug,
        message: `visualCheck on "${node.slug}" contains an empty or incomplete UI predicate.`,
      });
    }

    if (!materialMissing && node.wager !== undefined && !isValidWager(node.wager)) {
      errors.push({
        code: "invalid_wager",
        nodeSlug: node.slug,
        message: `The wager on "${node.slug}" must have a meaningful prompt, explanation, at least two distinct options, and a valid correctOptionId.`,
      });
    }

    if (!materialMissing && node.visualPrimitives !== undefined) {
      for (const primitive of node.visualPrimitives) {
        if (primitive.kind !== "data-figure") continue;
        if (primitive.chartType === "bars") {
          const hasPositive = primitive.items.some((item) => item.value > 0);
          const hasNegative = primitive.items.some((item) => item.value < 0);
          const hasNote =
            primitive.sourceNote !== undefined ||
            primitive.items.some((item) => item.note !== undefined);
          if (hasPositive && hasNegative && !hasNote) {
            warnings.push({
              code: "data_figure_mixed_sign_bars",
              nodeSlug: node.slug,
              message: `Data figure "${primitive.id}" on "${node.slug}" mixes positive and negative bars without a sourceNote or item note explaining the zero baseline.`,
            });
          }
        } else if (primitive.chartType === "paired") {
          const allMissing = primitive.items.every(
            (item) => item.before === null || item.after === null,
          );
          if (allMissing) {
            warnings.push({
              code: "data_figure_all_missing_pairs",
              nodeSlug: node.slug,
              message: `Paired data figure "${primitive.id}" on "${node.slug}" has no complete before/after pair (every item is missing an endpoint).`,
            });
          }
        }
      }
    }

    const hasStaticExercisePathError =
      !materialMissing &&
      node.exercise !== undefined &&
      normalizeLearnWorkspacePath(node.exercise) === undefined;
    if (hasStaticExercisePathError) {
      errors.push({
        code: "invalid_exercise_path",
        nodeSlug: node.slug,
        message: `Exercise path ${JSON.stringify(node.exercise)} on "${node.slug}" must stay inside the workspace.`,
      });
    }

    if (!materialMissing) {
      for (const [label, candidate] of [
        ["practiceUrl", node.practiceUrl],
        ["target.practiceUrl", node.target?.practiceUrl],
      ] as const) {
        if (candidate !== undefined && parseLearnPracticeUrl(candidate) === undefined) {
          errors.push({
            code: "invalid_practice_url",
            nodeSlug: node.slug,
            message: `${label} ${JSON.stringify(candidate)} on "${node.slug}" must be a public http(s) URL (no localhost, private LAN, link-local, or file:// addresses).`,
          });
        }
      }
    }

    if (kind === "hands-on" && !materialMissing) {
      if (
        node.checkSpec === undefined &&
        node.fileCheck === undefined &&
        !hasDeterministicVisualCheck(node) &&
        !hasRubricVisualCheck(node) &&
        !hasActionableSteps &&
        !hasAuthoredSpecError
      ) {
        errors.push({
          code: "hands_on_without_check",
          nodeSlug: node.slug,
          message: `Hands-on node "${node.slug}" has no check, fileCheck, visualCheck, or rubric steps, so nothing can verify it.`,
        });
      }
      if (node.parentQuestion === undefined && node.wholeTaskVersion === undefined) {
        warnings.push({
          code: "missing_whole_task_context",
          nodeSlug: node.slug,
          message: `Hands-on node "${node.slug}" names no parentQuestion or wholeTaskVersion, so its part floats free of the whole task.`,
        });
      }
      if (
        (node.cognitiveType === "procedure" || node.cognitiveType === "design") &&
        !hasExecutableCheck(node) &&
        hasModelCheck(node, hasValidQuiz)
      ) {
        warnings.push({
          code: "hands_on_without_deterministic_check",
          nodeSlug: node.slug,
          message: `Hands-on node "${node.slug}" declares cognitiveType "${node.cognitiveType}" with only rubric steps or a visual rubric; tutor-judged checks cap at Silver until a deterministic shell, file, or UI-predicate check is added.`,
        });
      }
    }

    if (kind === "quiz" && !materialMissing && node.quiz === undefined) {
      errors.push({
        code: "missing_quiz",
        nodeSlug: node.slug,
        message: `Quiz node "${node.slug}" has no valid quiz block in frontmatter; add a quiz with passThreshold and valid questions.`,
      });
    }

    if (quizIssue !== undefined) {
      errors.push({
        code: "invalid_quiz",
        nodeSlug: node.slug,
        message: `The quiz on "${node.slug}" ${quizIssue}.`,
      });
    } else if (!materialMissing && node.quiz !== undefined && droppedQuizQuestions.length > 0) {
      const listed = droppedQuizQuestions
        .slice(0, 10)
        .map((index) => `#${index}`)
        .join(", ");
      errors.push({
        code: "invalid_quiz",
        nodeSlug: node.slug,
        message: `The quiz on "${node.slug}" has ${droppedQuizQuestions.length} malformed question(s) (${listed}${droppedQuizQuestions.length > 10 ? ", …" : ""}) that were dropped while parsing.`,
      });
    } else if (
      !materialMissing &&
      node.quiz === undefined &&
      node.hasAuthoredQuiz === true &&
      kind !== "quiz"
    ) {
      errors.push({
        code: "invalid_quiz",
        nodeSlug: node.slug,
        message: `The quiz block on "${node.slug}" is malformed and parsed to zero valid questions.`,
      });
    }

    if (hasValidQuiz && !materialMissing && node.quiz !== undefined) {
      if (
        (node.cognitiveType === "memory" || node.cognitiveType === "concept") &&
        (node.quiz.passThreshold ?? 0) < LEARN_MASTERY_QUIZ_THRESHOLD
      ) {
        warnings.push({
          code: "quiz_threshold_below_mastery",
          nodeSlug: node.slug,
          message: `Quiz "${node.slug}" has cognitiveType "${node.cognitiveType}" with passThreshold ${node.quiz.passThreshold}, below the ${LEARN_MASTERY_QUIZ_THRESHOLD} mastery threshold.`,
        });
      }
      if (
        node.quiz.questions.some(
          (question) =>
            question.kind === "short-answer" && !isMeaningfulLearnText(question.sampleAnswer),
        )
      ) {
        warnings.push({
          code: "quiz_short_answer_without_sample",
          nodeSlug: node.slug,
          message: `Quiz "${node.slug}" has a short-answer question without a sampleAnswer to anchor self-grading.`,
        });
      }
    }

    if (
      kind === "quiz" &&
      !materialMissing &&
      (node.cognitiveType === "procedure" || node.cognitiveType === "design") &&
      !hasExecutableCheck(node)
    ) {
      errors.push({
        code: "quiz_incompatible_cognitive_type",
        nodeSlug: node.slug,
        message: `Quiz node "${node.slug}" declares cognitiveType "${node.cognitiveType}", which a quiz cannot certify; use a hands-on node with a deterministic check or set cognitiveType to memory or concept.`,
      });
    }

    for (const spec of [node.checkSpec, node.twinRep?.checkSpec]) {
      if (spec === undefined) continue;
      const parsed = parseSafeCheckArgv(spec.command);
      if (parsed.ok) {
        const [, flag, expression] = parsed.argv;
        if (
          (parsed.argv.length === 2 && (flag === "--version" || flag === "-V")) ||
          (parsed.argv.length === 3 &&
            (flag === "-e" || flag === "--eval" || flag === "-c") &&
            /^(?:process\.exit\(0\)|print\(1\)|pass);?$/.test(expression?.trim() ?? ""))
        ) {
          warnings.push({
            code: "check_ignores_work",
            nodeSlug: node.slug,
            message: `The check on "${node.slug}" does not examine learner work. Supply a check that rejects a wrong solution.`,
          });
        }
      }
      if (!parsed.ok) {
        if (parsed.reason === "empty" || parsed.reason === "unsafe-metacharacter") {
          errors.push({
            code: "unsafe_check_command",
            nodeSlug: node.slug,
            message: `A check on "${node.slug}" chains, pipes, redirects, or substitutes commands: ${JSON.stringify(spec.command)}.`,
          });
        } else if (parsed.reason === "unterminated-quote") {
          errors.push({
            code: "invalid_check_command",
            nodeSlug: node.slug,
            message: `A check on "${node.slug}" has an unclosed quote: ${JSON.stringify(spec.command)}.`,
          });
        } else {
          errors.push({
            code: "invalid_check_command",
            nodeSlug: node.slug,
            message: `A check on "${node.slug}" starts a program that is not allowlisted (${JSON.stringify(spec.command)}); use one of ${[...LEARN_CHECK_EXECUTABLES].join(", ")}.`,
          });
        }
      }
      if (
        spec.cwd !== undefined &&
        normalizeLearnWorkspacePath(spec.cwd, { allowRoot: true }) === undefined
      ) {
        errors.push({
          code: "invalid_check_cwd",
          nodeSlug: node.slug,
          message: `A check on "${node.slug}" sets cwd ${JSON.stringify(spec.cwd)}, which leaves the workspace.`,
        });
      }
      if (
        spec.timeoutMs !== undefined &&
        (!Number.isFinite(spec.timeoutMs) || spec.timeoutMs <= 0)
      ) {
        errors.push({
          code: "invalid_check_command",
          nodeSlug: node.slug,
          message: `A check on "${node.slug}" sets a non-positive timeoutMs (${spec.timeoutMs}).`,
        });
      }
    }

    const twin = node.twinRep;
    if (twin !== undefined) {
      if (!isMeaningfulLearnText(twin.prompt)) {
        errors.push({
          code: "twin_without_task",
          nodeSlug: node.slug,
          message: `The twin rep on "${node.slug}" has no prompt, so it is not a distinct task.`,
        });
      }
      const twinHasVisualCheck =
        twin.visualCheck !== undefined &&
        twin.visualCheck.predicates.length > 0 &&
        twin.visualCheck.predicates.every(isValidUiPredicate);
      if (
        twin.visualCheck !== undefined &&
        twin.visualCheck.predicates.some((predicate) => !isValidUiPredicate(predicate))
      ) {
        errors.push({
          code: "invalid_visual_check",
          nodeSlug: node.slug,
          message: `The twin rep visualCheck on "${node.slug}" contains an empty or incomplete UI predicate.`,
        });
      }
      if (twin.checkSpec === undefined && !twinHasVisualCheck && !hasExecutableCheck(node)) {
        errors.push({
          code: "twin_without_check",
          nodeSlug: node.slug,
          message: `The twin rep on "${node.slug}" has no check of its own and the node has no executable check to fall back on.`,
        });
      }
      if (
        sameCommand(twin.checkSpec, node.checkSpec) ||
        sameVisualPredicates(twin.visualCheck, node.visualCheck)
      ) {
        errors.push({
          code: "twin_not_distinct",
          nodeSlug: node.slug,
          message: `The twin rep on "${node.slug}" runs the same check as the node's own check, so it cannot tell a transfer from a repeat.`,
        });
      }
    }

    if (!materialMissing) {
      for (const issue of node.workspaceIssues ?? []) {
        if (issue.code === "invalid_exercise_path" && hasStaticExercisePathError) continue;
        // A previous lesson may create this file, or the learner may start from a blank file.
        const pending =
          issue.code === "missing_exercise_file" ||
          issue.code === "empty_exercise_file" ||
          issue.code === "missing_check_input" ||
          issue.code === "empty_check_input";
        const destination = pending ? warnings : errors;
        destination.push({ ...issue, nodeSlug: issue.nodeSlug ?? node.slug });
      }
    }

    if (node.verificationTier !== undefined && node.verificationTier !== tier) {
      if (TIER_RANK[node.verificationTier] > TIER_RANK[tier]) {
        errors.push({
          code: "verification_tier_overclaimed",
          nodeSlug: node.slug,
          message: `"${node.slug}" claims ${node.verificationTier}, but its authored verifiers only support ${tier}; add a matching check or lower verificationTier to ${tier}.`,
        });
      } else {
        warnings.push({
          code: "verification_tier_mismatch",
          nodeSlug: node.slug,
          message: `"${node.slug}" claims ${node.verificationTier} but its verifiers support ${tier}.`,
        });
      }
    }

    if (!materialMissing) {
      if (
        node.kind === "article" &&
        (hasActionableSteps ||
          node.exercise !== undefined ||
          node.checkSpec !== undefined ||
          node.fileCheck !== undefined ||
          node.visualCheck !== undefined)
      ) {
        warnings.push({
          code: "article_has_practice_fields",
          nodeSlug: node.slug,
          message: `Article "${node.slug}" carries practice fields (steps, exercise, or check); move applied practice to a hands-on node with companionOf: ${node.slug}.`,
        });
      }
      if (node.companionOf !== undefined && !bySlug.has(node.companionOf)) {
        warnings.push({
          code: "unknown_companion_of",
          nodeSlug: node.slug,
          message: `"${node.slug}" sets companionOf "${node.companionOf}", which is not in the course.`,
        });
      }
      if (clusterIds.size > 0 && node.cluster !== undefined && !clusterIds.has(node.cluster)) {
        warnings.push({
          code: "unknown_cluster",
          nodeSlug: node.slug,
          message: `"${node.slug}" names cluster "${node.cluster}", which is not declared in clusters.`,
        });
      }
    }

    if (node.checkSpec !== undefined) {
      const command = node.checkSpec.command.trim();
      commandOwners.set(command, [...(commandOwners.get(command) ?? []), node.slug]);
    }

    if (
      kind !== "article" &&
      (courseTier === undefined || TIER_RANK[tier] < TIER_RANK[courseTier])
    ) {
      courseTier = tier;
    }

    nodeReports.push({
      slug: node.slug,
      verificationTier: tier,
      hasCheck,
      hasTwin: twin !== undefined,
      ...(node.parentQuestion === undefined ? {} : { parentQuestion: node.parentQuestion }),
      ...(node.wholeTaskVersion === undefined ? {} : { wholeTaskVersion: node.wholeTaskVersion }),
    });
  }

  for (const cycle of findCycles(slugs, edges)) {
    errors.push({
      code: "prerequisite_cycle",
      nodeSlug: cycle[0],
      message: `Prerequisites form a cycle, each node requiring the next: ${[...cycle, cycle[0]].join(" → ")}.`,
    });
  }

  if (tree.recommendedGoal !== undefined) {
    const goalNode = bySlug.get(tree.recommendedGoal);
    if (goalNode === undefined) {
      errors.push({
        code: "invalid_recommended_goal",
        message: `recommendedGoal "${tree.recommendedGoal}" does not name a node in the course.`,
      });
    } else if (resolveLearnNodeRole(goalNode) === "side") {
      warnings.push({
        code: "recommended_goal_is_side",
        nodeSlug: goalNode.slug,
        message: `recommendedGoal "${goalNode.slug}" is a side node; point recommendedGoal to the core capstone instead.`,
      });
    }
  }

  for (const chain of findChains(slugs, edges)) {
    const integrated = chain.some((slug) => {
      const node = bySlug.get(slug);
      return node?.wholeTaskVersion !== undefined || node?.role === "capstone";
    });
    if (chain.length > MAX_UNINTEGRATED_CHAIN && !integrated) {
      discriminabilityIssues.push({
        code: "long_chain_without_integration",
        nodeSlugs: chain,
        message: `${chain.length} nodes run single-file with no node that integrates them (a wholeTaskVersion or capstone).`,
      });
    }
  }

  // Relationships and buildsOn links only inform, so bad entries warn and never invalidate the course.
  warnings.push(
    ...(tree.relationshipIssues ?? []),
    ...resolveLearnRelationships(new Set(slugs), tree.relationships ?? []).issues,
    ...(tree.buildsOnIssues ?? []),
  );

  for (const [command, owners] of commandOwners) {
    if (owners.length > 1) {
      discriminabilityIssues.push({
        code: "shared_check_command",
        nodeSlugs: owners,
        message: `${owners.length} nodes pass on the same command (${JSON.stringify(command)}), so a pass cannot say which was learned.`,
      });
    }
  }

  // Staged and first-lesson readiness advice only runs when callers provide material presence.
  if (merged.some((node) => node.materialPresent !== undefined)) {
    for (const node of merged) {
      if (node.materialPresent !== true) continue;
      for (const prereq of learnNodeDirectPrerequisites(node, bySlug)) {
        if (bySlug.get(prereq)?.materialPresent === false) {
          warnings.push({
            code: "ready_depends_on_planned",
            nodeSlug: node.slug,
            message: `"${node.slug}" is authored, but its prerequisite "${prereq}" has no material.md yet; write "${prereq}" first so learners can reach it.`,
          });
        }
      }
    }

    const goal = resolveLearnRecommendedGoal(merged, tree.recommendedGoal);
    const entrySlug = goal === null ? undefined : buildLearnRouteSlugs(merged, goal)[0];
    if (entrySlug !== undefined) {
      const entryNode = bySlug.get(entrySlug);
      const entryNeedsRepair = errors.some(
        (issue) => issue.nodeSlug === entrySlug && issue.code !== "missing_material",
      );
      const entryPlanned = !entryNeedsRepair && entryNode?.materialPresent === false;
      if (entryNeedsRepair || entryPlanned) {
        warnings.push({
          code: "first_lesson_not_ready",
          nodeSlug: entrySlug,
          message: entryNeedsRepair
            ? `First lesson "${entrySlug}" needs repair before learners can start cleanly.`
            : `First lesson "${entrySlug}" has no authored material.md yet; write it first so the course is immediately playable.`,
        });
      } else if (
        entryNode !== undefined &&
        entryNode.hasBody === false &&
        resolvedKindBySlug.get(entrySlug) === "hands-on" &&
        !hasActionableLearnSteps(entryNode.steps) &&
        entryNode.exercise === undefined
      ) {
        warnings.push({
          code: "first_lesson_needs_guidance",
          nodeSlug: entrySlug,
          message: `First lesson "${entrySlug}" is a hands-on node with no brief, steps, or starter exercise; add actionable instructions so learners know how to start.`,
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    verificationTier: courseTier ?? "ungraded-study-aid",
    errors,
    warnings,
    discriminabilityIssues,
    nodeReports,
  };
}
