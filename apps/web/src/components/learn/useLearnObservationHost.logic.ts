import type {
  DesktopLearnRequestObservationSnapshotInput,
  DesktopLearnRequestObservationSnapshotResult,
} from "@heurel/contracts/ipc";
import type {
  LearnObservationRequestEvent,
  LearnObservationResponseInput,
  LearnObservationScreenshotPayload,
} from "@heurel/contracts/learnObservation";

const JPEG_DATA_URL_PREFIX = /^data:image\/jpeg;base64,/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Contract bounds on {@link LearnObservationResponseInput}. A reply that breaks one fails schema
 * decode on the server and leaves the tutor waiting for the full request timeout instead.
 */
export const LEARN_OBSERVATION_RESPONSE_LIMITS = {
  appName: 255,
  windowTitle: 1_000,
  accessibleText: 64_000,
  askReason: 64,
  error: 1_000,
  screenshotBase64: 8_000_000,
} as const;

export const OVERSIZED_SCREENSHOT_ERROR = "Captured screenshot exceeded the 8 MB transfer limit.";
export const MALFORMED_SCREENSHOT_ERROR = "Captured screenshot was not valid JPEG data.";

/** Clips to `max` UTF-16 units without splitting a surrogate pair at the boundary. */
function clipText(value: string, max: number): string {
  if (value.length <= max) return value;
  const clipped = value.slice(0, max);
  const last = clipped.charCodeAt(clipped.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? clipped.slice(0, -1) : clipped;
}

function clipTrimmed(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;
  const clipped = clipText(value.trim(), max).trim();
  return clipped.length > 0 ? clipped : undefined;
}

function extractJpegPayload(
  result: DesktopLearnRequestObservationSnapshotResult,
): LearnObservationScreenshotPayload | "oversized" | "malformed" | undefined {
  const capture = result.capture;
  if (!capture?.captured || capture.dataUrl === undefined) return undefined;
  const dataBase64 = capture.dataUrl.replace(JPEG_DATA_URL_PREFIX, "");
  if (dataBase64.length === 0 || dataBase64 === capture.dataUrl) return undefined;
  if (dataBase64.length > LEARN_OBSERVATION_RESPONSE_LIMITS.screenshotBase64) return "oversized";
  if (!BASE64_PATTERN.test(dataBase64)) return "malformed";
  const width = Math.max(0, Math.round(capture.imageSize?.width ?? 0));
  const height = Math.max(0, Math.round(capture.imageSize?.height ?? 0));
  return {
    mimeType: "image/jpeg",
    dataBase64,
    width,
    height,
  };
}

/** Maps a desktop overlay snapshot result into the WS response payload expected by the broker. */
export function toLearnObservationResponse(
  requestId: string,
  result: DesktopLearnRequestObservationSnapshotResult,
): LearnObservationResponseInput {
  const limits = LEARN_OBSERVATION_RESPONSE_LIMITS;
  const capture = result.capture;
  const screenshot = result.status === "captured" ? extractJpegPayload(result) : undefined;
  if (screenshot === "oversized" || screenshot === "malformed") {
    const error =
      screenshot === "oversized" ? OVERSIZED_SCREENSHOT_ERROR : MALFORMED_SCREENSHOT_ERROR;
    return { requestId, status: "unavailable", error };
  }
  const appName = clipTrimmed(capture?.appName ?? capture?.source?.appName, limits.appName);
  const windowTitle = clipTrimmed(
    capture?.windowTitle ?? capture?.source?.windowTitle,
    limits.windowTitle,
  );
  const rawAccessibleText = capture?.source?.accessibleText;
  const accessibleText =
    rawAccessibleText === undefined
      ? undefined
      : clipText(rawAccessibleText, limits.accessibleText);
  const askReason = clipTrimmed(result.askReason, limits.askReason);
  const error = clipTrimmed(result.error, limits.error);
  return {
    requestId,
    status: result.status,
    ...(appName === undefined ? {} : { appName }),
    ...(windowTitle === undefined ? {} : { windowTitle }),
    ...(accessibleText !== undefined && accessibleText.length > 0 ? { accessibleText } : {}),
    ...(screenshot === undefined ? {} : { screenshot }),
    ...(askReason === undefined ? {} : { askReason }),
    ...(error === undefined ? {} : { error }),
  };
}

/** Executes one server observation request on the desktop host and sends its settled reply. */
export async function dispatchLearnObservationRequest(input: {
  readonly event: LearnObservationRequestEvent;
  readonly requestSnapshot: (
    request: DesktopLearnRequestObservationSnapshotInput,
  ) => Promise<DesktopLearnRequestObservationSnapshotResult>;
  readonly respond: (response: LearnObservationResponseInput) => Promise<void>;
}): Promise<void> {
  let response: LearnObservationResponseInput;
  try {
    const result = await input.requestSnapshot({
      requestId: input.event.requestId,
      threadId: input.event.threadId,
      ...(input.event.reason === undefined ? {} : { reason: input.event.reason }),
    });
    response = toLearnObservationResponse(input.event.requestId, result);
  } catch (error) {
    const message =
      error instanceof Error
        ? clipTrimmed(error.message, LEARN_OBSERVATION_RESPONSE_LIMITS.error)
        : undefined;
    response = {
      requestId: input.event.requestId,
      status: "unavailable",
      ...(message === undefined ? {} : { error: message }),
    };
  }
  try {
    await input.respond(response);
  } catch {
    // Disconnected or expired on the server; nothing to surface in the main window.
  }
}
