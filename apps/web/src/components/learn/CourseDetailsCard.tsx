import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type {
  LearnCourseDepth,
  LearnFsrsRating,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
  LearnZoomLevel,
} from "@t3tools/contracts/learn";
import { resolveLearnNodeRole, unmetLearnPrerequisites } from "@t3tools/shared/learnTree";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  FlagIcon,
  GraduationCapIcon,
  LockIcon,
  RouteIcon,
  SquareArrowOutUpRightIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { OpenInPicker } from "~/components/chat/OpenInPicker";
import { fileManagerActionForPath } from "~/components/chat/OpenInPicker.logic";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";

import { LEARN_DEPTH_LABELS, LEARN_DEPTHS } from "./learnDepth.logic";
import {
  isLearnCheckPassing,
  isLearnNativeAppExercise,
  joinLearnWorkspacePath,
  learnCheckCriteria,
  learnTwinRepCheckCriteria,
} from "./learnHandsOn.logic";
import {
  activeLearnMistakes,
  isLearnNodeDue,
  learnDueSlugSet,
  learnNodeVisual,
} from "./learnSkillTree.logic";
import { LearnNativeAppOpenLabel, useOpenLearnExercise } from "./notch/LearnHandsOnParts";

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
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string;
  readonly depth: LearnCourseDepth;
  readonly canSetDepth: boolean;
  readonly onDepthChange: (depth: LearnCourseDepth) => void;
  readonly lessonOpen: boolean;
  readonly zoomLevel: LearnZoomLevel;
  readonly onZoomChange: (zoom: LearnZoomLevel) => void;
  readonly onAskTutorAboutNode: (() => void) | undefined;
  /** The target-app picker; the page owns it because a running session changes what it locks. */
  readonly targetApp: ReactNode;
  readonly canRecordReview: boolean;
  readonly canResolveMistake: boolean;
  readonly busyId: string | null;
  readonly onSelectNode: (slug: string) => void;
  readonly onOpenLesson: (slug: string) => void;
  readonly onRecordReview: (slug: string, rating: LearnFsrsRating) => void;
  readonly onResolveMistake: (mistake: LearnMistakeEntry) => void;
  readonly onClose: () => void;
  /** The goal Route Mode is narrowed to, if any. */
  readonly routeGoalSlug?: string | null;
  /** Without it the card offers no route to a locked module. */
  readonly onBuildRoute?: ((slug: string) => void) | undefined;
}

/** A floating card over the stage: the selected module, the session setup, and what to practice. */
export function CourseDetailsCard({
  tree,
  selected,
  nodeDoc,
  environmentId,
  workspaceRoot,
  depth,
  canSetDepth,
  onDepthChange,
  lessonOpen,
  zoomLevel,
  onZoomChange,
  onAskTutorAboutNode,
  targetApp,
  canRecordReview,
  canResolveMistake,
  busyId,
  onSelectNode,
  onOpenLesson,
  onRecordReview,
  onResolveMistake,
  onClose,
  routeGoalSlug = null,
  onBuildRoute,
}: CourseDetailsCardProps) {
  const gt = useGT();
  const resolve = useMessages();
  const doc = nodeDoc !== null && nodeDoc.slug === selected?.slug ? nodeDoc : null;
  const unmet = selected
    ? unmetLearnPrerequisites(selected, new Map(tree.nodes.map((node) => [node.slug, node])))
    : [];
  const role = selected ? resolveLearnNodeRole(selected) : "core";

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
    <aside
      aria-label={gt("Course details")}
      data-testid="learn-course-details"
      className="dropdown-glass absolute top-3 right-3 z-10 flex max-h-[calc(100%-1.5rem)] w-[288px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl"
    >
      <ScrollArea scrollFade className="min-h-0">
        <div className="group/details-items">
          <ThreadDetailsSection
            headingId="learn-details-module-heading"
            title={gt("Selected module")}
            separated={false}
            showHeading={false}
          >
            {selected ? (
              <div className="flex flex-col gap-2 px-2.5 pt-1.5 pb-1">
                <div className="flex items-start gap-2">
                  <h3 className="min-w-0 flex-1 pt-0.5 text-sm font-semibold text-foreground">
                    {selected.title}
                  </h3>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Hide course details")}
                    onClick={onClose}
                  >
                    <XIcon />
                  </Button>
                </div>
                {doc?.zoomContent.cue ? (
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {doc.zoomContent.cue}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-1">
                  <NodeStatusBadge node={selected} />
                  {role === "capstone" ? (
                    <Badge variant="outline">
                      <FlagIcon />
                      <T>Capstone</T>
                    </Badge>
                  ) : role === "side" ? (
                    <Badge variant="outline">
                      <T>Side mission</T>
                    </Badge>
                  ) : null}
                </div>
                {lessonOpen ? (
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
                ) : unmet.length > 0 ? (
                  <div className="flex flex-col gap-2" data-testid="learn-details-blocked">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs text-muted-foreground">
                        <T>Needs first</T>
                      </span>
                      {unmet.map((prereq) => (
                        <ThreadDetailsControl
                          key={prereq.slug}
                          className="-mx-2.5 w-auto"
                          onClick={() => onSelectNode(prereq.slug)}
                        >
                          <LockIcon
                            aria-hidden="true"
                            className={THREAD_DETAILS_PANEL_ICON_CLASS}
                          />
                          <span
                            className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}
                          >
                            {prereq.title}
                          </span>
                        </ThreadDetailsControl>
                      ))}
                    </div>
                    <div className="flex gap-1.5">
                      {onBuildRoute && routeGoalSlug !== selected.slug ? (
                        <Button
                          size="sm"
                          className="flex-1"
                          onClick={() => onBuildRoute(selected.slug)}
                        >
                          <RouteIcon />
                          <T>Build route to here</T>
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1"
                        onClick={() => onOpenLesson(selected.slug)}
                      >
                        <BookOpenIcon />
                        <T>Open Lesson</T>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button size="sm" className="w-full" onClick={() => onOpenLesson(selected.slug)}>
                    <BookOpenIcon />
                    <T>Open Lesson</T>
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-2 px-2.5 pt-1.5 pb-1">
                <p className="min-w-0 flex-1 pt-0.5 text-xs text-muted-foreground">
                  <T>Select a module on the skill tree.</T>
                </p>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("Hide course details")}
                  onClick={onClose}
                >
                  <XIcon />
                </Button>
              </div>
            )}
          </ThreadDetailsSection>

          {selected && (environmentId !== null || onAskTutorAboutNode) ? (
            <ThreadDetailsSection
              headingId="learn-details-actions-heading"
              title={gt("Actions")}
              showHeading={false}
            >
              <div className="flex flex-col">
                {environmentId !== null && doc?.exercisePath && isLearnNativeAppExercise(doc) ? (
                  <LearnOpenInNativeApp
                    environmentId={environmentId}
                    workspaceRoot={workspaceRoot}
                    exercisePath={doc.exercisePath}
                    targetApp={doc.targetApp ?? tree.targetApp}
                  />
                ) : environmentId !== null ? (
                  <LearnOpenInEditor
                    environmentId={environmentId}
                    workspaceRoot={workspaceRoot}
                    path={
                      doc?.exercisePath
                        ? joinLearnWorkspacePath(workspaceRoot, doc.exercisePath)
                        : workspaceRoot
                    }
                    isFile={doc?.exercisePath !== undefined}
                  />
                ) : null}
                {onAskTutorAboutNode ? (
                  <ThreadDetailsControl onClick={onAskTutorAboutNode}>
                    <GraduationCapIcon
                      aria-hidden="true"
                      className={THREAD_DETAILS_PANEL_ICON_CLASS}
                    />
                    <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                      <T>Ask Tutor</T>
                    </span>
                  </ThreadDetailsControl>
                ) : null}
              </div>
            </ThreadDetailsSection>
          ) : null}

          <ThreadDetailsSection headingId="learn-details-session-heading" title={gt("Session")}>
            <div className="flex flex-col">
              {targetApp}
              <div className="flex flex-col gap-1.5 px-2.5 pt-1.5">
                <span className="text-xs text-muted-foreground">
                  <T>Depth</T>
                </span>
                <ToggleGroup
                  size="compact"
                  className="w-full"
                  aria-label={gt("Course depth")}
                  value={[depth]}
                  disabled={!canSetDepth}
                  onValueChange={(values) => {
                    const next = LEARN_DEPTHS.find((candidate) => candidate === values[0]);
                    if (next && next !== depth) onDepthChange(next);
                  }}
                >
                  {LEARN_DEPTHS.map((value) => (
                    <ToggleGroupItem key={value} value={value} className="flex-1">
                      {resolve(LEARN_DEPTH_LABELS[value])}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>
          </ThreadDetailsSection>

          {selected && doc !== null ? (
            <ThreadDetailsSection
              headingId="learn-details-check-heading"
              title={gt("Check", { $context: "notch tab showing the last verification" })}
              showHeading={false}
            >
              <CheckStatus node={doc} />
            </ThreadDetailsSection>
          ) : null}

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

function LearnOpenInEditor({
  environmentId,
  workspaceRoot,
  path,
  isFile,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly path: string;
  readonly isFile: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  // An exercise file is revealed in its folder; opening it would launch its default app instead.
  const fileManagerAction = fileManagerActionForPath({
    isFolder: !isFile,
    isSettled: true,
    canReveal: serverConfig?.shellRevealInFileManager === true,
  });
  return (
    <OpenInPicker
      environmentId={environmentId}
      keybindings={keybindings}
      availableEditors={serverConfig?.availableEditors ?? []}
      openInCwd={path}
      openInCwdIsFile={isFile}
      projectRoot={workspaceRoot}
      enableShortcut={false}
      displayMode="panel"
      fileManagerAction={fileManagerAction}
    />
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

/** The same criteria the hands-on overlay counts, so both agree on what the check looks for. */
function CheckStatus({ node }: { readonly node: LearnNodeDocument }) {
  const gt = useGT();
  const criteria = learnCheckCriteria(node);
  const twin = learnTwinRepCheckCriteria(node);
  return (
    <div className="flex flex-col gap-1 px-2.5 py-1" data-testid="learn-check-status">
      <span className="text-xs font-medium text-foreground">
        {!node.hasCheck ? (
          <T>No check for this module</T>
        ) : node.lastCheck === undefined ? (
          <T>Not checked yet</T>
        ) : isLearnCheckPassing(node) ? (
          <T>Last check passed</T>
        ) : node.lastCheck.passed && twin?.state === "pending" ? (
          <T>Rep 1 passed · Rep 2 not checked yet</T>
        ) : node.lastCheck.passed ? (
          <T>Rep 1 passed · Rep 2 failed</T>
        ) : (
          <T>Last check failed</T>
        )}
      </span>
      {criteria.map((criterion) => (
        <CheckStatusItem key={criterion.label} passed={criterion.passed}>
          {criterion.label}
        </CheckStatusItem>
      ))}
      {twin ? (
        <div data-testid="learn-check-status-twin-rep" data-state={twin.state}>
          <span className="flex items-start gap-1.5 text-xs">
            {twin.state === "passed" ? (
              <CircleCheckIcon
                aria-label={gt("Passed")}
                className="mt-0.5 size-3 shrink-0 text-success"
              />
            ) : twin.state === "failed" ? (
              <XCircleIcon
                aria-label={gt("Failed")}
                className="mt-0.5 size-3 shrink-0 text-destructive"
              />
            ) : (
              <CircleDotIcon
                aria-label={gt("Not passed yet")}
                className="mt-0.5 size-3 shrink-0 text-warning"
              />
            )}
            <span className="min-w-0">
              <span className="text-foreground">
                <T>Rep 2 · Unassisted Twin-Rep</T>
              </span>
              <span className="line-clamp-2 block text-muted-foreground">{twin.prompt}</span>
            </span>
          </span>
          {twin.criteria.map((criterion) => (
            <CheckStatusItem key={criterion.label} passed={criterion.passed} nested>
              {criterion.label}
            </CheckStatusItem>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CheckStatusItem({
  passed,
  nested = false,
  children,
}: {
  readonly passed: boolean;
  readonly nested?: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <span className={cn("flex items-start gap-1.5 text-xs", nested && "ps-4.5")}>
      {passed ? (
        <CircleCheckIcon
          aria-label={gt("Passed")}
          className="mt-0.5 size-3 shrink-0 text-success"
        />
      ) : (
        <CircleIcon
          aria-label={gt("Not passed yet")}
          className="mt-0.5 size-3 shrink-0 text-muted-foreground"
        />
      )}
      <span className="min-w-0 text-muted-foreground">{children}</span>
    </span>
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
        <ThreadDetailsControl
          tone="muted"
          aria-expanded={expanded}
          className="justify-between"
          onClick={() => setExpanded(!expanded)}
        >
          <span className="min-w-0 flex-1 text-left text-xs font-medium">
            {gt("Practice Queue · {count}", { count })}
          </span>
          {expanded ? (
            <ChevronDownIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronRightIcon aria-hidden="true" className="size-3.5" />
          )}
        </ThreadDetailsControl>
        {expanded ? (
          <ul className="flex flex-col gap-1.5 px-2.5 pb-1">
            {dueNodes.map((node) => {
              const recalling = recallSlug === node.slug;
              const cue = nodeDoc?.slug === node.slug ? nodeDoc.zoomContent.cue : null;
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

function NodeStatusBadge({ node }: { readonly node: LearnTreeNodeSummary }) {
  switch (learnNodeVisual(node.status)) {
    case "owned":
      return (
        <Badge variant="success">
          <CircleCheckIcon />
          <T>Owned</T>
        </Badge>
      );
    case "assisted":
      return (
        <Badge variant="warning">
          <CircleDotIcon />
          {node.hasPendingTwinRep ? <T>Assisted · Rep 1/2</T> : <T>Assisted</T>}
        </Badge>
      );
    case "active":
      return (
        <Badge variant="info">
          <CircleDotIcon />
          <T>Active</T>
        </Badge>
      );
    case "locked":
      return (
        <Badge variant="secondary">
          <LockIcon />
          <T>Locked</T>
        </Badge>
      );
  }
}
