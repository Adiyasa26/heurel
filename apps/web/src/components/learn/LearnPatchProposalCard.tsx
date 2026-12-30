import type {
  LearnJournalEntryKind,
  LearnJournalProposal,
  LearnNodeDocument,
  LearnPatchRecord,
} from "@heurel/contracts/learn";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CrosshairIcon,
  GitBranchIcon,
  HistoryIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { use, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { LearnSources } from "./LearnSourceLink";

interface LearnPatchProposalCardProps {
  readonly node: LearnNodeDocument;
  readonly canResolvePatch: boolean;
  readonly busyPatchId: string | null;
  readonly reanchoringPatchId: string | null;
  readonly onResolvePatch: (patchId: string, action: "accept" | "discard" | "revert") => void;
  readonly onStartReanchor: (patch: LearnPatchRecord) => void;
  readonly onCancelReanchor: () => void;
  /** Tutor-proposed Soft Learning Journal entries awaiting Accept or Discard. */
  readonly journalProposals?: ReadonlyArray<LearnJournalProposal>;
  readonly canResolveJournal?: boolean;
  readonly busyJournalId?: string | null;
  readonly onAcceptJournalProposal?: ((proposal: LearnJournalProposal) => void) | undefined;
  readonly onDiscardJournalProposal?: ((proposalId: string) => void) | undefined;
}

function JournalKindBadge({ kind }: { readonly kind: LearnJournalEntryKind }) {
  const gt = useGT();
  switch (kind) {
    case "mission":
      return (
        <Badge size="sm" variant="default">
          {gt({ context: "learning journal entry kind" })`Mission`}
        </Badge>
      );
    case "handoff":
      return (
        <Badge size="sm" variant="secondary">
          {gt({ context: "learning journal entry kind" })`Handoff`}
        </Badge>
      );
    case "insight":
      return (
        <Badge size="sm" variant="info">
          {gt({ context: "learning journal entry kind" })`Insight`}
        </Badge>
      );
  }
}

export function PatchOpBadge({ op }: { readonly op: LearnPatchRecord["op"]["op"] }) {
  const gt = useGT();
  switch (op) {
    case "answer":
      return (
        <Badge size="sm" variant="info">
          {gt({ context: "learn patch operation kind" })`Answer`}
        </Badge>
      );
    case "rewrite":
      return (
        <Badge size="sm" variant="warning">
          {gt({ context: "learn patch operation kind" })`Rewrite`}
        </Badge>
      );
    case "insert":
      return (
        <Badge size="sm" variant="secondary">
          {gt({ context: "learn patch operation kind" })`Insert`}
        </Badge>
      );
    case "split":
      return (
        <Badge size="sm" variant="default">
          <GitBranchIcon />
          {gt({ context: "learn patch operation kind" })`Split`}
        </Badge>
      );
    case "attach":
      return (
        <Badge size="sm" variant="outline">
          {gt({ context: "learn patch operation kind" })`Attach`}
        </Badge>
      );
  }
}

/** Says which of the learner's files or pages a change came from. */
function PatchSource({ sourceId }: { readonly sourceId: LearnPatchRecord["sourceId"] }) {
  const list = use(LearnSources)?.list;
  if (sourceId === undefined || !list) return null;
  const source = list.materials.find((item) => item.sourceId === sourceId);
  return (
    <span className="min-w-0 truncate text-2xs text-muted-foreground">
      {source ? (
        <T>
          From{" "}
          <Var>
            <bdi>{source.name}</bdi>
          </Var>
        </T>
      ) : (
        <T>Source removed</T>
      )}
    </span>
  );
}

export function PatchBodyPreview({
  patch,
  full = false,
}: {
  readonly patch: LearnPatchRecord;
  /** Shows long text whole, for a decision made without the lesson on the screen. */
  readonly full?: boolean;
}) {
  const { op, anchor } = patch;

  if (op.op === "rewrite") {
    return (
      <div className="mt-2 flex flex-col gap-1.5 text-xs">
        {anchor?.text ? (
          <div className="rounded-md border border-destructive/25 bg-destructive/6 px-2.5 py-1.5 font-mono whitespace-pre-wrap text-foreground/85 line-through decoration-destructive/60">
            {anchor.text}
          </div>
        ) : null}
        <div className="rounded-md border border-success/30 bg-success/8 px-2.5 py-1.5 font-mono whitespace-pre-wrap text-foreground">
          {op.replacement}
        </div>
      </div>
    );
  }

  if (op.op === "answer") {
    return (
      <div className="mt-2 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs whitespace-pre-wrap text-foreground/90">
        {op.explanation}
      </div>
    );
  }

  if (op.op === "insert") {
    return (
      <div className="mt-2 flex flex-col gap-1 text-xs">
        <span className="text-2xs text-muted-foreground">
          {op.position === "before" ? <T>Insert before passage</T> : <T>Insert after passage</T>}
        </span>
        <div className="rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 whitespace-pre-wrap text-foreground/90">
          {op.markdown}
        </div>
      </div>
    );
  }

  if (op.op === "split") {
    return (
      <div className="mt-2 flex flex-col gap-1 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">{op.childTitle}</span>
          <span className="font-mono text-2xs text-muted-foreground">#{op.childSlug}</span>
        </div>
        <div
          className={cn(
            "rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 whitespace-pre-wrap text-foreground/85",
            !full && "line-clamp-4",
          )}
        >
          {op.childMaterial}
        </div>
        {op.checkSpec ? (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground/85">
            {op.checkSpec.command}
          </code>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-1 text-xs">
      <div className="font-medium text-foreground">{op.title}</div>
      {op.markdown ? (
        <div
          className={cn(
            "rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 whitespace-pre-wrap text-foreground/85",
            !full && "line-clamp-4",
          )}
        >
          {op.markdown}
        </div>
      ) : null}
      {op.checkSpec ? (
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground/85">
          {op.checkSpec.command}
        </code>
      ) : null}
    </div>
  );
}

export function LearnPatchProposalCard({
  node,
  canResolvePatch,
  busyPatchId,
  reanchoringPatchId,
  onResolvePatch,
  onStartReanchor,
  onCancelReanchor,
  journalProposals = [],
  canResolveJournal = false,
  busyJournalId = null,
  onAcceptJournalProposal,
  onDiscardJournalProposal,
}: LearnPatchProposalCardProps) {
  const gt = useGT();
  const [acceptedOpen, setAcceptedOpen] = useState(false);
  const [orphanedOpen, setOrphanedOpen] = useState(true);

  const hasPending = node.pendingProposals.length > 0;
  const hasJournalProposals = journalProposals.length > 0;
  const hasAccepted = node.activePatches.length > 0;
  const hasOrphaned = node.orphanedPatches.length > 0;

  const { splitPatchId } = node;

  if (
    !hasPending &&
    !hasJournalProposals &&
    !hasAccepted &&
    !hasOrphaned &&
    splitPatchId === undefined
  ) {
    return null;
  }

  const writeDisabledTooltip = gt`Your connection does not have filesystem write permission.`;

  return (
    <section
      aria-label={gt`Overlay patches and proposals`}
      className="flex flex-col gap-3 border-t border-border/70 pt-4"
    >
      {splitPatchId !== undefined ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <p>
            <T>This is an extra lesson that you added. The course does not need it.</T>
          </p>
          {canResolvePatch ? (
            <Button
              disabled={busyPatchId === splitPatchId}
              size="xs"
              variant="outline"
              onClick={() => onResolvePatch(splitPatchId, "revert")}
            >
              <Undo2Icon />
              <T>Remove this lesson</T>
            </Button>
          ) : null}
        </div>
      ) : null}

      {hasPending ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>
                Pending proposals (<Var>{node.pendingProposals.length}</Var>)
              </T>
            </h2>
          </div>
          {node.pendingProposals.map((patch) => {
            const isBusy = busyPatchId === patch.id;
            const acceptButton = (
              <Button
                disabled={!canResolvePatch || isBusy}
                size="xs"
                variant="default"
                onClick={() => onResolvePatch(patch.id, "accept")}
              >
                <CheckIcon />
                <T>Accept</T>
              </Button>
            );
            const discardButton = (
              <Button
                disabled={!canResolvePatch || isBusy}
                size="xs"
                variant="outline"
                onClick={() => onResolvePatch(patch.id, "discard")}
              >
                <Trash2Icon />
                <T>Discard</T>
              </Button>
            );

            return (
              <article
                key={patch.id}
                data-learn-proposal-id={patch.id}
                className="rounded-lg border border-border/80 bg-card/60 p-3 shadow-xs/5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <PatchOpBadge op={patch.op.op} />
                    <span className="min-w-0 text-xs font-medium text-foreground">
                      {patch.summary || gt`Proposed overlay update`}
                    </span>
                    <PatchSource sourceId={patch.sourceId} />
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {canResolvePatch ? (
                      <>
                        {discardButton}
                        {acceptButton}
                      </>
                    ) : (
                      <SharedTooltipTrigger
                        label={writeDisabledTooltip}
                        render={<span>{acceptButton}</span>}
                      />
                    )}
                  </div>
                </div>
                {patch.anchor?.text && patch.op.op !== "rewrite" ? (
                  <blockquote className="mt-2 border-l-2 border-primary/40 pl-2 text-xs text-muted-foreground">
                    “{patch.anchor.text.slice(0, 180)}
                    {patch.anchor.text.length > 180 ? "…" : ""}”
                  </blockquote>
                ) : null}
                {patch.reason ? (
                  <p className="mt-2 text-xs text-muted-foreground">{patch.reason}</p>
                ) : null}
                <PatchBodyPreview patch={patch} />
              </article>
            );
          })}
        </div>
      ) : null}

      {hasJournalProposals ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>
                Journal proposals (<Var>{journalProposals.length}</Var>)
              </T>
            </h2>
          </div>
          {journalProposals.map((proposal) => {
            const isBusy = busyJournalId === proposal.id;
            const acceptButton = (
              <Button
                disabled={!canResolveJournal || isBusy || !onAcceptJournalProposal}
                size="xs"
                variant="default"
                onClick={() => onAcceptJournalProposal?.(proposal)}
              >
                <CheckIcon />
                <T>Accept</T>
              </Button>
            );
            const discardButton = (
              <Button
                disabled={!canResolveJournal || isBusy || !onDiscardJournalProposal}
                size="xs"
                variant="outline"
                onClick={() => onDiscardJournalProposal?.(proposal.id)}
              >
                <Trash2Icon />
                <T>Discard</T>
              </Button>
            );

            return (
              <article
                key={proposal.id}
                data-learn-journal-proposal-id={proposal.id}
                className="rounded-lg border border-border/80 bg-card/60 p-3 shadow-xs/5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <JournalKindBadge kind={proposal.kind} />
                    <span className="min-w-0 text-xs font-medium text-foreground">
                      {proposal.summary || gt`Proposed journal note`}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {canResolveJournal ? (
                      <>
                        {discardButton}
                        {acceptButton}
                      </>
                    ) : (
                      <SharedTooltipTrigger
                        label={writeDisabledTooltip}
                        render={<span>{acceptButton}</span>}
                      />
                    )}
                  </div>
                </div>
                <div className="mt-2 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs whitespace-pre-wrap text-foreground/90">
                  {proposal.text}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {hasOrphaned ? (
        <Collapsible open={orphanedOpen} onOpenChange={setOrphanedOpen}>
          <Alert variant="warning" controlAlignment="first-line">
            <AlertTriangleIcon />
            <AlertTitle>
              <CollapsibleTrigger className="inline-flex items-center gap-1 text-left font-medium">
                {orphanedOpen ? (
                  <ChevronDownIcon className="size-3.5" />
                ) : (
                  <ChevronRightIcon className="size-3.5" />
                )}
                <T>
                  Orphaned overlay patches (<Var>{node.orphanedPatches.length}</Var>)
                </T>
              </CollapsibleTrigger>
            </AlertTitle>
            <AlertDescription>
              <p>
                <T>
                  Upstream material changed and these accepted notes lost their original passage.
                  Re-anchor them onto updated text or discard them.
                </T>
              </p>
              <CollapsiblePanel>
                <div className="mt-2 flex flex-col gap-2">
                  {node.orphanedPatches.map((patch) => {
                    const isBusy = busyPatchId === patch.id;
                    const isReanchoring = reanchoringPatchId === patch.id;
                    return (
                      <div
                        key={patch.id}
                        data-learn-orphaned-id={patch.id}
                        className="rounded-md border border-warning/30 bg-background/80 p-2.5 text-foreground"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <PatchOpBadge op={patch.op.op} />
                            <span className="truncate text-xs font-medium">
                              {patch.summary || gt`Orphaned overlay patch`}
                            </span>
                            <PatchSource sourceId={patch.sourceId} />
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {isReanchoring ? (
                              <Button size="xs" variant="outline" onClick={onCancelReanchor}>
                                <T>Cancel</T>
                              </Button>
                            ) : (
                              <Button
                                disabled={!canResolvePatch || isBusy}
                                size="xs"
                                variant="warning-outline"
                                onClick={() => onStartReanchor(patch)}
                              >
                                <CrosshairIcon />
                                <T>Re-anchor</T>
                              </Button>
                            )}
                            <Button
                              disabled={!canResolvePatch || isBusy}
                              size="xs"
                              variant="outline"
                              onClick={() => onResolvePatch(patch.id, "discard")}
                            >
                              <Trash2Icon />
                              <T>Discard</T>
                            </Button>
                          </div>
                        </div>
                        {patch.anchor?.text ? (
                          <p className="mt-1.5 truncate text-2xs text-muted-foreground">
                            <T>
                              Previous anchor: “<Var>{patch.anchor.text.slice(0, 120)}</Var>”
                            </T>
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </CollapsiblePanel>
            </AlertDescription>
            <AlertAction />
          </Alert>
        </Collapsible>
      ) : null}

      {hasAccepted ? (
        <Collapsible open={acceptedOpen} onOpenChange={setAcceptedOpen}>
          <div className="rounded-lg border border-border/70 bg-muted/20">
            <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <HistoryIcon className="size-3.5" />
                <T>
                  Accepted overlay patches (<Var>{node.activePatches.length}</Var>)
                </T>
              </span>
              {acceptedOpen ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="flex flex-col gap-2 border-t border-border/70 p-2.5">
                {node.activePatches.map((patch) => {
                  const isBusy = busyPatchId === patch.id;
                  return (
                    <div
                      key={patch.id}
                      data-learn-active-patch-id={patch.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/70 px-2.5 py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <PatchOpBadge op={patch.op.op} />
                        <span className="truncate text-xs text-foreground">
                          {patch.summary || gt`Accepted overlay patch`}
                        </span>
                        <PatchSource sourceId={patch.sourceId} />
                      </div>
                      <Button
                        disabled={!canResolvePatch || isBusy}
                        size="xs"
                        variant="outline"
                        onClick={() => onResolvePatch(patch.id, "revert")}
                      >
                        <Undo2Icon />
                        <T>Revert</T>
                      </Button>
                    </div>
                  );
                })}
              </div>
            </CollapsiblePanel>
          </div>
        </Collapsible>
      ) : null}
    </section>
  );
}
