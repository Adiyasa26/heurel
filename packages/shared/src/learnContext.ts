import { LEARN_CONTEXT_LIMITS, type LearnContextRecord } from "@heurel/contracts/composerContext";
import type { LearnNodeDocument } from "@heurel/contracts/learn";

import { isLearnCheckTimedOut, resolveLearnNodeKind, resolveLearnNodeRole } from "./learnTree.ts";
import { clipLearnProfileBlock } from "./learnProfile.ts";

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
  | "twinRep"
  | "verificationTier"
  | "assessmentCapability"
  | "evidence"
  | "mistakes"
>;

/** What the session knows beyond the node document. */
export interface LearnContextSession {
  /** Notes for the app version the learner runs, when it differs from the course's. */
  readonly deltaPack?: string | undefined;
  /** The learner chose Quick Help on this node; see `isQuickHelpActive`. */
  readonly quickHelp?: boolean | undefined;
  /** The course has files or courses that the learner attached. */
  readonly hasMaterial?: boolean | undefined;
  /** Formatted `<learner_profile>` block from the learner's private profile; lowest trim priority. */
  readonly learnerProfile?: string | undefined;
}

type OptionalField =
  | "holdBackPolicy"
  | "stepIntent"
  | "lastCheckTail"
  | "rubric"
  | "deltaPack"
  | "learnerProfile";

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

const soloLapTimedOut = (node: LearnContextNode) =>
  node.lastCheck?.passed === true && isLearnCheckTimedOut(node.twinRep?.lastCheck);

function lastCheckTail(node: LearnContextNode): string | undefined {
  const check = node.lastCheck;
  if (check === undefined) return undefined;
  const verdict =
    check.outcomeStatus === "environment_blocked"
      ? "environment_blocked (setup/toolchain issue, not learner mistake)"
      : isLearnCheckTimedOut(check)
        ? "ran out of time, not graded (slow computer or code that never finishes, not a wrong answer)"
        : check.outcomeStatus === "inconclusive"
          ? "inconclusive (not graded)"
          : check.passed
            ? soloLapTimedOut(node)
              ? "passed, but the solo lap ran out of time and was not graded"
              : "passed"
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

function hasRecentWagerMismatch(node: LearnContextNode): boolean {
  const evidence = node.evidence;
  if (evidence === undefined || evidence.length === 0) return false;
  for (let index = evidence.length - 1; index >= 0; index -= 1) {
    const entry = evidence[index]!;
    if (entry.kind !== "prediction_wager") continue;
    return entry.verdict === "contradicts" || entry.correct === false;
  }
  return false;
}

function collectActiveMisconceptions(node: LearnContextNode): ReadonlyArray<string> | undefined {
  const tags: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | undefined) => {
    if (raw === undefined || tags.length >= LEARN_CONTEXT_LIMITS.activeMisconceptions) return;
    const clipped = clip(raw, LEARN_CONTEXT_LIMITS.misconceptionTag, "start");
    if (clipped.length === 0 || seen.has(clipped)) return;
    seen.add(clipped);
    tags.push(clipped);
  };
  for (const mistake of node.mistakes ?? []) {
    if (mistake.status === "resolved" || mistake.status === "dismissed") continue;
    add(mistake.summary);
  }
  if (
    node.lastCheck !== undefined &&
    !node.lastCheck.passed &&
    node.lastCheck.outcomeStatus !== "environment_blocked" &&
    node.lastCheck.outcomeStatus !== "inconclusive"
  ) {
    add(node.lastCheck.misconceptionTag);
  }
  return tags.length > 0 ? tags : undefined;
}

function buildHoldBackPolicy(
  node: LearnContextNode,
  session: LearnContextSession,
  environmentBlocked: boolean,
  wagerMismatch: boolean,
): string {
  if (environmentBlocked) {
    return "Environment or toolchain blocked the check: help fix local setup first, never treat it as a conceptual failure, and never claim formal mastery from prose explain-back.";
  }
  const directHelp = session.quickHelp === true || resolveLearnNodeRole(node) === "side";
  const soloLap = soloLapTimedOut(node);
  if (soloLap || isLearnCheckTimedOut(node.lastCheck)) {
    return `The last ${soloLap ? "solo lap check" : "check"} ran out of time and was not graded: the computer may have been slow or the code may never finish. Help find out which, and do not look for a mistake as if the answer were wrong. ${
      directHelp
        ? "Direct help is active: answer clearly"
        : `Hold back full solutions unless explicitly asked (rung ${node.hintLevel})`
    }, and never claim formal mastery from prose explain-back.`;
  }
  if (node.lastCheck?.outcomeStatus === "inconclusive") {
    return `The last check was inconclusive. Ask for clearer evidence without assuming a mistake. ${directHelp ? "Direct help is active. Answer clearly." : "Hold back full solutions unless explicitly asked."} Never claim formal mastery from prose explain-back.`;
  }
  if (directHelp) {
    return "Direct help is active for this step: answer clearly without recording a mistake, and never claim formal mastery from prose explain-back.";
  }
  if (wagerMismatch) {
    return `Learner's prediction wager contradicted the verified answer: probe their mental model first, hold back full solutions at rung ${node.hintLevel} unless explicitly asked, and never claim formal mastery from prose explain-back.`;
  }
  return `Hold back full solutions unless explicitly asked (rung ${node.hintLevel}), guide toward the failing invariant, and never claim formal mastery from prose explain-back.`;
}

/**
 * The `learn` record for a tutor turn about this node, at most {@link LEARN_CONTEXT_MAX_BYTES}
 * once serialized. The rung, kind, evidence flags, and Quick Help directives are never clipped;
 * optional text fields fill in priority order and the last ones give way first.
 */
export function buildLearnContextRecord(
  node: LearnContextNode,
  session: LearnContextSession = {},
): LearnContextRecord {
  const nodeTitle = clip(node.title, LEARN_CONTEXT_LIMITS.nodeTitle, "start") || node.slug;
  const verificationTier = node.verificationTier ?? node.assessmentCapability?.verificationTier;
  const environmentBlocked = node.lastCheck?.outcomeStatus === "environment_blocked";
  const wagerMismatch = hasRecentWagerMismatch(node);
  const activeMisconceptions = collectActiveMisconceptions(node);
  const baseRecord: LearnContextRecord = {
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
    ...(verificationTier !== undefined ? { verificationTier } : {}),
    ...(environmentBlocked ? { environmentBlocked: true } : {}),
    ...(wagerMismatch ? { wagerMismatch: true } : {}),
    ...(session.hasMaterial === true ? { hasMaterial: true } : {}),
  };
  let result: LearnContextRecord = baseRecord;
  if (activeMisconceptions !== undefined) {
    const withMisconceptions: LearnContextRecord = { ...result, activeMisconceptions };
    if (fitsLearnContextBudget(withMisconceptions)) {
      result = withMisconceptions;
    }
  }
  const candidates: ReadonlyArray<readonly [OptionalField, string | undefined, "start" | "end"]> = [
    [
      "holdBackPolicy",
      buildHoldBackPolicy(node, session, environmentBlocked, wagerMismatch),
      "start",
    ],
    ["stepIntent", currentStepIntent(node), "start"],
    ["lastCheckTail", lastCheckTail(node), "end"],
    ["rubric", observationRubric(node), "start"],
    ["deltaPack", session.deltaPack, "start"],
    ["learnerProfile", session.learnerProfile, "start"],
  ];
  for (const [field, value, keep] of candidates) {
    if (value === undefined || value.trim().length === 0) continue;
    const withText = (room: number) => {
      const clipped =
        field === "learnerProfile" ? clipLearnProfileBlock(value, room) : clip(value, room, keep);
      return clipped.length === 0 ? undefined : { ...result, [field]: clipped };
    };
    const whole =
      field === "learnerProfile"
        ? clipLearnProfileBlock(value, LEARN_CONTEXT_LIMITS.learnerProfile).length
        : Math.min(LEARN_CONTEXT_LIMITS[field], value.trim().length);
    if (whole === 0) continue;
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
      if (next === undefined) {
        low = room + 1;
      } else if (fitsLearnContextBudget(next)) {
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
