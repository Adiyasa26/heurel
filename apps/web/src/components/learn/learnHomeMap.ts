import { observeResize } from "~/lib/observeResize";
import { learnIslandMark } from "./learnMapTerrain";
import type { LearnIslandFrame } from "./learnIslandPaint";
import type { LearnIslandJob } from "./learnIslandPicture";
import {
  learnIslandPictureKey,
  paintLearnIslandOnce,
  readLearnIslandPicture,
} from "./learnIslandPictures";
import type { LearnTerrainBox } from "./learnMapTerrain";
import { boxesTouch } from "./learnMapTerrain";

// React draws the islands, names and flags once. What changes while the map moves is written here,
// one transform a frame, so no render and no painting stands between the pointer and the picture.
// Elements are found by `data-island` and `data-flag` (the item's key), and inside an island by
// `data-map="picture"` (an <img>) and `data-map="name"`.

export interface LearnHomeItem {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly frame: LearnIslandFrame;
  readonly picture: LearnIslandJob;
  /** On the overview: its color, or quiet for an island that is not a course yet. */
  readonly mark: "course" | "current" | "quiet" | "free";
}

export interface LearnHomeView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface LearnHomeMapElements {
  readonly map: HTMLElement;
  readonly world: HTMLElement;
  readonly flags: HTMLElement;
  /** Covers the map while it is dragged. A new cursor on the map itself would restyle every island. */
  readonly grip: HTMLElement;
  readonly overview: HTMLElement;
  readonly overviewCanvas: HTMLCanvasElement;
  readonly overviewFrame: HTMLElement;
  /** Shows the zoom in percent. */
  readonly percent: () => HTMLElement | null;
  /** What lies over the map, such as the panels. Names and flags keep clear of them. */
  readonly covers: () => Iterable<Element>;
}

type Level = "far" | "middle" | "near" | "close";

interface Placed {
  item: LearnHomeItem;
  halfHeight: number;
  readonly island: HTMLElement;
  readonly picture: HTMLImageElement | null;
  readonly name: HTMLElement | null;
  pictureKey: string;
  requested?: LearnIslandJob;
  isNameHidden: boolean;
}

interface Flag {
  readonly key: string;
  readonly element: HTMLElement;
  /** At its island, and at the edge when the island is out of view. */
  readonly width: number;
  readonly awayWidth: number;
  isAway: boolean | undefined;
  placedWidth?: number;
}

const MAX_ZOOM = 1.95;
/** The map counts as resting after this long. Names find new places then, and not before. */
const REST_MS = 165;
const PERCENT_MS = 100;
const DRAG_START = 5;
const FLAG_HEIGHT = 31;
/** Up to this many islands are shown all at once, and larger. */
const SPARSE = 6;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Where the learner left each map, until the app closes. */
const leftAt = new Map<string, LearnHomeView>();

/** The course to resume, from last time: the library says which one it is only after the map is there. */
const startStorageKey = (environmentId: string) => `heurel:learn:home-start:${environmentId}`;
const readStart = (environmentId: string) => {
  try {
    return window.localStorage.getItem(startStorageKey(environmentId)) ?? undefined;
  } catch {
    return undefined;
  }
};
const saveStart = (environmentId: string, key: string) => {
  try {
    window.localStorage.setItem(startStorageKey(environmentId), key);
  } catch {
    // Without storage the map opens on its first course until the library answers.
  }
};

export const isSparseLearnHome = (islands: number): boolean => islands <= SPARSE;

export function createLearnHomeMap(
  environmentId: string,
  elements: LearnHomeMapElements,
  onPick: (key: string) => void,
) {
  const { flags: flagLayer, grip, map, overview, overviewCanvas, overviewFrame, world } = elements;
  const controller = new AbortController();
  const { signal } = controller;
  let placed: Placed[] = [];
  let flags: Flag[] = [];
  let startKey = readStart(environmentId);
  let covers: LearnTerrainBox[] = [];
  let width = map.clientWidth;
  let height = map.clientHeight;
  let overviewRight = 58;
  let overviewBottom = 12;
  let bounds = { left: 0, top: 0, right: 0, bottom: 0 };
  let camera = { x: 0, y: 0, zoom: 1 };
  let hasView = false;
  // The saved islands can arrive before the library tells us which course to resume.
  let followStart = !leftAt.has(environmentId);
  let level: Level | undefined;
  let nameScale = 0;
  let frame = 0;
  let rest: ReturnType<typeof setTimeout> | undefined;
  let percentAt = 0;
  let mini = { width: 0, height: 0, scale: 1, x: 0, y: 0 };
  let beforeList: typeof camera | undefined;
  let focused: string | undefined;

  const isSparse = () => isSparseLearnHome(placed.length);
  const landWidth = () => bounds.right - bounds.left + 290;
  const landHeight = () => bounds.bottom - bounds.top + 312;
  const middle = () => ({
    x: (bounds.left + bounds.right) / 2,
    y: (bounds.top + bounds.bottom) / 2 + 7,
  });
  /** What the panels at the top leave free. */
  const roomTop = () => (width < 890 ? Math.min(100, height * 0.18) : Math.min(56, height * 0.12));
  const wholeZoom = () =>
    Math.min((width - 38) / landWidth(), (height - roomTop() - 50) / landHeight(), 1.31);
  const centered = (point: { readonly x: number; readonly y: number }, zoom: number) => ({
    x: width / 2 - point.x * zoom,
    y: (height + roomTop()) / 2 - point.y * zoom,
    zoom,
  });
  const showsAllAtStart = () => isSparse() && wholeZoom() >= 0.5;
  const startZoom = () =>
    showsAllAtStart() ? Math.min(wholeZoom(), 1.23) : clamp(width / 2020, 0.64, 0.76);
  const find = (key: string | undefined) => placed.find(({ item }) => item.key === key);
  const startView = () => {
    const start = find(startKey) ?? placed[0];
    return centered(showsAllAtStart() || !start ? middle() : start.item, startZoom());
  };

  const loadPicture = (one: Placed) => {
    const { picture } = one.item;
    if (one.requested === picture) return;
    one.requested = picture;
    const key = learnIslandPictureKey(picture);
    if (one.pictureKey === key || !one.picture) return;
    one.pictureKey = key;
    const image = one.picture;
    const show = (url: string | undefined) => {
      if (one.pictureKey !== key) return;
      // Without its picture, the island still shows its name.
      image.toggleAttribute("data-failed", url === undefined);
      if (url !== undefined) image.src = url;
    };
    const known = readLearnIslandPicture(key);
    if (known !== undefined) show(known);
    else void paintLearnIslandOnce(picture).then(show);
  };

  const showPercent = (isResting: boolean) => {
    const element = elements.percent();
    const now = performance.now();
    // New text costs a layout, so it follows a moving map only ten times a second.
    if (!element || (!isResting && now - percentAt < PERCENT_MS)) return;
    const text = `${Math.round(camera.zoom * 100)}%`;
    percentAt = now;
    // Only the letters change: a new text node makes the `:has()` rules around the map match again.
    const letters = element.firstChild;
    if (!letters) element.textContent = text;
    else if (letters.nodeValue !== text) letters.nodeValue = text;
  };

  const scaleLabels = () => {
    if (!beforeList) return;
    for (const label of world.querySelectorAll<HTMLElement>('[data-map="labels"] > span')) {
      label.style.scale = String(clamp(0.85 / camera.zoom, 0.6, 2.5));
    }
  };
  const scaleNames = () => {
    const { zoom } = camera;
    const sparse = isSparse();
    const next: Level =
      zoom < (sparse ? 0.36 : 0.435)
        ? "far"
        : zoom < 0.575
          ? "middle"
          : zoom < 0.93
            ? "near"
            : "close";
    if (next !== level) {
      level = next;
      // Far away the names only hide. Their size stays, because a new one lays out all of them.
      if (next === "far") world.dataset.far = "";
      else {
        delete world.dataset.far;
        world.dataset.level = next;
      }
    }
    const scale = clamp(1 / zoom, 0.66, sparse ? 1.74 : 1.65);
    scaleLabels();
    if (scale === nameScale) return;
    nameScale = scale;
    // A variable on the map would restyle every element in it.
    for (const { name } of placed) {
      if (name) name.style.transform = `scale(${scale.toFixed(3)}) translateX(-50%)`;
    }
  };

  /** Beside its island while that is in view, else at the edge where the island is. */
  const placeFlag = (flag: Flag, taken: LearnTerrainBox[]) => {
    const one = find(flag.key);
    if (!one) return;
    const { zoom } = camera;
    const x = camera.x + one.item.x * zoom;
    const y = camera.y + one.item.y * zoom;
    const isFree = (left: number, top: number, wide: number, margin: number) =>
      !taken.some((box) =>
        boxesTouch(
          [left - margin, top - margin, left + wide + margin, top + FLAG_HEIGHT + margin],
          box,
        ),
      );
    let wide = Math.min(flag.width, width - 22);
    let left = x - wide / 2;
    let top = y - one.halfHeight * 0.89 * zoom - 34;
    const isAway =
      x < 30 ||
      x > width - 30 ||
      y < 18 ||
      y > height - 14 ||
      left < 5 ||
      left + wide > width - 5 ||
      top < 8 ||
      top > height - 40 ||
      !isFree(left, top, wide, 3);
    if (isAway) {
      wide = Math.min(flag.awayWidth, width - 22);
      left = clamp(x - wide / 2, 12, width - wide - 12);
      top = clamp(top, 12, height - 44);
      if (x < 60) left = 12;
      else if (x > width - 60) left = width - wide - 12;
      else if (y > height - 14) top = height - 44;
      else if (y < 18) top = 12;
      const wanted = { left, top };
      const inner = Math.min(left, width - overviewRight - 12 - wide);
      search: for (let away = 0; away < height; away += 7) {
        for (const tryTop of [wanted.top - away, wanted.top + away]) {
          if (tryTop < 8 || tryTop > height - 39) continue;
          for (const tryLeft of [wanted.left, inner, (covers[0]?.[2] ?? 0) + 6]) {
            if (tryLeft < 8 || tryLeft + wide > width - 8 || !isFree(tryLeft, tryTop, wide, 5))
              continue;
            left = tryLeft;
            top = tryTop;
            break search;
          }
        }
      }
    }
    if (flag.isAway !== isAway || flag.placedWidth !== wide) {
      flag.placedWidth = wide;
      flag.isAway = isAway;
      flag.element.toggleAttribute("data-away", isAway);
      flag.element.style.width = `${wide}px`;
    }
    flag.element.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0)`;
    taken.push([left - 3, top - 4, left + wide + 3, top + (isAway ? 34 : 46)]);
  };

  /** Names never cover each other, a flag or a panel. What has no room hides until there is some. */
  const placeNames = (isResting: boolean, taken: ReadonlyArray<LearnTerrainBox>) => {
    const { zoom } = camera;
    const sparse = isSparse();
    const names: LearnTerrainBox[] = [];
    const unpainted: { one: Placed; away: number }[] = [];
    for (const one of placed) {
      const x = one.item.x * zoom + camera.x;
      const y = one.item.y * zoom + camera.y;
      if (x < -190 || x > width + 190 || y < -235 || y > height + 190) continue;
      const isNew = one.pictureKey === "";
      if (isNew) unpainted.push({ one, away: Math.hypot(x - width / 2, y - height / 2) });
      else loadPicture(one);
      if (level === "far" || !one.name) continue;
      const top = y + (one.halfHeight - 1) * zoom;
      const half =
        (level === "middle" ? 68 : sparse ? (width < 890 ? 82 : 104) : 90) * zoom * nameScale;
      const box: LearnTerrainBox = [
        x - half,
        top,
        x + half,
        top + (level === "middle" ? 39 : 48) * zoom * nameScale,
      ];
      const edge = Math.min(half, 64);
      const isHidden =
        top < 1 ||
        top > height - 19 ||
        x < edge ||
        x > width - edge ||
        taken.some((other) => boxesTouch(box, other)) ||
        names.some((other) => boxesTouch(box, other));
      if (isHidden !== one.isNameHidden && (isResting || isNew)) {
        one.name.style.visibility = isHidden ? "hidden" : "";
        one.isNameHidden = isHidden;
      }
      if (!isHidden) names.push(box);
    }
    for (const { one } of unpainted.sort((a, b) => a.away - b.away)) loadPicture(one);
  };

  const placeOverviewFrame = () => {
    const { zoom } = camera;
    const isNeeded =
      height > 430 &&
      width > 2 * (mini.width + overviewRight) &&
      placed.length > 1 &&
      (landWidth() * zoom > width + 3 || landHeight() * zoom > height + 5);
    if (overview.hidden === isNeeded) overview.hidden = !isNeeded;
    if (!isNeeded) return;
    const left = clamp(mini.x - (camera.x / zoom) * mini.scale, 0, mini.width);
    const top = clamp(mini.y - (camera.y / zoom) * mini.scale, 0, mini.height);
    const right = clamp(mini.x + ((width - camera.x) / zoom) * mini.scale, 0, mini.width);
    const bottom = clamp(mini.y + ((height - camera.y) / zoom) * mini.scale, 0, mini.height);
    overviewFrame.style.transform = `translate3d(${left}px,${top}px,0) scale(${right - left},${bottom - top})`;
  };

  const paint = (isResting: boolean) => {
    if (placed.length === 0 || width === 0) return;
    const { zoom } = camera;
    camera.x = clamp(camera.x, width * 0.4 - bounds.right * zoom, width * 0.6 - bounds.left * zoom);
    camera.y = clamp(
      camera.y,
      height * 0.36 - bounds.bottom * zoom,
      height * 0.64 - bounds.top * zoom,
    );
    // Whole pixels, or Chrome draws the names again in every frame.
    world.style.transform = `translate3d(${Math.round(camera.x)}px,${Math.round(camera.y)}px,0) scale(${zoom})`;
    if (isResting) scaleNames();
    showPercent(isResting);
    placeOverviewFrame();
    const taken = [...covers];
    if (!overview.hidden) {
      taken.push([
        width - mini.width - overviewRight - 12,
        height - mini.height - overviewBottom - 12,
        width,
        height,
      ]);
    }
    if (!beforeList) for (const flag of flags) placeFlag(flag, taken);
    placeNames(isResting, taken);
    if (!beforeList) leftAt.set(environmentId, { ...camera });
    if (isResting) return;
    clearTimeout(rest);
    rest = setTimeout(() => paint(true), REST_MS);
  };
  const redraw = () => {
    followStart = false;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      paint(false);
    });
  };
  const show = (view: LearnHomeView) => {
    camera = { ...view };
    paint(true);
  };
  const zoomBy = (factor: number, x = width / 2, y = height / 2) => {
    const zoom = clamp(camera.zoom * factor, Math.min(wholeZoom(), 0.4), MAX_ZOOM);
    const change = zoom / camera.zoom;
    camera = { x: x - (x - camera.x) * change, y: y - (y - camera.y) * change, zoom };
    redraw();
  };
  const focusIsland = (one: Placed) =>
    one.island.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  const goTo = (key: string, options: { readonly focus?: boolean } = {}) => {
    const one = find(key);
    if (!one) return;
    followStart = false;
    focused = key;
    show(centered(one.item, Math.max(startZoom(), camera.zoom)));
    if (options.focus) focusIsland(one);
  };

  const isInView = ({ item }: Placed, sides: number, ends: number) => {
    const x = item.x * camera.zoom + camera.x;
    const y = item.y * camera.zoom + camera.y;
    return x > sides && x < width - sides && y > ends && y < height - ends;
  };
  const step = (right: number, down: number) => {
    const from = find(focused) ?? find(startKey) ?? placed[0];
    if (!from) return;
    let best: Placed | undefined;
    let lowest = Infinity;
    for (const one of placed) {
      const x = one.item.x - from.item.x;
      const y = one.item.y - from.item.y;
      const ahead = x * right + y * down;
      const cost = ahead + 2 * Math.abs(x * down - y * right);
      if (ahead > 35 && cost < lowest) {
        lowest = cost;
        best = one;
      }
    }
    if (!best) return;
    if (isInView(best, 125, 145)) {
      focused = best.item.key;
      focusIsland(best);
    } else goTo(best.item.key, { focus: true });
  };

  const measure = () => {
    width = map.clientWidth;
    height = map.clientHeight;
    const origin = map.getBoundingClientRect();
    const style = getComputedStyle(overview);
    overviewRight = Number.parseFloat(style.right);
    overviewBottom = Number.parseFloat(style.bottom);
    covers = [...elements.covers()].map((element) => {
      const box = element.getBoundingClientRect();
      return [
        box.left - origin.left - 4,
        box.top - origin.top,
        box.right - origin.left + 4,
        box.bottom - origin.top + 4,
      ];
    });
  };

  const drawOverview = () => {
    const isSmall = width < 890;
    const wide = isSmall ? 124 : 164;
    const scale = Math.min((wide - 12) / landWidth(), (isSmall ? 72 : 96) / landHeight());
    const high = Math.ceil(scale * landHeight() + 12);
    const center = middle();
    mini = {
      width: wide,
      height: high,
      scale,
      x: wide / 2 - center.x * scale,
      y: high / 2 - center.y * scale,
    };
    overviewCanvas.width = wide * 2;
    overviewCanvas.height = high * 2;
    overviewCanvas.style.width = `${wide}px`;
    overviewCanvas.style.height = `${high}px`;
    const ctx = overviewCanvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(2, 2);
    const radius = clamp(scale * 66, 1.65, 4.2);
    for (const { item } of placed) {
      const { dark, muted, primary } = item.picture.inks;
      ctx.beginPath();
      ctx.ellipse(
        mini.x + item.x * scale,
        mini.y + item.y * scale,
        radius,
        radius * 0.84,
        0,
        0,
        Math.PI * 2,
      );
      if (item.mark === "free") {
        ctx.strokeStyle = muted;
        ctx.stroke();
        continue;
      }
      ctx.fillStyle =
        item.mark === "current"
          ? primary
          : item.mark === "quiet"
            ? muted
            : learnIslandMark(item.picture.sketch.color, dark);
      ctx.fill();
    }
  };

  const measureFlags = () => {
    const elementsOfFlags = [...flagLayer.querySelectorAll<HTMLElement>("[data-flag]")];
    // An open list hides the flags, and what is hidden has no width.
    const wasHidden = flagLayer.hidden;
    flagLayer.hidden = false;
    for (const element of elementsOfFlags) {
      element.style.width = "";
      element.removeAttribute("data-away");
    }
    const widths = elementsOfFlags.map((element) => element.offsetWidth);
    for (const element of elementsOfFlags) element.setAttribute("data-away", "");
    flags = elementsOfFlags.map((element, index) => ({
      key: element.dataset.flag!,
      element,
      width: Math.min(242, widths[index]! + 12),
      awayWidth: Math.min(282, element.offsetWidth + 12),
      isAway: undefined,
    }));
    flagLayer.hidden = wasHidden;
  };

  const resize = () => {
    const before = { width, height };
    const wasAtStart =
      hasView && showsAllAtStart() && (width !== map.clientWidth || height !== map.clientHeight);
    const beforeRight = overviewRight;
    measure();
    if (width === 0 || placed.length === 0) return;
    if (overviewRight !== beforeRight) measureFlags();
    drawOverview();
    if (!hasView) {
      hasView = true;
      show(leftAt.get(environmentId) ?? startView());
    } else if (wasAtStart && showsAllAtStart()) show(startView());
    else {
      show({
        ...camera,
        x: camera.x + (width - before.width) / 2,
        y: camera.y + (height - before.height) / 2,
      });
    }
  };

  const pointers = new Map<number, { x: number; y: number }>();
  let drag: { x: number; y: number; view: LearnHomeView; distance: number } | undefined;
  let hasMoved = false;
  const gestureOf = () => {
    const points = [...pointers.values()];
    const first = points[0]!;
    const second = points[1] ?? first;
    return {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      distance: Math.hypot(first.x - second.x, first.y - second.y),
    };
  };
  const startDrag = () => {
    drag = pointers.size > 0 ? { ...gestureOf(), view: { ...camera } } : undefined;
  };
  map.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || flagLayer.contains(event.target as Node)) return;
      if (overview.contains(event.target as Node)) return;
      if (pointers.size === 0) hasMoved = false;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      startDrag();
    },
    { signal },
  );
  map.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || !pointers.has(event.pointerId)) return;
      if (event.buttons === 0) {
        endPointer(event);
        return;
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const now = gestureOf();
      if (
        !hasMoved &&
        Math.hypot(now.x - drag.x, now.y - drag.y) <= DRAG_START &&
        pointers.size < 2
      )
        return;
      if (!hasMoved) {
        hasMoved = true;
        grip.hidden = false;
      }
      for (const id of pointers.keys()) {
        if (!grip.hasPointerCapture(id)) grip.setPointerCapture(id);
      }
      const { view } = drag;
      const zoom = clamp(
        view.zoom * (drag.distance > 0 && now.distance > 0 ? now.distance / drag.distance : 1),
        Math.min(wholeZoom(), 0.4),
        MAX_ZOOM,
      );
      const box = map.getBoundingClientRect();
      const change = zoom / view.zoom;
      camera = {
        x: now.x - box.left - (drag.x - box.left - view.x) * change,
        y: now.y - box.top - (drag.y - box.top - view.y) * change,
        zoom,
      };
      redraw();
    },
    { signal },
  );
  const endPointer = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    startDrag();
    if (pointers.size === 0) grip.hidden = true;
  };
  map.addEventListener("pointerup", endPointer, { signal });
  map.addEventListener("pointercancel", endPointer, { signal });
  map.addEventListener(
    "click",
    (event) => {
      if (hasMoved && event.detail > 0) {
        event.stopPropagation();
        event.preventDefault();
      }
      hasMoved = false;
    },
    { signal, capture: true },
  );
  map.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      const right = event.deltaX * unit;
      const down = event.deltaY * unit;
      if (event.ctrlKey || event.metaKey) {
        const box = map.getBoundingClientRect();
        // A mouse wheel turns in large steps, a pinch on a touchpad in small ones.
        zoomBy(
          Math.exp(-clamp(down, -60, 60) * 0.006),
          event.clientX - box.left,
          event.clientY - box.top,
        );
        return;
      }
      camera.x -= event.shiftKey && right === 0 ? down : right;
      camera.y -= event.shiftKey && right === 0 ? 0 : down;
      redraw();
    },
    { signal, passive: false },
  );
  map.addEventListener(
    "focusin",
    (event) => {
      const target = event.target as HTMLElement;
      const one = placed.find(({ island }) => island.contains(target));
      if (!one) return;
      followStart = false;
      focused = one.item.key;
      if (target.matches(":focus-visible") && !isInView(one, 92, 126)) goTo(one.item.key);
    },
    { signal },
  );

  let overviewBox: DOMRect | undefined;
  const moveTo = (event: PointerEvent) => {
    if (!overviewBox) return;
    camera = centered(
      {
        x: (event.clientX - overviewBox.left - mini.x) / mini.scale,
        y: (event.clientY - overviewBox.top - mini.y) / mini.scale,
      },
      camera.zoom,
    );
    redraw();
  };
  overview.addEventListener(
    "pointerdown",
    (event) => {
      overviewBox = overviewCanvas.getBoundingClientRect();
      overview.setPointerCapture(event.pointerId);
      moveTo(event);
    },
    { signal },
  );
  overview.addEventListener("pointermove", moveTo, { signal });
  const endOverview = () => {
    overviewBox = undefined;
  };
  overview.addEventListener("pointerup", endOverview, { signal });
  overview.addEventListener("pointercancel", endOverview, { signal });
  flagLayer.addEventListener(
    "click",
    (event) => {
      const element = (event.target as Element).closest<HTMLElement>("[data-flag]");
      if (!element) return;
      const key = element.dataset.flag!;
      // A flag at the edge first brings its island.
      const one = find(key);
      const target = one && centered(one.item, camera.zoom);
      if (
        element.hasAttribute("data-away") &&
        target &&
        (camera.x !== target.x || camera.y !== target.y)
      )
        goTo(key, { focus: true });
      else onPick(key);
    },
    { signal },
  );
  const stopResize = observeResize(map, resize);
  const measureCovers = () => {
    measure();
    paint(true);
  };
  const stopCovers = observeResize([...elements.covers()], measureCovers);

  return {
    /** After React drew `items`. `start` is the island that the map opens on. */
    setItems(items: ReadonlyArray<LearnHomeItem>, start: string | undefined) {
      const before = new Map(placed.map((one) => [one.island, one]));
      const startBefore = find(startKey)?.item;
      const islands = new Map(
        [...world.querySelectorAll<HTMLElement>("[data-island]")].map((element) => [
          element.dataset.island!,
          element,
        ]),
      );
      placed = items.flatMap((item) => {
        const island = islands.get(item.key);
        if (!island) return [];
        const old = before.get(island);
        if (old) {
          old.item = item;
          old.halfHeight = item.frame.height / 2;
          return [old];
        }
        return [
          {
            item,
            island,
            halfHeight: item.frame.height / 2,
            picture: island.querySelector<HTMLImageElement>('img[data-map="picture"]'),
            name: island.querySelector<HTMLElement>('[data-map="name"]'),
            pictureKey: "",
            isNameHidden: false,
          },
        ];
      });
      const startNow = items.find(({ key }) => key === (start ?? startKey));
      const hasStartMoved =
        followStart &&
        startNow !== undefined &&
        (startNow.key !== startBefore?.key ||
          startNow.x !== startBefore.x ||
          startNow.y !== startBefore.y);
      if (start !== undefined && start !== startKey) {
        startKey = start;
        saveStart(environmentId, start);
      }
      if (placed.length === 0) return;
      const xs = placed.map(({ item }) => item.x);
      const ys = placed.map(({ item }) => item.y);
      bounds = {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
      world.toggleAttribute("data-sparse", isSparse());
      measureFlags();
      nameScale = 0;
      level = undefined;
      measure();
      if (width === 0) return;
      drawOverview();
      if (hasView && hasStartMoved && !showsAllAtStart()) show(startView());
      else if (hasView) paint(true);
      else {
        hasView = true;
        show(leftAt.get(environmentId) ?? startView());
      }
    },
    /** What lies over the map has another size or place now. */
    measureCovers,
    highlight(keys: readonly string[] | null, idea: boolean) {
      if (!keys && !beforeList) return;
      flagLayer.hidden = !!keys;
      const lit = new Set(keys);
      for (const { island, item } of placed) {
        const opacity = lit.size && !lit.has(item.key) ? "0.28" : "";
        if (island.style.opacity !== opacity) island.style.opacity = opacity;
      }
      if (!keys) {
        const saved = beforeList;
        beforeList = undefined;
        if (saved) show(saved);
        return;
      }
      beforeList ??= { ...camera };
      if (idea && keys.length) this.showTogether(keys);
      else if (keys.length) {
        const inset = width > 580 ? (covers[0]?.[2] ?? 0) : 0;
        const candidates = placed.filter(({ item }) => lit.has(item.key));
        const distance = ({ item }: Placed) =>
          Math.hypot(
            item.x * camera.zoom + camera.x - (width + inset) / 2,
            item.y * camera.zoom + camera.y - height / 2,
          );
        const nearest = candidates.toSorted((a, b) => distance(a) - distance(b))[0];
        if (nearest && distance(nearest) > Math.min(width - inset, height) * 0.36) {
          const view = centered(nearest.item, camera.zoom);
          show({ ...view, x: view.x + inset / 2 });
        }
      }
      scaleLabels();
    },
    zoomBy,
    showAll() {
      followStart = false;
      show(centered(middle(), wholeZoom()));
    },
    showFullSize: () => zoomBy(1 / camera.zoom),
    showStart() {
      const start = (find(startKey) ?? placed[0])?.item.key;
      if (start !== undefined) goTo(start, { focus: true });
    },
    goTo,
    /** Shows the given places together, such as the courses of one idea. */
    showTogether(keys: ReadonlyArray<string>) {
      const shown = placed.filter(({ item }) => keys.includes(item.key));
      if (shown.length === 0) return;
      const xs = shown.map(({ item }) => item.x);
      const ys = shown.map(({ item }) => item.y);
      const [left, right] = [Math.min(...xs), Math.max(...xs)];
      const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
      const inset = width > 580 ? (covers[0]?.[2] ?? 0) : 0;
      const view = centered(
        { x: (left + right) / 2, y: (top + bottom) / 2 + 30 },
        Math.min(
          1.25,
          (width - inset - 40) / (right - left + 320),
          (height - 80) / (bottom - top + 360),
        ),
      );
      show({ ...view, x: view.x + inset / 2 });
    },
    /** True when the key moved the map. */
    press(key: string): boolean {
      switch (key) {
        case "ArrowRight":
          step(1, 0);
          return true;
        case "ArrowLeft":
          step(-1, 0);
          return true;
        case "ArrowUp":
          step(0, -1);
          return true;
        case "ArrowDown":
          step(0, 1);
          return true;
        default:
          return false;
      }
    },
    destroy() {
      controller.abort();
      stopResize();
      stopCovers();
      cancelAnimationFrame(frame);
      clearTimeout(rest);
    },
  };
}

export type LearnHomeMap = ReturnType<typeof createLearnHomeMap>;
