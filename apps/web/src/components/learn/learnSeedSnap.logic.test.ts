import type { ChatAttachment } from "@heurel/contracts/chatAttachment";
import type { DesktopLearnCaptureTargetResult } from "@heurel/contracts/ipc";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ComposerImageAttachment } from "~/composerDraftStore";

import { attachLearnCourseTarget } from "./learnSeedSnap.logic";

const SOURCE = {
  kind: "snap-shot",
  capturedAt: "2026-12-08T00:00:00.000Z",
  appName: "Excel",
  windowTitle: "Budget.xlsx - Excel",
} as unknown as NonNullable<DesktopLearnCaptureTargetResult["source"]>;

const CAPTURE: DesktopLearnCaptureTargetResult = {
  captured: true,
  dataUrl: `data:image/jpeg;base64,${btoa("jpeg-bytes")}`,
  mimeType: "image/jpeg",
  imageSize: { width: 800, height: 600 },
  appName: "Excel",
  source: SOURCE,
};

const UPLOADED = [{ type: "image", id: "seed-1" }] as unknown as ReadonlyArray<ChatAttachment>;

function harness(overrides: Partial<Parameters<typeof attachLearnCourseTarget>[0]> = {}) {
  const attach = vi.fn(async () => {});
  const capture = vi.fn(async () => CAPTURE);
  const upload = vi.fn(
    async (_image: ComposerImageAttachment): Promise<ReadonlyArray<ChatAttachment> | null> =>
      UPLOADED,
  );
  return {
    attach,
    capture,
    upload,
    run: () =>
      attachLearnCourseTarget({
        targetLock: { appName: "Excel", windowId: "hwnd:42", processId: 7 },
        canCapture: true,
        attach,
        capture,
        upload,
        ...overrides,
      }),
  };
}

describe("attachLearnCourseTarget", () => {
  it("attaches the picked window and uploads one seed snap carrying its source", async () => {
    const h = harness();
    await expect(h.run()).resolves.toBe(UPLOADED);
    expect(h.attach).toHaveBeenCalledExactlyOnceWith({
      appName: "Excel",
      windowId: "hwnd:42",
      processId: 7,
    });
    expect(h.capture).toHaveBeenCalledOnce();
    const [image] = h.upload.mock.calls[0]!;
    expect(image).toMatchObject({
      type: "image",
      mimeType: "image/jpeg",
      source: SOURCE,
    });
  });

  it("does nothing without a picked window", async () => {
    const h = harness({ targetLock: undefined });
    await expect(h.run()).resolves.toEqual([]);
    expect(h.attach).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
  });

  it("attaches but never captures outside the desktop app or without a pinned window", async () => {
    for (const overrides of [
      { canCapture: false },
      { targetLock: { appName: "Excel" } },
    ] as const) {
      const h = harness(overrides);
      await expect(h.run()).resolves.toEqual([]);
      expect(h.attach).toHaveBeenCalledOnce();
      expect(h.capture).not.toHaveBeenCalled();
    }
  });

  it("falls back to no attachment when capture or upload is unavailable", async () => {
    const refused = harness({
      capture: async () => ({ captured: false, reason: "no-target" }),
    });
    await expect(refused.run()).resolves.toEqual([]);
    expect(refused.upload).not.toHaveBeenCalled();

    const throwing = harness({
      capture: async () => {
        throw new Error("capture crashed");
      },
    });
    await expect(throwing.run()).resolves.toEqual([]);

    const unfinished = harness({ upload: async () => null });
    await expect(unfinished.run()).resolves.toEqual([]);

    const failedAttach = harness({
      attach: async () => {
        throw new Error("host gone");
      },
    });
    await expect(failedAttach.run()).resolves.toEqual([]);
  });
});
