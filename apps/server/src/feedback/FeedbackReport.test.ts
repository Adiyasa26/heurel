import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Command from "effect/cli/Command";

import { makeCli } from "../binCli.ts";
import { resolveFeedbackSubject } from "./FeedbackReport.ts";

const listedPaths = (command: Command.Command.Any, prefix: string): ReadonlyArray<string> => {
  const path = prefix === "" ? command.name : `${prefix} ${command.name}`;
  return [
    path,
    ...command.subcommands.flatMap((group) =>
      group.commands
        .filter((child) => !child.unlisted)
        .flatMap((child) => listedPaths(child, path)),
    ),
  ];
};

describe("resolveFeedbackSubject", () => {
  it.effect("keeps every listed heurel command as the subject", () =>
    Effect.gen(function* () {
      const paths = listedPaths(yield* makeCli({ cloudEnabled: true }), "");
      expect(paths).toContain("heurel thread send");
      expect(paths.filter((path) => resolveFeedbackSubject(path, []) !== path)).toEqual([]);
    }),
  );

  it("resolves an unlisted Heurel tool under single- or double-underscore prefixes", () => {
    const tools = ["heurel_feedback", "tool_search", "tool_call"];
    for (const [name, subject] of [
      ["mcp_heurel_tool_search", "tool_search"],
      ["heurel_heurel_feedback", "heurel_feedback"],
      ["heurel_feedback", "heurel_feedback"],
      ["heurel-direct.tool_call", "tool_call"],
      ["mcp_heurel_not_a_tool", "general"],
      ["heurel-thread_1_not_a_tool", "general"],
    ] as const) {
      expect(resolveFeedbackSubject(name, tools), name).toBe(subject);
    }
  });
});
