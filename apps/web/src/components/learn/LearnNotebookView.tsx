import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_NOTES_COURSE_MAX_NOTES,
  type LearnLessonNote,
  type LearnNoteRecord,
  type LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  countLearnNotebook,
  formatLearnNotebookMarkdown,
  groupLearnNotebook,
  type LearnNotebookChapter,
  type LearnNotebookFilter,
  type LearnNotebookLesson,
  searchLearnNotebook,
} from "@heurel/shared/learnNotebook";
import { msg, part, plural, T, useGT } from "gt-react";
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  CrosshairIcon,
  EyeOffIcon,
  ListChecksIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "~/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

import { LearnMarkdown } from "./LearnMarkdown";
import { LearnNoteForm, LearnPrivacyToggle } from "./LearnNoteForm";
import { isLearnStepUnavailable } from "./learnSkillTree.logic";
import type { LearnNotebookModel } from "./useLearnNotebook";
import type { LearnNoteOutcome } from "./useLearnNotes";

/** What the learner left on the page, kept while they look at a lesson. */
export interface LearnNotebookPlace {
  readonly filter: LearnNotebookFilter;
  readonly query: string;
  readonly folded: ReadonlySet<string>;
  readonly scrollTop: number;
  /** The note to go to, from a tutor's link. */
  readonly noteId?: string | undefined;
}

export const LEARN_NOTEBOOK_START: LearnNotebookPlace = {
  filter: "all",
  query: "",
  folded: new Set(),
  scrollTop: 0,
};

const NO_LESSON = "";

export interface LearnNotebookViewProps {
  readonly tree: LearnTreeSnapshot;
  readonly notebook: LearnNotebookModel;
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string;
  readonly place: LearnNotebookPlace;
  readonly onPlaceChange: (change: Partial<LearnNotebookPlace>) => void;
  /** Without a lesson, the one to go on with. */
  readonly onOpenLesson: (slug?: string) => void;
  /** Goes to a new course draft. */
  readonly onOpenDraft: (draftId: string) => void;
  readonly onShowNote: (note: LearnLessonNote, options: { readonly reattach: boolean }) => void;
}

/** All notes of a course on one page, in reading order. */
export function LearnNotebookView({
  cwd,
  environmentId,
  notebook,
  onOpenDraft,
  onOpenLesson,
  onPlaceChange,
  onShowNote,
  place,
  tree,
}: LearnNotebookViewProps) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  // The form takes the place of the button that opened it, so that button gets the focus back.
  const [hasAdded, setHasAdded] = useState(false);
  /** The notes for a new course, while the learner chooses them. */
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const [hasChosen, setHasChosen] = useState(false);
  const { items } = notebook;
  const { filter, folded, query } = place;

  if (items === undefined) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        {notebook.loadError === null ? <Spinner size="sm" /> : <LoadProblem notebook={notebook} />}
      </div>
    );
  }

  const shown = searchLearnNotebook(tree, items, { filter, query });
  const { changed, chapters, courseNotes } = groupLearnNotebook(tree, shown);
  // A search opens every chapter, or its results could be out of sight.
  const searching = query.trim() !== "";
  const filters: ReadonlyArray<readonly [LearnNotebookFilter, ReactNode]> = [
    ["all", <T key="all">All</T>],
    ["questions", <T key="questions">Questions</T>],
    ["notes", <T key="notes">Notes</T>],
    ["journal", <T key="journal">Journal</T>],
    [
      "private",
      <span key="private" className="flex items-center gap-1">
        <EyeOffIcon aria-hidden="true" className="size-3.5" />
        <T context="notes only the learner can read">Private</T>
      </span>,
    ],
  ];
  const choose = (notes: ReadonlyArray<LearnNoteRecord>, isChosen: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      for (const { id } of notes) {
        if (isChosen) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const row = (note: LearnNoteRecord) => (
    <NotebookNote
      key={note.id}
      note={note}
      notebook={notebook}
      cwd={cwd}
      environmentId={environmentId}
      onShow={onShowNote}
      onArrive={place.noteId === note.id ? () => onPlaceChange({ noteId: undefined }) : undefined}
      choice={
        chosen === null
          ? null
          : { isChosen: chosen.has(note.id), onChange: (isChosen) => choose([note], isChosen) }
      }
      lessonTitle={
        note.orphaned === true
          ? tree.nodes.find(({ slug }) => slug === note.nodeSlug)?.title
          : undefined
      }
    />
  );
  const lesson = ({ notes, slug, title }: LearnNotebookLesson) => (
    <section key={slug} aria-label={title} className="mt-5">
      <div className="flex items-baseline gap-2">
        <h4 dir="auto" className="min-w-0 font-medium wrap-anywhere">
          {title}
        </h4>
        {chosen === null ? (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            aria-label={gt`Open lesson ${{ lesson: title }}`}
            onClick={() => onOpenLesson(slug)}
          >
            <T>Open lesson</T>
            <ArrowRightIcon aria-hidden="true" className="rtl:rotate-180" />
          </Button>
        ) : null}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">{notes.map(row)}</div>
    </section>
  );

  return (
    <NotebookScroller
      initialTop={place.scrollTop}
      onLeave={(scrollTop) => onPlaceChange({ scrollTop })}
    >
      <div className="learn-notebook-paper mx-auto w-full max-w-[708px] rounded-2xl bg-card px-5 sm:px-16 pt-9 pb-11 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="me-auto text-2xs font-semibold tracking-widest text-muted-foreground uppercase">
            <T>Notebook</T>
          </h2>
          {items.length > 0 && !adding && chosen === null && notebook.createDraft !== undefined ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              autoFocus={hasChosen}
              onClick={() => {
                setHasChosen(true);
                setHasAdded(false);
                setChosen(new Set());
              }}
            >
              <ListChecksIcon aria-hidden="true" />
              <T>Select notes</T>
            </Button>
          ) : null}
          {shown.length > 0 && chosen === null ? <CopyNotes tree={tree} notes={shown} /> : null}
          {!adding && chosen === null ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="sm"
              autoFocus={hasAdded}
              onClick={() => setAdding(true)}
            >
              <PlusIcon aria-hidden="true" />
              <T>Add note</T>
            </Button>
          ) : null}
        </div>

        <h1
          dir="auto"
          className="mt-2.5 font-learn-display text-3xl leading-tight tracking-tight wrap-anywhere sm:text-4xl"
        >
          {tree.title}
        </h1>
        <p className="mt-2 mb-7 border-b border-border pb-5 font-learn-display text-lg text-muted-foreground italic">
          <T>What you wrote down, in your own words.</T>
        </p>
        {notebook.loadError !== null ? <LoadProblem notebook={notebook} /> : null}
        {notebook.isMoveUnfinished ? (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-xs"
          >
            <span className="me-auto">
              <T>
                Some of your private text is still in the course folder, where your tutor can read
                it.
              </T>
            </span>
            <Button type="button" size="xs" variant="outline" onClick={notebook.reload}>
              <T>Try again</T>
            </Button>
          </div>
        ) : null}
        {adding ? (
          <AddNote
            tree={tree}
            notebook={notebook}
            onClose={() => {
              setHasAdded(true);
              setAdding(false);
            }}
          />
        ) : null}

        {items.length === 0 ? (
          adding ? null : (
            <Empty size="compact">
              <EmptyHeader>
                <EmptyTitle>
                  <T>No notes yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>
                    Select text in a lesson and choose "Ask or note". Your questions and notes come
                    here, in lesson order.
                  </T>
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button type="button" size="sm" onClick={() => onOpenLesson()}>
                    <T>Go to your lesson</T>
                  </Button>
                </div>
              </EmptyContent>
            </Empty>
          )
        ) : (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <InputGroup className="w-56 max-sm:w-full">
                <InputGroupAddon align="inline-start">
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  size="sm"
                  value={query}
                  placeholder={gt`Search your notes`}
                  aria-label={gt`Search your notes`}
                  onChange={(event) => onPlaceChange({ query: event.currentTarget.value })}
                />
              </InputGroup>
              <ToggleGroup
                variant="default"
                size="xs"
                aria-label={gt`Which notes to show`}
                className="flex-wrap"
                value={[filter]}
                onValueChange={([next]) => {
                  const chosen = filters.find(([value]) => value === next);
                  if (chosen !== undefined) onPlaceChange({ filter: chosen[0] });
                }}
              >
                {filters.map(([value, label]) => (
                  <ToggleGroupItem key={value} value={value} variant="pill">
                    {label}
                    <span className="tabular-nums opacity-70">
                      {countLearnNotebook(items, value)}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>

            {shown.length === 0 ? (
              <p role="status" className="py-12 text-center text-muted-foreground">
                <T>No notes match.</T>
              </p>
            ) : null}
            {courseNotes.length > 0 ? (
              <section aria-label={gt`Course notes`} className="mt-7">
                <h3 className="font-medium">
                  <T>Course notes</T>
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">{courseNotes.map(row)}</div>
              </section>
            ) : null}
            {chapters.length === 1 && chapters[0]?.title === null
              ? chapters[0].lessons.map(lesson)
              : chapters.map((chapter) => (
                  <Chapter
                    key={chapter.id}
                    chapter={chapter}
                    open={searching || !folded.has(chapter.id)}
                    canFold={!searching}
                    choice={
                      chosen === null
                        ? null
                        : {
                            chosen,
                            onChange: (isChosen) =>
                              choose(
                                chapter.lessons.flatMap(({ notes }) => notes),
                                isChosen,
                              ),
                          }
                    }
                    onOpenChange={(open) => {
                      const next = new Set(folded);
                      if (open) next.delete(chapter.id);
                      else next.add(chapter.id);
                      onPlaceChange({ folded: next });
                    }}
                  >
                    {chapter.lessons.map(lesson)}
                  </Chapter>
                ))}
            {changed.length > 0 ? (
              <section
                aria-label={gt`Text changed`}
                className="mt-9 rounded-xl border border-dashed border-border px-4 py-3"
              >
                <h3 className="font-medium">
                  <T>Text changed</T>
                </h3>
                <p className="text-xs text-muted-foreground">
                  <T>The course no longer has the text these notes are about.</T>
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">{changed.map(row)}</div>
              </section>
            ) : null}
          </>
        )}
        {chosen !== null && notebook.createDraft !== undefined ? (
          <NewCourseBar
            tree={tree}
            notes={items.filter(({ id }) => chosen.has(id))}
            canChooseAll={shown.some(({ id }) => !chosen.has(id))}
            createDraft={notebook.createDraft}
            onChooseAll={() => choose(shown, true)}
            onClose={() => setChosen(null)}
            onOpenDraft={onOpenDraft}
          />
        ) : null}
      </div>
    </NotebookScroller>
  );
}

/** Makes a course draft of the chosen notes. Private ones go in only after a question. */
function NewCourseBar({
  canChooseAll,
  createDraft,
  notes,
  onChooseAll,
  onClose,
  onOpenDraft,
  tree,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly notes: ReadonlyArray<LearnNoteRecord>;
  readonly canChooseAll: boolean;
  readonly createDraft: NonNullable<LearnNotebookModel["createDraft"]>;
  readonly onChooseAll: () => void;
  readonly onClose: () => void;
  readonly onOpenDraft: (draftId: string) => void;
}) {
  const gt = useGT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shared = notes.filter(({ isPrivate }) => !isPrivate);
  const count = notes.length;
  const privateCount = count - shared.length;
  const isTooMany = count > LEARN_NOTES_COURSE_MAX_NOTES;
  const ref = useRef<HTMLDivElement>(null);
  /** Private notes in `used` are ones that the learner agreed to. */
  const create = async (used: ReadonlyArray<LearnNoteRecord>) => {
    setAsking(false);
    setBusy(true);
    setProblem(null);
    const course = tree.title.slice(0, 120);
    const result = await createDraft({
      noteIds: used.map(({ id }) => id),
      privateNoteIds: used.filter(({ isPrivate }) => isPrivate).map(({ id }) => id),
      topic: gt`A course from my notes on ${{ course }}`,
      name: gt`Notes from ${{ course }}`,
    });
    // The learner went somewhere else. The draft waits in the library.
    if (ref.current === null) return;
    setBusy(false);
    if (result.ok) onOpenDraft(result.data.id);
    else {
      setProblem(result.message);
      // The button that began this was disabled meanwhile, which drops the focus.
      if (document.activeElement === document.body) ref.current.focus();
    }
  };
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-label={gt`New course from notes`}
      className="sticky bottom-4 z-10 mt-6 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg outline-none"
    >
      <span role="status" className="me-auto text-sm">
        {isTooMany
          ? gt`${{ count }} selected, at most ${{ max: LEARN_NOTES_COURSE_MAX_NOTES }}`
          : gt`${{ count }} selected`}
      </span>
      <Button type="button" size="sm" variant="ghost" autoFocus disabled={busy} onClick={onClose}>
        <T>Cancel</T>
      </Button>
      {canChooseAll ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            onChooseAll();
            // This button goes away now.
            ref.current?.focus();
          }}
        >
          <T>Select all</T>
        </Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        disabled={count === 0 || isTooMany || busy}
        onClick={() => (privateCount > 0 ? setAsking(true) : void create(notes))}
      >
        {busy ? <Spinner size="sm" /> : <PlusIcon aria-hidden="true" />}
        <T>New course from notes</T>
      </Button>
      {problem === null ? null : (
        <p role="alert" className="basis-full text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Use your private notes?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {gt`${plural(
                { privateCount },
                {
                  one: part`${{ privateCount }} selected note is private.`,
                  other: part`${{ privateCount }} selected notes are private.`,
                },
              )} If you include private notes, your AI provider gets their text when it creates the new course.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              <T>Cancel</T>
            </Button>
            <Button variant="outline" onClick={() => void create(notes)}>
              <EyeOffIcon aria-hidden="true" />
              <T>Include private notes</T>
            </Button>
            {shared.length > 0 ? (
              <AlertDialogAction onClick={() => void create(shared)}>
                <T>Create without private notes</T>
              </AlertDialogAction>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

/** Starts where the learner was, and says where they are when they go to a lesson. */
function NotebookScroller({
  children,
  initialTop,
  onLeave,
}: {
  readonly initialTop: number;
  readonly onLeave: (scrollTop: number) => void;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [startTop] = useState(initialTop);
  const leave = useEffectEvent(onLeave);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the scroll position lives in the DOM, and is gone with the element
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    element.scrollTop = startTop;
    return () => leave(element.scrollTop);
  }, [startTop]);
  return (
    <div
      ref={ref}
      data-testid="learn-notebook"
      tabIndex={-1}
      className="min-h-0 outline-none flex-1 overflow-y-auto px-4 pt-1 pb-14 [scrollbar-gutter:stable_both-edges] max-sm:px-0 max-sm:pt-0"
    >
      {children}
    </div>
  );
}

function LoadProblem({ notebook }: { readonly notebook: LearnNotebookModel }) {
  return (
    <div role="alert" className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
      <span>
        <T>Your notes did not load.</T>
      </span>
      <Button type="button" size="xs" variant="outline" onClick={notebook.reload}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

function Chapter({
  canFold,
  chapter,
  children,
  choice,
  onOpenChange,
  open,
}: {
  readonly chapter: LearnNotebookChapter;
  readonly open: boolean;
  readonly canFold: boolean;
  /** Set while the learner chooses notes. */
  readonly choice: {
    readonly chosen: ReadonlySet<string>;
    readonly onChange: (isChosen: boolean) => void;
  } | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { count, lessons, title } = chapter;
  const chosenCount = lessons
    .flatMap(({ notes }) => notes)
    .filter(({ id }) => choice?.chosen.has(id)).length;
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="mt-8">
      <h3 className="flex items-center gap-3 border-b border-border/70">
        {choice === null ? null : (
          <Checkbox
            aria-label={
              title === null
                ? gt`Select the other lessons`
                : gt`Select chapter ${{ chapter: title }}`
            }
            checked={chosenCount === count}
            indeterminate={chosenCount > 0 && chosenCount < count}
            onCheckedChange={choice.onChange}
          />
        )}
        <CollapsibleTrigger
          disabled={!canFold}
          className="flex w-full items-center gap-2 rounded-md py-1.5 text-start text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span dir="auto" className="min-w-0 wrap-anywhere">
            {title ?? <T>Other lessons</T>}
          </span>
          <span className="ms-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {gt`${plural({ count }, { one: part`${{ count }} note`, other: part`${{ count }} notes` })}`}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0 text-muted-foreground",
              !open && "-rotate-90 rtl:rotate-90",
            )}
          />
        </CollapsibleTrigger>
      </h3>
      <CollapsiblePanel animate={false}>{children}</CollapsiblePanel>
    </Collapsible>
  );
}

function AddNote({
  notebook,
  onClose,
  tree,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly notebook: LearnNotebookModel;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [slug, setSlug] = useState<string>(NO_LESSON);
  const lessons = tree.nodes.filter(
    (node) => node.status !== "locked" && !isLearnStepUnavailable(node),
  );
  const options = [
    { value: NO_LESSON, label: gt`The whole course` },
    ...lessons.map((node) => ({ value: node.slug as string, label: node.title })),
  ];
  return (
    <div className="mt-5 flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
      <Select
        value={slug}
        items={options}
        onValueChange={(next) => {
          if (next !== null) setSlug(next);
        }}
      >
        <SelectTrigger size="sm" aria-label={gt`What the note is about`}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {options.map(({ label, value }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <LearnNoteForm
        autoFocus
        label={gt`Your note`}
        placeholder={gt`Write a note`}
        defaultPrivate={false}
        canChoosePrivacy
        modelLabel={undefined}
        onCancel={onClose}
        onSave={async (body, isPrivate) => {
          const outcome = await notebook.create({
            nodeSlug: lessons.find((node) => node.slug === slug)?.slug,
            body,
            isPrivate,
          });
          if (outcome === null) onClose();
          return outcome;
        }}
      />
    </div>
  );
}

function CopyNotes({
  notes,
  tree,
}: {
  readonly tree: LearnTreeSnapshot;
  readonly notes: ReadonlyArray<LearnNoteRecord>;
}) {
  const gt = useGT();
  const [choosing, setChoosing] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "notes",
      unavailableMessage: msg("Your browser does not let Heurel copy your notes."),
      failureMessage: msg("Failed to copy your notes."),
    },
  });
  const shared = notes.filter(({ isPrivate }) => !isPrivate);
  const count = notes.length - shared.length;
  const copy = (chosen: ReadonlyArray<LearnNoteRecord>) => {
    copyToClipboard(
      formatLearnNotebookMarkdown(tree, chosen, {
        courseNotes: gt`Course notes`,
        otherLessons: gt`Other lessons`,
        changed: gt`Text changed`,
        question: gt`Question:`,
      }),
      undefined,
    );
    setChoosing(false);
  };
  if (choosing && count > 0) {
    return (
      <div role="group" aria-label={gt`Copy as Markdown`} className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(false)}>
          <T>Cancel</T>
        </Button>
        {shared.length > 0 ? (
          <Button type="button" size="sm" variant="outline" onClick={() => copy(shared)}>
            <T>Copy shared only</T>
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="outline" onClick={() => copy(notes)}>
          <EyeOffIcon aria-hidden="true" />
          {gt`Copy all shown (includes ${{ count }} private)`}
        </Button>
      </div>
    );
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      onClick={() => (count > 0 ? setChoosing(true) : copy(notes))}
    >
      {isCopied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
      {isCopied ? <T>Copied</T> : <T>Copy as Markdown</T>}
    </Button>
  );
}

function NotebookNote({
  choice,
  cwd,
  environmentId,
  lessonTitle,
  note,
  notebook,
  onArrive,
  onShow,
}: {
  readonly note: LearnNoteRecord;
  readonly notebook: LearnNotebookModel;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  /** Of a note that does not stand under its lesson. */
  readonly lessonTitle: string | undefined;
  readonly onShow: LearnNotebookViewProps["onShowNote"];
  /** Set when a link led to this note. */
  readonly onArrive: (() => void) | undefined;
  /** Set while the learner chooses notes. */
  readonly choice: {
    readonly isChosen: boolean;
    readonly onChange: (isChosen: boolean) => void;
  } | null;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // What took the place of the button that opened it, and gives the focus back to it.
  const [returnedFrom, setReturnedFrom] = useState<"edit" | "delete" | null>(null);
  if (choice !== null && confirmingDelete) setConfirmingDelete(false);
  const ref = useRef<HTMLElement>(null);
  const isTarget = onArrive !== undefined;
  const arrive = useEffectEvent(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "center" });
    onArrive?.();
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- scrolls the page to the note of a tutor's link once that note is on it
  useEffect(() => {
    if (isTarget) arrive();
  }, [isTarget]);
  const stopEditing = () => {
    if (choice === null) setReturnedFrom("edit");
    setEditing(false);
  };
  const remove = async () => {
    const page = ref.current?.closest<HTMLElement>("[data-testid=learn-notebook]");
    const all = [...(page?.querySelectorAll<HTMLElement>("[data-learn-notebook-note]") ?? [])];
    const index = all.findIndex((element) => element === ref.current);
    const outcome = await notebook.remove(note);
    if (outcome === null) (all[index + 1] ?? all[index - 1] ?? page)?.focus();
    return outcome;
  };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LearnNoteOutcome>(null);
  const run = async (action: () => Promise<LearnNoteOutcome>) => {
    setBusy(true);
    setProblem(null);
    const outcome = await action();
    setBusy(false);
    setProblem(outcome);
  };
  const lessonNote = note.kind === "journal" ? null : note;
  const passage = lessonNote?.anchor?.text;
  const canShow = lessonNote !== null && passage !== undefined && note.orphaned !== true;
  // The lesson itself can be gone, and then there is no text to choose.
  const canReattach =
    lessonNote !== null && passage !== undefined && note.orphaned === true && lessonTitle;
  const [firstTurn, ...followUps] = note.kind === "margin-qa" ? note.turns : [];
  const heading = (
    <>
      {passage === undefined ? null : (
        <blockquote
          dir="auto"
          className={cn(
            "line-clamp-3 border-s-2 border-primary/40 ps-2.5 text-muted-foreground",
            note.orphaned && "border-border line-through decoration-muted-foreground/50",
          )}
        >
          {markdownPlainText(passage)}
        </blockquote>
      )}
      <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
        {note.kind === "margin-qa" ? (
          <span className="font-medium">{firstTurn?.question}</span>
        ) : (
          note.body
        )}
      </p>
    </>
  );
  const answer = (text: string) => (
    <LearnMarkdown
      text={text}
      cwd={cwd}
      environmentId={environmentId ?? undefined}
      className="text-sm text-muted-foreground"
    />
  );

  if (choice !== null && !editing) {
    return (
      <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl bg-background p-3.5">
        <Checkbox className="mt-0.5" checked={choice.isChosen} onCheckedChange={choice.onChange} />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          {heading}
          {note.isPrivate ? (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <EyeOffIcon aria-hidden="true" className="size-3.5" />
              <T>Private to me</T>
            </span>
          ) : null}
        </span>
      </label>
    );
  }

  return (
    <article
      ref={ref}
      tabIndex={-1}
      data-learn-notebook-note={note.id}
      className="flex min-w-0 outline-none focus:bg-control-hover flex-col gap-1.5 rounded-xl bg-background p-3.5"
    >
      {editing && note.kind === "note" ? (
        <LearnNoteForm
          autoFocus
          label={gt`Your note`}
          placeholder={gt`Write a note`}
          defaultText={note.body}
          defaultPrivate={note.isPrivate}
          canChoosePrivacy={false}
          modelLabel={undefined}
          onCancel={stopEditing}
          onSave={async (body) => {
            const outcome = await notebook.update(note, body);
            if (outcome === null) stopEditing();
            return outcome;
          }}
        />
      ) : canShow ? (
        <SharedTooltipTrigger
          side="top"
          label={<T>Show in lesson</T>}
          render={
            <button
              type="button"
              className="-mx-2 flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg px-2 py-1 text-start outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => onShow(lessonNote, { reattach: false })}
            />
          }
        >
          {heading}
        </SharedTooltipTrigger>
      ) : (
        heading
      )}
      {firstTurn === undefined ? null : answer(firstTurn.answer)}
      {followUps.map((turn) => (
        <div key={turn.id} className="flex min-w-0 flex-col gap-1.5">
          <p dir="auto" className="font-medium wrap-anywhere">
            {turn.question}
          </p>
          {answer(turn.answer)}
        </div>
      ))}
      {problem ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem.likelySecret ? (
            <T>This looks like it holds a password or a key, so the card stays private.</T>
          ) : (
            problem.message
          )}
        </p>
      ) : null}
      {editing ? null : confirmingDelete ? (
        <div role="alert" className="flex flex-wrap items-center justify-end gap-1.5 text-xs">
          <span className="me-auto">
            <T>Delete this note?</T>
          </span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            autoFocus
            onClick={() => {
              setReturnedFrom("delete");
              setConfirmingDelete(false);
            }}
          >
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="destructive"
            disabled={busy}
            onClick={() => void run(remove)}
          >
            <T>Delete</T>
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <span className="me-auto">
            {note.kind === "margin-qa" ? (
              <T>Question</T>
            ) : note.kind === "note" ? (
              <T>Note</T>
            ) : (
              <T>Journal</T>
            )}
            {lessonTitle === undefined ? null : ` · ${lessonTitle}`}
          </span>
          {canReattach ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onShow(lessonNote, { reattach: true })}
            >
              <CrosshairIcon aria-hidden="true" />
              <T>Re-attach</T>
            </Button>
          ) : null}
          <LearnPrivacyToggle
            isPrivate={note.isPrivate}
            disabled={busy}
            onChange={(isPrivate) => void run(() => notebook.setPrivate(note, isPrivate))}
          />
          {note.kind === "note" ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Edit note`}
              autoFocus={returnedFrom === "edit"}
              onBlur={() => setReturnedFrom(null)}
              onClick={() => setEditing(true)}
            >
              <PencilIcon aria-hidden="true" />
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-destructive"
            aria-label={gt`Delete note`}
            autoFocus={returnedFrom === "delete"}
            onBlur={() => setReturnedFrom(null)}
            onClick={() => setConfirmingDelete(true)}
          >
            <Trash2Icon aria-hidden="true" />
          </Button>
        </div>
      )}
    </article>
  );
}
