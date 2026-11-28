import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { HostToPaneMessage, PaneToHostMessage } from "./hostBridge.ts";
import { LearnPatchOp, LearnProposePatchInput, LearnSlug } from "./learn.ts";

const accepts = (decode: (value: unknown) => Exit.Exit<unknown, unknown>, value: unknown) =>
  Exit.isSuccess(decode(value));
const slug = Schema.decodeUnknownExit(LearnSlug);
const patchOp = Schema.decodeUnknownExit(LearnPatchOp);
const proposal = Schema.decodeUnknownExit(LearnProposePatchInput);
const hostMessage = Schema.decodeUnknownExit(HostToPaneMessage);
const paneMessage = Schema.decodeUnknownExit(PaneToHostMessage);

describe("learn contracts", () => {
  it("accepts only semantic slugs that cannot name a path", () => {
    for (const value of ["type-narrowing", "a", "2d-geometry", "es2025"]) {
      expect(accepts(slug, value), value).toBe(true);
    }
    for (const value of ["01-intro", "42", "../x", "a/b", "A", "a--b", "-a", "a-", "", "a\0"]) {
      expect(accepts(slug, value), value).toBe(false);
    }
  });

  it("decodes each patch op by its tag and refuses unknown ones", () => {
    expect(accepts(patchOp, { op: "insert", markdown: "x", position: "after" })).toBe(true);
    expect(
      accepts(patchOp, {
        op: "split",
        childSlug: "deeper",
        childTitle: "Deeper",
        childMaterial: "More",
        checkSpec: { command: "node check.mjs", timeoutMs: 1000 },
      }),
    ).toBe(true);
    expect(accepts(patchOp, { op: "insert", markdown: "x", position: "inside" })).toBe(false);
    expect(
      accepts(patchOp, {
        op: "split",
        childSlug: "../escape",
        childTitle: "x",
        childMaterial: "x",
      }),
    ).toBe(false);
    expect(accepts(patchOp, { op: "delete" })).toBe(false);
    expect(
      accepts(proposal, {
        workspaceRoot: "/work",
        nodeSlug: "a",
        op: { op: "answer", explanation: "Because." },
        summary: "Explains a",
      }),
    ).toBe(true);
  });

  it("pins the host bridge to protocol version 1", () => {
    expect(
      accepts(hostMessage, { type: "host:hello", protocolVersion: 1, hostKind: "vscode" }),
    ).toBe(true);
    expect(
      accepts(hostMessage, { type: "host:hello", protocolVersion: 2, hostKind: "vscode" }),
    ).toBe(false);
    expect(accepts(hostMessage, { type: "host:authBootstrap", token: "" })).toBe(false);
    expect(accepts(paneMessage, { type: "pane:openFile", filePath: "a.ts", line: -1 })).toBe(false);
    expect(accepts(paneMessage, { type: "pane:requestContext" })).toBe(true);
  });
});
