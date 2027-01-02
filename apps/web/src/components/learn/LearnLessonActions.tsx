import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnCognitiveType,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  isLearnNodeDone,
  resolveLearnNodeKind,
  resolveLearnNodeRole,
  unmetLearnPrerequisites,
  skippedLearnSlugs,
} from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AppWindowIcon,
  BookOpenIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FastForwardIcon,
  GraduationCapIcon,
  PlayIcon,
  RotateCcwIcon,
  SquareIcon,
  SquareArrowOutUpRightIcon,
} from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import type { LearnCoursePanelProps, SelectedConnectedLessonDetails } from "./LearnCoursePanel";
import {
  isLearnNodeHandsOnEligible,
  isFigmaSvgExportExercise,
  isLearnNativeAppExercise,
} from "./learnHandsOn.logic";
import { CheckListBlock, NeedsFirstBlock } from "./LearnLessonChecks";
import { LearnMasteryRule } from "./LearnMasteryRule";
import { findLearnCluster, LEARN_NODE_ICONS, learnNodeKindMeta } from "./learnNodeMeta";
import { LearnNodeStatus } from "./LearnNodeStatus";
import { useLearnShortcutLabel } from "./learnShortcuts";
import {
  isLearnNodeDue,
  isLearnStepUnavailable,
  learnDueSlugSet,
  learnNodeVisual,
} from "./learnSkillTree.logic";
import { type LearnCourseWriting, LearnStepWritingStatus } from "./LearnStagedBuildBar";
import { LearnNativeAppOpenLabel, useOpenLearnExercise } from "./notch/LearnHandsOnParts";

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

export function ConnectedLessonCard({
  lesson,
}: {
  readonly lesson: SelectedConnectedLessonDetails;
}) {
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

export function ExpandedModuleContent({
  tree,
  selected,
  buildsOnLinks,
  onSelectBuildsOn,
  doc,
  unmet,
  lessonOpen,
  onAskTutorAboutNode,
  openIn,
  onSelectNode,
  onOpenLesson,
  handsOn,
  courseWriting,
}: Pick<
  LearnCoursePanelProps,
  | "tree"
  | "buildsOnLinks"
  | "onSelectBuildsOn"
  | "lessonOpen"
  | "onAskTutorAboutNode"
  | "openIn"
  | "onSelectNode"
  | "onOpenLesson"
  | "handsOn"
> & {
  readonly selected: LearnTreeNodeSummary;
  readonly doc: LearnNodeDocument | null;
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly courseWriting: LearnCourseWriting | null;
}) {
  const m = useMessages();
  const visual = learnNodeVisual(selected.status);
  const locked = selected.status === "locked";
  const role = resolveLearnNodeRole(selected);
  // A planned step has no lesson to open yet; its writing status stands in for the action.
  const unwritten = isLearnStepUnavailable(selected);
  const canOpenLesson = !locked && !lessonOpen && !unwritten;
  const canReadLockedLesson = locked && !lessonOpen && !unwritten;
  const canAskTutor = onAskTutorAboutNode !== undefined;
  // Article and quiz modules have nothing to practise; a running session can always stop.
  const handsOnEligible = isLearnNodeHandsOnEligible(tree, selected, doc);
  const showHandsOn = handsOn !== undefined && !handsOn.active && lessonOpen && handsOnEligible;
  const showCheckList = selected.hasCheck || doc?.lastCheck !== undefined;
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
        {/* The open lesson shows the rule itself, hands-on practice only after a pass. */}
        {(!lessonOpen ||
          (resolveLearnNodeKind(selected) === "hands-on" &&
            !isLearnNodeDone(selected) &&
            doc?.lastCheck?.passed !== true)) &&
        selected.cognitiveType &&
        selected.hasCheck &&
        visual !== "owned" ? (
          <LearnMasteryRule
            cognitiveType={selected.cognitiveType}
            status={selected.status}
            lastCheckPassed={doc?.lastCheck?.passed === true}
          />
        ) : null}
      </div>
      {!lessonOpen ? <LearnStepWritingStatus writing={courseWriting} node={selected} /> : null}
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
      {buildsOnLinks && buildsOnLinks.length > 0 ? (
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

export function HandsOnButton({
  handsOn,
  selectedSlug,
  locked,
  eligible,
}: {
  readonly handsOn: NonNullable<LearnCoursePanelProps["handsOn"]>;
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

export function ClusterMasteryBlock({
  tree,
  clusterId,
  clusterTitle,
  canRedoCluster,
  busy,
  onOpenLesson,
  onRedoCluster,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly clusterId: string;
  readonly clusterTitle: string;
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
    (node) => (node.hasQuiz === true || node.kind === "quiz") && node.status !== "locked",
  );

  if (testedOutCount === 0 && (unownedTestableCount === 0 || diagnosticQuizNode === undefined)) {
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

export function LessonStepNav({
  footer = false,
  ready,
  pendingStepRef,
  slug,
  stepSlugs,
  onSelectNode,
}: Pick<LearnCoursePanelProps, "onSelectNode"> & {
  readonly slug: string;
  readonly footer?: boolean;
  readonly ready: boolean;
  readonly pendingStepRef: React.RefObject<{ slug: string; direction: string | null } | null>;
  readonly stepSlugs: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const navRef = useRef<HTMLElement>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the button that was pressed left the page with its lesson, and the focus with it
  useLayoutEffect(() => {
    const nav = navRef.current;
    const lastStep = pendingStepRef.current;
    if (!nav || footer || lastStep?.slug !== slug) return;
    const page = nav.closest<HTMLElement>('[data-slot="learn-page"]');
    const active = nav.ownerDocument.activeElement;
    if (ready || !lastStep.direction) pendingStepRef.current = null;
    if (active !== nav.ownerDocument.body && active !== page) return;
    // Otherwise workspace focus recovery picks the same button even for a mouse click.
    const button =
      ready && lastStep.direction
        ? nav.querySelector<HTMLElement>(`[data-step="${lastStep.direction}"]:enabled`)
        : null;
    (button ?? page)?.focus({ preventScroll: true });
  }, [slug, footer, ready, pendingStepRef]);
  const go = (direction: "previous" | "next", to: string | undefined, detail: number) => {
    if (to === undefined) return;
    pendingStepRef.current = { slug: to, direction: detail === 0 ? direction : null };
    onSelectNode(to);
  };
  const stepIndex = stepSlugs.indexOf(slug);
  if (stepIndex < 0) return null;
  const previousSlug = stepIndex > 0 ? stepSlugs[stepIndex - 1] : undefined;
  const nextSlug = stepSlugs[stepIndex + 1];

  return (
    <nav
      ref={navRef}
      aria-label={
        footer ? gt`Lessons` : gt({ context: "the steps of the open route or course" })`Steps`
      }
      className="flex items-center justify-between gap-1"
    >
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={footer ? gt`Previous lesson` : gt`Previous step`}
        disabled={previousSlug === undefined}
        data-step="previous"
        onClick={(event) => go("previous", previousSlug, event.detail)}
      >
        <ChevronLeftIcon className="block!" />
      </Button>
      <span
        data-testid={footer ? undefined : "learn-lesson-step"}
        className="text-xs text-muted-foreground tabular-nums"
      >
        {gt`${{ step: stepIndex + 1 }} of ${{ total: stepSlugs.length }}`}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={footer ? gt`Next lesson` : gt`Next step`}
        disabled={nextSlug === undefined}
        data-step="next"
        onClick={(event) => go("next", nextSlug, event.detail)}
      >
        <ChevronRightIcon className="block!" />
      </Button>
    </nav>
  );
}
