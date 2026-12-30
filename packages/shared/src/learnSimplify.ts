import type { Nodes, Paragraph, PhrasingContent, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { mapLearnGlossaryRefs } from "./learnGlossaryRefs.ts";
import type { LearnTextRange } from "./learnTree.ts";

export type LearnSimplifyScope = "sentence" | "paragraph" | "section";

const MAX_PASSAGE_CHARS = 2_500;
/** Below this length a lesson is so short that one paragraph can be most of it. */
const SHORT_LESSON_CHARS = 600;
const MAX_LESSON_SHARE = 0.6;

/** The whole lesson, or nearly all of it, is not one part. */
export const isLearnPassageTooLarge = (passageChars: number, lessonChars: number) =>
  passageChars > MAX_PASSAGE_CHARS ||
  (lessonChars >= SHORT_LESSON_CHARS && passageChars >= Math.floor(lessonChars * MAX_LESSON_SHARE));

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

const rangeOf = (node: Nodes): LearnTextRange => ({
  start: node.position?.start.offset ?? 0,
  end: node.position?.end.offset ?? 0,
});

const overlaps = (a: LearnTextRange, b: LearnTextRange) => a.start < b.end && b.start < a.end;

/** A paragraph, or a list of nothing but paragraphs. Other blocks are kept as they are. */
const isProse = (node: RootContent): boolean =>
  node.type === "paragraph" ||
  (node.type === "list" && node.children.every((item) => item.children.every(isProse)));

function paragraphsOf(node: Nodes): ReadonlyArray<Paragraph> {
  if (node.type === "paragraph") return [node];
  return "children" in node ? node.children.flatMap(paragraphsOf) : [];
}

const PLAIN_INLINE = new Set(["text", "emphasis", "strong", "delete", "break"]);

/** The inline parts that no rewrite may touch: code, formulas, links, images, tags, footnotes. */
function keptInlines(nodes: ReadonlyArray<PhrasingContent>): ReadonlyArray<LearnTextRange> {
  return nodes.flatMap((node) => {
    if (!PLAIN_INLINE.has(node.type)) return [rangeOf(node)];
    return "children" in node ? keptInlines(node.children) : [];
  });
}

const REF_MARK = "\uE000";

/** Where `[[term]]` references are written. References side by side count as one. */
function glossaryRefRanges(markdown: string): ReadonlyArray<LearnTextRange> {
  const marked = mapLearnGlossaryRefs(markdown, (_ref, written) => REF_MARK.repeat(written.length));
  return Array.from(marked.matchAll(/\uE000+/g), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

// A full stop before a small letter belongs to an abbreviation, as in "e.g. this".
const SENTENCE_END = /[.!?…]+["'”’»)\]*_]*\s+(?!\p{Ll})|[。！？]+[”’」』）]*\s*/gu;

function sentenceRanges(text: string): ReadonlyArray<LearnTextRange> {
  const starts = [0];
  for (const { 0: written, index } of text.matchAll(SENTENCE_END)) {
    if (index + written.length < text.length) starts.push(index + written.length);
  }
  return starts.map((start, at) => ({
    start,
    end: start + text.slice(start, starts[at + 1]).trimEnd().length,
  }));
}

/**
 * The whole sentences, or the whole blocks when the selection goes across several, that a
 * selection asks to simplify. Null where there is no prose to simplify. `within` is the part of
 * the lesson that the page shows, such as one beat.
 */
export function snapLearnSimplifyPassage(
  material: string,
  selected: LearnTextRange,
  within: LearnTextRange = { start: 0, end: material.length },
): (LearnTextRange & { readonly scope: LearnSimplifyScope }) | null {
  const text = material.slice(within.start, within.end);
  const range = { start: selected.start - within.start, end: selected.end - within.start };
  const placed = (start: number, end: number, scope: LearnSimplifyScope) => ({
    start: start + within.start,
    end: end + within.start,
    scope,
  });
  const blocks = parser.parse(text).children.filter((node) => overlaps(rangeOf(node), range));
  const first = blocks[0];
  const last = blocks.at(-1);
  if (first === undefined || last === undefined) return null;
  const paragraphs = blocks.flatMap(paragraphsOf).filter((node) => overlaps(rangeOf(node), range));
  const paragraph = paragraphs[0];
  if (blocks.length > 1 || paragraphs.length !== 1 || paragraph === undefined) {
    return blocks.some(isProse) ? placed(rangeOf(first).start, rangeOf(last).end, "section") : null;
  }

  const { end, start } = rangeOf(paragraph);
  const written = text.slice(start, end);
  // The marker of a callout stands in its first paragraph.
  if (written.startsWith("[!")) return null;
  const units = [
    ...sentenceRanges(written).map((sentence) => ({
      start: start + sentence.start,
      end: start + sentence.end,
    })),
    // A sentence may end inside bold text or a link, which cannot be cut in two.
    ...paragraph.children.filter(({ type }) => type !== "text").map(rangeOf),
  ];
  let passage = { start: Math.max(range.start, start), end: Math.min(range.end, end) };
  for (let grown = true; grown;) {
    grown = false;
    for (const unit of units) {
      if (!overlaps(unit, passage)) continue;
      const next = {
        start: Math.min(unit.start, passage.start),
        end: Math.max(unit.end, passage.end),
      };
      if (next.start === passage.start && next.end === passage.end) continue;
      passage = next;
      grown = true;
    }
  }
  passage.end = passage.start + text.slice(passage.start, passage.end).trimEnd().length;
  const isWhole = passage.start === start && passage.end === end;
  return placed(passage.start, passage.end, isWhole ? "paragraph" : "sentence");
}

export interface LearnSimplifySource {
  readonly scope: LearnSimplifyScope;
  /** The passage with a token in place of each part that must stay as it is. */
  readonly text: string;
  readonly kept: ReadonlyArray<{
    readonly token: string;
    readonly written: string;
    readonly isBlock: boolean;
  }>;
}

const KEEP = "HEUREL_KEEP";

/** Null when the passage has no words to rewrite. `nonce` may not occur in the passage. */
export function prepareLearnSimplifySource(
  passage: string,
  scope: LearnSimplifyScope,
  nonce: string,
): LearnSimplifySource | null {
  // Inside a list or a quote the next lines of a paragraph carry marks that belong to the block.
  const source =
    scope === "section" ? passage : passage.replace(/[ \t]*\r?\n[ \t]*(?:>[ \t]?)*/g, " ");
  const blocks = parser.parse(source).children;
  if (scope !== "section" && (blocks.length !== 1 || blocks[0]?.type !== "paragraph")) return null;

  const blockRanges = blocks.filter((node) => !isProse(node)).map(rangeOf);
  const inlineRanges = [
    ...blocks
      .filter(isProse)
      .flatMap(paragraphsOf)
      .flatMap((paragraph) => keptInlines(paragraph.children)),
    ...glossaryRefRanges(source),
  ];
  const ranges: Array<LearnTextRange & { readonly isBlock: boolean }> = [];
  for (const range of [
    ...blockRanges.map((block) => ({ ...block, isBlock: true })),
    ...inlineRanges.map((inline) => ({ ...inline, isBlock: false })),
  ].sort((a, b) => a.start - b.start || b.end - a.end)) {
    // A reference inside a link is kept with the link.
    if (range.start >= (ranges.at(-1)?.end ?? 0)) ranges.push(range);
  }

  let text = "";
  let at = 0;
  const kept = ranges.map(({ end, isBlock, start }, index) => {
    const token = `[[${KEEP}_${nonce}_${index}]]`;
    text += source.slice(at, start) + token;
    at = end;
    return { token, written: source.slice(start, end), isBlock };
  });
  text += source.slice(at);
  const words = kept.reduce((rest, { token }) => rest.replace(token, ""), text);
  return /\p{L}/u.test(words) ? { scope, text, kept } : null;
}

const TOKEN = new RegExp(String.raw`\[\[${KEEP}_[^\]]*\]\]`, "g");
const REWRITTEN = new Set([...PLAIN_INLINE, "root", "paragraph", "list", "listItem"]);

/**
 * Puts the kept parts back into the rewrite. Null when the rewrite lost, repeated, moved or
 * invented one, or added markup of its own, such as code or a link.
 */
export function restoreLearnSimplified(
  { kept, scope }: LearnSimplifySource,
  rewritten: string,
): string | null {
  const text = scope === "section" ? rewritten.trim() : rewritten.trim().replace(/\s*\n\s*/g, " ");
  const tokens: ReadonlyArray<string> = text.match(TOKEN) ?? [];
  if (
    text === "" ||
    tokens.length !== kept.length ||
    new Set(tokens).size !== kept.length ||
    kept.some(({ token }) => !tokens.includes(token)) ||
    text.replace(TOKEN, "").includes(KEEP) ||
    text.replace(TOKEN, "").includes("[[")
  ) {
    return null;
  }

  const root = parser.parse(text);
  const isRewritten = (node: Nodes): boolean =>
    REWRITTEN.has(node.type) && (!("children" in node) || node.children.every(isRewritten));
  if (!isRewritten(root)) return null;
  if (scope !== "section" && (root.children.length !== 1 || root.children[0]?.type !== "paragraph"))
    return null;
  // Code, a table or a heading needs its own lines, and stays in the order of the lesson.
  const ownLines = root.children.map((node) => {
    const { end, start } = rangeOf(node);
    return text.slice(start, end).trim();
  });
  const blockTokens = kept.filter(({ isBlock }) => isBlock).map(({ token }) => token);
  const placedBlocks = ownLines.filter((line) => blockTokens.includes(line));
  if (placedBlocks.join() !== blockTokens.join()) return null;

  const written = new Map(kept.map((part) => [part.token, part.written]));
  return text.replace(TOKEN, (token) => written.get(token)!);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text pieces of a paragraph outside links and other kept parts. */
function plainTexts(nodes: ReadonlyArray<PhrasingContent>): ReadonlyArray<LearnTextRange> {
  return nodes.flatMap((node) => {
    if (node.type === "text") return [rangeOf(node)];
    return PLAIN_INLINE.has(node.type) && "children" in node ? plainTexts(node.children) : [];
  });
}

/**
 * Rewrites simplified text for the page: `wrapTerm` replaces the first use of each hard word in a
 * paragraph, and `paragraphEnd` is added to the end of every paragraph.
 */
export function markLearnSimplified(
  markdown: string,
  terms: ReadonlyArray<string>,
  wrapTerm: (written: string, term: string) => string,
  paragraphEnd: string,
): string {
  const refs = glossaryRefRanges(markdown);
  const edits: Array<LearnTextRange & { readonly text: string }> = [];
  for (const paragraph of parser.parse(markdown).children.flatMap(paragraphsOf)) {
    const pieces = plainTexts(paragraph.children);
    const { end } = rangeOf(paragraph);
    for (const term of terms) {
      const pattern = new RegExp(
        String.raw`(?<![\p{L}\p{N}])${escapeRegExp(term)}(?![\p{L}\p{N}])`,
        "giu",
      );
      const uses = pieces.flatMap((piece) =>
        Array.from(markdown.slice(piece.start, piece.end).matchAll(pattern), (match) => ({
          start: piece.start + match.index,
          end: piece.start + match.index + match[0].length,
          text: wrapTerm(match[0], term),
        })),
      );
      const first = uses.find((use) => ![...refs, ...edits].some((other) => overlaps(other, use)));
      if (first !== undefined) edits.push(first);
    }
    edits.push({ start: end, end, text: paragraphEnd });
  }
  let output = "";
  let at = 0;
  for (const { end, start, text } of edits.sort((a, b) => a.start - b.start)) {
    output += markdown.slice(at, start) + text;
    at = end;
  }
  return output + markdown.slice(at);
}

/** Whether text can be added to the end of a passage without starting a new block. */
export function endsInLearnProse(markdown: string): boolean {
  const last = parser.parse(markdown).children.at(-1);
  return last !== undefined && isProse(last);
}
