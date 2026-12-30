# Learn: lessons that may be out of date

Measures whether the check for updates flags the lesson that a change makes wrong, and nothing for noise, a new topic, or instructions inside a page.

Run from `evals/` with a signed-in Claude Code. The calls use your Claude plan.

```sh
pnpm learn-freshness --model claude-haiku-5-5 --out runs/freshness
```

The flags are those of [learn-conflicts](../learn-conflicts/README.md), but `--max-cost` is 0.5 dollars by default. Four cases with two samples are eight short calls.
