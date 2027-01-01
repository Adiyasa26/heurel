import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import type { CSSProperties, ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HeurelLogo } from "../HeurelLogo";
import { useVolumeDrag } from "./LearnShelfDrag";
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
    length: 90 + ((hash >>> 20) % 10),
  };
}

type BookLook = Omit<ReturnType<typeof learnBookLook>, "cloth" | "ink"> & {
  cloth: string;
  ink: string;
};

function bookStyle(look: BookLook) {
  return {
    "--book-cloth": look.cloth,
    "--book-ink": look.ink,
    "--book-width": `${look.width}px`,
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

export interface LearnBookStatusTag {
  readonly label: string;
  readonly tone: "paused" | "attention" | "unfinished";
}

interface LearnBookProps extends Volume {
  readonly subtitle?: string | null | undefined;
  readonly showProgress?: boolean;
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
  const progress = gt`${{ done: mastered }} / ${{ total }} understood`;
  const tagText = statusTag?.label ?? (fresh ? newLabel : null);
  const mastery = tagText ? `${tagText}. ${progress}` : progress;
  const look = learnBookLook(seed);
  return (
    <SharedTooltipTrigger
      side="bottom"
      sideOffset={4}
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
          data-orientation="horizontal"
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

export function LearnBookPile({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="learn-book-pile"
      className={cn("flex flex-col items-center justify-end gap-px", className)}
      {...props}
    />
  );
}
