# CLI reference (`heurel`)

The `heurel` command runs and manages Heurel servers, background services, remote access, threads, workflows, and diagnostics. Run `heurel --help` or `heurel <command> --help` for full flags.

See [Install Heurel](./install.md#command-line) for installation.

## Running and connecting

| Command                          | Description                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `heurel [path]` / `heurel start` | Start a foreground server and open the web app (optionally in a project directory).                                                  |
| `heurel serve`                   | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                         |
| `heurel app [path]`              | Open a directory as a project/thread in the running desktop app.                                                                     |
| `heurel up`                      | Interactive setup for remote access (Heurel Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `heurel connect`                 | Manage Heurel Connect (`heurel connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                 |
| `heurel status`                  | Show how other devices can reach this host (`--json`).                                                                               |
| `heurel pair`                    | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                        |

## Background service and updates

| Command                   | Description                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heurel service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `heurel update [version]` | Update `heurel` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                |
| `heurel install`          | Install this version as the `heurel` command. To install the background service, run `heurel service install`.                                      |
| `heurel uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.heurel/userdata` and `service.env`).                                    |

## Threads, projects, and workflows

| Command           | Description                                                                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heurel thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-heurel-thread). |
| `heurel project`  | Manage projects on the host (e.g. `heurel project add <path> --track <folder>`).                                                                                                                                                                                |
| `heurel import`   | Copy courses, progress, and course plans from T3 Code (`--dry-run`, `--from <folder>`, `--yes`). See [the FAQ](./faq.md#can-i-bring-my-old-courses). <!-- heurel-rename: keep -->                                                                               |
| `heurel workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                          |

## Environments, auth, themes, and policy

| Command              | Description                                                                                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heurel environment` | Name this environment on every device (`heurel environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `heurel auth`        | Manage pairing codes, sessions, and Heurel Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `heurel theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                       |
| `heurel policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                   |

## Diagnostics and maintenance

| Command                | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `heurel doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `heurel browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `heurel browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `heurel trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `heurel triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Heurel triage playbook.                |
| `heurel feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
