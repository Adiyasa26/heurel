import type { LearnLearnerProfile } from "@heurel/contracts/learn";

/** Cap for wizard, intake, and course generation prompts. */
export const LEARN_PROFILE_GENERATION_MAX_CHARS = 1_500;
/** Cap for per-turn lesson tutor context records. */
export const LEARN_PROFILE_CONTEXT_MAX_CHARS = 600;

const OPEN_TAG = "<learner_profile>";
const CLOSE_TAG = "</learner_profile>";
const WRAPPER_OVERHEAD = OPEN_TAG.length + CLOSE_TAG.length + 2; // two newlines

const PROMPT_TAG_PATTERN =
  /<(\/?(?:learner_profile|learner_goal|learner_background|attached_references|conversation|intent|proposed_activity|learner_answers|learner_topic|already_answered|heurel_context|context|heurel-author)\b)/gi;

const escapeProfileTags = (value: string) => value.replace(PROMPT_TAG_PATTERN, "&lt;$1");

const normalizeField = (value: string) =>
  escapeProfileTags(
    value
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );

function clipLine(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  if (maxChars <= 1) return "";
  return `${value.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Formats a saved learner profile as a clearly delimited `<learner_profile>` untrusted-data block
 * capped to `maxChars`. Returns `undefined` when sharing is off or all three fields are blank.
 */
export function formatLearnProfileForPrompt(
  profile: Pick<LearnLearnerProfile, "background" | "learningStyle" | "goals" | "includeInAi">,
  maxChars: number,
): string | undefined {
  if (!profile.includeInAi) return undefined;
  const innerBudget = maxChars - WRAPPER_OVERHEAD;
  if (innerBudget <= 1) return undefined;

  const rawEntries: ReadonlyArray<readonly [string, string]> = [
    ["Background: ", normalizeField(profile.background)],
    ["Learning style: ", normalizeField(profile.learningStyle)],
    ["Goals: ", normalizeField(profile.goals)],
  ];
  const entries = rawEntries.filter(([, text]) => text.length > 0);
  if (entries.length === 0) return undefined;

  const fullLines = entries.map(([prefix, text]) => `${prefix}${text}`);
  const fullBody = fullLines.join("\n");
  if (fullBody.length <= innerBudget) {
    return `${OPEN_TAG}\n${fullBody}\n${CLOSE_TAG}`;
  }

  // Water-filling allocation so one long field never crowds out shorter fields.
  const separatorOverhead = entries.length - 1;
  const available = innerBudget - separatorOverhead;
  if (available <= 0) return undefined;

  const lengths = fullLines.map((line) => line.length);
  const budgets = new Array<number>(fullLines.length).fill(0);
  const remaining = new Set(fullLines.map((_, index) => index));
  let pool = available;

  while (remaining.size > 0 && pool > 0) {
    const share = Math.floor(pool / remaining.size);
    if (share === 0) {
      for (const index of remaining) {
        if (pool === 0) break;
        budgets[index] = (budgets[index] ?? 0) + 1;
        pool -= 1;
      }
      break;
    }
    let settledAny = false;
    for (const index of remaining) {
      const needed = lengths[index]! - budgets[index]!;
      if (needed <= share) {
        budgets[index] = lengths[index]!;
        pool -= needed;
        remaining.delete(index);
        settledAny = true;
      }
    }
    if (!settledAny) {
      let extra = pool - share * remaining.size;
      for (const index of remaining) {
        const bonus = extra > 0 ? 1 : 0;
        if (bonus > 0) extra -= 1;
        budgets[index] = (budgets[index] ?? 0) + share + bonus;
      }
      pool = 0;
      break;
    }
  }

  const clippedLines: string[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const budget = budgets[index] ?? 0;
    const [prefix, text] = entries[index]!;
    if (budget <= prefix.length + 1) continue;
    const clipped = clipLine(text, budget - prefix.length);
    if (clipped.length > 0) clippedLines.push(`${prefix}${clipped}`);
  }
  if (clippedLines.length === 0) return undefined;
  return `${OPEN_TAG}\n${clippedLines.join("\n")}\n${CLOSE_TAG}`;
}

/**
 * Clips a `<learner_profile>` block (or raw profile text) to `maxChars` while preserving the
 * `<learner_profile>` boundary and escaping inner prompt tags. Returns `""` when `maxChars` leaves
 * no room for wrapped content.
 */
export function clipLearnProfileBlock(value: string, maxChars: number): string {
  return normalizeLearnProfileBlock(value, maxChars) ?? "";
}

/**
 * Wraps raw or already-tagged learner profile text in `<learner_profile>...</learner_profile>`,
 * escaping inner tags and capping the whole block to `maxChars`. Returns `undefined` when blank.
 */
export function normalizeLearnProfileBlock(
  value: string | undefined,
  maxChars: number,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const inner =
    trimmed.startsWith(OPEN_TAG) && trimmed.endsWith(CLOSE_TAG)
      ? trimmed.slice(OPEN_TAG.length, trimmed.length - CLOSE_TAG.length).trim()
      : trimmed;
  if (inner.length === 0) return undefined;
  const safeInner = escapeProfileTags(inner);
  const innerRoom = maxChars - WRAPPER_OVERHEAD;
  if (innerRoom <= 1) return undefined;
  const clipped = clipLine(safeInner, innerRoom);
  return clipped.length === 0 ? undefined : `${OPEN_TAG}\n${clipped}\n${CLOSE_TAG}`;
}
