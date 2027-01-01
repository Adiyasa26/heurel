import { LEARN_OWN_ISLAND } from "./learnMapScene";
import { boxesTouch, type LearnTerrainBox } from "./learnMapTerrain";

/** One course's elements in the overlay; each is shown only where there is room for it. */
interface IslandElements {
  readonly title: HTMLElement | undefined;
  readonly edge: HTMLElement | undefined;
  readonly show: HTMLElement | undefined;
}

export interface LearnMapOverlayFrame {
  readonly size: { readonly width: number; readonly height: number };
  readonly insetRight: number;
  readonly islands: ReadonlyArray<{
    readonly id: string;
    /** The coast on screen. */
    readonly box: LearnTerrainBox;
    /** Middle of the name on screen; absent when the names left no room for it. */
    readonly name: { readonly x: number; readonly y: number } | undefined;
  }>;
  readonly lessons: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly radius: number;
  }>;
  readonly labels: ReadonlyArray<LearnTerrainBox>;
  /** Something is pointed at, so the names step back with the land. */
  readonly quiet: boolean;
  /** Index in `lessons` of the one pointed at, or -1. */
  readonly pointed: number;
}

const MARGIN = 6;

/**
 * Puts course names, their edge pills and "Show lessons" where they fit, straight on the elements:
 * this runs with every step of the camera.
 */
export function createLearnMapOverlay(host: HTMLElement) {
  const byKind = (kind: string) =>
    new Map(
      [...host.querySelectorAll<HTMLElement>(`[data-island-${kind}]`)].map((element) => [
        element.getAttribute(`data-island-${kind}`)!,
        element,
      ]),
    );
  const titles = byKind("title");
  const edges = byKind("edge");
  const shows = byKind("show");
  const corners = [...host.querySelectorAll<HTMLElement>("[data-map-corner]")];
  const back = host.querySelector<HTMLElement>("[data-map-back]");
  const tip = host.querySelector<HTMLElement>("[data-lesson-tip]");
  const sizes = new Map<HTMLElement, { readonly width: number; readonly height: number }>();
  const sizeOf = (element: HTMLElement) => {
    let size = sizes.get(element);
    if (!size) {
      size = { width: element.offsetWidth, height: element.offsetHeight };
      sizes.set(element, size);
    }
    return size;
  };
  const hide = (element: HTMLElement | undefined) => {
    if (element && element.style.visibility !== "hidden") element.style.visibility = "hidden";
  };

  return (frame: LearnMapOverlayFrame) => {
    const right = frame.size.width - frame.insetRight;
    const { height } = frame.size;
    const taken: LearnTerrainBox[] = [...frame.labels];
    const visible = frame.islands.map(
      ({ box }) => box[2] > 24 && box[0] < right - 24 && box[3] > 24 && box[1] < height - 24,
    );
    if (back) {
      const hidden = frame.islands.length === 0 || visible.some(Boolean);
      if (back.hidden !== hidden) {
        back.hidden = hidden;
        for (const corner of corners) sizes.delete(corner);
      }
    }
    let cornerRight = 0;
    let cornerBottom = 0;
    for (const corner of corners) {
      const { width, height: tall } = sizeOf(corner);
      if (width === 0) continue;
      const bottom = corner.dataset.mapCorner === "bottom";
      if (!bottom) {
        cornerRight = width + 34;
        cornerBottom = tall + 24;
      }
      taken.push(
        bottom ? [0, height - tall - 20, width + 20, height] : [0, 0, width + 20, tall + 20],
      );
    }
    const fits = (box: LearnTerrainBox) =>
      box[0] >= MARGIN &&
      box[1] >= MARGIN &&
      box[2] <= right - MARGIN &&
      box[3] <= height - MARGIN &&
      !taken.some((other) => boxesTouch(box, other));
    const put = (element: HTMLElement, x: number, y: number) => {
      const { width, height: tall } = sizeOf(element);
      element.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
      element.style.visibility = "visible";
      taken.push([x - 6, y - 5, x + width + 6, y + tall + 5]);
    };

    const coversLesson = (x: number, y: number, width: number, tall: number) =>
      frame.lessons.some(
        (lesson) =>
          lesson.x > x - lesson.radius - 6 &&
          lesson.x < x + width + lesson.radius + 6 &&
          lesson.y > y - lesson.radius - 6 &&
          lesson.y < y + tall + lesson.radius + 6,
      );

    const named = new Set<string>();
    const elements = (id: string): IslandElements => ({
      title: titles.get(id),
      edge: edges.get(id),
      show: shows.get(id),
    });
    frame.islands.forEach(({ id, box, name }, index) => {
      const { title, show } = elements(id);
      if (show) {
        const { width, height: tall } = sizeOf(show);
        const x = (box[0] + box[2] - width) / 2;
        const y = (box[1] + box[3] - tall) / 2;
        if (visible[index] && fits([x, y, x + width, y + tall])) put(show, x, y);
        else hide(show);
      }
      if (!title) return;
      if (!name || !visible[index]) return hide(title);
      const { width, height: tall } = sizeOf(title);
      const wanted = name.x - width / 2;
      const top = name.y - 10;
      const shift = Math.max(MARGIN, Math.min(right - MARGIN - width, wanted));
      // A half hidden island keeps its name on the part that shows.
      const places = shift + width > box[0] && shift < box[2] ? [wanted, shift] : [wanted];
      // Beside the buttons above the map, when those took the place above the island.
      if (cornerRight > 0 && top < cornerBottom && cornerRight < box[2]) places.push(cornerRight);
      for (const x of places)
        for (let up = 0; up <= 36; up += 6) {
          if (!fits([x, top - up, x + width, top - up + tall])) continue;
          if (x !== wanted && coversLesson(x, top - up, width, tall)) continue;
          put(title, x, top - up);
          title.style.opacity = frame.quiet ? "0.72" : "1";
          named.add(id);
          return;
        }
      hide(title);
    });

    const middleX = right / 2;
    const middleY = height / 2;
    frame.islands.forEach(({ id, box, name }, index) => {
      const { edge } = elements(id);
      if (!edge) return;
      const toX = (box[0] + box[2]) / 2;
      const toY = (box[1] + box[3]) / 2;
      const inside = toX > 0 && toX < right && toY > 0 && toY < height;
      // An island in sight still gets its pill when its name lies past the end of the map.
      const nameInSight = name && name.y > 0 && name.y < height - 24;
      if (named.has(id) || (visible[index] && (id === LEARN_OWN_ISLAND || (inside && nameInSight))))
        return hide(edge);
      const { width, height: tall } = sizeOf(edge);
      const dx = toX - middleX;
      const dy = toY - middleY;
      const reachX = right / 2 - 12 - width / 2;
      const reachY = height / 2 - 10 - tall / 2;
      const part = Math.min(1, reachX / (Math.abs(dx) || 1e-6), reachY / (Math.abs(dy) || 1e-6));
      const idealX = middleX + dx * part - width / 2;
      const idealY = middleY + dy * part - tall / 2;
      let best: { x: number; y: number; cost: number } | null = null;
      const consider = (x: number, y: number) => {
        let cost = (x - idealX) ** 2 + (y - idealY) ** 2;
        if (best && cost >= best.cost) return;
        if (!fits([x, y, x + width, y + tall])) return;
        if (coversLesson(x, y, width, tall)) cost += 60_000;
        if (!best || cost < best.cost) best = { x, y, cost };
      };
      consider(idealX, idealY);
      for (let y = 10; y < height - tall - 7; y += 9) {
        consider(12, y);
        consider(right - width - 12, y);
      }
      for (let x = 12; x < right - width - 7; x += 10) {
        consider(x, 10);
        consider(x, height - tall - 10);
      }
      const place = best as { x: number; y: number } | null;
      if (!place) return hide(edge);
      put(edge, place.x, place.y);
      const angle = Math.atan2(toY - place.y - tall / 2, toX - place.x - width / 2);
      edge.style.setProperty("--course-direction", `${angle}rad`);
    });

    const lesson = frame.lessons[frame.pointed];
    if (!tip || !lesson) return;
    const { width, height: tall } = sizeOf(tip);
    const { x, y } = lesson;
    const gap = lesson.radius + 14;
    const spots = [0, 24, 48, 80, 120]
      .flatMap((off) => [
        [x + gap + off, y - tall / 2],
        [x - gap - width - off, y - tall / 2],
        [x - width / 2, y - gap - tall - off],
        [x - width / 2, y + gap + off],
        [x + gap + off, y - tall],
        [x - gap - width - off, y - tall],
      ])
      .map(([left, up]): readonly [number, number] => [
        Math.max(8, Math.min(right - width - 8, left!)),
        Math.max(8, Math.min(height - tall - 8, up!)),
      ]);
    const beside = ([left, up]: readonly [number, number]) =>
      left > x || left + width < x || up > y || up + tall < y;
    const place =
      spots.find(
        ([left, up]) =>
          beside([left, up]) &&
          !coversLesson(left, up, width, tall) &&
          fits([left - 3, up - 3, left + width + 3, up + tall + 3]),
      ) ??
      spots.find(
        ([left, up]) =>
          beside([left, up]) && fits([left - 3, up - 3, left + width + 3, up + tall + 3]),
      ) ??
      spots.find(beside) ??
      spots[0]!;
    put(tip, ...place);
  };
}
