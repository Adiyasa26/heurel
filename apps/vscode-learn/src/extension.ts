import * as vscode from "vscode";

import { resolveWithinWorkspace } from "./HostBridgeAdapter.ts";
import {
  LEARN_PANE_VIEW_ID,
  LearnPaneViewProvider,
  PAIRING_TOKEN_KEY,
  workspaceRoot,
} from "./LearnPaneViewProvider.ts";

const autoCheckOnSave = () =>
  vscode.workspace.getConfiguration("heurelLearn").get("autoCheckOnSave", true);

export function activate(context: vscode.ExtensionContext) {
  const provider = new LearnPaneViewProvider(context.secrets);

  const postSaved = (document: vscode.TextDocument) => {
    const root = workspaceRoot();
    if (
      root &&
      document.uri.scheme === "file" &&
      resolveWithinWorkspace(root, document.uri.fsPath)
    ) {
      provider.post({ type: "host:fileSaved", filePath: document.uri.fsPath });
    }
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(LEARN_PANE_VIEW_ID, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("heurelLearn.openPane", () =>
      vscode.commands.executeCommand(`${LEARN_PANE_VIEW_ID}.focus`),
    ),
    vscode.commands.registerCommand("heurelLearn.pairServer", async () => {
      const token = await vscode.window.showInputBox({
        title: "Heurel: Set Pairing Token",
        prompt: "Paste the pairing token from your Heurel server.",
        password: true,
        ignoreFocusOut: true,
      });
      if (!token?.trim()) return;
      await context.secrets.store(PAIRING_TOKEN_KEY, token.trim());
      await provider.render();
    }),
    vscode.commands.registerCommand("heurelLearn.disconnectServer", async () => {
      await context.secrets.delete(PAIRING_TOKEN_KEY);
      await provider.render();
      void vscode.window.showInformationMessage("Heurel pairing token cleared.");
    }),
    vscode.commands.registerCommand("heurelLearn.runCheck", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (!document) {
        void vscode.window.showWarningMessage("Heurel: open a file to check.");
        return;
      }
      const savedNow = document.isDirty && (await document.save());
      if (!(savedNow && autoCheckOnSave())) postSaved(document);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (autoCheckOnSave()) postSaved(document);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("heurelLearn.serverUrl")) void provider.render();
    }),
    vscode.window.onDidChangeActiveTextEditor(() => provider.scheduleContextPush()),
    vscode.window.onDidChangeTextEditorSelection(() => provider.scheduleContextPush()),
    vscode.languages.onDidChangeDiagnostics(() => provider.scheduleContextPush()),
  );
}

export function deactivate() {}
