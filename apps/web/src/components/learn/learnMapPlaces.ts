import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";
import type { LearnSkillTreePoint } from "./learnSkillTree.logic";

const STORAGE_KEY = "heurel:learn-map-places:v1";
const MAX_COURSES = 80;
/** The land is drawn over a grid as wide as its lessons, so damaged places could use up memory. */
const FURTHEST_PLACE = 20_000;

/** Courses from the one used longest ago to the newest, each with its lessons' corners. */
const SavedPlaces = Schema.Array(
  Schema.Tuple([
    Schema.String,
    Schema.Record(Schema.String, Schema.Tuple([Schema.Finite, Schema.Finite])),
  ]),
);

function readAll(): typeof SavedPlaces.Type {
  try {
    return getLocalStorageItem(STORAGE_KEY, SavedPlaces) ?? [];
  } catch {
    return [];
  }
}

/** Where a course's lessons stood when this computer last showed its map. */
export function readLearnMapPlaces(
  courseKey: string,
): ReadonlyMap<string, LearnSkillTreePoint> | undefined {
  const saved = readAll().find(([key]) => key === courseKey)?.[1];
  if (
    !saved ||
    Object.values(saved)
      .flat()
      .some((at) => Math.abs(at) > FURTHEST_PLACE)
  )
    return;
  return new Map(Object.entries(saved).map(([slug, [x, y]]) => [slug, { x, y }]));
}

/** A full or blocked store only means the places are worked out again next time. */
export function saveLearnMapPlaces(
  courses: ReadonlyArray<{
    readonly courseKey: string;
    readonly places: ReadonlyMap<string, LearnSkillTreePoint>;
  }>,
): void {
  const saved = readAll();
  const fresh = courses.map(
    ({ courseKey, places }) =>
      [
        courseKey,
        Object.fromEntries([...places].map(([slug, { x, y }]) => [slug, [x, y] as const])),
      ] as const,
  );
  if (JSON.stringify(saved.slice(-fresh.length)) === JSON.stringify(fresh)) return;
  const replaced = new Set(fresh.map(([key]) => key));
  try {
    setLocalStorageItem(
      STORAGE_KEY,
      [...saved.filter(([key]) => !replaced.has(key)), ...fresh].slice(-MAX_COURSES),
      SavedPlaces,
    );
  } catch {
    return;
  }
}
