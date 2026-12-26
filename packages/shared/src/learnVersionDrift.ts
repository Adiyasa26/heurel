import type { LearnDiscoveredApp } from "@heurel/contracts/ipc";
import type { LearnStepItem, LearnTarget } from "@heurel/contracts/learn";

const versionParts = (version: string): ReadonlyArray<number> | undefined => {
  const match = /\d+(?:\.\d+)*/.exec(version);
  return match === null ? undefined : match[0].split(".").map(Number);
};

const compareParts = (left: ReadonlyArray<number>, right: ReadonlyArray<number>): number => {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
};

/**
 * Compares two app version strings by their dotted numeric parts (`4.2.1` vs `4.10`), missing
 * parts counting as zero: -1, 0 or 1, or `undefined` when either string has no number in it.
 */
export function compareLearnAppVersion(left: string, right: string): -1 | 0 | 1 | undefined {
  const leftParts = versionParts(left);
  const rightParts = versionParts(right);
  if (leftParts === undefined || rightParts === undefined) return undefined;
  return compareParts(leftParts, rightParts) as -1 | 0 | 1;
}

const startsWithParts = (version: ReadonlyArray<number>, prefix: ReadonlyArray<number>) =>
  prefix.every((part, index) => (version[index] ?? 0) === part);

/**
 * Office 2016, 2019, 2021, 2024 and Microsoft 365 all report a 16.x build, so a 16.x version may be
 * any of them and only drifts when none of those releases satisfies the range.
 */
const OFFICE_APP_IDS = new Set(["excel", "word", "powerpoint"]);
const OFFICE_16_RELEASES = ["365", "2024", "2021", "2019", "2016"] as const;

const COMPARATOR = /^(>=|<=|>|<|=|\^|~)?\s*v?(\d+(?:\.\d+)*)((?:\.[xX*])*)$/;

const matchesComparator = (version: ReadonlyArray<number>, token: string): boolean | undefined => {
  const match = COMPARATOR.exec(token);
  if (match === null) return undefined;
  const operator = match[1];
  const bound = (match[2] ?? "").split(".").map(Number);
  const order = compareParts(version, bound);
  switch (operator) {
    case ">=":
      return order >= 0;
    case "<=":
      return order <= 0 || startsWithParts(version, bound);
    case ">":
      return order > 0;
    case "<":
      return order < 0;
    case "^": {
      const major = bound[0] ?? 0;
      return order >= 0 && (version[0] ?? 0) === major;
    }
    case "~":
      return order >= 0 && startsWithParts(version, bound.slice(0, 2));
    default:
      return startsWithParts(version, bound);
  }
};

/**
 * Whether an app version satisfies a `versionRange` (`>=4.0 <4.2`, `||`, `4.x`, `^`/`~`, prefix),
 * padding missing segments with zero and matching Office 16.x builds to 2016–2024 or `365`.
 */
export function versionMatchesLearnRange(
  version: string,
  range: string,
  options?: { readonly appId?: string | undefined },
): boolean | undefined {
  const direct = matchesRange(version, range);
  if (direct === true) return true;
  const parts = versionParts(version);
  if (options?.appId !== undefined && OFFICE_APP_IDS.has(options.appId) && parts?.[0] === 16) {
    const release = OFFICE_16_RELEASES.find((name) => matchesRange(name, range) === true);
    if (release !== undefined) return true;
  }
  return direct;
}

function matchesRange(version: string, range: string): boolean | undefined {
  const parts = versionParts(version);
  if (parts === undefined) return undefined;
  let readable = false;
  for (const alternative of range.split("||")) {
    const tokens = alternative
      .trim()
      .replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1")
      .split(/[\s,]+/)
      .filter((token) => token.length > 0);
    if (tokens.length === 0) continue;
    const results = tokens.map((token) => matchesComparator(parts, token));
    if (results.some((result) => result === undefined)) continue;
    readable = true;
    if (results.every((result) => result === true)) return true;
  }
  return readable ? false : undefined;
}

const clipText = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/**
 * A one-line tutor note when the app the learner runs falls outside the versions the active step
 * (or else the course target) was written for; `undefined` when they match, either version is
 * unknown, or the discovered app is not the course's app.
 */
export function buildLearnVersionDeltaPack(input: {
  readonly target: Pick<LearnTarget, "appId" | "displayName" | "versionRange"> | undefined;
  readonly discoveredApp: Pick<LearnDiscoveredApp, "appId" | "displayName" | "version"> | undefined;
  readonly activeStep?: Pick<LearnStepItem, "versionRange"> | undefined;
}): string | undefined {
  const { target, discoveredApp, activeStep } = input;
  const range = activeStep?.versionRange ?? target?.versionRange;
  const version = discoveredApp?.version?.trim();
  if (range === undefined || version === undefined || version.length === 0) return undefined;
  if (target?.appId === undefined || discoveredApp?.appId !== target.appId) return undefined;
  if (versionMatchesLearnRange(version, range, { appId: target.appId }) !== false) return undefined;
  const name = clipText(target.displayName ?? discoveredApp.displayName, 80);
  return (
    `Version drift: course targets ${name} ${clipText(range, 120)}; learner runs ` +
    `${clipText(version, 60)}. Translate moved/renamed controls directly and suggest ` +
    "learn_propose_patch when step paths changed."
  );
}
