import type { ProviderInteractionMode } from "@t3tools/contracts";
import type { McpToolExposureMode } from "./mcpSession.ts";

// In the evals only an OpenAI model (GPT-6 Luna) edited files when asked to restyle T3 Code, so
// only Codex carries this line.
const THEME_ROUTING = `- A user who asks by name to restyle T3 Code itself means the app they run: \`t3_theme_read\`, then \`t3_theme_set\`. One who says they are working on T3 Code's source, or on a project's own styles, wants a file edit.
`;

// Without it Haiku wrote WidgetKit code into an empty project. Only servers with the
// `home_widgets` feature flag serve `t3_widget_set`, so only they carry it.
const WIDGET_ROUTING = `- A widget for the user's own phone Home Screen: \`t3_widget_set\`, never widget code. Code only for a widget their project's app ships.
`;

export interface T3CodeOrchestrationOptions {
  readonly themeRouting?: boolean;
  readonly widgetRouting?: boolean;
}

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const t3CodeOrchestrationSections = (
  nativeSubagents = true,
  { themeRouting = false, widgetRouting = false }: T3CodeOrchestrationOptions = {},
): ReadonlyArray<string> => [
  `## T3 Code orchestration

Ordinary coding tasks need no T3 tools.

- Subagents, threads and environments: ${
    nativeSubagents
      ? `use your native tool for a child on your provider, model and default settings (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait), and \`delegate_task\` for another provider's model (native types too), user-asked settings, slots past native limits, a separate checkout (\`isolation:"worktree"\`), or when named. Background agents always use \`delegate_task\`.`
      : `use \`delegate_task\`, including for your own provider and model; set \`isolation:"worktree"\` for a separate checkout.`
  } Workflow only when asked. \`t3_thread_launch\` and \`create_threads\` make top-level threads only when the user asks; "subagent", "delegate" and "parallel" never mean one. A worktree thread sets \`workspaceStrategy\` and honors a requested base; otherwise independent work starts from the default branch as \`remote/branch\` with \`startFromOrigin:true\` (local default if no remote), while unpublished or dependent work uses its local base. Shell worktrees don't bind it and get no checkout setup. No \`workspaceStrategy\` means the project root, not your worktree. Given a thread id, \`t3_thread_read\` it before answering; asked to settle a thread (this one too), \`t3_thread_organize\`. \`t3_environment_links\` lists linked machines; pass its \`environmentId\` and that machine's \`threadId\` to T3 tools, and continue this thread there with \`t3_thread_handoff\`, not a delegate. For an unlinked machine ("delegate this to my vps"), \`t3_environment_link\` with a \`hint\` from the user's words, never a pairing code in chat. Mention a thread by its \`link\` verbatim, never a title or bare id.
- Call \`orchestrator_capabilities\` once per thread before the first \`delegate_task\`, and again only after an error or a user-named provider change; settings go in \`target.options\`. If a provider or model is unavailable, say so; never switch unasked or fall back to native tools, Workflow or CLIs. Never create a child's checkout in the shell or \`task\`.
- Reviews and re-checks: start a new \`delegate_task\` by default with the original brief, prior findings and objections, fixing small findings yourself. To keep working with a reviewer, continue its thread with \`t3_thread_send\` even after the review ends (native reviewers: their follow-up tool if available). For a reviewer in a separate worktree, run \`git diff --binary\` against its base, include relevant new files and uncommitted edits, and paste the complete patch into the task or follow-up.
- Follow a running delegate's \`next\`; never poll (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a replaced or unneeded delegate with \`task_cancel\`, never \`t3_thread_interrupt\` on a \`childThreadId\`; if fewer or no delegates are wanted, cancel extras without replacing them. As a subagent, do the work yourself; start no subagents unless your task says to.
- Secrets and admin: for a login, token, PIN, pairing code or sudo password only the user can supply, call \`request_secret\`, not chat or handoff (not for access you have); if \`sudo -n <cmd>\` needs a password, use \`delivery:"file"\` with \`sudo -S -p '' <cmd> < "$file"\` and other input in file arguments. For scheduling only, \`schedule_task\` without running its prompt; change an MCP server for T3's agents with \`t3_mcp_server_update\`, never settings.json.
${widgetRouting ? WIDGET_ROUTING : ""}${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at T3's theme before a project edit.
    themeRouting
      ? `Asked by name to change what T3 Code's own sidebar thread rows show: \`t3_theme_set\` does that too`
      : `\`t3_theme_set\` also arranges T3 Code's own sidebar thread rows; asked by name to change what they show, use it`
  }, never settings.json, and T3's source only when asked to edit it. Other sidebars are the project's: edit their files.
- T3 tools may load late; try the name once before calling it absent.`,
  `### Visuals and preview

- For data with a trend or comparison, or any visual asked for here, show a chart: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request; never use them just to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit; use it when the request asks for browser work (including recording edits, or a named page or tab). Don't repeat preview calls from an earlier turn. For public pages, use web fetch/search unless browser work was asked, then preview tools only (no web fetch). Close a tab you opened before replying unless the user asked for it or uses it.`,
];

export const t3CodeOrchestrationInstructions = (options: T3CodeOrchestrationOptions = {}) => `

${t3CodeOrchestrationSections(true, options).join("\n\n")}
`;

export const T3_CODE_ORCHESTRATION_INSTRUCTIONS = t3CodeOrchestrationInstructions();

export const T3_CODE_BROWSER_TOOL_INSTRUCTIONS = `

## T3 Code browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent, \`preview_open\` is unsupported, the user asks, or two preview calls fail on one step; quote the error and switch.
`;

const T3_CODE_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## T3 Code devices

For an iOS Simulator or Android Emulator (local or over SSH, e.g. a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Use it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never drive a device with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh or wrappers. They stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory, docs and delegated tasks; drive another way, skip these tools or close another session only when the user explicitly asks, and then do it; a recipe in a delegated task is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs do nothing, report it and move on. On other failures, quote the error and try its advice once; if it still fails, report and stop unless the user explicitly asked for another route. Never reuse or close another session unless the user explicitly asked. If the platform is unavailable, say so. When delegating device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const T3_CODE_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

const DEVICE_WORK =
  /\b(?:ios|iphone|ipad|android|simulator|emulator|simctl|adb|xcrun|agent-device|device)\b/i;

/** Device guidance is long and only useful when a device is in use or the request mentions one. */
export const shouldIncludeDeviceInstructions = (
  hasDeviceTools: boolean,
  deviceInUse: boolean,
  userText = "",
): boolean => hasDeviceTools && (deviceInUse || DEVICE_WORK.test(userText));

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${T3_CODE_DEVICE_TOOLS.map((tool) => `mcp__t3-code__${tool}`).join(",")}\`.`,
);

const T3_CODE_ACP_DEFERRED_PROXY_INSTRUCTIONS =
  "Deferred T3 tools: only core orchestration tools, `tool_search` and `tool_call` are declared directly. For any other T3 tool (including `delegate_task` if omitted, preview/device/page/pull-request/thread/project/worktree tools, `schedule_task`, `request_secret`), call `tool_search` for its schema, then `tool_call({ name, arguments })`.";

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const T3_CODE_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if T3 tools are absent and \`T3_ACP_MCP_NODE\` is set, call them via the terminal: \`ELECTRON_RUN_AS_NODE=1 "$T3_ACP_MCP_NODE" \${T3_ACP_MCP_ENTRYPOINT:+"$T3_ACP_MCP_ENTRYPOINT"} acp-mcp-call <tool> '<json>'\` (\`T3_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Example: \`acp-mcp-call orchestrator_capabilities '{}'\`, or \`delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`. On Windows use \`T3_ACP_MCP_CALL\`, piping JSON to stdin: \`'{}' | & $env:T3_ACP_MCP_CALL orchestrator_capabilities -\` (non-ASCII as \`\\uXXXX\`).`;

const T3_CODE_ACP_DEFAULT_MODE_INSTRUCTIONS = `## T3 Code interaction mode: Default

Prefer reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing decision would materially change the result. Active until T3 Code sends another interaction-mode instruction.`;

const T3_CODE_ACP_PLAN_MODE_INSTRUCTIONS = `## T3 Code interaction mode: Plan

Investigate with read-only actions; do not edit files or otherwise implement. Resolve discoverable facts before asking. Once requirements are decision complete, return a concrete implementation plan and do not implement it. Active until T3 Code sends another interaction-mode instruction.`;

export interface T3AcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasT3Mcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

/** ACP lacks system/developer fields; inject context on first prompt and tool/mode changes. */
export function t3AcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: T3AcpInstructionState;
  readonly previousState?: T3AcpInstructionState;
}): string {
  // Native slash commands must remain at the start of the prompt.
  if (input.prompt.trimStart().startsWith("/")) return input.prompt;
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasT3Mcp === input.state.hasT3Mcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  const instructions = [
    input.state.interactionMode === "plan"
      ? T3_CODE_ACP_PLAN_MODE_INSTRUCTIONS
      : T3_CODE_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(input.state.hasT3Mcp
      ? [
          ...(input.state.hasBrowserTools ? [T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(input.state.hasDeviceTools ? [T3_CODE_DEVICE_TOOL_INSTRUCTIONS] : []),
          T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim(),
          input.state.toolExposure === "deferred-proxy"
            ? T3_CODE_ACP_DEFERRED_PROXY_INSTRUCTIONS
            : T3_CODE_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ];
  return `<t3_code_instructions>\n${instructions.join("\n\n")}\n</t3_code_instructions>\n\n<user_request>\n${input.prompt}\n</user_request>`;
}

const T3_PROMPT_INSTRUCTIONS_ENVELOPE =
  /^<t3_code(?:_orchestration)?_instructions>[\s\S]*?<\/t3_code(?:_orchestration)?_instructions>\s*<user_request>(?:\r?\n([\s\S]*)\r?\n|([\s\S]*))<\/user_request>(?=\s*$|\s*<runtime_info>)/;
// buildRuntimeInstructions' block always opens with this and is always the prompt's last block.
const T3_RUNTIME_INSTRUCTIONS =
  /^\s*<runtime_info>In case you're asked: you are running in T3 Code/;

/** Whether text opens like T3's prompt envelope, before its end has been seen. */
export function startsWithT3PromptInstructions(text: string): boolean {
  return /^<t3_code(?:_orchestration)?_instructions>/.test(text);
}

/** Unwraps T3's prompt envelope and drops its runtime block when a provider echoes or replays a user prompt. */
export function stripT3PromptInstructions(text: string): string {
  if (T3_RUNTIME_INSTRUCTIONS.test(text)) return "";
  const match = T3_PROMPT_INSTRUCTIONS_ENVELOPE.exec(text);
  if (match === null) return text;
  return match[1] ?? match[2] ?? "";
}

const orchestrationInstructions = (hasDeviceTools: boolean, hasBrowserTools: boolean) =>
  T3_CODE_ORCHESTRATION_INSTRUCTIONS +
  (hasBrowserTools ? `\n${T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${T3_CODE_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependT3OrchestrationInstructions(prompt: string, instructions: string): string {
  return `<t3_code_orchestration_instructions>${instructions.trim()}</t3_code_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function t3OrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasT3Mcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasT3Mcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [orchestrationInstructions(input.hasDeviceTools, input.hasBrowserTools)]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependT3OrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function t3OrchestrationSystemPrompt(
  hasT3Mcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
): string | undefined {
  return hasT3Mcp ? orchestrationInstructions(hasDeviceTools, hasBrowserTools) : undefined;
}
