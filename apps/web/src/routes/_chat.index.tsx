import { createFileRoute, Navigate, useLocation } from "@tanstack/react-router";

import { HostedEmptyState } from "../components/HostedEmptyState";
import { preloadLearnRoute } from "../components/learn/learnRoutePreload";
import { useEnvironments } from "../state/environments";

/** Heurel is the landing page; thread links keep their own routes. */
function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();
  const isHome = useLocation({ select: ({ pathname }) => pathname === "/" });

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  // This page stays mounted while the next one loads; a second redirect would undo the first
  // run's move to Welcome.
  if (!isHome) return null;
  return <Navigate to="/learn" replace />;
}

export const Route = createFileRoute("/_chat/")({
  // This page usually redirects to Learn; not awaited, so it still shows at once.
  loader: () => {
    void preloadLearnRoute();
  },
  component: ChatIndexRouteView,
});
