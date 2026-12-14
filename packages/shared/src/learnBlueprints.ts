import type {
  LearnCourseIntake,
  LearnTargetSurface,
  LearnVerificationTier,
  LearnVisualPrimitiveSpec,
  LearnWagerSpec,
} from "@t3tools/contracts/learn";
import { stringify as stringifyYaml } from "yaml";

/** Summary shape shared with callers that only need a blueprint's id, title, and runtime. */
export interface LearnBlueprintSummary {
  readonly id: string;
  readonly title: string;
  /** The runtime its checks need, such as `go` or `node`, probed by `learn.preflight`. */
  readonly runtime: string;
}

/** Curated, compiler-verified course blueprint shipped with Heurel. */
export interface LearnVerifiedBlueprint extends LearnBlueprintSummary {
  readonly subtitle: string;
  readonly goal: string;
  readonly targetSurface: LearnTargetSurface;
  readonly targetApp: string;
  readonly verificationTier: LearnVerificationTier;
  readonly provenance: "verified-blueprint";
  readonly tags: ReadonlyArray<string>;
  readonly recommendedFor: ReadonlyArray<string>;
  readonly estimatedFirstWinSec: number;
  readonly runtimeRequirement: string;
  readonly generators: ReadonlyArray<string>;
  readonly starterWager: LearnWagerSpec;
  readonly visualPrimitives: ReadonlyArray<LearnVisualPrimitiveSpec>;
}

/** A bounded diagnostic question used during adaptive intake before course generation. */
export interface LearnAdaptiveIntakeProbe {
  readonly id: string;
  readonly kind: "single-choice" | "prediction" | "code-comparison";
  readonly prompt: string;
  readonly codeSnippet?: string | undefined;
  readonly language?: string | undefined;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly affectsPlanHint: string;
}

export const TS_TO_GO_BLUEPRINT_ID = "ts-to-go-ai-review";
export const STARTER_TS_BLUEPRINT_ID = "starter-ts";

const TS_TO_GO_STARTER_WAGER: LearnWagerSpec = {
  id: "go-has-stock-zero-value",
  prompt:
    "This function is supposed to tell whether `item` exists in the catalog. A product exists, but its remaining quantity is `0`. What does `HasStock` return?",
  codeSnippet: [
    "func HasStock(stock map[string]int, item string) bool {",
    "    return stock[item] != 0",
    "}",
  ].join("\n"),
  language: "go",
  options: [
    { id: "true", label: "true" },
    { id: "false", label: "false" },
    { id: "panic", label: "panics with KeyError" },
    { id: "compile-error", label: "compile error" },
  ],
  correctOptionId: "false",
  explanation:
    "Go maps return the zero value (0 for int) for missing keys, making a missing key indistinguishable from a real 0 quantity unless you use two-value comma-ok lookup `_, ok := stock[item]` (unlike TypeScript's `Map.has()` / `undefined`).",
  verificationTier: "tier1-executable",
  conceptTag: "go-zero-value-absence",
  misconceptionTag: "map-zero-value-as-missing",
};

const TS_TO_GO_VISUAL_PRIMITIVES: ReadonlyArray<LearnVisualPrimitiveSpec> = [
  {
    kind: "state-memory-diff",
    id: "go-slice-backing-array-diff",
    title: "Slice header copy vs shared backing array",
    summary:
      "Appending to a sub-slice with spare capacity overwrites the original slice's backing array.",
    language: "go",
    frames: [
      {
        id: "before-append",
        label: 'Before append(sub, "promo")',
        caption: "`base` and `sub` have distinct slice headers, but both point at array `0x100`.",
        slots: [
          {
            name: "backing[0..3]",
            value: '["pen", "pad", "ink", ""]',
            address: "0x100",
            status: "unchanged",
          },
          {
            name: "base",
            value: "ptr=0x100 len=3 cap=4",
            pointsTo: "backing[0..3]",
            status: "aliased",
          },
          {
            name: "sub := base[:2]",
            value: "ptr=0x100 len=2 cap=4",
            pointsTo: "backing[0..3]",
            status: "aliased",
          },
        ],
      },
      {
        id: "after-append",
        label: 'After append(sub, "promo")',
        caption:
          'Because `cap(sub) == 4`, Go writes "promo" into slot 2 of `0x100`, silently mutating `base[2]`.',
        slots: [
          {
            name: "backing[0..3]",
            value: '["pen", "pad", "promo", ""]',
            address: "0x100",
            status: "changed",
          },
          {
            name: "base",
            value: '["pen", "pad", "promo"]',
            pointsTo: "backing[0..3]",
            status: "aliased",
          },
          {
            name: "sub",
            value: '["pen", "pad", "promo"]',
            pointsTo: "backing[0..3]",
            status: "changed",
          },
        ],
      },
    ],
  },
  {
    kind: "execution-timeline",
    id: "go-error-value-guard-timeline",
    title: "Swallowed error vs guarded return",
    summary:
      "Ignoring `err` lets execution continue with a zero-value struct instead of failing fast.",
    language: "go",
    code: [
      "order, err := LoadOrder(id)",
      "if err != nil {",
      '    return 0, fmt.Errorf("load order %s: %w", id, err)',
      "}",
      "return order.TotalCents, nil",
    ].join("\n"),
    steps: [
      {
        id: "call-load",
        label: "Call LoadOrder(id)",
        caption: "Storage returns `Order{}` and `ErrNotFound`; Go does not throw an exception.",
        activeLine: 1,
        stateSummary: "order = Order{TotalCents: 0}, err = ErrNotFound",
        outcome: "warn",
      },
      {
        id: "check-err",
        label: "Guard `if err != nil`",
        caption:
          "Explicitly checking `err` stops zero-value `TotalCents == 0` from leaking downstream.",
        activeLine: 2,
        stateSummary: "branch taken -> wrap error with %w",
        outcome: "error",
      },
      {
        id: "return-wrapped",
        label: "Return wrapped error",
        caption: "Callers can inspect the cause with `errors.Is(err, ErrNotFound)`.",
        activeLine: 3,
        stateSummary: 'returns (0, "load order ord-9: not found")',
        outcome: "ok",
      },
    ],
  },
  {
    kind: "causal-parameter-explorer",
    id: "go-channel-buffer-explorer",
    title: "Channel buffer capacity vs blocking sends",
    summary:
      "Predict when a producer goroutine finishes immediately, blocks for a consumer, or deadlocks.",
    predictPrompt:
      "Before moving the sliders, predict what happens when `inFlightSends` exceeds `bufferSize` with zero active receivers.",
    parameters: [
      {
        id: "bufferSize",
        label: "Channel buffer size",
        min: 0,
        max: 4,
        step: 1,
        defaultValue: 1,
        unit: "slots",
      },
      {
        id: "inFlightSends",
        label: "Queued sends",
        min: 1,
        max: 5,
        step: 1,
        defaultValue: 2,
        unit: "msgs",
      },
      {
        id: "activeReceivers",
        label: "Active receivers",
        min: 0,
        max: 2,
        step: 1,
        defaultValue: 0,
        unit: "goroutines",
      },
    ],
    outcomes: [
      {
        id: "non-blocking",
        label: "Send completes immediately",
        description: "Buffer capacity absorbs every queued send without waiting for a receiver.",
        thresholdHint: "inFlightSends <= bufferSize",
      },
      {
        id: "deadlock",
        label: "Goroutine leaks or deadlocks",
        description: "Buffer is full and no receiver will drain it, so the sender blocks forever.",
        thresholdHint: "inFlightSends > bufferSize and activeReceivers == 0",
      },
      {
        id: "backpressure",
        label: "Blocks until receiver drains",
        description:
          "Producer pauses on backpressure until an active receiver reads from the channel.",
        thresholdHint: "inFlightSends > bufferSize and activeReceivers >= 1",
      },
    ],
    presets: [
      {
        id: "unbuffered-deadlock",
        label: "Unbuffered with no receiver",
        values: { bufferSize: 0, inFlightSends: 1, activeReceivers: 0 },
      },
      {
        id: "buffered-burst",
        label: "Buffer absorbs burst",
        values: { bufferSize: 2, inFlightSends: 2, activeReceivers: 0 },
      },
      {
        id: "steady-worker",
        label: "Consumer drains backpressure",
        values: { bufferSize: 1, inFlightSends: 3, activeReceivers: 1 },
      },
    ],
    rules: [
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 1 },
          { parameterId: "bufferSize", op: "gte", value: 1 },
        ],
      },
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 2 },
          { parameterId: "bufferSize", op: "gte", value: 2 },
        ],
      },
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 3 },
          { parameterId: "bufferSize", op: "gte", value: 3 },
        ],
      },
      {
        outcomeId: "non-blocking",
        when: [
          { parameterId: "inFlightSends", op: "lte", value: 4 },
          { parameterId: "bufferSize", op: "gte", value: 4 },
        ],
      },
      {
        outcomeId: "deadlock",
        when: [{ parameterId: "activeReceivers", op: "eq", value: 0 }],
      },
      {
        outcomeId: "backpressure",
        when: [{ parameterId: "activeReceivers", op: "gte", value: 1 }],
      },
    ],
  },
];

const STARTER_TS_WAGER: LearnWagerSpec = {
  id: "ts-typeof-array-trap",
  prompt:
    'Given `value: string | string[]`, you write `if (typeof value === "object")`. What does `typeof ["a", "b"]` return at runtime?',
  codeSnippet: [
    "function size(value: string | string[]): number {",
    '  return typeof value === "object" ? value.length : value.length;',
    "}",
  ].join("\n"),
  language: "ts",
  options: [
    { id: "array", label: '"array"' },
    { id: "object", label: '"object"' },
    { id: "list", label: '"list"' },
    { id: "string-array", label: '"string[]"' },
  ],
  correctOptionId: "object",
  explanation:
    'In JavaScript and TypeScript, `typeof []` evaluates to `"object"`, not `"array"`. Use `Array.isArray(value)` to narrow array members safely.',
  verificationTier: "tier1-executable",
  conceptTag: "type-narrowing",
  misconceptionTag: "typeof-array",
};

const STARTER_TS_VISUAL_PRIMITIVES: ReadonlyArray<LearnVisualPrimitiveSpec> = [
  {
    kind: "execution-timeline",
    id: "ts-narrowing-branch-timeline",
    title: "Control-flow union narrowing",
    summary: "Each returning type guard removes one member from the union below it.",
    language: "ts",
    code: [
      "function describe(value: string | number | string[]): string {",
      "  if (Array.isArray(value)) return `list(${value.length})`;",
      '  if (typeof value === "string") return `text(${value.length})`;',
      "  return `number(${Number(value.toFixed(2))})`;",
      "}",
    ].join("\n"),
    steps: [
      {
        id: "entry",
        label: "Function entry",
        caption: "Only operations shared by all three union members are valid.",
        activeLine: 1,
        stateSummary: "value: string | number | string[]",
        outcome: "ok",
      },
      {
        id: "array-guard",
        label: "Array.isArray guard",
        caption:
          "Inside the branch `value` is `string[]`; after it returns, `string[]` is eliminated.",
        activeLine: 2,
        stateSummary: "remaining below: string | number",
        outcome: "ok",
      },
      {
        id: "string-guard",
        label: "typeof string guard",
        caption: "Only `number` survives to the final return, so `value.toFixed(2)` type-checks.",
        activeLine: 4,
        stateSummary: "remaining: number",
        outcome: "ok",
      },
    ],
  },
];

export const LEARN_VERIFIED_BLUEPRINTS: ReadonlyArray<LearnVerifiedBlueprint> = [
  {
    id: TS_TO_GO_BLUEPRINT_ID,
    title: "TypeScript → Go: Review & Ship AI-Written Backend Services",
    subtitle: "AI can write your Go service. Heurel teaches you whether you should ship it.",
    goal: "Audit, fix, and ship AI-written Go backend services by catching zero-value, aliasing, error, and concurrency bugs.",
    targetSurface: "code",
    targetApp: "VS Code",
    verificationTier: "tier1-executable",
    provenance: "verified-blueprint",
    tags: ["go", "golang", "typescript", "backend", "ai-code-review", "concurrency", "slices"],
    recommendedFor: [
      "TypeScript or JavaScript engineers moving to Go backends",
      "Engineers reviewing and shipping AI-generated Go services",
    ],
    estimatedFirstWinSec: 90,
    runtimeRequirement: "go",
    runtime: "go",
    generators: [
      "Values & Zero-Value Absence (comma-ok vs TS undefined)",
      "Value Copies vs. Slice & Map Aliasing (backing-array mutation traps)",
      "Explicit Errors as Values (early guards & wrapping vs try/catch or panic)",
      "Map Ordering & Concurrency/Buffer Guarantees (why 200 identical runs still hide nondeterminism and deadlocks)",
      "Auditing & Fixing AI-Written Go PRs (finding silent zero-value, slice-aliasing & swallowed-error bugs in a realistic Redis-boundary inventory service)",
    ],
    starterWager: TS_TO_GO_STARTER_WAGER,
    visualPrimitives: TS_TO_GO_VISUAL_PRIMITIVES,
  },
  {
    id: STARTER_TS_BLUEPRINT_ID,
    title: "TypeScript Foundations",
    subtitle: "Narrow unions, exhaust discriminated switches, and preserve generic types.",
    goal: "Master runtime type narrowing, exhaustive discriminated unions, generic unwrapping, and typed event pipelines.",
    targetSurface: "code",
    targetApp: "VS Code",
    verificationTier: "tier1-executable",
    provenance: "verified-blueprint",
    tags: ["typescript", "type-narrowing", "discriminated-unions", "generics", "pipelines"],
    recommendedFor: [
      "JavaScript developers adopting strict TypeScript",
      "Engineers tightening runtime-to-type boundaries",
    ],
    estimatedFirstWinSec: 90,
    runtimeRequirement: "node",
    runtime: "node",
    generators: [
      "Runtime Type Narrowing (Array.isArray & typeof guards)",
      "Exhaustive Discriminated Unions (never checks in switch)",
      "Generic Optional Unwrapping (tag checks vs truthiness traps)",
      "Typed Event Pipelines (composing narrowing, unions, and Maybe<T>)",
    ],
    starterWager: STARTER_TS_WAGER,
    visualPrimitives: STARTER_TS_VISUAL_PRIMITIVES,
  },
];

export function findLearnBlueprint(id: string): LearnVerifiedBlueprint | undefined {
  return LEARN_VERIFIED_BLUEPRINTS.find((blueprint) => blueprint.id === id);
}

const GO_GOAL_PATTERN = /\b(?:go|golang)\b/i;
const TS_SWITCH_CONTEXT_PATTERN =
  /\b(?:typescript|ts|javascript|js|node|frontend|ai|review|backend|service|pr|switch|migrating|coming from)\b/i;
const TS_FOUNDATIONS_PATTERN =
  /\b(?:typescript|type narrowing|discriminated unions?|generics?|typed event pipeline)\b/i;

/**
 * Matches a learner's stated goal and prior background to a verified blueprint when one fits
 * directly, returning `undefined` when custom course authoring should take over.
 */
export function matchVerifiedBlueprint(intake: {
  readonly goal: string;
  readonly priorBackground?: string | undefined;
}): LearnVerifiedBlueprint | undefined {
  const goal = intake.goal.trim();
  const background = intake.priorBackground?.trim() ?? "";
  if (goal.length === 0) return undefined;

  if (
    GO_GOAL_PATTERN.test(goal) &&
    (TS_SWITCH_CONTEXT_PATTERN.test(background) || TS_SWITCH_CONTEXT_PATTERN.test(goal))
  ) {
    return findLearnBlueprint(TS_TO_GO_BLUEPRINT_ID);
  }
  if (GO_GOAL_PATTERN.test(goal) && /\b(?:learn|backend|api|server|microservices?)\b/i.test(goal)) {
    return findLearnBlueprint(TS_TO_GO_BLUEPRINT_ID);
  }
  if (!GO_GOAL_PATTERN.test(goal) && TS_FOUNDATIONS_PATTERN.test(goal)) {
    return findLearnBlueprint(STARTER_TS_BLUEPRINT_ID);
  }
  return undefined;
}

const PRIOR_ENGINEERING_PATTERN =
  /\b(?:typescript|javascript|python|rust|java|c#|c\+\+|kotlin|swift|ruby|php|go|golang|scala|elixir|node\.?js|react|backend|frontend|full[- ]?stack|production|engineer|developer|swe|shipping|years?\b)/i;

const EXPLICIT_BEGINNER_PATTERN =
  /\b(?:complete beginner|brand new|never coded|no programming|first language|from zero|total beginner|no prior)\b/i;

const ADVANCED_PRACTITIONER_PATTERN =
  /\b(?:already (?:write|ship|use|run|work in)|production experience in (?:it|this)|staff|principal|architect|internals|deep dive|advanced|expert|5\+\s*years|10\s*years)\b/i;

const TARGET_DOMAIN_TOKENS = [
  "go",
  "golang",
  "typescript",
  "rust",
  "python",
  "blender",
  "figma",
  "excel",
] as const;

function backgroundAlreadyUsesGoalDomain(goal: string, background: string): boolean {
  const lowerGoal = goal.toLowerCase();
  const lowerBg = background.toLowerCase();
  return TARGET_DOMAIN_TOKENS.some((token) => {
    const pattern = new RegExp(`\\b${token}\\b`, "i");
    return (
      pattern.test(lowerGoal) &&
      pattern.test(lowerBg) &&
      /\b(?:already|production|years?|shipping|daily|professionally|senior|staff|lead)\b/i.test(
        lowerBg,
      )
    );
  });
}

/**
 * Infers course pacing level from intake context without defaulting experienced engineers to
 * `beginner`: language switchers with prior software/production background land at `intermediate`,
 * practitioners already shipping in the target domain land at `advanced`, and genuinely new
 * learners land at `beginner`.
 */
export function inferLearnerLevel(
  intake: Pick<LearnCourseIntake, "goal" | "priorBackground" | "weeklyHours">,
): "beginner" | "intermediate" | "advanced" {
  const goal = intake.goal?.trim() ?? "";
  const background = intake.priorBackground?.trim() ?? "";
  const combined = `${goal} ${background}`.trim();

  if (EXPLICIT_BEGINNER_PATTERN.test(background)) {
    return "beginner";
  }

  if (
    backgroundAlreadyUsesGoalDomain(goal, background) ||
    (/\b(?:advanced|internals|runtime|compiler|profiling|lock-free|production tuning)\b/i.test(
      goal,
    ) &&
      PRIOR_ENGINEERING_PATTERN.test(background))
  ) {
    return "advanced";
  }

  if (PRIOR_ENGINEERING_PATTERN.test(background)) {
    return "intermediate";
  }

  if (ADVANCED_PRACTITIONER_PATTERN.test(combined) && !EXPLICIT_BEGINNER_PATTERN.test(combined)) {
    return "advanced";
  }

  if (
    /\b(?:intermediate|switch(?:ing)? from|coming from|migrating from|review(?:ing)? ai)\b/i.test(
      goal,
    )
  ) {
    return "intermediate";
  }

  return "beginner";
}

/**
 * Produces up to 3 constrained diagnostic probes tailored to the learner's stated goal and prior
 * background, so onboarding calibrates pacing before generating or materializing a course.
 */
export function buildAdaptiveIntakeProbes(intake: {
  readonly goal: string;
  readonly priorBackground?: string | undefined;
  readonly weeklyHours?: number | undefined;
}): ReadonlyArray<LearnAdaptiveIntakeProbe> {
  const matched = matchVerifiedBlueprint(intake);

  if (matched?.id === TS_TO_GO_BLUEPRINT_ID || GO_GOAL_PATTERN.test(intake.goal)) {
    return [
      {
        id: "go-map-zero-value",
        kind: "prediction",
        prompt: TS_TO_GO_STARTER_WAGER.prompt,
        codeSnippet: TS_TO_GO_STARTER_WAGER.codeSnippet,
        language: "go",
        options: TS_TO_GO_STARTER_WAGER.options,
        affectsPlanHint:
          "Decides whether v0 spends time on Go zero-value absence (`comma-ok`) or fast-tracks straight to slice aliasing.",
      },
      {
        id: "go-slice-aliasing",
        kind: "code-comparison",
        prompt:
          'A reviewer wants `addPromo(cart)` to return a slice with "promo" appended without mutating `base`. Which snippet guarantees `base` cannot be overwritten?',
        codeSnippet: [
          "// Option A",
          'sub := base[:2]; next := append(sub, "promo")',
          "",
          "// Option B",
          'copySlice := slices.Clone(base[:2]); next := append(copySlice, "promo")',
        ].join("\n"),
        language: "go",
        options: [
          { id: "option-a", label: "Option A: slicing base[:2] already allocates a new array" },
          { id: "option-b", label: "Option B: slices.Clone detaches the backing array first" },
          { id: "both", label: "Both A and B leave base untouched" },
        ],
        affectsPlanHint: "Calibrates depth on value copies vs backing-array aliasing in v1.",
      },
      {
        id: "go-error-boundary",
        kind: "single-choice",
        prompt:
          "In an AI-written Go HTTP handler, a helper returns `(Order, error)` and the handler calls `order, _ := loadOrder(id)`. What is the biggest risk?",
        options: [
          {
            id: "silent-zero-value",
            label: "Execution continues with a zero-value Order{} and silently ships bad data",
          },
          { id: "compile-error", label: "Go refuses to compile when an error is assigned to `_`" },
          { id: "automatic-panic", label: "The runtime panics automatically when err != nil" },
        ],
        affectsPlanHint:
          "Sets pacing on explicit error guards, wrapping (`%w`), and PR audit checklists in v2 and v4.",
      },
    ];
  }

  if (matched?.id === STARTER_TS_BLUEPRINT_ID || TS_FOUNDATIONS_PATTERN.test(intake.goal)) {
    return [
      {
        id: "ts-typeof-array",
        kind: "prediction",
        prompt: STARTER_TS_WAGER.prompt,
        codeSnippet: STARTER_TS_WAGER.codeSnippet,
        language: "ts",
        options: STARTER_TS_WAGER.options,
        affectsPlanHint: "Decides whether to start with runtime type guards or jump to unions.",
      },
      {
        id: "ts-exhaustiveness",
        kind: "code-comparison",
        prompt:
          "You want a compile error whenever someone adds a new member to a discriminated union. Which `default` branch enforces it?",
        codeSnippet: [
          "// Option A",
          "default: return 'unknown';",
          "",
          "// Option B",
          "default: { const unreachable: never = event; return unreachable; }",
        ].join("\n"),
        language: "ts",
        options: [
          { id: "option-a", label: "Option A: fallback string in default" },
          { id: "option-b", label: "Option B: assign leftover event to never" },
          { id: "neither", label: "TypeScript enforces switch exhaustiveness automatically" },
        ],
        affectsPlanHint: "Tunes the discriminated-unions cluster depth.",
      },
      {
        id: "ts-falsy-maybe",
        kind: "single-choice",
        prompt:
          "Why does `maybe.value || fallback` fail on `Maybe<number>` when `maybe` is `{ tag: 'some', value: 0 }`?",
        options: [
          { id: "falsy-zero", label: "0 is falsy in JavaScript, so `||` discards a real value" },
          { id: "null-only", label: "`||` only triggers on null and undefined" },
          { id: "type-error", label: "TypeScript forbids `||` on numbers" },
        ],
        affectsPlanHint: "Adjusts generic unwrapping practice focus.",
      },
    ];
  }

  const level = inferLearnerLevel(intake);
  return [
    {
      id: "intake-familiarity",
      kind: "single-choice",
      prompt: `How much hands-on work have you done so far toward "${intake.goal.trim() || "this topic"}"?`,
      options: [
        { id: "brand-new", label: "Never tried it yet: start with a guided 90-second first win" },
        {
          id: "read-some",
          label: "Read docs or used adjacent tools: bridge from what I already know",
        },
        {
          id: "shipping",
          label: "Already building with it: focus on failure modes, edge cases, and review",
        },
      ],
      affectsPlanHint: `Confirms inferred level (${level}) and sets Tier 0 scaffolding.`,
    },
    {
      id: "intake-focus",
      kind: "single-choice",
      prompt: "Which outcome matters most in your first week?",
      options: [
        { id: "review-debug", label: "Auditing, debugging, and verifying real outputs" },
        { id: "build-small", label: "Building a small end-to-end project from v0 to v4" },
        { id: "mental-model", label: "Sharpening core mental models with prediction wagers" },
      ],
      affectsPlanHint: "Chooses the whole-task progression and generator emphasis.",
    },
    {
      id: "intake-environment",
      kind: "single-choice",
      prompt: "Is the local toolchain or target app already installed on this machine?",
      options: [
        { id: "ready", label: "Yes: run executable checks locally" },
        { id: "unsure", label: "Not sure: run preflight and start with a zero-setup wager first" },
        { id: "no-install", label: "Not yet: keep Minute 1 zero-install with clear setup help" },
      ],
      affectsPlanHint: "Decides whether to run `learn.preflight` before opening hands-on checks.",
    },
  ];
}

/** Workspace-relative file entry materialized from a verified blueprint. */
export type LearnBlueprintWorkspaceFiles = ReadonlyArray<readonly [path: string, contents: string]>;

const materialFile = (frontmatter: Record<string, unknown>, body: string) =>
  `---\n${stringifyYaml(frontmatter, { lineWidth: 0 })}---\n\n${body.trim()}\n`;

const jsonFile = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const TS_TO_GO_TASTE = `# Learning taste: TypeScript to Go AI Code Review

## Learner & Lens

TypeScript engineers reviewing and shipping AI-written Go backend services. Map every Go guarantee
directly onto the TypeScript intuition it breaks, without re-teaching variables or loops.

## Core Generators (4C/ID v0 -> v4)

1. \`v0\`: Zero-value absence (\`comma-ok\` vs TypeScript \`undefined\` / \`Map.has\`)
2. \`v1\`: Value copies vs slice & map backing-array aliasing
3. \`v2\`: Explicit errors as values (\`if err != nil\`, \`%w\`, \`errors.Is\`) vs \`try/catch\`
4. \`v3\`: Map iteration nondeterminism & buffered channel backpressure/deadlocks
5. \`v4\`: Capstone audit of an AI-written inventory cache service across a Redis-style store boundary

## Verification Strategy

- Every concept card opens with a verifiable prediction wager and a bounded visual primitive.
- Every hands-on node runs deterministic \`go test\` checks via safe argv (\`node exercises/checks/<slug>.mjs\`)
  plus a distinct \`--twin\` transfer check. Missing Go toolchains report \`FAIL toolchain:\` so the runner
  marks \`environment_blocked\` instead of penalizing the learner.
`;

const TS_TO_GO_GLOSSARY = `# Glossary

## Zero value

The default value Go assigns to every uninitialized variable or missing map lookup (\`0\` for numbers,
\`""\` for strings, \`false\` for booleans, \`nil\` for slices, maps, pointers, and interfaces).

## Comma-ok idiom

Go's two-value lookup syntax \`val, ok := m[key]\` where \`ok\` is \`true\` only when \`key\` is present in
the map, even if \`val\` is the zero value.

## Backing array

The contiguous underlying array a Go slice header (\`ptr\`, \`len\`, \`cap\`) points into. Multiple slices
can share one backing array until \`append\` exceeds capacity.

## Error wrapping

Attaching context to an error with \`fmt.Errorf("...: %w", err)\` so callers can still match the
underlying sentinel error using \`errors.Is\`.
`;

const TS_TO_GO_TREE = jsonFile({
  id: TS_TO_GO_BLUEPRINT_ID,
  title: "TypeScript → Go: AI Service Review",
  goal: "Audit, fix, and ship AI-written Go backend services without silent bugs.",
  recommendedGoal: "v4-audit-ai-go-pr",
  targetApp: "VS Code",
  target: { surface: "code", appId: "vscode", displayName: "VS Code", tier0: true },
  verifierKind: "shell",
  clusters: [
    {
      id: "values",
      title: "Values & Aliasing",
      color: "blue",
      icon: "compass",
      description: "Zero-value map absence and shared slice backing arrays.",
    },
    {
      id: "errors",
      title: "Explicit Errors",
      color: "amber",
      icon: "bug",
      description: "Guarding every error return and preserving sentinel causes.",
    },
    {
      id: "concurrency",
      title: "Order & Buffers",
      color: "violet",
      icon: "layers",
      description: "Deterministic map output and channel buffer capacity invariants.",
    },
    {
      id: "audit",
      title: "AI PR Audit",
      color: "emerald",
      icon: "trophy",
      description: "Auditing and fixing a realistic AI-written Go inventory service.",
    },
  ],
  nodes: [
    {
      slug: "v0-zero-value-absence",
      title: "Zero-value absence",
      kind: "article",
      landmark: true,
      cluster: "values",
      icon: "compass",
    },
    {
      slug: "v0-fix-has-stock",
      title: "Fix HasStock",
      kind: "hands-on",
      companionOf: "v0-zero-value-absence",
      cluster: "values",
      icon: "flame",
      prerequisites: ["v0-zero-value-absence"],
    },
    {
      slug: "v1-value-and-slice-aliasing",
      title: "Slice aliasing",
      kind: "article",
      cluster: "values",
      icon: "book",
      prerequisites: ["v0-fix-has-stock"],
    },
    {
      slug: "v1-fix-cart-slice",
      title: "Fix cart slice",
      kind: "hands-on",
      companionOf: "v1-value-and-slice-aliasing",
      cluster: "values",
      icon: "flame",
      prerequisites: ["v1-value-and-slice-aliasing"],
    },
    {
      slug: "v2-explicit-errors",
      title: "Errors as values",
      kind: "article",
      landmark: true,
      cluster: "errors",
      icon: "compass",
      prerequisites: ["v0-fix-has-stock"],
    },
    {
      slug: "v2-guard-order-errors",
      title: "Guard order errors",
      kind: "hands-on",
      companionOf: "v2-explicit-errors",
      cluster: "errors",
      icon: "flame",
      prerequisites: ["v2-explicit-errors"],
    },
    {
      slug: "v3-map-order-and-buffers",
      title: "Order and buffers",
      kind: "article",
      landmark: true,
      cluster: "concurrency",
      icon: "compass",
      prerequisites: ["v1-fix-cart-slice", "v2-guard-order-errors"],
    },
    {
      slug: "v3-stabilize-report",
      title: "Stabilize report",
      kind: "hands-on",
      companionOf: "v3-map-order-and-buffers",
      cluster: "concurrency",
      icon: "flame",
      prerequisites: ["v3-map-order-and-buffers"],
    },
    {
      slug: "v4-audit-ai-go-pr",
      title: "Audit AI Go PR",
      kind: "hands-on",
      role: "capstone",
      cluster: "audit",
      icon: "trophy",
      prerequisites: ["v1-fix-cart-slice", "v2-guard-order-errors", "v3-stabilize-report"],
    },
  ],
});

const V0_ZERO_VALUE_ABSENCE_MD = materialFile(
  {
    title: "Zero-value absence",
    kind: "article",
    landmark: true,
    cluster: "values",
    icon: "compass",
    summary: "Tell a missing Go map key apart from a real zero value using comma-ok.",
    cue: "Use `_, ok := m[k]` because missing keys return the zero value.",
    parentQuestion:
      "Can an AI-written inventory lookup distinguish out-of-stock (0) from unknown SKU?",
    wholeTaskVersion: "v0: Single-function catalog lookup (`HasStock`) with real zero quantities",
    verificationTier: "tier2-causal-model",
    analogies: {
      typescript:
        "TypeScript's `map.get(k)` returns `undefined` on a miss; Go's `m[k]` returns `0`, which collides with a real `0`.",
    },
    wager: TS_TO_GO_STARTER_WAGER,
    visualPrimitives: [
      {
        kind: "state-memory-diff",
        id: "go-map-zero-value-diff",
        title: "Missing key vs stored zero in Go maps",
        summary: "One-value map indexing erases the difference between absence and a stored 0.",
        language: "go",
        frames: [
          {
            id: "one-value-lookup",
            label: "Single-value: qty := stock[item]",
            caption: 'Both `"pen"` (qty 0) and `"ghost"` (absent) yield `0`.',
            slots: [
              { name: 'stock["pen"]', value: "0 (present)", status: "zero" },
              { name: 'stock["ghost"]', value: "0 (missing)", status: "missing" },
            ],
          },
          {
            id: "comma-ok-lookup",
            label: "Comma-ok: qty, ok := stock[item]",
            caption: "`ok` separates a real zero quantity from a missing catalog entry.",
            slots: [
              { name: 'stock["pen"]', value: "qty=0, ok=true", status: "changed" },
              { name: 'stock["ghost"]', value: "qty=0, ok=false", status: "unchanged" },
            ],
          },
        ],
      },
    ],
  },
  `# Zero-value absence

AI-generated Go frequently writes \`stock[item] != 0\` because a TypeScript engineer expects a missing lookup to be \`undefined\`. In Go, indexing a missing map key never fails: it returns the type's [[zero value]] (\`0\` for \`int\`, \`""\` for \`string\`, \`false\` for \`bool\`).

## Three invariants

1. \`m[k]\` always succeeds on a readable map and returns the zero value when \`k\` is absent.
2. Only the [[comma-ok idiom]] (\`_, ok := m[k]\`) proves key membership when zero is a valid domain value.
3. Writing \`stock[item] != 0\` silently treats an out-of-stock product (\`0\`) as nonexistent.

\`\`\`go title="v0/stock.go"
func HasStock(stock map[string]int, item string) bool {
    _, ok := stock[item]
    return ok
}
\`\`\`

> [!WARNING]
> The same trap hides in config maps: a timeout explicitly set to \`0\` (no timeout) looks identical to an unset key without comma-ok.
`,
);

const V0_FIX_HAS_STOCK_MD = materialFile(
  {
    title: "Fix HasStock",
    kind: "hands-on",
    companionOf: "v0-zero-value-absence",
    cluster: "values",
    icon: "flame",
    targetApp: "VS Code",
    verifierKind: "shell",
    cognitiveType: "procedure",
    parentQuestion:
      "Can an AI-written inventory lookup distinguish out-of-stock (0) from unknown SKU?",
    wholeTaskVersion: "v0: Fix catalog membership check without breaking zero quantities",
    verificationTier: "tier1-executable",
    cue: "Return `ok` from `_, ok := stock[item]` so zero quantities stay present.",
    exercise: "exercises/v0/stock.go",
    check: {
      command: "node exercises/checks/v0-fix-has-stock.mjs",
      timeoutMs: 30000,
      misconceptionRules: [
        {
          pattern: "misconception:map-zero-value-as-missing",
          tag: "map-zero-value-as-missing",
          feedback:
            "Checking `stock[item] != 0` treats an out-of-stock SKU (quantity 0) as absent. Use `_, ok := stock[item]`.",
        },
      ],
    },
    steps: [
      {
        id: "fix-has-stock",
        title: "Use comma-ok lookup in HasStock",
        detail:
          "Return `true` when `item` is present with quantity `0` and `false` only when absent.",
      },
      {
        id: "verify-v0",
        title: "Run the v0 check script",
        detail: "Confirm every `HasStock` test case prints `PASS` with exit code 0.",
      },
    ],
    hints: [
      "What does `stock[item]` return for both an out-of-stock item and a missing SKU?",
      "Go map lookups accept two return values: the value and a presence boolean.",
      "Fragment: `_, ok := stock[item]`",
      "Reveal: replace `return stock[item] != 0` with `_, ok := stock[item]; return ok`.",
    ],
    twinRep: {
      conceptTag: "go-zero-value-absence",
      prompt:
        "Implement `HasTimeoutSetting(cfg map[string]int, key string) bool` in `exercises/v0/stock.go` so an explicit `0` timeout still counts as configured.",
      check: "node exercises/checks/v0-fix-has-stock.mjs --twin",
    },
  },
  `# Fix HasStock

An AI-written catalog helper in \`exercises/v0/stock.go\` reports \`false\` whenever a real product hits quantity \`0\`.

Fix \`HasStock(stock map[string]int, item string) bool\` so:

- \`HasStock(map[string]int{"pen": 0}, "pen")\` returns \`true\`
- \`HasStock(map[string]int{"pen": 0}, "notebook")\` returns \`false\`
- \`HasStock(nil, "pen")\` returns \`false\` without panicking
`,
);

const V1_SLICE_ALIASING_MD = materialFile(
  {
    title: "Slice aliasing",
    kind: "article",
    cluster: "values",
    icon: "book",
    summary: "Predict when appending to a sub-slice overwrites the caller's slice.",
    cue: "Slices copy headers, not backing arrays; clone before mutating shared slices.",
    parentQuestion: "Why did an AI helper that adds a promo item corrupt the caller's saved cart?",
    wholeTaskVersion: "v1: Detached slice mutation for cart & audit tag helpers",
    verificationTier: "tier2-causal-model",
    analogies: {
      typescript:
        "In TypeScript `[...arr, x]` or `arr.slice(0, 2)` copies into a new array; in Go `arr[:2]` shares the original backing array.",
    },
    wager: {
      id: "go-slice-append-aliasing",
      prompt:
        '`base := make([]string, 3, 4)` holds `["pen", "pad", "ink"]`. You run `sub := base[:2]` and `next := append(sub, "promo")`. What is `base[2]` now?',
      codeSnippet: [
        "base := make([]string, 3, 4)",
        'copy(base, []string{"pen", "pad", "ink"})',
        "sub := base[:2]",
        '_ = append(sub, "promo")',
      ].join("\n"),
      language: "go",
      options: [
        { id: "ink", label: '"ink" (sub was a copy)' },
        { id: "promo", label: '"promo" (backing array overwritten)' },
        { id: "empty", label: '"" (zeroed out)' },
        { id: "panic", label: "runtime panic" },
      ],
      correctOptionId: "promo",
      explanation:
        "`sub := base[:2]` keeps capacity 4 on the same backing array, so `append` writes directly into index 2 and mutates `base[2]`.",
      verificationTier: "tier2-causal-model",
      conceptTag: "go-slice-aliasing",
      misconceptionTag: "slice-subslice-copies",
    },
    visualPrimitives: [TS_TO_GO_VISUAL_PRIMITIVES[0]!],
  },
  `# Slice aliasing

Go passes slice headers (\`ptr\`, \`len\`, \`cap\`) by value, so reassigning the header never changes the caller's length, yet both headers still share one [[backing array]].

## Three invariants

1. Slicing \`base[:n]\` never allocates; it reuses \`base\`'s backing array with spare capacity intact.
2. \`append(sub, item)\` mutates the shared backing array whenever \`len(sub) < cap(sub)\`.
3. Detach before mutating with \`slices.Clone(items)\` or a fresh \`make([]T, 0, len(items)+1)\`.

\`\`\`go title="v1/cart.go"
out := make([]string, len(items), len(items)+1)
copy(out, items)
return append(out, promo)
\`\`\`

> [!WARNING]
> Tests that construct literals like \`[]string{"a", "b"}\` often have \`len == cap\`, hiding the aliasing bug until production passes a pre-allocated slice.
`,
);

const V1_FIX_CART_SLICE_MD = materialFile(
  {
    title: "Fix cart slice",
    kind: "hands-on",
    companionOf: "v1-value-and-slice-aliasing",
    cluster: "values",
    icon: "flame",
    targetApp: "VS Code",
    verifierKind: "shell",
    cognitiveType: "procedure",
    parentQuestion: "Why did an AI helper that adds a promo item corrupt the caller's saved cart?",
    wholeTaskVersion: "v1: Return a detached slice when adding a promo item to a sub-sliced cart",
    verificationTier: "tier1-executable",
    cue: "Clone or allocate a fresh backing array before appending to a caller's slice.",
    exercise: "exercises/v1/cart.go",
    check: {
      command: "node exercises/checks/v1-fix-cart-slice.mjs",
      timeoutMs: 30000,
      misconceptionRules: [
        {
          pattern: "misconception:slice-subslice-copies",
          tag: "slice-subslice-copies",
          feedback:
            "Appending directly to `items` overwrote the caller's spare capacity. Copy into a new slice first.",
        },
      ],
    },
    steps: [
      {
        id: "clone-cart-slice",
        title: "Detach WithPromo from the caller's backing array",
        detail:
          "Return a new slice containing all `items` plus `promo` without modifying any spare capacity in `items`.",
      },
      {
        id: "verify-v1",
        title: "Run the v1 check script",
        detail: "Verify both normal and spare-capacity sub-slice tests print `PASS`.",
      },
    ],
    hints: [
      "What happens when the caller passes `base[:2]` whose capacity is `4`?",
      "`append(items, promo)` writes into `items`'s backing array if `cap(items) > len(items)`.",
      "Fragment: `out := make([]string, len(items), len(items)+1); copy(out, items)`",
      "Reveal: copy `items` into a freshly allocated slice (or `slices.Clone(items)`) and then `append(out, promo)`.",
    ],
    twinRep: {
      conceptTag: "go-slice-aliasing",
      prompt:
        "Implement `AppendAuditTag(tags []string, tag string) []string` in `exercises/v1/cart.go` so it never mutates a caller's pre-allocated slice.",
      check: "node exercises/checks/v1-fix-cart-slice.mjs --twin",
    },
  },
  `# Fix cart slice

\`WithPromo\` in \`exercises/v1/cart.go\` appends a promo SKU directly to the incoming slice. When a handler passes a sub-slice with spare capacity, the caller's remaining items get overwritten.

Update \`WithPromo(items []string, promo string) []string\` so it returns the combined items while leaving the caller's backing array untouched.
`,
);

const V2_EXPLICIT_ERRORS_MD = materialFile(
  {
    title: "Errors as values",
    kind: "article",
    landmark: true,
    cluster: "errors",
    icon: "compass",
    summary: "Guard every Go error return and wrap causes with %w so callers can match them.",
    cue: 'Check `if err != nil` immediately and wrap with `fmt.Errorf("...: %w", err)`.',
    parentQuestion:
      "Why did a failed lookup return a $0 invoice instead of propagating ErrNotFound?",
    wholeTaskVersion: "v2: Explicit error guarding and `%w` wrapping on order lookups",
    verificationTier: "tier2-causal-model",
    analogies: {
      typescript:
        "Unlike TypeScript `throw`/`try-catch`, Go never unwinds the stack on `err != nil`; ignoring `err` keeps running with zero values.",
    },
    wager: {
      id: "go-error-wrap-verb",
      prompt:
        'You wrap a storage error with `fmt.Errorf("load order: %v", err)` instead of `%w`. What does `errors.Is(returnedErr, ErrNotFound)` return?',
      codeSnippet: [
        'err := fmt.Errorf("load order: %v", ErrNotFound)',
        "matched := errors.Is(err, ErrNotFound)",
      ].join("\n"),
      language: "go",
      options: [
        { id: "true", label: "true (%v keeps the error chain)" },
        { id: "false", label: "false (%v formats text only and breaks the chain)" },
        { id: "compile-error", label: "compile error" },
      ],
      correctOptionId: "false",
      explanation:
        "Only `%w` wraps the underlying error for `errors.Is` and `errors.As`. `%v` formats the string and drops the causal chain.",
      verificationTier: "tier2-causal-model",
      conceptTag: "go-explicit-errors",
      misconceptionTag: "error-wrap-percent-v",
    },
    visualPrimitives: [TS_TO_GO_VISUAL_PRIMITIVES[1]!],
  },
  `# Errors as values

Go treats failures as ordinary return values. If AI-generated code discards \`err\` or formats it with \`%v\`, callers either process zero-value data or lose the sentinel error needed for HTTP 404 vs 500 mapping.

## Three invariants

1. Check \`if err != nil\` before reading any companion return value.
2. Use [[error wrapping]] with \`%w\` (never \`%v\`) when callers must match sentinel errors with \`errors.Is\`.
3. Reserve \`panic\` for truly unrecoverable programmer bugs, never for request or I/O failures.

\`\`\`go title="v2/orders.go"
order, err := lookup(id)
if err != nil {
    return 0, fmt.Errorf("load order %s: %w", id, err)
}
\`\`\`

> [!WARNING]
> Returning \`fmt.Errorf("...: %v", err)\` looks identical in logs while silently breaking \`errors.Is(err, ErrNotFound)\` in upstream handlers.
`,
);

const V2_GUARD_ORDER_ERRORS_MD = materialFile(
  {
    title: "Guard order errors",
    kind: "hands-on",
    companionOf: "v2-explicit-errors",
    cluster: "errors",
    icon: "flame",
    targetApp: "VS Code",
    verifierKind: "shell",
    cognitiveType: "procedure",
    parentQuestion:
      "Why did a failed lookup return a $0 invoice instead of propagating ErrNotFound?",
    wholeTaskVersion: "v2: Guard order lookup errors and preserve sentinel causes with `%w`",
    verificationTier: "tier1-executable",
    cue: "Return early on `err != nil` and wrap with `%w` so `errors.Is` succeeds.",
    exercise: "exercises/v2/orders.go",
    check: {
      command: "node exercises/checks/v2-guard-order-errors.mjs",
      timeoutMs: 30000,
      misconceptionRules: [
        {
          pattern: "misconception:error-wrap-percent-v",
          tag: "error-wrap-percent-v",
          feedback:
            "You returned an error message, but `errors.Is(err, ErrNotFound)` failed. Wrap with `%w`, not `%v`.",
        },
      ],
    },
    steps: [
      {
        id: "guard-lookup",
        title: "Return wrapped errors from LoadOrderTotal",
        detail:
          "Check `err != nil`, include the `id` in context, and wrap with `%w` so `errors.Is(err, ErrNotFound)` stays true.",
      },
      {
        id: "verify-v2",
        title: "Run the v2 check script",
        detail: "Confirm missing and valid order cases both report `PASS`.",
      },
    ],
    hints: [
      "What happens right now when `lookup(id)` returns `ErrNotFound`?",
      "Check `if err != nil` before computing the total and wrap `err` with `fmt.Errorf`.",
      'Fragment: `if err != nil { return 0, fmt.Errorf("load order %s: %w", id, err) }`',
      "Reveal: capture `order, err := lookup(id)`, guard `if err != nil` with `%w`, then return `order.TotalCents, nil`.",
    ],
    twinRep: {
      conceptTag: "go-explicit-errors",
      prompt:
        "Implement `ReserveBatch(ids []string, reserve func(string) error) error` in `exercises/v2/orders.go` so the first failure stops immediately and wraps the error with `%w` and the failing id.",
      check: "node exercises/checks/v2-guard-order-errors.mjs --twin",
    },
  },
  `# Guard order errors

In \`exercises/v2/orders.go\`, \`LoadOrderTotal\` swallows the lookup error and returns \`0, nil\`, making missing orders look like free orders.

Fix \`LoadOrderTotal\` so it checks \`err != nil\`, wraps the cause with \`%w\` (preserving \`errors.Is(err, ErrNotFound)\`), and returns \`order.TotalCents, nil\` on success.
`,
);

const V3_MAP_ORDER_AND_BUFFERS_MD = materialFile(
  {
    title: "Order and buffers",
    kind: "article",
    landmark: true,
    cluster: "concurrency",
    icon: "compass",
    summary:
      "Sort map keys for deterministic output and size channel buffers to prevent deadlocks.",
    cue: "Map iteration order is randomized; sort keys and guarantee receivers or buffer slots.",
    parentQuestion:
      "Why can an AI-written report or worker pass 200 local runs and still flake or deadlock in prod?",
    wholeTaskVersion: "v3: Deterministic stock report formatting and deadlock-free event draining",
    verificationTier: "tier2-causal-model",
    analogies: {
      typescript:
        "JS `Map` iterates in insertion order; Go intentionally randomizes map iteration order on every run.",
    },
    wager: {
      id: "go-map-iteration-order",
      prompt:
        'An AI-written test inserts `"a"`, `"b"`, `"c"` into a Go `map[string]int` and compares `for k := range m` output to `"a,b,c"`. Why is this dangerous?',
      codeSnippet: [
        "var keys []string",
        "for k := range stock {",
        "    keys = append(keys, k)",
        "}",
      ].join("\n"),
      language: "go",
      options: [
        { id: "insertion-order", label: "Safe: Go maps preserve insertion order like JS Map" },
        {
          id: "randomized-order",
          label: "Flaky: Go randomizes map iteration order, so output varies across runs",
        },
        { id: "alphabetical", label: "Safe: Go always iterates string keys alphabetically" },
      ],
      correctOptionId: "randomized-order",
      explanation:
        "Go randomizes map iteration order by design. Always collect keys and call `slices.Sort(keys)` before serializing or diffing map output.",
      verificationTier: "tier2-causal-model",
      conceptTag: "go-map-order-and-buffers",
      misconceptionTag: "map-insertion-order",
    },
    visualPrimitives: [TS_TO_GO_VISUAL_PRIMITIVES[2]!],
  },
  `# Order and buffers

Two Go runtime guarantees surprise engineers coming from JavaScript: maps never preserve insertion order, and sending on a full or unbuffered channel without an active receiver blocks forever.

## Three invariants

1. Extract keys and run \`slices.Sort(keys)\` before turning any Go map into deterministic text or signatures.
2. An unbuffered channel send (\`make(chan T)\`) blocks until a receiver is ready; a buffered channel blocks once full.
3. Close a channel only from the sender side after all sends finish so \`for v := range ch\` terminates cleanly.

\`\`\`go title="v3/report.go"
keys := make([]string, 0, len(stock))
for k := range stock {
    keys = append(keys, k)
}
slices.Sort(keys)
\`\`\`

> [!WARNING]
> Passing once (or even 200 times with a tiny map) does not prove ordering or concurrency safety. Sort explicitly and size or drain channels intentionally.
`,
);

const V3_STABILIZE_REPORT_MD = materialFile(
  {
    title: "Stabilize report",
    kind: "hands-on",
    companionOf: "v3-map-order-and-buffers",
    cluster: "concurrency",
    icon: "flame",
    targetApp: "VS Code",
    verifierKind: "shell",
    cognitiveType: "procedure",
    parentQuestion:
      "Why can an AI-written report or worker pass 200 local runs and still flake or deadlock in prod?",
    wholeTaskVersion:
      "v3: Make `FormatStockReport` deterministic across 200 runs and fix buffered event dispatch",
    verificationTier: "tier1-executable",
    cue: "Sort map keys before joining lines and close buffered channels after sending.",
    exercise: "exercises/v3/report.go",
    check: {
      command: "node exercises/checks/v3-stabilize-report.mjs",
      timeoutMs: 30000,
      misconceptionRules: [
        {
          pattern: "misconception:map-insertion-order",
          tag: "map-insertion-order",
          feedback:
            "Map iteration order changed across repeated runs. Collect keys and sort them with `slices.Sort`.",
        },
      ],
    },
    steps: [
      {
        id: "sort-report-keys",
        title: "Sort map keys in FormatStockReport",
        detail:
          "Emit `sku=qty` lines sorted lexicographically by SKU so 200 repeated runs produce identical output.",
      },
      {
        id: "verify-v3",
        title: "Run the v3 check script",
        detail: "Confirm deterministic report output passes across repeated iterations.",
      },
    ],
    hints: [
      "Why does `FormatStockReport` pass sometimes and fail on other runs?",
      "Collect every map key into a slice and sort it before building the output lines.",
      'Fragment: `slices.Sort(keys)` then `fmt.Sprintf("%s=%d", k, stock[k])`.',
      'Reveal: gather keys from `stock`, call `slices.Sort(keys)`, format `k=qty` for each key, and join with `"\\n"`.',
    ],
    twinRep: {
      conceptTag: "go-map-order-and-buffers",
      prompt:
        "Implement `QueueAndDrain(events []string) []string` in `exercises/v3/report.go` using a buffered channel sized to `len(events)`, closing it after all sends so ranging over it never deadlocks.",
      check: "node exercises/checks/v3-stabilize-report.mjs --twin",
    },
  },
  `# Stabilize report

\`FormatStockReport\` in \`exercises/v3/report.go\` ranges directly over a Go map and joins \`sku=qty\` lines. The test suite runs it repeatedly and rejects non-deterministic order.

Fix \`FormatStockReport(stock map[string]int) string\` to sort SKU keys before formatting.
`,
);

const V4_AUDIT_AI_GO_PR_MD = materialFile(
  {
    title: "Audit AI Go PR",
    kind: "hands-on",
    role: "capstone",
    cluster: "audit",
    icon: "trophy",
    targetApp: "VS Code",
    verifierKind: "shell",
    cognitiveType: "design",
    parentQuestion: "Should you approve this AI-written Go inventory cache PR for production?",
    wholeTaskVersion:
      "v4: Full PR audit & fix of a Redis-boundary inventory service (3 silent bugs)",
    verificationTier: "tier1-executable",
    cue: "Audit zero-value hits, slice aliasing, swallowed errors, and key sorting before shipping.",
    exercise: "exercises/v4/inventory.go",
    check: {
      command: "node exercises/checks/v4-audit-ai-go-pr.mjs",
      timeoutMs: 30000,
      misconceptionRules: [
        {
          pattern: "misconception:map-zero-value-as-missing",
          tag: "map-zero-value-as-missing",
          feedback:
            "Cache hit detection treated quantity 0 as a cache miss. Use `qty, ok := s.cache[sku]`.",
        },
        {
          pattern: "misconception:slice-subslice-copies",
          tag: "slice-subslice-copies",
          feedback:
            "`ListTags` returned an aliased slice that callers mutated. Clone before returning.",
        },
        {
          pattern: "misconception:error-wrap-percent-v",
          tag: "error-wrap-percent-v",
          feedback:
            "Store failures must propagate wrapped with `%w` so callers can detect `ErrStoreDown`.",
        },
      ],
    },
    steps: [
      {
        id: "audit-zero-value",
        title: "Fix zero-value cache miss in GetQuantity",
        detail:
          "Use comma-ok on `s.cache[sku]` so cached `0` returns immediately without calling the Redis-style `Store`.",
      },
      {
        id: "audit-error-wrap",
        title: "Propagate and wrap Store errors",
        detail:
          "Stop swallowing `Store.Get` errors; wrap with `%w` so `errors.Is(err, ErrStoreDown)` holds.",
      },
      {
        id: "audit-slice-clone",
        title: "Detach ListTags from internal cache state",
        detail:
          "Clone cached tag slices before returning so caller `append` cannot corrupt cached tags.",
      },
    ],
    hints: [
      "Audit `exercises/v4/inventory.go` for the three bug classes from v0, v1, and v2.",
      "Check `GetQuantity` for `qty != 0` and swallowed `store.Get` errors, and check `ListTags` for direct slice return.",
      "Fragment: `if qty, ok := s.cache[sku]; ok { return qty, nil }` and `slices.Clone(tags)`.",
      'Reveal: use comma-ok for cache hits, return `fmt.Errorf("store get %s: %w", sku, err)` on store failure, and return `slices.Clone(s.tags[sku])` in `ListTags`.',
    ],
    twinRep: {
      conceptTag: "ai-go-pr-audit",
      prompt:
        "Implement `SnapshotReport() string` in `exercises/v4/inventory.go` returning sorted `sku=qty` lines from `s.cache` without mutating internal state.",
      check: "node exercises/checks/v4-audit-ai-go-pr.mjs --twin",
    },
  },
  `# Audit AI Go PR

An AI assistant opened a PR adding \`InventoryService\` in \`exercises/v4/inventory.go\` backed by a Redis-style \`Store\` interface. It compiles and its happy-path test passed, yet it hides three production bugs:

1. **Zero-value cache miss:** cached \`0\` stock hammers the backing store on every read.
2. **Swallowed store error:** a store outage returns \`0, nil\` instead of propagating \`ErrStoreDown\`.
3. **Aliased tag slice:** callers appending to \`ListTags(sku)\` corrupt the service's internal slice.

Audit and fix all three bugs, then run the capstone check.
`,
);

const GO_MOD = `module heurel.local/inventory

go 1.22
`;

const GO_V0_STOCK = `package v0

// HasStock reports whether item exists in the catalog, even if its quantity is 0.
func HasStock(stock map[string]int, item string) bool {
	// BUG (AI-written): zero quantity looks identical to a missing key.
	return stock[item] != 0
}

// Twin rep: return true when key is present in cfg, even when its timeout is 0.
func HasTimeoutSetting(cfg map[string]int, key string) bool {
	return false
}
`;

const GO_V0_STOCK_TEST = `package v0

import "testing"

func TestHasStockMain(t *testing.T) {
	stock := map[string]int{"pen": 5, "eraser": 0}
	if !HasStock(stock, "pen") {
		t.Fatalf("FAIL positive stock: expected true for pen")
	}
	if !HasStock(stock, "eraser") {
		t.Fatalf("FAIL zero quantity item: expected true for eraser\\nmisconception:map-zero-value-as-missing")
	}
	if HasStock(stock, "notebook") {
		t.Fatalf("FAIL missing item: expected false for notebook")
	}
	if HasStock(nil, "pen") {
		t.Fatalf("FAIL nil map: expected false")
	}
}

func TestHasStockTwin(t *testing.T) {
	cfg := map[string]int{"read_ms": 0, "write_ms": 250}
	if !HasTimeoutSetting(cfg, "read_ms") {
		t.Fatalf("FAIL twin zero timeout: expected true for read_ms")
	}
	if !HasTimeoutSetting(cfg, "write_ms") {
		t.Fatalf("FAIL twin nonzero timeout: expected true for write_ms")
	}
	if HasTimeoutSetting(cfg, "idle_ms") {
		t.Fatalf("FAIL twin missing key: expected false for idle_ms")
	}
}
`;

const GO_V1_CART = `package v1

// WithPromo returns a slice with promo appended without mutating the caller's backing array.
func WithPromo(items []string, promo string) []string {
	// BUG (AI-written): mutates caller backing array when cap(items) > len(items).
	return append(items, promo)
}

// Twin rep: return a detached slice with tag appended.
func AppendAuditTag(tags []string, tag string) []string {
	return nil
}
`;

const GO_V1_CART_TEST = `package v1

import (
	"slices"
	"testing"
)

func TestWithPromoMain(t *testing.T) {
	backing := []string{"pen", "pad", "ink", "clip"}
	sub := backing[:2]
	got := WithPromo(sub, "promo")
	want := []string{"pen", "pad", "promo"}
	if !slices.Equal(got, want) {
		t.Fatalf("FAIL promo result: expected %v, got %v", want, got)
	}
	if backing[2] != "ink" {
		t.Fatalf("FAIL caller backing array mutated: expected backing[2]=ink, got %q\\nmisconception:slice-subslice-copies", backing[2])
	}
}

func TestWithPromoTwin(t *testing.T) {
	backing := []string{"v1", "v2", "keep"}
	sub := backing[:2]
	got := AppendAuditTag(sub, "audited")
	want := []string{"v1", "v2", "audited"}
	if !slices.Equal(got, want) {
		t.Fatalf("FAIL twin result: expected %v, got %v", want, got)
	}
	if backing[2] != "keep" {
		t.Fatalf("FAIL twin backing array mutated: expected keep, got %q", backing[2])
	}
}
`;

const GO_V2_ORDERS = `package v2

import "errors"

var ErrNotFound = errors.New("order not found")

type Order struct {
	ID         string
	TotalCents int
}

// LoadOrderTotal returns the order's total in cents or a wrapped lookup error.
func LoadOrderTotal(id string, lookup func(string) (Order, error)) (int, error) {
	// BUG (AI-written): swallows lookup error and returns zero-value total.
	order, _ := lookup(id)
	return order.TotalCents, nil
}

// Twin rep: call reserve for each id in order; on the first error, stop and return a %w-wrapped error naming id.
func ReserveBatch(ids []string, reserve func(string) error) error {
	return nil
}
`;

const GO_V2_ORDERS_TEST = `package v2

import (
	"errors"
	"strings"
	"testing"
)

func TestLoadOrderTotalMain(t *testing.T) {
	okLookup := func(id string) (Order, error) {
		return Order{ID: id, TotalCents: 1499}, nil
	}
	total, err := LoadOrderTotal("ord-1", okLookup)
	if err != nil || total != 1499 {
		t.Fatalf("FAIL valid order: expected (1499, nil), got (%d, %v)", total, err)
	}

	missLookup := func(string) (Order, error) {
		return Order{}, ErrNotFound
	}
	total, err = LoadOrderTotal("ord-404", missLookup)
	if err == nil {
		t.Fatalf("FAIL missing order: expected error, got (%d, nil)", total)
	}
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("FAIL error chain lost: errors.Is(err, ErrNotFound) was false\\nmisconception:error-wrap-percent-v")
	}
	if !strings.Contains(err.Error(), "ord-404") {
		t.Fatalf("FAIL missing context: expected error to mention ord-404, got %q", err.Error())
	}
}

func TestLoadOrderTotalTwin(t *testing.T) {
	sentinel := errors.New("out of stock")
	called := 0
	err := ReserveBatch([]string{"sku-1", "sku-2", "sku-3"}, func(id string) error {
		called++
		if id == "sku-2" {
			return sentinel
		}
		return nil
	})
	if err == nil {
		t.Fatalf("FAIL twin reserve: expected error on sku-2")
	}
	if called != 2 {
		t.Fatalf("FAIL twin early stop: expected 2 calls, got %d", called)
	}
	if !errors.Is(err, sentinel) {
		t.Fatalf("FAIL twin wrap: errors.Is(err, sentinel) was false")
	}
}
`;

const GO_V3_REPORT = `package v3

import (
	"fmt"
	"strings"
)

// FormatStockReport formats stock as sorted "sku=qty" lines joined by "\\n".
func FormatStockReport(stock map[string]int) string {
	// BUG (AI-written): iterates map directly without sorting keys.
	lines := make([]string, 0, len(stock))
	for sku, qty := range stock {
		lines = append(lines, fmt.Sprintf("%s=%d", sku, qty))
	}
	return strings.Join(lines, "\\n")
}

// Twin rep: send every event into a buffered channel sized to len(events), close it, and drain into a slice.
func QueueAndDrain(events []string) []string {
	return nil
}
`;

const GO_V3_REPORT_TEST = `package v3

import (
	"slices"
	"testing"
)

func TestFormatStockReportMain(t *testing.T) {
	stock := map[string]int{"zeta": 2, "alpha": 0, "mid": 7, "beta": 3}
	want := "alpha=0\\nbeta=3\\nmid=7\\nzeta=2"
	for i := 0; i < 64; i++ {
		got := FormatStockReport(stock)
		if got != want {
			t.Fatalf("FAIL deterministic order (run %d): expected %q, got %q\\nmisconception:map-insertion-order", i+1, want, got)
		}
	}
}

func TestFormatStockReportTwin(t *testing.T) {
	events := []string{"created", "reserved", "shipped"}
	got := QueueAndDrain(events)
	if !slices.Equal(got, events) {
		t.Fatalf("FAIL twin drain: expected %v, got %v", events, got)
	}
}
`;

const GO_V4_INVENTORY = `package v4

import "errors"

var ErrStoreDown = errors.New("redis store unavailable")

// Store models a Redis-style inventory boundary.
type Store interface {
	Get(sku string) (int, error)
}

type InventoryService struct {
	store Store
	cache map[string]int
	tags  map[string][]string
}

func NewInventoryService(store Store, cache map[string]int, tags map[string][]string) *InventoryService {
	return &InventoryService{store: store, cache: cache, tags: tags}
}

// GetQuantity returns cached quantity when present (including 0), else reads from Store and wraps errors.
func (s *InventoryService) GetQuantity(sku string) (int, error) {
	// BUG 1: zero quantity misses cache.
	if qty := s.cache[sku]; qty != 0 {
		return qty, nil
	}
	// BUG 2: swallows store error.
	qty, _ := s.store.Get(sku)
	s.cache[sku] = qty
	return qty, nil
}

// ListTags returns a detached copy of the SKU's tags so callers cannot mutate service state.
func (s *InventoryService) ListTags(sku string) []string {
	// BUG 3: exposes internal slice backing array.
	return s.tags[sku]
}

// Twin rep: return deterministic sorted "sku=qty" lines from s.cache.
func (s *InventoryService) SnapshotReport() string {
	return ""
}
`;

const GO_V4_INVENTORY_TEST = `package v4

import (
	"errors"
	"slices"
	"testing"
)

type fakeStore struct {
	calls int
	val   int
	err   error
}

func (f *fakeStore) Get(string) (int, error) {
	f.calls++
	return f.val, f.err
}

func TestAuditAiGoPrMain(t *testing.T) {
	store := &fakeStore{val: 99}
	svc := NewInventoryService(
		store,
		map[string]int{"out-of-stock": 0},
		map[string][]string{"out-of-stock": append(make([]string, 0, 4), "clearance", "fragile")},
	)

	qty, err := svc.GetQuantity("out-of-stock")
	if err != nil || qty != 0 || store.calls != 0 {
		t.Fatalf("FAIL cached zero hit: qty=%d err=%v storeCalls=%d\\nmisconception:map-zero-value-as-missing", qty, err, store.calls)
	}

	downStore := &fakeStore{err: ErrStoreDown}
	downSvc := NewInventoryService(downStore, map[string]int{}, map[string][]string{})
	_, err = downSvc.GetQuantity("unknown")
	if err == nil || !errors.Is(err, ErrStoreDown) {
		t.Fatalf("FAIL store error propagation: err=%v\\nmisconception:error-wrap-percent-v", err)
	}

	tags := svc.ListTags("out-of-stock")
	_ = append(tags[:1], "CORRUPTED")
	after := svc.ListTags("out-of-stock")
	if !slices.Equal(after, []string{"clearance", "fragile"}) {
		t.Fatalf("FAIL tag slice aliasing: got %v\\nmisconception:slice-subslice-copies", after)
	}
}

func TestAuditAiGoPrTwin(t *testing.T) {
	svc := NewInventoryService(
		&fakeStore{},
		map[string]int{"sku-c": 3, "sku-a": 0, "sku-b": 5},
		map[string][]string{},
	)
	want := "sku-a=0\\nsku-b=5\\nsku-c=3"
	for i := 0; i < 32; i++ {
		if got := svc.SnapshotReport(); got != want {
			t.Fatalf("FAIL twin snapshot: expected %q, got %q", want, got)
		}
	}
}
`;

const GO_CHECK_HARNESS = `// Shared Go verifier harness. Emits "FAIL toolchain:" when Go is missing so Heurel classifies
// it as environment_blocked rather than a learner mistake.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const exercisesDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function runGoCheck({ pkg, mainPattern, twinPattern }) {
  const twin = process.argv.includes("--twin");
  const probe = spawnSync("go", ["version"], { cwd: exercisesDir, encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    console.log(
      "FAIL toolchain: Go was not found on PATH. Install Go 1.22+ from https://go.dev/dl/ and re-run this check.",
    );
    process.exit(1);
  }
  const pattern = twin ? twinPattern : mainPattern;
  const run = spawnSync("go", ["test", "-v", "-count=1", "-run", pattern, pkg], {
    cwd: exercisesDir,
    encoding: "utf8",
  });
  const combined = \`\${run.stdout ?? ""}\${run.stderr ?? ""}\`.trim();
  if (combined.length > 0) console.log(combined);
  if (run.status === 0) {
    console.log(\`PASS \${pkg} (\${twin ? "twin" : "main"})\`);
    process.exit(0);
  }
  console.log(\`FAIL \${pkg} (\${twin ? "twin" : "main"})\`);
  process.exit(run.status ?? 1);
}
`;

const GO_PREFLIGHT_CHECK = `// Pure Node structural smoke check so Minute-1 verification works before Go is installed.
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const required = ["go.mod", "v0/stock.go", "v1/cart.go", "v2/orders.go", "v3/report.go", "v4/inventory.go"];
const missing = required.filter((rel) => !existsSync(resolve(root, rel)));
if (missing.length > 0) {
  console.log(\`FAIL preflight: missing \${missing.join(", ")}\`);
  process.exit(1);
}
console.log("PASS preflight: Go workspace files present.");
`;

const makeGoCheckScript = (pkg: string, mainPattern: string, twinPattern: string) =>
  `import { runGoCheck } from "./go-harness.mjs";\n\nrunGoCheck({ pkg: ${JSON.stringify(pkg)}, mainPattern: ${JSON.stringify(mainPattern)}, twinPattern: ${JSON.stringify(twinPattern)} });\n`;

/** Materializes the compiler-verified TypeScript -> Go AI Service Review 4C/ID (v0..v4) workspace. */
export function materializeTsToGoAiReviewFiles(): LearnBlueprintWorkspaceFiles {
  return [
    ["course/LEARNING_TASTE.md", TS_TO_GO_TASTE],
    ["course/glossary.md", TS_TO_GO_GLOSSARY],
    ["course/tree.json", TS_TO_GO_TREE],
    ["course/nodes/v0-zero-value-absence/material.md", V0_ZERO_VALUE_ABSENCE_MD],
    ["course/nodes/v0-fix-has-stock/material.md", V0_FIX_HAS_STOCK_MD],
    ["course/nodes/v1-value-and-slice-aliasing/material.md", V1_SLICE_ALIASING_MD],
    ["course/nodes/v1-fix-cart-slice/material.md", V1_FIX_CART_SLICE_MD],
    ["course/nodes/v2-explicit-errors/material.md", V2_EXPLICIT_ERRORS_MD],
    ["course/nodes/v2-guard-order-errors/material.md", V2_GUARD_ORDER_ERRORS_MD],
    ["course/nodes/v3-map-order-and-buffers/material.md", V3_MAP_ORDER_AND_BUFFERS_MD],
    ["course/nodes/v3-stabilize-report/material.md", V3_STABILIZE_REPORT_MD],
    ["course/nodes/v4-audit-ai-go-pr/material.md", V4_AUDIT_AI_GO_PR_MD],
    ["exercises/go.mod", GO_MOD],
    ["exercises/v0/stock.go", GO_V0_STOCK],
    ["exercises/v0/stock_test.go", GO_V0_STOCK_TEST],
    ["exercises/v1/cart.go", GO_V1_CART],
    ["exercises/v1/cart_test.go", GO_V1_CART_TEST],
    ["exercises/v2/orders.go", GO_V2_ORDERS],
    ["exercises/v2/orders_test.go", GO_V2_ORDERS_TEST],
    ["exercises/v3/report.go", GO_V3_REPORT],
    ["exercises/v3/report_test.go", GO_V3_REPORT_TEST],
    ["exercises/v4/inventory.go", GO_V4_INVENTORY],
    ["exercises/v4/inventory_test.go", GO_V4_INVENTORY_TEST],
    ["exercises/checks/go-harness.mjs", GO_CHECK_HARNESS],
    ["exercises/checks/preflight.mjs", GO_PREFLIGHT_CHECK],
    [
      "exercises/checks/v0-fix-has-stock.mjs",
      makeGoCheckScript("./v0", "^TestHasStockMain$", "^TestHasStockTwin$"),
    ],
    [
      "exercises/checks/v1-fix-cart-slice.mjs",
      makeGoCheckScript("./v1", "^TestWithPromoMain$", "^TestWithPromoTwin$"),
    ],
    [
      "exercises/checks/v2-guard-order-errors.mjs",
      makeGoCheckScript("./v2", "^TestLoadOrderTotalMain$", "^TestLoadOrderTotalTwin$"),
    ],
    [
      "exercises/checks/v3-stabilize-report.mjs",
      makeGoCheckScript("./v3", "^TestFormatStockReportMain$", "^TestFormatStockReportTwin$"),
    ],
    [
      "exercises/checks/v4-audit-ai-go-pr.mjs",
      makeGoCheckScript("./v4", "^TestAuditAiGoPrMain$", "^TestAuditAiGoPrTwin$"),
    ],
  ];
}
