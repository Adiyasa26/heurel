import { LEARN_MARGIN_QUESTION_MAX_CHARS, LEARN_NOTE_MAX_CHARS } from "@heurel/contracts/learn";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { useLocalStorage } from "~/hooks/useLocalStorage";

import type { LearnNoteOutcome, LearnNoteProblem } from "./useLearnNotes";

const PRIVATE_ASK_NOTICE_KEY = "heurel:learn-private-ask-notice-seen";

/**
 * Tells the learner once what asking AI does with a private card. `guard` runs the action, or shows
 * the `notice`. Agreeing to it runs `onAgree`, which reads what the card holds at that moment.
 */
export function usePrivateAskNotice(modelLabel: string | undefined, onAgree: () => void) {
  const [seen, setSeen] = useLocalStorage(PRIVATE_ASK_NOTICE_KEY, false, Schema.Boolean);
  const [waiting, setWaiting] = useState(false);
  return {
    guard: (isPrivate: boolean, run: () => void) => {
      if (isPrivate && !seen) setWaiting(true);
      else run();
    },
    notice: !waiting ? null : (
      <div role="alert" className="flex flex-col gap-2 rounded-lg bg-muted/60 p-2.5 text-xs">
        <p className="text-muted-foreground">
          {modelLabel === undefined ? (
            <T>
              This card is private, but asking AI sends its text and the passage to the AI you
              chose.
            </T>
          ) : (
            <T>
              This card is private, but asking AI sends its text and the passage to{" "}
              <Var>{modelLabel}</Var>.
            </T>
          )}
        </p>
        <div className="flex justify-end gap-1.5">
          <Button type="button" size="xs" variant="ghost" onClick={() => setWaiting(false)}>
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            size="xs"
            onClick={() => {
              setSeen(true);
              setWaiting(false);
              onAgree();
            }}
          >
            <T>Ask anyway</T>
          </Button>
        </div>
      </div>
    ),
  };
}

/** Turns "Private to me" on and off. */
export function LearnPrivacyToggle({
  disabled = false,
  isPrivate,
  onChange,
}: {
  readonly isPrivate: boolean;
  readonly disabled?: boolean;
  readonly onChange: (isPrivate: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost-muted"
      disabled={disabled}
      aria-pressed={isPrivate}
      title={isPrivate ? gt`The tutor cannot read this card` : gt`The tutor can read this card`}
      onClick={() => onChange(!isPrivate)}
    >
      {isPrivate ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
      <T>Private to me</T>
    </Button>
  );
}

export interface LearnNoteFormProps {
  readonly label: string;
  readonly placeholder: string;
  readonly defaultText?: string;
  readonly onEdit?: (text: string) => void;
  readonly defaultPrivate: boolean;
  readonly onPrivacyChange?: (isPrivate: boolean) => void;
  /** An answered card keeps its own privacy, so its follow-ups cannot choose another. */
  readonly canChoosePrivacy: boolean;
  readonly autoFocus?: boolean;
  readonly modelLabel: string | undefined;
  readonly problem?: LearnNoteProblem | undefined;
  readonly onAsk?: ((question: string, isPrivate: boolean) => void) | undefined;
  readonly onSave?: ((body: string, isPrivate: boolean) => Promise<LearnNoteOutcome>) | undefined;
  readonly onCancel?: (() => void) | undefined;
}

/** One text field to ask with, to save a note with, or both. Enter does the first that is offered. */
export function LearnNoteForm({
  autoFocus = false,
  canChoosePrivacy,
  defaultPrivate,
  onPrivacyChange,
  defaultText = "",
  onEdit,
  label,
  modelLabel,
  onAsk,
  onCancel,
  onSave,
  placeholder,
  problem: givenProblem,
}: LearnNoteFormProps) {
  const gt = useGT();
  const [text, setText] = useState(defaultText);
  const [chosenPrivate, setChosenPrivate] = useState(defaultPrivate);
  const setIsPrivate = (value: boolean) => {
    setChosenPrivate(value);
    onPrivacyChange?.(value);
  };
  const isPrivate = canChoosePrivacy ? chosenPrivate : defaultPrivate;
  const [saving, setSaving] = useState(false);
  const [saveProblem, setSaveProblem] = useState<LearnNoteOutcome>(null);
  const problem = saveProblem ?? givenProblem;
  const trimmed = text.trim();
  const canAsk = trimmed !== "" && trimmed.length <= LEARN_MARGIN_QUESTION_MAX_CHARS;

  const send = (asPrivate = isPrivate) => {
    if (onAsk && canAsk && !saving) onAsk(trimmed, asPrivate);
  };
  const { guard, notice } = usePrivateAskNotice(modelLabel, send);
  const ask = (asPrivate = isPrivate) => {
    if (canAsk) guard(asPrivate, () => send(asPrivate));
  };
  const save = async (asPrivate = isPrivate) => {
    if (!onSave || trimmed === "" || saving) return;
    setSaving(true);
    const outcome = await onSave(trimmed, asPrivate);
    setSaving(false);
    setSaveProblem(outcome);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter" && !event.shiftKey && event.target instanceof HTMLElement) {
      if (event.target.tagName !== "TEXTAREA") return;
      event.preventDefault();
      if (onAsk) ask();
      else void save();
    }
  };

  return (
    <div
      data-learn-note-edit={onCancel ? "" : undefined}
      className="flex flex-col gap-2"
      onKeyDown={handleKeyDown}
    >
      <Textarea
        size="sm"
        rows={2}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={placeholder}
        maxLength={onSave ? LEARN_NOTE_MAX_CHARS : LEARN_MARGIN_QUESTION_MAX_CHARS}
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value);
          onEdit?.(event.currentTarget.value);
        }}
      />
      {onAsk && trimmed.length > LEARN_MARGIN_QUESTION_MAX_CHARS ? (
        <p className="text-xs text-muted-foreground">
          {gt`A question can have ${{ limit: LEARN_MARGIN_QUESTION_MAX_CHARS }} characters. You can save longer text as a note.`}
        </p>
      ) : null}
      {problem ? (
        <div role="alert" className="flex flex-col items-start gap-1.5 text-xs">
          <p className="text-destructive-foreground">
            {problem.likelySecret ? (
              <T>
                This looks like it holds a password or a key. Take it out, or keep the card private.
              </T>
            ) : (
              problem.message
            )}
          </p>
          {problem.likelySecret && canChoosePrivacy && !isPrivate ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setIsPrivate(true);
                if (saveProblem !== null) void save(true);
                else ask(true);
              }}
            >
              <EyeOffIcon aria-hidden="true" />
              {saveProblem !== null ? (
                <T>Save as private instead</T>
              ) : (
                <T>Ask as private instead</T>
              )}
            </Button>
          ) : null}
        </div>
      ) : null}
      {notice}
      <div className="flex flex-wrap items-center justify-end gap-1">
        {canChoosePrivacy ? (
          <div className="me-auto">
            <LearnPrivacyToggle isPrivate={isPrivate} onChange={setIsPrivate} />
          </div>
        ) : null}
        {onCancel ? (
          <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
            <T>Cancel</T>
          </Button>
        ) : null}
        {onSave ? (
          <Button
            type="button"
            size="xs"
            variant={onAsk ? "outline" : "default"}
            disabled={trimmed === "" || saving}
            onClick={() => void save()}
          >
            <T>Save note</T>
          </Button>
        ) : null}
        {onAsk ? (
          <Button type="button" size="xs" disabled={!canAsk || saving} onClick={() => ask()}>
            <T context="button, sends a question about a passage">Ask</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
