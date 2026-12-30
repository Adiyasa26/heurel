import { T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import type { LearnFreshnessState } from "./useLearnFreshness";

function DismissButton({
  freshness,
  onDismissed,
}: {
  readonly freshness: LearnFreshnessState;
  readonly onDismissed?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  if (!freshness.canDismiss || freshness.isDismissed) return null;
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const isSaved = await freshness.dismiss();
        setBusy(false);
        if (isSaved) onDismissed?.();
      }}
    >
      <T>Dismiss</T>
    </Button>
  );
}

function DismissError({ freshness }: { readonly freshness: LearnFreshnessState }) {
  return freshness.dismissError === undefined ? null : (
    <p role="alert" className="text-destructive">
      {freshness.dismissError}
    </p>
  );
}

/** Says above the map that some lessons may be out of date, until the learner puts it aside. */
export function LearnFreshnessBanner({ freshness }: { readonly freshness: LearnFreshnessState }) {
  const gt = useGT();
  const { isDismissed, lessons } = freshness;
  if (isDismissed || lessons.length === 0) return null;
  return (
    <section
      data-testid="learn-freshness-banner"
      aria-label={gt`Lessons that may be out of date`}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 bg-card/85 px-5 py-2.5 text-xs"
    >
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium text-foreground tabular-nums">
          {gt`Lessons that may be out of date: ${{ count: lessons.length }}`}
        </p>
        <DismissError freshness={freshness} />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button size="xs" variant="outline" onClick={freshness.review}>
          <T>Review</T>
        </Button>
        <DismissButton freshness={freshness} />
      </div>
    </section>
  );
}

export function LearnFreshnessDialog({ freshness }: { readonly freshness: LearnFreshnessState }) {
  const gt = useGT();
  const { closeReview, lessons, openLesson } = freshness;
  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) closeReview();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Lessons that may be out of date</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Something these lessons were written from has changed. AI saw only their titles and
              headings, so it can be wrong. Your lessons stay as they are.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="flex flex-col gap-4 text-sm">
            {lessons.map(({ reason, slug, sourceTitle, title }) => (
              <li key={slug} className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5 wrap-anywhere">
                  <p className="font-medium">{title}</p>
                  <p>{reason}</p>
                  {sourceTitle ? (
                    <p className="text-muted-foreground">
                      {gt`Changed source: ${{ source: sourceTitle }}`}
                    </p>
                  ) : null}
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt`Open the lesson ${{ lesson: title }}`}
                  onClick={() => {
                    closeReview();
                    openLesson(slug);
                  }}
                >
                  <T>Open lesson</T>
                </Button>
              </li>
            ))}
          </ul>
          <DismissError freshness={freshness} />
        </DialogPanel>
        <DialogFooter>
          <DismissButton freshness={freshness} onDismissed={closeReview} />
          <Button size="xs" variant="outline" onClick={closeReview}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Looks now whether anything the course was written from has changed. */
export function LearnUpdateCheck({
  freshness,
  hasPages,
}: {
  readonly freshness: LearnFreshnessState;
  readonly hasPages: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { canCheck, check, checkedAt, lessons } = freshness;
  const canStart = canCheck && (hasPages || freshness.canSeeVersion);
  if (!canStart && lessons.length === 0) return null;
  const result = check?.kind === "checked" ? check.result : undefined;
  const isAnswered =
    result !== undefined && result.comparedSources > 0 && result.postponedPages === 0;
  return (
    <div data-testid="learn-update-check" className="flex flex-col items-start gap-1.5 pt-1">
      {lessons.length > 0 && (
        <div className="flex w-full flex-wrap items-center justify-between gap-1">
          <span>{gt`Lessons that may be out of date: ${{ count: lessons.length }}`}</span>
          <Button size="xs" variant="outline" onClick={freshness.review}>
            <T>Review</T>
          </Button>
        </div>
      )}
      <div role="status" className="flex flex-col gap-1 empty:hidden">
        {check?.kind === "checking" && (
          <p>
            <T>Checking for changes…</T>
          </p>
        )}
        {isAnswered && lessons.length === 0 && (
          <p>
            <T>No lesson looks out of date.</T>
          </p>
        )}
        {result?.comparedSources === 0 && (
          <p>
            <T>Nothing could be compared this time.</T>
          </p>
        )}
        {result && result.unreadablePages > 0 && (
          <p>{gt`Pages that could not be read: ${{ count: result.unreadablePages }}`}</p>
        )}
        {result && result.postponedPages > 0 && (
          <p>{gt`Changed pages left for the next check: ${{ count: result.postponedPages }}`}</p>
        )}
      </div>
      {check?.kind === "failed" ? (
        <p role="alert" className="text-destructive">
          {check.error}
        </p>
      ) : null}
      {canStart ? (
        <>
          <Button
            size="xs"
            variant="outline"
            disabled={check?.kind === "checking"}
            onClick={() => void freshness.checkNow()}
          >
            <RefreshCwIcon />
            <T>Check for updates now</T>
          </Button>
          <p className="text-muted-foreground">
            <T>
              Reads your web pages again. Only if something changed, sends parts of it to your AI
              provider.
            </T>
          </p>
        </>
      ) : null}
      {checkedAt ? (
        <p className="text-muted-foreground">
          {gt`Last checked: ${{
            date: new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
              new Date(checkedAt),
            ),
          }}`}
        </p>
      ) : null}
    </div>
  );
}
