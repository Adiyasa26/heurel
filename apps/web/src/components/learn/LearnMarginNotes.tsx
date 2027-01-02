import { layoutLearnMarginCards } from "@heurel/client-runtime/learn-margin-layout";
import type { LearnShownPart } from "@heurel/client-runtime/learn-selection";
import { type LearnShownLesson, toLearnShownAnchor } from "@heurel/client-runtime/learn-simplified";
import { learnPassageAnchor } from "@heurel/shared/learnCitations";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnLessonNote,
  LearnSelectionAnchor,
  LearnSimplifiedQuote,
} from "@heurel/contracts/learn";
import { part, plural, T, useGT } from "gt-react";
import { CrosshairIcon, MessageSquareTextIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { observeResize } from "~/lib/observeResize";
import { useOwnerWindow } from "~/lib/ownerWindow";

import { LearnNoteCard, LearnQuestionCard } from "./LearnNoteCard";
import { LearnPendingChange } from "./LearnPatchProposalCard";
import { LearnPassageControls } from "./LearnPassageControls";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { LearnNoteForm } from "./LearnNoteForm";
import {
  findLearnAnchorRanges,
  LEARN_SOURCE_SELECTOR,
  type LearnMaterialSelection,
  setNamedHighlights,
} from "./learnMaterialSelection";
import type { LearnNotes } from "./useLearnNotes";

const NOTE_HIGHLIGHT_NAME = "heurel-learn-note";
const ACTIVE_NOTE_HIGHLIGHT_NAME = "heurel-learn-note-active";
const SHOWN_NOTE_HIGHLIGHT_NAME = "heurel-learn-note-shown";
const SHOWN_NOTE_MS = 1_200;
/** How long a passage can take to appear before it must be in a closed part of the lesson. */
const PASSAGE_WAIT_MS = 1_500;
/** The passage of a tutor's link, among the ranges of the notes. No note has this id. */
const LINKED_PASSAGE = "linked passage";
const DRAFT_HIGHLIGHT_NAME = "heurel-learn-anchor-draft";

/** A passage the learner is writing about. */
export interface LearnNoteDraft {
  readonly source: HTMLElement;
  readonly range: Range;
  readonly anchor: LearnSelectionAnchor;
  readonly simplified?: LearnSimplifiedQuote | undefined;
}

export const learnNoteDraftOf = ({
  noteAnchor,
  range,
  simplified,
  source,
}: LearnMaterialSelection & Pick<LearnNoteDraft, "simplified">): LearnNoteDraft | null =>
  noteAnchor === null ? null : { source, range, anchor: noteAnchor, simplified };

/** The field that opens beside a selected passage. */
export function LearnNoteComposer({
  draft,
  hasMargin,
  notes,
  onClose,
}: {
  readonly draft: LearnNoteDraft;
  readonly notes: LearnNotes;
  readonly hasMargin: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { anchor, range, simplified, source } = draft;
  const draftKey = JSON.stringify([anchor, simplified]);
  const privacyKey = draftKey + ":private";
  const small = useMediaQuery("(max-width: 767px)");
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- keeps the passage marked with CSS.highlights while focus is in the field
  useEffect(() => setNamedHighlights(DRAFT_HIGHLIGHT_NAME, [range]), [range]);
  const form = (
    <LearnNoteForm
      autoFocus
      defaultText={notes.drafts.get(draftKey) ?? ""}
      onEdit={(text) => notes.setDraft(draftKey, text)}
      label={notes.canAsk ? gt`Your question or note` : gt`Your note`}
      placeholder={notes.canAsk ? gt`Ask a question, or write a note…` : gt`Write a note`}
      defaultPrivate={notes.drafts.has(privacyKey)}
      onPrivacyChange={(isPrivate) => notes.setDraft(privacyKey, isPrivate ? "private" : undefined)}
      canChoosePrivacy
      modelLabel={notes.modelLabel}
      onCancel={() => {
        notes.setDraft(draftKey, undefined);
        notes.setDraft(privacyKey, undefined);
        onClose();
      }}
      onAsk={
        notes.canAsk
          ? (question, isPrivate) => {
              notes.ask({ anchor, simplified, question, isPrivate });
              notes.setDraft(draftKey, undefined);
              notes.setDraft(privacyKey, undefined);
              if (small) notes.setListOpen(true);
              onClose();
            }
          : undefined
      }
      onSave={async (body, isPrivate) => {
        const outcome = await notes.create({ anchor, simplified, body, isPrivate });
        if (outcome === null) {
          notes.setDraft(draftKey, undefined);
          notes.setDraft(privacyKey, undefined);
          if (small) notes.setListOpen(true);
          onClose();
        }
        return outcome;
      }}
    />
  );
  if (small)
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <SheetPopup side="bottom">
          <SheetHeader>
            <SheetTitle>
              <T>Your note</T>
            </SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-6">{form}</div>
        </SheetPopup>
      </Sheet>
    );
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PopoverPopup
        side={hasMargin ? "right" : "bottom"}
        align="start"
        anchor={{
          contextElement: source,
          getBoundingClientRect: () => range.getBoundingClientRect(),
        }}
        aria-label={gt`Ask or write a note about this passage`}
        width="lg"
        padding="compact"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {form}
      </PopoverPopup>
    </Popover>
  );
}

/** Asks for the passage that a note belongs to now. */
export function LearnReattachBanner({ notes }: { readonly notes: LearnNotes }) {
  return (
    <Alert variant="info" className="mx-auto w-full max-w-(--learn-measure)">
      <CrosshairIcon />
      <AlertTitle>
        <T>Choose the passage for your card</T>
      </AlertTitle>
      <AlertDescription>
        <T>Select the text it belongs to, then choose "Attach here".</T>
        {notes.reattachProblem === null ? null : (
          <p role="alert" className="text-destructive-foreground">
            {notes.reattachProblem.message}
          </p>
        )}
      </AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline" onClick={() => notes.setReattachId(null)}>
          <T>Cancel</T>
        </Button>
      </AlertAction>
    </Alert>
  );
}

const setMinHeight = (element: HTMLElement, height: number) => {
  element.style.minHeight = `${height}px`;
};

const scrollTo = ({ startContainer }: Range) => {
  const element = startContainer.nodeType === 1 ? startContainer : startContainer.parentElement;
  (element as Element | null)?.scrollIntoView({ block: "center" });
};

/** Scrolls to a passage and marks it strongly for a moment. */
const pointAt = (range: Range) => {
  scrollTo(range);
  const dispose = setNamedHighlights(SHOWN_NOTE_HIGHLIGHT_NAME, [range]);
  setTimeout(dispose, SHOWN_NOTE_MS);
};

/**
 * The learner's cards for the material inside `root`. With a `rail` they stand in the margin, each
 * beside its passage; without one they open in a sheet from the bottom.
 */
export function LearnMarginNotes({
  cwd,
  environmentId,
  lesson,
  notes: given,
  onReveal,
  partOf,
  rail,
  root,
}: {
  readonly root: HTMLElement | null;
  readonly notes: LearnNotes;
  readonly lesson: LearnShownLesson;
  readonly rail: HTMLElement | null;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  /** The part of the shown text that a source element has, when that is not all of it. */
  readonly partOf?: ((source: HTMLElement) => LearnShownPart | undefined) | undefined;
  /** Shows a part of the lesson that is not on the page yet. */
  readonly onReveal?: ((anchor: LearnSelectionAnchor) => void) | undefined;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const notes: LearnNotes = {
    ...given,
    remove: (id) => {
      root
        ?.closest<HTMLElement>('[data-slot="learn-page"],[data-testid="learn-lesson-pane"]')
        ?.focus({ preventScroll: true });
      return given.remove(id);
    },
  };
  const { listOpen: sheetOpen, setListOpen: setSheetOpen } = notes;
  const [ranges, setRanges] = useState<ReadonlyMap<string, Range>>(new Map());
  const showAfterReveal = useRef<string | null>(null);
  const cards = useRef(new Map<string, HTMLElement>());
  const orphansRef = useRef<HTMLDivElement>(null);

  const review = notes.review;
  const changes = review?.patches ?? [];
  const changeCard = (patch: (typeof changes)[number]) =>
    review ? <LearnPendingChange key={patch.id} patch={patch} {...review} /> : null;
  const firstQuestions = notes.questions.filter(({ noteId }) => noteId === undefined);
  const inPlace = notes.notes
    .filter((note) => note.orphaned !== true)
    .toSorted((left, right) => (left.anchor?.start ?? 0) - (right.anchor?.start ?? 0));
  const orphans = notes.notes.filter((note) => note.orphaned === true);
  const { target } = notes;
  const linked =
    target !== null && "passage" in target
      ? learnPassageAnchor(lesson.material, target.passage)
      : undefined;
  const anchors = JSON.stringify(
    [
      ...inPlace,
      ...changes.map(({ id, anchor }) => ({ id, anchor, simplified: undefined })),
      ...firstQuestions,
      { id: LINKED_PASSAGE, anchor: linked, simplified: undefined },
    ].flatMap(({ anchor, id, simplified }) => {
      const shown =
        anchor === undefined ? null : toLearnShownAnchor(lesson, { anchor, simplified });
      return shown === null ? [] : [{ id, anchor: shown }];
    }),
  );

  const find = useEffectEvent(() => {
    const anchored: ReadonlyArray<{ readonly id: string; readonly anchor: LearnSelectionAnchor }> =
      JSON.parse(anchors);
    const found = new Map<string, Range>();
    if (root === null || anchored.length === 0) {
      setRanges((current) => (current.size === 0 ? current : found));
      return;
    }
    for (const source of root.querySelectorAll<HTMLElement>(LEARN_SOURCE_SELECTOR)) {
      findLearnAnchorRanges(
        source,
        lesson.shown,
        anchored.map(({ anchor }) => anchor),
        partOf?.(source),
      ).forEach((range, index) => {
        if (range !== null) found.set(anchored[index]!.id, range);
      });
    }
    setRanges(found);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- finds the passages in the rendered Markdown, which replaces its nodes when highlighting and formulas load
  useEffect(() => {
    if (root === null) return;
    let frame = view.requestAnimationFrame(find);
    const observer = new MutationObserver((records) => {
      if (
        !records.some(
          (record) =>
            record.target instanceof Element &&
            (record.target.closest(LEARN_SOURCE_SELECTOR) ||
              [...record.addedNodes, ...record.removedNodes].some(
                (node) =>
                  node instanceof Element &&
                  (node.matches(LEARN_SOURCE_SELECTOR) ||
                    node.querySelector(LEARN_SOURCE_SELECTOR)),
              )),
        )
      )
        return;
      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(find);
    });
    if (anchors !== "[]") observer.observe(root, { childList: true, subtree: true });
    return () => {
      view.cancelAnimationFrame(frame);
      observer.disconnect();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New text has other passages, also when React keeps every node of it.
  }, [view, root, lesson.shown, anchors]);

  const { activeId } = notes;
  const changeIds = changes.map(({ id }) => id);
  const anchoredChanges = changes.filter((patch) => ranges.has(patch.id));
  const missing = changes.filter((patch) => !ranges.has(patch.id));

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- registers CSS Custom Highlight ranges for the passages with cards
  useEffect(() => {
    const active = activeId === null ? undefined : ranges.get(activeId);
    const disposeAll = setNamedHighlights(
      NOTE_HIGHLIGHT_NAME,
      [...ranges].flatMap(([id, range]) =>
        id === LINKED_PASSAGE || changeIds.includes(id) ? [] : [range],
      ),
    );
    const disposeChanges = changeIds.length
      ? setNamedHighlights(
          "heurel-learn-anchor-pending",
          [...ranges].flatMap(([id, range]) => (changeIds.includes(id) ? [range] : [])),
        )
      : undefined;
    const disposeActive = setNamedHighlights(
      ACTIVE_NOTE_HIGHLIGHT_NAME,
      active === undefined ? [] : [active],
    );
    return () => {
      disposeAll();
      disposeActive();
      disposeChanges?.();
    };
  }, [ranges, activeId, changeIds]);

  const small = useMediaQuery("(max-width: 767px)");
  const passages = new Map(ranges);
  passages.delete(LINKED_PASSAGE);
  const activate = (id: string | null) => {
    notes.setActiveId(id);
    if (small && id !== null) setSheetOpen(true);
  };
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a passage in a later beat has a place to scroll to only once that beat is on the page
  useEffect(() => {
    const range =
      showAfterReveal.current === null ? undefined : ranges.get(showAfterReveal.current);
    if (range === undefined) return;
    showAfterReveal.current = null;
    pointAt(range);
  }, [ranges]);

  const showPassage = (note: LearnLessonNote) => {
    if (note.anchor === undefined) return;
    setSheetOpen(false);
    showAfterReveal.current = null;
    const range = ranges.get(note.id);
    if (range !== undefined) {
      pointAt(range);
      return;
    }
    showAfterReveal.current = note.id;
    onReveal?.(note.anchor);
    view.setTimeout(() => {
      if (showAfterReveal.current !== note.id || root?.isConnected !== true) return;
      showAfterReveal.current = null;
      if (rail === null) setSheetOpen(true);
    }, PASSAGE_WAIT_MS);
  };

  const revealedTarget = useRef<LearnNotes["target"]>(null);
  const showTarget = useEffectEvent(({ isLate }: { readonly isLate: boolean }) => {
    if (target === null) return;
    if ("passage" in target) {
      const range = ranges.get(LINKED_PASSAGE);
      if (range !== undefined) pointAt(range);
      else if (linked !== undefined && !isLate) {
        if (revealedTarget.current !== target) {
          revealedTarget.current = target;
          onReveal?.(linked);
        }
        return;
      }
      notes.settleTarget();
      return;
    }
    const note = notes.notes.find(({ id }) => id === target.noteId);
    if (note === undefined) return;
    if (target.reattach) {
      notes.setReattachId(note.id);
      notes.settleTarget();
      return;
    }
    const isInText = note.orphaned !== true && note.anchor !== undefined;
    const hasPassage = isInText && ranges.has(note.id);
    // The passage can still come, with a later beat or with the rest of the Markdown.
    if (isInText && !hasPassage && !isLate) {
      // Only once, or it takes back a learner who already goes on to another beat.
      if (note.anchor !== undefined && revealedTarget.current !== target) {
        revealedTarget.current = target;
        onReveal?.(note.anchor);
      }
      return;
    }
    notes.setActiveId(note.id);
    if (hasPassage) {
      showPassage(note);
      if (small) setSheetOpen(true);
    } else if (rail === null) setSheetOpen(true);
    notes.settleTarget();
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a note chosen in the Notebook can be shown only once the lesson and its passages are on the page
  useEffect(() => {
    if (target === null) return;
    showTarget({ isLate: false });
    const timer = view.setTimeout(() => showTarget({ isLate: true }), PASSAGE_WAIT_MS);
    return () => view.clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The notes and their passages load after the target is set.
  }, [view, target, notes.notes, ranges]);

  const place = useEffectEvent(() => {
    if (rail === null) return;
    const railTop = rail.getBoundingClientRect().top;
    const orphanHeight = orphansRef.current?.offsetHeight ?? 0;
    const placed = [...cards.current].flatMap(([id, element]) => {
      const range = ranges.get(id);
      // A card whose passage is not on the page, such as one in a closed part, goes to the top.
      const passageTop = range === undefined ? 0 : range.getBoundingClientRect().top - railTop;
      return [{ id, passageTop, height: element.offsetHeight }];
    });
    const tops = layoutLearnMarginCards(placed, {
      activeId,
      minTop: orphanHeight === 0 ? 0 : orphanHeight + 16,
    });
    let bottom = orphanHeight;
    for (const { height, id } of placed) {
      const top = tops.get(id)!;
      cards.current.get(id)!.style.top = `${top}px`;
      bottom = Math.max(bottom, top + height);
    }
    setMinHeight(rail, bottom);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- measures the cards and their passages and places them before paint
  useLayoutEffect(place);
  const shown = [...inPlace, ...firstQuestions, ...anchoredChanges].map(({ id }) => id).join();
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- places the cards again when the lesson, the margin or a card changes size
  useEffect(() => {
    if (root === null || rail === null) return;
    return observeResize(
      [root, rail, ...cards.current.values(), ...(orphansRef.current ? [orphansRef.current] : [])],
      place,
    );
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another set of cards is another set of elements to observe.
  }, [root, rail, shown, orphans.length]);

  const keepCard = (id: string) => (element: HTMLElement | null) => {
    if (element === null) return;
    cards.current.set(id, element);
    return () => {
      cards.current.delete(id);
    };
  };

  const canShow = (note: LearnLessonNote) =>
    note.orphaned !== true && (ranges.has(note.id) || onReveal !== undefined);
  const orphanGroup =
    orphans.length === 0 ? null : (
      <section aria-label={gt`Text changed`} className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">
          <T>Text changed</T>
        </h3>
        <p className="text-xs text-muted-foreground">
          <T>The lesson no longer has the text these cards are about.</T>
        </p>
        {orphans.map((note) => (
          <LearnNoteCard
            key={note.id}
            note={note}
            notes={{
              ...notes,
              setReattachId: (id) => {
                setSheetOpen(false);
                notes.setReattachId(id);
              },
            }}
            cwd={cwd}
            environmentId={environmentId}
          />
        ))}
      </section>
    );
  const count = notes.notes.length + firstQuestions.length;
  const hasSheet = rail === null && !notes.cardsOpen && (small || notes.cardsHost === undefined);

  const cardList = (
    <>
      {firstQuestions.map((question) => (
        <LearnQuestionCard key={question.id} question={question} notes={notes} />
      ))}
      {inPlace.map((note) => (
        <LearnNoteCard
          key={note.id}
          ref={note.id === activeId ? scrollCardIntoView : undefined}
          note={note}
          notes={notes}
          cwd={cwd}
          environmentId={environmentId}
          onShowPassage={canShow(note) ? () => showPassage(note) : undefined}
        />
      ))}
      {orphanGroup}
    </>
  );
  const sidebar =
    notes.cardsOpen && notes.cardsHost
      ? createPortal(
          notes.loadError ? <LearnNotesLoadError notes={notes} /> : cardList,
          notes.cardsHost,
        )
      : null;
  return (
    <>
      {sidebar}
      {missing.map(changeCard)}
      <LearnPassageControls
        root={root}
        ranges={passages}
        activeId={hasSheet && sheetOpen ? null : activeId}
        onActivate={activate}
        inline={notes.cardsOpen ? !changeIds.includes(activeId ?? "") : rail !== null}
        renderCard={(id, close) => {
          const patch = anchoredChanges.find((item) => item.id === id);
          if (patch) return changeCard(patch);
          const note = inPlace.find((item) => item.id === id);
          const question = firstQuestions.find((item) => item.id === id);
          return note ? (
            <LearnNoteCard
              key={note.id}
              note={note}
              notes={{
                ...notes,
                activeId: id,
                setActiveId: (next) => (next === null ? close() : activate(next)),
              }}
              cwd={cwd}
              environmentId={environmentId}
            />
          ) : question ? (
            <LearnQuestionCard key={question.id} question={question} notes={notes} />
          ) : null;
        }}
      />
      {notes.cardsOpen ? null : rail !== null ? (
        createPortal(
          <>
            <div ref={orphansRef} className="pt-12 empty:pt-0">
              {notes.loadError !== null && <LearnNotesLoadError notes={notes} />}
              {orphanGroup}
            </div>
            {anchoredChanges.map((patch) => (
              <div key={patch.id} ref={keepCard(patch.id)} className="absolute inset-x-0">
                {changeCard(patch)}
              </div>
            ))}
            {inPlace.map((note) => (
              <div key={note.id} ref={keepCard(note.id)} className="absolute inset-x-0">
                <LearnNoteCard note={note} notes={notes} cwd={cwd} environmentId={environmentId} />
              </div>
            ))}
            {firstQuestions.map((question) => (
              <div key={question.id} ref={keepCard(question.id)} className="absolute inset-x-0">
                <LearnQuestionCard question={question} notes={notes} />
              </div>
            ))}
          </>,
          rail,
        )
      ) : (
        <>
          {notes.loadError !== null ? (
            <LearnNotesLoadError notes={notes} />
          ) : count > 0 ? (
            <div className="mx-auto mt-6 w-full max-w-(--learn-measure)">
              <Button type="button" size="xs" variant="outline" onClick={() => setSheetOpen(true)}>
                <MessageSquareTextIcon aria-hidden="true" />
                {gt`${plural({ count }, { one: part`${{ count }} card in this lesson`, other: part`${{ count }} cards in this lesson` })}`}
              </Button>
            </div>
          ) : null}
          {hasSheet && (
            <Sheet
              open={sheetOpen}
              onOpenChange={(open) => {
                setSheetOpen(open);
                if (!open) notes.setActiveId(null);
              }}
            >
              <SheetPopup side="bottom">
                <SheetHeader>
                  <SheetTitle>
                    <T>Your cards</T>
                  </SheetTitle>
                </SheetHeader>
                <div className="mx-auto flex max-h-[70dvh] min-h-0 w-full max-w-2xl flex-col gap-2.5 overflow-y-auto px-4 pb-6">
                  {anchoredChanges.map(changeCard)}
                  {cardList}
                </div>
              </SheetPopup>
            </Sheet>
          )}
        </>
      )}
    </>
  );
}

function LearnNotesLoadError({ notes }: { readonly notes: LearnNotes }) {
  return (
    <div
      role="alert"
      className="mx-auto flex w-full max-w-(--learn-measure) items-center gap-2 text-sm text-muted-foreground"
    >
      <span className="min-w-0 flex-1">
        <T>Your cards for this lesson did not load.</T>
      </span>
      <Button type="button" size="xs" variant="outline" onClick={notes.reload}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

function scrollCardIntoView(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}
