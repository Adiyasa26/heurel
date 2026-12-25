import { Outlet, createFileRoute } from "@tanstack/react-router";

import { preloadLearnRoute } from "../components/learn/learnRoutePreload";
import { parseLearnStudioSearch } from "../components/learn/learnRouteSearch";

// The chat layout owns both the library and its planner under modal routes.
export const Route = createFileRoute("/_chat/learn")({
  validateSearch: parseLearnStudioSearch,
  // The page being left stays up until Learn can render; its sidebar is in that chunk too.
  loader: preloadLearnRoute,
  staleTime: Infinity,
  component: Outlet,
});
