import { createFileRoute } from "@tanstack/react-router";

// `_chat` renders `ThreadRouteView` for both drafts and server threads so draft promotion keeps
// the same `ChatView` mounted.
export const Route = createFileRoute("/_chat/draft/$draftId")({
  component: () => null,
});
