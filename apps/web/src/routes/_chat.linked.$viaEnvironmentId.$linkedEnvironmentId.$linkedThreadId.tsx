import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_chat/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
)({
  beforeLoad: () => {
    throw redirect({ to: "/learn", replace: true });
  },
  component: () => null,
});
