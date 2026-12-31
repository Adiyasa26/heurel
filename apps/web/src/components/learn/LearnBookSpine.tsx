import { part, plural, T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { use, type CSSProperties, type ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HeurelLogo } from "../HeurelLogo";
import { useVolumeDrag } from "./LearnShelfDrag";
import { LearnShelfWatch } from "./learnShelfWatch";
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

/** Upright in the bookcase. One with a paper tag is wide enough for its words. */
export const learnCaseBookWidth = (seed: string, tagged: boolean) =>
  tagged ? 54 : 46 + ((seedHash(seed) >>> 4) % 9);
export const LEARN_CASE_COVER_WIDTH = 162;

function caseBookStyle(seed: string, tagged: boolean) {
  const { cloth, ink } = learnBookLook(seed);
  return {
    "--book-cloth": cloth,
    "--book-ink": ink,
    "--book-width": `${learnCaseBookWidth(seed, tagged)}px`,
    "--book-height": `${239 + ((seedHash(seed) >>> 13) % 27)}px`,
    // Dark titles on light cloth are pressed the other way.
    ...(ink === "#221910" ? { "--book-press": "#ffe9b555", "--book-mark": "#4a3014" } : {}),
  } as CSSProperties;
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

/** Sized so that the longest word of the title fits the cover. */
function coverTitleFontSizePx(title: string) {
  const longestWord = Math.max(1, ...title.split(/\s+/).map((word) => word.length));
  return Math.max(13, Math.min(22, Math.round(230 / longestWord)));
}

export interface LearnBookStatusTag {
  readonly label: string;
  readonly tone: "paused" | "attention" | "unfinished";
}

/** The current course shows its cover: what a press does, and the lesson it opens. */
export interface LearnBookCoverAction {
  readonly action: "resume" | "start";
  readonly lesson: string | undefined;
}

interface LearnBookProps extends Volume {
  readonly subtitle?: string | null | undefined;
  readonly showProgress?: boolean;
  /** Upright in the bookcase, or lying in the sidebar's drawers. */
  readonly size: "case" | "compact";
  readonly cover?: LearnBookCoverAction | undefined;
  /** The place on the shelf was measured for a paper tag. */
  readonly tagged?: boolean;
  readonly active?: boolean;
  readonly copy?: boolean | undefined;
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
  size,
  cover,
  tagged = false,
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
  const upright = size === "case";
  return (
    <SharedTooltipTrigger
      side="bottom"
      sideOffset={upright ? 18 : 4}
      className={upright ? "data-[side=top]:-translate-y-6" : undefined}
      disabled={upright ? false : undefined}
      label={
        upright ? (
          <span className="grid max-w-60 gap-1 py-0.5 text-start">
            <span dir="auto" className="font-serif text-base/tight text-balance wrap-anywhere">
              {title}
            </span>
            {showProgress && mastered > 0 && (
              <span className="learn-case-meter">
                <span style={{ width: `${Math.min(1, mastered / total) * 100}%` }} />
              </span>
            )}
            {showProgress && <span>{mastery}</span>}
            {subtitle && <span dir="auto">{subtitle}</span>}
          </span>
        ) : statusTag || subtitle ? (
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
          data-orientation={upright ? "upright" : "horizontal"}
          data-binding={look.binding}
          data-face={cover ? "cover" : undefined}
          aria-current={active ? "page" : undefined}
          aria-label={cover ? coverLabel(gt, title, cover) : copy ? gt`${{ title }}, copy` : title}
          aria-description={
            showProgress
              ? subtitle
                ? `${subtitle}. ${mastery}`
                : mastery
              : (subtitle ?? undefined)
          }
          className={upright ? "learn-case-book" : "learn-book-spine"}
          style={upright ? caseBookStyle(seed, tagged) : bookStyle(look)}
          disabled={disabled}
          onClick={onClick}
        />
      }
    >
      {upright ? (
        <CaseBookFace
          title={title}
          mastered={mastered}
          total={total}
          showProgress={showProgress}
          copy={copy}
          newLabel={fresh ? newLabel : undefined}
          statusTag={statusTag}
          cover={cover}
        />
      ) : (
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
      )}
    </SharedTooltipTrigger>
  );
}

function coverLabel(gt: ReturnType<typeof useGT>, course: string, cover: LearnBookCoverAction) {
  const { action, lesson } = cover;
  if (action === "start")
    return lesson
      ? gt`Start ${{ course }}: ${{ lesson }}`
      : gt({ context: "button that opens a course for the first time" })`Start ${{ course }}`;
  return lesson
    ? gt`Resume ${{ course }}: ${{ lesson }}`
    : gt({ context: "button that opens a course where the learner left it" })`Resume ${{ course }}`;
}

/** Reports whether what it lies on is in view. It takes the whole size of its book or folder. */
export function LearnShelfMark({ kind }: { readonly kind: "current" | "waiting" }) {
  const watch = use(LearnShelfWatch);
  return (
    watch && (
      <span
        ref={watch}
        aria-hidden="true"
        data-learn-mark={kind}
        className="pointer-events-none absolute inset-0"
      />
    )
  );
}

function CaseBookFace({
  title,
  mastered,
  total,
  showProgress,
  copy,
  newLabel,
  statusTag,
  cover,
}: Pick<
  LearnBookProps,
  "title" | "mastered" | "total" | "showProgress" | "copy" | "statusTag" | "cover"
> & {
  readonly newLabel: string | undefined;
}) {
  const gt = useGT();
  const tag = !showProgress ? null : statusTag ? (
    <span className="learn-case-tag" data-writing-status={statusTag.tone}>
      {statusTag.label}
    </span>
  ) : newLabel ? (
    <span className="learn-case-tag" data-new="">
      {newLabel}
    </span>
  ) : null;
  const waiting = statusTag?.tone === "attention" && <LearnShelfMark kind="waiting" />;
  if (cover)
    return (
      <>
        <LearnShelfMark kind="current" />
        {waiting}
        <span className="learn-case-flag">
          {cover.action === "start" ? (
            <T context="flag on the course to open first">Start</T>
          ) : (
            <T context="flag on the course the learner had open last">Resume</T>
          )}
        </span>
        <span
          dir="auto"
          className="learn-case-title"
          style={{ fontSize: `${coverTitleFontSizePx(title)}px` }}
        >
          {title}
        </span>
        {tag ??
          (showProgress && total > 0 && (
            <span className="text-xs tracking-wide tabular-nums">
              {mastered
                ? `${mastered} / ${total}`
                : gt`${plural(
                    { count: total },
                    {
                      one: part`${{ count: total }} module`,
                      other: part`${{ count: total }} modules`,
                    },
                  )}`}
            </span>
          ))}
        {cover.lesson && (
          <span dir="auto" className="learn-case-lesson">
            {cover.lesson}
          </span>
        )}
        <Colophon />
        <span className="learn-case-ribbon" />
      </>
    );
  const started = showProgress && !tag && mastered > 0;
  const finished = started && mastered >= total;
  return (
    <>
      {waiting}
      <span className="learn-case-cap" />
      <span dir="auto" className="learn-case-title">
        {title}
      </span>
      {copy && (
        <span className="learn-case-tag">
          <T>Copy</T>
        </span>
      )}
      <Colophon />
      {tag ??
        (started && (
          <span className="learn-case-foot">
            {finished ? (
              <T context="on the spine of a finished course">Done</T>
            ) : (
              `${mastered}/${total}`
            )}
          </span>
        ))}
      {started && !finished && (
        <span className="learn-case-progress">
          <span style={{ width: `${(mastered / total) * 100}%` }} />
        </span>
      )}
    </>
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
