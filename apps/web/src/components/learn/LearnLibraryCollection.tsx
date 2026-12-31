import { T, useGT } from "gt-react";
import { use, type ReactNode } from "react";
import { LearnBookPile, LearnNewBook } from "./LearnBookSpine";
import { LearnDrawer } from "./LearnDrawer";
import { LearnShelfDrag, SortableVolume } from "./LearnShelfDrag";
import { isLearnDraftInProgress } from "./learnLibrary.logic";
import { isSameLearnWorkspaceRoot } from "./learnPane.logic";
import { LearnLibraryContext, type useLearnLibrary } from "./useLearnLibrary";
import { type LearnVolume, useLearnShelves } from "./useLearnShelves";

interface CollectionProps {
  readonly query: string;
  readonly onOpen?: () => void;
  readonly activeWorkspaceRoot: string | null;
  readonly activeDraftId: string | null;
}

/** The sidebar's chest: drafts, courses in progress, and courses, each in a drawer. */
export function LearnLibraryCollection(props: CollectionProps) {
  const studio = use(LearnLibraryContext);
  return studio ? <Collection {...props} studio={studio} /> : null;
}

function Collection({
  query,
  onOpen,
  activeWorkspaceRoot,
  activeDraftId,
  studio,
}: CollectionProps & { studio: ReturnType<typeof useLearnLibrary> }) {
  const gt = useGT();
  const searching = !!query.trim();
  const active = (item: LearnVolume) =>
    "id" in item
      ? item.id === activeDraftId
      : isSameLearnWorkspaceRoot(item.workspaceRoot, activeWorkspaceRoot);
  const { drafts, courses, archivedCourses, archivedDrafts, volume, feedback, dragging } =
    useLearnShelves(studio, { query, size: "compact", isActive: active, onOpen });
  const pile = (rows: readonly LearnVolume[]) => {
    const items = rows.map(volume);
    return (
      <LearnShelfDrag items={items} {...dragging}>
        <LearnBookPile className="py-1 ps-2 pe-6">
          {items.map((item) => (
            <SortableVolume compact item={item} key={item.id} />
          ))}
        </LearnBookPile>
      </LearnShelfDrag>
    );
  };
  const drawer = (
    name: "drafts" | "press" | "courses",
    label: string,
    rows: readonly LearnVolume[],
    storedLabel = "",
    stored: readonly LearnVolume[] = [],
  ): ReactNode => {
    // From above, a drawer with nothing in it is shut under the one before it and out of sight.
    if (!rows.length && !(searching ? stored.length : name === "courses")) return null;
    const open = rows.find(active);
    return (
      <LearnDrawer
        name={name}
        level={["drafts", "press", "courses"].indexOf(name)}
        label={label}
        count={rows.length + stored.length}
        searching={searching}
        activeId={open && ("id" in open ? open.id : open.workspaceRoot)}
      >
        {rows.length > 0
          ? pile(rows)
          : studio.library &&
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
            )}
        {stored.length > 0 && (
          <details open={searching || undefined}>
            <summary className="cursor-pointer px-2 py-1 text-xs text-muted-foreground">
              {storedLabel}
            </summary>
            {pile(stored)}
          </details>
        )}
      </LearnDrawer>
    );
  };
  return (
    <>
      {feedback}
      {!drafts.length &&
        !courses.length &&
        !archivedCourses.length &&
        !archivedDrafts.length &&
        searching && (
          <p role="status" className="px-4 pb-2 text-sm text-muted-foreground">
            <T>Nothing in your library matches that search.</T>
          </p>
        )}
      {drawer(
        "drafts",
        gt`Drafts`,
        drafts.filter((d) => !isLearnDraftInProgress(d)),
        gt`Archived drafts`,
        archivedDrafts,
      )}
      {drawer("press", gt`In progress`, drafts.filter(isLearnDraftInProgress))}
      {drawer("courses", gt`Courses`, courses, gt`Archived courses`, archivedCourses)}
    </>
  );
}
