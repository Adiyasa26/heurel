// oxlint-disable effecttsgo/node-builtin-import -- writes fixture attachment files synchronously in temp directories
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@heurel/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";

import { docxFixture, docxParagraph } from "../../testkit/docxFixture.ts";
import { pdfFixture } from "../../testkit/pdfFixture.ts";
import { extractedTextPath } from "../attachmentPaths.ts";
import * as ServerConfig from "../config.ts";
import { bombWorkbook } from "../learn/__fixtures__/ooxmlFixtures.ts";
import type { DocumentContent } from "./documentRead.ts";
import * as DocumentText from "./DocumentText.ts";

const layer = Layer.merge(
  ServerConfig.layerTest(process.cwd(), { prefix: "heurel-document-text-" }),
  DocumentText.layer,
).pipe(Layer.provideMerge(NodeServices.layer));

/** Real readers run in a process each, so one test covers what they accept and what they refuse. */
const readable: ReadonlyArray<
  readonly [name: string, bytes: Uint8Array, expected: Partial<DocumentContent>]
> = [
  [
    "pages.pdf",
    pdfFixture(["First (page)", "Second page", "Third"]),
    { text: "First (page)\fSecond page\fThird", cut: false, pages: 3, textPages: 3 },
  ],
  [
    "half-scanned.pdf",
    pdfFixture(["One", "", "Three", ""]),
    { text: "One\f\fThree\f", pages: 4, textPages: 2 },
  ],
  ["long.pdf", pdfFixture(Array.from({ length: 1001 }, () => "x")), { cut: true, pages: 1001 }],
  ["about.md", Buffer.from("# Headers\n%PDF-1.7 starts a PDF."), { cut: false }],
  ["report.docx", docxFixture(docxParagraph("Quarter")), { cut: false }],
  ["utf16.txt", Buffer.from("\ufeffGrüße", "utf16le"), { text: "Grüße", cut: false }],
  ["windows.csv", Buffer.from("K\xe4se;caf\xe9", "latin1"), { text: "Käse;café" }],
  ["huge.txt", Buffer.from("é".repeat(600_000)), { text: "é".repeat(524_288), cut: true }],
];
const refused: ReadonlyArray<readonly [name: string, bytes: Uint8Array, reason: string]> = [
  ["scan.pdf", pdfFixture(["", ""]), "only-pictures"],
  ["locked.pdf", pdfFixture(["secret"], { password: true }), "encrypted"],
  ["broken.pdf", Buffer.from("%PDF-1.4\nnonsense"), "unreadable"],
  ["renamed.pdf", Buffer.from("\x89PNG\r\n\x1a\n\0\0", "latin1"), "unreadable"],
  [
    "locked.docx",
    Buffer.concat([
      Buffer.from("d0cf11e0a1b11ae1", "hex"),
      Buffer.from("EncryptedPackage", "utf16le"),
    ]),
    "encrypted",
  ],
  ["bomb.xlsx", bombWorkbook(65), "unreadable"],
  ["photo.png", Buffer.from("\x89PNG"), "only-pictures"],
  ["renamed.txt", Buffer.from("\x89PNG\r\n\x1a\n\0\0", "latin1"), "unsupported"],
  ["old.doc", Buffer.from("text"), "convert-first"],
  ["blank.txt", Buffer.from(" \n"), "no-text"],
  ["big.txt", Buffer.alloc(16 * 1024 * 1024 + 1, "a"), "too-large"],
];

describe("DocumentText", () => {
  it.effect("reads each supported file and says why it refuses the others", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const documents = yield* DocumentText.DocumentText;
      const read = (name: string, bytes: Uint8Array) => {
        const path = NodePath.join(config.attachmentsDir, name);
        NodeFS.writeFileSync(path, bytes);
        return documents.read({ path, extension: NodePath.extname(name) });
      };
      yield* Effect.forEach(
        readable,
        ([name, bytes, expected]) =>
          Effect.map(read(name, bytes), (content) =>
            expect({ name, ...content }).toMatchObject({ name, ...expected }),
          ),
        { concurrency: 2 },
      );
      yield* Effect.forEach(
        refused,
        ([name, bytes, reason]) =>
          Effect.map(Effect.flip(read(name, bytes)), (error) =>
            expect({ name, reason: error.reason }).toEqual({ name, reason }),
          ),
        { concurrency: 2 },
      );
      // Reading for a course leaves nothing beside the file.
      expect(
        NodeFS.readdirSync(config.attachmentsDir).filter((file) =>
          /-v\d+\.txt|\.pdf\.txt/.test(file),
        ),
      ).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads a web page in a process of its own, however deep it nests", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const documents = yield* DocumentText.DocumentText;
      const read = (html: string | Uint8Array, charset?: string, rendered?: boolean) => {
        const path = NodePath.join(config.attachmentsDir, "page.html");
        NodeFS.writeFileSync(path, html);
        return documents.readPage({ path, charset, ...(rendered ? { rendered: true } : {}) });
      };
      // "日本語" in Shift_JIS.
      const japanese = Buffer.concat([
        Buffer.from("<title>A</title>"),
        Buffer.from("93fa967b8cea", "hex"),
      ]);
      expect(yield* read(japanese, "Shift_JIS")).toEqual({
        title: "A",
        text: "日本語",
        cut: false,
      });
      const nested = `${"<span>".repeat(100_000)}Deep`;
      expect(yield* read(nested)).toEqual({ text: "Deep", cut: false });
      expect(yield* Effect.flip(read('<div id="root"></div><script></script>'))).toMatchObject({
        reason: "needs-browser",
      });
      const renderedShort =
        "<p>Short docs.</p><noscript>Enable JavaScript to run this app.</noscript><script></script>";
      expect(yield* Effect.flip(read(renderedShort))).toMatchObject({ reason: "needs-browser" });
      expect(yield* read(renderedShort, undefined, true)).toEqual({
        text: "Short docs.",
        cut: false,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("extracts Office files as Markdown", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const documents = yield* DocumentText.DocumentText;
      const path = NodePath.join(config.attachmentsDir, "report.docx");
      const row = (...cells: string[]) =>
        `<w:tr>${cells.map((cell) => `<w:tc>${docxParagraph(cell)}</w:tc>`).join("")}</w:tr>`;
      NodeFS.writeFileSync(
        path,
        docxFixture(`<w:tbl>${row("Item", "Total")}${row("North", "12")}</w:tbl>`),
      );
      expect(NodeFS.readFileSync((yield* documents.ensure(path))!, "utf8").trim()).toBe(
        "| Item | Total |\n| --- | --- |\n| North | 12 |",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps unrelated files available during extraction", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = NodePath.join(config.attachmentsDir, "blocked.docx");
      const cached = NodePath.join(config.attachmentsDir, "cached.docx");
      NodeFS.writeFileSync(path, docxFixture(docxParagraph("Available")));
      NodeFS.writeFileSync(extractedTextPath(cached), "Cached text");
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let reads = 0;
      yield* Effect.gen(function* () {
        const documents = yield* DocumentText.DocumentText;
        const extraction = yield* documents.ensure(path).pipe(Effect.forkChild);
        yield* Deferred.await(started);
        const duplicate = yield* documents.ensure(path).pipe(Effect.forkChild);
        expect(yield* documents.ensure(path + ".png")).toBeUndefined();
        expect(yield* documents.ensure(path + ".pdf")).toBeUndefined();
        expect(yield* documents.ensure(cached)).toBe(extractedTextPath(cached));
        expect(NodeFS.readFileSync(extractedTextPath(cached), "utf8")).toBe("Cached text");
        yield* Deferred.succeed(release, undefined);
        const expected = extractedTextPath(path);
        expect(yield* Fiber.join(extraction)).toBe(expected);
        expect(yield* Fiber.join(duplicate)).toBe(expected);
        expect(yield* documents.ensure(path)).toBe(expected);
        expect(reads).toBe(1);
        expect(NodeFS.readFileSync(extractedTextPath(path), "utf8").trim()).toBe("Available");
      }).pipe(
        Effect.provide(Layer.fresh(DocumentText.layer)),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          stat: (file) =>
            file === path
              ? Effect.gen(function* () {
                  reads++;
                  yield* Deferred.succeed(started, undefined);
                  yield* Deferred.await(release);
                  return yield* fs.stat(file);
                })
              : fs.stat(file),
        }),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("extracts two documents at once and frees a slot when one is interrupted", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const [first, second, third] = ["first", "second", "third"].map((name) =>
        NodePath.join(config.attachmentsDir, `${name}.docx`),
      );
      NodeFS.writeFileSync(first!, docxFixture(docxParagraph("First")));
      NodeFS.writeFileSync(second!, "invalid document");
      NodeFS.writeFileSync(third!, docxFixture(docxParagraph("Third")));
      const started = yield* Queue.unbounded<string>();
      const releases = new Map<string, Deferred.Deferred<void>>();
      for (const path of [first!, second!, third!])
        releases.set(path, yield* Deferred.make<void>());
      yield* Effect.gen(function* () {
        const documents = yield* DocumentText.DocumentText;
        const leaving = yield* documents.ensure(first!).pipe(Effect.forkChild);
        const staying = yield* documents.ensure(first!).pipe(Effect.forkChild);
        const freed = yield* documents.ensure(second!).pipe(Effect.forkChild);
        expect(new Set([yield* Queue.take(started), yield* Queue.take(started)])).toEqual(
          new Set([first, second]),
        );
        const waiting = yield* documents.ensure(third!).pipe(Effect.forkChild);
        yield* Fiber.interrupt(leaving);
        yield* Fiber.interrupt(freed);
        expect(yield* Queue.take(started)).toBe(third);
        yield* Deferred.succeed(releases.get(first!)!, undefined);
        yield* Deferred.succeed(releases.get(third!)!, undefined);
        expect(yield* Fiber.join(staying)).toBe(extractedTextPath(first!));
        expect(yield* Fiber.join(waiting)).toBe(extractedTextPath(third!));
        expect(yield* Queue.size(started)).toBe(0);
        expect(NodeFS.existsSync(extractedTextPath(second!))).toBe(false);
        expect(
          NodeFS.readdirSync(config.attachmentsDir).filter((file) => file.endsWith(".part")),
        ).toEqual([]);
      }).pipe(
        Effect.provide(Layer.fresh(DocumentText.layer)),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          // An async probe can let `staying` join only after `leaving` cancelled the lookup.
          exists: (file) => Effect.sync(() => NodeFS.existsSync(file)),
          stat: (file) =>
            Effect.gen(function* () {
              yield* Queue.offer(started, file);
              yield* Deferred.await(releases.get(file)!);
              return yield* fs.stat(file);
            }),
        }),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("limits the child heap", () =>
    Effect.gen(function* () {
      if (yield* HostProcess.isWindows) return;
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const probeExecutable = NodePath.join(config.attachmentsDir, "heap-probe.mjs");
      NodeFS.writeFileSync(
        probeExecutable,
        '#!/usr/bin/env node\nimport * as v8 from "node:v8";\nprocess.stdout.write(String(v8.getHeapStatistics().heap_size_limit));\n',
      );
      yield* fs.chmod(probeExecutable, 0o755);
      const path = NodePath.join(config.attachmentsDir, "heap.docx");
      NodeFS.writeFileSync(path, docxFixture(docxParagraph("hello")));
      const extracted = yield* Effect.gen(function* () {
        return yield* (yield* DocumentText.DocumentText).ensure(path);
      }).pipe(
        Effect.provide(Layer.fresh(DocumentText.layer)),
        Effect.provideService(HostProcess.ExecutablePath, probeExecutable),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provideService(HostProcess.Environment, {
          ...process.env,
          NODE_OPTIONS: "--max-old-space-size=1024",
        }),
      );
      expect(extracted).toBe(extractedTextPath(path));
      const heapLimit = Number(NodeFS.readFileSync(extractedTextPath(path), "utf8"));
      expect(heapLimit).toBeGreaterThan(192 * 1024 * 1024);
      // Newer V8 versions reserve up to 192 MiB for the young generation as well.
      expect(heapLimit).toBeLessThanOrEqual(384 * 1024 * 1024);
    }).pipe(Effect.provide(layer)),
  );
});
