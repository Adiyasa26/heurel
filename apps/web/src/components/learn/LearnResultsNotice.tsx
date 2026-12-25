import { HourglassIcon } from "lucide-react";

import { Button } from "../ui/button";

export interface LearnResultsNoticeProps {
  readonly title: string;
  readonly detail?: string | undefined;
  /** Left out for someone who may only read. */
  readonly action?: string | undefined;
  /** The action runs now. */
  readonly pending?: boolean | undefined;
  readonly onAction: () => void;
  readonly secondAction?: { readonly label: string; readonly run: () => void } | undefined;
}

/** One line above the course that says why nothing is saved, and what the learner can do. */
export function LearnResultsNotice(props: LearnResultsNoticeProps) {
  const { action, detail, onAction, pending = false, secondAction, title } = props;
  return (
    <div className="flex min-w-0 shrink-0 items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2">
      <p role="status" className="min-w-0 text-xs leading-relaxed wrap-anywhere">
        <span className="font-medium">{title}</span>
        {detail && <span className="text-muted-foreground"> {detail}</span>}
      </p>
      <div className="flex shrink-0 items-center gap-1.5">
        {secondAction && (
          <Button size="compact" variant="ghost" disabled={pending} onClick={secondAction.run}>
            {secondAction.label}
          </Button>
        )}
        {action && (
          <Button
            size="compact"
            variant="outline"
            disabled={pending}
            aria-busy={pending}
            onClick={onAction}
          >
            {pending && <HourglassIcon aria-hidden="true" />}
            {action}
          </Button>
        )}
      </div>
    </div>
  );
}
