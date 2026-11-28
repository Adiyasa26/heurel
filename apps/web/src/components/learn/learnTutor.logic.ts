import type { OrchestrationV2ShellThreadStatus, ThreadId } from "@t3tools/contracts";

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
}

/** Locates the node for the Tutor and points it at the T3 Learn tools that read it. */
function nodeContextLines(
  input: LearnTutorNodeContext & { readonly exercisePath?: string | undefined },
) {
  return [
    `Course: ${input.courseTitle} (courseId \`${input.courseId}\`)`,
    `Node: ${input.nodeTitle} (nodeSlug \`${input.nodeSlug}\`)`,
    input.exercisePath ? `Exercise file: \`${input.exercisePath}\`` : null,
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
  quick: "3 to 4 nodes, flat or one level deep",
  standard: "5 to 8 nodes, grouped under 2 or 3 parent nodes",
  deep: "9 to 14 nodes, grouped under 3 to 5 parent nodes",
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
          "Read the existing `course/` folder and call `learn_read_node` with this workspaceRoot to see the current tree. Keep existing nodes, slugs, and the course id; add new nodes and extend the tree around them. Never touch `.t3learn/`: it holds the learner's progress and accepted patches.",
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
    '  "nodes": [',
    '    { "slug": "<kebab-slug>", "title": "<Node title>", "children": [',
    '      { "slug": "<child-slug>", "title": "<Child title>" }',
    "    ] }",
    "  ]",
    "}",
    "```",
    "   Slugs are lowercase kebab-case (`[a-z0-9]` words joined by `-`, at most 64 characters) and unique across the course. No numeric prefixes such as `01-`: order comes from the array. Nest children with `children`; a child stays locked until its parent's check passes.",
    "2. For every node, `course/nodes/<slug>/material.md`: YAML frontmatter, then the lesson in Markdown starting with `# <Node title>`.",
    "```markdown",
    "---",
    "title: <Node title>",
    ...(input.includeExercises
      ? [
          "exercise: exercises/<slug>.ts",
          "check:",
          "  command: node exercises/checks/<slug>.mjs",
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
          "  prompt: <a sibling task that practices the same concept without the hints>",
          "  conceptTag: <slug>",
          "  check: node exercises/checks/<slug>.mjs --twin",
        ]
      : []),
    "---",
    "",
    "# <Node title>",
    "```",
    "   Quote YAML strings that contain `: ` or start with a backtick. Link other nodes with `[Title](#learn/<slug>)`. Fenced code, tables, and `$$` math render.",
    "3. Next to it, `course/nodes/<slug>/sheet.md` (the key rules as at most 60 words of bullets) and `course/nodes/<slug>/cue.md` (one recall sentence of about 12 words).",
    input.includeExercises
      ? lines(
          "",
          "## Exercises and checks",
          "- Give every node that teaches a skill an exercise: a starter file under `exercises/` with TODO stubs the learner fills in, named in the node's `exercise` frontmatter.",
          "- Write a deterministic check for each one under `exercises/checks/`, run with `node` (or the project's own toolchain if it already has one). It imports the exercise, runs a few cases, prints one line per case, and exits non-zero on any failure. Keep it fast: no network, no installs, well under the timeout.",
          "- When a wrong answer reveals a known misconception, print `misconception:<tag>` and add a matching `misconceptionRules` entry; the pattern is matched as a substring of the output.",
          "- `hints` has exactly four rungs in order: nudge, concept, fragment, reveal. The third rung marks the node Assisted and asks for the `twinRep`, so give `twinRep` its own `--twin` cases in the same check.",
          '- If exercises are TypeScript run by Node, add `exercises/package.json` with `{ "private": true, "type": "module" }` and stick to syntax Node\'s type stripping supports.',
          "- Make sure the untouched starter stubs fail their check with a clear message, and that a correct solution passes.",
        )
      : lines(
          "",
          "## No exercises",
          "Leave out `exercise`, `check`, `hints`, and `twinRep`; the course is reading material only.",
        ),
    "",
    "## Verify, then report",
    `- Call \`learn_read_node\` with workspaceRoot \`${input.workspaceRoot}\` and confirm every node appears in the tree with the right parent.`,
    input.includeExercises
      ? "- Call `learn_run_check` on each node with a check and confirm it runs and fails on the starter stub. Fix anything that errors instead of failing."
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
