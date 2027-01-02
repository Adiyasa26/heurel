import { part, plural, T, useGT, Var } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { LearnCheckQuestions } from "./LearnPretestDialog";
import type { useLearnKnownIdea } from "./useLearnKnownIdea";

type Idea = ReturnType<typeof useLearnKnownIdea>;

export function LearnKnownIdeaCard({ idea }: { readonly idea: Idea }) {
  const gt = useGT();
  const { asked, offer, notice, isBusy } = idea;
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLElement>(null);
  const lesson = () => card.current?.closest<HTMLElement>('[data-slot="learn-page"]');
  const dismiss = () => {
    lesson()?.focus({ preventScroll: true });
    idea.dismiss();
  };
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a late offer waits for the reader to scroll back to the top
  useLayoutEffect(() => {
    const root = card.current;
    const viewport = root?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!root || !viewport || !viewport.scrollTop) return;
    root.hidden = true;
    const reveal = () => {
      if (viewport.scrollTop > 0) return;
      root.hidden = false;
      viewport.removeEventListener("scroll", reveal);
    };
    viewport.addEventListener("scroll", reveal, { passive: true });
    return () => viewport.removeEventListener("scroll", reveal);
  }, []);
  const other = asked[0];
  return (
    <section
      ref={card}
      aria-label={gt`You may know this already`}
      aria-live="polite"
      className="mx-auto w-full min-w-0 max-w-(--learn-measure) space-y-2 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm leading-relaxed wrap-anywhere"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || open) return;
        event.preventDefault();
        event.stopPropagation();
        if (!isBusy) dismiss();
      }}
    >
      {notice && (
        <p role="status">
          {notice.kind === "failed" ? (
            <T>Not all answers were right. Read the lesson first.</T>
          ) : notice.kind === "changed" ? (
            <T>This changed, look again.</T>
          ) : notice.kind === "source-unavailable" ? (
            <T>The other course is unavailable. Nothing was saved.</T>
          ) : (
            notice.message
          )}
        </p>
      )}
      {offer?._tag === "Ask" && other ? (
        <>
          <p className="font-medium">
            {asked.length === 1 ? (
              <T>
                Is{" "}
                <em>
                  <bdi>
                    <Var>{other.title}</Var>
                  </bdi>
                </em>{" "}
                in{" "}
                <bdi>
                  <Var>{other.courseTitle}</Var>
                </bdi>{" "}
                the same idea?
              </T>
            ) : (
              <T>
                Is this the same idea as{" "}
                <em>
                  <bdi>
                    <Var>{other.title}</Var>
                  </bdi>
                </em>{" "}
                (<Var>{asked.map((member) => `\u2068${member.courseTitle}\u2069`).join(", ")}</Var>
                )?
              </T>
            )}
          </p>
          <div className="flex flex-wrap gap-2 [&>button]:max-w-full">
            <Button
              size="sm-multiline"
              disabled={isBusy}
              onClick={() => {
                lesson()?.focus({ preventScroll: true });
                void idea.sayIsSame();
              }}
            >
              <T>Same idea</T>
            </Button>
            <Button
              size="sm-multiline"
              variant="ghost"
              disabled={isBusy}
              onClick={() => {
                lesson()?.focus({ preventScroll: true });
                void idea.sayIsNotSame();
              }}
            >
              <T>Not the same</T>
            </Button>
          </div>
        </>
      ) : offer?._tag === "Check" ? (
        <>
          <p>
            <strong>
              <T>You may know this already.</T>
            </strong>{" "}
            {offer.shownInTitle ? (
              <T>
                You showed{" "}
                <em>
                  <bdi>
                    <Var>{offer.source.title}</Var>
                  </bdi>
                </em>{" "}
                alone in{" "}
                <bdi>
                  <Var>{offer.source.courseTitle}</Var>
                </bdi>
                , in{" "}
                <em>
                  <bdi>
                    <Var>{offer.shownInTitle}</Var>
                  </bdi>
                </em>
                .
              </T>
            ) : (
              <T>
                You showed{" "}
                <em>
                  <bdi>
                    <Var>{offer.source.title}</Var>
                  </bdi>
                </em>{" "}
                alone in{" "}
                <bdi>
                  <Var>{offer.source.courseTitle}</Var>
                </bdi>
                .
              </T>
            )}
          </p>
          <p>
            {gt`${plural(
              { count: offer.questions.length },
              {
                "=1": "Answer the question of this chapter's check-in.",
                other: part`Answer the ${{ count: offer.questions.length }} questions of this chapter's check-in.`,
              },
            )}`}{" "}
            {offer.checkInCounts ? (
              <T>
                If all are right,{" "}
                <em>
                  <bdi>
                    <Var>{offer.articleTitle}</Var>
                  </bdi>
                </em>{" "}
                is marked as read and the check-in counts as tested out.
              </T>
            ) : (
              <T>
                If all are right,{" "}
                <em>
                  <bdi>
                    <Var>{offer.articleTitle}</Var>
                  </bdi>
                </em>{" "}
                is marked as read. The check-in still comes later.
              </T>
            )}
          </p>
          <div className="flex flex-wrap gap-2 [&>button]:max-w-full">
            <Button size="sm-multiline" disabled={isBusy} onClick={() => setOpen(true)}>
              <T>Check now</T>
            </Button>
            <Button size="sm-multiline" variant="ghost" disabled={isBusy} onClick={dismiss}>
              <T>Learn it normally</T>
            </Button>
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogPopup className="max-h-[min(44rem,calc(100dvh-4rem))] max-w-2xl">
              <div className="overflow-y-auto sm:contents">
                <DialogHeader>
                  <DialogTitle>
                    <bdi className="block pe-6 wrap-anywhere">{offer.checkInTitle}</bdi>
                  </DialogTitle>
                  <DialogDescription>
                    <T>All answers must be right, without help.</T>
                  </DialogDescription>
                </DialogHeader>
                {open && (
                  <LearnCheckQuestions
                    questions={offer.questions}
                    submitting={isBusy}
                    submitError={notice?.kind === "error" ? notice.message : null}
                    onSubmit={async (answers) => {
                      const page = lesson();
                      if (!(await idea.submit(answers))) return;
                      setOpen(false);
                      const focused = document.activeElement;
                      if (
                        focused === document.body ||
                        focused?.closest('[data-slot="dialog-popup"]')
                      )
                        page?.focus({ preventScroll: true });
                    }}
                  />
                )}
              </div>
            </DialogPopup>
          </Dialog>
        </>
      ) : (
        <Button size="sm-multiline" variant="ghost" disabled={isBusy} onClick={dismiss}>
          <T>Close</T>
        </Button>
      )}
    </section>
  );
}
