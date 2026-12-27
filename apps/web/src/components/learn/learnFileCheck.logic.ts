import { LEARN_CHECK_MAX_FILE_BYTES } from "@heurel/contracts/learn";
import type { LearnNodeDocument } from "@heurel/contracts/learn";

import type { BoundFileHandle, ShowOpenFilePicker } from "~/lib/browserCapabilities";
import type { LearnCallResult } from "~/rpc/learn";

export type LearnFileUploadResult =
  | { readonly ok: true; readonly attachmentId: string }
  | { readonly ok: false; readonly message: string };

export type LearnFileCheckOutcome =
  | { readonly status: "checked"; readonly node: LearnNodeDocument }
  /** Refused before minting, so nothing was uploaded. */
  | { readonly status: "too-large" }
  /** The server graded the workspace path instead, so it predates uploaded checks. */
  | { readonly status: "server-outdated" }
  | { readonly status: "failed"; readonly message: string };

/**
 * An older server ignores the upload: it reports nothing new, or grades the workspace path and
 * misses it. A current one that lost the upload says so in its own output, which stays visible.
 */
function isOutdatedServerMiss(
  lastCheck: LearnNodeDocument["lastCheck"],
  previousRanAt: string | undefined,
): boolean {
  if (lastCheck?.reasonCode !== "file_missing") return false;
  return (
    lastCheck.ranAt === previousRanAt || lastCheck.output.endsWith("not in the workspace yet.")
  );
}

/**
 * Uploads `file` for one check and grades it. The upload is discarded however the check ends;
 * the server deletes it too, so this covers a check that never reached it.
 */
export async function runLearnFileCheck(input: {
  readonly file: File;
  readonly upload: (file: File) => Promise<LearnFileUploadResult>;
  readonly check: (attachmentId: string) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly discard: (attachmentId: string) => void;
  /** `ranAt` of the node's check before this one, to tell a fresh result from a stale one. */
  readonly previousRanAt: string | undefined;
}): Promise<LearnFileCheckOutcome> {
  if (input.file.size > LEARN_CHECK_MAX_FILE_BYTES) return { status: "too-large" };
  const uploaded = await input.upload(input.file);
  if (!uploaded.ok) return { status: "failed", message: uploaded.message };
  try {
    const result = await input.check(uploaded.attachmentId);
    if (!result.ok) return { status: "failed", message: result.message };
    if (isOutdatedServerMiss(result.data.lastCheck, input.previousRanAt)) {
      return { status: "server-outdated" };
    }
    return { status: "checked", node: result.data };
  } finally {
    input.discard(uploaded.attachmentId);
  }
}

const STALE_HANDLE_ERRORS = new Set(["NotFoundError", "NotReadableError", "NotAllowedError"]);

const errorName = (error: unknown) =>
  typeof error === "object" && error !== null && "name" in error ? error.name : undefined;

/**
 * The bound file as it is on disk now, or null when the handle went stale: apps that save by
 * replacing the file break it, and the browser may withdraw read access.
 */
export async function readBoundLearnFile(handle: BoundFileHandle): Promise<File | null> {
  try {
    if (handle.queryPermission && (await handle.queryPermission({ mode: "read" })) !== "granted") {
      const granted = (await handle.requestPermission?.({ mode: "read" })) === "granted";
      if (!granted) return null;
    }
    return await handle.getFile();
  } catch (error) {
    const name = errorName(error);
    if (typeof name === "string" && STALE_HANDLE_ERRORS.has(name)) return null;
    throw error;
  }
}

/** Opens the picker for the node's file type; null when the learner cancels. */
export async function pickLearnFileHandle(
  picker: ShowOpenFilePicker,
  checkPath: string,
): Promise<BoundFileHandle | null> {
  const extension = /\.[a-z0-9]+$/i.exec(checkPath)?.[0]?.toLowerCase();
  try {
    const [handle] = await picker({
      multiple: false,
      ...(extension === undefined
        ? {}
        : { types: [{ accept: { "application/octet-stream": [extension] } }] }),
    });
    return handle ?? null;
  } catch (error) {
    if (errorName(error) === "AbortError") return null;
    throw error;
  }
}

export type LearnBoundFilePick =
  | { readonly status: "ready"; readonly handle: BoundFileHandle; readonly file: File }
  | { readonly status: "cancelled" }
  | { readonly status: "error"; readonly message: string };

/**
 * Reads `current`, or a newly picked file, without throwing. A stale `current` is dropped through
 * `onStaleHandle` and picked once more: saving by replacing the file breaks the old handle.
 */
export async function pickReadableLearnFile(input: {
  readonly picker: ShowOpenFilePicker;
  readonly checkPath: string;
  readonly current: BoundFileHandle | undefined;
  readonly onStaleHandle: () => void;
  /** Shown when the failure carries no message of its own. */
  readonly fallbackMessage: string;
}): Promise<LearnBoundFilePick> {
  try {
    let handle = input.current ?? (await pickLearnFileHandle(input.picker, input.checkPath));
    let file = handle ? await readBoundLearnFile(handle) : null;
    if (handle && !file) {
      input.onStaleHandle();
      handle = await pickLearnFileHandle(input.picker, input.checkPath);
      file = handle ? await readBoundLearnFile(handle) : null;
    }
    return handle && file ? { status: "ready", handle, file } : { status: "cancelled" };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : input.fallbackMessage,
    };
  }
}

/** The `accept` attribute for the fallback file input. */
export function learnFileCheckAccept(checkPath: string): string | undefined {
  return /\.[a-z0-9]+$/i.exec(checkPath)?.[0]?.toLowerCase();
}

// Handles live for the page session only: a handle is useless without the learner's permission,
// which a reload asks for again anyway.
const boundHandles = new Map<string, BoundFileHandle>();

/** Which bound file belongs to a node, across the surfaces that check it. */
export function learnFileBindingKey(input: {
  readonly environmentId: string | null;
  readonly courseId: string;
  readonly nodeSlug: string;
}): string {
  return `${input.environmentId ?? ""}\u0000${input.courseId}\u0000${input.nodeSlug}`;
}

export const learnFileBindings = {
  get: (key: string) => boundHandles.get(key),
  set: (key: string, handle: BoundFileHandle) => void boundHandles.set(key, handle),
  forget: (key: string) => void boundHandles.delete(key),
};
