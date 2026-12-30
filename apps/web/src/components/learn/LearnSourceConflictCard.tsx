import type {
  LearnConflictResolution,
  LearnConflictSide,
  LearnMaterial,
  LearnSourceConflict,
} from "@heurel/contracts/learn";
import { T, useGT, Var } from "gt-react";
import { useId } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { conflictSideName } from "./learnSourceConflict.logic";
import type { SourceConflicts } from "./useLearnSourceConflicts";

function ConflictSide({
  letter,
  name,
  side,
  isPreferred,
  open,
}: {
  readonly letter: "A" | "B";
  readonly name: string;
  readonly side: LearnConflictSide;
  readonly isPreferred: boolean;
  readonly open: (() => void) | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const headingId = useId();
  const origin =
    side.origin === "lesson"
      ? gt`Course lesson`
      : side.origin === "course"
        ? gt`Past course`
        : side.origin === "page"
          ? (side.site ?? gt`Web page`)
          : gt`Uploaded file`;
  const date = side.date && new Date(side.date).toLocaleDateString(locale, { dateStyle: "medium" });
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <Badge size="sm" variant={isPreferred ? "success" : "secondary"}>
          {letter}
        </Badge>
        <h4 id={headingId} className="min-w-0 truncate text-sm font-medium">
          <bdi>{name}</bdi>
        </h4>
      </div>
      <p className="text-xs text-muted-foreground">
        <bdi>{origin}</bdi>
        {date ? <> · {date}</> : null}
      </p>
      <p className="text-sm">{side.claim}</p>
      <blockquote className="border-s-2 border-primary/40 ps-2.5 text-xs wrap-anywhere whitespace-pre-line text-muted-foreground">
        {side.quote}
      </blockquote>
      {side.textChanged && (
        <p className="text-xs text-muted-foreground">
          <T>This text has changed and no longer says this.</T>
        </p>
      )}
      {side.sourceRemoved ? (
        <p className="text-xs text-muted-foreground">
          {side.kind === "lesson" ? <T>Lesson removed</T> : <T>Source removed</T>}
        </p>
      ) : open ? (
        <Button size="xs" variant="outline" className="self-start" onClick={open}>
          {side.kind === "lesson" ? <T>Open lesson</T> : <T>Open source</T>}
        </Button>
      ) : null}
    </section>
  );
}

/** Two texts that disagree, side by side. Nothing here says which one is right. */
export function LearnSourceConflictCard({
  conflict,
  conflicts,
  materials,
  busy,
  openSource,
  decide,
}: {
  readonly conflict: LearnSourceConflict;
  readonly conflicts: Pick<SourceConflicts, "canResolve" | "openLesson" | "askTutor">;
  readonly materials: ReadonlyArray<LearnMaterial>;
  readonly busy: boolean;
  readonly openSource: (item: LearnMaterial) => void;
  readonly decide: (resolution: LearnConflictResolution) => void;
}) {
  const { askTutor, canResolve, openLesson } = conflicts;
  const { resolution, sideA, sideB } = conflict;
  const locked = busy || !canResolve;
  const opener = (side: LearnConflictSide) => {
    if (side.kind === "lesson") return () => openLesson(side.refId);
    const item = materials.find(({ sourceId }) => sourceId === side.refId);
    return item?.kind === "file" && !item.missing ? () => openSource(item) : undefined;
  };
  return (
    <article
      data-learn-conflict-id={conflict.id}
      tabIndex={-1}
      aria-label={conflict.topic}
      className="flex flex-col gap-3 rounded-lg border border-border/80 bg-card/60 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{conflict.topic}</h3>
          {resolution !== "unresolved" && (
            <Badge size="sm" variant="outline">
              {resolution === "keep-both" ? (
                <T>Kept both</T>
              ) : resolution === "dismissed" ? (
                <T>Dismissed</T>
              ) : (
                <T>
                  Prefers <Var>{resolution === "prefer-a" ? "A" : "B"}</Var>
                </T>
              )}
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{conflict.summary}</p>
      </div>
      <div className="flex flex-col gap-4 sm:flex-row">
        <ConflictSide
          letter="A"
          name={conflictSideName(sideA, materials)}
          side={sideA}
          isPreferred={resolution === "prefer-a"}
          open={opener(sideA)}
        />
        <ConflictSide
          letter="B"
          name={conflictSideName(sideB, materials)}
          side={sideB}
          isPreferred={resolution === "prefer-b"}
          open={opener(sideB)}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {resolution === "unresolved" ? (
          <>
            <Button
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => decide("keep-both")}
            >
              <T>Keep both</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => decide("prefer-a")}
            >
              <T>Prefer A</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => decide("prefer-b")}
            >
              <T>Prefer B</T>
            </Button>
          </>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={locked}
            onClick={() => decide("unresolved")}
          >
            <T>Decide again</T>
          </Button>
        )}
        {askTutor && (
          <Button size="xs" variant="outline" onClick={() => askTutor(conflict)}>
            <T>Ask tutor</T>
          </Button>
        )}
        {resolution === "unresolved" && (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={locked}
            onClick={() => decide("dismissed")}
          >
            <T>Dismiss</T>
          </Button>
        )}
      </div>
    </article>
  );
}
