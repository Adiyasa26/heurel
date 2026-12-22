import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { canGenerateLearnDraft, learnDraftStatus } from "@t3tools/client-runtime/state/learn";
import {
  type EnvironmentId,
  type ThreadId,
  type LearnDraft,
  type LearnDraftProposal,
  type LearnDraftWriteResult,
  type LearnUpdateDraftInput,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { BookOpenIcon } from "lucide-react";
import { createContext, type ReactNode, use, useRef, useState } from "react";
import {
  ComposerAmbientContext,
  type ComposerAmbientContextValue,
} from "~/components/chat/composerAmbientContext";
import { Spinner } from "../ui/spinner";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogPanel,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  type LearnCallResult,
  type LearnLibraryRpcClient,
  type LearnLibraryPermissions,
  useLearnLibraryPermissions,
  useLearnLibraryRpcClient,
} from "~/rpc/learn";
import { useQuietThreadShell } from "~/state/entities";
import { LearnCourseGeneration } from "./LearnCourseGeneration";
import { LearnPlanSummary, LearnProposalEditor } from "./LearnProposalEditor";
import { learnRequestError, useLearnDraft } from "./useLearnLibrary";

export interface LearnPlanningChatHost {
  readonly draft: LearnDraft;
  readonly viewPlan: () => void;
}
export const LearnPlanningChatContext = createContext<LearnPlanningChatHost | null>(null);
export function useLearnPlanningChat() {
  return use(LearnPlanningChatContext);
}

export function BoundLearnPlanningChat({
  history = false,
  lookup = true,
  environmentId,
  threadId,
  children,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  history?: boolean;
  lookup?: boolean;
  children: ReactNode;
}) {
  const { draft, error } = useLearnDraft(environmentId, { planningThreadId: threadId }, lookup);
  const client = useLearnLibraryRpcClient(environmentId);
  const permissions = useLearnLibraryPermissions(environmentId);
  if (history && draft === undefined && !error)
    return (
      <div className="m-auto">
        <Spinner />
      </div>
    );
  if (error && history) return <p role="alert">{error}</p>;
  return (
    <LearnPlanningChatProvider
      environmentId={environmentId}
      draft={draft?.planningThreadId === threadId && draft.proposal ? draft : null}
      history={history}
      actions={client}
      permissions={permissions}
    >
      {children}
    </LearnPlanningChatProvider>
  );
}

export function LearnPlanningChatProvider({
  environmentId,
  standalone = false,
  draft: remote,
  actions: client,
  permissions,
  history = false,
  children,
}: {
  environmentId: EnvironmentId;
  draft: LearnDraft | null;
  actions: Pick<LearnLibraryRpcClient, "updateDraft" | "generateDraft">;
  permissions: Pick<LearnLibraryPermissions, "canUpdateDraft" | "canGenerateDraft">;
  history?: boolean;
  standalone?: boolean;
  children?: ReactNode;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(
    remote?.planningThreadId ? scopeThreadRef(environmentId, remote.planningThreadId) : null,
  );
  const [written, setWritten] = useState<LearnDraft | null>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<LearnDraft | null>(null);
  const [conflict, setConflict] = useState<LearnDraftProposal | null>(null);
  const [review, setReview] = useState(false);
  const [returned, setReturned] = useState<string | null>(null);
  if (!remote) {
    return (
      <ComposerAmbientContext value={null}>
        <LearnPlanningChatContext value={null}>{children}</LearnPlanningChatContext>
      </ComposerAmbientContext>
    );
  }
  const draft =
    written && written.id === remote.id && written.revision > remote.revision ? written : remote;
  const status = learnDraftStatus(draft);
  // Resolve a stale local save against the server plan before reviewing a tutor suggestion.
  const legacy = !!draft.proposal;
  const pending = legacy && !conflict ? draft.pendingAssistantProposal : undefined;
  const needsReview = Boolean(pending || conflict);
  const editable =
    !history && draft.phase === "drafting" && !draft.archivedAt && permissions.canUpdateDraft;
  const running = busy || shell?.source.status === "running";
  const canGenerate =
    !history &&
    !running &&
    !needsReview &&
    !editing &&
    permissions.canGenerateDraft &&
    canGenerateLearnDraft(draft);
  const finishRequest = () => {
    inFlight.current = false;
    setBusy(false);
  };
  const write = async (
    request: () => Promise<LearnCallResult<LearnDraftWriteResult>>,
    mine?: LearnDraftProposal,
  ) => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await request().finally(finishRequest);
    if (!result.ok) {
      setError(learnRequestError(gt, result.code));
      return null;
    }
    setEditing(null);
    if (result.data._tag === "Stale") {
      const latest = result.data.current;
      setWritten(latest);
      setConflict(mine ?? null);
      setReview(!!mine);
      if (!mine) {
        if (latest.phase === "drafting")
          setReturned(latest.phase + ":" + latest.lastAttempt?.attemptId);
        setError(
          legacy
            ? gt`This plan was updated. Review it before generating.`
            : gt`This item has changed. Review the latest version and try again.`,
        );
      }
      return result.data;
    }
    setReview(false);
    setConflict(null);
    setWritten(result.data.draft);
    return result.data;
  };
  const update = (
    patch: Omit<LearnUpdateDraftInput, "draftId" | "expectedRevision">,
    expectedRevision?: number,
  ) =>
    write(
      () =>
        client.updateDraft({
          draftId: draft.id,
          expectedRevision: expectedRevision ?? draft.revision,
          ...patch,
        }),
      patch.proposal,
    );
  const generate = () => {
    if (!canGenerate) return;
    setReturned(null);
    void write(() =>
      client.generateDraft({
        draftId: draft.id,
        expectedRevision: draft.revision,
        ...(shell?.modelSelection ? { modelSelection: shell.modelSelection } : {}),
      }),
    );
  };
  const viewPlan = () => {
    if (needsReview || !editable) setReview(true);
    else setEditing(draft);
  };
  const acceptLatest = () => {
    if (pending)
      void update({
        acceptPendingProposal: true,
        title: pending.proposal.title,
        topic: pending.proposal.topic,
      });
    else {
      setConflict(null);
      setReview(false);
    }
  };
  const keep = () =>
    update({
      ...(draft.pendingAssistantProposal !== undefined ? { discardPendingProposal: true } : {}),
      ...(conflict ? { proposal: conflict, title: conflict.title, topic: conflict.topic } : {}),
    });
  const resolution = (
    <div className="flex flex-wrap gap-1">
      <Button size="xs" variant="outline" disabled={!editable || busy} onClick={keep}>
        <T>Keep my edits</T>
      </Button>
      <Button size="xs" disabled={busy || (!!pending && !editable)} onClick={acceptLatest}>
        <T>Use latest</T>
      </Button>
    </div>
  );
  const attemptKey = draft.phase + ":" + draft.lastAttempt?.attemptId;
  const showStatus = draft.phase !== "drafting" || status === "failed" || status === "interrupted";
  if (!history && showStatus && returned !== attemptKey && !needsReview && !editing) {
    return (
      <LearnCourseGeneration
        environmentId={environmentId}
        draft={draft}
        onRetry={canGenerate ? generate : null}
        onReturn={() => setReturned(attemptKey)}
        error={error}
      />
    );
  }
  if (standalone && draft.proposal) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both p-6">
        <div className="mx-auto grid max-w-xl gap-5 py-6">
          <h1 className="font-learn-display text-3xl">
            <T>Review your course plan</T>
          </h1>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {needsReview ? (
            <>
              <LearnPlanSummary block={conflict ?? draft.proposal} />
              <h2 className="font-learn-display text-xl">
                {pending ? <T>Tutor suggestion</T> : <T>Latest plan</T>}
              </h2>
              <LearnPlanSummary block={pending?.proposal ?? draft.proposal} />
              {resolution}
            </>
          ) : editing?.proposal ? (
            <>
              <LearnProposalEditor
                block={editing.proposal}
                busy={busy || !editable}
                onSave={(proposal) => void update({ proposal }, editing.revision)}
              />
              <Button variant="ghost" disabled={busy} onClick={() => setEditing(null)}>
                <T>Cancel</T>
              </Button>
            </>
          ) : (
            <>
              <LearnPlanSummary block={draft.proposal} />
              {editable && (
                <Button variant="outline" onClick={viewPlan}>
                  <T>Edit plan</T>
                </Button>
              )}
            </>
          )}
          {draft.phase === "drafting" ? (
            <Button disabled={!canGenerate} onClick={generate}>
              <T>Generate course</T>
            </Button>
          ) : (
            <Button onClick={() => setReturned(null)}>
              <T>Course status</T>
            </Button>
          )}
        </div>
      </div>
    );
  }
  const ambient: ComposerAmbientContextValue = {
    readRecord: () => null,
    dropImagesWhenUnsupported: true,
    bannerItems: [
      ...(legacy && error
        ? [{ id: "learn-error", variant: "warning" as const, icon: <BookOpenIcon />, title: error }]
        : []),
      ...(legacy
        ? [
            {
              id: "learn-plan",
              variant: needsReview ? ("warning" as const) : ("info" as const),
              icon: <BookOpenIcon />,
              title: conflict
                ? gt`This plan changed on another device.`
                : pending
                  ? gt`Your tutor suggested an updated plan.`
                  : (draft.proposal?.title ?? draft.title),
              actions: (
                <div className="flex flex-wrap items-center gap-1">
                  <Button size="xs" variant="ghost" onClick={viewPlan}>
                    {needsReview ? <T>Review changes</T> : <T>View plan</T>}
                  </Button>
                  {needsReview && resolution}
                  {draft.phase === "drafting" ? (
                    <Button size="xs" disabled={!canGenerate} onClick={generate}>
                      <T>Generate course</T>
                    </Button>
                  ) : history ? null : (
                    <Button size="xs" onClick={() => setReturned(null)}>
                      <T>Course status</T>
                    </Button>
                  )}
                </div>
              ),
            },
          ]
        : []),
    ],
  };
  return (
    <ComposerAmbientContext value={ambient}>
      <LearnPlanningChatContext value={{ draft, viewPlan }}>
        {children}
        <Dialog
          open={editing !== null || review}
          onOpenChange={(open) => {
            if (!open && !busy) {
              setEditing(null);
              setReview(false);
            }
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{needsReview ? <T>Review changes</T> : <T>Course plan</T>}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {editing?.proposal ? (
                <LearnProposalEditor
                  block={editing.proposal}
                  busy={busy || !editable}
                  onSave={(proposal) =>
                    update(
                      { proposal, title: proposal.title, topic: proposal.topic },
                      editing.revision,
                    )
                  }
                />
              ) : (
                <>
                  {(conflict ?? draft.proposal) && (
                    <LearnPlanSummary block={(conflict ?? draft.proposal)!} />
                  )}
                  {needsReview && (
                    <>
                      <h3 className="font-semibold">
                        {pending ? <T>Tutor suggestion</T> : <T>Latest plan</T>}
                      </h3>
                      {(pending?.proposal ?? draft.proposal) && (
                        <LearnPlanSummary block={(pending?.proposal ?? draft.proposal)!} />
                      )}
                      {resolution}
                    </>
                  )}
                </>
              )}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      </LearnPlanningChatContext>
    </ComposerAmbientContext>
  );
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
