import type { LearnHintStep, LearnNodeDocument } from "@heurel/contracts/learn";
import type { ReactNode } from "react";
import { T, useGT, Var } from "gt-react";
import {
  AlertCircleIcon,
  CameraIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  LifeBuoyIcon,
  LightbulbIcon,
  MessageCircleQuestionMarkIcon,
  PlayIcon,
  RepeatIcon,
  XCircleIcon,
} from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel } from "~/components/ui/collapsible";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";

import {
  ungradedCheck,
  isLearnObservationCheck,
  latestLearnCheck,
  latestRecheckFailed,
} from "./learnHandsOn.logic";
import { LearnUngradedLabel } from "./LearnUngradedLabel";
import type { LearnQuickHelpControl } from "./learnQuickHelpStore";
import { isLearnNodeAssistedAwaitingTwinRep, nextLearnHintKindLabel } from "./learnPane.logic";

interface LearnChallengeBarProps {
  readonly node: LearnNodeDocument;
  readonly canRunCheck: boolean;
  readonly canRequestHint: boolean;
  readonly canStartTwinRep: boolean;
  readonly runningCheck: boolean;
  readonly requestingHint: boolean;
  readonly startingTwinRep: boolean;
  readonly onRunCheck: () => void;
  readonly onRequestHint: () => void;
  readonly onStartTwinRep: () => void;
  /** The step's Quick Help; its chip and Back to Mastery show while it is on. */
  readonly quickHelp?: LearnQuickHelpControl | undefined;
  /** Sends the failed check to the docked tutor; the button shows only when this is set. */
  readonly onAskTutorAboutFailure?: (() => void) | undefined;
  /** Checks an uploaded copy of the node's file, beside Run Check. */
  readonly fileCheckControl?: ReactNode;
  /** Captures a browser window into the tutor draft for "Check this step" on observation nodes. */
  readonly onSnapWindowForCheck?: (() => void) | undefined;
}

function HintKindBadge({ kind }: { readonly kind: LearnHintStep["kind"] }) {
  const gt = useGT();
  switch (kind) {
    case "nudge":
      return (
        <Badge size="sm" variant="secondary">
          {gt({ context: "hint ladder rung 1" })`Nudge`}
        </Badge>
      );
    case "concept":
      return (
        <Badge size="sm" variant="info">
          {gt({ context: "hint ladder rung 2" })`Concept`}
        </Badge>
      );
    case "fragment":
      return (
        <Badge size="sm" variant="warning">
          {gt({ context: "hint ladder rung 3" })`Fragment`}
        </Badge>
      );
    case "reveal":
      return (
        <Badge size="sm" variant="warning">
          {gt({ context: "hint ladder rung 4" })`Reveal`}
        </Badge>
      );
  }
}

export function LearnChallengeBar({
  node,
  canRunCheck,
  canRequestHint,
  canStartTwinRep,
  runningCheck,
  requestingHint,
  startingTwinRep,
  onRunCheck,
  onRequestHint,
  onStartTwinRep,
  quickHelp,
  onAskTutorAboutFailure,
  fileCheckControl,
  onSnapWindowForCheck,
}: LearnChallengeBarProps) {
  const gt = useGT();
  const [detailsOpen, setDetailsOpen] = useState(false);

  const awaitingTwinRep = isLearnNodeAssistedAwaitingTwinRep(node);
  const nextKind = nextLearnHintKindLabel(node.hintLevel);
  const latestCheck = latestLearnCheck(node);
  const recheckFailed = latestRecheckFailed(node);
  const hasDetails = latestCheck !== undefined || node.hints.length > 0;
  const pending = ungradedCheck(node);
  const checkFailed = latestCheck !== undefined && !latestCheck.passed;
  const expanded = detailsOpen || checkFailed || node.hints.length > 0;

  const hintTooltip = (() => {
    if (!canRequestHint) return gt`Your connection does not have filesystem write permission.`;
    switch (nextKind) {
      case "nudge":
        return gt`Reveal rung 1: Nudge`;
      case "concept":
        return gt`Reveal rung 2: Concept`;
      case "fragment":
        return gt`Reveal rung 3: Fragment (a pass still counts as Assisted)`;
      case "reveal":
        return gt`Reveal rung 4: Reveal (logs a mistake)`;
      case null:
        return gt`All 4 hints revealed`;
    }
  })();

  const runCheckTooltip = !node.hasCheck
    ? gt`This node has no automated check.`
    : canRunCheck
      ? gt`Run verification check`
      : node.status === "locked"
        ? gt`Locked: pass parent check to unlock`
        : isLearnObservationCheck(node)
          ? gt`The tutor checks this step, and it is not available here.`
          : gt`Your connection does not have terminal permission to run checks.`;

  const checkStatusBadge = (() => {
    if (!node.hasCheck) {
      return (
        <Badge size="sm" variant="secondary">
          <T>No check</T>
        </Badge>
      );
    }
    if (latestCheck === undefined) {
      return (
        <Badge size="sm" variant="outline">
          <T>Not checked</T>
        </Badge>
      );
    }
    if (pending)
      return (
        <Badge size="sm" variant="warning">
          <LearnUngradedLabel status={pending} />
        </Badge>
      );
    if (latestCheck.passed) {
      return (
        <Badge size="sm" variant="success">
          <CheckCircle2Icon />
          <T>Passed</T>
        </Badge>
      );
    }
    return (
      <Badge size="sm" variant="error">
        <XCircleIcon />
        {recheckFailed ? <T>Recheck failed</T> : <T>Failed</T>}
      </Badge>
    );
  })();

  return (
    <div
      aria-label={gt`Challenge and verifier bar`}
      className="flex shrink-0 flex-col border-t border-border/70 bg-background/95 px-3 py-2"
    >
      {node.twinRep?.status === "pending" ? (
        <Alert variant="warning" className="mb-2">
          <RepeatIcon />
          <AlertTitle>
            <T>
              Solo lap for mastery (<Var>{node.twinRep.conceptTag}</Var>)
            </T>
          </AlertTitle>
          <AlertDescription>
            <p>{node.twinRep.prompt}</p>
            {node.twinRep.startedAt !== undefined ? (
              <p className="font-medium" data-testid="learn-twin-rep-in-progress">
                <T>Solo lap running · redo it from memory, then Check</T>
              </p>
            ) : node.twinRep.assistedPassAt !== undefined ? (
              <SharedTooltipTrigger
                label={
                  canStartTwinRep
                    ? gt`Close the solution first; a hint after this restarts the solo lap.`
                    : gt`Your connection does not have filesystem write permission.`
                }
                render={
                  <span className="self-start">
                    <Button
                      disabled={!canStartTwinRep || startingTwinRep}
                      size="xs"
                      variant="outline"
                      onClick={onStartTwinRep}
                    >
                      {startingTwinRep ? <Spinner size="xs" /> : <RepeatIcon />}
                      <T>Start solo lap</T>
                    </Button>
                  </span>
                }
              />
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {checkStatusBadge}
          {node.checkChangedSincePass ? (
            <Badge size="sm" variant="warning" data-testid="learn-challenge-check-changed">
              <T>Changed since you passed</T>
            </Badge>
          ) : null}
          {quickHelp?.active ? (
            <>
              <Badge size="sm" variant="warning" data-testid="learn-quick-help-chip">
                <LifeBuoyIcon />
                <T>Quick Help</T>
              </Badge>
              <Button size="xs" variant="ghost" onClick={quickHelp.stop}>
                <T>Back to Mastery</T>
              </Button>
            </>
          ) : null}
          {awaitingTwinRep ? (
            <Badge size="sm" variant="warning">
              <T>Assisted · a solo lap makes it Mastered</T>
            </Badge>
          ) : null}
          {!latestCheck?.sandboxed &&
          !node.assessmentCapability &&
          (node.checkSpec?.command ?? node.fileCheck?.path) ? (
            <code className="hidden max-w-56 truncate rounded bg-muted/70 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground sm:inline">
              {node.checkSpec?.command ?? node.fileCheck?.path}
            </code>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {checkFailed && !pending && onAskTutorAboutFailure ? (
            <Button size="xs" variant="outline" onClick={onAskTutorAboutFailure}>
              <MessageCircleQuestionMarkIcon />
              <T>Explain failure</T>
            </Button>
          ) : null}
          <SharedTooltipTrigger
            label={hintTooltip}
            render={
              <span>
                <Button
                  disabled={!canRequestHint || requestingHint || node.hintLevel >= 4}
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setDetailsOpen(true);
                    onRequestHint();
                  }}
                >
                  {requestingHint ? <Spinner size="xs" /> : <LightbulbIcon />}
                  <T>
                    Hint (<Var>{node.hintLevel}</Var>/4)
                  </T>
                </Button>
              </span>
            }
          />

          {fileCheckControl}
          {canRunCheck && isLearnObservationCheck(node) && onSnapWindowForCheck ? (
            <SharedTooltipTrigger
              label={gt`Snap a window to check this step with the tutor`}
              render={
                <Button
                  disabled={runningCheck}
                  size="xs"
                  variant="outline"
                  onClick={onSnapWindowForCheck}
                />
              }
            >
              <CameraIcon />
              <T>Snap window</T>
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            label={runCheckTooltip}
            render={
              <span>
                <Button
                  disabled={!node.hasCheck || !canRunCheck || runningCheck}
                  size="xs"
                  variant="default"
                  onClick={() => {
                    setDetailsOpen(true);
                    onRunCheck();
                  }}
                >
                  {runningCheck ? <Spinner size="xs" /> : <PlayIcon />}
                  <T>Run Check</T>
                </Button>
              </span>
            }
          />

          {hasDetails ? (
            <Button
              aria-expanded={expanded}
              aria-label={expanded ? gt`Hide check details` : gt`Show check details`}
              size="icon-xs"
              variant="ghost"
              onClick={() => setDetailsOpen(!expanded)}
            >
              {expanded ? <ChevronDownIcon /> : <ChevronUpIcon />}
            </Button>
          ) : null}
        </div>
      </div>

      {hasDetails ? (
        <Collapsible open={expanded} onOpenChange={setDetailsOpen}>
          <CollapsiblePanel>
            <div className="mt-2 flex max-h-56 flex-col gap-2 overflow-y-auto border-t border-border/60 pt-2">
              {latestCheck &&
              !pending &&
              !latestCheck.passed &&
              (latestCheck.misconceptionTag || latestCheck.feedback) ? (
                <Alert variant="error">
                  <AlertCircleIcon />
                  <AlertTitle>
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <T>Misconception detected</T>
                      {latestCheck.misconceptionTag ? (
                        <Badge size="sm" variant="error">
                          {latestCheck.misconceptionTag}
                        </Badge>
                      ) : null}
                    </span>
                  </AlertTitle>
                  {latestCheck.feedback ? (
                    <AlertDescription>{latestCheck.feedback}</AlertDescription>
                  ) : null}
                </Alert>
              ) : null}

              {latestCheck && latestCheck.output.trim().length > 0 ? (
                <div className="rounded-md border border-border/70 bg-muted/40">
                  <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1 text-2xs text-muted-foreground">
                    <span>
                      <T>Check output</T>
                    </span>
                    {latestCheck.truncated ? (
                      <span>
                        <T>Showing tail</T>
                      </span>
                    ) : null}
                  </div>
                  <pre className="max-h-32 overflow-auto px-2.5 py-2 font-mono text-2xs whitespace-pre-wrap text-foreground/90">
                    {latestCheck.output}
                  </pre>
                </div>
              ) : null}

              {node.hints.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <div className="text-2xs font-medium text-muted-foreground">
                    <T>Revealed hints</T>
                  </div>
                  {node.hints.map((step) => (
                    <div
                      key={step.level}
                      className="rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5 text-xs"
                    >
                      <div className="mb-1 flex items-center gap-1.5">
                        <span className="font-mono text-2xs text-muted-foreground">
                          {step.level}/4
                        </span>
                        <HintKindBadge kind={step.kind} />
                        {step.marksAssisted ? (
                          <Badge size="sm" variant="warning">
                            <T>Assisted</T>
                          </Badge>
                        ) : null}
                      </div>
                      <p className="whitespace-pre-wrap text-foreground/90">{step.text}</p>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </div>
  );
}
