// oxlint-disable effecttsgo/node-builtin-import -- Runs in the isolated parser process.
import * as NodeFSP from "node:fs/promises";

import type { DefaultTreeAdapterTypes } from "parse5";

import { isHumanCheck } from "../net/humanCheck.ts";
import { cutToBytes, MAX_TEXT_BYTES } from "./documentRead.ts";

export const PAGE_READ_REASONS = [
  "needs-browser",
  "needs-sign-in",
  "site-refused",
  "no-text",
  "unsupported",
] as const;

export interface PageContent {
  readonly text: string;
  readonly cut: boolean;
  readonly title?: string;
}
export type PageRead = PageContent | { readonly reason: (typeof PAGE_READ_REASONS)[number] };

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.ChildNode;

/** A main part with less is a wrong guess, such as an empty box beside the real text. */
const MAIN_PART_MIN_CHARS = 200;
const SCRIPTED_PAGE_MIN_CHARS = 200;
const EMPTY_APP_MAX_CHARS = 1_500;
const SIGN_IN_MAX_CHARS = 600;
const CHARSET_SCAN_BYTES = 4_096;
const LIST_MAX_DEPTH = 8;

const LEFT_OUT = new Set(
  "head script style template noscript svg iframe nav footer select textarea canvas video audio object".split(
    " ",
  ),
);
const BLOCKS = new Set(
  "address article aside blockquote body dd details dialog div dl dt fieldset figcaption figure form header hgroup hr html legend main p section summary table caption".split(
    " ",
  ),
);
/** With a space around them: text that follows one another in a block. */
const PARAGRAPHS = new Set("p blockquote table figure dl section article details".split(" "));
const HEADING = /^h([1-6])$/;
/** Links beside a heading that lead to itself. */
const PERMALINK = /^[¶#§🔗]$/u;
const APP_BOXES = new Set(["root", "__next", "app", "__nuxt", "___gatsby"]);
const ASKS_FOR_SCRIPTS =
  /(?:enable|turn on|activate|requires?|need(?:s)?) (?:to enable )?javascript|javascript (?:is|must be) (?:disabled|required|enabled|turned)/i;

const isElement = (node: Node): node is Element => "tagName" in node;
const attribute = (element: Element, name: string) =>
  element.attrs.find((entry) => entry.name === name)?.value;

function decodeHtml(bytes: Buffer, charset: string | undefined): string | undefined {
  const mark =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
          ? "utf-8"
          : undefined;
  const start = bytes.toString("latin1", 0, CHARSET_SCAN_BYTES);
  const named = /<meta[^>]{1,500}?charset\s{0,9}=\s{0,9}["']?\s{0,9}([\w.:-]{1,40})/i.exec(start);
  for (const label of [mark, charset, named?.[1]]) {
    if (label === undefined) continue;
    try {
      const text = new TextDecoder(label).decode(bytes);
      return text.includes("\0") ? undefined : text;
    } catch {
      // A name that no browser knows either; the next hint decides.
    }
  }
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** How far to look for a formula's source: it comes last, and formulas can be nested without end. */
const TEX_SCAN_NODES = 1_000;

/** The formula as its author wrote it, which pages keep beside the drawn one. */
function texOf(math: Element): string | undefined {
  const pending: Node[] = [math];
  for (let count = 0; count < TEX_SCAN_NODES; count += 1) {
    const node = pending.pop();
    if (node === undefined) return undefined;
    if (!isElement(node)) continue;
    if (
      node.tagName === "annotation" &&
      attribute(node, "encoding")?.toLowerCase() === "application/x-tex"
    ) {
      const [first] = node.childNodes;
      return first !== undefined && "value" in first ? first.value.trim() : undefined;
    }
    // Read from the end, so no earlier child can get its turn.
    pending.push(...node.childNodes.slice(-TEX_SCAN_NODES));
  }
  return undefined;
}

const HIDING_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

function isLeftOut(element: Element, keepsForms: boolean): boolean {
  const { tagName } = element;
  if (LEFT_OUT.has(tagName) || (tagName === "form" && !keepsForms)) return true;
  // A page that hides itself until its script ran still has its text.
  if (tagName === "html" || tagName === "body") return false;
  const isHidden =
    element.attrs.some(({ name, value }) => name === "hidden" && value !== "until-found") ||
    attribute(element, "aria-hidden") === "true" ||
    HIDING_STYLE.test(attribute(element, "style") ?? "");
  if (!isHidden) return false;
  // Wikipedia hides the readable formula behind its picture.
  const [formula, ...others] = element.childNodes.filter(
    (child) => !("value" in child && child.value.trim() === ""),
  );
  return !(
    formula !== undefined &&
    others.length === 0 &&
    isElement(formula) &&
    formula.tagName === "math" &&
    texOf(formula)
  );
}

/** Goes over a tree with a list of its own: a hostile page nests deeper than any call stack. */
function walk(
  root: Node,
  visit: { enter: (node: Node) => boolean; leave: (element: Element) => void },
) {
  const pending: { node: Node; isDone: boolean }[] = [{ node: root, isDone: false }];
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const { isDone, node } = step;
    if (isDone) {
      visit.leave(node as Element);
      continue;
    }
    if (!visit.enter(node) || !isElement(node)) continue;
    pending.push({ node, isDone: true });
    for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
      pending.push({ node: node.childNodes[index]!, isDone: false });
    }
  }
}

interface PageFacts {
  readonly title: string | undefined;
  readonly body: Element | undefined;
  readonly hasScripts: boolean;
  readonly hasPassword: boolean;
}

function readFacts(root: Element): PageFacts {
  let title: string | undefined;
  let heading: string | undefined;
  let body: Element | undefined;
  let hasScripts = false;
  let hasPassword = false;
  walk(root, {
    enter: (node) => {
      if (!isElement(node)) return false;
      if (node.tagName === "body") body ??= node;
      if (node.tagName === "script") {
        hasScripts ||= !/json|template/i.test(attribute(node, "type") ?? "");
      }
      if (node.tagName === "input") {
        hasPassword ||= attribute(node, "type")?.toLowerCase() === "password";
      }
      const [first] = node.childNodes;
      const text = first !== undefined && "value" in first ? first.value.trim() : "";
      if (node.tagName === "title" && text !== "") title ??= text;
      if (node.tagName === "h1" && text !== "") heading ??= text;
      return node.tagName !== "svg";
    },
    leave: () => {},
  });
  return { title: title ?? heading, body, hasScripts, hasPassword };
}

interface PageLayout {
  readonly main: Element | undefined;
  /** Tables that only arrange the page: their cells hold headings, code, or other tables. */
  readonly layoutTables: ReadonlySet<Element>;
  readonly hasEmptyApp: boolean;
}

/** One pass that measures every part, so a page of nested articles costs no more than another. */
function readLayout(body: Element, keepsForms: boolean): PageLayout {
  const starts = new Map<Element, number>();
  const tables: Element[] = [];
  const layoutTables = new Set<Element>();
  let chars = 0;
  let main: Element | undefined;
  let article: { element: Element; size: number } | undefined;
  let hasEmptyApp = false;
  walk(body, {
    enter: (node) => {
      if (!isElement(node)) {
        if ("value" in node) chars += node.value.replace(/\s+/g, "").length;
        return false;
      }
      if (isLeftOut(node, keepsForms)) return false;
      starts.set(node, chars);
      const { tagName } = node;
      const table = tables.at(-1);
      if (table && (tagName === "table" || tagName === "pre" || HEADING.test(tagName))) {
        layoutTables.add(table);
      }
      if (tagName === "table") tables.push(node);
      return true;
    },
    leave: (element) => {
      const size = chars - starts.get(element)!;
      starts.delete(element);
      const { tagName } = element;
      if (tagName === "table") tables.pop();
      if (size === 0 && APP_BOXES.has(attribute(element, "id") ?? "")) hasEmptyApp = true;
      if (size < MAIN_PART_MIN_CHARS) return;
      if (tagName === "main" || attribute(element, "role") === "main") main ??= element;
      if (tagName === "article" && size > (article?.size ?? 0)) article = { element, size };
    },
  });
  return { main: main ?? article?.element, layoutTables, hasEmptyApp };
}

/** Puts lines and spaces where a browser would show them. */
class TextWriter {
  readonly #parts: string[] = [];
  #breaks = 0;
  #hasSpace = false;
  #marker = "";
  /** Above 0 inside a table's cell, which stays on its line. */
  cells = 0;
  indent = "";

  break(count: 1 | 2) {
    if (this.cells > 0) this.#hasSpace = true;
    else this.#breaks = Math.max(this.#breaks, count);
  }

  mark(marker: string) {
    this.#marker += marker;
  }

  unmark() {
    this.#marker = "";
  }

  #start() {
    if (this.#breaks > 0 || this.#parts.length === 0) {
      if (this.#parts.length > 0) this.#parts.push("\n".repeat(this.#breaks));
      this.#parts.push(this.indent);
    } else if (this.#hasSpace) {
      this.#parts.push(" ");
    }
    this.#parts.push(this.#marker);
    this.#breaks = 0;
    this.#hasSpace = false;
    this.#marker = "";
  }

  text(value: string) {
    const collapsed = value.replace(/\s+/g, " ");
    const words = collapsed.trim();
    if (collapsed.startsWith(" ")) this.#hasSpace = true;
    if (words === "") return;
    this.#start();
    this.#parts.push(words);
    this.#hasSpace = collapsed.endsWith(" ");
  }

  code(lines: string) {
    const code = lines.replace(/^\n+|\s+$/g, "");
    if (code === "") return;
    this.break(2);
    this.#start();
    this.#parts.push(`\`\`\`\n${code}\n\`\`\``);
    this.break(2);
  }

  toString() {
    return this.#parts.join("");
  }
}

function writeText(root: Element, layout: PageLayout, keepsForms: boolean): string {
  const out = new TextWriter();
  const lists: { next: number | undefined }[] = [];
  let code: string[] | undefined;
  let headings = 0;
  const leave = new Map<Element, () => void>();

  const startedRows = new Set<Element>();
  const enterCell = (cell: Element, row: Element) => {
    if (startedRows.has(row)) out.text(" | ");
    startedRows.add(row);
    out.cells += 1;
    leave.set(cell, () => {
      out.cells -= 1;
    });
  };

  const enter = (element: Element): boolean => {
    const { tagName } = element;
    const level = HEADING.exec(tagName)?.[1];
    if (code !== undefined) {
      if (tagName === "br") code.push("\n");
      return true;
    }
    if (tagName === "br") out.break(1);
    else if (tagName === "math") {
      const tex = texOf(element);
      if (tex !== undefined) {
        out.text(`$${tex}$`);
        return false;
      }
    } else if (tagName === "img") out.text(attribute(element, "alt") ?? "");
    else if (tagName === "pre") {
      code = [];
      leave.set(element, () => {
        out.code(code!.join(""));
        code = undefined;
      });
    } else if (level !== undefined) {
      out.break(2);
      headings += 1;
      if (out.cells === 0) out.mark(`${"#".repeat(Number(level))} `);
      leave.set(element, () => {
        headings -= 1;
        out.unmark();
        out.break(2);
      });
    } else if (tagName === "ul" || tagName === "ol") {
      const start = Number(attribute(element, "start") ?? 1);
      out.break(lists.length === 0 ? 2 : 1);
      lists.push({
        next: tagName === "ol" ? (Number.isSafeInteger(start) ? start : 1) : undefined,
      });
      const before = out.indent;
      out.indent = "  ".repeat(Math.min(lists.length, LIST_MAX_DEPTH) - 1);
      leave.set(element, () => {
        lists.pop();
        out.indent = before;
        out.break(lists.length === 0 ? 2 : 1);
      });
    } else if (tagName === "li") {
      const list = lists.at(-1);
      out.break(1);
      out.unmark();
      if (out.cells === 0) out.mark(list?.next === undefined ? "- " : `${list.next}. `);
      if (list?.next !== undefined) list.next += 1;
      leave.set(element, () => {
        out.unmark();
        out.break(1);
      });
    } else if (tagName === "tr") {
      out.break(1);
      leave.set(element, () => out.break(1));
    } else if (tagName === "td" || tagName === "th") {
      const row = element.parentNode;
      if (cellTables.at(-1) === false && row !== null && "tagName" in row) enterCell(element, row);
      else {
        out.break(1);
        leave.set(element, () => out.break(1));
      }
    } else if (BLOCKS.has(tagName)) {
      const count = PARAGRAPHS.has(tagName) && lists.length === 0 ? 2 : 1;
      out.break(count);
      if (tagName === "table") cellTables.push(layout.layoutTables.has(element));
      leave.set(element, () => {
        if (tagName === "table") cellTables.pop();
        out.break(count);
      });
    }
    return true;
  };
  /** Whether each table around the current node only arranges the page. */
  const cellTables: boolean[] = [];

  walk(root, {
    enter: (node) => {
      if (isElement(node)) return !isLeftOut(node, keepsForms) && enter(node);
      if (!("value" in node)) return false;
      if (code !== undefined) code.push(node.value);
      else if (headings === 0 || !PERMALINK.test(node.value.trim())) out.text(node.value);
      return false;
    },
    leave: (element) => {
      leave.get(element)?.();
      leave.delete(element);
    },
  });
  return out.toString();
}

export async function readPage(
  path: string,
  charset: string | undefined,
  rendered = false,
): Promise<PageRead> {
  const bytes = await NodeFSP.readFile(path);
  const html = decodeHtml(bytes, charset);
  if (html === undefined) return { reason: "unsupported" };
  const { parse } = await import("parse5");
  const root = parse(html).childNodes.find((node): node is Element => "tagName" in node);
  const { body, hasPassword, hasScripts, title } =
    root === undefined ? ({} as Partial<PageFacts>) : readFacts(root);
  if (body === undefined) return { reason: "no-text" };

  const read = (keepsForms: boolean) => {
    const layout = readLayout(body, keepsForms);
    return {
      layout,
      // A form feed separates the pages of a PDF, and other control characters show as nothing.
      text: writeText(layout.main ?? body, layout, keepsForms).replace(
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
        "",
      ),
    };
  };
  let { layout, text } = read(false);
  if (text.length < EMPTY_APP_MAX_CHARS && isHumanCheck(html)) return { reason: "site-refused" };
  if (text.length < SIGN_IN_MAX_CHARS && hasPassword) return { reason: "needs-sign-in" };
  // Some website kits wrap the whole page in one form.
  if (text.length < MAIN_PART_MIN_CHARS) ({ layout, text } = read(true));
  if (!rendered) {
    const isEmptyApp = layout.hasEmptyApp || ASKS_FOR_SCRIPTS.test(html);
    if (
      (text.length < SCRIPTED_PAGE_MIN_CHARS && hasScripts) ||
      (text.length < EMPTY_APP_MAX_CHARS && isEmptyApp)
    ) {
      return { reason: "needs-browser" };
    }
  }
  if (text.trim() === "") return { reason: "no-text" };
  return { ...cutToBytes(text, MAX_TEXT_BYTES), ...(title === undefined ? {} : { title }) };
}
