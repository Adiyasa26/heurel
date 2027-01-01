import type { LearnDraft } from "@heurel/contracts/learn";
import { part, plural, T, useGT } from "gt-react";
import { CheckIcon, ChevronLeftIcon, Trash2Icon } from "lucide-react";
import { use } from "react";
import { LearnMakingContext } from "./LearnMakingScene";
import { useLearnVolumeMenu } from "./useLearnVolumeMenu";
import type { useLearnLibrary } from "./useLearnLibrary";
import type { LearnPaperStatus } from "./learnLibrary.logic";

type Studio = ReturnType<typeof useLearnLibrary>;
export function LearnMakingHead({ title, home }: { title: string; home: () => void }) {
  const gt = useGT();
  return (
    <button
      type="button"
      aria-label={gt`All courses, ${{ title }}`}
      onClick={home}
      className="min-w-0 flex-1 cursor-pointer text-start leading-tight hover:text-primary"
    >
      <span className="flex items-center text-xs text-muted-foreground">
        <ChevronLeftIcon className="-ms-1 size-3" />
        <T>All courses</T>
      </span>
      <span dir="auto" className="block truncate text-sm leading-tight font-semibold">
        {title}
      </span>
    </button>
  );
}

export function LearnMakingPanel({
  studio,
  draft,
  title,
  state,
}: {
  studio: Studio;
  draft: LearnDraft | null;
  title: string;
  state: LearnPaperStatus | undefined;
}) {
  const gt = useGT();
  const {
    progress: { chapters, written, total },
  } = use(LearnMakingContext)!;
  const { askDelete, feedback } = useLearnVolumeMenu(studio, () => void studio.home());
  // A course is ready with its later chapters still planned, and nobody is at those.
  const current =
    draft?.phase === "ready"
      ? undefined
      : chapters.find((ch) => ch.lessons.some((l) => !l.isWritten));
  const active =
    state === "question" || state === "approval"
      ? gt`Waits for you`
      : draft?.phase === "generating"
        ? gt`Writing`
        : gt`Paused`;
  return (
    <>
      {total ? (
        <>
          <div className="mx-1.5 mt-3.5 mb-2 text-xs text-muted-foreground">
            <div aria-hidden="true" className="mb-2 flex h-1 gap-1">
              {chapters.map((ch) => (
                <div
                  key={ch.id}
                  className="overflow-hidden rounded-full bg-foreground/15"
                  style={{ flex: ch.lessons.length }}
                >
                  <div
                    className="h-full bg-warning"
                    style={{
                      width: `${(ch.lessons.filter((l) => l.isWritten).length / ch.lessons.length) * 100}%`,
                    }}
                  />
                </div>
              ))}
            </div>
            {gt`${{ written }} of ${{ total }} lessons are ready`}
          </div>
          {chapters.map((ch) => {
            const done = ch.lessons.every((l) => l.isWritten);
            const next = ch.lessons.find((l) => !l.isWritten);
            const count = ch.lessons.length;
            return (
              <div key={ch.id}>
                <div className="flex min-h-8 items-center gap-3 px-2">
                  {done ? (
                    <CheckIcon className="size-3.5 shrink-0" />
                  ) : (
                    <span
                      className={
                        ch === current
                          ? "size-3 shrink-0 rounded-full border-2 border-primary"
                          : "size-3 shrink-0 rounded-full border border-dashed border-muted-foreground"
                      }
                    />
                  )}
                  <b dir="auto" className="min-w-0 flex-1 truncate font-semibold">
                    {ch.title}
                  </b>
                  <span className="text-xs text-muted-foreground">
                    {done
                      ? gt`Ready`
                      : ch === current
                        ? active
                        : gt`${plural({ count }, { one: part`${{ count }} lesson`, other: part`${{ count }} lessons` })}`}
                  </span>
                </div>
                {ch === current && (
                  <ol className="mb-1">
                    {ch.lessons.map((lesson) => (
                      <li key={lesson.slug} className="flex min-h-7.5 items-center gap-3 px-2">
                        {lesson.isWritten ? (
                          <CheckIcon className="size-3 shrink-0 rounded-full bg-warning p-px text-background" />
                        ) : (
                          <span
                            className={
                              lesson === next
                                ? "size-3 shrink-0 rounded-full border-2 border-primary"
                                : "size-3 shrink-0 rounded-full border border-muted-foreground"
                            }
                          />
                        )}
                        <span
                          dir="auto"
                          className={
                            lesson.isWritten ? "truncate text-muted-foreground" : "truncate"
                          }
                        >
                          {lesson.title}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </>
      ) : (
        <p className="px-2 py-4 text-muted-foreground">
          <T>The chapters appear here while your tutor writes.</T>
        </p>
      )}
      {draft && draft.phase !== "ready" && studio.permissions.canDeleteDraft && (
        <button
          type="button"
          className="learn-panel-line mt-2 text-muted-foreground disabled:opacity-60"
          disabled={draft.phase === "generating"}
          onClick={() => askDelete(draft, title)}
        >
          <Trash2Icon className="size-3.5" />
          <T>Remove this draft</T>
        </button>
      )}
      {feedback}
    </>
  );
}
