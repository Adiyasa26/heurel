import type { LearnDraft, LearnLibraryCourse } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { use, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { LearnBook, LearnBookPile, LearnBookshelf, LearnNewBook } from "./LearnBookSpine";
import { LearnDraftFolder } from "./LearnDraftFolder";
import { LearnDrawer } from "./LearnDrawer";
import { LearnShelfDrag, SortableVolume, type ShelfItem } from "./LearnShelfDrag";
import {
  filterLibrary,
  isLearnDraftInProgress,
  isNewLearnCourse,
  learnDraftDisplayTitle,
  shelfKey,
  sortLearnShelf,
} from "./learnLibrary.logic";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { useLearnAgent } from "./useLearnAgent";
import { LearnLibraryContext, learnRequestError, type useLearnLibrary } from "./useLearnLibrary";
import { useLearnVolumeMenu } from "./useLearnVolumeMenu";

export function navigateLibraryBooks(event: KeyboardEvent<HTMLElement>) {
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
  const { key } = event;
  const backwards = key === "ArrowUp" || key === "ArrowLeft";
  if (search && (key === "ArrowLeft" || key === "ArrowRight") && (target as HTMLInputElement).value)
    return;
  if (!(backwards || key === "ArrowRight" || key === "ArrowDown" || (search && key === "Enter")))
    return;
  const books = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-slot="learn-book"]:enabled'),
  ).filter((book) => !book.closest("details:not([open]), [inert]"));
  const index = books.findIndex((book) => book === target);
  const next = search ? (backwards ? books.at(-1) : books[0]) : books[index + (backwards ? -1 : 1)];
  if (!next) return;
  event.preventDefault();
  if (key === "Enter") next.click();
  else next.focus();
}

interface CollectionProps {
  query: string;
  onOpen?: () => void;
  sidebar?: { activeWorkspaceRoot: string | null; activeDraftId: string | null };
}

export function LearnLibraryCollection(props: CollectionProps) {
  const studio = use(LearnLibraryContext);
  return studio ? <Collection {...props} studio={studio} /> : null;
}

function Collection({
  query,
  onOpen,
  sidebar,
  studio,
}: CollectionProps & { studio: ReturnType<typeof useLearnLibrary> }) {
  const gt = useGT();
  const agentFor = useLearnAgent(studio.environmentId);
  const active = (item: LearnDraft | LearnLibraryCourse) =>
    "id" in item
      ? item.id === sidebar?.activeDraftId
      : !!sidebar && isSameLearnWorkspaceRoot(item.workspaceRoot, sidebar.activeWorkspaceRoot);
  const { controls, feedback, setError } = useLearnVolumeMenu(studio, !!sidebar, (item) => {
    if (active(item)) void studio.home();
  });
  const searching = !!query.trim();
  const pins = new Set(studio.shelf?.pinned);
  const draftTitle = (draft: LearnDraft) => learnDraftDisplayTitle(draft, gt`Course draft`);
  const drafts = filterLibrary(studio.drafts, query, draftTitle);
  const courses = filterLibrary(
    sortLearnShelf([...studio.groups.active, ...studio.groups.completed], studio.shelf),
    query,
  );
  const archived = filterLibrary(studio.groups.archived, query);
  const archivedDrafts = filterLibrary(studio.archivedDrafts, query, draftTitle);
  const missing = (course: LearnLibraryCourse) =>
    course.issue === "missing_folder" || course.issue === "unreadable";
  const courseNote = (course: LearnLibraryCourse) => {
    if (course.issue === "missing_folder")
      return gt`Course folder missing. Reconnect the folder to continue.`;
    if (course.issue === "unreadable") return gt`This course could not be read.`;
    switch (course.resultsIssue) {
      case "other-results":
      case "results-missing":
        return gt`Open to choose your results`;
      case "newer-app":
        return gt`Update Heurel to see your results`;
      case "update-failed":
        return gt`Your results could not be updated`;
    }
    return course.nextNodeTitle ? gt`Next up · ${{ lesson: course.nextNodeTitle }}` : course.goal;
  };

  const volume = (item: LearnDraft | LearnLibraryCourse): ShelfItem => {
    const seed = shelfKey(item);
    const title = "id" in item ? draftTitle(item) : item.title;
    const pinned = pins.has(seed);
    const size = sidebar ? "compact" : "shelf";
    const onClick = () => {
      onOpen?.();
      if ("id" in item) void studio.plan(item);
      else void studio.openCourse(item);
    };
    return {
      id: "id" in item ? item.id : item.workspaceRoot,
      seed,
      title,
      pinned,
      ...controls(item, title, pinned),
      book:
        "id" in item ? (
          <LearnDraftFolder
            environmentId={studio.environmentId}
            draft={item}
            active={active(item)}
            orientation={size}
            agent={agentFor(item.modelSelection)}
            onClick={onClick}
          />
        ) : (
          <LearnBook
            seed={seed}
            title={title}
            subtitle={courseNote(item)}
            mastered={item.progress.mastered}
            total={item.progress.total}
            showProgress={!item.resultsIssue}
            disabled={missing(item)}
            copy={item.issue === "duplicate"}
            fresh={isNewLearnCourse(item)}
            active={active(item)}
            size={size}
            onClick={onClick}
          />
        ),
    };
  };
  const section = (
    name: string,
    label: string,
    rows: readonly (LearnDraft | LearnLibraryCourse)[],
    archive = false,
    stored: readonly (LearnDraft | LearnLibraryCourse)[] = [],
  ): ReactNode => {
    // From above, a drawer with nothing in it is shut under the one before it and out of sight.
    if (!rows.length && !(sidebar && (searching ? stored.length : name === "courses"))) return null;
    const items = rows.map(volume);
    const contents = items.length ? (
      <LearnShelfDrag
        items={items}
        disabled={searching || !studio.permissions.canUpdateShelf || !!studio.arranging}
        onArrange={(keys) => {
          setError(null);
          void studio.arrange(keys).then((code) => {
            if (code) setError(learnRequestError(gt, { code }));
          });
        }}
      >
        {sidebar ? (
          <LearnBookPile className="py-1 ps-2 pe-6">
            {items.map((item) => (
              <SortableVolume compact item={item} key={item.id} />
            ))}
          </LearnBookPile>
        ) : (
          <LearnBookshelf
            items={items}
            {...(rows[0] && "id" in rows[0] ? { itemWidth: 174, gap: 15 } : {})}
          />
        )}
      </LearnShelfDrag>
    ) : (
      studio.library &&
      !searching && (
        <LearnBookPile className="py-1 ps-2 pe-6">
          <LearnNewBook
            label={gt`New course`}
            disabled={!studio.permissions.canEnsureDraft}
            onClick={() => {
              onOpen?.();
              void studio.plan();
            }}
          />
        </LearnBookPile>
      )
    );
    if (archive)
      return (
        <details open={searching || undefined}>
          <summary
            className={
              sidebar
                ? "cursor-pointer px-2 py-1 text-xs text-muted-foreground"
                : "mb-3 cursor-pointer font-medium"
            }
          >
            {label}
          </summary>
          {contents}
        </details>
      );
    if (sidebar)
      return (
        <LearnDrawer
          name={name}
          level={["drafts", "press", "courses"].indexOf(name)}
          label={label}
          count={rows.length + stored.length}
          searching={searching}
          activeId={items[rows.findIndex(active)]?.id}
        >
          {contents}
          {stored.length > 0 &&
            section(
              "archive",
              name === "courses" ? gt`Archived courses` : gt`Archived drafts`,
              stored,
              true,
            )}
        </LearnDrawer>
      );
    return (
      <section className="grid min-w-0 grid-cols-1 gap-2">
        <h2 className="font-serif text-2xl font-medium tracking-tight">{label}</h2>
        {contents}
      </section>
    );
  };
  return (
    <>
      {feedback}
      {!drafts.length &&
        !courses.length &&
        !archived.length &&
        !archivedDrafts.length &&
        searching && (
          <p role="status" className={cn("text-sm text-muted-foreground", sidebar && "px-4 pb-2")}>
            <T>Nothing in your library matches that search.</T>
          </p>
        )}
      {section(
        "drafts",
        gt`Drafts`,
        drafts.filter((d) => !isLearnDraftInProgress(d)),
        false,
        archivedDrafts,
      )}
      {section("press", gt`In progress`, drafts.filter(isLearnDraftInProgress))}
      {section("courses", gt`Courses`, courses, false, archived)}
      {!sidebar && section("archive", gt`Archived courses`, archived, true)}
      {!sidebar && section("archive-drafts", gt`Archived drafts`, archivedDrafts, true)}
    </>
  );
}
