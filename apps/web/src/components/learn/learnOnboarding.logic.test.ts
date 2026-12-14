import {
  type LearnDiscoveredApp,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  courseTargetsDiscoveredApp,
  deriveLearnerClass,
  learnIntake,
  learnProviderStatus,
  planFromDiscoveredApp,
  runLearnAppDiscovery,
  sortDiscoveredLearnApps,
} from "./learnOnboarding.logic";

function provider(name: string, overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(name.toLowerCase()),
    driver: ProviderDriverKind.make(name.toLowerCase()),
    displayName: name,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const EXCEL: LearnDiscoveredApp = {
  appId: "excel",
  displayName: "Microsoft Excel",
  surface: "desktop-app",
  installed: true,
  open: true,
  version: "16.0",
  windowId: "window:42",
  windowTitle: "Budget.xlsx - Excel",
  appName: "EXCEL",
  processId: 4242,
};
const BLENDER: LearnDiscoveredApp = {
  appId: "blender",
  displayName: "Blender",
  surface: "desktop-app",
  installed: true,
  open: false,
};

const criteria = (...passed: ReadonlyArray<boolean>) =>
  passed.map((value, index) => ({ label: `criterion ${index}`, passed: value }));

it("carries a switcher's stack and pace into the intake", () => {
  expect(learnIntake("Go", " TypeScript ", 5)).toEqual({
    goal: "Go",
    priorBackground: "TypeScript",
    weeklyHours: 5,
    inferredLevel: "intermediate",
  });
});
describe("deriveLearnerClass", () => {
  it("reads the starter's three criteria as explorer, switcher, or practitioner", () => {
    expect(deriveLearnerClass({ passed: true, criteria: criteria(true, true, true) })).toBe(
      "practitioner",
    );
    expect(deriveLearnerClass({ passed: true, criteria: criteria(true, false, true) })).toBe(
      "switcher",
    );
    expect(deriveLearnerClass({ passed: true, criteria: criteria(true, false, false) })).toBe(
      "explorer",
    );
    expect(deriveLearnerClass({ passed: false, criteria: criteria(true, true, true) })).toBe(
      "explorer",
    );
    expect(deriveLearnerClass({ passed: true })).toBe("explorer");
  });
});

describe("learnProviderStatus", () => {
  it("is ready with one usable agent, checking before the list arrives, and missing otherwise", () => {
    expect(learnProviderStatus(null, null)).toBe("checking");
    expect(learnProviderStatus([], null)).toBe("missing");
    expect(
      learnProviderStatus(
        [provider("Codex", { installed: false, status: "error", auth: { status: "unknown" } })],
        null,
      ),
    ).toBe("missing");
    expect(
      learnProviderStatus(
        [provider("Codex", { auth: { status: "unauthenticated" } }), provider("Claude")],
        null,
      ),
    ).toBe("ready");
  });
});

describe("discovered apps", () => {
  it("lists open apps first, then by name", () => {
    expect(sortDiscoveredLearnApps([BLENDER, EXCEL]).map((app) => app.appId)).toEqual([
      "excel",
      "blender",
    ]);
  });

  it("plans a course from an app with its starter, version, and an optional window lock", () => {
    expect(planFromDiscoveredApp(EXCEL, { lockWindow: true })).toEqual({
      topic: "Microsoft Excel",
      outcome: "Get productive in Microsoft Excel",
      surface: "desktop-app",
      appId: "excel",
      version: "16.0",
      starterId: "budget-grid",
      targetLock: {
        windowId: "window:42",
        appName: "EXCEL",
        windowTitleContains: "Budget.xlsx - Excel",
        processId: 4242,
      },
    });
    expect(planFromDiscoveredApp(EXCEL, { lockWindow: false }).targetLock).toBeUndefined();
    expect(planFromDiscoveredApp(BLENDER, { lockWindow: true }).targetLock).toBeUndefined();
  });

  it("matches a course's free-text target app to the discovered app", () => {
    expect(courseTargetsDiscoveredApp("Microsoft Excel", EXCEL)).toBe(true);
    expect(courseTargetsDiscoveredApp("Excel 365", EXCEL)).toBe(true);
    expect(courseTargetsDiscoveredApp("Blender", EXCEL)).toBe(false);
    expect(courseTargetsDiscoveredApp(undefined, EXCEL)).toBe(false);
    expect(courseTargetsDiscoveredApp("  ", EXCEL)).toBe(false);
  });

  it("reports a failed scan instead of throwing", async () => {
    await expect(
      runLearnAppDiscovery(async () => {
        throw new Error("bridge closed");
      }),
    ).resolves.toEqual({ kind: "failed" });
    await expect(runLearnAppDiscovery(async () => [BLENDER, EXCEL])).resolves.toEqual({
      kind: "found",
      apps: [EXCEL, BLENDER],
    });
  });
});
