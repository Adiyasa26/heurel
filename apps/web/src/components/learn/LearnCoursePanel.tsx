import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnConnectedCourseSource,
  LearnFsrsRating,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { isLearnNodeDone, unmetLearnPrerequisiteChain } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, CircleIcon, LockIcon, RotateCcwIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { cn } from "~/lib/utils";

import type { LearnConnectedBuildsOnLink } from "./learnConnectedCourses.logic";
import { courseNextSlug, ProjectSection, PathSection, MasteryRow } from "./LearnCourseGoal";
import { LearnCourseMaterials } from "./LearnCourseMaterials";
import {
  PracticeQueue,
  LearningJournalSection,
  canRetakePracticeQuiz,
} from "./LearnCoursePractice";
import { isLearnNodeHandsOnEligible } from "./learnHandsOn.logic";
import { useLearnIslandInks } from "./learnIslandInks";
import {
  ExpandedModuleContent,
  ConnectedLessonCard,
  HandsOnButton,
  ClusterMasteryBlock,
} from "./LearnLessonActions";
import { learnIslandMark } from "./learnMapTerrain";
import { buildLearnTreeDisplayRows } from "./learnPane.logic";
import { LearnEvidenceLedger } from "./LearnReflection";
import { isLearnStepUnavailable, type LearnMapResultMark } from "./learnSkillTree.logic";
import { learnReadinessLabel } from "./LearnSkillTreeNode";
import { type LearnCourseWriting, LearnCourseWritingStatus } from "./LearnStagedBuildBar";
import type { CourseMaterials } from "./useLearnCourseMaterials";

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

function courseChapters(tree: LearnTreeSnapshot, gt: ReturnType<typeof useGT>) {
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
  return [...groups].filter(([, group]) => group.nodes.length > 0);
}

function Chapters({
  groups,
  nextChapter,
  ...props
}: LearnCoursePanelProps & {
  readonly nextChapter: string | null;
  readonly groups: ReturnType<typeof courseChapters>;
}) {
  const gt = useGT();
  const { tree, lessonOpen, selected, onOpenLesson, courseWriting } = props;
  const current = lessonOpen ? selected?.slug : courseNextSlug(tree, props);
  const initial = tree.nodes.find((n) => n.slug === current)?.cluster ?? "";
  const [open, setOpen] = useState<string | null>(initial);
  const [prior, setPrior] = useState(current);
  if (prior !== current) {
    setPrior(current);
    setOpen(initial);
  }
  return groups.map(([id, { title, nodes }]) => {
    const done = nodes.filter(isLearnNodeDone).length;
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
            <CheckIcon
              aria-label={gt`Understood`}
              strokeWidth={3}
              className="size-3.5 shrink-0 rounded-full bg-(--course-mark) p-0.5 text-background"
            />
          ) : (
            <small className="text-xs text-muted-foreground">{gt`${{ done }} of ${{ total: nodes.length }}`}</small>
          )}
        </button>
        {nextChapter === id && courseWriting && (
          <LearnCourseWritingStatus
            compact
            writing={courseWriting}
            announce={props.announceWriting ?? true}
          />
        )}
        {open === id && (
          <>
            <div className="learn-chapter-lessons">
              {nodes.map((n) => {
                const state = lessonState(n, gt);
                return (
                  <button
                    type="button"
                    key={n.slug}
                    className={cn(
                      "learn-panel-line",
                      isLearnNodeDone(n) &&
                        current !== n.slug &&
                        "text-muted-foreground hover:text-foreground",
                    )}
                    aria-current={current === n.slug ? "step" : undefined}
                    aria-label={n.title}
                    aria-description={state}
                    onClick={() => onOpenLesson(n.slug)}
                  >
                    <PrerequisiteIcon node={n} current={current === n.slug} />
                    <span dir="auto" className="truncate">
                      {n.title}
                    </span>
                    {isLearnStepUnavailable(n) && <small className="ms-auto">{state}</small>}
                  </button>
                );
              })}
            </div>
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
          </>
        )}
      </div>
    );
  });
}

function PrerequisiteIcon({ node, current }: { node: LearnTreeNodeSummary; current: boolean }) {
  if (current)
    return (
      <span
        aria-hidden="true"
        className="size-3.5 shrink-0 rounded-full border-2 border-primary bg-background"
      />
    );
  const Icon = isLearnNodeDone(node) ? CheckIcon : node.status === "locked" ? LockIcon : CircleIcon;
  return (
    <Icon
      className={cn(
        "size-3.5 shrink-0",
        isLearnNodeDone(node)
          ? "rounded-full bg-(--course-mark) p-0.5 text-background"
          : "text-muted-foreground",
      )}
    />
  );
}

export function LearnCoursePanel(props: LearnCoursePanelProps & { readonly color: number }) {
  const { dark } = useLearnIslandInks();
  const gt = useGT();
  const { tree, selected, lessonOpen, courseWriting, handsOn, materials, onRouteGoalChange } =
    props;
  const [pathOpen, setPathOpen] = useState(false);
  const [showLesson, setShowLesson] = useState(false);
  const groups = courseChapters(tree, gt);
  const nextChapter =
    courseWriting?.state === "planned" && courseWriting.progress?.next.kind === "continue"
      ? (courseWriting.progress.next.cluster?.id ?? "")
      : null;
  const [mastery, setMastery] = useState(false);
  const done = tree.nodes.filter(isLearnNodeDone).length;
  const total = tree.nodes.length;
  const routeSlugs = props.previewingRecommendation ? [] : props.routeSlugs;
  return (
    <div
      data-testid="learn-course-details"
      className="learn-course-details group/details-items"
      style={{ "--course-mark": learnIslandMark(props.color, dark) } as CSSProperties}
    >
      <div className="mx-1.5 mt-3 mb-2 text-xs text-muted-foreground">
        <div className="mb-2 flex h-0.75 gap-0.75" aria-hidden="true">
          {groups.map(([id, { nodes }]) => (
            <span
              key={id}
              className="min-w-0 overflow-hidden rounded-full bg-foreground/15"
              style={{ flex: nodes.length }}
            >
              <span
                className="block h-full bg-(--course-mark)"
                style={{ width: `${(100 * nodes.filter(isLearnNodeDone).length) / nodes.length}%` }}
              />
            </span>
          ))}
        </div>
        {gt`${{ done }} of ${{ total }} understood`}
      </div>
      <ProjectSection {...props} routeChosen={props.routeChosen ?? false} routeSlugs={routeSlugs} />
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
      {courseWriting && !groups.some(([id]) => id === nextChapter) && (
        <section aria-label={gt`Chapter writing`}>
          <LearnCourseWritingStatus
            compact={courseWriting.state === "repair"}
            writing={courseWriting}
            announce={props.announceWriting ?? true}
          />
        </section>
      )}
      {lessonOpen && selected && (
        <section aria-label={gt`Node`}>
          <button
            type="button"
            className="learn-panel-line font-semibold"
            aria-expanded={showLesson}
            data-testid="learn-details-module-toggle"
            onClick={() => setShowLesson(!showLesson)}
          >
            <ChevronDownIcon className={cn("size-3.5 shrink-0", !showLesson && "-rotate-90")} />
            {gt`This lesson · ${{ state: lessonState(selected, gt) }}`}
          </button>
          {showLesson && <LessonActions {...props} />}
        </section>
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
      <Chapters {...props} routeSlugs={routeSlugs} groups={groups} nextChapter={nextChapter} />
      <button
        type="button"
        className="learn-panel-line font-semibold"
        aria-expanded={mastery}
        onClick={() => setMastery(!mastery)}
      >
        <ChevronDownIcon className={cn("size-3.5 shrink-0", !mastery && "-rotate-90")} />
        <T>Mastery</T>
      </button>
      {mastery && <MasteryRow tree={tree} />}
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
