import { createFileRoute } from "@tanstack/react-router";

// `_chat` renders `ThreadRouteView` for full-page threads so navigating between New Course
// conversations and drafts keeps T3 Code's native layout and sidebar mounted.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  component: () => null,
});
