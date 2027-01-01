import { T, useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "../ui/button";
import { LearnShelfDrag, SortableVolume, useVolumeDrag, type ShelfItem } from "./LearnShelfDrag";
import { statusOf } from "./LearnHomeIsland";
import {
  filterLibrary,
  learnDraftDisplayTitle,
  shelfKey,
  sortLearnShelf,
} from "./learnLibrary.logic";
import {
  paintLearnIslandOnce,
  readLearnIslandPicture,
  learnIslandPictureKey,
} from "./learnIslandPictures";
import { learnCourseSketch } from "./learnIslandPaint";
import type { LearnIslandJob } from "./learnIslandPicture";
import type { LearnPanelProps } from "./LearnPanel";
import { learnRequestError } from "./useLearnLibrary";
import type { LearnVolume } from "./useLearnShelves";
import { useLearnVolumeMenu } from "./useLearnVolumeMenu";

function Row({
  title,
  status,
  picture,
  open,
  disabled,
}: {
  readonly title: string;
  readonly status: string;
  readonly picture: LearnIslandJob | undefined;
  readonly open: () => void;
  readonly disabled: boolean;
}) {
  const drag = useVolumeDrag();
  return (
    <button
      type="button"
      {...drag}
      data-result=""
      disabled={disabled}
      onClick={open}
      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.75 text-start disabled:cursor-default"
    >
      <img
        alt=""
        draggable={false}
        className="-mx-[3px] size-[38px] shrink-0 object-contain"
        ref={(image) => {
          if (!image || !picture) return;
          let active = true;
          const observer = new IntersectionObserver(
            (entries) => {
              if (!entries.some((e) => e.intersectionRatio > 0)) return;
              observer.disconnect();
              const preview = readLearnIslandPicture(learnIslandPictureKey(picture));
              if (preview) image.src = preview;
              void paintLearnIslandOnce({ ...picture, size: 40, density: 2 }).then((url) => {
                if (active && url) image.src = url;
              });
            },
            { threshold: 0.01 },
          );
          // A content-visibility row intersects a frame before its image has layout.
          observer.observe(image.closest(".learn-course-row") ?? image);
          return () => {
            active = false;
            observer.disconnect();
          };
        }}
      />
      <span className="min-w-0">
        <b dir="auto" className="block truncate text-sm leading-snug font-semibold">
          {title}
        </b>
        <small dir="auto" className="block text-xs leading-normal text-muted-foreground">
          {status}
        </small>
      </span>
    </button>
  );
}

export function LearnCourseRows({
  home,
  studio,
  query,
  archived,
  draftId,
  onLink,
}: Pick<LearnPanelProps, "home" | "studio" | "draftId"> & {
  readonly onLink?: () => void;
  readonly query: string;
  readonly archived: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [missing, setMissing] = useState<string | null>(null);
  const { controls, feedback, setError } = useLearnVolumeMenu(
    studio,
    (item) => {
      if ("id" in item && item.id === draftId) void studio.home();
    },
    onLink,
  );
  const { permissions: p, groups, shelf } = studio;
  const pins = new Set(shelf?.pinned);
  const found = new Map(
    home.entries.map((entry, i) => [entry.island.key, { entry, picture: home.items[i]?.picture }]),
  );
  const titleOfDraft = (draft: (typeof studio.drafts)[number]) =>
    learnDraftDisplayTitle(draft, gt`Course draft`);
  const drafts = filterLibrary(studio.drafts, query, titleOfDraft);
  const courses = filterLibrary(
    sortLearnShelf([...groups.active, ...groups.completed], shelf),
    query,
  );
  const volume = (item: LearnVolume): ShelfItem => {
    const seed = shelfKey(item);
    const draft = "id" in item;
    const title = draft ? titleOfDraft(item) : item.title;
    const id = draft ? item.id : item.workspaceRoot;
    const copy = !draft && item.issue === "duplicate";
    const pinned = !copy && pins.has(seed);
    const { options, menu, restore, locked, chooseResults } = controls(item, title, pinned, true);
    const old = draft ? !!item.archivedAt : item.status === "archived";
    const match = found.get(seed);
    const land = old && !draft ? home.land?.courses.find((c) => c.courseUid === seed) : undefined;
    const base = home.items.at(-1)?.picture;
    const picture =
      old && base && land?.island
        ? { ...base, sketch: learnCourseSketch(land) }
        : (match?.picture ?? base);
    const status = copy ? gt`Copy` : old ? gt`Archived` : match ? statusOf(match.entry, gt) : "";
    const canRestore =
      (draft ? p.canSetDraftArchived : p.canSetCourseArchived) &&
      (!copy || p.canSeparateDuplicateCourse);
    const open = () => {
      if (draft) void studio.plan(item);
      else if (item.issue === "missing_folder") {
        setMissing(id);
        studio.refresh();
      } else void studio.openCourse(item);
    };
    const issue = !draft && item.resultsIssue;
    return {
      id,
      seed,
      title,
      pinned,
      menu,
      options,
      book: (
        <>
          <Row
            title={title}
            status={status}
            picture={picture}
            open={open}
            disabled={old || (!draft && item.issue === "unreadable")}
          />
          {old && canRestore && (
            <Button
              size="xs-multiline"
              variant="outline"
              disabled={locked}
              onClick={() => void restore()}
            >
              {copy ? gt`Separate and restore` : gt`Restore`}
            </Button>
          )}
          {!old && !draft && item.issue === "missing_folder" && (
            <>
              <Button size="xs" variant="outline" onClick={open}>
                <T>Reconnect</T>
              </Button>
              {missing === id && (
                <p
                  role="status"
                  className="order-last w-full py-1 text-xs wrap-anywhere select-text"
                >
                  <T>Restore this folder on the host computer, then try again.</T>{" "}
                  <bdi dir="ltr">{id}</bdi>
                </p>
              )}
            </>
          )}
          {!old && issue && (
            <div className="order-last w-full py-1 pl-10.75 text-xs wrap-anywhere">
              {issue === "newer-app" ? (
                <Button
                  size="xs-multiline"
                  onClick={() => void navigate({ to: "/settings/about" })}
                >
                  <T>Check for updates</T>
                </Button>
              ) : issue === "update-failed" ? (
                <Button size="xs" onClick={open}>
                  <T>Try again</T>
                </Button>
              ) : (
                p.canChooseResults && (
                  <Button size="xs" onClick={chooseResults}>
                    <T>Choose results</T>
                  </Button>
                )
              )}
            </div>
          )}
        </>
      ),
    };
  };
  const arrange = (keys: string[]) => {
    setError(null);
    void studio.arrange(keys).then((code) => {
      if (code) setError(learnRequestError(gt, { code }));
    });
  };
  const group = (items: ShelfItem[]) =>
    query ? (
      items.map((item) => (
        <div key={item.id} className="learn-course-row">
          {item.book}
          <div className="learn-row-options">{item.options}</div>
        </div>
      ))
    ) : items.length ? (
      <LearnShelfDrag
        items={items}
        disabled={!p.canUpdateShelf || !!studio.arranging}
        onArrange={arrange}
      >
        {items.map((item) => (
          <SortableVolume row key={item.id} item={item} />
        ))}
      </LearnShelfDrag>
    ) : null;
  return (
    <>
      {feedback}
      {!!(drafts.length + courses.length) && (
        <h3 className="learn-panel-label">
          <T>Courses</T>
        </h3>
      )}
      {group(drafts.map(volume))}
      {group(courses.map(volume))}
      {archived && (
        <section
          ref={(node) => {
            node?.scrollIntoView({ block: "nearest" });
          }}
        >
          <h3 className="learn-panel-label">
            <T>Archived</T>
          </h3>
          {[...studio.archivedDrafts, ...groups.archived].map(volume).map((item) => (
            <div className="learn-course-row" key={item.id}>
              {item.book}
              {item.options}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
