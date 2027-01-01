import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  SearchIcon,
  PlayIcon,
  PlusIcon,
  ShieldQuestionIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { shortcutLabelForCommand } from "~/keybindings";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { HeurelLogo } from "../HeurelLogo";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useLearnStart } from "./LearnFirstCourse";
import { titleOf } from "./LearnHomeIsland";
import { LessonRow } from "./LearnLessonRow";
import { LearnList } from "./LearnHomeLists";
import { LearnCourseRows } from "./LearnCourseRows";
import type { LearnPanelState } from "./LearnShell";
import type { LearnHome } from "./useLearnHome";
import type { LearnHomeLists } from "./useLearnHomeLists";
import type { useLearnLibrary } from "./useLearnLibrary";

type Studio = ReturnType<typeof useLearnLibrary>;
export interface LearnPanelProps {
  readonly studio: Studio;
  readonly panel: LearnPanelState;
  readonly home: LearnHome;
  readonly lists: LearnHomeLists;
  readonly head?: ReactNode;
  readonly body?: ReactNode;
  readonly draftId?: string | undefined;
}
export function LearnPanel(props: LearnPanelProps) {
  const { studio, home, panel, lists } = props;
  const gt = useGT();
  const { open, toggle, input: inputRef, query, text, tab } = panel;
  const keys = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keys, "sidebar.toggle");
  const label = open ? gt`Close course panel` : gt`Show your courses`;
  const body = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const custom = props.head !== undefined && !(open && searching);
  const waiting = home.entries.some(
    (e) =>
      e.kind !== "free" &&
      (e.state === "approval" ||
        e.state === "question" ||
        e.state === "writing" ||
        e.state === "working" ||
        e.state === "new"),
  );
  const Arrow = open ? ChevronUpIcon : ChevronDownIcon;
  const words = query.trim();
  const library = open && !words && !tab;
  if (!open && searching) setSearching(false);
  const move = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      !words ||
      !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)
    )
      return;
    const target = event.target;
    if (
      !(target instanceof HTMLElement) ||
      (target !== inputRef.current && !target.matches("[data-result]"))
    )
      return;
    const results = Array.from(
      body.current?.querySelectorAll<HTMLElement>("[data-result]:not(:disabled)") ?? [],
    );
    if (!results.length) return;
    const index = results.indexOf(target);
    if (event.key === "Enter") {
      if (index >= 0) return;
      results[0]?.click();
    } else {
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      (index < 0 && next < 0 ? results.at(-1) : (results[next] ?? inputRef.current))?.focus();
    }
    event.preventDefault();
  };
  return (
    <div className="flex min-h-0 flex-col" onKeyDown={move}>
      <div className="learn-panel-head">
        <button
          type="button"
          className="grid h-8 w-7 shrink-0 cursor-pointer place-items-center"
          aria-label={gt`Heurel, all courses`}
          onClick={() => {
            if (open) toggle();
            void studio.home();
          }}
        >
          <HeurelLogo className="size-[24px] rounded-md" />
        </button>
        {custom ? (
          props.head
        ) : (
          <input
            ref={(node) => {
              inputRef.current = node;
              if (node && searching) node.focus();
            }}
            role="combobox"
            aria-label={gt`Search courses and lessons`}
            aria-expanded={open}
            aria-controls="learn-panel-body"
            aria-haspopup="dialog"
            placeholder={gt`Search`}
            autoComplete="off"
            spellCheck={false}
            maxLength={300}
            dir="auto"
            className="min-w-0 flex-1 bg-transparent px-2.25 text-sm outline-none placeholder:text-muted-foreground"
            value={text}
            onChange={(e) => panel.search(e.currentTarget.value)}
          />
        )}
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={
            custom
              ? gt`Search`
              : text
                ? gt`Clear search`
                : props.head
                  ? gt`Close search`
                  : gt`Search`
          }
          onClick={() => {
            if (custom) {
              setSearching(true);
              panel.show();
              return;
            }
            if (props.head && !text) {
              setSearching(false);
              return;
            }
            panel.search("");
            inputRef.current?.focus();
          }}
        >
          {text || (!custom && props.head) ? <XIcon /> : <SearchIcon />}
        </Button>
        <span className="relative">
          <SharedTooltipTrigger
            side="bottom"
            label={shortcut ? `${label} (${shortcut})` : label}
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={label}
                aria-expanded={open}
                aria-controls="learn-panel-body"
                onClick={toggle}
              />
            }
          >
            <Arrow />
          </SharedTooltipTrigger>
          {!open && waiting && (
            <span className="pointer-events-none absolute top-0 right-0 size-1.75 rounded-full bg-warning" />
          )}
        </span>
      </div>
      <div
        id="learn-panel-body"
        role="dialog"
        aria-label={gt`Course panel`}
        aria-hidden={!open}
        className="flex min-h-0 flex-col"
      >
        <div inert={!library} className="learn-panel-body">
          {custom ? (
            open && props.body
          ) : (
            <Library
              studio={studio}
              home={home}
              draftId={props.draftId}
              onLink={panel.linkLessons}
            />
          )}
        </div>
        {open && !library && (
          <div key={words ? "search" : tab} ref={body} className="learn-panel-body">
            {words ? (
              <SearchResults {...props} />
            ) : tab ? (
              <LearnList lists={lists} panel={panel} tab={tab} />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function Library(
  props: Pick<LearnPanelProps, "studio" | "home" | "draftId"> & { readonly onLink: () => void },
) {
  const { studio, home } = props;
  const gt = useGT();
  const [archived, setArchived] = useState(false);

  const count = studio.groups.archived.length + studio.archivedDrafts.length;

  const resume = home.entries.find((e) => e.kind === "course" && e.current);
  const current = resume?.kind === "course" ? resume.current : undefined;
  const action = current?.action === "start" ? gt`Start` : gt`Resume`;
  return (
    <>
      {current && (
        <button type="button" onClick={current.open} className="learn-panel-line min-h-[50px]!">
          <span className="-mx-0.5 grid size-[34px] shrink-0 place-items-center rounded-lg bg-(--home-flag) text-(--home-ink)">
            <PlayIcon className="size-4" />
          </span>
          <span className="min-w-0">
            <b className="block truncate font-semibold">
              {action} <bdi>{current.lesson}</bdi>
            </b>
            <small dir="auto" className="block truncate text-xs text-muted-foreground">
              {current.course.title}
            </small>
          </span>
        </button>
      )}
      {home.entries.map((e) => {
        if (e.kind === "free" || (e.state !== "approval" && e.state !== "question")) return null;
        return (
          <button
            type="button"
            key={e.island.key}
            className="learn-panel-line min-h-[50px]!"
            onClick={() => {
              if (e.kind === "draft") void studio.plan(e.island.draft);
              else if (e.island.course) void studio.openCourse(e.island.course);
            }}
          >
            <span className="-mx-0.5 grid size-[34px] shrink-0 place-items-center rounded-lg bg-warning/20 text-warning-foreground">
              <ShieldQuestionIcon className="size-4" />
            </span>
            <span className="min-w-0">
              <b className="block truncate font-semibold">
                {e.state === "approval" ? gt`Needs your OK` : gt`Your tutor asks`}
              </b>
              <small dir="auto" className="block truncate text-xs text-muted-foreground">
                {titleOf(e, gt)}
              </small>
            </span>
          </button>
        );
      })}
      <LearnCourseRows {...props} query="" archived={archived} />
      <div className="mt-2">
        <button
          type="button"
          className="learn-panel-line"
          disabled={!studio.permissions.canEnsureDraft}
          onClick={() => void studio.plan()}
        >
          <PlusIcon className="mx-[9px] size-3.5" />
          <T>New course</T>
        </button>
        {!!count && (
          <button
            type="button"
            aria-expanded={archived}
            className="learn-panel-line text-muted-foreground"
            onClick={() => setArchived(!archived)}
          >
            <ArchiveIcon className="mx-[9px] size-3.5" />
            <T>Archived courses</T> {count}
          </button>
        )}
      </div>
    </>
  );
}
function SearchResults(props: LearnPanelProps) {
  const { studio, home, panel, lists } = props;
  const gt = useGT();
  const words = panel.query.trim();
  const lessons = lists.findLessons(words);
  return (
    <>
      <LearnCourseRows
        studio={studio}
        home={home}
        draftId={props.draftId}
        query={words}
        archived={false}
        onLink={panel.linkLessons}
      />
      <h3 className="learn-panel-label">
        <T>Lessons</T>
      </h3>
      {lessons.map((row) => (
        <LessonRow
          key={row.course.courseUid + ":" + row.lesson.slug}
          withCourse
          row={row}
          onPick={() => lists.openLesson(row.course.courseUid, row.lesson.slug)}
        />
      ))}
      {!lessons.length && (
        <p role="status" className="px-2 py-1 text-muted-foreground">
          {lists.hasFailed ? (
            <Button size="sm" onClick={lists.retry}>
              <T>Try again</T>
            </Button>
          ) : home.land && !lists.isReady ? (
            gt`Loading lessons…`
          ) : (
            gt`No matching lessons.`
          )}
        </p>
      )}
      {studio.permissions.canEnsureDraft && (
        // A new draft for each press: the page of the last one can still show this panel.
        <MakeCourse key={props.draftId} studio={studio} words={words} />
      )}
    </>
  );
}

function MakeCourse({ studio, words }: { readonly studio: Studio; readonly words: string }) {
  const gt = useGT();
  const { start, enabled, starting, error } = useLearnStart(studio, words);
  return (
    <>
      <button
        type="button"
        data-result=""
        className="learn-panel-line mt-2"
        disabled={!enabled}
        onClick={() => void start()}
      >
        <PlusIcon className="mx-[9px] size-3.5 shrink-0" />
        <span className="truncate">
          {starting ? gt`Starting…` : gt`Make a course about “${{ words }}”`}
        </span>
      </button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
