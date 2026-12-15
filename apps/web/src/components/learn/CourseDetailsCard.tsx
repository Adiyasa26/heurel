import { LearnEvidenceLedger } from "./LearnReflection";
import type {
  LearnCheckVerifier,
  LearnCognitiveType,
  LearnCourseDepth,
  LearnFsrsRating,
  LearnJournalEntryKind,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  learnContinueSlug,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  unmetLearnPrerequisiteChain,
  unmetLearnPrerequisites,
} from "@t3tools/shared/learnTree";
import { msg, type Msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  BookOpenIcon,
  BotIcon,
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
  MoreHorizontalIcon,
  NotebookPenIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  RouteIcon,
  SquareIcon,
  Trash2Icon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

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
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { buildTopLeftCutoutCardPath, LEARN_MASTERED_CARD_CUTOUT } from "./learnCardGeometry";

import { LEARN_DEPTH_LABELS, LEARN_DEPTHS } from "./learnDepth.logic";
import {
  isLearnCheckPassing,
  ungradedCheck,
  isLearnNodeHandsOnEligible,
  learnCheckCriteria,
  learnTwinRepCheckCriteria,
} from "./learnHandsOn.logic";
import {
  findLearnCluster,
  LEARN_CLUSTER_TONES,
  LEARN_NODE_ICONS,
  learnNodeKindMeta,
} from "./learnNodeMeta";
import { LearnMasteryRule } from "./LearnMasteryRule";
import { LearnProjectPicker } from "./LearnProjectSelect";
import { useLearnShortcutLabel } from "./learnShortcuts";
import {
  activeLearnMistakes,
  estimateLearnRouteMinutes,
  isLearnNodeDue,
  learnDueSlugSet,
  learnNodeVisual,
  summarizeLearnSkillTree,
} from "./learnSkillTree.logic";

// Matches the thread details panel's related-thread list.
const CHECK_LIST_INITIAL_COUNT = 6;
const CHECK_LIST_PAGE_COUNT = 12;
const NEEDS_FIRST_INITIAL_COUNT = 2;
const NEEDS_FIRST_PAGE_COUNT = 6;
const RESUME_AFTER_MS = 8 * 60 * 60 * 1000;
const GREETED_STORAGE_KEY = "t3code:learn-map-greeted";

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
  readonly tree: LearnTreeSnapshot;
  readonly selected: LearnTreeNodeSummary | null;
  readonly nodeDoc: LearnNodeDocument | null;
  readonly depth: LearnCourseDepth;
  readonly canSetDepth: boolean;
  readonly onDepthChange: (depth: LearnCourseDepth) => void;
  /** While the lesson is on screen, the card carries its step and back controls. */
  readonly lessonOpen: boolean;
  /** The modules Prev and Next step through: the active route's steps, else the whole course. */
  readonly stepSlugs?: ReadonlyArray<string>;
  readonly onBackToTree?: (() => void) | undefined;
  readonly onAskTutorAboutNode: (() => void) | undefined;
  /** Without it the course menu offers no way to generate or expand the course. */
  readonly onGenerateCourse?: (() => void) | undefined;
  readonly canRecordReview: boolean;
  readonly canResolveMistake: boolean;
  readonly busyId: string | null;
  readonly onSelectNode: (slug: string) => void;
  readonly onOpenLesson: (slug: string) => void;
  readonly onRecordReview: (slug: string, rating: LearnFsrsRating) => void;
  readonly onResolveMistake: (mistake: LearnMistakeEntry) => void;
  /** Soft Learning Journal permissions and actions (`.t3learn/journal.md`). */
  readonly canWriteJournal?: boolean | undefined;
  readonly onAcceptJournalProposal?: ((proposal: LearnJournalProposal) => void) | undefined;
  readonly onDiscardJournalProposal?: ((proposalId: string) => void) | undefined;
  readonly onRemoveJournalEntry?: ((entryId: string) => void) | undefined;
  /** Reversible cluster test-out permissions and actions. */
  readonly canRedoCluster?: boolean | undefined;
  readonly onRedoCluster?: ((clusterId: string) => void) | undefined;
  /** The goal Route Mode is narrowed to, if any. */
  readonly routeGoalSlug?: string | null;
  /** Enters Route Mode toward a goal, or leaves it with null. Without it the card offers no routes. */
  readonly onRouteGoalChange?: ((slug: string | null) => void) | undefined;
  /** Filters the map to due reviews; without it the welcome back offers no reviews first. */
  readonly onShowDueReviews?: (() => void) | undefined;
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
  tree,
  selected,
  nodeDoc,
  depth,
  canSetDepth,
  onDepthChange,
  lessonOpen,
  stepSlugs = [],
  onBackToTree,
  onAskTutorAboutNode,
  onGenerateCourse,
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
  onRouteGoalChange,
  onShowDueReviews,
  handsOn,
}: CourseDetailsCardProps) {
  const gt = useGT();
  const [projectOpen, setProjectOpen] = useState(true);
  const [moduleOpen, setModuleOpen] = useState(true);
  const [prevRouteGoalSlug, setPrevRouteGoalSlug] = useState(routeGoalSlug);
  if (routeGoalSlug !== prevRouteGoalSlug) {
    setPrevRouteGoalSlug(routeGoalSlug);
    if (routeGoalSlug !== null && !lessonOpen) setProjectOpen(true);
  }

  const doc = nodeDoc !== null && nodeDoc.slug === selected?.slug ? nodeDoc : null;
  const unmet = selected ? unmetLearnPrerequisiteChain(tree.nodes, selected) : [];
  const canBuildRoute =
    selected !== null &&
    selected.status === "locked" &&
    unmet.length > 0 &&
    onRouteGoalChange !== undefined &&
    routeGoalSlug !== selected.slug;

  return (
    <aside
      aria-label={gt`Course details`}
      data-testid="learn-course-details"
      className="dropdown-glass isolate contain-paint absolute top-3 right-3 z-10 grid max-h-[calc(100%-1.5rem)] w-[288px] max-w-[calc(100%-1.5rem)] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl"
    >
      <ScrollArea scrollFade observeContent className="min-h-0">
        <div className="group/details-items">
          {!lessonOpen ? (
            <>
              <ThreadDetailsSection
                headingId="learn-details-project-picker-heading"
                title={gt`Select project`}
                separated={false}
                showHeading={false}
              >
                <div className="flex flex-col">
                  <LearnProjectPicker variant="row" />
                </div>
              </ThreadDetailsSection>

              <ProjectSection
                tree={tree}
                depth={depth}
                canSetDepth={canSetDepth}
                onDepthChange={onDepthChange}
                onGenerateCourse={onGenerateCourse}
                onSelectNode={onSelectNode}
                onOpenLesson={onOpenLesson}
                routeGoalSlug={routeGoalSlug}
                onRouteGoalChange={onRouteGoalChange}
                onShowDueReviews={onShowDueReviews}
                expanded={projectOpen}
                onToggle={() => setProjectOpen((open) => !open)}
              />
            </>
          ) : null}
          <ModuleSection
            tree={tree}
            selected={selected}
            doc={doc}
            unmet={unmet}
            canBuildRoute={canBuildRoute}
            lessonOpen={lessonOpen}
            onBackToTree={onBackToTree}
            onAskTutorAboutNode={onAskTutorAboutNode}
            onSelectNode={onSelectNode}
            onOpenLesson={onOpenLesson}
            onRouteGoalChange={onRouteGoalChange}
            handsOn={handsOn}
            canRedoCluster={canRedoCluster}
            busyId={busyId}
            onRedoCluster={onRedoCluster}
            expanded={lessonOpen || moduleOpen}
            onToggle={() => setModuleOpen((open) => !open)}
          />
          {!lessonOpen ? (
            <>
              <LearnEvidenceLedger node={doc} />
              <PracticeQueue
                tree={tree}
                nodeDoc={nodeDoc}
                canRecordReview={canRecordReview}
                canResolveMistake={canResolveMistake}
                busyId={busyId}
                onSelectNode={onSelectNode}
                onOpenLesson={onOpenLesson}
                onRecordReview={onRecordReview}
                onResolveMistake={onResolveMistake}
              />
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
    </aside>
  );
}

function ProjectSection({
  tree,
  depth,
  canSetDepth,
  onDepthChange,
  onGenerateCourse,
  onSelectNode,
  onOpenLesson,
  routeGoalSlug,
  onRouteGoalChange,
  onShowDueReviews,
  expanded,
  onToggle,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "depth"
  | "canSetDepth"
  | "onDepthChange"
  | "onGenerateCourse"
  | "onSelectNode"
  | "onOpenLesson"
  | "onRouteGoalChange"
  | "onShowDueReviews"
> & {
  readonly routeGoalSlug: string | null;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const routeHudAnchorRef = useRef<HTMLDivElement | null>(null);
  const [resume, setResume] = useState(() => readResume(tree, Date.now()));
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const nodesOf = (slugs: ReadonlyArray<string>) =>
    slugs.flatMap((slug) => {
      const node = bySlug.get(slug);
      return node === undefined ? [] : [node];
    });
  const titleOf = (slug: string) => bySlug.get(slug)?.title ?? slug;
  const routeSteps =
    routeGoalSlug === null ? [] : nodesOf(buildLearnRouteSlugs(tree.nodes, routeGoalSlug));
  const routing = routeGoalSlug !== null && routeSteps.length > 0;
  const routeDone = routeSteps.filter(isLearnNodeDone).length;
  const routeComplete = routing && routeDone === routeSteps.length;
  const recommendedGoal = resolveLearnRecommendedGoal(tree.nodes, tree.recommendedGoal);
  const recommendedSteps =
    recommendedGoal === null ? [] : nodesOf(buildLearnRouteSlugs(tree.nodes, recommendedGoal));
  const recommendedLeft = recommendedSteps.filter((node) => !isLearnNodeDone(node));
  const showRouteOptionsMenu = recommendedGoal !== null && routeGoalSlug !== recommendedGoal;
  const nextSlug = learnContinueSlug(tree, { routeGoal: routing ? routeGoalSlug : null });
  const next = nextSlug === null ? undefined : bySlug.get(nextSlug);
  const handoffNode = tree.lastSessionHandoff
    ? bySlug.get(tree.lastSessionHandoff.nodeSlug)
    : undefined;
  const lastNode = resume?.courseId === tree.courseId ? bySlug.get(resume.slug) : undefined;
  const dueCount = summarizeLearnSkillTree(tree).due;
  const sidePaths = routeComplete
    ? tree.nodes.filter(
        (node) =>
          resolveLearnNodeRole(node) === "side" &&
          node.status !== "locked" &&
          !isLearnNodeDone(node),
      )
    : [];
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
    if (!routing && recommendedGoal !== null) onRouteGoalChange?.(recommendedGoal);
    onOpenLesson(next.slug);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers in this viewer's storage that the welcome back was shown, so it greets once per break
  useEffect(() => {
    if (resume !== null && expanded) writeGreeted(resume.key);
  }, [resume, expanded]);

  return (
    <ThreadDetailsSection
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
          {!expanded && routing ? (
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
          <>
            <div className="flex items-start gap-0.5 ps-2.5 pt-1.5 pb-1">
              <h2 className="min-w-0 flex-1 pt-0.5 text-sm leading-snug font-semibold text-foreground">
                {tree.title}
              </h2>
              <CourseMenu
                depth={depth}
                canSetDepth={canSetDepth}
                onDepthChange={onDepthChange}
                onGenerateCourse={onGenerateCourse}
              />
            </div>
            {routing && routeGoalSlug !== null ? (
              <div
                ref={routeHudAnchorRef}
                data-testid="learn-route-hud"
                data-route-goal={routeGoalSlug}
                className={cn(
                  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
                  "my-0.5 overflow-hidden bg-primary/15 shadow-xs/5 ring-1 ring-inset ring-primary/40 hover:!bg-primary/20 has-[[data-popup-open]]:bg-primary/20 dark:bg-primary/18 dark:ring-primary/45 dark:hover:!bg-primary/24 dark:has-[[data-popup-open]]:bg-primary/24",
                )}
              >
                <ThreadDetailsControl
                  part="primary"
                  multiline
                  title={gt`Select the route goal`}
                  onClick={() => onSelectNode(routeGoalSlug)}
                >
                  <RouteIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 self-start text-primary"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-semibold text-foreground">
                      {gt`Route to ${{ title: titleOf(routeGoalSlug) }}`}
                    </span>
                    <span className="text-xs font-medium text-primary/90 tabular-nums">
                      {gt`${{ done: routeDone }} of ${{ total: routeSteps.length }} done`}
                    </span>
                  </span>
                </ThreadDetailsControl>
                {onRouteGoalChange ? (
                  <>
                    <span
                      aria-hidden="true"
                      className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS}
                    />
                    {showRouteOptionsMenu ? (
                      <Menu>
                        <MenuTrigger
                          render={
                            <ThreadDetailsControl part="secondary" aria-label={gt`Route options`} />
                          }
                        >
                          <ChevronDownIcon className="size-4 shrink-0 text-foreground/80" />
                        </MenuTrigger>
                        <MenuPopup
                          align="end"
                          anchor={routeHudAnchorRef}
                          className="w-(--anchor-width)"
                        >
                          <MenuItem
                            title={titleOf(recommendedGoal)}
                            onClick={() => onRouteGoalChange(recommendedGoal)}
                          >
                            <RouteIcon className="size-4" />
                            <MenuItemLabel>
                              <T>Recommended path</T>
                            </MenuItemLabel>
                          </MenuItem>
                          <MenuItem onClick={() => onRouteGoalChange(null)}>
                            <XIcon className="size-4" />
                            <MenuItemLabel>
                              <T>Clear path</T>
                            </MenuItemLabel>
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    ) : (
                      <ThreadDetailsControl
                        part="secondary"
                        aria-label={gt`Exit route`}
                        onClick={() => onRouteGoalChange(null)}
                      >
                        <XIcon className="size-3.5 text-foreground/80" />
                      </ThreadDetailsControl>
                    )}
                  </>
                ) : null}
              </div>
            ) : recommendedGoal !== null && onRouteGoalChange ? (
              <ThreadDetailsControl
                data-testid="learn-route-hud"
                multiline
                onClick={() => onRouteGoalChange(recommendedGoal)}
              >
                <RouteIcon
                  aria-hidden="true"
                  className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "self-start")}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate">
                    <T>Recommended path</T>
                  </span>
                  <span className="truncate text-xs font-normal text-muted-foreground tabular-nums">
                    {recommendedLeft.length > 0
                      ? gt`to ${{ title: titleOf(recommendedGoal) }} · ${plural({ count: recommendedLeft.length }, { "=1": "1 step", other: part`${{ count: recommendedLeft.length }} steps` })} · about ${{ minutes: estimateLearnRouteMinutes(recommendedLeft) }} min`
                      : gt`You reached ${{ goal: titleOf(recommendedGoal) }}.`}
                  </span>
                </span>
              </ThreadDetailsControl>
            ) : null}
            {routing && !routeComplete ? (
              <div
                aria-hidden="true"
                data-testid="learn-route-progress"
                className="flex h-2 gap-0.5 px-2.5 pt-1"
              >
                {routeSteps.map((node) => (
                  <span
                    key={node.slug}
                    data-done={isLearnNodeDone(node) || undefined}
                    className={cn(
                      "h-full flex-1 rounded-full",
                      isLearnNodeDone(node) ? "bg-primary" : "bg-muted-foreground/25",
                    )}
                  />
                ))}
              </div>
            ) : null}
            {routeComplete && routeGoalSlug !== null ? (
              <div
                data-testid="learn-route-complete"
                className="flex flex-col items-start gap-1.5 pt-1.5 pb-1 text-sm"
              >
                <span className="px-2.5 font-medium text-foreground">
                  {gt`You reached ${{ goal: titleOf(routeGoalSlug) }}.`}
                </span>
                {onRouteGoalChange ? (
                  <Button
                    size="default"
                    className="w-full justify-start"
                    onClick={() => onRouteGoalChange(null)}
                  >
                    <T>Pick a new goal</T>
                  </Button>
                ) : null}
                {onRouteGoalChange && sidePaths[0] !== undefined ? (
                  <button
                    type="button"
                    className="px-2.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => {
                      onRouteGoalChange(null);
                      onSelectNode(sidePaths[0]!.slug);
                    }}
                  >
                    {gt`Explore side paths (${{ count: sidePaths.length }})`}
                  </button>
                ) : null}
              </div>
            ) : null}
            {primary !== null ? (
              <div className="flex flex-col gap-1 pt-1.5 pb-1">
                {lastNode !== undefined ? (
                  <span
                    data-testid="learn-details-welcome"
                    className="truncate px-2.5 text-xs text-muted-foreground"
                  >
                    {gt`Welcome back · Last time: ${{ title: lastNode.title }} (${{ state: progressWord(lastNode, gt) }})`}
                  </span>
                ) : null}
                <Button
                  size="default"
                  data-testid="learn-details-next"
                  className="w-full justify-start"
                  onClick={takeNextStep}
                >
                  <span className="truncate">{primary}</span>
                </Button>
                {handoffNode &&
                !isLearnNodeDone(handoffNode) &&
                handoffNode.slug !== next?.slug &&
                handoffNode.slug !== lastNode?.slug ? (
                  tree.lastSessionHandoff?.summary ? (
                    <SharedTooltipTrigger
                      label={tree.lastSessionHandoff.summary}
                      render={
                        <button
                          type="button"
                          className="self-start px-2.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                          onClick={() => onOpenLesson(handoffNode.slug)}
                        />
                      }
                    >
                      {gt`Resume ${{ title: handoffNode.title }}`}
                    </SharedTooltipTrigger>
                  ) : (
                    <button
                      type="button"
                      className="self-start px-2.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      onClick={() => onOpenLesson(handoffNode.slug)}
                    >
                      {gt`Resume ${{ title: handoffNode.title }}`}
                    </button>
                  )
                ) : null}
                {lastNode !== undefined && dueCount > 0 && onShowDueReviews ? (
                  <button
                    type="button"
                    className="self-start px-2.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => {
                      setResume(null);
                      onShowDueReviews();
                    }}
                  >
                    {gt`${plural({ count: dueCount }, { "=1": "1 quick review first", other: part`${{ count: dueCount }} quick reviews first` })} · ${{ minutes: Math.max(1, Math.round(dueCount / 2)) }} min`}
                  </button>
                ) : null}
              </div>
            ) : null}
            <MasteryRow tree={tree} />
          </>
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

function CourseMenu({
  depth,
  canSetDepth,
  onDepthChange,
  onGenerateCourse,
}: Pick<CourseDetailsCardProps, "depth" | "canSetDepth" | "onDepthChange" | "onGenerateCourse">) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <Menu>
      <MenuTrigger render={<ThreadDetailsControl part="icon" aria-label={gt`Course options`} />}>
        <MoreHorizontalIcon className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-52">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Depth</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            aria-label={gt`Course depth`}
            value={depth}
            onValueChange={(value) => {
              const next = LEARN_DEPTHS.find((candidate) => candidate === value);
              if (next && next !== depth) onDepthChange(next);
            }}
          >
            {LEARN_DEPTHS.map((value) => (
              <MenuRadioItem key={value} value={value} disabled={!canSetDepth} closeOnClick>
                <span className="flex min-w-0 items-center justify-between gap-2">
                  {resolve(LEARN_DEPTH_LABELS[value])}
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        {onGenerateCourse ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={onGenerateCourse}>
              <BotIcon />
              <T>Generate Course</T>
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function ModuleSection({
  tree,
  selected,
  doc,
  unmet,
  canBuildRoute,
  lessonOpen,
  onBackToTree,
  onAskTutorAboutNode,
  onSelectNode,
  onOpenLesson,
  onRouteGoalChange,
  handsOn,
  canRedoCluster,
  busyId,
  onRedoCluster,
  expanded,
  onToggle,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "selected"
  | "lessonOpen"
  | "onBackToTree"
  | "onAskTutorAboutNode"
  | "onSelectNode"
  | "onOpenLesson"
  | "onRouteGoalChange"
  | "handsOn"
  | "canRedoCluster"
  | "busyId"
  | "onRedoCluster"
> & {
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly canBuildRoute: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();

  return (
    <ThreadDetailsSection
      headingId="learn-details-module-heading"
      title={gt({ context: "a step on the course map" })`Step`}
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
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T context="a step on the course map">Step</T>
            </span>
            {selected ? <NodeStatusBadge node={selected} /> : null}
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
          selected ? (
            <ExpandedModuleContent
              tree={tree}
              selected={selected}
              doc={doc}
              unmet={unmet}
              canBuildRoute={canBuildRoute}
              lessonOpen={lessonOpen}
              onBackToTree={onBackToTree}
              onAskTutorAboutNode={onAskTutorAboutNode}
              onSelectNode={onSelectNode}
              onOpenLesson={onOpenLesson}
              onRouteGoalChange={onRouteGoalChange}
              handsOn={handsOn}
              canRedoCluster={canRedoCluster}
              busyId={busyId}
              onRedoCluster={onRedoCluster}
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

function ModuleHeader({
  mastered,
  children,
}: {
  readonly mastered: boolean;
  readonly children: ReactNode;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const measureCard = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeResize(element, (entries) => {
      const box = entries.at(-1)?.borderBoxSize[0];
      const width = box?.inlineSize ?? element.offsetWidth;
      const height = box?.blockSize ?? element.offsetHeight;
      setSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    });
  };

  if (!mastered) {
    return <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-1">{children}</div>;
  }
  const { cornerRadius, badgeSize, gap } = LEARN_MASTERED_CARD_CUTOUT;
  const path =
    size.width > 0 && size.height > 0
      ? buildTopLeftCutoutCardPath({
          width: size.width,
          height: size.height,
          cornerRadius,
          pocketSize: badgeSize + gap,
          gap,
        })
      : null;

  return (
    <div ref={measureCard} data-testid="learn-details-mastered-card" className="relative">
      {path ? (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
          <path
            d={path}
            className="fill-success/5 stroke-success/35 dark:fill-success/8 dark:stroke-success/32"
            strokeWidth={1}
          />
        </svg>
      ) : null}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[0.5px] left-[0.5px] flex size-[22px] items-center justify-center rounded-full bg-success text-white"
      >
        <CheckIcon className="size-3" strokeWidth={3} />
      </span>
      <div className="relative flex flex-col gap-1.5 py-2.5 pr-3 pl-9">{children}</div>
    </div>
  );
}

function ExpandedModuleContent({
  tree,
  selected,
  doc,
  unmet,
  canBuildRoute,
  lessonOpen,
  onBackToTree,
  onAskTutorAboutNode,
  onSelectNode,
  onOpenLesson,
  onRouteGoalChange,
  handsOn,
  canRedoCluster = false,
  busyId,
  onRedoCluster,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "lessonOpen"
  | "onBackToTree"
  | "onAskTutorAboutNode"
  | "onSelectNode"
  | "onOpenLesson"
  | "onRouteGoalChange"
  | "handsOn"
  | "canRedoCluster"
  | "busyId"
  | "onRedoCluster"
> & {
  readonly selected: LearnTreeNodeSummary;
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly canBuildRoute: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const visual = learnNodeVisual(selected.status);
  const locked = selected.status === "locked";
  const role = resolveLearnNodeRole(selected);
  const canOpenLesson = !locked && !lessonOpen;
  const canReadLockedLesson = locked && !lessonOpen;
  const canAskTutor = lessonOpen && onAskTutorAboutNode !== undefined;
  // Article and quiz modules have nothing to practise; a running session can always stop.
  const handsOnEligible = isLearnNodeHandsOnEligible(tree, selected, doc);
  const showHandsOn = handsOn !== undefined && (handsOn.active || (lessonOpen && handsOnEligible));
  const showCheckList = lessonOpen && (selected.hasCheck || doc?.lastCheck !== undefined);
  const hasActions = canOpenLesson || canReadLockedLesson || canAskTutor;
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
      <ModuleHeader mastered={visual === "owned"}>
        <h3 className="min-w-0 text-sm leading-snug font-semibold text-foreground">
          {selected.title}
        </h3>
        {cue ? (
          <p data-testid="learn-details-cue" className="line-clamp-2 text-xs text-muted-foreground">
            {cue}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" size="sm" data-testid="learn-details-kind">
            <KindIcon />
            {m(kindMeta.label)}
          </Badge>
          {cluster ? (
            <Badge variant="outline" size="sm" data-testid="learn-details-cluster">
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", LEARN_CLUSTER_TONES[cluster.color].accent)}
              />
              <span className="max-w-36 truncate">{cluster.title}</span>
            </Badge>
          ) : null}
          {role === "side" ? (
            <Badge variant="outline" size="sm">
              <T>Side mission</T>
            </Badge>
          ) : null}
          {selected.cognitiveType ? (
            <CognitiveTypeBadge cognitiveType={selected.cognitiveType} />
          ) : null}
          {selected.testedOut ? (
            <Badge variant="secondary" size="sm" data-testid="learn-details-tested-out">
              <FastForwardIcon />
              <T>Tested out</T>
            </Badge>
          ) : null}
        </div>
        {selected.cognitiveType && selected.hasCheck ? (
          <LearnMasteryRule
            cognitiveType={selected.cognitiveType}
            status={selected.status}
            lastCheckPassed={doc?.lastCheck?.passed === true}
          />
        ) : null}
      </ModuleHeader>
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
          {canOpenLesson ? (
            <ThreadDetailsControl onClick={() => onOpenLesson(selected.slug)}>
              <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                {visual === "owned" ? <T>Review step</T> : <T>Open step</T>}
              </span>
            </ThreadDetailsControl>
          ) : null}
          {canReadLockedLesson ? (
            <ThreadDetailsControl onClick={() => onOpenLesson(selected.slug)}>
              <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                <T>Open step</T>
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
      {unmet.length > 0 ? (
        <NeedsFirstBlock
          // A new module starts collapsed at its first page.
          key={`needs:${tree.courseId}:${selected.slug}`}
          unmet={unmet}
          onSelectNode={onSelectNode}
          onBuildRoute={canBuildRoute ? () => onRouteGoalChange?.(selected.slug) : undefined}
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

/** What blocks this module and its route builder inside the Module section. */
function NeedsFirstBlock({
  unmet,
  onSelectNode,
  onBuildRoute,
}: {
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly onSelectNode: (slug: string) => void;
  readonly onBuildRoute?: (() => void) | undefined;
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
              className={`flex h-8 w-full cursor-pointer items-center rounded-lg ${THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS} text-sm font-medium text-muted-foreground/70 hover:bg-black/[0.055] hover:text-foreground/80 dark:hover:bg-white/[0.075]`}
            >
              <PlusIcon aria-hidden className="size-4 shrink-0" />
              <T>
                Show <Var>{Math.min(hiddenCount, NEEDS_FIRST_PAGE_COUNT)}</Var> more
              </T>
            </button>
          ) : null}
        </>
      ) : null}
      {onBuildRoute ? (
        <ThreadDetailsControl onClick={onBuildRoute}>
          <RouteIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            <T>Build route here</T>
          </span>
        </ThreadDetailsControl>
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
  const twinPending = node?.lastCheck?.passed === true && !passing && failedCount === 0;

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
    <span>
      {pending === "environment_blocked" ? <T>Environment blocked</T> : <T>Inconclusive</T>}
    </span>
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
        onClick={() => setExpanded(!expanded)}
      >
        <ListChecksIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
          <T>Check list</T>
        </span>
        <span
          data-testid="learn-check-list-summary"
          className={cn("shrink-0 text-xs font-normal tabular-nums", summaryTone)}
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
          {node?.lastCheck?.verifier ? (
            <CheckVerifierNote verifier={node.lastCheck.verifier} />
          ) : null}
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={showMore}
              className={`flex h-8 w-full cursor-pointer items-center rounded-lg ${THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS} text-sm font-medium text-muted-foreground/70 hover:bg-black/[0.055] hover:text-foreground/80 dark:hover:bg-white/[0.075]`}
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

function PracticeQueue({
  tree,
  nodeDoc,
  canRecordReview,
  canResolveMistake,
  busyId,
  onSelectNode,
  onOpenLesson,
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
  | "onRecordReview"
  | "onResolveMistake"
>) {
  const gt = useGT();
  const resolve = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [recallSlug, setRecallSlug] = useState<string | null>(null);
  const dueSlugs = learnDueSlugSet(tree);
  const dueNodes = tree.nodes.filter((node) => isLearnNodeDue(node, dueSlugs));
  const mistakes = activeLearnMistakes(tree);
  const titles = new Map(tree.nodes.map((node) => [node.slug, node.title]));
  const dismissed = tree.mistakes?.filter((m) => m.status === "dismissed") ?? [];
  const count = dueNodes.length + mistakes.length;
  if (count === 0 && dismissed.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="learn-details-practice-heading"
      title={gt`Practice Queue`}
      showHeading={false}
    >
      <div className="flex flex-col gap-2">
        <ThreadDetailsControl aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <HistoryIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {gt`Practice Queue`}
          </span>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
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
          <ul className="flex flex-col gap-1.5 px-2.5 pb-1">
            {dueNodes.map((node) => {
              const recalling = recallSlug === node.slug;
              const cue =
                (nodeDoc?.slug === node.slug ? nodeDoc.zoomContent.cue : undefined) ??
                node.cue ??
                null;
              return (
                <li key={node.slug} className="flex flex-col gap-1.5 rounded-lg border px-2.5 py-2">
                  <button
                    type="button"
                    aria-expanded={recalling}
                    className="-mx-1 -my-0.5 flex min-w-0 cursor-pointer flex-col rounded-md px-1 py-0.5 text-left transition-colors hover:bg-black/[0.035] dark:hover:bg-white/[0.08]"
                    onClick={() => {
                      setRecallSlug(recalling ? null : node.slug);
                      if (!recalling) onSelectNode(node.slug);
                    }}
                  >
                    <span className="truncate text-xs text-foreground">{node.title}</span>
                    <span className="text-2xs text-warning">
                      <T>Time to recall it</T>
                    </span>
                  </button>
                  {recalling ? (
                    <div className="flex flex-col gap-1.5">
                      {cue === null ? (
                        <Spinner size="xs" />
                      ) : (
                        <p className="text-xs text-foreground">{cue}</p>
                      )}
                      <span className="text-2xs text-muted-foreground">
                        <T>Recall the idea behind this cue, then rate how it went.</T>
                      </span>
                      <div className="grid grid-cols-4 gap-1">
                        {RATINGS.map((rating) => (
                          <Button
                            key={rating.value}
                            size="xs"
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
            {[...mistakes, ...dismissed].map((mistake) => (
              <li key={mistake.id} className="flex flex-col gap-1 rounded-lg border px-2.5 py-2">
                {mistake.status === "dismissed" ? <T>Dismissed</T> : null}
                <span className="text-xs text-foreground">{mistake.summary}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {gt`${{ module: titles.get(mistake.nodeSlug) ?? mistake.nodeSlug }} · ${{ clean: mistake.cleanReps }} of ${{ required: mistake.requiredCleanReps }} clean passes`}
                </span>
                <div className="flex flex-wrap items-center justify-end gap-1">
                  {canResolveMistake ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busyId === mistake.id}
                      onClick={() => onResolveMistake(mistake)}
                    >
                      {mistake.status === "dismissed" ? <T>Reopen</T> : <T>Dismiss reminder</T>}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onOpenLesson(mistake.nodeSlug)}
                  >
                    <T>Demonstrate understanding</T>
                  </Button>
                </div>
              </li>
            ))}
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
    <Badge variant="outline" size="sm" data-testid="learn-details-cognitive-type">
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
  const [expanded, setExpanded] = useState(proposals.length > 0);
  const [prevProposalCount, setPrevProposalCount] = useState(proposals.length);
  if (proposals.length !== prevProposalCount) {
    setPrevProposalCount(proposals.length);
    if (proposals.length > 0) setExpanded(true);
  }
  const totalCount = entries.length + proposals.length;
  if (totalCount === 0) return null;
  const titles = new Map(tree.nodes.map((node) => [node.slug, node.title]));

  return (
    <ThreadDetailsSection
      headingId="learn-details-journal-heading"
      title={gt`Learning Journal`}
      showHeading={false}
    >
      <div data-testid="learn-journal-section" className="flex flex-col gap-2">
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
          <div className="flex flex-col gap-2 px-2.5 pb-1">
            {proposals.map((proposal) => {
              const isBusy = busyId === proposal.id;
              return (
                <article
                  key={proposal.id}
                  data-learn-details-journal-proposal-id={proposal.id}
                  className="flex flex-col gap-1.5 rounded-lg border border-primary/35 bg-primary/5 px-2.5 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <JournalKindBadge kind={proposal.kind} />
                    <span className="text-2xs font-medium text-primary">
                      <T>Proposed</T>
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-foreground">{proposal.text}</p>
                  <div className="flex items-center justify-end gap-1">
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
                  className="flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-xs"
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
                  <p className="whitespace-pre-wrap text-foreground">{entry.text}</p>
                  {entry.nodeSlug ? (
                    <button
                      type="button"
                      className="self-start truncate text-2xs text-muted-foreground hover:text-foreground"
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
              className="group col-span-3 grid h-6 cursor-default grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]"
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

function NodeStatusBadge({ node }: { readonly node: LearnTreeNodeSummary }) {
  switch (learnNodeVisual(node.status)) {
    // A reading-only stub is open, not locked; its check list already reads "No check".
    case "reading":
      return null;
    case "owned":
      return (
        <Badge variant="success" size="sm">
          <CircleCheckIcon />
          <T>Mastered</T>
        </Badge>
      );
    case "assisted":
      return (
        <Badge variant="secondary" size="sm">
          <CircleDotIcon />
          {node.hasStartedTwinRep ? (
            <T>Solo lap running</T>
          ) : node.hasPendingTwinRep ? (
            <T>Assisted · solo lap to master</T>
          ) : (
            <T>Assisted</T>
          )}
        </Badge>
      );
    case "active":
      return (
        <Badge variant="info" size="sm">
          <CircleDotIcon />
          <T>Active</T>
        </Badge>
      );
    case "locked":
      return (
        <Badge variant="secondary" size="sm">
          <LockIcon />
          <T>Locked</T>
        </Badge>
      );
  }
}
