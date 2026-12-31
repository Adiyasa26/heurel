import type { LearnDraftLinkedCourse } from "@heurel/contracts/learn";
import { part, plural, T, useGT } from "gt-react";
import type { ReactNode } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { LearnBookStanding, learnBookCloth, LearnShelfPlank } from "./LearnBookSpine";
import { LearnPaperStack, type LearnPaperStackProps } from "./LearnPaperStack";

const MAX_BOOKS = 3;
const BOOKS_BEFORE_REST = 2;
/** A round dot at each step around three sides of the outline, from one foot to the other. */
const OUTLINE = "M2 166V8a6 6 0 0 1 6-6H40a6 6 0 0 1 6 6V166";

interface Source {
  readonly seed: string;
  readonly title: string;
}

const sourcesOf = (courses: readonly LearnDraftLinkedCourse[]): readonly Source[] =>
  courses.map(({ course, title }) => ({
    seed: course.courseUid ?? course.courseId,
    title: title ?? course.courseId,
  }));

function Arrow() {
  return (
    <svg viewBox="0 0 80 34" fill="none" aria-hidden="true">
      <path d="M3 9c17 17 42 21 68 10" />
      <path d="M59 14l13 4.500-7 12" />
    </svg>
  );
}

/** Names every source course, from the book or pile that stands for all of them. */
function SourceNames({
  sources,
  side,
  className,
  children,
}: {
  sources: readonly Source[];
  side: "right" | "top";
  className: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const count = sources.length;
  return (
    <Popover>
      <PopoverTrigger
        render={<button type="button" className={className} />}
        aria-label={gt`Show all source courses (${{ count }})`}
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup
        aria-label={gt`Source courses`}
        side={side}
        align={side === "top" ? "start" : "end"}
        sideOffset={side === "top" ? 14 : 8}
        width="sm"
        padding="compact"
      >
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            {gt`${plural(
              { count },
              {
                one: part`Drawing from ${{ count }} course`,
                other: part`Drawing from ${{ count }} courses`,
              },
            )}`}
          </p>
          <ul className="grid gap-2 text-sm">
            {sources.map(({ seed, title }) => (
              <li key={seed} className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-4 w-1.5 shrink-0 rounded-xs"
                  style={{ backgroundColor: learnBookCloth(seed) }}
                />
                <span dir="auto" className="min-w-0 truncate">
                  {title}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function SourceBooks({ sources }: { sources: readonly Source[] }) {
  const many = sources.length > MAX_BOOKS;
  const books = many ? sources.slice(0, BOOKS_BEFORE_REST) : sources;
  return (
    <>
      <div className="learn-binding-sources">
        {books.map(({ seed, title }) => (
          <LearnBookStanding key={seed} seed={seed} title={title} />
        ))}
        {many ? (
          <SourceNames sources={sources} side="right" className="learn-binding-rest">
            <svg viewBox="0 0 48 168" width="48" height="168" fill="none" aria-hidden="true">
              <path d={OUTLINE} pathLength={48} />
              <text x="24" y="92" textAnchor="middle">
                +{sources.length - BOOKS_BEFORE_REST}
              </text>
            </svg>
          </SourceNames>
        ) : (
          <span className="sr-only">{sources.map(({ title }) => title).join(", ")}</span>
        )}
      </div>
      <SourceNames sources={sources} side="top" className="learn-binding-pile">
        <b>{sources.length}</b>
        {sources.slice(0, MAX_BOOKS).map(({ seed }) => (
          <span key={seed} style={{ backgroundColor: learnBookCloth(seed) }} />
        ))}
      </SourceNames>
    </>
  );
}

/** A stack of course papers beside the book it turns into, and the courses it draws from. */
export function LearnBindingScene({
  seed,
  bookSeed,
  title,
  total,
  agent,
  status,
  courses = [],
}: {
  seed: string;
  bookSeed: string;
  title: string | null;
  total: number;
  agent: LearnPaperStackProps["agent"];
  status: "working" | "approval" | "question" | "failed" | "ready" | "paused" | "stopped";
  courses?: readonly LearnDraftLinkedCourse[];
}) {
  const gt = useGT();
  const name = title ?? gt`Your course`;
  const sources = sourcesOf(courses);
  const count = sources.length;
  return (
    <div
      className="learn-binding"
      data-status={status}
      data-sources={sources.length > 0 ? "" : undefined}
    >
      <div className="learn-binding-row">
        {sources.length > 0 && (
          <>
            <SourceBooks sources={sources} />
            <div className="learn-binding-sign" data-from="sources">
              <span>
                {gt`${plural(
                  { count },
                  {
                    one: part`drawing from ${{ count }} course`,
                    other: part`drawing from ${{ count }} courses`,
                  },
                )}`}
              </span>
              <Arrow />
            </div>
          </>
        )}
        <div className="learn-binding-papers" aria-hidden="true">
          <LearnPaperStack
            seed={seed}
            title={title}
            status={status === "ready" ? null : status === "stopped" ? "draft" : status}
            agent={agent}
            size="desk"
          />
        </div>
        <div className="learn-binding-sign" aria-hidden="true">
          <span>
            {status === "ready" ? (
              <T>all bound!</T>
            ) : status === "failed" ? (
              <T>still loose pages</T>
            ) : (
              <T>these pages become this book</T>
            )}
          </span>
          <Arrow />
        </div>
        <div className="learn-binding-book">
          <LearnBookStanding seed={bookSeed} title={name} total={total} />
        </div>
      </div>
      <LearnShelfPlank />
    </div>
  );
}
