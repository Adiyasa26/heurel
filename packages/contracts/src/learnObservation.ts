import * as Schema from "effect/Schema";

import { NonNegativeInt, ThreadId, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";

/** Input for subscribing a desktop Hands-On host to tutor observation requests for one thread. */
export const LearnObservationSubscribeInput = Schema.Struct({
  threadId: ThreadId,
});
/** A decoded {@link LearnObservationSubscribeInput}. */
export type LearnObservationSubscribeInput = typeof LearnObservationSubscribeInput.Type;

/** One server-to-desktop observation request asking to capture the locked target window. */
export const LearnObservationRequestEvent = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  threadId: ThreadId,
  reason: Schema.optional(TrimmedString.check(Schema.isMaxLength(300))),
});
/** A decoded {@link LearnObservationRequestEvent}. */
export type LearnObservationRequestEvent = typeof LearnObservationRequestEvent.Type;

/** Encoded JPEG screenshot carried in an observation snapshot response. */
export const LearnObservationScreenshotPayload = Schema.Struct({
  mimeType: Schema.Literal("image/jpeg"),
  dataBase64: Schema.String.check(Schema.isMaxLength(8_000_000)),
  width: NonNegativeInt,
  height: NonNegativeInt,
});
/** A decoded {@link LearnObservationScreenshotPayload}. */
export type LearnObservationScreenshotPayload = typeof LearnObservationScreenshotPayload.Type;

/** Outcome of a tutor-initiated observation snapshot request. */
export const LearnObservationStatus = Schema.Literals([
  "captured",
  "denied",
  "no-target",
  "unsupported",
  "unavailable",
  "expired",
]);
/** A decoded {@link LearnObservationStatus}. */
export type LearnObservationStatus = typeof LearnObservationStatus.Type;

/** Desktop-to-server reply settling an in-flight observation snapshot request. */
export const LearnObservationResponseInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  status: LearnObservationStatus,
  appName: Schema.optional(TrimmedString.check(Schema.isMaxLength(255))),
  windowTitle: Schema.optional(TrimmedString.check(Schema.isMaxLength(1_000))),
  accessibleText: Schema.optional(Schema.String.check(Schema.isMaxLength(64_000))),
  screenshot: Schema.optional(LearnObservationScreenshotPayload),
  askReason: Schema.optional(TrimmedString.check(Schema.isMaxLength(64))),
  error: Schema.optional(TrimmedString.check(Schema.isMaxLength(1_000))),
});
/** A decoded {@link LearnObservationResponseInput}. */
export type LearnObservationResponseInput = typeof LearnObservationResponseInput.Type;

/** Input to MCP `learn_request_snapshot` asking the desktop host for one target snapshot. */
export const LearnRequestSnapshotInput = Schema.Struct({
  reason: Schema.optional(TrimmedString.check(Schema.isMaxLength(300))),
});
/** A decoded {@link LearnRequestSnapshotInput}. */
export type LearnRequestSnapshotInput = typeof LearnRequestSnapshotInput.Type;
