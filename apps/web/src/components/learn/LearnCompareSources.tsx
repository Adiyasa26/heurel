import type { LearnMaterial } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { ScaleIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { conflictSideName } from "./learnSourceConflict.logic";
import type { SourceConflicts } from "./useLearnSourceConflicts";

export const COMPARED_SOURCE_LIMIT = 4;

export const canCompareMaterial = (item: LearnMaterial) => !item.needsConsent && !item.missing;

/** Compares the learner's sources with each other or with the lessons, after they agree to it. */
export function LearnCompareSources({
  conflicts,
  materials,
}: {
  readonly conflicts: SourceConflicts;
  readonly materials: ReadonlyArray<LearnMaterial>;
}) {
  const gt = useGT();
  /** Undefined while the choice is closed. */
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const [withLessons, setWithLessons] = useState(false);
  const { comparison, hasLessons, modelLabel, open } = conflicts;
  const usable = materials.filter(canCompareMaterial);
  const sourceIds = usable.flatMap(({ sourceId }) => (picked?.has(sourceId) ? [sourceId] : []));
  // One source has nothing else to be compared with.
  const includeLessons = hasLessons && (withLessons || sourceIds.length === 1);
  const canStart = usable.length > 1 || (usable.length === 1 && hasLessons);

  return (
    <div className="flex flex-col gap-1.5 pt-1">
      {open.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span>{gt`Sources that disagree: ${{ count: open.length }}`}</span>
          <Button size="xs" variant="outline" onClick={conflicts.review}>
            <T>Review</T>
          </Button>
        </div>
      )}
      {comparison?.kind === "comparing" ? (
        <div className="flex items-center gap-1.5">
          <span role="status" className="min-w-0 flex-1">
            <T>Comparing your sources…</T>
          </span>
          <Button size="xs" variant="outline" onClick={conflicts.stop}>
            <T>Stop</T>
          </Button>
        </div>
      ) : comparison !== undefined ? (
        <div className="flex flex-col items-start gap-1">
          {comparison.kind === "failed" ? (
            <p role="alert" className="text-destructive">
              {comparison.error}
            </p>
          ) : (
            <p role="status">
              {comparison.result.nothingToCompare ? null : comparison.result.added === 0 ? (
                <T>No new disagreements found.</T>
              ) : (
                gt`New disagreements found: ${{ count: comparison.result.added }}`
              )}
            </p>
          )}
          {comparison.kind === "compared" && comparison.result.lessons?.open === 0 && (
            <p>
              <T>None of your lessons is open yet, so no lesson was compared.</T>
            </p>
          )}
          {comparison.kind === "compared" &&
            comparison.result.lessons &&
            comparison.result.lessons.open > comparison.result.lessons.compared && (
              <p className="text-muted-foreground">
                {gt`Lessons compared, closest to your sources first: ${{
                  compared: comparison.result.lessons.compared,
                }} of ${{ total: comparison.result.lessons.open }}`}
              </p>
            )}
          {comparison.kind === "compared" && comparison.result.cutTexts.length > 0 && (
            <p className="text-muted-foreground">
              {gt`Too long, so only the beginning was compared: ${{
                names: comparison.result.cutTexts
                  .map((text) => conflictSideName(text, materials))
                  .join(", "),
              }}`}
            </p>
          )}
          <Button size="xs" variant="ghost-muted" onClick={conflicts.dismissComparison}>
            <T>Dismiss</T>
          </Button>
        </div>
      ) : null}
      {!conflicts.canCompare || !canStart || comparison?.kind === "comparing" ? null : picked ===
        undefined ? (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              setPicked(
                new Set(usable.slice(-COMPARED_SOURCE_LIMIT).map(({ sourceId }) => sourceId)),
              )
            }
          >
            <ScaleIcon />
            <T>Compare sources</T>
          </Button>
          {open.length === 0 && conflicts.conflicts.length > 0 && (
            <Button size="xs" variant="ghost-muted" onClick={conflicts.review}>
              <T>Past disagreements</T>
            </Button>
          )}
        </div>
      ) : (
        <fieldset className="flex flex-col items-start gap-1.5">
          <legend className="pb-1.5">
            <T>Find where these disagree (up to 4):</T>
          </legend>
          {usable.map(({ name, sourceId }) => (
            <label key={sourceId} className="flex min-w-0 max-w-full items-center gap-1.5">
              <Checkbox
                checked={picked.has(sourceId)}
                disabled={!picked.has(sourceId) && sourceIds.length >= COMPARED_SOURCE_LIMIT}
                onCheckedChange={(checked) => {
                  const next = new Set(picked);
                  if (checked) next.add(sourceId);
                  else next.delete(sourceId);
                  setPicked(next);
                }}
              />
              <bdi className="truncate">{name}</bdi>
            </label>
          ))}
          {hasLessons && (
            <label className="flex items-center gap-1.5">
              <Checkbox
                checked={includeLessons}
                disabled={sourceIds.length === 1}
                onCheckedChange={(checked) => setWithLessons(checked)}
              />
              <T>Also your lessons</T>
            </label>
          )}
          <p className="text-muted-foreground">
            {modelLabel
              ? gt`Sends parts of these texts to ${{ model: modelLabel }}. You see both sides and decide.`
              : gt`Sends parts of these texts to your AI provider. You see both sides and decide.`}
          </p>
          <div className="flex flex-wrap gap-1">
            <Button size="xs" variant="ghost-muted" onClick={() => setPicked(undefined)}>
              <T>Cancel</T>
            </Button>
            <Button
              size="xs"
              disabled={sourceIds.length === 0 || (sourceIds.length === 1 && !hasLessons)}
              onClick={() => {
                setPicked(undefined);
                void conflicts.compare({ sourceIds, includeLessons });
              }}
            >
              <ScaleIcon />
              <T>Compare</T>
            </Button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
