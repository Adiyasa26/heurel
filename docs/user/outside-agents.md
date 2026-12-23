# Outside agents

Connect external agents (Claude Code or Codex in your terminal, ChatGPT, or any OAuth-capable MCP client) to your Heurel environment over MCP to read projects/threads, launch and message threads, and monitor events.

## Quick setup

Open the command palette (`Cmd/Ctrl+K`) and run **Use Heurel in another app (MCP)** (or open **Settings → Sharing & access**), pick your app, and follow the prompts.

- Cloud assistants (like ChatGPT or Claude) need an address they can reach over the internet, such as a build with its own [Connect service](./remote-access.md#heurel-connect).
- To also reach other machines through the same connection, [link them](./remote-access.md#link-another-environment).
- On a headless host, run `heurel mcp url` to print the running server's MCP endpoint. Use `heurel mcp url --json` to also see whether the URL uses Heurel Connect.
- To copy the raw MCP endpoint (`https://<environment-address>/mcp`) of the machine you are on, use **MCP URL** in **Settings → Sharing & access**: it is the Heurel Connect address when the tunnel is on, otherwise a `localhost` or `https://` address. For a saved remote environment, open its menu in **Settings → Environments → Copy MCP URL**. OAuth requires `https://` or `localhost` (plain `http://` LAN/Tailscale addresses cannot complete OAuth).

### CLI clients and ChatGPT

- **Claude Code**:
  ```sh
  claude mcp add --transport http heurel https://<environment-address>/mcp
  claude mcp login heurel   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add heurel --url https://<environment-address>/mcp
  codex mcp login heurel    # add --no-browser on headless hosts
  ```
- **ChatGPT / other OAuth MCP clients**: Add a custom remote MCP server pointing to `https://<environment-address>/mcp` with **OAuth** authentication (no client ID or secret needed).

## Approve access and permissions

The first time an outside agent connects, approve its sign-in page (via your Heurel Connect account, an already-authorized browser, or a one-time pairing code from **Settings → Sharing & access** / `heurel auth pairing create`).

- **Read only**: Inspect projects, threads, providers, and models.
- **Supervised → Full access**: Also launch, message, and stop threads up to the granted permission mode. Managing [workflow runs](./workflows.md) or using approval-skipping agent modes requires **Full access** (or your policy's maximum mode).
- Sign-ins last **30 days**; revoke anytime in **Settings → Sharing & access**.

## Available tools and limits

Tools that act as a running Heurel thread (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `preview_*`, `device_*`, `heurel_worktree_handoff`) only work for agents running **inside** Heurel.

- Use `heurel_thread_launch` + `heurel_thread_wait` / `heurel_thread_read` to run and follow work.
- If a launch reply is lost, call `heurel_thread_list` from the same session with the original `clientRequestId`, project and environment. Use `allProjects: true` for Scratch. An empty list can mean the launch is still in flight. Retrying `heurel_thread_launch` can start work if the first request never arrived.
- Pass `projectId` or `threadId` explicitly (or `allProjects: true` on `heurel_thread_list`).
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones buffered in memory) for turn, approval, guest, PR watch, and workflow events. For local webhook testing, set `HEUREL_MCP_WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1` on the server.

## Host scripts (`heurel thread`)

On the server machine itself, drive threads directly without OAuth:

```sh
id=$(heurel thread start . "Find why the tests are slow")
heurel thread send "$id" "Now fix it" --wait
heurel thread show "$id"
heurel thread configure "$id" --provider codex --model gpt-5.5
heurel thread list
```

- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the thread ID.
- `heurel thread configure` prints a thread's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `heurel_thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- `heurel thread list` shows a thread that asked a question as `needs input`. `heurel thread send` answers that question instead of queuing a new turn.
