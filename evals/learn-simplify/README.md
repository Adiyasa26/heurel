# Learn: simpler text

Measures whether "Simpler" in a lesson gives text that is easier to read and still right: the parts that must stay (code, formulas, links, tables, glossary terms) come back unchanged, the facts are still there, the sentences are shorter, and the language stays the same.

Run from `evals/` with a signed-in Claude Code. The calls use your Claude plan.

```sh
pnpm learn-simplify --model claude-opus-5-6 --out runs/simplify
```

Flags: `--effort` (default `low`), `--case <id>` (may repeat), `--samples` (default 2), and `--max-cost` in dollars (default 1), after which no new call starts. A case fails when half or more of its samples fail. `summary.md` shows every text and the cost. Read the texts too, because a check cannot see every wrong statement.

The runner sends the production prompt and grades the first reply. The app asks a second time when a kept part was changed.

## Cost

Six cases with two samples are twelve short calls. `summary.md` says what a run cost.

## Add a case

Add it to `cases.ts` with a `source`, the `facts` that must stay, and what a `wrong` text would say. Set `isControl` for text that is easy already.
