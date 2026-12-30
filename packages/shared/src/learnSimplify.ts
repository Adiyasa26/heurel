import type { Nodes, Paragraph, PhrasingContent, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { isLearnBeatSeparator } from "./learnBeats.ts";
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

/**
 * What `[text][ref]` and `[^1]` in one part of a lesson point to. They stand mostly at the end of
 * the lesson, and Markdown reads such a reference as plain words when it cannot find its target.
 */
function readDefinitions(lesson: string): string {
  if (!lesson.includes("]:")) return "";
  const labelsOf = (node: Nodes): ReadonlyArray<string> => {
    if (node.type === "definition" || node.type === "footnoteDefinition") {
      const { end, start } = rangeOf(node);
      const label = /^\[(?:\\.|[^\]\\])*\]:/.exec(lesson.slice(start, end));
      const inside = "children" in node ? node.children.flatMap(labelsOf) : [];
      return label === null ? inside : [label[0], ...inside];
    }
    return "children" in node ? node.children.flatMap(labelsOf) : [];
  };
  return labelsOf(parser.parse(lesson))
    .map((label) => `\n\n${label} x`)
    .join("");
}

// Each part of the lesson on the page asks for the same ones.
let lastRead = { lesson: "", definitions: "" };
function definitionsIn(lesson: string): string {
  if (lastRead.lesson !== lesson) lastRead = { lesson, definitions: readDefinitions(lesson) };
  return lastRead.definitions;
}

/** The blocks of a part, read with the definitions of its lesson. */
const blocksOf = (part: string, definitions: string): ReadonlyArray<RootContent> =>
  parser.parse(part + definitions).children.filter((node) => rangeOf(node).start < part.length);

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
  const blocks = blocksOf(text, definitionsIn(material)).filter((node) =>
    overlaps(rangeOf(node), range),
  );
  const first = blocks[0];
  const last = blocks.at(-1);
  if (first === undefined || last === undefined) return null;
  // A block that is not closed also takes the definitions behind the text.
  const lastEnd = Math.min(rangeOf(last).end, text.length);
  const paragraphs = blocks.flatMap(paragraphsOf).filter((node) => overlaps(rangeOf(node), range));
  const paragraph = paragraphs[0];
  if (blocks.length > 1 || paragraphs.length !== 1 || paragraph === undefined) {
    return blocks.some(isProse) ? placed(rangeOf(first).start, lastEnd, "section") : null;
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
  readonly definitions: string;
}

const KEEP = "HEUREL_KEEP";

const hasBeatSeparator = (text: string) => text.split(/\r?\n/).some(isLearnBeatSeparator);

/**
 * Null when the passage has no words to rewrite, or goes across beats. `nonce` may not occur in the
 * passage.
 */
export function prepareLearnSimplifySource(
  passage: string,
  scope: LearnSimplifyScope,
  nonce: string,
  lesson: string,
): LearnSimplifySource | null {
  // Inside a list or a quote the next lines of a paragraph carry marks that belong to the block.
  const source =
    scope === "section" ? passage : passage.replace(/[ \t]*\r?\n[ \t]*(?:>[ \t]?)*/g, " ");
  const definitions = definitionsIn(lesson);
  const blocks = blocksOf(source, definitions);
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
  return /\p{L}/u.test(words) && !hasBeatSeparator(text)
    ? { scope, text, kept, definitions }
    : null;
}

const TOKEN = new RegExp(String.raw`\[\[${KEEP}_[^\]]*\]\]`, "g");
const bracketsIn = (text: string) => text.split("[[").length - 1;
const REWRITTEN = new Set([...PLAIN_INLINE, "paragraph", "list", "listItem"]);

/**
 * Puts the kept parts back into the rewrite. Null when the rewrite lost, repeated, moved or
 * invented one, or added markup of its own, such as code, a link or a new beat.
 */
export function restoreLearnSimplified(
  { definitions, kept, scope, text: asked }: LearnSimplifySource,
  rewritten: string,
): string | null {
  const text = scope === "section" ? rewritten.trim() : rewritten.trim().replace(/\s*\n\s*/g, " ");
  const tokens: ReadonlyArray<string> = text.match(TOKEN) ?? [];
  const words = text.replace(TOKEN, "");
  if (
    text === "" ||
    tokens.length !== kept.length ||
    new Set(tokens).size !== kept.length ||
    kept.some(({ token }) => !tokens.includes(token)) ||
    words.includes(KEEP) ||
    // Prose can hold brackets that are no reference, such as "[[1, 2], [3, 4]]".
    bracketsIn(words) > bracketsIn(asked.replace(TOKEN, "")) ||
    glossaryRefRanges(words).length > 0 ||
    hasBeatSeparator(text)
  ) {
    return null;
  }

  const blocks = blocksOf(text, definitions);
  const isRewritten = (node: Nodes): boolean =>
    REWRITTEN.has(node.type) && (!("children" in node) || node.children.every(isRewritten));
  if (!blocks.every(isRewritten)) return null;
  if (scope !== "section" && (blocks.length !== 1 || blocks[0]?.type !== "paragraph")) return null;
  // Code, a table or a heading needs its own lines, and stays in the order of the lesson.
  const ownLines = blocks.map((node) => {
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
  lesson: string,
): string {
  const refs = glossaryRefRanges(markdown);
  const edits: Array<LearnTextRange & { readonly text: string }> = [];
  for (const paragraph of blocksOf(markdown, definitionsIn(lesson)).flatMap(paragraphsOf)) {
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
