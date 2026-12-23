/**
 * Heurel Connect public configuration. Heurel runs no relay or sign-in service, so the key is empty,
 * which turns Connect off and hides it. A build with its own service sets all three.
 */
export const CLERK_PUBLISHABLE_KEY = "";
export const CLERK_RELAY_JWT_TEMPLATE = "heurel-relay";
export const RELAY_URL = "https://relay.heurel.invalid";
export const connectConfigured = CLERK_PUBLISHABLE_KEY.trim() !== "";
