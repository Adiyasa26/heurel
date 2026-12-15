import type {
  LearnNodeDocument,
  LearnPreflightResult,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ClipboardListIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { cn } from "~/lib/utils";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import type { LearnStudioRpcClient, LearnStudioPermissions } from "~/rpc/learn";
import {
  LearnDispute,
  LearnWagerCard,
  LearnTierBadge,
  type LearnEvidenceActions,
} from "./LearnWagerCard";
import { latestLearnCheck, ungradedCheck } from "./learnHandsOn.logic";

export function learnEvidenceActions(
  client: Partial<LearnStudioRpcClient>,
  permissions: Partial<LearnStudioPermissions>,
  workspaceRoot: string | null,
  node: LearnNodeDocument | null,
  onNode: (node: LearnNodeDocument, reflect: boolean) => void,
  onError: (message: string) => void,
): LearnEvidenceActions {
  if (!workspaceRoot || !node || node.status === "locked") return {};
  const { recordWager, disputeEvidence } = client;
  const context = { workspaceRoot, courseId: node.courseId, nodeSlug: node.slug };
  return {
    onRecordWager:
      permissions.canRecordWager && recordWager
        ? async (input) => {
            const result = await recordWager({ ...context, ...input });
            if (result.ok) onNode(result.data, true);
            else onError(result.message);
            return result.ok;
          }
        : undefined,
    onDisputeEvidence:
      permissions.canDisputeEvidence && disputeEvidence
        ? async (input) => {
            const result = await disputeEvidence({ ...context, ...input });
            if (result.ok) onNode(result.data, false);
            else onError(result.message);
            return result.ok;
          }
        : undefined,
  };
}

export function LearnEvidenceLedger({ node }: { readonly node: LearnNodeDocument | null }) {
  const gt = useGT();
  const headingId = useId();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const kinds = {
    prediction_wager: gt`Prediction`,
    check_result: gt`Check`,
    dispute: gt`Dispute verdict`,
    explanation: gt`Explanation`,
    transfer_attempt: gt`Practice`,
    assistance_event: gt`Help`,
  };
  const verdicts = {
    supports: gt`Supports mastery`,
    contradicts: gt`Needs practice`,
    inconclusive: gt`Inconclusive`,
  };
  if (!node?.evidence?.length) return null;
  return (
    <ThreadDetailsSection headingId={headingId} title={gt`Evidence ledger`} showHeading={false}>
      <div className="flex flex-col gap-2">
        <ThreadDetailsControl
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(!expanded)}
        >
          <ClipboardListIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {gt`Evidence ledger`}
          </span>
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {node.evidence.length}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              THREAD_DETAILS_PANEL_CHEVRON_CLASS,
              "transition-transform",
              !expanded && "-rotate-90",
            )}
          />
        </ThreadDetailsControl>
        {expanded ? (
          <ol id={listId} className="flex flex-col gap-1.5 px-2.5 pb-1">
            {node.evidence.toReversed().map((e) => (
              <li
                key={e.id}
                className="grid gap-1 rounded-lg border border-border/60 px-2.5 py-2 text-xs text-muted-foreground"
              >
                <span className="font-medium text-foreground">{kinds[e.kind]}</span>
                <time dateTime={e.observedAt}>{new Date(e.observedAt).toLocaleString()}</time>
                <div className="flex flex-wrap gap-x-2">
                  <span>
                    {!e.environmentValid ? (
                      <T>Environment blocked</T>
                    ) : e.assessor === "self" || e.assessor === "model" ? (
                      <T>Provisional</T>
                    ) : (
                      verdicts[e.verdict]
                    )}
                  </span>
                  {e.assistance !== "none" ? (
                    <span>
                      <T>Assisted</T>
                    </span>
                  ) : null}
                </div>
                {e.summary ? <p className="wrap-anywhere">{e.summary}</p> : null}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

export function LearnPreflightBanner({
  tree,
  client,
  blockedNode,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly client: Pick<LearnStudioRpcClient, "preflight">;
  readonly blockedNode?: string | undefined;
}) {
  const [result, setResult] = useState<LearnPreflightResult>();
  const [completed, setCompleted] = useState(-1);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const probe = useEffectEvent((input: Parameters<LearnStudioRpcClient["preflight"]>[0]) =>
    client.preflight(input),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks the remote toolchain on course entry and after a setup retry
  useEffect(() => {
    let current = true;

    void probe({
      workspaceRoot: tree.workspaceRoot,
      courseId: tree.courseId,
      ...(tree.blueprintId ? { blueprintId: tree.blueprintId } : {}),
      ...(blockedNode ? { nodeSlug: blockedNode } : {}),
    }).then((response) => {
      if (!current) return;
      setCompleted(attempt);
      setError(response.ok ? undefined : response.message);
      setResult(response.ok ? response.data : undefined);
    });
    return () => {
      current = false;
    };
  }, [tree.workspaceRoot, tree.courseId, tree.blueprintId, blockedNode, attempt]);
  if (!error && (!result || (!blockedNode && result.status === "ready"))) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 border-b bg-muted/50 px-4 py-2 text-xs"
    >
      <div className="min-w-48 flex-1">
        <p>{error ?? result?.message}</p>
        {result?.guidance ? <p>{result.guidance}</p> : null}
        {result?.status === "missing_toolchain" ? (
          <p>
            <T>
              Install the missing runtime on the course host. Wagers and concept cards work now.
            </T>
          </p>
        ) : null}
      </div>
      <Button
        size="xs"
        variant="outline"
        disabled={completed !== attempt}
        onClick={() => setAttempt(attempt + 1)}
      >
        <T>Retry preflight</T>
      </Button>
    </div>
  );
}

/** The check verdict, shown as a dialog over the lesson after a check or wager. */
export function LearnReflection({
  node,
  onDisputeEvidence,
  onResume,
}: LearnEvidenceActions & {
  readonly node: LearnNodeDocument;
  readonly onResume: () => void;
}) {
  const gt = useGT();
  const wager = node.wager ?? node.assessmentCapability?.wager;
  const prediction = node.evidence?.findLast(
    (e) => e.kind === "prediction_wager" && e.criterionId === wager?.id,
  );
  const check = latestLearnCheck(node);
  const pending = ungradedCheck(node);
  const status = check?.outcomeStatus ?? (check?.passed ? "passed" : "failed");
  const criterionId = node.evidence?.findLast((e) => e.kind === "check_result")?.criterionId;
  return (
    <DialogPopup className="max-w-xl">
      <DialogHeader>
        <DialogTitle>{node.title}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <section aria-label={gt`Reflect`} className="flex flex-col items-start gap-4">
          {wager && prediction && (!check || prediction.observedAt > check.ranAt) ? (
            <LearnWagerCard
              wager={wager}
              evidence={node.evidence}
              disputes={node.disputes}
              onDisputeEvidence={onDisputeEvidence}
            />
          ) : check ? (
            <div className="flex w-full flex-col items-start gap-3 rounded-xl border bg-card p-4 text-sm">
              <LearnTierBadge
                tier={node.assessmentCapability?.verificationTier ?? node.verificationTier}
              />
              <Badge variant={pending ? "warning" : status === "passed" ? "success" : "error"}>
                {pending === "environment_blocked" ? (
                  <T>Environment blocked</T>
                ) : pending ? (
                  <T>Inconclusive</T>
                ) : status === "passed" ? (
                  <T>Check passed</T>
                ) : (
                  <T>Check failed</T>
                )}
              </Badge>
              {pending === "environment_blocked" ? (
                <T>Setup prevented grading. Your work is still unassessed.</T>
              ) : null}
              {check.feedback ? <p>{check.feedback}</p> : null}
              {check.output ? (
                <pre className="max-h-56 w-full overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">
                  {check.output}
                </pre>
              ) : null}
              <LearnDispute
                criterionId={criterionId}
                disputes={node.disputes}
                onDisputeEvidence={onDisputeEvidence}
              />
            </div>
          ) : (
            <T>Not checked</T>
          )}
          {node.fsrs ? (
            <p>{gt`Next review · ${{ date: new Date(node.fsrs.dueAt).toLocaleString() }}`}</p>
          ) : (
            <T>No review scheduled</T>
          )}
          <LearnEvidenceLedger node={node} />
        </section>
      </DialogPanel>
      <DialogFooter>
        <Button onClick={onResume}>
          <T>Resume lesson</T>
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
