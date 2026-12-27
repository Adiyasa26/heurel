import type { WebPageReaderStatus } from "@heurel/contracts/webPageReader";
import { expect, it } from "vite-plus/test";

import { offersWebPageReader, webPageReaderView } from "./webPageReader.ts";

const none: WebPageReaderStatus = {
  enabled: false,
  copy: null,
  downloadBytes: null,
  hasBrowser: true,
  work: null,
  problem: null,
};
const MB22 = 22_000_000;
const own = { source: "heurel", folder: "/heurel" } as const;
const found = { source: "found", folder: "/home/user/.cargo/bin" } as const;

it.each<[Partial<WebPageReaderStatus>, string, ReadonlyArray<string>, number | null]>([
  [{}, "not-available", [], null],
  [{ downloadBytes: MB22 }, "not-installed", ["install"], MB22],
  // Nothing is downloaded when the button did not say so.
  [{ downloadBytes: MB22, copy: found }, "found", ["install"], null],
  [{ enabled: true, copy: found }, "found-in-use", ["stop-using"], null],
  [{ problem: "copy-unusable" }, "found-unusable", [], null],
  [{ problem: "copy-unusable", downloadBytes: MB22 }, "found-unusable", ["install"], MB22],
  // The user replaced it with the right version.
  [{ problem: "copy-unusable", copy: found }, "found", ["install"], null],
  [
    { enabled: true, downloadBytes: MB22, work: { type: "downloading", receivedBytes: 1 } },
    "downloading",
    ["cancel"],
    MB22,
  ],
  [{ enabled: true, copy: found, work: { type: "checking" } }, "checking", [], null],
  [{ enabled: true, copy: own, downloadBytes: MB22 }, "on", ["switch", "remove"], null],
  [{ copy: own, downloadBytes: MB22 }, "off", ["switch", "remove"], null],
  // Every one of these has a way back to "not installed".
  [{ enabled: true, downloadBytes: MB22 }, "missing", ["install", "cancel"], MB22],
  [{ enabled: true }, "missing", ["cancel"], null],
  [
    { enabled: true, downloadBytes: MB22, problem: "download" },
    "download-failed",
    ["try-again", "cancel"],
    MB22,
  ],
  [
    { enabled: true, downloadBytes: MB22, problem: "unverified" },
    "download-unverified",
    ["try-again", "cancel"],
    MB22,
  ],
])("shows %j as %s", (status, state, actions, downloadBytes) => {
  expect(webPageReaderView({ ...none, ...status })).toEqual({ state, actions, downloadBytes });
});

it("offers the reader in the welcome once, and only where Install does something", () => {
  const offers = (
    status: Partial<WebPageReaderStatus> | null,
    options: { wasOffered?: boolean; canChangeSettings?: boolean } = {},
  ) =>
    offersWebPageReader({
      status: status && { ...none, ...status },
      wasOffered: options.wasOffered ?? false,
      canChangeSettings: options.canChangeSettings ?? true,
    });
  expect(offers({ downloadBytes: MB22 })).toBe(true);
  expect(offers({ copy: found })).toBe(true);
  expect(offers({ copy: found }, { wasOffered: true })).toBe(false);
  expect(offers({ copy: found }, { canChangeSettings: false })).toBe(false);
  expect(offers({ copy: found, enabled: true })).toBe(false);
  expect(offers({ copy: own })).toBe(false);
  expect(offers({})).toBe(false);
  expect(offers(null)).toBe(false);
});
