import type { WebPageReaderStatus } from "@heurel/contracts/webPageReader";

export type WebPageReaderState =
  | "not-installed"
  /** The user has the program already, and Heurel does not use it. */
  | "found"
  | "found-in-use"
  | "found-unusable"
  | "not-available"
  | "downloading"
  | "checking"
  | "on"
  | "off"
  /** Wanted, and not on this computer: an app closed in the middle, or a virus scanner. */
  | "missing"
  | "download-failed"
  | "download-unverified";

export type WebPageReaderAction =
  | "install"
  | "try-again"
  | "cancel"
  | "stop-using"
  | "switch"
  | "remove";

export interface WebPageReaderView {
  readonly state: WebPageReaderState;
  /** What a person who may change settings can do, in the order of the buttons. */
  readonly actions: ReadonlyArray<WebPageReaderAction>;
  /** What the install button says and allows. Without a download it only uses the copy that is there. */
  readonly downloadBytes: number | null;
}

/** What every client shows for Firecrawl Local on a computer. */
export function webPageReaderView(status: WebPageReaderStatus): WebPageReaderView {
  const { copy, enabled, problem, work } = status;
  const view = (state: WebPageReaderState, ...actions: ReadonlyArray<WebPageReaderAction>) => ({
    state,
    actions,
    downloadBytes: copy === null ? status.downloadBytes : null,
  });
  const canDownload = status.downloadBytes !== null;
  if (work?.type === "downloading") return view("downloading", "cancel");
  if (work?.type === "checking") return view("checking");
  if (problem === "copy-unusable" && copy === null) {
    return canDownload ? view("found-unusable", "install") : view("found-unusable");
  }
  if (copy?.source === "heurel") return view(enabled ? "on" : "off", "switch", "remove");
  if (copy?.source === "found") {
    return enabled ? view("found-in-use", "stop-using") : view("found", "install");
  }
  if (!enabled) return canDownload ? view("not-installed", "install") : view("not-available");
  if (!canDownload) return view("missing", "cancel");
  if (problem === "download") return view("download-failed", "try-again", "cancel");
  if (problem === "unverified") return view("download-unverified", "try-again", "cancel");
  return view("missing", "install", "cancel");
}

/** Whether the welcome offers it. Decided once, when the welcome opens, so its steps never jump. */
export function offersWebPageReader(input: {
  readonly status: WebPageReaderStatus | null;
  /** Install or Skip was chosen before, here or in another window. */
  readonly wasOffered: boolean;
  readonly canChangeSettings: boolean;
}): boolean {
  const { canChangeSettings, status, wasOffered } = input;
  if (status === null || wasOffered || !canChangeSettings || status.enabled) return false;
  return webPageReaderView(status).actions.includes("install");
}
