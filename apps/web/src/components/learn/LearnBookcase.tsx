import { T, useGT } from "gt-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { observeResize } from "~/lib/observeResize";
import { LEARN_CASE_COVER_WIDTH, learnCaseBookWidth } from "./LearnBookSpine";
import { LearnShelfDrag, SortableVolume, type ShelfItem } from "./LearnShelfDrag";
import { shelfKey, sortLearnShelf } from "./learnLibrary.logic";
import { LearnShelfWatch } from "./learnShelfWatch";
import type { useLearnLibrary } from "./useLearnLibrary";
import type { CurrentLearnCourse } from "./learnCurrentCourse";
import { type LearnVolume, useLearnShelves } from "./useLearnShelves";

const BOOK_GAP = 2;
const COVER_MARGIN = 5;
const BOOKEND_ROOM = 30;
const FOLDER_WIDTH = 156;
const ARCHIVED_FOLDER_WIDTH = 132;
/** Less room than this under the shelves is headroom for the last one; more is empty shelves. */
const SPARE_SHELF_MIN = 170;
const SPARE_SHELF = 270;

/** Moves between the search field, the books of a shelf, and the shelves above and below. */
export function navigateLearnBookcase(event: KeyboardEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const target = event.target as HTMLElement;
  const search = target.matches('input[type="search"]');
  if (!search && !target.matches('[data-slot="learn-book"]')) return;
  const page = event.currentTarget;
  const booksIn = (element: Element) =>
    Array.from(
      element.querySelectorAll<HTMLButtonElement>('[data-slot="learn-book"]:enabled'),
    ).filter((book) => !book.closest("[inert]"));
  const books = booksIn(page);
  let next: HTMLElement | null | undefined;
  if (search) {
    if (event.key === "Enter" && books[0]) {
      event.preventDefault();
      books[0].click();
      return;
    }
    if (event.key === "ArrowDown") next = books[0];
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const forward = (event.key === "ArrowRight") === (getComputedStyle(target).direction !== "rtl");
    next = books[books.findIndex((book) => book === target) + (forward ? 1 : -1)];
  } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    const rows = Array.from(page.querySelectorAll("[data-learn-row]")).filter(
      (row) => booksIn(row).length > 0,
    );
    const index = rows.findIndex((item) => item.contains(target));
    const row = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    const { left } = target.getBoundingClientRect();
    const distance = (book: Element) => Math.abs(book.getBoundingClientRect().left - left);
    next = row
      ? booksIn(row).reduce((near, book) => (distance(book) < distance(near) ? book : near))
      : event.key === "ArrowUp"
        ? page.querySelector<HTMLElement>('input[type="search"]')
        : undefined;
  }
  if (!next) return;
  event.preventDefault();
  next.focus();
}

interface Placed {
  readonly item: ShelfItem;
  readonly width: number;
}

function packShelves(books: readonly Placed[], width: number) {
  const rows: { books: Placed[]; used: number }[] = [];
  for (const book of books) {
    let row = rows.at(-1);
    if (!row || row.used + book.width > width) {
      row = { books: [], used: 0 };
      rows.push(row);
    }
    row.used += book.width + BOOK_GAP;
    row.books.push(book);
  }
  return rows;
}

/** A height that is only known once drawn, kept current when the window or the shelves change. */
function useMeasuredHeight() {
  const [height, setHeight] = useState(0);
  const measure = (element: HTMLDivElement) => {
    const stop = observeResize(element, ([entry]) => {
      if (entry) setHeight(entry.contentRect.height);
    });
    return () => {
      stop();
      setHeight(0);
    };
  };
  return [height, measure] as const;
}

function Plank({ children }: { readonly children?: ReactNode }) {
  return (
    <div aria-hidden="true" className="learn-case-plank" data-named={children ? "" : undefined}>
      {children}
    </div>
  );
}

function Shelf({
  label,
  headroom,
  grow,
  drafts = false,
  children,
}: {
  readonly label?: string | undefined;
  /** Given to the lowest shelf, which takes the room that is too small for an empty one. */
  readonly headroom?: ((element: HTMLDivElement) => () => void) | undefined;
  readonly grow?: boolean | undefined;
  readonly drafts?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="learn-case-shelf" data-grow={grow || undefined}>
      {headroom && <div ref={headroom} aria-hidden="true" className="min-h-0 flex-[1_1_0]" />}
      <div className="learn-case-row" data-learn-row="" data-drafts={drafts || undefined}>
        {children}
      </div>
      <Plank>{label && <span className="learn-case-plate">{label}</span>}</Plank>
    </div>
  );
}

/** Archived courses and drafts, on a shelf that keeps its height behind two doors. */
function Cupboard({
  items,
  query,
  standing,
  onStanding,
  dragging,
}: {
  readonly items: readonly Placed[];
  readonly query: string;
  /** Whether the doors stand open without a search. */
  readonly standing: boolean;
  readonly onStanding: (open: boolean) => void;
  readonly dragging: { disabled: boolean; onArrange: (keys: string[]) => void };
}) {
  const gt = useGT();
  const doors = useRef<HTMLButtonElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  // A search opens the doors to show what it found, without changing how they stood before it.
  const [closedFor, setClosedFor] = useState("");
  const open = query ? closedFor !== query : standing;
  const toggle = () => {
    // What had the focus goes away with the open doors.
    if (open && shelf.current?.contains(document.activeElement))
      doors.current?.focus({ preventScroll: true });
    if (query) setClosedFor(open ? query : "");
    else onStanding(!open);
  };
  const count = items.length;
  const plate = (
    <>
      <T>Archived</T> <small>{count}</small>
    </>
  );
  return (
    <div ref={shelf} className="learn-case-shelf">
      <div className="learn-cupboard" data-open={open || undefined}>
        <button
          ref={doors}
          type="button"
          className="learn-cupboard-doors"
          aria-expanded={open}
          aria-label={gt`Archived (${{ count }})`}
          onClick={toggle}
        >
          <span className="learn-cupboard-door">
            <span className="learn-case-plate">{plate}</span>
          </span>
          <span className="learn-cupboard-door" />
        </button>
        <div
          className="learn-cupboard-inside"
          inert={!open}
          onClick={(event) => {
            if (!(event.target as Element).closest(".learn-shelf-volume")) toggle();
          }}
        >
          <LearnShelfWatch value={null}>
            <LearnShelfDrag
              items={items.map(({ item }) => item)}
              {...dragging}
              disabled={dragging.disabled || !open}
            >
              <div className="learn-case-row" data-learn-row="">
                {items.map(({ item, width }) => (
                  <SortableVolume key={item.id} item={item} width={width || undefined} />
                ))}
              </div>
            </LearnShelfDrag>
          </LearnShelfWatch>
        </div>
      </div>
      <Plank>
        {open && (
          <button type="button" tabIndex={-1} className="learn-case-plate" onClick={toggle}>
            {plate}
          </button>
        )}
      </Plank>
    </div>
  );
}

/** Every course, draft and archived course in one bookcase that always fills the window. */
export function LearnBookcase({
  studio,
  query,
  current,
  unfold = false,
}: {
  readonly studio: ReturnType<typeof useLearnLibrary>;
  readonly query: string;
  readonly current: CurrentLearnCourse | null;
  /** Grows out of the dotted outline of the empty page, once. */
  readonly unfold?: boolean;
}) {
  const gt = useGT();
  const {
    drafts,
    courses,
    archivedCourses,
    archivedDrafts,
    volume,
    isCurrent,
    isTagged,
    feedback,
    dragging,
  } = useLearnShelves(studio, { query, size: "case", current });
  const searching = !!query.trim();
  const [isArchiveOpen, setIsArchiveOpen] = useState(false);
  const [width, setWidth] = useState(0);
  const measureWidth = (element: HTMLDivElement) =>
    observeResize(element, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  const [headroomHeight, headroom] = useMeasuredHeight();
  const [spareHeight, spare] = useMeasuredHeight();

  const books = courses.map((course) => ({
    item: volume(course),
    width: isCurrent(course)
      ? LEARN_CASE_COVER_WIDTH + COVER_MARGIN
      : learnCaseBookWidth(shelfKey(course), isTagged(course)),
  }));
  const rows = width > 0 ? packShelves(books, width) : [];
  const folders = drafts.map(volume);
  const archived = sortLearnShelf<LearnVolume>(
    [...archivedCourses, ...archivedDrafts],
    studio.shelf,
  ).map((item) => ({ item: volume(item), width: "id" in item ? ARCHIVED_FOLDER_WIDTH : 0 }));
  if (searching && !courses.length && !folders.length && !archived.length)
    return (
      <>
        {feedback}
        <p role="status" className="px-2 py-8 text-muted-foreground">
          <T>Nothing in your library matches that search.</T>
        </p>
      </>
    );

  // The two never have height together, so the room they report does not depend on which one it is.
  const room = headroomHeight + spareHeight;
  const hasShelf = rows.length > 0 || folders.length > 0;
  const isHeadroom = hasShelf && room < SPARE_SHELF_MIN;
  const spares = isHeadroom || room < 60 ? 0 : Math.max(1, Math.round(room / SPARE_SHELF));
  const lowest = { headroom, grow: isHeadroom };
  const spareShelves = (
    <div
      ref={spare}
      aria-hidden="true"
      className="learn-case-spare"
      data-grow={!isHeadroom || undefined}
    >
      {Array.from({ length: spares }, (_, index) => (
        <div key={index} className="learn-case-shelf" data-grow="">
          <div className="flex-1" />
          <Plank />
        </div>
      ))}
    </div>
  );
  return (
    <>
      {feedback}
      <div className="learn-case" data-unfold={unfold || undefined} data-testid="learn-bookcase">
        <div className="learn-case-inside">
          <div ref={measureWidth} aria-hidden="true" className="ms-[7px] h-0" />
          {books.length > 0 && (
            <section aria-label={gt`Courses`} className="contents">
              <LearnShelfDrag items={books.map(({ item }) => item)} {...dragging}>
                {rows.map((row, index) => {
                  const last = index === rows.length - 1;
                  return (
                    <Shelf key={row.books[0]?.item.id} {...(last && !folders.length ? lowest : {})}>
                      {row.books.map(({ item }) => (
                        <SortableVolume key={item.id} item={item} />
                      ))}
                      {last && width - row.used > BOOKEND_ROOM && (
                        <div aria-hidden="true" className="learn-case-bookend" />
                      )}
                    </Shelf>
                  );
                })}
              </LearnShelfDrag>
            </section>
          )}
          {folders.length > 0 && (
            <section aria-label={gt`Drafts`} className="contents">
              <LearnShelfDrag items={folders} {...dragging}>
                <Shelf drafts label={gt`Drafts`} {...lowest}>
                  {folders.map((item) => (
                    <SortableVolume key={item.id} item={item} width={FOLDER_WIDTH} />
                  ))}
                </Shelf>
              </LearnShelfDrag>
            </section>
          )}
          {!searching && spareShelves}
          {archived.length > 0 && (
            <Cupboard
              items={archived}
              query={query.trim()}
              standing={isArchiveOpen}
              onStanding={setIsArchiveOpen}
              dragging={dragging}
            />
          )}
          {searching && spareShelves}
        </div>
      </div>
    </>
  );
}
