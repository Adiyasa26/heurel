import { T, useGT } from "gt-react";
import { LocateFixedIcon, MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { LearnCorner } from "./LearnCorner";
import { LearnPanel } from "./LearnPanel";
import { LearnShell, useLearnPanel } from "./LearnShell";
import { useLearnHomeLists } from "./useLearnHomeLists";
import { LearnHomeTabs, LearnMapLabels, type LearnMapList } from "./LearnHomeLists";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { LearnFirstCourse } from "./LearnFirstCourse";
import { LearnHomeFlag, LearnHomeIsland } from "./LearnHomeIsland";
import { createLearnHomeMap, type LearnHomeMap, type LearnHomeItem } from "./learnHomeMap";
import { paintLearnIslandOnce, warmLearnIslandPictures } from "./learnIslandPictures";
import { useLearnHome, type LearnHome, type LearnHomeEntry } from "./useLearnHome";
import type { useLearnLibrary } from "./useLearnLibrary";

type Studio = ReturnType<typeof useLearnLibrary>;

export function LearnHomeView({ studio }: { readonly studio: Studio }) {
  const home = useLearnHome(studio);
  return <Home studio={studio} home={home} />;
}

function Home({ studio, home }: { readonly studio: Studio; readonly home: LearnHome }) {
  const panel = useLearnPanel();
  const lists = useLearnHomeLists(studio, home, !!panel.tab || !!panel.query.trim());
  const tab = useDeferredValue(panel.query.trim() ? null : panel.tab);
  const selected = useDeferredValue(panel.idea);
  const list = tab
    ? {
        tab,
        idea: lists.ideas.find((idea) => idea.id === selected),
        waiting: tab === "ideas" ? undefined : lists.waiting[tab],
      }
    : null;
  const [topic, setTopic] = useState("");
  const { library, failed } = studio;
  const first = home.items.at(-1);
  const empty =
    library && !library.courses.length && !studio.drafts.length && !studio.archivedDrafts.length;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- start the picture worker while the server reads the library
  useEffect(warmLearnIslandPictures, []);
  return (
    <LearnShell
      left={<LearnPanel studio={studio} panel={panel} home={home} lists={lists} />}
      middle={<LearnHomeTabs lists={lists} panel={panel} />}
      corner={<LearnCorner environmentId={studio.environmentId} />}
    >
      {!library && failed ? (
        <div className="m-auto grid justify-items-center gap-3">
          <T>Could not load your library.</T>
          <Button onClick={studio.refresh}>
            <T>Try again</T>
          </Button>
        </div>
      ) : !home.isReady || !first || (!library && home.entries.length === 1) ? (
        <div className="learn-home-loading m-auto">
          <Spinner />
        </div>
      ) : empty || topic ? (
        <div className="flex min-h-0 flex-1 overflow-y-auto pt-(--workspace-topbar-height)">
          <LearnFirstCourse
            studio={studio}
            text={topic}
            onText={setTopic}
            picture={<FirstIsland item={first} />}
          />
        </div>
      ) : (
        <HomeMap studio={studio} home={home} list={list} />
      )}
    </LearnShell>
  );
}

function FirstIsland({ item }: { readonly item: LearnHomeItem }) {
  return (
    <img
      alt=""
      draggable={false}
      width={item.frame.width}
      height={item.frame.height}
      className="shrink-0"
      ref={(image) => {
        if (!image) return;
        let active = true;
        void paintLearnIslandOnce(item.picture).then((url) => {
          if (url && active) image.src = url;
        });
        return () => {
          active = false;
        };
      }}
    />
  );
}

function HomeMap({
  studio,
  home,
  list,
}: {
  readonly list: LearnMapList | null;
  readonly studio: Studio;
  readonly home: LearnHome;
}) {
  const gt = useGT();
  const { entries, items } = home;
  const { environmentId } = studio;
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const flags = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLDivElement>(null);
  const overview = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLSpanElement>(null);
  const percent = useRef<HTMLSpanElement>(null);
  const map = useRef<LearnHomeMap | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const open = useStableCallback((entry: LearnHomeEntry) => {
    pending.current = null;
    if (entry.kind === "free") void studio.plan();
    else if (entry.kind === "draft") void studio.plan(entry.island.draft);
    else if (entry.island.course) {
      if (entry.island.isMissing) {
        setMissing(entry.island.course.workspaceRoot);
        studio.refresh();
      } else void studio.openCourse(entry.island.course);
    } else pending.current = entry.island.key;
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- finish a click on saved land once the server supplies the course
  useEffect(() => {
    if (!studio.library || !pending.current) return;
    const entry = entries.find((e) => e.island.key === pending.current);
    pending.current = null;
    if (entry?.kind === "course" && !entry.island.isUnreadable) open(entry);
  }, [entries, studio.library, open]);
  const pick = useStableCallback((key: string) => {
    const entry = entries.find((e) => e.island.key === key);
    if (!entry) return;
    if (
      entry.kind === "course" &&
      entry.current &&
      entry.state !== "approval" &&
      entry.state !== "question"
    )
      entry.current.open();
    else open(entry);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the camera owns pointer gestures, keyboard shortcuts and DOM transforms
  useLayoutEffect(() => {
    const host = root.current!;
    const page = host.parentElement!;
    const camera = createLearnHomeMap(
      environmentId,
      {
        map: host,
        world: world.current!,
        flags: flags.current!,
        grip: grip.current!,
        overview: overview.current!,
        overviewCanvas: canvas.current!,
        overviewFrame: frame.current!,
        percent: () => percent.current,
        covers: () => page.querySelectorAll("[data-home-cover]"),
      },
      pick,
    );
    map.current = camera;
    const press = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing
      )
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target !== document.body &&
        (!page.contains(target) ||
          target.closest(".learn-shell") ||
          target.isContentEditable ||
          target.closest("input,textarea,select,[role=textbox]"))
      )
        return;
      if (event.key === "+" || event.key === "=") camera.zoomBy(1.25);
      else if (event.key === "-") camera.zoomBy(0.8);
      else if (event.key === "0") camera.showFullSize();
      else if (!camera.press(event.key)) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", press);
    return () => {
      window.removeEventListener("keydown", press);
      camera.destroy();
      map.current = null;
    };
  }, [environmentId, pick]);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- measure the committed flags and place the islands before paint
  useLayoutEffect(() => map.current?.setItems(home.items, home.start), [home]);

  const mode = list?.tab;
  // As one text, so the same islands in a refreshed list do not move the map again.
  const lit = JSON.stringify(
    list?.waiting ? [...list.waiting.keys()] : (list?.idea?.spots.map(({ key }) => key) ?? []),
  );
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- save and restore the imperative camera around a temporary list
  useLayoutEffect(() => {
    map.current?.highlight(mode ? (JSON.parse(lit) as string[]) : null, mode === "ideas");
  }, [mode, lit]);
  return (
    <>
      <h1 data-slot="learn-welcome-title" className="sr-only">
        <T>All courses</T>
      </h1>
      <div ref={root} className="absolute inset-0 cursor-grab touch-none overflow-clip select-none">
        <div
          ref={world}
          className="learn-home-world absolute top-0 left-0 origin-top-left will-change-transform"
        >
          {entries.map((entry, index) => (
            <LearnHomeIsland
              key={entry.island.key}
              entry={entry}
              item={items[index]!}
              canCreate={studio.permissions.canEnsureDraft}
              open={() => open(entry)}
            />
          ))}
          <div data-map="labels" className="pointer-events-none absolute top-0 left-0 size-px">
            {list && <LearnMapLabels items={items} list={list} />}
          </div>
        </div>
        <div ref={flags} className="pointer-events-none absolute inset-0">
          {entries.map((entry) => (
            <LearnHomeFlag key={entry.island.key} entry={entry} />
          ))}
        </div>
        <button
          type="button"
          ref={overview}
          hidden
          aria-label={gt`Overview. Use the arrow keys to move.`}
          onClick={(event) => {
            if (!event.detail) map.current?.showAll();
          }}
          className="learn-home-panel absolute right-[calc(3.125rem+8px)] bottom-3 cursor-crosshair touch-none overflow-hidden focus-visible:outline-2 focus-visible:outline-ring"
        >
          <canvas ref={canvas} />
          <span
            ref={frame}
            className="pointer-events-none absolute top-0 left-0 size-px origin-top-left bg-foreground/13 will-change-transform"
          />
        </button>
        <div ref={grip} hidden className="absolute inset-0 cursor-grabbing" />
      </div>
      <div
        data-home-cover=""
        className="learn-home-panel absolute right-3 bottom-3 flex flex-col items-center p-0.75"
      >
        <MapTool label={gt`Zoom in`} icon={PlusIcon} onClick={() => map.current?.zoomBy(1.25)} />
        <button
          type="button"
          aria-label={gt`Reset zoom to 100%`}
          className="h-5 min-w-8 cursor-pointer rounded text-2xs font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => map.current?.showFullSize()}
        >
          <span ref={percent} />
        </button>
        <MapTool label={gt`Zoom out`} icon={MinusIcon} onClick={() => map.current?.zoomBy(0.8)} />
        <hr className="my-0.75 w-5" />
        <MapTool label={gt`Show all`} icon={MaximizeIcon} onClick={() => map.current?.showAll()} />
        <MapTool
          label={gt`Where I was`}
          icon={LocateFixedIcon}
          onClick={() => map.current?.showStart()}
        />
      </div>
      {missing && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) setMissing(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>
                <T>Reconnect course folder</T>
              </DialogTitle>
              <DialogDescription>
                <T>Restore the folder on the computer that hosts this course, then try again.</T>
              </DialogDescription>
            </DialogHeader>
            <p dir="ltr" className="px-5 text-sm wrap-anywhere select-text">
              {missing}
            </p>
            <DialogFooter>
              <Button
                onClick={() => {
                  studio.refresh();
                  setMissing(null);
                }}
              >
                <T>Try again</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}

function MapTool({
  label,
  icon: Icon,
  onClick,
}: {
  readonly label: string;
  readonly icon: typeof PlusIcon;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      side="left"
      label={label}
      render={<Button size="icon-sm" variant="ghost-muted" aria-label={label} onClick={onClick} />}
    >
      <Icon />
    </SharedTooltipTrigger>
  );
}
