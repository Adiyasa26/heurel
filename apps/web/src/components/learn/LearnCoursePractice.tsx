import type {
  LearnFsrsRating,
  LearnJournalEntryKind,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { msg, type Msg, T, useGT, useMessages } from "gt-react";
import {
  BellOffIcon,
  CheckIcon,
  ChevronDownIcon,
  HistoryIcon,
  NotebookPenIcon,
  RotateCcwIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";

import { cn } from "~/lib/utils";

import { LearnNodeStatusIcon } from "./LearnNodeStatus";

import { activeLearnMistakes, isLearnNodeDue, learnDueSlugSet } from "./learnSkillTree.logic";

import type { LearnCoursePanelProps } from "./LearnCoursePanel";

const FIRST_LINE_ICON_CLASS = "flex h-5 shrink-0 items-center self-start";

const RATINGS: ReadonlyArray<{ readonly value: LearnFsrsRating; readonly label: string | Msg }> = [
  { value: 1, label: msg({ context: "spaced review rating: forgot" })`Again` },
  { value: 2, label: msg({ context: "spaced review rating" })`Hard` },
  { value: 3, label: msg({ context: "spaced review rating" })`Good` },
  { value: 4, label: msg({ context: "spaced review rating" })`Easy` },
];

export function canRetakePracticeQuiz(node: LearnTreeNodeSummary) {
  // Procedure and design steps need a real check to clear a mistake.
  if (node.cognitiveType === "procedure" || node.cognitiveType === "design") return false;
  return node.hasQuiz === true && resolveLearnNodeKind(node) !== "article";
}

function PracticeTask({
  title,
  quiz,
  mistake,
  expanded,
  onClick,
  onResolve,
  resolving = false,
}: {
  readonly title: string;
  readonly quiz: boolean;
  readonly mistake?: LearnMistakeEntry;
  readonly expanded?: boolean | undefined;
  readonly onClick: () => void;
  readonly onResolve?: (() => void) | undefined;
  readonly resolving?: boolean;
}) {
  const gt = useGT();
  const dismissed = mistake?.status === "dismissed";
  const split = mistake !== undefined && onResolve !== undefined;
  const task = (
    <ThreadDetailsControl
      part={split ? "primary" : "row"}
      multiline
      aria-expanded={expanded}
      aria-description={dismissed ? gt`Show on map` : undefined}
      onClick={onClick}
    >
      <span className={FIRST_LINE_ICON_CLASS}>
        {dismissed ? (
          <BellOffIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        ) : mistake ? (
          <TriangleAlertIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        ) : (
          <LearnNodeStatusIcon status="due" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere whitespace-normal">
        <span className="leading-5">{title}</span>
        <span className="flex items-center gap-1 text-xs">
          {dismissed ? (
            <span className="font-normal text-muted-foreground">
              <T>Dismissed</T>
            </span>
          ) : quiz ? (
            <T>Retake quiz</T>
          ) : mistake ? (
            <T>Open practice</T>
          ) : (
            <T>Review from memory</T>
          )}
          <ChevronDownIcon
            aria-hidden="true"
            className={cn("size-3.5 text-muted-foreground", !expanded && "-rotate-90")}
          />
        </span>
        {mistake ? (
          <span className="mt-0.5 flex flex-col gap-0.5 text-xs font-normal text-muted-foreground">
            <span>{mistake.summary}</span>
            <span className="flex flex-wrap items-baseline gap-x-1.5">
              <T>Passes without help</T>
              <span className="tabular-nums">{`${mistake.cleanReps} / ${mistake.requiredCleanReps}`}</span>
            </span>
          </span>
        ) : null}
      </span>
    </ThreadDetailsControl>
  );
  if (!split) return task;
  const resolveLabel = dismissed ? <T>Reopen</T> : <T>Dismiss reminder</T>;
  return (
    <div className={THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS}>
      {task}
      <span aria-hidden="true" className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS} />
      <SharedTooltipTrigger
        side="left"
        label={resolveLabel}
        render={
          <ThreadDetailsControl
            part="secondary"
            className="items-start"
            disabled={resolving}
            onClick={onResolve}
          />
        }
      >
        <span className={cn(FIRST_LINE_ICON_CLASS, "mt-1.5")}>
          {dismissed ? (
            <RotateCcwIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          ) : (
            <BellOffIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          )}
        </span>
        <span className="sr-only">{resolveLabel}</span>
      </SharedTooltipTrigger>
    </div>
  );
}

export function PracticeQueue({
  tree,
  nodeDoc,
  canRecordReview,
  canResolveMistake,
  busyId,
  onSelectNode,
  onOpenLesson,
  onRetakeQuiz,
  onRecordReview,
  onResolveMistake,
}: Pick<
  LearnCoursePanelProps,
  | "tree"
  | "nodeDoc"
  | "canRecordReview"
  | "canResolveMistake"
  | "busyId"
  | "onSelectNode"
  | "onOpenLesson"
  | "onRetakeQuiz"
  | "onRecordReview"
  | "onResolveMistake"
>) {
  const gt = useGT();
  const resolve = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [recallSlug, setRecallSlug] = useState<string | null>(null);
  const dueSlugs = learnDueSlugSet(tree);
  const mistakes = activeLearnMistakes(tree);
  const mistakeSlugs = new Set(mistakes.map((mistake) => mistake.nodeSlug));
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const retakeQuiz = onRetakeQuiz ?? onOpenLesson;
  // A single quiz retake handles both a due review and an active mistake.
  const dueNodes = tree.nodes.filter(
    (node) =>
      isLearnNodeDue(node, dueSlugs) &&
      !(mistakeSlugs.has(node.slug) && canRetakePracticeQuiz(node)),
  );
  const dismissed = tree.mistakes?.filter((m) => m.status === "dismissed") ?? [];
  const count = dueNodes.length + mistakes.length;
  if (count === 0 && dismissed.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="learn-details-practice-heading"
      title={gt`Practice Queue`}
      showHeading={false}
    >
      <div className="flex flex-col">
        <ThreadDetailsControl aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <HistoryIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {gt`Practice Queue`}
          </span>
          {count > 0 ? (
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : null}
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {count}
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
          <ul className="flex flex-col gap-1">
            {dueNodes.map((node) => {
              if (canRetakePracticeQuiz(node)) {
                return (
                  <li key={node.slug}>
                    <PracticeTask title={node.title} quiz onClick={() => retakeQuiz(node.slug)} />
                  </li>
                );
              }
              const recalling = recallSlug === node.slug;
              const cue =
                (nodeDoc?.slug === node.slug ? nodeDoc.zoomContent.cue : undefined) ??
                node.cue ??
                null;
              return (
                <li key={node.slug}>
                  <PracticeTask
                    title={node.title}
                    quiz={false}
                    expanded={recalling}
                    onClick={() => {
                      setRecallSlug(recalling ? null : node.slug);
                      if (!recalling) onSelectNode(node.slug);
                    }}
                  />
                  {recalling ? (
                    <div className="flex flex-col gap-1.5 px-2.5 py-1">
                      {cue === null ? (
                        <Spinner size="xs" />
                      ) : (
                        <p className="text-xs wrap-anywhere text-foreground">{cue}</p>
                      )}
                      <span className="text-xs text-muted-foreground">
                        <T>Explain it in your own words, then rate your recall.</T>
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {RATINGS.map((rating) => (
                          <Button
                            key={rating.value}
                            className="flex-1"
                            size="compact"
                            variant="outline"
                            disabled={!canRecordReview || busyId === node.slug}
                            onClick={() => {
                              setRecallSlug(null);
                              onRecordReview(node.slug, rating.value);
                            }}
                          >
                            {resolve(rating.label)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
            {[...mistakes, ...dismissed].map((mistake) => {
              const node = bySlug.get(mistake.nodeSlug);
              const quiz = node !== undefined && canRetakePracticeQuiz(node);
              const isDismissed = mistake.status === "dismissed";
              const open = isDismissed ? onSelectNode : quiz ? retakeQuiz : onOpenLesson;
              return (
                <li key={mistake.id}>
                  <PracticeTask
                    title={node?.title ?? mistake.nodeSlug}
                    quiz={quiz}
                    mistake={mistake}
                    onClick={() => open(mistake.nodeSlug)}
                    onResolve={canResolveMistake ? () => onResolveMistake(mistake) : undefined}
                    resolving={busyId === mistake.id}
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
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

export function LearningJournalSection({
  tree,
  canWriteJournal,
  busyId,
  onSelectNode,
  onAcceptJournalProposal,
  onDiscardJournalProposal,
  onRemoveJournalEntry,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly canWriteJournal: boolean;
  readonly busyId: string | null;
  readonly onSelectNode: (slug: string) => void;
  readonly onAcceptJournalProposal?: ((proposal: LearnJournalProposal) => void) | undefined;
  readonly onDiscardJournalProposal?: ((proposalId: string) => void) | undefined;
  readonly onRemoveJournalEntry?: ((entryId: string) => void) | undefined;
}) {
  const gt = useGT();
  const entries = tree.journal ?? [];
  const proposals = tree.pendingJournalProposals ?? [];
  const [expanded, setExpanded] = useState(false);
  const totalCount = entries.length + proposals.length;
  if (totalCount === 0) return null;
  const titles = new Map(tree.nodes.map((node) => [node.slug, node.title]));

  return (
    <ThreadDetailsSection
      headingId="learn-details-journal-heading"
      title={gt`Learning Journal`}
      showHeading={false}
    >
      <div data-testid="learn-journal-section" className="flex flex-col">
        <ThreadDetailsControl
          aria-expanded={expanded}
          data-testid="learn-journal-toggle"
          onClick={() => setExpanded(!expanded)}
        >
          <NotebookPenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            <T>Learning Journal</T>
          </span>
          {proposals.length > 0 ? (
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
          ) : null}
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {totalCount}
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
          <div className="mx-2.5 divide-y divide-border/50">
            {proposals.map((proposal) => {
              const isBusy = busyId === proposal.id;
              return (
                <article
                  key={proposal.id}
                  data-learn-details-journal-proposal-id={proposal.id}
                  className="flex flex-col gap-1 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <JournalKindBadge kind={proposal.kind} />
                    <span className="text-2xs font-medium text-info-foreground">
                      <T>Proposed</T>
                    </span>
                  </div>
                  <p className="text-xs wrap-anywhere whitespace-pre-wrap text-foreground">
                    {proposal.text}
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!canWriteJournal || isBusy || !onDiscardJournalProposal}
                      onClick={() => onDiscardJournalProposal?.(proposal.id)}
                    >
                      <Trash2Icon />
                      <T>Discard</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      disabled={!canWriteJournal || isBusy || !onAcceptJournalProposal}
                      onClick={() => onAcceptJournalProposal?.(proposal)}
                    >
                      <CheckIcon />
                      <T>Accept</T>
                    </Button>
                  </div>
                </article>
              );
            })}
            {entries.map((entry) => {
              const isBusy = busyId === entry.id;
              return (
                <article
                  key={entry.id}
                  data-learn-journal-entry-id={entry.id}
                  className="flex flex-col gap-1 py-2"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <JournalKindBadge kind={entry.kind} />
                    {onRemoveJournalEntry ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`Remove journal entry`}
                        disabled={!canWriteJournal || isBusy}
                        onClick={() => onRemoveJournalEntry(entry.id)}
                      >
                        <Trash2Icon />
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-xs wrap-anywhere whitespace-pre-wrap text-foreground">
                    {entry.text}
                  </p>
                  {entry.nodeSlug ? (
                    <button
                      type="button"
                      className="self-start text-start text-2xs wrap-anywhere text-muted-foreground hover:text-foreground"
                      onClick={() => onSelectNode(entry.nodeSlug!)}
                    >
                      {titles.get(entry.nodeSlug) ?? entry.nodeSlug}
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

/** Course mastery as one meter row, like the thread details panel's context window. */
