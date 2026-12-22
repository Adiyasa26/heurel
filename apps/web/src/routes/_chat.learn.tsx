import { Outlet, createFileRoute } from "@tanstack/react-router";

import { parseLearnStudioSearch } from "../components/learn/learnRouteSearch";

// The chat layout owns both the library and its planner under modal routes.
export const Route = createFileRoute("/_chat/learn")({
  validateSearch: parseLearnStudioSearch,
  component: Outlet,
});
