import type { EnvironmentId } from "@t3tools/contracts";
import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnCluster,
  type LearnJournalProposal,
  type LearnNodeDocument,
  type LearnPatchOp,
  type LearnPatchRecord,
  type LearnSelectionAnchor,
  type LearnTreeNodeSummary,
} from "@t3tools/contracts/learn";
import { parseLearnBeats } from "@t3tools/shared/learnBeats";
import { resolveLearnNodeKind } from "@t3tools/shared/learnTree";
import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, LockIcon, RouteIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { LearnBeatLesson } from "./LearnBeatLesson";
import { LearnHandsOnCard, type LearnHandsOnCardProps } from "./LearnHandsOnCard";
import { LearnMasteryRule } from "./LearnMasteryRule";
import { LearnMaterialCanvas } from "./LearnMaterialCanvas";
import { LearnPatchProposalCard } from "./LearnPatchProposalCard";
import { LEARN_CLUSTER_TONES, learnNodeKindMeta, learnReadingMinutes } from "./learnNodeMeta";
import {
  LearnQuizCanvas,
  type LearnQuizClusterTestOut,
  type LearnQuizMiss,
  type LearnQuizResult,
} from "./LearnQuizCanvas";
import { LearnWidgetResultContext, type LearnWidgetResultHandler } from "./learnWidgetResult";
import { type LearnHandsOnSessionView, LearnTwinRepPrompt } from "./notch/LearnHandsOnParts";

export interface LearnLessonReaderProps {
  readonly node: LearnNodeDocument | null;
  readonly loading: boolean;
  readonly workspaceRoot: string;
  readonly environmentId: EnvironmentId | null;
  /** Whether the author's Quick reference starts expanded; the course depth decides. */
  readonly defaultSheetOpen: boolean;
  readonly canProposePatch: boolean;
  readonly canResolvePatch: boolean;
  readonly submittingProposal: boolean;
  readonly busyPatchId: string | null;
  readonly onSelectNode: (slug: string) => void;
  readonly onProposePatch: (input: {
    readonly op: LearnPatchOp;
    readonly anchor: LearnSelectionAnchor;
    readonly summary: string;
  }) => Promise<boolean>;
  readonly onResolvePatch: (patchId: string, action: "accept" | "discard" | "revert") => void;
  readonly onReanchorPatch: (patchId: string, anchor: LearnSelectionAnchor) => Promise<boolean>;
  /** Highlight-to-tutor: hands the selection to a thread in the right sidebar. */
  readonly onAskTutor: ((anchor: LearnSelectionAnchor) => void) | undefined;
  /** "Ask Tutor why" on a missed quiz question. */
  readonly onAskTutorAboutQuiz?: ((miss: LearnQuizMiss) => void) | undefined;
  /** The node's cluster, named in the article's eyebrow. */
  readonly cluster?: LearnCluster | undefined;
  /** The hands-on node that practices this article, offered first in its pager. */
  readonly practiceNode?: Pick<LearnTreeNodeSummary, "slug" | "title"> | undefined;
  /** The step after this one (past its practice node) on the route, or in tree order without one. */
  readonly nextNode?: Pick<LearnTreeNodeSummary, "slug" | "title"> | undefined;
  readonly routeActive?: boolean;
  /** What still blocks this lesson's check; reading it stays open. */
  readonly unmetPrerequisites?: ReadonlyArray<LearnTreeNodeSummary>;
  /** Steps on the route to this lesson, counting the lesson itself. */
  readonly routeStepCount?: number;
  readonly onBuildRoute?: ((slug: string) => void) | undefined;
  /** Room kept clear on the right for the floating details card. */
  readonly insetRight?: number;
  /** Shows the node's cognitiveType mastery rule; off while the details card already shows it. */
  readonly showMasteryRule?: boolean;
  /** Records a graded quiz as the node's check; without it the quiz is practice only. */
  readonly onSubmitQuizResult?: ((result: LearnQuizResult) => void) | undefined;
  readonly submittingQuiz?: boolean;
  /** Optional cluster test-out trigger shown when a diagnostic quiz reaches 90% unassisted. */
  readonly clusterTestOut?: LearnQuizClusterTestOut | undefined;
  /** Tutor-proposed journal notes for this course/node awaiting Accept or Discard. */
  readonly journalProposals?: ReadonlyArray<LearnJournalProposal>;
  readonly canResolveJournal?: boolean;
  readonly busyJournalId?: string | null;
  readonly onAcceptJournalProposal?: ((proposal: LearnJournalProposal) => void) | undefined;
  readonly onDiscardJournalProposal?: ((proposalId: string) => void) | undefined;
  /** Records a learner-confirmed widget result; without it widgets never stage one. */
  readonly onConfirmWidgetResult?: LearnWidgetResultHandler | undefined;
  /** Starts Rep 2 from the lesson, whatever kind of check the module has. */
  readonly twinRep?:
    | Pick<LearnHandsOnSessionView, "canStartTwinRep" | "startingTwinRep" | "startTwinRep">
    | undefined;
  /** The Hands-On Practice card, given only for a module practised in its target app. */
  readonly handsOnCard?:
    | Omit<LearnHandsOnCardProps, "node" | "workspaceRoot" | "environmentId">
    | undefined;
}

/**
 * The selected node on the center stage, by kind: an article is reading only, a quiz adds its
 * quiz, and a hands-on node adds its practice card. The exercise itself happens in the target app.
 */
export function LearnLessonReader({
  node,
  loading,
  workspaceRoot,
  environmentId,
  defaultSheetOpen,
  canProposePatch,
  canResolvePatch,
  submittingProposal,
  busyPatchId,
  onSelectNode,
  onProposePatch,
  onResolvePatch,
  onReanchorPatch,
  onAskTutor,
  onAskTutorAboutQuiz,
  cluster,
  practiceNode,
  nextNode,
  routeActive = false,
  unmetPrerequisites = [],
  routeStepCount = 0,
  onBuildRoute,
  insetRight = 0,
  showMasteryRule = true,
  onSubmitQuizResult,
  submittingQuiz = false,
  clusterTestOut,
  journalProposals = [],
  canResolveJournal = false,
  busyJournalId = null,
  onAcceptJournalProposal,
  onDiscardJournalProposal,
  onConfirmWidgetResult,
  twinRep,
  handsOnCard,
}: LearnLessonReaderProps) {
  const gt = useGT();
  const m = useMessages();
  const contentRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [reanchoringPatch, setReanchoringPatch] = useState<LearnPatchRecord | null>(null);
  // Re-anchoring belongs to one module's orphaned patch; stepping to another module drops it.
  const activeReanchoringPatch =
    reanchoringPatch !== null &&
    node?.orphanedPatches.some((patch) => patch.id === reanchoringPatch.id)
      ? reanchoringPatch
      : null;
  const blocked = node?.status === "locked" && unmetPrerequisites.length > 0;
  const beatLesson = node?.format === "beats" ? parseLearnBeats(node.zoomContent.material) : null;
  const kind = node === null ? null : resolveLearnNodeKind(node);
  const beats = beatLesson !== null && beatLesson.beats.length > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the lesson scroller with a passive listener, painting the hairline at most once a frame
  useEffect(() => {
    const content = contentRef.current;
    const bar = progressRef.current;
    const viewport = content?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!content || !bar || !viewport) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const range = viewport.scrollHeight - viewport.clientHeight;
      bar.style.scale = `${range > 0 ? Math.min(1, viewport.scrollTop / range) : 0} 1`;
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(paint);
    };
    paint();
    viewport.addEventListener("scroll", schedule, { passive: true });
    const stopObserving = observeResize(content, schedule);
    return () => {
      viewport.removeEventListener("scroll", schedule);
      stopObserving();
      cancelAnimationFrame(frame);
    };
  }, []);

  const eyebrow =
    node === null || kind === null
      ? []
      : [
          node.landmark === true
            ? gt("Overview", { $context: "a cluster's opening article" })
            : null,
          cluster?.title ?? null,
          kind === "article"
            ? gt("{minutes} min read", {
                minutes: learnReadingMinutes(node.zoomContent.material),
              })
            : kind === "quiz" && node.quiz
              ? gt("{count, plural, one {{count} question} other {{count} questions}}", {
                  count: node.quiz.questions.length,
                })
              : m(learnNodeKindMeta(node).label),
        ].filter((part) => part !== null);
  const lede = node?.summary?.trim() || node?.zoomContent.cue.trim() || "";

  return (
    <section
      aria-label={node?.title ?? gt("Lesson")}
      data-testid="learn-lesson-reader"
      data-kind={kind ?? undefined}
      className="relative flex min-h-0 flex-1 flex-col bg-background"
    >
      <div
        ref={progressRef}
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 origin-left scale-x-0 bg-primary/75 rtl:origin-right",
          (node === null || beats) && "hidden",
        )}
      />
      <LearnWidgetResultContext value={onConfirmWidgetResult ?? null}>
        <ScrollArea scrollFade className="min-h-0 flex-1">
          {/* The inset sits inside the scroller so its scrollbar stays on the stage's right edge;
            narrow windows let the details card float over the lesson instead. */}
          <div
            ref={contentRef}
            data-testid="learn-lesson-content"
            className="md:pe-(--learn-lesson-inset-right)"
            style={
              insetRight > 0
                ? ({ "--learn-lesson-inset-right": `${insetRight}px` } as CSSProperties)
                : undefined
            }
          >
            <div
              className={cn(
                "mx-auto flex w-full flex-col gap-4 px-6 pt-5 pb-8",
                // Prose keeps a ~64ch measure at its 16.5px body; figures break out to the full column.
                beats ? "max-w-6xl" : "max-w-212 [--learn-measure:40rem]",
              )}
              style={
                beats
                  ? undefined
                  : ({
                      "--learn-quick-check-label": JSON.stringify(gt("Quick check")),
                    } as CSSProperties)
              }
            >
              {node ? (
                <>
                  {blocked ? (
                    <div
                      role="note"
                      data-testid="learn-locked-lesson-banner"
                      className="mx-auto flex w-full max-w-(--learn-measure) flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm"
                    >
                      <div className="flex items-start gap-2">
                        <LockIcon
                          aria-hidden="true"
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        />
                        <p className="min-w-0 text-foreground">
                          <T>
                            Read freely. The check unlocks once you own what this lesson builds on:
                          </T>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 ps-6">
                        {unmetPrerequisites.map((prereq) => (
                          <Button
                            key={prereq.slug}
                            size="xs"
                            variant="outline"
                            onClick={() => onSelectNode(prereq.slug)}
                          >
                            {prereq.title}
                          </Button>
                        ))}
                        {onBuildRoute ? (
                          // The details card, when shown, carries the primary Build route action.
                          <Button
                            size="xs"
                            variant={insetRight > 0 ? "outline" : "default"}
                            onClick={() => onBuildRoute(node.slug)}
                          >
                            <RouteIcon />
                            {gt("Build route ({count} steps)", { count: routeStepCount })}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  {beats ? null : (
                    <header
                      data-testid="learn-article-header"
                      data-landmark={node.landmark === true || undefined}
                      className="mx-auto flex w-full max-w-(--learn-measure) flex-col pt-6 pb-2"
                    >
                      {eyebrow.length > 0 ? (
                        <p
                          data-testid="learn-article-eyebrow"
                          className="flex items-center gap-2 text-2xs font-semibold tracking-wider text-muted-foreground uppercase"
                        >
                          {cluster ? (
                            <span
                              aria-hidden="true"
                              className={cn(
                                "size-1.5 shrink-0 rounded-full",
                                LEARN_CLUSTER_TONES[cluster.color].accent,
                              )}
                            />
                          ) : null}
                          {eyebrow.join(" · ")}
                        </p>
                      ) : null}
                      <h1 className="mt-2.5 text-3xl leading-tight font-bold tracking-tight text-balance text-foreground">
                        {node.title}
                      </h1>
                      {lede ? (
                        <ChatMarkdown
                          inline
                          text={lede}
                          cwd={workspaceRoot}
                          environmentId={environmentId ?? undefined}
                          className="mt-3 block text-lg leading-normal text-pretty text-muted-foreground"
                        />
                      ) : null}
                    </header>
                  )}
                  {beats && beatLesson !== null ? (
                    <LearnBeatLesson
                      // Every module starts at its first beat.
                      key={`${node.courseId}:${node.slug}`}
                      node={node}
                      lesson={beatLesson}
                      cwd={workspaceRoot}
                      environmentId={environmentId}
                    />
                  ) : (
                    <LearnMaterialCanvas
                      node={node}
                      defaultSheetOpen={defaultSheetOpen}
                      cwd={workspaceRoot}
                      environmentId={environmentId}
                      canProposePatch={canProposePatch}
                      reanchoringPatch={activeReanchoringPatch}
                      submittingProposal={submittingProposal}
                      onCancelReanchor={() => setReanchoringPatch(null)}
                      onSelectNode={onSelectNode}
                      onProposePatch={onProposePatch}
                      onReanchorPatch={async (patchId, anchor) => {
                        const done = await onReanchorPatch(patchId, anchor);
                        if (done) setReanchoringPatch(null);
                        return done;
                      }}
                      onAskTutor={onAskTutor}
                      editorial
                    />
                  )}
                  {/* Everything after the material keeps to the prose measure; empty, it takes no gap. */}
                  <div className="mx-auto flex w-full max-w-(--learn-measure) flex-col gap-4 empty:hidden">
                    {showMasteryRule && node.cognitiveType ? (
                      <LearnMasteryRule
                        cognitiveType={node.cognitiveType}
                        status={node.status}
                        lastCheckPassed={node.lastCheck?.passed === true}
                        className="rounded-lg border border-border/70 bg-card/60 px-3 py-2"
                      />
                    ) : null}
                    {kind !== "article" && twinRep && node.twinRep?.assistedPassAt !== undefined ? (
                      <LearnTwinRepPrompt node={node} session={twinRep} />
                    ) : null}
                    {kind === "hands-on" && handsOnCard ? (
                      <LearnHandsOnCard
                        node={node}
                        workspaceRoot={workspaceRoot}
                        environmentId={environmentId}
                        {...handsOnCard}
                      />
                    ) : null}
                    {kind !== "article" && node.quiz && node.quiz.questions.length > 0 ? (
                      <LearnQuizCanvas
                        // A fresh attempt for every module.
                        key={`${node.courseId}:${node.slug}`}
                        quiz={node.quiz}
                        cwd={workspaceRoot}
                        environmentId={environmentId}
                        submitting={submittingQuiz}
                        minPassThreshold={
                          node.cognitiveType === "memory" ? LEARN_MASTERY_QUIZ_THRESHOLD : undefined
                        }
                        clusterTestOut={clusterTestOut}
                        onSubmitQuizResult={onSubmitQuizResult}
                        onAskTutor={onAskTutorAboutQuiz}
                        continueTo={
                          nextNode
                            ? {
                                title: nextNode.title,
                                onContinue: () => onSelectNode(nextNode.slug),
                              }
                            : undefined
                        }
                      />
                    ) : null}
                    {kind === "article" && (practiceNode || nextNode) ? (
                      <nav
                        aria-label={gt("Up next")}
                        data-testid="learn-article-pager"
                        className="mt-6 flex flex-col gap-2.5 border-t border-border/60 pt-6 sm:flex-row"
                      >
                        {practiceNode ? (
                          <PagerLink
                            primary
                            label={gt("Practice this")}
                            title={practiceNode.title}
                            onClick={() => onSelectNode(practiceNode.slug)}
                          />
                        ) : null}
                        {nextNode ? (
                          <PagerLink
                            primary={!practiceNode}
                            label={routeActive ? gt("Continue route") : gt("Up next")}
                            title={nextNode.title}
                            onClick={() => onSelectNode(nextNode.slug)}
                          />
                        ) : null}
                      </nav>
                    ) : null}
                    <LearnPatchProposalCard
                      node={node}
                      canResolvePatch={canResolvePatch}
                      busyPatchId={busyPatchId}
                      reanchoringPatchId={activeReanchoringPatch?.id ?? null}
                      onResolvePatch={onResolvePatch}
                      onStartReanchor={setReanchoringPatch}
                      onCancelReanchor={() => setReanchoringPatch(null)}
                      journalProposals={journalProposals}
                      canResolveJournal={canResolveJournal}
                      busyJournalId={busyJournalId}
                      onAcceptJournalProposal={onAcceptJournalProposal}
                      onDiscardJournalProposal={onDiscardJournalProposal}
                    />
                  </div>
                </>
              ) : loading ? (
                <div className="flex justify-center py-10">
                  <Spinner size="sm" />
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  <T>Select a node on the skill tree to read its lesson.</T>
                </p>
              )}
            </div>
          </div>
        </ScrollArea>
      </LearnWidgetResultContext>
    </section>
  );
}

/** One pager destination: a full-width card, so the next move reads as the obvious one. */
function PagerLink({
  primary = false,
  label,
  title,
  onClick,
}: {
  readonly primary?: boolean;
  readonly label: string;
  readonly title: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-primary={primary || undefined}
      className={cn(
        "group/pager flex min-w-0 flex-1 items-center gap-3 rounded-xl border px-4 py-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        primary
          ? "border-primary/40 bg-primary/6 hover:bg-primary/10"
          : "border-border bg-card/60 hover:bg-accent/40",
      )}
      onClick={onClick}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {label}
        </span>
        <span className="truncate text-sm font-medium text-foreground">{title}</span>
      </span>
      <ArrowRightIcon
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 rtl:rotate-180",
          primary ? "text-primary" : "text-muted-foreground",
        )}
      />
    </button>
  );
}
