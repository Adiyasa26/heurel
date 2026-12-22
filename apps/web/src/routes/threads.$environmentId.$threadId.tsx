import { createFileRoute } from "@tanstack/react-router";

import { LearnThreadLinkLanding } from "../components/learn/LearnThreadLinkLanding";

export const Route = createFileRoute("/threads/$environmentId/$threadId")({
  component: function ThreadLinkRoute() {
    const params = Route.useParams();
    return (
      <LearnThreadLinkLanding environmentId={params.environmentId} threadId={params.threadId} />
    );
  },
});
