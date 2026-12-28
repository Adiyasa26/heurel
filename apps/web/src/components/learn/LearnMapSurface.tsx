import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LearnConnectedMapFrame } from "./learnConnectedCourses.logic";
import { SkillTokenNode, type SkillTokenNodeData } from "./LearnSkillTreeNode";
import {
  learnSkillTreeLod,
  LEARN_SKILL_TREE_MIN_SCALE,
  LEARN_SKILL_TREE_MAX_SCALE,
} from "./learnSkillTree.logic";
import { indexMap, mapPalette, paintMap, type SkillEdgeData } from "./learnMapPaint";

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
type Camera = ReturnType<typeof createMapCamera>;
export function ZoomReadout({ camera }: { camera: Camera }) {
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
interface Props {
  camera: Camera;
  size: { width: number; height: number };
  nodes: readonly SkillTokenNodeData[];
  edges: readonly SkillEdgeData[];
  readonly frames?: ReadonlyArray<LearnConnectedMapFrame> | undefined;
  /** World-space interactive controls (closed big nodes, open frame headers, menus) that stay real buttons even above 64 lessons. */
  readonly worldOverlay?: ReactNode | undefined;
  readonly animateNodes?: boolean | undefined;
  readonly animationScopeKey?: string | undefined;
  routeActive: boolean;
  onReveal: (id: string) => void;
  onMenu: (e: React.MouseEvent<HTMLElement>, id: string) => void;
  onMove: (view: Viewport) => void;
  onDropNode: (id: string, pos: XYPosition) => void;
}
type Drag = XYPosition & { id: string };
type Gesture = {
  start: XYPosition;
  view: Viewport;
  node?: Drag | undefined;
  distance: number;
  moved: boolean;
};

type Spring = XYPosition & { vx: number; vy: number; tx: number; ty: number };
type Motion = {
  springs: Map<string, Spring>;
  live: Map<string, Spring>;
  scope: string | undefined;
  previous: number;
  retargeted: number;
};

function neighborOrigins(
  springs: ReadonlyMap<string, Spring>,
  index: ReturnType<typeof indexMap>,
  edges: readonly SkillEdgeData[],
) {
  const origins = new Map<string, XYPosition>();
  const consider = (id: string, other: string) => {
    if (springs.has(id)) return;
    const target = index.byId.get(id)?.entry;
    const neighbor = springs.get(other);
    if (!target || !neighbor) return;
    const best = origins.get(id);
    if (
      !best ||
      Math.hypot(neighbor.x - target.x, neighbor.y - target.y) <
        Math.hypot(best.x - target.x, best.y - target.y)
    ) {
      origins.set(id, neighbor);
    }
  };
  for (const { fromKey, toKey } of edges) {
    consider(fromKey, toKey);
    consider(toKey, fromKey);
  }
  return origins;
}

function retarget(
  motion: Motion,
  index: ReturnType<typeof indexMap>,
  edges: readonly SkillEdgeData[],
  animate: boolean,
) {
  const { springs, live } = motion;
  for (const id of springs.keys()) {
    if (!index.byId.has(id)) {
      springs.delete(id);
      live.delete(id);
    }
  }
  const origins =
    animate && springs.size && springs.size < index.byId.size
      ? neighborOrigins(springs, index, edges)
      : null;
  let changed = false;
  for (const [id, data] of index.byId) {
    const { entry } = data;
    const { x: tx, y: ty } = entry;
    const instant = data.animatePosition === false;
    let spring = springs.get(id);
    if (!spring) {
      const { x, y } = instant ? entry : (origins?.get(id) ?? entry);
      spring = { x, y, vx: 0, vy: 0, tx, ty };
      springs.set(id, spring);
      if (x === tx && y === ty) continue;
    } else if (spring.tx === tx && spring.ty === ty) continue;
    if (instant) {
      spring.x = spring.tx = tx;
      spring.y = spring.ty = ty;
      spring.vx = spring.vy = 0;
      live.delete(id);
      continue;
    }
    spring.tx = tx;
    spring.ty = ty;
    if (spring.x === tx && spring.y === ty && !spring.vx && !spring.vy) {
      live.delete(id);
      continue;
    }
    live.set(id, spring);
    changed = true;
  }
  if (changed) motion.previous = motion.retargeted = performance.now();
}

const omega = Math.sqrt(260);
function advance(motion: Motion, now: number, dragging: string | undefined) {
  if (now - motion.retargeted >= 600) return false;
  const dt = Math.max(0, Math.min(0.05, (now - motion.previous) / 1000));
  motion.previous = now;
  const decay = Math.exp(-omega * dt);
  let moving = false;
  for (const [id, s] of motion.live) {
    if (dragging === id) continue;
    // Exact critically damped solution, stable even when a frame takes 50 ms.
    const dx = s.x - s.tx,
      dy = s.y - s.ty;
    const ax = s.vx + omega * dx,
      ay = s.vy + omega * dy;
    s.x = s.tx + (dx + ax * dt) * decay;
    s.y = s.ty + (dy + ay * dt) * decay;
    s.vx = (s.vx - omega * ax * dt) * decay;
    s.vy = (s.vy - omega * ay * dt) * decay;
    // Momentum from an earlier target can carry the spring past a closer one.
    if (dx * (s.x - s.tx) < 0) {
      s.x = s.tx;
      s.vx = 0;
    }
    if (dy * (s.y - s.ty) < 0) {
      s.y = s.ty;
      s.vy = 0;
    }
    if (Math.hypot(s.tx - s.x, s.ty - s.y) >= 0.25 || Math.hypot(s.vx, s.vy) >= 1) moving = true;
  }
  return moving;
}

export function MapSurface({
  camera,
  size,
  nodes,
  edges,
  frames = [],
  worldOverlay,
  animateNodes = false,
  animationScopeKey,
  routeActive,
  onMove,
  onDropNode,
  onMenu,
  onReveal,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    layer = useRef<HTMLDivElement>(null);
  const index = indexMap(nodes);
  const pendingFocus = useRef<string | null>(null);
  const focusedKeyRef = useRef<string | null>(null);
  const [keyboardNode, setKeyboardNode] = useState<string | null>(null);
  // Keep full controls on small maps. Above this size only the active tokens need rich DOM.
  const large = nodes.length > 64;
  const compact = large && !!nodes[0]?.graph;
  const zoom = useSyncExternalStore(
    camera.subscribe,
    () => Math.round(camera.get().zoom * 100) / 100,
  );
  const [dragging, setDragging] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const tokens = useRef(new Map<string, HTMLElement>());
  const motion = useRef<Motion>({
    springs: new Map(),
    live: new Map(),
    scope: animationScopeKey,
    previous: 0,
    retargeted: 0,
  });
  const pointers = useRef(new Map<number, XYPosition>());
  const gesture = useRef<Gesture | null>(null);
  const suppress = useRef(false);
  const draw = useRef<() => void>(() => {});
  const paletteRef = useRef<ReturnType<typeof mapPalette> | null>(null);
  const [range, setRange] = useState({ min: -512, max: 1536 });
  const virtual = large && !compact;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- refresh canvas palette on theme changes without re-running on node hover/selection
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const refresh = () => {
      paletteRef.current = mapPalette(el);
      draw.current();
    };
    paletteRef.current = mapPalette(el);
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    window.addEventListener("resize", refresh);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, []);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- synchronize the backing store and the interactive layer with the camera
  useLayoutEffect(() => {
    const el = canvas.current,
      overlay = layer.current;
    if (!el || !overlay) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const state = motion.current;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const switched = state.scope !== animationScopeKey;
    if (switched) {
      state.scope = animationScopeKey;
      gesture.current = null;
      pointers.current.clear();
      if (drag.current) {
        drag.current = null;
        setDragging(null);
      }
    }
    const animate = animateNodes && !switched && !reduced?.matches;
    retarget(state, index, edges, animate);
    let frame = 0;
    const render = (settle: boolean) => {
      let palette = paletteRef.current;
      if (!palette) {
        palette = mapPalette(el);
        paletteRef.current = palette;
      }
      const moving = drag.current;
      if (moving) {
        const spring = state.springs.get(moving.id);
        if (spring) {
          spring.x = moving.x;
          spring.y = moving.y;
          spring.vx = spring.vy = 0;
          state.live.set(moving.id, spring);
        }
      }
      for (const [id, spring] of state.live) {
        if (settle && id !== moving?.id) {
          spring.x = spring.tx;
          spring.y = spring.ty;
          spring.vx = spring.vy = 0;
          state.live.delete(id);
        }
        const token = tokens.current.get(id);
        if (token) token.style.transform = translate(spring);
      }
      paintMap(
        ctx,
        camera.get(),
        size,
        nodes,
        edges,
        index,
        palette,
        state.live,
        compact,
        moving?.id,
        frames,
      );
    };
    const tick = (now: number) => {
      frame = 0;
      const moving = state.live.size > 0 && advance(state, now, drag.current?.id);
      render(!moving);
      if (moving) frame = requestAnimationFrame(tick);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const syncViewport = () => {
      const view = camera.get();
      overlay.style.transform =
        "translate(" + view.x + "px," + view.y + "px) scale(" + view.zoom + ")";
      if (virtual) {
        const min = Math.floor(-view.y / view.zoom / 512) * 512 - 512,
          max = Math.ceil((size.height - view.y) / view.zoom / 512) * 512 + 512;
        setRange((prev) => (prev.min === min && prev.max === max ? prev : { min, max }));
      }
    };
    const snap = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      render(true);
    };
    reduced?.addEventListener?.("change", snap);
    const unsubscribe = camera.subscribe(() => {
      syncViewport();
      render(false);
    });
    draw.current = schedule;
    syncViewport();
    render(!animate);
    const activeSprings =
      state.live.size - (drag.current && state.live.has(drag.current.id) ? 1 : 0);
    if (activeSprings > 0) schedule();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      reduced?.removeEventListener?.("change", snap);
    };
  }, [
    camera,
    size,
    nodes,
    edges,
    frames,
    index,
    compact,
    virtual,
    animateNodes,
    animationScopeKey,
  ]);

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
    if (!index.byId.has(key)) {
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
  }, [index]);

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

  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const hit = (p: XYPosition) => {
    const v = camera.get();
    return index.hit((p.x - v.x) / v.zoom, (p.y - v.y) / v.zoom, motion.current.live);
  };
  const pinch = () => {
    const [a, b] = pointers.current.values();
    if (!a || !b) return null;
    return {
      start: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  };
  const release = (drop: boolean) => {
    const moving = drag.current;
    if (!moving) return;
    const { id, x, y } = moving;
    const spring = motion.current.springs.get(id);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (spring) {
      spring.vx = spring.vy = 0;
      if (drop || (animateNodes && !reduced)) {
        spring.x = x;
        spring.y = y;
        motion.current.live.set(id, spring);
        motion.current.retargeted = performance.now();
      } else {
        spring.x = spring.tx;
        spring.y = spring.ty;
        motion.current.live.delete(id);
      }
      const token = tokens.current.get(id);
      if (token) token.style.transform = translate(spring);
    }
    drag.current = null;
    setDragging(null);
    if (drop) onDropNode(id, { x, y });
    draw.current();
  };
  const finish = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    const next = pointers.current.values().next().value;
    gesture.current = next ? { start: next, view: camera.get(), distance: 0, moved: true } : null;
    release(e.type === "pointerup");
    suppress.current = !!g?.moved;
  };
  return (
    <div
      className="group/canvas absolute inset-0 touch-none overflow-hidden bg-background"
      data-slot="learn-map"
      data-testid="learn-skill-tree-canvas"
      data-lod={learnSkillTreeLod(zoom)}
      data-route-mode={routeActive ? "route" : "full"}
      onPointerLeave={() => {
        if (compact && !gesture.current) nodes[0]?.onHover(null);
      }}
      onPointerDown={(e) => {
        suppress.current = false;
        if (
          e.button !== 0 ||
          !(e.target instanceof Element) ||
          e.target.closest("button:not([data-node-key]), [data-connected-course-control]")
        )
          return;
        const p = point(e);
        pointers.current.set(e.pointerId, p);
        const pair = pinch();
        if (pair) release(true);
        const target = e.target.closest<HTMLElement>("[data-node-key]")?.dataset.nodeKey;
        const data = target ? index.byId.get(target) : hit(p);
        let node: Drag | undefined;
        if (data?.graph && data.draggable !== false) {
          const id = data.id;
          const { x, y } = motion.current.live.get(id) ?? data.entry;
          node = { id, x, y };
        }
        gesture.current = pair
          ? { ...pair, view: camera.get(), moved: true }
          : { start: p, view: camera.get(), node, distance: 0, moved: false };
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
        g.moved = true;
        if (g.node) {
          const { id, x, y } = g.node;
          const pos = { id, x: x + dx / g.view.zoom, y: y + dy / g.view.zoom };
          if (!drag.current) setDragging(id);
          drag.current = pos;
          draw.current();
        } else move({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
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
          const b = e.currentTarget.getBoundingClientRect();
          const token = hit({ x: e.clientX - b.left, y: e.clientY - b.top });
          if (token) {
            e.stopPropagation();
            onMenu(e, token.id);
          }
        }}
        className="absolute inset-0 size-full"
        aria-hidden="true"
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          hit({ x: e.clientX - b.left, y: e.clientY - b.top })?.onSelect();
        }}
        onDoubleClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          hit({ x: e.clientX - b.left, y: e.clientY - b.top })?.onOpen();
        }}
      />
      <div
        ref={layer}
        data-map-layer=""
        className="pointer-events-none absolute left-0 top-0 origin-top-left"
      >
        {worldOverlay}
        {nodes.map((data) => {
          const { id, entry, selected, spotlight } = data;
          const moving = id === dragging;
          if (
            keyboardNode !== id &&
            !moving &&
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
                onClick={data.onSelect}
              >
                {entry.node.title}
              </button>
            );
          }
          return (
            <div
              key={id}
              data-id={id}
              data-course={data.courseSourceId ?? undefined}
              data-map-node=""
              ref={(el) => {
                if (!el) {
                  tokens.current.delete(id);
                  return;
                }
                tokens.current.set(id, el);
                const pos = motion.current.live.get(id);
                if (pos) el.style.transform = translate(pos);
                if (pendingFocus.current === id) {
                  pendingFocus.current = null;
                  el.querySelector<HTMLElement>("button[data-node-key]")?.focus({
                    preventScroll: true,
                  });
                }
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
                transform: translate(entry),
                zIndex: moving ? 3 : spotlight ? 2 : selected ? 1 : 0,
              }}
            >
              <SkillTokenNode data={data} dragging={moving} zoom={zoom} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
function translate(p: XYPosition) {
  return "translate(" + p.x + "px," + p.y + "px)";
}
