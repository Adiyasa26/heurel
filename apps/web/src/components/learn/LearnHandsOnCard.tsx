import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnCourseDepth, LearnNodeDocument } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { type Ref, useState } from "react";
import {
  AppWindowIcon,
  CameraIcon,
  CheckCircle2Icon,
  CircleCheckIcon,
  CircleDotIcon,
  EyeIcon,
  PlayIcon,
  SquareIcon,
  TerminalIcon,
  XCircleIcon,
} from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

import {
  deriveLearnGuidance,
  deriveLearnTransferChallenge,
  learnGuidanceShowsStepDetail,
} from "./learnAdaptive.logic";
import { LearnAppHandoff } from "./LearnAppHandoff";
import { resolveLearnDepthPresentation, showLearnStepDetail } from "./learnDepth.logic";
import {
  canCheckLearnNode,
  isLearnCheckPassing,
  ungradedCheck,
  isLearnObservationCheck,
  latestLearnCheck,
  latestRecheckFailed,
  learnCheckCriteria,
  learnStepProgress,
} from "./learnHandsOn.logic";
import { LearnFileCheckControl, type LearnFileCheckControlProps } from "./LearnFileCheckControl";
import { LEARN_NODE_ICONS, learnNodeKindMeta } from "./learnNodeMeta";
import { useLearnShortcutLabel } from "./learnShortcuts";
import { peekLearnTransfer, useLearnTransferMark } from "./learnTransferStore";
import { LearnUngradedLabel } from "./LearnUngradedLabel";
import { LearnOpenExerciseButton } from "./notch/LearnHandsOnParts";

export interface LearnHandsOnCardSession {
  readonly active: boolean;
  readonly activeNodeSlug: string | null;
  readonly activeNodeTitle: string | null;
  readonly onStart: () => void;
  readonly onStop: () => void;
  /** Reopens a browser's closed Hands-On preview while its session keeps running. */
  readonly onShow?: (() => void) | undefined;
}

export interface LearnHandsOnCardProps {
  readonly ref?: Ref<HTMLElement> | undefined;
  readonly node: LearnNodeDocument;
  /** The course's app, when the module names none of its own. */
  readonly courseTargetApp: string | undefined;
  readonly depth: LearnCourseDepth | undefined;
  readonly workspaceRoot: string;
  readonly environmentId: EnvironmentId | null;
  readonly handsOn: LearnHandsOnCardSession;
  readonly canRunCheck: boolean;
  readonly checking: boolean;
  readonly onRunCheck: () => void;
  /** Captures a browser window into the tutor draft for "Check this step" on observation nodes. */
  readonly onSnapWindowForCheck?: (() => void) | undefined;
  /** Grades an uploaded copy of a file-check node's file; the control shows only when set. */
  readonly fileCheck?: Pick<LearnFileCheckControlProps, "check" | "onChecked"> | undefined;
  /** Opens the lesson's public web practice URL in the side-by-side learner-only practice tab. */
  readonly onPracticeHere?: ((url: string) => void) | undefined;
}

/** The lesson's way into practice: what to do in the target app, and the session and check controls. */
export function LearnHandsOnCard({
  ref,
  node,
  courseTargetApp,
  depth,
  workspaceRoot,
  environmentId,
  handsOn,
  canRunCheck,
  checking,
  onRunCheck,
  onSnapWindowForCheck,
  fileCheck,
  onPracticeHere,
}: LearnHandsOnCardProps) {
  const gt = useGT();
  const targetApp = node.targetApp ?? courseTargetApp;
  const locked = node.status === "locked";
  const activeHere = handsOn.active && handsOn.activeNodeSlug === node.slug;
  const activeElsewhere = handsOn.active && !activeHere;
  const steps = node.steps ?? [];
  const activeIndex = learnStepProgress(node).current - 1;
  const presentation = resolveLearnDepthPresentation(depth);
  const pending = ungradedCheck(node);
  const criteria = pending ? [] : learnCheckCriteria(node);
  const recheckFailed = latestRecheckFailed(node);
  const lastCheck = latestLearnCheck(node);
  const passing = isLearnCheckPassing(node);
  const showRunCheck = canRunCheck && canCheckLearnNode(node);
  const checkedByTutor = isLearnObservationCheck(node);
  const handsOnShortcut = useLearnShortcutLabel("toggle-hands-on");
  const checkShortcut = useLearnShortcutLabel("check");
  const KindIcon = LEARN_NODE_ICONS[node.icon ?? learnNodeKindMeta(node).icon];
  const transferScope = { environmentId, workspaceRoot, courseId: node.courseId, slug: node.slug };
  const transferMark = useLearnTransferMark(transferScope);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const transfer = deriveLearnTransferChallenge(node, transferMark);
  // During a delayed challenge the steps stay hidden; opening them is recorded and makes a pass guided.
  const stepsHidden =
    transfer?.mode === "transfer" &&
    transfer.state.phase === "in-progress" &&
    transferMark?.peeked !== true;
  const guidedDetail = learnGuidanceShowsStepDetail(deriveLearnGuidance(node).level);
  // Folded guidance overrides depth both ways: the toggle opens every detail, even on Fast-Track.
  const showDetail = (index: number) =>
    guidedDetail === false
      ? detailsOpen
      : guidedDetail === true || showLearnStepDetail(presentation.stepDetail, index, activeIndex);
  const hasDetails = steps.some((step) => step.detail);

  const checkStatus = checking ? (
    <Badge
      variant="warning"
      size="sm"
      data-testid="learn-hands-on-card-status"
      data-state="running"
    >
      <Spinner size="xs" />
      <T>Running</T>
    </Badge>
  ) : pending ? (
    <Badge
      variant="warning"
      size="sm"
      data-testid="learn-hands-on-card-status"
      data-state={pending}
    >
      <LearnUngradedLabel status={pending} />
    </Badge>
  ) : lastCheck ? (
    <Badge
      variant={passing ? "success" : "error"}
      size="sm"
      data-testid="learn-hands-on-card-status"
      data-state={passing ? "passed" : "failed"}
    >
      {passing ? <CheckCircle2Icon /> : <XCircleIcon />}
      {!passing ? (
        recheckFailed ? (
          <T>Recheck failed</T>
        ) : (
          <T>Failed</T>
        )
      ) : node.status === "owned" ? (
        gt`Passed · Mastered`
      ) : node.status === "assisted" || node.status === "verified" ? (
        gt`Passed · Assisted`
      ) : (
        <T>Passed</T>
      )}
    </Badge>
  ) : null;

  return (
    <section
      ref={ref}
      aria-label={gt`Hands-On Practice`}
      data-testid="learn-hands-on-card"
      className="flex flex-col gap-4 rounded-2xl border border-border/80 bg-card/60 p-5 sm:p-6"
    >
      <header className="flex flex-wrap items-center gap-2">
        <KindIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 text-base font-semibold text-foreground">
          <T>Your turn</T>
        </h2>
        {targetApp ? (
          <Badge variant="outline" size="sm" data-testid="learn-hands-on-card-app">
            {targetApp}
          </Badge>
        ) : null}
        {activeHere ? (
          <Badge variant="info" size="sm" data-testid="learn-hands-on-card-session">
            <CircleDotIcon />
            <T>Active</T>
          </Badge>
        ) : null}
        {checkStatus}
      </header>

      {node.exercisePath ? (
        <LearnOpenExerciseButton
          environmentId={environmentId}
          workspaceRoot={workspaceRoot}
          exercisePath={node.exercisePath}
          targetApp={targetApp}
        />
      ) : null}

      <LearnAppHandoff node={node} targetApp={targetApp} onPracticeHere={onPracticeHere} />
      {steps.length > 0 && stepsHidden ? (
        <div
          data-testid="learn-hands-on-card-steps-hidden"
          className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground"
        >
          <span className="min-w-0 flex-1">
            <T>Steps are hidden for the challenge.</T>
          </span>
          <Button size="xs" variant="outline" onClick={() => peekLearnTransfer(transferScope)}>
            <EyeIcon />
            <T>Peek at steps (counts as guided)</T>
          </Button>
        </div>
      ) : steps.length > 0 ? (
        <ol data-testid="learn-hands-on-card-steps" className="flex flex-col gap-1.5">
          {steps.map((step, index) => (
            <li key={step.id} className="flex items-start gap-2.5 text-sm">
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-sm text-xs tabular-nums",
                  step.done ? "bg-success/16 text-success" : "bg-muted text-muted-foreground",
                )}
              >
                {step.done ? <CheckCircle2Icon className="size-3" /> : index + 1}
              </span>
              <span className={cn("min-w-0", step.done && "text-muted-foreground line-through")}>
                {step.title}
                {step.detail && showDetail(index) ? (
                  <span className="block text-xs text-muted-foreground">{step.detail}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {steps.length > 0 && !stepsHidden && hasDetails && guidedDetail === false ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="self-start"
          data-testid="learn-hands-on-card-details-toggle"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          {detailsOpen ? <T>Fold step details</T> : <T>Show step details</T>}
        </Button>
      ) : null}

      {criteria.length > 0 ? (
        <ul
          aria-label={gt`Acceptance criteria`}
          data-testid="learn-hands-on-card-criteria"
          className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2"
        >
          {criteria.map((criterion) => (
            <li key={criterion.label} className="flex items-start gap-2 text-sm">
              {criterion.passed ? (
                <CheckCircle2Icon
                  aria-label={gt`Passed`}
                  className="mt-0.5 size-3.5 shrink-0 text-success"
                />
              ) : (
                <XCircleIcon
                  aria-label={gt`Failed`}
                  className="mt-0.5 size-3.5 shrink-0 text-destructive"
                />
              )}
              <span className="min-w-0">{criterion.label}</span>
            </li>
          ))}
        </ul>
      ) : !lastCheck?.sandboxed &&
        !node.assessmentCapability &&
        (node.checkSpec ?? node.fileCheck) ? (
        <p
          data-testid="learn-hands-on-card-check"
          className="flex min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground"
        >
          <TerminalIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="shrink-0">
            <T>Checked by</T>
          </span>
          <code className="min-w-0 truncate font-mono">
            {node.checkSpec?.command ?? node.fileCheck?.path}
          </code>
        </p>
      ) : null}
      {criteria.length === 0 && lastCheck && lastCheck.output.trim().length > 0 ? (
        <p
          role="status"
          data-testid="learn-hands-on-card-check-output"
          className={cn(
            "line-clamp-4 text-xs whitespace-pre-line",
            pending || lastCheck.passed ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {lastCheck.output.trim()}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {activeHere && handsOn.onShow ? (
          <Button size="sm" onClick={handsOn.onShow}>
            <AppWindowIcon />
            <T>Show Hands-On</T>
          </Button>
        ) : null}
        {activeHere ? (
          <SharedTooltipTrigger
            label={
              handsOnShortcut
                ? gt`Stop Hands-On (${{ shortcut: handsOnShortcut }})`
                : gt`Stop Hands-On`
            }
            render={<Button size="sm" variant="destructive-outline" onClick={handsOn.onStop} />}
          >
            <SquareIcon />
            <T>Stop Hands-On</T>
          </SharedTooltipTrigger>
        ) : (
          <SharedTooltipTrigger
            label={
              activeElsewhere && handsOn.activeNodeTitle
                ? gt`Hands-On: ${{ module: handsOn.activeNodeTitle }}`
                : handsOnShortcut
                  ? gt`Start Hands-On (${{ shortcut: handsOnShortcut }})`
                  : gt`Start Hands-On`
            }
            render={<span className="flex" />}
          >
            <Button size="sm" disabled={locked} onClick={handsOn.onStart}>
              <PlayIcon />
              {activeElsewhere ? <T>Switch Hands-On here</T> : <T>Start Hands-On</T>}
            </Button>
          </SharedTooltipTrigger>
        )}
        {activeElsewhere && handsOn.onShow ? (
          <Button size="sm" variant="outline" onClick={handsOn.onShow}>
            <AppWindowIcon />
            <T>Show Hands-On</T>
          </Button>
        ) : null}
        {activeElsewhere ? (
          <SharedTooltipTrigger
            label={
              handsOnShortcut
                ? gt`Stop Hands-On (${{ shortcut: handsOnShortcut }})`
                : gt`Stop Hands-On`
            }
            render={<Button size="sm" variant="destructive-outline" onClick={handsOn.onStop} />}
          >
            <SquareIcon />
            <T>Stop Hands-On</T>
          </SharedTooltipTrigger>
        ) : null}
        {showRunCheck ? (
          <SharedTooltipTrigger
            label={
              checkedByTutor
                ? checkShortcut
                  ? gt`Ask the tutor to check this step (${{ shortcut: checkShortcut }})`
                  : gt`Ask the tutor to check this step`
                : checkShortcut
                  ? gt`Run Check (${{ shortcut: checkShortcut }})`
                  : gt`Run Check`
            }
            render={<Button size="sm" variant="outline" disabled={checking} onClick={onRunCheck} />}
          >
            <CircleCheckIcon />
            {checkedByTutor ? <T>Check with tutor</T> : <T>Run Check</T>}
          </SharedTooltipTrigger>
        ) : null}
        {showRunCheck && checkedByTutor && onSnapWindowForCheck ? (
          <SharedTooltipTrigger
            label={gt`Snap a window to check this step with the tutor`}
            render={
              <Button
                size="sm"
                variant="outline"
                disabled={checking}
                onClick={onSnapWindowForCheck}
              />
            }
          >
            <CameraIcon />
            <T>Snap window</T>
          </SharedTooltipTrigger>
        ) : null}
        {showRunCheck && fileCheck ? (
          <LearnFileCheckControl
            environmentId={environmentId}
            node={node}
            disabled={checking}
            check={fileCheck.check}
            onChecked={fileCheck.onChecked}
          />
        ) : null}
      </div>
    </section>
  );
}
