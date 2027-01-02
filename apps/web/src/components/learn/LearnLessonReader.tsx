import { LearnLockedPreview } from "./LearnLockedPreview";
import { LearnVisualPrimitives } from "./LearnVisualPrimitives";
import { LearnWagerCard, type LearnEvidenceActions } from "./LearnWagerCard";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnCluster,
  type LearnJournalProposal,
  type LearnNodeDocument,
  type LearnNodeKind,
  type LearnPatchOp,
  type LearnPatchRecord,
  type LearnSelectionAnchor,
  type LearnTreeNodeSummary,
} from "@heurel/contracts/learn";
import { parseLearnBeats } from "@heurel/shared/learnBeats";
import { isLearnNodeDone, resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  RefreshCwIcon,
  ScaleIcon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { LearnAdaptivePractice } from "./LearnAdaptivePractice";
import { LearnBeatLesson } from "./LearnBeatLesson";
import { LearnHandsOnCard, type LearnHandsOnCardProps } from "./LearnHandsOnCard";
import { learnCheckCriteria } from "./learnHandsOn.logic";
import { LearnMarkdown } from "./LearnMarkdown";
import { LearnMasteryRule } from "./LearnMasteryRule";
import { LearnMaterialCanvas } from "./LearnMaterialCanvas";
import { LearnNodeStatus } from "./LearnNodeStatus";
import { LearnPatchProposalCard } from "./LearnPatchProposalCard";
import { learnNodeKindMeta, learnReadingMinutes } from "./learnNodeMeta";
import {
  LearnQuizCanvas,
  type LearnQuizOpenRequest,
  type LearnQuizClusterTestOut,
  type LearnQuizMiss,
  type LearnQuizResult,
} from "./LearnQuizCanvas";
import { LearnUnlockedChips } from "./LearnUnlockedChips";
import type { LearnNotes } from "./useLearnNotes";
import type { LearnSimplifier } from "./useLearnSimplifications";
import { LearnWidgetResultContext, type LearnWidgetResultHandler } from "./learnWidgetResult";
import { type LearnHandsOnSessionView, LearnTwinRepPrompt } from "./notch/LearnHandsOnParts";

import { LearnKnownIdeaCard } from "./LearnKnownIdeaCard";
import type { useLearnKnownIdea } from "./useLearnKnownIdea";
import { useLessonLayout } from "./useLessonLayout";
import { LessonStepNav } from "./LearnLessonActions";

export interface LearnLessonReaderProps extends LearnEvidenceActions {
  readonly slug?: string | undefined;
  readonly chapter?: readonly LearnTreeNodeSummary[] | undefined;
  readonly stepSlugs?: readonly string[];
  readonly sidebarOpen?: boolean;
  readonly overlay?: boolean;
  readonly onPaneWidth?: (width: number) => void;
  readonly knownIdea?: ReturnType<typeof useLearnKnownIdea>;
  readonly lessonTools?: ReactNode;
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
  readonly onRewriteSelection?:
    | ((anchor: LearnSelectionAnchor, instruction: string) => void)
    | undefined;
  readonly onAskTutor: ((anchor: LearnSelectionAnchor) => void) | undefined;
  /** The learner's cards on this lesson, or null where it cannot have any. */
  readonly notes?: LearnNotes | null;
  /** The simpler parts of this lesson, or null where it cannot have any. */
  readonly simplifier?: LearnSimplifier | null;
  /** "Ask Tutor why" on a missed quiz question. */
  readonly onAskTutorAboutQuiz?: ((miss: LearnQuizMiss) => void) | undefined;
  /** The node's cluster, named in the article's eyebrow. */
  readonly cluster?: LearnCluster | undefined;
  /** The hands-on node that practices this article; it leads the pager when core or on the route. */
  readonly practice?:
    | (Pick<LearnTreeNodeSummary, "slug" | "title"> & { readonly leads: boolean })
    | undefined;
  /** The article a hands-on node practices, offered for a reread. */
  readonly companion?: Pick<LearnTreeNodeSummary, "slug" | "title"> | undefined;
  /** Continue: the one next step, the same one the map and route name. */
  readonly next?:
    | (Pick<LearnTreeNodeSummary, "slug" | "title"> & { readonly kind: LearnNodeKind })
    | undefined;
  readonly routeActive?: boolean;
  /** This node's place on the active route. */
  readonly routeStep?: { readonly current: number; readonly total: number } | undefined;
  /** Runs before any pager move; leaving an article this way marks it read. */
  readonly onMoveOn?: (() => void) | undefined;
  readonly onBackToMap?: (() => void) | undefined;
  /** Nodes the latest pass on this node opened. */
  readonly unlocked?: ReadonlyArray<Pick<LearnTreeNodeSummary, "slug" | "title">>;
  /** What a locked quiz waits on; its attempts are practice runs until then. */
  readonly practiceRunAfter?: string | undefined;
  readonly unlockCheck?: ReactNode;
  readonly unmetPrerequisites?: ReadonlyArray<LearnTreeNodeSummary>;
  /** The course compiler rejected this lesson: it still reads, flagged until a repair lands. */
  readonly needsRepair?: boolean;
  /** Set when sources disagree about what this lesson teaches. */
  readonly disagreement?: { readonly count: number; readonly review: () => void } | undefined;
  /** Records a graded quiz as the node's check; without it the quiz is practice only. */
  readonly onSubmitQuizResult?: ((result: LearnQuizResult) => void) | undefined;
  readonly submittingQuiz?: boolean;
  /** Brings this node's quiz into view, on one of its past attempts or on the Quiz tab. */
  readonly quizOpenRequest?: LearnQuizOpenRequest | undefined;
  readonly onQuizOpenRequestHandled?: ((seq: number) => void) | undefined;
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
  /** Runs the lesson's current check or jumps to its quiz when the check changed since pass. */
  readonly onRecheck?: (() => void) | undefined;
  readonly rechecking?: boolean | undefined;
  /** The Hands-On Practice card, given only for a module practised in its target app. */
  readonly handsOnCard?:
    | Omit<LearnHandsOnCardProps, "node" | "workspaceRoot" | "environmentId">
    | undefined;
}

/**
 * The selected node on the center stage, by kind: an article is reading only, a quiz adds its
 * quiz, and a hands-on node adds its practice card. The exercise itself happens in the target app.
 */
export function LearnLessonReader(props: LearnLessonReaderProps) {
  const pendingStepRef = useRef<{ slug: string; direction: string | null } | null>(null);
  // A fresh page per node resets scrolling and the quiz attempt, but keeps the step that opened it.
  return <LessonPage {...props} key={props.slug} pendingStepRef={pendingStepRef} />;
}

function LessonPage({
  pendingStepRef,
  slug,
  chapter,
  stepSlugs = [],
  sidebarOpen = false,
  overlay = false,
  onPaneWidth,
  lessonTools,
  knownIdea,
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
  onRecordWager,
  onDisputeEvidence,
  onAskTutor,
  onRewriteSelection,
  notes = null,
  simplifier = null,
  onAskTutorAboutQuiz,
  cluster,
  practice,
  companion,
  next,
  routeActive = false,
  routeStep,
  onMoveOn,
  onBackToMap,
  unlocked = [],
  practiceRunAfter,
  unmetPrerequisites = [],
  unlockCheck,
  needsRepair = false,
  disagreement,
  onSubmitQuizResult,
  submittingQuiz = false,
  quizOpenRequest,
  onQuizOpenRequestHandled,
  clusterTestOut,
  journalProposals = [],
  canResolveJournal = false,
  busyJournalId = null,
  onAcceptJournalProposal,
  onDiscardJournalProposal,
  onConfirmWidgetResult,
  twinRep,
  onRecheck,
  rechecking = false,
  handsOnCard,
}: LearnLessonReaderProps & {
  pendingStepRef: React.RefObject<{ slug: string; direction: string | null } | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const contentRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [rail, setRail] = useState<HTMLElement | null>(null);
  const [reanchoringPatch, setReanchoringPatch] = useState<LearnPatchRecord | null>(null);
  // Re-anchoring belongs to one module's orphaned patch; stepping to another module drops it.
  const activeReanchoringPatch =
    reanchoringPatch !== null &&
    node?.orphanedPatches.some((patch) => patch.id === reanchoringPatch.id)
      ? reanchoringPatch
      : null;
  const wager = node?.wager ?? node?.assessmentCapability?.wager;
  const beatLesson = node?.format === "beats" ? parseLearnBeats(node.zoomContent.material) : null;
  const kind = node === null ? null : resolveLearnNodeKind(node);
  const beats = beatLesson !== null && beatLesson.beats.length > 0;
  const hasMargin = useLessonLayout(pageRef, sidebarOpen, overlay, beats ? 1152 : 704, onPaneWidth);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- follows the lesson scroller with a passive listener, painting the hairline at most once a frame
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

  const nav = (footer: boolean) =>
    slug ? (
      <LessonStepNav
        pendingStepRef={pendingStepRef}
        ready={node !== null}
        slug={slug}
        stepSlugs={stepSlugs}
        onSelectNode={onSelectNode}
        footer={footer}
      />
    ) : null;
  const count = node?.pendingProposals.length ?? 0;
  const lessonNotes =
    notes && node
      ? {
          ...notes,
          review: { patches: node.pendingProposals, canResolvePatch, busyPatchId, onResolvePatch },
        }
      : notes;
  const showsRail =
    hasMargin &&
    !beats &&
    notes !== null &&
    (count > 0 ||
      notes.notes.length > 0 ||
      notes.questions.some(({ noteId }) => noteId === undefined));

  const minutes = node === null ? 0 : learnReadingMinutes(node.zoomContent.material);
  const eyebrow =
    node === null || kind === null
      ? []
      : [
          node.landmark === true ? gt({ context: "a cluster's opening article" })`Overview` : null,
          cluster?.title ?? null,
          routeStep
            ? gt`Step ${{ current: routeStep.current }} of ${{ total: routeStep.total }}`
            : m(learnNodeKindMeta(node).label),
          // One minute is every micro article, so it says nothing.
          kind === "article" && minutes >= 2 ? gt`${{ minutes }} min read` : null,
          kind === "quiz" && node.quiz
            ? gt`${plural({ count: node.quiz.questions.length }, { one: part`${{ count: node.quiz.questions.length }} question`, other: part`${{ count: node.quiz.questions.length }} questions` })}`
            : null,
        ].filter((part) => part !== null);
  const summary = node?.summary?.trim() ?? "";
  const cue = node?.zoomContent.cue.trim() ?? "";
  const lede = summary || cue;
  const done = node !== null && isLearnNodeDone(node);
  const recheckCriteria =
    node?.lastRecheckFailure === undefined
      ? []
      : learnCheckCriteria({
          lastCheck: node.lastRecheckFailure,
          lastCheckCriteria: node.lastRecheckFailureCriteria,
        });
  const showRecheckBanner =
    node !== null &&
    (node.status === "owned" || node.status === "assisted") &&
    (node.checkChangedSincePass === true || node.lastRecheckFailure !== undefined);
  const moveOn = (slug: string) => {
    onMoveOn?.();
    onSelectNode(slug);
  };

  return (
    <section
      aria-label={node?.title ?? gt`Lesson`}
      data-slot="learn-reader"
      data-testid="learn-lesson-reader"
      data-kind={kind ?? undefined}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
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
        <ScrollArea className="min-h-0 flex-1">
          <div ref={contentRef} data-testid="learn-lesson-content">
            <div ref={pageRef} className="flex items-stretch pb-14">
              <div
                tabIndex={-1}
                data-slot="learn-page"
                className="learn-notebook-paper outline-none flex w-full min-w-0 shrink-0 flex-col gap-4 rounded-2xl bg-card px-5 pt-8.5 pb-11 wrap-anywhere [--learn-measure:36rem]"
                style={
                  beats
                    ? undefined
                    : ({
                        "--learn-quick-check-label": JSON.stringify(gt`Quick check`),
                      } as CSSProperties)
                }
              >
                {(!node || beats || node.status === "locked") && (
                  <div className="mx-auto flex w-full max-w-(--learn-measure) justify-end">
                    {nav(false)}
                  </div>
                )}
                {count > 0 && (
                  <div className="mx-auto w-full max-w-(--learn-measure)">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        const first = node?.pendingProposals[0];
                        const key = Array.from(
                          pageRef.current?.querySelectorAll<HTMLElement>("[data-passage-key]") ??
                            [],
                        ).find((el) => el.dataset.passageKey === first?.id);
                        if (key) {
                          key.scrollIntoView({ block: "center" });
                          key.click();
                        } else
                          pageRef.current
                            ?.querySelector("[data-learn-proposal-id]")
                            ?.scrollIntoView({ block: "center" });
                      }}
                    >{gt`${plural({ count }, { one: part`${{ count }} change to review`, other: part`${{ count }} changes to review` })}`}</Button>
                  </div>
                )}
                {node?.status === "locked" ? (
                  <LearnLockedPreview
                    node={node}
                    unmetPrerequisites={unmetPrerequisites}
                    onSelectNode={onSelectNode}
                    onBackToMap={onBackToMap}
                    unlockCheck={unlockCheck}
                  />
                ) : node ? (
                  <>
                    {beats ? null : (
                      <header
                        data-testid="learn-article-header"
                        data-landmark={node.landmark === true || undefined}
                        className="mx-auto flex w-full max-w-(--learn-measure) flex-col border-b-3 border-double pb-5 mb-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          {eyebrow.length > 0 ? (
                            <p
                              data-testid="learn-article-eyebrow"
                              className="flex min-w-0 items-center gap-2 text-2xs font-semibold tracking-wider text-muted-foreground uppercase"
                            >
                              {chapter && chapter.length > 1 && chapter.length <= 8 && (
                                <span
                                  aria-hidden="true"
                                  className="hidden shrink-0 items-center sm:flex"
                                >
                                  {chapter.map((item) => (
                                    <span
                                      key={item.slug}
                                      className={cn(
                                        "size-2.5 rounded-full border border-muted-foreground not-first:ml-3 not-first:before:relative not-first:before:top-1 not-first:before:right-3.5 not-first:before:block not-first:before:w-3 not-first:before:border-t not-first:before:border-muted-foreground/60",
                                        isLearnNodeDone(item) && "border-warning bg-warning",
                                        item.slug === slug &&
                                          "border-2 border-primary ring-2 ring-primary/30",
                                      )}
                                    />
                                  ))}
                                </span>
                              )}
                              <span dir="auto">{eyebrow.join(" · ")}</span>
                            </p>
                          ) : null}
                          {nav(false)}
                        </div>
                        <h1
                          dir="auto"
                          className="learn-article-title mt-2.5 font-learn-display text-balance text-foreground"
                        >
                          {node.title}
                        </h1>
                        {lede ? (
                          <LearnMarkdown
                            inline
                            text={lede}
                            cwd={workspaceRoot}
                            environmentId={environmentId ?? undefined}
                            className="learn-article-lede mt-3 block font-learn-display italic leading-normal text-pretty text-muted-foreground"
                          />
                        ) : null}
                      </header>
                    )}
                    {knownIdea && (knownIdea.offer || knownIdea.notice) ? (
                      <LearnKnownIdeaCard key={slug} idea={knownIdea} />
                    ) : null}
                    {showRecheckBanner && node ? (
                      <div
                        role="region"
                        aria-label={gt`Recheck updated lesson check`}
                        data-testid="learn-check-changed-banner"
                        className="mx-auto flex w-full max-w-(--learn-measure) flex-col gap-2.5 rounded-xl border border-warning/40 bg-warning/6 px-4 py-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <LearnNodeStatus
                              status={node.status === "owned" ? "owned" : "assisted"}
                            />
                            {node.checkChangedSincePass ? (
                              <Badge
                                size="control"
                                variant="warning"
                                data-testid="learn-header-check-changed"
                              >
                                <T>Changed since you passed</T>
                              </Badge>
                            ) : null}
                          </div>
                          {onRecheck ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={rechecking}
                              data-testid="learn-recheck-button"
                              onClick={onRecheck}
                            >
                              {rechecking ? (
                                <Spinner size="xs" />
                              ) : (
                                <RefreshCwIcon aria-hidden="true" className="size-3.5" />
                              )}
                              <T>Recheck</T>
                            </Button>
                          ) : null}
                        </div>
                        {node.lastRecheckFailure ? (
                          <div
                            role="status"
                            data-testid="learn-recheck-failure"
                            className="flex flex-col gap-1.5 rounded-lg border border-destructive/30 bg-background/80 px-3 py-2 text-xs"
                          >
                            <p className="font-medium text-destructive">
                              <T>Recheck did not pass yet. Your previous pass is still kept.</T>
                            </p>
                            {recheckCriteria.length > 0 ? (
                              <ul className="flex flex-col gap-1">
                                {recheckCriteria.map((criterion) => (
                                  <li
                                    key={`${criterion.label}:${criterion.passed ? "p" : "f"}`}
                                    className="flex items-start gap-1.5"
                                  >
                                    {criterion.passed ? (
                                      <CheckCircle2Icon
                                        aria-label={gt`Passed`}
                                        className="mt-0.5 size-3.5 shrink-0 text-success"
                                      />
                                    ) : (
                                      <XCircleIcon
                                        aria-label={gt`Failed`}
                                        className="mt-0.5 size-3.5 shrink-0 text-destructive"
                                      />
                                    )}
                                    <span className="min-w-0">
                                      {criterion.label}
                                      {criterion.detail ? `: ${criterion.detail}` : ""}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            ) : node.lastRecheckFailure.feedback?.trim() ? (
                              <p className="text-muted-foreground">
                                {node.lastRecheckFailure.feedback.trim()}
                              </p>
                            ) : node.lastRecheckFailure.output.trim().length > 0 ? (
                              <p className="line-clamp-4 font-mono whitespace-pre-line text-muted-foreground">
                                {node.lastRecheckFailure.output.trim()}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {needsRepair ? (
                      <div
                        role="note"
                        data-testid="learn-needs-repair-banner"
                        className="mx-auto flex w-full max-w-(--learn-measure) items-center gap-1.5 rounded-xl border border-warning/40 bg-warning/8 px-4 py-2.5 text-sm text-warning-foreground"
                      >
                        <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
                        <T>
                          This lesson needs repair. You can read it, but parts may be wrong until
                          the course is fixed.
                        </T>
                      </div>
                    ) : null}
                    {disagreement ? (
                      <div className="mx-auto w-full max-w-(--learn-measure)">
                        <Button size="xs" variant="outline" onClick={disagreement.review}>
                          <ScaleIcon />
                          {disagreement.count === 1 ? (
                            <T>2 sources disagree on this topic</T>
                          ) : (
                            gt`Sources disagree on this topic: ${{ count: disagreement.count }}`
                          )}
                        </Button>
                      </div>
                    ) : null}
                    {lessonTools}
                    {wager ? (
                      <LearnWagerCard
                        key={wager.id}
                        wager={wager}
                        evidence={node.evidence}
                        disputes={node.disputes}
                        onRecordWager={onRecordWager}
                        onDisputeEvidence={onDisputeEvidence}
                      />
                    ) : null}
                    {beats && beatLesson !== null ? (
                      <LearnBeatLesson
                        // Every module starts at its first beat.
                        key={`beats:${node.courseId}:${node.slug}`}
                        node={node}
                        lesson={beatLesson}
                        cwd={workspaceRoot}
                        environmentId={environmentId}
                        notes={lessonNotes}
                        simplifier={simplifier}
                        onAskTutor={onAskTutor}
                      />
                    ) : (
                      <LearnMaterialCanvas
                        node={node}
                        notes={lessonNotes}
                        simplifier={simplifier}
                        hasMargin={hasMargin}
                        rail={showsRail ? rail : null}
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
                        onRewriteSelection={onRewriteSelection}
                        editorial
                      />
                    )}
                    {!beats ? (
                      <LearnVisualPrimitives
                        specs={node.visualPrimitives ?? node.assessmentCapability?.visualPrimitives}
                      />
                    ) : null}
                    {/* Everything after the material keeps to the prose measure; empty, it takes no gap. */}
                    <div className="mx-auto flex w-full max-w-(--learn-measure) flex-col gap-4 empty:hidden">
                      {kind === "article" && summary && cue ? (
                        <p
                          data-testid="learn-article-keep"
                          className="text-sm text-muted-foreground"
                        >
                          {gt`Keep this · ${{ cue }}`}
                        </p>
                      ) : null}
                      {node.hasCheck && node.cognitiveType && kind !== "hands-on" ? (
                        <LearnMasteryRule
                          cognitiveType={node.cognitiveType}
                          status={node.status}
                          lastCheckPassed={node.lastCheck?.passed === true}
                          className="rounded-lg border border-border/70 bg-card/60 px-3 py-2"
                        />
                      ) : null}
                      {kind !== "article" && node.hasCheck ? (
                        <LearnAdaptivePractice
                          node={node}
                          courseTargetApp={handsOnCard?.courseTargetApp}
                          environmentId={environmentId}
                          workspaceRoot={workspaceRoot}
                        />
                      ) : null}
                      {kind !== "article" &&
                      twinRep &&
                      node.twinRep?.assistedPassAt !== undefined ? (
                        <LearnTwinRepPrompt node={node} session={twinRep} />
                      ) : null}
                      {kind === "hands-on" && handsOnCard ? (
                        <LearnHandsOnCard
                          key={`${node.courseId}:${node.slug}`}
                          node={node}
                          workspaceRoot={workspaceRoot}
                          environmentId={environmentId}
                          {...handsOnCard}
                        />
                      ) : null}
                      {kind === "hands-on" && done ? (
                        <LearnUnlockedChips nodes={unlocked} onOpenNode={onSelectNode} />
                      ) : null}
                      {/* A practice node earns its rule once there is a pass to measure against. */}
                      {node.hasCheck &&
                      node.cognitiveType &&
                      kind === "hands-on" &&
                      (done || node.lastCheck?.passed === true) ? (
                        <LearnMasteryRule
                          cognitiveType={node.cognitiveType}
                          status={node.status}
                          lastCheckPassed={node.lastCheck?.passed === true}
                          className="rounded-lg border border-border/70 bg-card/60 px-3 py-2"
                        />
                      ) : null}
                      {kind !== "article" && node.quiz && node.quiz.questions.length > 0 ? (
                        <LearnQuizCanvas
                          key={`${node.courseId}:${node.slug}:${node.assessmentCapability?.assessmentRevision ?? ""}`}
                          quiz={node.quiz}
                          cwd={workspaceRoot}
                          environmentId={environmentId}
                          submitting={submittingQuiz}
                          minPassThreshold={
                            node.cognitiveType === "memory" || node.cognitiveType === "concept"
                              ? LEARN_MASTERY_QUIZ_THRESHOLD
                              : undefined
                          }
                          clusterTestOut={clusterTestOut}
                          onSubmitQuizResult={onSubmitQuizResult}
                          onAskTutor={onAskTutorAboutQuiz}
                          autoFocus={kind === "quiz"}
                          status={node.status}
                          practiceRunAfter={practiceRunAfter}
                          unlocked={unlocked}
                          onOpenNode={onSelectNode}
                          attempts={node.quizAttempts}
                          openRequest={quizOpenRequest}
                          onOpenRequestHandled={onQuizOpenRequestHandled}
                          continueTo={
                            next
                              ? { title: next.title, onContinue: () => moveOn(next.slug) }
                              : undefined
                          }
                        />
                      ) : null}
                      {practice || companion || next || onBackToMap ? (
                        <nav
                          aria-label={gt`Up next`}
                          data-testid="learn-lesson-pager"
                          className="mt-6 flex flex-col gap-3 border-t border-border/60 pt-6"
                        >
                          {practice || companion || next ? (
                            <div className="flex flex-col gap-2.5 sm:flex-row">
                              {practice ? (
                                <PagerLink
                                  primary={practice.leads}
                                  label={practice.leads ? gt`Your turn` : gt`Optional practice`}
                                  title={practice.title}
                                  onClick={() => moveOn(practice.slug)}
                                />
                              ) : null}
                              {companion ? (
                                <PagerLink
                                  label={gt({
                                    context: "go back to the article a practice step drills",
                                  })`Reread`}
                                  title={companion.title}
                                  onClick={() => moveOn(companion.slug)}
                                />
                              ) : null}
                              {next ? (
                                <PagerLink
                                  primary={kind === "article" ? !practice?.leads : done}
                                  label={
                                    next.kind === "quiz"
                                      ? gt({
                                          context: "a short quiz on the learning route",
                                        })`Check-in`
                                      : next.kind === "hands-on"
                                        ? gt`Your turn`
                                        : routeActive
                                          ? gt`Continue route`
                                          : gt`Up next`
                                  }
                                  title={next.title}
                                  onClick={() => moveOn(next.slug)}
                                />
                              ) : null}
                            </div>
                          ) : null}
                          {onBackToMap ? (
                            <SharedTooltipTrigger
                              label={gt`Back to map (${{ shortcut: "Esc" }})`}
                              render={
                                <Button
                                  size="sm"
                                  variant="ghost-muted"
                                  className="self-start"
                                  data-testid="learn-back-to-map"
                                  aria-keyshortcuts="Escape"
                                  onClick={() => {
                                    onMoveOn?.();
                                    onBackToMap();
                                  }}
                                />
                              }
                            >
                              <T>Back to map</T>
                            </SharedTooltipTrigger>
                          ) : null}
                        </nav>
                      ) : null}
                      <LearnPatchProposalCard
                        node={notes && count ? { ...node, pendingProposals: [] } : node}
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
                    <T>Select a step on the map to read it.</T>
                  </p>
                )}
                <div className="mx-auto flex w-full max-w-(--learn-measure) justify-end">
                  {nav(true)}
                </div>
              </div>
              {showsRail ? (
                <aside
                  ref={setRail}
                  aria-label={gt`Your cards`}
                  data-testid="learn-margin-rail"
                  className="relative ml-[12px] w-[288px] shrink-0"
                />
              ) : null}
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
          : "border-border bg-card/60 hover:bg-control-hover",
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
