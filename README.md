<p align="center">
  <a href="https://github.com/Adiyasa26/heurel">
    <img src="./assets/prod/heurel-black-web-icon-192x192.png" width="80" height="80" alt="Heurel logo" />
  </a>
</p>

<h1 align="center">Heurel</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center">
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/Adiyasa26/heurel/issues">Issues</a>
</p>

Heurel is an unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with or endorsed by T3 Tools, Inc.

Heurel runs the coding agents on your machine and gives them one fast interface. It also turns them into a tutor: ask for a course, and an agent writes the lessons for you.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Heurel can control it.

## What you get

- **Your subscriptions.** Heurel does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads.
- **Remote ready.** Run agents on any machine. Connect over your [local network, Tailscale, or SSH](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Open.** The source code is MIT licensed.

## Install

Heurel has no published downloads, app store pages, or package manager entries yet. Any you find elsewhere are not from this project. Build it from source:

```bash
git clone https://github.com/Adiyasa26/heurel
cd heurel
vp i
vp run dev
```

On Windows, add `-c core.longpaths=true` to the clone command. The [development runbook](./docs/operations/00_development.md#first-checkout) shows how to install `vp` and build the desktop app.

### Sign in to an agent

Heurel needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Report bugs in Heurel [here](https://github.com/Adiyasa26/heurel/issues), not to the T3 Code project. <!-- heurel-rename: keep -->
- The [architecture overview](./docs/internals/01_architecture.md) explains how it works.

## License

The source code is licensed under the [MIT License](./LICENSE), copyright T3 Tools, Inc. and contributors. <!-- heurel-rename: keep -->

The T3 Code and T3 Tools names and logos belong to T3 Tools, Inc. and are not covered by that license. See [TRADEMARK.md](./TRADEMARK.md). <!-- heurel-rename: keep -->
