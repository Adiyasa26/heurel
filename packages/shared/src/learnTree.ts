import {
  LEARN_SLUG_PATTERN,
  type LearnCheckResult,
  LearnCheckSpec,
  type LearnHintLevel,
  type LearnHintStep,
  LearnNodeRole,
  type LearnNodeStatus,
  type LearnPatchRecord,
  type LearnSelectionAnchor,
  type LearnStepItem,
  type LearnTwinRep,
  LearnVerifierKind,
} from "@t3tools/contracts/learn";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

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
  readonly title: string;
  readonly parentSlug?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
}

export interface ParsedLearnTree {
  readonly courseId?: string | undefined;
  readonly title?: string | undefined;
  readonly goal?: string | undefined;
  readonly recommendedGoal?: string | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly entries: ReadonlyArray<LearnTreeEntry>;
}

const FRONTMATTER =
  /^﻿?---[ \t]*(?:\r\n|\r|\n)(?:([\s\S]*?)(?:\r\n|\r|\n))??(?:---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/;

function splitLearnFrontmatter(markdown: string): {
  readonly data: Record<string, unknown>;
  readonly body: string;
} {
  const match = FRONTMATTER.exec(markdown);
  if (match === null) return { data: {}, body: markdown.replace(/^﻿/, "") };
  const body = markdown.slice(match[0].length).replace(/^(?:\r\n|\r|\n)+/, "");
  try {
    const parsed: unknown = parseYaml(match[1] ?? "");
    return {
      data:
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {},
      body,
    };
  } catch {
    return { data: {}, body };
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
  const verifierKind = readVerifierKind(data.verifierKind);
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
    ...(verifierKind === undefined ? {} : { verifierKind }),
    entries,
  };
}

/** `{ id?, title?, goal?, recommendedGoal?, targetApp?, verifierKind?, nodes: [{ slug, title?, prerequisites?, role?, tier?, targetApp?, verifierKind?, children? }] }`; null when it is not that shape. */
export function parseLearnTreeJson(value: unknown): ParsedLearnTree | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.nodes)) return null;
  const entries: LearnTreeEntry[] = [];
  const seen = new Set<string>();
  const visit = (nodes: ReadonlyArray<unknown>, parentSlug: string | undefined) => {
    for (const node of nodes) {
      if (typeof node !== "object" || node === null) continue;
      const item = node as Record<string, unknown>;
      const slug = typeof item.slug === "string" ? item.slug : "";
      if (!isLearnSlug(slug) || seen.has(slug)) continue;
      seen.add(slug);
      const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : slug;
      const prerequisites = readPrerequisites(item.prerequisites, slug);
      const role = readNodeRole(item.role);
      const tier = readNonNegativeInt(item.tier);
      const targetApp = readString(item.targetApp);
      const verifierKind = readVerifierKind(item.verifierKind);
      entries.push({
        slug,
        title,
        ...(parentSlug === undefined ? {} : { parentSlug }),
        ...(prerequisites === undefined ? {} : { prerequisites }),
        ...(role === undefined ? {} : { role }),
        ...(tier === undefined ? {} : { tier }),
        ...(targetApp === undefined ? {} : { targetApp }),
        ...(verifierKind === undefined ? {} : { verifierKind }),
      });
      if (Array.isArray(item.children)) visit(item.children, slug);
    }
  };
  visit(record.nodes, undefined);
  const goal = readString(record.goal);
  const recommendedGoal = readSlug(record.recommendedGoal);
  const targetApp = readString(record.targetApp);
  const verifierKind = readVerifierKind(record.verifierKind);
  return {
    courseId: typeof record.id === "string" ? record.id : undefined,
    title: typeof record.title === "string" ? record.title : undefined,
    ...(goal === undefined ? {} : { goal }),
    ...(recommendedGoal === undefined ? {} : { recommendedGoal }),
    ...(targetApp === undefined ? {} : { targetApp }),
    ...(verifierKind === undefined ? {} : { verifierKind }),
    entries,
  };
}

export interface LearnNodeSource {
  readonly title?: string | undefined;
  readonly material: string;
  readonly sheet: string;
  readonly cue: string;
  readonly hints: ReadonlyArray<string>;
  readonly checkSpec?: LearnCheckSpec | undefined;
  readonly twinRep?:
    | {
        readonly prompt: string;
        readonly conceptTag?: string | undefined;
        readonly checkSpec?: LearnCheckSpec | undefined;
      }
    | undefined;
  /** Workspace-relative path of the file the learner edits for this node. */
  readonly exercise?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly steps?: ReadonlyArray<LearnStepItem> | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
}

const decodeCheckSpec = Schema.decodeUnknownOption(LearnCheckSpec);
const decodeNodeRole = Schema.decodeUnknownOption(LearnNodeRole);
const decodeVerifierKind = Schema.decodeUnknownOption(LearnVerifierKind);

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

const readSteps = (value: unknown): ReadonlyArray<LearnStepItem> | undefined => {
  if (!Array.isArray(value)) return undefined;
  const steps: LearnStepItem[] = [];
  const usedIds = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    if (typeof raw === "string") {
      const title = raw.trim().slice(0, 200);
      if (!title) continue;
      const id = `step-${index + 1}`;
      usedIds.add(id);
      steps.push({ id, title, done: false });
      continue;
    }
    if (typeof raw === "object" && raw !== null) {
      const item = raw as { id?: unknown; title?: unknown; detail?: unknown; done?: unknown };
      const title = readString(item.title)?.slice(0, 200);
      if (title === undefined) continue;
      const preferredId = readString(item.id) ?? `step-${index + 1}`;
      const id = usedIds.has(preferredId) ? `${preferredId}-${index + 1}` : preferredId;
      usedIds.add(id);
      const detail = readString(item.detail)?.slice(0, 2_000);
      steps.push({
        id,
        title,
        ...(detail === undefined ? {} : { detail }),
        done: item.done === true,
      });
    }
  }
  return steps.length > 0 ? steps : undefined;
};

/**
 * Parses node markdown and optional frontmatter; sibling `sheet.md` / `cue.md` files override
 * frontmatter, and any missing zoom layers are derived from the material body.
 */
export function parseLearnNodeMarkdown(
  markdown: string,
  siblings: { readonly sheet?: string | undefined; readonly cue?: string | undefined } = {},
): LearnNodeSource {
  const { data, body } = splitLearnFrontmatter(markdown);
  const title = readString(data.title) ?? firstHeading(body);
  const twin = data.twinRep;
  const twinRep =
    typeof twin === "string"
      ? readString(twin) === undefined
        ? undefined
        : { prompt: twin.trim() }
      : typeof twin === "object" &&
          twin !== null &&
          readString((twin as { prompt?: unknown }).prompt)
        ? {
            prompt: readString((twin as { prompt?: unknown }).prompt) ?? "",
            conceptTag: readString((twin as { conceptTag?: unknown }).conceptTag),
            checkSpec: readCheckSpec((twin as { check?: unknown }).check),
          }
        : undefined;
  const prerequisites = readPrerequisites(data.prerequisites);
  const role = readNodeRole(data.role);
  const tier = readNonNegativeInt(data.tier);
  const steps = readSteps(data.steps);
  const targetApp = readString(data.targetApp);
  const verifierKind = readVerifierKind(data.verifierKind);
  return {
    title,
    material: body,
    sheet: readString(siblings.sheet) ?? readString(data.sheet) ?? deriveLearnSheet(body),
    cue: readString(siblings.cue) ?? readString(data.cue) ?? deriveLearnCue(body, title),
    hints: Array.isArray(data.hints)
      ? data.hints.flatMap((hint) => (typeof hint === "string" && hint.trim() ? [hint.trim()] : []))
      : [],
    checkSpec: readCheckSpec(data.check),
    twinRep,
    exercise: readString(data.exercise),
    ...(prerequisites === undefined ? {} : { prerequisites }),
    ...(role === undefined ? {} : { role }),
    ...(tier === undefined ? {} : { tier }),
    ...(steps === undefined ? {} : { steps }),
    ...(targetApp === undefined ? {} : { targetApp }),
    ...(verifierKind === undefined ? {} : { verifierKind }),
  };
}

const firstHeading = (body: string) => {
  const match = /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(body);
  return match === null ? undefined : stripInlineMarkdown(match[1] ?? "");
};

function stripInlineMarkdown(text: string): string {
  return text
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
  return capWords(blocks.map(stripInlineMarkdown).join(" "), SHEET_WORD_LIMIT);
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

const paragraphStart = (material: string, index: number) => {
  const at = material.lastIndexOf("\n\n", Math.max(0, index - 1));
  return at === -1 ? 0 : at + 2;
};

const paragraphEnd = (material: string, index: number) => {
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

const ASSISTED_HINT_LEVEL = 3;

/**
 * Hints alone never change a status: a check that passes after the fragment rung, with the twin
 * rep still open, is `assisted` (rep 1 of 2), and only the twin rep makes it `owned`.
 */
export function deriveLearnNodeStatus(input: {
  readonly hasCheck: boolean;
  readonly checkPassed: boolean;
  readonly hintLevel: LearnHintLevel;
  readonly twinRep?: Pick<LearnTwinRep, "status"> | undefined;
  readonly locked: boolean;
}): LearnNodeStatus {
  if (input.locked) return "locked";
  if (!input.hasCheck) return "stub";
  if (input.hintLevel >= ASSISTED_HINT_LEVEL && input.twinRep?.status !== "passed") {
    return input.checkPassed ? "assisted" : "active";
  }
  return input.checkPassed ? "owned" : "active";
}

export function resolveLearnNodeRole(node: {
  readonly role?: LearnNodeRole | undefined;
  readonly isOverlaySplit?: boolean | undefined;
}): LearnNodeRole {
  return node.role ?? (node.isOverlaySplit ? "side" : "core");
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

export function nextLearnSlug(
  nodes: ReadonlyArray<LearnRouteNode>,
  options: {
    readonly routeGoal?: string | null | undefined;
    readonly completedSlug?: string | null | undefined;
    readonly recommendedGoal?: string | null | undefined;
  } = {},
): string | null {
  if (nodes.length === 0) return null;
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const routeGoal = options.routeGoal ?? undefined;
  const completedSlug = options.completedSlug ?? undefined;
  const recommendedGoal = resolveLearnRecommendedGoal(nodes, options.recommendedGoal ?? undefined);

  const routeSlugs = routeGoal === undefined ? [] : buildLearnRouteSlugs(nodes, routeGoal);
  const recommendedSlugs =
    recommendedGoal === null ? [] : buildLearnRouteSlugs(nodes, recommendedGoal);
  const directDependents =
    completedSlug === undefined
      ? []
      : nodes.filter((node) => learnNodeDirectPrerequisites(node, bySlug).includes(completedSlug));
  const nonSideDependents = directDependents.filter(
    (node) => resolveLearnNodeRole(node) !== "side",
  );
  const sideDependents = directDependents.filter((node) => resolveLearnNodeRole(node) === "side");
  const nonSideNodes = nodes.filter((node) => resolveLearnNodeRole(node) !== "side");
  const sideNodes = nodes.filter((node) => resolveLearnNodeRole(node) === "side");

  const pick = (predicate: (node: LearnRouteNode) => boolean): string | null => {
    for (const slug of routeSlugs) {
      const node = bySlug.get(slug);
      if (node !== undefined && predicate(node)) return slug;
    }
    for (const slug of recommendedSlugs) {
      const node = bySlug.get(slug);
      if (node !== undefined && predicate(node)) return slug;
    }
    for (const node of nonSideDependents) {
      if (predicate(node)) return node.slug;
    }
    for (const node of sideDependents) {
      if (predicate(node)) return node.slug;
    }
    for (const node of nonSideNodes) {
      if (predicate(node)) return node.slug;
    }
    for (const node of sideNodes) {
      if (predicate(node)) return node.slug;
    }
    return null;
  };

  return (
    pick((node) => node.status !== "owned" && node.status !== "locked" && node.status !== "stub") ??
    pick((node) => node.status === "stub")
  );
}

const UNLOCKING_STATUSES: ReadonlySet<LearnNodeStatus> = new Set([
  "owned",
  "assisted",
  "verified",
  "stub",
]);

const EXPLICIT_PREREQ_UNLOCKING_STATUSES: ReadonlySet<LearnNodeStatus> = new Set(["owned", "stub"]);

/**
 * The direct prerequisites still holding `node` back, by the same rules `deriveLearnTreeStatuses`
 * locks with. Split children never lock, so nothing blocks them.
 */
export function unmetLearnPrerequisites<T extends LearnRouteNode>(
  node: T,
  bySlug: ReadonlyMap<string, T>,
): ReadonlyArray<T> {
  if (node.isOverlaySplit) return [];
  const direct = learnNodeDirectPrerequisites(node, bySlug);
  const explicit = direct.some((slug) => node.prerequisites?.includes(slug) === true);
  const unlocking = explicit ? EXPLICIT_PREREQ_UNLOCKING_STATUSES : UNLOCKING_STATUSES;
  return direct.flatMap((slug) => {
    const prereq = bySlug.get(slug);
    return prereq !== undefined && !unlocking.has(prereq.status) ? [prereq] : [];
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
 * Statuses for a tree or DAG. Explicit `prerequisites` unlock once each is `owned` or a reading-only
 * `stub` (keeping Twin-Rep `assisted` nodes gated); otherwise `parentSlug` unlocks on any passing or
 * `stub` status. Non-`side` nodes ignore `side` prerequisites/parents, and split children never lock.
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
    readonly hintLevel: LearnHintLevel;
    readonly twinRep?: Pick<LearnTwinRep, "status"> | undefined;
  }>,
): ReadonlyMap<string, LearnNodeStatus> {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const statuses = new Map<string, LearnNodeStatus>();
  const visiting = new Set<string>();

  const resolve = (slug: string): LearnNodeStatus => {
    const cached = statuses.get(slug);
    if (cached !== undefined) return cached;
    const node = bySlug.get(slug);
    if (node === undefined) return "locked";
    visiting.add(slug);
    let locked = false;
    if (!node.isOverlaySplit) {
      const nodeRole = resolveLearnNodeRole(node);
      const validPrereqs = (node.prerequisites ?? []).filter(
        (prereq) =>
          prereq !== slug &&
          !visiting.has(prereq) &&
          isAllowedPrerequisite(nodeRole, prereq, bySlug),
      );
      if (validPrereqs.length > 0) {
        locked = validPrereqs.some(
          (prereq) => !EXPLICIT_PREREQ_UNLOCKING_STATUSES.has(resolve(prereq)),
        );
      } else if (
        node.parentSlug !== undefined &&
        node.parentSlug !== slug &&
        !visiting.has(node.parentSlug) &&
        isAllowedPrerequisite(nodeRole, node.parentSlug, bySlug)
      ) {
        locked = !UNLOCKING_STATUSES.has(resolve(node.parentSlug));
      }
    }
    visiting.delete(slug);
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

/**
 * The twin rep after a check run, keeping its latest own-check result whether or not it passed.
 * With its own check it passes only when that check and the node check pass together; without
 * one, the next passing node check after it was issued redoes the exercise and passes it. Never
 * reopens once passed.
 */
export function settleLearnTwinRep(
  twinRep: LearnTwinRep,
  run: {
    readonly nodeCheckPassed: boolean;
    readonly twinCheck?: LearnCheckResult | undefined;
  },
): LearnTwinRep {
  if (twinRep.status === "passed") return twinRep;
  const recorded = run.twinCheck === undefined ? twinRep : { ...twinRep, lastCheck: run.twinCheck };
  const passed =
    run.nodeCheckPassed && (twinRep.checkSpec === undefined || run.twinCheck?.passed === true);
  return passed ? { ...recorded, status: "passed" } : recorded;
}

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

export const learnHintCreatesTwinRep = (level: LearnHintLevel) => level >= ASSISTED_HINT_LEVEL;
