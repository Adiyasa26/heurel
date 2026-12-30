import { EDITORS } from "@heurel/contracts/editor";
import {
  learnTargetAppNamesMatch,
  type DesktopLearnNotchTab,
  type DesktopLearnTargetLock,
  type DesktopLearnTargetLockInput,
  type DesktopLearnTargetWindow,
} from "@heurel/contracts/ipc";
import type {
  LearnCheckCriterion,
  LearnCheckResult,
  LearnCourseCompletion,
  LearnEvidenceEntry,
  LearnHintStep,
  LearnNodeDocument,
  LearnStepItem,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { isLearnAppBrowserTab } from "@heurel/shared/learnApps";
import {
  isLearnCheckTimedOut,
  learnContinueSlug,
  resolveLearnNodeHandsOn,
  resolveLearnNodeKind,
} from "@heurel/shared/learnTree";

import { isMacPlatform, isWindowsPlatform } from "~/lib/utils";

/** The lock a picked open window attaches the session to. */
export function learnTargetLockInputFromWindow(
  window: DesktopLearnTargetWindow,
): DesktopLearnTargetLockInput {
  return {
    windowId: window.id,
    appName: window.appName,
    windowTitleContains: window.title,
    ...(window.processId === undefined ? {} : { processId: window.processId }),
    ...(window.iconDataUrl ? { iconDataUrl: window.iconDataUrl } : {}),
  };
}

/**
 * The lock Start Hands-On sends for a node practiced in `app`. A window already pinned for that
 * app (by "Coach me on what's open" or an earlier start) is kept, so the session never re-matches
 * by app name onto a sibling window; otherwise the lock names only the app.
 */
export function resolveHandsOnTargetLockInput(
  app: string | null,
  current: DesktopLearnTargetLock | null,
): DesktopLearnTargetLockInput | null {
  if (app === null) return null;
  if (
    current?.windowId === undefined ||
    !(
      learnTargetAppNamesMatch(current.appName, app) ||
      (current.lastSeenTitle !== undefined &&
        isLearnAppBrowserTab(app, { appName: current.appName, title: current.lastSeenTitle }))
    )
  ) {
    return { appName: app };
  }
  return {
    appName: current.appName,
    windowId: current.windowId,
    ...(current.windowTitleContains === undefined
      ? {}
      : { windowTitleContains: current.windowTitleContains }),
    ...(current.processId === undefined ? {} : { processId: current.processId }),
    ...(current.iconDataUrl === undefined ? {} : { iconDataUrl: current.iconDataUrl }),
  };
}

export function latestRecheckFailed(
  node: Pick<LearnNodeDocument, "lastCheck" | "lastRecheckFailure">,
): boolean {
  const failure = node.lastRecheckFailure;
  return failure !== undefined && (!node.lastCheck || failure.ranAt >= node.lastCheck.ranAt);
}

export function latestMainCheck(node: Pick<LearnNodeDocument, "lastCheck" | "lastRecheckFailure">) {
  return latestRecheckFailed(node) ? node.lastRecheckFailure : node.lastCheck;
}

export function latestLearnCheck(
  node: Pick<LearnNodeDocument, "lastCheck" | "lastRecheckFailure" | "twinRep">,
) {
  const main = latestMainCheck(node);
  const twin = node.twinRep?.lastCheck;
  return twin && (!main || twin.ranAt >= main.ranAt) ? twin : main;
}

export function learnEvidenceQuizAttemptAt(
  node: Pick<
    LearnNodeDocument,
    "slug" | "kind" | "role" | "handsOn" | "quiz" | "quizAttempts" | "evidence"
  >,
  entry: LearnEvidenceEntry,
): string | undefined {
  if (
    !node.quiz?.questions.length ||
    resolveLearnNodeKind(node) === "article" ||
    entry.kind !== "check_result" ||
    entry.nodeSlug !== node.slug
  ) {
    return undefined;
  }

  // A recorded quiz writes the same server timestamp to its evidence and attempt.
  const attempts = node.quizAttempts?.filter((attempt) => attempt.ranAt === entry.observedAt);
  if (attempts?.length !== 1) return undefined;
  const checks = node.evidence?.filter(
    (other) =>
      other.kind === "check_result" &&
      other.nodeSlug === node.slug &&
      other.observedAt === entry.observedAt,
  );
  return checks?.length === 1 ? entry.observedAt : undefined;
}

export type LearnUngradedCheck = "environment_blocked" | "inconclusive" | "timeout";

function ungradedStatus(check: LearnCheckResult | undefined): LearnUngradedCheck | undefined {
  if (isLearnCheckTimedOut(check)) return "timeout";
  const status = check?.outcomeStatus;
  return status === "environment_blocked" || status === "inconclusive" ? status : undefined;
}

export const ungradedCheck = (
  node: Pick<LearnNodeDocument, "lastCheck" | "lastRecheckFailure" | "twinRep">,
) => ungradedStatus(latestLearnCheck(node));

export type LearnNotchRestingState =
  | LearnUngradedCheck
  | "idle"
  | "target-locked"
  | "target-lost"
  | "checking"
  | "passing"
  | "failing"
  | "focus-running"
  | "twin-rep-cue";

/** The one thing the resting pill says; a check in flight or a lost window outranks the rest. */
export function deriveLearnNotchRestingState(input: {
  readonly node: Pick<LearnNodeDocument, "lastCheck" | "lastRecheckFailure" | "twinRep"> | null;
  readonly targetLock: Pick<DesktopLearnTargetLock, "connected"> | null;
  readonly checking: boolean;
  readonly focusRunning: boolean;
}): LearnNotchRestingState {
  const { node, targetLock, checking, focusRunning } = input;
  if (checking) return "checking";
  if (targetLock !== null && !targetLock.connected) return "target-lost";
  const status = node && ungradedCheck(node);
  if (status) return status;
  const main = node && latestMainCheck(node);
  if (
    main?.passed === false ||
    (node?.twinRep?.status === "pending" && node.twinRep.lastCheck?.passed === false)
  ) {
    return "failing";
  }
  if (main?.passed === true) return "passing";
  if (node?.twinRep?.status === "pending") return "twin-rep-cue";
  if (focusRunning) return "focus-running";
  if (targetLock?.connected) return "target-locked";
  return "idle";
}

type NextLearnModuleNode = Pick<LearnTreeNodeSummary, "slug" | "status"> &
  Partial<
    Pick<
      LearnTreeNodeSummary,
      "parentSlug" | "prerequisites" | "role" | "isOverlaySplit" | "tier" | "hasCheck" | "readAt"
    >
  >;

/**
 * The module to go on to after a pass: uses DAG route/spine ordering when a route goal,
 * recommended goal, or DAG structure is present; otherwise wraps to the next open, unowned
 * module after `currentSlug` in course order.
 */
export function nextLearnModuleSlug(
  nodes: ReadonlyArray<NextLearnModuleNode>,
  currentSlug: string | null,
  options?: {
    readonly routeGoal?: string | null | undefined;
    readonly recommendedGoal?: string | null | undefined;
    /** The saved route being followed; it goes on after an early final project. */
    readonly routeSlugs?: ReadonlyArray<string> | undefined;
    readonly courseCompletion?: LearnCourseCompletion | undefined;
  },
): string | null {
  const { routeSlugs } = options ?? {};
  if (routeSlugs?.some((slug) => nodes.some((node) => node.slug === slug))) {
    return learnContinueSlug({ nodes }, { routeSlugs, from: currentSlug });
  }
  const hasRouteOrGoal = Boolean(options?.routeGoal || options?.recommendedGoal);
  const hasDagStructure = nodes.some(
    (node) =>
      (node.prerequisites !== undefined && node.prerequisites.length > 0) ||
      node.parentSlug !== undefined ||
      node.role !== undefined ||
      node.isOverlaySplit === true,
  );
  if (hasRouteOrGoal || hasDagStructure || options?.courseCompletion !== undefined) {
    return learnContinueSlug(
      {
        nodes,
        recommendedGoal: options?.recommendedGoal,
        courseCompletion: options?.courseCompletion,
      },
      { routeGoal: options?.routeGoal, from: currentSlug },
    );
  }
  const index = nodes.findIndex((node) => node.slug === currentSlug);
  const ordered = index === -1 ? nodes : [...nodes.slice(index + 1), ...nodes.slice(0, index)];
  return ordered.find((node) => node.status !== "locked" && node.status !== "owned")?.slug ?? null;
}

/** A workspace-relative path, such as an exercise file, joined onto the workspace's own separator. */
export function joinLearnWorkspacePath(root: string, relative: string): string {
  const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${separator}${relative.replaceAll("/", separator)}`;
}

export interface LearnCheckTally {
  readonly passed: number;
  readonly total: number;
}

const MAX_PARSED_CHECK_LINES = 12;
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
// Test-runner result lines: Jest/Vitest `PASS`/`FAIL`/`✓`/`×`, TAP `ok`/`not ok`.
const CHECK_RESULT_LINE =
  /^\s*(?:(PASS(?:ED)?\b|✓|✔|√|ok\b)|(FAIL(?:ED)?\b|×|✗|✘|not ok\b))[\s:\-–]*(.*)$/u;

/** Pass/fail lines a shell check printed, for checks whose verifier reports no criteria. */
export function parseLearnCheckOutputCriteria(output: string): ReadonlyArray<LearnCheckCriterion> {
  const criteria: LearnCheckCriterion[] = [];
  const seen = new Set<string>();
  for (const rawLine of output.replace(ANSI_ESCAPE, "").split("\n")) {
    const match = CHECK_RESULT_LINE.exec(rawLine);
    if (!match) continue;
    const label = (match[3]?.trim() || rawLine.trim()).slice(0, 200);
    if (seen.has(label)) continue;
    seen.add(label);
    criteria.push({ label, passed: match[1] !== undefined });
    if (criteria.length === MAX_PARSED_CHECK_LINES) break;
  }
  return criteria;
}

/**
 * The verifier's criteria, else pass/fail lines parsed from the check's output. A run that ran out
 * of time has none: its lines are partial.
 */
export function learnCheckCriteria(
  node: Pick<
    LearnNodeDocument,
    "lastCheck" | "lastCheckCriteria" | "lastRecheckFailure" | "lastRecheckFailureCriteria"
  >,
): ReadonlyArray<LearnCheckCriterion> {
  const activeCheck = latestMainCheck(node);
  const reported = latestRecheckFailed(node)
    ? (node.lastRecheckFailureCriteria ?? [])
    : (node.lastCheckCriteria ?? []);
  if (isLearnCheckTimedOut(activeCheck)) return [];
  if (reported.length > 0 || !activeCheck) return reported;
  return parseLearnCheckOutputCriteria(activeCheck.output);
}

export type LearnTwinRepCheckState = "pending" | "passed" | "failed";

/** Rep 2 as one entry of the check list, so a passing Rep 1 never reads as a finished step. */
export interface LearnTwinRepCheck {
  readonly state: LearnTwinRepCheckState;
  readonly prompt: string;
  /** Pass/fail lines Rep 2's own check printed; empty when it printed none or has not run. */
  readonly criteria: ReadonlyArray<LearnCheckCriterion>;
  readonly lastCheck: LearnCheckResult | undefined;
}

/** Rep 1 passed with help and the learner has not yet pressed Start Twin Rep. */
export function isLearnTwinRepReady(node: Pick<LearnNodeDocument, "twinRep"> | null): boolean {
  const twinRep = node?.twinRep;
  return (
    twinRep?.status === "pending" &&
    twinRep.assistedPassAt !== undefined &&
    twinRep.startedAt === undefined
  );
}

export function learnTwinRepCheckCriteria(
  node: Pick<LearnNodeDocument, "twinRep">,
): LearnTwinRepCheck | null {
  const { twinRep } = node;
  if (twinRep === undefined) return null;
  const { lastCheck } = twinRep;
  const timedOut = isLearnCheckTimedOut(lastCheck);
  return {
    // A passing Rep 1 also writes a passing lastCheck while Rep 2 is still pending.
    state:
      twinRep.status === "passed"
        ? "passed"
        : lastCheck?.passed === false && !timedOut
          ? "failed"
          : "pending",
    prompt: twinRep.prompt,
    criteria: lastCheck && !timedOut ? parseLearnCheckOutputCriteria(lastCheck.output) : [],
    lastCheck,
  };
}

const tallyCriteria = (criteria: ReadonlyArray<LearnCheckCriterion>): LearnCheckTally => ({
  passed: criteria.filter((criterion) => criterion.passed).length,
  total: criteria.length,
});

/**
 * Criteria when the check reported or printed them, else the check itself counts as one; Rep 2
 * adds its own lines, or counts as one until it prints some.
 */
export function tallyLearnCheck(
  node: Pick<
    LearnNodeDocument,
    | "lastCheck"
    | "lastCheckCriteria"
    | "lastRecheckFailure"
    | "lastRecheckFailureCriteria"
    | "twinRep"
  >,
): LearnCheckTally | null {
  const main = latestMainCheck(node);
  if (!main || ungradedCheck(node)) return null;
  const criteria = learnCheckCriteria(node);
  const own =
    criteria.length > 0 ? tallyCriteria(criteria) : { passed: main.passed ? 1 : 0, total: 1 };
  const twin = learnTwinRepCheckCriteria(node);
  if (twin === null) return own;
  const rep2 =
    twin.criteria.length > 0
      ? tallyCriteria(twin.criteria)
      : { passed: twin.state === "passed" ? 1 : 0, total: 1 };
  return { passed: own.passed + rep2.passed, total: own.total + rep2.total };
}

/** The step's check and, while one is issued, its Twin-Rep both pass. */
export function isLearnCheckPassing(
  node: Pick<LearnNodeDocument, "lastCheck" | "lastRecheckFailure" | "twinRep">,
): boolean {
  const main = latestMainCheck(node);
  return (
    !ungradedCheck(node) &&
    (main?.outcomeStatus ? main.outcomeStatus === "passed" : main?.passed === true) &&
    (learnTwinRepCheckCriteria(node)?.state ?? "passed") === "passed"
  );
}

type LearnCheckNode = Pick<
  LearnNodeDocument,
  | "verifierKind"
  | "visualCheck"
  | "twinRep"
  | "assessmentCapability"
  | "hasCheck"
  | "checkSpec"
  | "fileCheck"
  | "status"
  | "kind"
  | "quiz"
>;

/** Whether the server grades the step itself: a command to run, or a saved file to read. */
export function hasLearnServerCheck(
  node: Pick<LearnNodeDocument, "assessmentCapability" | "checkSpec" | "fileCheck">,
) {
  if (node.assessmentCapability)
    return node.assessmentCapability.hasExecutableCheck || node.assessmentCapability.hasFileCheck;
  return node.checkSpec !== undefined || node.fileCheck !== undefined;
}

/** A step graded by reading a saved Office file, so an uploaded copy can check it too. */
export function hasLearnFileCheck(
  node: Pick<LearnNodeDocument, "assessmentCapability" | "checkSpec" | "fileCheck">,
) {
  if (node.assessmentCapability)
    return node.assessmentCapability.hasFileCheck && node.checkSpec === undefined;
  return node.checkSpec === undefined && node.fileCheck !== undefined;
}

/** Whether the active check has deterministic UIA/AX predicates to try before asking the tutor. */
export function hasLearnVisualPredicates(
  node: Pick<LearnNodeDocument, "visualCheck" | "twinRep">,
): boolean {
  const twinPredicates =
    node.twinRep?.status === "pending" && node.twinRep.startedAt !== undefined
      ? node.twinRep.visualCheck?.predicates
      : undefined;
  const predicates = twinPredicates ?? node.visualCheck?.predicates;
  return predicates !== undefined && predicates.length > 0;
}

/** Whether Check has work to do: a command to run, or a snap for the tutor to grade. */
export function canCheckLearnNode(node: LearnCheckNode): boolean {
  // A quiz grades itself in the lesson, so Check has nothing to add.
  return (
    (node.hasCheck || hasLearnServerCheck(node)) &&
    node.status !== "locked" &&
    node.kind !== "quiz" &&
    node.quiz === undefined
  );
}

/** A step the server cannot check: Check hands the tutor a snap to grade against the rubric. */
export function isLearnObservationCheck(node: LearnCheckNode): boolean {
  // The server counts UIA predicates as executable too, but they still need a captured window.
  return (
    canCheckLearnNode(node) &&
    (!hasLearnServerCheck(node) ||
      (node.assessmentCapability?.hasVisualCheck === true &&
        hasLearnVisualPredicates(node) &&
        !node.assessmentCapability.hasFileCheck &&
        !node.checkSpec &&
        (node.assessmentCapability.needsWindowCheck === true ||
          node.verifierKind === "visual-uia")))
  );
}

// Files whose work happens in a native app rather than an editor: spreadsheets, 3D and design
// files, office documents, and media projects.
const NATIVE_APP_EXTENSIONS = new Set([
  "xlsx",
  "xlsm",
  "xls",
  "ods",
  "csv",
  "numbers",
  "blend",
  "fbx",
  "glb",
  "gltf",
  "stl",
  "psd",
  "fig",
  "sketch",
  "xd",
  "ai",
  "kra",
  "xcf",
  "afdesign",
  "docx",
  "doc",
  "odt",
  "pages",
  "pptx",
  "ppt",
  "odp",
  "key",
  "pdf",
  "aup3",
  "als",
  "flp",
  "kdenlive",
]);

/**
 * Exercises worked in a native app open with the OS default handler instead of an editor; the
 * extension decides, since the default handler for a script may run it.
 */
export function isLearnNativeAppExercise(node: Pick<LearnNodeDocument, "exercisePath">): boolean {
  const name = node.exercisePath?.split(/[\\/]/).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && NATIVE_APP_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** A Figma exercise is an .svg the learner exports from Figma, so it has no file to open yet. */
export function isFigmaSvgExportExercise(targetApp: string | undefined, exercisePath: string) {
  return /\bfigma\b/i.test(targetApp ?? "") && /\.svg$/i.test(exercisePath);
}

const EDITOR_NAMES = new Set(EDITORS.flatMap((editor) => [editor.id, editor.label.toLowerCase()]));

/** The course's target app when it names one other than a code editor, for "Open in <app>". */
export function learnNativeAppName(targetApp: string | undefined): string | null {
  const name = targetApp?.trim();
  if (!name || EDITOR_NAMES.has(name.toLowerCase())) return null;
  return name;
}

export interface LearnStepProgress {
  /** 1-based; one past the last step once every step is done. */
  readonly current: number;
  readonly total: number;
  readonly done: number;
}

export interface LearnStepCue {
  readonly headline: string;
  /** Null when it would only repeat the headline, as for a node without steps. */
  readonly expected: string | null;
}

export function learnStepCue(
  node: Pick<LearnNodeDocument, "steps"> & {
    readonly zoomContent: Pick<LearnNodeDocument["zoomContent"], "cue">;
  },
): LearnStepCue {
  const { cue } = node.zoomContent;
  const headline = node.steps?.[learnStepProgress(node).current - 1]?.title ?? cue;
  return { headline, expected: cue && cue !== headline ? cue : null };
}

export function learnStepProgress(node: Pick<LearnNodeDocument, "steps">): LearnStepProgress {
  const steps = node.steps ?? [];
  const done = steps.filter((step) => step.done).length;
  const firstOpen = steps.findIndex((step) => !step.done);
  return {
    current: firstOpen === -1 ? steps.length : firstOpen + 1,
    total: steps.length,
    done,
  };
}

export type LearnHintRungKind = LearnHintStep["kind"];
export type LearnHintRungState = "revealed" | "current" | "next" | "locked";

export interface LearnHintRung {
  readonly level: 1 | 2 | 3 | 4;
  readonly kind: LearnHintRungKind;
  readonly state: LearnHintRungState;
  readonly text: string | null;
  /** Fragment and reveal cost the node's clean pass. */
  readonly marksAssisted: boolean;
}

const RUNG_KINDS: ReadonlyArray<{ level: 1 | 2 | 3 | 4; kind: LearnHintRungKind }> = [
  { level: 1, kind: "nudge" },
  { level: 2, kind: "concept" },
  { level: 3, kind: "fragment" },
  { level: 4, kind: "reveal" },
];

export function buildLearnHintRungs(
  node: Pick<LearnNodeDocument, "hintLevel" | "hints">,
): ReadonlyArray<LearnHintRung> {
  return RUNG_KINDS.map(({ level, kind }) => {
    const revealed = node.hints.find((hint) => hint.level === level);
    const state: LearnHintRungState =
      level < node.hintLevel
        ? "revealed"
        : level === node.hintLevel
          ? "current"
          : level === node.hintLevel + 1
            ? "next"
            : "locked";
    return {
      level,
      kind,
      state,
      text: revealed?.text ?? null,
      marksAssisted: revealed?.marksAssisted ?? level >= 3,
    };
  });
}

export type LearnTwinRepStage = "rep-1" | "rep-2" | "owned";

/** Rep 1 is the assisted attempt; a pending Twin-Rep is Rep 2; owned ends the gate. */
export function learnTwinRepStage(
  node: Pick<LearnNodeDocument, "status" | "twinRep">,
): LearnTwinRepStage {
  if (node.status === "owned") return "owned";
  if (node.twinRep?.status === "pending") return "rep-2";
  return "rep-1";
}

const NOTCH_TABS: ReadonlyArray<DesktopLearnNotchTab> = ["step", "check", "hints", "focus"];

/** Wheel over the notch header steps through tabs without wrapping. */
export function nextLearnNotchTab(
  current: DesktopLearnNotchTab,
  deltaY: number,
): DesktopLearnNotchTab {
  if (deltaY === 0) return current;
  const index = NOTCH_TABS.indexOf(current);
  const next = Math.min(NOTCH_TABS.length - 1, Math.max(0, index + (deltaY > 0 ? 1 : -1)));
  return NOTCH_TABS[next] ?? current;
}

/**
 * Whether a module is practised hands-on in its target app. The server resolves this onto the
 * document and summary; the fallback covers a payload from an older server.
 */
export function isLearnNodeHandsOnEligible(
  tree: Pick<LearnTreeSnapshot, "handsOn"> | null,
  selected: Pick<LearnTreeNodeSummary, "handsOn" | "kind" | "verifierKind"> | null,
  doc: Pick<
    LearnNodeDocument,
    "handsOn" | "kind" | "verifierKind" | "exercisePath" | "checkSpec" | "assessmentCapability"
  > | null,
): boolean {
  if (selected === null && doc === null) return false;
  return (
    doc?.handsOn ??
    selected?.handsOn ??
    resolveLearnNodeHandsOn({
      courseHandsOn: tree?.handsOn,
      kind: doc?.kind ?? selected?.kind,
      hasExercise: doc?.exercisePath !== undefined,
      hasCommandCheck:
        doc?.assessmentCapability?.hasExecutableCheck ?? doc?.checkSpec !== undefined,
      verifierKind: doc?.verifierKind ?? selected?.verifierKind,
    })
  );
}

/** The step the learner is on now, if the node has steps. */
export function learnActiveStep(node: Pick<LearnNodeDocument, "steps">): LearnStepItem | null {
  return node.steps?.[learnStepProgress(node).current - 1] ?? null;
}

/**
 * The step the learner is working on in the panel: the one they opened, else the first that is
 * neither done nor ticked for now, so ticking step 1 moves help on to step 2 before any check.
 */
export function learnStepInPlay(
  node: Pick<LearnNodeDocument, "steps">,
  scratch: {
    readonly focusedStepId: string | null;
    readonly checkedStepIds: ReadonlyArray<string>;
  },
): LearnStepItem | null {
  const steps = node.steps ?? [];
  return (
    steps.find((step) => step.id === scratch.focusedStepId) ??
    steps.find((step) => !step.done && !scratch.checkedStepIds.includes(step.id)) ??
    learnActiveStep(node)
  );
}

/** A step's keyboard shortcut for this platform, else its platform-neutral one. */
export function learnStepShortcut(step: Pick<LearnStepItem, "shortcuts">, platform: string) {
  const shortcuts = step.shortcuts;
  if (shortcuts === undefined) return null;
  const own = isMacPlatform(platform)
    ? shortcuts.mac
    : isWindowsPlatform(platform)
      ? shortcuts.win
      : shortcuts.linux;
  return own ?? shortcuts.default ?? null;
}
