import {
  isProviderAvailable,
  managedCapabilityDenial,
  type ManagedPolicySummary,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
  type ServerSettings,
} from "@heurel/contracts";

import { getOnboardingProviderState } from "./providerReadiness.logic";

type ComputerSettings = Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;

export const HEUREL_TUTOR_DRIVERS = [
  "codex",
  "claudeAgent",
  "antigravity",
  "cursor",
  "opencode",
] as const;
type TutorDriver = (typeof HEUREL_TUTOR_DRIVERS)[number];

const TUTOR_NAMES: Record<TutorDriver, string> = {
  codex: "ChatGPT",
  claudeAgent: "Claude",
  antigravity: "Antigravity",
  cursor: "Grok Build",
  opencode: "OpenCode",
};

export function tutorName(provider: ServerProvider) {
  const driver = HEUREL_TUTOR_DRIVERS.find((kind) => kind === provider.driver);
  return driver ? TUTOR_NAMES[driver] : (provider.displayName ?? provider.driver);
}

/**
 * An agent's state for new threads on this computer. The server also lists agents that only some
 * projects turn on, lists an agent it could not load as off, which Turn on cannot fix, and can pass
 * a CLI whose version it knows is broken.
 */
export function welcomeAgentState(
  provider: ServerProvider,
  settings: ComputerSettings | null | undefined,
) {
  if (!isProviderAvailable(provider)) return "attention";
  if (settings && !resolveProjectProviderInstanceEnabled(settings, null, provider.instanceId)) {
    return "disabled";
  }
  const state = getOnboardingProviderState(provider);
  if (state === "ready" && provider.compatibilityAdvisory?.status === "broken") return "attention";
  return state === "checking" && provider.driver === "acpRegistry" ? "attention" : state;
}

export function hasWelcomeInstaller(
  driver: string,
): driver is "codex" | "claudeAgent" | "antigravity" {
  return driver === "codex" || driver === "claudeAgent" || driver === "antigravity";
}

export function groupWelcomeAgents(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: ComputerSettings | null | undefined,
  isAllowed: (provider: ServerProvider) => boolean,
  requested?: ProviderInstanceId,
) {
  const allowed = (providers ?? []).filter(isAllowed);
  const ready = (provider: ServerProvider) => welcomeAgentState(provider, settings) === "ready";
  const tutors = HEUREL_TUTOR_DRIVERS.flatMap((driver) => {
    const matches = allowed.filter((provider) => provider.driver === driver);
    const defaultInstance = matches.find((provider) => provider.instanceId === driver);
    const preferred =
      matches.find((provider) => provider.instanceId === requested) ??
      (defaultInstance && ready(defaultInstance) ? defaultInstance : matches.find(ready)) ??
      defaultInstance ??
      matches[0];
    return preferred ? [preferred] : [];
  });
  const connected = tutors.filter(ready);
  return {
    tutors: [...connected, ...tutors.filter((provider) => !ready(provider))],
    readyCount: connected.length,
    checking:
      providers == null ||
      tutors.some((provider) => welcomeAgentState(provider, settings) === "checking"),
  };
}

export const welcomeGuidesInstance = (
  allowed: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
) =>
  groupWelcomeAgents(allowed, undefined, () => true, instanceId).tutors.some(
    (provider) => provider.instanceId === instanceId,
  );

/** Older settings can also keep `enabled: false` inside `config`, which still turns the agent off. */
export function turnedOnInstance(instance: ProviderInstanceConfig): ProviderInstanceConfig {
  const { config } = instance;
  const configOff =
    typeof config === "object" &&
    config !== null &&
    "enabled" in config &&
    config.enabled === false;
  return {
    ...instance,
    enabled: true,
    ...(configOff ? { config: { ...config, enabled: true } } : {}),
  };
}

/** A CLI the server knows is too old or otherwise broken for Heurel; Settings updates it. */
export function isBrokenVersion(provider: ServerProvider) {
  return provider.installed && provider.compatibilityAdvisory?.status === "broken";
}

/**
 * The phone joins by signing in to Heurel Connect, which shares the primary computer. Another
 * computer, a build without Heurel Connect, or a policy that turns it off gets no Phone section.
 */
export function welcomeOffersPhone(input: {
  readonly isPrimary: boolean;
  readonly cloud: boolean;
  // Relay read and write access, which sharing this computer through Heurel Connect needs.
  readonly canShare: boolean;
  readonly policy: ManagedPolicySummary | undefined;
}) {
  return (
    input.isPrimary &&
    input.cloud &&
    input.canShare &&
    managedCapabilityDenial(input.policy, "remoteClients") === undefined &&
    managedCapabilityDenial(input.policy, "connect") === undefined
  );
}
