import type {
  LearnCheckSpec,
  LearnCourseCompileIssue,
  LearnCourseCompileNodeReport,
  LearnCourseCompileReport,
  LearnCourseDiscriminabilityIssue,
  LearnQuizSpec,
  LearnVerificationTier,
} from "@t3tools/contracts/learn";

import {
  type LearnNodeSource,
  type ParsedLearnTree,
  normalizeLearnNodeKind,
  resolveLearnNodeRole,
} from "./learnTree.ts";

const UNSAFE_COMMAND = /[;&|`<>\r\n]|\$\(/;

/**
 * A check command runs as one program with arguments: no chaining, pipes, redirects, background
 * jobs, or command substitution, so a course cannot smuggle a second command past review.
 */
export function isSafeCheckCommandString(command: string): boolean {
  return command.trim().length > 0 && !UNSAFE_COMMAND.test(command);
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
  | "role"
  | "handsOn"
  | "prerequisites"
  | "verificationTier"
  | "parentQuestion"
  | "wholeTaskVersion"
  | "wager"
  | "visualPrimitives"
>;

const NO_SOURCE: LearnCompilerNodeSource = {};

const TIER_RANK: Record<LearnVerificationTier, number> = {
  "tier1-executable": 2,
  "tier2-causal-model": 1,
  "ungraded-study-aid": 0,
};

/** Longest run of single-file nodes a course may have before a check must tie them together. */
const MAX_UNINTEGRATED_CHAIN = 3;

const hasExecutableCheck = (node: LearnCompilerNodeSource) =>
  node.checkSpec !== undefined ||
  node.fileCheck !== undefined ||
  (node.visualCheck !== undefined && node.visualCheck.predicates.length > 0);

const hasModelCheck = (node: LearnCompilerNodeSource) =>
  node.quiz !== undefined ||
  node.wager !== undefined ||
  (node.steps?.length ?? 0) > 0 ||
  node.visualCheck !== undefined ||
  (node.visualPrimitives ?? []).some(
    (primitive) =>
      primitive.kind === "causal-parameter-explorer" && (primitive.rules?.length ?? 0) > 0,
  );

const nodeTier = (node: LearnCompilerNodeSource): LearnVerificationTier =>
  hasExecutableCheck(node)
    ? "tier1-executable"
    : hasModelCheck(node)
      ? "tier2-causal-model"
      : "ungraded-study-aid";

const quizProblem = (quiz: LearnQuizSpec): string | undefined => {
  if (quiz.passThreshold === undefined) return "has no passThreshold";
  if (!(quiz.passThreshold > 0 && quiz.passThreshold <= 1)) {
    return `has passThreshold ${quiz.passThreshold}, outside (0, 1]`;
  }
  if (quiz.questions.length === 0) return "has no questions";
  for (const question of quiz.questions) {
    if (question.kind === "short-answer") continue;
    const options = question.options ?? [];
    const correct = question.correctIndices ?? [];
    if (options.length < 2) return `question "${question.id}" has fewer than two options`;
    if (
      correct.length === 0 ||
      new Set(correct).size !== correct.length ||
      correct.some((index) => index >= options.length)
    ) {
      return `question "${question.id}" has missing or out-of-range correctIndices`;
    }
    if (question.kind === "single-choice" && correct.length !== 1) {
      return `single-choice question "${question.id}" marks ${correct.length} answers correct`;
    }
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

const sameCommand = (a: LearnCheckSpec | undefined, b: LearnCheckSpec | undefined) =>
  a !== undefined && b !== undefined && a.command.trim() === b.command.trim();

/**
 * Checks that a course can verify what it claims: a sound prerequisite graph, a real check on
 * every practice node, safe commands, well-formed quizzes, and distinct twin reps. Warnings flag
 * what weakens evidence without making it wrong. The course tier is its weakest practice node's.
 */
export function compileLearnCourseBlueprint(
  tree: Pick<ParsedLearnTree, "entries">,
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
      role: source.role ?? entry.role,
      handsOn: source.handsOn ?? entry.handsOn,
      prerequisites: source.prerequisites ?? entry.prerequisites,
    };
  });
  const bySlug = new Map(merged.map((node) => [node.slug, node]));
  const slugs = merged.map((node) => node.slug);
  const edges = new Map<string, ReadonlyArray<string>>();
  const commandOwners = new Map<string, string[]>();
  let courseTier: LearnVerificationTier | undefined;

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

    const { kind } = normalizeLearnNodeKind({
      kind: node.kind,
      role: node.role,
      hasPractice:
        node.checkSpec !== undefined ||
        node.fileCheck !== undefined ||
        node.visualCheck !== undefined ||
        node.exercise !== undefined ||
        node.handsOn === true,
      hasQuiz: node.quiz !== undefined,
    });
    const tier = nodeTier(node);
    const hasCheck = hasExecutableCheck(node) || hasModelCheck(node);

    if (kind === "hands-on") {
      if (
        node.checkSpec === undefined &&
        node.fileCheck === undefined &&
        node.visualCheck === undefined &&
        (node.steps?.length ?? 0) === 0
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
    }

    if (node.quiz !== undefined) {
      const problem = quizProblem(node.quiz);
      if (problem !== undefined) {
        errors.push({
          code: "invalid_quiz",
          nodeSlug: node.slug,
          message: `The quiz on "${node.slug}" ${problem}.`,
        });
      }
    }

    for (const spec of [node.checkSpec, node.twinRep?.checkSpec]) {
      if (spec !== undefined && !isSafeCheckCommandString(spec.command)) {
        errors.push({
          code: "unsafe_check_command",
          nodeSlug: node.slug,
          message: `A check on "${node.slug}" chains, pipes, redirects, or substitutes commands: ${JSON.stringify(spec.command)}.`,
        });
      }
    }

    const twin = node.twinRep;
    if (twin !== undefined) {
      if (twin.prompt.trim().length === 0) {
        errors.push({
          code: "twin_without_task",
          nodeSlug: node.slug,
          message: `The twin rep on "${node.slug}" has no prompt, so it is not a distinct task.`,
        });
      }
      if (
        twin.checkSpec === undefined &&
        twin.visualCheck === undefined &&
        !hasExecutableCheck(node)
      ) {
        errors.push({
          code: "twin_without_check",
          nodeSlug: node.slug,
          message: `The twin rep on "${node.slug}" has no check of its own and the node has no executable check to fall back on.`,
        });
      }
      if (sameCommand(twin.checkSpec, node.checkSpec)) {
        errors.push({
          code: "twin_not_distinct",
          nodeSlug: node.slug,
          message: `The twin rep on "${node.slug}" runs the same command as the node's own check, so it cannot tell a transfer from a repeat.`,
        });
      }
    }

    if (node.verificationTier !== undefined && node.verificationTier !== tier) {
      warnings.push({
        code: "verification_tier_mismatch",
        nodeSlug: node.slug,
        message: `"${node.slug}" claims ${node.verificationTier} but its verifiers support ${tier}.`,
      });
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

  for (const [command, owners] of commandOwners) {
    if (owners.length > 1) {
      discriminabilityIssues.push({
        code: "shared_check_command",
        nodeSlugs: owners,
        message: `${owners.length} nodes pass on the same command (${JSON.stringify(command)}), so a pass cannot say which was learned.`,
      });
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
