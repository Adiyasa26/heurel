import { normalizeSecureRelayUrl } from "@heurel/shared/relayUrl";

declare const __HEUREL_BUILD_RELAY_URL__: string | undefined;
declare const __HEUREL_BUILD_CLERK_PUBLISHABLE_KEY__: string | undefined;
declare const __HEUREL_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__: string | undefined;

export function readBuildTimeValue(value: string | undefined): string {
  return typeof value === "undefined" ? "" : value.trim();
}

export const buildTimeRelayUrl =
  typeof __HEUREL_BUILD_RELAY_URL__ === "undefined"
    ? ""
    : (normalizeSecureRelayUrl(__HEUREL_BUILD_RELAY_URL__) ?? "");

export const buildTimeClerkPublishableKey = readBuildTimeValue(
  typeof __HEUREL_BUILD_CLERK_PUBLISHABLE_KEY__ === "undefined"
    ? undefined
    : __HEUREL_BUILD_CLERK_PUBLISHABLE_KEY__,
);

export const buildTimeClerkCliOAuthClientId = readBuildTimeValue(
  typeof __HEUREL_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__ === "undefined"
    ? undefined
    : __HEUREL_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__,
);

export const hasCloudPublicConfig = Boolean(
  (normalizeSecureRelayUrl(process.env.HEUREL_RELAY_URL ?? "") ?? buildTimeRelayUrl) &&
  (process.env.HEUREL_CLERK_PUBLISHABLE_KEY?.trim() || buildTimeClerkPublishableKey) &&
  (process.env.HEUREL_CLERK_CLI_OAUTH_CLIENT_ID?.trim() || buildTimeClerkCliOAuthClientId),
);
