import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { LEARN_MARGIN_MAX_TURNS, type LearnLessonNote } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import {
  CrosshairIcon,
  EyeOffIcon,
  MessageCircleQuestionMarkIcon,
  PencilIcon,
  TextSearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode, type Ref } from "react";

import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

import { LearnMarkdown } from "./LearnMarkdown";
import { LearnNoteForm, LearnPrivacyToggle, usePrivateAskNotice } from "./LearnNoteForm";
import type { LearnNoteOutcome, LearnNotes, LearnOpenQuestion } from "./useLearnNotes";

function CardFrame({
  active,
  children,
  noteId,
  ref,
}: {
  readonly noteId: string;
  readonly active: boolean;
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLElement> | undefined;
}) {
  return (
    <article
      ref={ref}
      data-learn-note-card={noteId}
      data-active={active || undefined}
      className={cn(
        "flex w-full min-w-0 flex-col rounded-xl border bg-card text-sm text-card-foreground",
        active ? "border-primary/40 shadow-md" : "border-border/70",
      )}
    >
      {children}
    </article>
  );
}

function Quote({ children }: { readonly children: string }) {
  return (
    <blockquote
      dir="auto"
      className="line-clamp-2 border-s-2 border-primary/40 ps-2 text-xs text-muted-foreground"
    >
      {children}
    </blockquote>
  );
}

/** A question that waits for its answer, or that can be asked again. */
function OpenQuestion({
  isPrivate,
  notes,
  question,
}: {
  /** What the card is now, which can have changed since the question was asked. */
  readonly isPrivate: boolean;
  readonly notes: LearnNotes;
  readonly question: LearnOpenQuestion;
}) {
  const gt = useGT();
  if (question.problem === undefined) {
    return (
      <div className="flex flex-col gap-1.5">
        <p dir="auto" className="font-medium wrap-anywhere">
          {question.question}
        </p>
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner size="xs" />
          <T>Answering…</T>
        </p>
      </div>
    );
  }
  return (
    <LearnNoteForm
      label={gt`Your question`}
      placeholder={gt`Ask about this passage`}
      defaultText={notes.drafts.get(question.id) ?? question.question}
      onEdit={(text) => notes.setDraft(question.id, text)}
      defaultPrivate={isPrivate}
      canChoosePrivacy={question.noteId === undefined}
      modelLabel={notes.modelLabel}
      problem={question.problem}
      onCancel={() => {
        notes.setDraft(question.id, undefined);
        notes.dropQuestion(question.id);
      }}
      onAsk={(text, asPrivate) => {
        notes.setDraft(question.id, undefined);
        notes.dropQuestion(question.id);
        notes.ask({
          noteId: question.noteId,
          anchor: question.anchor,
          simplified: question.simplified,
          question: text,
          isPrivate: asPrivate,
        });
      }}
    />
  );
}

/** The card of a first question, until it has an answer. */
export function LearnQuestionCard({
  notes,
  question,
  ref,
}: {
  readonly notes: LearnNotes;
  readonly question: LearnOpenQuestion;
  readonly ref?: Ref<HTMLElement> | undefined;
}) {
  return (
    <CardFrame ref={ref} noteId={question.id} active={notes.activeId === question.id}>
      <div className="p-3">
        <OpenQuestion notes={notes} question={question} isPrivate={question.isPrivate} />
      </div>
    </CardFrame>
  );
}

export function LearnNoteCard({
  cwd,
  environmentId,
  note,
  notes,
  onShowPassage,
  ref,
}: {
  readonly note: LearnLessonNote;
  readonly notes: LearnNotes;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  /** Goes to the passage in the lesson; without it the passage is beside the card already. */
  readonly onShowPassage?: (() => void) | undefined;
  readonly ref?: Ref<HTMLElement> | undefined;
}) {
  const gt = useGT();
  const draft = notes.drafts.get(note.id);
  const editing = note.kind === "note" && draft !== undefined;
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LearnNoteOutcome>(null);
  const { guard, notice } = usePrivateAskNotice(notes.modelLabel, () => {
    if (note.kind === "margin-qa") notes.continueInTutor?.(note);
  });
  // Opening and closing swap the button that had the focus for another one.
  const movesFocus = useRef(false);
  const takeFocus = (button: HTMLButtonElement | null) => {
    if (button === null || !movesFocus.current) return;
    movesFocus.current = false;
    button.focus({ preventScroll: true });
  };
  const open = (id: string | null) => {
    movesFocus.current = true;
    notes.setActiveId(id);
  };
  const active = notes.activeId === note.id;
  const followUps = notes.questions.filter(({ noteId }) => noteId === note.id);
  const title = note.kind === "note" ? note.body : note.turns[0]!.question;
  const preview =
    note.kind === "note" ? null : markdownPlainText(note.turns[0]!.answer.slice(0, 400));

  const run = async (action: () => Promise<LearnNoteOutcome>) => {
    setBusy(true);
    setProblem(null);
    const outcome = await action();
    setBusy(false);
    setProblem(outcome);
  };

  if (!active) {
    return (
      <CardFrame ref={ref} noteId={note.id} active={false}>
        <button
          ref={takeFocus}
          type="button"
          aria-expanded={false}
          className="flex w-full min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2 text-start outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => open(note.id)}
        >
          <span className="flex w-full min-w-0 items-start gap-1.5">
            <span dir="auto" className="line-clamp-2 min-w-0 flex-1 font-medium wrap-anywhere">
              {title}
            </span>
            {note.isPrivate ? (
              <EyeOffIcon
                aria-label={gt`Private to me`}
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
              />
            ) : null}
          </span>
          {followUps.some((question) => question.problem === undefined) ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Spinner size="xs" />
              <T>Answering…</T>
            </span>
          ) : preview !== null ? (
            <span dir="auto" className="w-full truncate text-xs text-muted-foreground">
              {preview}
            </span>
          ) : null}
        </button>
      </CardFrame>
    );
  }

  return (
    <CardFrame ref={ref} noteId={note.id} active>
      <div className="flex items-center gap-1 ps-3 pe-1.5 pt-1.5">
        <span className="me-auto text-xs text-muted-foreground">
          {note.kind === "note" ? <T>Your note</T> : <T>Question about this passage</T>}
        </span>
        <Button
          ref={takeFocus}
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Close card`}
          onClick={() => open(null)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      <div className="flex max-h-[60dvh] min-w-0 flex-col gap-3 overflow-y-auto px-3 pt-1 pb-3">
        {note.orphaned && note.anchor ? <Quote>{note.anchor.text}</Quote> : null}
        {note.kind === "margin-qa" ? (
          note.turns.map((turn) => (
            <div key={turn.id} className="flex min-w-0 flex-col gap-1.5">
              <p dir="auto" className="font-medium wrap-anywhere">
                {turn.question}
              </p>
              <LearnMarkdown
                text={turn.answer}
                cwd={cwd}
                environmentId={environmentId ?? undefined}
                className="text-sm"
              />
            </div>
          ))
        ) : editing ? (
          <LearnNoteForm
            autoFocus
            label={gt`Your note`}
            placeholder={gt`Write a note`}
            defaultText={draft ?? note.body}
            onEdit={(text) => notes.setDraft(note.id, text)}
            defaultPrivate={note.isPrivate}
            canChoosePrivacy={false}
            modelLabel={undefined}
            onCancel={() => notes.setDraft(note.id, undefined)}
            onSave={async (body) => {
              const outcome = await notes.update(note, body);
              if (outcome === null) notes.setDraft(note.id, undefined);
              return outcome;
            }}
          />
        ) : (
          <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
            {note.body}
          </p>
        )}
        {followUps.map((question) => (
          <OpenQuestion
            key={question.id}
            notes={notes}
            question={question}
            isPrivate={note.isPrivate}
          />
        ))}
        {note.kind !== "margin-qa" || note.orphaned || followUps.length > 0 ? null : note.turns
            .length >= LEARN_MARGIN_MAX_TURNS ? (
          <p className="text-xs text-muted-foreground">
            <T>This card is full. You can go on in the tutor chat.</T>
          </p>
        ) : notes.canAsk ? (
          <LearnNoteForm
            // A new answer starts an empty follow-up.
            key={note.turns.length}
            defaultText={draft ?? ""}
            onEdit={(text) => notes.setDraft(note.id, text)}
            label={gt`Follow-up question`}
            placeholder={gt`Ask a follow-up…`}
            defaultPrivate={note.isPrivate}
            canChoosePrivacy={false}
            modelLabel={notes.modelLabel}
            onAsk={(question) => {
              notes.setDraft(note.id, undefined);
              notes.ask({
                noteId: note.id,
                anchor: note.anchor,
                question,
                isPrivate: note.isPrivate,
              });
            }}
          />
        ) : null}
        {problem ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {problem.likelySecret ? (
              <T>This looks like it holds a password or a key, so the card stays private.</T>
            ) : (
              problem.message
            )}
          </p>
        ) : null}
        {notice}
        {confirmingDelete ? (
          <div role="alert" className="flex flex-wrap items-center justify-end gap-1.5 text-xs">
            <span className="me-auto">
              <T>Delete this card?</T>
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setConfirmingDelete(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => void run(() => notes.remove(note.id))}
            >
              <T>Delete</T>
            </Button>
          </div>
        ) : (
          <div className="-mx-1.5 flex flex-wrap items-center gap-0.5 border-t border-border/60 pt-2">
            <LearnPrivacyToggle
              isPrivate={note.isPrivate}
              disabled={busy || followUps.some((question) => question.problem === undefined)}
              onChange={(isPrivate) => void run(() => notes.setPrivate(note.id, isPrivate))}
            />
            {note.orphaned ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => notes.setReattachId(note.id)}
              >
                <CrosshairIcon aria-hidden="true" />
                <T>Re-attach</T>
              </Button>
            ) : onShowPassage ? (
              <Button type="button" size="xs" variant="ghost-muted" onClick={onShowPassage}>
                <TextSearchIcon aria-hidden="true" />
                <T>Show in lesson</T>
              </Button>
            ) : null}
            {note.kind === "note" && !editing ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => notes.setDraft(note.id, note.body)}
              >
                <PencilIcon aria-hidden="true" />
                <T>Edit</T>
              </Button>
            ) : null}
            {note.kind === "margin-qa" && notes.continueInTutor ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => guard(note.isPrivate, () => notes.continueInTutor?.(note))}
              >
                <MessageCircleQuestionMarkIcon aria-hidden="true" />
                <T>Continue in tutor chat</T>
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost-destructive"
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2Icon aria-hidden="true" />
              <T>Delete</T>
            </Button>
          </div>
        )}
      </div>
    </CardFrame>
  );
}
