import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { LearnLessonTooltip, SkillTokenNode, type SkillTokenNodeData } from "./LearnSkillTreeNode";
import { LEARN_MAP_UNIT } from "./learnMapIslands.logic";
import {
  forgetLearnWords,
  learnLessonRadius,
  learnLessonScale,
  paintLearnLessons,
  placeLearnIslandNames,
  placeLearnLessonLabels,
  readLearnIslandPalette,
  type LearnIslandPalette,
  type PlacedIslandName,
  type PlacedLessonLabel,
} from "./learnMapLessonPaint";
import { createLearnMapOverlay } from "./learnMapOverlay";
import { learnPathLand, paintLearnPath } from "./learnMapPathPaint";
import type { LearnMapLand } from "./learnMapScene";
import { mixColor, traceLearnIslandCoast, type LearnTerrainBox } from "./learnMapTerrain";
import { createLearnTerrainLayer } from "./learnMapTerrainLayer";
import {
  learnSkillTreeLod,
  LEARN_SKILL_TREE_CUE_SCALE,
  LEARN_SKILL_TREE_MAX_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_OVERVIEW_SCALE,
} from "./learnSkillTree.logic";

export type XYPosition = { x: number; y: number };
export type Viewport = XYPosition & { zoom: number };
export function createMapCamera(initial: Viewport = { x: 0, y: 0, zoom: 1 }) {
  let current = initial,
    frame = 0;
  const listeners = new Set<() => void>();
  const cancel = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const update = (next: Viewport) => {
    current = next;
    for (const fn of listeners) fn();
  };
  return {
    get: () => current,
    cancel,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    move(target: Viewport, duration: number, done?: () => void) {
      cancel();
      if (!duration) {
        update(target);
        done?.();
        return;
      }
      const start = current,
        at = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - at) / duration)),
          k = 1 - (1 - t) ** 3;
        if (t === 1) {
          update(target);
          done?.();
          return;
        }
        update({
          x: start.x + (target.x - start.x) * k,
          y: start.y + (target.y - start.y) * k,
          zoom: start.zoom + (target.zoom - start.zoom) * k,
        });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
  };
}
export type LearnMapCamera = ReturnType<typeof createMapCamera>;
export function ZoomReadout({ camera }: { camera: LearnMapCamera }) {
  const percent = useSyncExternalStore(camera.subscribe, () => Math.round(camera.get().zoom * 100));
  return (
    <span
      data-testid="learn-skill-tree-zoom"
      className="min-w-9 text-center text-xs text-muted-foreground tabular-nums"
    >
      {percent}%
    </span>
  );
}

export interface LearnMapIslandTitle {
  readonly id: string;
  readonly title: string;
  readonly detail: string | null;
  readonly own: boolean;
}

interface Props {
  camera: LearnMapCamera;
  size: { width: number; height: number };
  /** Room on the right that the details card covers. */
  readonly insetRight: number;
  readonly graph: boolean;
  nodes: readonly SkillTokenNodeData[];
  /** Graph mode's islands and links; null in Path. */
  readonly land: LearnMapLand | null;
  readonly islands: ReadonlyArray<LearnMapIslandTitle>;
  /** The lesson pointed at or reached with the keyboard: the rest steps back. */
  readonly probe: string | null;
  /** Course names, edge pills and buttons that `createLearnMapOverlay` puts in place. */
  readonly overlay?: ReactNode | undefined;
  routeActive: boolean;
  onReveal: (id: string) => void;
  onMenu: (e: React.MouseEvent<HTMLElement>, id: string) => void;
  onMove: (view: Viewport) => void;
}
type Gesture = {
  start: XYPosition;
  view: Viewport;
  distance: number;
  moved: boolean;
};

/** Room beside a course name for its menu. */
const NAME_MENU_WIDTH = 25;
const LOD_ZOOM = {
  overview: LEARN_SKILL_TREE_MIN_SCALE,
  detail: LEARN_SKILL_TREE_OVERVIEW_SCALE,
  cue: LEARN_SKILL_TREE_CUE_SCALE,
} as const;
/** The zoom counts as resting after this long, and the land is painted sharp again. */
const REST_MS = 120;
/** Names and labels keep their places while the zoom stays this close to the one they fit. */
const isNearZoom = (zoom: number, placed: number) => zoom / placed >= 0.6 && zoom / placed <= 1.7;

const center = ({ entry }: SkillTokenNodeData) => ({
  x: entry.x + entry.size / 2,
  y: entry.y + entry.size / 2,
});

export function MapSurface({
  camera,
  size,
  insetRight,
  graph,
  nodes,
  land,
  islands,
  probe,
  overlay,
  routeActive,
  onMove,
  onMenu,
  onReveal,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    layer = useRef<HTMLDivElement>(null),
    overlayHost = useRef<HTMLDivElement>(null);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const pointed = probe === null ? undefined : byId.get(probe);
  const pendingFocus = useRef<string | null>(null);
  const focusedKeyRef = useRef<string | null>(null);
  const [keyboardNode, setKeyboardNode] = useState<string | null>(null);
  // Keep full controls on small maps. Above this size only the active lessons need rich DOM.
  const large = nodes.length > 64;
  const compact = large && graph;
  const virtual = large && !graph;
  // Graph lessons follow the zoom in CSS, so only the change to another level of detail renders them.
  const zoom = useSyncExternalStore(camera.subscribe, () => {
    const now = camera.get().zoom;
    return graph ? LOD_ZOOM[learnSkillTreeLod(now)] : Math.round(now * 100) / 100;
  });
  const pointers = useRef(new Map<number, XYPosition>());
  const gesture = useRef<Gesture | null>(null);
  const suppress = useRef(false);
  const redraw = useRef<() => void>(() => {});
  const [palette, setPalette] = useState<LearnIslandPalette | null>(null);
  const terrainRef = useRef<ReturnType<typeof createLearnTerrainLayer> | null>(null);
  const placedNames = useRef<{
    readonly land: LearnMapLand;
    readonly islands: Props["islands"];
    readonly font: string;
    readonly zoom: number;
    readonly names: ReadonlyArray<PlacedIslandName>;
  } | null>(null);
  const placedLabels = useRef<{
    readonly nodes: Props["nodes"];
    readonly names: ReadonlyArray<PlacedIslandName>;
    readonly probe: string | null;
    readonly labels: ReadonlyArray<PlacedLessonLabel>;
  } | null>(null);
  const zoomed = useRef({ zoom: 0, at: 0 });
  const [range, setRange] = useState({ min: -512, max: 1536 });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the canvas needs plain colors read from the theme, again whenever it changes
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let known = "";
    const refresh = () => {
      const next = readLearnIslandPalette(element);
      const key = JSON.stringify(next);
      if (key === known) return;
      known = key;
      setPalette(next);
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(element.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    // Names are measured with the app's font, which can arrive after the first paint.
    let mounted = true;
    void element.ownerDocument.fonts.ready.then(() => {
      if (!mounted) return;
      forgetLearnWords();
      placedNames.current = null;
      placedLabels.current = null;
      redraw.current();
    });
    return () => {
      mounted = false;
      observer.disconnect();
      terrainRef.current?.release();
      terrainRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- synchronize the canvas, the lesson buttons and the course names with the camera
  useLayoutEffect(() => {
    const element = canvas.current,
      buttons = layer.current,
      host = overlayHost.current;
    const ctx = element?.getContext("2d", { alpha: false });
    if (!element || !buttons || !host || !ctx || !palette) return;
    const { width, height } = size;
    if (width <= 0 || height <= 0) return;
    const view = element.ownerDocument.defaultView ?? window;
    const ratio = view.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * ratio),
      pixelHeight = Math.round(height * ratio);
    if (element.width !== pixelWidth || element.height !== pixelHeight) {
      element.width = pixelWidth;
      element.height = pixelHeight;
    }
    const placeOverlay = overlay ? createLearnMapOverlay(host) : undefined;
    const coasts = land?.islands.map(traceLearnIslandCoast) ?? [];
    let frame = 0,
      again = false,
      rest: ReturnType<typeof setTimeout> | undefined;

    const paint = () => {
      const camView = camera.get();
      const { x, y, zoom: scale } = camView;
      buttons.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
      if (virtual) {
        const min = Math.floor(-y / scale / 512) * 512 - 512,
          max = Math.ceil((height - y) / scale / 512) * 512 + 512;
        setRange((prev) => (prev.min === min && prev.max === max ? prev : { min, max }));
      }
      if (!graph || !land) {
        buttons.style.setProperty("--map-zoom", String(scale));
        paintLearnPath(ctx, { view: camView, size, ratio, nodes, palette });
        return;
      }
      const now = performance.now();
      if (zoomed.current.zoom !== scale) {
        const first = zoomed.current.zoom === 0;
        zoomed.current = { zoom: scale, at: first ? 0 : now };
        clearTimeout(rest);
        rest = setTimeout(request, REST_MS + 10);
      }
      const resting = now - zoomed.current.at >= REST_MS;
      // This effect can start again in the middle of a zoom, which stops the earlier timer.
      if (!resting) rest ??= setTimeout(request, REST_MS + 10);
      if (resting) {
        // Each change restyles every button, too slow for a moving zoom. They are see-through, so
        // until the zoom rests it does not show that they grow with the map.
        buttons.style.setProperty("--map-zoom", String(scale));
        buttons.style.setProperty("--lesson-scale", String(learnLessonScale(scale)));
      }

      let names = placedNames.current;
      if (
        !names ||
        names.land !== land ||
        names.islands !== islands ||
        names.font !== palette.font ||
        !isNearZoom(scale, names.zoom) ||
        (resting && names.zoom !== scale)
      ) {
        names = {
          land,
          islands,
          font: palette.font,
          zoom: scale,
          names: placeLearnIslandNames(
            islands.flatMap((island) => {
              const at = land.islands.findIndex(({ id }) => id === island.id);
              return at < 0 ? [] : [{ ...island, coast: coasts[at]! }];
            }),
            LEARN_MAP_UNIT * scale,
            palette.font,
            { beside: NAME_MENU_WIDTH },
          ),
        };
        placedNames.current = names;
      }
      let labels = placedLabels.current;
      if (
        !labels ||
        labels.nodes !== nodes ||
        labels.names !== names.names ||
        labels.probe !== probe
      ) {
        const free: LearnTerrainBox | undefined =
          probe === null ? undefined : [4 - x, 4 - y, width - insetRight - 4 - x, height - 4 - y];
        labels = {
          nodes,
          names: names.names,
          probe,
          labels: placeLearnLessonLabels(
            nodes,
            names.zoom,
            names.names.map(({ box }) => box),
            palette.font,
            probe,
            free,
          ),
        };
        placedLabels.current = labels;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = mixColor(palette.paper, palette.terrain.ground, 0.5);
      ctx.fillRect(0, 0, pixelWidth, pixelHeight);
      const terrain = (terrainRef.current ??= createLearnTerrainLayer(
        () => redraw.current(),
        LEARN_MAP_UNIT,
      ));
      const { terrain: colors } = palette;
      terrain.setScene(land.key + JSON.stringify(colors), { ...land, colors });
      const boxes = names.names.map(({ box }) => box);
      terrain.draw(ctx, camView, size, ratio, resting, () => boxes);

      // A name keeps its size, so only its place follows the zoom.
      const grown = scale / names.zoom;
      const nameSpots = new Map(
        names.names.map((name) => [
          name.id,
          { x: name.x * grown + x, y: (name.y + 22) * grown - 22 + y },
        ]),
      );
      const shown = paintLearnLessons(ctx, {
        view: camView,
        size,
        insetRight,
        ratio,
        nodes,
        links: land.links,
        labels: labels.labels,
        gaps: names.names.map(({ id, box }) => {
          const spot = nameSpots.get(id)!;
          const half = (box[2] - box[0]) / 2;
          return [spot.x - half, spot.y - 12, spot.x + half, spot.y - 12 + box[3] - box[1]];
        }),
        probe,
        unit: LEARN_MAP_UNIT,
        tints: land.tints,
        palette,
      });
      const unit = LEARN_MAP_UNIT * scale;
      placeOverlay?.({
        size,
        insetRight,
        islands: land.islands.map(({ id }, index) => {
          const [left, top, right, bottom] = coasts[index]!.box;
          return {
            id,
            box: [left * unit + x, top * unit + y, right * unit + x, bottom * unit + y],
            name: nameSpots.get(id),
          };
        }),
        lessons: nodes.map((data) => {
          const at = center(data);
          return {
            x: at.x * scale + x,
            y: at.y * scale + y,
            radius: learnLessonRadius(data, scale),
          };
        }),
        labels: shown.map((label) => [
          label.x - label.width / 2 - 2,
          label.y - 1,
          label.x + label.width / 2 + 2,
          label.y + label.height + 1,
        ]),
        quiet: probe !== null,
        pointed: probe === null ? -1 : nodes.findIndex((data) => data.id === probe),
      });
    };
    // At once for the first move of a frame, so the map stays under the pointer; the rest wait.
    const request = () => {
      if (frame) {
        again = true;
        return;
      }
      paint();
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!again) return;
        again = false;
        request();
      });
    };
    redraw.current = request;
    const unsubscribe = camera.subscribe(request);
    request();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      clearTimeout(rest);
      redraw.current = () => {};
    };
  }, [camera, size, insetRight, graph, nodes, land, islands, probe, overlay, palette, virtual]);

  const move = (next: Viewport) => {
    camera.move(next, 0);
    onMove(next);
  };
  const zoomAt = (v: Viewport, origin: XYPosition, to: XYPosition, factor: number) => {
    const z = Math.max(
      LEARN_SKILL_TREE_MIN_SCALE,
      Math.min(LEARN_SKILL_TREE_MAX_SCALE, v.zoom * factor),
    );
    move({
      x: to.x - ((origin.x - v.x) * z) / v.zoom,
      y: to.y - ((origin.y - v.y) * z) / v.zoom,
      zoom: z,
    });
  };
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- preserve keyboard focus across the 64->65 DOM-to-canvas transition
  useLayoutEffect(() => {
    const key = focusedKeyRef.current;
    const host = layer.current;
    if (!key || !host) return;
    if (!byId.has(key)) {
      focusedKeyRef.current = null;
      return;
    }
    const doc = host.ownerDocument;
    const active = doc.activeElement;
    if (active instanceof HTMLElement && active.dataset.nodeKey === key) return;
    if (active === doc.body || active === null) {
      const button = host.querySelector<HTMLElement>(`button[data-node-key="${CSS.escape(key)}"]`);
      if (button) {
        if (!button.closest("[data-map-node]")) {
          pendingFocus.current = key;
        }
        setKeyboardNode((prev) => (prev === key ? prev : key));
        button.focus({ preventScroll: true });
      }
    }
  }, [byId]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- wheel needs a non-passive listener to prevent native page zoom
  useLayoutEffect(() => {
    const el = canvas.current?.parentElement;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = camera.get(),
        box = el.getBoundingClientRect();
      const p = { x: e.clientX - box.left, y: e.clientY - box.top };
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.height : 1;
      if (e.ctrlKey || e.metaKey) zoomAt(v, p, p, Math.exp(-e.deltaY * unit * 0.005));
      else
        move({
          ...v,
          x: v.x - unit * (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX),
          y: v.y - unit * (e.shiftKey ? 0 : e.deltaY),
        });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [camera, zoomAt, move]);

  const point = (e: React.MouseEvent<HTMLElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const hit = (p: XYPosition) => {
    const v = camera.get();
    let best: SkillTokenNodeData | undefined;
    let nearest = Infinity;
    for (const data of nodes) {
      if (data.offRoute) continue;
      const at = center(data);
      const distance = Math.hypot(at.x * v.zoom + v.x - p.x, at.y * v.zoom + v.y - p.y);
      const radius = graph ? learnLessonRadius(data, v.zoom) : (data.entry.size / 2) * v.zoom;
      if (distance >= nearest || distance > radius + 7) continue;
      best = data;
      nearest = distance;
    }
    return best;
  };
  const pinch = () => {
    const [a, b] = pointers.current.values();
    if (!a || !b) return null;
    return {
      start: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  };
  const hold = useRef<number | undefined>(undefined);
  const cancelHold = () => window.clearTimeout(hold.current);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- cancel a pending touch when leaving the map
  useLayoutEffect(() => () => window.clearTimeout(hold.current), []);
  const finish = (e: React.PointerEvent<HTMLDivElement>) => {
    cancelHold();
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    const next = pointers.current.values().next().value;
    gesture.current = next ? { start: next, view: camera.get(), distance: 0, moved: true } : null;
    suppress.current = !!g?.moved;
  };
  const pathLand = palette && !graph ? learnPathLand(palette).middle : undefined;
  return (
    <div
      className="group/canvas absolute inset-0 touch-none overflow-hidden bg-background"
      data-slot="learn-map"
      data-testid="learn-skill-tree-canvas"
      data-lod={learnSkillTreeLod(zoom)}
      data-route-mode={routeActive ? "route" : "full"}
      style={
        {
          "--map-land": pathLand,
          "--map-on-tone": palette?.dark ? "#251B13" : "#ffffff",
        } as React.CSSProperties
      }
      onPointerLeave={() => {
        if (compact && !gesture.current) nodes[0]?.onHover(null);
      }}
      onPointerDown={(e) => {
        suppress.current = false;
        if (
          e.button !== 0 ||
          !(e.target instanceof Element) ||
          // Menus and dialogs opened from the map sit elsewhere in the page, but React sends their events here.
          !e.currentTarget.contains(e.target) ||
          e.target.closest("button:not([data-node-key]), [data-connected-course-control]")
        )
          return;
        const p = point(e);
        cancelHold();
        if (e.pointerType === "touch" && !pointers.current.size) {
          const token = hit(p);
          if (token?.onExtras)
            hold.current = window.setTimeout(() => {
              if (gesture.current) gesture.current.moved = true;
              token.onExtras?.();
            }, 500);
        }
        camera.cancel();
        pointers.current.set(e.pointerId, p);
        const pair = pinch();
        gesture.current = pair
          ? { ...pair, view: camera.get(), moved: true }
          : { start: p, view: camera.get(), distance: 0, moved: false };
        if (
          e.target instanceof HTMLElement &&
          e.currentTarget.hasPointerCapture(e.pointerId) === false &&
          e.isTrusted
        )
          e.target.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const p = point(e),
          g = gesture.current;
        if (!g || !pointers.current.has(e.pointerId)) {
          if (compact && e.target === canvas.current && e.pointerType !== "touch")
            nodes[0]?.onHover(hit(p)?.id ?? null);
          return;
        }
        pointers.current.set(e.pointerId, p);
        const pair = pinch();
        if (pair && g.distance) {
          zoomAt(g.view, g.start, pair.start, pair.distance / g.distance);
          return;
        }
        const dx = p.x - g.start.x,
          dy = p.y - g.start.y;
        if (!g.moved && Math.hypot(dx, dy) < 3) return;
        cancelHold();
        g.moved = true;
        move({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onClickCapture={(e) => {
        if (suppress.current && e.detail !== 0) {
          e.preventDefault();
          e.stopPropagation();
          suppress.current = false;
        }
      }}
    >
      <canvas
        ref={canvas}
        onContextMenu={(e) => {
          const token = hit(point(e));
          if (token) {
            e.stopPropagation();
            onMenu(e, token.id);
          }
        }}
        className="absolute inset-0 size-full"
        aria-hidden="true"
        onClick={(e) => hit(point(e))?.onOpen()}
      />
      <div
        ref={layer}
        data-map-layer=""
        className="pointer-events-none absolute left-0 top-0 origin-top-left"
      >
        {nodes.map((data) => {
          const { id, entry, selected, spotlight } = data;
          if (
            keyboardNode !== id &&
            !selected &&
            !spotlight &&
            ((virtual && (entry.y < range.min || entry.y > range.max)) || compact)
          ) {
            return (
              <button
                key={id}
                type="button"
                data-node-key={id}
                data-slug={entry.node.slug}
                data-course={data.courseSourceId ?? undefined}
                tabIndex={data.tabIndex}
                className="sr-only"
                onFocus={() => {
                  focusedKeyRef.current = id;
                  pendingFocus.current = id;
                  setKeyboardNode(id);
                  onReveal(id);
                }}
                onClick={data.onOpen}
              >
                {entry.node.title}
              </button>
            );
          }
          const at = graph ? center(data) : entry;
          return (
            <div
              key={id}
              data-id={id}
              data-course={data.courseSourceId ?? undefined}
              data-map-node=""
              ref={(el) => {
                if (!el || pendingFocus.current !== id) return;
                pendingFocus.current = null;
                el.querySelector<HTMLElement>("button[data-node-key]")?.focus({
                  preventScroll: true,
                });
              }}
              onFocus={() => {
                focusedKeyRef.current = id;
                if (keyboardNode !== id) setKeyboardNode(id);
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  if (focusedKeyRef.current === id) focusedKeyRef.current = null;
                  if (keyboardNode === id) setKeyboardNode(null);
                }
              }}
              className="absolute left-0 top-0"
              style={{
                transform: `translate(${at.x}px,${at.y}px)`,
                zIndex: spotlight ? 2 : selected ? 1 : 0,
              }}
            >
              <SkillTokenNode data={data} zoom={zoom} />
            </div>
          );
        })}
      </div>
      <div ref={overlayHost} className="pointer-events-none absolute inset-0 overflow-hidden">
        {overlay}
        {pointed ? (
          <div
            data-lesson-tip=""
            data-testid="learn-lesson-tip"
            role="tooltip"
            className="invisible absolute top-0 left-0 z-10 rounded-lg border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-md"
          >
            <LearnLessonTooltip data={pointed} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
