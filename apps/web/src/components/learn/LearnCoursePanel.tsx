import { Button } from "../ui/button";
import { LearnCourseMaterials } from "./LearnCourseMaterials";
import type { CourseMaterials } from "./useLearnCourseMaterials";
import { LearnEvidenceLedger } from "./LearnReflection";
import { type LearnCourseWriting, LearnCourseWritingStatus } from "./LearnStagedBuildBar";
import type {
  LearnConnectedCourseSource,
  LearnFsrsRating,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  isLearnNodeDone,
  learnContinueSlug,
  unmetLearnPrerequisiteChain,
} from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, CircleIcon, LockIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";

import { cn } from "~/lib/utils";
import type { LearnConnectedBuildsOnLink } from "./learnConnectedCourses.logic";

import { isLearnNodeHandsOnEligible } from "./learnHandsOn.logic";

import { isLearnStepUnavailable, type LearnMapResultMark } from "./learnSkillTree.logic";

import {
  ExpandedModuleContent,
  ConnectedLessonCard,
  HandsOnButton,
  ClusterMasteryBlock,
} from "./LearnLessonActions";
import {
  PracticeQueue,
  LearningJournalSection,
  canRetakePracticeQuiz,
} from "./LearnCoursePractice";
import { ProjectSection, PathSection, MasteryRow } from "./LearnCourseGoal";

import { learnReadinessLabel } from "./LearnSkillTreeNode";
import { buildLearnTreeDisplayRows } from "./learnPane.logic";
export interface SelectedConnectedLessonDetails {
  readonly sourceId: string;
  readonly courseTitle: string;
  readonly slug: string;
  readonly title: string;
  readonly written: boolean;
  /** Undefined while the connected course is still unchecked (`source === "unchecked"`). */
  readonly resultMark: LearnMapResultMark | undefined;
  readonly resultsAt: string | undefined;
  readonly source: LearnConnectedCourseSource;
  readonly workspaceRoot: string | undefined;
  /** Live slug in the connected course, null when deleted there, undefined while unchecked/unavailable. */
  readonly liveSlug: string | null | undefined;
  readonly computerLabel: string | null;
  readonly onOpenInCourse: () => void;
}

export interface LearnCoursePanelProps {
  readonly materials: CourseMaterials;
  readonly tree: LearnTreeSnapshot;
  readonly selected: LearnTreeNodeSummary | null;
  /** Selected lesson from a connected course on the map (kept apart from `selected`). */
  readonly selectedConnected?: SelectedConnectedLessonDetails | null | undefined;
  /** Optional connected lessons this own lesson builds on (informational, never a lock). */
  readonly buildsOnLinks?: ReadonlyArray<LearnConnectedBuildsOnLink> | undefined;
  readonly onSelectBuildsOn?: ((link: LearnConnectedBuildsOnLink) => void) | undefined;
  readonly nodeDoc: LearnNodeDocument | null;
  readonly lessonOpen: boolean;
  readonly onAskTutorAboutNode: (() => void) | undefined;
  /** Where "Open in" opens the selected node: its exercise file, else the course folder. */
  readonly openIn?:
    | { readonly environmentId: EnvironmentId; readonly workspaceRoot: string }
    | undefined;
  readonly onOpenQuizAttempt?: ((nodeSlug: string, ranAt: string) => void) | undefined;
  readonly onRetakeQuiz?: ((slug: string) => void) | undefined;
  readonly canRecordReview: boolean;
  readonly canResolveMistake: boolean;
  readonly busyId: string | null;
  readonly onSelectNode: (slug: string) => void;
  readonly onOpenLesson: (slug: string) => void;
  readonly onRecordReview: (slug: string, rating: LearnFsrsRating) => void;
  readonly onResolveMistake: (mistake: LearnMistakeEntry) => void;
  /** Soft Learning Journal permissions and actions (`.heurel-learn/journal.md`). */
  readonly canWriteJournal?: boolean | undefined;
  readonly onAcceptJournalProposal?: ((proposal: LearnJournalProposal) => void) | undefined;
  readonly onDiscardJournalProposal?: ((proposalId: string) => void) | undefined;
  readonly onRemoveJournalEntry?: ((entryId: string) => void) | undefined;
  /** Reversible cluster test-out permissions and actions. */
  readonly canRedoCluster?: boolean | undefined;
  readonly onRedoCluster?: ((clusterId: string) => void) | undefined;
  readonly routeGoalSlug?: string | null;
  readonly savedRouteName: string | null;
  readonly onRouteGoalChange?: ((slug: string) => void) | undefined;
  readonly onExploreSidePath: (slug: string) => void;
  /** The displayed path can preview a recommendation before the learner chooses it. */
  readonly previewingRecommendation?: boolean;
  readonly routeSlugs: ReadonlyArray<string>;
  /** The learner chose this route, so it goes on after an early final project. */
  readonly routeChosen?: boolean | undefined;
  /** A course still being written in chapters; null once every lesson is written. */
  readonly courseWriting?: LearnCourseWriting | null | undefined;
  /** Set false when the enclosing workspace renders the single course-level live region. */
  readonly announceWriting?: boolean | undefined;
  /** Filters the map to due reviews; without it the welcome back offers no reviews first. */
  readonly onShowDueReviews?: (() => void) | undefined;
  /** Opens the optional course pretest ("Check what I know") from the course details menu. */
  readonly onOpenPretest?: (() => void) | undefined;
  /** Live desktop Hands-On overlay toggle for the selected module. */
  readonly handsOn?:
    | {
        readonly active: boolean;
        readonly activeNodeSlug: string | null;
        readonly activeNodeTitle: string | null;
        readonly onStart: () => void;
        readonly onStop: () => void;
        /** Reopens a browser's closed Hands-On preview while its session keeps running. */
        readonly onShow?: (() => void) | undefined;
      }
    | undefined;
}

export function LessonActions(props: LearnCoursePanelProps) {
  const {
    selected,
    tree,
    nodeDoc,
    lessonOpen,
    selectedConnected,
    onOpenQuizAttempt,
    onRetakeQuiz,
    courseWriting,
  } = props;
  if (selectedConnected && !lessonOpen) return <ConnectedLessonCard lesson={selectedConnected} />;
  if (!selected) return null;
  const doc = nodeDoc?.slug === selected.slug ? nodeDoc : null;
  return (
    <>
      <ExpandedModuleContent
        {...props}
        selected={selected}
        onSelectNode={props.onOpenLesson}
        doc={doc}
        unmet={unmetLearnPrerequisiteChain(tree.nodes, selected)}
        courseWriting={courseWriting ?? null}
      />
      {!lessonOpen &&
        courseWriting?.progress?.next.slugs.includes(selected.slug) &&
        courseWriting.serverBacked && (
          <LearnCourseWritingStatus writing={courseWriting} announce={false} />
        )}
      {canRetakePracticeQuiz(selected) &&
        onRetakeQuiz &&
        selected.status !== "locked" &&
        !isLearnStepUnavailable(selected) && (
          <ThreadDetailsControl onClick={() => onRetakeQuiz(selected.slug)}>
            <RotateCcwIcon className="size-4" />
            <T>Retake quiz</T>
          </ThreadDetailsControl>
        )}
      <LearnEvidenceLedger node={doc} onOpenQuizAttempt={onOpenQuizAttempt} />
    </>
  );
}
function lessonState(node: LearnTreeNodeSummary, gt: ReturnType<typeof useGT>) {
  return (
    (node.readiness !== "ready" ? learnReadinessLabel(node, gt) : null) ??
    (node.status === "locked"
      ? gt`Locked`
      : node.status === "owned"
        ? gt`Mastered`
        : node.status === "assisted" || node.status === "verified"
          ? gt`Assisted`
          : isLearnNodeDone(node)
            ? gt`Read`
            : gt`Ready`)
  );
}
function Chapters(props: LearnCoursePanelProps) {
  const gt = useGT();
  const { tree, lessonOpen, selected, onOpenLesson, courseWriting } = props;
  const current = lessonOpen ? selected?.slug : learnContinueSlug(tree);
  const groups = new Map(
    (tree.clusters ?? []).map((c) => [
      c.id,
      { title: c.title, nodes: [] as LearnTreeNodeSummary[] },
    ]),
  );
  for (const { node } of buildLearnTreeDisplayRows(tree.nodes, null)) {
    const key = node.cluster ?? "";
    if (!groups.has(key)) groups.set(key, { title: key || gt`Lessons`, nodes: [] });
    groups.get(key)!.nodes.push(node);
  }
  const initial = tree.nodes.find((n) => n.slug === current)?.cluster ?? "";
  const [open, setOpen] = useState<string | null>(initial);
  const [prior, setPrior] = useState(current);
  if (prior !== current) {
    setPrior(current);
    setOpen(initial);
  }
  return [...groups].map(([id, { title, nodes }]) => {
    if (!nodes.length) return null;
    const done = nodes.filter(isLearnNodeDone).length;
    const writing = nodes.some((n) => courseWriting?.progress?.next.slugs.includes(n.slug));
    return (
      <div key={id} className="[content-visibility:auto] [contain-intrinsic-size:auto_34px]">
        <button
          type="button"
          className="learn-panel-line"
          aria-expanded={open === id}
          onClick={() => setOpen(open === id ? null : id)}
        >
          <ChevronDownIcon className={cn("size-3.5 shrink-0", open !== id && "-rotate-90")} />
          <b dir="auto" className="flex-1 truncate text-start font-semibold">
            {title}
          </b>
          {done === nodes.length ? (
            <CheckIcon aria-label={gt`Understood`} className="size-4 text-primary" />
          ) : (
            <small className="text-xs text-muted-foreground">{gt`${{ done }} of ${{ total: nodes.length }}`}</small>
          )}
        </button>
        {open === id && (
          <>
            {nodes.map((n) => {
              const state = lessonState(n, gt);
              return (
                <button
                  type="button"
                  key={n.slug}
                  className="learn-panel-line aria-current:bg-control-selected"
                  aria-current={current === n.slug ? "step" : undefined}
                  aria-label={n.title}
                  aria-description={state}
                  onClick={() => onOpenLesson(n.slug)}
                >
                  <PrerequisiteIcon node={n} />
                  <span dir="auto" className="truncate">
                    {n.title}
                  </span>
                  {isLearnStepUnavailable(n) && <small className="ms-auto">{state}</small>}
                </button>
              );
            })}
            <ClusterMasteryBlock
              lessonOpen={false}
              tree={tree}
              clusterId={id}
              clusterTitle={title}
              selectedSlug=""
              canRedoCluster={props.canRedoCluster ?? false}
              busy={props.busyId === id}
              onOpenLesson={onOpenLesson}
              onRedoCluster={props.onRedoCluster}
            />
            {writing && courseWriting && (
              <div className="flex flex-wrap gap-1 px-2">
                {[courseWriting.primaryAction, courseWriting.quietAction].map(
                  (action) =>
                    action && (
                      <Button
                        key={action.ariaLabel}
                        size="xs"
                        variant="outline"
                        aria-label={action.ariaLabel}
                        disabled={action.disabled}
                        onClick={action.onClick}
                      >
                        {action.label}
                      </Button>
                    ),
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  });
}
function PrerequisiteIcon({ node }: { node: LearnTreeNodeSummary }) {
  const Icon = isLearnNodeDone(node) ? CheckIcon : node.status === "locked" ? LockIcon : CircleIcon;
  return (
    <Icon
      className={cn(
        "size-3.5 shrink-0",
        isLearnNodeDone(node)
          ? "rounded-full bg-primary p-0.5 text-primary-foreground"
          : "text-muted-foreground",
      )}
    />
  );
}
export function LearnCoursePanel(props: LearnCoursePanelProps) {
  const gt = useGT();
  const { tree, selected, lessonOpen, courseWriting, handsOn, materials, onRouteGoalChange } =
    props;
  const [pathOpen, setPathOpen] = useState(false);
  const [showLesson, setShowLesson] = useState(false);
  const done = tree.nodes.filter(isLearnNodeDone).length;
  const total = tree.nodes.length;
  return (
    <div data-testid="learn-course-details" className="group/details-items">
      <div className="mx-2 mt-3 mb-1 text-xs text-muted-foreground">
        <div className="mb-2 h-1 overflow-hidden rounded bg-foreground/15">
          <div
            className="h-full bg-primary"
            style={{ width: `${(100 * done) / Math.max(1, total)}%` }}
          />
        </div>
        {gt`${{ done }} of ${{ total }} understood`}
      </div>
      <ProjectSection
        {...props}
        routeChosen={props.routeChosen ?? false}
        routeSlugs={props.previewingRecommendation ? [] : props.routeSlugs}
      />
      {handsOn?.active && (
        <HandsOnButton
          handsOn={handsOn}
          selectedSlug={selected?.slug ?? ""}
          locked={selected?.status === "locked"}
          eligible={
            lessonOpen && !!selected && isLearnNodeHandsOnEligible(tree, selected, props.nodeDoc)
          }
        />
      )}
      {courseWriting && (
        <ThreadDetailsSection
          headingId="learn-details-writing-heading"
          title={gt`Chapter writing`}
          showHeading={false}
        >
          <LearnCourseWritingStatus
            writing={courseWriting}
            announce={props.announceWriting ?? true}
          />
        </ThreadDetailsSection>
      )}
      {lessonOpen && selected && (
        <ThreadDetailsSection
          headingId="learn-details-module-heading"
          title={gt`Node`}
          showHeading={false}
        >
          <ThreadDetailsControl
            aria-expanded={showLesson}
            data-testid="learn-details-module-toggle"
            onClick={() => setShowLesson(!showLesson)}
          >
            <ChevronDownIcon className={cn("size-4", !showLesson && "-rotate-90")} />
            {gt`This lesson · ${{ state: lessonState(selected, gt) }}`}
          </ThreadDetailsControl>
          {showLesson && <LessonActions {...props} />}
        </ThreadDetailsSection>
      )}
      {onRouteGoalChange && (
        <PathSection
          {...props}
          onRouteGoalChange={onRouteGoalChange}
          routeGoalSlug={props.routeGoalSlug ?? null}
          expanded={pathOpen}
          onToggle={() => setPathOpen(!pathOpen)}
        />
      )}
      <Chapters {...props} />
      <details className="px-2 py-2">
        <summary className="cursor-pointer">
          <T>Mastery</T>
        </summary>
        <MasteryRow tree={tree} />
      </details>
      <PracticeQueue {...props} />
      <LearningJournalSection
        {...props}
        onSelectNode={props.onOpenLesson}
        canWriteJournal={props.canWriteJournal ?? false}
      />
      <LearnCourseMaterials
        key={JSON.stringify([materials.environmentId, materials.courseUid])}
        state={materials}
        collapsible
      />
    </div>
  );
}
