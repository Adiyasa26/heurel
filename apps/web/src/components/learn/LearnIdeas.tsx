import { T, useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { LessonRow } from "./LearnLessonRow";
import type { LearnHomeIdeaRow, LearnHomeLessonRow, LearnHomeLists } from "./useLearnHomeLists";
import type { LearnPanelState } from "./LearnShell";

type Answer = Awaited<ReturnType<LearnHomeLists["join"]>>;
type IdeaLesson = LearnHomeIdeaRow["lessons"][number];

function lessonState({ ref, lesson }: IdeaLesson, gt: ReturnType<typeof useGT>) {
  if (ref.status === "gone") return gt`Lesson removed`;
  if (!lesson) return gt`Unavailable`;
  if (!lesson.written) return gt`Not written yet`;
  switch (lesson.state) {
    case "unknown":
      return gt`Results unavailable`;
    case "changed":
      return gt`Check changed`;
    case "tested-out":
      return gt`Tested out`;
    case "alone":
      return gt`Understood on your own`;
    case "with-help":
      return gt`With help`;
    case "read":
      return gt`Read`;
    case "none":
      return gt`Not yet understood`;
  }
}

function IdeaAction({
  label,
  run,
  force,
  onSaved,
}: {
  readonly label: string;
  readonly run: () => Promise<Answer>;
  readonly force?: () => Promise<Answer>;
  readonly onSaved?: () => void;
}) {
  const [answer, setAnswer] = useState<Answer>(null);
  const [busy, setBusy] = useState(false);
  const act = async (call: () => Promise<Answer>) => {
    setBusy(true);
    const next = await call();
    setBusy(false);
    setAnswer(next);
    if (!next) onSaved?.();
  };
  return (
    <div>
      <Button size="xs-multiline" variant="outline" disabled={busy} onClick={() => void act(run)}>
        {label}
      </Button>
      {answer && (
        <p className="my-1 text-xs text-warning-foreground" role="alert">
          {answer.message}
        </p>
      )}
      {answer?.canForce && force && (
        <Button size="sm" disabled={busy} onClick={() => void act(force)}>
          <T>Link anyway</T>
        </Button>
      )}
    </div>
  );
}

function LinkLessons({
  lists,
  isOpen,
}: {
  readonly lists: LearnHomeLists;
  readonly isOpen: boolean;
}) {
  const gt = useGT();
  const [pair, setPair] = useState<readonly (LearnHomeLessonRow | null)[]>([null, null]);
  const [queries, setQueries] = useState(["", ""]);
  const lessons = pair.flatMap((row) =>
    row
      ? [
          {
            courseUid: row.course.courseUid,
            slug: row.lesson.slug,
            ...(row.lesson.lessonId ? { lessonId: row.lesson.lessonId } : {}),
          },
        ]
      : [],
  );
  return (
    <details className="p-2" open={isOpen}>
      <summary className="cursor-pointer font-semibold">
        <T>Link two lessons</T>
      </summary>
      {queries.map((query, i) => {
        const chosen = pair[i];
        const label = i === 0 ? gt`First lesson` : gt`Second lesson`;
        const select = (row: LearnHomeLessonRow | null) =>
          setPair(pair.map((old, index) => (index === i ? row : old)));
        return (
          <div key={label} className="my-2">
            {chosen ? (
              <>
                <LessonRow withCourse row={chosen} onPick={() => select(null)} />
                <Button size="xs" variant="ghost" onClick={() => select(null)}>
                  <T>Change lesson</T>
                </Button>
              </>
            ) : (
              <>
                <Input
                  aria-label={label}
                  placeholder={label}
                  value={query}
                  onChange={(event) =>
                    setQueries(
                      queries.map((old, index) => (index === i ? event.target.value : old)),
                    )
                  }
                />
                {lists.findLessons(query).map((row) => (
                  <LessonRow
                    key={row.course.courseUid + ":" + row.lesson.slug}
                    row={row}
                    withCourse
                    onPick={() => select(row)}
                  />
                ))}
              </>
            )}
          </div>
        );
      })}
      {lessons.length === 2 && (
        <IdeaAction
          label={gt`Same idea`}
          run={() => lists.join(lessons)}
          force={() => lists.join(lessons, true)}
          onSaved={() => {
            setPair([null, null]);
            setQueries(["", ""]);
          }}
        />
      )}
    </details>
  );
}

export function LearnIdeas({
  lists,
  panel,
}: {
  readonly lists: LearnHomeLists;
  readonly panel: LearnPanelState;
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(3);
  const canEdit = lists.canChangeIdeas && !lists.areIdeasDamaged;
  const describe = (lesson: IdeaLesson) => (
    <span key={lesson.ref.courseUid} className="mt-1 block text-xs text-muted-foreground">
      <bdi>{lesson.courseTitle ?? lesson.ref.title}</bdi> · {lessonState(lesson, gt)}
    </span>
  );
  return (
    <>
      {lists.areIdeasDamaged && (
        <p role="alert" className="p-2">
          <T>Shared ideas could not be read.</T>
        </p>
      )}
      {!!lists.ideas.length && (
        <p className="px-3 py-2 text-muted-foreground">
          <T>Choose an idea to see the line between its lessons.</T>
        </p>
      )}
      {lists.ideas.map((idea) => {
        const active = idea.id === panel.idea;
        return (
          <section key={idea.id}>
            <button
              type="button"
              className="block w-full cursor-pointer rounded-md px-3 py-2 text-start wrap-anywhere hover:bg-foreground/8 aria-pressed:bg-primary/15"
              aria-pressed={active}
              onClick={() => panel.setIdea(active ? null : idea.id)}
            >
              <b dir="auto" className="font-semibold">
                {idea.titles.join(" · ")}
              </b>
              {!active && idea.lessons.map(describe)}
            </button>
            {active &&
              idea.lessons.map((lesson) => (
                <div key={lesson.ref.courseUid} className="mx-3 my-2 wrap-anywhere">
                  <bdi>{lesson.ref.title}</bdi>
                  {describe(lesson)}
                  <div className="mt-1 flex flex-wrap gap-1">
                    {lesson.lesson?.written && (
                      <Button
                        size="xs-multiline"
                        onClick={() => lists.openLesson(lesson.ref.courseUid, lesson.ref.slug)}
                      >
                        <T>Open lesson</T>
                      </Button>
                    )}
                    {canEdit && (
                      <IdeaAction
                        label={gt`Separate`}
                        run={() => lists.separate(lesson.ref, idea)}
                      />
                    )}
                  </div>
                </div>
              ))}
          </section>
        );
      })}
      {!!lists.suggestions.length && (
        <h3 className="learn-panel-label">
          <T>May be the same idea</T>
        </h3>
      )}
      {lists.suggestions.slice(0, limit).map(({ id, suggestion, titles, lessons }) => (
        <section key={id} className="px-3 py-2 wrap-anywhere">
          <b dir="auto" className="font-semibold">
            {titles.join(" · ")}
          </b>
          {lessons.map(describe)}
          {canEdit && (
            <div className="mt-2 flex flex-wrap gap-1">
              <IdeaAction
                label={gt`Same idea`}
                run={() => lists.joinSuggestion(suggestion)}
                force={() =>
                  lists.join(
                    lessons.map((l) => l.ref),
                    true,
                  )
                }
              />
              <IdeaAction label={gt`Not the same`} run={() => lists.keepApart(suggestion)} />
            </div>
          )}
        </section>
      ))}
      {lists.suggestions.length > limit && (
        <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 5)}>
          <T>Show more</T>
        </Button>
      )}
      {canEdit && <LinkLessons lists={lists} isOpen={panel.isLinking} />}
    </>
  );
}
