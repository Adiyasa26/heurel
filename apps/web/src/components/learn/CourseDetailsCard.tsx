import { LearnCourseMaterials } from "./LearnCourseMaterials";
import type { CourseMaterials } from "./useLearnCourseMaterials";
import { LearnEvidenceLedger } from "./LearnReflection";
import {
  type LearnCourseWriting,
  LearnCourseWritingIndicator,
  LearnCourseWritingStatus,
  LearnStepWritingStatus,
} from "./LearnStagedBuildBar";
import type {
  LearnCheckVerifier,
  LearnCognitiveType,
  LearnConnectedCourseSource,
  LearnFsrsRating,
  LearnJournalEntryKind,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  learnContinueSlug,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  unmetLearnPrerequisiteChain,
  unmetLearnPrerequisites,
  skippedLearnSlugs,
} from "@heurel/shared/learnTree";
import { msg, type Msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  BellOffIcon,
  BookOpenIcon,
  BoxIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  FastForwardIcon,
  GraduationCapIcon,
  HistoryIcon,
  LayersIcon,
  ListChecksIcon,
  LockIcon,
  NotebookPenIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  RouteIcon,
  SquareIcon,
  Trash2Icon,
  TriangleAlertIcon,
  SquareArrowOutUpRightIcon,
  XCircleIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import type { LearnConnectedBuildsOnLink } from "./learnConnectedCourses.logic";

import {
  isLearnCheckPassing,
  latestMainCheck,
  ungradedCheck,
  isLearnNodeHandsOnEligible,
  isFigmaSvgExportExercise,
  isLearnNativeAppExercise,
  learnCheckCriteria,
  learnTwinRepCheckCriteria,
} from "./learnHandsOn.logic";
import {
  findLearnCluster,
  LEARN_CLUSTER_TONES,
  LEARN_NODE_ICONS,
  learnNodeKindMeta,
} from "./learnNodeMeta";
import { LearnNodeStatus, LearnNodeStatusIcon } from "./LearnNodeStatus";
import { LearnMasteryRule } from "./LearnMasteryRule";
import { useLearnShortcutLabel } from "./learnShortcuts";
import { LearnUngradedLabel } from "./LearnUngradedLabel";
import { LearnNativeAppOpenLabel, useOpenLearnExercise } from "./notch/LearnHandsOnParts";
import {
  activeLearnMistakes,
  estimateLearnRouteMinutes,
  isLearnNodeDue,
  isLearnStepUnavailable,
  learnDueSlugSet,
  type LearnMapResultMark,
  learnNodeVisual,
  learnPathSuggestions,
  summarizeLearnSkillTree,
} from "./learnSkillTree.logic";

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

// Matches the thread details panel's related-thread list.
const CHECK_LIST_INITIAL_COUNT = 6;
const CHECK_LIST_PAGE_COUNT = 12;
const NEEDS_FIRST_INITIAL_COUNT = 2;
const NEEDS_FIRST_PAGE_COUNT = 6;
const RESUME_AFTER_MS = 8 * 60 * 60 * 1000;
const GREETED_STORAGE_KEY = "heurel:learn-map-greeted";
const FIRST_LINE_ICON_CLASS = "flex h-5 shrink-0 items-center self-start";

const RATINGS: ReadonlyArray<{ readonly value: LearnFsrsRating; readonly label: string | Msg }> = [
  { value: 1, label: msg({ context: "spaced review rating: forgot" })`Again` },
  { value: 2, label: msg({ context: "spaced review rating" })`Hard` },
  { value: 3, label: msg({ context: "spaced review rating" })`Good` },
  { value: 4, label: msg({ context: "spaced review rating" })`Easy` },
];

function readGreeted(): string | null {
  try {
    return window.localStorage.getItem(GREETED_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeGreeted(key: string) {
  try {
    window.localStorage.setItem(GREETED_STORAGE_KEY, key);
  } catch {
    // A blocked or full store only means the welcome shows again.
  }
}

/** The last session's node, when the learner comes back after a long break this viewer hasn't greeted. */
function readResume(tree: LearnTreeSnapshot, now: number) {
  const handoff = tree.lastSessionHandoff;
  if (handoff === undefined) return null;
  const at = Date.parse(handoff.updatedAt);
  if (!Number.isFinite(at) || now - at <= RESUME_AFTER_MS) return null;
  const key = `${tree.courseId}@${handoff.updatedAt}`;
  if (readGreeted() === key) return null;
  return { courseId: tree.courseId, slug: handoff.nodeSlug, key };
}

export interface CourseDetailsCardProps {
  readonly materials: CourseMaterials;
  readonly mapMode: "path" | "graph";
  readonly mapControlsRef?: Ref<HTMLDivElement>;
  readonly mapFooterRef?: Ref<HTMLDivElement>;
  readonly graphControlsRef?: Ref<HTMLDivElement>;
  readonly enrichment?: ReactNode;
  readonly tree: LearnTreeSnapshot;
  readonly selected: LearnTreeNodeSummary | null;
  /** Selected lesson from a connected course on the map (kept apart from `selected`). */
  readonly selectedConnected?: SelectedConnectedLessonDetails | null | undefined;
  /** Optional connected lessons this own lesson builds on (informational, never a lock). */
  readonly buildsOnLinks?: ReadonlyArray<LearnConnectedBuildsOnLink> | undefined;
  readonly onSelectBuildsOn?: ((link: LearnConnectedBuildsOnLink) => void) | undefined;
  readonly nodeDoc: LearnNodeDocument | null;
  /** While the lesson is on screen, the card carries its step and back controls. */
  readonly lessonOpen: boolean;
  /** The modules Prev and Next step through: the active route's steps, else the whole course. */
  readonly stepSlugs?: ReadonlyArray<string>;
  readonly onBackToTree?: (() => void) | undefined;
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

/**
 * A floating card over the stage, laid out like the thread details panel: the course and its
 * route, the selected module, its check list, and mastery.
 */
export function CourseDetailsCard({
  materials,
  mapMode,
  mapControlsRef,
  mapFooterRef,
  graphControlsRef,
  enrichment,
  tree,
  selected,
  selectedConnected = null,
  buildsOnLinks,
  onSelectBuildsOn,
  nodeDoc,
  lessonOpen,
  stepSlugs = [],
  onBackToTree,
  onAskTutorAboutNode,
  openIn,
  onOpenQuizAttempt,
  onRetakeQuiz,
  canRecordReview,
  canResolveMistake,
  busyId,
  onSelectNode,
  onOpenLesson,
  onRecordReview,
  onResolveMistake,
  canWriteJournal = false,
  onAcceptJournalProposal,
  onDiscardJournalProposal,
  onRemoveJournalEntry,
  canRedoCluster = false,
  onRedoCluster,
  routeGoalSlug = null,
  savedRouteName,
  onExploreSidePath,
  previewingRecommendation = false,
  onRouteGoalChange,
  routeSlugs,
  routeChosen = false,
  onShowDueReviews,
  onOpenPretest,
  handsOn,
  courseWriting = null,
  announceWriting = true,
}: CourseDetailsCardProps) {
  const gt = useGT();
  const [projectOpen, setProjectOpen] = useState(false);
  const [pathOpen, setPathOpen] = useState(true);
  const [moduleOpen, setModuleOpen] = useState(true);

  const doc = nodeDoc !== null && nodeDoc.slug === selected?.slug ? nodeDoc : null;
  const unmet = selected ? unmetLearnPrerequisiteChain(tree.nodes, selected) : [];

  return (
    <aside
      aria-label={gt`Course details`}
      data-slot="learn-course-details"
      data-testid="learn-course-details"
      className="dropdown-glass isolate contain-paint absolute top-3 right-3 z-10 grid max-h-[calc(100%-1.5rem)] w-[288px] max-w-[calc(100%-1.5rem)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden rounded-2xl"
    >
      <ScrollArea scrollFade observeContent className="min-h-0">
        <div className="group/details-items">
          {!lessonOpen ? (
            <>
              {mapMode === "graph" ? (
                <div ref={mapControlsRef} className="border-b border-border/65 empty:hidden" />
              ) : null}
              <ProjectSection
                separated={mapMode === "graph"}
                enrichment={enrichment}
                tree={tree}
                onOpenLesson={onOpenLesson}
                routeSlugs={previewingRecommendation ? [] : routeSlugs}
                routeChosen={routeChosen}
                onRouteGoalChange={onRouteGoalChange}
                onShowDueReviews={onShowDueReviews}
                onOpenPretest={onOpenPretest}
                courseWriting={courseWriting}
                announceWriting={announceWriting}
                expanded={projectOpen}
                onToggle={() => setProjectOpen((open) => !open)}
              />
              {mapMode === "path" && onRouteGoalChange ? (
                <PathSection
                  tree={tree}
                  onSelectNode={onSelectNode}
                  routeGoalSlug={routeGoalSlug}
                  routeSlugs={routeSlugs}
                  savedRouteName={savedRouteName}
                  previewingRecommendation={previewingRecommendation}
                  onExploreSidePath={onExploreSidePath}
                  onRouteGoalChange={onRouteGoalChange}
                  expanded={pathOpen}
                  onToggle={() => setPathOpen((open) => !open)}
                />
              ) : null}
            </>
          ) : null}
          {lessonOpen && courseWriting !== null ? (
            <ThreadDetailsSection
              headingId="learn-details-writing-heading"
              title={gt`Chapter writing`}
              showHeading={false}
            >
              <LearnCourseWritingStatus writing={courseWriting} announce={announceWriting} />
            </ThreadDetailsSection>
          ) : null}
          {lessonOpen || mapMode === "path" || selected !== null || selectedConnected !== null ? (
            <ModuleSection
              tree={tree}
              selected={selected}
              selectedConnected={selectedConnected}
              buildsOnLinks={buildsOnLinks}
              onSelectBuildsOn={onSelectBuildsOn}
              doc={doc}
              unmet={unmet}
              lessonOpen={lessonOpen}
              onBackToTree={onBackToTree}
              onAskTutorAboutNode={onAskTutorAboutNode}
              openIn={openIn}
              onSelectNode={onSelectNode}
              onOpenLesson={onOpenLesson}
              handsOn={handsOn}
              canRedoCluster={canRedoCluster}
              busyId={busyId}
              onRedoCluster={onRedoCluster}
              courseWriting={courseWriting}
              expanded={lessonOpen || moduleOpen}
              onToggle={() => setModuleOpen((open) => !open)}
            />
          ) : null}
          <LearnCourseMaterials
            key={JSON.stringify([materials.environmentId, materials.courseUid])}
            state={materials}
          />
          {!lessonOpen ? (
            <>
              {mapMode === "graph" ? (
                <LearnEvidenceLedger node={doc} onOpenQuizAttempt={onOpenQuizAttempt} />
              ) : null}
              <PracticeQueue
                tree={tree}
                nodeDoc={nodeDoc}
                onRetakeQuiz={onRetakeQuiz}
                canRecordReview={canRecordReview}
                canResolveMistake={canResolveMistake}
                busyId={busyId}
                onSelectNode={onSelectNode}
                onOpenLesson={onOpenLesson}
                onRecordReview={onRecordReview}
                onResolveMistake={onResolveMistake}
              />
              {mapMode === "graph" ? (
                <>
                  {/* Graph settings and Connections land here, under the practice queue. */}
                  <div ref={graphControlsRef} className="border-t border-border/65 empty:hidden" />
                  <LearningJournalSection
                    tree={tree}
                    canWriteJournal={canWriteJournal}
                    busyId={busyId}
                    onSelectNode={onSelectNode}
                    onAcceptJournalProposal={onAcceptJournalProposal}
                    onDiscardJournalProposal={onDiscardJournalProposal}
                    onRemoveJournalEntry={onRemoveJournalEntry}
                  />
                </>
              ) : null}
            </>
          ) : null}
          {lessonOpen && selected !== null && stepSlugs.includes(selected.slug) ? (
            <ThreadDetailsSection
              headingId="learn-details-lesson-steps-heading"
              title={gt({ context: "the steps of the open route or course" })`Steps`}
              showHeading={false}
            >
              <div className="px-1">
                <LessonStepNav
                  slug={selected.slug}
                  stepSlugs={stepSlugs}
                  onSelectNode={onSelectNode}
                />
              </div>
            </ThreadDetailsSection>
          ) : null}
        </div>
      </ScrollArea>
      {!lessonOpen ? <div ref={mapFooterRef} /> : null}
    </aside>
  );
}

function ProjectSection({
  separated,
  enrichment,
  tree,
  onOpenLesson,
  routeSlugs,
  routeChosen,
  onRouteGoalChange,
  onShowDueReviews,
  onOpenPretest,
  courseWriting,
  announceWriting,
  expanded,
  onToggle,
}: Pick<
  CourseDetailsCardProps,
  | "enrichment"
  | "tree"
  | "onOpenLesson"
  | "onRouteGoalChange"
  | "onShowDueReviews"
  | "onOpenPretest"
> & {
  readonly routeSlugs: ReadonlyArray<string>;
  readonly routeChosen: boolean;
  readonly courseWriting: LearnCourseWriting | null;
  readonly announceWriting: boolean;
  readonly separated: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const [resume, setResume] = useState(() => readResume(tree, Date.now()));
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const nodesOf = (slugs: ReadonlyArray<string>) =>
    slugs.flatMap((slug) => {
      const node = bySlug.get(slug);
      return node === undefined ? [] : [node];
    });
  const routeSteps = nodesOf(routeSlugs);
  const routing = routeSteps.length > 0;
  const routeComplete = routing && routeSteps.every(isLearnNodeDone);
  const recommendedGoal = resolveLearnRecommendedGoal(tree.nodes, tree.recommendedGoal);
  const recommendedSteps =
    recommendedGoal === null ? [] : nodesOf(buildLearnRouteSlugs(tree.nodes, recommendedGoal));
  const recommendedLeft = recommendedSteps.filter((node) => !isLearnNodeDone(node));
  const nextSlug = learnContinueSlug(routing && routeChosen ? { nodes: tree.nodes } : tree, {
    routeSlugs: routing ? routeSlugs : undefined,
  });
  const next = nextSlug === null ? undefined : bySlug.get(nextSlug);
  const handoffNode = tree.lastSessionHandoff
    ? bySlug.get(tree.lastSessionHandoff.nodeSlug)
    : undefined;
  const lastNode = resume?.courseId === tree.courseId ? bySlug.get(resume.slug) : undefined;
  const dueCount = summarizeLearnSkillTree(tree).due;
  const primary =
    next === undefined || routeComplete
      ? null
      : routing
        ? gt`Up next: ${{ title: next.title }}`
        : recommendedLeft.length === 0
          ? null
          : recommendedLeft.length < recommendedSteps.length || lastNode !== undefined
            ? gt`Continue: ${{ title: next.title }}`
            : gt`Start: ${{ title: next.title }}`;
  const takeNextStep = () => {
    if (next === undefined) return;
    setResume(null);
    if (!routing && recommendedGoal !== null && !tree.routes?.active)
      onRouteGoalChange?.(recommendedGoal);
    onOpenLesson(next.slug);
  };

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- remembers in this viewer's storage that the welcome back was shown, so it greets once per break
  useEffect(() => {
    if (resume !== null && expanded) writeGreeted(resume.key);
  }, [resume, expanded]);

  return (
    <ThreadDetailsSection
      separated={separated}
      headingId="learn-details-project-heading"
      title={gt`Project`}
      showHeading={false}
    >
      <div className="flex flex-col">
        <ThreadDetailsControl
          aria-expanded={expanded}
          data-testid="learn-details-project-toggle"
          onClick={onToggle}
        >
          <LayersIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            <T>Project</T>
          </span>
          {!expanded && courseWriting !== null ? (
            <LearnCourseWritingIndicator writing={courseWriting} />
          ) : null}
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
          <>
            <h2 className="px-2.5 pt-2 pb-1 text-sm leading-snug font-semibold wrap-anywhere text-foreground">
              {tree.title}
            </h2>
            {courseWriting !== null ? (
              <LearnCourseWritingStatus writing={courseWriting} announce={announceWriting} />
            ) : null}
            {primary !== null ? (
              <div className="flex flex-col">
                {lastNode !== undefined ? (
                  <span
                    data-testid="learn-details-welcome"
                    className="truncate px-2.5 text-xs text-muted-foreground"
                  >
                    {gt`Welcome back · Last time: ${{ title: lastNode.title }} (${{ state: progressWord(lastNode, gt) }})`}
                  </span>
                ) : null}
                <ThreadDetailsControl data-testid="learn-details-next" onClick={takeNextStep}>
                  <PlayIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                  <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                    {primary}
                  </span>
                </ThreadDetailsControl>
                {handoffNode &&
                !isLearnNodeDone(handoffNode) &&
                handoffNode.slug !== next?.slug &&
                handoffNode.slug !== lastNode?.slug ? (
                  <SharedTooltipTrigger
                    side="left"
                    label={tree.lastSessionHandoff?.summary}
                    disabled={!tree.lastSessionHandoff?.summary}
                    render={<ThreadDetailsControl onClick={() => onOpenLesson(handoffNode.slug)} />}
                  >
                    <HistoryIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                    <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                      {gt`Resume ${{ title: handoffNode.title }}`}
                    </span>
                  </SharedTooltipTrigger>
                ) : null}
                {lastNode !== undefined && dueCount > 0 && onShowDueReviews ? (
                  <ThreadDetailsControl
                    onClick={() => {
                      setResume(null);
                      onShowDueReviews();
                    }}
                  >
                    <LearnNodeStatusIcon status="due" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                    <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                      {gt`${plural({ count: dueCount }, { "=1": "1 quick review first", other: part`${{ count: dueCount }} quick reviews first` })} · ${{ minutes: Math.max(1, Math.round(dueCount / 2)) }} min`}
                    </span>
                  </ThreadDetailsControl>
                ) : null}
              </div>
            ) : null}
            <MasteryRow tree={tree} />
            {onOpenPretest ? (
              <ThreadDetailsControl
                data-testid="learn-details-open-pretest"
                onClick={onOpenPretest}
              >
                <ListChecksIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                  <T>Check what I know</T>
                </span>
              </ThreadDetailsControl>
            ) : null}
            {enrichment}
          </>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

const PATH_SUGGESTIONS_INITIAL_COUNT = 3;

function PathSection({
  tree,
  onSelectNode,
  routeGoalSlug,
  routeSlugs,
  savedRouteName,
  previewingRecommendation,
  onRouteGoalChange,
  onExploreSidePath,
  expanded,
  onToggle,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "onSelectNode"
  | "routeSlugs"
  | "savedRouteName"
  | "previewingRecommendation"
  | "onExploreSidePath"
> & {
  readonly routeGoalSlug: string | null;
  readonly onRouteGoalChange: (slug: string) => void;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const nodesOf = (slugs: ReadonlyArray<string>) =>
    slugs.flatMap((slug) => {
      const node = bySlug.get(slug);
      return node === undefined ? [] : [node];
    });
  const titleOf = (slug: string) => bySlug.get(slug)?.title ?? slug;
  const routeSteps = nodesOf(routeSlugs);
  const routeFocusSlug = routeGoalSlug ?? routeSteps.at(-1)?.slug;
  const routeDone = routeSteps.filter(isLearnNodeDone).length;
  const routeComplete = routeSteps.length > 0 && routeDone === routeSteps.length;
  const suggestions = expanded ? learnPathSuggestions(tree) : [];
  const currentIndex =
    savedRouteName === null
      ? suggestions.findIndex(({ goalSlug }) => goalSlug === routeGoalSlug)
      : -1;
  const paths = suggestions.map(({ goalSlug, clusterTitle, steps }, index) => ({
    key: goalSlug,
    goalSlug,
    goalTitle: titleOf(goalSlug),
    steps,
    current: index === currentIndex,
    title:
      clusterTitle === null ? <T>Recommended path</T> : gt`Focus on ${{ cluster: clusterTitle }}`,
  }));
  if (routeFocusSlug && currentIndex === -1) {
    paths.unshift({
      key: "active:" + routeFocusSlug,
      goalSlug: routeFocusSlug,
      goalTitle: savedRouteName && routeGoalSlug ? titleOf(routeGoalSlug) : "",
      steps: routeSlugs,
      current: true,
      title: savedRouteName ?? gt`Route to ${{ title: titleOf(routeFocusSlug) }}`,
    });
  }
  const initialCount =
    currentIndex >= PATH_SUGGESTIONS_INITIAL_COUNT
      ? PATH_SUGGESTIONS_INITIAL_COUNT - 1
      : PATH_SUGGESTIONS_INITIAL_COUNT;
  const visiblePaths = showAll
    ? paths
    : paths.filter((path, index) => index < initialCount || path.current);
  const sidePaths = routeComplete
    ? tree.nodes.filter(
        (node) =>
          resolveLearnNodeRole(node) === "side" &&
          node.status !== "locked" &&
          !isLearnNodeDone(node),
      )
    : [];
  if (routeSteps.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="learn-details-path-heading"
      title={gt({ context: "a learning path through the course map" })`Path`}
      showHeading={false}
    >
      <div className="flex flex-col">
        <ThreadDetailsControl
          aria-expanded={expanded}
          data-testid="learn-details-path-toggle"
          onClick={onToggle}
        >
          <RouteIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            <T context="a learning path through the course map">Path</T>
          </span>
          {!expanded ? (
            <>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
              <span className="shrink-0 text-xs font-normal text-primary tabular-nums">
                {`${routeDone} / ${routeSteps.length}`}
              </span>
            </>
          ) : null}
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
          <div data-testid="learn-path-suggestions" className="flex flex-col gap-0.5">
            {visiblePaths.map(({ key, goalSlug, goalTitle, steps, current, title }) => {
              const left = current ? [] : nodesOf(steps).filter((node) => !isLearnNodeDone(node));
              const completed = current ? routeComplete : left.length === 0;
              const Icon = completed ? CircleCheckIcon : RouteIcon;
              const focusGoal = current && !previewingRecommendation;
              return (
                <div key={key} className="flex flex-col">
                  <div
                    className={cn(
                      "group/path flex rounded-lg",
                      current &&
                        "bg-primary/[0.07] ring-1 ring-inset ring-primary/25 dark:bg-primary/12 dark:ring-primary/35",
                    )}
                  >
                    <SharedTooltipTrigger
                      side="left"
                      label={focusGoal ? gt`Select the route goal` : goalTitle}
                      render={
                        <ThreadDetailsControl
                          data-testid="learn-path-suggestion"
                          data-goal={goalSlug}
                          aria-current={current || undefined}
                          multiline
                          onClick={() =>
                            focusGoal ? onSelectNode(goalSlug) : onRouteGoalChange(goalSlug)
                          }
                        />
                      }
                    >
                      <span className={FIRST_LINE_ICON_CLASS}>
                        <Icon
                          aria-hidden="true"
                          className={cn(
                            "size-4 transition-colors",
                            current
                              ? "text-primary"
                              : "text-muted-foreground group-hover/path:text-foreground",
                          )}
                        />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span
                          className={cn(
                            "truncate leading-5",
                            current && "font-semibold text-foreground",
                          )}
                        >
                          {title}
                        </span>
                        {current ? (
                          <>
                            <span className="flex min-w-0 gap-2 text-xs font-normal tabular-nums">
                              <span className="shrink-0 font-medium text-primary dark:text-foreground/85">
                                {gt`${{ done: routeDone }} of ${{ total: routeSteps.length }} done`}
                              </span>
                              {goalTitle && !routeComplete ? (
                                <span className="truncate text-muted-foreground">{goalTitle}</span>
                              ) : null}
                            </span>
                            <span
                              aria-hidden="true"
                              data-testid="learn-route-progress"
                              className="mt-1 mb-0.5 flex h-1 gap-0.5"
                            >
                              {routeSteps.map((node) => (
                                <span
                                  key={node.slug}
                                  data-done={isLearnNodeDone(node) || undefined}
                                  className={cn(
                                    "flex-1 rounded-full",
                                    isLearnNodeDone(node) ? "bg-primary" : "bg-muted-foreground/25",
                                  )}
                                />
                              ))}
                            </span>
                          </>
                        ) : (
                          <span className="text-xs font-normal text-pretty whitespace-normal text-muted-foreground tabular-nums">
                            {completed
                              ? gt`You reached ${{ goal: titleOf(goalSlug) }}.`
                              : gt`to ${{ title: titleOf(goalSlug) }} · ${plural({ count: left.length }, { "=1": "1 step", other: part`${{ count: left.length }} steps` })} · about ${{ minutes: estimateLearnRouteMinutes(left) }} min`}
                          </span>
                        )}
                      </span>
                    </SharedTooltipTrigger>
                  </div>
                  {current && routeComplete ? (
                    <div
                      data-testid="learn-route-complete"
                      className="flex flex-col pt-1.5 text-xs"
                    >
                      <span className="px-2.5 pb-1 font-medium wrap-anywhere text-foreground">
                        {gt`You reached ${{ goal: titleOf(goalSlug) }}.`}
                      </span>
                      {sidePaths[0] ? (
                        <ThreadDetailsControl onClick={() => onExploreSidePath(sidePaths[0]!.slug)}>
                          <RouteIcon
                            aria-hidden="true"
                            className={THREAD_DETAILS_PANEL_ICON_CLASS}
                          />
                          <span className="truncate">{gt`Explore side paths (${{ count: sidePaths.length }})`}</span>
                        </ThreadDetailsControl>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {paths.length > visiblePaths.length ? (
              <ThreadDetailsControl onClick={() => setShowAll(true)}>
                <span
                  className={cn(
                    "min-w-0 truncate ps-6.5 text-muted-foreground",
                    THREAD_DETAILS_PANEL_LABEL_CLASS,
                  )}
                >
                  <T>Show more</T>
                </span>
              </ThreadDetailsControl>
            ) : null}
          </div>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

/** One word for where a node stands, for the welcome back line. */
function progressWord(node: LearnTreeNodeSummary, gt: ReturnType<typeof useGT>): string {
  switch (learnNodeVisual(node.status)) {
    case "owned":
      return gt({ context: "status of a module passed solo" })`Mastered`;
    case "assisted":
      return gt({ context: "status of a module passed with help" })`Assisted`;
    default:
      return isLearnNodeDone(node)
        ? gt({ context: "status of an article the learner has read" })`Read`
        : gt({ context: "status of a step the learner started" })`in progress`;
  }
}

function ModuleSection({
  tree,
  selected,
  selectedConnected,
  buildsOnLinks,
  onSelectBuildsOn,
  doc,
  unmet,
  lessonOpen,
  onBackToTree,
  onAskTutorAboutNode,
  openIn,
  onSelectNode,
  onOpenLesson,
  handsOn,
  canRedoCluster,
  busyId,
  onRedoCluster,
  courseWriting,
  expanded,
  onToggle,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "selected"
  | "selectedConnected"
  | "buildsOnLinks"
  | "onSelectBuildsOn"
  | "lessonOpen"
  | "onBackToTree"
  | "onAskTutorAboutNode"
  | "openIn"
  | "onSelectNode"
  | "onOpenLesson"
  | "handsOn"
  | "canRedoCluster"
  | "busyId"
  | "onRedoCluster"
> & {
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly courseWriting: LearnCourseWriting | null;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();

  return (
    <ThreadDetailsSection
      headingId="learn-details-module-heading"
      title={gt({ context: "a node on the course map" })`Node`}
      showHeading={false}
    >
      <div className="flex flex-col">
        {!lessonOpen ? (
          <ThreadDetailsControl
            aria-expanded={expanded}
            data-testid="learn-details-module-toggle"
            onClick={onToggle}
          >
            <BoxIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("me-auto shrink-0", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T context="a node on the course map">Node</T>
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
        ) : null}
        {expanded ? (
          !lessonOpen && selectedConnected ? (
            <ConnectedLessonCard lesson={selectedConnected} />
          ) : selected ? (
            <ExpandedModuleContent
              tree={tree}
              selected={selected}
              buildsOnLinks={buildsOnLinks}
              onSelectBuildsOn={onSelectBuildsOn}
              doc={doc}
              unmet={unmet}
              lessonOpen={lessonOpen}
              onBackToTree={onBackToTree}
              onAskTutorAboutNode={onAskTutorAboutNode}
              openIn={openIn}
              onSelectNode={onSelectNode}
              onOpenLesson={onOpenLesson}
              handsOn={handsOn}
              canRedoCluster={canRedoCluster}
              busyId={busyId}
              onRedoCluster={onRedoCluster}
              courseWriting={courseWriting}
            />
          ) : (
            <p className="px-2.5 pt-1 pb-1 text-xs text-muted-foreground">
              <T>Select a step on the map.</T>
            </p>
          )
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

function formatConnectedDate(iso: string, locale: string | undefined): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime())
    ? iso
    : new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(parsed);
}

function ConnectedLessonCard({ lesson }: { readonly lesson: SelectedConnectedLessonDetails }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const resultLabel =
    lesson.resultMark === undefined
      ? null
      : lesson.resultMark === "alone"
        ? gt`Passed alone`
        : lesson.resultMark === "helped"
          ? gt`Passed with help`
          : lesson.resultMark === "unknown"
            ? gt`Results unavailable`
            : gt`No result yet`;
  const formattedDate = lesson.resultsAt ? formatConnectedDate(lesson.resultsAt, locale) : null;
  const deletedInLive = lesson.liveSlug === null;
  const canOpen =
    !deletedInLive &&
    lesson.workspaceRoot !== undefined &&
    lesson.source !== "unchecked" &&
    lesson.source !== "missing";

  return (
    <div
      data-testid="learn-connected-lesson-card"
      data-source-id={lesson.sourceId}
      data-slug={lesson.slug}
      className="flex flex-col gap-2 px-2.5 pt-1.5 pb-1.5"
    >
      <div className="flex flex-col gap-1">
        <span dir="auto" className="truncate text-xs font-medium text-muted-foreground">
          {lesson.courseTitle}
        </span>
        <h3
          dir="auto"
          className="min-w-0 text-sm leading-snug font-semibold wrap-anywhere text-foreground"
        >
          {lesson.title}
        </h3>
      </div>
      {resultLabel !== null || !lesson.written ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {resultLabel !== null ? (
            <Badge variant="outline" size="control" data-testid="learn-connected-lesson-result">
              {resultLabel}
            </Badge>
          ) : null}
          {!lesson.written ? (
            <Badge variant="outline" size="control">
              <T>Planned</T>
            </Badge>
          ) : null}
        </div>
      ) : null}
      {lesson.resultMark === "unknown" ? (
        <p className="text-xs text-muted-foreground">
          <T>We couldn't read the results.</T>
        </p>
      ) : null}
      {formattedDate ? (
        <p className="text-xs text-muted-foreground">
          {gt`Results from ${{ date: formattedDate }}`}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <T>This lesson is optional. It doesn't affect your progress here.</T>
      </p>
      {deletedInLive ? (
        <p data-testid="learn-connected-lesson-gone" className="text-xs text-muted-foreground">
          {gt`This lesson is no longer in ${{ course: lesson.courseTitle }}.`}
        </p>
      ) : lesson.source === "missing" ? (
        <p className="text-xs text-muted-foreground">
          {lesson.computerLabel
            ? gt`This course isn't on ${{ computer: lesson.computerLabel }} right now. Showing the saved map.`
            : gt`This course isn't available right now. Showing the saved map.`}
        </p>
      ) : lesson.source === "unreadable" ? (
        <p className="text-xs text-muted-foreground">
          <T>Showing the saved map.</T>
        </p>
      ) : null}
      {canOpen ? (
        <div className="pt-0.5">
          <ThreadDetailsControl
            data-testid="learn-connected-open-in-course"
            onClick={lesson.onOpenInCourse}
          >
            <SquareArrowOutUpRightIcon
              aria-hidden="true"
              className={THREAD_DETAILS_PANEL_ICON_CLASS}
            />
            <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              {gt`Open in ${{ course: lesson.courseTitle }}`}
            </span>
          </ThreadDetailsControl>
        </div>
      ) : null}
    </div>
  );
}

function ExpandedModuleContent({
  tree,
  selected,
  buildsOnLinks,
  onSelectBuildsOn,
  doc,
  unmet,
  lessonOpen,
  onBackToTree,
  onAskTutorAboutNode,
  openIn,
  onSelectNode,
  onOpenLesson,
  handsOn,
  canRedoCluster = false,
  busyId,
  onRedoCluster,
  courseWriting,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "buildsOnLinks"
  | "onSelectBuildsOn"
  | "lessonOpen"
  | "onBackToTree"
  | "onAskTutorAboutNode"
  | "openIn"
  | "onSelectNode"
  | "onOpenLesson"
  | "handsOn"
  | "canRedoCluster"
  | "busyId"
  | "onRedoCluster"
> & {
  readonly selected: LearnTreeNodeSummary;
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly courseWriting: LearnCourseWriting | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const visual = learnNodeVisual(selected.status);
  const locked = selected.status === "locked";
  const role = resolveLearnNodeRole(selected);
  // A planned step has no lesson to open yet; its writing status stands in for the action.
  const unwritten = isLearnStepUnavailable(selected);
  const canOpenLesson = !locked && !lessonOpen && !unwritten;
  const canReadLockedLesson = locked && !lessonOpen && !unwritten;
  const canAskTutor = lessonOpen && onAskTutorAboutNode !== undefined;
  // Article and quiz modules have nothing to practise; a running session can always stop.
  const handsOnEligible = isLearnNodeHandsOnEligible(tree, selected, doc);
  const showHandsOn = handsOn !== undefined && (handsOn.active || (lessonOpen && handsOnEligible));
  const showCheckList = lessonOpen && (selected.hasCheck || doc?.lastCheck !== undefined);
  const exerciseApp = doc?.targetApp ?? tree.targetApp;
  // A Figma export has no file until the learner saves it, so the course folder opens instead.
  const exercisePath =
    doc?.exercisePath && !isFigmaSvgExportExercise(exerciseApp, doc.exercisePath)
      ? doc.exercisePath
      : undefined;
  const canOpenNativeApp =
    openIn !== undefined &&
    exercisePath !== undefined &&
    isLearnNativeAppExercise({ exercisePath });
  const hasActions = canOpenNativeApp || canOpenLesson || canReadLockedLesson || canAskTutor;
  const cue = doc?.zoomContent.cue ?? selected.cue;
  const kindMeta = learnNodeKindMeta(selected);
  const KindIcon = LEARN_NODE_ICONS[selected.icon ?? kindMeta.icon];
  const cluster = findLearnCluster(tree, selected.cluster);

  return (
    <>
      {lessonOpen && onBackToTree ? (
        <div className="mb-1">
          <SharedTooltipTrigger
            side="left"
            label={gt`Back to map (${{ shortcut: "Esc" }})`}
            render={<ThreadDetailsControl aria-keyshortcuts="Escape" onClick={onBackToTree} />}
          >
            <ArrowLeftIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Back to map</T>
            </span>
          </SharedTooltipTrigger>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-1">
        <h3 className="min-w-0 text-sm leading-snug font-semibold wrap-anywhere text-foreground">
          {selected.title}
        </h3>
        {cue ? (
          <p
            data-testid="learn-details-cue"
            className="text-xs wrap-anywhere text-muted-foreground"
          >
            {cue}
          </p>
        ) : null}
        <div data-testid="learn-details-badges" className="flex flex-wrap items-center gap-1.5">
          {skippedLearnSlugs(tree).has(selected.slug) ? (
            <LearnNodeStatus status="skipped" />
          ) : visual !== "reading" ? (
            <LearnNodeStatus status={visual} />
          ) : null}
          {isLearnNodeDue(selected, learnDueSlugSet(tree)) ? (
            <LearnNodeStatus status="due" />
          ) : null}
          {selected.checkChangedSincePass ? (
            <Badge variant="warning" size="control" data-testid="learn-details-check-changed">
              <T>Changed since you passed</T>
            </Badge>
          ) : null}
          <Badge variant="outline" size="control" data-testid="learn-details-kind">
            <KindIcon />
            {m(kindMeta.label)}
          </Badge>
          {cluster ? (
            <Badge variant="outline" size="control" data-testid="learn-details-cluster">
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", LEARN_CLUSTER_TONES[cluster.color].accent)}
              />
              <span className="max-w-36 truncate">{cluster.title}</span>
            </Badge>
          ) : null}
          {role === "side" ? (
            <Badge variant="outline" size="control">
              <T>Side mission</T>
            </Badge>
          ) : null}
          {selected.cognitiveType ? (
            <CognitiveTypeBadge cognitiveType={selected.cognitiveType} />
          ) : null}
          {selected.testedOut ? (
            <Badge variant="secondary" size="control" data-testid="learn-details-tested-out">
              <FastForwardIcon />
              <T>Tested out</T>
            </Badge>
          ) : null}
          {!lessonOpen &&
          visual === "assisted" &&
          (selected.hasStartedTwinRep || selected.hasPendingTwinRep) ? (
            <Badge variant="secondary" size="control">
              {selected.hasStartedTwinRep ? <T>Solo lap running</T> : <T>Solo lap to master</T>}
            </Badge>
          ) : null}
        </div>
        {lessonOpen && selected.cognitiveType && selected.hasCheck && visual !== "owned" ? (
          <LearnMasteryRule
            cognitiveType={selected.cognitiveType}
            status={selected.status}
            lastCheckPassed={doc?.lastCheck?.passed === true}
          />
        ) : null}
      </div>
      {!lessonOpen ? <LearnStepWritingStatus writing={courseWriting} node={selected} /> : null}
      {cluster ? (
        <ClusterMasteryBlock
          lessonOpen={lessonOpen}
          tree={tree}
          clusterId={cluster.id}
          clusterTitle={cluster.title}
          selectedSlug={selected.slug}
          canRedoCluster={canRedoCluster}
          busy={busyId === cluster.id}
          onOpenLesson={onOpenLesson}
          onRedoCluster={onRedoCluster}
        />
      ) : null}
      {showHandsOn ? (
        <div className="flex flex-col gap-2 pt-1 pb-1">
          <HandsOnButton
            handsOn={handsOn}
            selectedSlug={selected.slug}
            locked={locked}
            eligible={handsOnEligible}
          />
        </div>
      ) : null}
      {hasActions ? (
        <div className="mt-1 flex flex-col">
          {canOpenNativeApp && openIn !== undefined && exercisePath ? (
            <LearnOpenInNativeApp
              environmentId={openIn.environmentId}
              workspaceRoot={openIn.workspaceRoot}
              exercisePath={exercisePath}
              targetApp={exerciseApp}
            />
          ) : null}
          {canOpenLesson ? (
            <ThreadDetailsControl onClick={() => onOpenLesson(selected.slug)}>
              <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                {visual === "owned" ? <T>Review node</T> : <T>Open node</T>}
              </span>
            </ThreadDetailsControl>
          ) : null}
          {canReadLockedLesson ? (
            <ThreadDetailsControl onClick={() => onOpenLesson(selected.slug)}>
              <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                <T>Open node</T>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                <T>check locked</T>
              </span>
            </ThreadDetailsControl>
          ) : null}
          {canAskTutor ? (
            <ThreadDetailsControl onClick={onAskTutorAboutNode}>
              <GraduationCapIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                <T>Ask Tutor</T>
              </span>
            </ThreadDetailsControl>
          ) : null}
        </div>
      ) : null}
      {!lessonOpen && buildsOnLinks && buildsOnLinks.length > 0 ? (
        <div data-testid="learn-details-builds-on" className="mt-1 flex flex-col gap-0.5 px-1">
          {buildsOnLinks.map((link) => (
            <ThreadDetailsControl
              key={`${link.sourceId}:${link.slug}`}
              onClick={() => onSelectBuildsOn?.(link)}
            >
              <span dir="auto" className="min-w-0 truncate text-xs text-muted-foreground">
                <T>
                  Builds on{" "}
                  <bdi>
                    <Var>{link.courseTitle}</Var>
                  </bdi>{" "}
                  ·{" "}
                  <bdi>
                    <Var>{link.lessonTitle}</Var>
                  </bdi>
                </T>
              </span>
            </ThreadDetailsControl>
          ))}
        </div>
      ) : null}
      {unmet.length > 0 ? (
        <NeedsFirstBlock
          // A new module starts collapsed at its first page.
          key={`needs:${tree.courseId}:${selected.slug}`}
          unmet={unmet}
          onSelectNode={onSelectNode}
        />
      ) : null}
      {showCheckList ? (
        <CheckListBlock
          // A new module starts collapsed at its first page.
          key={`check:${tree.courseId}:${selected.slug}`}
          selected={selected}
          node={doc}
          locked={locked}
          unmetTitles={unmetLearnPrerequisites(
            selected,
            new Map(tree.nodes.map((node) => [node.slug, node])),
          ).map((prereq) => prereq.title)}
        />
      ) : null}
    </>
  );
}

/** A native exercise, such as a spreadsheet or a .blend file, opens in its own app. */
function LearnOpenInNativeApp({
  environmentId,
  workspaceRoot,
  exercisePath,
  targetApp,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly exercisePath: string;
  readonly targetApp: string | undefined;
}) {
  const { error, open, canOpen } = useOpenLearnExercise(environmentId, workspaceRoot, exercisePath);
  return (
    <>
      <ThreadDetailsControl
        data-testid="learn-open-native-app"
        disabled={!canOpen}
        onClick={() => void open()}
      >
        <SquareArrowOutUpRightIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
          <LearnNativeAppOpenLabel targetApp={targetApp} />
        </span>
      </ThreadDetailsControl>
      {error ? <p className="px-2.5 text-xs text-destructive">{error}</p> : null}
    </>
  );
}

function HandsOnButton({
  handsOn,
  selectedSlug,
  locked,
  eligible,
}: {
  readonly handsOn: NonNullable<CourseDetailsCardProps["handsOn"]>;
  readonly selectedSlug: string;
  readonly locked: boolean;
  /** Whether the shown module is practised hands-on, so a session can move to it. */
  readonly eligible: boolean;
}) {
  const gt = useGT();
  const handsOnShortcut = useLearnShortcutLabel("toggle-hands-on");
  const stopLabel = handsOnShortcut
    ? gt`Stop Hands-On (${{ shortcut: handsOnShortcut }})`
    : gt`Stop Hands-On`;
  const startLabel = handsOnShortcut
    ? gt`Start Hands-On (${{ shortcut: handsOnShortcut }})`
    : gt`Start Hands-On`;
  const handsOnElsewhere = handsOn.activeNodeSlug !== selectedSlug;

  if (handsOn.active) {
    const stop = (
      <SharedTooltipTrigger
        side="left"
        label={
          handsOn.activeNodeTitle ? (
            <span className="flex flex-col gap-0.5">
              <span>{stopLabel}</span>
              <span className="text-muted-foreground">
                {gt`Hands-On: ${{ module: handsOn.activeNodeTitle }}`}
              </span>
            </span>
          ) : (
            stopLabel
          )
        }
        render={
          <Button
            size="default"
            variant="destructive-outline"
            className="w-full justify-start"
            onClick={handsOn.onStop}
          />
        }
      >
        <SquareIcon />
        {handsOnElsewhere && handsOn.activeNodeTitle ? (
          <span className="min-w-0 truncate">
            {gt`Stop Hands-On · ${{ module: handsOn.activeNodeTitle }}`}
          </span>
        ) : (
          <T>Stop Hands-On</T>
        )}
      </SharedTooltipTrigger>
    );
    const canSwitch = handsOnElsewhere && eligible && !locked;
    if (!canSwitch && !handsOn.onShow) return stop;
    return (
      <div className="flex w-full flex-col gap-1.5">
        {canSwitch ? (
          <SharedTooltipTrigger
            side="left"
            render={<span className="flex w-full" />}
            label={
              handsOn.activeNodeTitle
                ? gt`Hands-On: ${{ module: handsOn.activeNodeTitle }}`
                : startLabel
            }
          >
            <Button size="default" className="w-full justify-start" onClick={handsOn.onStart}>
              <PlayIcon />
              <T>Switch Hands-On here</T>
            </Button>
          </SharedTooltipTrigger>
        ) : null}
        {handsOn.onShow ? (
          <Button
            size="default"
            variant={canSwitch ? "outline" : "default"}
            className="w-full justify-start"
            onClick={handsOn.onShow}
          >
            <AppWindowIcon />
            <T>Show Hands-On</T>
          </Button>
        ) : null}
        {stop}
      </div>
    );
  }

  return (
    <SharedTooltipTrigger side="left" render={<span className="flex w-full" />} label={startLabel}>
      <Button
        size="default"
        className="w-full justify-start"
        disabled={locked}
        onClick={handsOn.onStart}
      >
        <PlayIcon />
        <T>Start Hands-On</T>
      </Button>
    </SharedTooltipTrigger>
  );
}

/** The open lesson's place among `stepSlugs`, anchored at the bottom of the details card. */
function LessonStepNav({
  slug,
  stepSlugs,
  onSelectNode,
}: Pick<CourseDetailsCardProps, "onSelectNode"> & {
  readonly slug: string;
  readonly stepSlugs: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const stepIndex = stepSlugs.indexOf(slug);
  if (stepIndex < 0) return null;
  const previousSlug = stepIndex > 0 ? stepSlugs[stepIndex - 1] : undefined;
  const nextSlug = stepSlugs[stepIndex + 1];

  return (
    <nav
      aria-label={gt({ context: "the steps of the open route or course" })`Steps`}
      className="flex items-center justify-between gap-1"
    >
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Previous step`}
        disabled={previousSlug === undefined}
        onClick={() => {
          if (previousSlug !== undefined) onSelectNode(previousSlug);
        }}
      >
        <ChevronLeftIcon />
      </Button>
      <span data-testid="learn-lesson-step" className="text-xs text-muted-foreground tabular-nums">
        {gt`${{ step: stepIndex + 1 }} of ${{ total: stepSlugs.length }}`}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Next step`}
        disabled={nextSlug === undefined}
        onClick={() => {
          if (nextSlug !== undefined) onSelectNode(nextSlug);
        }}
      >
        <ChevronRightIcon />
      </Button>
    </nav>
  );
}

function PrerequisiteStatusIcon({ status }: { readonly status: LearnTreeNodeSummary["status"] }) {
  switch (learnNodeVisual(status)) {
    case "active":
      return (
        <CircleDotIcon
          aria-hidden="true"
          className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "text-primary")}
        />
      );
    case "assisted":
      return (
        <CircleDotIcon
          aria-hidden="true"
          className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "text-muted-foreground")}
        />
      );
    case "reading":
      return <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />;
    default:
      return <LockIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />;
  }
}

function NeedsFirstBlock({
  unmet,
  onSelectNode,
}: {
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly onSelectNode: (slug: string) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(NEEDS_FIRST_INITIAL_COUNT);
  const listRef = useRef<HTMLUListElement>(null);
  const visible = unmet.slice(0, visibleCount);
  const hiddenCount = unmet.length - visible.length;
  const showMore = () => {
    const exhausting = hiddenCount <= NEEDS_FIRST_PAGE_COUNT;
    setVisibleCount((count) => count + NEEDS_FIRST_PAGE_COUNT);
    // The button unmounts on the final page; focus the list so focus isn't dropped.
    if (exhausting) listRef.current?.focus({ preventScroll: true });
  };

  return (
    <div data-testid="learn-details-prerequisites" className="flex flex-col">
      <ThreadDetailsControl
        aria-expanded={expanded}
        data-testid="learn-details-blocked"
        onClick={() => setExpanded(!expanded)}
      >
        <LockIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn(THREAD_DETAILS_PANEL_LABEL_CLASS, "min-w-0 flex-1 truncate")}>
          <T>Needs first</T>
        </span>
        {expanded ? null : (
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {unmet.length}
          </span>
        )}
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
        <>
          {/* ScrollArea's max-height viewport measures badly inside this scrolling card. */}
          <ul
            ref={listRef}
            tabIndex={-1}
            aria-label={gt`Prerequisites`}
            className="m-0 max-h-[9rem] list-none overflow-y-auto p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
          >
            {visible.map((prereq) => {
              const row = (
                <ThreadDetailsControl onClick={() => onSelectNode(prereq.slug)}>
                  <PrerequisiteStatusIcon status={prereq.status} />
                  <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                    {prereq.title}
                  </span>
                </ThreadDetailsControl>
              );
              return <li key={prereq.slug}>{row}</li>;
            })}
          </ul>
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={showMore}
              className={`flex h-8 w-full cursor-pointer items-center rounded-lg ${THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS} text-sm font-medium text-muted-foreground/70 hover:bg-control-hover hover:text-foreground/80`}
            >
              <PlusIcon aria-hidden className="size-4 shrink-0" />
              <T>
                Show <Var>{Math.min(hiddenCount, NEEDS_FIRST_PAGE_COUNT)}</Var> more
              </T>
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

type CheckItemState = "passed" | "failed" | "todo";

interface CheckItem {
  readonly key: string;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly state: CheckItemState;
  readonly nested?: boolean;
  readonly twinRep?: boolean;
}

/**
 * The same criteria the hands-on overlay counts, so both agree on what the check looks for. Before
 * the first run, the lesson's steps stand in as the to-do list.
 */
function resolveCheckItems(
  node: LearnNodeDocument,
  twinRepLabel: string,
): { readonly items: ReadonlyArray<CheckItem>; readonly reported: boolean } {
  const criteria = learnCheckCriteria(node);
  const items: CheckItem[] =
    criteria.length > 0
      ? criteria.map((criterion, index) => ({
          key: `criterion:${index}:${criterion.label}`,
          label: criterion.label,
          detail: criterion.detail,
          state: criterion.passed ? "passed" : "failed",
        }))
      : (node.steps ?? []).map((step) => ({
          key: `step:${step.id}`,
          label: step.title,
          detail: step.detail,
          state: step.done ? "passed" : "todo",
        }));
  const twin = learnTwinRepCheckCriteria(node);
  if (twin) {
    items.push({
      key: "twin-rep",
      label: twinRepLabel,
      detail: twin.prompt,
      state: twin.state === "pending" ? "todo" : twin.state,
      twinRep: true,
    });
    twin.criteria.forEach((criterion, index) => {
      items.push({
        key: `twin-rep:${index}:${criterion.label}`,
        label: criterion.label,
        detail: criterion.detail,
        state: criterion.passed ? "passed" : "failed",
        nested: true,
      });
    });
  }
  return { items, reported: criteria.length > 0 };
}

function CheckListBlock({
  selected,
  node,
  locked,
  unmetTitles,
}: {
  readonly selected: LearnTreeNodeSummary;
  readonly node: LearnNodeDocument | null;
  readonly locked: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(CHECK_LIST_INITIAL_COUNT);
  const listRef = useRef<HTMLUListElement>(null);
  const { items, reported } = node
    ? resolveCheckItems(node, gt`Solo lap to master`)
    : { items: [], reported: false };
  const visibleItems = items.slice(0, visibleCount);
  const hiddenCount = items.length - visibleItems.length;
  // Steps stand in until a run reports criteria, so only a run's own lines are counted.
  const counted = items.filter(
    (item) => !item.nested && (item.twinRep ? item.state !== "todo" : reported),
  );
  const passedCount = counted.filter((item) => item.state === "passed").length;
  const failedCount = counted.length - passedCount;
  const passing = node !== null && isLearnCheckPassing(node);
  const main = node && latestMainCheck(node);
  const twinPending = main?.passed === true && !passing && failedCount === 0;

  // Until the document arrives, the tree summary keeps the row steady without guessing a result.
  const pending = node && ungradedCheck(node);
  const summary = locked ? (
    gt`Locked`
  ) : !(node ?? selected).hasCheck ? (
    gt`No check`
  ) : node === null ? (
    selected.status === "owned" ? (
      gt`Passed`
    ) : selected.hasPendingTwinRep ? (
      gt`Solo lap to master`
    ) : (
      ""
    )
  ) : pending ? (
    <LearnUngradedLabel status={pending} />
  ) : node.lastCheck === undefined ? (
    gt`Not checked`
  ) : passing ? (
    counted.length > 0 ? (
      gt`${{ passed: passedCount }}/${{ total: counted.length }} passed`
    ) : (
      gt`Passed`
    )
  ) : twinPending ? (
    gt`Solo lap to master`
  ) : failedCount > 0 ? (
    gt`${{ failed: failedCount }}/${{ total: counted.length }} failed`
  ) : (
    gt`Failed`
  );
  const summaryTone = pending
    ? "text-warning"
    : locked || !(node ?? selected).hasCheck
      ? "text-muted-foreground"
      : node === null
        ? selected.status === "owned"
          ? "text-success"
          : "text-muted-foreground"
        : node.lastCheck === undefined
          ? "text-muted-foreground"
          : passing
            ? "text-success"
            : twinPending
              ? "text-muted-foreground"
              : "text-destructive";

  const showMore = () => {
    const exhausting = hiddenCount <= CHECK_LIST_PAGE_COUNT;
    setVisibleCount((count) => count + CHECK_LIST_PAGE_COUNT);
    // The button unmounts on the final page; focus the list so focus isn't dropped.
    if (exhausting) listRef.current?.focus({ preventScroll: true });
  };

  return (
    <div data-testid="learn-check-list-section">
      <ThreadDetailsControl
        aria-expanded={expanded}
        data-testid="learn-check-list-toggle"
        multiline={pending === "timeout"}
        onClick={() => setExpanded(!expanded)}
      >
        <ListChecksIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
          <T>Check list</T>
        </span>
        <span
          data-testid="learn-check-list-summary"
          className={cn(
            "text-xs font-normal tabular-nums",
            pending === "timeout" ? "min-w-0 text-right whitespace-normal" : "shrink-0",
            summaryTone,
          )}
        >
          {summary}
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
        <>
          {locked && unmetTitles.length > 0 ? (
            <p className="flex items-start gap-1.5 px-2.5 pt-1 pb-1.5 text-xs text-foreground/80">
              <LockIcon
                aria-hidden="true"
                className="mt-0.5 size-3 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0">
                <T>Read freely. The check unlocks once you own what this step builds on:</T>{" "}
                {unmetTitles.join(", ")}
              </span>
            </p>
          ) : null}
          {node === null ? (
            <div className="flex justify-center py-2">
              <Spinner size="xs" />
            </div>
          ) : (
            /* ScrollArea's max-height viewport measures badly inside this scrolling card. */
            <ul
              ref={listRef}
              tabIndex={-1}
              aria-label={gt`Check list`}
              data-testid="learn-check-status"
              className="m-0 flex max-h-[13.5rem] list-none flex-col gap-1.5 overflow-y-auto px-0 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
            >
              {visibleItems.map((item) => (
                <CheckListItem key={item.key} item={item} dimmed={locked} />
              ))}
              {items.length === 0 ? (
                <li className="px-2.5 text-xs text-muted-foreground">
                  {node.hasCheck ? <T>Not checked yet</T> : <T>No check for this step</T>}
                </li>
              ) : null}
            </ul>
          )}
          {main?.verifier ? <CheckVerifierNote verifier={main.verifier} /> : null}
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={showMore}
              className={`flex h-8 w-full cursor-pointer items-center rounded-lg ${THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS} text-sm font-medium text-muted-foreground/70 hover:bg-control-hover hover:text-foreground/80`}
            >
              <PlusIcon aria-hidden className="size-4 shrink-0" />
              <T>
                Show <Var>{Math.min(hiddenCount, NEEDS_FIRST_PAGE_COUNT)}</Var> more
              </T>
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function CheckVerifierNote({ verifier }: { readonly verifier: LearnCheckVerifier }) {
  const gt = useGT();
  const source = (() => {
    switch (verifier) {
      case "shell":
        return gt({ context: "who checked a Learn step: its check command" })`shell`;
      case "file":
        return gt({ context: "who checked a Learn step: a saved file" })`file`;
      case "uia":
        return gt({ context: "who checked a Learn step: the app's accessibility tree" })`UI`;
      case "agent":
        return gt({ context: "who checked a Learn step: the AI tutor" })`tutor`;
      case "widget":
        return gt({ context: "who checked a Learn step: an in-lesson widget" })`widget`;
      case "quiz":
        return gt({ context: "who checked a Learn step: a quiz" })`quiz`;
    }
  })();
  return (
    <p data-testid="learn-check-verifier" className="px-2.5 pt-1 text-xs text-muted-foreground">
      {gt`Checked by: ${{ source }}`}
    </p>
  );
}

function CheckListItem({ item, dimmed }: { readonly item: CheckItem; readonly dimmed: boolean }) {
  const gt = useGT();
  const icon =
    item.state === "passed" ? (
      <CircleCheckIcon aria-label={gt`Passed`} className="mt-0.5 size-3 shrink-0 text-success" />
    ) : item.state === "failed" ? (
      <XCircleIcon aria-label={gt`Failed`} className="mt-0.5 size-3 shrink-0 text-destructive" />
    ) : item.twinRep ? (
      <CircleDotIcon
        aria-label={gt`Not passed yet`}
        className="mt-0.5 size-3 shrink-0 text-muted-foreground"
      />
    ) : (
      <CircleIcon
        aria-label={gt`Not passed yet`}
        className="mt-0.5 size-3 shrink-0 text-muted-foreground"
      />
    );
  return (
    <li
      {...(item.twinRep
        ? {
            "data-testid": "learn-check-status-twin-rep",
            "data-state": item.state === "todo" ? "pending" : item.state,
          }
        : {})}
      className={cn(
        "flex items-start gap-1.5 px-2.5 text-xs",
        item.nested && "ps-7",
        dimmed && "opacity-55",
      )}
    >
      {icon}
      <span className="min-w-0">
        <span
          className={
            item.state === "failed" || item.twinRep ? "text-foreground" : "text-muted-foreground"
          }
        >
          {item.label}
        </span>
        {item.detail && (item.twinRep || item.state === "failed") ? (
          <span className="line-clamp-2 block text-muted-foreground">{item.detail}</span>
        ) : null}
      </span>
    </li>
  );
}

function canRetakePracticeQuiz(node: LearnTreeNodeSummary) {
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

function PracticeQueue({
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
  CourseDetailsCardProps,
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

function CognitiveTypeBadge({ cognitiveType }: { readonly cognitiveType: LearnCognitiveType }) {
  const gt = useGT();
  const label = (() => {
    switch (cognitiveType) {
      case "memory":
        return gt({ context: "learn node cognitive type" })`Memory`;
      case "concept":
        return gt({ context: "learn node cognitive type" })`Concept`;
      case "procedure":
        return gt({ context: "learn node cognitive type" })`Procedure`;
      case "design":
        return gt({ context: "learn node cognitive type" })`Design`;
    }
  })();
  return (
    <Badge variant="outline" size="control" data-testid="learn-details-cognitive-type">
      {label}
    </Badge>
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

function ClusterMasteryBlock({
  lessonOpen,
  tree,
  clusterId,
  clusterTitle,
  selectedSlug,
  canRedoCluster,
  busy,
  onOpenLesson,
  onRedoCluster,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly lessonOpen: boolean;
  readonly clusterId: string;
  readonly clusterTitle: string;
  readonly selectedSlug: string;
  readonly canRedoCluster: boolean;
  readonly busy: boolean;
  readonly onOpenLesson: (slug: string) => void;
  readonly onRedoCluster: ((clusterId: string) => void) | undefined;
}) {
  const gt = useGT();
  const members = tree.nodes.filter((node) => node.cluster === clusterId);
  const testedOutCount = members.filter((node) => node.testedOut === true).length;
  const unownedTestableCount = members.filter(
    (node) =>
      node.status !== "owned" &&
      (node.cognitiveType === "memory" ||
        node.cognitiveType === "concept" ||
        (node.cognitiveType === undefined && node.kind === "quiz")),
  ).length;
  const unownedProcedureCount = members.filter(
    (node) => node.status !== "owned" && node.cognitiveType === "procedure",
  ).length;
  const diagnosticQuizNode = members.find(
    (node) =>
      (node.hasQuiz === true || node.kind === "quiz") &&
      node.status !== "locked" &&
      node.slug !== selectedSlug,
  );

  if (
    testedOutCount === 0 &&
    (lessonOpen || unownedTestableCount === 0 || diagnosticQuizNode === undefined)
  ) {
    return null;
  }

  return (
    <div
      data-testid="learn-cluster-mastery"
      data-cluster={clusterId}
      className="flex flex-col gap-1"
    >
      {testedOutCount > 0 ? (
        <>
          <p className="px-2.5 pt-1 text-xs text-muted-foreground">
            {gt`${plural({ count: testedOutCount }, { one: part`${{ count: testedOutCount }} node in ${{ cluster: clusterTitle }} was tested out.`, other: part`${{ count: testedOutCount }} nodes in ${{ cluster: clusterTitle }} were tested out.` })}`}
          </p>
          {unownedProcedureCount > 0 ? (
            <p className="px-2.5 text-xs text-muted-foreground">
              {gt`${plural({ count: unownedProcedureCount }, { one: part`${{ count: unownedProcedureCount }} procedure still needs a real check.`, other: part`${{ count: unownedProcedureCount }} procedures still need a real check.` })}`}
            </p>
          ) : null}
          {onRedoCluster ? (
            <ThreadDetailsControl
              data-testid="learn-redo-cluster"
              disabled={!canRedoCluster || busy}
              onClick={() => onRedoCluster(clusterId)}
            >
              <RotateCcwIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={THREAD_DETAILS_PANEL_LABEL_CLASS}>
                <T>Redo this cluster</T>
              </span>
            </ThreadDetailsControl>
          ) : null}
        </>
      ) : diagnosticQuizNode ? (
        <SharedTooltipTrigger
          label={gt`Score 90% unassisted on the diagnostic to test out memory and concept nodes.`}
          render={
            <ThreadDetailsControl
              data-testid="learn-open-cluster-diagnostic"
              onClick={() => onOpenLesson(diagnosticQuizNode.slug)}
            />
          }
        >
          <FastForwardIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {gt`Test out ${{ cluster: clusterTitle }}`}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            <T>Needs 90%</T>
          </span>
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

function LearningJournalSection({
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
  readonly onAcceptJournalProposal: ((proposal: LearnJournalProposal) => void) | undefined;
  readonly onDiscardJournalProposal: ((proposalId: string) => void) | undefined;
  readonly onRemoveJournalEntry: ((entryId: string) => void) | undefined;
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
function MasteryRow({ tree }: { readonly tree: LearnTreeSnapshot }) {
  const gt = useGT();
  const summary = summarizeLearnSkillTree(tree);
  const hasCore = summary.coreCheckableTotal > 0;
  const denominator = hasCore ? summary.coreCheckableTotal : summary.checkableTotal;
  const owned = hasCore ? summary.coreOwned : summary.owned;
  const assisted = hasCore ? summary.coreAssisted : summary.assisted;
  const share = (count: number) =>
    denominator === 0 ? 0 : Math.min(100, (count / denominator) * 100);
  const ownedShare = share(owned);
  const assistedShare = Math.min(100 - ownedShare, share(assisted));
  const detail =
    hasCore && summary.sideCheckableTotal > 0
      ? gt`${{ owned }} / ${{ total: denominator }} Mastered · ${{ assisted }} Assisted · ${{ percent: summary.progressPercent }}% · ${{ sideOwned: summary.sideOwned }}/${{ sideCheckableTotal: summary.sideCheckableTotal }} Side`
      : gt`${{ owned }} / ${{ total: denominator }} Mastered · ${{ assisted }} Assisted · ${{ percent: summary.progressPercent }}%`;

  return (
    <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 pt-1 text-xs">
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              tabIndex={0}
              data-testid="learn-details-mastery"
              aria-label={gt`Course mastery: ${{ detail }}`}
              className="group col-span-3 grid h-6 cursor-default grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-control-selected"
            />
          }
        >
          <span className="text-muted-foreground group-hover:text-foreground">
            <T>Mastery</T>
          </span>
          <span
            role="progressbar"
            aria-label={gt`Course mastery`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={summary.progressPercent}
            className="flex h-[3px] overflow-hidden rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20"
          >
            <span className="h-full bg-success" style={{ width: `${ownedShare}%` }} />
            <span className="h-full bg-foreground/35" style={{ width: `${assistedShare}%` }} />
          </span>
          <span className="text-end font-medium text-foreground tabular-nums">
            {`${owned} / ${denominator}`}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="left" sideOffset={16}>
          <span className="tabular-nums">{detail}</span>
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}
