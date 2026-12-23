// oxlint-disable effecttsgo/node-builtin-import -- Tests the extension-host adapter, which runs outside an Effect runtime.
import * as NodePath from "node:path";

import type { HostBridgeDiagnostic, HostToPaneMessage } from "@heurel/contracts/hostBridge";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  buildLearnPaneIframeUrl,
  capDiagnostics,
  createPaneMessageHandler,
  createSelectionDebouncer,
  isAllowedPaneOrigin,
  resolvePaneEndpoint,
  resolveWithinWorkspace,
} from "./HostBridgeAdapter.ts";

const root = NodePath.resolve("/work/project");
const context = { diagnostics: [], dirty: false };

const setup = ({ token, confirm = false }: { token?: string; confirm?: boolean } = {}) => {
  const posted: HostToPaneMessage[] = [];
  const host = {
    workspaceRoot: root,
    onReady: vi.fn(),
    post: (message: HostToPaneMessage) => posted.push(message),
    getAuthToken: async () => token,
    getContext: () => context,
    openFile: vi.fn(async (_filePath: string, _line: number | undefined) => undefined),
    confirmApplyPatch: vi.fn(async (_filePath: string, _summary: string) => confirm),
    applyPatch: vi.fn(async (_filePath: string, _content: string) => undefined),
  };
  return { host, posted, handle: createPaneMessageHandler(host) };
};

describe("pane endpoint and origin", () => {
  it("accepts only http(s) server URLs and keeps a path prefix", () => {
    expect(resolvePaneEndpoint("https://host.example/heurel/")).toEqual({
      origin: "https://host.example",
      base: "https://host.example/heurel",
    });
    for (const raw of ["file:///etc", "javascript:alert(1)", "not a url"]) {
      expect(resolvePaneEndpoint(raw), raw).toBeUndefined();
    }
  });

  it("matches the exact pane origin only", () => {
    expect(isAllowedPaneOrigin("http://localhost:3773", "http://localhost:3773")).toBe(true);
    for (const actual of ["http://localhost:3774", "https://localhost:3773", "null", undefined]) {
      expect(isAllowedPaneOrigin(actual, "http://localhost:3773"), String(actual)).toBe(false);
    }
  });

  it("encodes the workspace into the query and nothing else", () => {
    const url = new URL(buildLearnPaneIframeUrl("http://localhost:3773/heurel", "/a b/#c?&d"));
    expect(url.pathname).toBe("/heurel/learn-pane");
    expect(url.searchParams.get("workspace")).toBe("/a b/#c?&d");
    expect(url.hash).toBe("");
  });
});

describe("resolveWithinWorkspace", () => {
  it("keeps paths inside the workspace and rejects traversal", () => {
    expect(resolveWithinWorkspace(root, "src/a.ts")).toBe(NodePath.join(root, "src", "a.ts"));
    expect(resolveWithinWorkspace(root, NodePath.join(root, "b.ts"))).toBe(
      NodePath.join(root, "b.ts"),
    );
    expect(resolveWithinWorkspace(root, "..notes.md")).toBe(NodePath.join(root, "..notes.md"));
    for (const filePath of [
      "../secret",
      "src/../../secret",
      NodePath.resolve("/etc/passwd"),
      "a\0b",
    ]) {
      expect(resolveWithinWorkspace(root, filePath), filePath).toBeUndefined();
    }
  });
});

describe("capDiagnostics", () => {
  it("puts the active file first, then errors, within the cap", () => {
    const diagnostic = (filePath: string, severity: HostBridgeDiagnostic["severity"]) => ({
      filePath,
      line: 1,
      severity,
      message: `${filePath}:${severity}`,
    });
    const capped = capDiagnostics(
      [diagnostic("b.ts", "info"), diagnostic("b.ts", "error"), diagnostic("a.ts", "warning")],
      "a.ts",
      2,
    );
    expect(capped.map((item) => item.message)).toEqual(["a.ts:warning", "b.ts:error"]);
  });
});

describe("createSelectionDebouncer", () => {
  it("emits only the last value after the delay", () => {
    vi.useFakeTimers();
    const emit = vi.fn();
    const debouncer = createSelectionDebouncer(emit, 100);
    debouncer.push(1);
    debouncer.push(2);
    vi.advanceTimersByTime(99);
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(emit.mock.calls).toEqual([[2]]);
    debouncer.push(3);
    debouncer.dispose();
    vi.advanceTimersByTime(100);
    expect(emit).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe("createPaneMessageHandler", () => {
  it("answers pane:ready with hello, the stored token, then context", async () => {
    const { host, posted, handle } = setup({ token: "secret" });
    await handle({ type: "pane:ready", protocolVersion: 1 });
    expect(host.onReady).toHaveBeenCalledOnce();
    expect(posted).toEqual([
      { type: "host:hello", protocolVersion: 1, hostKind: "vscode", workspaceRoot: root },
      { type: "host:authBootstrap", token: "secret" },
      { type: "host:context", context },
    ]);
  });

  it("omits auth bootstrap without a token and ignores invalid messages", async () => {
    const { posted, handle } = setup();
    await handle({ type: "pane:ready", protocolVersion: 2 });
    await handle({ type: "pane:unknown" });
    expect(posted).toEqual([]);
    await handle({ type: "pane:ready", protocolVersion: 1 });
    expect(posted.map((message) => message.type)).toEqual(["host:hello", "host:context"]);
  });

  it("opens only files inside the workspace", async () => {
    const { host, handle } = setup();
    await handle({ type: "pane:openFile", filePath: "../outside.ts", line: 3 });
    await handle({ type: "pane:openFile", filePath: "src/a.ts", line: 3 });
    expect(host.openFile.mock.calls).toEqual([[NodePath.join(root, "src", "a.ts"), 3]]);
  });

  it("applies a patch only after the user confirms", async () => {
    const message = {
      type: "pane:requestApplyPatch",
      filePath: "src/a.ts",
      proposedContent: "x",
      summary: "fix",
    };
    const declined = setup();
    await declined.handle(message);
    expect(declined.host.confirmApplyPatch).toHaveBeenCalledOnce();
    expect(declined.host.applyPatch).not.toHaveBeenCalled();

    const accepted = setup({ confirm: true });
    await accepted.handle(message);
    await accepted.handle({ ...message, filePath: "../../etc/passwd" });
    expect(accepted.host.confirmApplyPatch).toHaveBeenCalledOnce();
    expect(accepted.host.applyPatch.mock.calls).toEqual([
      [NodePath.join(root, "src", "a.ts"), "x"],
    ]);
  });
});
