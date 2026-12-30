import {
  buildLearnSelectionAnchor,
  locateLearnAnchors,
} from "@heurel/client-runtime/learn-selection";
import type { LearnSelectionAnchor } from "@heurel/contracts/learn";
import type { LearnTextRange } from "@heurel/shared/learnTree";
import { mathWrapperOf } from "@heurel/shared/markdownClipboard";

import { createAssistantTextSelector } from "~/lib/assistantTextSelection";

/** Marks an element that shows a lesson's material, or one part of it. */
export const LEARN_SOURCE_ATTRIBUTE = "data-learn-material-source";
export const LEARN_SOURCE_SELECTOR = `[${LEARN_SOURCE_ATTRIBUTE}]`;
const CONTROL_SELECTOR = "button, input, textarea, select, [role=button], [contenteditable]";
const EXCLUDED_SELECTOR = `${CONTROL_SELECTOR}, [hidden], [aria-hidden=true], script, style, template, noscript, svg, [data-learn-interactive-html], iframe, .chat-markdown-codeblock-header, [data-markdown-alert-label]`;
const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

type TextChunk = { readonly node: Text | Element; readonly start: number; readonly end: number };

export interface LearnMaterialSelection {
  readonly source: HTMLElement;
  readonly range: Range;
  readonly anchor: LearnSelectionAnchor;
  /** False when the passage was not found in the Markdown, so it can be explained but not edited. */
  readonly editable: boolean;
  /** Where a note on the passage belongs, or null when the Markdown does not have the passage. */
  readonly noteAnchor: LearnSelectionAnchor | null;
}

function excludedAncestor(node: Node): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return element?.closest(EXCLUDED_SELECTOR) ?? null;
}

function isUnselectable(text: Text): boolean {
  const element = mathWrapperOf(text.parentElement) ?? text.parentElement;
  const view = element?.ownerDocument?.defaultView;
  return !!element && !!view && view.getComputedStyle(element).userSelect === "none";
}

function selectedTextBoundary(range: Range, node: Node, last: boolean): Text | null {
  if (!range.intersectsNode(node)) return null;
  if (node.nodeType === 3) {
    const text = node as Text;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : text.length;
    return start < end && !isUnselectable(text) ? text : null;
  }
  for (
    let child = last ? node.lastChild : node.firstChild;
    child !== null;
    child = last ? child.previousSibling : child.nextSibling
  ) {
    const boundary = selectedTextBoundary(range, child, last);
    if (boundary !== null) return boundary;
  }
  return null;
}

function readMaterialSourceText(root: HTMLElement) {
  const parts: string[] = [];
  const chunks: TextChunk[] = [];
  let length = 0;
  let separator = false;

  const append = (node: Text | Element, text: string) => {
    if (separator && length > 0) {
      parts.push("\n");
      length += 1;
    }
    separator = false;
    chunks.push({ node, start: length, end: length + text.length });
    parts.push(text);
    length += text.length;
  };

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      const text = node as Text;
      if (text.length > 0) append(text, text.data);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const sourceLabel = element.getAttribute("data-learn-source-label");
    if (sourceLabel !== null) {
      append(element, sourceLabel);
      return;
    }
    if (element.matches(EXCLUDED_SELECTOR)) return;
    const block = element.matches(BLOCK_SELECTOR);
    if (block || element.tagName === "BR") separator = true;
    if (element.matches("[data-markdown-math]")) {
      append(element, element.getAttribute("data-markdown-copy")?.trim() ?? "");
    } else {
      for (const child of element.childNodes) visit(child);
    }
    if (block) separator = true;
  };

  visit(root);
  return { text: parts.join(""), chunks };
}

function resolveHeadingPath(source: HTMLElement, range: Range): string | undefined {
  const headings = Array.from(source.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
  const trail: Array<{ readonly level: number; readonly text: string }> = [];
  for (const heading of headings) {
    const pos = heading.compareDocumentPosition(range.startContainer);
    const isBeforeOrContains =
      heading === range.startContainer ||
      (pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ||
      (pos & Node.DOCUMENT_POSITION_CONTAINED_BY) !== 0;
    if (!isBeforeOrContains) break;
    const level = Number.parseInt(heading.tagName.slice(1), 10);
    const text = readMaterialSourceText(heading).text.trim();
    if (!text) continue;
    while (trail.length > 0 && (trail.at(-1)?.level ?? 0) >= level) trail.pop();
    trail.push({ level, text });
  }
  return trail.length > 0 ? trail.map((item) => item.text).join(" > ") : undefined;
}

export function captureLearnSelection(
  viewport: HTMLElement,
  selection: Selection | null,
  material: string,
  /** The part of the material that a source shows, when that is not all of it. */
  partOf?: (source: HTMLElement) => LearnTextRange | undefined,
): LearnMaterialSelection | null {
  if (selection === null || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const first = selectedTextBoundary(range, range.commonAncestorContainer, false);
  const last = selectedTextBoundary(range, range.commonAncestorContainer, true);
  if (first === null || last === null) return null;
  const source = first.parentElement?.closest<HTMLElement>(LEARN_SOURCE_SELECTOR);
  if (!source || !viewport.contains(source)) return null;

  const startFormula = mathWrapperOf(first.parentElement);
  const endFormula = mathWrapperOf(last.parentElement);
  if (startFormula) range.setStartBefore(startFormula);
  else range.setStart(first, first === range.startContainer ? range.startOffset : 0);
  if (endFormula) range.setEndAfter(endFormula);
  else range.setEnd(last, last === range.endContainer ? range.endOffset : last.length);

  if (
    range.collapsed ||
    !source.contains(range.startContainer) ||
    !source.contains(range.endContainer) ||
    excludedAncestor(range.startContainer) !== null ||
    excludedAncestor(range.endContainer) !== null
  ) {
    return null;
  }

  const stream = readMaterialSourceText(source);
  let rawStart: number | null = null;
  let rawEnd = 0;
  for (const chunk of stream.chunks) {
    if (!range.intersectsNode(chunk.node)) continue;
    const start = range.startContainer === chunk.node ? range.startOffset : 0;
    const end = range.endContainer === chunk.node ? range.endOffset : chunk.end - chunk.start;
    if (start === end) continue;
    rawStart ??= chunk.start + start;
    rawEnd = chunk.start + end;
  }
  if (rawStart === null) return null;

  const selector = createAssistantTextSelector(stream.text, rawStart, rawEnd);
  if (selector === null) return null;
  const headingPath = resolveHeadingPath(source, range);
  const passage = { text: stream.text, start: rawStart, end: rawEnd, headingPath };
  const within = partOf?.(source);
  const placed = buildLearnSelectionAnchor(material, passage, { within });
  const anchor = placed ?? {
    ...selector,
    ...(headingPath ? { headingPath: headingPath.slice(0, 512) } : {}),
  };
  return {
    source,
    range,
    anchor,
    editable: placed !== null,
    noteAnchor: placed ?? buildLearnSelectionAnchor(material, passage, { within, purpose: "note" }),
  };
}

/** The passages of `anchors` that `source` shows, in the order of `anchors`. */
export function findLearnAnchorRanges(
  source: HTMLElement,
  material: string,
  anchors: ReadonlyArray<LearnSelectionAnchor>,
  within?: LearnTextRange,
): ReadonlyArray<Range | null> {
  const { chunks, text } = readMaterialSourceText(source);
  return locateLearnAnchors(material, text, anchors, within).map((place) => {
    if (place === null) return null;
    const first = chunks.find(({ end }) => end > place.start);
    const last = chunks.findLast(({ start }) => start < place.end);
    if (first === undefined || last === undefined) return null;
    const range = source.ownerDocument.createRange();
    // A formula or a source link has no text of its own to start in.
    if (first.node.nodeType === 3) {
      range.setStart(first.node, Math.max(0, place.start - first.start));
    } else range.setStartBefore(first.node);
    if (last.node.nodeType === 3) range.setEnd(last.node, place.end - last.start);
    else range.setEndAfter(last.node);
    return range;
  });
}

export function setNamedHighlights(name: string, ranges: ReadonlyArray<Range>): () => void {
  const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
  if (!registry || typeof Highlight === "undefined") return () => undefined;
  if (ranges.length === 0) {
    registry.delete(name);
    return () => undefined;
  }
  const highlight = new Highlight(...ranges);
  registry.set(name, highlight);
  return () => {
    if (registry.get(name) === highlight) {
      registry.delete(name);
    }
  };
}
