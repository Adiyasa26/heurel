import type { LearnDraft, LearnDraftProposal } from "@heurel/contracts/learn";
import { T } from "gt-react";
import { createContext, use } from "react";

import { Button } from "~/components/ui/button";
import { LearnPlanSummary } from "./LearnProposalEditor";

// Every Markdown view loads this file, reading windows included. Keep the planning flow, which
// loads the chat, out of it.
export interface LearnPlanningChatHost {
  readonly draft: LearnDraft;
  readonly viewPlan: () => void;
}
export const LearnPlanningChatContext = createContext<LearnPlanningChatHost | null>(null);
export function useLearnPlanningChat() {
  return use(LearnPlanningChatContext);
}

export function LearnPlanningProposalCard({
  block,
  messageId,
}: {
  block: LearnDraftProposal;
  messageId?: string | undefined;
}) {
  const host = useLearnPlanningChat();
  const current = host?.draft.proposal;
  const suggestion = host?.draft.pendingAssistantProposal;
  if (host && suggestion && suggestion.messageId === messageId) {
    return (
      <section className="my-2 grid gap-3 rounded-xl border bg-card p-4">
        <LearnPlanSummary block={suggestion.proposal} />
        <Button variant="outline" size="sm" onClick={host.viewPlan}>
          <T>Tutor suggestion · Review</T>
        </Button>
      </section>
    );
  }
  if (
    !host ||
    !current ||
    !messageId ||
    host.draft.proposalBasis?.origin === "learner" ||
    host.draft.proposalBasis?.messageId !== messageId
  )
    return (
      <details className="my-2 rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          <T>View earlier plan</T>
        </summary>
        <LearnPlanSummary block={block} />
      </details>
    );
  return (
    <section className="my-2 grid gap-3 rounded-xl border bg-card p-4">
      <LearnPlanSummary block={current} />
      <Button variant="outline" size="sm" onClick={host.viewPlan}>
        <T>View plan</T>
      </Button>
    </section>
  );
}
