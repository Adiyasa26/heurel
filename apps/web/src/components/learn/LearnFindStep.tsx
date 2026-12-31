import { part, plural, T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CornerDownLeftIcon,
  type LucideIcon,
  SearchIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";

import { Kbd } from "~/components/ui/kbd";
import { cn } from "~/lib/utils";

export interface LearnFindStepEntry {
  /** The lesson's key on the map. */
  readonly key: string;
  readonly title: string;
  readonly course: string;
  readonly chapter: string | undefined;
  readonly status: string | null;
  readonly Icon: LucideIcon;
}

/** Every word has to be somewhere in the entry; a lesson with all of them in its name comes first. */
function matchLearnSteps(
  steps: ReadonlyArray<LearnFindStepEntry>,
  query: string,
): ReadonlyArray<LearnFindStepEntry> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  };
  const byTitle: LearnFindStepEntry[] = [];
  const others: LearnFindStepEntry[] = [];
  for (const step of steps) {
    if (has(step.title)) byTitle.push(step);
    else if (has([step.title, step.course, step.chapter, step.status].join(" "))) others.push(step);
  }
  return [...byTitle, ...others];
}

/** Finds a step in every course on the map. */
export function LearnFindStep({
  steps,
  onPick,
  onClose,
}: {
  readonly steps: ReadonlyArray<LearnFindStepEntry>;
  readonly onPick: (key: string) => void;
  /** `restoreFocus` when the learner closed it, rather than went elsewhere. */
  readonly onClose: (restoreFocus: boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = matchLearnSteps(steps, query);
  const move = (by: number) => {
    if (matches.length === 0) return;
    const next = (active + by + matches.length) % matches.length;
    setActive(next);
    listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  return (
    <search
      data-skill-tree-control
      data-testid="learn-find-step"
      className="dropdown-glass absolute top-3 left-3 z-20 flex max-h-[calc(100%-1.5rem)] w-120 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl"
      onBlur={(event) => {
        const next = event.relatedTarget;
        // Another window taking the focus leaves the search as it is.
        if (event.currentTarget.contains(next)) return;
        if (next === null && !event.currentTarget.ownerDocument.hasFocus()) return;
        onClose(false);
      }}
    >
      <div className="flex items-center gap-2.5 border-b border-border/65 px-3.5 py-2.5">
        <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={(element) => element?.focus({ preventScroll: true })}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-steps`}
          aria-activedescendant={matches.length > 0 ? `${id}-${active}` : undefined}
          aria-label={gt`Find a step`}
          placeholder={gt`Find a step`}
          autoComplete="off"
          spellCheck={false}
          data-testid="learn-skill-tree-find"
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            event.stopPropagation();
            const picked = matches[active];
            switch (event.key) {
              case "ArrowDown":
              case "ArrowUp":
                event.preventDefault();
                move(event.key === "ArrowDown" ? 1 : -1);
                return;
              case "Enter":
                event.preventDefault();
                if (picked) onPick(picked.key);
                return;
              case "Escape":
                event.preventDefault();
                onClose(true);
            }
          }}
        />
        <button
          type="button"
          aria-label={gt`Close search`}
          className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => onClose(true)}
        >
          <Kbd>Esc</Kbd>
        </button>
      </div>
      <div
        ref={listRef}
        id={`${id}-steps`}
        role="listbox"
        aria-label={gt`Course steps`}
        className="min-h-0 overflow-y-auto overscroll-contain p-1.5 empty:hidden"
      >
        {matches.map(({ key, title, course, chapter, status, Icon }, index) => (
          <div
            key={key}
            id={`${id}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-xs aria-selected:bg-control-selected"
            onPointerMove={() => {
              if (index !== active) setActive(index);
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(key)}
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block wrap-anywhere text-foreground">
                {title}
              </span>
              <span dir="auto" className="block truncate text-2xs text-muted-foreground">
                {chapter ? `${course} · ${chapter}` : course}
              </span>
            </span>
            {status ? <span className="shrink-0 text-muted-foreground">{status}</span> : null}
          </div>
        ))}
      </div>
      {matches.length === 0 ? (
        <p className="px-3.5 py-4 text-xs text-muted-foreground">
          <T>No steps found. Try a lesson or course name.</T>
        </p>
      ) : null}
      <div
        className={cn(
          "flex items-center gap-3 border-t border-border/65 px-3.5 py-2 text-xs text-muted-foreground",
          "[&_svg]:size-3",
        )}
      >
        <span role="status" className="me-auto tabular-nums">
          {gt`${plural(
            { count: matches.length },
            {
              one: part`${{ count: matches.length }} step found`,
              other: part`${{ count: matches.length }} steps found`,
            },
          )}`}
        </span>
        <span className="flex items-center gap-1">
          <ArrowUpIcon aria-hidden="true" />
          <ArrowDownIcon aria-hidden="true" />
          <T context="keyboard hint: arrow keys move through search results">Move</T>
        </span>
        <span className="flex items-center gap-1">
          <CornerDownLeftIcon aria-hidden="true" />
          <T context="keyboard hint: Enter chooses the search result">Select</T>
        </span>
      </div>
    </search>
  );
}
