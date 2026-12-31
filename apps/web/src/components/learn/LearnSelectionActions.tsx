import { T } from "gt-react";
import { MessageCircleQuestionMarkIcon, MessageSquareTextIcon } from "lucide-react";

import { useOwnerWindow } from "~/lib/ownerWindow";

import { LearnSelectionAction, type LearnSelectionToolbarState } from "./LearnSelectionToolbar";
import { LearnSimplerButton } from "./LearnSimplified";
import type { LearnNotes } from "./useLearnNotes";
import type { LearnSimplifier } from "./useLearnSimplifications";

/** The actions that help with a selected passage and leave the lesson as it is. */
export function LearnSelectionActions({
  notes,
  onAskTutor,
  onOpenNote,
  simplifier,
  toolbar,
}: {
  readonly toolbar: LearnSelectionToolbarState;
  readonly notes: LearnNotes | null;
  readonly simplifier: LearnSimplifier | null;
  readonly onOpenNote: () => void;
  readonly onAskTutor: (() => void) | undefined;
}) {
  const view = useOwnerWindow();
  const { selection } = toolbar;
  if (selection === null) return null;
  return (
    <>
      {notes !== null ? (
        <LearnSelectionAction disabled={selection.noteAnchor === null} onClick={onOpenNote}>
          <MessageSquareTextIcon aria-hidden="true" />
          {notes.canAsk ? <T>Ask or note</T> : <T>Add a note</T>}
        </LearnSelectionAction>
      ) : null}
      {simplifier?.canSimplify ? (
        <LearnSimplerButton
          simplifier={simplifier}
          target={selection.simplify}
          onDone={() => {
            view.getSelection()?.removeAllRanges();
            toolbar.dismiss();
          }}
        />
      ) : null}
      {onAskTutor ? (
        <LearnSelectionAction onClick={onAskTutor}>
          <MessageCircleQuestionMarkIcon aria-hidden="true" />
          <T context="verb, asks the tutor about the selected text">Explain</T>
        </LearnSelectionAction>
      ) : null}
    </>
  );
}
