import type {
  LearnPatchRecord,
  LearnSuggestChangesFromSourceResult,
} from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { CheckIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../ui/badge";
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
import { PatchBodyPreview, PatchOpBadge } from "./LearnPatchProposalCard";
import type {
  CourseSourceReviewBridge,
  SourceChangeAction,
  SourceChangeDecision,
} from "./useLearnCourseMaterials";

export function LearnSourceChangeReviewDialog({
  source,
  result,
  decided,
  onDecided,
  bridge,
  close,
}: {
  readonly source: string;
  readonly result: LearnSuggestChangesFromSourceResult;
  readonly decided: ReadonlyMap<string, SourceChangeDecision>;
  readonly onDecided: (decided: ReadonlyMap<string, SourceChangeDecision>) => void;
  readonly bridge: CourseSourceReviewBridge;
  readonly close: () => void;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const patches = result.proposedPatches;
  const open = patches.filter((patch) => !decided.has(patch.id));
  const lessons = [...new Set(patches.map((patch) => patch.nodeSlug))];
  const locked = busy || !bridge.canResolve;

  const resolve = async (targets: readonly LearnPatchRecord[], action: SourceChangeAction) => {
    setBusy(true);
    setError(undefined);
    const next = new Map(decided);
    for (const patch of targets) {
      const response = await bridge.resolve(patch.id, action);
      if (!response.ok) {
        setError(response.message);
        break;
      }
      next.set(patch.id, action === "accept" ? "accepted" : "discarded");
      onDecided(new Map(next));
    }
    await bridge.settle();
    setBusy(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) close();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Suggested changes</T>
          </DialogTitle>
          <DialogDescription>
            {gt`From ${{ source }}. Nothing changes until you accept it.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {result.summary && <p className="text-sm">{result.summary}</p>}
          {lessons.map((slug) => (
            <section key={slug} className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">{bridge.lessonTitle(slug)}</h3>
              {patches.map((patch) => {
                if (patch.nodeSlug !== slug) return null;
                const decision = decided.get(patch.id);
                return (
                  <article
                    key={patch.id}
                    data-learn-source-change-id={patch.id}
                    className="rounded-lg border border-border/80 bg-card/60 p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        <PatchOpBadge op={patch.op.op} />
                        <span className="min-w-0 text-xs font-medium">{patch.summary}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {decision === undefined ? (
                          <>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={locked}
                              onClick={() => void resolve([patch], "discard")}
                            >
                              <Trash2Icon />
                              <T>Discard</T>
                            </Button>
                            <Button
                              size="xs"
                              disabled={locked}
                              onClick={() => void resolve([patch], "accept")}
                            >
                              <CheckIcon />
                              <T>Accept</T>
                            </Button>
                          </>
                        ) : decision === "accepted" ? (
                          <>
                            <Badge size="sm" variant="success">
                              <T>Accepted</T>
                            </Badge>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={locked}
                              onClick={() => void resolve([patch], "revert")}
                            >
                              <Undo2Icon />
                              <T>Revert</T>
                            </Button>
                          </>
                        ) : (
                          <Badge size="sm" variant="outline">
                            <T>Discarded</T>
                          </Badge>
                        )}
                      </div>
                    </div>
                    {patch.anchor?.text && patch.op.op !== "rewrite" ? (
                      <blockquote className="mt-2 border-l-2 border-primary/40 pl-2 text-xs whitespace-pre-wrap text-muted-foreground">
                        {patch.anchor.text}
                      </blockquote>
                    ) : null}
                    <PatchBodyPreview patch={patch} full />
                  </article>
                );
              })}
            </section>
          ))}
          {!bridge.canResolve && (
            <p className="text-sm text-muted-foreground">
              {gt`Your connection does not have filesystem write permission.`}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          {open.length > 1 ? (
            <>
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => void resolve(open, "discard")}
              >
                <T>Discard all</T>
              </Button>
              <Button disabled={locked} onClick={() => void resolve(open, "accept")}>
                <T>Accept all</T>
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={close}>
              <T>Close</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
