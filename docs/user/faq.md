# FAQ

## Is Heurel a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Heurel drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))

## Why use Heurel instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `heurel up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Heurel with my Claude Code subscription?

Yes.

## How much does Heurel cost?

Nothing. You pay your own model/agent providers. Remote access over LAN, Tailscale, or SSH is free too.

## Is Heurel the same as T3 Code?

No. Heurel is an unofficial fork based on the T3 Code source code. It is not affiliated with or endorsed by T3 Tools, Inc. See [TRADEMARK.md](https://github.com/Adiyasa26/heurel/blob/master/TRADEMARK.md). <!-- heurel-rename: keep -->

## Where do the facts in a course come from?

When your tutor has web access, it looks the subject up and reads a few pages before it writes a course. The lessons it writes end with the pages behind them, so you can open them yourself. "Not checked online" means the lesson, or just the fact named after it, comes from what the AI already knew. Quizzes and older lessons have neither line.

## My tutor reached its usage limit while it made my course. Is the course lost?

No. The course is paused, and your plan and the lessons already written are kept. On the course page you can:

- **Resume at reset**: Heurel goes on by itself when your limit resets. You can leave the page, but Heurel has to be running.
- **Resume now**: shown when the limit has reset, or when the provider did not say when it will.
- **Pick another model** in the line under the picture: that tutor goes on in a new chat. It uses the lessons that are already written. You can do this at any time, also while a tutor is writing.
- **Stop**: ends it. **Resume** goes on later with the same plan.

Some providers do not tell Heurel that an error was a usage limit. Then the page says that course creation failed, and **Try again** goes on with the same plan.

## Can I bring my old courses?

Yes, from T3 Code. Close Heurel and run `heurel import`. It shows what it found, asks, then copies your courses, their progress, and your course plans. The old folder is only read, so your old app keeps working. Running it again copies only what is new, and never replaces work you did in Heurel. <!-- heurel-rename: keep -->

Chats, settings, and sign-ins are not copied, so each course starts a new tutor chat. Use `--dry-run` to only look, and `--from <folder>` if your old data is not in `~/.t3`. <!-- heurel-rename: keep -->

## Why does a course ask which results I want to use?

Your results are saved inside the course folder, and Heurel keeps safety copies outside it. If you put an old folder back, or the results in the folder are gone or damaged, Heurel does not guess. It shows the results it found, with their dates and finished lessons, and you choose.

No choice deletes anything. If you picked the wrong one, open the course panel on the home map, press **…** beside the course, and choose **Other results…**. You can read the course before you choose, but new answers are not saved.

If you gave an answer before you chose other results, Heurel does not put it into them by itself. It asks whether to save the answer there or to discard it. Answers that wait are kept only while the app is open.

A course that you opened with this version cannot be studied with an older Heurel. If you see “A newer Heurel saved these results”, [update Heurel](./updating.md) on that computer.

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in Heurel drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update Heurel](./updating.md) on the machine running your agents.

## How do I use Heurel remotely?

Your agents run wherever the Heurel server runs (desktop, server, or VPS). Run `heurel up` on that machine and connect over LAN, Tailscale, or SSH. See [Remote access](./remote-access.md).

## How do I use Heurel on my phone?

Open a pairing link in your phone's browser. Heurel has no app store pages yet, but you can [build the mobile app](https://github.com/Adiyasa26/heurel/blob/master/apps/mobile/README.md) and connect it the same way. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Will I get banned for using my subscription?

No. Heurel stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

Heurel intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Heurel can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Heurel support local models?

No. Heurel focuses on frontier coding agents.

## Does my code go to Heurel servers?

No. Code and prompts go directly from your machine to your chosen provider. Heurel runs no servers of its own.

A build sends usage data only if whoever built it set a telemetry address. See [Product usage data and diagnostics](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `heurel` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Command** in **Settings → Providers** if needed.
