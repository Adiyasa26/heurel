import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type {
  ChildThreadApproval,
  ChildThreadQuestion,
} from "@heurel/client-runtime/state/thread-requests";
import {
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@heurel/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@heurel/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import {
  childThreadApprovalsAtom,
  childThreadQuestionsAtom,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ApprovalText } from "./ApprovalText";
import { Button, InlineButton } from "../ui/button";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";

function ChildApproval({
  entry,
  allowRespond,
  onOpenThread,
}: {
  entry: ChildThreadApproval;
  allowRespond: boolean;
  onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const hasOperateScope = useEnvironmentScope(
    entry.thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const canRespond = allowRespond && hasOperateScope;
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const messages = useMessages();
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;
  const childLink = (
    <InlineButton onClick={() => onOpenThread(entry.thread.threadId, entry.thread.environmentId)}>
      {entry.title}
    </InlineButton>
  );
  return (
    <section
      data-child-thread-approval="true"
      aria-label={gt`Approval from ${{ title: entry.title }}`}
      className="rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p className="mb-2 font-medium">
        <T>
          Approval needed from <Var>{childLink}</Var>
        </T>
      </p>
      {approval.pushHooks ? (
        <>
          <p className="mb-1">{messages(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </>
      ) : (
        <ApprovalText text={approval.detail || approval.requestKind} />
      )}
      {approval.appName ? <p className="mt-2 text-muted-foreground">{approval.appName}</p> : null}
      {approval.responseCapability !== "live" ? (
        <p className="mt-2 text-warning">
          <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
        </p>
      ) : null}
      {approval.reason ? <p className="mt-2 text-muted-foreground">{approval.reason}</p> : null}
      {approval.fullAccessOverride ? (
        <p className="mt-2 text-muted-foreground">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <ComposerPendingApprovalActions
          environmentId={entry.thread.environmentId}
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || responding) return;
            setResponding(true);
            setError(null);
            const result = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const failure = squashAtomCommandFailure(result);
              setError(
                failure instanceof Error
                  ? failure.message
                  : gt`Failed to submit approval decision.`,
              );
            }
            setResponding(false);
            return result;
          }}
        />
      </div>
      {error !== null ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function ChildQuestion({
  entry,
  allowRespond,
  onOpenThread,
}: {
  entry: ChildThreadQuestion;
  allowRespond: boolean;
  onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const hasOperateScope = useEnvironmentScope(
    entry.thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const canRespond = allowRespond && hasOperateScope;
  const gt = useGT();
  const childLink = (
    <InlineButton onClick={() => onOpenThread(entry.thread.threadId, entry.thread.environmentId)}>
      {entry.title}
    </InlineButton>
  );
  return (
    <section
      data-child-thread-question="true"
      aria-label={gt`Question from ${{ title: entry.title }}`}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p className="font-medium">
        <T>
          Question from <Var>{childLink}</Var>
        </T>
      </p>
      {canRespond ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
        >
          <T>Answer question</T>
        </Button>
      ) : null}
    </section>
  );
}

export function ChildThreadApprovals({
  threadRef,
  canRespond = true,
  showQuestions = false,
  onOpenThread,
}: {
  threadRef: ScopedThreadRef | null;
  canRespond?: boolean;
  showQuestions?: boolean;
  onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const questions = useAtomValue(childThreadQuestionsAtom(showQuestions ? threadRef : null));
  if (approvals.length === 0 && questions.length === 0) return null;
  return (
    <div className="mb-2 flex max-h-80 flex-col gap-2 overflow-auto">
      {approvals.map((entry) => (
        <ChildApproval
          key={JSON.stringify([
            entry.thread.environmentId,
            entry.thread.threadId,
            entry.approval.requestId,
          ])}
          entry={entry}
          allowRespond={canRespond}
          onOpenThread={onOpenThread}
        />
      ))}
      {questions.map((entry) => (
        <ChildQuestion
          key={JSON.stringify([entry.thread.environmentId, entry.thread.threadId, "question"])}
          entry={entry}
          allowRespond={canRespond}
          onOpenThread={onOpenThread}
        />
      ))}
    </div>
  );
}
