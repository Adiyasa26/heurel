import type { LearnConflictResolution, LearnMaterial } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { LearnSourceConflictCard } from "./LearnSourceConflictCard";
import type { SourceConflicts } from "./useLearnSourceConflicts";

export function LearnSourceConflictsDialog({
  conflicts,
  materials,
  openSource,
}: {
  readonly conflicts: SourceConflicts;
  readonly materials: ReadonlyArray<LearnMaterial>;
  readonly openSource: (item: LearnMaterial) => void;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const { closeReview, open } = conflicts;
  const resolved = conflicts.conflicts.filter(({ resolution }) => resolution !== "unresolved");
  /** Each of these leaves for another place, which the dialog would cover. */
  const leaveFor =
    <Args extends ReadonlyArray<unknown>>(go: (...args: Args) => void) =>
    (...args: Args) => {
      closeReview();
      go(...args);
    };
  const cardActions = {
    canResolve: conflicts.canResolve,
    openLesson: leaveFor(conflicts.openLesson),
    askTutor: conflicts.askTutor && leaveFor(conflicts.askTutor),
  };

  const decide = async (conflictId: string, resolution: LearnConflictResolution) => {
    setBusy(true);
    const problem = await conflicts.decide(conflictId, resolution);
    setError(problem);
    setBusy(false);
    if (problem !== undefined) return;
    // The card moved to the other list, so the focus goes on to what is left to decide.
    const next = open.find(({ id }) => id !== conflictId);
    const target =
      next === undefined
        ? panel.current
        : panel.current?.querySelector<HTMLElement>(
            `[data-learn-conflict-id="${CSS.escape(next.id)}"]`,
          );
    target?.focus();
  };
  const card = (conflict: (typeof open)[number]) => (
    <LearnSourceConflictCard
      key={conflict.id}
      conflict={conflict}
      conflicts={cardActions}
      materials={materials}
      busy={busy}
      openSource={leaveFor(openSource)}
      decide={(resolution) => void decide(conflict.id, resolution)}
    />
  );

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) closeReview();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            <T>Sources that disagree</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              You decide what to follow. Your choice changes no lesson, and you can change it later.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div ref={panel} tabIndex={-1} className="flex flex-col gap-4 outline-none">
            <p role="status" className="text-sm text-muted-foreground">
              {open.length === 0
                ? gt`Nothing left to decide.`
                : gt`Disagreements to look at: ${{ count: open.length }}`}
            </p>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {open.map(card)}
            {resolved.length > 0 && (
              <Collapsible>
                <CollapsibleTrigger render={<Button size="xs" variant="ghost-muted" />}>
                  {gt`Resolved: ${{ count: resolved.length }}`}
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <div className="flex flex-col gap-4 pt-2">{resolved.map(card)}</div>
                </CollapsiblePanel>
              </Collapsible>
            )}
            {!conflicts.canResolve && (
              <p className="text-sm text-muted-foreground">
                {gt`Your connection does not have filesystem write permission.`}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={closeReview}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
