import { scopeThreadRef } from "@heurel/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { getMessages, msg } from "gt-react";
import { thrownErrorMessage, translatableError } from "@heurel/client-runtime/errors";
import { create } from "zustand";

import { toastManager } from "~/components/ui/toast";
import {
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { randomUUID } from "~/lib/utils";

import { LEARN_SNAP_PROMPTS, stageLearnCheckPrompt } from "./learnTutor.logic";

export const LEARN_WINDOW_SNAP_MAX_EDGE = 1_600;
const LEARN_WINDOW_SNAP_JPEG_QUALITY = 0.8;
export const LEARN_WINDOW_SNAP_TIMEOUT_MS = 2_000;

export interface LearnWindowSnapSize {
  readonly width: number;
  readonly height: number;
}

export interface LearnWindowSnapImage {
  readonly kind: "captured";
  readonly file: File;
  readonly dataUrl: string;
  readonly mimeType: "image/jpeg";
  readonly imageSize: LearnWindowSnapSize;
  readonly displaySurface: string | undefined;
  readonly isMonitorSurface: boolean;
}

export type LearnWindowSnapResult =
  | LearnWindowSnapImage
  | { readonly kind: "cancelled" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "error"; readonly message: string };

export interface LearnBrowserSnapMeta {
  readonly displaySurface: string | undefined;
  readonly isMonitorSurface: boolean;
}

interface CaptureControllerLike {
  setFocusBehavior?: (behavior: "focus-captured-surface" | "no-focus-change") => void;
}

type CaptureControllerConstructor = new () => CaptureControllerLike;

interface DisplayMediaVideoConstraints extends MediaTrackConstraints {
  readonly displaySurface?: "window" | "browser" | "monitor" | "application";
}

interface DisplayMediaOptionsWithController extends DisplayMediaStreamOptions {
  readonly video?: boolean | DisplayMediaVideoConstraints;
  readonly controller?: CaptureControllerLike;
  readonly selfBrowserSurface?: "include" | "exclude";
}

/** Resizes frame dimensions to fit within `maxEdge` on the long edge while preserving aspect ratio. */
export function fitLearnWindowSnapSize(
  width: number,
  height: number,
  maxEdge = LEARN_WINDOW_SNAP_MAX_EDGE,
): LearnWindowSnapSize {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function readCaptureController(): CaptureControllerConstructor | undefined {
  const ctor: unknown = Reflect.get(globalThis, "CaptureController");
  return typeof ctor === "function" ? (ctor as CaptureControllerConstructor) : undefined;
}

function isUserCancellationError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) return false;
  const name = (error as { readonly name: unknown }).name;
  return name === "NotAllowedError" || name === "AbortError";
}

function readDisplaySurface(track: MediaStreamTrack | undefined): string | undefined {
  if (track === undefined || typeof track.getSettings !== "function") return undefined;
  try {
    const settings = track.getSettings();
    const surface: unknown = Reflect.get(settings, "displaySurface");
    return typeof surface === "string" ? surface : undefined;
  } catch {
    return undefined;
  }
}

function waitForFirstVideoFrame(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let rafId: number | null = null;
    let rvfcId: number | null = null;

    const cleanup = () => {
      clearTimeout(timeoutId);
      video.removeEventListener("loadeddata", onLoadedData);
      video.removeEventListener("resize", onLoadedData);
      video.removeEventListener("error", onError);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (rvfcId !== null) {
        if (typeof video.cancelVideoFrameCallback === "function") {
          video.cancelVideoFrameCallback(rvfcId);
        }
        rvfcId = null;
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const onError = () => {
      fail(translatableError(msg("The captured video stream failed to load.")));
    };

    const scheduleFrameAfterData = () => {
      if (settled || rafId !== null) return;
      if (video.videoWidth <= 0 || video.videoHeight <= 0) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        finish();
      });
    };

    const onLoadedData = () => {
      scheduleFrameAfterData();
    };

    const timeoutId = setTimeout(() => {
      fail(translatableError(msg("Timed out waiting for a frame from the captured window.")));
    }, timeoutMs);

    video.addEventListener("error", onError, { once: true });

    if (typeof video.requestVideoFrameCallback === "function") {
      rvfcId = video.requestVideoFrameCallback(() => {
        rvfcId = null;
        finish();
      });
      return;
    }

    // Fallback when requestVideoFrameCallback is absent: loadeddata + non-zero dimensions + one rAF.
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
      scheduleFrameAfterData();
      return;
    }
    video.addEventListener("loadeddata", onLoadedData);
    video.addEventListener("resize", onLoadedData);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(translatableError(msg("Could not read the captured window image.")));
    };
    reader.onerror = () =>
      reject(reader.error ?? translatableError(msg("Could not read the captured window image.")));
    reader.readAsDataURL(blob);
  });
}

async function encodeVideoFrameToJpeg(
  video: HTMLVideoElement,
  imageSize: LearnWindowSnapSize,
): Promise<{ readonly file: File; readonly dataUrl: string } | null> {
  const canvas = document.createElement("canvas");
  canvas.width = imageSize.width;
  canvas.height = imageSize.height;
  const context = canvas.getContext("2d");
  if (context === null) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(video, 0, 0, imageSize.width, imageSize.height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", LEARN_WINDOW_SNAP_JPEG_QUALITY),
  );
  if (blob === null || blob.size === 0) return null;
  const file = new File([blob], "window-snap.jpg", { type: "image/jpeg" });
  const dataUrl = await blobToDataUrl(blob);
  return { file, dataUrl };
}

/**
 * Captures a single window frame on demand via `getDisplayMedia`, encodes it to JPEG q80
 * at <= 1600 px long edge, and unconditionally stops every track before returning.
 */
export async function snapBrowserWindow(options?: {
  readonly timeoutMs?: number;
  readonly maxEdge?: number;
}): Promise<LearnWindowSnapResult> {
  const m = await getMessages();
  if (
    typeof navigator === "undefined" ||
    navigator === null ||
    typeof navigator.mediaDevices?.getDisplayMedia !== "function"
  ) {
    return { kind: "unsupported" };
  }

  // Call setFocusBehavior BEFORE getDisplayMedia: a post-resolve call throws on monitor surfaces
  // or after the browser's grace window.
  let controller: CaptureControllerLike | undefined;
  const CaptureControllerCtor = readCaptureController();
  if (CaptureControllerCtor !== undefined) {
    try {
      controller = new CaptureControllerCtor();
    } catch {
      controller = undefined;
    }
    if (controller?.setFocusBehavior !== undefined) {
      try {
        controller.setFocusBehavior("no-focus-change");
      } catch {
        // Optional hint; fall back to default focus behavior if unsupported.
      }
    }
  }

  const constraints: DisplayMediaOptionsWithController = {
    video: { displaySurface: "window" },
    audio: false,
    selfBrowserSurface: "exclude",
    ...(controller !== undefined ? { controller } : {}),
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  } catch (error) {
    if (isUserCancellationError(error)) return { kind: "cancelled" };
    return {
      kind: "error",
      message:
        (error instanceof Error && error.message ? thrownErrorMessage(error, m) : null) ??
        m(msg("Could not capture the window.")),
    };
  }

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;

  try {
    const videoTrack = stream.getVideoTracks()[0] ?? stream.getTracks()[0];
    const displaySurface = readDisplaySurface(videoTrack);

    video.srcObject = stream;
    void Promise.resolve(video.play?.()).catch(() => undefined);

    await waitForFirstVideoFrame(video, options?.timeoutMs ?? LEARN_WINDOW_SNAP_TIMEOUT_MS);

    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      return { kind: "error", message: m(msg("The captured window produced an empty frame.")) };
    }

    const imageSize = fitLearnWindowSnapSize(
      sourceWidth,
      sourceHeight,
      options?.maxEdge ?? LEARN_WINDOW_SNAP_MAX_EDGE,
    );
    const encoded = await encodeVideoFrameToJpeg(video, imageSize);
    if (encoded === null) {
      return { kind: "error", message: m(msg("Could not encode the captured window.")) };
    }

    return {
      kind: "captured",
      file: encoded.file,
      dataUrl: encoded.dataUrl,
      mimeType: "image/jpeg",
      imageSize,
      displaySurface,
      isMonitorSurface: displaySurface === "monitor",
    };
  } catch (error) {
    if (isUserCancellationError(error)) return { kind: "cancelled" };
    return {
      kind: "error",
      message:
        (error instanceof Error && error.message ? thrownErrorMessage(error, m) : null) ??
        m(msg("Could not capture the window.")),
    };
  } finally {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Keep stopping every remaining track even if one throws.
      }
    }
    video.srcObject = null;
  }
}

/** Converts a browser window snap into a plain composer image attachment (no desktop `source`). */
function learnWindowSnapToComposerImage(
  snap: LearnWindowSnapImage,
  id: string = randomUUID(),
): ComposerImageAttachment {
  return {
    type: "image",
    id,
    name: snap.file.name,
    mimeType: snap.mimeType,
    sizeBytes: snap.file.size,
    previewUrl: snap.dataUrl,
    file: snap.file,
  };
}

// Non-persisted in-memory metadata so the tutor composer knows which plain draft images came from
// browser window snap and whether any captured an entire monitor.
const useLearnBrowserSnapStore = create<{
  readonly snapsByImageId: Readonly<Record<string, LearnBrowserSnapMeta>>;
}>()(() => ({ snapsByImageId: {} }));

const pendingMetaByDataUrl = new Map<string, LearnBrowserSnapMeta>();
const MAX_PENDING_META = 8;

export function rememberBrowserSnapMetaForDataUrl(
  dataUrl: string,
  meta: LearnBrowserSnapMeta,
): void {
  if (pendingMetaByDataUrl.size >= MAX_PENDING_META) {
    const oldest = pendingMetaByDataUrl.keys().next().value;
    if (oldest !== undefined) pendingMetaByDataUrl.delete(oldest);
  }
  pendingMetaByDataUrl.set(dataUrl, meta);
}

export function consumeBrowserSnapMetaForDataUrl(
  dataUrl: string,
): LearnBrowserSnapMeta | undefined {
  const meta = pendingMetaByDataUrl.get(dataUrl);
  if (meta !== undefined) pendingMetaByDataUrl.delete(dataUrl);
  return meta;
}

export function registerLearnBrowserSnap(imageId: string, meta: LearnBrowserSnapMeta): void {
  useLearnBrowserSnapStore.setState((state) => ({
    snapsByImageId: { ...state.snapsByImageId, [imageId]: meta },
  }));
}

export function clearLearnBrowserSnaps(): void {
  pendingMetaByDataUrl.clear();
  useLearnBrowserSnapStore.setState({ snapsByImageId: {} });
}

export function useLearnBrowserSnaps(): Readonly<Record<string, LearnBrowserSnapMeta>> {
  return useLearnBrowserSnapStore((state) => state.snapsByImageId);
}

/** Lands a browser window snap in a composer draft and optionally stages "Check this step" without sending. */
export function attachLearnWindowSnapToDraft(
  target: ComposerThreadTarget,
  snap: LearnWindowSnapImage,
  options?: { readonly checkStep?: boolean; readonly id?: string },
): ComposerImageAttachment | null {
  const image = learnWindowSnapToComposerImage(snap, options?.id);
  const store = useComposerDraftStore.getState();
  if (!store.addImage(target, image)) return null;
  registerLearnBrowserSnap(image.id, {
    displaySurface: snap.displaySurface,
    isMonitorSurface: snap.isMonitorSurface,
  });
  if (options?.checkStep === true) {
    store.setPrompt(
      target,
      stageLearnCheckPrompt(store.getComposerDraft(target)?.prompt ?? "", LEARN_SNAP_PROMPTS.check),
    );
  }
  return image;
}

/** Captures a browser window and stages it in the tutor draft for "Check this step" (never auto-sends). */
export async function captureLearnWindowSnapForCheck(input: {
  readonly environmentId: EnvironmentId;
  readonly ensureTutorThread: () => Promise<ThreadId | null>;
  readonly onLanded: () => void;
}): Promise<boolean> {
  const m = await getMessages();
  const result = await snapBrowserWindow();
  if (result.kind === "cancelled") return false;
  if (result.kind !== "captured") {
    toastManager.add({
      type: "error",
      title: m(msg("Snap failed")),
      description:
        result.kind === "error"
          ? result.message
          : m(msg("This browser cannot capture a window here.")),
    });
    return false;
  }
  const threadId = await input.ensureTutorThread();
  if (threadId === null) return false;
  const target = scopeThreadRef(input.environmentId, threadId);
  if (attachLearnWindowSnapToDraft(target, result, { checkStep: true }) === null) {
    toastManager.add({
      type: "warning",
      title: m(msg("Snap not attached")),
      description: m(msg("Remove an attachment, then snap again.")),
    });
    return false;
  }
  input.onLanded();
  return true;
}
