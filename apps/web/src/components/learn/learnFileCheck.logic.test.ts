import { LEARN_CHECK_MAX_FILE_BYTES } from "@heurel/contracts/learn";
import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";

import type { BoundFileHandle } from "~/lib/browserCapabilities";
import type { LearnCallResult } from "~/rpc/learn";

import {
  learnFileBindingKey,
  learnFileCheckAccept,
  type LearnFileUploadResult,
  pickLearnFileHandle,
  pickReadableLearnFile,
  readBoundLearnFile,
  runLearnFileCheck,
} from "./learnFileCheck.logic";

const node = (
  reasonCode?: "file_missing" | "assertion_failed",
  output = "",
  ranAt = "2026-12-06T00:00:00.000Z",
): LearnNodeDocument => ({
  courseId: "orders",
  slug: "order-totals",
  title: "Order totals",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "", sheet: "", cue: "" },
  baseMaterial: "",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 0,
  hints: [],
  fileCheck: {
    path: "exercises/orders.xlsx",
    assertions: [{ kind: "text-contains", text: "Total" }],
  },
  lastCheck: {
    passed: reasonCode === undefined,
    exitCode: null,
    output,
    truncated: false,
    usedDirenv: false,
    ranAt,
    verifier: "file",
    ...(reasonCode === undefined ? {} : { reasonCode }),
  },
});

const workbook = (size = 3) => new File([new Uint8Array(size)], "orders.xlsx");

const harness = (check: (attachmentId: string) => Promise<LearnCallResult<LearnNodeDocument>>) => {
  const upload = vi.fn(async (_file: File): Promise<LearnFileUploadResult> => ({
    ok: true,
    attachmentId: "pending_learn-1",
  }));
  const discard = vi.fn<(attachmentId: string) => void>();
  return { upload, discard, check: vi.fn(check), previousRanAt: undefined };
};

describe("runLearnFileCheck", () => {
  it("grades the upload and then releases it", async () => {
    const deps = harness(async () => ({ ok: true, data: node() }));
    expect(await runLearnFileCheck({ file: workbook(), ...deps })).toEqual({
      status: "checked",
      node: node(),
    });
    expect(deps.check).toHaveBeenCalledWith("pending_learn-1");
    expect(deps.discard).toHaveBeenCalledWith("pending_learn-1");
  });

  // W10
  it("refuses a file over 16 MiB before minting anything", async () => {
    const deps = harness(async () => ({ ok: true, data: node() }));
    expect(
      await runLearnFileCheck({ file: workbook(LEARN_CHECK_MAX_FILE_BYTES + 1), ...deps }),
    ).toEqual({ status: "too-large" });
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.discard).not.toHaveBeenCalled();
  });

  it("releases the upload when the check fails, throws, or the server is too old", async () => {
    const failed = harness(async () => ({ ok: false, code: "unavailable", message: "Offline" }));
    expect(await runLearnFileCheck({ file: workbook(), ...failed })).toEqual({
      status: "failed",
      message: "Offline",
    });
    expect(failed.discard).toHaveBeenCalledOnce();

    const thrown = harness(async () => {
      throw new Error("socket closed");
    });
    await expect(runLearnFileCheck({ file: workbook(), ...thrown })).rejects.toThrow(
      "socket closed",
    );
    expect(thrown.discard).toHaveBeenCalledOnce();

    const outdated = harness(async () => ({ ok: true, data: node("file_missing") }));
    expect(
      await runLearnFileCheck({
        file: workbook(),
        ...outdated,
        previousRanAt: "2026-12-06T00:00:00.000Z",
      }),
    ).toEqual({ status: "server-outdated" });
    expect(outdated.discard).toHaveBeenCalledOnce();
  });

  it("tells an older server's miss from a current server's lost upload", async () => {
    const previousRanAt = "2026-12-05T00:00:00.000Z";
    const later = "2026-12-06T00:00:00.000Z";
    const workspaceMiss = harness(async () => ({
      ok: true,
      data: node("file_missing", "exercises/orders.xlsx is not in the workspace yet.", later),
    }));
    expect(await runLearnFileCheck({ file: workbook(), ...workspaceMiss, previousRanAt })).toEqual({
      status: "server-outdated",
    });

    const gone = node("file_missing", "The uploaded file is gone; upload it again.", later);
    const lostUpload = harness(async () => ({ ok: true, data: gone }));
    expect(await runLearnFileCheck({ file: workbook(), ...lostUpload, previousRanAt })).toEqual({
      status: "checked",
      node: gone,
    });
    expect(lostUpload.discard).toHaveBeenCalledOnce();
  });

  it("reports a failed upload without checking", async () => {
    const deps = harness(async () => ({ ok: true, data: node() }));
    deps.upload.mockResolvedValueOnce({ ok: false, message: "Not connected" });
    expect(await runLearnFileCheck({ file: workbook(), ...deps })).toEqual({
      status: "failed",
      message: "Not connected",
    });
    expect(deps.check).not.toHaveBeenCalled();
  });
});

const domError = (name: string) => Object.assign(new Error(name), { name });

// W8′
describe("readBoundLearnFile", () => {
  it("re-reads the bound file, and gives up on a stale or withdrawn handle", async () => {
    const file = workbook();
    expect(await readBoundLearnFile({ name: "orders.xlsx", getFile: async () => file })).toBe(file);

    for (const name of ["NotFoundError", "NotReadableError", "NotAllowedError"]) {
      const stale: BoundFileHandle = {
        name: "orders.xlsx",
        getFile: () => Promise.reject(domError(name)),
      };
      expect(await readBoundLearnFile(stale)).toBeNull();
    }
    await expect(
      readBoundLearnFile({ name: "x", getFile: () => Promise.reject(new TypeError("bug")) }),
    ).rejects.toThrow("bug");
  });

  it("asks for read access again before reading, and stops if the learner declines", async () => {
    const getFile = vi.fn(async () => workbook());
    const requestPermission = vi.fn(async (): Promise<PermissionState> => "denied");
    expect(
      await readBoundLearnFile({
        name: "orders.xlsx",
        getFile,
        queryPermission: async () => "prompt",
        requestPermission,
      }),
    ).toBeNull();
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(getFile).not.toHaveBeenCalled();
  });
});

describe("pickLearnFileHandle", () => {
  it("offers the node's file type and treats a cancelled picker as no file", async () => {
    const handle: BoundFileHandle = { name: "orders.xlsx", getFile: async () => workbook() };
    const picker = vi.fn(async () => [handle]);
    expect(await pickLearnFileHandle(picker, "exercises/orders.xlsx")).toBe(handle);
    expect(picker).toHaveBeenCalledWith({
      multiple: false,
      types: [{ accept: { "application/octet-stream": [".xlsx"] } }],
    });
    expect(
      await pickLearnFileHandle(() => Promise.reject(domError("AbortError")), "orders.xlsx"),
    ).toBeNull();
    expect(learnFileCheckAccept("deck/Slides.PPTX")).toBe(".pptx");
  });

  it("keys bindings by environment, course and node", () => {
    const key = (nodeSlug: string) =>
      learnFileBindingKey({ environmentId: "env", courseId: "orders", nodeSlug });
    expect(key("a")).not.toBe(key("b"));
  });
});

describe("pickReadableLearnFile", () => {
  const options = { checkPath: "exercises/orders.xlsx", fallbackMessage: "Unreadable" };

  it("reads the bound file without opening the picker", async () => {
    const file = workbook();
    const handle: BoundFileHandle = { name: "orders.xlsx", getFile: async () => file };
    const picker = vi.fn(async () => [handle]);
    const onStaleHandle = vi.fn();
    expect(
      await pickReadableLearnFile({ ...options, picker, current: handle, onStaleHandle }),
    ).toEqual({ status: "ready", handle, file });
    expect(picker).not.toHaveBeenCalled();
    expect(onStaleHandle).not.toHaveBeenCalled();
  });

  it("drops a stale handle and asks once more, or reports a cancel", async () => {
    const stale: BoundFileHandle = {
      name: "orders.xlsx",
      getFile: () => Promise.reject(domError("NotFoundError")),
    };
    const file = workbook();
    const fresh: BoundFileHandle = { name: "orders.xlsx", getFile: async () => file };
    const onStaleHandle = vi.fn();
    expect(
      await pickReadableLearnFile({
        ...options,
        picker: async () => [fresh],
        current: stale,
        onStaleHandle,
      }),
    ).toEqual({ status: "ready", handle: fresh, file });
    expect(onStaleHandle).toHaveBeenCalledOnce();

    expect(
      await pickReadableLearnFile({
        ...options,
        picker: () => Promise.reject(domError("AbortError")),
        current: stale,
        onStaleHandle,
      }),
    ).toEqual({ status: "cancelled" });
  });

  it("turns a failure into a message instead of throwing", async () => {
    const broken: BoundFileHandle = {
      name: "orders.xlsx",
      getFile: () => Promise.reject(new Error("Disk on fire")),
    };
    expect(
      await pickReadableLearnFile({
        ...options,
        picker: async () => [broken],
        current: undefined,
        onStaleHandle: () => {},
      }),
    ).toEqual({ status: "error", message: "Disk on fire" });
    expect(
      await pickReadableLearnFile({
        ...options,
        picker: () => Promise.reject("not an error"),
        current: undefined,
        onStaleHandle: () => {},
      }),
    ).toEqual({ status: "error", message: "Unreadable" });
  });
});
