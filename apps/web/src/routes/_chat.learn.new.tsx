import { createFileRoute } from "@tanstack/react-router";
import { parseLearnStudioSearch } from "../components/learn/learnRouteSearch";

// The chat layout keeps the planner mounted while Settings or Usage owns the URL.
export const Route = createFileRoute("/_chat/learn/new")({
  validateSearch: parseLearnStudioSearch,
  component: () => null,
});
