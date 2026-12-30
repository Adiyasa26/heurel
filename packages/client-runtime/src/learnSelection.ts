import type { LearnSelectionAnchor } from "@heurel/contracts/learn";
import { mapLearnGlossaryRefs } from "@heurel/shared/learnGlossaryRefs";
import { type LearnTextRange, resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";
import { GITHUB_ALERT_MARKER } from "@heurel/shared/markdownGithubAlerts";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

const MAX_ANCHOR_TEXT = 20_000;
const CONTEXT = 32;
// A summary is a button on the page, so its text cannot be selected.
const HTML_TAG =
  /<!--[\s\S]*?-->|<(script|style|summary)\b[\s\S]*?<\/\1>|<(\/?)([a-z][\w-]*)[^>]*?(\/?)>/gi;
const VOID_TAGS = new Set(["area", "br", "col", "hr", "img", "input", "source", "wbr"]);
const ESCAPABLE = /[!-/:-@[-`{-~]/;
// Stand in for the marks around a glossary term, so offsets stay and no mark counts as shown.
const TERM_OPEN = "\uE000";
const TERM_CLOSE = "\uE001";
const TERM = /\uE000+[^\uE000\uE001]+\uE001+/g;
const ENTITY = /^&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/i;

/** Markup that an edit must hold whole or stay inside of. Indexes count shown characters. */
interface Markup {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  readonly cell: boolean;
  /** A glossary term, which an edit must hold whole. */
  readonly term?: boolean;
}

/** The characters a page shows for some Markdown, without whitespace, and where each one is. */
class ShownText {
  readonly chars: string[] = [];
  readonly starts: number[] = [];
  readonly ends: number[] = [];
  readonly markup: Markup[] = [];
  quoteDepth = 0;
  readonly tags: Array<{ readonly at: number; readonly depth: 1 | -1 }> = [];

  /** Offsets of -1 mark a character the Markdown does not hold as such. */
  add(char: string, start: number, end: number) {
    if (char === TERM_OPEN || char === TERM_CLOSE || /\s/.test(char)) return;
    this.chars.push(char);
    this.starts.push(start);
    this.ends.push(end);
  }
}

function isSpaceEntity(entity: string): boolean {
  const code = /^&#(x?)([\da-f]+);$/i.exec(entity);
  if (code === null) return /(?:sp|&tab|&newline);$/i.test(entity);
  const point = Number.parseInt(code[2]!, code[1] ? 16 : 10);
  return point <= 0xffff && /\s/.test(String.fromCharCode(point));
}

/** Finds each character of a node's value in its source, past quote marks, indents and escapes. */
function addValue(
  shown: ShownText,
  value: string,
  source: string,
  range: { readonly from: number; readonly end: number; readonly escapes: boolean },
) {
  const quoteMarks = new RegExp(`\\n(?:[ \\t]*>){0,${shown.quoteDepth}}`, "y");
  let at = range.from;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]!;
    if (/\s/.test(char)) continue;
    let length = 1;
    while (at < range.end) {
      if (source[at] === "\n") {
        quoteMarks.lastIndex = at;
        at += quoteMarks.exec(source)![0].length;
        continue;
      }
      // Inside code only a table cell escapes, and only the bar.
      const escaped = range.escapes ? ESCAPABLE.test(char) : char === "|";
      if (escaped && source[at] === "\\" && source[at + 1] === char) {
        length = 2;
        break;
      }
      const entity =
        range.escapes && source[at] === "&"
          ? ENTITY.exec(source.slice(at, at + 40))?.[0]
          : undefined;
      if (entity !== undefined && isSpaceEntity(entity)) {
        at += entity.length;
        continue;
      }
      if (entity !== undefined && !value.startsWith(entity, index)) {
        length = entity.length;
        break;
      }
      if (source[at] === char) break;
      at += 1;
    }
    const found = at < range.end;
    shown.add(char, found ? at : -1, found ? at + length : -1);
    at += length;
  }
}

function hideTermMarks(material: string): string {
  return mapLearnGlossaryRefs(material, ({ label }, written) => {
    const at = written.lastIndexOf(label);
    const after = written.length - at - label.length;
    return TERM_OPEN.repeat(at) + label + TERM_CLOSE.repeat(after);
  });
}

function readMarkdown(material: string): ShownText {
  const source = hideTermMarks(material);
  const shown = new ShownText();
  const footnotes: Nodes[] = [];
  const footnoteNumbers = new Map<string, number>();

  const visit = (node: Nodes) => {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? start;
    const from = shown.chars.length;
    const raw = source.slice(start, end);
    switch (node.type) {
      case "text": {
        const marker = shown.quoteDepth > 0 ? GITHUB_ALERT_MARKER.exec(node.value) : null;
        const skipped = marker?.[0].trimEnd().length ?? 0;
        addValue(shown, node.value.slice(skipped), source, {
          from: start + skipped,
          end,
          escapes: true,
        });
        return;
      }
      case "inlineCode":
        addValue(shown, node.value, source, {
          from: start + /^`*/.exec(raw)![0].length,
          end,
          escapes: false,
        });
        break;
      case "code": {
        const firstLine = /^(?:`{3,}|~{3,}).*/.exec(raw)?.[0].length ?? 0;
        addValue(shown, node.value, source, { from: start + firstLine, end, escapes: false });
        break;
      }
      case "html": {
        let read = 0;
        for (const tag of raw.matchAll(HTML_TAG)) {
          for (; read < tag.index; read += 1) shown.add(raw[read]!, start + read, start + read + 1);
          read = tag.index + tag[0].length;
          const name = tag[3]?.toLowerCase();
          if (name !== undefined && !tag[4] && !VOID_TAGS.has(name)) {
            shown.tags.push({ at: start + tag.index, depth: tag[2] ? -1 : 1 });
          }
        }
        for (; read < raw.length; read += 1) shown.add(raw[read]!, start + read, start + read + 1);
        return;
      }
      case "footnoteReference": {
        const number = footnoteNumbers.get(node.identifier) ?? footnoteNumbers.size + 1;
        footnoteNumbers.set(node.identifier, number);
        for (const digit of String(number)) shown.add(digit, -1, -1);
        return;
      }
      case "footnoteDefinition":
        if (!footnotes.includes(node)) {
          // The page collects these at its end.
          footnotes.push(node);
          return;
        }
    }
    if (node.type === "blockquote") shown.quoteDepth += 1;
    if ("children" in node) for (const child of node.children) visit(child);
    if (node.type === "blockquote") shown.quoteDepth -= 1;
    if (
      node.position !== undefined &&
      from < shown.chars.length &&
      [
        "strong",
        "emphasis",
        "delete",
        "link",
        "linkReference",
        "inlineCode",
        "code",
        "tableCell",
      ].includes(node.type)
    ) {
      shown.markup.push({
        from,
        to: shown.chars.length,
        start,
        end,
        cell: node.type === "tableCell",
      });
    }
  };

  visit(parser.parse(source));
  for (const footnote of footnotes) visit(footnote);
  for (const term of source.matchAll(TERM)) {
    const start = term.index;
    const end = start + term[0].length;
    const inTerm = (at: number) => at >= start && at < end;
    const from = shown.starts.findIndex(inTerm);
    if (from === -1) continue;
    const to = shown.starts.findLastIndex(inTerm) + 1;
    shown.markup.push({ from, to, start, end, cell: false, term: true });
  }
  return shown;
}

function occurrencesOf(text: string, needle: string): ReadonlyArray<number> {
  const found: number[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) found.push(at);
  return found;
}

/** Which copy of the selected text in the Markdown is the one at `from` on the page. */
function matchCopy(page: string, from: number, to: number, source: string): number | null {
  const needle = page.slice(from, to);
  const before = page.slice(Math.max(0, from - CONTEXT), from);
  const after = page.slice(to, to + CONTEXT);
  // Shorter surroundings mean the edge of the page, so they count only at the edge of the source.
  const matchesBefore = (text: string, at: number) =>
    text.slice(Math.max(0, at - before.length), at) === before &&
    (before.length === CONTEXT || at === before.length);
  const matchesAfter = (text: string, at: number) =>
    text.startsWith(after, at + needle.length) &&
    (after.length === CONTEXT || at + needle.length + after.length === text.length);

  const copies = occurrencesOf(source, needle);
  const copiesOnPage = occurrencesOf(page, needle);
  if (copies.length === 1 && copiesOnPage.length === 1) return copies[0]!;
  const alike = copies.filter((at) => matchesBefore(source, at) && matchesAfter(source, at));
  if (alike.length < 2) return alike[0] ?? null;
  const alikeOnPage = copiesOnPage.filter(
    (at) => matchesBefore(page, at) && matchesAfter(page, at),
  );
  return alikeOnPage.length === alike.length ? alike[alikeOnPage.indexOf(from)]! : null;
}

/** The part of a lesson's Markdown that a page shows, such as one beat. */
export interface LearnShownPart extends LearnTextRange {
  /** Ranges of the lesson inside this part that the page leaves out, such as a beat's stage. */
  readonly hidden?: ReadonlyArray<LearnTextRange> | undefined;
}

/** What the page shows of the lesson. Blanks keep the offsets where something is left out. */
function readPart(material: string, { end, hidden = [], start }: LearnShownPart): ShownText {
  let text = material;
  for (const part of hidden) {
    const blank = text.slice(part.start, part.end).replace(/[^\r\n]/g, " ");
    text = text.slice(0, part.start) + blank + text.slice(part.end);
  }
  return readMarkdown(text.slice(start, end));
}

const visible = (text: string) => text.replace(/\s/g, "");

/**
 * The anchor for a page selection in a lesson's Markdown. Null when the passage cannot be told
 * apart from another, or when replacing it would break bold text, a link, a table or a tag.
 * A note replaces nothing, so with `purpose: "note"` the anchor takes in such markup instead.
 */
export function buildLearnSelectionAnchor(
  material: string,
  page: {
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly headingPath?: string | undefined;
  },
  {
    purpose = "edit",
    within = { start: 0, end: material.length },
  }: {
    readonly purpose?: "edit" | "note";
    readonly within?: LearnShownPart | undefined;
  } = {},
): LearnSelectionAnchor | null {
  const pageFrom = visible(page.text.slice(0, page.start)).length;
  const length = visible(page.text.slice(page.start, page.end)).length;
  if (length === 0) return null;

  const shown = readPart(material, within);
  const from = matchCopy(visible(page.text), pageFrom, pageFrom + length, shown.chars.join(""));
  if (from === null) return null;
  const to = from + length;
  let start = shown.starts[from]!;
  let end = shown.ends[to - 1]!;
  if (start === -1 || end === -1) return null;

  for (const markup of shown.markup) {
    if (to <= markup.from || from >= markup.to) continue;
    if (!markup.term && from >= markup.from && to <= markup.to) continue;
    if (purpose === "edit" && (markup.cell || from > markup.from || to < markup.to)) return null;
    start = Math.min(start, markup.start);
    end = Math.max(end, markup.end);
  }
  let openTags = 0;
  for (const tag of purpose === "edit" ? shown.tags : []) {
    if (tag.at < start || tag.at >= end) continue;
    openTags += tag.depth;
    if (openTags < 0) return null;
  }
  if (start >= end || openTags !== 0 || end - start > MAX_ANCHOR_TEXT) return null;

  start += within.start;
  end += within.start;
  return {
    text: material.slice(start, end),
    start,
    end,
    prefix: material.slice(Math.max(0, start - CONTEXT), start),
    suffix: material.slice(end, end + CONTEXT),
    ...(page.headingPath ? { headingPath: page.headingPath.slice(0, 512) } : {}),
  };
}

/**
 * Where a page shows each anchored passage, as offsets in the page's text. Null for a passage that
 * the material no longer has, or that this page does not show.
 */
export function locateLearnAnchors(
  material: string,
  pageText: string,
  anchors: ReadonlyArray<LearnSelectionAnchor>,
  within: LearnShownPart = { start: 0, end: material.length },
): ReadonlyArray<LearnTextRange | null> {
  if (anchors.length === 0) return [];
  const shown = readPart(material, within);
  const source = shown.chars.join("");
  const page = visible(pageText);
  const offsets: number[] = [];
  for (let at = 0; at < pageText.length; at += 1) if (/\S/.test(pageText[at]!)) offsets.push(at);

  return anchors.map((anchor) => {
    const range = resolveLearnSelectionAnchor(material, anchor);
    if (range === null || range.start < within.start || range.end > within.end) return null;
    const start = range.start - within.start;
    const end = range.end - within.start;
    const from = shown.starts.findIndex((at) => at >= start);
    const last = shown.ends.findLastIndex((at) => at !== -1 && at <= end);
    if (from === -1 || last < from) return null;
    const at = matchCopy(source, from, last + 1, page);
    if (at === null) return null;
    return { start: offsets[at]!, end: offsets[at + last - from]! + 1 };
  });
}
