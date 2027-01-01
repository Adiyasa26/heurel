import type { LearnHomeLessonRow } from "./useLearnHomeLists";

export function LessonRow({
  row,
  withCourse,
  onPick,
}: {
  readonly row: LearnHomeLessonRow;
  readonly withCourse?: boolean;
  readonly onPick: () => void;
}) {
  if (!withCourse)
    return (
      <button
        type="button"
        data-result=""
        dir="auto"
        className="learn-lesson-line"
        onClick={onPick}
      >
        {row.lesson.title}
      </button>
    );
  return (
    <button type="button" data-result="" className="learn-panel-line" onClick={onPick}>
      <span className="mx-[9px] size-3 shrink-0 rounded-full border-2 border-muted-foreground" />
      <span className="min-w-0">
        <span dir="auto" className="block truncate">
          {row.lesson.title}
        </span>
        <small dir="auto" className="block truncate text-xs text-muted-foreground">
          {row.course.title}
        </small>
      </span>
    </button>
  );
}
