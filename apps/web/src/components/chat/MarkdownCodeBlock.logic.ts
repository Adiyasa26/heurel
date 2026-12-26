import { Children, isValidElement, type ReactNode } from "react";
import type { Element } from "hast";

import type { DiffThemeName } from "../../lib/diffRendering";

const CODE_FENCE_LANGUAGE_REGEX = /(?:^|\s)language-([^\s]+)/;

/** The fence's own language, which the block's label names. */
export function extractFenceLanguage(className: string | undefined): string {
  const match = className?.match(CODE_FENCE_LANGUAGE_REGEX);
  return match?.[1] ?? "text";
}

export function highlighterLanguageOf(language: string): string {
  // Shiki doesn't bundle a gitignore grammar; ini is a close match.
  return language === "gitignore" ? "ini" : language;
}

const FENCE_TITLE_ATTR_REGEX =
  /(?:^|\s)(?:title|file(?:name)?)=(?:"(?!\s*")([^"]+)"|'(?!\s*')([^']+)'|([^\s"']\S*))/i;
const FENCE_FILENAME_CHAR = String.raw`[\p{L}\p{M}\p{N}_@./+$\-]`;
// Brackets must pair up, and a signed or priced number is not a name, so prose like
// `(Next.js 15)` or `$1.5M` cannot hide the file name after it. A leading dot only
// opens a folder, as in `.github/workflows/ci.yml`.
const FENCE_FILENAME_TOKEN_REGEX = new RegExp(
  String.raw`^(?:~?\/|(?:\.{1,2}\/)*)(?!\.(?!\p{L}[\p{L}\p{M}\p{N}_.-]*\/)|[\/\-]|[+$]\$?\d+\.\d)` +
    String.raw`(?:${FENCE_FILENAME_CHAR}|\[${FENCE_FILENAME_CHAR}+\]|\[\[${FENCE_FILENAME_CHAR}+\]\]|\(${FENCE_FILENAME_CHAR}+\))+` +
    String.raw`\.[A-Za-z0-9]+$`,
  "u",
);
// Only when no ordinary file name is present, so a word like `.NET` cannot hide `app.cs`.
const FENCE_DOTFILE_TOKEN_REGEX = /^(?:~?\/|(?:\.{1,2}\/)*)\.[\p{L}][\p{L}\p{M}\p{N}_.-]*$/u;

// `C:\Program`, `src\My` or `\\server\share`, but not an option such as `regex=\d`.
const WINDOWS_PATH_START_REGEX = /^(?:[A-Za-z]:[\\/]|\\\\|[\p{L}\p{M}\p{N}_@.~+$()[\]/-]+\\)/u;

function fencePathToken(token: string): string {
  if (token.startsWith("\\")) return token;
  return token.replaceAll("\\", "/").replace(/^[A-Za-z]:(?=\/)/, "");
}

/** Drops the rest of a Windows path with spaces, such as `Files\app.ts` in `C:\Program Files\app.ts`. */
function withoutWindowsPathTails(tokens: ReadonlyArray<string>): ReadonlyArray<string> {
  const start = tokens.findIndex((token) => WINDOWS_PATH_START_REGEX.test(token));
  if (start === -1) return tokens;
  return tokens.filter((token, index) => index <= start || !token.includes("\\"));
}

export function extractFenceTitle(meta: string | undefined): string | null {
  if (!meta) return null;
  const attrMatch = FENCE_TITLE_ATTR_REGEX.exec(meta);
  const attrTitle = attrMatch?.[1] ?? attrMatch?.[2] ?? attrMatch?.[3];
  if (attrTitle) return attrTitle;
  const tokens = withoutWindowsPathTails(meta.split(/\s+/));
  return (
    tokens.find((candidate) => FENCE_FILENAME_TOKEN_REGEX.test(fencePathToken(candidate))) ??
    tokens.find((candidate) => FENCE_DOTFILE_TOKEN_REGEX.test(fencePathToken(candidate))) ??
    null
  );
}

// Markdown reads `\.` and `\_` as escapes, so `C:\repo\.env` arrives as `C:\repo.env`. A backslash
// that survived marks a Windows path; a lone escape such as `a\_b.ts` and a doubled `C:\\a` stay decoded.
function restoreWindowsPaths(meta: string, info: string): string {
  const written = new Map(
    info
      .split(/\s+/)
      .filter((token) => token.includes("\\") && !token.includes("\\\\"))
      .map((token) => [token.replace(/\\([!-/:-@[-`{-~])/g, "$1"), token]),
  );
  return meta.replace(/\S+/g, (token) =>
    token.includes("\\") ? (written.get(token) ?? token) : token,
  );
}

export function extractPreCodeMeta(node: unknown, text: string): string | undefined {
  const pre = node as
    | {
        position?: Element["position"];
        children?: Array<{
          type?: string;
          tagName?: string;
          data?: { meta?: unknown };
          properties?: { dataCodeMeta?: unknown };
        }>;
      }
    | undefined;
  const codeNode = pre?.children?.find(
    (child) => child?.type === "element" && child.tagName === "code",
  );
  const meta = codeNode?.properties?.dataCodeMeta ?? codeNode?.data?.meta;
  if (typeof meta !== "string" || meta.trim().length === 0) return undefined;
  const start = pre?.position?.start.offset;
  if (start === undefined || !meta.includes("\\")) return meta.trim();
  const lineEnd = text.indexOf("\n", start);
  return restoreWindowsPaths(meta.trim(), text.slice(start, lineEnd === -1 ? undefined : lineEnd));
}

function lineBreakCount(text: string) {
  const breaks = /\r\n?|\n/g;
  let count = 0;
  while (breaks.test(text)) count++;
  return count;
}

export function isClosedCodeFence(node: Element | undefined, text: string, code: string): boolean {
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  if (start === undefined || end === undefined) return false;
  const source = text.slice(start, end);
  const opening = /^(?:`{3,}|~{3,})/.exec(source)?.[0];
  // One class for the blockquote prefix: nested quantifiers here backtrack
  // exponentially on code lines that start with many `> ` markers.
  // Only the last line is searched: this runs on every update of a streaming fence.
  const lastLine = source.slice(source.lastIndexOf("\n") + 1);
  const closingMatch = /(?:^|\r)([ \t>]*)(`{3,}|~{3,})[ \t\r]*$/.exec(lastLine);
  const closing = closingMatch?.[2];
  let lineStart = start;
  while (lineStart > 0 && text[lineStart - 1] !== "\n" && text[lineStart - 1] !== "\r") {
    lineStart--;
  }
  // A closer must sit at the opener's blockquote depth; a shallower fence opens the next block.
  const quoteDepth = (prefix: string) => prefix.replace(/[^>]/g, "").length;
  return (
    opening !== undefined &&
    closing !== undefined &&
    quoteDepth(closingMatch?.[1] ?? "") === quoteDepth(text.slice(lineStart, start)) &&
    opening[0] === closing[0] &&
    closing.length >= opening.length &&
    // Only a real closer is omitted from parsed code. A CRLF stream cut after
    // CR must not count as an extra source line.
    lineBreakCount(source.replace(/\r$/, "")) > lineBreakCount(code)
  );
}

// Raw HTML code breaks its lines with <br>; only code blocks pass "\n" for it.
export function nodeToPlainText(node: ReactNode, brText = ""): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map((child) => nodeToPlainText(child, brText)).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return node.type === "br" ? brText : nodeToPlainText(node.props.children, brText);
  }
  return "";
}

export function extractCodeBlock(
  children: ReactNode,
): { className: string | undefined; code: string } | null {
  const childNodes = Children.toArray(children);
  if (childNodes.length !== 1) {
    return null;
  }

  const onlyChild = childNodes[0];
  if (
    !isValidElement<{ className?: string; children?: ReactNode; node?: { tagName?: string } }>(
      onlyChild,
    )
  ) {
    return null;
  }
  // With a custom `code` component the child's type is that component, not
  // the "code" tag — the hast node the renderer passes still names it.
  if (onlyChild.type !== "code" && onlyChild.props.node?.tagName !== "code") {
    return null;
  }

  return {
    className: onlyChild.props.className,
    code: nodeToPlainText(onlyChild.props.children, "\n"),
  };
}

// The key holds the code itself: a hash would let two different blocks share
// highlighted HTML. The length prefix keeps a language with ":" unambiguous.
export function createHighlightCacheKey(
  code: string,
  language: string,
  themeName: DiffThemeName,
): string {
  return `${language.length}:${language}:${themeName}:${code}`;
}

/** Approximate UTF-16 bytes for a cache entry, counting its key, which holds the code. */
export function estimateHighlightedSize(html: string, cacheKey: string): number {
  return (cacheKey.length + html.length) * 2;
}

const INTERACTIVE_HTML_LANGUAGES = new Set(["html-interactive", "interactive-html"]);
const INTERACTIVE_HTML_META_REGEX = /\b(?:interactive|live)\b/i;
const QUOTED_META_VALUE_REGEX = /"[^"]*"|'[^']*'/g;

/** A fence that renders as a live widget: ```html-interactive, or ```html with `interactive`/`live` meta. */
export function isInteractiveHtmlFence(
  language: string | undefined,
  meta: string | undefined,
): boolean {
  const normalized = language?.trim().toLowerCase();
  if (!normalized) return false;
  if (INTERACTIVE_HTML_LANGUAGES.has(normalized)) return true;
  // A quoted title such as title="live demo" is not a flag.
  return (
    normalized === "html" &&
    meta !== undefined &&
    INTERACTIVE_HTML_META_REGEX.test(meta.replace(QUOTED_META_VALUE_REGEX, " "))
  );
}

const INTERACTIVE_HTML_MIN_HEIGHT = 80;
const INTERACTIVE_HTML_MAX_HEIGHT = 2000;

const INTERACTIVE_HTML_TITLE_REGEX = /(?:^|\s)title=(?:"([^"]*)"|'([^']*)')/i;
const INTERACTIVE_HTML_HEIGHT_REGEX = /(?:^|\s)height=(?:"(\d+)"|'(\d+)'|(\d+))(?=\s|$)/i;

export interface InteractiveHtmlFenceMeta {
  readonly title: string | null;
  /** The author's height in px, when it is a whole number within the frame's limits. */
  readonly height: number | null;
}

export function parseInteractiveHtmlFenceMeta(meta: string | undefined): InteractiveHtmlFenceMeta {
  if (!meta) return { title: null, height: null };
  const titleMatch = INTERACTIVE_HTML_TITLE_REGEX.exec(meta);
  const title = (titleMatch?.[1] ?? titleMatch?.[2] ?? "").trim();
  const heightMatch = INTERACTIVE_HTML_HEIGHT_REGEX.exec(meta);
  const heightText = heightMatch?.[1] ?? heightMatch?.[2] ?? heightMatch?.[3];
  const height = heightText === undefined ? Number.NaN : Number(heightText);
  return {
    title: title.length > 0 ? title : null,
    height:
      Number.isInteger(height) &&
      height >= INTERACTIVE_HTML_MIN_HEIGHT &&
      height <= INTERACTIVE_HTML_MAX_HEIGHT
        ? height
        : null,
  };
}

/**
 * Fits a frame between `min` and `max`. An author's height is where the frame starts and the least
 * it shows; once the page reports its own height, wrapped content taller than that grows it.
 */
export function interactiveHtmlFrameHeight(input: {
  readonly contentHeight: number | undefined;
  readonly heightHint: number | null;
  readonly fallback: number;
  readonly min: number;
  readonly max: number;
}): number {
  const preferred =
    input.contentHeight === undefined
      ? (input.heightHint ?? input.fallback)
      : Math.max(input.heightHint ?? 0, input.contentHeight);
  return Math.min(input.max, Math.max(input.min, Math.ceil(preferred)));
}
