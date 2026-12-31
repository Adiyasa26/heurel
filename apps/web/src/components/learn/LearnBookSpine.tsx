import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState, type CSSProperties, type ComponentProps } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HeurelLogo } from "../HeurelLogo";
import { useVolumeDrag, SortableVolume, type ShelfItem } from "./LearnShelfDrag";
import { seedHash } from "./learnLibrary.logic";

const BOOK_CLOTHS = [
  { cloth: "#7E2D24", ink: "#FFF1D5" },
  { cloth: "#2B4C3B", ink: "#FAEED7" },
  { cloth: "#2B4366", ink: "#FFF3DD" },
  { cloth: "#7A4E2D", ink: "#FFF2DB" },
  { cloth: "#57385D", ink: "#FFF0DC" },
  { cloth: "#294E56", ink: "#FAEED7" },
  { cloth: "#473C2E", ink: "#FAEED7" },
  { cloth: "#455229", ink: "#FFF4DC" },
  { cloth: "#732837", ink: "#FFEFD6" },
  { cloth: "#C89646", ink: "#221910" },
] as const;

function learnBookLook(seed: string) {
  const hash = seedHash(seed);
  return {
    ...(BOOK_CLOTHS[hash % BOOK_CLOTHS.length] ?? BOOK_CLOTHS[0]),
    binding: (["hubbed", "cartouche", "tooled", "archival"] as const)[(hash >>> 10) % 4],
    width: 52 + ((hash >>> 4) % 19),
    height: 204 + ((hash >>> 13) % 33),
    length: 90 + ((hash >>> 20) % 10),
  };
}

/** The colour a book has on the shelf. */
export const learnBookCloth = (seed: string) => learnBookLook(seed).cloth;

type BookLook = Omit<ReturnType<typeof learnBookLook>, "cloth" | "ink"> & {
  cloth: string;
  ink: string;
};

function bookStyle(look: BookLook) {
  return {
    "--book-cloth": look.cloth,
    "--book-ink": look.ink,
    "--book-width": `${look.width}px`,
    "--book-height": `${look.height}px`,
    "--book-length": `${look.length}%`,
  } as CSSProperties;
}

function Colophon() {
  return (
    <HeurelLogo className="learn-colophon" markColor="currentColor" backgroundColor="transparent" />
  );
}

interface Volume {
  readonly seed: string;
  readonly title: string;
  readonly mastered: number;
  readonly total: number;
}

function Progress({
  mastered,
  total,
  active,
}: Pick<LearnBookProps, "mastered" | "total" | "active">) {
  return (
    <>
      {(active || (mastered > 0 && mastered < total)) && <span className="learn-bookmark" />}
      <span className="learn-book-progress">
        <span style={{ width: `${total ? Math.min(1, mastered / total) * 100 : 0}%` }} />
      </span>
    </>
  );
}

function coverTitleFontSizePx(title: string) {
  const longestWord = Math.max(
    1,
    ...title
      .trim()
      .split(/\s+/)
      .map((word) => word.length),
  );
  return Math.max(9.5, Math.min(13.5, Math.round((142 / longestWord) * 10) / 10));
}

export function LearnBookCover({ seed, title, mastered, total }: Volume) {
  const titleFontSize = coverTitleFontSizePx(title);
  return (
    <div
      aria-hidden="true"
      className="learn-book-cover w-28 shrink-0 sm:w-32"
      style={bookStyle(learnBookLook(seed))}
    >
      <span className="learn-cover-hinge" />
      <div className="learn-cover-frame">
        <Colophon />
        <span
          className="line-clamp-4 max-w-full font-serif leading-tight font-semibold text-balance wrap-break-word"
          style={{ fontSize: `${titleFontSize}px` }}
        >
          {title}
        </span>
        <span className="learn-book-diamond" />
      </div>
      <Progress mastered={mastered} total={total} />
    </div>
  );
}

export interface LearnBookStatusTag {
  readonly label: string;
  readonly tone: "paused" | "attention" | "unfinished";
}

interface LearnBookProps extends Volume {
  readonly subtitle?: string | null | undefined;
  readonly showProgress?: boolean;
  readonly size?: "shelf" | "compact";
  readonly active?: boolean;
  readonly copy?: boolean;
  /** Never opened: a tag takes the place of the progress count. */
  readonly fresh?: boolean;
  /** Chapter-writing tag (`Paused`, `Needs your OK`, `Not finished`), taking the place of `New`/count. */
  readonly statusTag?: LearnBookStatusTag | undefined;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}

export function LearnBook({
  seed,
  title,
  subtitle,
  showProgress = true,
  mastered,
  total,
  size = "shelf",
  active = false,
  copy,
  fresh = false,
  statusTag,
  disabled,
  onClick,
}: LearnBookProps) {
  const gt = useGT();
  const drag = useVolumeDrag();
  const newLabel = gt({ context: "tag on a course that was never opened" })`New`;
  const progress = gt`${{ done: mastered }} / ${{ total }} mastered`;
  const tagText = statusTag?.label ?? (fresh ? newLabel : null);
  const mastery = tagText ? `${tagText}. ${progress}` : progress;
  const look = learnBookLook(seed);
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={
        statusTag || subtitle ? (
          <>
            {title}
            {statusTag && (
              <>
                <br />
                {statusTag.label}
              </>
            )}
            {subtitle && (
              <>
                <br />
                {subtitle}
              </>
            )}
          </>
        ) : (
          title
        )
      }
      render={
        <button
          {...drag}
          type="button"
          data-slot="learn-book"
          data-orientation={size === "compact" ? "horizontal" : "upright"}
          data-binding={look.binding}
          aria-current={active ? "page" : undefined}
          aria-label={copy ? gt`${{ title }}, copy` : title}
          aria-description={
            showProgress
              ? subtitle
                ? `${subtitle}. ${mastery}`
                : mastery
              : (subtitle ?? undefined)
          }
          className="learn-book-spine"
          style={bookStyle(look)}
          disabled={disabled}
          onClick={onClick}
        />
      }
    >
      <SpineFace
        seed={seed}
        title={title}
        total={total}
        mastered={mastered}
        active={active}
        copy={copy}
        showProgress={showProgress}
        newLabel={fresh ? newLabel : undefined}
        statusTag={statusTag}
      />
    </SharedTooltipTrigger>
  );
}

/** The blank book in an empty courses drawer: the way to start the first course. */
export function LearnNewBook({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const look = { ...learnBookLook("new-course"), cloth: "#E8D6B0", ink: "#4A3015", length: 97 };
  return (
    <button
      type="button"
      data-slot="learn-book"
      data-orientation="horizontal"
      data-binding="tooled"
      className="learn-book-spine"
      style={bookStyle(look)}
      disabled={disabled}
      onClick={onClick}
    >
      <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="learn-book-title">{label}</span>
      <Colophon />
    </button>
  );
}

function SpineFace({
  seed,
  title,
  total,
  mastered,
  active = false,
  copy,
  newLabel,
  statusTag,
  showProgress = true,
}: Volume & {
  active?: boolean;
  copy?: boolean | undefined;
  newLabel?: string | undefined;
  statusTag?: LearnBookStatusTag | undefined;
  showProgress?: boolean;
}) {
  const look = learnBookLook(seed);
  return (
    <>
      {look.binding === "tooled" && <span className="learn-book-diamond" />}
      <span dir="auto" className="learn-book-title">
        {title}
      </span>
      {copy && (
        <span className="learn-book-tag">
          <T>Copy</T>
        </span>
      )}
      <Colophon />
      {showProgress && (
        <>
          {statusTag ? (
            <span className="learn-book-tag" data-writing-status={statusTag.tone}>
              {statusTag.label}
            </span>
          ) : newLabel ? (
            <span className="learn-book-tag" data-new="">
              {newLabel}
            </span>
          ) : (
            <span className="learn-book-count">{`${mastered}/${total}`}</span>
          )}
          <Progress mastered={mastered} total={total} active={active} />
        </>
      )}
    </>
  );
}

/** Without `total` it is a book that already stands on the shelf, and says nothing of progress. */
export function LearnBookStanding({
  seed,
  title,
  total,
}: Pick<Volume, "seed" | "title"> & { readonly total?: number }) {
  const look = learnBookLook(seed);
  return (
    <span
      aria-hidden="true"
      className="learn-book-spine"
      data-orientation="upright"
      data-binding={look.binding}
      style={bookStyle(look)}
    >
      <SpineFace
        seed={seed}
        title={title}
        total={total ?? 0}
        mastered={0}
        showProgress={total !== undefined}
      />
    </span>
  );
}
function packShelves(items: readonly ShelfItem[], width: number, gap: number, itemWidth?: number) {
  const rows: { books: ShelfItem[]; used: number }[] = [];
  for (const item of items) {
    const spine = itemWidth ?? learnBookLook(item.seed).width;
    let row = rows.at(-1);
    if (!row || row.used + gap + spine > width) {
      row = { books: [], used: 0 };
      rows.push(row);
    }
    row.used += (row.books.length ? gap : 0) + spine;
    row.books.push(item);
  }
  return rows;
}

export function LearnBookshelf({
  items,
  gap = 3,
  itemWidth,
}: {
  items: readonly ShelfItem[];
  gap?: number;
  itemWidth?: number;
}) {
  const [width, setWidth] = useState(0);
  const measure = (element: HTMLDivElement) =>
    observeResize(element, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  return (
    <div
      data-testid="learn-library-shelves"
      className="relative flex min-w-0 flex-wrap items-end px-2"
      style={{ columnGap: gap }}
    >
      <div aria-hidden="true" ref={measure} className="absolute inset-x-2 top-0 h-0" />
      {width > 0 &&
        packShelves(items, width, gap, itemWidth).flatMap(({ books, used }) => [
          ...books.map((item) => <SortableVolume key={item.id} item={item} width={itemWidth} />),
          width - used >= gap + 30 && (
            <div key={`end-${books[0]?.id}`} aria-hidden="true" className="learn-bookend" />
          ),
          <div key={`plank-${books[0]?.id}`} className="w-full">
            <LearnShelfPlank className="-mx-2" />
          </div>,
        ])}
    </div>
  );
}

export function LearnBookPile({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="learn-book-pile"
      className={cn("flex flex-col items-center justify-end gap-px", className)}
      {...props}
    />
  );
}

export function LearnShelfPlank({
  size = "shelf",
  className,
  ...props
}: ComponentProps<"div"> & { readonly size?: "shelf" | "compact" }) {
  return (
    <div
      aria-hidden="true"
      data-slot="learn-shelf-plank"
      className={cn("learn-shelf-plank", size === "compact" ? "h-2.5" : "h-4", className)}
      {...props}
    />
  );
}
