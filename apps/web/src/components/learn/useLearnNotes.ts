import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnManualNote,
  LearnPatchRecord,
  LearnMarginQaNote,
  LearnNodeDocument,
  LearnLessonNote,
  LearnSelectionAnchor,
  LearnSimplifiedQuote,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { useEffect, useRef, useState } from "react";

import type { LearnChangeReview } from "./LearnPatchProposalCard";
import { useGT } from "gt-react";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { randomUUID } from "~/lib/utils";
import { type LearnCallResult, useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";

/** A question on its way to the model, or one that got no answer and can be sent again. */
export interface LearnOpenQuestion {
  readonly id: string;
  /** The thread it continues; without one the answer starts a new card. */
  readonly noteId?: string | undefined;
  readonly anchor: LearnSelectionAnchor;
  /** The simplified words it is about, when the lesson showed those. */
  readonly simplified?: LearnSimplifiedQuote | undefined;
  readonly question: string;
  readonly isPrivate: boolean;
  readonly problem?: LearnNoteProblem | undefined;
}

export interface LearnNoteProblem {
  readonly message: string;
  /** The text looks like it holds a key or a password, so it can only be private. */
  readonly likelySecret: boolean;
}

export type LearnNoteOutcome = LearnNoteProblem | null;

/** What a lesson goes to when it opens. */
export type LearnNoteTarget =
  | {
      readonly noteId: string;
      /** Starts choosing a new passage for it. */
      readonly reattach: boolean;
    }
  /** The place of a passage among those of the lesson, from a tutor's link. */
  | { readonly passage: number };

/** The learner's notes on the lesson that is open, and what can be done with them. */
export interface LearnNotes {
  readonly review?: LearnChangeReview & { readonly patches: readonly LearnPatchRecord[] };
  readonly notes: ReadonlyArray<LearnLessonNote>;
  readonly questions: ReadonlyArray<LearnOpenQuestion>;
  readonly drafts: ReadonlyMap<string, string>;
  readonly setDraft: (id: string, text: string | undefined) => void;
  readonly loadError: string | null;
  readonly reload: () => void;
  /** The model that answers, by the name the learner knows. */
  readonly modelLabel: string | undefined;
  readonly canAsk: boolean;
  readonly activeId: string | null;
  readonly setActiveId: (id: string | null) => void;
  /** The note or passage to scroll to once it is on the page. */
  readonly target: LearnNoteTarget | null;
  readonly settleTarget: () => void;
  /** Whether the sheet with the cards is open, on a page without room for them in the margin. */
  readonly cardsOpen?: boolean;
  readonly cardsHost?: HTMLElement | null;
  readonly listOpen: boolean;
  readonly setListOpen: (open: boolean) => void;
  /** The note that waits for a new passage. */
  readonly reattachId: string | null;
  readonly setReattachId: (id: string | null) => void;
  /** Why the last try to attach that note failed. */
  readonly reattachProblem: LearnNoteOutcome;
  readonly ask: (question: Omit<LearnOpenQuestion, "id" | "problem">) => void;
  readonly dropQuestion: (id: string) => void;
  readonly create: (input: {
    readonly anchor: LearnSelectionAnchor;
    readonly simplified?: LearnSimplifiedQuote | undefined;
    readonly body: string;
    readonly isPrivate: boolean;
  }) => Promise<LearnNoteOutcome>;
  readonly update: (note: LearnManualNote, body: string) => Promise<LearnNoteOutcome>;
  readonly setPrivate: (noteId: string, isPrivate: boolean) => Promise<LearnNoteOutcome>;
  readonly reattach: (noteId: string, anchor: LearnSelectionAnchor) => Promise<void>;
  readonly remove: (noteId: string) => Promise<LearnNoteOutcome>;
  readonly continueInTutor: ((note: LearnMarginQaNote) => void) | undefined;
}

let waitingDeletes: readonly string[] = [];
const listeners = new Set<(deleted?: string) => void>();

export function useLearnNoteDeletes(onDeleted: (id: string) => void) {
  const [pending, setPending] = useState(waitingDeletes);
  const update = useStableCallback((deleted?: string) => {
    if (deleted) onDeleted(deleted);
    setPending(waitingDeletes);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- Undo outlives the lesson that opened the toast
  useEffect(() => {
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, [update]);
  return pending;
}

const NO_NOTES: ReadonlyArray<LearnLessonNote> = [];

/** Null while the lesson cannot have notes: locked, or on a server or connection without them. */
export function useLearnNotes({
  continueInTutor,
  environmentId,
  modelLabel,
  modelSelection,
  node,
  onTargetSettled,
  target = null,
  workspaceRoot,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly node: LearnNodeDocument | null;
  readonly modelSelection: ModelSelection | undefined;
  readonly modelLabel: string | undefined;
  readonly continueInTutor: ((note: LearnMarginQaNote) => void) | undefined;
  readonly target?: LearnNoteTarget | null;
  readonly onTargetSettled?: () => void;
}): LearnNotes | null {
  const gt = useGT();
  const client = useLearnRpcClient(environmentId);
  const { canUseNotes } = useLearnPermissions(environmentId);
  const configs = useServerConfigs();
  const supported =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.learnMarginNotes === true;
  const lesson =
    supported && canUseNotes && workspaceRoot && node !== null && node.status !== "locked"
      ? { workspaceRoot, courseId: node.courseId, nodeSlug: node.slug }
      : null;
  const key =
    lesson === null
      ? null
      : JSON.stringify([environmentId, workspaceRoot, lesson.courseId, lesson.nodeSlug]);
  const material = node?.zoomContent.material;

  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly notes: ReadonlyArray<LearnLessonNote>;
  } | null>(null);
  // Counts the changes made here, so a list that the server sent before one does not undo it.
  const changes = useRef(0);
  const [failure, setFailure] = useState<{ readonly key: string; readonly message: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const [questions, setQuestions] = useState<
    ReadonlyArray<LearnOpenQuestion & { readonly key: string }>
  >([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [reattachId, setReattachId] = useState<string | null>(null);
  const [reattachProblem, setReattachProblem] = useState<LearnNoteOutcome>(null);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const pendingDeletes = useLearnNoteDeletes((id) => {
    changes.current += 1;
    setLoaded(
      (current) => current && { ...current, notes: current.notes.filter((note) => note.id !== id) },
    );
  });
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setDrafts(new Map());
    setActiveId(null);
    setListOpen(false);
    setReattachId(null);
    setReattachProblem(null);
  }

  const list = useStableCallback(async (isCurrent: () => boolean) => {
    if (lesson === null || key === null) return;
    const before = changes.current;
    const result = await client.listNotes(lesson);
    if (!isCurrent()) return;
    if (changes.current !== before) {
      setAttempt((current) => current + 1);
      return;
    }
    if (!result.ok) {
      setFailure({ key, message: result.message });
      return;
    }
    setFailure(null);
    setLoaded({ key, notes: result.data });
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads the lesson's notes from the server, again when the text changes because a note can lose its passage
  useEffect(() => {
    if (key === null) return;
    let current = true;
    void list(() => current);
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New lesson text or another attempt asks the server again.
  }, [key, material, attempt, list]);

  if (lesson === null || key === null) return null;

  const edit = (
    change: (notes: ReadonlyArray<LearnLessonNote>) => ReadonlyArray<LearnLessonNote>,
  ) => {
    changes.current += 1;
    setLoaded((current) =>
      current !== null && current.key !== key
        ? current
        : { key, notes: change(current?.notes ?? NO_NOTES) },
    );
  };
  const put = (note: LearnLessonNote) =>
    edit((notes) =>
      notes.some(({ id }) => id === note.id)
        ? notes.map((other) => (other.id === note.id ? note : other))
        : [...notes, note],
    );
  const problemOf = (
    result: Extract<LearnCallResult<unknown>, { readonly ok: false }>,
  ): LearnNoteProblem => {
    // Another window changed the card, so this one shows an old copy.
    if (result.requestProblem === "note-changed") setAttempt((current) => current + 1);
    return {
      message: result.message,
      likelySecret: result.requestProblem === "likely-secret",
    };
  };
  const settle = (result: LearnCallResult<LearnLessonNote>): LearnNoteOutcome => {
    if (!result.ok) return problemOf(result);
    put(result.data);
    return null;
  };
  const course = { workspaceRoot: lesson.workspaceRoot, courseId: lesson.courseId };

  const ask: LearnNotes["ask"] = (input) => {
    if (modelSelection === undefined) return;
    const id = `question-${randomUUID()}`;
    setQuestions((current) => [...current, { ...input, id, key }]);
    setActiveId(input.noteId ?? id);
    const run = async () => {
      const result = await client.askMarginQuestion({
        ...lesson,
        anchor: input.anchor,
        ...(input.simplified === undefined ? {} : { simplified: input.simplified }),
        question: input.question,
        isPrivate: input.isPrivate,
        modelSelection,
        ...(input.noteId === undefined ? {} : { noteId: input.noteId }),
      });
      if (!result.ok) {
        const problem = problemOf(result);
        setQuestions((current) =>
          current.map((question) => (question.id === id ? { ...question, problem } : question)),
        );
        return;
      }
      put(result.data);
      setQuestions((current) => current.filter((question) => question.id !== id));
      setActiveId((current) => (current === id ? result.data.id : current));
    };
    void run();
  };

  return {
    drafts,
    setDraft: (id, text) =>
      setDrafts((current) => {
        const next = new Map(current);
        if (text === undefined) next.delete(id);
        else next.set(id, text);
        return next;
      }),
    notes:
      loaded !== null && loaded.key === key
        ? loaded.notes.filter((note) => !pendingDeletes.includes(note.id))
        : NO_NOTES,
    questions: questions.filter((question) => question.key === key),
    loadError: failure !== null && failure.key === key ? failure.message : null,
    reload: () => setAttempt((current) => current + 1),
    modelLabel,
    canAsk: modelSelection !== undefined,
    activeId,
    setActiveId,
    target,
    settleTarget: () => onTargetSettled?.(),
    listOpen,
    setListOpen,
    reattachId,
    setReattachId: (id) => {
      setReattachId(id);
      setReattachProblem(null);
    },
    reattachProblem,
    ask,
    dropQuestion: (id) =>
      setQuestions((current) => current.filter((question) => question.id !== id)),
    create: async ({ simplified, ...input }) => {
      const result = await client.createNote({
        ...lesson,
        ...input,
        ...(simplified === undefined ? {} : { simplified }),
      });
      if (result.ok) setActiveId(result.data.id);
      return settle(result);
    },
    update: async ({ id, isPrivate }, body) =>
      settle(await client.updateNote({ ...course, noteId: id, body, isPrivate })),
    setPrivate: async (noteId, isPrivate) => {
      const result = await client.setNotePrivacy({ ...course, noteId, isPrivate });
      if (!result.ok) return problemOf(result);
      if (result.data.kind !== "journal") put(result.data);
      return null;
    },
    reattach: async (noteId, anchor) => {
      setReattachProblem(null);
      const outcome = settle(await client.reanchorNote({ ...course, noteId, anchor }));
      setReattachProblem(outcome);
      if (outcome === null) {
        setReattachId(null);
        setActiveId(noteId);
      }
    },
    remove: async (noteId) => {
      setActiveId(null);
      setListOpen(false);
      waitingDeletes = [...waitingDeletes, noteId];
      for (const update of listeners) update();
      // Wait for the undo window so even a private question retains its original id and all replies.
      let settled: Promise<void> | undefined;
      const onLeave = () => void finish();
      const forget = (deleted?: string) => {
        waitingDeletes = waitingDeletes.filter((id) => id !== noteId);
        for (const update of listeners) update(deleted);
        window.removeEventListener("beforeunload", onLeave);
      };
      const finish = () => {
        if (settled) return settled;
        window.removeEventListener("beforeunload", onLeave);
        settled = client.deleteNote({ ...course, noteId }).then((result) => {
          if (!result.ok) toastManager.add({ title: result.message, type: "error" });
          forget(result.ok ? noteId : undefined);
        });
        toastManager.close(toast);
        return settled;
      };
      window.addEventListener("beforeunload", onLeave);
      const toast = toastManager.add({
        title: gt`Card deleted`,
        timeout: 7000,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            if (settled) return;
            settled = Promise.resolve();
            forget();
            toastManager.close(toast);
          },
        },
        onClose: () => void finish(),
      });
      return null;
    },
    continueInTutor,
  };
}
