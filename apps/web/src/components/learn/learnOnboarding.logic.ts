import type {
  DesktopLearnTargetLockInput,
  LearnDiscoveredApp,
  ServerProvider,
  ServerSettings,
} from "@t3tools/contracts";
import type { LearnLearnerClass, LearnTargetSurface } from "@t3tools/contracts/learn";
import { getLearnAppFingerprint, type LearnAppStarterId } from "@t3tools/shared/learnApps";

import { welcomeAgentState } from "~/onboarding/welcomePage.logic";

import type { LearnWidgetCheck } from "./learnWidgetResult";

import { inferLearnerLevel } from "@t3tools/shared/learnBlueprints";
export function learnIntake(goal: string, priorBackground: string, weeklyHours: number) {
  const intake = { goal: goal.trim(), priorBackground: priorBackground.trim(), weeklyHours };
  return { ...intake, inferredLevel: inferLearnerLevel(intake) };
}

/** What the dialog will generate once the learner has played (or skipped) a starter. */
export interface LearnStarterPlan {
  readonly topic: string;
  readonly outcome: string;
  readonly starterId?: LearnAppStarterId | undefined;
  readonly surface?: LearnTargetSurface | undefined;
  readonly appId?: string | undefined;
  readonly version?: string | undefined;
  /** An open window to lock Hands-On onto, kept on this device. */
  readonly targetLock?: DesktopLearnTargetLockInput | undefined;
}

function targetLockForDiscoveredApp(
  app: LearnDiscoveredApp,
): DesktopLearnTargetLockInput | undefined {
  if (app.windowId === undefined) return undefined;
  return {
    windowId: app.windowId,
    appName: app.appName ?? app.displayName,
    ...(app.windowTitle === undefined ? {} : { windowTitleContains: app.windowTitle }),
    ...(app.processId === undefined ? {} : { processId: app.processId }),
    ...(app.iconDataUrl === undefined ? {} : { iconDataUrl: app.iconDataUrl }),
  };
}

/** Only the app id and version leave the device; the window title stays in the local lock. */
export function planFromDiscoveredApp(
  app: LearnDiscoveredApp,
  options: { readonly lockWindow: boolean },
): LearnStarterPlan {
  const starterId = getLearnAppFingerprint(app.appId)?.starterId;
  const targetLock = options.lockWindow ? targetLockForDiscoveredApp(app) : undefined;
  return {
    topic: app.displayName,
    outcome: `Get productive in ${app.displayName}`,
    surface: app.surface,
    appId: app.appId,
    ...(app.version === undefined ? {} : { version: app.version }),
    ...(starterId === undefined ? {} : { starterId }),
    ...(targetLock === undefined ? {} : { targetLock }),
  };
}

/** Open apps first, then installed ones, each by name. */
export function sortDiscoveredLearnApps(
  apps: ReadonlyArray<LearnDiscoveredApp>,
): ReadonlyArray<LearnDiscoveredApp> {
  return apps.toSorted(
    (a, b) => Number(b.open) - Number(a.open) || a.displayName.localeCompare(b.displayName),
  );
}

export type LearnDiscoveryResult =
  | { readonly kind: "found"; readonly apps: ReadonlyArray<LearnDiscoveredApp> }
  | { readonly kind: "failed" };

/** Runs one discovery scan; kept out of the component so it stays compilable. */
export async function runLearnAppDiscovery(
  discover: () => Promise<ReadonlyArray<LearnDiscoveredApp>>,
): Promise<LearnDiscoveryResult> {
  try {
    return { kind: "found", apps: sortDiscoveredLearnApps(await discover()) };
  } catch {
    return { kind: "failed" };
  }
}

const normalizeAppName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Whether a course's free-text `targetApp` names the discovered app. */
export function courseTargetsDiscoveredApp(
  targetApp: string | undefined,
  app: Pick<LearnDiscoveredApp, "appId" | "displayName">,
): boolean {
  if (targetApp === undefined) return false;
  const target = normalizeAppName(targetApp);
  if (target.length === 0) return false;
  const fingerprint = getLearnAppFingerprint(app.appId);
  const names = [app.appId, app.displayName, ...(fingerprint?.aliases ?? [])]
    .map(normalizeAppName)
    .filter((name) => name.length > 0);
  return names.some((name) => target === name || target.includes(name));
}

/**
 * Starters post "Solved it", "First try" and "No hint needed": all three is a practitioner, a solve
 * with one of the others a switcher, and anything less an explorer.
 */
export function deriveLearnerClass(
  check: Pick<LearnWidgetCheck, "passed" | "criteria">,
): LearnLearnerClass {
  if (!check.passed) return "explorer";
  const criteria = check.criteria ?? [];
  const passed = criteria.filter((criterion) => criterion.passed).length;
  if (criteria.length > 0 && passed === criteria.length) return "practitioner";
  return passed >= 2 ? "switcher" : "explorer";
}

export type LearnProviderStatus = "ready" | "checking" | "missing";

/** Whether any agent on the environment can run a course turn right now. */
export function learnProviderStatus(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: ServerSettings | null | undefined,
): LearnProviderStatus {
  if (providers == null) return "checking";
  let checking = false;
  for (const provider of providers) {
    const state = welcomeAgentState(provider, settings);
    if (state === "ready") return "ready";
    if (state === "checking") checking = true;
  }
  return checking ? "checking" : "missing";
}
