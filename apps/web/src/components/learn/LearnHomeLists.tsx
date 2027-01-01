import { useDeferredValue } from "react";
import { T, useGT, plural, part } from "gt-react";
import { CircleXIcon, RotateCcwIcon, LayersIcon, XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { LessonRow } from "./LearnLessonRow";
import { LearnIdeas } from "./LearnIdeas";
import type { LearnPanelState } from "./LearnShell";
import type {
  LearnHomeLists,
  LearnHomeTab,
  LearnHomeLessonRow,
  LearnHomeIdeaRow,
} from "./useLearnHomeLists";
import type { LearnHomeItem } from "./learnHomeMap";
import { drawLearnIdea } from "./learnHomeIdeas";

type ListsProps = { readonly lists: LearnHomeLists; readonly panel: LearnPanelState };

function tabName(tab: LearnHomeTab, gt: ReturnType<typeof useGT>) {
  return tab === "reviews"
    ? gt`To review`
    : tab === "mistakes"
      ? gt`Open mistakes`
      : gt`Shared ideas`;
}
export function LearnHomeTabs({ lists, panel }: ListsProps) {
  const gt = useGT();
  return (["reviews", "mistakes", "ideas"] as const).map((tab) => {
    const count = lists.counts[tab];
    if (!count) return null;
    const label = tabName(tab, gt);
    const Icon = tab === "reviews" ? RotateCcwIcon : tab === "mistakes" ? CircleXIcon : LayersIcon;
    return (
      <SharedTooltipTrigger
        key={tab}
        side="bottom"
        label={label}
        render={
          <button
            type="button"
            aria-label={gt`${{ label }}, ${{ count }}`}
            aria-pressed={panel.tab === tab}
            onClick={() => panel.choose(tab === panel.tab ? null : tab)}
          />
        }
      >
        <Icon className="size-[15px] shrink-0" />
        <span>{label}</span>
        <b className="font-semibold tabular-nums">{count}</b>
      </SharedTooltipTrigger>
    );
  });
}

export function LearnList({ lists, panel, tab }: ListsProps & { readonly tab: LearnHomeTab }) {
  const gt = useGT();
  const content = useDeferredValue(tab, null);
  const groups = tab === "ideas" ? [] : lists[tab];
  const first = groups[0]?.rows[0];
  const open = ({ course, lesson }: LearnHomeLessonRow) =>
    lists.openLesson(course.courseUid, lesson.slug);
  return (
    <>
      <div className="flex items-center justify-between pt-1.5 pl-2">
        <h2 className="font-serif text-xl">{tabName(tab, gt)}</h2>
        <SharedTooltipTrigger
          label={gt`Show everything again`}
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={gt`Show everything again`}
              onClick={() => panel.choose(null)}
            />
          }
        >
          <XIcon />
        </SharedTooltipTrigger>
      </div>
      {lists.hasFailed ? (
        <Button variant="ghost" onClick={lists.retry}>
          <T>Try again</T>
        </Button>
      ) : content !== tab || !lists.isReady ? (
        <p role="status" className="p-2">
          <T>Loading lessons…</T>
        </p>
      ) : tab === "ideas" ? (
        <LearnIdeas lists={lists} panel={panel} />
      ) : (
        <>
          {groups.map(({ course, rows }) => (
            <section key={course.courseUid}>
              <h3 dir="auto" className="learn-panel-label">
                {course.title}
              </h3>
              {rows.map((row) => (
                <LessonRow key={row.lesson.slug} row={row} onPick={() => open(row)} />
              ))}
            </section>
          ))}
          {first ? (
            <div className="px-2 pt-2.5 pb-1.5">
              <Button className="w-full" onClick={() => open(first)}>
                {tab === "reviews" ? <T>Start</T> : <T>Try again</T>}
              </Button>
            </div>
          ) : (
            <p className="p-2">
              <T>No lessons available.</T>
            </p>
          )}
        </>
      )}
    </>
  );
}

export interface LearnMapList {
  readonly tab: LearnHomeTab;
  readonly waiting: ReadonlyMap<string, number> | undefined;
  readonly idea: LearnHomeIdeaRow | undefined;
}

export function LearnMapLabels({
  items,
  list,
}: {
  readonly items: readonly LearnHomeItem[];
  readonly list: LearnMapList;
}) {
  const gt = useGT();
  const { idea, waiting, tab } = list;
  const line = idea && idea.spots.length > 1 ? drawLearnIdea(items, idea.spots) : null;
  return (
    <>
      {line && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 size-px overflow-visible text-primary"
        >
          <path
            d={line.path}
            stroke="currentColor"
            strokeWidth="3"
            strokeDasharray="7 6"
            fill="none"
          />
          {line.dots.map(([x, y]) => (
            <circle
              key={x + ":" + y}
              cx={x}
              cy={y}
              r="7"
              fill="currentColor"
              stroke="var(--background)"
              strokeWidth="2"
            />
          ))}
        </svg>
      )}
      {items.map(({ key, x, y, frame }) => {
        const count = waiting?.get(key);
        const title = idea?.lessons.find(
          ({ ref }) => ref.courseUid === key && ref.status === "here",
        )?.ref.title;
        if (!count && !title) return null;
        const label =
          title ??
          (tab === "reviews"
            ? gt`${{ count }} to review`
            : gt`${plural({ count: count ?? 0 }, { one: part`${{ count }} open mistake`, other: part`${{ count }} open mistakes` })}`);
        return (
          <span
            key={key}
            dir="auto"
            className="pointer-events-none absolute origin-bottom max-w-[230px] -translate-x-1/2 -translate-y-full truncate rounded bg-(--home-flag) px-3 py-1 text-base font-semibold text-(--home-ink) shadow-sm"
            style={{ left: x, top: y - frame.height * 0.43 }}
          >
            {label}
          </span>
        );
      })}
    </>
  );
}
