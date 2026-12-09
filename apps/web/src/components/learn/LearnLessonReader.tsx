import type { EnvironmentId } from "@t3tools/contracts";
import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnJournalProposal,
  type LearnNodeDocument,
  type LearnPatchOp,
  type LearnPatchRecord,
  type LearnSelectionAnchor,
  type LearnTreeNodeSummary,
} from "@t3tools/contracts/learn";
import { parseLearnBeats } from "@t3tools/shared/learnBeats";
import { resolveLearnNodeKind } from "@t3tools/shared/learnTree";
import { T, useGT } from "gt-react";
import { LockIcon, RouteIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

import { LearnBeatLesson } from "./LearnBeatLesson";
import { LearnHandsOnCard, type LearnHandsOnCardProps } from "./LearnHandsOnCard";
import { LearnMasteryRule } from "./LearnMasteryRule";
import { LearnMaterialCanvas } from "./LearnMaterialCanvas";
import { LearnPatchProposalCard } from "./LearnPatchProposalCard";
import {
  LearnQuizCanvas,
  type LearnQuizClusterTestOut,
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

  return (
    <section
      aria-label={node?.title ?? gt("Lesson")}
      data-testid="learn-lesson-reader"
      data-kind={kind ?? undefined}
      className="flex min-h-0 flex-1 flex-col bg-background"
    >
      <LearnWidgetResultContext value={onConfirmWidgetResult ?? null}>
        <ScrollArea scrollFade className="min-h-0 flex-1">
          {/* The inset sits inside the scroller so its scrollbar stays on the stage's right edge;
            narrow windows let the details card float over the lesson instead. */}
          <div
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
                beatLesson !== null && beatLesson.beats.length > 0 ? "max-w-6xl" : "max-w-3xl",
              )}
            >
              {node ? (
                <>
                  {blocked ? (
                    <div
                      role="note"
                      data-testid="learn-locked-lesson-banner"
                      className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm"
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
                  {beatLesson !== null && beatLesson.beats.length > 0 ? (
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
                    />
                  )}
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
                    />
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
