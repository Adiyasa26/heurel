import { createFileRoute } from "@tanstack/react-router";

import { parseLearnStudioSearch } from "../components/learn/learnRouteSearch";

// The `_chat` layout renders T3 Learn so it stays mounted under Settings and Usage.
export const Route = createFileRoute("/_chat/learn")({
  validateSearch: parseLearnStudioSearch,
  component: () => null,
});
