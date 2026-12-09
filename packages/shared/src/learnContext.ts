import { LEARN_CONTEXT_LIMITS, type LearnContextRecord } from "@t3tools/contracts";
import type { LearnNodeDocument } from "@t3tools/contracts/learn";

import { resolveLearnNodeKind, resolveLearnNodeRole } from "./learnTree.ts";

import {
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "./composerContextReferences.ts";

/** The serialized UTF-8 size a `learn` record stays within, so every tutor turn can carry one. */
export const LEARN_CONTEXT_MAX_BYTES = 3_072;

const utf8 = new TextEncoder();

function fitsLearnContextBudget(record: LearnContextRecord): boolean {
  return utf8.encode(JSON.stringify(record)).length <= LEARN_CONTEXT_MAX_BYTES;
}

/** The parts of a node document a `learn` record is built from. */
export type LearnContextNode = Pick<
  LearnNodeDocument,
  | "courseId"
  | "slug"
  | "title"
  | "kind"
  | "role"
  | "hintLevel"
  | "verifierKind"
  | "checkSpec"
  | "visualCheck"
  | "steps"
  | "lastCheck"
>;

/** What the session knows beyond the node document. */
export interface LearnContextSession {
  /** Notes for the app version the learner runs, when it differs from the course's. */
  readonly deltaPack?: string | undefined;
  /** The learner chose Quick Help on this node; see `isQuickHelpActive`. */
  readonly quickHelp?: boolean | undefined;
}

type OptionalField = "stepIntent" | "lastCheckTail" | "rubric" | "deltaPack";

function clip(text: string, max: number, keep: "start" | "end"): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  if (max <= 1) return "";
  return keep === "end"
    ? `…${trimmed.slice(trimmed.length - (max - 1)).trimStart()}`
    : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

type ContextStep = NonNullable<LearnContextNode["steps"]>[number];

function stepShortcutText(step: ContextStep): string | undefined {
  const shortcuts = step.shortcuts;
  if (shortcuts === undefined) return undefined;
  const platforms = (["win", "mac", "linux"] as const).flatMap((platform) => {
    const keys = shortcuts[platform];
    return keys === undefined ? [] : [`${platform} ${keys}`];
  });
  const all = shortcuts.default === undefined ? platforms : [shortcuts.default, ...platforms];
  return all.length === 0 ? undefined : all.join(", ");
}

// Intent first: it survives app versions that move the control the title names.
function currentStepIntent(node: LearnContextNode): string | undefined {
  const step = node.steps?.find((candidate) => !candidate.done);
  if (step === undefined) return undefined;
  const about = step.intent?.trim() || step.detail?.trim();
  const shortcut = stepShortcutText(step);
  const ways = [
    step.command === undefined ? undefined : `command: ${step.command}`,
    shortcut === undefined ? undefined : `shortcut: ${shortcut}`,
  ].filter((part): part is string => part !== undefined);
  const head = about ? `${step.title}: ${about}` : step.title;
  return ways.length === 0 ? head : `${head} (${ways.join("; ")})`;
}

function lastCheckTail(node: LearnContextNode): string | undefined {
  const check = node.lastCheck;
  if (check === undefined) return undefined;
  const verdict = check.passed
    ? "passed"
    : check.exitCode === null
      ? "failed (no exit code)"
      : `failed (exit ${check.exitCode})`;
  return [verdict, check.feedback?.trim(), check.output.trim()]
    .filter((part): part is string => part !== undefined && part.length > 0)
    .join("\n");
}

// A command checks shell steps; an authored visual rubric or the steps themselves grade observation checks.
function observationRubric(node: LearnContextNode): string | undefined {
  if (node.checkSpec !== undefined || node.verifierKind === "shell") return undefined;
  const authoredRubric = node.visualCheck?.rubric?.trim();
  const steps = node.steps ?? [];
  const stepLines =
    steps.length === 0
      ? undefined
      : steps
          .map((step) => {
            const detail = step.detail?.trim();
            return `- [${step.done ? "x" : " "}] ${step.title}${detail ? `: ${detail}` : ""}`;
          })
          .join("\n");
  if (authoredRubric && stepLines) return `${authoredRubric}\n${stepLines}`;
  return authoredRubric || stepLines;
}

/**
 * The `learn` record for a tutor turn about this node, at most {@link LEARN_CONTEXT_MAX_BYTES}
 * once serialized. The rung, kind and Quick Help directives are never clipped; optional text
 * fields fill in priority order and the last ones give way first.
 */
export function buildLearnContextRecord(
  node: LearnContextNode,
  session: LearnContextSession = {},
): LearnContextRecord {
  const nodeTitle = clip(node.title, LEARN_CONTEXT_LIMITS.nodeTitle, "start") || node.slug;
  const record: LearnContextRecord = {
    version: 1,
    kind: "learn",
    contextId: toKindScopedComposerContextId("learn", `${node.courseId}_${node.slug}`),
    // Providers read it as `[Learn: <label>; ref=…]`, so the kind is not repeated here.
    label: sanitizeComposerContextLabel(`${nodeTitle} · rung ${node.hintLevel}`, "learn"),
    nodeSlug: node.slug,
    nodeTitle,
    hintLevel: node.hintLevel,
    nodeKind: resolveLearnNodeKind(node),
    nodeRole: resolveLearnNodeRole(node),
    ...(session.quickHelp === true ? { quickHelp: true } : {}),
    ...(node.verifierKind !== undefined ? { verifierKind: node.verifierKind } : {}),
  };
  const candidates: ReadonlyArray<readonly [OptionalField, string | undefined, "start" | "end"]> = [
    ["stepIntent", currentStepIntent(node), "start"],
    ["lastCheckTail", lastCheckTail(node), "end"],
    ["rubric", observationRubric(node), "start"],
    ["deltaPack", session.deltaPack, "start"],
  ];
  let result = record;
  for (const [field, value, keep] of candidates) {
    if (value === undefined || value.trim().length === 0) continue;
    const withText = (room: number) => {
      const clipped = clip(value, room, keep);
      return clipped.length === 0 ? undefined : { ...result, [field]: clipped };
    };
    const whole = Math.min(LEARN_CONTEXT_LIMITS[field], value.trim().length);
    const full = withText(whole);
    if (full !== undefined && fitsLearnContextBudget(full)) {
      result = full;
      continue;
    }
    // Escapes and multi-byte characters cost more than a byte each, so search for the longest
    // clipped text that fits; a clipped text only grows with its room.
    let best: LearnContextRecord | undefined;
    let low = 1;
    let high = whole - 1;
    while (low <= high) {
      const room = Math.floor((low + high) / 2);
      const next = withText(room);
      if (next !== undefined && fitsLearnContextBudget(next)) {
        best = next;
        low = room + 1;
      } else {
        high = room - 1;
      }
    }
    if (best !== undefined) result = best;
  }
  return result;
}
