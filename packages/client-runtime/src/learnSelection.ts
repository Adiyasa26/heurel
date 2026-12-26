import type { LearnSelectionAnchor } from "@heurel/contracts/learn";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

const MAX_ANCHOR_TEXT = 20_000;
const CONTEXT = 32;
/** A match on one side only needs enough text there to mean something. */
const ONE_SIDED_CONTEXT = 8;
const HTML_TAG =
  /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>|<(\/?)([a-z][\w-]*)[^>]*?(\/?)>/gi;
const VOID_TAGS = new Set(["area", "br", "col", "hr", "img", "input", "source", "wbr"]);
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const ENTITY = /^&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/i;

/** Markup that an edit must hold whole or stay inside of. Indexes count shown characters. */
interface Markup {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  readonly cell: boolean;
}

/** The characters a page shows for some Markdown, without whitespace, and where each one is. */
class ShownText {
  readonly chars: string[] = [];
  readonly starts: number[] = [];
  readonly ends: number[] = [];
  readonly markup: Markup[] = [];
  readonly tags: Array<{ readonly at: number; readonly depth: 1 | -1 }> = [];

  /** Offsets of -1 mark a character the Markdown does not hold as such. */
  add(char: string, start: number, end: number) {
    if (/\s/.test(char)) return;
    this.chars.push(char);
    this.starts.push(start);
    this.ends.push(end);
  }
}

/** Finds each character of a node's value in its source, past quote marks, indents and escapes. */
function addValue(
  shown: ShownText,
  value: string,
  source: string,
  range: { readonly from: number; readonly end: number; readonly escapes: boolean },
) {
  let at = range.from;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]!;
    if (/\s/.test(char)) continue;
    let length = 1;
    for (; at < range.end; at += 1) {
      if (range.escapes && source[at] === "\\" && source[at + 1] === char && ESCAPABLE.test(char)) {
        length = 2;
        break;
      }
      const entity =
        range.escapes && source[at] === "&"
          ? ENTITY.exec(source.slice(at, at + 40))?.[0]
          : undefined;
      if (entity !== undefined && !value.startsWith(entity, index)) {
        length = entity.length;
        break;
      }
      if (source[at] === char) break;
    }
    const found = at < range.end;
    shown.add(char, found ? at : -1, found ? at + length : -1);
    at += length;
  }
}

function readMarkdown(source: string): ShownText {
  const shown = new ShownText();
  const footnotes: Nodes[] = [];
  const footnoteNumbers = new Map<string, number>();

  const visit = (node: Nodes) => {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? start;
    const from = shown.chars.length;
    const raw = source.slice(start, end);
    switch (node.type) {
      case "text":
        addValue(shown, node.value, source, { from: start, end, escapes: true });
        return;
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
    if ("children" in node) for (const child of node.children) visit(child);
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
  const matchesBefore = (text: string, at: number) =>
    text.slice(Math.max(0, at - before.length), at) === before;
  const matchesAfter = (text: string, at: number) => text.startsWith(after, at + needle.length);

  const copies = occurrencesOf(source, needle);
  const copiesOnPage = occurrencesOf(page, needle);
  if (copies.length === 1 && copiesOnPage.length === 1) return copies[0]!;
  const alike = copies.filter((at) => matchesBefore(source, at) && matchesAfter(source, at));
  if (alike.length === 1) return alike[0]!;
  if (alike.length > 1) {
    const alikeOnPage = copiesOnPage.filter(
      (at) => matchesBefore(page, at) && matchesAfter(page, at),
    );
    return alikeOnPage.length === alike.length ? alike[alikeOnPage.indexOf(from)]! : null;
  }
  // A code block's title or a callout's heading is on the page only, beside the selection.
  const oneSided = copies.filter(
    (at) =>
      (before.length >= ONE_SIDED_CONTEXT && matchesBefore(source, at)) ||
      (after.length >= ONE_SIDED_CONTEXT && matchesAfter(source, at)),
  );
  return oneSided.length === 1 ? oneSided[0]! : null;
}

/**
 * The anchor for editing a page selection in a lesson's Markdown. Null when the passage cannot be
 * told apart from another, or when replacing it would break bold text, a link, a table or a tag.
 */
export function buildLearnSelectionAnchor(
  material: string,
  page: {
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly headingPath?: string | undefined;
  },
): LearnSelectionAnchor | null {
  const visible = (text: string) => text.replace(/\s/g, "");
  const pageFrom = visible(page.text.slice(0, page.start)).length;
  const length = visible(page.text.slice(page.start, page.end)).length;
  if (length === 0) return null;

  const shown = readMarkdown(material);
  const from = matchCopy(visible(page.text), pageFrom, pageFrom + length, shown.chars.join(""));
  if (from === null) return null;
  const to = from + length;
  let start = shown.starts[from]!;
  let end = shown.ends[to - 1]!;
  if (start === -1 || end === -1) return null;

  for (const markup of shown.markup) {
    if (to <= markup.from || from >= markup.to) continue;
    if (from >= markup.from && to <= markup.to) continue;
    if (markup.cell || from > markup.from || to < markup.to) return null;
    start = Math.min(start, markup.start);
    end = Math.max(end, markup.end);
  }
  const openTags = shown.tags
    .filter((tag) => tag.at >= start && tag.at < end)
    .reduce((depth, tag) => depth + tag.depth, 0);
  if (start >= end || openTags !== 0 || end - start > MAX_ANCHOR_TEXT) return null;

  return {
    text: material.slice(start, end),
    start,
    end,
    prefix: material.slice(Math.max(0, start - CONTEXT), start),
    suffix: material.slice(end, end + CONTEXT),
    ...(page.headingPath ? { headingPath: page.headingPath.slice(0, 512) } : {}),
  };
}
