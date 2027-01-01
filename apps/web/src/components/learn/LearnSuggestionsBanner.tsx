import type { LearnPatchRecord, LearnTreeSnapshot } from "@heurel/contracts/learn";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";

import { PatchBodyPreview } from "./LearnPatchProposalCard";

interface LearnSuggestionsBannerProps {
  readonly tree: LearnTreeSnapshot;
  readonly suggestions: ReadonlyArray<LearnPatchRecord>;
  readonly inline?: boolean;
  readonly canResolve: boolean;
  readonly busyPatchId: string | null;
  readonly onResolve: (patch: LearnPatchRecord, action: "accept" | "discard") => void;
}

/** Shows the tutor's oldest open suggestion; the next one follows when it is decided. */
export function LearnSuggestionsBanner({
  tree,
  suggestions,
  inline = false,
  canResolve,
  busyPatchId,
  onResolve,
}: LearnSuggestionsBannerProps) {
  const gt = useGT();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const suggestion = suggestions[0];
  if (suggestion === undefined) return null;

  const { op } = suggestion;
  const isLesson = op.op === "split";
  const title = isLesson ? op.childTitle : op.op === "attach" ? op.title : suggestion.summary;
  const lesson =
    tree.nodes.find((node) => node.slug === suggestion.nodeSlug)?.title ?? suggestion.nodeSlug;
  const why = suggestion.reason?.trim() || suggestion.summary;
  const disabled = busyPatchId !== null;
  const decide = (action: "accept" | "discard") => {
    setPreviewId(null);
    onResolve(suggestion, action);
  };
  const decisions = canResolve ? (
    <>
      <Button size="xs" disabled={disabled} onClick={() => decide("accept")}>
        {inline ? <T>Add</T> : isLesson ? <T>Add lesson</T> : <T>Add to lesson</T>}
      </Button>
      <Button size="xs" variant="ghost-muted" disabled={disabled} onClick={() => decide("discard")}>
        {inline ? <T>Not now</T> : <T>Dismiss</T>}
      </Button>
    </>
  ) : null;

  return (
    <section
      data-testid="learn-suggestions-banner"
      aria-label={gt`Suggestion from your tutor`}
      className={
        inline
          ? "flex flex-col items-start gap-1 text-xs"
          : "flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 bg-card/85 px-5 py-2.5 text-xs"
      }
    >
      {inline ? (
        <button
          type="button"
          className="max-w-full cursor-pointer text-start hover:underline"
          aria-label={gt`Preview`}
          onClick={() => setPreviewId(suggestion.id)}
        >
          <span className="block truncate text-muted-foreground">
            <T>Tutor suggests</T>
          </span>
          <b dir="auto" className="line-clamp-2 wrap-anywhere">
            {title}
          </b>
        </button>
      ) : (
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium text-foreground">
            {isLesson ? (
              <T>
                Your tutor suggests an extra lesson: <Var name="title">{title}</Var>
              </T>
            ) : (
              <T>
                Your tutor suggests something extra for <Var name="lesson">{lesson}</Var>:{" "}
                <Var name="title">{title}</Var>
              </T>
            )}
          </p>
          {why ? <p className="text-muted-foreground">{why}</p> : null}
          {suggestions.length > 1 ? (
            <p className="text-muted-foreground tabular-nums">
              {gt`More suggestions after this one: ${{ count: suggestions.length - 1 }}`}
            </p>
          ) : null}
        </div>
      )}
      <div className="flex max-w-full flex-wrap items-center gap-1">
        {!inline && (
          <Button size="xs" variant="outline" onClick={() => setPreviewId(suggestion.id)}>
            <T>Preview</T>
          </Button>
        )}
        {decisions}
      </div>
      <Dialog
        open={previewId === suggestion.id}
        onOpenChange={(open) => {
          if (!open) setPreviewId(null);
        }}
      >
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {isLesson
                ? gt`An extra lesson after ${{ lesson }}. You can finish the course without it.`
                : gt`An addition to the lesson ${{ lesson }}.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {why ? <p className="text-sm">{why}</p> : null}
            <PatchBodyPreview patch={suggestion} full />
          </DialogPanel>
          <DialogFooter>{decisions}</DialogFooter>
        </DialogPopup>
      </Dialog>
    </section>
  );
}
