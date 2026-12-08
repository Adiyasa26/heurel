import type { LearnDiscoveredApp } from "@t3tools/contracts";
import type { LearnStepItem, LearnTarget } from "@t3tools/contracts/learn";
import { buildLearnVersionDeltaPack } from "@t3tools/shared/learnVersionDrift";
import { useEffect, useState } from "react";

import { discoverLearnApps, hasDesktopLearnDiscovery } from "~/lib/desktopLearnOverlay";

// Installed versions only change across app restarts, so one scan serves the whole window.
let discovery: Promise<readonly LearnDiscoveredApp[]> | null = null;

function discoverLearnAppsOnce(): Promise<readonly LearnDiscoveredApp[]> {
  discovery ??= discoverLearnApps().catch(() => {
    discovery = null;
    return [];
  });
  return discovery;
}

/**
 * The tutor's version-drift note for the step a learner is on, when the course names an app and
 * the versions it was written for. Discovery runs on demand, once per window, and never polls.
 */
export function useLearnVersionDriftDeltaPack(input: {
  readonly target: LearnTarget | undefined;
  readonly steps: ReadonlyArray<LearnStepItem> | undefined;
}): string | undefined {
  const { target, steps } = input;
  const appId = target?.appId;
  const hasRange =
    target?.versionRange !== undefined || steps?.some((step) => step.versionRange) === true;
  const wantsVersion = appId !== undefined && hasRange && hasDesktopLearnDiscovery();
  const [discovered, setDiscovered] = useState<{
    readonly appId: string;
    readonly app: LearnDiscoveredApp | undefined;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the installed app version from the desktop host once the course names a versioned app
  useEffect(() => {
    if (!wantsVersion || appId === undefined) return;
    let cancelled = false;
    void discoverLearnAppsOnce().then((apps) => {
      if (!cancelled) setDiscovered({ appId, app: apps.find((app) => app.appId === appId) });
    });
    return () => {
      cancelled = true;
    };
  }, [wantsVersion, appId]);
  if (!wantsVersion || discovered?.appId !== appId) return undefined;
  return buildLearnVersionDeltaPack({
    target,
    discoveredApp: discovered.app,
    activeStep: steps?.find((step) => !step.done),
  });
}
