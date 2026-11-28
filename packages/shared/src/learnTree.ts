import {
  LEARN_SLUG_PATTERN,
  LearnCheckSpec,
  type LearnHintLevel,
  type LearnHintStep,
  type LearnNodeStatus,
  type LearnPatchRecord,
  type LearnSelectionAnchor,
  type LearnTwinRep,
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
}

export interface ParsedLearnTree {
  readonly courseId?: string | undefined;
  readonly title?: string | undefined;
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
  const { body } = splitLearnFrontmatter(markdown);
  const entries: LearnTreeEntry[] = [];
  const seen = new Set<string>();
  const stack: Array<{ readonly key: number; readonly slug: string }> = [];
  let title: string | undefined;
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
  return { title, entries };
}

/** `{ id?, title?, nodes: [{ slug, title?, children? }] }`; null when it is not that shape. */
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
      entries.push(parentSlug === undefined ? { slug, title } : { slug, title, parentSlug });
      if (Array.isArray(item.children)) visit(item.children, slug);
    }
  };
  visit(record.nodes, undefined);
  return {
    courseId: typeof record.id === "string" ? record.id : undefined,
    title: typeof record.title === "string" ? record.title : undefined,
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
}

const decodeCheckSpec = Schema.decodeUnknownOption(LearnCheckSpec);

const readCheckSpec = (value: unknown): LearnCheckSpec | undefined =>
  typeof value === "string"
    ? Option.getOrUndefined(decodeCheckSpec({ command: value }))
    : Option.getOrUndefined(decodeCheckSpec(value));

const readString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

/**
 * Node markdown with optional frontmatter: `title`, `sheet`, `cue`, `hints` (four rungs),
 * `check` (a command or a check spec), `twinRep` (a prompt or `{ prompt, conceptTag, check }`),
 * and `exercise`. Sibling `sheet.md` / `cue.md` files win over frontmatter, and anything still
 * missing is derived from the material.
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
 * `assisted` once help reaches the fragment rung and the twin rep is still open; a passing check
 * there is `verified`, and only the twin rep makes it `owned`.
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
    return input.checkPassed ? "verified" : "assisted";
  }
  return input.checkPassed ? "owned" : "active";
}

const UNLOCKING_STATUSES: ReadonlySet<LearnNodeStatus> = new Set(["owned", "verified", "stub"]);

/**
 * Statuses for a whole tree in tree order (parents first). An upstream child stays locked until
 * its parent's check passes; split children explain their parent and are never locked.
 */
export function deriveLearnTreeStatuses(
  nodes: ReadonlyArray<{
    readonly slug: string;
    readonly parentSlug?: string | undefined;
    readonly isOverlaySplit: boolean;
    readonly hasCheck: boolean;
    readonly checkPassed: boolean;
    readonly hintLevel: LearnHintLevel;
    readonly twinRep?: Pick<LearnTwinRep, "status"> | undefined;
  }>,
): ReadonlyMap<string, LearnNodeStatus> {
  const statuses = new Map<string, LearnNodeStatus>();
  for (const node of nodes) {
    const parent = node.parentSlug === undefined ? undefined : statuses.get(node.parentSlug);
    const locked = !node.isOverlaySplit && parent !== undefined && !UNLOCKING_STATUSES.has(parent);
    statuses.set(node.slug, deriveLearnNodeStatus({ ...node, locked }));
  }
  return statuses;
}

/**
 * The twin rep after a check run. With its own check it passes only on that check; without one,
 * the next passing node check after it was issued redoes the exercise and passes it. Never
 * reopens once passed.
 */
export function settleLearnTwinRep(
  twinRep: LearnTwinRep,
  run: { readonly nodeCheckPassed: boolean; readonly twinCheckPassed?: boolean | undefined },
): LearnTwinRep {
  if (twinRep.status === "passed") return twinRep;
  const passed =
    twinRep.checkSpec === undefined ? run.nodeCheckPassed : run.twinCheckPassed === true;
  return passed ? { ...twinRep, status: "passed" } : twinRep;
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
