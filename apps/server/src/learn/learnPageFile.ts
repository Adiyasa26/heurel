import type { FetchedPage } from "../net/PublicPage.ts";

const VIDEO_SITES =
  /(?:^|\.)(?:youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|tiktok\.com|twitch\.tv|dailymotion\.com)$/;

export const isVideoPage = (url: URL) => VIDEO_SITES.test(url.hostname);

const OFFICE_PARTS = [
  ["word/document.xml", ".docx"],
  ["xl/workbook.xml", ".xlsx"],
  ["ppt/presentation.xml", ".pptx"],
] as const;
const ZIP_START = Buffer.from("PK\u0003\u0004", "latin1");
const OLD_OFFICE_START = Buffer.from("d0cf11e0a1b11ae1", "hex");
const HTML_START = /^\s*(?:<!--[^>]{0,500}-->\s*)?<(?:!doctype html|html|head|body)\b/i;
const TEXT_TYPE = /^text\/|[/+](?:json|xml|yaml|toml)$|\/(?:javascript|x-(?:sh|yaml|tex|ndjson))$/;

export type PageFileType =
  | { readonly type: "html" }
  /** `extension` is the reader's, and the stored file's: a website can call a file anything. */
  | { readonly type: "document"; readonly extension: string }
  | { readonly type: "unsupported" }
  | { readonly type: "video" };

/** What a website sent. The content decides, because a header is often wrong. */
export function pageFileType({
  bytes: contents,
  contentType,
}: Pick<FetchedPage, "bytes" | "contentType">): PageFileType {
  const bytes = Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength);
  if (bytes.subarray(0, 4).equals(ZIP_START)) {
    const part = OFFICE_PARTS.find(([name]) => bytes.includes(name));
    return part === undefined ? { type: "unsupported" } : { type: "document", extension: part[1] };
  }
  // The reader tells one with a password from an old one.
  if (bytes.subarray(0, 8).equals(OLD_OFFICE_START)) {
    return { type: "document", extension: ".docx" };
  }
  const isHtml = contentType === "text/html" || contentType === "application/xhtml+xml";
  if (contentType === "application/pdf" || (!isHtml && bytes.subarray(0, 1024).includes("%PDF-"))) {
    return { type: "document", extension: ".pdf" };
  }
  if (isHtml) return { type: "html" };
  if (contentType.startsWith("video/")) return { type: "video" };
  const isUnnamed = contentType === "" || contentType === "application/octet-stream";
  if (isUnnamed && HTML_START.test(bytes.toString("latin1", 0, 1024))) return { type: "html" };
  return isUnnamed || TEXT_TYPE.test(contentType)
    ? { type: "document", extension: ".txt" }
    : { type: "unsupported" };
}

/** Characters that turn text around or show as nothing, with which a title can fake another. */
const UNSEEN = /[\p{Cc}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu;

/** A page's title for the learner's list. Only Heurel calls something "File 1". */
export function pageTitle(title: string | undefined, site: string): string {
  const clean = (title ?? "").replace(UNSEEN, " ").replace(/\s+/g, " ").trim();
  return clean === "" || /^file \d+\b/i.test(clean) ? site : clean;
}

/** "lecture.pdf", with the ending of what it really is. */
export function pageDocumentName(url: URL, extension: string, site: string): string {
  const segment = url.pathname.split("/").findLast((part) => part !== "") ?? "";
  let name = segment;
  try {
    name = decodeURIComponent(segment);
  } catch {
    // Not every website encodes its addresses.
  }
  const title = pageTitle(name, site);
  return title.toLowerCase().endsWith(extension) ? title : `${title}${extension}`;
}
