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

/** The four questions a beginner can answer before they know which software they need. */
export type LearnOutcomeLens = "earn" | "career" | "make" | "understand";

export const LEARN_OUTCOME_LENSES: ReadonlyArray<LearnOutcomeLens> = [
  "earn",
  "career",
  "make",
  "understand",
];

export type LearnOutcomeChipId =
  | "freelance-bookkeeping"
  | "client-websites"
  | "sql-reporting"
  | "financial-models"
  | "3d-models"
  | "app-screens"
  | "rates-of-change"
  | "3d-space";

/** A static outcome chip: zero model calls until the learner has played its starter. */
export interface LearnOutcomeChip {
  readonly id: LearnOutcomeChipId;
  readonly lens: LearnOutcomeLens;
  readonly starterId: LearnAppStarterId;
  readonly surface: LearnTargetSurface;
  readonly appId?: string | undefined;
  /** Sent to the course agent as written, like a topic the learner typed. */
  readonly topic: string;
}

export const LEARN_OUTCOME_CHIPS: ReadonlyArray<LearnOutcomeChip> = [
  {
    id: "freelance-bookkeeping",
    lens: "earn",
    starterId: "budget-grid",
    surface: "desktop-app",
    appId: "excel",
    topic: "Bookkeeping and budgets in spreadsheets for freelance clients",
  },
  {
    id: "client-websites",
    lens: "earn",
    starterId: "layout-grid",
    surface: "code",
    topic: "Building responsive landing pages for clients with HTML and CSS",
  },
  {
    id: "sql-reporting",
    lens: "career",
    starterId: "sql-basics",
    surface: "code",
    topic: "Answering business questions with SQL",
  },
  {
    id: "financial-models",
    lens: "career",
    starterId: "budget-grid",
    surface: "desktop-app",
    appId: "excel",
    topic: "Spreadsheet financial modeling and formulas",
  },
  {
    id: "3d-models",
    lens: "make",
    starterId: "transform-3d",
    surface: "desktop-app",
    appId: "blender",
    topic: "Modeling 3D objects in Blender",
  },
  {
    id: "app-screens",
    lens: "make",
    starterId: "layout-grid",
    surface: "desktop-app",
    appId: "figma",
    topic: "Designing app screens with layout grids in Figma",
  },
  {
    id: "rates-of-change",
    lens: "understand",
    starterId: "slope",
    surface: "concept",
    topic: "Slope, rates of change, and linear functions",
  },
  {
    id: "3d-space",
    lens: "understand",
    starterId: "transform-3d",
    surface: "concept",
    topic: "3D coordinates, vectors, and transforms",
  },
];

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

export function planFromOutcomeChip(chip: LearnOutcomeChip, outcome: string): LearnStarterPlan {
  return {
    topic: chip.topic,
    outcome,
    starterId: chip.starterId,
    surface: chip.surface,
    ...(chip.appId === undefined ? {} : { appId: chip.appId }),
  };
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
