import type { LearnPathPlace } from "@heurel/client-runtime/state/learn-path";
import { isLearnNodeDone, learnContinueSlug } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { GraduationCapIcon, LocateFixedIcon } from "lucide-react";
import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import type { LearnConnectedBuildsOnLink } from "./learnConnectedCourses.logic";
import {
  learnLessonRadius,
  readLearnIslandPalette,
  learnLessonDot,
  paintLearnLesson,
} from "./learnMapLessonPaint";
import type { LearnMapCamera } from "./LearnMapSurface";
import { createLearnPathFlight } from "./learnPathFlight";
import { clearLearnPathMeasurements, measureLearnPath } from "./learnPathMeasure";
import type { LearnSkillTreeCanvasProps } from "./LearnSkillTreeCanvas";
import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import { LearnPathLesson } from "./LearnPathLesson";

const scrollPlaces = new Map<string, { slug: string; offset: number }>();
export function forgetLearnPathPlaces() {
  scrollPlaces.clear();
}

type Props = Pick<LearnSkillTreeCanvasProps, "tree" | "arrival" | "writing" | "suggestion"> & {
  courseKey: string;
  graph: boolean;
  flying: boolean;
  onEnd: () => void;
  camera: LearnMapCamera;
  nodes: readonly SkillTokenNodeData[];
  steps: readonly string[];
  chosen: boolean;
  goal: string | null;
  selected: string | null;
  shared: ReadonlyMap<string, readonly LearnConnectedBuildsOnLink[]> | undefined;
  onShared: (link: LearnConnectedBuildsOnLink) => void;
  onWholeCourse: () => void;
  onSelect: (slug: string) => void;
};

function usePathPage(tree: Props["tree"], suggestion: boolean, graph: boolean) {
  const scroll = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<{
    height: number;
    ratio: number;
    palette: ReturnType<typeof readLearnIslandPalette>;
    layout: ReturnType<typeof measureLearnPath>;
  } | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the page and its canvases follow the available column, actual font metrics and theme
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || graph) return;
    const resize = () => {
      if (element.clientWidth <= 0) return;
      const css = getComputedStyle(element);
      const palette = readLearnIslandPalette(element);
      const fonts = {
        sans: css.fontFamily,
        serif: css.getPropertyValue("--font-serif"),
        scale: parseFloat(getComputedStyle(element.ownerDocument.documentElement).fontSize) / 16,
      };
      const layout = measureLearnPath(tree, Math.min(940, element.clientWidth), fonts, suggestion);
      const height = element.clientHeight;
      const ratio = element.ownerDocument.defaultView?.devicePixelRatio ?? 1;
      setPage((prev) =>
        prev?.layout === layout &&
        prev.ratio === ratio &&
        prev.height === height &&
        JSON.stringify(prev.palette) === JSON.stringify(palette)
          ? prev
          : { layout, palette, ratio, height },
      );
    };
    resize();
    const unobserve = observeResize(element, resize);
    const theme = new MutationObserver(resize);
    theme.observe(element.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    const fontsChanged = () => {
      clearLearnPathMeasurements();
      resize();
    };
    const view = element.ownerDocument.defaultView ?? window;
    let resolution = view.matchMedia(`(resolution: ${view.devicePixelRatio}dppx)`);
    const ratioChanged = () => {
      resize();
      resolution = view.matchMedia(`(resolution: ${view.devicePixelRatio}dppx)`);
      resolution.addEventListener("change", ratioChanged, { once: true });
    };
    resolution.addEventListener("change", ratioChanged, { once: true });
    element.ownerDocument.fonts.addEventListener("loadingdone", fontsChanged);
    return () => {
      unobserve();
      theme.disconnect();
      resolution.removeEventListener("change", ratioChanged);
      element.ownerDocument.fonts.removeEventListener("loadingdone", fontsChanged);
    };
  }, [tree, suggestion, scroll, graph]);
  return { scroll, page };
}

interface Step extends LearnPathPlace {
  data: SkillTokenNodeData;
  radius: number;
}

function paintPicture(
  canvas: HTMLCanvasElement,
  step: Step,
  palette: ReturnType<typeof readLearnIslandPalette>,
) {
  const { data, radius } = step;
  const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const half = radius + 16;
  const dot = learnLessonDot(data, palette, palette.paper, half, half, radius);
  const key = JSON.stringify([ratio, dot, palette.paper, palette.ink, palette.primary]);
  if (canvas.dataset.paint === key) return;
  canvas.dataset.paint = key;
  canvas.width = canvas.height = Math.round(half * 2 * ratio);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(ratio, ratio);
  paintLearnLesson(ctx, dot, palette, 1, true);
}

export function LearnPathView({
  tree,
  courseKey,
  nodes,
  graph,
  camera,
  flying,
  onEnd,
  steps,
  goal,
  chosen,
  selected,
  arrival,
  writing,
  suggestion,
  shared,
  onShared,
  onWholeCourse,
  onSelect,
}: Props) {
  const gt = useGT();
  const { scroll, page } = usePathPage(tree, Boolean(suggestion), graph);
  const column = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const flight = useRef<ReturnType<typeof createLearnPathFlight> | null>(null);
  const layout = page?.layout;
  const route = new Set(steps);
  const progress = chosen ? { nodes: tree.nodes } : tree;
  const now = learnContinueSlug(progress, { routeSlugs: steps });
  const next = now && learnContinueSlug(progress, { routeSlugs: steps, from: now });
  const bySlug = new Map(nodes.map((data) => [data.id, data]));
  const places = new Map<string, Step>();
  const narrow = (layout?.width ?? 0) < 640;
  for (const place of layout?.places ?? []) {
    const token = bySlug.get(place.slug);
    if (!token) continue;
    const upNext = place.slug === now;
    const radius = upNext
      ? 34
      : place.slug === next || token.entry.role === "capstone"
        ? 22
        : token.entry.node.status === "locked"
          ? 15
          : 18;
    places.set(place.slug, {
      ...place,
      radius: narrow ? Math.round(radius * 0.83) : radius,
      data: { ...token, selected: false, upNext },
    });
  }
  const home = now ?? steps.at(-1) ?? layout?.places.at(-1)?.slug;
  const homeY = home ? places.get(home)?.y : undefined;
  const center = (y: number) => {
    const element = scroll.current;
    if (element && column.current)
      element.scrollTo(0, column.current.offsetTop + y - element.clientHeight / 2);
  };
  // The lessons near the opening place come first, the others just after that picture.
  const [opening] = useState(() => scrollPlaces.get(courseKey));
  const [isWhole, setIsWhole] = useState(graph || arrival !== null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- waits for the first picture, and for a flight to land
  useEffect(() => {
    if (!layout || isWhole || flying) return;
    const show = () => startTransition(() => setIsWhole(true));
    const frame = requestAnimationFrame(show);
    // A hidden tab runs no frames.
    const timer = setTimeout(show, 1000);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [layout, isWhole, flying]);
  const openingStep = opening && places.get(opening.slug);
  const openingY = opening && openingStep ? openingStep.y + opening.offset : (homeY ?? 0);
  const drawn = (layout?.places ?? []).filter(
    ({ slug, y }) => isWhole || slug === now || Math.abs(y - openingY) < (page?.height ?? 0),
  );
  // Keys and jumps look for their lesson in the page.
  const drawAll = () => {
    if (!isWhole) flushSync(() => setIsWhole(true));
  };
  const jump = (slug: string) => {
    const step = places.get(slug);
    if (!step) return;
    drawAll();
    center(step.y);
    column.current
      ?.querySelector<HTMLElement>(`[data-slug="${CSS.escape(slug)}"]`)
      ?.focus({ preventScroll: true });
  };
  const routeKey = chosen ? (goal ?? JSON.stringify(steps)) : null;
  const last = useRef<{
    graph: boolean;
    middle: number;
    routeKey: string | null;
    selected: string | null;
    layout: typeof layout;
    arrival: Props["arrival"];
  } | null>(null);
  const update = () => {
    const element = scroll.current;
    if (graph || !element || !column.current || !layout || last.current?.graph) return;
    const middle =
      element.scrollTop +
      (last.current?.middle ?? element.clientHeight / 2 - column.current.offsetTop);
    let nearest: LearnPathPlace | undefined;
    for (const place of layout.places) {
      if (!nearest || Math.abs(place.y - middle) < Math.abs(nearest.y - middle)) nearest = place;
    }
    if (nearest) scrollPlaces.set(courseKey, { slug: nearest.slug, offset: middle - nearest.y });
    const y = (homeY ?? 0) + column.current.offsetTop - element.scrollTop;
    if (back.current)
      back.current.hidden = homeY === undefined || (y > 20 && y < element.clientHeight - 20);
  };
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- restore native scroll once and reveal explicit route or keyboard jumps
  useLayoutEffect(() => {
    const element = scroll.current;
    if (graph) {
      if (last.current) last.current.graph = true;
      return;
    }
    if (!element || !layout || !page) return;
    // The viewport can resize before the new column is measured. Anchor once, across both changes.
    if (
      element.clientHeight !== page.height ||
      Math.min(element.clientWidth, 940) !== layout.width
    ) {
      // A programmatic scroll can precede the resize in the same frame, before its scroll event.
      if (last.current?.layout === layout) update();
      return;
    }
    const previous = last.current;
    const saved = scrollPlaces.get(courseKey);
    const padding = column.current?.offsetTop ?? 0;
    const middle = page.height / 2 - padding;
    const returning = arrival && previous?.arrival !== arrival;
    if (returning && arrival.forceFocus) center(places.get(arrival.slug)?.y ?? 0);
    else if (
      previous &&
      routeKey !== null &&
      previous.routeKey !== routeKey &&
      !previous.graph &&
      previous.layout === layout
    ) {
      center(homeY ?? 0);
    } else if (
      !previous ||
      previous.graph ||
      previous.layout !== layout ||
      previous.middle !== middle
    ) {
      const anchor = saved && places.get(saved.slug);
      center(anchor && saved ? anchor.y + saved.offset : (homeY ?? 0));
    }
    const target = returning
      ? arrival.slug
      : !graph && previous && !previous.graph && previous.selected !== selected
        ? selected
        : null;
    const step = target && places.get(target);
    if (step) {
      const y = step.y + padding - element.scrollTop;
      if (y < 36 || y > element.clientHeight - 36) center(step.y);
    }
    last.current = { routeKey, selected, layout, arrival, graph, middle };
    update();
  }, [
    scroll,
    column,
    last,
    page,
    layout,
    arrival,
    places,
    courseKey,
    center,
    homeY,
    routeKey,
    selected,
    graph,
    update,
  ]);
  const played = useRef(false);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- rasterize each lesson only as it approaches the scroll window
  useLayoutEffect(() => {
    const root = scroll.current;
    if (graph || !root || !page || !column.current || !drawn.length) return;
    const draw = (canvas: HTMLCanvasElement) => {
      const step = places.get(canvas.dataset.picture!);
      if (!step) return;
      paintPicture(canvas, step, page.palette);
      if (!played.current && !graph && arrival?.passed && step.slug === arrival.slug) {
        played.current = true;
        if (!root.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches)
          canvas.animate(
            [
              { scale: 1.35, opacity: 0.25 },
              { scale: 1, opacity: 1 },
            ],
            { duration: 500, easing: "ease-out" },
          );
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting && entry.target instanceof HTMLCanvasElement) {
            draw(entry.target);
            observer.unobserve(entry.target);
          }
      },
      { root, rootMargin: "160px" },
    );
    const top = root.scrollTop - column.current.offsetTop;
    const bottom = top + root.clientHeight;
    for (const canvas of column.current.querySelectorAll<HTMLCanvasElement>("canvas")) {
      const y = places.get(canvas.dataset.picture!)?.y;
      if (y !== undefined && y > top - 60 && y < bottom + 60) draw(canvas);
      else observer.observe(canvas);
    }
    return () => observer.disconnect();
  }, [page, places, scroll, arrival, graph, column, played, drawn]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- release the canvas frame even when Notebook replaces a flight
  useLayoutEffect(
    () => () => {
      flight.current?.stop();
    },
    [],
  );
  const destination = useRef<boolean | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- take one snapshot of the two coordinate systems per switch, including reversals
  useLayoutEffect(() => {
    if (!flying) {
      destination.current = null;
      flight.current?.stop();
      return;
    }
    if (destination.current === graph) return;
    if (
      !graph &&
      scroll.current &&
      scroll.current.clientWidth > 0 &&
      (!page ||
        page.layout.width !== Math.min(940, scroll.current.clientWidth) ||
        page.height !== scroll.current.clientHeight)
    )
      return;
    if (!page || !column.current || !overlay.current) {
      onEnd();
      return;
    }
    destination.current = graph;
    const view = camera.get();
    const box = column.current.getBoundingClientRect();
    const base = overlay.current.getBoundingClientRect();
    const lessons = Array.from(places.values(), ({ data, radius, x, y }) => {
      const { entry } = data;
      const path = { x: box.left - base.left + x, y: box.top - base.top + y, radius };
      const map = {
        x: view.x + (entry.x + entry.size / 2) * view.zoom,
        y: view.y + (entry.y + entry.size / 2) * view.zoom,
        radius: learnLessonRadius(data, view.zoom),
      };
      return { data, from: graph ? path : map, to: graph ? map : path };
    });
    flight.current ??= createLearnPathFlight(overlay.current);
    flight.current.fly({
      lessons,
      palette: page.palette,
      land: page.palette.paper,
      lead: now ?? undefined,
      onEnd,
    });
  }, [
    camera,
    graph,
    flying,
    page,
    places,
    now,
    onEnd,
    column,
    overlay,
    destination,
    flight,
    scroll,
  ]);

  const fresh = !tree.nodes.some(isLearnNodeDone);
  const named = new Map(layout?.named.map(({ slug, needs }) => [slug, needs]));
  const complete =
    tree.courseCompletion?.status === "completed-via-capstone" || tree.nodes.every(isLearnNodeDone);
  const finished =
    complete || (steps.length > 0 && steps.every((slug) => bySlug.get(slug)?.entry.done));
  return (
    <>
      <div
        className="learn-path absolute inset-0 z-1"
        inert={graph || flying}
        aria-hidden={graph || flying}
        data-away={graph || undefined}
        data-moving={flying || undefined}
      >
        <div
          ref={scroll}
          className="learn-path-scroll"
          onScroll={update}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const forward = ["ArrowRight", "ArrowDown", "l", "j"].includes(event.key);
            if (!forward && !["ArrowLeft", "ArrowUp", "h", "k"].includes(event.key)) return;
            drawAll();
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-slug]"),
            );
            const i = buttons.indexOf(event.target as HTMLButtonElement);
            if (i < 0) return;
            const slug = buttons[i + (forward ? 1 : -1)]?.dataset.slug;
            if (slug) {
              event.preventDefault();
              jump(slug);
              onSelect(slug);
            }
          }}
        >
          {layout && (
            <div
              ref={column}
              className="relative mx-auto"
              style={{ width: layout.width, height: layout.height }}
            >
              <svg
                width={layout.width}
                height={layout.height}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                fill="none"
              >
                {layout.links.map((link) => {
                  const step = places.get(link.to);
                  const active = link.to === now;
                  const blocked =
                    step?.data.entry.node.status === "locked" || (chosen && !route.has(link.to));
                  return (
                    <path
                      key={JSON.stringify([link.from, link.to])}
                      d={link.d}
                      strokeLinecap="round"
                      stroke={
                        active
                          ? "var(--path-strong)"
                          : link.to === next
                            ? "var(--path-muted)"
                            : step?.data.entry.done
                              ? "var(--home-flag)"
                              : "var(--path-line)"
                      }
                      strokeWidth={active ? 2.6 : link.to === next ? 1.8 : 1.4}
                      strokeDasharray={link.isBetweenChapters ? "1 6" : blocked ? "3 7" : undefined}
                      opacity={active ? 1 : 0.68}
                    />
                  );
                })}
              </svg>
              {layout.chapters.map(
                ({ heading: h, id, side }, i) =>
                  h && (
                    <div
                      key={id}
                      className={cn(
                        "learn-path-cut absolute overflow-hidden",
                        side === "right" && "text-right",
                      )}
                      style={{
                        left: h.left,
                        top: h.top,
                        width: h.right - h.left,
                        height: h.bottom - h.top,
                      }}
                    >
                      <span className="block truncate learn-path-chapter font-semibold text-(--path-muted) uppercase">{gt`Chapter ${{ number: i + 1 }}`}</span>
                      <h2
                        dir="auto"
                        className="line-clamp-3 learn-path-heading font-serif wrap-anywhere"
                      >
                        {tree.clusters?.find((c) => c.id === id)?.title}
                      </h2>
                    </div>
                  ),
              )}
              {drawn.map((place) => {
                const step = places.get(place.slug);
                if (!step && (place.slug || !suggestion)) return null;
                if (!step)
                  return (
                    <div
                      key={place.slug}
                      className="learn-path-cut absolute"
                      style={{
                        left: place.caption.left,
                        top: place.caption.top,
                        width: place.caption.right - place.caption.left,
                      }}
                    >
                      <GraduationCapIcon
                        className="learn-path-cut absolute size-6 -translate-1/2"
                        style={{
                          left: place.x - place.caption.left,
                          top: place.y - place.caption.top,
                        }}
                      />
                      {suggestion}
                    </div>
                  );
                const link = shared?.get(step.slug)?.[0];
                const needs = named.get(step.slug) ?? [];
                return (
                  <LearnPathLesson
                    key={step.slug}
                    step={step}
                    selected={selected === step.slug}
                    fresh={fresh}
                    next={step.slug === next}
                    passedEarly={
                      !!tree.capstoneChallenge?.completedAt &&
                      tree.capstoneChallenge.capstoneSlug === step.slug
                    }
                    goal={step.slug === goal}
                    inRoute={!route.size || route.has(step.slug)}
                    muted={chosen && !route.has(step.slug)}
                    writing={writing}
                    link={link}
                    onShared={onShared}
                    needs={needs.flatMap((slug) => bySlug.get(slug)?.entry.node ?? [])}
                    jump={jump}
                  />
                );
              })}
            </div>
          )}
          {finished && (
            <div className="mx-auto flex max-w-sm flex-col items-center gap-3 p-4 text-center">
              <GraduationCapIcon className="size-8" />
              <h2 className="font-serif text-3xl">
                {complete ? <T>Course complete</T> : <T>Goal reached</T>}
              </h2>
              {writing?.clusterName && (
                <p>{gt`Next chapter · ${{ chapter: writing.clusterName }}`}</p>
              )}
              {chosen && (
                <Button variant="outline" size="sm" onClick={onWholeCourse}>
                  <T>Whole course</T>
                </Button>
              )}
            </div>
          )}
        </div>
        <div
          className="absolute inset-x-0 bottom-2 flex min-h-8 justify-center"
          data-testid={!graph ? "learn-map-footer" : undefined}
        >
          <button
            type="button"
            hidden
            ref={back}
            onClick={() => home && jump(home)}
            className="learn-home-panel items-center gap-2 px-3 py-1.5 text-sm flex [&[hidden]]:hidden"
          >
            <LocateFixedIcon className="size-4" />
            <T>Where I am</T>
          </button>
        </div>
      </div>
      <canvas
        ref={overlay}
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-0 z-2 size-full", !flying && "hidden")}
      />
    </>
  );
}
