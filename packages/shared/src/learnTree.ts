import {
  LEARN_BUILDS_ON_LIMIT,
  LEARN_RELATIONSHIP_LIMIT,
  LEARN_SLUG_PATTERN,
  LearnBuildsOnCode,
  type LearnCapstoneChallenge,
  type LearnCheckResult,
  LearnCheckSpec,
  LearnCluster,
  LearnCognitiveType,
  type LearnCourseCompileIssue,
  type LearnCourseCompletion,
  type LearnFailureEscalation,
  LearnKnowledgeRelationship,
  LearnFileCheckSpec,
  type LearnHintLevel,
  type LearnHintStep,
  LearnLegacyNodeKind,
  LearnLessonFormat,
  LearnNodeAnalogies,
  LearnNodeIcon,
  LearnNodeKind,
  type LearnNodeReadiness,
  LearnNodeRole,
  type LearnNodeStatus,
  type LearnPatchRecord,
  type LearnQuizQuestion,
  LearnQuizQuestionKind,
  LearnQuizSpec,
  type LearnSelectionAnchor,
  type LearnStepItem,
  type LearnStepLocate,
  type LearnStepShortcuts,
  LearnTarget,
  type LearnTargetSurface,
  type LearnTwinRep,
  LearnVerificationTier,
  LearnVerifierKind,
  LearnVisualCheckSpec,
  LearnVisualPrimitiveSpec,
  LearnWagerSpec,
} from "@heurel/contracts/learn";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

import { LEARN_APP_REGISTRY, type LearnAppFingerprint } from "./learnApps.ts";
import { stripLearnGlossaryRefs } from "./learnGlossaryRefs.ts";

const isLearnSlug = (value: string): boolean =>
  value.length > 0 && value.length <= 64 && LEARN_SLUG_PATTERN.test(value);

/** `01-Type Narrowing` → `type-narrowing`: order lives in the tree, not in names. */
export function slugifyLearnName(value: string, maxLength = 64): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^\s*\d+[\s._-]+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/, "");
}

const pathBasename = (value: string) =>
  value
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1) ?? "";

export function deriveLearnCourseId(input: {
  readonly workspaceRoot: string;
  readonly metadataId?: string | undefined;
}): string {
  if (
    input.metadataId !== undefined &&
    input.metadataId.length <= 80 &&
    LEARN_SLUG_PATTERN.test(input.metadataId)
  ) {
    return input.metadataId;
  }
  const derived = slugifyLearnName(pathBasename(input.workspaceRoot), 80);
  return LEARN_SLUG_PATTERN.test(derived) ? derived : "course";
}

/** In-material link to another node; clients route it instead of navigating. */
const learnNodeHref = (slug: string) => `#learn/${slug}`;

export interface LearnTreeEntry {
  readonly slug: string;
  /** The lesson's permanent id, which only Heurel gives. As written, so possibly wrong. */
  readonly id?: string | undefined;
  readonly title: string;
  readonly parentSlug?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly practiceUrl?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly kind?: LearnAuthoredNodeKind | undefined;
  /** Optional cognitive target (`memory` / `concept` / `procedure` / `design`) for mastery gates. */
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly cluster?: string | undefined;
  readonly icon?: LearnNodeIcon | undefined;
  readonly handsOn?: boolean | undefined;
  readonly landmark?: boolean | undefined;
  readonly companionOf?: string | undefined;
  /** Codes of lessons in a connected course this one builds on. */
  readonly buildsOn?: ReadonlyArray<string> | undefined;
  /** On a capstone: the lessons its pass proves. Without it, the pass covers the whole course. */
  readonly covers?: ReadonlyArray<string> | undefined;
}

export interface ParsedLearnTree {
  readonly courseId?: string | undefined;
  readonly title?: string | undefined;
  readonly goal?: string | undefined;
  readonly recommendedGoal?: string | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly practiceUrl?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly handsOn?: boolean | undefined;
  readonly clusters?: ReadonlyArray<LearnCluster> | undefined;
  /** Well-formed authored links, not yet checked against the course's nodes. */
  readonly relationships?: ReadonlyArray<LearnKnowledgeRelationship> | undefined;
  /** Authored links dropped for their shape; the compiler reports them. */
  readonly relationshipIssues?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
  /** Lesson `buildsOn` codes dropped for their shape or number. */
  readonly buildsOnIssues?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
  readonly entries: ReadonlyArray<LearnTreeEntry>;
}

const FRONTMATTER =
  /^﻿?---[ \t]*(?:\r\n|\r|\n)(?:([\s\S]*?)(?:\r\n|\r|\n))??(?:---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/;

/** Splits YAML frontmatter from a course markdown file; malformed YAML reads as no frontmatter. */
export function splitLearnFrontmatter(markdown: string): {
  readonly data: Record<string, unknown>;
  readonly body: string;
  readonly error?: string | undefined;
} {
  const match = FRONTMATTER.exec(markdown);
  if (match === null) return { data: {}, body: markdown.replace(/^﻿/, "") };
  const body = markdown.slice(match[0].length).replace(/^(?:\r\n|\r|\n)+/, "");
  try {
    const parsed: unknown = parseYaml(match[1] ?? "");
    if (parsed === null || parsed === undefined) {
      return { data: {}, body };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return { data: {}, body, error: "frontmatter must be a YAML mapping of key-value pairs" };
    }
    return {
      data: parsed as Record<string, unknown>,
      body,
    };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message.split(/\r?\n/, 1)[0]?.trim() : undefined;
    return {
      data: {},
      body,
      error: detail && detail.length > 0 ? detail.slice(0, 300) : "malformed YAML syntax",
    };
  }
}

const NODE_LINK = /\[([^\]]+)\]\(\s*(?:\.\/)?nodes\/([^/)\s]+)(?:\/[^)\s]*)?\s*\)/;
const SLUG_TITLE = /^`?([a-z0-9]+(?:-[a-z0-9]+)*)`?\s*:\s*(.+)$/;

const parseTreeItem = (text: string): LearnTreeEntry | undefined => {
  const content = text.replace(/^\[[ xX]\]\s+/, "").trim();
  const link = NODE_LINK.exec(content);
  if (link !== null) {
    const slug = link[2] ?? "";
    return isLearnSlug(slug) ? { slug, title: stripInlineMarkdown(link[1] ?? slug) } : undefined;
  }
  const pair = SLUG_TITLE.exec(content);
  if (pair !== null && isLearnSlug(pair[1] ?? "")) {
    return { slug: pair[1] ?? "", title: stripInlineMarkdown(pair[2] ?? "") };
  }
  return undefined;
};

/**
 * Reads nested list items or headings that name nodes as `[Title](nodes/<slug>/material.md)`
 * or `slug: Title`. Lines naming no valid slug are prose and skipped; their children attach to
 * the nearest named ancestor.
 */
export function parseLearningTreeMarkdown(markdown: string): ParsedLearnTree {
  const { data, body } = splitLearnFrontmatter(markdown);
  const entries: LearnTreeEntry[] = [];
  const seen = new Set<string>();
  const stack: Array<{ readonly key: number; readonly slug: string }> = [];
  const courseId = readString(data.id) ?? readString(data.courseId);
  let title: string | undefined = readString(data.title);
  const goal = readString(data.goal);
  const recommendedGoal = readSlug(data.recommendedGoal);
  const targetApp = readString(data.targetApp);
  const target = readTarget(data.target);
  const practiceUrl = readString(data.practiceUrl);
  const verifierKind = readVerifierKind(data.verifierKind);
  const handsOn = readBoolean(data.handsOn);
  const clusters = readClusters(data.clusters);
  let inFence = false;

  for (const line of body.split(/\r\n|\r|\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    const listItem = heading === null ? /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line) : null;
    if (heading === null && listItem === null) continue;
    const text = (heading?.[2] ?? listItem?.[2] ?? "").trim();
    const entry = parseTreeItem(text);
    if (heading !== null && (heading[1] ?? "").length === 1 && entry === undefined) {
      title ??= stripInlineMarkdown(text);
      continue;
    }
    if (entry === undefined || seen.has(entry.slug)) continue;
    const key =
      heading !== null
        ? (heading[1] ?? "").length * 100
        : 1_000 + (listItem?.[1] ?? "").replace(/\t/g, "    ").length;
    while (stack.length > 0 && (stack.at(-1)?.key ?? 0) >= key) stack.pop();
    const parentSlug = stack.at(-1)?.slug;
    seen.add(entry.slug);
    entries.push(parentSlug === undefined ? entry : { ...entry, parentSlug });
    stack.push({ key, slug: entry.slug });
  }
  return {
    ...(courseId === undefined ? {} : { courseId }),
    title,
    ...(goal === undefined ? {} : { goal }),
    ...(recommendedGoal === undefined ? {} : { recommendedGoal }),
    ...(targetApp === undefined ? {} : { targetApp }),
    ...(target === undefined ? {} : { target }),
    ...(practiceUrl === undefined ? {} : { practiceUrl }),
    ...(verifierKind === undefined ? {} : { verifierKind }),
    ...(handsOn === undefined ? {} : { handsOn }),
    ...(clusters === undefined ? {} : { clusters }),
    entries,
  };
}

/** `{ id?, title?, goal?, recommendedGoal?, target?, targetApp?, verifierKind?, handsOn?, clusters?, relationships?, nodes: [{ slug, id?, title?, prerequisites?, role?, kind?, landmark?, companionOf?, cluster?, icon?, tier?, targetApp?, verifierKind?, handsOn?, buildsOn?, covers?, children? }] }`; null when it is not that shape. */
export function parseLearnTreeJson(value: unknown): ParsedLearnTree | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.nodes)) return null;
  const entries: LearnTreeEntry[] = [];
  const buildsOnIssues: LearnCourseCompileIssue[] = [];
  const seen = new Set<string>();
  const visit = (nodes: ReadonlyArray<unknown>, parentSlug: string | undefined) => {
    for (const node of nodes) {
      if (typeof node !== "object" || node === null) continue;
      const item = node as Record<string, unknown>;
      const slug = typeof item.slug === "string" ? item.slug : "";
      if (!isLearnSlug(slug) || seen.has(slug)) continue;
      seen.add(slug);
      const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : slug;
      const id = readString(item.id);
      const prerequisites = readPrerequisites(item.prerequisites, slug);
      const role = readNodeRole(item.role);
      const tier = readNonNegativeInt(item.tier);
      const targetApp = readString(item.targetApp);
      const target = readTarget(item.target);
      const practiceUrl = readString(item.practiceUrl);
      const verifierKind = readVerifierKind(item.verifierKind);
      const kind = readNodeKind(item.kind);
      const cognitiveType = readCognitiveType(item.cognitiveType);
      const cluster = readSlug(item.cluster);
      const icon = readNodeIcon(item.icon);
      const handsOn = readBoolean(item.handsOn);
      const landmark = readBoolean(item.landmark);
      const companionOf = readSlug(item.companionOf);
      const buildsOn = readBuildsOn(item.buildsOn, slug);
      buildsOnIssues.push(...buildsOn.issues);
      // Only a map without `covers` covers the whole course; an empty or wrong value covers nothing.
      const covers =
        item.covers === undefined
          ? undefined
          : (readPrerequisites(Array.isArray(item.covers) ? item.covers : [item.covers], slug) ??
            []);
      entries.push({
        slug,
        title,
        ...(id === undefined ? {} : { id }),
        ...(parentSlug === undefined ? {} : { parentSlug }),
        ...(prerequisites === undefined ? {} : { prerequisites }),
        ...(role === undefined ? {} : { role }),
        ...(tier === undefined ? {} : { tier }),
        ...(targetApp === undefined ? {} : { targetApp }),
        ...(target === undefined ? {} : { target }),
        ...(practiceUrl === undefined ? {} : { practiceUrl }),
        ...(verifierKind === undefined ? {} : { verifierKind }),
        ...(kind === undefined ? {} : { kind }),
        ...(cognitiveType === undefined ? {} : { cognitiveType }),
        ...(cluster === undefined ? {} : { cluster }),
        ...(icon === undefined ? {} : { icon }),
        ...(handsOn === undefined ? {} : { handsOn }),
        ...(landmark === undefined ? {} : { landmark }),
        ...(companionOf === undefined || companionOf === slug ? {} : { companionOf }),
        ...(buildsOn.codes.length === 0 ? {} : { buildsOn: buildsOn.codes }),
        ...(covers === undefined ? {} : { covers }),
      });
      if (Array.isArray(item.children)) visit(item.children, slug);
    }
  };
  visit(record.nodes, undefined);
  const goal = readString(record.goal);
  const recommendedGoal = readSlug(record.recommendedGoal);
  const targetApp = readString(record.targetApp);
  const target = readTarget(record.target);
  const practiceUrl = readString(record.practiceUrl);
  const verifierKind = readVerifierKind(record.verifierKind);
  const handsOn = readBoolean(record.handsOn);
  const clusters = readClusters(record.clusters);
  const relationships =
    record.relationships === undefined
      ? {}
      : readLearnRelationships(record.relationships, "course/tree.json");
  return {
    courseId: typeof record.id === "string" ? record.id : undefined,
    title: typeof record.title === "string" ? record.title : undefined,
    ...relationships,
    ...(buildsOnIssues.length === 0 ? {} : { buildsOnIssues }),
    ...(goal === undefined ? {} : { goal }),
    ...(recommendedGoal === undefined ? {} : { recommendedGoal }),
    ...(targetApp === undefined ? {} : { targetApp }),
    ...(target === undefined ? {} : { target }),
    ...(practiceUrl === undefined ? {} : { practiceUrl }),
    ...(verifierKind === undefined ? {} : { verifierKind }),
    ...(handsOn === undefined ? {} : { handsOn }),
    ...(clusters === undefined ? {} : { clusters }),
    entries,
  };
}

/** Reports up to five nodes that `parseLearnTreeJson` would silently skip, with their JSON paths. */
const findSkippedNodes = (nodes: ReadonlyArray<unknown>): ReadonlyArray<string> => {
  const problems: string[] = [];
  const seenSlugs = new Map<string, string>();
  const visit = (list: ReadonlyArray<unknown>, listPath: string) => {
    for (const [index, node] of list.entries()) {
      const nodePath = `${listPath}[${index}]`;
      if (typeof node !== "object" || node === null || Array.isArray(node)) {
        problems.push(`${nodePath} is not a node object.`);
        continue;
      }
      const { children, slug } = node as Record<string, unknown>;
      if (typeof slug !== "string" || !isLearnSlug(slug)) {
        problems.push(`${nodePath} has no lowercase kebab-case "slug" of at most 64 characters.`);
      } else {
        const firstPath = seenSlugs.get(slug);
        if (firstPath !== undefined) {
          problems.push(`${nodePath} repeats the slug "${slug}" of ${firstPath}.`);
        } else {
          seenSlugs.set(slug, nodePath);
        }
      }
      if (Array.isArray(children)) visit(children, `${nodePath}.children`);
      else if (children !== undefined && children !== null) {
        problems.push(`${nodePath}.children is not a list.`);
      }
    }
  };
  visit(nodes, "nodes");
  return problems.slice(0, 5);
};

/**
 * Parses `course/tree.json` strictly: a lenient parser would drop malformed lessons, making them
 * look removed and hiding their progress.
 */
export function readLearnTreeText(
  text: string,
): { readonly tree: ParsedLearnTree } | { readonly problem: string } {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (cause) {
    return {
      problem: `It is not valid JSON: ${cause instanceof Error ? cause.message : "unreadable"}`,
    };
  }
  const tree = parseLearnTreeJson(value);
  if (tree === null) return { problem: 'It has no "nodes" list.' };
  const skipped = findSkippedNodes((value as { nodes: ReadonlyArray<unknown> }).nodes);
  return skipped.length === 0 ? { tree } : { problem: skipped.join(" ") };
}

const decodeRelationship = Schema.decodeUnknownOption(LearnKnowledgeRelationship);

type LearnRelationshipCandidates = Pick<ParsedLearnTree, "relationships" | "relationshipIssues">;

/** Reads authored `[{ from, to, kind }]`, keeping well-formed links and reporting the rest once. */
function readLearnRelationships(value: unknown, source: string): LearnRelationshipCandidates {
  if (!Array.isArray(value)) {
    return {
      relationshipIssues: [
        {
          code: "malformed_relationships",
          message: `${source} has relationships that are not a list of { from, to, kind }.`,
        },
      ],
    };
  }
  const relationships: LearnKnowledgeRelationship[] = [];
  const malformed: number[] = [];
  value.forEach((item, index) => {
    const decoded = Option.getOrUndefined(decodeRelationship(item));
    if (decoded === undefined) malformed.push(index + 1);
    else relationships.push({ from: decoded.from, to: decoded.to, kind: decoded.kind });
  });
  return {
    ...(relationships.length === 0 ? {} : { relationships }),
    ...(malformed.length === 0
      ? {}
      : {
          relationshipIssues: [
            {
              code: "malformed_relationship",
              message: `${malformed.length} relationship(s) in ${source} (#${malformed.slice(0, 10).join(", #")}${malformed.length > 10 ? ", …" : ""}) are not { from, to, kind } with node slugs and a kind of related, applies-to, alternative, uses, or combines.`,
            },
          ],
        }),
  };
}

/** `course/relationships.json`: `{ relationships: [{ from, to, kind }] }`, additive to the tree's. */
export function parseLearnRelationshipsJson(value: unknown): LearnRelationshipCandidates {
  const record =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  if (!Array.isArray(record?.relationships)) {
    return {
      relationshipIssues: [
        {
          code: "malformed_relationships_file",
          message:
            "course/relationships.json is not JSON shaped { relationships: [{ from, to, kind }] }; its links were ignored.",
        },
      ],
    };
  }
  return readLearnRelationships(record.relationships, "course/relationships.json");
}

const SYMMETRIC_RELATIONSHIPS: ReadonlySet<LearnKnowledgeRelationship["kind"]> = new Set([
  "related",
  "alternative",
]);

/**
 * Keeps links whose ends are both course nodes, dropping self-links and repeats (either direction
 * for `related` and `alternative`). Never touches prerequisites: links only inform.
 */
export function resolveLearnRelationships(
  slugs: ReadonlySet<string>,
  candidates: ReadonlyArray<LearnKnowledgeRelationship>,
): {
  readonly relationships: ReadonlyArray<LearnKnowledgeRelationship>;
  readonly issues: ReadonlyArray<LearnCourseCompileIssue>;
} {
  const relationships: LearnKnowledgeRelationship[] = [];
  const seen = new Set<string>();
  const missing = new Map<string, number>();
  const selfLinked = new Set<string>();
  let overflow = 0;
  for (const link of candidates) {
    const unknown = [link.from, link.to].filter((slug) => !slugs.has(slug));
    if (unknown.length > 0) {
      for (const slug of new Set(unknown)) missing.set(slug, (missing.get(slug) ?? 0) + 1);
      continue;
    }
    if (link.from === link.to) {
      selfLinked.add(link.from);
      continue;
    }
    const [a, b] =
      SYMMETRIC_RELATIONSHIPS.has(link.kind) && link.to < link.from
        ? [link.to, link.from]
        : [link.from, link.to];
    const key = `${link.kind} ${a} ${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (relationships.length >= LEARN_RELATIONSHIP_LIMIT) {
      overflow += 1;
      continue;
    }
    relationships.push(link);
  }
  const issues: LearnCourseCompileIssue[] = [
    ...[...missing].map(([slug, count]) => ({
      code: "unknown_relationship_endpoint",
      message: `${count} relationship(s) name "${slug}", which is not in the course; they were dropped.`,
    })),
    ...[...selfLinked].map((slug) => ({
      code: "self_relationship",
      nodeSlug: slug,
      message: `A relationship links "${slug}" to itself; it was dropped.`,
    })),
    ...(overflow === 0
      ? []
      : [
          {
            code: "relationship_limit_exceeded",
            message: `The course has ${overflow} more relationship(s) than the ${LEARN_RELATIONSHIP_LIMIT} kept; they were dropped.`,
          },
        ]),
  ];
  return { relationships, issues };
}

export interface LearnNodeSource {
  readonly title?: string | undefined;
  readonly material: string;
  readonly sheet: string;
  readonly cue: string;
  readonly hints: ReadonlyArray<string>;
  readonly checkSpec?: LearnCheckSpec | undefined;
  /** Frontmatter `fileCheck`: grades a saved Office file instead of running a command. */
  readonly fileCheck?: LearnFileCheckSpec | undefined;
  /** Frontmatter `visualCheck`: grades a captured window against UIA/AX predicates. */
  readonly visualCheck?: LearnVisualCheckSpec | undefined;
  readonly twinRep?:
    | {
        readonly prompt: string;
        readonly conceptTag?: string | undefined;
        readonly checkSpec?: LearnCheckSpec | undefined;
        /** Optional UIA predicates for Rep 2 when it checks a different window state than Rep 1. */
        readonly visualCheck?: LearnVisualCheckSpec | undefined;
      }
    | undefined;
  /** Workspace-relative path of the file the learner edits for this node. */
  readonly exercise?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly steps?: ReadonlyArray<LearnStepItem> | undefined;
  readonly targetApp?: string | undefined;
  readonly target?: LearnTarget | undefined;
  /** Frontmatter `practiceUrl`: public http(s) URL for the learner-only practice tab. */
  readonly practiceUrl?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly kind?: LearnAuthoredNodeKind | undefined;
  /** Frontmatter `cognitiveType`: `memory`, `concept`, `procedure`, or `design`. */
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly cluster?: string | undefined;
  readonly icon?: LearnNodeIcon | undefined;
  readonly handsOn?: boolean | undefined;
  /** Whether a sibling `sheet.md` or frontmatter `sheet` was authored, so `sheet` is not derived. */
  readonly hasExplicitSheet: boolean;
  readonly quiz?: LearnQuizSpec | undefined;
  readonly format?: LearnLessonFormat | undefined;
  readonly analogies?: LearnNodeAnalogies | undefined;
  readonly landmark?: boolean | undefined;
  readonly summary?: string | undefined;
  readonly companionOf?: string | undefined;
  /** Frontmatter `verificationTier`: what the author claims the node's checks can verify. */
  readonly verificationTier?: LearnVerificationTier | undefined;
  readonly parentQuestion?: string | undefined;
  readonly wholeTaskVersion?: string | undefined;
  readonly wager?: LearnWagerSpec | undefined;
  readonly visualPrimitives?: ReadonlyArray<LearnVisualPrimitiveSpec> | undefined;
  /** Non-empty when YAML frontmatter failed to parse, so the compiler flags it instead of treating the node as ready. */
  readonly frontmatterError?: string | undefined;
  /** Authored verification specs present in frontmatter that failed schema decoding. */
  readonly specIssues?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
  /** Non-fatal authoring warnings from parsing optional frontmatter blocks (such as skipped visual primitives). */
  readonly specWarnings?: ReadonlyArray<LearnCourseCompileIssue> | undefined;
  /** 1-based indices of malformed quiz questions skipped while reading `quiz.questions`. */
  readonly droppedQuizQuestionIndices?: ReadonlyArray<number> | undefined;
  /** Whether a raw `quiz` field was present in frontmatter even if it failed to decode. */
  readonly hasAuthoredQuiz?: boolean | undefined;
}

const decodeCheckSpec = Schema.decodeUnknownOption(LearnCheckSpec);
const decodeFileCheckSpec = Schema.decodeUnknownOption(LearnFileCheckSpec);
const decodeVisualCheckSpec = Schema.decodeUnknownOption(LearnVisualCheckSpec);
const decodeNodeRole = Schema.decodeUnknownOption(LearnNodeRole);
const decodeVerifierKind = Schema.decodeUnknownOption(LearnVerifierKind);
const decodeNodeKind = Schema.decodeUnknownOption(
  Schema.Union([LearnNodeKind, LearnLegacyNodeKind]),
);
const decodeCognitiveType = Schema.decodeUnknownOption(LearnCognitiveType);
const decodeNodeIcon = Schema.decodeUnknownOption(LearnNodeIcon);
const decodeCluster = Schema.decodeUnknownOption(LearnCluster);
const decodeQuizQuestionKind = Schema.decodeUnknownOption(LearnQuizQuestionKind);
const decodeQuizSpec = Schema.decodeUnknownOption(LearnQuizSpec);
const decodeLessonFormat = Schema.decodeUnknownOption(LearnLessonFormat);
const decodeTarget = Schema.decodeUnknownOption(LearnTarget);
const decodeAnalogies = Schema.decodeUnknownOption(LearnNodeAnalogies);
const decodeVerificationTier = Schema.decodeUnknownOption(LearnVerificationTier);
const decodeWager = Schema.decodeUnknownOption(LearnWagerSpec);
const decodeVisualPrimitive = Schema.decodeUnknownOption(LearnVisualPrimitiveSpec);

const MAX_VISUAL_PRIMITIVES = 8;

const PLACEHOLDER_TEXT =
  /^(?:todo|tbd|wip|fixme|xxx|n\/a|none|placeholder|coming\s+soon|to\s+be\s+(?:written|added|determined|filled)|step\s*\d+|item\s*\d+|task\s*\d+)(?:\s*[:.\-!?…]*|\s*[:-]\s*(?:write|fill|add|todo|tbd)[\w\s]*)$/i;

/** True when `text` has real alphanumeric content and is not a bare placeholder marker. */
export function isMeaningfulLearnText(text: string | undefined): boolean {
  const trimmed = text?.trim() ?? "";
  if (trimmed.length === 0) return false;
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return false;
  return !PLACEHOLDER_TEXT.test(trimmed);
}

const hasStepShortcuts = (shortcuts: LearnStepShortcuts | undefined): boolean =>
  shortcuts !== undefined &&
  Object.values(shortcuts).some((value) => typeof value === "string" && value.trim().length > 0);

const isActionableLearnStep = (step: LearnStepItem): boolean =>
  step.title.trim().length > 0 &&
  (isMeaningfulLearnText(step.title) ||
    isMeaningfulLearnText(step.detail) ||
    isMeaningfulLearnText(step.intent) ||
    isMeaningfulLearnText(step.command) ||
    hasStepShortcuts(step.shortcuts) ||
    (step.locate !== undefined && step.locate.labels.length > 0));

/** True when at least one step carries a real, non-placeholder instruction. */
export function hasActionableLearnSteps(steps: ReadonlyArray<LearnStepItem> | undefined): boolean {
  return steps !== undefined && steps.some(isActionableLearnStep);
}

/**
 * True when markdown outside frontmatter carries real content rather than empty lines, HTML
 * comments, or placeholder stubs such as `Coming soon` or stub markers.
 */
export function hasSubstantiveLearnBody(material: string): boolean {
  const uncommented = material.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (uncommented.length === 0) return false;
  const lines = uncommented
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const nonHeadingLines = lines.filter((line) => !/^#{1,6}\s+/.test(line));
  if (nonHeadingLines.length > 0) {
    return nonHeadingLines.some((line) =>
      isMeaningfulLearnText(line.replace(/^(?:[-*+]|\d+[.)]|>)\s+/, "")),
    );
  }
  return lines.some((line) => isMeaningfulLearnText(line.replace(/^#{1,6}\s+/, "")));
}

const hasMismatchedDataFigureShape = (raw: unknown): boolean => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return false;
  const spec = raw as Record<string, unknown>;
  if (spec.kind !== "data-figure") return false;
  if (!Array.isArray(spec.items)) return true;
  const chartType = spec.chartType;
  if (chartType !== "bars" && chartType !== "points" && chartType !== "paired") return true;
  if (chartType !== "paired" && (spec.beforeLabel !== undefined || spec.afterLabel !== undefined)) {
    return true;
  }
  const seenPairedIds = new Set<string>();
  for (const item of spec.items) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return true;
    const record = item as Record<string, unknown>;
    if (
      chartType === "bars" &&
      (record.id !== undefined || record.before !== undefined || record.after !== undefined)
    ) {
      return true;
    }
    if (
      chartType === "points" &&
      (record.id !== undefined ||
        record.denominator !== undefined ||
        record.before !== undefined ||
        record.after !== undefined)
    ) {
      return true;
    }
    if (chartType === "paired") {
      if (
        record.value !== undefined ||
        record.denominator !== undefined ||
        record.note !== undefined
      ) {
        return true;
      }
      if (typeof record.id === "string") {
        const trimmedId = record.id.trim();
        if (seenPairedIds.has(trimmedId)) return true;
        seenPairedIds.add(trimmedId);
      }
    }
  }
  return false;
};

/** Invalid primitives are skipped, not fatal, so one typo hides one visual rather than the node. */
export const readVisualPrimitives = (
  value: unknown,
): {
  readonly primitives?: ReadonlyArray<LearnVisualPrimitiveSpec> | undefined;
  readonly skippedCount: number;
  readonly invalidContainer: boolean;
} => {
  if (value === undefined) return { skippedCount: 0, invalidContainer: false };
  if (!Array.isArray(value)) return { skippedCount: 0, invalidContainer: true };
  const seen = new Set<string>();
  const primitives: LearnVisualPrimitiveSpec[] = [];
  let skippedCount = 0;
  for (const raw of value) {
    if (hasMismatchedDataFigureShape(raw)) {
      skippedCount += 1;
      continue;
    }
    const primitive = Option.getOrUndefined(decodeVisualPrimitive(raw));
    if (primitive === undefined || seen.has(primitive.id)) {
      skippedCount += 1;
      continue;
    }
    seen.add(primitive.id);
    primitives.push(primitive);
  }
  return {
    ...(primitives.length > 0 ? { primitives: primitives.slice(0, MAX_VISUAL_PRIMITIVES) } : {}),
    skippedCount,
    invalidContainer: false,
  };
};

const readTarget = (value: unknown): LearnTarget | undefined =>
  Option.getOrUndefined(decodeTarget(value));

const normalizeAppName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/\s+v?\d+(?:\.\d+)*(?:\s.*)?$/, "")
    .replace(/^(?:microsoft|adobe|apple|autodesk|jetbrains|google)\s+/, "")
    .replace(/\s+/g, " ");

const findLearnApp = (name: string): LearnAppFingerprint | undefined => {
  const lowered = name.trim().toLowerCase();
  const normalized = normalizeAppName(name);
  return LEARN_APP_REGISTRY.find((entry) =>
    [entry.appId, entry.displayName.toLowerCase(), ...entry.aliases].some(
      (alias) =>
        alias === lowered || alias === normalized || normalizeAppName(alias) === normalized,
    ),
  );
};

const CODE_APP_HINT = /\b(?:editor|terminal|cli|shell|bash|zsh|powershell|command line|ide|git)\b/i;
const WEB_APP_HINT = /\b(?:web|browser|online|docs|sheets|slides)\b|\.(?:com|io|app)\b/i;

const inferTargetSurface = (
  targetApp: string,
  verifierKind: LearnVerifierKind | undefined,
): LearnTargetSurface => {
  if (verifierKind === "shell" || CODE_APP_HINT.test(targetApp)) return "code";
  return WEB_APP_HINT.test(targetApp) ? "web-app" : "desktop-app";
};

/**
 * The structured target of a course or node: an authored `target` (gaps filled from the app
 * registry), else one derived from the legacy `targetApp` string, else `concept` for a course
 * that is explicitly not hands-on.
 */
export function normalizeLearnTarget(input: {
  readonly target?: LearnTarget | undefined;
  readonly targetApp?: string | undefined;
  readonly handsOn?: boolean | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
}): LearnTarget | undefined {
  const { target, targetApp, handsOn, verifierKind } = input;
  if (target !== undefined) {
    const entry =
      target.appId === undefined
        ? findLearnApp(target.displayName ?? targetApp ?? "")
        : LEARN_APP_REGISTRY.find((candidate) => candidate.appId === target.appId);
    if (entry === undefined || entry.surface !== target.surface) {
      return target.displayName === undefined && targetApp !== undefined
        ? { ...target, displayName: targetApp }
        : target;
    }
    return {
      ...target,
      appId: target.appId ?? entry.appId,
      displayName: target.displayName ?? targetApp ?? entry.displayName,
    };
  }
  if (targetApp !== undefined) {
    const entry = findLearnApp(targetApp);
    if (entry !== undefined) {
      return { surface: entry.surface, appId: entry.appId, displayName: targetApp };
    }
    return { surface: inferTargetSurface(targetApp, verifierKind), displayName: targetApp };
  }
  return handsOn === false ? { surface: "concept" } : undefined;
}

const readNodeKind = (value: unknown): LearnAuthoredNodeKind | undefined =>
  Option.getOrUndefined(decodeNodeKind(value));

const readCognitiveType = (value: unknown): LearnCognitiveType | undefined =>
  Option.getOrUndefined(decodeCognitiveType(value));

const readNodeIcon = (value: unknown): LearnNodeIcon | undefined =>
  Option.getOrUndefined(decodeNodeIcon(value));

const readClusters = (value: unknown): ReadonlyArray<LearnCluster> | undefined => {
  if (!Array.isArray(value)) return undefined;
  const clusters: LearnCluster[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const cluster = Option.getOrUndefined(decodeCluster(item));
    if (cluster === undefined || seen.has(cluster.id)) continue;
    seen.add(cluster.id);
    clusters.push(cluster);
  }
  return clusters.length > 0 ? clusters : undefined;
};

/** `0.8` or `80` both mean 80%; anything else is dropped so the client default applies. */
const readPassThreshold = (value: unknown): number | undefined => {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value >= 50 && value <= 100) return value / 100;
  return value >= 0.1 && value <= 1 ? value : undefined;
};

const readIndices = (item: Record<string, unknown>): ReadonlyArray<unknown> | undefined => {
  if (Array.isArray(item.correctIndices)) return item.correctIndices;
  if (typeof item.answer === "number") return [item.answer];
  if (Array.isArray(item.answers)) return item.answers;
  return undefined;
};

const readQuizQuestion = (raw: unknown, fallbackId: string): LearnQuizQuestion | undefined => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const prompt = readString(item.prompt);
  const explanation = readString(item.explanation);
  if (prompt === undefined || explanation === undefined) return undefined;
  const options = Array.isArray(item.options)
    ? item.options.flatMap((option) => {
        const text = typeof option === "number" ? String(option) : readString(option);
        return text === undefined ? [] : [text];
      })
    : undefined;
  const rawIndices = readIndices(item);
  const authoredKind = Option.getOrUndefined(decodeQuizQuestionKind(item.kind ?? item.type));
  const kind =
    authoredKind ??
    (options === undefined || options.length === 0
      ? "short-answer"
      : (rawIndices?.length ?? 0) > 1
        ? "multi-choice"
        : "single-choice");
  const misconceptionTag = readString(item.misconceptionTag);
  const figureId = readString(item.figureId)?.slice(0, 128);
  const sampleAnswer =
    readString(item.sampleAnswer) ??
    (typeof item.answer === "string" ? readString(item.answer) : undefined);
  const id = readString(item.id) ?? fallbackId;
  if (kind === "short-answer") {
    return {
      id,
      kind,
      prompt,
      ...(sampleAnswer === undefined ? {} : { sampleAnswer }),
      explanation,
      ...(misconceptionTag === undefined ? {} : { misconceptionTag }),
      ...(figureId === undefined ? {} : { figureId }),
    };
  }
  if (options === undefined || options.length < 2 || rawIndices === undefined) return undefined;
  const unique = [...new Set(rawIndices)];
  const correctIndices = unique.filter(
    (index): index is number =>
      typeof index === "number" && Number.isInteger(index) && index >= 0 && index < options.length,
  );
  if (correctIndices.length === 0 || correctIndices.length !== unique.length) return undefined;
  if (kind === "single-choice" && correctIndices.length !== 1) return undefined;
  return {
    id,
    kind,
    prompt,
    options,
    correctIndices,
    explanation,
    ...(misconceptionTag === undefined ? {} : { misconceptionTag }),
    ...(figureId === undefined ? {} : { figureId }),
  };
};

/** Malformed questions are skipped, not fatal; a quiz with none left is no quiz. */
const readQuizSpec = (
  value: unknown,
): {
  readonly quiz?: LearnQuizSpec | undefined;
  readonly droppedIndices: ReadonlyArray<number>;
} => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { droppedIndices: [] };
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.questions)) return { droppedIndices: [] };
  const usedIds = new Set<string>();
  const droppedIndices: number[] = [];
  const questions = record.questions.flatMap((raw, index) => {
    const question = readQuizQuestion(raw, `q${index + 1}`);
    if (question === undefined) {
      droppedIndices.push(index + 1);
      return [];
    }
    const id = usedIds.has(question.id) ? `${question.id}-${index + 1}` : question.id;
    usedIds.add(id);
    return [{ ...question, id }];
  });
  if (questions.length === 0) return { droppedIndices };
  const passThreshold = readPassThreshold(record.passThreshold);
  const quiz = Option.getOrUndefined(
    decodeQuizSpec({ ...(passThreshold === undefined ? {} : { passThreshold }), questions }),
  );
  return { ...(quiz === undefined ? {} : { quiz }), droppedIndices };
};

const readCheckSpec = (value: unknown): LearnCheckSpec | undefined =>
  typeof value === "string"
    ? Option.getOrUndefined(decodeCheckSpec({ command: value }))
    : Option.getOrUndefined(decodeCheckSpec(value));

const readNodeRole = (value: unknown): LearnNodeRole | undefined =>
  Option.getOrUndefined(decodeNodeRole(value));

const readVerifierKind = (value: unknown): LearnVerifierKind | undefined =>
  Option.getOrUndefined(decodeVerifierKind(value));

const readNonNegativeInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;

const readBoolean = (value: unknown): boolean | undefined =>
  typeof value === "boolean" ? value : undefined;

const readString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const readSlug = (value: unknown): string | undefined => {
  const slug = readString(value);
  return slug !== undefined && isLearnSlug(slug) ? slug : undefined;
};

const readPrerequisites = (
  value: unknown,
  selfSlug?: string,
): ReadonlyArray<string> | undefined => {
  if (!Array.isArray(value)) return undefined;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const slug = item.trim();
    if (!isLearnSlug(slug) || slug === selfSlug || seen.has(slug)) continue;
    seen.add(slug);
    result.push(slug);
  }
  return result.length > 0 ? result : undefined;
};

const isLearnBuildsOnCode = Schema.is(LearnBuildsOnCode);

/** A lesson's first few distinct `buildsOn` codes, with at most one issue per kind of problem. */
const readBuildsOn = (value: unknown, slug: string) => {
  const codes: string[] = [];
  const issues: LearnCourseCompileIssue[] = [];
  if (value === undefined) return { codes, issues };
  const where = `The lesson "${slug}" in course/tree.json`;
  if (!Array.isArray(value)) {
    issues.push({
      code: "malformed_builds_on",
      nodeSlug: slug,
      message: `${where} has a buildsOn that is not a list of lesson codes, so it was ignored.`,
    });
    return { codes, issues };
  }
  const valid = new Set<string>();
  let invalid = 0;
  for (const item of value) {
    if (typeof item === "string" && isLearnBuildsOnCode(item)) valid.add(item);
    else invalid += 1;
  }
  codes.push(...[...valid].slice(0, LEARN_BUILDS_ON_LIMIT));
  if (invalid > 0) {
    issues.push({
      code: "malformed_builds_on",
      nodeSlug: slug,
      message: `${where} has ${invalid} buildsOn value(s) that are not 8-character lesson codes; they were ignored.`,
    });
  }
  if (valid.size > LEARN_BUILDS_ON_LIMIT) {
    issues.push({
      code: "too_many_builds_on",
      nodeSlug: slug,
      message: `${where} builds on more than ${LEARN_BUILDS_ON_LIMIT} lessons, so the last ${valid.size - LEARN_BUILDS_ON_LIMIT} were left out.`,
    });
  }
  return { codes, issues };
};

const STEP_SHORTCUT_PLATFORMS = ["win", "mac", "linux", "default"] as const;

const readShortcut = (value: unknown): string | undefined => readString(value)?.slice(0, 120);

const readStepShortcuts = (value: unknown): LearnStepShortcuts | undefined => {
  if (typeof value === "string") {
    const shortcut = readShortcut(value);
    return shortcut === undefined ? undefined : { default: shortcut };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const shortcuts: { -readonly [Key in keyof LearnStepShortcuts]: string } = {};
  for (const platform of STEP_SHORTCUT_PLATFORMS) {
    const shortcut = readShortcut(record[platform]);
    if (shortcut !== undefined) shortcuts[platform] = shortcut;
  }
  return Object.keys(shortcuts).length > 0 ? shortcuts : undefined;
};

const readLocateList = (value: unknown): ReadonlyArray<string> | undefined => {
  const raw = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  const list = raw.flatMap((item) => {
    const text = readString(item)?.slice(0, 160);
    return text === undefined ? [] : [text];
  });
  return list.length > 0 ? list.slice(0, 16) : undefined;
};

const readStepLocate = (value: unknown): LearnStepLocate | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const labels = readLocateList(record.labels);
  if (labels === undefined) return undefined;
  const roles = readLocateList(record.roles);
  const region = readString(record.region)?.slice(0, 160);
  return {
    labels,
    ...(roles === undefined ? {} : { roles }),
    ...(region === undefined ? {} : { region }),
  };
};

const readSteps = (
  value: unknown,
): {
  readonly steps?: ReadonlyArray<LearnStepItem> | undefined;
  readonly droppedCount: number;
  readonly invalidContainer: boolean;
} => {
  if (value === undefined) return { droppedCount: 0, invalidContainer: false };
  if (!Array.isArray(value)) return { droppedCount: 0, invalidContainer: true };
  const steps: LearnStepItem[] = [];
  const usedIds = new Set<string>();
  let droppedCount = 0;
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    if (typeof raw === "string") {
      const title = raw.trim().slice(0, 200);
      if (!title) {
        droppedCount += 1;
        continue;
      }
      const id = `step-${index + 1}`;
      usedIds.add(id);
      steps.push({ id, title, done: false });
      continue;
    }
    if (typeof raw === "object" && raw !== null) {
      const item = raw as Record<string, unknown>;
      const title = readString(item.title)?.slice(0, 200);
      if (title === undefined) {
        droppedCount += 1;
        continue;
      }
      const preferredId = readString(item.id) ?? `step-${index + 1}`;
      const id = usedIds.has(preferredId) ? `${preferredId}-${index + 1}` : preferredId;
      usedIds.add(id);
      const detail = readString(item.detail)?.slice(0, 2_000);
      const intent = readString(item.intent)?.slice(0, 500);
      const shortcuts = readStepShortcuts(item.shortcuts ?? item.shortcut);
      const command = readString(item.command)?.slice(0, 200);
      const locate = readStepLocate(item.locate);
      const versionRange = readString(item.versionRange)?.slice(0, 120);
      steps.push({
        id,
        title,
        ...(detail === undefined ? {} : { detail }),
        done: item.done === true,
        ...(intent === undefined ? {} : { intent }),
        ...(shortcuts === undefined ? {} : { shortcuts }),
        ...(command === undefined ? {} : { command }),
        ...(locate === undefined ? {} : { locate }),
        ...(versionRange === undefined ? {} : { versionRange }),
      });
      continue;
    }
    droppedCount += 1;
  }
  return {
    ...(steps.length > 0 ? { steps } : {}),
    droppedCount,
    invalidContainer: false,
  };
};

/**
 * Parses node markdown and optional frontmatter; sibling `sheet.md` / `cue.md` files override
 * frontmatter, and any missing zoom layers are derived from the material body.
 */
export function parseLearnNodeMarkdown(
  markdown: string,
  siblings: { readonly sheet?: string | undefined; readonly cue?: string | undefined } = {},
): LearnNodeSource {
  const { data, body, error: frontmatterError } = splitLearnFrontmatter(markdown);
  const title = readString(data.title) ?? firstHeading(body);
  const specIssues: LearnCourseCompileIssue[] = [];
  const specWarnings: LearnCourseCompileIssue[] = [];
  const twin = data.twinRep;
  const twinObject =
    typeof twin === "object" && twin !== null && !Array.isArray(twin)
      ? (twin as {
          prompt?: unknown;
          conceptTag?: unknown;
          check?: unknown;
          visualCheck?: unknown;
        })
      : undefined;
  const twinVisualCheck =
    twinObject === undefined
      ? undefined
      : Option.getOrUndefined(decodeVisualCheckSpec(twinObject.visualCheck));
  const twinCheckSpec = twinObject === undefined ? undefined : readCheckSpec(twinObject.check);
  const twinRep =
    typeof twin === "string"
      ? readString(twin) === undefined
        ? undefined
        : { prompt: twin.trim() }
      : twinObject !== undefined && readString(twinObject.prompt)
        ? {
            prompt: readString(twinObject.prompt) ?? "",
            conceptTag: readString(twinObject.conceptTag),
            checkSpec: twinCheckSpec,
            ...(twinVisualCheck === undefined ? {} : { visualCheck: twinVisualCheck }),
          }
        : undefined;
  if (twin !== undefined && twinRep === undefined) {
    specIssues.push({
      code: "invalid_twin_rep",
      message: "Frontmatter twinRep is malformed or has an empty prompt.",
    });
  } else if (twinObject !== undefined) {
    if (twinObject.check !== undefined && twinCheckSpec === undefined) {
      specIssues.push({
        code: "invalid_check_command",
        message: "Frontmatter twinRep.check is malformed or has an empty command.",
      });
    }
    if (twinObject.visualCheck !== undefined && twinVisualCheck === undefined) {
      specIssues.push({
        code: "invalid_visual_check",
        message: "Frontmatter twinRep.visualCheck has malformed predicates or rubric.",
      });
    }
  }
  const prerequisites = readPrerequisites(data.prerequisites);
  const role = readNodeRole(data.role);
  const tier = readNonNegativeInt(data.tier);
  const parsedSteps = readSteps(data.steps);
  const steps = parsedSteps.steps;
  if (parsedSteps.invalidContainer) {
    specWarnings.push({
      code: "invalid_step",
      message: "Frontmatter steps must be a list of step titles or step objects.",
    });
  } else if (parsedSteps.droppedCount > 0) {
    specWarnings.push({
      code: "invalid_step",
      message: `${parsedSteps.droppedCount} malformed step(s) in frontmatter had no title and were ignored.`,
    });
  }
  const targetApp = readString(data.targetApp);
  const target = readTarget(data.target);
  const practiceUrl = readString(data.practiceUrl);
  const verifierKind = readVerifierKind(data.verifierKind);
  const kind = readNodeKind(data.kind);
  const cognitiveType = readCognitiveType(data.cognitiveType);
  const cluster = readSlug(data.cluster);
  const icon = readNodeIcon(data.icon);
  const handsOn = readBoolean(data.handsOn);
  const parsedQuiz = readQuizSpec(data.quiz);
  const quiz = parsedQuiz.quiz;
  const format = Option.getOrUndefined(decodeLessonFormat(data.format));
  const checkSpec = readCheckSpec(data.check);
  if (data.check !== undefined && checkSpec === undefined) {
    specIssues.push({
      code: "invalid_check_command",
      message: "Frontmatter check is malformed or has an empty command.",
    });
  }
  const fileCheck = Option.getOrUndefined(decodeFileCheckSpec(data.fileCheck));
  if (data.fileCheck !== undefined && fileCheck === undefined) {
    specIssues.push({
      code: "invalid_file_check",
      message:
        "Frontmatter fileCheck is malformed; specify path and at least one valid Office assertion.",
    });
  }
  const visualCheck = Option.getOrUndefined(decodeVisualCheckSpec(data.visualCheck));
  if (data.visualCheck !== undefined && visualCheck === undefined) {
    specIssues.push({
      code: "invalid_visual_check",
      message:
        "Frontmatter visualCheck is malformed; check predicates (value predicates need equals or contains) and rubric.",
    });
  }
  const analogies = Option.getOrUndefined(decodeAnalogies(data.analogies));
  const landmark = readBoolean(data.landmark);
  const summary = stripTerms(readString(data.summary))?.slice(0, 500);
  const companionOf = readSlug(data.companionOf);
  const verificationTier = Option.getOrUndefined(decodeVerificationTier(data.verificationTier));
  const parentQuestion = readString(data.parentQuestion)?.slice(0, 500);
  const wholeTaskVersion = readString(data.wholeTaskVersion)?.slice(0, 500);
  const wager = Option.getOrUndefined(decodeWager(data.wager));
  if (data.wager !== undefined && wager === undefined) {
    specIssues.push({
      code: "invalid_wager",
      message:
        "Frontmatter wager is malformed; provide id, prompt, explanation, verificationTier, at least two options, and a matching correctOptionId.",
    });
  }
  const parsedVisuals = readVisualPrimitives(data.visualPrimitives);
  const visualPrimitives = parsedVisuals.primitives;
  if (parsedVisuals.invalidContainer) {
    specWarnings.push({
      code: "invalid_visual_primitive",
      message: "Frontmatter visualPrimitives must be a list of visual primitive specs.",
    });
  } else if (parsedVisuals.skippedCount > 0) {
    specWarnings.push({
      code: "invalid_visual_primitive",
      message: `${parsedVisuals.skippedCount} malformed or duplicate visualPrimitive(s) were skipped.`,
    });
  }
  const explicitSheet = readString(siblings.sheet) ?? readString(data.sheet);
  return {
    title,
    material: body,
    sheet: explicitSheet ?? deriveLearnSheet(body),
    hasExplicitSheet: explicitSheet !== undefined,
    cue:
      stripTerms(readString(siblings.cue) ?? readString(data.cue)) ?? deriveLearnCue(body, title),
    hints: Array.isArray(data.hints)
      ? data.hints.flatMap((hint) => (typeof hint === "string" && hint.trim() ? [hint.trim()] : []))
      : [],
    checkSpec,
    twinRep,
    exercise: readString(data.exercise),
    ...(prerequisites === undefined ? {} : { prerequisites }),
    ...(role === undefined ? {} : { role }),
    ...(tier === undefined ? {} : { tier }),
    ...(steps === undefined ? {} : { steps }),
    ...(targetApp === undefined ? {} : { targetApp }),
    ...(target === undefined ? {} : { target }),
    ...(practiceUrl === undefined ? {} : { practiceUrl }),
    ...(verifierKind === undefined ? {} : { verifierKind }),
    ...(kind === undefined ? {} : { kind }),
    ...(cognitiveType === undefined ? {} : { cognitiveType }),
    ...(cluster === undefined ? {} : { cluster }),
    ...(icon === undefined ? {} : { icon }),
    ...(handsOn === undefined ? {} : { handsOn }),
    ...(quiz === undefined ? {} : { quiz }),
    ...(fileCheck === undefined ? {} : { fileCheck }),
    ...(visualCheck === undefined ? {} : { visualCheck }),
    ...(format === undefined ? {} : { format }),
    ...(analogies === undefined || Object.keys(analogies).length === 0 ? {} : { analogies }),
    ...(landmark === undefined ? {} : { landmark }),
    ...(summary === undefined ? {} : { summary }),
    ...(companionOf === undefined ? {} : { companionOf }),
    ...(verificationTier === undefined ? {} : { verificationTier }),
    ...(parentQuestion === undefined ? {} : { parentQuestion }),
    ...(wholeTaskVersion === undefined ? {} : { wholeTaskVersion }),
    ...(wager === undefined ? {} : { wager }),
    ...(visualPrimitives === undefined ? {} : { visualPrimitives }),
    ...(frontmatterError === undefined ? {} : { frontmatterError }),
    ...(specIssues.length === 0 ? {} : { specIssues }),
    ...(specWarnings.length === 0 ? {} : { specWarnings }),
    ...(parsedQuiz.droppedIndices.length === 0
      ? {}
      : { droppedQuizQuestionIndices: parsedQuiz.droppedIndices }),
    ...(data.quiz === undefined ? {} : { hasAuthoredQuiz: true }),
  };
}

/** Cues and summaries show in lists and cards, where no definition can open. */
const stripTerms = (text: string | undefined) =>
  text === undefined ? undefined : stripLearnGlossaryRefs(text);

const firstHeading = (body: string) => {
  const match = /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(body);
  return match === null ? undefined : stripInlineMarkdown(match[1] ?? "");
};

function stripInlineMarkdown(text: string): string {
  return stripLearnGlossaryRefs(text)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Prose blocks with code, math, headings, and HTML comments removed. */
const proseBlocks = (material: string) =>
  material
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "")
    .replace(/^\$\$[\s\S]*?^\$\$[ \t]*$/gm, "")
    .split(/\n\s*\n/)
    .map((block) =>
      block
        .split("\n")
        .filter((line) => !/^\s*(?:#{1,6}\s|>|\||<)/.test(line))
        .join("\n")
        .trim(),
    )
    .filter((block) => block.length > 0);

const words = (text: string) => text.split(/\s+/).filter((word) => word.length > 0);

const capWords = (text: string, limit: number) => {
  const all = words(text);
  return all.length <= limit ? all.join(" ") : `${all.slice(0, limit).join(" ")}…`;
};

const SHEET_WORD_LIMIT = 60;
const CUE_WORD_LIMIT = 12;

/** Key rules from the material's bullets, else its opening sentences: 60 words at most. */
export function deriveLearnSheet(material: string): string {
  const blocks = proseBlocks(material);
  const bullets = blocks.flatMap((block) =>
    block
      .split("\n")
      .flatMap((line) => {
        const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
        return item === null ? [] : [stripInlineMarkdown(item[1] ?? "")];
      })
      .filter((item) => item.length > 0),
  );
  if (bullets.length > 0) {
    const lines: string[] = [];
    let budget = SHEET_WORD_LIMIT;
    for (const bullet of bullets) {
      if (budget <= 0) break;
      const count = words(bullet).length;
      lines.push(`- ${capWords(bullet, budget)}`);
      budget -= count;
    }
    return lines.join("\n");
  }
  // Only the opening is kept, and stripping a whole lesson is a fifth of the time it takes to read one.
  const opening: string[] = [];
  let count = 0;
  for (const block of blocks) {
    if (count > SHEET_WORD_LIMIT) break;
    const text = stripInlineMarkdown(block);
    opening.push(text);
    count += words(text).length;
  }
  return capWords(opening.join(" "), SHEET_WORD_LIMIT);
}

/** The first prose sentence, about 12 words. */
export function deriveLearnCue(material: string, title?: string): string {
  const prose = proseBlocks(material).find((block) => !/^\s*(?:[-*+]|\d+[.)])\s/.test(block));
  const text = stripInlineMarkdown(prose ?? "");
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(text)?.[1] ?? text;
  return capWords(sentence, CUE_WORD_LIMIT) || (title ?? "");
}

export interface LearnTextRange {
  readonly start: number;
  readonly end: number;
}

const nearest = (haystack: string, needle: string, near: number): number => {
  let best = -1;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    if (best === -1 || Math.abs(at - near) < Math.abs(best - near)) best = at;
  }
  return best;
};

/**
 * Finds the anchored text in `material`: at its recorded position, then by its quoted
 * context (nearest the recorded position), then as the text's only occurrence. Null when none
 * of those holds, so a caller can orphan the patch rather than guess.
 */
export function resolveLearnSelectionAnchor(
  material: string,
  anchor: LearnSelectionAnchor,
): LearnTextRange | null {
  const { text, start, end, prefix, suffix } = anchor;
  if (text.length === 0) return null;
  if (end - start === text.length && material.slice(start, end) === text) return { start, end };
  if (prefix.length > 0 || suffix.length > 0) {
    const at = nearest(material, prefix + text + suffix, start - prefix.length);
    if (at !== -1) return { start: at + prefix.length, end: at + prefix.length + text.length };
  }
  const first = material.indexOf(text);
  if (first !== -1 && material.indexOf(text, first + 1) === -1) {
    return { start: first, end: first + text.length };
  }
  return null;
}

export const paragraphStart = (material: string, index: number) => {
  const at = material.lastIndexOf("\n\n", Math.max(0, index - 1));
  return at === -1 ? 0 : at + 2;
};

export const paragraphEnd = (material: string, index: number) => {
  const at = material.indexOf("\n\n", index);
  return at === -1 ? material.trimEnd().length : at;
};

const insertBlock = (material: string, at: number, block: string) => {
  const before = material.slice(0, at).trimEnd();
  const after = material.slice(at).trimStart();
  return [before, block.trim(), after].filter((part) => part.length > 0).join("\n\n") + "\n";
};

const quote = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");

const ATTACH_LABEL = { check: "Check", example: "Example", reference: "Reference" } as const;

export interface LearnProjection {
  readonly material: string;
  readonly appliedPatchIds: ReadonlyArray<string>;
  readonly orphanedPatchIds: ReadonlyArray<string>;
  readonly attachedCheckSpec?: LearnCheckSpec | undefined;
}

/**
 * Applies accepted patches in order over the upstream material. Each anchor resolves against
 * the material as earlier patches left it, which is what the learner saw when they selected it.
 * A patch whose anchor no longer resolves is reported as orphaned and changes nothing.
 */
export function projectLearnNodeMaterial(
  baseMaterial: string,
  acceptedPatches: ReadonlyArray<Pick<LearnPatchRecord, "id" | "op" | "anchor">>,
): LearnProjection {
  let material = baseMaterial;
  const appliedPatchIds: string[] = [];
  const orphanedPatchIds: string[] = [];
  let attachedCheckSpec: LearnCheckSpec | undefined;

  for (const patch of acceptedPatches) {
    const { op } = patch;
    if (op.op === "attach") {
      const body =
        op.markdown?.trim() ||
        (op.checkSpec === undefined ? "" : `Run \`${op.checkSpec.command}\` to check your work.`);
      material = insertBlock(
        material,
        material.length,
        `### ${ATTACH_LABEL[op.kind]}: ${op.title}${body ? `\n\n${body}` : ""}`,
      );
      if (op.kind === "check" && op.checkSpec !== undefined) attachedCheckSpec = op.checkSpec;
      appliedPatchIds.push(patch.id);
      continue;
    }
    const range =
      patch.anchor === undefined ? undefined : resolveLearnSelectionAnchor(material, patch.anchor);
    if (range === null) {
      orphanedPatchIds.push(patch.id);
      continue;
    }
    switch (op.op) {
      case "rewrite":
        material =
          range === undefined
            ? op.replacement
            : material.slice(0, range.start) + op.replacement + material.slice(range.end);
        break;
      case "insert": {
        const at =
          range === undefined
            ? op.position === "before"
              ? 0
              : material.length
            : op.position === "before"
              ? paragraphStart(material, range.start)
              : paragraphEnd(material, range.end);
        material = insertBlock(material, at, op.markdown);
        break;
      }
      case "answer":
        material = insertBlock(
          material,
          range === undefined ? material.length : paragraphEnd(material, range.end),
          `${quote("**Answer**")}\n>\n${quote(op.explanation)}`,
        );
        break;
      case "split":
        material = insertBlock(
          material,
          range === undefined ? material.length : paragraphEnd(material, range.end),
          quote(`**Go deeper:** [${op.childTitle}](${learnNodeHref(op.childSlug)})`),
        );
        break;
    }
    appliedPatchIds.push(patch.id);
  }
  return { material, appliedPatchIds, orphanedPatchIds, attachedCheckSpec };
}

/** The fragment rung: from here a pass is `assisted` and issues the node's twin rep. */
export const ASSISTED_HINT_LEVEL = 3;

/**
 * Hints alone never change a status: a check that passes after the fragment rung, with the twin
 * rep still open, is `assisted` (rep 1 of 2), and only the twin rep makes it `owned`. Rep 1's pass
 * stays `assisted` through a failed Rep 2 attempt. A pass made after the answers were shown (a quiz
 * retry) is `assisted` too: Silver, until a cold pass replaces it.
 */
export function deriveLearnNodeStatus(input: {
  readonly hasCheck: boolean;
  readonly checkPassed: boolean;
  readonly assistedPass?: boolean | undefined;
  readonly hintLevel: LearnHintLevel;
  readonly twinRep?: Pick<LearnTwinRep, "status" | "assistedPassAt"> | undefined;
  readonly locked: boolean;
}): LearnNodeStatus {
  if (input.locked) return "locked";
  if (!input.hasCheck) return "stub";
  if (input.hintLevel >= ASSISTED_HINT_LEVEL && input.twinRep?.status !== "passed") {
    return input.checkPassed || input.twinRep?.assistedPassAt !== undefined ? "assisted" : "active";
  }
  if (input.checkPassed && input.assistedPass === true) return "assisted";
  return input.checkPassed ? "owned" : "active";
}

export function resolveLearnNodeRole(node: {
  readonly role?: LearnNodeRole | undefined;
  readonly isOverlaySplit?: boolean | undefined;
}): LearnNodeRole {
  return node.role ?? (node.isOverlaySplit ? "side" : "core");
}

/** A `kind` as a course file may spell it: canonical, or a legacy kind older courses wrote. */
export type LearnAuthoredNodeKind = LearnNodeKind | LearnLegacyNodeKind;

const LEGACY_NODE_KINDS = {
  hub: { kind: "article", landmark: true },
  lesson: { kind: "article" },
  playbook: { kind: "article", role: "side" },
  challenge: { kind: "hands-on" },
  capstone: { kind: "hands-on", role: "capstone" },
} as const satisfies Record<
  LearnLegacyNodeKind,
  { kind: LearnNodeKind; role?: LearnNodeRole; landmark?: boolean }
>;

const isCanonicalNodeKind = (kind: LearnAuthoredNodeKind): kind is LearnNodeKind =>
  kind === "article" || kind === "quiz" || kind === "hands-on";

/**
 * A node's canonical kind plus the role and landmark its legacy kind implied; authored `role` and
 * `landmark` win. Without a canonical kind, an older lesson that carried practice (an exercise, a
 * check, or `handsOn: true`) reads as `hands-on`, and one carrying only a quiz as `quiz`, so its
 * exercise or quiz keeps rendering.
 */
export function normalizeLearnNodeKind(node: {
  readonly kind?: LearnAuthoredNodeKind | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly landmark?: boolean | undefined;
  readonly hasPractice: boolean;
  readonly hasQuiz: boolean;
}): {
  readonly kind: LearnNodeKind;
  readonly role?: LearnNodeRole | undefined;
  readonly landmark?: boolean | undefined;
} {
  if (node.kind !== undefined && isCanonicalNodeKind(node.kind)) {
    return { kind: node.kind, role: node.role, landmark: node.landmark };
  }
  const legacy: { kind: LearnNodeKind; role?: LearnNodeRole; landmark?: boolean } | undefined =
    node.kind === undefined ? undefined : LEGACY_NODE_KINDS[node.kind];
  const role = node.role ?? legacy?.role;
  const kind =
    legacy?.kind === "hands-on" || role === "capstone" || node.hasPractice
      ? "hands-on"
      : node.hasQuiz
        ? "quiz"
        : "article";
  return { kind, role, landmark: node.landmark ?? legacy?.landmark };
}

/** The kind a client shows. Servers send one; without it, the node's content decides. */
export function resolveLearnNodeKind(node: {
  readonly kind?: LearnNodeKind | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly handsOn?: boolean | undefined;
  readonly hasQuiz?: boolean | undefined;
  readonly quiz?: LearnQuizSpec | undefined;
}): LearnNodeKind {
  return (
    node.kind ??
    normalizeLearnNodeKind({
      role: node.role,
      hasPractice: node.handsOn === true,
      hasQuiz: node.hasQuiz === true || node.quiz !== undefined,
    }).kind
  );
}

export function resolveLearnNodeHandsOn(input: {
  readonly nodeHandsOn?: boolean | undefined;
  readonly courseHandsOn?: boolean | undefined;
  readonly kind?: LearnNodeKind | undefined;
  readonly hasExercise?: boolean | undefined;
  readonly hasCommandCheck?: boolean | undefined;
  readonly hasSteps?: boolean | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
}): boolean {
  if (input.nodeHandsOn !== undefined) return input.nodeHandsOn;
  if (input.courseHandsOn === false) return false;
  if (input.kind === "quiz") return false;
  if (input.kind === "hands-on") return true;
  if (
    input.hasExercise === true ||
    input.hasCommandCheck === true ||
    (input.kind !== "article" && input.hasSteps === true) ||
    input.verifierKind === "shell" ||
    input.verifierKind === "file" ||
    input.verifierKind === "visual-uia" ||
    input.verifierKind === "hybrid"
  ) {
    return true;
  }
  return false;
}

/**
 * The graph a generated course of each size should reach: deep, branching, and converging, with
 * no long single-file runs. Authoring and the course eval grade against it; loading never does.
 * Superseded by `compileLearnCourseBlueprint` in `learnCompiler.ts`, which checks what a course
 * can verify rather than its size; kept until authoring and the course eval move to it.
 */
export const LEARN_TREE_QUOTAS = {
  quick: { minNodes: 8, maxNodes: 14, minDepth: 4, minFanOuts: 2, minMerges: 1, maxChain: 3 },
  standard: { minNodes: 18, maxNodes: 32, minDepth: 7, minFanOuts: 4, minMerges: 3, maxChain: 3 },
  deep: { minNodes: 32, maxNodes: 48, minDepth: 9, minFanOuts: 6, minMerges: 5, maxChain: 3 },
} as const;

export interface LearnTreeShape {
  readonly nodeCount: number;
  /** Nodes on the longest prerequisite path. */
  readonly depth: number;
  /** Nodes that two or more nodes list as a prerequisite. */
  readonly fanOuts: number;
  /** Nodes with two or more prerequisites. */
  readonly merges: number;
  /** Nodes on the longest run where each link is its node's only way in and out. */
  readonly longestChain: number;
}

/** Measures a prerequisite DAG; unknown prerequisites are ignored and a cycle ends a path. */
export function measureLearnTreeShape(
  nodes: ReadonlyArray<{
    readonly slug: string;
    readonly prerequisites?: ReadonlyArray<string> | undefined;
  }>,
): LearnTreeShape {
  const slugs = new Set(nodes.map((node) => node.slug));
  const prereqs = new Map(
    nodes.map((node) => [
      node.slug,
      [...new Set(node.prerequisites ?? [])].filter((p) => slugs.has(p) && p !== node.slug),
    ]),
  );
  const dependents = new Map<string, number>();
  for (const list of prereqs.values()) {
    for (const prereq of list) dependents.set(prereq, (dependents.get(prereq) ?? 0) + 1);
  }
  const longest = (step: (prereqs: ReadonlyArray<string>) => ReadonlyArray<string>) => {
    const memo = new Map<string, number>();
    const visit = (slug: string, open: Set<string>): number => {
      const known = memo.get(slug);
      if (known !== undefined) return known;
      if (open.has(slug)) return 0;
      open.add(slug);
      const below = step(prereqs.get(slug) ?? []).map((prev) => visit(prev, open));
      open.delete(slug);
      const length = 1 + Math.max(0, ...below);
      memo.set(slug, length);
      return length;
    };
    return Math.max(0, ...nodes.map((node) => visit(node.slug, new Set())));
  };
  return {
    nodeCount: slugs.size,
    depth: longest((list) => list),
    fanOuts: [...dependents.values()].filter((count) => count >= 2).length,
    merges: [...prereqs.values()].filter((list) => list.length >= 2).length,
    longestChain: longest((list) =>
      list.length === 1 && dependents.get(list[0] ?? "") === 1 ? list : [],
    ),
  };
}

export interface LearnDagNode {
  readonly slug: string;
  readonly parentSlug?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly isOverlaySplit?: boolean | undefined;
  readonly tier?: number | undefined;
}

export interface LearnRouteNode extends LearnDagNode {
  readonly status: LearnNodeStatus;
}

type LearnNodeLookup =
  | ReadonlyMap<
      string,
      {
        readonly role?: LearnNodeRole | undefined;
        readonly isOverlaySplit?: boolean | undefined;
      }
    >
  | ReadonlySet<string>;

const isAllowedPrerequisite = (
  nodeRole: LearnNodeRole,
  candidateSlug: string,
  validNodes: LearnNodeLookup,
): boolean => {
  if ("get" in validNodes) {
    const candidate = validNodes.get(candidateSlug);
    if (candidate === undefined) return false;
    return nodeRole === "side" || resolveLearnNodeRole(candidate) !== "side";
  }
  return validNodes.has(candidateSlug);
};

/**
 * Direct prerequisites for DAG edges, tiers, and routing. Non-`side` nodes ignore `side`
 * prerequisites and parents so optional side missions never block core or capstone progression.
 */
export function learnNodeDirectPrerequisites(
  node: Pick<LearnDagNode, "slug" | "parentSlug" | "prerequisites" | "role" | "isOverlaySplit">,
  validNodes: LearnNodeLookup,
): ReadonlyArray<string> {
  const nodeRole = resolveLearnNodeRole(node);
  const explicit: string[] = [];
  const seen = new Set<string>();
  for (const prereq of node.prerequisites ?? []) {
    if (prereq === node.slug || seen.has(prereq)) continue;
    if (!isAllowedPrerequisite(nodeRole, prereq, validNodes)) continue;
    seen.add(prereq);
    explicit.push(prereq);
  }
  if (explicit.length > 0) return explicit;
  if (
    node.parentSlug !== undefined &&
    node.parentSlug !== node.slug &&
    isAllowedPrerequisite(nodeRole, node.parentSlug, validNodes)
  ) {
    return [node.parentSlug];
  }
  return [];
}

const computeEffectiveTiers = (
  nodes: ReadonlyArray<LearnDagNode>,
  bySlug: ReadonlyMap<string, LearnDagNode>,
): ReadonlyMap<string, number> => {
  const tiers = new Map<string, number>();
  const visiting = new Set<string>();
  const resolveTier = (slug: string): number => {
    const cached = tiers.get(slug);
    if (cached !== undefined) return cached;
    const node = bySlug.get(slug);
    if (node === undefined) return 0;
    if (node.tier !== undefined) {
      tiers.set(slug, node.tier);
      return node.tier;
    }
    visiting.add(slug);
    const deps = learnNodeDirectPrerequisites(node, bySlug).filter(
      (prereq) => !visiting.has(prereq),
    );
    const tier = deps.length > 0 ? Math.max(...deps.map(resolveTier)) + 1 : 0;
    visiting.delete(slug);
    tiers.set(slug, tier);
    return tier;
  };
  for (const node of nodes) {
    resolveTier(node.slug);
  }
  return tiers;
};

export function collectLearnTransitivePrerequisites(
  nodes: ReadonlyArray<LearnDagNode>,
  targetSlug: string,
): ReadonlySet<string> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const start = bySlug.get(targetSlug);
  if (start === undefined) return new Set();
  const ancestors = new Set<string>();
  const stack = [...learnNodeDirectPrerequisites(start, bySlug)];
  while (stack.length > 0) {
    const slug = stack.pop();
    if (slug === undefined || slug === targetSlug || ancestors.has(slug)) continue;
    const node = bySlug.get(slug);
    if (node === undefined) continue;
    ancestors.add(slug);
    for (const prereq of learnNodeDirectPrerequisites(node, bySlug)) {
      if (prereq !== targetSlug && !ancestors.has(prereq)) {
        stack.push(prereq);
      }
    }
  }
  return ancestors;
}

export function resolveLearnRecommendedGoal(
  nodes: ReadonlyArray<LearnDagNode>,
  explicitGoal?: string | undefined,
): string | null {
  if (nodes.length === 0) return null;
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  if (explicitGoal !== undefined && bySlug.has(explicitGoal)) return explicitGoal;

  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node !== undefined && resolveLearnNodeRole(node) === "capstone") return node.slug;
  }

  const nonSideNodes = nodes.filter((node) => resolveLearnNodeRole(node) !== "side");
  if (nonSideNodes.length > 0) {
    const hasNonSideDependent = new Set<string>();
    for (const node of nonSideNodes) {
      for (const prereq of learnNodeDirectPrerequisites(node, bySlug)) {
        hasNonSideDependent.add(prereq);
      }
    }
    const sinks = nonSideNodes.filter((node) => !hasNonSideDependent.has(node.slug));
    if (sinks.length > 0) {
      const tiers = computeEffectiveTiers(nodes, bySlug);
      let best = sinks[0]!;
      let bestTier = tiers.get(best.slug) ?? 0;
      for (const sink of sinks) {
        const tier = tiers.get(sink.slug) ?? 0;
        if (tier >= bestTier) {
          best = sink;
          bestTier = tier;
        }
      }
      return best.slug;
    }
    return nonSideNodes.at(-1)?.slug ?? null;
  }

  return nodes.at(-1)?.slug ?? null;
}

export function buildLearnRouteSlugs(
  nodes: ReadonlyArray<LearnDagNode>,
  goalSlug: string,
): ReadonlyArray<string> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  if (!bySlug.has(goalSlug)) return [];

  const subSlugs = new Set(collectLearnTransitivePrerequisites(nodes, goalSlug));
  subSlugs.add(goalSlug);

  const indexBySlug = new Map(nodes.map((node, index) => [node.slug, index]));
  const tiers = computeEffectiveTiers(nodes, bySlug);
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const slug of subSlugs) {
    const node = bySlug.get(slug);
    if (node === undefined) continue;
    const deps = learnNodeDirectPrerequisites(node, bySlug).filter((dep) => subSlugs.has(dep));
    inDegree.set(slug, deps.length);
    for (const dep of deps) {
      const list = dependents.get(dep);
      if (list === undefined) {
        dependents.set(dep, [slug]);
      } else {
        list.push(slug);
      }
    }
  }

  const comparePriority = (a: string, b: string): number => {
    if (a === goalSlug && b !== goalSlug) return 1;
    if (b === goalSlug && a !== goalSlug) return -1;
    const tierDiff = (tiers.get(a) ?? 0) - (tiers.get(b) ?? 0);
    if (tierDiff !== 0) return tierDiff;
    const nodeA = bySlug.get(a);
    const nodeB = bySlug.get(b);
    const roleA = nodeA !== undefined && resolveLearnNodeRole(nodeA) === "side" ? 1 : 0;
    const roleB = nodeB !== undefined && resolveLearnNodeRole(nodeB) === "side" ? 1 : 0;
    if (roleA !== roleB) return roleA - roleB;
    return (indexBySlug.get(a) ?? 0) - (indexBySlug.get(b) ?? 0);
  };

  const remaining = new Set(subSlugs);
  const result: string[] = [];

  while (remaining.size > 0) {
    const ready = [...remaining].filter((slug) => (inDegree.get(slug) ?? 0) === 0);
    const next =
      ready.length > 0
        ? [...ready].sort(comparePriority)[0]!
        : [...remaining].sort(
            (a, b) => (inDegree.get(a) ?? 0) - (inDegree.get(b) ?? 0) || comparePriority(a, b),
          )[0]!;
    remaining.delete(next);
    result.push(next);
    for (const dep of dependents.get(next) ?? []) {
      if (remaining.has(dep)) {
        inDegree.set(dep, Math.max(0, (inDegree.get(dep) ?? 0) - 1));
      }
    }
  }

  return result;
}

const PASSED_STATUSES: ReadonlySet<LearnNodeStatus> = new Set(["owned", "assisted", "verified"]);

const READ_ONLY_KINDS: ReadonlySet<LearnAuthoredNodeKind> = new Set([
  "article",
  "hub",
  "lesson",
  "playbook",
]);

export interface LearnDoneNode {
  readonly role?: LearnNodeRole | undefined;
  readonly status: LearnNodeStatus;
  readonly hasCheck?: boolean | undefined;
  readonly readAt?: string | undefined;
  readonly testedOut?: boolean | undefined;
  /** Without one, the node is read as an article, as nodes from before kinds were sent were. */
  readonly kind?: LearnAuthoredNodeKind | undefined;
  readonly handsOn?: boolean | undefined;
}

/** Whether reading a node finishes it: only an article with no check and no hands-on work. */
export function learnNodeCompletesOnRead(node: Omit<LearnDoneNode, "status" | "readAt">): boolean {
  return (
    node.hasCheck !== true &&
    node.handsOn !== true &&
    (node.kind === undefined || READ_ONLY_KINDS.has(node.kind))
  );
}

/**
 * Done, for routes and Continue: a checked node once it passes at Silver or Gold, a tested-out
 * node, or an article once read. Practice is never done by reading it, check or not. Mastery
 * counts checks only.
 */
export function isLearnNodeDone(node: LearnDoneNode): boolean {
  return (
    PASSED_STATUSES.has(node.status) ||
    node.testedOut === true ||
    (node.readAt !== undefined && learnNodeCompletesOnRead(node))
  );
}

/** Only a `planned` node, with no lesson written yet, cannot be opened; `needs-repair` still reads. */
export const isLearnNodeOpenable = (node: {
  readonly readiness?: LearnNodeReadiness | undefined;
}) => node.readiness !== "planned";

export interface LearnContinueNode extends LearnRouteNode, LearnDoneNode {
  readonly readiness?: LearnNodeReadiness | undefined;
}

/**
 * The one next step everywhere: the first open node not done in the active route, else the
 * recommended one, then dependents of `from`, core, and side nodes. `from` and `skip` count as done.
 * After an early final project, only the checks it did not cover are next.
 */
export function learnContinueSlug(
  tree: {
    readonly nodes: ReadonlyArray<LearnContinueNode>;
    readonly recommendedGoal?: string | null | undefined;
    readonly courseCompletion?: LearnCourseCompletion | undefined;
  },
  options: {
    readonly routeGoal?: string | null | undefined;
    /** A learner's saved route, in its own order; it wins over `routeGoal`. */
    readonly routeSlugs?: ReadonlyArray<string> | undefined;
    readonly from?: string | null | undefined;
    readonly skip?: ReadonlyArray<string> | undefined;
  } = {},
): string | null {
  const { nodes } = tree;
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const isOpen = (node: LearnContinueNode) =>
    node.status !== "locked" &&
    isLearnNodeOpenable(node) &&
    node.slug !== options.from &&
    options.skip?.includes(node.slug) !== true &&
    !isLearnNodeDone(node);
  const firstOpen = (slugs: Iterable<string>) => {
    for (const slug of slugs) {
      const node = bySlug.get(slug);
      if (node !== undefined && isOpen(node)) return slug;
    }
    return null;
  };
  switch (tree.courseCompletion?.status) {
    case "capstone-passed-needs-remaining":
      return (
        tree.courseCompletion.missingCheckSlugs.find(
          (slug) =>
            bySlug.has(slug) && slug !== options.from && options.skip?.includes(slug) !== true,
        ) ?? null
      );
    case "completed-via-capstone":
      return null;
  }
  if (options.routeSlugs?.some((slug) => bySlug.has(slug))) return firstOpen(options.routeSlugs);
  if (options.routeGoal) {
    const route = buildLearnRouteSlugs(nodes, options.routeGoal);
    if (route.length > 0) return firstOpen(route);
  }
  const goal = resolveLearnRecommendedGoal(nodes, tree.recommendedGoal ?? undefined);
  const from = options.from;
  const dependents = from
    ? nodes.filter((node) => learnNodeDirectPrerequisites(node, bySlug).includes(from))
    : [];
  const isSide = (node: LearnDagNode) => resolveLearnNodeRole(node) === "side";
  return firstOpen([
    ...(goal === null ? [] : buildLearnRouteSlugs(nodes, goal)),
    ...dependents.filter((node) => !isSide(node)).map((node) => node.slug),
    ...dependents.filter(isSide).map((node) => node.slug),
    ...nodes.filter((node) => !isSide(node)).map((node) => node.slug),
    ...nodes.filter(isSide).map((node) => node.slug),
  ]);
}

/** Hands-on lessons that still need a pass of their own, without help, after an early `capstone`. */
export function learnCapstoneMissingChecks(
  nodes: ReadonlyArray<
    LearnDoneNode & {
      readonly slug: string;
      readonly isOverlaySplit?: boolean | undefined;
      readonly hasCheck: boolean;
      readonly cognitiveType?: LearnCognitiveType | undefined;
    }
  >,
  capstone: { readonly slug: string; readonly covers?: ReadonlyArray<string> | undefined },
): ReadonlyArray<string> {
  const { covers } = capstone;
  if (covers === undefined) return [];
  return nodes.flatMap((node) =>
    node.slug !== capstone.slug &&
    resolveLearnNodeRole(node) === "core" &&
    (node.cognitiveType === "procedure" || node.cognitiveType === "design") &&
    node.hasCheck &&
    !covers.includes(node.slug) &&
    node.status !== "owned"
      ? [node.slug]
      : [],
  );
}

export function deriveLearnCourseCompletion(
  nodes: ReadonlyArray<
    LearnDoneNode & { readonly slug: string; readonly isOverlaySplit?: boolean | undefined }
  >,
  challenge: LearnCapstoneChallenge | undefined,
  /** The checks still open after the early pass, from `learnCapstoneMissingChecks`. */
  missingCheckSlugs: ReadonlyArray<string>,
): LearnCourseCompletion {
  const passedEarly = challenge?.completedAt !== undefined;
  if (passedEarly && missingCheckSlugs.length > 0) {
    return { status: "capstone-passed-needs-remaining", missingCheckSlugs };
  }
  const required = nodes.filter((node) => resolveLearnNodeRole(node) !== "side");
  const allDone =
    required.length > 0 &&
    required.every((node) =>
      node.role === "capstone" ? node.status === "owned" : isLearnNodeDone(node),
    );
  return {
    status: passedEarly ? "completed-via-capstone" : allDone ? "completed" : "in-progress",
    missingCheckSlugs: [],
  };
}

/** The lessons an early final project pass made optional: open, and never shown as mastered. */
export function skippedLearnSlugs(tree: {
  readonly nodes: ReadonlyArray<
    LearnDoneNode & { readonly slug: string; readonly isOverlaySplit?: boolean | undefined }
  >;
  readonly courseCompletion?: LearnCourseCompletion | undefined;
}): ReadonlySet<string> {
  const { nodes, courseCompletion } = tree;
  if (
    courseCompletion?.status !== "completed-via-capstone" &&
    courseCompletion?.status !== "capstone-passed-needs-remaining"
  ) {
    return new Set();
  }
  return new Set(
    nodes.flatMap((node) =>
      resolveLearnNodeRole(node) !== "side" &&
      !isLearnNodeDone(node) &&
      !courseCompletion.missingCheckSlugs.includes(node.slug)
        ? [node.slug]
        : [],
    ),
  );
}

const UNLOCKING_STATUSES: ReadonlySet<LearnNodeStatus> = new Set([
  "owned",
  "assisted",
  "verified",
  "stub",
]);

/**
 * The direct prerequisites still holding `node` back, by the same rules `deriveLearnTreeStatuses`
 * locks with. Split children never lock, so nothing blocks them.
 */
export function unmetLearnPrerequisites<T extends LearnRouteNode>(
  node: T,
  bySlug: ReadonlyMap<string, T>,
): ReadonlyArray<T> {
  if (node.isOverlaySplit) return [];
  return learnNodeDirectPrerequisites(node, bySlug).flatMap((slug) => {
    const prereq = bySlug.get(slug);
    return prereq !== undefined && !UNLOCKING_STATUSES.has(prereq.status) ? [prereq] : [];
  });
}

/**
 * Every prerequisite still holding `target` back, however far up the DAG, in learning order: the
 * ones the learner can start now first, the direct blockers last.
 */
export function unmetLearnPrerequisiteChain<T extends LearnRouteNode>(
  nodes: ReadonlyArray<T>,
  target: T,
): ReadonlyArray<T> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const collected = new Map<string, T>();
  const stack = [target];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const prereq of unmetLearnPrerequisites(current, bySlug)) {
      if (prereq.slug === target.slug || collected.has(prereq.slug)) continue;
      collected.set(prereq.slug, prereq);
      stack.push(prereq);
    }
  }
  if (collected.size === 0) return [];
  const ordered = buildLearnRouteSlugs(nodes, target.slug).flatMap((slug) => {
    const node = collected.get(slug);
    return node === undefined ? [] : [node];
  });
  if (ordered.length === collected.size) return ordered;
  const orderedSlugs = new Set(ordered.map((node) => node.slug));
  return [...ordered, ...[...collected.values()].filter((node) => !orderedSlugs.has(node.slug))];
}

/**
 * Any pass of a prerequisite (explicit, else `parentSlug`) unlocks: Silver as much as Gold, so the
 * Twin Rep never blocks momentum. Side nodes never lock core ones, and split children never lock.
 * An early final project opens only itself until it is passed; then every lesson is open.
 */
export function deriveLearnTreeStatuses(
  nodes: ReadonlyArray<{
    readonly slug: string;
    readonly parentSlug?: string | undefined;
    readonly prerequisites?: ReadonlyArray<string> | undefined;
    readonly role?: LearnNodeRole | undefined;
    readonly isOverlaySplit: boolean;
    readonly hasCheck: boolean;
    readonly checkPassed: boolean;
    readonly assistedPass?: boolean | undefined;
    readonly hintLevel: LearnHintLevel;
    readonly twinRep?: Pick<LearnTwinRep, "status" | "assistedPassAt"> | undefined;
  }>,
  options: {
    readonly capstoneChallengeSlug?: string | undefined;
    readonly unlockAll?: boolean | undefined;
  } = {},
): ReadonlyMap<string, LearnNodeStatus> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const statuses = new Map<string, LearnNodeStatus>();
  const visiting = new Set<string>();
  const openedEarly = new Set<string>();
  const unlocks = (slug: string) => {
    const status = resolve(slug);
    return UNLOCKING_STATUSES.has(status) && !openedEarly.has(slug);
  };

  const resolve = (slug: string): LearnNodeStatus => {
    const cached = statuses.get(slug);
    if (cached !== undefined) return cached;
    const node = bySlug.get(slug);
    if (node === undefined) return "locked";
    visiting.add(slug);
    let locked = false;
    const nodeRole = resolveLearnNodeRole(node);
    if (!node.isOverlaySplit && options.unlockAll !== true) {
      const validPrereqs = (node.prerequisites ?? []).filter(
        (prereq) =>
          prereq !== slug &&
          !visiting.has(prereq) &&
          isAllowedPrerequisite(nodeRole, prereq, bySlug),
      );
      if (validPrereqs.length > 0) {
        locked = validPrereqs.some((prereq) => !unlocks(prereq));
      } else if (
        node.parentSlug !== undefined &&
        node.parentSlug !== slug &&
        !visiting.has(node.parentSlug) &&
        isAllowedPrerequisite(nodeRole, node.parentSlug, bySlug)
      ) {
        locked = !unlocks(node.parentSlug);
      }
    }
    visiting.delete(slug);
    if (locked && nodeRole === "capstone" && slug === options.capstoneChallengeSlug) {
      locked = false;
      openedEarly.add(slug);
    }
    const status = deriveLearnNodeStatus({ ...node, locked });
    statuses.set(slug, status);
    return status;
  };

  const ordered = new Map<string, LearnNodeStatus>();
  for (const node of nodes) {
    ordered.set(node.slug, resolve(node.slug));
  }
  return ordered;
}

/** The run hit its time limit, so it was not graded. Older saved timeouts were graded as failed. */
export const isLearnCheckTimedOut = (
  check: Pick<LearnCheckResult, "outcomeStatus" | "reasonCode"> | undefined,
): boolean => check?.outcomeStatus === "inconclusive" && check.reasonCode === "timeout";

/**
 * The twin rep after a check run, keeping its latest own-check result. A run passes when the node
 * check and any twin check pass. The first is Rep 1 (`assistedPassAt`); only a run begun after
 * Start Twin Rep is Rep 2, so re-checking the same work never owns the node.
 */
export function settleLearnTwinRep(
  twinRep: LearnTwinRep,
  run: {
    readonly nodeCheckPassed: boolean;
    readonly twinCheck?: LearnCheckResult | undefined;
    readonly ranAt: string;
    /** When the check began, if it ran unlocked; a run already in flight at Start is not Rep 2. */
    readonly checkStartedAt?: string | undefined;
  },
): LearnTwinRep {
  if (twinRep.status === "passed") return twinRep;
  const recorded = run.twinCheck === undefined ? twinRep : { ...twinRep, lastCheck: run.twinCheck };
  const passed =
    run.nodeCheckPassed && (twinRep.checkSpec === undefined || run.twinCheck?.passed === true);
  if (!passed) return recorded;
  if (twinRep.assistedPassAt === undefined) return { ...recorded, assistedPassAt: run.ranAt };
  const startedAt = twinRep.startedAt;
  if (startedAt !== undefined && isLaterIso(run.checkStartedAt ?? run.ranAt, startedAt)) {
    return { ...recorded, status: "passed" };
  }
  return recorded;
}

const isLaterIso = (candidate: string, reference: string) =>
  Date.parse(candidate) > Date.parse(reference);

const HINT_KINDS = ["nudge", "concept", "fragment", "reveal"] as const;

/** Four rungs, from the node's own hints where it has them. */
export function buildLearnHintLadder(source: {
  readonly hints: ReadonlyArray<string>;
  readonly sheet: string;
  readonly cue: string;
}): ReadonlyArray<LearnHintStep> {
  const fallback = [
    source.cue ? `Re-read the cue: ${source.cue}` : "Re-read the material's first paragraph.",
    source.sheet || "Restate the key rule of this node in your own words.",
    "Write the smallest case that fails, then change one line at a time until the check passes.",
    "Ask your agent for a worked solution, then close it and redo the exercise from memory.",
  ];
  return HINT_KINDS.map((kind, index) => ({
    level: (index + 1) as LearnHintStep["level"],
    kind,
    text: source.hints[index] ?? fallback[index] ?? "",
    marksAssisted: index + 1 >= ASSISTED_HINT_LEVEL,
  }));
}

export const nextLearnHintLevel = (level: LearnHintLevel): LearnHintLevel =>
  level >= 4 ? 4 : ((level + 1) as LearnHintLevel);

const FAILURE_TIERS: ReadonlyArray<LearnFailureEscalation["tier"]> = [
  "none",
  "hint",
  "explain",
  "step-back",
];

/** The help that this many real failures in a row call for. */
export const learnFailureTier = (failures: number): LearnFailureEscalation["tier"] =>
  failures >= 7 ? "step-back" : failures >= 5 ? "explain" : failures >= 3 ? "hint" : "none";

/** Closing an offer hides it until the failures reach the next tier. */
export const isLearnFailureHelpOffered = ({
  tier,
  dismissedAtStreak = 0,
}: Pick<LearnFailureEscalation, "tier" | "dismissedAtStreak">) =>
  FAILURE_TIERS.indexOf(tier) > FAILURE_TIERS.indexOf(learnFailureTier(dismissedAtStreak));

export const learnHintCreatesTwinRep = (level: LearnHintLevel) => level >= ASSISTED_HINT_LEVEL;
