import type { OrchestrationV2ShellThreadStatus, ThreadId } from "@t3tools/contracts";
import type { LearnCourseDepth } from "@t3tools/contracts/learn";

import { learnDepthTutorGuidance } from "./learnDepth.logic";

export type LearnCourseLevel = "beginner" | "intermediate" | "advanced";
export type LearnCourseSize = "quick" | "standard" | "deep";
export type LearnCourseGenerateMode = "create" | "expand";

export interface LearnGenerateCourseSpec {
  readonly topic: string;
  readonly level: LearnCourseLevel;
  readonly size: LearnCourseSize;
  readonly background?: string | undefined;
  readonly includeExercises: boolean;
  readonly mode: LearnCourseGenerateMode;
}

const quoteBlock = (text: string) =>
  text
    .trim()
    .split(/\r\n|\r|\n/)
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");

const lines = (...parts: ReadonlyArray<string | false | null | undefined>) =>
  parts.filter((part): part is string => typeof part === "string").join("\n");

export interface LearnTutorNodeContext {
  readonly courseTitle: string;
  readonly courseId: string;
  readonly nodeSlug: string;
  readonly nodeTitle: string;
  readonly depth?: LearnCourseDepth | undefined;
}

/** Locates the node for the Tutor and points it at the T3 Learn tools that read it. */
function nodeContextLines(
  input: LearnTutorNodeContext & { readonly exercisePath?: string | undefined },
) {
  return [
    `Course: ${input.courseTitle} (courseId \`${input.courseId}\`)`,
    `Node: ${input.nodeTitle} (nodeSlug \`${input.nodeSlug}\`)`,
    input.exercisePath ? `Exercise file: \`${input.exercisePath}\`` : null,
    input.depth ? learnDepthTutorGuidance(input.depth) : null,
  ];
}

export function buildAskTutorSelectionPrompt(
  input: LearnTutorNodeContext & {
    readonly selectedText: string;
    readonly headingPath?: string | undefined;
    readonly exercisePath?: string | undefined;
  },
): string {
  return lines(
    "I'm studying a T3 Learn lesson and highlighted this passage:",
    "",
    quoteBlock(input.selectedText),
    "",
    ...nodeContextLines(input),
    input.headingPath ? `Section: ${input.headingPath}` : null,
    "",
    "Please explain this passage clearly and simply, with a short example if it helps. Read the node with `learn_read_node` first so your answer matches what I see.",
    input.exercisePath
      ? "Guide my thinking on the exercise, but do not write the full solution unless I ask for it."
      : null,
    "If the lesson text itself is unclear, you may also propose a short clarification note with `learn_propose_patch` (op `answer` or `rewrite`), anchored to the exact quoted text above. I will accept or discard it in the lesson.",
  );
}

export function buildExplainNodePrompt(input: LearnTutorNodeContext): string {
  return lines(
    "Explain the concept of this T3 Learn node simply, as if I'm seeing it for the first time.",
    "",
    ...nodeContextLines(input),
    "",
    "Read the node with `learn_read_node` first. Give me the core idea in a few sentences, one small example, and the most common mistake to avoid. Then ask me one quick question to check that I understood.",
  );
}

export function buildGuideExercisePrompt(
  input: LearnTutorNodeContext & { readonly exercisePath: string },
): string {
  return lines(
    "Guide me through the exercise of this T3 Learn node.",
    "",
    ...nodeContextLines(input),
    "",
    `Read the node with \`learn_read_node\` and my current \`${input.exercisePath}\`. Tell me what the exercise asks, what I already have right, and the next small step to take. Do not write the solution unless I ask for it.`,
  );
}

const LEARN_TUTOR_OUTPUT_LIMIT = 2_500;

/** The last `limit` characters, the end of a failing run being where the failure is. */
function trimLearnCheckOutput(
  output: string,
  limit = LEARN_TUTOR_OUTPUT_LIMIT,
): { readonly text: string; readonly truncated: boolean } {
  const trimmed = output.trim();
  if (trimmed.length <= limit) return { text: trimmed, truncated: false };
  return { text: trimmed.slice(trimmed.length - limit).trimStart(), truncated: true };
}

export function buildExplainCheckFailurePrompt(
  input: LearnTutorNodeContext & {
    readonly exercisePath?: string | undefined;
    readonly checkCommand?: string | undefined;
    readonly exitCode: number | null;
    readonly output: string;
    readonly misconceptionTag?: string | undefined;
    readonly feedback?: string | undefined;
  },
): string {
  const output = trimLearnCheckOutput(input.output);
  return lines(
    "My T3 Learn check just failed. Help me understand why.",
    "",
    ...nodeContextLines(input),
    input.checkCommand ? `Check command: \`${input.checkCommand}\`` : null,
    `Exit code: ${input.exitCode === null ? "none (timed out or killed)" : input.exitCode}`,
    input.misconceptionTag ? `Detected misconception: \`${input.misconceptionTag}\`` : null,
    input.feedback ? `Course feedback: ${input.feedback}` : null,
    "",
    output.truncated
      ? `Check output (last ${LEARN_TUTOR_OUTPUT_LIMIT} characters):`
      : "Check output:",
    "```text",
    output.text.length > 0 ? output.text : "(no output)",
    "```",
    "",
    input.exercisePath
      ? `Read my current \`${input.exercisePath}\` and the node with \`learn_read_node\`, then:`
      : "Read the node with `learn_read_node`, then:",
    "1. Explain the concept behind this failure and the specific mistake in my code.",
    "2. Point me to the next concrete fix to try.",
    "Do not write the whole final answer unless I ask for it. After I change the file, you can rerun the check with `learn_run_check`.",
  );
}

const LEVEL_GUIDANCE: Record<LearnCourseLevel, string> = {
  beginner: "a beginner: define every term, go slowly, and favor small concrete examples",
  intermediate:
    "an intermediate learner: assume the basics, focus on how and why, and include common pitfalls",
  advanced:
    "an advanced learner: be dense and precise, cover edge cases, trade-offs, and internals",
};

const SIZE_GUIDANCE: Record<LearnCourseSize, string> = {
  quick:
    "4 to 5 nodes: 1 entry node, a 3-to-4-tier progression ending in 1 converging capstone (at least 2 prerequisites), and 0 or 1 optional side mission",
  standard:
    "7 to 10 nodes: 1 entry node (2 max), a 4-to-5-tier main spine with at least 1 branch-and-merge diamond ending in a converging capstone, plus 1 or 2 optional side missions",
  deep: "12 to 18 nodes: 1 entry node, a 5-to-7-tier DAG with 2 or 3 converging capstones (intermediate checkpoints plus a final capstone) and 2 to 4 optional side missions",
};

export function buildGenerateCoursePrompt(
  input: LearnGenerateCourseSpec & { readonly workspaceRoot: string },
): string {
  const background = input.background?.trim();
  const expand = input.mode === "expand";
  return lines(
    expand
      ? `Expand the T3 Learn course in \`${input.workspaceRoot}\` with new material on: ${input.topic.trim()}`
      : `Author a T3 Learn course in \`${input.workspaceRoot}\` on: ${input.topic.trim()}`,
    "",
    `Learner: ${LEVEL_GUIDANCE[input.level]}.`,
    background ? `What they already know: ${background}` : null,
    `Size: ${SIZE_GUIDANCE[input.size]}.`,
    "",
    expand
      ? lines(
          "## Before you write",
          "Read the existing `course/` folder and call `learn_read_node` with this workspaceRoot to see the current tree. Keep existing nodes, slugs, and the course id; attach new nodes to the existing DAG (as a `side` branch off an existing node, a continuation after an existing node or capstone, or a new converging `capstone` uniting existing branches), never as detached Tier-0 roots. Never touch `.t3learn/`: it holds the learner's progress and accepted patches.",
          "",
        )
      : lines(
          "## Before you write",
          "If `course/` already exists, replace its tree and node files with the new course. Never touch `.t3learn/`: it holds the learner's progress.",
          "",
        ),
    "## File layout T3 Learn reads",
    "1. `course/tree.json` (it wins over `course/LEARNING_TREE.md`; delete or leave that file, but keep one tree):",
    "```json",
    "{",
    '  "id": "<kebab-case-course-id>",',
    '  "title": "<Course title>",',
    '  "goal": "<One concrete sentence describing what the learner can build or do at the capstone>",',
    '  "recommendedGoal": "<capstone-slug>",',
    '  "nodes": [',
    '    { "slug": "<entry-slug>", "title": "<Entry node>", "role": "core" },',
    '    { "slug": "<branch-a>", "title": "<Branch A>", "role": "core", "prerequisites": ["<entry-slug>"] },',
    '    { "slug": "<branch-b>", "title": "<Branch B>", "role": "core", "prerequisites": ["<entry-slug>"] },',
    '    { "slug": "<side-drill>", "title": "<Optional drill>", "role": "side", "prerequisites": ["<branch-a>"] },',
    '    { "slug": "<capstone-slug>", "title": "<Capstone project>", "role": "capstone", "prerequisites": ["<branch-a>", "<branch-b>"] }',
    "  ]",
    "}",
    "```",
    "   Slugs are lowercase kebab-case (`[a-z0-9]` words joined by `-`, at most 64 characters) and unique across the course. No numeric prefixes such as `01-`: order comes from the array. Set `goal` to one concrete outcome sentence and `recommendedGoal` to the final capstone's slug.",
    "2. For every node, `course/nodes/<slug>/material.md`: YAML frontmatter, then the lesson in Markdown starting with `# <Node title>`.",
    "```markdown",
    "---",
    "title: <Node title>",
    "targetApp: <the app the learner practices in, such as VS Code>",
    "verifierKind: shell",
    'cue: "<one recall sentence of about 12 words>"',
    "sheet: |",
    "  - <key rule 1 (keep the whole sheet to at most 60 words)>",
    "  - <key rule 2>",
    "steps:",
    "  - id: <kebab-step-id>",
    "    title: <one concrete action the learner takes>",
    "    detail: <specific guidance or acceptance criteria for this step>",
    ...(input.includeExercises
      ? [
          "exercise: exercises/<slug>.ts # or .go, .rs, .py, .xlsx, .blend: what the toolchain section picks",
          "check:",
          "  command: node exercises/checks/<slug>.mjs # or go test, cargo test, pytest, or a file inspector",
          "  timeoutMs: 30000",
          "  misconceptionRules:",
          "    - pattern: 'misconception:<tag>'",
          "      tag: <tag>",
          "      feedback: <one sentence that corrects the misconception>",
          "hints:",
          '  - "<nudge: a question pointing the right way>"',
          '  - "<concept: the rule that applies>"',
          '  - "<fragment: a partial code snippet>"',
          '  - "<reveal: the full approach>"',
          "twinRep:",
          "  prompt: <a sibling near-transfer task that practices the same concept without the hints>",
          "  conceptTag: <slug>",
          "  check: node exercises/checks/<slug>.mjs --twin",
        ]
      : []),
    "---",
    "",
    "# <Node title>",
    "```",
    "   Quote YAML strings that contain `: ` or start with a backtick. Link other nodes with `[Title](#learn/<slug>)`. Fenced code, tables, and `$$` math render.",
    input.includeExercises
      ? "   Every node names its `targetApp`, its `verifierKind` (`shell` when a check command verifies it; `file`, `visual-uia`, or `hybrid` only when an agent verifies it some other way), and 2 to 5 `steps` (each with `id`, `title`, and `detail`) in the order the learner does them. `steps` drive the live Hands-On HUD and should map cleanly to observable `PASS`/`FAIL` check cases."
      : "   Every node names its `targetApp`, its `verifierKind` (`shell` when a check command verifies it; `file`, `visual-uia`, or `hybrid` only when an agent verifies it some other way), and 2 to 5 `steps` (each with `id`, `title`, and `detail`) in the order the learner does them. `steps` drive the live Hands-On HUD.",
    "3. Keep `cue` (~12-word recall sentence) and `sheet` (at most 60 words of bullets) inline in `material.md` YAML frontmatter instead of writing three separate markdown files per node. Sibling `course/nodes/<slug>/sheet.md` and `course/nodes/<slug>/cue.md` files are optional overrides and not needed by default.",
    "",
    "## Tree topology rules",
    "- **Single front door:** Start from 1 entry node with no prerequisites (at most 2 only when two foundations are genuinely independent). Never produce 3 to 5 disconnected root pillars.",
    '- **Direct `prerequisites` DAG (not nested `children`):** List `nodes` in topological order; every non-entry node names only its *direct* `prerequisites` (1 to 3 max; transitive reduction: if C needs B and B needs A, write `["B"]`, not `["A", "B"]`) with zero cycles and every referenced slug present. A node stays locked until every listed prerequisite is `owned`. Only use `children` if grouping an outline, never as a substitute for a DAG.',
    '- **Converging capstones (`role: "capstone"`):** Every course ends in at least one capstone (2+ prerequisites) that integrates prior branches into a realistic applied artifact, and always includes a deterministic check when exercises are enabled.',
    '- **Non-blocking side missions (`role: "side"`):** Use `role: "side"` for practical idioms, debugging, performance drills, or tangential topics off a branch (1 prerequisite). A `side` node must NEVER be listed in any `core` or `capstone` node\'s `prerequisites`.',
    "",
    "## Authoring pacing by role",
    "- `core`: 5 to 10 minute focused loop: start with the concrete problem it solves, 1 concise worked example, 1 common trap, and a tight exercise when exercises are enabled.",
    "- `capstone`: synthesis project, not a long lecture: keep prose brief (goal, specification, and acceptance criteria) and compose earlier skills or modules in the same workspace project.",
    "- `side`: short practical craft or workflow detour with a rewarding standalone drill.",
    input.includeExercises
      ? lines(
          "",
          "## Toolchain first",
          "Before writing exercises, find out what this machine can run: check versions of the language tools the topic needs (`node`, `tsc` or `npx --no-install tsc`, `go`, `cargo`, `python` with `pytest`, `ruff`, `pyright` or `mypy`) and, for a skill practiced in an app, whether that app or its CLI is installed (`blender --version`, `soffice --version`, Excel). Build on what is installed, never install anything globally, and say in your summary what you found and what the learner should install to get more.",
          "Set up a real project the learner's editor understands, so completion, hover, and diagnostics work when it opens the workspace:",
          '- TypeScript: `exercises/package.json` with `{ "private": true, "type": "module" }` and `exercises/tsconfig.json` with `"strict": true`, `"noEmit": true`, `"module": "NodeNext"`, and `"allowImportingTsExtensions": true`, using only syntax Node\'s type stripping supports. When `tsc` is available, the check also runs `tsc --noEmit -p exercises` and fails on errors in this exercise\'s file, beside the runtime cases.',
          "- Go: `exercises/go.mod`, a package per node, and `go test` (plus `go vet`) as the check.",
          "- Rust: a crate with `exercises/Cargo.toml`, tests per node, and `cargo test --offline` as the check; build it once while authoring so later checks stay well under the 30-second timeout.",
          "- Python: `exercises/pyproject.toml`, a module per node with tests under `exercises/tests/`, and `python -m pytest -q` as the check, adding `ruff check` and `pyright` or `mypy` when they are installed.",
          "- Skills practiced in a native app (spreadsheets, Blender, office documents): create a real starter file in that app's format (`.xlsx`, `.ods`, or `.csv`; `.blend`; `.docx`), point `exercise` at it, and set `targetApp` to the app (such as Microsoft Excel, LibreOffice Calc, or Blender); T3 Learn opens the file in that app. The check is a script that inspects the saved file, such as `openpyxl` for formulas and values or `blender --background <file> --python <check.py>` for the scene.",
          "",
          "## Exercises and checks",
          "- Give every node that teaches a skill an exercise: a starter file under `exercises/` with TODO stubs (or an unfinished asset) the learner completes, named in the node's `exercise` frontmatter.",
          "- Write a deterministic check for each one under `exercises/checks/`, run with the toolchain above. It exercises the work, prints one `PASS <case>` or `FAIL <case>: <why>` line per case (T3 Learn lists these as the check's criteria), and exits non-zero on any failure. Keep it fast: no network, no installs, well under the timeout.",
          "- When a wrong answer reveals a known misconception, print `misconception:<tag>` and add a matching `misconceptionRules` entry; the pattern is matched as a substring of the output. Guard every `misconception:<tag>` condition so an untouched starter stub fails cleanly WITHOUT printing `misconception:<tag>`; emit it only when the learner's submission exhibits that specific wrong mental model, so initial exploratory runs never pollute the Mistake Journal.",
          "- `hints` has exactly four rungs in order: nudge, concept, fragment, reveal. The third rung issues the `twinRep`, and a pass after it counts as Assisted until the twin rep passes too. The fourth rung logs a Mistake Journal entry.",
          "- Place the twin-rep stub in the same exercise file (under a `// Twin rep:` comment) and test it under `--twin` in the same check script. Design `twinRep` for near-transfer (a different scenario or data shape using the same underlying concept, not a trivial rename), ensure solving it never breaks the main check (`LearnService` runs both together and requires both to pass), and on `capstone` nodes keep `twinRep` as a small unassisted feature extension to the capstone rather than rebuilding everything from scratch.",
          "- Make sure the untouched starter stubs fail both the main check and `--twin` with a clear message (without crashing or emitting false misconceptions), and that a correct solution passes, type check included.",
        )
      : lines(
          "",
          "## No exercises",
          "Leave out `exercise`, `check`, `hints`, and `twinRep`; the course is reading material only.",
        ),
    "",
    "## Verify, then report",
    `- Call \`learn_read_node\` with workspaceRoot \`${input.workspaceRoot}\` and confirm the graph is an acyclic DAG where every node appears, all \`prerequisites\` slugs exist, \`recommendedGoal\` names a real node, and no \`core\` or \`capstone\` node depends on a \`side\` node.`,
    input.includeExercises
      ? "- Dry-run both the main check (`learn_run_check` with `recordProgress: false`) and the `--twin` check on each node with a check; confirm both run and fail cleanly on the starter stubs without crashing or emitting `misconception:<tag>` lines, leaving the learner's progress untouched. Fix anything that errors instead of failing."
      : null,
    "- Reply with a short summary: the course title, the node list, and anything I should know. Do not paste file contents.",
  );
}

const TUTOR_THREADS_STORAGE_KEY = "t3code:learn-tutor-threads:v1";

export function learnTutorWorkspaceKey(environmentId: string, workspaceRoot: string): string {
  return `${environmentId}\u0000${workspaceRoot}`;
}

type TutorThreadMap = Readonly<Record<string, ThreadId>>;

function readTutorThreadMap(storage: Storage | null): TutorThreadMap {
  if (storage === null) return {};
  try {
    const parsed: unknown = JSON.parse(storage.getItem(TUTOR_THREADS_STORAGE_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, ThreadId] => typeof entry[1] === "string" && entry[1] !== "",
      ),
    );
  } catch {
    return {};
  }
}

const browserStorage = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** The tutor thread this browser last used for a workspace, or null. */
export function readLearnTutorThreadId(
  workspaceKey: string,
  storage: Storage | null = browserStorage(),
): ThreadId | null {
  return readTutorThreadMap(storage)[workspaceKey] ?? null;
}

/** Remembers (or with null, forgets) the workspace's tutor thread; storage failures are ignored. */
export function writeLearnTutorThreadId(
  workspaceKey: string,
  threadId: ThreadId | null,
  storage: Storage | null = browserStorage(),
): void {
  if (storage === null) return;
  const { [workspaceKey]: _previous, ...rest } = readTutorThreadMap(storage);
  const next = threadId === null ? rest : { ...rest, [workspaceKey]: threadId };
  try {
    storage.setItem(TUTOR_THREADS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private windows and full quotas still get a working tutor; it just is not remembered.
  }
}

/** The stored thread while it is still a live top-level thread of the project, else null. */
export function pickLiveLearnTutorThreadId(input: {
  readonly storedThreadId: ThreadId | null;
  readonly threads: ReadonlyArray<{
    readonly id: ThreadId;
    readonly environmentId: string;
    readonly projectId: string;
    readonly archivedAt: string | null;
    readonly deletedAt: string | null;
  }>;
  readonly environmentId: string;
  readonly projectId: string;
}): ThreadId | null {
  const { storedThreadId } = input;
  if (storedThreadId === null) return null;
  const live = input.threads.some(
    (thread) =>
      thread.id === storedThreadId &&
      thread.environmentId === input.environmentId &&
      thread.projectId === input.projectId &&
      thread.archivedAt === null &&
      thread.deletedAt === null,
  );
  return live ? storedThreadId : null;
}

const WORKING_STATUSES: ReadonlySet<OrchestrationV2ShellThreadStatus> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/** A tutor run ended (completed, failed, or stopped), so the course files may have changed. */
export function didLearnTutorTurnSettle(
  previous: OrchestrationV2ShellThreadStatus | null,
  next: OrchestrationV2ShellThreadStatus | null,
): boolean {
  return (
    previous !== null &&
    next !== null &&
    WORKING_STATUSES.has(previous) &&
    !WORKING_STATUSES.has(next)
  );
}
