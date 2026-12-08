import { createFileRoute } from "@tanstack/react-router";

import {
  LearnThreadLinkLanding,
  redirectSyncedThreadLink,
} from "../components/learn/LearnThreadLinkLanding";

export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  beforeLoad: ({ params }) => redirectSyncedThreadLink(params),
  component: function ThreadLinkRoute() {
    const params = Route.useParams();
    return (
      <LearnThreadLinkLanding environmentId={params.environmentId} threadId={params.threadId} />
    );
  },
});
