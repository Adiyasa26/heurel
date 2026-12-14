import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_chat/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
)({
  // Kept so links that ask to connect still type-check; T3 Learn owns the landing.
  validateSearch: (search: Record<string, unknown>): { readonly connect?: true } =>
    search.connect === true ? { connect: true } : {},
  beforeLoad: () => {
    throw redirect({ to: "/learn", replace: true });
  },
  component: () => null,
});
