import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS, ServerSettings } from "@heurel/contracts/settings";
import * as Schema from "effect/Schema";

import type { ProjectGroup } from "./projectGrouping.ts";
import {
  clientSettingsPagesInUse,
  isSettingsConfigPending,
  isSettingsScopeConfigPending,
  settingsPagesInUse,
} from "./sharedSettings.ts";

const decodeServerSettings = Schema.decodeSync(ServerSettings);

const ready = { connection: { phase: "connected" as const }, serverConfig: {} };
const awaitingConfig = { connection: { phase: "connected" as const }, serverConfig: null };
const connecting = { connection: { phase: "connecting" as const }, serverConfig: null };
const offline = { connection: { phase: "offline" as const }, serverConfig: null };

describe("isSettingsConfigPending", () => {
  it("waits while an environment is connecting or its config is arriving, unless one is ready", () => {
    expect(isSettingsConfigPending([offline, connecting])).toBe(true);
    expect(isSettingsConfigPending([awaitingConfig])).toBe(true);
    expect(isSettingsConfigPending([connecting, ready])).toBe(false);
    expect(isSettingsConfigPending([offline])).toBe(false);
  });
});

describe("isSettingsScopeConfigPending", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const environments = [
    [local, connecting],
    [remote, ready],
  ] as const;
  const projectGroups = [
    { key: "app", members: [{ project: { environmentId: local } }] },
  ] as unknown as ProjectGroup[];

  it("a selected project waits for its own environments even when another is ready", () => {
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: null,
        selectedProjectKey: null,
        projectGroups,
      }),
    ).toBe(false);
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: null,
        selectedProjectKey: "app",
        projectGroups,
      }),
    ).toBe(true);
    expect(
      isSettingsScopeConfigPending(environments, {
        selectedIds: new Set([remote]),
        selectedProjectKey: "app",
        projectGroups,
      }),
    ).toBe(false);
  });
});

describe("settingsPagesInUse", () => {
  const pagesInUse = (encoded: typeof ServerSettings.Encoded) => [
    ...settingsPagesInUse(decodeServerSettings(encoded)),
  ];

  it("names a page only when something on it is on, added or connected", () => {
    expect(pagesInUse({})).toEqual([]);
    expect(pagesInUse({ defaultAutoPull: true })).toEqual(["/settings/source-control"]);
    expect(pagesInUse({ projectSettingsOverrides: { app: { defaultAutoPull: true } } })).toEqual([
      "/settings/source-control",
    ]);
    expect(
      pagesInUse({
        projectSettingsOverrides: { app: { defaultAutoPull: false } },
        projectAutoPullOverrides: { app: true },
      }),
    ).toEqual([]);
    expect(pagesInUse({ reviewGuidesEnabled: true })).toEqual(["/settings/source-control"]);
    expect(pagesInUse({ deviceHosts: [{ id: "lab", label: "Lab", target: "me@lab" }] })).toEqual([
      "/settings/devices",
    ]);
    expect(
      pagesInUse({ projectSettingsOverrides: { app: { enableAgentDeviceAccess: true } } }),
    ).toEqual(["/settings/devices"]);
    expect(pagesInUse({ worktreeCleanup: { mode: "off" } })).toEqual(["/settings/worktrees"]);
    expect(pagesInUse({ projectSettingsOverrides: { app: { worktreeCleanup: null } } })).toEqual(
      [],
    );
    expect(
      pagesInUse({ projectSettingsOverrides: { app: { worktreeCleanup: { mode: "off" } } } }),
    ).toEqual(["/settings/worktrees"]);
    expect(pagesInUse({ workflowsEnabled: true, guestSharingEnabled: true })).toEqual([
      "/settings/labs",
    ]);
    expect(pagesInUse({ threadGroupsEnabled: true })).toEqual(["/settings/labs"]);
  });

  it("keeps pages with opted-in device-local switches visible", () => {
    const clientPages = (overrides: Partial<typeof DEFAULT_CLIENT_SETTINGS>) => [
      ...clientSettingsPagesInUse({ ...DEFAULT_CLIENT_SETTINGS, ...overrides }),
    ];
    expect(clientPages({})).toEqual([]);
    expect(clientPages({ keepRunningInTray: true })).toEqual(["/settings/labs"]);
    expect(clientPages({ broadcastMode: true })).toEqual(["/settings/labs"]);
    expect(clientPages({ proactivePanelsEnabled: true })).toEqual(["/settings/diffs"]);
  });
});
