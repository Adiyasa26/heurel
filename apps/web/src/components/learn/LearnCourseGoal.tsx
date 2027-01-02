import type { LearnTreeNodeSummary, LearnTreeSnapshot } from "@heurel/contracts/learn";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  learnContinueSlug,
  resolveLearnNodeRole,
  resolveLearnRecommendedGoal,
} from "@heurel/shared/learnTree";
import { part, plural, T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  CircleCheckIcon,
  HistoryIcon,
  ListChecksIcon,
  PlayIcon,
  RouteIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import type { LearnCoursePanelProps } from "./LearnCoursePanel";
import { LearnNodeStatusIcon } from "./LearnNodeStatus";
import {
  estimateLearnRouteMinutes,
  learnNodeVisual,
  learnPathSuggestions,
  summarizeLearnSkillTree,
} from "./learnSkillTree.logic";

const RESUME_AFTER_MS = 8 * 60 * 60 * 1000;
const GREETED_STORAGE_KEY = "heurel:learn-map-greeted";
const FIRST_LINE_ICON_CLASS = "flex h-5 shrink-0 items-center self-start";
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

/** The one lesson that both the first button and the chapter list call next. */
export function courseNextSlug(
  tree: LearnTreeSnapshot,
  route: {
    readonly routeSlugs: ReadonlyArray<string>;
    readonly routeChosen?: boolean | undefined;
  },
) {
  const routing = route.routeSlugs.length > 0;
  return learnContinueSlug(routing && route.routeChosen ? { nodes: tree.nodes } : tree, {
    routeSlugs: routing ? route.routeSlugs : undefined,
  });
}

export function ProjectSection({
  tree,
  onOpenLesson,
  routeSlugs,
  routeChosen,
  onRouteGoalChange,
  onShowDueReviews,
}: Pick<
  LearnCoursePanelProps,
  "tree" | "onOpenLesson" | "onRouteGoalChange" | "onShowDueReviews"
> & {
  readonly routeSlugs: ReadonlyArray<string>;
  readonly routeChosen: boolean;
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
  const nextSlug = courseNextSlug(tree, { routeSlugs, routeChosen });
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
        ? gt`Up next`
        : recommendedLeft.length === 0
          ? null
          : recommendedLeft.length < recommendedSteps.length || lastNode !== undefined
            ? gt`Resume`
            : gt`Start`;
  const takeNextStep = () => {
    if (next === undefined) return;
    setResume(null);
    if (!routing && recommendedGoal !== null && !tree.routes?.active)
      onRouteGoalChange?.(recommendedGoal);
    onOpenLesson(next.slug);
  };

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- remembers in this viewer's storage that the welcome back was shown, so it greets once per break
  useEffect(() => {
    if (resume !== null) writeGreeted(resume.key);
  }, [resume]);

  return (
    <section aria-label={gt`Project`} className="px-1.5">
      <div className="flex flex-col">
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
            <button
              type="button"
              className="learn-panel-line my-1 justify-center gap-1.5 bg-(--home-flag) text-(--home-ink) hover:bg-(--home-flag) hover:opacity-90"
              data-testid="learn-details-next"
              onClick={takeNextStep}
            >
              <PlayIcon aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 truncate font-medium">
                <b>{primary}</b> <bdi>{next?.title}</bdi>
              </span>
            </button>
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
            {dueCount > 0 && onShowDueReviews ? (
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
      </div>
    </section>
  );
}

const PATH_SUGGESTIONS_INITIAL_COUNT = 3;

export function PathSection({
  tree,
  onSelectNode,
  routeGoalSlug,
  routeChosen,
  routeSlugs,
  savedRouteName,
  previewingRecommendation,
  onRouteGoalChange,
  onExploreSidePath,
  onOpenPretest,
  expanded,
  onToggle,
}: Pick<
  LearnCoursePanelProps,
  | "tree"
  | "onSelectNode"
  | "routeSlugs"
  | "savedRouteName"
  | "routeChosen"
  | "previewingRecommendation"
  | "onExploreSidePath"
  | "onOpenPretest"
> & {
  readonly routeGoalSlug: string | null;
  readonly onRouteGoalChange: (slug: string | null) => void;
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
  const suggestions = expanded || routeSteps.length === 0 ? learnPathSuggestions(tree) : [];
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
  if (routeSteps.length === 0 && suggestions.length === 0 && !onOpenPretest) return null;

  return (
    <section aria-label={gt({ context: "a learning path through the course map" })`Path`}>
      <div className="flex flex-col">
        <button
          type="button"
          className="learn-panel-line font-semibold"
          aria-expanded={expanded}
          data-testid="learn-details-path-toggle"
          onClick={onToggle}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={cn("size-3.5 shrink-0", !expanded && "-rotate-90")}
          />
          <span className="min-w-0 flex-1 truncate">
            <T>Goal</T>
          </span>
          {!expanded && routeSteps.length > 0 ? (
            <>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
              <span className="shrink-0 text-xs font-normal text-primary tabular-nums">
                {`${routeDone} / ${routeSteps.length}`}
              </span>
            </>
          ) : null}
        </button>
        {expanded ? (
          <div data-testid="learn-path-suggestions" className="flex flex-col gap-0.5 px-1.5">
            {routeChosen && (
              <ThreadDetailsControl onClick={() => onRouteGoalChange(null)}>
                <T>Leave route focus</T>
              </ThreadDetailsControl>
            )}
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
    </section>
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

export function MasteryRow({ tree }: { readonly tree: LearnTreeSnapshot }) {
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
