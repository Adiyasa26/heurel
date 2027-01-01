import type { LearnHomeItem } from "./learnHomeMap";

type Point = readonly [number, number];
type Box = readonly [left: number, top: number, right: number, bottom: number];

export interface LearnIdeaSpot {
  /** The island's key. */
  readonly key: string;
  readonly lesson: number;
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const isInside = ([x, y]: Point, [left, top, right, bottom]: Box) =>
  x > left && x < right && y > top && y < bottom;

/** Where a lesson is on the map of all courses. */
function spotOf({ frame, picture, x, y }: LearnHomeItem, lesson: number): Point {
  const { places } = picture.sketch;
  return [
    x + (places[lesson * 2]! / 100 - frame.x) * frame.unit,
    y + (places[lesson * 2 + 1]! / 100 - frame.y) * frame.unit,
  ];
}

function crosses(from: Point, to: Point, box: Box): boolean {
  let enters = 0;
  let leaves = 1;
  for (const axis of [0, 1] as const) {
    const change = to[axis] - from[axis];
    const low = box[axis];
    const high = box[axis === 0 ? 2 : 3];
    if (Math.abs(change) < 1e-9) {
      if (from[axis] <= low || from[axis] >= high) return false;
      continue;
    }
    const a = (low - from[axis]) / change;
    const b = (high - from[axis]) / change;
    enters = Math.max(enters, Math.min(a, b));
    leaves = Math.min(leaves, Math.max(a, b));
  }
  return leaves - enters > 1e-6;
}

/** The shortest way over the corners of `boxes`, without crossing one. */
function wayAround(from: Point, to: Point, boxes: ReadonlyArray<Box>): ReadonlyArray<Point> | null {
  const walls = boxes.filter((box) => !isInside(from, box) && !isInside(to, box));
  const corners = walls.flatMap(([left, top, right, bottom]): Point[] => [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ]);
  const points: ReadonlyArray<Point> = [
    from,
    to,
    ...corners.filter((corner) => !walls.some((box) => isInside(corner, box))),
  ];
  const cost = points.map(() => Infinity);
  const before = points.map(() => -1);
  const left = new Set(points.keys());
  cost[0] = 0;
  for (;;) {
    let best = -1;
    for (const index of left) {
      if (
        cost[index]! < Infinity &&
        (best < 0 ||
          cost[index]! + distance(points[index]!, to) < cost[best]! + distance(points[best]!, to))
      ) {
        best = index;
      }
    }
    if (best < 0) return null;
    if (best === 1) break;
    left.delete(best);
    for (const index of left) {
      // A turn costs a little, so a way with fewer of them wins.
      const next = cost[best]! + distance(points[best]!, points[index]!) + 24;
      if (
        next < cost[index]! &&
        !walls.some((box) => crosses(points[best]!, points[index]!, box))
      ) {
        cost[index] = next;
        before[index] = best;
      }
    }
  }
  const way: Point[] = [];
  for (let index = 1; index >= 0; index = before[index]!) way.unshift(points[index]!);
  return way;
}

const write = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

function roundPath(way: ReadonlyArray<Point>): string {
  const turns = way.slice(1, -1).map((corner, index) => {
    const towards = (other: Point): Point => {
      const share = Math.min(0.48, 60 / distance(corner, other));
      return [
        corner[0] + (other[0] - corner[0]) * share,
        corner[1] + (other[1] - corner[1]) * share,
      ];
    };
    return `L${write(towards(way[index]!))}Q${write(corner)} ${write(towards(way[index + 2]!))}`;
  });
  return `M${write(way[0]!)}${turns.join("")}L${write(way.at(-1)!)}`;
}

/** Half of the widest name, and the height of two lines with a status. */
const NAME = { half: 106, height: 70 };

/**
 * The line of an idea over the map, in map pixels: each lesson is joined to the nearest one that is
 * joined already, around the other islands and all names. Work it out once, when an idea opens.
 */
export function drawLearnIdea(
  items: ReadonlyArray<LearnHomeItem>,
  spots: ReadonlyArray<LearnIdeaSpot>,
): { readonly path: string; readonly dots: ReadonlyArray<Point> } {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const ends = spots.flatMap(({ key, lesson }) => {
    const item = byKey.get(key);
    return item && lesson * 2 + 1 < item.picture.sketch.places.length
      ? [{ key, at: spotOf(item, lesson) }]
      : [];
  });
  const near = items.filter(({ x, y }) =>
    ends.some(({ at }) => Math.abs(x - at[0]) < 1_100 && Math.abs(y - at[1]) < 900),
  );
  const names = near.map(({ frame, x, y }): Box => {
    const top = y + frame.height / 2;
    return [x - NAME.half, top, x + NAME.half, top + NAME.height];
  });
  const islands = near.map(({ frame, key, x, y }) => ({
    key,
    box: [
      x - frame.width / 2,
      y - frame.height / 2,
      x + frame.width / 2,
      y + frame.height / 2,
    ] as Box,
  }));
  const waiting = ends.slice(1);
  const joined = ends.slice(0, 1);
  const paths: string[] = [];
  while (waiting.length > 0) {
    let pair = { from: joined[0]!, to: waiting[0]!, far: Infinity };
    for (const from of joined) {
      for (const to of waiting) {
        const far = distance(from.at, to.at);
        if (far < pair.far) pair = { from, to, far };
      }
    }
    const { from, to } = pair;
    waiting.splice(waiting.indexOf(to), 1);
    joined.push(to);
    const walls = [
      ...names,
      ...islands.flatMap(({ box, key }) => (key === from.key || key === to.key ? [] : [box])),
    ];
    let way: ReadonlyArray<Point> | null = null;
    for (const room of [22, 14, 7]) {
      way ??= wayAround(
        from.at,
        to.at,
        walls.map(([left, top, right, bottom]) => [
          left - room,
          top - room,
          right + room,
          bottom + room,
        ]),
      );
    }
    paths.push(roundPath(way ?? [from.at, to.at]));
  }
  return { path: paths.join(""), dots: ends.map(({ at }) => at) };
}
