// An eval script, not server code: it runs a CLI and writes files directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { TextGenerationError } from "@heurel/contracts/git";
import * as TextGenerationOperations from "@heurel/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const decodeReply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ result: Schema.optional(Schema.String), total_cost_usd: Schema.Number }),
  ),
);

/** The production text operations, answered by the signed-in Claude Code. */
export function claudeTextGeneration({
  effort,
  model,
  out,
}: {
  readonly effort: string;
  readonly model: string;
  readonly out: string;
}) {
  // The CLI starts in an empty folder, as in the app.
  const cwd = NodePath.resolve(out, "empty");
  NodeFS.mkdirSync(cwd, { recursive: true });
  let cost = 0;

  /** One call of the signed-in Claude Code, without tools, settings or project files. */
  const ask = (prompt: string) =>
    new Promise<string>((resolve, reject) => {
      const child = NodeChildProcess.execFile(
        "claude",
        [
          "-p",
          "--output-format",
          "json",
          "--model",
          model,
          "--effort",
          effort,
          "--tools",
          "",
          "--setting-sources",
          "",
          "--strict-mcp-config",
          "--disable-slash-commands",
          "--no-session-persistence",
        ],
        { cwd, timeout: 120_000, maxBuffer: 10_000_000 },
        (error, stdout) => {
          try {
            const reply = decodeReply(stdout);
            cost += reply.total_cost_usd;
            if (error !== null) throw error;
            resolve(reply.result ?? "");
          } catch (cause) {
            reject(cause);
          }
        },
      );
      child.stdin?.end(prompt);
    });

  const generation = TextGenerationOperations.fromRunner("Eval", (request) =>
    Effect.tryPromise({
      try: () => ask(request.prompt),
      catch: (cause) =>
        new TextGenerationError({ operation: request.operation, detail: "The CLI failed.", cause }),
    }).pipe(
      Effect.flatMap((text) => TextGenerationOperations.decodeJsonReply(request, "Claude", text)),
    ),
  );

  return { cwd, generation, cost: () => cost };
}
