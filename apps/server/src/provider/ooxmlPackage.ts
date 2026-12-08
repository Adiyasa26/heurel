// @effect-diagnostics nodeBuiltinImport:off -- isolated CLI workers share this; no server runtime loads here.
import * as Yauzl from "yauzl";

/** Hard ceiling on the bytes all read parts may expand to. */
const MAX_EXPANDED = 32 * 1024 * 1024;
const MAX_ENTRIES = 2048;
const DEFAULT_PART = /\.(xml|rels|xhtml|html|htm|opf|svg)$/i;

// @effect-diagnostics-next-line extendsNativeError:off - worker-only throw sentinel; no Effect runtime is loaded.
export class PackageLimitError extends Error {}

export interface ArchiveOptions {
  /** Which entries to decode; the rest are skipped before any size check. */
  readonly include?: (fileName: string) => boolean;
  /** Largest uncompressed:compressed ratio a read entry may have. */
  readonly maxRatio?: number;
}

/** Reads a ZIP package's text parts, refusing encrypted archives and zip bombs. */
export async function archive(
  path: string,
  { include = (name) => DEFAULT_PART.test(name), maxRatio = 200 }: ArchiveOptions = {},
): Promise<Map<string, string>> {
  const zip = await new Promise<Yauzl.ZipFile>((resolve, reject) =>
    Yauzl.open(
      path,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, result) => (error || !result ? reject(error) : resolve(result)),
    ),
  );
  const files = new Map<string, string>();
  let expanded = 0;
  let count = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry: Yauzl.Entry) => {
        if (++count > MAX_ENTRIES || zip.entryCount > MAX_ENTRIES) {
          reject(new PackageLimitError("Archive limit"));
          return;
        }
        if (entry.generalPurposeBitFlag & 1) {
          reject(new Error("Encrypted archive"));
          return;
        }
        if (!include(entry.fileName)) {
          zip.readEntry();
          return;
        }
        if (
          entry.uncompressedSize > MAX_EXPANDED ||
          entry.uncompressedSize > Math.max(1024, entry.compressedSize * maxRatio)
        ) {
          reject(new PackageLimitError("Archive limit"));
          return;
        }
        expanded += entry.uncompressedSize;
        if (expanded > MAX_EXPANDED) {
          reject(new PackageLimitError("Expanded byte limit"));
          return;
        }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) {
            reject(error);
            return;
          }
          const buffers: Buffer[] = [];
          let size = 0;
          stream.on("error", reject);
          stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > entry.uncompressedSize || size > MAX_EXPANDED) {
              stream.destroy(new PackageLimitError("Entry byte limit"));
              return;
            }
            buffers.push(chunk);
          });
          stream.on("end", () => {
            const data = Buffer.concat(buffers);
            // XML's BOM and initial '<' bytes distinguish both UTF-16 byte orders.
            const encoding =
              (data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0x3c && data[1] === 0)
                ? "utf-16le"
                : (data[0] === 0xfe && data[1] === 0xff) || (data[0] === 0 && data[1] === 0x3c)
                  ? "utf-16be"
                  : "utf-8";
            files.set(entry.fileName, new TextDecoder(encoding).decode(data));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
  return files;
}

/** OPC part names compare case-insensitively for ASCII letters; an exact name wins. */
export function packagePartLookup(files: ReadonlyMap<string, string>) {
  const foldAscii = (name: string) => name.replaceAll(/[A-Z]/gu, (char) => char.toLowerCase());
  const folded = new Map<string, string>();
  for (const name of files.keys())
    if (!folded.has(foldAscii(name))) folded.set(foldAscii(name), name);
  return (name: string) => (files.has(name) ? name : (folded.get(foldAscii(name)) ?? name));
}

interface XmlTree<T> {
  readonly name: string;
  readonly children: Array<T | string>;
}

export const children = <T extends XmlTree<T>>(node: T | undefined): T[] =>
  node?.children.filter((child): child is T => typeof child !== "string") ?? [];

export function childNamed<T extends XmlTree<T>>(node: T | undefined, name: string): T | undefined {
  return node?.children.find(
    (child): child is T => typeof child !== "string" && child.name === name,
  );
}
