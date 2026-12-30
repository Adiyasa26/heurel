#!/usr/bin/env node
// An eval script, not server code: it runs a CLI and writes files directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { claudeTextGeneration } from "../claudeTextGeneration.ts";
import { cases } from "./cases.ts";
import { gradeConflicts } from "./grade.ts";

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

const { cost, cwd, generation } = claudeTextGeneration({ effort, model, out });

const rows = await Effect.runPromise(
  Effect.forEach(
    selected.flatMap((fixture) => Array.from({ length: samples }, (_, at) => ({ at, fixture }))),
    Effect.fnUntraced(function* ({ at, fixture }) {
      const row = { case: fixture.id, sample: at + 1, conflicts: [] };
      if (cost() >= maxCost) return { ...row, problems: ["not run: cost limit"] };
      const reply = yield* generation
        .compareLearnSources({
          cwd,
          texts: fixture.texts,
          lessonSlugs: fixture.lessonSlugs,
          modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model },
        })
        .pipe(Effect.result);
      if (Result.isFailure(reply)) return { ...row, problems: [reply.failure.message] };
      const { conflicts } = reply.success;
      return { ...row, conflicts, problems: gradeConflicts(fixture, conflicts) };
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
  `Failed cases: ${failed.map(({ id }) => id).join(", ") || "none"}. Cost: $${cost().toFixed(3)}.`,
  ...rows.flatMap((row) => [
    `## ${row.case} ${row.sample}`,
    row.problems.map((problem) => `- ${problem}`).join("\n") || "Passed.",
    `\`\`\`json\n${JSON.stringify(row.conflicts, null, 2)}\n\`\`\``,
  ]),
].join("\n\n");
NodeFS.writeFileSync(
  NodePath.join(out, "results.json"),
  JSON.stringify({ cost: cost(), rows }, null, 2),
);
NodeFS.writeFileSync(NodePath.join(out, "summary.md"), `${summary}\n`);
process.stdout.write(`${summary}\n`);
if (failed.length > 0) process.exitCode = 1;
