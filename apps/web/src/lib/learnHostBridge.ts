import {
  HostToPaneMessage,
  PaneToHostMessage,
  type HostBridgeContext,
  type PaneToHostMessage as PaneToHostMessageType,
} from "@t3tools/contracts/hostBridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useState, useSyncExternalStore } from "react";

const HOST_BRIDGE_PROTOCOL_VERSION = 1 as const;

const decodeHostToPaneMessage = Schema.decodeUnknownOption(HostToPaneMessage);
const decodePaneToHostMessage = Schema.decodeUnknownOption(PaneToHostMessage);

export interface LearnHostBridgeState {
  readonly embedded: boolean;
  readonly connected: boolean;
  readonly hostKind: "vscode" | "standalone";
  readonly workspaceRoot?: string | undefined;
  readonly context: HostBridgeContext | null;
  readonly hasAuthBootstrapToken: boolean;
}

export interface LearnHostBridge {
  readonly getState: () => LearnHostBridgeState;
  readonly getAuthToken: () => string | null;
  readonly subscribe: (listener: (state: LearnHostBridgeState) => void) => () => void;
  readonly onFileSaved: (listener: (filePath: string) => void) => () => void;
  readonly onAuthBootstrap: (listener: (token: string) => void) => () => void;
  readonly openFile: (input: {
    readonly filePath: string;
    readonly line?: number | undefined;
    readonly column?: number | undefined;
  }) => boolean;
  readonly requestApplyPatch: (input: {
    readonly filePath: string;
    readonly proposedContent: string;
    readonly summary: string;
  }) => boolean;
  readonly requestContext: () => boolean;
  readonly dispose: () => void;
}

export interface LearnHostBridgeParent {
  readonly postMessage: (message: unknown, targetOrigin: string) => void;
}

export interface LearnHostBridgeWindow {
  readonly parent: LearnHostBridgeParent | LearnHostBridgeWindow;
  readonly addEventListener: (
    type: "message",
    listener: (event: MessageEvent<unknown>) => void,
  ) => void;
  readonly removeEventListener: (
    type: "message",
    listener: (event: MessageEvent<unknown>) => void,
  ) => void;
}

const STANDALONE_BRIDGE_STATE: LearnHostBridgeState = {
  embedded: false,
  connected: false,
  hostKind: "standalone",
  workspaceRoot: undefined,
  context: null,
  hasAuthBootstrapToken: false,
};

export interface CreateLearnHostBridgeOptions {
  readonly targetWindow?: LearnHostBridgeWindow | undefined;
  /** Explicit expected parent origin; when omitted, `referrer` origin is used if present. */
  readonly expectedParentOrigin?: string | undefined;
  readonly referrer?: string | undefined;
}

const ALLOWED_ORIGIN_PROTOCOL = /^(?:https?|vscode-webview|app):$/;

function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null") return null;
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_ORIGIN_PROTOCOL.test(parsed.protocol)) return null;
    return parsed.origin !== "null" ? parsed.origin : `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function resolveExpectedParentOrigin(options: {
  readonly expectedParentOrigin?: string | undefined;
  readonly referrer?: string | undefined;
}): string | null {
  return normalizeOrigin(options.expectedParentOrigin) ?? normalizeOrigin(options.referrer);
}

export function isAllowedHostOrigin(origin: string, expectedOrigin: string | null): boolean {
  const normalized = normalizeOrigin(origin);
  if (normalized === null) return false;
  if (expectedOrigin !== null) return normalized === expectedOrigin;
  return true;
}

export function createLearnHostBridge(options: CreateLearnHostBridgeOptions = {}): LearnHostBridge {
  const win: LearnHostBridgeWindow | undefined =
    options.targetWindow ??
    (typeof window !== "undefined" ? (window as unknown as LearnHostBridgeWindow) : undefined);
  const embedded = win !== undefined && win.parent !== win;
  const expectedOrigin = resolveExpectedParentOrigin({
    expectedParentOrigin: options.expectedParentOrigin,
    referrer: options.referrer ?? (typeof document !== "undefined" ? document.referrer : undefined),
  });

  let lockedOrigin: string | null = null;
  let authToken: string | null = null;
  let disposed = false;

  let state: LearnHostBridgeState = {
    embedded,
    connected: false,
    hostKind: "standalone",
    workspaceRoot: undefined,
    context: null,
    hasAuthBootstrapToken: false,
  };

  const stateListeners = new Set<(next: LearnHostBridgeState) => void>();
  const fileSavedListeners = new Set<(filePath: string) => void>();
  const authBootstrapListeners = new Set<(token: string) => void>();

  const emitState = (next: LearnHostBridgeState) => {
    state = next;
    for (const listener of stateListeners) {
      listener(state);
    }
  };

  const postToParent = (message: PaneToHostMessageType, allowPreHandshake = false): boolean => {
    if (disposed || !embedded || !win) return false;
    const validated = decodePaneToHostMessage(message);
    if (Option.isNone(validated)) return false;
    const targetOrigin = allowPreHandshake ? (lockedOrigin ?? expectedOrigin ?? "*") : lockedOrigin;
    if (targetOrigin === null) return false;
    (win.parent as LearnHostBridgeParent).postMessage(validated.value, targetOrigin);
    return true;
  };

  const handleMessage = (event: MessageEvent<unknown>) => {
    if (disposed || !embedded || !win) return;
    if (event.source !== win.parent) return;

    const parsed = decodeHostToPaneMessage(event.data);
    if (Option.isNone(parsed)) return;
    const message = parsed.value;

    if (message.type === "host:hello") {
      if (!isAllowedHostOrigin(event.origin, lockedOrigin ?? expectedOrigin)) return;
      const origin = normalizeOrigin(event.origin);
      if (origin === null) return;
      lockedOrigin = origin;
      emitState({
        ...state,
        connected: true,
        hostKind: message.hostKind,
        workspaceRoot: message.workspaceRoot,
      });
      return;
    }

    // All operational and auth messages require an active handshake with the locked parent origin.
    if (lockedOrigin === null) return;
    if (normalizeOrigin(event.origin) !== lockedOrigin) return;

    switch (message.type) {
      case "host:context":
        emitState({ ...state, context: message.context });
        break;
      case "host:fileSaved":
        for (const listener of fileSavedListeners) {
          listener(message.filePath);
        }
        break;
      case "host:authBootstrap":
        // Keep bootstrap token strictly in memory; never write to URL, storage, or logs.
        authToken = message.token;
        if (!state.hasAuthBootstrapToken) {
          emitState({ ...state, hasAuthBootstrapToken: true });
        }
        for (const listener of authBootstrapListeners) {
          listener(message.token);
        }
        break;
    }
  };

  if (embedded && win) {
    win.addEventListener("message", handleMessage);
    postToParent({ type: "pane:ready", protocolVersion: HOST_BRIDGE_PROTOCOL_VERSION }, true);
  }

  return {
    getState: () => state,
    getAuthToken: () => authToken,
    subscribe: (listener) => {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    onFileSaved: (listener) => {
      fileSavedListeners.add(listener);
      return () => {
        fileSavedListeners.delete(listener);
      };
    },
    onAuthBootstrap: (listener) => {
      authBootstrapListeners.add(listener);
      if (authToken !== null) {
        listener(authToken);
      }
      return () => {
        authBootstrapListeners.delete(listener);
      };
    },
    openFile: ({ filePath, line, column }) =>
      postToParent({
        type: "pane:openFile",
        filePath,
        ...(line !== undefined ? { line } : {}),
        ...(column !== undefined ? { column } : {}),
      }),
    requestApplyPatch: ({ filePath, proposedContent, summary }) =>
      postToParent({
        type: "pane:requestApplyPatch",
        filePath,
        proposedContent,
        summary,
      }),
    requestContext: () => postToParent({ type: "pane:requestContext" }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      authToken = null;
      if (embedded && win) {
        win.removeEventListener("message", handleMessage);
      }
      stateListeners.clear();
      fileSavedListeners.clear();
      authBootstrapListeners.clear();
    },
  };
}

export function useLearnHostBridge(enabled = true): {
  readonly bridge: LearnHostBridge | null;
  readonly state: LearnHostBridgeState;
} {
  const [bridge] = useState<LearnHostBridge | null>(() =>
    enabled ? createLearnHostBridge() : null,
  );
  const state = useSyncExternalStore(
    (listener) => (bridge ? bridge.subscribe(listener) : () => undefined),
    () => bridge?.getState() ?? STANDALONE_BRIDGE_STATE,
    () => STANDALONE_BRIDGE_STATE,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes the window postMessage listener when the host bridge unmounts
  useEffect(() => () => bridge?.dispose(), [bridge]);

  return { bridge, state };
}
