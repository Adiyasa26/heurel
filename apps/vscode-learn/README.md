# T3 Learn for VS Code

A thin editor shell for T3 Learn. It hosts the `/learn-pane` page from your T3 Code server in a webview and bridges editor context (active file, selection, diagnostics, saves) to it over the `@t3tools/contracts/hostBridge` postMessage protocol. Works in VS Code and Open VSX editors (Cursor, Windsurf, VSCodium, and others) on 1.85 or newer.

## Use

1. Start a T3 Code server and set `t3Learn.serverUrl` if it is not `http://localhost:3773`.
2. Run **T3 Learn: Set Pairing Token** and paste a pairing token. It is kept in the editor's secret storage and handed to the pane only after it reports ready; it never goes into settings, URLs, or logs.
3. Run **T3 Learn: Open Learn Pane**. To keep it beside your code, drag the **Learn** view into the Secondary Sidebar (View → Appearance → Secondary Side Bar).

With `t3Learn.autoCheckOnSave` on, saving a workspace file asks the pane to re-run its checks. **T3 Learn: Run Check for Active File** does the same on demand.

Remote workspaces (SSH, WSL, dev containers, Codespaces) work because the server URL is resolved with `vscode.env.asExternalUri`.

## Safety

- The webview relays messages only between the extension and an iframe whose origin exactly matches the configured server.
- `pane:openFile` and `pane:requestApplyPatch` are refused for paths outside the first workspace folder.
- A proposed change is applied only after you confirm it in a modal dialog, and it is left unsaved for review.

## Develop

```sh
vp run --filter @t3tools/vscode-learn build      # dist/extension.cjs
vp run --filter @t3tools/vscode-learn typecheck
vp test run apps/vscode-learn/src/HostBridgeAdapter.test.ts
```

Package with `npx @vscode/vsce package --no-dependencies` (everything is bundled), and publish to Open VSX with `npx ovsx publish`. `src/vscode.d.ts` declares only the editor API this extension uses.
