import { stringify as stringifyYaml } from "yaml";

/** Workspace-relative paths, with `/` separators, mapped to their contents. */
export type LearnStarterCourseFiles = ReadonlyArray<readonly [path: string, contents: string]>;

const nodeMaterial = (frontmatter: Record<string, unknown>, body: string) =>
  `---\n${stringifyYaml(frontmatter, { lineWidth: 0 })}---\n\n${body.trim()}\n`;

const LEARNING_TREE = `# TypeScript Foundations

Three small exercises about how TypeScript learns what a value is. Each node has a check you run
from the Learn pane; the code you edit lives in \`exercises/\`.

- [Type narrowing](nodes/type-narrowing/material.md)
  - [Discriminated unions](nodes/discriminated-unions/material.md)
- [Generic unwrap](nodes/generic-unwrap/material.md)
`;

const TYPE_NARROWING = nodeMaterial(
  {
    title: "Type narrowing",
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
# Type narrowing

A union type like \`string | number | string[]\` says a value is *one of* several things. TypeScript
only lets you use what every member shares until a runtime check proves which member you hold. That
proof is called **narrowing**.

\`\`\`ts
function size(value: string | string[]): number {
  if (Array.isArray(value)) {
    return value.length; // value: string[]
  }
  return value.length; // value: string
}
\`\`\`

The checks TypeScript understands include:

- \`typeof value === "string"\` (also \`"number"\`, \`"boolean"\`, \`"undefined"\`, \`"function"\`)
- \`Array.isArray(value)\` for arrays
- \`value instanceof Date\` for class instances
- \`"key" in value\` for objects with a property

One trap: \`typeof []\` and \`typeof null\` are both \`"object"\`, so \`typeof\` alone cannot tell an array
from other objects.

## Exercise

Open \`exercises/type-narrowing.ts\` and implement \`describe\`:

| Input      | Output                          |
| ---------- | ------------------------------- |
| \`string\`   | \`text(<length>)\`                |
| \`number\`   | \`number(<rounded to 2 places>)\` |
| \`string[]\` | \`list(<count>)\`                 |

Run the check when you are done.
`,
);

const DISCRIMINATED_UNIONS = nodeMaterial(
  {
    title: "Discriminated unions",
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

const HARNESS = `// Shared by the course checks. Prints one line per case and exits 1 when any fails.
export async function runCases(cases) {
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
  if (failed > 0) {
    console.log(\`\${failed} of \${cases.length} cases failed.\`);
    process.exit(1);
  }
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

const { describe, label } = await import("../type-narrowing.ts");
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

const { summarize, render } = await import("../discriminated-unions.ts");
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

const { some, none, unwrapOr, unwrapAll } = await import("../unwrap.ts");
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
);
`;

/** A small TypeScript course whose checks run on Node's built-in type stripping, nothing else. */
export const learnStarterCourseFiles: LearnStarterCourseFiles = [
  ["course/LEARNING_TREE.md", LEARNING_TREE],
  ["course/nodes/type-narrowing/material.md", TYPE_NARROWING],
  ["course/nodes/discriminated-unions/material.md", DISCRIMINATED_UNIONS],
  ["course/nodes/generic-unwrap/material.md", GENERIC_UNWRAP],
  ["exercises/package.json", `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`],
  ["exercises/type-narrowing.ts", TYPE_NARROWING_EXERCISE],
  ["exercises/discriminated-unions.ts", DISCRIMINATED_UNIONS_EXERCISE],
  ["exercises/unwrap.ts", UNWRAP_EXERCISE],
  ["exercises/checks/harness.mjs", HARNESS],
  ["exercises/checks/type-narrowing.mjs", TYPE_NARROWING_CHECK],
  ["exercises/checks/discriminated-unions.mjs", DISCRIMINATED_UNIONS_CHECK],
  ["exercises/checks/unwrap.mjs", UNWRAP_CHECK],
];
