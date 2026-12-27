import type { LearnGlossaryEntry } from "@heurel/contracts/learn";

import { splitLearnFrontmatter } from "./learnTree.ts";

/** What a ```` ```stage <kind> ```` fence shows in the sticky stage pane. */
const LEARN_STAGE_KINDS = ["code", "formula", "mermaid", "image", "html-interactive"] as const;
export type LearnStageKind = (typeof LEARN_STAGE_KINDS)[number];

/** Part of a stage a `focus` or `reveal` modifier names: 1-based inclusive lines, or a symbol. */
export type LearnStageSelector =
  | { readonly kind: "lines"; readonly start: number; readonly end: number }
  /** Code lines containing the identifier, or a formula's `\htmlClass{name}{…}` group. */
  | { readonly kind: "symbol"; readonly name: string };

/** The stage a beat shows, with the modifiers in effect at that beat. */
export interface LearnBeatStage {
  /** Index of the fence that declared the stage's content; modifier-only fences keep it. */
  readonly id: number;
  readonly kind: LearnStageKind;
  /** The code fence language after the kind, as in ```` ```stage code ts ````. */
  readonly lang?: string | undefined;
  /** The fence body, without its trailing newline. */
  readonly source: string;
  /** Highlighted parts; empty highlights nothing. */
  readonly focus: ReadonlyArray<LearnStageSelector>;
  /** Fades everything outside `focus`. */
  readonly dim: boolean;
  /** Shows only these parts so far; empty shows everything. */
  readonly reveal: ReadonlyArray<LearnStageSelector>;
}

/**
 * Narration-ready pieces of a beat's prose, kept apart so a future text-to-speech pass can voice
 * math and code deliberately instead of reading raw TeX or backticks.
 */
export type LearnBeatToken =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "term"; readonly term: string; readonly label: string }
  | { readonly kind: "math"; readonly tex: string }
  | { readonly kind: "code"; readonly text: string }
  /** A paragraph or block break. */
  | { readonly kind: "pause" };

/** One step of a beat lesson: prose on the left, the stage it leaves on the right. */
export interface LearnBeat {
  readonly index: number;
  readonly sectionIndex: number;
  /** The beat's prose markdown, without its stage fence; `[[term]]` references stay in place. */
  readonly markdown: string;
  readonly tokens: ReadonlyArray<LearnBeatToken>;
  /** The latest stage at this beat, retained from earlier beats until another replaces it. */
  readonly stage: LearnBeatStage | null;
}

/** Consecutive beats under one heading; a beat opening with a `#`–`###` heading starts one. */
export interface LearnBeatSection {
  readonly index: number;
  readonly title?: string | undefined;
  readonly firstBeat: number;
  readonly lastBeat: number;
}

/** A parsed `format: beats` lesson. */
export interface LearnBeatLesson {
  readonly beats: ReadonlyArray<LearnBeat>;
  readonly sections: ReadonlyArray<LearnBeatSection>;
}

/** An inline `[[term]]` or `[[term|label]]` glossary reference. */
export interface LearnGlossaryRef {
  readonly term: string;
  /** The text shown in place; the term itself unless a `|label` is given. */
  readonly label: string;
}

const STAGE_KIND_SET: ReadonlySet<string> = new Set(LEARN_STAGE_KINDS);
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const BEAT_SEPARATOR = /^ {0,3}\+{3}[ \t]*$/;
const STAGE_INFO = /^[ \t]*stage(?=[ \t]|$)(.*)$/;
const INFO_TOKEN = /([A-Za-z][\w-]*)(?:=("[^"]*"|'[^']*'|[^\s"']+))?/g;
const SECTION_HEADING = /^ {0,3}#{1,3}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const LINE_SELECTOR = /^L?(\d{1,5})(?:-L?(\d{1,5}))?$/i;
const SYMBOL_SELECTOR = /^(?:sym:)?([A-Za-z_$][\w$.-]{0,79})$/;
// A table escapes the bar, and `[[1]](url)` is a link whose text is `[1]`.
const GLOSSARY_REF = /\[\[([^[\]|\n]{1,200}?)(?:\\?\|([^[\]\n]{1,200}))?\]\](?!\()/g;
const MAX_SELECTORS = 32;

const closesFence = (line: string, fence: string) => {
  const trimmed = line.trim();
  return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence[0]);
};

/** Parses a `focus` or `reveal` value: `L3-L5`, `L8`, `3-5`, or an identifier, comma separated. */
export function parseLearnStageSelectors(value: string): ReadonlyArray<LearnStageSelector> {
  const selectors: LearnStageSelector[] = [];
  for (const part of value.split(/[\s,]+/)) {
    if (part === "" || selectors.length >= MAX_SELECTORS) continue;
    const lines = LINE_SELECTOR.exec(part);
    if (lines !== null) {
      const a = Number(lines[1]);
      const b = lines[2] === undefined ? a : Number(lines[2]);
      if (a < 1 || b < 1) continue;
      selectors.push({ kind: "lines", start: Math.min(a, b), end: Math.max(a, b) });
      continue;
    }
    const symbol = SYMBOL_SELECTOR.exec(part);
    if (symbol?.[1] !== undefined) selectors.push({ kind: "symbol", name: symbol[1] });
  }
  return selectors;
}

interface StageFence {
  readonly kind: LearnStageKind | undefined;
  readonly lang: string | undefined;
  readonly body: string;
  readonly focus: ReadonlyArray<LearnStageSelector>;
  readonly dim: boolean;
  readonly reveal: ReadonlyArray<LearnStageSelector>;
}

const unquote = (value: string) =>
  (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))
    ? value.slice(1, -1)
    : value;

function readStageInfo(info: string, body: string): StageFence {
  let kind: LearnStageKind | undefined;
  let lang: string | undefined;
  let dim = false;
  let focus: ReadonlyArray<LearnStageSelector> = [];
  let reveal: ReadonlyArray<LearnStageSelector> = [];
  for (const match of info.matchAll(INFO_TOKEN)) {
    const name = match[1] ?? "";
    const value = match[2];
    if (value !== undefined) {
      if (name === "focus") focus = parseLearnStageSelectors(unquote(value));
      else if (name === "reveal") reveal = parseLearnStageSelectors(unquote(value));
      continue;
    }
    if (name === "dim") dim = true;
    else if (kind === undefined && STAGE_KIND_SET.has(name)) kind = name as LearnStageKind;
    else if (kind === "code" && lang === undefined) lang = name;
  }
  return { kind, lang, body, focus, dim, reveal };
}

/** Splits beat text into prose lines and its first stage fence; later stage fences are dropped. */
function splitBeatChunk(lines: ReadonlyArray<string>): {
  readonly prose: string;
  readonly stage: StageFence | undefined;
} {
  const prose: string[] = [];
  let stage: StageFence | undefined;
  let fence: string | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (fence !== undefined) {
      prose.push(line);
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open === null) {
      prose.push(line);
      continue;
    }
    const marker = open[1] ?? "```";
    const info = STAGE_INFO.exec(open[2] ?? "");
    if (info === null) {
      prose.push(line);
      fence = marker;
      continue;
    }
    const body: string[] = [];
    index += 1;
    while (index < lines.length && !closesFence(lines[index] ?? "", marker)) {
      body.push(lines[index] ?? "");
      index += 1;
    }
    stage ??= readStageInfo(info[1] ?? "", body.join("\n").replace(/\n+$/, ""));
  }
  return { prose: prose.join("\n").trim(), stage };
}

/** Applies `replace` to every `[[term]]` reference outside code spans and fenced blocks. */
export function mapLearnGlossaryRefs(
  markdown: string,
  replace: (ref: LearnGlossaryRef, written: string) => string,
): string {
  const output: string[] = [];
  let fence: string | undefined;
  for (const line of markdown.split("\n")) {
    if (fence !== undefined) {
      output.push(line);
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open !== null) {
      fence = open[1];
      output.push(line);
      continue;
    }
    // Odd pieces between backtick runs are inline code and stay literal.
    output.push(
      line
        .split(/(`+[^`]*`+)/)
        .map((piece, index) =>
          index % 2 === 1
            ? piece
            : piece.replace(GLOSSARY_REF, (written, term: string, label: string | undefined) => {
                const trimmedTerm = term.trim();
                return replace({ term: trimmedTerm, label: label?.trim() || trimmedTerm }, written);
              }),
        )
        .join(""),
    );
  }
  return output.join("\n");
}

/** The text with each reference as its label, for where no definition can open. */
export const stripLearnGlossaryRefs = (markdown: string): string =>
  mapLearnGlossaryRefs(markdown, (ref) => ref.label);

/** Every distinct term a lesson references, normalized, in first-use order. */
export function collectLearnGlossaryTerms(markdown: string): ReadonlyArray<string> {
  const terms = new Set<string>();
  mapLearnGlossaryRefs(markdown, (ref) => {
    terms.add(normalizeLearnGlossaryTerm(ref.term));
    return "";
  });
  return [...terms];
}

/** Case- and whitespace-insensitive key a glossary term matches on. */
export function normalizeLearnGlossaryTerm(term: string): string {
  return term.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The entry for `term`, falling back to its singular so `[[closures]]` finds `Closure`. */
export function resolveLearnGlossaryTerm(
  glossary: ReadonlyArray<LearnGlossaryEntry>,
  term: string,
): LearnGlossaryEntry | undefined {
  const key = normalizeLearnGlossaryTerm(term);
  const singulars = [key.replace(/ies$/, "y"), key.replace(/es$/, ""), key.replace(/s$/, "")];
  const byKey = new Map(glossary.map((entry) => [normalizeLearnGlossaryTerm(entry.term), entry]));
  return byKey.get(key) ?? singulars.map((candidate) => byKey.get(candidate)).find(Boolean);
}

const GLOSSARY_HEADING = /^ {0,3}#{2,3}[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const GLOSSARY_BULLET =
  /^ {0,3}[-*+][ \t]+(?:\*\*(.+?)\*\*|__(.+?)__|([^:—–]+?))[ \t]*(?::|—|–| - )[ \t]*(.+)$/;
const GLOSSARY_LIMITS = { termChars: 200, definitionChars: 2_000 } as const;

/**
 * Parses `course/glossary.md`: `## Term` sections whose body is the definition, or
 * `- **Term**: definition` bullets. The first definition of a term wins.
 */
export function parseLearnGlossary(markdown: string): ReadonlyArray<LearnGlossaryEntry> {
  const entries: LearnGlossaryEntry[] = [];
  const seen = new Set<string>();
  const add = (term: string, definition: string) => {
    const cleanTerm = term.trim().slice(0, GLOSSARY_LIMITS.termChars);
    const cleanDefinition = definition.trim().slice(0, GLOSSARY_LIMITS.definitionChars);
    const key = normalizeLearnGlossaryTerm(cleanTerm);
    if (key === "" || cleanDefinition === "" || seen.has(key)) return;
    seen.add(key);
    entries.push({ term: cleanTerm, definition: cleanDefinition });
  };
  let heading: { term: string; body: string[] } | undefined;
  const flush = () => {
    if (heading !== undefined) add(heading.term, heading.body.join("\n"));
    heading = undefined;
  };
  for (const line of splitLearnFrontmatter(markdown).body.split(/\r?\n/)) {
    const headingMatch = GLOSSARY_HEADING.exec(line);
    if (headingMatch !== null) {
      flush();
      heading = { term: headingMatch[1] ?? "", body: [] };
      continue;
    }
    if (heading !== undefined) {
      heading.body.push(line);
      continue;
    }
    const bullet = GLOSSARY_BULLET.exec(line);
    if (bullet !== null) add(bullet[1] ?? bullet[2] ?? bullet[3] ?? "", bullet[4] ?? "");
  }
  flush();
  return entries;
}

const INLINE_PIECE =
  /(`+)([^`]*?)\1|\$([^$\n]+?)\$|\[\[([^[\]|\n]{1,200})(?:\|([^[\]\n]{1,200}))?\]\]/g;

const plainText = (markdown: string) =>
  markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^ {0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^\n]*?\S)\1/g, "$2");

function pushText(tokens: LearnBeatToken[], text: string) {
  const collapsed = text.replace(/\s+/g, " ");
  if (collapsed.trim() === "") return;
  const last = tokens.at(-1);
  if (last?.kind === "text")
    tokens[tokens.length - 1] = { kind: "text", text: last.text + collapsed };
  else tokens.push({ kind: "text", text: collapsed });
}

/** Narration tokens for beat prose; see {@link LearnBeatToken}. */
export function tokenizeLearnBeatProse(markdown: string): ReadonlyArray<LearnBeatToken> {
  const tokens: LearnBeatToken[] = [];
  const blocks = markdown.split(/\n[ \t]*\n/);
  blocks.forEach((block, blockIndex) => {
    if (blockIndex > 0 && tokens.length > 0 && tokens.at(-1)?.kind !== "pause") {
      tokens.push({ kind: "pause" });
    }
    const fenced = /^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:\n {0,3}\1[ \t]*)?$/.exec(block);
    if (fenced !== null) {
      tokens.push({ kind: "code", text: fenced[2] ?? "" });
      return;
    }
    let cursor = 0;
    for (const match of block.matchAll(INLINE_PIECE)) {
      pushText(tokens, plainText(block.slice(cursor, match.index)));
      cursor = match.index + match[0].length;
      if (match[2] !== undefined) tokens.push({ kind: "code", text: match[2].trim() });
      else if (match[3] !== undefined) tokens.push({ kind: "math", tex: match[3].trim() });
      else if (match[4] !== undefined) {
        const term = match[4].trim();
        tokens.push({ kind: "term", term, label: match[5]?.trim() || term });
      }
    }
    pushText(tokens, plainText(block.slice(cursor)));
  });
  while (tokens.at(-1)?.kind === "pause") tokens.pop();
  return tokens;
}

/** Splits a beat lesson body at `+++` lines outside code fences and resolves each beat's stage. */
export function parseLearnBeats(body: string): LearnBeatLesson {
  const chunks: string[][] = [[]];
  let fence: string | undefined;
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence === undefined && BEAT_SEPARATOR.test(line)) {
      chunks.push([]);
      continue;
    }
    chunks.at(-1)?.push(line);
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined;
    } else {
      fence = FENCE_OPEN.exec(line)?.[1];
    }
  }

  const beats: LearnBeat[] = [];
  const sections: LearnBeatSection[] = [];
  let stage: LearnBeatStage | null = null;
  let declaredStages = 0;
  for (const chunk of chunks) {
    const { prose, stage: fence } = splitBeatChunk(chunk);
    if (fence !== undefined) {
      if (fence.kind !== undefined && fence.body.trim() !== "") {
        stage = {
          id: declaredStages,
          kind: fence.kind,
          ...(fence.lang === undefined ? {} : { lang: fence.lang }),
          source: fence.body,
          focus: fence.focus,
          dim: fence.dim,
          reveal: fence.reveal,
        };
        declaredStages += 1;
      } else if (stage !== null && (fence.kind === undefined || fence.kind === stage.kind)) {
        const retained: LearnBeatStage = stage;
        stage = { ...retained, focus: fence.focus, dim: fence.dim, reveal: fence.reveal };
      }
    }
    if (prose === "" && fence === undefined) continue;
    const index = beats.length;
    const heading = SECTION_HEADING.exec(prose.split("\n", 1)[0] ?? "");
    const current = sections.at(-1);
    if (current === undefined || heading !== null) {
      sections.push({
        index: sections.length,
        ...(heading?.[1] === undefined ? {} : { title: heading[1] }),
        firstBeat: index,
        lastBeat: index,
      });
    } else {
      sections[sections.length - 1] = { ...current, lastBeat: index };
    }
    beats.push({
      index,
      sectionIndex: sections.length - 1,
      markdown: prose,
      tokens: tokenizeLearnBeatProse(prose),
      stage,
    });
  }
  return { beats, sections };
}

/** Parses a whole lesson file, or `null` when its frontmatter does not say `format: beats`. */
export function parseLearnBeatLesson(markdown: string): LearnBeatLesson | null {
  const { data, body } = splitLearnFrontmatter(markdown);
  return data.format === "beats" ? parseLearnBeats(body) : null;
}
