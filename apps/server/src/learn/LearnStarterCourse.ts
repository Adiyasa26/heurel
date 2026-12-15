import {
  TS_TO_GO_BLUEPRINT_ID,
  materializeTsToGoAiReviewFiles,
} from "@t3tools/shared/learnBlueprints";
import { stringify as stringifyYaml } from "yaml";

/** Workspace-relative paths, with `/` separators, mapped to their contents. */
export type LearnStarterCourseFiles = ReadonlyArray<readonly [path: string, contents: string]>;

const nodeMaterial = (frontmatter: Record<string, unknown>, body: string) =>
  `---\n${stringifyYaml(frontmatter, { lineWidth: 0 })}---\n\n${body.trim()}\n`;

const LEARNING_TREE = `---
title: TypeScript Foundations
goal: Master runtime type narrowing, exhaustive discriminated unions, generic unwrapping, and typed event pipelines.
recommendedGoal: typed-event-pipeline
targetApp: VS Code
verifierKind: shell
clusters:
  - id: narrowing
    title: Narrowing
    color: blue
    icon: compass
    description: Runtime checks that teach TypeScript which member of a union you hold.
  - id: generics
    title: Generics
    color: violet
    icon: layers
    description: Type parameters that keep the caller's type through a helper.
  - id: pipelines
    title: Pipelines
    color: emerald
    icon: sparkles
    description: Composing the pieces into one typed flow.
---

# TypeScript Foundations

Four small exercises about how TypeScript learns what a value is and composes those guarantees. Each
node has a check you run from the Learn pane; the code you edit lives in \`exercises/\`.

- [Type narrowing](nodes/type-narrowing/material.md)
  - [Discriminated unions](nodes/discriminated-unions/material.md)
  - [Generic unwrap](nodes/generic-unwrap/material.md)
- [Typed event pipeline](nodes/typed-event-pipeline/material.md)
`;

const TYPE_NARROWING = nodeMaterial(
  {
    title: "Type narrowing",
    role: "core",
    tier: 0,
    format: "beats",
    cluster: "narrowing",
    icon: "compass",
    analogies: {
      typescript:
        "You already narrow in your head when you read `if (x)`; the compiler just writes it down.",
      python:
        "Like `isinstance(value, list)` before calling `len`, except the editor tracks it for you.",
      excel: "Like `IF(ISNUMBER(A1), …)`: test the cell's kind first, then use it safely.",
    },
    targetApp: "VS Code",
    verifierKind: "shell",
    steps: [
      {
        id: "narrow-array",
        title: "Check arrays first with Array.isArray",
        detail: "Handle `string[]` before `typeof` checks so arrays are not confused with objects.",
      },
      {
        id: "narrow-string",
        title: "Narrow strings with typeof",
        detail: "Return `text(<length>)` when `typeof value === 'string'`.",
      },
      {
        id: "format-number",
        title: "Format the remaining number branch",
        detail: "Round to at most 2 decimal places using `Number(value.toFixed(2))`.",
      },
    ],
    cue: "A runtime check tells TypeScript which member of a union you hold.",
    sheet: [
      '- `typeof x === "string"` narrows primitives.',
      '- `Array.isArray(x)` narrows arrays; `typeof []` is `"object"`.',
      "- After a branch returns, the code below it sees a smaller union.",
    ].join("\n"),
    hints: [
      "Every branch has to prove which member it holds before it touches that member.",
      '`typeof` separates strings from numbers, but arrays report `"object"`: they need `Array.isArray`.',
      "Fragment: ``if (Array.isArray(value)) return `list(${value.length})`;`` then handle strings.",
      'Reveal: check `Array.isArray` first, then `typeof value === "string"`, and format the remaining number with `Number(value.toFixed(2))`.',
    ],
    check: {
      command: "node exercises/checks/type-narrowing.mjs",
      misconceptionRules: [
        {
          pattern: "misconception:typeof-array",
          tag: "typeof-array",
          feedback:
            '`typeof []` is "object", so an array never reaches a typeof branch. Test it with `Array.isArray` first.',
        },
      ],
    },
    twinRep: {
      conceptTag: "type-narrowing",
      prompt:
        "Without looking at `describe`, implement `label` in exercises/type-narrowing.ts for `boolean | Date | undefined`.",
      check: "node exercises/checks/type-narrowing.mjs --twin",
    },
    exercise: "exercises/type-narrowing.ts",
  },
  `
## Why narrowing matters

A [[union type]] like \`string | number | string[]\` says a value is *one of* several things.
TypeScript only lets you use what every member shares, until a runtime check proves which one you hold. That
proof is called **narrowing**.

\`\`\`stage code ts
function size(value: string | string[]): number {
  if (Array.isArray(value)) {
    return value.length; // value: string[]
  }
  return value.length; // value: string
}
\`\`\`
+++
Start at the signature: the value could be a string, or an
array of strings.
+++
\`Array.isArray\` is a [[type guard]]. Inside
its branch, TypeScript knows the value is \`string[]\`.
+++
That branch returns, so the only member left below it is
\`string\`. The union got smaller.
+++
## The typeof trap

\`typeof\` separates strings from numbers. One trap: \`typeof []\` and \`typeof null\` are both
\`"object"\`. Pick a value and compare what each check tells you.

\`\`\`stage html-interactive
<div id="lab" style="font-family:var(--font-sans);color:var(--foreground);display:flex;flex-direction:column;gap:10px">
  <div style="display:flex;flex-wrap:wrap;gap:6px" id="picks"></div>
  <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-family:var(--font-mono);font-size:13px">
    <span style="color:var(--muted-foreground)">typeof</span><span id="typeof">-</span>
    <span style="color:var(--muted-foreground)">Array.isArray</span><span id="isArray">-</span>
    <span style="color:var(--muted-foreground)">narrowed to</span><span id="member">-</span>
  </div>
  <p id="note" style="margin:0;font-size:13px;color:var(--muted-foreground)">Pick a value.</p>
</div>
<script>
  const values = [['"hi"', "hi"], ["42", 42], ['["a", "b"]', ["a", "b"]], ["null", null]];
  const seen = new Set();
  const picks = document.getElementById("picks");
  for (const [label, value] of values) {
    const button = document.createElement("button");
    button.textContent = label;
    button.style.cssText = "font:inherit;font-family:var(--font-mono);padding:4px 10px;border-radius:var(--radius);border:1px solid var(--border);background:var(--secondary);color:var(--secondary-foreground);cursor:pointer";
    button.onclick = () => {
      seen.add(label);
      document.getElementById("typeof").textContent = JSON.stringify(typeof value);
      document.getElementById("isArray").textContent = String(Array.isArray(value));
      document.getElementById("member").textContent = Array.isArray(value) ? "string[]" : typeof value === "string" ? "string" : typeof value === "number" ? "number" : "not in the union";
      document.getElementById("note").textContent = Array.isArray(value) ? "typeof says object; only Array.isArray tells you it is a list." : "typeof is enough here.";
      if (seen.size === values.length) {
        parent.postMessage({ type: "t3-learn:result", passed: true, summary: "Compared typeof and Array.isArray on every value." }, "*");
      }
    };
    picks.appendChild(button);
  }
</script>
\`\`\`
+++
Try the array and \`null\`: both report \`"object"\`. That is why arrays need
\`Array.isArray\` before any \`typeof\` branch.
+++
## Your turn

Open \`exercises/type-narrowing.ts\` and implement \`describe\`:

| Input      | Output                          |
| ---------- | ------------------------------- |
| \`string\`   | \`text(<length>)\`                |
| \`number\`   | \`number(<rounded to 2 places>)\` |
| \`string[]\` | \`list(<count>)\`                 |

Run the check when you are done. Passing with hints marks this step Assisted and opens the next
modules; a quick solo lap earns Mastery.
`,
);

const DISCRIMINATED_UNIONS = nodeMaterial(
  {
    title: "Discriminated unions",
    role: "core",
    cluster: "narrowing",
    prerequisites: ["type-narrowing"],
    tier: 1,
    targetApp: "VS Code",
    verifierKind: "shell",
    steps: [
      {
        id: "handle-key",
        title: "Add the key event branch",
        detail: "Switch on `event.kind` and return `key:${event.key}` inside `case 'key'`.",
      },
      {
        id: "handle-scroll",
        title: "Handle positive vs negative scroll deltas",
        detail: "Return `scroll:down` when `deltaY > 0` and `scroll:up` otherwise.",
      },
      {
        id: "prove-exhaustive",
        title: "Prove exhaustiveness with never",
        detail: "Assign the leftover `event` to `const unreachable: never` in `default`.",
      },
    ],
    cue: "A shared literal field lets one switch narrow every member.",
    sheet: [
      '- Give each member a literal tag such as `kind: "click"`.',
      "- `switch (event.kind)` narrows `event` in each case.",
      "- Assign the leftover to `never` in `default` so a new member fails to compile.",
    ].join("\n"),
    hints: [
      "Each case of the switch already knows which event it has. What fields does that member carry?",
      'The `kind` field is the discriminant: inside `case "scroll":` TypeScript knows `event.deltaY` exists.',
      'Fragment: `case "scroll": return event.deltaY > 0 ? "scroll:down" : "scroll:up";`',
      'Reveal: add ``case "key": return `key:${event.key}`;``, the scroll case above, and `default: { const unreachable: never = event; return unreachable; }`.',
    ],
    check: {
      command: "node exercises/checks/discriminated-unions.mjs",
      misconceptionRules: [
        {
          pattern: "misconception:scroll-sign",
          tag: "scroll-sign",
          feedback:
            "A positive `deltaY` means the page moves down: content scrolls toward the end.",
        },
      ],
    },
    twinRep: {
      conceptTag: "discriminated-unions",
      prompt:
        "Implement `render` for the `Result` union in exercises/discriminated-unions.ts, discriminating on `ok`.",
      check: "node exercises/checks/discriminated-unions.mjs --twin",
    },
    exercise: "exercises/discriminated-unions.ts",
  },
  `
# Discriminated unions

When every member of a union carries the same field with a different *literal* type, that field is
a **discriminant**. Checking it narrows the whole value at once:

\`\`\`ts
type Event =
  | { kind: "click"; x: number; y: number }
  | { kind: "key"; key: string };

function handle(event: Event) {
  switch (event.kind) {
    case "click":
      return event.x; // event is the click member
    case "key":
      return event.key;
  }
}
\`\`\`

To make the compiler tell you when someone adds a member, end the switch with an exhaustiveness
check. A value of type \`never\` can only exist if every case above already returned:

\`\`\`ts
default: {
  const unreachable: never = event;
  return unreachable;
}
\`\`\`

## Exercise

Finish \`summarize\` in \`exercises/discriminated-unions.ts\`: \`click@x,y\`, \`key:<key>\`, and
\`scroll:down\` when \`deltaY > 0\`, otherwise \`scroll:up\`.
`,
);

const GENERIC_UNWRAP = nodeMaterial(
  {
    title: "Generic unwrap",
    role: "core",
    cluster: "generics",
    prerequisites: ["type-narrowing"],
    tier: 1,
    targetApp: "VS Code",
    verifierKind: "shell",
    steps: [
      {
        id: "check-tag",
        title: "Branch on maybe.tag instead of truthiness",
        detail: "Keep falsy values (`0`, `''`, `false`) intact by checking `maybe.tag === 'some'`.",
      },
      {
        id: "return-fallback",
        title: "Return fallback for none",
        detail: "Preserve the generic return type `T` across both branches.",
      },
    ],
    cue: "A type parameter keeps the caller's type flowing through your function.",
    sheet: [
      "- `function unwrapOr<T>(maybe: Maybe<T>, fallback: T): T` returns the same `T` it was given.",
      "- Narrow on the `tag` field, not on the value's truthiness.",
      '- `0`, `""`, and `false` are real values inside `some`.',
    ].join("\n"),
    hints: [
      "Which field tells you whether there is a value at all?",
      'Narrow on `maybe.tag === "some"`; checking `maybe.value` treats `0` as missing.',
      'Fragment: `return maybe.tag === "some" ? maybe.value : fallback;`',
      'Reveal: `unwrapOr` is the fragment above; `unwrapAll` is `maybes.flatMap((m) => (m.tag === "some" ? [m.value] : []))`.',
    ],
    check: {
      command: "node exercises/checks/unwrap.mjs",
      misconceptionRules: [
        {
          pattern: "misconception:falsy-value",
          tag: "falsy-value",
          feedback:
            "`some(0)` holds a value. Decide on `tag`, because `0 || fallback` throws the zero away.",
        },
      ],
    },
    twinRep: {
      conceptTag: "generic-unwrap",
      prompt:
        "Implement `unwrapAll` in exercises/unwrap.ts: keep the values of every `some`, in order.",
      check: "node exercises/checks/unwrap.mjs --twin",
    },
    exercise: "exercises/unwrap.ts",
  },
  `
# Generic unwrap

A **type parameter** lets a function work for any type while remembering which one it was given.
For an optional value written as a union:

$$
\\text{Maybe}\\langle T \\rangle = \\text{Some}(T) \\mid \\text{None}
$$

\`\`\`ts
type Maybe<T> = { tag: "some"; value: T } | { tag: "none" };

function isSome<T>(maybe: Maybe<T>): maybe is { tag: "some"; value: T } {
  return maybe.tag === "some";
}
\`\`\`

Calling \`unwrapOr(some(42), 0)\` infers \`T = number\`, so the result is a \`number\`, not \`unknown\`.

Narrow on the \`tag\` field rather than on the value. \`some(0)\` and \`some("")\` hold real values,
and a truthiness check would replace them with the fallback.

## Exercise

Implement \`unwrapOr\` in \`exercises/unwrap.ts\`.
`,
);

const TYPED_EVENT_PIPELINE = nodeMaterial(
  {
    title: "Typed event pipeline",
    role: "capstone",
    cluster: "pipelines",
    prerequisites: ["discriminated-unions", "generic-unwrap"],
    tier: 2,
    targetApp: "VS Code",
    verifierKind: "shell",
    steps: [
      {
        id: "switch-pipeline-event",
        title: "Exhaustively switch on event.kind",
        detail:
          "Handle `metric`, `batch`, and `ignore`, then prove exhaustiveness with `never` in `default`.",
      },
      {
        id: "narrow-metric-and-batch",
        title: "Narrow metric values and empty batches into Maybe<number>",
        detail:
          "Parse finite numeric strings, reject empty/NaN metrics, and return `{ tag: 'none' }` for empty batches.",
      },
      {
        id: "collect-some-scores",
        title: "Unwrap every some score without dropping 0",
        detail: "Branch on `result.tag === 'some'` in `collectScores` so `0` stays in the output.",
      },
    ],
    cue: "Compose narrowing, discriminated unions, and generic Maybe<T> into one typed pipeline.",
    sheet: [
      "- Switch on `event.kind` with a `never` check in `default`.",
      "- Narrow `number | string` before parsing; verify `Number.isFinite` and reject blank strings.",
      '- Keep `{ tag: "some", value: 0 }` by checking `tag`, never truthiness.',
    ].join("\n"),
    hints: [
      "Split the work in two: `extractScore` turns one `PipelineEvent` into `Maybe<number>`, and `collectScores` unwraps the results.",
      'In `case "metric"`, guard blank strings before `Number(...)` because `Number("")` is `0`; in `case "batch"`, check `items.length === 0` before summing.',
      'Fragment: `const result = extractScore(event); if (result.tag === "some") scores.push(result.value);`',
      'Reveal: switch on `event.kind` (`metric` parses finite numbers/non-empty strings, `batch` sums non-empty arrays, `ignore` returns `none`, `default` assigns `never`), then unwrap `tag === "some"` in `collectScores` and `firstScoreOr`.',
    ],
    check: {
      command: "node exercises/checks/event-pipeline.mjs",
      misconceptionRules: [
        {
          pattern: "misconception:empty-batch",
          tag: "empty-batch",
          feedback:
            'An empty batch has no readings yet: return `{ tag: "none" }` instead of `{ tag: "some", value: 0 }`.',
        },
        {
          pattern: "misconception:falsy-score",
          tag: "falsy-score",
          feedback:
            '`0` is a valid score inside `some`. Check `result.tag === "some"` instead of testing truthiness.',
        },
      ],
    },
    twinRep: {
      conceptTag: "typed-event-pipeline",
      prompt:
        "Implement `firstScoreOr` in exercises/event-pipeline.ts: return the first `some` score from `events` (keeping `0`), or `fallback` when none match.",
      check: "node exercises/checks/event-pipeline.mjs --twin",
    },
    exercise: "exercises/event-pipeline.ts",
  },
  `
# Typed event pipeline

Real TypeScript code rarely uses narrowing, discriminated unions, or generics in isolation. A
pipeline receives a union of raw events, narrows each payload, wraps optional results in
\`Maybe<T>\`, and unwraps them cleanly downstream.

\`\`\`ts
type Maybe<T> = { tag: "some"; value: T } | { tag: "none" };

type PipelineEvent =
  | { kind: "metric"; value: number | string }
  | { kind: "batch"; items: ReadonlyArray<number> }
  | { kind: "ignore"; reason: string };
\`\`\`

Watch two subtle traps:

- \`Number("   ")\` evaluates to \`0\`, so check that a trimmed string is non-empty before parsing.
- An empty \`batch\` has no score at all (\`none\`), whereas a metric of \`0\` is a real score
  (\`some(0)\`).

## Exercise

Open \`exercises/event-pipeline.ts\` and implement \`extractScore\` and \`collectScores\`:

- \`metric\`: return \`some(n)\` for a finite number or trimmed finite numeric string; otherwise \`none\`.
- \`batch\`: return \`some(sum)\` when \`items\` is non-empty; otherwise \`none\`.
- \`ignore\`: return \`none\`.
- \`collectScores\`: return every \`some\` score in order, preserving \`0\`.

Run the check when you are done.
`,
);

const HARNESS = `// Shared by the course checks. Prints one line per case and exits 1 when any fails.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The workspace's own TypeScript first, else a global install on PATH.
function findTsc(fromDir) {
  try {
    return createRequire(join(fromDir, "noop.js")).resolve("typescript/bin/tsc");
  } catch {}
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const bundled = join(dir, "node_modules", "typescript", "bin", "tsc");
    if (existsSync(bundled)) return bundled;
    const shim = join(dir, "tsc");
    if (!existsSync(shim)) continue;
    try {
      const real = realpathSync(shim);
      if (/typescript[\\\\/]bin[\\\\/]tsc$/.test(real)) return real;
    } catch {}
  }
  return null;
}

// tsc --noEmit over the exercises project, failing only on errors in this exercise's file so
// unfinished work elsewhere never fails this check. Without TypeScript the step is skipped.
function typecheck(source) {
  const file = fileURLToPath(source);
  const dir = dirname(file);
  const tsc = findTsc(dir);
  if (tsc === null) {
    console.log("SKIP tsc --noEmit: TypeScript is not installed.");
    return true;
  }
  const run = spawnSync(
    process.execPath,
    [tsc, "--noEmit", "--pretty", "false", "-p", join(dir, "tsconfig.json")],
    { cwd: dir, encoding: "utf8" },
  );
  const lines = \`\${run.stdout ?? ""}\${run.stderr ?? ""}\`.split(/\\r?\\n/).filter((line) => line.trim());
  const errors = lines.filter((line) => line.replaceAll("\\\\", "/").startsWith(\`\${basename(file)}(\`));
  if (errors.length > 0) {
    console.log("FAIL tsc --noEmit");
    for (const line of errors.slice(0, 10)) console.log(\`  \${line}\`);
    return false;
  }
  // A tsc too old for the config, or one that crashed, is not the learner's mistake.
  if (run.error || (run.status !== 0 && !lines.some((line) => /\\(\\d+,\\d+\\): error /.test(line)))) {
    console.log(\`SKIP tsc --noEmit: \${run.error?.message ?? lines[0] ?? "tsc did not run."}\`);
    return true;
  }
  console.log("PASS tsc --noEmit");
  return true;
}

export async function runCases(cases, options = {}) {
  const typed = options.typecheck === undefined || typecheck(options.typecheck);
  let failed = 0;
  for (const { name, run, expected, misconception } of cases) {
    let actual;
    try {
      actual = await run();
    } catch (error) {
      actual = \`threw \${error instanceof Error ? error.message : String(error)}\`;
    }
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
      console.log(\`PASS \${name}\`);
      continue;
    }
    failed += 1;
    console.log(\`FAIL \${name}: expected \${JSON.stringify(expected)}, got \${JSON.stringify(actual)}\`);
    if (misconception !== undefined && misconception.when(actual)) {
      console.log(\`misconception:\${misconception.tag}\`);
    }
  }
  if (failed > 0) console.log(\`\${failed} of \${cases.length} cases failed.\`);
  if (!typed) console.log("Fix the type errors above: the check needs tsc --noEmit to pass too.");
  if (failed > 0 || !typed) process.exit(1);
  console.log(\`All \${cases.length} cases passed.\`);
}
`;

const TYPE_NARROWING_EXERCISE = `// Narrow each member of the union before using it. See course/nodes/type-narrowing.

export function describe(value: string | number | string[]): string {
  // TODO: return text(<length>), number(<rounded to 2 places>), or list(<count>).
  return "unknown";
}

// Twin rep: unlocked by the third hint. boolean -> flag(on) / flag(off),
// Date -> date(<yyyy-mm-dd in UTC>), undefined -> missing.
export function label(value: boolean | Date | undefined): string {
  return "unknown";
}
`;

const TYPE_NARROWING_CHECK = `import { runCases } from "./harness.mjs";

const source = new URL("../type-narrowing.ts", import.meta.url);
const { describe, label } = await import(source.href);
const twin = process.argv.includes("--twin");

const typeofArray = {
  tag: "typeof-array",
  when: (actual) => typeof actual === "string" && actual.startsWith("text("),
};

await runCases(
  twin
    ? [
        { name: "label(true)", run: () => label(true), expected: "flag(on)" },
        { name: "label(false)", run: () => label(false), expected: "flag(off)" },
        {
          name: "label(new Date(Date.UTC(2026, 10, 28)))",
          run: () => label(new Date(Date.UTC(2026, 10, 28))),
          expected: "date(2026-11-28)",
        },
        { name: "label(undefined)", run: () => label(undefined), expected: "missing" },
      ]
    : [
        { name: 'describe("hello")', run: () => describe("hello"), expected: "text(5)" },
        { name: "describe(3.14159)", run: () => describe(3.14159), expected: "number(3.14)" },
        { name: "describe(2)", run: () => describe(2), expected: "number(2)" },
        {
          name: 'describe(["a", "b"])',
          run: () => describe(["a", "b"]),
          expected: "list(2)",
          misconception: typeofArray,
        },
        { name: "describe([])", run: () => describe([]), expected: "list(0)", misconception: typeofArray },
      ],
  { typecheck: source },
);
`;

const DISCRIMINATED_UNIONS_EXERCISE = `// Switch on the discriminant. See course/nodes/discriminated-unions.

export type Event =
  | { kind: "click"; x: number; y: number }
  | { kind: "key"; key: string }
  | { kind: "scroll"; deltaY: number };

export function summarize(event: Event): string {
  switch (event.kind) {
    case "click":
      return \`click@\${event.x},\${event.y}\`;
    // TODO: handle "key" and "scroll", then prove exhaustiveness with \`never\`.
    default:
      return "unhandled";
  }
}

// Twin rep: unlocked by the third hint. ok -> ok:<value>, otherwise error:<error>.
export type Result = { ok: true; value: number } | { ok: false; error: string };

export function render(result: Result): string {
  return "unhandled";
}
`;

const DISCRIMINATED_UNIONS_CHECK = `import { runCases } from "./harness.mjs";

const source = new URL("../discriminated-unions.ts", import.meta.url);
const { summarize, render } = await import(source.href);
const twin = process.argv.includes("--twin");

const scrollSign = {
  tag: "scroll-sign",
  when: (actual) => actual === "scroll:up" || actual === "scroll:down",
};

await runCases(
  twin
    ? [
        { name: "render(ok 3)", run: () => render({ ok: true, value: 3 }), expected: "ok:3" },
        { name: "render(ok 0)", run: () => render({ ok: true, value: 0 }), expected: "ok:0" },
        {
          name: "render(error)",
          run: () => render({ ok: false, error: "offline" }),
          expected: "error:offline",
        },
      ]
    : [
        { name: "click", run: () => summarize({ kind: "click", x: 1, y: 2 }), expected: "click@1,2" },
        { name: "key", run: () => summarize({ kind: "key", key: "Enter" }), expected: "key:Enter" },
        {
          name: "scroll down",
          run: () => summarize({ kind: "scroll", deltaY: 40 }),
          expected: "scroll:down",
          misconception: scrollSign,
        },
        {
          name: "scroll up",
          run: () => summarize({ kind: "scroll", deltaY: -40 }),
          expected: "scroll:up",
          misconception: scrollSign,
        },
      ],
  { typecheck: source },
);
`;

const UNWRAP_EXERCISE = `// Keep the caller's type with a type parameter. See course/nodes/generic-unwrap.

export type Maybe<T> = { tag: "some"; value: T } | { tag: "none" };

export const some = <T>(value: T): Maybe<T> => ({ tag: "some", value });
export const none = <T>(): Maybe<T> => ({ tag: "none" });

export function unwrapOr<T>(maybe: Maybe<T>, fallback: T): T {
  // TODO: return the value inside \`some\`, or the fallback for \`none\`.
  return fallback;
}

// Twin rep: unlocked by the third hint. Keep the values of every \`some\`, in order.
export function unwrapAll<T>(maybes: ReadonlyArray<Maybe<T>>): T[] {
  return [];
}
`;

const UNWRAP_CHECK = `import { runCases } from "./harness.mjs";

const source = new URL("../unwrap.ts", import.meta.url);
const { some, none, unwrapOr, unwrapAll } = await import(source.href);
const twin = process.argv.includes("--twin");

// Only a learner who already unwraps truthy values has the falsy-value misconception.
const falsy = {
  tag: "falsy-value",
  when: (actual) => (actual === 7 || actual === "fallback") && unwrapOr(some(42), 7) === 42,
};

await runCases(
  twin
    ? [
        {
          name: "unwrapAll mixed",
          run: () => unwrapAll([some(1), none(), some(0), some(3)]),
          expected: [1, 0, 3],
        },
        { name: "unwrapAll empty", run: () => unwrapAll([]), expected: [] },
      ]
    : [
        { name: "unwrapOr(some(42), 7)", run: () => unwrapOr(some(42), 7), expected: 42 },
        { name: "unwrapOr(none(), 7)", run: () => unwrapOr(none(), 7), expected: 7 },
        {
          name: "unwrapOr(some(0), 7)",
          run: () => unwrapOr(some(0), 7),
          expected: 0,
          misconception: falsy,
        },
        {
          name: 'unwrapOr(some(""), "fallback")',
          run: () => unwrapOr(some(""), "fallback"),
          expected: "",
          misconception: falsy,
        },
      ],
  { typecheck: source },
);
`;

const EVENT_PIPELINE_EXERCISE = `// Compose narrowing, discriminated unions, and Maybe<T>. See course/nodes/typed-event-pipeline.

export type Maybe<T> = { tag: "some"; value: T } | { tag: "none" };

export type PipelineEvent =
  | { kind: "metric"; value: number | string }
  | { kind: "batch"; items: ReadonlyArray<number> }
  | { kind: "ignore"; reason: string };

export function extractScore(event: PipelineEvent): Maybe<number> {
  // TODO: switch on event.kind, narrow payloads, and prove exhaustiveness with \`never\`.
  return { tag: "none" };
}

export function collectScores(events: ReadonlyArray<PipelineEvent>): number[] {
  // TODO: keep every \`some\` score in order without dropping 0.
  return [];
}

// Twin rep: unlocked by the third hint. Return the first \`some\` score, or \`fallback\`.
export function firstScoreOr(events: ReadonlyArray<PipelineEvent>, fallback: number): number {
  return fallback;
}
`;

const EVENT_PIPELINE_CHECK = `import { runCases } from "./harness.mjs";

const source = new URL("../event-pipeline.ts", import.meta.url);
const { extractScore, collectScores, firstScoreOr } = await import(source.href);
const twin = process.argv.includes("--twin");

const emptyBatch = {
  tag: "empty-batch",
  when: (actual) => actual?.tag === "some" && actual?.value === 0,
};

const falsyScore = {
  tag: "falsy-score",
  when: (actual) => JSON.stringify(actual) === JSON.stringify([5, 7]),
};

await runCases(
  twin
    ? [
        {
          name: "firstScoreOr keeps 0",
          run: () =>
            firstScoreOr(
              [
                { kind: "ignore", reason: "noise" },
                { kind: "metric", value: 0 },
                { kind: "metric", value: 9 },
              ],
              42,
            ),
          expected: 0,
        },
        {
          name: "firstScoreOr skips empty batch",
          run: () =>
            firstScoreOr(
              [
                { kind: "batch", items: [] },
                { kind: "batch", items: [2, 3] },
              ],
              99,
            ),
          expected: 5,
        },
        {
          name: "firstScoreOr falls back",
          run: () => firstScoreOr([{ kind: "ignore", reason: "skip" }], 7),
          expected: 7,
        },
        { name: "firstScoreOr empty", run: () => firstScoreOr([], -1), expected: -1 },
      ]
    : [
        {
          name: "extractScore(metric number)",
          run: () => extractScore({ kind: "metric", value: 12 }),
          expected: { tag: "some", value: 12 },
        },
        {
          name: "extractScore(metric string)",
          run: () => extractScore({ kind: "metric", value: " 4.5 " }),
          expected: { tag: "some", value: 4.5 },
        },
        {
          name: "extractScore(metric invalid)",
          run: () => extractScore({ kind: "metric", value: "bad" }),
          expected: { tag: "none" },
        },
        {
          name: "extractScore(metric blank)",
          run: () => extractScore({ kind: "metric", value: "   " }),
          expected: { tag: "none" },
        },
        {
          name: "extractScore(batch)",
          run: () => extractScore({ kind: "batch", items: [2, 3, 5] }),
          expected: { tag: "some", value: 10 },
        },
        {
          name: "extractScore(empty batch)",
          run: () => extractScore({ kind: "batch", items: [] }),
          expected: { tag: "none" },
          misconception: emptyBatch,
        },
        {
          name: "extractScore(ignore)",
          run: () => extractScore({ kind: "ignore", reason: "heartbeat" }),
          expected: { tag: "none" },
        },
        {
          name: "collectScores mixed",
          run: () =>
            collectScores([
              { kind: "metric", value: 0 },
              { kind: "ignore", reason: "x" },
              { kind: "batch", items: [4, 1] },
              { kind: "metric", value: "7" },
            ]),
          expected: [0, 5, 7],
          misconception: falsyScore,
        },
      ],
  { typecheck: source },
);
`;

const GLOSSARY = `# Glossary

## Union type

A type that is one of several members, written \`A | B\`. Only what every member shares is usable
until a check narrows it.

## Type guard

A runtime check, such as \`typeof\`, \`Array.isArray\`, \`instanceof\`, or \`"key" in value\`, that
TypeScript reads to narrow a union inside the branch it guards.
`;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// Strict, and valid for Node's type stripping: the editor's language service and the checks'
// tsc --noEmit see the same errors.
const EXERCISES_TSCONFIG = json({
  compilerOptions: {
    target: "ES2022",
    lib: ["ES2022", "DOM"],
    module: "NodeNext",
    moduleResolution: "NodeNext",
    strict: true,
    noEmit: true,
    allowImportingTsExtensions: true,
    isolatedModules: true,
    skipLibCheck: true,
    types: [],
  },
  include: ["**/*.ts"],
});

/**
 * A small TypeScript course whose checks run on Node's built-in type stripping, plus
 * `tsc --noEmit` when TypeScript is installed.
 */
export const learnStarterCourseFiles: LearnStarterCourseFiles = [
  ["course/LEARNING_TREE.md", LEARNING_TREE],
  ["course/glossary.md", GLOSSARY],
  ["course/nodes/type-narrowing/material.md", TYPE_NARROWING],
  ["course/nodes/discriminated-unions/material.md", DISCRIMINATED_UNIONS],
  ["course/nodes/generic-unwrap/material.md", GENERIC_UNWRAP],
  ["course/nodes/typed-event-pipeline/material.md", TYPED_EVENT_PIPELINE],
  ["exercises/package.json", json({ private: true, type: "module" })],
  ["exercises/tsconfig.json", EXERCISES_TSCONFIG],
  ["exercises/type-narrowing.ts", TYPE_NARROWING_EXERCISE],
  ["exercises/discriminated-unions.ts", DISCRIMINATED_UNIONS_EXERCISE],
  ["exercises/unwrap.ts", UNWRAP_EXERCISE],
  ["exercises/event-pipeline.ts", EVENT_PIPELINE_EXERCISE],
  ["exercises/checks/harness.mjs", HARNESS],
  ["exercises/checks/type-narrowing.mjs", TYPE_NARROWING_CHECK],
  ["exercises/checks/discriminated-unions.mjs", DISCRIMINATED_UNIONS_CHECK],
  ["exercises/checks/unwrap.mjs", UNWRAP_CHECK],
  ["exercises/checks/event-pipeline.mjs", EVENT_PIPELINE_CHECK],
];

/**
 * Workspace-root configs that let an editor opened at the root, or `tsc --noEmit` run there,
 * type-check the exercises. Written only where the workspace has none, never over a project's own.
 */
export const learnStarterWorkspaceFiles: LearnStarterCourseFiles = [
  ["tsconfig.json", json({ extends: "./exercises/tsconfig.json" })],
  [
    "package.json",
    json({
      private: true,
      type: "module",
      scripts: { typecheck: "tsc --noEmit" },
      devDependencies: { typescript: "^6.0.0" },
    }),
  ],
];

/**
 * Materializes the course and exercise files for a verified blueprint, falling back to the
 * default TypeScript starter course for `"starter-ts"` or unknown ids.
 */
export function materializeBlueprintWorkspaceFiles(blueprintId?: string): LearnStarterCourseFiles {
  if (blueprintId === TS_TO_GO_BLUEPRINT_ID) {
    return materializeTsToGoAiReviewFiles();
  }
  return learnStarterCourseFiles;
}
