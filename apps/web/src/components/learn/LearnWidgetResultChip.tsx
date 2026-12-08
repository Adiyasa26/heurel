import { useGT } from "gt-react";
import { CircleCheckIcon, CircleXIcon, RotateCcwIcon, XIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

import type { LearnWidgetCheck } from "./learnWidgetResult";

export interface StagedLearnWidgetResult {
  readonly check: LearnWidgetCheck;
  readonly phase: "staged" | "recording" | "recorded";
}

/** A widget's result, held under the widget until the learner chooses to record it. */
export function LearnWidgetResultChip({
  staged,
  onConfirm,
  onRerun,
  onDismiss,
}: {
  readonly staged: StagedLearnWidgetResult;
  readonly onConfirm: () => void;
  readonly onRerun: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { check, phase } = staged;
  return (
    <div
      role="status"
      data-testid="learn-widget-result"
      data-passed={check.passed}
      data-phase={phase}
      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border/70 px-3 py-2 text-xs"
    >
      {check.passed ? (
        <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
      ) : (
        <CircleXIcon aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
      )}
      <span className="shrink-0 font-medium text-foreground">
        {check.passed
          ? gt("Widget says: passed")
          : gt("Widget says: not yet", { $context: "a self-check in a widget did not pass" })}
      </span>
      <span className="min-w-0 flex-1 basis-40 break-words text-muted-foreground">
        {check.summary}
      </span>
      <span className="ms-auto flex shrink-0 items-center gap-1">
        {phase === "recorded" ? (
          <span className="text-muted-foreground">
            {gt("Recorded", { $context: "a check result was saved to the course" })}
          </span>
        ) : (
          <>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={phase === "recording"}
              onClick={onRerun}
            >
              <RotateCcwIcon />
              {gt("Try again")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={phase === "recording"}
              onClick={onConfirm}
            >
              {phase === "recording" ? <Spinner size="sm" /> : null}
              {gt("Record result")}
            </Button>
          </>
        )}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Dismiss result")}
          disabled={phase === "recording"}
          onClick={onDismiss}
        >
          <XIcon />
        </Button>
      </span>
    </div>
  );
}
