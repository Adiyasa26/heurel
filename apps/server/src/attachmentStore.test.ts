// oxlint-disable effecttsgo/node-builtin-import -- builds temp attachment directories and backdates file mtimes synchronously around each case
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { extractedTextPath } from "./attachmentPaths.ts";
import {
  chatAttachmentStableKey,
  createAttachmentId,
  createDeterministicAttachmentId,
  createPendingAttachmentId,
  planAttachmentClaim,
  parseThreadSegmentFromAttachmentId,
  PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
  PENDING_LEARN_MAX_AGE_MS,
  sweepStalePendingAttachments,
  threadHtmlRenderAttachmentIds,
  toSafeThreadAttachmentSegment,
} from "./attachmentStore.ts";

describe("attachmentStore", () => {
  it("derives stable attachment ids for idempotent message retries", () => {
    const first = createDeterministicAttachmentId("thread-1", "message-1:0");
    const retry = createDeterministicAttachmentId("thread-1", "message-1:0");
    const next = createDeterministicAttachmentId("thread-1", "message-1:1");

    expect(first).toBe(retry);
    expect(next).not.toBe(first);
    expect(first && parseThreadSegmentFromAttachmentId(first)).toBe("thread-1");
  });

  it("gives a queued edit's new image its own id instead of an earlier image's", () => {
    const imageA = new Uint8Array([1, 2, 3]);
    const imageB = new Uint8Array([4, 5, 6]);
    const sent = createDeterministicAttachmentId(
      "thread-1",
      chatAttachmentStableKey("message-1", 0, imageA),
    );
    const retried = createDeterministicAttachmentId(
      "thread-1",
      chatAttachmentStableKey("message-1", 0, imageA),
    );
    const edited = createDeterministicAttachmentId(
      "thread-1",
      chatAttachmentStableKey("message-1", 0, imageB),
    );

    expect(retried).toBe(sent);
    expect(edited).not.toBe(sent);
  });

  it("rejects thread-owned attachments even when thread segments collide", () => {
    const attachmentsDir = NodeFS.mkdtempSync(
      NodePath.join(NodeOS.tmpdir(), "t3code-attachment-ownership-"),
    );
    try {
      const attachmentId = "a-b-00000000-0000-4000-8000-000000000003";
      NodeFS.writeFileSync(NodePath.join(attachmentsDir, `${attachmentId}.png`), "pixels");

      expect(planAttachmentClaim({ attachmentsDir, threadId: "a b", attachmentId })).toEqual({
        ok: false,
        reason: "attachment must be a pending upload",
      });
    } finally {
      NodeFS.rmSync(attachmentsDir, { recursive: true, force: true });
    }
  });

  it("removes expired pending and partial files without touching thread attachments", () => {
    const attachmentsDir = NodeFS.mkdtempSync(
      NodePath.join(NodeOS.tmpdir(), "t3code-attachment-sweep-"),
    );
    try {
      const now = 1_800_000_000_000;
      const oldTimeSeconds = (now - 2 * 24 * 60 * 60 * 1000) / 1000;
      const uuid = "00000000-0000-4000-8000-000000000002";
      const pendingPath = NodePath.join(attachmentsDir, `pending-${uuid}.png`);
      const pendingFilePath = NodePath.join(attachmentsDir, `pending-${uuid}-rtf.rtf`);
      const sidecarPath = extractedTextPath(pendingFilePath);
      const legacySidecarPath = `${pendingFilePath}.txt`;
      const threadPath = NodePath.join(attachmentsDir, `thread-1-${uuid}.png`);
      const partialPath = NodePath.join(attachmentsDir, `${uuid}.part`);
      for (const filePath of [
        pendingPath,
        pendingFilePath,
        sidecarPath,
        legacySidecarPath,
        threadPath,
        partialPath,
      ]) {
        NodeFS.writeFileSync(filePath, Buffer.from("pixels"));
        NodeFS.utimesSync(filePath, oldTimeSeconds, oldTimeSeconds);
      }

      expect(sweepStalePendingAttachments({ attachmentsDir, nowMs: now })).toEqual({ deleted: 5 });
      expect(NodeFS.existsSync(pendingPath)).toBe(false);
      expect(NodeFS.existsSync(pendingFilePath)).toBe(false);
      expect(NodeFS.existsSync(sidecarPath)).toBe(false);
      expect(NodeFS.existsSync(legacySidecarPath)).toBe(false);
      expect(NodeFS.existsSync(partialPath)).toBe(false);
      expect(NodeFS.existsSync(threadPath)).toBe(true);
    } finally {
      NodeFS.rmSync(attachmentsDir, { recursive: true, force: true });
    }
  });

  // S13′
  it("sweeps learn-check uploads after 15 minutes and keeps chat uploads of the same age", () => {
    const attachmentsDir = NodeFS.mkdtempSync(
      NodePath.join(NodeOS.tmpdir(), "t3code-attachment-learn-sweep-"),
    );
    try {
      const now = 1_800_000_000_000;
      const write = (name: string, ageMs: number) => {
        const filePath = NodePath.join(attachmentsDir, name);
        NodeFS.writeFileSync(filePath, Buffer.from("cells"));
        NodeFS.utimesSync(filePath, (now - ageMs) / 1000, (now - ageMs) / 1000);
        return filePath;
      };
      const expired = write(
        `${PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT}-00000000-0000-4000-8000-000000000004-xlsx.xlsx`,
        PENDING_LEARN_MAX_AGE_MS + 1,
      );
      const fresh = write(
        `${PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT}-00000000-0000-4000-8000-000000000005-xlsx.xlsx`,
        PENDING_LEARN_MAX_AGE_MS - 1_000,
      );
      const chat = write(
        `pending-00000000-0000-4000-8000-000000000006-xlsx.xlsx`,
        PENDING_LEARN_MAX_AGE_MS + 1,
      );

      expect(sweepStalePendingAttachments({ attachmentsDir, nowMs: now })).toEqual({ deleted: 1 });
      expect(NodeFS.existsSync(expired)).toBe(false);
      expect(NodeFS.existsSync(fresh)).toBe(true);
      expect(NodeFS.existsSync(chat)).toBe(true);
    } finally {
      NodeFS.rmSync(attachmentsDir, { recursive: true, force: true });
    }
  });

  // C1
  it("keeps learn-check uploads out of every thread", () => {
    const attachmentsDir = NodeFS.mkdtempSync(
      NodePath.join(NodeOS.tmpdir(), "t3code-attachment-learn-claim-"),
    );
    try {
      const attachmentId = createPendingAttachmentId(
        ".xlsx",
        PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
      );
      expect(parseThreadSegmentFromAttachmentId(attachmentId)).toBe("pending_learn");
      NodeFS.writeFileSync(NodePath.join(attachmentsDir, `${attachmentId}.xlsx`), "cells");

      expect(planAttachmentClaim({ attachmentsDir, threadId: "thread-1", attachmentId })).toEqual({
        ok: false,
        reason: "attachment must be a pending upload",
      });
      expect(toSafeThreadAttachmentSegment("pending_learn")).toBe("_pending_learn");
      expect(
        parseThreadSegmentFromAttachmentId(createAttachmentId("pending_learn", ".xlsx")!),
      ).toBe("_pending_learn");
    } finally {
      NodeFS.rmSync(attachmentsDir, { recursive: true, force: true });
    }
  });
});

describe("threadHtmlRenderAttachmentIds", () => {
  it("returns pages this thread published and skips other threads' and failed calls", () => {
    const own = createAttachmentId("thread-a", "html")!;
    const other = createAttachmentId("thread-b", "html")!;
    const render = (attachmentId: string, extra = {}) => ({
      toolName: "mcp__t3-code__html_render",
      output: [
        {
          type: "text",
          text: JSON.stringify({ htmlRender: { attachmentId, title: "x", height: 300 }, ...extra }),
        },
      ],
    });
    expect(
      threadHtmlRenderAttachmentIds("thread-a", [
        render(own),
        render(other),
        render(createAttachmentId("thread-a", "html")!, { isError: true }),
        { toolName: "mcp__t3-code__html_preview", output: render(own).output },
      ]),
    ).toEqual([own]);
  });
});
