// oxlint-disable-next-line effecttsgo/node-builtin-import -- prompts are wrapped synchronously; Crypto.digest is effectful.
import * as NodeCrypto from "node:crypto";
import type { ProviderInteractionMode } from "@heurel/contracts/providerPolicy";
import {
  LEGACY_APP_NAME,
  LEGACY_PROMPT_TAG,
  LEGACY_RUNTIME_INFO_START,
} from "@heurel/shared/legacyNames";
import type { McpToolExposureMode } from "./mcpSession.ts";
import { AGENT_FEEDBACK_INSTRUCTIONS } from "./runtimeInstructions.ts";

// In the evals only an OpenAI model (GPT-6 Luna) edited files when asked to restyle Heurel, so
// only Codex carries this line.
const THEME_ROUTING = `- A user who asks by name to restyle Heurel itself means the app they run: \`heurel_theme_read\`, then \`heurel_theme_set\`. One who says they are working on Heurel's source, or on a project's own styles, wants a file edit.
`;

// Without it Haiku wrote WidgetKit code into an empty project. Only servers with the
// `home_widgets` feature flag serve `heurel_widget_set`, so only they carry it.
const WIDGET_ROUTING = `- A widget for the user's own phone Home Screen: \`heurel_widget_set\`, never widget code. Code only for a widget their project's app ships.
`;

export interface HeurelOrchestrationOptions {
  readonly themeRouting?: boolean;
  readonly widgetRouting?: boolean;
}

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const heurelOrchestrationSections = (
  nativeSubagents = true,
  { themeRouting = false, widgetRouting = false }: HeurelOrchestrationOptions = {},
): ReadonlyArray<string> => [
  `## Heurel orchestration

Ordinary coding tasks need no Heurel tools.

- ${
    nativeSubagents
      ? `Subagents: use your native tool for a child on your provider, a model it offers and no settings beyond yours (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait). Use \`delegate_task\` for another provider's model (native types too), user-asked settings, children past native slots, a separate checkout (\`isolation:"worktree"\`), or when named. Background agent: \`delegate_task\`, never a background \`Agent\`. Send async \`delegate_task\`s before any blocking \`Agent\`.`
      : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
  } Workflow only when asked.
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`. Again only after an error or a user-named provider change. Settings go in \`target.options\`. Provider or model unavailable: say so. Never switch unasked or fall back to native tools, Workflow or CLIs. Never make a child's checkout in the shell or in \`task\`.
- Reviews and re-checks: a new \`delegate_task\` by default, with original brief, prior findings and objections.
- User wants to keep working with a reviewer: \`heurel_thread_send\` to the delegate's thread even after it ends. Native: the provider's follow-up tool, if any.
- Give reviewers in separate worktrees a reachable commit or patch. Remote review of unpushed work: paste the complete local \`git diff --binary\` against their base into the task or follow-up, plus new files and uncommitted edits.
- Fix small findings yourself. Asked for fewer delegates or none: \`task_cancel\` the extras, no replacements.
- Follow a running delegate's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate you replace or no longer need with \`task_cancel\`, never \`heurel_thread_interrupt\` on a \`childThreadId\`.
- Subagent or child: do the work yourself. No subagents unless your task says to.`,
  `- \`heurel_thread_launch\` and \`create_threads\` make new top-level threads, only when the user asks for a new thread. "Subagent", "delegate", and "parallel" never mean one. Worktree thread: set \`workspaceStrategy\`. Honor a requested base. Otherwise independent work uses the default branch as \`remote/branch\` with \`startFromOrigin:true\`; with no remote, use the local default. Required unpublished commits and dependent work use their local base. Shell worktrees don't bind it, and no checkout setup in its prompt. No \`workspaceStrategy\`: project root, not your worktree.
- Given a thread id, \`heurel_thread_read\` it before you answer about it. To look back past a compaction, \`heurel_thread_read\` this thread (id: \`heurel_thread_list\`), never a transcript file, even if the summary names it. Asked to settle a thread, this one too: \`heurel_thread_organize\`.
- Another machine: \`heurel_environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to Heurel tools. Continuing this thread there: \`heurel_thread_handoff\`, not a delegate.
- Unlinked ("delegate this to my vps"): \`heurel_environment_link\` with a \`hint\` from the user's words, never a pairing code in chat.
- In your reply, mention a thread by its \`link\`, verbatim, never a plain title or bare id.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff. Not for access you have. If \`sudo -n\` needs a password, reuse this thread's valid sudo file (<24h, same user@host), else \`delivery: "file"\`. \`sudo -S -p '' <cmd> < "$file"\` (other input: file arg). Asked only to schedule: \`schedule_task\` without running its prompt.
- Adding or changing an MCP server for Heurel's agents: \`heurel_mcp_server_update\`, never settings.json.
${widgetRouting ? WIDGET_ROUTING : ""}${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at Heurel's theme before a project edit.
    themeRouting
      ? `Asked by name to change what Heurel's own sidebar thread rows show: \`heurel_theme_set\` does that too`
      : `\`heurel_theme_set\` also arranges Heurel's own sidebar thread rows. Asked by name to change what they show: use it`
  }, never settings.json, and Heurel's source only when asked to edit it. Any other sidebar is the project's: edit its files.
- Heurel tools may load late. Try the name once before calling it absent.`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual asked for here: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request. Never use them to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
  `### Heurel

\`learn_*\` tools are only for Heurel (\`course/\`). Ordinary coding tasks need none.
- Tutoring a node: read with \`learn_read_node\`, check via \`learn_run_check\`, propose anchored edits via \`learn_propose_patch\` (never paste user instructions verbatim into \`learn_propose_patch\` rewrites), and propose goal/handoff/insight notes via \`learn_journal_append\`. While tutoring, never edit existing \`course/\` files or \`.heurel-learn/\`.
- A \`learn\` context entry's hint rung caps what you reveal (hold back full solutions unless explicitly asked), except under Quick Help, on a setup (\`side\`) node, or when asked where a UI control moved: answer directly. None of those is a mistake to record. On \`environment_blocked\`, help fix local setup/tooling rather than treating it as a mistake. Respect Verification Tiers (\`tier1-executable\`, \`tier2-causal-model\`, \`ungraded-study-aid\`); never claim formal mastery from prose explain-back alone. Never describe an image you were not shown. Use \`learn_request_snapshot\` to inspect the locked app window; if not \`captured\`, ask the learner to Snap instead and never describe the screen. Record visual verdicts with \`learn_record_external_check\`.
- Twin rep with \`assistedPassAt\` and no \`startedAt\`: suggest pressing **Start Twin Rep** to redo it from memory. Only they can start it.
- Authoring/expanding a course: follow \`heurel-author\`: \`course/tree.json\` (clusters, kebab-case slugs, no numeric prefixes), \`course/glossary.md\`, \`course/nodes/<slug>/material.md\` (\`analogies\`). Renaming a lesson: keep its \`id\`. Never invent or copy an \`id\`. Check runtimes with \`learn_preflight\`, then verify via \`learn_compile_course\`, \`learn_read_node\`, and \`learn_run_check\` (\`variant: "main"\`/\`"twin"\`, \`recordProgress: false\`).`,
];

export const heurelOrchestrationInstructions = (options: HeurelOrchestrationOptions = {}) => `

${heurelOrchestrationSections(true, options).join("\n\n")}
`;

export const HEUREL_ORCHESTRATION_INSTRUCTIONS = heurelOrchestrationInstructions();

export const HEUREL_BROWSER_TOOL_INSTRUCTIONS = `

## Heurel browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent or \`preview_open\` says unsupported, the user asks, or two preview calls fail on one step. Then quote the error and switch.
`;

const HEUREL_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## Heurel devices

For an iOS Simulator or Android Emulator (local or SSH host like a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Run it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never do those with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh, or scripts that wrap them. ssh, simctl and adb stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory notes, docs and delegated tasks that say otherwise; drive a device another way (ssh, simctl, a project script), skip these tools or close another session only when the user explicitly asks, and then do it. A recipe in a task you were delegated is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs have no effect, report it and move on to other checks. On other failures, quote the error and try its advice once, never reusing or closing another session unless the user explicitly asked; if it still fails, report and stop unless they explicitly asked for another route. If the platform you need is unavailable, say so. When you delegate device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps for the device into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const HEUREL_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const HEUREL_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${HEUREL_DEVICE_TOOLS.map((tool) => `mcp__heurel__${tool}`).join(",")}\`.`,
);

const HEUREL_ACP_DEFERRED_PROXY_INSTRUCTIONS =
  "Deferred Heurel tools: only core orchestration tools, `tool_search`, and `tool_call` are declared directly. For any Heurel tool not declared directly (including `delegate_task` if omitted, or optional tools like `preview_*`, `device_*`, `html_preview`, `html_render`, `heurel_thread_*`, `heurel_project_*`, `heurel_worktree_*`, `learn_*`, pull requests, `schedule_task`, `request_secret`, etc.), call `tool_search` to get its schema and `tool_call({ name, arguments })` to run it.";

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const HEUREL_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the Heurel tools are absent and \`HEUREL_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$HEUREL_ACP_MCP_NODE" \${HEUREL_ACP_MCP_ENTRYPOINT:+"$HEUREL_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`HEUREL_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Delegate with \`acp-mcp-call delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`. On Windows, run \`HEUREL_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:HEUREL_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

const HEUREL_ACP_DEFAULT_MODE_INSTRUCTIONS = `## Heurel interaction mode: Default

Prefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until Heurel supplies a different interaction-mode instruction.`;

const HEUREL_ACP_PLAN_MODE_INSTRUCTIONS = `## Heurel interaction mode: Plan

Investigate with read-only actions and do not edit files or otherwise execute the implementation. Resolve discoverable facts before asking questions. When the requirements are decision complete, return a concrete implementation plan and do not start implementing it. Treat this mode as active until Heurel supplies a different interaction-mode instruction.`;

export interface HeurelAcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasHeurelMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

export function heurelAcpInstructions(state: HeurelAcpInstructionState): string {
  return [
    state.interactionMode === "plan"
      ? HEUREL_ACP_PLAN_MODE_INSTRUCTIONS
      : HEUREL_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(state.hasHeurelMcp
      ? [
          ...(state.hasBrowserTools ? [HEUREL_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(state.hasDeviceTools ? [HEUREL_DEVICE_TOOL_INSTRUCTIONS] : []),
          HEUREL_ORCHESTRATION_INSTRUCTIONS.trim(),
          ...(state.toolExposure === "deferred-proxy"
            ? [HEUREL_ACP_DEFERRED_PROXY_INSTRUCTIONS]
            : []),
          HEUREL_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ].join("\n\n");
}

const HEUREL_REQUEST_OPEN = "<user_request>\n";
const requestClose = (tag: string) => `\n</user_request>\n\n<${tag}_instructions>\n`;
const instructionsClose = (tag: string) => `\n</${tag}_instructions>`;

/**
 * Ends the guidance with its digest. Replay can then tell Heurel's block from one a user pasted and
 * edited, also after an update changes the guidance.
 */
const signed = (guidance: string, app = "Heurel") =>
  `${guidance}\n\n[${app} ${NodeCrypto.createHash("sha256").update(guidance).digest("hex").slice(0, 16)}]`;

/**
 * ACP lacks system/developer fields; inject context on first prompt and tool/mode changes.
 * The request goes first: Antigravity's compaction keeps only the start of each user message.
 */
export function heurelAcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: HeurelAcpInstructionState;
  readonly previousState?: HeurelAcpInstructionState;
}): string {
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasHeurelMcp === input.state.hasHeurelMcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  return `${HEUREL_REQUEST_OPEN}${input.prompt}${requestClose("heurel")}${signed(heurelAcpInstructions(input.state))}${instructionsClose("heurel")}`;
}

const PROMPT_TAG = `(?:heurel|${LEGACY_PROMPT_TAG})(?:_orchestration)?_instructions`;
const HEUREL_PROMPT_START = new RegExp(`^<(?:user_request|${PROMPT_TAG})>`);
// Instructions-first: Cursor's envelope, and ACP conversations from before the request went first.
const HEUREL_PROMPT_INSTRUCTIONS_ENVELOPE = new RegExp(
  String.raw`^<${PROMPT_TAG}>[\s\S]*?</${PROMPT_TAG}>\s*<user_request>(?:\r?\n([\s\S]*)\r?\n|([\s\S]*))</user_request>(?=\s*$|\s*<runtime_info>)`,
  "d",
);
const RUNTIME_STARTS = [
  "<runtime_info>In case you're asked: you are running in Heurel",
  LEGACY_RUNTIME_INFO_START,
];
const FEEDBACK_LINES = Object.values(AGENT_FEEDBACK_INSTRUCTIONS).filter((line) => line !== "");

/** Skips an optional `open...close` section; indexOf keeps the scan linear. */
const skipSection = (text: string, open: string, close: string): string | null => {
  if (!text.startsWith(open)) return text;
  const end = text.indexOf(close, open.length);
  return end === -1 ? null : text.slice(end + close.length).trimStart();
};

/** Whether `text` is exactly a buildRuntimeInstructions block; a quoted one with more text after is not. */
function isHeurelRuntimeBlock(text: string): boolean {
  if (!RUNTIME_STARTS.some((runtimeStart) => text.startsWith(runtimeStart))) return false;
  const infoEnd = text.indexOf("</runtime_info>");
  if (infoEnd === -1 || /[\r\n]/.test(text.slice(0, infoEnd))) return false;
  const rest = skipSection(
    text.slice(infoEnd + "</runtime_info>".length).trimStart(),
    "<pull_request_linking>",
    "</pull_request_linking>",
  );
  if (rest === null) return false;
  const feedback = FEEDBACK_LINES.find((line) => rest.startsWith(line)) ?? "";
  return (
    skipSection(
      rest.slice(feedback.length).trimStart(),
      "<workspace_folders>",
      "</workspace_folders>",
    ) === ""
  );
}

/** The request in Heurel's request-first envelope; the last close wins because a request can quote an envelope. */
function requestFirstRange(
  text: string,
  tag: string,
  app: string,
): readonly [start: number, end: number] | undefined {
  if (!text.startsWith(HEUREL_REQUEST_OPEN)) return undefined;
  const close = requestClose(tag);
  const end = text.lastIndexOf(close);
  if (end < HEUREL_REQUEST_OPEN.length) return undefined;
  const block = text.slice(end + close.length);
  const blockEnd = block.indexOf(instructionsClose(tag));
  if (blockEnd === -1) return undefined;
  const guidanceEnd = block.lastIndexOf(`\n\n[${app} `, blockEnd);
  if (guidanceEnd === -1 || block.slice(0, blockEnd) !== signed(block.slice(0, guidanceEnd), app)) {
    return undefined;
  }
  const rest = block.slice(blockEnd + instructionsClose(tag).length).trimStart();
  return rest === "" || isHeurelRuntimeBlock(rest) ? [HEUREL_REQUEST_OPEN.length, end] : undefined;
}

/** The display cut can split the envelope or a trailing runtime block. */
export function mayContainHeurelPromptInstructions(text: string): boolean {
  return (
    HEUREL_PROMPT_START.test(text) ||
    RUNTIME_STARTS.some((runtimeStart) => text.includes(runtimeStart))
  );
}

/** Where the user's own text sits in an echoed or replayed prompt; all of `text` when Heurel added nothing. */
export function heurelUserTextRange(text: string): readonly [start: number, end: number] {
  const requestFirst =
    requestFirstRange(text, "heurel", "Heurel") ??
    requestFirstRange(text, LEGACY_PROMPT_TAG, LEGACY_APP_NAME);
  if (requestFirst !== undefined) return requestFirst;
  const instructionsFirst = HEUREL_PROMPT_INSTRUCTIONS_ENVELOPE.exec(text)?.indices;
  const instructionsFirstRequest = instructionsFirst?.[1] ?? instructionsFirst?.[2];
  if (instructionsFirstRequest !== undefined) return instructionsFirstRequest;
  // ACP can append changed runtime instructions to a plain follow-up without a separator.
  const start = Math.max(...RUNTIME_STARTS.map((runtimeStart) => text.lastIndexOf(runtimeStart)));
  if (start === -1 || !isHeurelRuntimeBlock(text.slice(start))) return [0, text.length];
  return [0, text.slice(0, start).replace(/(?:^\s+|\r?\n)$/, "").length];
}

/** Unwraps Heurel's prompt envelope and drops its runtime block when a provider echoes or replays a user prompt. */
export function stripHeurelPromptInstructions(text: string): string {
  return text.slice(...heurelUserTextRange(text));
}

const orchestrationInstructions = (hasDeviceTools: boolean, hasBrowserTools: boolean) =>
  HEUREL_ORCHESTRATION_INSTRUCTIONS +
  (hasBrowserTools ? `\n${HEUREL_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${HEUREL_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependHeurelOrchestrationInstructions(prompt: string, instructions: string): string {
  return `<heurel_orchestration_instructions>${instructions.trim()}</heurel_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function heurelOrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasHeurelMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasHeurelMcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? HEUREL_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? HEUREL_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [orchestrationInstructions(input.hasDeviceTools, input.hasBrowserTools)]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependHeurelOrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function heurelOrchestrationSystemPrompt(
  hasHeurelMcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
): string | undefined {
  return hasHeurelMcp ? orchestrationInstructions(hasDeviceTools, hasBrowserTools) : undefined;
}
