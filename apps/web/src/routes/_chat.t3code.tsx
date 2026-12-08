import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/t3code")({
  beforeLoad: () => {
    throw redirect({ to: "/learn", replace: true });
  },
  component: () => null,
});
