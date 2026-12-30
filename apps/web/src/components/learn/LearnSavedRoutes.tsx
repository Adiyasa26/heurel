import type {
  LearnCourseIdSource,
  LearnRouteChange,
  LearnSavedRouteView,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  buildLearnRouteSlugs,
  isLearnNodeDone,
  isLearnNodeOpenable,
  learnContinueSlug,
} from "@heurel/shared/learnTree";
import { part, plural, T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  EllipsisIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RouteIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "~/components/ui/menu";

/** The saved route the learner follows, when the active choice names one that still applies. */
export function activeLearnSavedRoute(
  tree: Pick<LearnTreeSnapshot, "routes"> | null,
): LearnSavedRouteView | null {
  const active = tree?.routes?.active;
  if (active?.kind !== "saved") return null;
  return tree?.routes?.saved.find((route) => route.id === active.routeId) ?? null;
}

/** The goal the map should focus for the saved choice: a chosen goal, or a followed route's goal. */
export function learnRouteGoalOf(tree: Pick<LearnTreeSnapshot, "routes">): string | null {
  const active = tree.routes?.active;
  if (active?.kind === "goal") return active.goalSlug;
  return activeLearnSavedRoute(tree)?.goalSlug ?? null;
}

/** A saved route's steps the course still has, in the learner's order. */
function presentLearnRouteSteps(route: LearnSavedRouteView): ReadonlyArray<string> {
  const missing = new Set(route.missingSteps);
  return route.steps.filter((slug) => !missing.has(slug));
}

/**
 * The steps of the route on show for `goalSlug`: a followed saved route's, in the learner's order,
 * when it is the one focused, else the goal's own route. Empty without a route.
 */
export function learnFollowedRouteSlugs(
  tree: Pick<LearnTreeSnapshot, "routes" | "nodes">,
  goalSlug: string | null,
): ReadonlyArray<string> {
  const saved = activeLearnSavedRoute(tree);
  const steps =
    saved !== null && (saved.goalSlug ?? null) === goalSlug ? presentLearnRouteSteps(saved) : [];
  if (steps.length > 0) return steps;
  return goalSlug === null ? [] : buildLearnRouteSlugs(tree.nodes, goalSlug);
}

interface StepDraft {
  readonly routeId: string;
  readonly name: string;
  readonly steps: ReadonlyArray<string>;
}

export interface LearnSavedRoutesProps {
  readonly tree: LearnTreeSnapshot;
  /** The goal route on the map, which can be saved as a named route. */
  readonly goalSlug: string | null;
  readonly selectedSlug: string | null;
  readonly canEdit: boolean;
  /** Resolves true once the change is saved. */
  readonly onChange: (change: LearnRouteChange) => Promise<boolean>;
  readonly onOpenStep: (slug: string) => void;
  /** Fits inside the narrow details card Path section without card chrome or empty boilerplate. */
  readonly embedded?: boolean;
}

/**
 * The learner's own named paths through a course: save the route on the map, follow or resume
 * one, edit its steps, fork it, pause or delete it. Routes only order nodes; mastery never moves.
 */
export function LearnSavedRoutes({
  tree,
  goalSlug,
  selectedSlug,
  canEdit,
  onChange,
  onOpenStep,
  embedded = false,
}: LearnSavedRoutesProps) {
  const gt = useGT();
  const [draft, setDraft] = useState<StepDraft | null>(null);
  const [pending, setPending] = useState(false);
  // State lags a fast double click by a render; the ref closes the gap before a second save.
  const pendingRef = useRef(false);
  const saved = tree.routes?.saved ?? [];
  const active = activeLearnSavedRoute(tree);
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const titleOf = (slug: string) => bySlug.get(slug)?.title ?? slug;
  const goalSteps = goalSlug === null ? [] : buildLearnRouteSlugs(tree.nodes, goalSlug);
  const goalAlreadySaved = saved.some(
    (route) =>
      route.goalSlug === goalSlug &&
      route.steps.length === goalSteps.length &&
      route.steps.every((slug, index) => slug === goalSteps[index]),
  );

  const run = async (change: LearnRouteChange) => {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    return await onChange(change).finally(() => {
      pendingRef.current = false;
      setPending(false);
    });
  };
  const resume = (route: LearnSavedRouteView) => {
    const steps = presentLearnRouteSteps(route);
    // A finished route reopens its first step rather than doing nothing; never a planned one.
    const target =
      // A route the learner resumes goes on, also after an early final project.
      learnContinueSlug({ nodes: tree.nodes }, { routeSlugs: steps }) ??
      steps.find((slug) => {
        const node = bySlug.get(slug);
        return node !== undefined && isLearnNodeOpenable(node);
      });
    if (target !== undefined) onOpenStep(target);
  };
  const follow = async (route: LearnSavedRouteView) => {
    if (route.id === active?.id) return resume(route);
    if (await run({ action: "select", route: { kind: "saved", routeId: route.id } })) {
      resume(route);
    }
  };
  const saveDraft = async () => {
    if (draft === null || draft.steps.length === 0 || draft.name.trim() === "") return;
    const ok = await run({
      action: "update",
      routeId: draft.routeId,
      name: draft.name.trim(),
      steps: draft.steps,
    });
    if (ok) setDraft(null);
  };
  const moveStep = (index: number, by: -1 | 1) => {
    if (draft === null) return;
    const steps = [...draft.steps];
    const [step] = steps.splice(index, 1);
    if (step === undefined) return;
    steps.splice(Math.max(0, Math.min(steps.length, index + by)), 0, step);
    setDraft({ ...draft, steps });
  };

  const canSaveGoal = goalSlug !== null && goalSteps.length > 0 && canEdit && !goalAlreadySaved;

  if (embedded && saved.length === 0 && !canSaveGoal) return null;

  return (
    <section
      className={
        embedded ? "mt-2 flex flex-col gap-2 border-t border-border/65 pt-2" : "flex flex-col gap-3"
      }
      data-testid="learn-saved-routes"
    >
      {embedded ? (
        saved.length > 0 ? (
          <h4 className="px-2.5 text-2xs font-medium text-muted-foreground select-none">
            <T>Your routes</T>
          </h4>
        ) : null
      ) : (
        <header className="flex items-center gap-2">
          <RouteIcon className="size-4 text-muted-foreground" />
          <h3 className="font-medium text-sm">
            <T>Your routes</T>
          </h3>
        </header>
      )}

      {canSaveGoal ? (
        <div className={embedded ? "px-1" : undefined}>
          <Button
            size={embedded ? "xs" : "compact"}
            variant="outline"
            className={embedded ? "w-full justify-start" : undefined}
            disabled={pending}
            onClick={() =>
              void run({
                action: "create",
                name: titleOf(goalSlug).slice(0, 80),
                steps: goalSteps,
                goalSlug,
                activate: true,
              })
            }
          >
            <PlusIcon />
            <span className="min-w-0 truncate">{gt`Save route to ${{ goal: titleOf(goalSlug) }}`}</span>
          </Button>
        </div>
      ) : null}

      {saved.length === 0 ? (
        embedded ? null : (
          <p className="text-muted-foreground text-xs">
            <T>
              Pick a goal on the map, then save its route here to come back to it from any device.
            </T>
          </p>
        )
      ) : (
        <ul className={embedded ? "flex flex-col gap-1.5 px-1" : "flex flex-col gap-2"}>
          {saved.map((route) => {
            const present = presentLearnRouteSteps(route);
            const doneCount = present.filter((slug) => {
              const node = bySlug.get(slug);
              return node !== undefined && isLearnNodeDone(node);
            }).length;
            const isActive = route.id === active?.id;
            const paused = route.deactivatedAt !== undefined;
            const editing = draft?.routeId === route.id ? draft : null;
            const menu = canEdit ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size={embedded ? "icon-xs" : "icon-sm"}
                      variant="ghost"
                      aria-label={gt`Options for ${{ route: route.name }}`}
                    />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem
                    onClick={() =>
                      setDraft({ routeId: route.id, name: route.name, steps: route.steps })
                    }
                  >
                    <PencilIcon className="size-4" />
                    <MenuItemLabel>
                      <T>Edit steps</T>
                    </MenuItemLabel>
                  </MenuItem>
                  <MenuItem
                    onClick={() =>
                      void run({
                        action: "fork",
                        routeId: route.id,
                        name: gt`${{ route: route.name }} (copy)`.slice(0, 80),
                      })
                    }
                  >
                    <CopyIcon className="size-4" />
                    <MenuItemLabel>
                      <T>Make a copy</T>
                    </MenuItemLabel>
                  </MenuItem>
                  {isActive ? (
                    <MenuItem onClick={() => void run({ action: "select", route: null })}>
                      <XIcon className="size-4" />
                      <MenuItemLabel>
                        <T>Stop following</T>
                      </MenuItemLabel>
                    </MenuItem>
                  ) : null}
                  <MenuItem
                    onClick={() =>
                      void run({
                        action: paused ? "reactivate" : "deactivate",
                        routeId: route.id,
                      })
                    }
                  >
                    {paused ? <PlayIcon className="size-4" /> : <PauseIcon className="size-4" />}
                    <MenuItemLabel>{paused ? <T>Unpause</T> : <T>Pause</T>}</MenuItemLabel>
                  </MenuItem>
                  <MenuItem onClick={() => void run({ action: "delete", routeId: route.id })}>
                    <Trash2Icon className="size-4" />
                    <MenuItemLabel>
                      <T>Delete</T>
                    </MenuItemLabel>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            ) : null;
            const actionButton =
              !paused && present.length > 0 ? (
                <Button
                  size={embedded ? "xs" : "compact"}
                  variant={isActive ? "default" : "outline"}
                  disabled={pending || (!isActive && !canEdit)}
                  onClick={() => void follow(route)}
                >
                  <PlayIcon />
                  {isActive ? <T>Resume</T> : <T>Follow</T>}
                </Button>
              ) : null;
            return (
              <li
                key={route.id}
                data-route-id={route.id}
                data-active={isActive || undefined}
                className={
                  embedded
                    ? "flex flex-col gap-1.5 rounded-lg border border-border/70 px-2 py-1.5"
                    : "flex flex-col gap-2 rounded-lg border border-border p-2"
                }
              >
                {embedded ? (
                  <>
                    <div className="flex items-center gap-1">
                      <p className="min-w-0 flex-1 truncate font-medium text-xs text-foreground">
                        {route.name}
                      </p>
                      {menu}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="min-w-0 flex-1 text-2xs text-muted-foreground tabular-nums">
                        {gt`${plural({ count: present.length }, { "=1": "1 step", other: part`${{ count: present.length }} steps` })} · ${{ done: doneCount }} done`}
                      </p>
                      {isActive ? (
                        <Badge size="sm" variant="info">
                          <T>Following</T>
                        </Badge>
                      ) : null}
                      {paused ? (
                        <Badge size="sm" variant="secondary">
                          <T>Paused</T>
                        </Badge>
                      ) : null}
                      {actionButton}
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-sm">{route.name}</p>
                      <p className="text-muted-foreground text-xs">
                        {gt`${plural({ count: present.length }, { "=1": "1 step", other: part`${{ count: present.length }} steps` })} · ${{ done: doneCount }} done`}
                      </p>
                    </div>
                    {isActive ? (
                      <Badge size="sm" variant="info">
                        <T>Following</T>
                      </Badge>
                    ) : null}
                    {paused ? (
                      <Badge size="sm" variant="secondary">
                        <T>Paused</T>
                      </Badge>
                    ) : null}
                    {actionButton}
                    {menu}
                  </div>
                )}

                {route.missingSteps.length > 0 ? (
                  <p className="text-warning-foreground text-xs" data-testid="learn-route-missing">
                    {gt`${plural({ count: route.missingSteps.length }, { "=1": "1 step is no longer in the course.", other: part`${{ count: route.missingSteps.length }} steps are no longer in the course.` })}`}
                  </p>
                ) : null}

                {editing ? (
                  <div className="flex flex-col gap-2">
                    <Input
                      value={editing.name}
                      maxLength={80}
                      aria-label={gt`Route name`}
                      onChange={(event) => setDraft({ ...editing, name: event.target.value })}
                    />
                    <ol className="flex flex-col gap-1">
                      {editing.steps.map((slug, index) => {
                        const missing = !bySlug.has(slug);
                        return (
                          <li key={slug} className="flex items-center gap-1 text-xs">
                            <span className="w-5 text-muted-foreground tabular-nums">
                              {index + 1}
                            </span>
                            <span
                              className={
                                missing
                                  ? "min-w-0 flex-1 truncate text-warning-foreground"
                                  : "min-w-0 flex-1 truncate"
                              }
                            >
                              {missing ? gt`${{ step: slug }} (missing)` : titleOf(slug)}
                            </span>
                            <Button
                              size="icon-micro"
                              variant="ghost"
                              disabled={index === 0}
                              aria-label={gt`Move up`}
                              onClick={() => moveStep(index, -1)}
                            >
                              <ArrowUpIcon />
                            </Button>
                            <Button
                              size="icon-micro"
                              variant="ghost"
                              disabled={index === editing.steps.length - 1}
                              aria-label={gt`Move down`}
                              onClick={() => moveStep(index, 1)}
                            >
                              <ArrowDownIcon />
                            </Button>
                            <Button
                              size="icon-micro"
                              variant="ghost"
                              disabled={editing.steps.length === 1}
                              aria-label={gt`Remove step`}
                              onClick={() =>
                                setDraft({
                                  ...editing,
                                  steps: editing.steps.filter((step) => step !== slug),
                                })
                              }
                            >
                              <XIcon />
                            </Button>
                          </li>
                        );
                      })}
                    </ol>
                    {selectedSlug !== null &&
                    bySlug.has(selectedSlug) &&
                    !editing.steps.includes(selectedSlug) ? (
                      <Button
                        size="compact"
                        variant="ghost"
                        onClick={() =>
                          setDraft({ ...editing, steps: [...editing.steps, selectedSlug] })
                        }
                      >
                        <PlusIcon />
                        {gt`Add ${{ step: titleOf(selectedSlug) }}`}
                      </Button>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <Button size="compact" variant="ghost" onClick={() => setDraft(null)}>
                        <T>Cancel</T>
                      </Button>
                      <Button
                        size="compact"
                        disabled={pending || editing.name.trim() === ""}
                        onClick={() => void saveDraft()}
                      >
                        <T>Save</T>
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {!embedded || saved.length > 0 ? (
        <div className={embedded ? "px-2.5" : undefined}>
          <LearnCourseIdentityNote source={tree.courseIdSource} />
        </div>
      ) : null}
    </section>
  );
}

/** Why progress survives moving the folder, or when it starts to. */
function LearnCourseIdentityNote({ source }: { readonly source: LearnCourseIdSource | undefined }) {
  if (source === undefined) return null;
  return (
    <p className="text-muted-foreground text-xs" data-testid="learn-course-identity">
      {source === "folder" ? (
        <T>
          Your progress is saved with this course from your first step, so you can move or rename
          its folder later.
        </T>
      ) : (
        <T>Your progress stays with this course even if you move or rename its folder.</T>
      )}
    </p>
  );
}
