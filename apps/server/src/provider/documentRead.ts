// oxlint-disable effecttsgo/node-builtin-import -- Runs in the isolated parser process.
import * as NodeFSP from "node:fs/promises";

import { isOfficeExtension, readOfficeDocument } from "./officeText.ts";

export const MAX_TEXT_BYTES = 1024 * 1024;

/** Why a file gave no text. The learner sees a sentence for each, so keep them distinct. */
export const DOCUMENT_READ_REASONS = [
  "encrypted",
  "no-text",
  "only-pictures",
  "convert-first",
  "too-large",
  "timeout",
  "unreadable",
  "unsupported",
] as const;
export type DocumentReadReason = (typeof DOCUMENT_READ_REASONS)[number];

export interface DocumentContent {
  /** PDF pages are separated by a form feed, which no page's own text contains. */
  readonly text: string;
  readonly cut: boolean;
  readonly pages?: number;
  readonly textPages?: number;
}
export type DocumentRead = DocumentContent | { readonly reason: DocumentReadReason };

const CONVERT_FIRST = new Set(
  ".doc .dot .xls .ppt .odt .ods .odp .rtf .epub .mobi .ipynb .pages .numbers .key".split(" "),
);
const PICTURES = new Set(
  ".png .jpg .jpeg .gif .webp .bmp .tif .tiff .heic .heif .avif .ico".split(" "),
);
const OLE_HEADER = Buffer.from("d0cf11e0a1b11ae1", "hex");
const ENCRYPTED_PACKAGE = Buffer.from("EncryptedPackage", "utf16le");

/** The start of `text` that fits, never ending inside a character. */
export function cutToBytes(text: string, maxBytes: number): { text: string; cut: boolean } {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.byteLength <= maxBytes) return { text, cut: false };
  let end = maxBytes;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return { text: bytes.toString("utf8", 0, end), cut: true };
}

function decodePlainText(bytes: Uint8Array): string | undefined {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : undefined;
  if (utf16 !== undefined) return new TextDecoder(utf16).decode(bytes);
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function readPlainText(bytes: Uint8Array): DocumentRead {
  const text = decodePlainText(bytes);
  if (text === undefined) return { reason: "unsupported" };
  const control = text.match(/[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/g)?.length ?? 0;
  if (control > text.length / 100) return { reason: "unsupported" };
  if (!text.trim()) return { reason: "no-text" };
  return cutToBytes(text, MAX_TEXT_BYTES);
}

export async function readDocument(path: string, extension: string): Promise<DocumentRead> {
  if (PICTURES.has(extension)) return { reason: "only-pictures" };
  if (CONVERT_FIRST.has(extension)) return { reason: "convert-first" };
  const bytes = await NodeFSP.readFile(path);
  if (bytes.byteLength === 0) return { reason: "no-text" };
  if (isOfficeExtension(extension)) {
    // Office wraps a document with a password in the old binary container.
    if (bytes.subarray(0, 8).equals(OLE_HEADER)) {
      return { reason: bytes.includes(ENCRYPTED_PACKAGE) ? "encrypted" : "unreadable" };
    }
    try {
      const { text, truncated } = await readOfficeDocument(path, extension);
      return text.trim() ? { text, cut: truncated } : { reason: "no-text" };
    } catch {
      return { reason: "unreadable" };
    }
  }
  const looksLikePdf = bytes.subarray(0, 1024).includes("%PDF-");
  if (extension === ".pdf" || looksLikePdf) {
    if (!looksLikePdf) return { reason: "unreadable" };
    const { readPdf } = await import("./pdfText.ts");
    const read = await readPdf(bytes, MAX_TEXT_BYTES);
    // Notes or code about the PDF format can name its header too.
    const isText = extension !== ".pdf" && "reason" in read && read.reason === "unreadable";
    return isText ? readPlainText(bytes) : read;
  }
  return readPlainText(bytes);
}
