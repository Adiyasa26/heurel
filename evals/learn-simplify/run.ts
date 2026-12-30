#!/usr/bin/env node
// An eval script, not server code: it runs a CLI and writes files directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { TextGenerationError } from "@heurel/contracts/git";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import * as TextGenerationOperations from "@heurel/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { prepareLearnSimplifySource } from "../../packages/shared/src/learnSimplify.ts";
import { cases } from "./cases.ts";
import { gradeSimplified } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string" },
    effort: { type: "string", default: "low" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "2" },
    "max-cost": { type: "string", default: "1" },
  },
});
const { effort, model, out } = values;
const samples = Number(values.samples);
const maxCost = Number(values["max-cost"]);
const selected = values.case ? cases.filter(({ id }) => values.case!.includes(id)) : cases;
if (!out || !model || !selected.length || !Number.isSafeInteger(samples) || !(maxCost > 0)) {
  throw new Error(
    "Use --out <directory> --model <Claude model> [--effort low] [--case <id>] [--samples 2] [--max-cost 1].",
  );
}

const decodeReply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ result: Schema.optional(Schema.String), total_cost_usd: Schema.Number }),
  ),
);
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

const rows = await Effect.runPromise(
  Effect.forEach(
    selected.flatMap((fixture) => Array.from({ length: samples }, (_, at) => ({ at, fixture }))),
    Effect.fnUntraced(function* ({ at, fixture }) {
      const row = { case: fixture.id, sample: at + 1, text: "" };
      if (cost >= maxCost) return { ...row, problems: ["not run: cost limit"] };
      const nonce = (0x1a2b3c00 + at).toString(16);
      const source = prepareLearnSimplifySource(
        fixture.passage,
        fixture.scope,
        nonce,
        fixture.passage,
      )!;
      const reply = yield* generation
        .simplifyLearnPassage({
          cwd,
          lessonTitle: fixture.lessonTitle,
          scope: fixture.scope,
          passage: source.text,
          surrounding: fixture.passage,
          isRetry: false,
          modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model },
        })
        .pipe(Effect.result);
      if (Result.isFailure(reply)) return { ...row, problems: [reply.failure.message] };
      const { hardTerms, simplifiedMarkdown } = reply.success;
      const { problems, text } = gradeSimplified(fixture, source, simplifiedMarkdown);
      return { ...row, text: text ?? simplifiedMarkdown, problems, hardTerms };
    }),
    { concurrency: 3 },
  ),
);

const failed = selected.filter(({ id }) => {
  const own = rows.filter((row) => row.case === id);
  return own.filter(({ problems }) => problems.length > 0).length >= own.length / 2;
});
const summary = [
  `# ${model}, effort ${effort}, ${samples} samples`,
  `Failed cases: ${failed.map(({ id }) => id).join(", ") || "none"}. Cost: $${cost.toFixed(3)}.`,
  ...rows.flatMap((row) => [
    `## ${row.case} ${row.sample}`,
    row.problems.map((problem) => `- ${problem}`).join("\n") || "Passed.",
    row.text,
  ]),
].join("\n\n");
NodeFS.writeFileSync(NodePath.join(out, "results.json"), JSON.stringify({ cost, rows }, null, 2));
NodeFS.writeFileSync(NodePath.join(out, "summary.md"), `${summary}\n`);
process.stdout.write(`${summary}\n`);
if (failed.length > 0) process.exitCode = 1;
