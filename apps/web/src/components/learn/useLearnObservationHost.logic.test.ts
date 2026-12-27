import { ThreadId } from "@heurel/contracts/baseSchemas";
import type { DesktopLearnRequestObservationSnapshotResult } from "@heurel/contracts/ipc";
import { LearnObservationResponseInput } from "@heurel/contracts/learnObservation";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  dispatchLearnObservationRequest,
  LEARN_OBSERVATION_RESPONSE_LIMITS,
  MALFORMED_SCREENSHOT_ERROR,
  OVERSIZED_SCREENSHOT_ERROR,
  toLearnObservationResponse,
} from "./useLearnObservationHost.logic";

const decodeResponse = Schema.decodeUnknownSync(LearnObservationResponseInput);

function capturedResult(
  overrides: Partial<NonNullable<DesktopLearnRequestObservationSnapshotResult["capture"]>> = {},
  result: Partial<DesktopLearnRequestObservationSnapshotResult> = {},
): DesktopLearnRequestObservationSnapshotResult {
  return {
    status: "captured",
    capture: {
      captured: true,
      dataUrl: `data:image/jpeg;base64,${btoa("jpeg-bytes")}`,
      imageSize: { width: 800.4, height: 599.6 },
      appName: "Excel",
      windowTitle: "Practice.xlsx - Excel",
      ...overrides,
    },
    ...result,
  } as DesktopLearnRequestObservationSnapshotResult;
}

describe("toLearnObservationResponse", () => {
  it("maps a capture into a schema-valid response", () => {
    const response = toLearnObservationResponse("req-1", capturedResult());
    expect(response).toMatchObject({
      requestId: "req-1",
      status: "captured",
      appName: "Excel",
      windowTitle: "Practice.xlsx - Excel",
      screenshot: { mimeType: "image/jpeg", width: 800, height: 600 },
    });
    expect(() => decodeResponse(response)).not.toThrow();
  });

  it("clips every text field to its contract bound so the server never rejects the reply", () => {
    const limits = LEARN_OBSERVATION_RESPONSE_LIMITS;
    const response = toLearnObservationResponse(
      "req-2",
      capturedResult(
        {
          appName: "A".repeat(limits.appName + 50),
          windowTitle: "T".repeat(limits.windowTitle + 50),
          source: {
            appName: "ignored",
            accessibleText: "x".repeat(limits.accessibleText + 500),
          },
        } as Partial<NonNullable<DesktopLearnRequestObservationSnapshotResult["capture"]>>,
        {
          askReason: "r".repeat(limits.askReason + 10),
          error: "e".repeat(limits.error + 10),
        } as Partial<DesktopLearnRequestObservationSnapshotResult>,
      ),
    );
    expect(response.appName).toHaveLength(limits.appName);
    expect(response.windowTitle).toHaveLength(limits.windowTitle);
    expect(response.accessibleText).toHaveLength(limits.accessibleText);
    expect(response.askReason).toHaveLength(limits.askReason);
    expect(response.error).toHaveLength(limits.error);
    expect(() => decodeResponse(response)).not.toThrow();
  });

  it("never splits a surrogate pair at the clip boundary", () => {
    const limit = LEARN_OBSERVATION_RESPONSE_LIMITS.appName;
    const response = toLearnObservationResponse(
      "req-3",
      capturedResult({ appName: `${"a".repeat(limit - 1)}😀tail` }),
    );
    expect(response.appName).toBe("a".repeat(limit - 1));
  });

  it("degrades a screenshot over the 8 MB transfer limit to unavailable", () => {
    const huge = "A".repeat(LEARN_OBSERVATION_RESPONSE_LIMITS.screenshotBase64 + 4);
    const response = toLearnObservationResponse(
      "req-4",
      capturedResult({ dataUrl: `data:image/jpeg;base64,${huge}` }),
    );
    expect(response).toEqual({
      requestId: "req-4",
      status: "unavailable",
      error: OVERSIZED_SCREENSHOT_ERROR,
    });
    expect(() => decodeResponse(response)).not.toThrow();
  });

  it("degrades malformed base64 to unavailable", () => {
    const response = toLearnObservationResponse(
      "req-5",
      capturedResult({ dataUrl: "data:image/jpeg;base64,not base64!!" }),
    );
    expect(response).toEqual({
      requestId: "req-5",
      status: "unavailable",
      error: MALFORMED_SCREENSHOT_ERROR,
    });
  });

  it("drops blank optional fields", () => {
    const response = toLearnObservationResponse("req-6", {
      status: "denied",
      askReason: "   ",
      error: "  ",
    } as unknown as DesktopLearnRequestObservationSnapshotResult);
    expect(response).toEqual({ requestId: "req-6", status: "denied" });
  });
});

describe("dispatchLearnObservationRequest", () => {
  const event = { requestId: "req-7", threadId: ThreadId.make("thread-1"), reason: "Check C2" };

  it("replies unavailable with a clipped error when the desktop host throws", async () => {
    const respond = vi.fn(async () => {});
    await dispatchLearnObservationRequest({
      event,
      requestSnapshot: async () => {
        throw new Error("x".repeat(LEARN_OBSERVATION_RESPONSE_LIMITS.error + 100));
      },
      respond,
    });
    const response = (respond.mock.calls[0] as unknown as [LearnObservationResponseInput])[0];
    expect(response.status).toBe("unavailable");
    expect(response.error).toHaveLength(LEARN_OBSERVATION_RESPONSE_LIMITS.error);
    expect(() => decodeResponse(response)).not.toThrow();
  });

  it("forwards the request reason and swallows a failed respond", async () => {
    const requestSnapshot = vi.fn(async () => capturedResult());
    await expect(
      dispatchLearnObservationRequest({
        event,
        requestSnapshot,
        respond: async () => {
          throw new Error("expired");
        },
      }),
    ).resolves.toBeUndefined();
    expect(requestSnapshot).toHaveBeenCalledWith({
      requestId: "req-7",
      threadId: "thread-1",
      reason: "Check C2",
    });
  });
});
