import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { ASSISTED_HINT_LEVEL, isLearnFailureHelpOffered } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { LifeBuoyIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

/** What to offer first after repeated failures, given what this surface can do. */
export const learnFailureOffer = (
  node: LearnNodeDocument,
  can: { readonly canHint: boolean; readonly canExplain: boolean; readonly canReview: boolean },
): "hint" | "explain" | "review" | null => {
  const help = node.failureEscalation;
  if (help === undefined || !isLearnFailureHelpOffered(help)) return null;
  if (can.canReview && help.recommendedPrerequisite !== undefined) return "review";
  // Rung 4 is the solution, and a quiz has no solo lap to earn mastery back after rung 3.
  const lastRung = node.quiz === undefined ? ASSISTED_HINT_LEVEL : ASSISTED_HINT_LEVEL - 1;
  const hasHint = can.canHint && node.hintLevel < lastRung;
  if (can.canExplain && (help.tier !== "hint" || !hasHint)) return "explain";
  return hasHint ? "hint" : null;
};

interface LearnFailureHelpProps {
  readonly node: LearnNodeDocument;
  readonly busy: boolean;
  readonly onHint: (() => void) | undefined;
  /** Asks for a different explanation; absent where no tutor can answer. */
  readonly onExplain: (() => void) | undefined;
  /** The overlay has no lesson page, so its explanation is asked for in the app. */
  readonly explainInApp?: boolean;
  readonly onReview: ((slug: string) => void) | undefined;
  readonly onDismiss: (() => void) | undefined;
  /** For a surface that shows this lesson's hints nowhere else. */
  readonly showHint?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties | undefined;
  /** Actions of the surface that belong beside the offer. */
  readonly children?: ReactNode;
}

/** Offered help after 3, 5 and 7 real failures in a row. It never reveals the solution. */
export function LearnFailureHelp({
  node,
  busy,
  onHint,
  onExplain,
  explainInApp = false,
  onReview,
  onDismiss,
  showHint = false,
  className,
  style,
  children,
}: LearnFailureHelpProps) {
  const gt = useGT();
  const offer = learnFailureOffer(node, {
    canHint: onHint !== undefined,
    canExplain: onExplain !== undefined,
    canReview: onReview !== undefined,
  });
  if (offer === null) return null;
  const review = node.failureEscalation?.recommendedPrerequisite;
  const hint = showHint ? node.hints.at(-1)?.text : undefined;

  return (
    <div
      role="status"
      data-testid="learn-failure-help"
      data-offer={offer}
      className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-2 text-xs", className)}
      style={style}
    >
      <LifeBuoyIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-40 flex-1 space-y-0.5">
        <p className="font-medium text-foreground">
          {offer === "review" ? (
            <T>Still stuck? This builds on an earlier lesson. A short review may help.</T>
          ) : offer === "explain" ? (
            <T>Still stuck? Another way of explaining it may help.</T>
          ) : (
            <T>Stuck on this check? A hint may help.</T>
          )}
        </p>
        {offer === "hint" && node.hintLevel + 1 >= ASSISTED_HINT_LEVEL ? (
          <p className="text-warning">
            <T>After the next hint, a pass counts as Assisted.</T>
          </p>
        ) : null}
        {hint ? (
          <p className="max-h-24 overflow-auto whitespace-pre-wrap text-muted-foreground">{hint}</p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {children}
        {offer === "review" && review !== undefined ? (
          <Button size="xs" className="max-w-full" onClick={() => onReview?.(review.slug)}>
            <span className="truncate">{gt`Review ${{ title: review.title }}`}</span>
          </Button>
        ) : null}
        {offer !== "hint" && onExplain !== undefined ? (
          <Button
            size="xs"
            variant={offer === "explain" ? "default" : "outline"}
            onClick={onExplain}
          >
            {explainInApp ? <T>Open full lesson</T> : <T>Try a different explanation</T>}
          </Button>
        ) : null}
        {offer === "hint" ? (
          <Button size="xs" disabled={busy} onClick={onHint}>
            {node.hintLevel === 0 ? <T>Show a hint</T> : <T>Next hint</T>}
          </Button>
        ) : null}
        {onDismiss !== undefined ? (
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={onDismiss}>
            <T>Not now</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
