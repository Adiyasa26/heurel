# Learn: sources that disagree

Measures whether "Compare sources" finds real disagreements between two texts, quotes both word for word, and never says which one is right. Two control cases have texts that agree, where the right answer is an empty list.

Run from `evals/` with a signed-in Claude Code. The calls use your Claude plan.

```sh
pnpm learn-conflicts --model claude-opus-5-6 --out runs/conflicts
```

Flags: `--effort` (default `low`), `--case <id>` (may repeat), `--samples` (default 2), and `--max-cost` in dollars (default 1), after which no new call starts. A case fails when half or more of its samples fail. `summary.md` shows every answer and the cost. Read the summaries too, because a list of words cannot see every hint about who is right.

The runner sends the production prompt. The app drops a conflict with a quote that is not in its text, but this eval counts it as a problem.

## Cost

Six cases with two samples are twelve short calls. `summary.md` says what a run cost.

## Add a case

Add it to `cases.ts` with a `source` and, for each disagreement, what the quote of each side contains. Leave `conflicts` empty for texts that agree.
