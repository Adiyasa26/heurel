import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { errorDisplayMessage } from "@heurel/client-runtime/errors";
import { resolveAssetUrl } from "@heurel/client-runtime/state/assets";
import { attachmentUploadError } from "@heurel/client-runtime/state/attachment-uploads";
import { runAttachmentUploadCycle } from "@heurel/client-runtime/state/attachments";
import * as Effect from "effect/Effect";
import { getMessages, msg } from "gt-react";

import type { LearnFileUploadResult } from "../components/learn/learnFileCheck.logic";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { attachmentEnvironment } from "../state/attachments";
import { readPreparedConnection } from "../state/session";
import { canOperate, deletePendingUpload, uploadBytes } from "./attachmentUploadQueue";

/**
 * Stages `file` for a single Learn check. The server keeps it out of chat history and text
 * extraction and deletes it once graded; a failed transfer is released here.
 */
export async function uploadLearnCheckFile(
  environmentId: EnvironmentId,
  file: File,
): Promise<LearnFileUploadResult> {
  return uploadLearnFile(environmentId, file, "learn-check");
}

export async function uploadLearnFile(
  environmentId: EnvironmentId,
  file: File,
  purpose: "learn-check" | "learn-material",
  onProgress?: (progress: number) => void,
): Promise<LearnFileUploadResult> {
  const m = await getMessages();
  if (!canOperate(environmentId)) {
    return { ok: false, message: m(msg("This connection cannot upload attachments.")) };
  }
  const mimeType = file.type || "application/octet-stream";
  const result = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId,
      upload: {
        type: "file",
        purpose,
        name: file.name,
        mimeType,
        sizeBytes: file.size,
      },
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (signal) =>
            uploadBytes({ url, file, mimeType, signal, ...(onProgress ? { onProgress } : {}) }),
          catch: attachmentUploadError,
        }),
    }),
  );
  if (result.status === "uploaded") return { ok: true, attachmentId: result.attachmentId };
  if (result.attachmentId !== null) deletePendingUpload(environmentId, result.attachmentId);
  return {
    ok: false,
    message:
      result.step === "mint"
        ? m(msg("Upload could not start"))
        : result.step === "resolve-url"
          ? m(msg("Not connected"))
          : ((result.error instanceof Error ? errorDisplayMessage(result.error, m) : undefined) ??
            m(msg("Upload failed"))),
  };
}

/** Releases a check upload whatever became of the check; deleting twice is harmless. */
export function discardLearnCheckUpload(environmentId: EnvironmentId, attachmentId: string): void {
  deletePendingUpload(environmentId, attachmentId);
}
