import type { LearnNodeDocument, LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";

export function LearnLockedPreview({
  node,
  unmetPrerequisites,
  onSelectNode,
  onBackToMap,
  unlockCheck,
}: {
  readonly node: LearnNodeDocument;
  readonly unmetPrerequisites: ReadonlyArray<LearnTreeNodeSummary>;
  readonly onSelectNode: (slug: string) => void;
  readonly onBackToMap?: (() => void) | undefined;
  readonly unlockCheck?: ReactNode;
}) {
  const gt = useGT();
  const blockers = node.blockingPrerequisites ?? unmetPrerequisites;
  const requiresPractice = blockers.some(
    (entry) =>
      entry.cognitiveType === "procedure" ||
      entry.cognitiveType === "design" ||
      (entry.kind === "hands-on" && entry.cognitiveType === undefined),
  );
  return (
    <article
      data-testid="learn-locked-lesson-banner"
      className="mx-auto flex w-full max-w-xl flex-col gap-5 pt-8"
    >
      <header>
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <LockIcon aria-hidden="true" className="size-3.5" />
          <T>Lesson preview</T>
        </p>
        <h1 className="learn-article-title mt-3 font-semibold text-balance text-foreground">
          {node.title}
        </h1>
        <p className="learn-article-lede mt-3 leading-relaxed text-pretty break-words text-muted-foreground">
          {node.teaser ?? node.zoomContent.cue}
        </p>
      </header>
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">
          {requiresPractice ? <T>Complete these hands-on lessons first</T> : <T>Prerequisites</T>}
        </h2>
        <ul className="grid gap-1">
          {blockers.map((prereq) => (
            <li key={prereq.slug}>
              <button
                type="button"
                onClick={() => onSelectNode(prereq.slug)}
                className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-start text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="min-w-0 break-words">{gt`Go to ${{ lesson: prereq.title }}`}</span>
                <ArrowRightIcon
                  className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                  aria-hidden="true"
                />
              </button>
            </li>
          ))}
        </ul>
        {unlockCheck ? (
          <div className="flex flex-wrap items-center gap-3 border-t pt-4">
            <span className="flex-1 text-sm text-muted-foreground">
              <T>Already know some of this?</T>
            </span>
            {unlockCheck}
          </div>
        ) : null}
      </div>
      {onBackToMap ? (
        <div>
          <Button variant="outline" size="sm" onClick={onBackToMap}>
            <T>Back to map</T>
          </Button>
        </div>
      ) : null}
    </article>
  );
}
