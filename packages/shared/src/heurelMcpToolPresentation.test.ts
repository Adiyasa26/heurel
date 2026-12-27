import { describe, expect, it } from "vite-plus/test";

import {
  HEUREL_MCP_TOOL_NAMES,
  resolveHeurelMcpSummaryAction,
  resolveHeurelMcpToolPresentation,
} from "./heurelMcpToolPresentation.ts";

describe("resolveHeurelMcpToolPresentation", () => {
  it("recognizes every Heurel tool across provider prefixes and completion suffixes", () => {
    for (const tool of HEUREL_MCP_TOOL_NAMES) {
      const presentation = resolveHeurelMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__heurel__",
        "mcp__heurel__",
        "mcp__heurel__",
        "Heurel.",
        "heurel.",
        "heurel-direct.",
        "mcp__heurel_direct__",
        "heurel/",
        "heurel:",
        "mcp_heurel_",
        "Heurel ",
        "heurel · ",
      ]) {
        expect(resolveHeurelMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveHeurelMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveHeurelMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveHeurelMcpSummaryAction("mcp__heurel__heurel_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveHeurelMcpSummaryAction("heurel_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveHeurelMcpSummaryAction("heurel_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveHeurelMcpSummaryAction("heurel_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(
      resolveHeurelMcpSummaryAction("heurel_thread_configure", {
        toolName: "heurel_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveHeurelMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveHeurelMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
