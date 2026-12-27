import { ProviderDriverKind, ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { ServerProvider } from "@heurel/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { groupWelcomeAgents, tutorName, welcomeGuidesInstance } from "./welcomePage.logic";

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
    checkedAt: "2026-08-23T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const claude = provider("Claude", { driver: ProviderDriverKind.make("claudeAgent") });
describe("groupWelcomeAgents", () => {
  it("shows only eligible tutors, leads with connected tutors, and respects policy", () => {
    const providers = [
      provider("Kiro"),
      provider("Grok"),
      provider("Pi"),
      provider("Replay"),
      provider("Cursor"),
      provider("OpenCode"),
      claude,
      provider("Antigravity"),
      provider("Codex", { auth: { status: "unauthenticated" } }),
    ];
    const groups = groupWelcomeAgents(providers, undefined, () => true);
    expect(groups.tutors.map(tutorName)).toEqual([
      "Claude",
      "Antigravity",
      "Grok Build",
      "OpenCode",
      "ChatGPT",
    ]);
    expect(groups.readyCount).toBe(4);
    const restricted = groupWelcomeAgents(
      providers,
      undefined,
      (entry) => entry.driver !== "cursor",
    );
    expect(restricted.tutors.map(tutorName)).not.toContain("Grok Build");
    expect(welcomeGuidesInstance(providers, ProviderInstanceId.make("grok"))).toBe(false);
  });

  it("uses one connected account per tutor and honors a shortcut to a specific instance", () => {
    const work = provider("Work", { driver: ProviderDriverKind.make("codex") });
    const personal = provider("Codex", { enabled: false });
    const accounts = [personal, work];
    expect(groupWelcomeAgents(accounts, undefined, () => true).tutors).toEqual([work]);
    expect(groupWelcomeAgents(accounts, undefined, () => true, personal.instanceId).tutors).toEqual(
      [personal],
    );
  });
});
