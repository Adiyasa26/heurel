import { describe, expect, it, vi } from "vite-plus/test";

import {
  createLearnHostBridge,
  isAllowedHostOrigin,
  resolveExpectedParentOrigin,
  type LearnHostBridgeWindow,
} from "./learnHostBridge";

function createFakeWindow(embedded: boolean) {
  const listeners = new Set<(event: MessageEvent<unknown>) => void>();
  const posted: Array<{ readonly data: unknown; readonly targetOrigin: string }> = [];
  const parentWindow = {
    postMessage: vi.fn((data: unknown, targetOrigin: string) => {
      posted.push({ data, targetOrigin });
    }),
  };

  const targetWindow: LearnHostBridgeWindow = {
    parent: undefined as unknown as LearnHostBridgeWindow,
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
  };
  (targetWindow as { parent: LearnHostBridgeWindow["parent"] }).parent = embedded
    ? parentWindow
    : targetWindow;

  const dispatchMessage = (event: {
    readonly origin: string;
    readonly source: unknown;
    readonly data: unknown;
  }) => {
    for (const listener of listeners) {
      listener(event as unknown as MessageEvent<unknown>);
    }
  };

  return { targetWindow, parentWindow, posted, dispatchMessage };
}

describe("learnHostBridge", () => {
  it("handles standalone mode with zero errors and no postMessage calls", () => {
    const { targetWindow, posted } = createFakeWindow(false);
    const bridge = createLearnHostBridge({ targetWindow });

    expect(bridge.getState()).toEqual({
      embedded: false,
      connected: false,
      hostKind: "standalone",
      workspaceRoot: undefined,
      context: null,
      hasAuthBootstrapToken: false,
    });
    expect(posted).toEqual([]);
    expect(bridge.openFile({ filePath: "src/index.ts" })).toBe(false);
    expect(bridge.requestContext()).toBe(false);
    bridge.dispose();
  });

  it("emits pane:ready, locks parent origin on host:hello, and exchanges messages strictly with locked origin", () => {
    const { targetWindow, parentWindow, posted, dispatchMessage } = createFakeWindow(true);
    const bridge = createLearnHostBridge({
      targetWindow,
      referrer: "vscode-webview://panel-123/index.html",
    });

    expect(posted).toEqual([
      {
        data: { type: "pane:ready", protocolVersion: 1 },
        targetOrigin: "vscode-webview://panel-123",
      },
    ]);

    // Operational messages before handshake are rejected until host:hello locks origin.
    expect(bridge.openFile({ filePath: "src/a.ts" })).toBe(false);
    expect(bridge.getState().connected).toBe(false);

    // Wrong source is ignored.
    dispatchMessage({
      origin: "vscode-webview://panel-123",
      source: {},
      data: {
        type: "host:hello",
        protocolVersion: 1,
        hostKind: "vscode",
        workspaceRoot: "/workspace/ts-course",
      },
    });
    expect(bridge.getState().connected).toBe(false);

    // Wrong origin is ignored.
    dispatchMessage({
      origin: "https://evil.example",
      source: parentWindow,
      data: {
        type: "host:hello",
        protocolVersion: 1,
        hostKind: "vscode",
        workspaceRoot: "/workspace/evil",
      },
    });
    expect(bridge.getState().connected).toBe(false);

    // Valid host:hello from expected parent origin connects and locks origin.
    dispatchMessage({
      origin: "vscode-webview://panel-123",
      source: parentWindow,
      data: {
        type: "host:hello",
        protocolVersion: 1,
        hostKind: "vscode",
        workspaceRoot: "/workspace/ts-course",
      },
    });
    expect(bridge.getState()).toMatchObject({
      embedded: true,
      connected: true,
      hostKind: "vscode",
      workspaceRoot: "/workspace/ts-course",
    });

    // Outbound calls target locked origin strictly.
    expect(bridge.openFile({ filePath: "exercises/narrowing.ts", line: 12, column: 4 })).toBe(true);
    expect(
      bridge.requestApplyPatch({
        filePath: "exercises/narrowing.ts",
        proposedContent: "export const ok = true;\n",
        summary: "Fix exhaustiveness check",
      }),
    ).toBe(true);
    expect(bridge.requestContext()).toBe(true);

    expect(posted.slice(-3)).toEqual([
      {
        data: { type: "pane:openFile", filePath: "exercises/narrowing.ts", line: 12, column: 4 },
        targetOrigin: "vscode-webview://panel-123",
      },
      {
        data: {
          type: "pane:requestApplyPatch",
          filePath: "exercises/narrowing.ts",
          proposedContent: "export const ok = true;\n",
          summary: "Fix exhaustiveness check",
        },
        targetOrigin: "vscode-webview://panel-123",
      },
      {
        data: { type: "pane:requestContext" },
        targetOrigin: "vscode-webview://panel-123",
      },
    ]);

    bridge.dispose();
  });

  it("rejects authBootstrap and fileSaved before handshake or from untrusted origins, and keeps token in memory only", () => {
    const { targetWindow, parentWindow, dispatchMessage } = createFakeWindow(true);
    const bridge = createLearnHostBridge({ targetWindow, referrer: "" });
    const saved = vi.fn();
    const authTokens = vi.fn();
    bridge.onFileSaved(saved);
    bridge.onAuthBootstrap(authTokens);

    // Before host:hello, authBootstrap and fileSaved are ignored.
    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: { type: "host:authBootstrap", token: "secret-before-hello" },
    });
    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: { type: "host:fileSaved", filePath: "src/a.ts" },
    });
    expect(bridge.getAuthToken()).toBeNull();
    expect(authTokens).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();

    // Complete handshake from parentWindow.
    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: { type: "host:hello", protocolVersion: 1, hostKind: "vscode" },
    });

    // Different origin after lock is rejected.
    dispatchMessage({
      origin: "vscode-webview://attacker",
      source: parentWindow,
      data: { type: "host:authBootstrap", token: "spoofed-token" },
    });
    expect(bridge.getAuthToken()).toBeNull();

    // Invalid payload fails schema validation cleanly.
    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: { type: "host:authBootstrap", token: "" },
    });
    expect(bridge.getAuthToken()).toBeNull();

    // Valid authBootstrap, context, and fileSaved from locked origin succeed.
    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: { type: "host:authBootstrap", token: "mem-only-token-123" },
    });
    expect(bridge.getAuthToken()).toBe("mem-only-token-123");
    expect(bridge.getState().hasAuthBootstrapToken).toBe(true);
    expect(authTokens).toHaveBeenCalledExactlyOnceWith("mem-only-token-123");

    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: {
        type: "host:context",
        context: {
          activeFile: "/workspace/exercises/narrowing.ts",
          diagnostics: [
            {
              filePath: "/workspace/exercises/narrowing.ts",
              line: 8,
              severity: "error",
              message: "Type 'string' is not assignable to type 'never'.",
            },
          ],
          dirty: true,
        },
      },
    });
    expect(bridge.getState().context?.activeFile).toBe("/workspace/exercises/narrowing.ts");
    expect(bridge.getState().context?.diagnostics).toHaveLength(1);
    expect(bridge.getState().context?.dirty).toBe(true);

    dispatchMessage({
      origin: "vscode-webview://host-1",
      source: parentWindow,
      data: { type: "host:fileSaved", filePath: "/workspace/exercises/narrowing.ts" },
    });
    expect(saved).toHaveBeenCalledExactlyOnceWith("/workspace/exercises/narrowing.ts");

    // Late authBootstrap subscribers receive the already-stored in-memory token.
    const lateListener = vi.fn();
    bridge.onAuthBootstrap(lateListener);
    expect(lateListener).toHaveBeenCalledExactlyOnceWith("mem-only-token-123");

    // Disposing clears in-memory token and detaches listeners.
    bridge.dispose();
    expect(bridge.getAuthToken()).toBeNull();
  });

  it("validates allowed host origins strictly", () => {
    expect(
      resolveExpectedParentOrigin({
        expectedParentOrigin: "https://studio.heurel.invalid/app",
        referrer: "http://localhost:5733/",
      }),
    ).toBe("https://studio.heurel.invalid");
    expect(isAllowedHostOrigin("null", null)).toBe(false);
    expect(isAllowedHostOrigin("javascript://evil", null)).toBe(false);
    expect(isAllowedHostOrigin("vscode-webview://abc123", "vscode-webview://abc123")).toBe(true);
    expect(isAllowedHostOrigin("vscode-webview://other", "vscode-webview://abc123")).toBe(false);
  });
});
