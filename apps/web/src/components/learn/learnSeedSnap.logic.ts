import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { ChatAttachment } from "@heurel/contracts/chatAttachment";
import type {
  DesktopLearnCaptureTargetResult,
  DesktopLearnTargetLockInput,
} from "@heurel/contracts/ipc";

import type { ComposerImageAttachment } from "~/composerDraftStore";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  releaseDraftAttachment,
  startAttachmentUpload,
} from "~/lib/attachmentUploadQueue";

import { learnCaptureToComposerImage } from "./learnTutor.logic";

/** Uploads one composer image to the environment, or null when the upload did not finish. */
export async function uploadLearnSnapImage(
  environmentId: EnvironmentId,
  image: ComposerImageAttachment,
): Promise<ReadonlyArray<ChatAttachment> | null> {
  startAttachmentUpload({ environmentId, image });
  await awaitAttachmentUploads([image.id]);
  const uploaded = getUploadedAttachments({ environmentId, images: [image] });
  if (uploaded === null) releaseDraftAttachment(image);
  return uploaded;
}

/**
 * Attaches a new course's picked window and returns the one seed snap the course starts from.
 * The learner chose that exact window in "Coach me on what's open", so it is captured once with
 * no further prompt. Without a desktop host, a pinned window, or a working capture and upload,
 * this yields no attachment and the course is generated from the prompt alone.
 */
export async function attachLearnCourseTarget(input: {
  readonly targetLock: DesktopLearnTargetLockInput | undefined;
  /** False outside the desktop app, where capturing would open the browser's screen picker. */
  readonly canCapture: boolean;
  readonly attach: (lock: DesktopLearnTargetLockInput) => Promise<unknown>;
  readonly capture: () => Promise<DesktopLearnCaptureTargetResult>;
  readonly upload: (
    image: ComposerImageAttachment,
  ) => Promise<ReadonlyArray<ChatAttachment> | null>;
}): Promise<ReadonlyArray<ChatAttachment>> {
  const lock = input.targetLock;
  if (lock === undefined) return [];
  try {
    await input.attach(lock);
    if (!input.canCapture || lock.windowId === undefined) return [];
    const image = learnCaptureToComposerImage(await input.capture());
    if (image === null) return [];
    return (await input.upload(image)) ?? [];
  } catch {
    return [];
  }
}
