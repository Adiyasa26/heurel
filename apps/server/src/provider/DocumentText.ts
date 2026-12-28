// oxlint-disable effecttsgo/node-builtin-import -- the isolated parser process is an external runtime boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { ChatAttachment } from "@heurel/contracts/chatAttachment";
import * as HostProcess from "@heurel/shared/HostProcess";
import { extractedTextPath, hasVersionedText } from "../attachmentPaths.ts";
import { attachmentFileExtension, resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { DOCUMENT_READ_REASONS, type DocumentContent } from "./documentRead.ts";
import { PAGE_READ_REASONS, type PageContent } from "./htmlText.ts";

const DocumentReadJson = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      text: Schema.String,
      cut: Schema.Boolean,
      pages: Schema.optionalKey(Schema.Int),
      textPages: Schema.optionalKey(Schema.Int),
    }),
    Schema.Struct({ reason: Schema.Literals(DOCUMENT_READ_REASONS) }),
  ]),
);
const decodeDocumentRead = Schema.decodeUnknownEffect(DocumentReadJson);

const PageReadJson = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      text: Schema.String,
      cut: Schema.Boolean,
      title: Schema.optionalKey(Schema.String),
    }),
    Schema.Struct({ reason: Schema.Literals(PAGE_READ_REASONS) }),
  ]),
);
const decodePageRead = Schema.decodeUnknownEffect(PageReadJson);

/** The file gave no text. `failed` says nothing about the file: the reader itself could not run. */
export class DocumentReadError extends Schema.TaggedError<DocumentReadError>()(
  "DocumentReadError",
  {
    reason: Schema.Literals([...DOCUMENT_READ_REASONS, ...PAGE_READ_REASONS, "failed"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Could not read the document: ${this.reason}.`;
  }
}

class DocumentTextError extends Schema.TaggedError<DocumentTextError>()("DocumentTextError", {
  operation: Schema.Literal("extract"),
  path: Schema.String,
  extension: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Failed to ${this.operation} ${this.extension} document text.`;
  }
}

export const resolveExtractedTextPath = Effect.fn("DocumentText.resolveExtractedTextPath")(
  function* (path: string) {
    if (!hasVersionedText(attachmentFileExtension(path))) return;
    const fs = yield* FileSystem.FileSystem;
    const sidecar = extractedTextPath(path);
    return yield* fs.exists(sidecar).pipe(
      Effect.map((exists) => (exists ? sidecar : undefined)),
      Effect.orElseSucceed(() => undefined),
    );
  },
);

export class DocumentText extends Context.Service<
  DocumentText,
  {
    readonly ensure: (path: string) => Effect.Effect<string | undefined>;
    /** The file's text, or the reason it has none. Writes nothing; `extension` has its dot. */
    readonly read: (input: {
      readonly path: string;
      readonly extension: string;
    }) => Effect.Effect<DocumentContent, DocumentReadError>;
    /** What a web page says, from its HTML. `charset` is the one its website named, if any. */
    readonly readPage: (input: {
      readonly path: string;
      readonly charset: string | undefined;
      readonly rendered?: boolean;
    }) => Effect.Effect<PageContent, DocumentReadError>;
  }
>()("heurel/provider/DocumentText") {}

export const makeAttachmentTextPreparer = Effect.fn("DocumentText.makeAttachmentTextPreparer")(
  function* () {
    const storage = yield* Effect.all({
      config: Effect.serviceOption(ServerConfig.ServerConfig),
      documents: Effect.serviceOption(DocumentText),
    }).pipe(Effect.map(Option.all));
    return (attachments: readonly ChatAttachment[]) => {
      if (Option.isNone(storage)) return Effect.void;
      const { config, documents } = storage.value;
      return Effect.forEach(
        attachments,
        (attachment) => {
          if (
            attachment.type !== "file" ||
            !hasVersionedText(attachmentFileExtension(attachment.name))
          ) {
            return Effect.void;
          }
          const path = resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment });
          return path ? documents.ensure(path) : Effect.void;
        },
        { discard: true },
      );
    };
  },
);

const MAX_FILE_BYTES = 16 * 1024 * 1024;
// Longer than `ensure`: a busy disk can take ten seconds just to load the PDF reader.
const READ_TIMEOUT_MS = 30_000;

/** A document can exhaust the reader's memory or time; an OS error means it never ran. */
const readerFailure = (cause: unknown): DocumentReadError["reason"] => {
  if (!(cause instanceof Error)) return "failed";
  const code = "code" in cause ? cause.code : undefined;
  if (typeof code === "string" && /^E[A-Z0-9]+$/.test(code)) return "failed";
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "unreadable";
  return "killed" in cause && cause.killed === true ? "timeout" : "unreadable";
};

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const environment = yield* HostProcess.Environment;
  const clock = yield* Clock.Clock;
  // A very large Word file can take 800 MiB while it is parsed, so only two run at once.
  const lock = yield* Semaphore.make(2);
  const failed = new Map<string, number>();
  // A cancelled extraction can still be publishing while its retry runs in the other slot.
  let attempt = 0;
  // In a bundle import.meta.url is bin.mjs; development and tests use this source module.
  const entry = NodeURL.fileURLToPath(
    new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "./bin.mjs", import.meta.url),
  );
  /** Runs one reader command in a process of its own, with a time and memory limit. */
  const runReader =
    (args: readonly string[], limits: { timeout: number; maxBuffer: number }) =>
    (signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => {
        NodeChildProcess.execFile(
          executable,
          [...(isExecutable ? [] : [entry]), ...args],
          {
            signal,
            ...limits,
            encoding: "utf8",
            windowsHide: true,
            env: {
              ...environment,
              ELECTRON_RUN_AS_NODE: "1",
              NODE_OPTIONS: `${environment.NODE_OPTIONS ?? ""} --max-old-space-size=192`,
            },
          },
          (error, stdout) => (error ? reject(error) : resolve(stdout)),
        );
      });
  const extract = Effect.fn("DocumentText.extract")(function* (path: string) {
    const extension = path.split(".").at(-1)!.toLowerCase();
    const sidecar = extractedTextPath(path);
    if (yield* fs.exists(sidecar)) return sidecar;
    if ((failed.get(path) ?? 0) > clock.currentTimeMillisUnsafe()) return;
    const info = yield* fs.stat(path);
    if (Number(info.size) > MAX_FILE_BYTES) return;
    const content = yield* Effect.tryPromise({
      try: runReader(["__document-text", path, `.${extension}`], {
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024 + 1024,
      }),
      catch: (cause) => new DocumentTextError({ operation: "extract", path, extension, cause }),
    }).pipe(
      Effect.tapError(({ cause }) => {
        if (failed.size >= 1024) failed.delete(failed.keys().next().value!);
        failed.set(
          path,
          cause instanceof Error && "code" in cause && cause.code === 2
            ? Infinity
            : clock.currentTimeMillisUnsafe() + 1_000,
        );
        return Effect.logWarning("Document text extraction failed.", { extension });
      }),
    );
    const pending = `${sidecar}.${attempt++}.part`;
    yield* fs
      .writeFileString(pending, content)
      .pipe(
        Effect.andThen(fs.rename(pending, sidecar)),
        Effect.ensuring(fs.remove(pending, { force: true }).pipe(Effect.ignore)),
        Effect.uninterruptible,
      );
    return sidecar;
  }, lock.withPermits(1));
  const extracting = yield* Cache.make({ capacity: Infinity, timeToLive: 0, lookup: extract });
  const ensure = Effect.fn("DocumentText.ensure")(
    function* (path: string) {
      if (!hasVersionedText(attachmentFileExtension(path))) return;
      const sidecar = extractedTextPath(path);
      if (yield* fs.exists(sidecar)) return sidecar;
      return yield* Cache.get(extracting, path);
    },
    Effect.orElseSucceed(() => undefined),
  );
  const runRead = Effect.fnUntraced(function* <A>(
    command: string,
    path: string,
    args: readonly string[],
    decode: (output: string) => Effect.Effect<A, Schema.SchemaError>,
  ) {
    const info = yield* fs
      .stat(path)
      .pipe(Effect.mapError((cause) => new DocumentReadError({ reason: "failed", cause })));
    if (Number(info.size) > MAX_FILE_BYTES) {
      return yield* new DocumentReadError({ reason: "too-large" });
    }
    const output = yield* Effect.tryPromise({
      try: runReader([command, path, ...args], {
        timeout: READ_TIMEOUT_MS,
        // JSON writes some characters as six bytes.
        maxBuffer: 8 * 1024 * 1024,
      }),
      catch: (cause) => new DocumentReadError({ reason: readerFailure(cause), cause }),
    });
    return yield* decode(output).pipe(
      Effect.mapError((cause) => new DocumentReadError({ reason: "failed", cause })),
    );
  }, lock.withPermits(1));
  const read: DocumentText["Service"]["read"] = Effect.fn("DocumentText.read")(function* (input) {
    const extension = input.extension.toLowerCase();
    const result = yield* runRead("__document-read", input.path, [extension], decodeDocumentRead);
    return "reason" in result ? yield* new DocumentReadError(result) : result;
  });
  const readPage: DocumentText["Service"]["readPage"] = Effect.fn("DocumentText.readPage")(
    function* ({ charset = "", path, rendered = false }) {
      const args = rendered ? [charset, "rendered"] : [charset];
      const result = yield* runRead("__page-read", path, args, decodePageRead);
      return "reason" in result ? yield* new DocumentReadError(result) : result;
    },
  );
  return DocumentText.of({ ensure, read, readPage });
});

export const layer = Layer.effect(DocumentText, make);
