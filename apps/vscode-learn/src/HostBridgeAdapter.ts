// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Runs in the VS Code extension host, outside an Effect runtime.
import * as NodePath from "node:path";

import {
  type HostBridgeContext,
  type HostBridgeDiagnostic,
  type HostToPaneMessage,
  PaneToHostMessage,
} from "@t3tools/contracts/hostBridge";
import * as Schema from "effect/Schema";

const MAX_DIAGNOSTICS = 100;
const SEVERITY_RANK = { error: 0, warning: 1, info: 2 } as const;
const isPaneToHostMessage = Schema.is(PaneToHostMessage);

export interface PaneEndpoint {
  readonly origin: string;
  readonly base: string;
}

export const resolvePaneEndpoint = (rawUrl: string): PaneEndpoint | undefined => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return { origin: url.origin, base: `${url.origin}${url.pathname.replace(/\/+$/, "")}` };
};

export const isAllowedPaneOrigin = (actualOrigin: unknown, expectedOrigin: string) =>
  typeof actualOrigin === "string" && actualOrigin !== "null" && actualOrigin === expectedOrigin;

export const buildLearnPaneIframeUrl = (base: string, workspaceRoot: string | undefined) => {
  const url = new URL(`${base}/learn-pane`);
  if (workspaceRoot) url.searchParams.set("workspace", workspaceRoot);
  return url.toString();
};

export const resolveWithinWorkspace = (workspaceRoot: string, filePath: string) => {
  if (filePath.includes("\0")) return undefined;
  const root = NodePath.resolve(workspaceRoot);
  const candidate = NodePath.resolve(root, filePath);
  const relative = NodePath.relative(root, candidate);
  const escapes = relative === ".." || relative.startsWith(`..${NodePath.sep}`);
  return escapes || NodePath.isAbsolute(relative) ? undefined : candidate;
};

export const capDiagnostics = (
  diagnostics: ReadonlyArray<HostBridgeDiagnostic>,
  activeFile: string | undefined,
  max = MAX_DIAGNOSTICS,
) =>
  [...diagnostics]
    .sort(
      (a, b) =>
        Number(b.filePath === activeFile) - Number(a.filePath === activeFile) ||
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
    )
    .slice(0, max);

export const createSelectionDebouncer = <A>(emit: (value: A) => void, delayMs = 150) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    push: (value: A) => {
      clearTimeout(timer);
      timer = setTimeout(() => emit(value), delayMs);
    },
    dispose: () => clearTimeout(timer),
  };
};

export interface PaneMessageHost {
  readonly workspaceRoot: string | undefined;
  readonly onReady: () => void;
  readonly post: (message: HostToPaneMessage) => void;
  readonly getAuthToken: () => PromiseLike<string | undefined>;
  readonly getContext: () => HostBridgeContext;
  readonly openFile: (filePath: string, line: number | undefined) => PromiseLike<unknown>;
  readonly confirmApplyPatch: (filePath: string, summary: string) => PromiseLike<boolean>;
  readonly applyPatch: (filePath: string, proposedContent: string) => PromiseLike<unknown>;
}

export const createPaneMessageHandler = (host: PaneMessageHost) => async (raw: unknown) => {
  if (!isPaneToHostMessage(raw)) return;
  switch (raw.type) {
    case "pane:ready": {
      host.onReady();
      host.post({
        type: "host:hello",
        protocolVersion: 1,
        hostKind: "vscode",
        ...(host.workspaceRoot ? { workspaceRoot: host.workspaceRoot } : {}),
      });
      const token = await host.getAuthToken();
      if (token) host.post({ type: "host:authBootstrap", token });
      host.post({ type: "host:context", context: host.getContext() });
      return;
    }
    case "pane:requestContext":
      host.post({ type: "host:context", context: host.getContext() });
      return;
    case "pane:openFile": {
      const filePath =
        host.workspaceRoot && resolveWithinWorkspace(host.workspaceRoot, raw.filePath);
      if (filePath) await host.openFile(filePath, raw.line);
      return;
    }
    case "pane:requestApplyPatch": {
      const filePath =
        host.workspaceRoot && resolveWithinWorkspace(host.workspaceRoot, raw.filePath);
      if (filePath && (await host.confirmApplyPatch(filePath, raw.summary))) {
        await host.applyPatch(filePath, raw.proposedContent);
      }
    }
  }
};

const escapeHtmlAttribute = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export const renderLearnPaneHtml = (input: {
  readonly iframeSrc: string;
  readonly origin: string;
  readonly nonce: string;
}) => {
  const csp = `default-src 'none'; frame-src ${input.origin}; script-src 'nonce-${input.nonce}'; style-src 'unsafe-inline';`;
  const origin = JSON.stringify(input.origin).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttribute(csp)}">
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style>
</head>
<body>
<iframe id="learn-frame" src="${escapeHtmlAttribute(input.iframeSrc)}" allow="clipboard-read; clipboard-write"></iframe>
<script nonce="${input.nonce}">
const vscode = acquireVsCodeApi();
const frame = document.getElementById("learn-frame");
const paneOrigin = ${origin};
const isAllowedPaneOrigin = ${isAllowedPaneOrigin.toString()};
window.addEventListener("message", (event) => {
  if (event.source === frame.contentWindow) {
    if (isAllowedPaneOrigin(event.origin, paneOrigin)) vscode.postMessage(event.data);
    return;
  }
  if (event.origin === window.origin) frame.contentWindow?.postMessage(event.data, paneOrigin);
});
</script>
</body>
</html>`;
};
