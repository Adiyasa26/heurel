import type { LearnMapPoint } from "@heurel/shared/learnIsland";

/** Map pixels at 100% zoom for one step between two lessons of a chapter. */
export const LEARN_MAP_UNIT = 150;
/** From an outer lesson's center to the end of its island's shore. */
export const LEARN_ISLAND_SHORE = 1.6 * LEARN_MAP_UNIT;
/** Radius of an island whose lessons are hidden, from its middle to its shore. */
export const LEARN_CLOSED_ISLAND_RADIUS = 1.3 * LEARN_MAP_UNIT + LEARN_ISLAND_SHORE;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const ISLAND_GAP = 0.3 * LEARN_MAP_UNIT;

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
