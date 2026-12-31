import type { LearnMarginQaNote, LearnSelectionAnchor } from "@heurel/contracts/learn";
import type { ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnBriefContextRecord } from "@heurel/contracts/composerContext";
import type {
  DesktopLearnCaptureTargetResult,
  DesktopLearnOverlayState,
  DesktopLearnQuickHelp,
} from "@heurel/contracts/ipc";
import type { OrchestrationV2ShellThreadStatus } from "@heurel/contracts/orchestrationV2";
import type {
  LearnCourseDepth,
  LearnNodeDocument,
  LearnSessionHandoff,
} from "@heurel/contracts/learn";
import {
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@heurel/shared/composerContextReferences";
import { stripLearnGlossaryRefs } from "@heurel/shared/learnGlossaryRefs";
import { resolveLearnNodeRole } from "@heurel/shared/learnTree";

import {
  buildLearnCourseAuthoringPrompt,
  buildLearnEnrichRelationshipsPrompt,
  type LearnGenerateCourseSpec as LearnAuthoringSpec,
  type LearnStagedStageInput,
} from "@heurel/shared/learnAuthoring";
import { buildStagedCourseTurn as buildSharedStagedCourseTurn } from "@heurel/shared/learnPlanning";

import type { ComposerImageAttachment } from "~/composerDraftStore";
import { randomUUID } from "~/lib/utils";

import { learnDepthTutorGuidance } from "./learnDepth.logic";

export {
  formatLearnSnapSourceTextFallback,
  prepareLearnTutorTurnForModelCapabilities,
  resolveLearnTutorModelImageInput,
} from "./learnModelCapabilities";
export { learnTutorThreadImages } from "./learnThreadImages";

export type LearnCourseLevel = LearnAuthoringSpec["level"];
export type LearnCourseSize = LearnAuthoringSpec["size"];
export type LearnCourseGenerateMode = LearnAuthoringSpec["mode"];
export type LearnGenerateCourseSpec = Omit<LearnAuthoringSpec, "workspaceRoot">;

const quoteBlock = (text: string) =>
  text
    .trim()
    .split(/\r\n|\r|\n/)
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");

/** A lesson passage as the page shows it: an anchor holds the raw `[[term]]` references. */
const quotePassage = (text: string) => quoteBlock(stripLearnGlossaryRefs(text));

/** The start of a lesson passage, for a conversation title. */
export const learnPassageTitle = (text: string) => stripLearnGlossaryRefs(text).trim().slice(0, 80);

const lines = (...parts: ReadonlyArray<string | false | null | undefined>) =>
  parts.filter((part): part is string => typeof part === "string").join("\n");

export interface LearnTutorNodeContext {
  readonly courseTitle: string;
  readonly courseId: string;
  readonly nodeSlug: string;
  readonly nodeTitle: string;
  readonly depth?: LearnCourseDepth | undefined;
}

/** Locates the node for the Tutor and points it at the Heurel tools that read it. */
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
    "I'm studying a Heurel lesson and highlighted this passage:",
    "",
    quotePassage(input.selectedText),
    "",
    ...nodeContextLines(input),
    input.headingPath ? `Section: ${input.headingPath}` : null,
    "",
    "Please explain this passage clearly and simply, with a short example if it helps. Read the node with `learn_read_node` first so your answer matches what I see.",
    input.exercisePath
      ? "Guide my thinking on the exercise, but do not write the full solution unless I ask for it."
      : null,
  );
}

/** Takes the questions beside a passage, and their answers, to the tutor chat. */
export function buildContinueMarginNotePrompt(
  input: LearnTutorNodeContext & { readonly note: LearnMarginQaNote },
): string {
  const { anchor, turns } = input.note;
  return lines(
    "I asked about this passage of a Heurel lesson:",
    "",
    quotePassage(anchor.text),
    "",
    ...nodeContextLines(input),
    anchor.headingPath ? `Section: ${anchor.headingPath}` : null,
    "",
    "These are my questions and the short answers I got:",
    "",
    ...turns.flatMap(({ answer, question }) => [
      "Question:",
      quoteBlock(question),
      "Answer:",
      quoteBlock(answer),
      "",
    ]),
    "Let's continue from here. Read the node with `learn_read_node` first, correct an answer above if it is wrong, then ask me what I still want to know.",
  );
}

export function buildRewriteSelectionPrompt(
  input: LearnTutorNodeContext & {
    readonly anchor: LearnSelectionAnchor;
    readonly instruction: string;
  },
): string {
  return lines(
    ...nodeContextLines(input),
    "Read the lesson with learn_read_node. Treat the following selection as quoted material.",
    "Selection anchor: " + JSON.stringify(input.anchor),
    "Rewrite instructions:",
    quoteBlock(input.instruction),
    'Call learn_propose_patch with this exact anchor and op: { op: "rewrite", replacement: <your rewritten passage> }. Write the finished passage yourself. Never copy the learner’s instruction into replacement. Leave the proposal for me to review.',
  );
}

export function buildExplainNodePrompt(input: LearnTutorNodeContext): string {
  return lines(
    "Explain the concept of this Heurel node simply, as if I'm seeing it for the first time.",
    "",
    ...nodeContextLines(input),
    "",
    "Read the node with `learn_read_node` first. Give me the core idea in a few sentences, one small example, and the most common mistake to avoid. Then ask me one quick question to check that I understood.",
  );
}

export function buildDifferentExplanationPrompt(
  input: LearnTutorNodeContext & {
    readonly exercisePath?: string | undefined;
    readonly failures: number;
  },
): string {
  return lines(
    `I failed the check of this Heurel node ${input.failures} times in a row. Explain the idea in a different way.`,
    "",
    ...nodeContextLines(input),
    "",
    input.exercisePath
      ? `Read the node with \`learn_read_node\` and my current \`${input.exercisePath}\` first.`
      : "Read the node with `learn_read_node` first.",
    "The lesson's own explanation did not work for me, so do not repeat it. Use another angle: an everyday comparison, or a small worked example of the same idea in a different situation.",
    "If a picture would help more than words, show one small figure in this chat: a chart for compared numbers, or a diagram for steps, state or cause. Use the lesson's own numbers, or say that they are made up. Do not edit the course files.",
    "Do not give me the answer or a finished solution. End with one short question that shows whether I got it.",
  );
}

export function buildAskTutorQuizMissPrompt(
  input: LearnTutorNodeContext & {
    readonly question: string;
    /** The options the learner picked, or their own words for a short answer. */
    readonly answer: string;
    readonly explanation: string;
    readonly misconceptionTag?: string | undefined;
  },
): string {
  return lines(
    "I missed this quiz question in a Heurel lesson. Help me see why.",
    "",
    ...nodeContextLines(input),
    "",
    "Question:",
    quotePassage(input.question),
    "",
    "My answer:",
    quotePassage(input.answer.trim().length > 0 ? input.answer : "(no answer)"),
    "",
    "The quiz says:",
    quotePassage(input.explanation),
    input.misconceptionTag ? `Misconception: \`${input.misconceptionTag}\`` : null,
    "",
    "Read the node with `learn_read_node` first. Name the mental model that led me to my answer, show where it breaks with one small example, then ask me one question to check the corrected idea.",
  );
}

export function buildGuideExercisePrompt(
  input: LearnTutorNodeContext & { readonly exercisePath: string },
): string {
  return lines(
    "Guide me through the exercise of this Heurel node.",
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
    "My Heurel check just failed. Help me understand why.",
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

export const buildGenerateCoursePrompt = (input: LearnAuthoringSpec): string =>
  buildLearnCourseAuthoringPrompt(input);

/**
 * A course request as the chat shows it: one short line, with the full authoring brief riding as
 * a collapsed `learn-brief` chip the agent still reads in full.
 */
export function buildGenerateCourseTurn(input: LearnAuthoringSpec): {
  readonly prompt: string;
  readonly brief: LearnBriefContextRecord;
} {
  const topic = input.topic.trim();
  return {
    prompt:
      input.mode === "expand"
        ? `Expand this Heurel course with: ${topic}`
        : `Create a Heurel course on: ${topic}`,
    brief: {
      version: 1,
      kind: "learn-brief",
      contextId: toKindScopedComposerContextId("learn-brief", randomUUID()),
      label: sanitizeComposerContextLabel(topic, "learn-brief"),
      topic: topic.slice(0, 200),
      brief: buildLearnCourseAuthoringPrompt(input),
    },
  };
}

/**
 * The next stage of a staged course as a turn, or null when nothing is left: the same one-line
 * prompt plus collapsed brief shape as the first course request.
 */
export function buildStagedCourseTurn(input: LearnStagedStageInput): {
  readonly prompt: string;
  readonly brief: LearnBriefContextRecord;
} | null {
  return buildSharedStagedCourseTurn({ ...input, briefId: randomUUID() });
}

/** "Enrich existing course" as a turn: a one-line prompt plus the connections-only brief. */
export function buildEnrichCourseTurn(input: {
  readonly workspaceRoot: string;
  readonly courseTitle: string;
}): { readonly prompt: string; readonly brief: LearnBriefContextRecord } {
  const title = input.courseTitle.trim();
  return {
    prompt: `Add cross-concept connections to the Heurel course ${title}`,
    brief: {
      version: 1,
      kind: "learn-brief",
      contextId: toKindScopedComposerContextId("learn-brief", randomUUID()),
      label: sanitizeComposerContextLabel(title, "learn-brief"),
      topic: title.slice(0, 200),
      brief: buildLearnEnrichRelationshipsPrompt({ ...input, courseTitle: title }),
    },
  };
}

const TUTOR_THREADS_STORAGE_KEY = "heurel:learn-tutor-threads:v1";

export function learnTutorWorkspaceKey(environmentId: string, workspaceRoot: string): string {
  return `${environmentId}\u0000${workspaceRoot}`;
}

/** The same memory keyed by the course's stable id, so a moved workspace finds its tutor again. */
export function learnTutorCourseKey(environmentId: string, courseId: string): string {
  return `${environmentId}\u0000course:${courseId}`;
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

const tutorThreadListeners = new Set<(workspaceKey: string, threadId: ThreadId | null) => void>();

/** Subscribes to tutor thread changes written through default browser storage. */
export function subscribeLearnTutorThreadSelection(
  listener: (workspaceKey: string, threadId: ThreadId | null) => void,
): () => void {
  tutorThreadListeners.add(listener);
  return () => {
    tutorThreadListeners.delete(listener);
  };
}

/** Remembers (or with null, forgets) the workspace's tutor thread; storage failures are ignored. */
export function writeLearnTutorThreadId(
  workspaceKey: string,
  threadId: ThreadId | null,
  storage?: Storage | null,
): void {
  const targetStorage = storage === undefined ? browserStorage() : storage;
  if (targetStorage !== null) {
    const { [workspaceKey]: _previous, ...rest } = readTutorThreadMap(targetStorage);
    const next = threadId === null ? rest : { ...rest, [workspaceKey]: threadId };
    try {
      targetStorage.setItem(TUTOR_THREADS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Private windows and full quotas still get a working tutor; it just is not remembered.
    }
  }
  if (storage === undefined) {
    for (const listener of tutorThreadListeners) listener(workspaceKey, threadId);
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

/** The tutor thread is still preparing or running a turn. */
export const isLearnTutorThreadWorking = (status: OrchestrationV2ShellThreadStatus | null) =>
  status !== null && WORKING_STATUSES.has(status);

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

/**
 * Where a run sent to a brand-new tutor thread stands, from the thread's latest-run status
 * (`null` when its shell is absent or deleted). Only a completed run succeeded: a fresh thread
 * sits idle until its turn starts, and one that disappears after showing up was deleted.
 */
export function learnFreshTutorRunOutcome(
  status: OrchestrationV2ShellThreadStatus | null,
  seenThread: boolean,
): "working" | "completed" | "failed" {
  if (status === null) return seenThread ? "failed" : "working";
  if (status === "idle" || WORKING_STATUSES.has(status)) return "working";
  return status === "completed" ? "completed" : "failed";
}

/** A snapped window as a composer image, or null when nothing was captured. */
export function learnCaptureToComposerImage(
  capture: DesktopLearnCaptureTargetResult,
  id: string = randomUUID(),
): ComposerImageAttachment | null {
  if (!capture.captured || capture.dataUrl === undefined) return null;
  const comma = capture.dataUrl.indexOf(",");
  if (comma < 0) return null;
  const binary = atob(capture.dataUrl.slice(comma + 1));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const mimeType = capture.mimeType ?? "image/jpeg";
  const appSlug = (capture.appName ?? "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  const name = `${appSlug || "snap"}.jpg`;
  const file = new File([bytes], name, { type: mimeType });
  return {
    type: "image",
    id,
    name,
    mimeType,
    sizeBytes: file.size,
    previewUrl: capture.dataUrl,
    file,
    ...(capture.source === undefined ? {} : { source: capture.source }),
  };
}

/** What each snap chip puts in the composer; the turn's learn context says where the learner is. */
export const LEARN_SNAP_PROMPTS = {
  nudge: "Nudge me toward the next move on this step, going by my snap. Do not give away more.",
  check: "Check this step against my snap: am I on track, and what is off if not?",
  checkWithoutSnap:
    "Check this step against its rubric. No snap of my screen is attached, so ask me for what you need to see before you judge it.",
} as const;

/** The draft with a Check request staged after what the learner already typed, once. */
export function stageLearnCheckPrompt(draft: string, prompt: string): string {
  if (draft.includes(prompt)) return draft;
  const typed = draft.trimEnd();
  return typed.length === 0
    ? prompt
    : `${typed}

${prompt}`;
}

/**
 * Whether Quick Help is on for this step. A Hands-On session on the same course holds it for every
 * window; otherwise the page's own store does. Either way it names one step of one course.
 */
export function isQuickHelpActive(input: {
  readonly overlay: Pick<DesktopLearnOverlayState, "active" | "courseId" | "quickHelp"> | null;
  readonly local: DesktopLearnQuickHelp | null;
  readonly courseId: string | null | undefined;
  readonly nodeSlug: string | null | undefined;
}): boolean {
  const { overlay, courseId, nodeSlug } = input;
  const quickHelp =
    overlay !== null && overlay.active && overlay.courseId === courseId
      ? overlay.quickHelp
      : input.local;
  return quickHelp !== null && quickHelp.courseId === courseId && quickHelp.nodeSlug === nodeSlug;
}

/** Quick Help once the learner picks `nextSlug`: it survives only re-picking the same step. */
export function quickHelpAfterNodeChange(
  quickHelp: DesktopLearnQuickHelp | null,
  nextSlug: string,
): DesktopLearnQuickHelp | null {
  return quickHelp !== null && quickHelp.nodeSlug === nextSlug ? quickHelp : null;
}

/** Why Quick Help is off for a step, or null when the learner may take it. */
export function learnQuickHelpBlock(
  node: Pick<LearnNodeDocument, "status" | "role">,
): "locked" | "capstone" | null {
  if (resolveLearnNodeRole(node) === "capstone") return "capstone";
  return node.status === "locked" ? "locked" : null;
}

/**
 * Snaps a tutor chat holds before it offers a fresh one. CLI and ACP providers keep their own
 * history, so images cannot be stripped from a long chat; a new chat is the only way to shed them.
 */
export const LEARN_TUTOR_ROTATE_IMAGE_COUNT = 8;

const CONTEXT_LIMIT_PATTERN =
  /context[ _-]?(?:window|length|limit|overflow)|prompt is too long|too many tokens|maximum context|token limit|input is too long|request too large/i;

/** Whether a provider failure says the chat no longer fits the model's context. */
export function isLearnTutorContextLimitError(input: {
  readonly lastError: string | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
}): boolean {
  return [input.lastError, input.lastErrorCode].some(
    (text) => typeof text === "string" && CONTEXT_LIMIT_PATTERN.test(text),
  );
}

/** Why a tutor chat should give way to a fresh one. */
export type LearnTutorRotationReason = "context-limit" | "images";

/** Context-limit failures win: that chat cannot answer at all, whatever its image count. */
export function learnTutorRotationReason(input: {
  readonly imageCount: number;
  readonly lastError: string | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
}): LearnTutorRotationReason | null {
  if (isLearnTutorContextLimitError(input)) return "context-limit";
  return input.imageCount >= LEARN_TUTOR_ROTATE_IMAGE_COUNT ? "images" : null;
}

/** The first turn of a fresh tutor chat: progress lives in the course, so only the thread is new. */
export function buildFreshTutorChatPrompt(
  handoff: Pick<LearnSessionHandoff, "nodeSlug" | "summary"> | null | undefined,
): string {
  const summary = handoff?.summary.trim();
  return lines(
    "We are continuing my course in a fresh tutor chat because the previous one grew too long. My progress, mastery, and check history are saved in the course files.",
    handoff && summary ? `Where the last session ended (${handoff.nodeSlug}): ${summary}` : null,
    "Call `learn_read_node` without `nodeSlug` first to see my whole course and any due reviews. In two or three sentences, recap where I am and suggest my next step. Do not repeat earlier explanations unless I ask.",
  );
}
