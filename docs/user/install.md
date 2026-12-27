# Install Heurel

Heurel runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Heurel on the machine where your agents will run first.

> **Heurel has no published downloads yet.** Until this repository has [releases](https://github.com/Adiyasa26/heurel/releases), the install commands and installers on this page do not work. Build Heurel from source with the [development runbook](https://github.com/Adiyasa26/heurel/blob/master/docs/operations/00_development.md#first-checkout).

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Heurel first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `heurel` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/Adiyasa26/heurel/master/scripts/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/Adiyasa26/heurel/master/scripts/install.ps1 | iex
```

Set `HEUREL_CHANNEL=nightly` for nightly builds or `HEUREL_VERSION=<ver>` to pin a version.

| Task                          | Command                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| Start server and open web app | `heurel` (or `heurel ./my-project`)                                         |
| Start server without browser  | `heurel serve`                                                              |
| Set up remote access          | `heurel up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `heurel service install` ([Background service](./background-service.md))    |
| Update                        | `heurel update`                                                             |
| Reclaim database space        | `heurel doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `heurel uninstall`                                                          |

If `heurel` reports a server is already running, connect with `heurel pair` or pass a separate `--base-dir`. Run `heurel --help` for all commands.

### Intel Macs

There is no standalone `heurel` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/Adiyasa26/heurel/blob/master/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/Adiyasa26/heurel
cd heurel && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Choose your installer on the [releases page](https://github.com/Adiyasa26/heurel/releases):

- **Ubuntu and Debian**: Install the `.deb` package. Heurel asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Heurel-*.AppImage && ./Heurel-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage. On Ubuntu or Debian, you can also install the `.deb` and use its launcher.

### The `heurel` command

The desktop app bundles `heurel` and sets it up on first launch (manage anytime under **Settings → About → heurel command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `heurel app` (or `heurel app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Heurel manages its own server runtime inside WSL automatically. With **WSL only** on, the `heurel` command installs inside that distro, where it uses the same server and data as the app.

## Mobile app

Heurel has no app store pages yet. Build the app from [apps/mobile](https://github.com/Adiyasa26/heurel/blob/master/apps/mobile/README.md), then connect it to a server with [remote access](./remote-access.md).

- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when Heurel can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

- **Command**: If a CLI isn't on the server's `PATH` (common with version managers), set **Command** in the provider's settings.
- **Updates**: Select an outdated provider and click **Update** (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Heurel's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
HEUREL_CODEX_PROBE_TIMEOUT_MS=60000 HEUREL_CLAUDE_PROBE_TIMEOUT_MS=60000 heurel serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `HEUREL_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `HEUREL_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `HEUREL_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `HEUREL_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `HEUREL_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `HEUREL_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `HEUREL_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `HEUREL_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `HEUREL_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `HEUREL_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Heurel works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Heurel](./updating.md): keep apps, servers, and providers up to date.
