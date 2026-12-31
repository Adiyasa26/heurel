export interface LearnMapPoint {
  readonly x: number;
  readonly y: number;
}

/** Map pixels at 100% zoom for one step between two lessons of a chapter. */
export const LEARN_MAP_UNIT = 150;
/** From an outer lesson's center to the end of its island's shore. */
export const LEARN_ISLAND_SHORE = 1.6 * LEARN_MAP_UNIT;
/** Radius of an island whose lessons are hidden, from its middle to its shore. */
export const LEARN_CLOSED_ISLAND_RADIUS = 1.3 * LEARN_MAP_UNIT + LEARN_ISLAND_SHORE;
const ISLAND_GAP = 0.3 * LEARN_MAP_UNIT;

const CHAPTER_GAP = 1.62;
const CHAPTER_RING = 0.8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export interface LearnIslandLesson {
  readonly id: string;
  readonly chapter: string;
  /** Larger than its neighbours, so it keeps a little more room. */
  readonly main: boolean;
}

interface Placed {
  x: number;
  y: number;
  readonly chapter: number;
  readonly main: boolean;
  readonly fixed: boolean;
}

/**
 * Centers for one course's lessons, in map units: chapters sit around the middle, their lessons
 * close together. The result depends on the lesson list alone, never on the window or on results.
 * Lessons in `previous` stay exactly where they were and only new ones look for a place.
 */
export function layoutLearnIsland(
  lessons: ReadonlyArray<LearnIslandLesson>,
  links: ReadonlyArray<readonly [from: string, to: string]>,
  previous?: ReadonlyMap<string, LearnMapPoint>,
): ReadonlyMap<string, LearnMapPoint> {
  const known = previous ? lessons.filter((lesson) => previous.has(lesson.id)).length : 0;
  const warm = known * 2 >= lessons.length && known > 0;

  const chapterSizes = new Map<string, number>();
  for (const { chapter } of lessons) {
    chapterSizes.set(chapter, (chapterSizes.get(chapter) ?? 0) + 1);
  }
  const chapterIndex = new Map([...chapterSizes.keys()].map((id, index) => [id, index]));
  const weights = [...chapterSizes.values()].map(Math.sqrt);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const ring =
    chapterSizes.size < 2
      ? 0
      : 0.58 * Math.sqrt(lessons.length) * (chapterSizes.size === 2 ? 0.6 : CHAPTER_RING);
  let turn = -2;
  const centers = weights.map((weight) => {
    const width = (weight / totalWeight) * Math.PI * 2;
    const angle = turn + width / 2;
    turn += width;
    return { x: Math.cos(angle) * ring, y: Math.sin(angle) * ring };
  });
  if (warm) {
    const sums = centers.map(() => ({ x: 0, y: 0, count: 0 }));
    let right = -Infinity;
    let middle = 0;
    for (const lesson of lessons) {
      const point = previous!.get(lesson.id);
      if (!point) continue;
      const sum = sums[chapterIndex.get(lesson.chapter)!]!;
      sum.x += point.x;
      sum.y += point.y;
      sum.count += 1;
      right = Math.max(right, point.x);
      middle += point.y / known;
    }
    sums.forEach((sum, index) => {
      if (sum.count > 0) centers[index] = { x: sum.x / sum.count, y: sum.y / sum.count };
      else {
        // A chapter that did not exist before starts beside the island and grows to the right.
        right += CHAPTER_GAP + 0.52 * Math.sqrt([...chapterSizes.values()][index]!);
        centers[index] = { x: right, y: middle };
      }
    });
  }

  const ordinal = new Map<string, number>();
  const placed: Placed[] = lessons.map((lesson) => {
    const chapter = chapterIndex.get(lesson.chapter)!;
    const index = ordinal.get(lesson.chapter) ?? 0;
    ordinal.set(lesson.chapter, index + 1);
    const before = warm ? previous!.get(lesson.id) : undefined;
    const angle = index * GOLDEN_ANGLE + chapter;
    const radius = 0.52 * Math.sqrt(index);
    return {
      x: before?.x ?? centers[chapter]!.x + Math.cos(angle) * radius,
      y: before?.y ?? centers[chapter]!.y + Math.sin(angle) * radius,
      chapter,
      main: lesson.main,
      fixed: before !== undefined,
    };
  });

  const byId = new Map(lessons.map((lesson, index) => [lesson.id, placed[index]!]));
  const springs = links.flatMap(([from, to]) => {
    const a = byId.get(from);
    const b = byId.get(to);
    return a && b && a !== b ? [{ a, b, pull: a.chapter === b.chapter ? 0.05 : 0.006 }] : [];
  });
  const shift = (a: Placed, b: Placed, dx: number, dy: number) => {
    // A lesson that keeps its place leaves the whole move to the other one.
    const share = a.fixed === b.fixed ? 0.5 : a.fixed ? 0 : 1;
    if (!a.fixed) {
      a.x -= dx * share;
      a.y -= dy * share;
    }
    if (!b.fixed) {
      b.x += dx * (1 - share);
      b.y += dy * (1 - share);
    }
  };
  const rounds = known === lessons.length && warm ? 0 : 260;
  for (let round = 0; round < rounds; round += 1) {
    const cool = 1 - (round / rounds) * 0.9;
    for (const { a, b, pull } of springs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const move = -(((distance - 1.02) / distance) * pull * cool * 2);
      shift(a, b, dx * move, dy * move);
    }
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i]!;
      for (let j = i + 1; j < placed.length; j += 1) {
        const b = placed[j]!;
        if (a.fixed && b.fixed) continue;
        const room =
          a.chapter === b.chapter ? 1 + (a.main ? 0.1 : 0) + (b.main ? 0.1 : 0) : CHAPTER_GAP;
        let dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) >= room || Math.abs(dy) >= room) continue;
        if (dx === 0 && dy === 0) dx = 0.01;
        const distance = Math.hypot(dx, dy);
        if (distance >= room) continue;
        const move = (room - distance) / distance;
        shift(a, b, dx * move, dy * move);
      }
    }
    for (const point of placed) {
      if (point.fixed) continue;
      const center = centers[point.chapter]!;
      point.x += (center.x - point.x) * 0.05 * cool;
      point.y += (center.y - point.y) * 0.05 * cool;
    }
  }
  return new Map(lessons.map((lesson, index) => [lesson.id, placed[index]!]));
}

export interface LearnIslandCircle extends LearnMapPoint {
  readonly radius: number;
}

/** Directions from the learner's course to its connected courses, first course first. */
const ISLAND_DIRECTIONS = {
  map: [208, 63, 335, 130, 285, 20, 170, 245],
  story: [255, 74, 200, 20, 300, 120],
  wide: [200, 337, 150, 25, 260, 90],
  square: [208, 63, 335, 130, 285, 20],
} as const;
export type LearnIslandArrangement = keyof typeof ISLAND_DIRECTIONS;

const clear = (a: LearnIslandCircle, b: LearnIslandCircle) =>
  Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius + ISLAND_GAP;

/**
 * Middles for the connected courses around `own`. Every course has one place with its lessons
 * shown and one nearer place with them hidden, and both are kept free, so showing or hiding one
 * course never moves another.
 */
export function placeLearnIslands(
  own: LearnIslandCircle,
  courses: ReadonlyArray<{ readonly radius: number; readonly open: boolean }>,
  arrangement: LearnIslandArrangement = "map",
): ReadonlyArray<LearnMapPoint> {
  const directions = ISLAND_DIRECTIONS[arrangement];
  const settle = (
    index: number,
    radius: number,
    taken: ReadonlyArray<LearnIslandCircle>,
  ): LearnIslandCircle => {
    const angle =
      index < directions.length
        ? (directions[index]! * Math.PI) / 180
        : index * GOLDEN_ANGLE + Math.PI;
    let distance = own.radius + radius + ISLAND_GAP;
    let place = { x: 0, y: 0, radius };
    do {
      place = {
        x: own.x + Math.cos(angle) * distance,
        y: own.y + Math.sin(angle) * distance,
        radius,
      };
      distance += LEARN_MAP_UNIT / 2;
    } while (!taken.every((other) => clear(place, other)));
    return place;
  };
  const shown: LearnIslandCircle[] = [];
  courses.forEach((course, index) => shown.push(settle(index, course.radius, shown)));
  const hidden: LearnIslandCircle[] = [];
  courses.forEach((_, index) =>
    hidden.push(
      settle(index, LEARN_CLOSED_ISLAND_RADIUS, [
        ...shown.filter((_place, other) => other !== index),
        ...hidden,
      ]),
    ),
  );
  return courses.map((course, index) => (course.open ? shown : hidden)[index]!);
}
