// oxlint-disable effecttsgo/node-builtin-import -- Runs in the VS Code extension host, outside an Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import type {
  HostBridgeContext,
  HostBridgeDiagnostic,
  HostToPaneMessage,
} from "@heurel/contracts/hostBridge";
import * as vscode from "vscode";

import {
  buildLearnPaneIframeUrl,
  capDiagnostics,
  createPaneMessageHandler,
  createSelectionDebouncer,
  renderLearnPaneHtml,
  resolvePaneEndpoint,
  resolveWithinWorkspace,
} from "./HostBridgeAdapter.ts";

export const LEARN_PANE_VIEW_ID = "heurelLearn.pane";
export const PAIRING_TOKEN_KEY = "heurelLearn.pairingToken";
const MAX_SELECTION_CHARS = 100_000;
const MAX_MESSAGE_CHARS = 10_000;

const SEVERITY: Record<vscode.DiagnosticSeverity, HostBridgeDiagnostic["severity"]> = {
  [vscode.DiagnosticSeverity.Error]: "error",
  [vscode.DiagnosticSeverity.Warning]: "warning",
  [vscode.DiagnosticSeverity.Information]: "info",
  [vscode.DiagnosticSeverity.Hint]: "info",
};

export const workspaceRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

const toDiagnostic = (uri: vscode.Uri, diagnostic: vscode.Diagnostic): HostBridgeDiagnostic => {
  const code = typeof diagnostic.code === "object" ? diagnostic.code.value : diagnostic.code;
  return {
    filePath: uri.fsPath,
    line: diagnostic.range.start.line + 1,
    column: diagnostic.range.start.character + 1,
    severity: SEVERITY[diagnostic.severity],
    message: diagnostic.message.slice(0, MAX_MESSAGE_CHARS),
    ...(diagnostic.source ? { source: diagnostic.source } : {}),
    ...(code === undefined ? {} : { code: String(code) }),
  };
};

const readContext = (root: string | undefined): HostBridgeContext => {
  const editor = vscode.window.activeTextEditor;
  const activeFile =
    editor?.document.uri.scheme === "file" ? editor.document.uri.fsPath : undefined;
  const diagnostics = root
    ? vscode.languages
        .getDiagnostics()
        .filter(([uri]) => uri.scheme === "file" && resolveWithinWorkspace(root, uri.fsPath))
        .flatMap(([uri, items]) => items.map((item) => toDiagnostic(uri, item)))
    : [];
  const selection =
    editor && activeFile && !editor.selection.isEmpty
      ? {
          filePath: activeFile,
          startLine: editor.selection.start.line + 1,
          endLine: editor.selection.end.line + 1,
          text: editor.document.getText(editor.selection).slice(0, MAX_SELECTION_CHARS),
        }
      : undefined;
  return {
    ...(activeFile ? { activeFile } : {}),
    ...(selection ? { selection } : {}),
    diagnostics: capDiagnostics(diagnostics, activeFile),
    dirty: editor?.document.isDirty ?? false,
  };
};

const applyFullContent = async (filePath: string, content: string) => {
  const uri = vscode.Uri.file(filePath);
  const edit = new vscode.WorkspaceEdit();
  const existing = await vscode.workspace.openTextDocument(uri).then(
    (document) => document,
    () => undefined,
  );
  if (existing) {
    const end = existing.positionAt(existing.getText().length);
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), end), content);
  } else {
    edit.createFile(uri, { ignoreIfExists: true });
    edit.insert(uri, new vscode.Position(0, 0), content);
  }
  if (await vscode.workspace.applyEdit(edit)) {
    await vscode.window.showTextDocument(uri, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: true,
    });
  }
};

export class LearnPaneViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private ready = false;
  private readonly contextPush = createSelectionDebouncer(() => this.pushContext());

  private readonly secrets: vscode.SecretStorage;

  constructor(secrets: vscode.SecretStorage) {
    this.secrets = secrets;
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.onDidDispose(() => {
      this.view = undefined;
      this.ready = false;
      this.contextPush.dispose();
    });
    view.webview.onDidReceiveMessage((raw) => void this.handleMessage(raw));
    return this.render();
  }

  async render() {
    const view = this.view;
    if (!view) return;
    this.ready = false;
    const rawUrl = vscode.workspace
      .getConfiguration("heurelLearn")
      .get("serverUrl", "http://localhost:3773");
    const configured = resolvePaneEndpoint(rawUrl);
    const external =
      configured && (await vscode.env.asExternalUri(vscode.Uri.parse(configured.base)));
    const endpoint = external && resolvePaneEndpoint(external.toString());
    if (!endpoint) {
      view.webview.html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>Heurel: set <code>heurelLearn.serverUrl</code> to an http(s) URL.</p>`;
      return;
    }
    view.webview.html = renderLearnPaneHtml({
      iframeSrc: buildLearnPaneIframeUrl(endpoint.base, workspaceRoot()),
      origin: endpoint.origin,
      nonce: NodeCrypto.randomBytes(16).toString("base64"),
    });
  }

  scheduleContextPush() {
    if (this.ready) this.contextPush.push(undefined);
  }

  post(message: HostToPaneMessage) {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- VS Code's Webview.postMessage takes no target origin.
    if (this.ready) void this.view?.webview.postMessage(message);
  }

  private pushContext() {
    this.post({ type: "host:context", context: readContext(workspaceRoot()) });
  }

  private handleMessage(raw: unknown) {
    const root = workspaceRoot();
    return createPaneMessageHandler({
      workspaceRoot: root,
      onReady: () => {
        this.ready = true;
      },
      post: (message) => this.post(message),
      getAuthToken: () => this.secrets.get(PAIRING_TOKEN_KEY),
      getContext: () => readContext(root),
      openFile: (filePath, line) => {
        const position = new vscode.Position(Math.max((line ?? 1) - 1, 0), 0);
        return vscode.window.showTextDocument(vscode.Uri.file(filePath), {
          viewColumn: vscode.ViewColumn.One,
          preserveFocus: false,
          selection: new vscode.Range(position, position),
        });
      },
      confirmApplyPatch: async (filePath, summary) =>
        (await vscode.window.showInformationMessage(
          `Apply the Heurel change to ${root ? NodePath.relative(root, filePath) : filePath}?`,
          { modal: true, detail: summary },
          "Apply",
        )) === "Apply",
      applyPatch: applyFullContent,
    })(raw);
  }
}
