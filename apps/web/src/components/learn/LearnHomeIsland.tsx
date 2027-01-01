import { useGT } from "gt-react";
import {
  CloudOffIcon,
  PlayIcon,
  PlusIcon,
  ShieldQuestionIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import type { LearnHomeItem } from "./learnHomeMap";
import { learnDraftDisplayTitle } from "./learnLibrary.logic";
import { paperStatusLabel } from "./learnPaperStatus";
import type { LearnHomeEntry } from "./useLearnHome";

type GT = ReturnType<typeof useGT>;

export function titleOf(entry: LearnHomeEntry, gt: GT) {
  if (entry.kind === "free") return gt`New course`;
  return entry.kind === "draft"
    ? learnDraftDisplayTitle(entry.island.draft, gt`Course draft`)
    : entry.island.title;
}

export function statusOf(entry: LearnHomeEntry, gt: GT) {
  if (entry.kind === "free") return gt`room for your next idea`;
  if (entry.kind === "draft") {
    const sketch = entry.island.land?.island;
    if (entry.state === "working" && sketch?.chapterOf.length) {
      return gt`${{ written: sketch.written }} of ${{ total: sketch.chapterOf.length }} written`;
    }
    return paperStatusLabel(entry.state, gt);
  }
  const { course, done, total } = entry.island;
  switch (entry.state) {
    case "missing":
      return gt`Folder missing · Reconnect`;
    case "unreadable":
      return gt`This course could not be read.`;
    case "results":
      if (course?.resultsIssue === "newer-app") return gt`Update Heurel to see your results`;
      if (course?.resultsIssue === "update-failed") return gt`Your results could not be updated`;
      return gt`Open to choose your results`;
    case "new":
      return gt`New`;
    case "paused":
      return gt`Paused`;
    case "unfinished":
      return gt`Not finished`;
    case "writing":
      return gt`Writing a new chapter`;
    case "approval":
      return gt`Needs your OK`;
    case "question":
      return gt`Your tutor asks`;
    default:
      return total ? gt`${{ done }} of ${{ total }} understood` : "";
  }
}

export function LearnHomeIsland({
  entry,
  item,
  open,
  canCreate,
}: {
  readonly entry: LearnHomeEntry;
  readonly item: LearnHomeItem;
  readonly open: () => void;
  readonly canCreate: boolean;
}) {
  const gt = useGT();
  const title = titleOf(entry, gt);
  const status = statusOf(entry, gt);
  const { key, x, y, frame } = item;
  const unavailable =
    entry.kind === "course" && (entry.island.isMissing || entry.island.isUnreadable);
  const disabled =
    entry.kind === "course"
      ? entry.island.course !== undefined && entry.island.isUnreadable
      : entry.kind === "free" && !canCreate;
  return (
    <div
      data-island={key}
      className="absolute"
      style={{
        left: x - frame.width / 2,
        top: y - frame.height / 2,
        width: frame.width,
        height: frame.height,
      }}
    >
      <button
        type="button"
        aria-label={status ? gt`${{ title }}, ${{ status }}` : title}
        aria-disabled={disabled}
        onClick={disabled ? undefined : open}
        className={cn(
          "group relative grid size-full cursor-pointer place-items-center rounded-full text-center focus-visible:outline-2 focus-visible:outline-ring aria-disabled:cursor-default",
          item.mark === "current" && "learn-home-current",
        )}
      >
        <img
          data-map="picture"
          decoding="async"
          alt=""
          draggable={false}
          className={cn(
            "pointer-events-none absolute size-full",
            unavailable && "opacity-60 grayscale",
          )}
        />
        {entry.kind === "free" && (
          <PlusIcon
            className="relative mt-2 size-[31px] text-muted-foreground group-hover:text-primary"
            strokeWidth={1.25}
          />
        )}
        {unavailable && <CloudOffIcon className="relative size-10 rounded-full bg-card p-2" />}
        <span data-map="name" className="absolute top-[calc(100%-1px)] left-1/2 origin-top-left">
          {entry.kind === "free" ? (
            <span className="learn-handwriting mx-auto block max-w-[151px] -rotate-5 text-base leading-tight text-balance text-muted-foreground group-hover:text-primary">
              {status}
            </span>
          ) : (
            <>
              <span
                dir="auto"
                className="line-clamp-2 leading-tight font-semibold wrap-anywhere text-balance group-hover:text-primary group-focus-visible:text-primary"
              >
                {title}
              </span>
              {status && (
                <small
                  className={cn(
                    "mt-0.75 block leading-snug",
                    unavailable && "font-medium text-primary",
                    entry.kind === "draft" && "font-medium text-warning-foreground",
                  )}
                >
                  {entry.state === "results" && (
                    <TriangleAlertIcon className="me-1 inline size-3" />
                  )}
                  {status}
                </small>
              )}
            </>
          )}
        </span>
      </button>
    </div>
  );
}

export function LearnHomeFlag({ entry }: { readonly entry: LearnHomeEntry }) {
  const gt = useGT();
  if (entry.kind === "free") return null;
  const current = entry.kind === "course" ? entry.current : undefined;
  const waiting = entry.state === "approval" || entry.state === "question";
  if (!waiting && !current) return null;
  const title = titleOf(entry, gt);
  const word = waiting
    ? entry.state === "approval"
      ? gt`Needs your OK`
      : gt`Your tutor asks`
    : current?.action === "start"
      ? gt`Start`
      : gt`Resume`;
  const lesson = waiting ? undefined : current?.lesson;
  return (
    <button
      type="button"
      data-flag={entry.island.key}
      data-waiting={waiting || undefined}
      aria-label={
        lesson ? gt`${{ word }} ${{ lesson }}, ${{ title }}` : gt`${{ word }}, ${{ title }}`
      }
      className="group pointer-events-auto absolute top-0 left-0 flex h-[31px] w-max max-w-[242px] cursor-pointer items-center justify-center gap-1.75 rounded-sm px-2.5 leading-tight font-medium will-change-transform hover:brightness-110 focus-visible:outline-2 focus-visible:outline-ring data-away:max-w-[282px]"
    >
      {waiting ? (
        <ShieldQuestionIcon className="size-4 shrink-0" />
      ) : (
        <PlayIcon className="size-[13px] shrink-0 fill-current" />
      )}
      <b className="max-w-full shrink-0 truncate font-bold">{word}</b>
      {lesson && (
        <span dir="auto" className="truncate group-data-away:hidden">
          {lesson}
        </span>
      )}
      <span dir="auto" className="hidden truncate group-data-away:block">
        {title}
      </span>
    </button>
  );
}
