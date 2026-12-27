// oxlint-disable effecttsgo/node-builtin-import -- Runs in the isolated parser process.
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { cutToBytes, type DocumentRead } from "./documentRead.ts";

const MAX_PAGES = 1_000;

/** Bundles embed pdf.js's character maps, without which most older CJK files read as nothing. */
const embeddedCMaps = undefined as Record<string, string> | undefined;

class CMapFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    if (kind !== "cMapUrl") throw new Error(`Text needs no ${kind}.`);
    const name = NodePath.basename(filename);
    if (embeddedCMaps !== undefined) {
      const map = embeddedCMaps[name];
      if (map === undefined) throw new Error("Unknown character map.");
      return new Uint8Array(Buffer.from(map, "base64"));
    }
    const root = NodePath.dirname(
      NodeModule.createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
    );
    return new Uint8Array(await NodeFSP.readFile(NodePath.join(root, "cmaps", name)));
  }
}

async function loadPdfJs() {
  // Drawing classes that pdf.js looks up as it loads; reading text never uses them.
  const globals: Record<string, unknown> = globalThis as never;
  globals.DOMMatrix ??= function DOMMatrix() {};
  globals.Path2D ??= function Path2D() {};
  // With its worker module at hand, pdf.js looks for no worker file, which a bundle does not have.
  // @ts-expect-error -- pdfjs-dist ships no types for its worker module.
  globals.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

export async function readPdf(bytes: Uint8Array, maxBytes: number): Promise<DocumentRead> {
  const { getDocument, VerbosityLevel } = await loadPdfJs();
  try {
    const document = await getDocument({
      // pdf.js takes the buffer over, so it gets its own copy.
      data: new Uint8Array(bytes),
      verbosity: VerbosityLevel.ERRORS,
      BinaryDataFactory: CMapFactory,
      cMapUrl: "cmaps/",
      disableFontFace: true,
      useSystemFonts: false,
      useWasm: false,
    }).promise;
    const pages: string[] = [];
    let left = maxBytes;
    let cut = document.numPages > MAX_PAGES;
    let textPages = 0;
    const last = Math.min(document.numPages, MAX_PAGES);
    for (let number = 1; number <= last && left > 0; number += 1) {
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      const text = items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
        .join("")
        // A form feed separates pages, so none may come from a page itself.
        .replace(/[\u0000\f]/g, " ")
        .trim();
      page.cleanup();
      const fitting = cutToBytes(text, left);
      left -= Buffer.byteLength(fitting.text) + 1;
      cut ||= fitting.cut;
      if (fitting.text) textPages += 1;
      pages.push(fitting.text);
    }
    if (textPages === 0) return { reason: "only-pictures" };
    return {
      text: pages.join("\f"),
      cut: cut || pages.length < last,
      pages: document.numPages,
      textPages,
    };
  } catch (error) {
    return {
      reason:
        error instanceof Error && error.name === "PasswordException" ? "encrypted" : "unreadable",
    };
  }
}
