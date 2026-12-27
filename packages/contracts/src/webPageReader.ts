import * as Schema from "effect/Schema";

const Bytes = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Firecrawl Local on this environment, which opens web pages in a browser that is already there. */
export const WebPageReaderStatus = Schema.Struct({
  /** What the user wants. `copy` says whether there is a program to do it with. */
  enabled: Schema.Boolean,
  /** The program that is used, or would be: Heurel's own, or one the user installed themself. */
  copy: Schema.NullOr(
    Schema.Struct({
      source: Schema.Literals(["heurel", "found"]),
      folder: Schema.String,
    }),
  ),
  /** Size of the program that can be downloaded for this computer, or null if there is none. */
  downloadBytes: Schema.NullOr(Bytes),
  /** Whether there is a Chrome or Edge for it to open pages in. */
  hasBrowser: Schema.Boolean,
  work: Schema.NullOr(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("downloading"), receivedBytes: Bytes }),
      Schema.Struct({ type: Schema.Literal("checking") }),
    ]),
  ),
  /**
   * Why the last try to install it did not work. `copy-unusable`: the user's own copy.
   * `unverified`: the download is not the file Heurel expects.
   */
  problem: Schema.NullOr(Schema.Literals(["copy-unusable", "download", "unverified"])),
});
export type WebPageReaderStatus = typeof WebPageReaderStatus.Type;

export const WebPageReaderInstallInput = Schema.Struct({
  /** Whether the user was told about a download. Without it, only a copy already there is used. */
  allowDownload: Schema.Boolean,
});
export type WebPageReaderInstallInput = typeof WebPageReaderInstallInput.Type;

export class WebPageReaderError extends Schema.TaggedError<WebPageReaderError>()(
  "WebPageReaderError",
  {
    operation: Schema.Literals(["install", "cancel", "remove"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Could not ${this.operation} the web page reader.`;
  }
}
