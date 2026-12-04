import type {
  LearnCourseDepth,
  LearnFsrsRating,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
  LearnZoomLevel,
} from "@t3tools/contracts/learn";
import {
  buildLearnRouteSlugs,
  nextLearnSlug,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
  unmetLearnPrerequisiteChain,
  unmetLearnPrerequisites,
} from "@t3tools/shared/learnTree";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  BotIcon,
  BoxIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  CornerDownRightIcon,
  FlagIcon,
  GraduationCapIcon,
  HistoryIcon,
  LayersIcon,
  ListChecksIcon,
  LockIcon,
  MoreHorizontalIcon,
  PlayIcon,
  PlusIcon,
  RouteIcon,
  SquareIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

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
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import { LEARN_DEPTH_LABELS, LEARN_DEPTHS } from "./learnDepth.logic";
import {
  isLearnCheckPassing,
  learnCheckCriteria,
  learnTwinRepCheckCriteria,
} from "./learnHandsOn.logic";
import { LearnProjectPicker } from "./LearnProjectSelect";
import { learnShortcutLabel } from "./learnShortcuts";
import {
  activeLearnMistakes,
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

const ZOOM_LEVELS: ReadonlyArray<LearnZoomLevel> = ["material", "sheet", "cue"];

const RATINGS: ReadonlyArray<{ readonly value: LearnFsrsRating; readonly label: string }> = [
  { value: 1, label: msg("Again", { $context: "spaced review rating: forgot" }) },
  { value: 2, label: msg("Hard", { $context: "spaced review rating" }) },
  { value: 3, label: msg("Good", { $context: "spaced review rating" }) },
  { value: 4, label: msg("Easy", { $context: "spaced review rating" }) },
];

export interface CourseDetailsCardProps {
  readonly tree: LearnTreeSnapshot;
  readonly selected: LearnTreeNodeSummary | null;
  readonly nodeDoc: LearnNodeDocument | null;
  readonly depth: LearnCourseDepth;
  readonly canSetDepth: boolean;
  readonly onDepthChange: (depth: LearnCourseDepth) => void;
  /** While the lesson is on screen, the card carries its zoom, step, and back controls. */
  readonly lessonOpen: boolean;
  readonly zoomLevel: LearnZoomLevel;
  readonly onZoomChange: (zoom: LearnZoomLevel) => void;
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
  /** The goal Route Mode is narrowed to, if any. */
  readonly routeGoalSlug?: string | null;
  /** Enters Route Mode toward a goal, or leaves it with null. Without it the card offers no routes. */
  readonly onRouteGoalChange?: ((slug: string | null) => void) | undefined;
  /** Live desktop Hands-On overlay toggle for the selected module. */
  readonly handsOn?:
    | {
        readonly active: boolean;
        readonly activeNodeSlug: string | null;
        readonly activeNodeTitle: string | null;
        readonly onStart: () => void;
        readonly onStop: () => void;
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
  zoomLevel,
  onZoomChange,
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
  routeGoalSlug = null,
  onRouteGoalChange,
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
      aria-label={gt("Course details")}
      data-testid="learn-course-details"
      className="dropdown-glass isolate contain-paint absolute top-3 right-3 z-10 grid max-h-[calc(100%-1.5rem)] w-[288px] max-w-[calc(100%-1.5rem)] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl"
    >
      <ScrollArea scrollFade observeContent className="min-h-0">
        <div className="group/details-items">
          <ThreadDetailsSection
            headingId="learn-details-project-picker-heading"
            title={gt("Select project")}
            separated={false}
            showHeading={false}
          >
            <div className="flex flex-col">
              <LearnProjectPicker variant="row" />
            </div>
          </ThreadDetailsSection>
          {!lessonOpen ? (
            <ProjectSection
              tree={tree}
              depth={depth}
              canSetDepth={canSetDepth}
              onDepthChange={onDepthChange}
              onGenerateCourse={onGenerateCourse}
              onSelectNode={onSelectNode}
              routeGoalSlug={routeGoalSlug}
              onRouteGoalChange={onRouteGoalChange}
              expanded={projectOpen}
              onToggle={() => setProjectOpen((open) => !open)}
            />
          ) : null}
          <ModuleSection
            tree={tree}
            selected={selected}
            doc={doc}
            unmet={unmet}
            canBuildRoute={canBuildRoute}
            lessonOpen={lessonOpen}
            zoomLevel={zoomLevel}
            onZoomChange={onZoomChange}
            stepSlugs={stepSlugs}
            onBackToTree={onBackToTree}
            onAskTutorAboutNode={onAskTutorAboutNode}
            onSelectNode={onSelectNode}
            onOpenLesson={onOpenLesson}
            onRouteGoalChange={onRouteGoalChange}
            handsOn={handsOn}
            expanded={lessonOpen || moduleOpen}
            onToggle={() => setModuleOpen((open) => !open)}
          />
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
  routeGoalSlug,
  onRouteGoalChange,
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
  | "onRouteGoalChange"
> & {
  readonly routeGoalSlug: string | null;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const routeHudAnchorRef = useRef<HTMLDivElement | null>(null);
  const titleOf = (slug: string) => tree.nodes.find((node) => node.slug === slug)?.title ?? slug;
  const routeSlugs = routeGoalSlug === null ? [] : buildLearnRouteSlugs(tree.nodes, routeGoalSlug);
  const routing = routeGoalSlug !== null && routeSlugs.length > 0;
  const routeOwned = routeSlugs.filter((slug) =>
    tree.nodes.some((node) => node.slug === slug && learnNodeVisual(node.status) === "owned"),
  ).length;
  const recommendedGoal = resolveLearnRecommendedGoal(tree.nodes, tree.recommendedGoal);
  const showRouteOptionsMenu = recommendedGoal !== null && routeGoalSlug !== recommendedGoal;
  const next = nextLearnSlug(tree.nodes, {
    routeGoal: routing ? routeGoalSlug : null,
    recommendedGoal: tree.recommendedGoal,
  });
  // A finished route has nothing next on it; the course-wide pick would lead off the route.
  const upNext = next !== null && (!routing || routeSlugs.includes(next)) ? next : null;

  return (
    <ThreadDetailsSection
      headingId="learn-details-project-heading"
      title={gt("Project")}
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
                {`${routeOwned} / ${routeSlugs.length}`}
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
                  title={gt("Select the route goal")}
                  onClick={() => onSelectNode(routeGoalSlug)}
                >
                  <RouteIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 self-start text-primary"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-semibold text-foreground">
                      {gt("Route to {title}", { title: titleOf(routeGoalSlug) })}
                    </span>
                    <span className="text-xs font-medium text-primary/90 tabular-nums">
                      {gt("{owned} of {total} owned", {
                        owned: routeOwned,
                        total: routeSlugs.length,
                      })}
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
                            <ThreadDetailsControl
                              part="secondary"
                              aria-label={gt("Route options")}
                            />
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
                        aria-label={gt("Exit route")}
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
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {gt("to {title} · {count} steps", {
                      title: titleOf(recommendedGoal),
                      count: buildLearnRouteSlugs(tree.nodes, recommendedGoal).length,
                    })}
                  </span>
                </span>
              </ThreadDetailsControl>
            ) : null}
            {upNext !== null ? (
              <ThreadDetailsControl
                data-testid="learn-details-up-next"
                title={titleOf(upNext)}
                onClick={() => onSelectNode(upNext)}
              >
                <CornerDownRightIcon
                  aria-hidden="true"
                  className={THREAD_DETAILS_PANEL_ICON_CLASS}
                />
                <span
                  className={cn("shrink-0 text-muted-foreground", THREAD_DETAILS_PANEL_LABEL_CLASS)}
                >
                  <T>Up next</T>
                </span>
                <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                  {titleOf(upNext)}
                </span>
              </ThreadDetailsControl>
            ) : null}
            <MasteryRow tree={tree} />
          </>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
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
      <MenuTrigger render={<ThreadDetailsControl part="icon" aria-label={gt("Course options")} />}>
        <MoreHorizontalIcon className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-52">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Depth</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            aria-label={gt("Course depth")}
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
  zoomLevel,
  onZoomChange,
  stepSlugs,
  onBackToTree,
  onAskTutorAboutNode,
  onSelectNode,
  onOpenLesson,
  onRouteGoalChange,
  handsOn,
  expanded,
  onToggle,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "selected"
  | "lessonOpen"
  | "zoomLevel"
  | "onZoomChange"
  | "onBackToTree"
  | "onAskTutorAboutNode"
  | "onSelectNode"
  | "onOpenLesson"
  | "onRouteGoalChange"
  | "handsOn"
> & {
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly canBuildRoute: boolean;
  readonly stepSlugs: ReadonlyArray<string>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();

  return (
    <ThreadDetailsSection
      headingId="learn-details-module-heading"
      title={gt("Module")}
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
              <T>Module</T>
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
              zoomLevel={zoomLevel}
              onZoomChange={onZoomChange}
              stepSlugs={stepSlugs}
              onBackToTree={onBackToTree}
              onAskTutorAboutNode={onAskTutorAboutNode}
              onSelectNode={onSelectNode}
              onOpenLesson={onOpenLesson}
              onRouteGoalChange={onRouteGoalChange}
              handsOn={handsOn}
            />
          ) : (
            <p className="px-2.5 pt-1 pb-1 text-xs text-muted-foreground">
              <T>Select a module on the skill tree.</T>
            </p>
          )
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

function ExpandedModuleContent({
  tree,
  selected,
  doc,
  unmet,
  canBuildRoute,
  lessonOpen,
  zoomLevel,
  onZoomChange,
  stepSlugs,
  onBackToTree,
  onAskTutorAboutNode,
  onSelectNode,
  onOpenLesson,
  onRouteGoalChange,
  handsOn,
}: Pick<
  CourseDetailsCardProps,
  | "tree"
  | "lessonOpen"
  | "zoomLevel"
  | "onZoomChange"
  | "onBackToTree"
  | "onAskTutorAboutNode"
  | "onSelectNode"
  | "onOpenLesson"
  | "onRouteGoalChange"
  | "handsOn"
> & {
  readonly selected: LearnTreeNodeSummary;
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly canBuildRoute: boolean;
  readonly stepSlugs: ReadonlyArray<string>;
}) {
  const visual = learnNodeVisual(selected.status);
  const locked = selected.status === "locked";
  const role = resolveLearnNodeRole(selected);
  const canOpenLesson = !locked && !lessonOpen;
  const canReadLockedLesson = locked && !lessonOpen;
  const canAskTutor = lessonOpen && onAskTutorAboutNode !== undefined;
  const showHandsOn = handsOn !== undefined && (lessonOpen || handsOn.active);
  const hasActions = canOpenLesson || canReadLockedLesson || canAskTutor;
  const cue = doc?.zoomContent.cue ?? selected.cue;

  return (
    <>
      {lessonOpen && onBackToTree ? (
        <div className="mb-1">
          <ThreadDetailsControl onClick={onBackToTree}>
            <ArrowLeftIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Back to Skill Tree</T>
            </span>
          </ThreadDetailsControl>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 flex-1 text-sm leading-snug font-semibold text-foreground">
            {selected.title}
          </h3>
          {role === "capstone" ? (
            <Badge variant="outline" size="sm">
              <FlagIcon />
              <T>Capstone</T>
            </Badge>
          ) : role === "side" ? (
            <Badge variant="outline" size="sm">
              <T>Side mission</T>
            </Badge>
          ) : null}
        </div>
        {cue ? <p className="line-clamp-2 text-xs text-muted-foreground">{cue}</p> : null}
      </div>
      {showHandsOn || lessonOpen ? (
        <div className="flex flex-col gap-2 px-2.5 pt-1 pb-1">
          {showHandsOn ? (
            <HandsOnButton handsOn={handsOn} selectedSlug={selected.slug} locked={locked} />
          ) : null}
          {lessonOpen ? (
            <LessonControls
              slug={selected.slug}
              zoomLevel={zoomLevel}
              onZoomChange={onZoomChange}
              stepSlugs={stepSlugs}
              onSelectNode={onSelectNode}
            />
          ) : null}
        </div>
      ) : null}
      {hasActions ? (
        <div className="mt-1 flex flex-col">
          {canOpenLesson ? (
            <ThreadDetailsControl onClick={() => onOpenLesson(selected.slug)}>
              <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                {visual === "owned" ? <T>Review lesson</T> : <T>Open lesson</T>}
              </span>
            </ThreadDetailsControl>
          ) : null}
          {canReadLockedLesson ? (
            <ThreadDetailsControl onClick={() => onOpenLesson(selected.slug)}>
              <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                <T>Read lesson</T>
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
      {lessonOpen ? (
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
}: {
  readonly handsOn: NonNullable<CourseDetailsCardProps["handsOn"]>;
  readonly selectedSlug: string;
  readonly locked: boolean;
}) {
  const gt = useGT();
  const handsOnShortcut = learnShortcutLabel("toggle-hands-on");
  const handsOnElsewhere =
    handsOn.activeNodeTitle !== null && handsOn.activeNodeSlug !== selectedSlug;

  if (handsOn.active) {
    return (
      <SharedTooltipTrigger
        side="left"
        label={
          handsOn.activeNodeTitle ? (
            <span className="flex flex-col gap-0.5">
              <span>{gt("Stop Hands-On ({shortcut})", { shortcut: handsOnShortcut })}</span>
              <span className="text-muted-foreground">
                {gt("Hands-On: {module}", { module: handsOn.activeNodeTitle })}
              </span>
            </span>
          ) : (
            gt("Stop Hands-On ({shortcut})", { shortcut: handsOnShortcut })
          )
        }
        render={
          <Button
            size="sm"
            variant="destructive-outline"
            className="w-full"
            onClick={handsOn.onStop}
          />
        }
      >
        <SquareIcon />
        {handsOnElsewhere ? (
          <span className="min-w-0 truncate">
            {gt("Stop Hands-On · {module}", { module: handsOn.activeNodeTitle })}
          </span>
        ) : (
          <T>Stop Hands-On</T>
        )}
      </SharedTooltipTrigger>
    );
  }

  return (
    <SharedTooltipTrigger
      side="left"
      render={<span className="flex w-full" />}
      label={gt("Start Hands-On ({shortcut})", { shortcut: handsOnShortcut })}
    >
      <Button size="sm" className="w-full" disabled={locked} onClick={handsOn.onStart}>
        <PlayIcon />
        <T>Start Hands-On</T>
      </Button>
    </SharedTooltipTrigger>
  );
}

/** The open lesson's zoom and its place among `stepSlugs`. */
function LessonControls({
  slug,
  zoomLevel,
  onZoomChange,
  stepSlugs,
  onSelectNode,
}: Pick<CourseDetailsCardProps, "zoomLevel" | "onZoomChange" | "onSelectNode"> & {
  readonly slug: string;
  readonly stepSlugs: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const stepIndex = stepSlugs.indexOf(slug);
  const previousSlug = stepIndex > 0 ? stepSlugs[stepIndex - 1] : undefined;
  const nextSlug = stepIndex >= 0 ? stepSlugs[stepIndex + 1] : undefined;
  const zoomLabel = (zoom: LearnZoomLevel) => {
    switch (zoom) {
      case "material":
        return gt("Material");
      case "sheet":
        return gt("Sheet", { $context: "condensed study sheet zoom level" });
      case "cue":
        return gt("Cue", { $context: "one-line recall cue zoom level" });
    }
  };

  return (
    <>
      <ToggleGroup
        size="compact"
        className="w-full"
        aria-label={gt("Zoom level")}
        value={[zoomLevel]}
        onValueChange={(values) => {
          const next = ZOOM_LEVELS.find((candidate) => candidate === values[0]);
          if (next) onZoomChange(next);
        }}
      >
        {ZOOM_LEVELS.map((zoom) => (
          <ToggleGroupItem key={zoom} value={zoom} className="flex-1">
            {zoomLabel(zoom)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {stepIndex >= 0 ? (
        <nav aria-label={gt("Lesson steps")} className="flex items-center justify-between gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("Previous module")}
            disabled={previousSlug === undefined}
            onClick={() => {
              if (previousSlug !== undefined) onSelectNode(previousSlug);
            }}
          >
            <ChevronLeftIcon />
          </Button>
          <span
            data-testid="learn-lesson-step"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {gt("{step} of {total}", { step: stepIndex + 1, total: stepSlugs.length })}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("Next module")}
            disabled={nextSlug === undefined}
            onClick={() => {
              if (nextSlug !== undefined) onSelectNode(nextSlug);
            }}
          >
            <ChevronRightIcon />
          </Button>
        </nav>
      ) : null}
    </>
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
          className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "text-warning")}
        />
      );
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
            aria-label={gt("Prerequisites")}
            className="m-0 max-h-[9rem] list-none overflow-y-auto p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
          >
            {visible.map((prereq) => (
              <li key={prereq.slug}>
                <ThreadDetailsControl onClick={() => onSelectNode(prereq.slug)}>
                  <PrerequisiteStatusIcon status={prereq.status} />
                  <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                    {prereq.title}
                  </span>
                </ThreadDetailsControl>
              </li>
            ))}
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
    ? resolveCheckItems(node, gt("Rep 2 · Unassisted Twin-Rep"))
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
  const summary = locked
    ? gt("Locked")
    : !(node ?? selected).hasCheck
      ? gt("No check")
      : node === null
        ? selected.status === "owned"
          ? gt("Passed")
          : selected.hasPendingTwinRep
            ? gt("Rep 2 pending")
            : ""
        : node.lastCheck === undefined
          ? gt("Not checked")
          : passing
            ? counted.length > 0
              ? gt("{passed}/{total} passed", { passed: passedCount, total: counted.length })
              : gt("Passed")
            : twinPending
              ? gt("Rep 2 pending")
              : failedCount > 0
                ? gt("{failed}/{total} failed", { failed: failedCount, total: counted.length })
                : gt("Failed");
  const summaryTone =
    locked || !(node ?? selected).hasCheck
      ? "text-muted-foreground"
      : node === null
        ? selected.status === "owned"
          ? "text-success"
          : selected.hasPendingTwinRep
            ? "text-warning"
            : "text-muted-foreground"
        : node.lastCheck === undefined
          ? "text-muted-foreground"
          : passing
            ? "text-success"
            : twinPending
              ? "text-warning"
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
                <T>Read freely. The check unlocks once you own what this lesson builds on:</T>{" "}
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
              aria-label={gt("Check list")}
              data-testid="learn-check-status"
              className="m-0 flex max-h-[13.5rem] list-none flex-col gap-1.5 overflow-y-auto px-0 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
            >
              {visibleItems.map((item) => (
                <CheckListItem key={item.key} item={item} dimmed={locked} />
              ))}
              {items.length === 0 ? (
                <li className="px-2.5 text-xs text-muted-foreground">
                  {node.hasCheck ? <T>Not checked yet</T> : <T>No check for this module</T>}
                </li>
              ) : null}
            </ul>
          )}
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

function CheckListItem({ item, dimmed }: { readonly item: CheckItem; readonly dimmed: boolean }) {
  const gt = useGT();
  const icon =
    item.state === "passed" ? (
      <CircleCheckIcon aria-label={gt("Passed")} className="mt-0.5 size-3 shrink-0 text-success" />
    ) : item.state === "failed" ? (
      <XCircleIcon aria-label={gt("Failed")} className="mt-0.5 size-3 shrink-0 text-destructive" />
    ) : item.twinRep ? (
      <CircleDotIcon
        aria-label={gt("Not passed yet")}
        className="mt-0.5 size-3 shrink-0 text-warning"
      />
    ) : (
      <CircleIcon
        aria-label={gt("Not passed yet")}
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
  const count = dueNodes.length + mistakes.length;
  if (count === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="learn-details-practice-heading"
      title={gt("Practice Queue")}
      showHeading={false}
    >
      <div className="flex flex-col gap-2">
        <ThreadDetailsControl aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <HistoryIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {gt("Practice Queue")}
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
            {mistakes.map((mistake) => (
              <li key={mistake.id} className="flex flex-col gap-1 rounded-lg border px-2.5 py-2">
                <span className="text-xs text-foreground">{mistake.summary}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {gt("{module} · {clean} of {required} clean passes", {
                    module: titles.get(mistake.nodeSlug) ?? mistake.nodeSlug,
                    clean: mistake.cleanReps,
                    required: mistake.requiredCleanReps,
                  })}
                </span>
                <div className="flex items-center justify-end gap-1">
                  {canResolveMistake ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busyId === mistake.id}
                      onClick={() => onResolveMistake(mistake)}
                    >
                      <T>Mark as fixed</T>
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onOpenLesson(mistake.nodeSlug)}
                  >
                    <T>Practice</T>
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

/** Course mastery as one meter row, like the thread details panel's context window. */
function MasteryRow({ tree }: { readonly tree: LearnTreeSnapshot }) {
  const gt = useGT();
  const summary = summarizeLearnSkillTree(tree);
  // A course of only side missions measures them all; otherwise side missions stay off the bar.
  const hasCore = summary.coreTotal > 0;
  const denominator = hasCore ? summary.coreTotal : summary.total;
  const owned = hasCore ? summary.coreOwned : summary.owned;
  const assisted = hasCore ? summary.coreAssisted : summary.assisted;
  const share = (count: number) =>
    denominator === 0 ? 0 : Math.min(100, (count / denominator) * 100);
  const ownedShare = share(owned);
  const assistedShare = Math.min(100 - ownedShare, share(assisted));
  const detail =
    hasCore && summary.sideTotal > 0
      ? gt(
          "{owned} / {total} Owned · {assisted} Assisted · {percent}% · {sideOwned}/{sideTotal} Side",
          {
            owned,
            total: denominator,
            assisted,
            percent: summary.progressPercent,
            sideOwned: summary.sideOwned,
            sideTotal: summary.sideTotal,
          },
        )
      : gt("{owned} / {total} Owned · {assisted} Assisted · {percent}%", {
          owned,
          total: denominator,
          assisted,
          percent: summary.progressPercent,
        });

  return (
    <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 pt-1 text-xs">
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              tabIndex={0}
              data-testid="learn-details-mastery"
              aria-label={gt("Course mastery: {detail}", { detail })}
              className="group col-span-3 grid h-6 cursor-default grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]"
            />
          }
        >
          <span className="text-muted-foreground group-hover:text-foreground">
            <T>Mastery</T>
          </span>
          <span
            role="progressbar"
            aria-label={gt("Course mastery")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={summary.progressPercent}
            className="flex h-[3px] overflow-hidden rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20"
          >
            <span className="h-full bg-success" style={{ width: `${ownedShare}%` }} />
            <span className="h-full bg-warning" style={{ width: `${assistedShare}%` }} />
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
  // A reading-only stub is open, not locked; its check list already reads "No check".
  if (node.status === "stub") return null;
  switch (learnNodeVisual(node.status)) {
    case "owned":
      return (
        <Badge variant="success" size="sm">
          <CircleCheckIcon />
          <T>Owned</T>
        </Badge>
      );
    case "assisted":
      return (
        <Badge variant="warning" size="sm">
          <CircleDotIcon />
          {node.hasPendingTwinRep ? <T>Assisted · Rep 1/2</T> : <T>Assisted</T>}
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
